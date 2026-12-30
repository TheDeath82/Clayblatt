/* Kleeblatt: Farbschema pro Gerät (Hellblau als Standard, Salmon, Rose).
   Die Datei bringt die Auswahl "Aussehen" in die Einstellungen mit und
   tauscht die Kleeblatt-Bilder passend zum Farbschema. */
(function () {
  'use strict';

  var STORAGE_KEY = 'kleeblatt.theme.v1';
  var DEFAULT_THEME = 'hellblau';
  var THEMES = {
    hellblau: {
      label: 'Hellblau',
      tag: 'Standard',
      description: 'Ruhiges Hellblau mit dunklem Schiefer und hellem Gelb.',
      themeColor: '#EEFBFF',
      icon: '/icons/icon-192.png'
    },
    salmon: {
      label: 'Salmon',
      tag: '',
      description: 'Warmes Salmon mit Violett und dunklem Braun.',
      themeColor: '#FFE6DB',
      icon: '/icons/icon-192-salmon.png'
    },
    rose: {
      label: 'Rose',
      tag: '',
      description: 'Sanftes Rosé mit Hellblau und dunklem Braun.',
      themeColor: '#FFEBEE',
      icon: '/icons/icon-192-rose.png'
    }
  };
  var THEME_ORDER = ['hellblau', 'salmon', 'rose'];
  var BRAND_ICON_RE = /\/icons\/icon-192(-salmon|-rose)?\.png$/;
  var CHECK_ICON = '<svg class="icon" aria-hidden="true" focusable="false"><use xlink:href="#i-check"></use></svg>';
  var appearanceActive = false;
  var toastTimer = null;

  function normalize(name) {
    return THEMES[name] ? name : DEFAULT_THEME;
  }

  function readSaved() {
    try {
      return normalize(window.localStorage.getItem(STORAGE_KEY));
    } catch (err) {
      return DEFAULT_THEME;
    }
  }

  function current() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (THEMES[attr]) {
      return attr;
    }
    return readSaved();
  }

  function syncPage(name) {
    var theme = THEMES[name];
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme.themeColor);
    }
    var favicon = document.getElementById('app-favicon');
    if (favicon) {
      favicon.setAttribute('href', theme.icon);
    }
  }

  function syncBrandIcons() {
    var icon = THEMES[current()].icon;
    var images = document.getElementsByTagName('img');
    for (var i = 0; i < images.length; i++) {
      var src = images[i].getAttribute('src') || '';
      if (BRAND_ICON_RE.test(src) && src !== icon) {
        images[i].setAttribute('src', icon);
      }
    }
  }

  function apply(name) {
    var key = normalize(name);
    document.documentElement.setAttribute('data-theme', key);
    syncPage(key);
    syncBrandIcons();
    return key;
  }

  function set(name) {
    var key = normalize(name);
    try {
      window.localStorage.setItem(STORAGE_KEY, key);
    } catch (err) {
      /* Ohne lokalen Speicher gilt die Wahl nur für diese Sitzung. */
    }
    return apply(key);
  }

  /* ------------------------------------------------------------------ */
  /* Einstellungen: Reiter "Aussehen"                                     */
  /* ------------------------------------------------------------------ */

  function findAncestor(node, test) {
    while (node && node.nodeType === 1) {
      if (test(node)) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  function hasClass(node, name) {
    if (!node || !node.className) {
      return false;
    }
    return (' ' + String(node.className) + ' ').indexOf(' ' + name + ' ') !== -1;
  }

  function panelHtml() {
    var active = current();
    var html = '';
    for (var i = 0; i < THEME_ORDER.length; i++) {
      var key = THEME_ORDER[i];
      var theme = THEMES[key];
      var selected = key === active;
      html += '<button type="button" class="theme-option theme-' + key + (selected ? ' is-active' : '') + '" data-theme-choice="' + key + '" role="radio" aria-checked="' + (selected ? 'true' : 'false') + '">' +
        '<span class="theme-swatches" aria-hidden="true"><span class="ts-main"></span><span class="ts-light"></span><span class="ts-accent"></span><span class="ts-dark"></span></span>' +
        '<span class="theme-option-main">' +
          '<span class="theme-option-name">' + theme.label + (theme.tag ? ' <span class="theme-tag">' + theme.tag + '</span>' : '') + '</span>' +
          '<span class="theme-option-desc">' + theme.description + '</span>' +
          '<span class="theme-option-check" aria-hidden="true">' + CHECK_ICON + '</span>' +
        '</span>' +
      '</button>';
    }
    return '<h3 class="settings-section-title">Farbschema</h3>' +
      '<p class="settings-section-desc">Wählt die Farben für Kleeblatt. Die Auswahl wird nur auf diesem Gerät gespeichert – jedes Handy, Tablet und jeder Browser kann eine andere Farbe verwenden. Hellblau ist der Standard.</p>' +
      '<div class="theme-options" role="radiogroup" aria-label="Farbschema">' + html + '</div>' +
      '<div class="field-hint">Die Farben gelten auch im Wandmodus.</div>';
  }

  function markThemeTabActive() {
    var buttons = document.querySelectorAll('#modal-root .tabs .tab-btn');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.remove('is-active');
      buttons[i].setAttribute('aria-selected', 'false');
    }
    var tab = document.querySelector('#modal-root [data-theme-tab="appearance"]');
    if (tab) {
      tab.classList.add('is-active');
      tab.setAttribute('aria-selected', 'true');
    }
  }

  function ensureThemeTab() {
    var tabs = document.querySelector('#modal-root .modal .tabs');
    if (!tabs) {
      return false;
    }
    if (tabs.querySelector('[data-theme-tab="appearance"]')) {
      return true;
    }
    var tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab-btn';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('data-theme-tab', 'appearance');
    tab.setAttribute('aria-selected', 'false');
    tab.textContent = 'Aussehen';
    var reference = tabs.children.length > 1 ? tabs.children[1] : null;
    tabs.insertBefore(tab, reference);
    return true;
  }

  function renderThemePanel() {
    var body = document.getElementById('settings-body');
    if (!body) {
      return;
    }
    body.innerHTML = panelHtml();
    markThemeTabActive();
  }

  function showThemeToast(message) {
    var root = document.getElementById('toast-root');
    if (!root) {
      return;
    }
    var toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    root.innerHTML = '';
    root.appendChild(toast);
    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(function () {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 2400);
  }

  function selectThemeFromUi(name) {
    var applied = set(name);
    appearanceActive = true;
    renderThemePanel();
    showThemeToast('Farbschema „' + THEMES[applied].label + '“ gewählt.');
  }

  function onDocumentClick(event) {
    var target = event.target || event.srcElement;
    var tab = findAncestor(target, function (node) {
      return node.getAttribute && node.getAttribute('data-theme-tab') === 'appearance';
    });
    if (tab) {
      event.preventDefault();
      if (event.stopImmediatePropagation) {
        event.stopImmediatePropagation();
      } else {
        event.stopPropagation();
      }
      appearanceActive = true;
      renderThemePanel();
      return;
    }
    var choice = findAncestor(target, function (node) {
      return node.getAttribute && node.getAttribute('data-theme-choice');
    });
    if (choice) {
      event.preventDefault();
      if (event.stopImmediatePropagation) {
        event.stopImmediatePropagation();
      } else {
        event.stopPropagation();
      }
      selectThemeFromUi(choice.getAttribute('data-theme-choice'));
      return;
    }
    var otherTab = findAncestor(target, function (node) {
      return hasClass(node, 'tab-btn');
    });
    if (otherTab) {
      appearanceActive = false;
    }
  }

  function syncSettingsUi() {
    syncBrandIcons();
    var modal = document.querySelector('#modal-root .modal');
    if (!modal) {
      appearanceActive = false;
      return;
    }
    if (!ensureThemeTab()) {
      return;
    }
    var body = document.getElementById('settings-body');
    if (!body) {
      return;
    }
    if (appearanceActive && !body.querySelector('.theme-options')) {
      renderThemePanel();
    }
  }

  apply(readSaved());

  document.addEventListener('click', onDocumentClick, true);

  document.addEventListener('DOMContentLoaded', function () {
    apply(current());
    if (window.MutationObserver) {
      var observer = new MutationObserver(syncSettingsUi);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    } else {
      window.setInterval(syncSettingsUi, 700);
    }
  });

  window.KleeblattTheme = {
    DEFAULT_THEME: DEFAULT_THEME,
    STORAGE_KEY: STORAGE_KEY,
    themes: THEMES,
    normalize: normalize,
    current: current,
    apply: apply,
    set: set
  };
})();
