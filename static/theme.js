/* Kleeblatt: Farbschema pro Gerät (Hellblau als Standard, Salmon, Rose
   und eine eigene Hauptfarbe). Die Datei bringt die Auswahl "Aussehen" in
   die Einstellungen mit, berechnet eigene Farben nach HSB-Regeln und
   tauscht die Kleeblatt-Bilder passend zum Farbschema. */
(function () {
  'use strict';

  var STORAGE_KEY = 'kleeblatt.theme.v1';
  var CUSTOM_KEY = 'kleeblatt.theme.custom.v1';
  var DEFAULT_THEME = 'hellblau';
  var CUSTOM_NAME = 'custom';
  var DEFAULT_CUSTOM = '#ADD8E6';
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;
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
  var WHITE = [255, 255, 255];
  var BLACK = [0, 0, 0];
  var SHADE = [16, 18, 22];
  var LIGHT_TEXT = [255, 253, 245];
  var CSS_VARS = [
    '--bg', '--bg-deep', '--surface', '--cream', '--cream-dark',
    '--ink', '--ink-soft', '--ink-muted', '--line', '--line-soft', '--line-strong',
    '--pine', '--pine-soft', '--terracotta', '--terracotta-dark', '--honey',
    '--on-accent', '--accent-on-dark', '--honey-ink',
    '--public-bg', '--public-bg-hover', '--public-line', '--public-ink', '--public-swatch',
    '--school-bg', '--school-bg-hover', '--school-line', '--school-ink', '--school-swatch',
    '--day-bg', '--day-line', '--input-bg', '--panel-bg', '--avatar-more-bg',
    '--warn-bg', '--warn-line', '--warn-ink',
    '--offline-bg', '--offline-line', '--offline-ink', '--offline-icon',
    '--hero-top', '--hero-bottom', '--on-dark',
    '--night-bg', '--night-surface', '--night-line', '--night-line-soft',
    '--night-title', '--night-muted', '--night-event-bg', '--night-event-text',
    '--night-accent', '--night-exit', '--night-exit-line', '--night-exit-hover-bg',
    '--night-exit-hover-text',
    '--main-rgb', '--accent-rgb', '--dark-rgb', '--primary-rgb', '--on-dark-rgb'
  ];
  var appearanceActive = false;
  var toastTimer = null;
  var memoryCustom = null;
  var paletteCache = { key: '', value: null };
  var iconCache = { key: '', value: '' };

  function normalize(name) {
    if (name === CUSTOM_NAME) {
      return CUSTOM_NAME;
    }
    return THEMES[name] ? name : DEFAULT_THEME;
  }

  function normalizeHex(value) {
    if (typeof value !== 'string') {
      return null;
    }
    var text = value.trim();
    return HEX_RE.test(text) ? text.toUpperCase() : null;
  }

  function readSavedCustom() {
    if (memoryCustom) {
      return memoryCustom;
    }
    try {
      return normalizeHex(window.localStorage.getItem(CUSTOM_KEY)) || DEFAULT_CUSTOM;
    } catch (err) {
      return DEFAULT_CUSTOM;
    }
  }

  function customColor() {
    return normalizeHex(readSavedCustom()) || DEFAULT_CUSTOM;
  }

  function readSaved() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw === CUSTOM_NAME) {
        return CUSTOM_NAME;
      }
      return THEMES[raw] ? raw : DEFAULT_THEME;
    } catch (err) {
      return DEFAULT_THEME;
    }
  }

  function current() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === CUSTOM_NAME || THEMES[attr]) {
      return attr;
    }
    return readSaved();
  }

  /* ------------------------------------------------------------------ */
  /* Farbberechnung (HSB) und CSS-Variablen                              */
  /* ------------------------------------------------------------------ */

  function clampChannel(value) {
    return Math.max(0, Math.min(255, Math.round(value)));
  }

  function rgbToHex(rgb) {
    var out = '#';
    for (var i = 0; i < 3; i++) {
      var v = clampChannel(rgb[i]);
      out += (v < 16 ? '0' : '') + v.toString(16).toUpperCase();
    }
    return out;
  }

  function rgbTriplet(rgb) {
    return clampChannel(rgb[0]) + ',' + clampChannel(rgb[1]) + ',' + clampChannel(rgb[2]);
  }

  function hexToRgb(hex) {
    var text = hex.replace('#', '');
    return [parseInt(text.substr(0, 2), 16), parseInt(text.substr(2, 2), 16), parseInt(text.substr(4, 2), 16)];
  }

  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  function luminance(rgb) {
    var channels = [];
    for (var i = 0; i < 3; i++) {
      var v = rgb[i] / 255;
      channels.push(v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    }
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  function contrast(a, b) {
    var la = luminance(a);
    var lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  function readableText(bg) {
    return contrast(SHADE, bg) >= contrast(LIGHT_TEXT, bg) ? SHADE : LIGHT_TEXT;
  }

  function lightenFor(color, bg, ratio) {
    for (var i = 0; i <= 20; i++) {
      var candidate = mix(color, WHITE, i / 20);
      if (contrast(candidate, bg) >= ratio) {
        return candidate;
      }
    }
    return WHITE;
  }

  function rgbToHsb(rgb) {
    var r = rgb[0] / 255;
    var g = rgb[1] / 255;
    var b = rgb[2] / 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var d = max - min;
    var h = 0;
    if (d) {
      if (max === r) {
        h = ((g - b) / d) % 6;
      } else if (max === g) {
        h = (b - r) / d + 2;
      } else {
        h = (r - g) / d + 4;
      }
      h *= 60;
      if (h < 0) {
        h += 360;
      }
    }
    return [h, max === 0 ? 0 : d / max, max];
  }

  function hsbToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    var c = v * s;
    var x = c * (1 - Math.abs((h / 60) % 2 - 1));
    var m = v - c;
    var r = 0;
    var g = 0;
    var b = 0;
    if (h < 60) {
      r = c;
      g = x;
    } else if (h < 120) {
      r = x;
      g = c;
    } else if (h < 180) {
      g = c;
      b = x;
    } else if (h < 240) {
      g = x;
      b = c;
    } else if (h < 300) {
      r = x;
      b = c;
    } else {
      r = c;
      b = x;
    }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function derivePalette(hex) {
    var main = hexToRgb(hex);
    var hsb = rgbToHsb(main);
    var accent = hsbToRgb(hsb[0] - 137.5, hsb[1], 0.95);
    var light = hsbToRgb(hsb[0], hsb[1] * 0.382, 1);
    var dark = hsbToRgb(hsb[0], hsb[1], hsb[2] * 0.382);
    return {
      main: main,
      accent: accent,
      light: light,
      dark: dark,
      mainHex: rgbToHex(main),
      accentHex: rgbToHex(accent),
      lightHex: rgbToHex(light),
      darkHex: rgbToHex(dark)
    };
  }

  function paletteFor(hex) {
    var color = normalizeHex(hex) || DEFAULT_CUSTOM;
    if (paletteCache.key !== color) {
      paletteCache.key = color;
      paletteCache.value = derivePalette(color);
    }
    return paletteCache.value;
  }

  function paletteTokens(p) {
    var main = p.main;
    var accent = p.accent;
    var light = p.light;
    var dark = p.dark;
    var bg = mix(light, WHITE, 0.30);
    var cream = mix(light, main, 0.14);
    var line = mix(light, dark, 0.14);
    var pineSoft = mix(dark, main, 0.35);
    var terracotta = mix(dark, main, 0.33);
    var terracottaDark = mix(terracotta, dark, 0.18);
    var honeyInk = mix(dark, accent, 0.22);
    var heroTop = mix(dark, main, 0.12);
    var heroBottom = mix(dark, BLACK, 0.14);
    var onDark = mix(light, WHITE, 0.55);
    var accentOnDark = lightenFor(accent, heroTop, 5);
    var nightBg = mix(BLACK, dark, 0.18);
    var nightAccent = lightenFor(accent, nightBg, 5);
    var nightTitle = mix(light, dark, 0.18);
    var nightMuted = mix(light, dark, 0.40);
    var nightEventText = mix(light, dark, 0.30);
    var nightExit = mix(light, dark, 0.34);
    return {
      '--bg': rgbToHex(bg),
      '--bg-deep': rgbToHex(cream),
      '--surface': rgbToHex(mix(light, WHITE, 0.62)),
      '--cream': rgbToHex(cream),
      '--cream-dark': rgbToHex(mix(light, main, 0.26)),
      '--ink': rgbToHex(dark),
      '--ink-soft': rgbToHex(mix(dark, light, 0.22)),
      '--ink-muted': rgbToHex(mix(dark, light, 0.42)),
      '--line': rgbToHex(line),
      '--line-soft': rgbToHex(mix(line, WHITE, 0.55)),
      '--line-strong': rgbToHex(mix(light, dark, 0.28)),
      '--pine': rgbToHex(dark),
      '--pine-soft': rgbToHex(pineSoft),
      '--terracotta': rgbToHex(terracotta),
      '--terracotta-dark': rgbToHex(terracottaDark),
      '--honey': rgbToHex(accent),
      '--on-accent': rgbToHex(readableText(accent)),
      '--accent-on-dark': rgbToHex(accentOnDark),
      '--honey-ink': rgbToHex(honeyInk),
      '--public-bg': rgbToHex(mix(main, WHITE, 0.56)),
      '--public-bg-hover': rgbToHex(mix(main, WHITE, 0.71)),
      '--public-line': rgbToHex(mix(main, WHITE, 0.36)),
      '--public-ink': rgbToHex(mix(dark, main, 0.20)),
      '--public-swatch': rgbToHex(mix(dark, main, 0.70)),
      '--school-bg': rgbToHex(mix(accent, WHITE, 0.71)),
      '--school-bg-hover': rgbToHex(mix(accent, WHITE, 0.79)),
      '--school-line': rgbToHex(mix(accent, WHITE, 0.45)),
      '--school-ink': rgbToHex(honeyInk),
      '--school-swatch': rgbToHex(mix(accent, dark, 0.30)),
      '--day-bg': rgbToHex(mix(light, WHITE, 0.40)),
      '--day-line': rgbToHex(mix(line, WHITE, 0.35)),
      '--input-bg': rgbToHex(mix(light, WHITE, 0.81)),
      '--panel-bg': rgbToHex(mix(light, WHITE, 0.33)),
      '--avatar-more-bg': rgbToHex(mix(light, dark, 0.18)),
      '--warn-bg': rgbToHex(mix(accent, WHITE, 0.78)),
      '--warn-line': rgbToHex(mix(accent, WHITE, 0.50)),
      '--warn-ink': rgbToHex(honeyInk),
      '--offline-bg': rgbToHex(mix(main, WHITE, 0.63)),
      '--offline-line': rgbToHex(mix(light, dark, 0.25)),
      '--offline-ink': rgbToHex(mix(light, dark, 0.88)),
      '--offline-icon': rgbToHex(mix(dark, main, 0.25)),
      '--hero-top': rgbToHex(heroTop),
      '--hero-bottom': rgbToHex(heroBottom),
      '--on-dark': rgbToHex(onDark),
      '--night-bg': rgbToHex(nightBg),
      '--night-surface': rgbToHex(mix(BLACK, dark, 0.26)),
      '--night-line': rgbToHex(mix(BLACK, dark, 0.45)),
      '--night-line-soft': rgbToHex(mix(BLACK, dark, 0.38)),
      '--night-title': rgbToHex(nightTitle),
      '--night-muted': rgbToHex(nightMuted),
      '--night-event-bg': rgbToHex(mix(BLACK, dark, 0.34)),
      '--night-event-text': rgbToHex(nightEventText),
      '--night-accent': rgbToHex(nightAccent),
      '--night-exit': rgbToHex(nightExit),
      '--night-exit-line': rgbToHex(mix(dark, BLACK, 0.45)),
      '--night-exit-hover-bg': rgbToHex(mix(BLACK, dark, 0.32)),
      '--night-exit-hover-text': rgbToHex(nightTitle),
      '--main-rgb': rgbTriplet(main),
      '--accent-rgb': rgbTriplet(accent),
      '--dark-rgb': rgbTriplet(dark),
      '--primary-rgb': rgbTriplet(terracotta),
      '--on-dark-rgb': rgbTriplet(onDark)
    };
  }

  function customIconUri(p) {
    var tile = rgbToHex(mix(p.dark, p.main, 0.28));
    var leaf = 'M32 31.5 C29.5 27 24.5 22.5 26 17 C27 13 31 13 32 17 C33 13 37 13 38 17 C39.5 22.5 34.5 27 32 31.5 Z';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 64 64">' +
      '<defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + tile + '"/><stop offset="1" stop-color="' + p.darkHex + '"/></linearGradient>' +
      '<linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + p.lightHex + '"/><stop offset="1" stop-color="' + p.mainHex + '"/></linearGradient></defs>' +
      '<rect width="64" height="64" rx="14.5" fill="url(#t)"/>' +
      '<path d="M32 32 Q32 46 36.5 55" fill="none" stroke="' + p.accentHex + '" stroke-width="3" stroke-linecap="round"/>' +
      '<g fill="url(#l)"><path d="' + leaf + '" transform="rotate(45 32 32)"/><path d="' + leaf + '" transform="rotate(135 32 32)"/><path d="' + leaf + '" transform="rotate(225 32 32)"/><path d="' + leaf + '" transform="rotate(315 32 32)"/></g>' +
      '<circle cx="32" cy="31.5" r="4.3" fill="' + p.accentHex + '"/></svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function iconFor(name) {
    if (name === CUSTOM_NAME) {
      var color = customColor();
      var key = 'custom:' + color;
      if (iconCache.key !== key) {
        iconCache.key = key;
        iconCache.value = customIconUri(paletteFor(color));
      }
      return iconCache.value;
    }
    return (THEMES[name] || THEMES[DEFAULT_THEME]).icon;
  }

  function syncPage(name) {
    var meta = document.querySelector('meta[name="theme-color"]');
    var themeColor;
    if (name === CUSTOM_NAME) {
      themeColor = rgbToHex(mix(paletteFor(customColor()).light, WHITE, 0.30));
    } else {
      themeColor = THEMES[name].themeColor;
    }
    if (meta) {
      meta.setAttribute('content', themeColor);
    }
    var favicon = document.getElementById('app-favicon');
    if (favicon) {
      favicon.setAttribute('href', iconFor(name));
      favicon.setAttribute('type', name === CUSTOM_NAME ? 'image/svg+xml' : 'image/png');
    }
  }

  function syncBrandIcons() {
    var active = current();
    var icon = iconFor(active);
    var isCustom = active === CUSTOM_NAME;
    var images = document.getElementsByTagName('img');
    for (var i = 0; i < images.length; i++) {
      var img = images[i];
      var src = img.getAttribute('src') || '';
      var marked = img.getAttribute('data-theme-icon') === 'custom';
      if (BRAND_ICON_RE.test(src) || marked) {
        if (src !== icon) {
          img.setAttribute('src', icon);
        }
        if (isCustom) {
          img.setAttribute('data-theme-icon', 'custom');
        } else {
          img.removeAttribute('data-theme-icon');
        }
      }
    }
  }

  function apply(name) {
    var key = normalize(name);
    var root = document.documentElement;
    if (key === CUSTOM_NAME) {
      var tokens = paletteTokens(paletteFor(customColor()));
      for (var i = 0; i < CSS_VARS.length; i++) {
        root.style.setProperty(CSS_VARS[i], tokens[CSS_VARS[i]]);
      }
    } else {
      for (var j = 0; j < CSS_VARS.length; j++) {
        root.style.removeProperty(CSS_VARS[j]);
      }
    }
    root.setAttribute('data-theme', key);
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

  function setCustom(hex) {
    var color = normalizeHex(hex) || DEFAULT_CUSTOM;
    memoryCustom = color;
    try {
      window.localStorage.setItem(CUSTOM_KEY, color);
      window.localStorage.setItem(STORAGE_KEY, CUSTOM_NAME);
    } catch (err) {
      /* Ohne lokalen Speicher gilt die Wahl nur für diese Sitzung. */
    }
    return apply(CUSTOM_NAME);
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
    var custom = customColor();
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
    var customSelected = active === CUSTOM_NAME;
    html += '<button type="button" class="theme-option theme-custom-card' + (customSelected ? ' is-active' : '') + '" data-theme-choice="' + CUSTOM_NAME + '" role="radio" aria-checked="' + (customSelected ? 'true' : 'false') + '">' +
      '<span class="theme-swatches" aria-hidden="true"><span class="ts-main"></span><span class="ts-light"></span><span class="ts-accent"></span><span class="ts-dark"></span></span>' +
      '<span class="theme-option-main">' +
        '<span class="theme-option-name">Eigene Hauptfarbe</span>' +
        '<span class="theme-option-desc">Hauptfarbe unten wählen. Hell, Akzent und Dunkel werden automatisch nach HSB-Regeln berechnet.</span>' +
        '<span class="theme-option-check" aria-hidden="true">' + CHECK_ICON + '</span>' +
      '</span>' +
    '</button>';
    return '<h3 class="settings-section-title">Farbschema</h3>' +
      '<p class="settings-section-desc">Wählt die Farben für Kleeblatt. Hellblau ist der Standard. Neben Salmon und Rose könnt ihr eine eigene Hauptfarbe wählen; Hell, Akzent und Dunkel werden dann automatisch berechnet. Die Auswahl wird nur auf diesem Gerät gespeichert – jedes Handy, Tablet und jeder Browser kann eine andere Farbe verwenden.</p>' +
      '<div class="theme-options" role="radiogroup" aria-label="Farbschema">' + html + '</div>' +
      '<div class="theme-custom-picker">' +
        '<label class="theme-custom-label" for="theme-custom-color">Hauptfarbe</label>' +
        '<input class="theme-color-input" type="color" id="theme-custom-color" data-theme-color="custom" value="' + custom.toLowerCase() + '" aria-label="Eigene Hauptfarbe wählen">' +
        '<span class="theme-color-hex" id="theme-custom-hex">' + custom + '</span>' +
      '</div>' +
      '<div class="field-hint">Die Farben gelten auch im Wandmodus. Eigene Farben werden nur auf diesem Gerät gespeichert.</div>';
  }

  function paintCustomPreview() {
    var card = document.querySelector('[data-theme-choice="' + CUSTOM_NAME + '"]');
    if (card) {
      var p = paletteFor(customColor());
      card.style.setProperty('--t-main', p.mainHex);
      card.style.setProperty('--t-light', p.lightHex);
      card.style.setProperty('--t-accent', p.accentHex);
      card.style.setProperty('--t-dark', p.darkHex);
    }
    var hexEl = document.getElementById('theme-custom-hex');
    if (hexEl) {
      hexEl.textContent = customColor();
    }
    var input = document.querySelector('[data-theme-color="custom"]');
    if (input) {
      var value = customColor().toLowerCase();
      if (input.value !== value) {
        input.value = value;
      }
    }
  }

  function syncThemeSelection() {
    var active = current();
    var choices = document.querySelectorAll('[data-theme-choice]');
    for (var i = 0; i < choices.length; i++) {
      var selected = choices[i].getAttribute('data-theme-choice') === active;
      if (selected) {
        choices[i].classList.add('is-active');
      } else {
        choices[i].classList.remove('is-active');
      }
      choices[i].setAttribute('aria-checked', selected ? 'true' : 'false');
    }
    paintCustomPreview();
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
    paintCustomPreview();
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
    if (applied === CUSTOM_NAME) {
      showThemeToast('Eigene Hauptfarbe ' + customColor() + ' gewählt.');
    } else {
      showThemeToast('Farbschema „' + THEMES[applied].label + '“ gewählt.');
    }
  }

  function onCustomColorInput(event) {
    var target = event.target || event.srcElement;
    if (!target || !target.getAttribute || target.getAttribute('data-theme-color') !== 'custom') {
      return;
    }
    var color = normalizeHex(target.value);
    if (!color) {
      return;
    }
    if (event.stopPropagation) {
      event.stopPropagation();
    }
    setCustom(color);
    syncThemeSelection();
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
  document.addEventListener('input', onCustomColorInput, true);
  document.addEventListener('change', onCustomColorInput, true);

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
    DEFAULT_CUSTOM: DEFAULT_CUSTOM,
    CUSTOM_NAME: CUSTOM_NAME,
    STORAGE_KEY: STORAGE_KEY,
    CUSTOM_KEY: CUSTOM_KEY,
    themes: THEMES,
    normalize: normalize,
    normalizeHex: normalizeHex,
    current: current,
    customColor: customColor,
    paletteFor: paletteFor,
    apply: apply,
    set: set,
    setCustom: setCustom
  };
})();
