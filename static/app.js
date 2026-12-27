/* Kleeblatt Familienkalender – Frontend (ohne Build, ohne Abhängigkeiten) */
(function () {
  'use strict';

  var MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  var WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  var WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  var STATES = [
    ['BW', 'Baden-Württemberg'],
    ['BY', 'Bayern'],
    ['BE', 'Berlin'],
    ['BB', 'Brandenburg'],
    ['HB', 'Bremen'],
    ['HH', 'Hamburg'],
    ['HE', 'Hessen'],
    ['MV', 'Mecklenburg-Vorpommern'],
    ['NI', 'Niedersachsen'],
    ['NW', 'Nordrhein-Westfalen'],
    ['RP', 'Rheinland-Pfalz'],
    ['SL', 'Saarland'],
    ['SN', 'Sachsen'],
    ['ST', 'Sachsen-Anhalt'],
    ['SH', 'Schleswig-Holstein'],
    ['TH', 'Thüringen']
  ];

  var COLOR_KEYS = ['coral', 'sage', 'honey', 'sky', 'plum', 'rose', 'teal', 'slate'];
  var COLOR_LABELS = {
    coral: 'Koralle',
    sage: 'Salbei',
    honey: 'Honig',
    sky: 'Himmelblau',
    plum: 'Pflaume',
    rose: 'Rosé',
    teal: 'Petrol',
    slate: 'Schiefer'
  };

  var els = {};
  var deferredInstallPrompt = null;
  var refreshTimer = null;

  var state = {
    screen: 'loading',
    ready: false,
    loading: false,
    loadSeq: 0,
    app: null,
    members: [],
    authInfo: null,
    fatalMessage: '',
    viewYear: 0,
    viewMonth: 0,
    selectedDate: '',
    gridDays: [],
    events: [],
    eventsByDate: {},
    holidaysByDate: {},
    holidayCache: {},
    upcoming: [],
    upcomingLoaded: false,
    upcomingError: '',
    upcomingSeq: 0,
    holidayError: '',
    holidayStale: false,
    eventsError: '',
    pickerOpen: false,
    pickerYear: 0,
    activeModal: null,
    editingEventId: null,
    settingsUi: null
  };

  /* ------------------------------------------------------------------ */
  /* Hilfsfunktionen                                                     */
  /* ------------------------------------------------------------------ */

  function byId(id) {
    return document.getElementById(id);
  }

  function icon(name, extraClass) {
    return '<svg class="icon' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true" focusable="false"><use xlink:href="#i-' + name + '"></use></svg>';
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function isoDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseIso(value) {
    var p = String(value).split('-');
    return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
  }

  function addDays(d, amount) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + amount);
    return x;
  }

  function todayDate() {
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }

  function todayIso() {
    return isoDate(todayDate());
  }

  function startOfWeekMonday(d) {
    var offset = (d.getDay() + 6) % 7;
    return addDays(d, -offset);
  }

  function buildMonthGrid(year, month) {
    var first = new Date(year, month, 1);
    var start = startOfWeekMonday(first);
    var days = [];
    for (var i = 0; i < 42; i++) {
      days.push(addDays(start, i));
    }
    return days;
  }

  function formatDateShort(iso) {
    var d = parseIso(iso);
    return d.getDate() + '. ' + MONTHS_SHORT[d.getMonth()];
  }

  function formatDateLong(iso) {
    var d = parseIso(iso);
    return d.getDate() + '. ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function weekdayName(iso) {
    var d = parseIso(iso);
    return WEEKDAYS[(d.getDay() + 6) % 7];
  }

  function findMember(id) {
    for (var i = 0; i < state.members.length; i++) {
      if (state.members[i].id === id) {
        return state.members[i];
      }
    }
    return null;
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/);
    if (!parts.length || !parts[0]) {
      return '?';
    }
    if (parts.length === 1) {
      return parts[0].slice(0, 2).toUpperCase();
    }
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function avatarHtml(member, sizeClass) {
    return '<span class="avatar ' + (sizeClass || '') + ' c-' + esc(member.color) + '" title="' + esc(member.name) + '">' + esc(initials(member.name)) + '</span>';
  }

  function renderAvatarStack(members, max) {
    if (!members.length) {
      return '';
    }
    var html = '<div class="avatar-stack" aria-label="Familienmitglieder">';
    var limit = Math.min(members.length, max);
    for (var i = 0; i < limit; i++) {
      html += avatarHtml(members[i], '');
    }
    if (members.length > max) {
      html += '<span class="avatar avatar-more" title="' + (members.length - max) + ' weitere Personen">+' + (members.length - max) + '</span>';
    }
    return html + '</div>';
  }

  function renderAvatars(memberIds, max, wrapperClass, sizeClass) {
    if (!memberIds || !memberIds.length) {
      return '';
    }
    var resolved = [];
    for (var i = 0; i < memberIds.length; i++) {
      var member = findMember(memberIds[i]);
      if (member) {
        resolved.push(member);
      }
    }
    if (!resolved.length) {
      return '';
    }
    var html = '<span class="' + wrapperClass + '">';
    var limit = Math.min(resolved.length, max);
    for (var j = 0; j < limit; j++) {
      html += avatarHtml(resolved[j], sizeClass);
    }
    if (resolved.length > max) {
      html += '<span class="avatar avatar-more ' + sizeClass + '">+' + (resolved.length - max) + '</span>';
    }
    return html + '</span>';
  }

  function eventColorClass(ev) {
    var ids = ev.memberIds || [];
    for (var i = 0; i < ids.length; i++) {
      var member = findMember(ids[i]);
      if (member) {
        return 'c-' + member.color;
      }
    }
    return 'c-neutral';
  }

  function formatEventTimeMeta(ev) {
    if (ev.allDay) {
      if (ev.startDate === ev.endDate) {
        return 'Ganztägig';
      }
      return 'Ganztägig · ' + formatDateShort(ev.startDate) + ' – ' + formatDateShort(ev.endDate);
    }
    if (ev.startDate === ev.endDate) {
      return ev.startTime + '–' + ev.endTime + ' Uhr';
    }
    return formatDateShort(ev.startDate) + ', ' + ev.startTime + ' – ' + formatDateShort(ev.endDate) + ', ' + ev.endTime;
  }

  function stateOptionsHtml(selected, withPlaceholder) {
    var html = '';
    if (withPlaceholder) {
      html += '<option value="">Bundesland wählen …</option>';
    }
    for (var i = 0; i < STATES.length; i++) {
      html += '<option value="' + STATES[i][0] + '"' + (STATES[i][0] === selected ? ' selected' : '') + '>' + esc(STATES[i][1]) + '</option>';
    }
    return html;
  }

  function isStandaloneMode() {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
    if (window.navigator && window.navigator.standalone === true) {
      return true;
    }
    return false;
  }

  function supportsFullscreen() {
    var el = document.documentElement;
    return !!(el.requestFullscreen || el.webkitRequestFullscreen || document.fullscreenEnabled || document.webkitFullscreenEnabled);
  }

  function isFullscreenNow() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  /* ------------------------------------------------------------------ */
  /* API und Netzwerk                                                    */
  /* ------------------------------------------------------------------ */

  function request(method, url, body) {
    var options = {
      method: method,
      credentials: 'same-origin',
      // Der Header umgeht die wöchentliche zrok-Hinweisseite (siehe README,
      // Abschnitt 6); andere Server ignorieren ihn einfach.
      headers: { 'Accept': 'application/json', 'skip_zrok_interstitial': '1' }
    };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return fetch(url, options).then(function (res) {
      var contentType = res.headers.get('Content-Type') || '';
      if (contentType.indexOf('application/json') !== -1) {
        return res.json().then(function (data) {
          return { res: res, data: data };
        }, function () {
          return { res: res, data: {} };
        });
      }
      return res.text().then(function (text) {
        return { res: res, data: { error: text || '' } };
      });
    }, function () {
      var netError = new Error('Keine Verbindung zum Kalender. Bitte prüfe dein WLAN und versuche es erneut.');
      netError.network = true;
      throw netError;
    }).then(function (result) {
      if (!result.res.ok) {
        var error = new Error(result.data.error || 'Etwas ist schiefgelaufen. Bitte versuche es erneut.');
        error.status = result.res.status;
        throw error;
      }
      return result.data;
    });
  }

  function api(method, url, body) {
    return request(method, url, body).catch(function (err) {
      if (err.status === 401 && url.indexOf('/api/auth/') !== 0 && url !== '/api/login') {
        handleSessionExpired();
      }
      throw err;
    });
  }

  function handleSessionExpired() {
    if (state.screen !== 'app') {
      return;
    }
    var info = {
      familyName: state.app ? state.app.familyName : '',
      stateName: state.app ? state.app.stateName : ''
    };
    closeModal();
    state.screen = 'login';
    state.ready = false;
    state.authInfo = info;
    state.app = null;
    state.members = [];
    state.events = [];
    state.eventsByDate = {};
    state.holidaysByDate = {};
    state.holidayCache = {};
    state.upcoming = [];
    state.upcomingLoaded = false;
    state.gridDays = [];
    render();
    toast('Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.');
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      try {
        area.select();
        area.setSelectionRange(0, text.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(area);
        if (ok) {
          resolve();
        } else {
          reject(new Error('copy failed'));
        }
      } catch (err) {
        if (area.parentNode) {
          area.parentNode.removeChild(area);
        }
        reject(err);
      }
    });
  }

  function toast(message) {
    if (!els.toastRoot) {
      return;
    }
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    els.toastRoot.appendChild(el);
    while (els.toastRoot.children.length > 3) {
      els.toastRoot.removeChild(els.toastRoot.firstChild);
    }
    setTimeout(function () {
      el.classList.add('is-leaving');
      setTimeout(function () {
        if (el.parentNode) {
          el.parentNode.removeChild(el);
        }
      }, 320);
    }, 3300);
  }

  function showFormError(id, message) {
    var el = byId(id);
    if (!el) {
      return;
    }
    el.textContent = message || '';
    el.classList.add('is-visible');
  }

  function clearFormMessage(id) {
    var el = byId(id);
    if (!el) {
      return;
    }
    el.textContent = '';
    el.classList.remove('is-visible');
  }

  function showFormSuccess(id, message) {
    var el = byId(id);
    if (!el) {
      return;
    }
    el.textContent = message || '';
    el.classList.add('is-visible');
  }

  function setBusy(btn, busy, busyText) {
    if (!btn) {
      return;
    }
    if (busy) {
      btn.setAttribute('data-original-html', btn.innerHTML);
      btn.disabled = true;
      btn.textContent = busyText || 'Bitte warten …';
    } else {
      btn.disabled = false;
      var original = btn.getAttribute('data-original-html');
      if (original !== null) {
        btn.innerHTML = original;
        btn.removeAttribute('data-original-html');
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Start und Auth                                                      */
  /* ------------------------------------------------------------------ */

  function boot() {
    els.app = byId('app');
    els.modalRoot = byId('modal-root');
    els.toastRoot = byId('toast-root');
    bindGlobalEvents();
    registerServiceWorker();
    checkAuth();
  }

  function checkAuth() {
    request('GET', '/api/auth/status').then(function (status) {
      if (status.setupRequired) {
        state.screen = 'setup';
        state.authInfo = {};
        render();
        return;
      }
      if (status.authenticated && status.app) {
        enterApp(status.app);
        return;
      }
      state.screen = 'login';
      state.authInfo = { familyName: status.familyName || '', stateName: status.stateName || '' };
      render();
    }, function (err) {
      state.screen = 'fatal';
      state.fatalMessage = err.message || 'Der Kalender ist gerade nicht erreichbar.';
      render();
    });
  }

  function enterApp(app) {
    state.app = app;
    state.members = app.members || [];
    state.screen = 'app';
    state.ready = false;
    state.loading = false;
    state.loadSeq++;
    state.events = [];
    state.eventsByDate = {};
    state.holidaysByDate = {};
    state.holidayCache = {};
    state.holidayError = '';
    state.holidayStale = false;
    state.eventsError = '';
    state.upcoming = [];
    state.upcomingLoaded = false;
    state.upcomingError = '';
    state.upcomingSeq++;
    state.pickerOpen = false;
    state.activeModal = null;
    state.editingEventId = null;
    state.settingsUi = null;
    els.modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');

    var now = todayDate();
    state.viewYear = now.getFullYear();
    state.viewMonth = now.getMonth();
    state.selectedDate = todayIso();
    state.gridDays = buildMonthGrid(state.viewYear, state.viewMonth);
    state.loading = true;
    render();
    loadMonth({ initial: true });
    loadUpcoming(false);
    startAutoRefresh();
  }

  function render() {
    if (!els.app) {
      return;
    }
    if (state.screen === 'setup') {
      els.app.innerHTML = renderSetupPage();
      renderSetupMemberRows();
      return;
    }
    if (state.screen === 'login') {
      els.app.innerHTML = renderLoginPage();
      return;
    }
    if (state.screen === 'fatal') {
      els.app.innerHTML = '<div class="splash"><img src="/icons/icon-192.png" width="76" height="76" alt="">' +
        '<h1 class="splash-title">Keine Verbindung</h1>' +
        '<p class="splash-text">' + esc(state.fatalMessage) + '</p>' +
        '<button type="button" class="btn btn-primary" data-action="reload-app">' + icon('refresh') + 'Erneut versuchen</button></div>';
      return;
    }
    if (state.screen === 'app') {
      if (!state.ready) {
        renderSplash();
        return;
      }
      renderApp();
      return;
    }
    renderSplash();
  }

  function renderSplash() {
    els.app.innerHTML = '<div class="splash"><img src="/icons/icon-192.png" width="76" height="76" alt="">' +
      '<h1 class="splash-title">Kleeblatt</h1>' +
      '<p class="splash-text">Euer Familienkalender wird geladen …</p>' +
      '<div class="splash-dots" aria-hidden="true"><span></span><span></span><span></span></div></div>';
  }

  function renderAuthPage(cardHtml, headline) {
    return '<div class="auth-page">' +
      '<section class="auth-hero" aria-label="Über Kleeblatt">' +
        '<div class="auth-brand"><img src="/icons/icon-192.png" alt=""><span class="auth-brand-name">Kleeblatt</span></div>' +
        '<div class="auth-hero-body">' +
          '<div class="auth-hero-kicker">Euer eigener Familienkalender</div>' +
          '<h1 class="auth-hero-title">' + headline + '</h1>' +
          '<p class="auth-hero-text">Alle Termine, Ferien und Feiertage an einem Ort – auf dem Küchentablet, auf jedem Handy und auf Wunsch als App.</p>' +
          '<ul class="auth-features">' +
            '<li>' + icon('check') + 'Automatisch alle Schulferien und Feiertage für euer Bundesland</li>' +
            '<li>' + icon('check') + 'Tablet, Handy, Web-App und Kalender-Abos</li>' +
            '<li>' + icon('check') + 'Eure Daten bleiben auf eurem eigenen Gerät</li>' +
          '</ul>' +
        '</div>' +
        '<div class="auth-hero-foot">Für zu Hause gemacht · Kleeblatt Familienkalender</div>' +
      '</section>' +
      '<section class="auth-card-wrap"><div class="auth-card">' + cardHtml + '</div></section>' +
    '</div>';
  }

  function renderSetupPage() {
    var card = '<div class="auth-kicker">In wenigen Minuten startklar</div>' +
      '<h2 class="auth-title">Euren Familienkalender einrichten</h2>' +
      '<p class="auth-sub">Legt Familienname, Bundesland und Passwort fest.</p>' +
      '<form id="setup-form" class="auth-form" novalidate>' +
        '<div class="form-error" id="setup-error" role="alert"></div>' +
        '<div class="field">' +
          '<label class="field-label" for="setup-family">Familienname</label>' +
          '<input class="input" id="setup-family" type="text" maxlength="60" placeholder="z. B. Familie Müller" autocomplete="organization" autocapitalize="words" required>' +
        '</div>' +
        '<div class="field">' +
          '<label class="field-label" for="setup-state">Bundesland</label>' +
          '<div class="select-wrap"><select class="select" id="setup-state">' + stateOptionsHtml('', true) + '</select></div>' +
          '<div class="field-hint">Danach richten sich Feiertage und Schulferien.</div>' +
        '</div>' +
        '<div class="field">' +
          '<span class="field-label">Wer gehört zur Familie?</span>' +
          '<div class="member-setup-list" id="setup-members"></div>' +
          '<button type="button" class="link-btn" data-action="add-setup-member">' + icon('plus') + 'Weitere Person</button>' +
          '<div class="field-hint">Jede Person bekommt eine eigene Farbe – änderbar in den Einstellungen.</div>' +
        '</div>' +
        '<div class="field">' +
          '<label class="field-label" for="setup-password">Familienpasswort</label>' +
          '<input class="input" id="setup-password" type="password" maxlength="200" placeholder="Mindestens 6 Zeichen" autocomplete="new-password" required>' +
        '</div>' +
        '<div class="field">' +
          '<label class="field-label" for="setup-password2">Passwort wiederholen</label>' +
          '<input class="input" id="setup-password2" type="password" maxlength="200" placeholder="Noch einmal eingeben" autocomplete="new-password" required>' +
        '</div>' +
        '<button type="submit" class="btn btn-primary auth-submit" id="setup-submit">Kalender einrichten' + icon('arrow-right', 'icon-after') + '</button>' +
      '</form>' +
      '<p class="auth-foot-hint">Eure Daten bleiben auf diesem Gerät. Kein Konto, keine Cloud, keine Werbung.</p>';
    return renderAuthPage(card, 'Alles, was eure Familie beschäftigt. An einem Ort.');
  }

  var SETUP_PLACEHOLDERS = ['z. B. Mama', 'z. B. Papa', 'z. B. Kind', 'Noch jemand?'];

  function setupMemberRowHtml(index, value) {
    return '<div class="member-setup-row">' +
      '<span class="dot c-' + COLOR_KEYS[index % COLOR_KEYS.length] + '"></span>' +
      '<input class="input" type="text" maxlength="40" placeholder="' + esc(SETUP_PLACEHOLDERS[index] || 'Noch jemand?') + '" autocomplete="off" autocapitalize="words" aria-label="Name der Person ' + (index + 1) + '" value="' + esc(value || '') + '">' +
      '<button type="button" class="mini-btn is-danger" data-action="remove-setup-member" aria-label="Person entfernen" title="Entfernen">' + icon('x') + '</button>' +
    '</div>';
  }

  function renderSetupMemberRows() {
    var wrap = byId('setup-members');
    if (!wrap) {
      return;
    }
    wrap.innerHTML = setupMemberRowHtml(0, '') + setupMemberRowHtml(1, '');
    refreshSetupRows();
  }

  function refreshSetupRows() {
    var rows = document.querySelectorAll('#setup-members .member-setup-row');
    for (var i = 0; i < rows.length; i++) {
      var dot = rows[i].querySelector('.dot');
      if (dot) {
        dot.className = 'dot c-' + COLOR_KEYS[i % COLOR_KEYS.length];
      }
      var input = rows[i].querySelector('input');
      if (input) {
        input.setAttribute('placeholder', SETUP_PLACEHOLDERS[i] || 'Noch jemand?');
        input.setAttribute('aria-label', 'Name der Person ' + (i + 1));
      }
      var remove = rows[i].querySelector('[data-action="remove-setup-member"]');
      if (remove) {
        remove.hidden = rows.length <= 1;
      }
    }
  }

  function addSetupMemberRow() {
    var rows = document.querySelectorAll('#setup-members .member-setup-row');
    if (rows.length >= 12) {
      toast('Mehr als 12 Personen sind bei der Einrichtung nicht nötig.');
      return;
    }
    var wrap = byId('setup-members');
    wrap.insertAdjacentHTML('beforeend', setupMemberRowHtml(rows.length, ''));
    refreshSetupRows();
    var inputs = wrap.querySelectorAll('input');
    if (inputs.length) {
      inputs[inputs.length - 1].focus();
    }
  }

  function removeSetupMemberRow(button) {
    var row = button.parentNode;
    while (row && !(row.classList && row.classList.contains('member-setup-row'))) {
      row = row.parentNode;
    }
    var rows = document.querySelectorAll('#setup-members .member-setup-row');
    if (row && rows.length > 1) {
      row.parentNode.removeChild(row);
      refreshSetupRows();
    }
  }

  function renderLoginPage() {
    var info = state.authInfo || {};
    var title = info.familyName ? esc(info.familyName) : 'Euer Familienkalender';
    var sub = 'Bitte meldet euch mit dem Familienpasswort an, um den Kalender zu öffnen.';
    if (info.stateName) {
      sub = 'Familienkalender für ' + esc(info.stateName) + '. Bitte melde dich mit dem Familienpasswort an.';
    }
    var card = '<div class="auth-kicker">Willkommen zurück</div>' +
      '<h2 class="auth-title">' + title + '</h2>' +
      '<p class="auth-sub">' + sub + '</p>' +
      '<form id="login-form" class="auth-form" novalidate>' +
        '<div class="form-error" id="login-error" role="alert"></div>' +
        '<div class="field">' +
          '<label class="field-label" for="login-password">Familienpasswort</label>' +
          '<input class="input" id="login-password" type="password" maxlength="200" placeholder="Euer Familienpasswort" autocomplete="current-password" required>' +
        '</div>' +
        '<button type="submit" class="btn btn-primary auth-submit" id="login-submit">Anmelden' + icon('arrow-right', 'icon-after') + '</button>' +
      '</form>' +
      '<p class="auth-foot-hint">Passwort vergessen? Dann auf dem Tablet in Termux <strong>python server.py --reset-password</strong> ausführen.</p>';
    return renderAuthPage(card, 'Schön, dass ihr da seid.');
  }

  function submitSetup(form) {
    var btn = byId('setup-submit');
    var errorId = 'setup-error';
    clearFormMessage(errorId);
    var family = byId('setup-family').value.trim();
    var stateCode = byId('setup-state').value;
    var password = byId('setup-password').value;
    var password2 = byId('setup-password2').value;
    var rows = form.querySelectorAll('#setup-members input');
    var members = [];
    for (var i = 0; i < rows.length; i++) {
      var name = rows[i].value.trim();
      if (name) {
        members.push({ name: name });
      }
    }
    if (!family) {
      showFormError(errorId, 'Bitte einen Familiennamen eingeben.');
      byId('setup-family').focus();
      return;
    }
    if (!stateCode) {
      showFormError(errorId, 'Bitte euer Bundesland auswählen.');
      byId('setup-state').focus();
      return;
    }
    if (!members.length) {
      showFormError(errorId, 'Bitte mindestens eine Person eintragen.');
      rows[0].focus();
      return;
    }
    if (password.length < 6) {
      showFormError(errorId, 'Das Passwort muss mindestens 6 Zeichen lang sein.');
      byId('setup-password').focus();
      return;
    }
    if (password !== password2) {
      showFormError(errorId, 'Die beiden Passwörter stimmen nicht überein.');
      byId('setup-password2').focus();
      return;
    }
    setBusy(btn, true, 'Wird eingerichtet …');
    request('POST', '/api/setup', {
      familyName: family,
      state: stateCode,
      password: password,
      members: members
    }).then(function (data) {
      enterApp(data.app);
    }, function (err) {
      setBusy(btn, false);
      showFormError(errorId, err.message);
    });
  }

  function submitLogin(form) {
    var btn = byId('login-submit');
    var errorId = 'login-error';
    clearFormMessage(errorId);
    var input = byId('login-password');
    var password = input.value;
    if (!password) {
      showFormError(errorId, 'Bitte das Familienpasswort eingeben.');
      input.focus();
      return;
    }
    setBusy(btn, true, 'Einen Moment …');
    request('POST', '/api/login', { password: password }).then(function (data) {
      enterApp(data.app);
    }, function (err) {
      setBusy(btn, false);
      showFormError(errorId, err.message);
      input.focus();
      input.select();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Daten laden                                                         */
  /* ------------------------------------------------------------------ */

  function loadMonth(opts) {
    opts = opts || {};
    var isSilent = !!opts.silent;
    var seq = ++state.loadSeq;
    var grid = buildMonthGrid(state.viewYear, state.viewMonth);
    var startIso = isoDate(grid[0]);
    var endIso = isoDate(grid[grid.length - 1]);
    var years = [];
    for (var i = 0; i < grid.length; i++) {
      var y = grid[i].getFullYear();
      if (years.indexOf(y) === -1) {
        years.push(y);
      }
    }

    if (!isSilent) {
      state.gridDays = grid;
      state.eventsByDate = {};
      state.holidaysByDate = {};
      state.loading = true;
      if (state.ready) {
        renderApp();
      }
    }

    if (opts.forceHoliday) {
      for (var k = 0; k < years.length; k++) {
        delete state.holidayCache[years[k]];
      }
      state.holidayStale = false;
    }

    var eventsRequest = api('GET', '/api/events?start=' + startIso + '&end=' + endIso).then(function (data) {
      return { ok: true, events: data.events || [] };
    }, function (err) {
      return { ok: false, error: err };
    });

    var holidayRequests = years.map(function (year) {
      var cached = state.holidayCache[year];
      if (!opts.forceHoliday && cached && cached.state === state.app.state) {
        return Promise.resolve({ ok: true, year: year, data: cached });
      }
      return api('GET', '/api/holidays?year=' + year).then(function (data) {
        return { ok: true, year: year, data: data };
      }, function (err) {
        return { ok: false, year: year, error: err };
      });
    });

    return Promise.all([eventsRequest, Promise.all(holidayRequests)]).then(function (results) {
      if (seq !== state.loadSeq) {
        return;
      }
      var evResult = results[0];
      var holResults = results[1];
      state.gridDays = grid;
      if (evResult.ok) {
        state.events = evResult.events;
        state.eventsError = '';
      } else if (!isSilent) {
        state.eventsError = evResult.error.message || 'Termine konnten nicht geladen werden.';
      }

      var failedHolidayMessage = '';
      var anyHolidayOk = false;
      var stale = false;
      for (var h = 0; h < holResults.length; h++) {
        var hr = holResults[h];
        if (hr.ok) {
          state.holidayCache[hr.year] = hr.data;
          anyHolidayOk = true;
          if (hr.data.cache && hr.data.cache.stale) {
            stale = true;
          }
        } else {
          failedHolidayMessage = hr.error.message || 'Feiertage und Ferien konnten nicht geladen werden.';
        }
      }
      if (failedHolidayMessage) {
        if (!isSilent || opts.forceHoliday) {
          state.holidayError = failedHolidayMessage;
        }
      } else if (anyHolidayOk) {
        state.holidayError = '';
      }
      state.holidayStale = stale;
      state.loading = false;
      state.ready = true;
      rebuildDerived();
      if (state.screen === 'app') {
        renderApp();
      }
    });
  }

  function loadUpcoming(silent) {
    var today = todayIso();
    var to = isoDate(addDays(todayDate(), 365));
    var seq = ++state.upcomingSeq;
    return api('GET', '/api/events?start=' + today + '&end=' + to).then(function (data) {
      if (seq !== state.upcomingSeq) {
        return;
      }
      var list = (data.events || []).filter(function (ev) {
        return ev.endDate >= today;
      });
      list.sort(function (a, b) {
        var ka = upcomingKey(a, today);
        var kb = upcomingKey(b, today);
        if (ka < kb) { return -1; }
        if (ka > kb) { return 1; }
        return a.id - b.id;
      });
      state.upcoming = list.slice(0, 4);
      state.upcomingLoaded = true;
      state.upcomingError = '';
      if (state.screen === 'app' && state.ready) {
        renderApp();
      }
    }, function (err) {
      if (seq !== state.upcomingSeq) {
        return;
      }
      state.upcomingLoaded = true;
      if (!silent || !state.upcoming.length) {
        state.upcomingError = err.message || 'Demnächst konnte nicht geladen werden.';
      }
      if (state.screen === 'app' && state.ready) {
        renderApp();
      }
    });
  }

  function upcomingKey(ev, today) {
    var effective = ev.startDate < today ? today : ev.startDate;
    var time = ev.allDay ? '00:00' : (ev.startTime || '00:00');
    return effective + 'T' + time;
  }

  function addEventToDates(ev, fromIso, toIso, map) {
    var current = parseIso(fromIso);
    var end = parseIso(toIso);
    var guard = 0;
    while (current <= end && guard < 60) {
      var key = isoDate(current);
      if (map[key]) {
        map[key].push(ev);
      }
      current = addDays(current, 1);
      guard++;
    }
  }

  function addHolidayPeriods(periods, kind, map, gridStart, gridEnd) {
    if (!periods) {
      return;
    }
    for (var i = 0; i < periods.length; i++) {
      var period = periods[i];
      var start = period.startDate < gridStart ? gridStart : period.startDate;
      var end = period.endDate > gridEnd ? gridEnd : period.endDate;
      if (start > end) {
        continue;
      }
      var current = parseIso(start);
      var last = parseIso(end);
      var guard = 0;
      while (current <= last && guard < 60) {
        var key = isoDate(current);
        if (map[key] && map[key][kind].indexOf(period.name) === -1) {
          map[key][kind].push(period.name);
        }
        current = addDays(current, 1);
        guard++;
      }
    }
  }

  function compareEventsForDay(a, b) {
    var aAll = a.allDay ? 1 : 0;
    var bAll = b.allDay ? 1 : 0;
    if (aAll !== bAll) {
      return bAll - aAll;
    }
    var at = a.allDay ? '' : (a.startTime || '');
    var bt = b.allDay ? '' : (b.startTime || '');
    if (at !== bt) {
      return at < bt ? -1 : 1;
    }
    var atTitle = a.title.toLowerCase();
    var btTitle = b.title.toLowerCase();
    if (atTitle < btTitle) { return -1; }
    if (atTitle > btTitle) { return 1; }
    return a.id - b.id;
  }

  function rebuildDerived() {
    var grid = state.gridDays;
    if (!grid.length) {
      return;
    }
    var gridStart = isoDate(grid[0]);
    var gridEnd = isoDate(grid[grid.length - 1]);
    var eventsByDate = {};
    var holidaysByDate = {};
    for (var i = 0; i < grid.length; i++) {
      var key = isoDate(grid[i]);
      eventsByDate[key] = [];
      holidaysByDate[key] = { 'public': [], school: [] };
    }
    for (var e = 0; e < state.events.length; e++) {
      var ev = state.events[e];
      var start = ev.startDate < gridStart ? gridStart : ev.startDate;
      var end = ev.endDate > gridEnd ? gridEnd : ev.endDate;
      if (start <= end) {
        addEventToDates(ev, start, end, eventsByDate);
      }
    }
    for (var dayKey in eventsByDate) {
      if (Object.prototype.hasOwnProperty.call(eventsByDate, dayKey)) {
        eventsByDate[dayKey].sort(compareEventsForDay);
      }
    }
    if (state.app) {
      for (var year in state.holidayCache) {
        if (!Object.prototype.hasOwnProperty.call(state.holidayCache, year)) {
          continue;
        }
        var data = state.holidayCache[year];
        if (!data || data.state !== state.app.state) {
          continue;
        }
        addHolidayPeriods(data['public'], 'public', holidaysByDate, gridStart, gridEnd);
        addHolidayPeriods(data.school, 'school', holidaysByDate, gridStart, gridEnd);
      }
    }
    state.eventsByDate = eventsByDate;
    state.holidaysByDate = holidaysByDate;
  }

  function refreshCurrent() {
    if (state.screen !== 'app') {
      return;
    }
    loadMonth({ silent: true });
    loadUpcoming(true);
  }

  function startAutoRefresh() {
    if (refreshTimer) {
      return;
    }
    refreshTimer = setInterval(function () {
      if (state.screen === 'app' && state.ready && !state.activeModal && document.visibilityState !== 'hidden') {
        refreshCurrent();
      }
    }, 60000);
  }

  /* ------------------------------------------------------------------ */
  /* App-Ansicht rendern                                                 */
  /* ------------------------------------------------------------------ */

  function renderApp() {
    if (!els.app || state.screen !== 'app' || !state.ready || !state.app) {
      return;
    }
    var today = todayIso();
    var legend = renderLegend();
    var warning = renderWarningHtml();
    var gridHtml = renderCalendarGrid(today);
    var weekdayHtml = '';
    for (var i = 0; i < 7; i++) {
      weekdayHtml += '<div class="weekday' + (i >= 5 ? ' weekend' : '') + '" role="columnheader">' + WEEKDAYS_SHORT[i] + '</div>';
    }

    els.app.innerHTML = '<div class="app-shell">' +
      renderTopbar() +
      '<div class="layout">' +
        '<main class="calendar-wrap">' +
          '<section class="calendar-card" aria-label="Monatskalender">' +
            legend +
            warning +
            '<div class="weekday-row" role="row">' + weekdayHtml + '</div>' +
            '<div class="calendar-grid' + (state.loading ? ' is-loading' : '') + '" role="grid" aria-label="' + esc(MONTHS[state.viewMonth] + ' ' + state.viewYear) + '">' +
              gridHtml +
            '</div>' +
          '</section>' +
        '</main>' +
        '<aside class="sidebar" aria-label="Tagesübersicht und Ausblick">' +
          renderDayCard(state.selectedDate, today) +
          renderUpcoming(today) +
        '</aside>' +
      '</div>' +
      '<button type="button" class="fab" data-action="new-event" aria-label="Neuen Termin eintragen" title="Neuer Termin">' + icon('plus') + '</button>' +
    '</div>';
  }

  function renderTopbar() {
    var app = state.app;
    var fullscreenSupported = supportsFullscreen();
    var fullscreenNow = isFullscreenNow();
    var fullscreenTitle = fullscreenNow ? 'Vollbild beenden' : 'Vollbild';
    return '<header class="topbar">' +
      '<div class="brand">' +
        '<img class="brand-logo" src="/icons/icon-192.png" alt="">' +
        '<div class="brand-text">' +
          '<div class="brand-name">' + esc(app.familyName) + '</div>' +
          '<div class="brand-sub">Familienkalender · ' + esc(app.stateName) + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="top-center">' +
        '<div class="month-controls">' +
          '<div class="month-picker-wrap">' +
            '<div class="month-nav">' +
              '<button type="button" class="icon-btn" data-action="prev-month" aria-label="Vorheriger Monat" title="Vorheriger Monat">' + icon('chevron-left') + '</button>' +
              '<button type="button" class="month-label-btn" data-action="toggle-picker" aria-haspopup="true" aria-expanded="' + (state.pickerOpen ? 'true' : 'false') + '">' +
                '<span class="month-label-main">' + MONTHS[state.viewMonth] + ' ' + state.viewYear + '</span>' + icon('chevron-down') +
              '</button>' +
              '<button type="button" class="icon-btn" data-action="next-month" aria-label="Nächster Monat" title="Nächster Monat">' + icon('chevron-right') + '</button>' +
            '</div>' +
            (state.pickerOpen ? renderPickerHtml() : '') +
          '</div>' +
          '<button type="button" class="btn btn-outline today-btn" data-action="today">Heute</button>' +
        '</div>' +
      '</div>' +
      '<div class="top-actions">' +
        renderAvatarStack(state.members, 4) +
        (fullscreenSupported ? '<button type="button" class="icon-btn fullscreen-btn" data-action="fullscreen" aria-label="' + fullscreenTitle + '" title="' + fullscreenTitle + '">' + icon(fullscreenNow ? 'fullscreen-exit' : 'fullscreen') + '</button>' : '') +
        '<button type="button" class="icon-btn" data-action="open-settings" aria-label="Einstellungen" title="Einstellungen">' + icon('settings') + '</button>' +
        '<button type="button" class="btn btn-primary btn-add" data-action="new-event" aria-label="Neuer Termin" title="Neuer Termin">' + icon('plus') + '<span class="btn-add-label">Termin eintragen</span></button>' +
      '</div>' +
    '</header>';
  }

  function renderPickerHtml() {
    var today = todayDate();
    var todayMonth = today.getFullYear() === state.pickerYear ? today.getMonth() : -1;
    var monthsHtml = '';
    for (var m = 0; m < 12; m++) {
      var cls = 'picker-month';
      if (state.pickerYear === state.viewYear && m === state.viewMonth) {
        cls += ' is-current';
      }
      if (m === todayMonth) {
        cls += ' is-today';
      }
      monthsHtml += '<button type="button" class="' + cls + '" data-action="pick-month" data-month="' + m + '">' + MONTHS[m] + '</button>';
    }
    return '<div class="picker-panel" role="dialog" aria-label="Monat und Jahr auswählen">' +
      '<div class="picker-head">' +
        '<button type="button" class="icon-btn" data-action="picker-prev-year" aria-label="Vorheriges Jahr">' + icon('chevron-left') + '</button>' +
        '<span class="picker-year">' + state.pickerYear + '</span>' +
        '<button type="button" class="icon-btn" data-action="picker-next-year" aria-label="Nächstes Jahr">' + icon('chevron-right') + '</button>' +
      '</div>' +
      '<div class="picker-months">' + monthsHtml + '</div>' +
    '</div>';
  }

  function renderLegend() {
    var html = '<div class="calendar-top">' +
      '<div class="legend" aria-label="Legende">' +
        '<span class="legend-item"><span class="legend-swatch swatch-public"></span>Feiertag</span>' +
        '<span class="legend-item"><span class="legend-swatch swatch-school"></span>Schulferien</span>' +
      '</div>';
    if (state.members.length) {
      html += '<div class="legend-members" aria-label="Personen">';
      for (var i = 0; i < state.members.length; i++) {
        html += '<span class="legend-member c-' + esc(state.members[i].color) + '"><span class="dot"></span>' + esc(state.members[i].name) + '</span>';
      }
      html += '</div>';
    }
    return html + '</div>';
  }

  function renderWarningHtml() {
    if (state.eventsError) {
      return '<div class="holiday-warning" role="status"><span>' + esc(state.eventsError) + '</span>' +
        '<button type="button" data-action="retry-load">Erneut versuchen</button></div>';
    }
    if (state.holidayError) {
      return '<div class="holiday-warning" role="status"><span>' + esc(state.holidayError) + '</span>' +
        '<button type="button" data-action="retry-holidays">Erneut versuchen</button></div>';
    }
    if (state.holidayStale) {
      return '<div class="holiday-warning" role="status"><span>Ferien und Feiertage sind möglicherweise nicht ganz aktuell (gespeicherter Stand).</span>' +
        '<button type="button" data-action="retry-holidays">Aktualisieren</button></div>';
    }
    return '';
  }

  function renderCalendarGrid(today) {
    var grid = state.gridDays.length ? state.gridDays : buildMonthGrid(state.viewYear, state.viewMonth);
    var html = '';
    for (var i = 0; i < grid.length; i++) {
      html += renderDayCell(grid[i], today);
    }
    return html;
  }

  function renderDayCell(date, today) {
    var iso = isoDate(date);
    var outside = date.getMonth() !== state.viewMonth || date.getFullYear() !== state.viewYear;
    var hol = state.holidaysByDate[iso] || { 'public': [], school: [] };
    var evs = state.eventsByDate[iso] || [];
    var classes = ['day-cell'];
    if (outside) { classes.push('is-outside'); }
    if (hol.school.length) { classes.push('is-school'); }
    if (hol['public'].length) { classes.push('is-public'); }
    if (iso === state.selectedDate) { classes.push('is-selected'); }
    var isToday = iso === today;

    var labelHtml = '';
    if (hol['public'].length) {
      labelHtml = '<div class="day-label is-public-label" title="' + esc(hol['public'].join(', ')) + '">' + esc(hol['public'][0]) + '</div>';
    } else if (hol.school.length) {
      labelHtml = '<div class="day-label is-school-label" title="' + esc(hol.school.join(', ')) + '">' + esc(hol.school[0]) + '</div>';
    }

    var pills = '';
    var maxPills = 2;
    for (var p = 0; p < evs.length && p < maxPills; p++) {
      var ev = evs[p];
      var timeHtml = (!ev.allDay && ev.startTime) ? '<span class="pill-time">' + esc(ev.startTime) + '</span>' : '';
      pills += '<button type="button" class="event-pill ' + eventColorClass(ev) + '" data-action="open-event" data-id="' + ev.id + '" title="' + esc(ev.title) + '">' +
        timeHtml + esc(ev.title) + '</button>';
    }
    if (evs.length > maxPills) {
      pills += '<span class="day-more" title="' + (evs.length - maxPills) + ' weitere Termine">+' + (evs.length - maxPills) + '</span>';
    }

    var dots = '';
    var maxDots = 4;
    for (var d = 0; d < evs.length && d < maxDots; d++) {
      dots += '<span class="day-dot ' + eventColorClass(evs[d]) + '"></span>';
    }
    if (evs.length > maxDots) {
      dots += '<span class="day-dots-more">+' + (evs.length - maxDots) + '</span>';
    }

    var ariaLabel = weekdayName(iso) + ', ' + formatDateLong(iso);
    if (hol['public'].length) {
      ariaLabel += '. Feiertag: ' + hol['public'].join(', ');
    }
    if (hol.school.length) {
      ariaLabel += '. Schulferien: ' + hol.school.join(', ');
    }
    if (evs.length) {
      ariaLabel += '. ' + evs.length + ' Termin' + (evs.length === 1 ? '' : 'e') + ': ' + evs.slice(0, 3).map(function (e) { return e.title; }).join(', ');
    } else {
      ariaLabel += '. Keine Termine.';
    }

    return '<div class="' + classes.join(' ') + '" role="gridcell">' +
      '<div class="day-inner" role="button" tabindex="0" data-action="select-day" data-date="' + iso + '" aria-label="' + esc(ariaLabel) + '">' +
        '<div class="day-head"><span class="day-num' + (isToday ? ' today' : '') + '">' + date.getDate() + '</span></div>' +
        labelHtml +
        '<div class="day-dots" aria-hidden="true">' + dots + '</div>' +
        '<div class="day-events">' + pills + '</div>' +
      '</div>' +
    '</div>';
  }

  function renderDayCard(iso, today) {
    if (!iso) {
      return '';
    }
    var d = parseIso(iso);
    var hol = state.holidaysByDate[iso] || { 'public': [], school: [] };
    var evs = state.eventsByDate[iso] || [];
    var chips = '';
    var seen = {};
    var kinds = ['public', 'school'];
    for (var k = 0; k < kinds.length; k++) {
      var list = hol[kinds[k]];
      for (var i = 0; i < list.length; i++) {
        var key = kinds[k] + '|' + list[i];
        if (seen[key]) { continue; }
        seen[key] = true;
        chips += '<span class="holiday-chip ' + (kinds[k] === 'public' ? 'holiday-public' : 'holiday-school') + '">' +
          (kinds[k] === 'public' ? icon('calendar') + ' ' : '') + esc(list[i]) + '</span>';
      }
    }
    var chipsHtml = chips ? '<div class="holiday-chips">' + chips + '</div>' : '';

    var eventsHtml = '';
    if (!evs.length) {
      var freeDay = hol['public'].length || hol.school.length;
      eventsHtml = '<div class="day-empty">' +
        '<div class="day-empty-title">' + (freeDay ? 'Freier Tag – noch nichts geplant.' : 'Noch nichts geplant.') + '</div>' +
        '<div class="day-empty-text">' + (freeDay ? 'Vielleicht wird es ja ein schöner Familientag.' : 'Gönnt euch einen ruhigen Tag – oder tragt etwas Neues ein.') + '</div>' +
      '</div>';
    } else {
      for (var e = 0; e < evs.length; e++) {
        var ev = evs[e];
        var meta = '<span>' + icon('clock') + esc(formatEventTimeMeta(ev)) + '</span>';
        if (ev.location) {
          meta += '<span>' + icon('pin') + esc(ev.location) + '</span>';
        }
        eventsHtml += '<button type="button" class="day-event-btn ' + eventColorClass(ev) + '" data-action="open-event" data-id="' + ev.id + '">' +
          '<span class="day-event-bar"></span>' +
          '<span class="day-event-body">' +
            '<span class="day-event-title">' + esc(ev.title) + '</span>' +
            '<span class="day-event-meta">' + meta + '</span>' +
          '</span>' +
          renderAvatars(ev.memberIds, 4, 'day-event-avatars', 'avatar-sm') +
        '</button>';
      }
    }

    return '<section class="day-card" aria-label="Ausgewählter Tag">' +
      '<div class="day-card-eyebrow">' +
        '<span class="eyebrow-text">Ausgewählter Tag</span>' +
        (iso === today ? '<span class="today-chip">Heute</span>' : '') +
      '</div>' +
      '<div class="day-card-date">' +
        '<span class="day-card-num">' + d.getDate() + '</span>' +
        '<span class="day-card-meta">' +
          '<span class="day-card-month">' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + '</span>' +
          '<span class="day-card-weekday">' + weekdayName(iso) + '</span>' +
        '</span>' +
      '</div>' +
      chipsHtml +
      '<div class="day-card-rule"></div>' +
      '<div class="day-card-events">' + eventsHtml + '</div>' +
      '<button type="button" class="btn btn-cream" data-action="new-event" data-date="' + iso + '">' + icon('plus') + 'Termin hinzufügen</button>' +
    '</section>';
  }

  function renderUpcoming(today) {
    var html = '<section class="upcoming-card" aria-label="Demnächst">' +
      '<div class="side-card-head"><span class="side-title">Demnächst</span><span class="side-sub">Die nächsten Termine</span></div>';
    if (!state.upcomingLoaded) {
      html += '<div class="upcoming-empty">Termine werden geladen …</div>';
    } else if (state.upcomingError && !state.upcoming.length) {
      html += '<div class="upcoming-empty">' + esc(state.upcomingError) + '</div>';
    } else if (!state.upcoming.length) {
      html += '<div class="upcoming-empty">Keine anstehenden Termine. Der Kalender ist frei – vielleicht für etwas Schönes?</div>';
    } else {
      for (var i = 0; i < state.upcoming.length; i++) {
        var ev = state.upcoming[i];
        var ongoing = ev.startDate < today && ev.endDate >= today;
        var effectiveDate = ev.startDate < today ? today : ev.startDate;
        var part = parseIso(effectiveDate);
        var metaText = (ongoing ? 'Läuft noch · ' : '') + formatEventTimeMeta(ev);
        html += '<button type="button" class="upcoming-item" data-action="open-event" data-id="' + ev.id + '">' +
          '<span class="upcoming-date"><span class="upcoming-day">' + part.getDate() + '</span><span class="upcoming-month">' + MONTHS_SHORT[part.getMonth()] + '</span></span>' +
          '<span class="upcoming-body">' +
            '<span class="upcoming-title ' + eventColorClass(ev) + '"><span class="dot"></span>' + esc(ev.title) + '</span>' +
            '<span class="upcoming-meta">' + esc(metaText) + '</span>' +
          '</span>' +
        '</button>';
      }
    }
    return html + '</section>';
  }

  /* ------------------------------------------------------------------ */
  /* Monatsnavigation und Tagesauswahl                                   */
  /* ------------------------------------------------------------------ */

  function goToMonth(year, month, selectedIso) {
    while (month < 0) { month += 12; year -= 1; }
    while (month > 11) { month -= 12; year += 1; }
    var today = todayDate();
    var todayY = today.getFullYear();
    var todayM = today.getMonth();
    state.viewYear = year;
    state.viewMonth = month;
    state.pickerOpen = false;
    if (selectedIso) {
      state.selectedDate = selectedIso;
    } else if (year === todayY && month === todayM) {
      state.selectedDate = todayIso();
    } else {
      state.selectedDate = isoDate(new Date(year, month, 1));
    }
    loadMonth({});
  }

  function goRelativeMonth(delta) {
    var d = new Date(state.viewYear, state.viewMonth + delta, 1);
    goToMonth(d.getFullYear(), d.getMonth());
  }

  function handleDaySelect(dateIso) {
    if (!dateIso) {
      return;
    }
    var d = parseIso(dateIso);
    if (d.getFullYear() !== state.viewYear || d.getMonth() !== state.viewMonth) {
      goToMonth(d.getFullYear(), d.getMonth(), dateIso);
      return;
    }
    state.selectedDate = dateIso;
    renderApp();
  }

  function findEventById(id) {
    var i;
    for (i = 0; i < state.events.length; i++) {
      if (state.events[i].id === id) {
        return state.events[i];
      }
    }
    for (i = 0; i < state.upcoming.length; i++) {
      if (state.upcoming[i].id === id) {
        return state.upcoming[i];
      }
    }
    return null;
  }

  function toggleFullscreen() {
    var doc = document;
    var el = doc.documentElement;
    var fsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (fsEl) {
      var exitFn = doc.exitFullscreen || doc.webkitExitFullscreen;
      if (exitFn) {
        try { exitFn.call(doc); } catch (err) { /* ignorieren */ }
      }
      return;
    }
    var reqFn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (reqFn) {
      try {
        var result = reqFn.call(el);
        if (result && result.catch) {
          result.catch(function () {});
        }
      } catch (err2) { /* ignorieren */ }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Termin-Dialog                                                       */
  /* ------------------------------------------------------------------ */

  function openEventModal(ev, presetDate) {
    if (state.pickerOpen) {
      state.pickerOpen = false;
      renderApp();
    }
    var isEdit = !!ev;
    var startDate = ev ? ev.startDate : (presetDate || state.selectedDate || todayIso());
    var endDate = ev ? ev.endDate : startDate;
    var isTimed = ev ? !ev.allDay : false;
    var startTimeVal = ev && ev.startTime ? ev.startTime : '09:00';
    var endTimeVal = ev && ev.endTime ? ev.endTime : '10:00';
    var title = ev ? ev.title : '';
    var location = ev ? ev.location : '';
    var description = ev ? ev.description : '';

    var memberChips = '';
    if (!state.members.length) {
      memberChips = '<span class="field-hint">Noch keine Personen angelegt. Du kannst sie in den Einstellungen hinzufügen.</span>';
    } else {
      for (var i = 0; i < state.members.length; i++) {
        var member = state.members[i];
        var selected = ev && ev.memberIds && ev.memberIds.indexOf(member.id) !== -1;
        memberChips += '<button type="button" class="member-chip c-' + esc(member.color) + (selected ? ' is-selected' : '') + '" data-action="toggle-member" data-member-id="' + member.id + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
          '<span class="dot"></span>' + esc(member.name) + icon('check', 'chip-check') + '</button>';
      }
    }

    var html = '<div class="modal-backdrop">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<div class="modal-inner">' +
          '<div class="modal-head">' +
            '<div>' +
              '<div class="modal-kicker">' + (isEdit ? 'Termin bearbeiten' : 'Neuer Termin') + '</div>' +
              '<h2 class="modal-title" id="modal-title">' + (isEdit ? 'Was ändert sich?' : 'Was steht an?') + '</h2>' +
            '</div>' +
            '<button type="button" class="modal-close" data-action="close-modal" aria-label="Schließen">' + icon('x') + '</button>' +
          '</div>' +
          '<form id="event-form" novalidate>' +
            '<div class="form-error" id="event-form-error" role="alert"></div>' +
            '<div class="field">' +
              '<label class="field-label" for="event-title">Titel</label>' +
              '<input class="input input-title" id="event-title" type="text" maxlength="120" placeholder="z. B. Zahnarzt, Fußball, Omas Geburtstag" autocomplete="off" value="' + esc(title) + '">' +
            '</div>' +
            '<div class="field">' +
              '<span class="field-label">Wann?</span>' +
              '<div class="segmented" role="group" aria-label="Terminart">' +
                '<button type="button" class="segmented-btn' + (!isTimed ? ' is-active' : '') + '" data-action="set-event-type" data-type="allDay" aria-pressed="' + (!isTimed ? 'true' : 'false') + '">' + icon('calendar') + 'Ganztägig</button>' +
                '<button type="button" class="segmented-btn' + (isTimed ? ' is-active' : '') + '" data-action="set-event-type" data-type="timed" aria-pressed="' + (isTimed ? 'true' : 'false') + '">' + icon('clock') + 'Mit Uhrzeit</button>' +
              '</div>' +
              '<div class="form-row">' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-start-date">Beginn</label>' +
                  '<div class="datetime-flex">' +
                    '<div class="datetime-date"><input class="input" id="event-start-date" type="date" value="' + esc(startDate) + '" aria-label="Beginn-Datum"></div>' +
                    '<div class="datetime-time time-field"' + (!isTimed ? ' hidden' : '') + '><input class="input" id="event-start-time" type="time" value="' + esc(startTimeVal) + '" aria-label="Beginn-Uhrzeit"></div>' +
                  '</div>' +
                '</div>' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-end-date">Ende</label>' +
                  '<div class="datetime-flex">' +
                    '<div class="datetime-date"><input class="input" id="event-end-date" type="date" value="' + esc(endDate) + '" aria-label="Ende-Datum"></div>' +
                    '<div class="datetime-time time-field"' + (!isTimed ? ' hidden' : '') + '><input class="input" id="event-end-time" type="time" value="' + esc(endTimeVal) + '" aria-label="Ende-Uhrzeit"></div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div class="field-hint">Bei ganztägigen Terminen ist das Ende der letzte Tag, an dem der Termin gilt.</div>' +
            '</div>' +
            '<div class="field">' +
              '<span class="field-label">Wer ist dabei?</span>' +
              '<div class="chip-list" id="event-members">' + memberChips + '</div>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="event-location">Ort <span class="optional">(optional)</span></label>' +
              '<input class="input" id="event-location" type="text" maxlength="160" placeholder="z. B. Turnhalle, Praxis" autocomplete="off" value="' + esc(location) + '">' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="event-description">Notiz <span class="optional">(optional)</span></label>' +
              '<textarea class="textarea" id="event-description" maxlength="2000" placeholder="z. B. Was mitbringen, wer holt ab …">' + esc(description) + '</textarea>' +
            '</div>' +
            '<div class="modal-actions">' +
              (isEdit ? '<button type="button" class="btn btn-danger btn-sm" data-action="delete-event" data-id="' + ev.id + '">' + icon('trash') + 'Löschen</button>' : '<span></span>') +
              '<div class="modal-actions-right">' +
                '<button type="button" class="btn btn-ghost" data-action="close-modal">Abbrechen</button>' +
                '<button type="submit" class="btn btn-primary" id="event-save-btn">' + (isEdit ? 'Änderungen speichern' : 'Termin speichern') + '</button>' +
              '</div>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>' +
    '</div>';

    state.activeModal = 'event';
    state.editingEventId = isEdit ? ev.id : null;
    els.modalRoot.innerHTML = html;
    document.body.classList.add('modal-open');
    if (!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) {
      setTimeout(function () {
        var titleInput = byId('event-title');
        if (titleInput) {
          titleInput.focus();
        }
      }, 40);
    }
  }

  function closeModal() {
    if (!els.modalRoot) {
      return;
    }
    els.modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
    state.activeModal = null;
    state.editingEventId = null;
    state.settingsUi = null;
  }

  function setEventFormType(type) {
    var timed = type === 'timed';
    var form = byId('event-form');
    if (!form) {
      return;
    }
    var buttons = form.querySelectorAll('.segmented-btn');
    for (var i = 0; i < buttons.length; i++) {
      var active = buttons[i].getAttribute('data-type') === type;
      if (active) {
        buttons[i].classList.add('is-active');
      } else {
        buttons[i].classList.remove('is-active');
      }
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    var timeFields = form.querySelectorAll('.time-field');
    for (var t = 0; t < timeFields.length; t++) {
      timeFields[t].hidden = !timed;
    }
    if (timed) {
      var startTime = byId('event-start-time');
      var endTime = byId('event-end-time');
      if (startTime && !startTime.value) { startTime.value = '09:00'; }
      if (endTime && !endTime.value) { endTime.value = '10:00'; }
      var startDate = byId('event-start-date');
      var endDate = byId('event-end-date');
      if (startDate && endDate && startDate.value && (!endDate.value || endDate.value < startDate.value)) {
        endDate.value = startDate.value;
      }
    }
  }

  function submitEventForm(form) {
    var errorId = 'event-form-error';
    clearFormMessage(errorId);
    var btn = byId('event-save-btn');
    var titleInput = byId('event-title');
    var title = titleInput ? titleInput.value.trim() : '';
    var activeType = form.querySelector('.segmented-btn.is-active');
    var type = activeType ? activeType.getAttribute('data-type') : 'allDay';
    var timed = type === 'timed';
    var startDate = byId('event-start-date').value;
    var endDate = byId('event-end-date').value;
    var startTime = timed ? byId('event-start-time').value : null;
    var endTime = timed ? byId('event-end-time').value : null;
    var location = byId('event-location').value.trim();
    var description = byId('event-description').value.trim();

    if (!title) {
      showFormError(errorId, 'Bitte einen Titel eingeben.');
      if (titleInput) { titleInput.focus(); }
      return;
    }
    if (!startDate) {
      showFormError(errorId, 'Bitte ein Beginn-Datum wählen.');
      byId('event-start-date').focus();
      return;
    }
    if (!endDate) {
      showFormError(errorId, 'Bitte ein Ende-Datum wählen.');
      byId('event-end-date').focus();
      return;
    }
    if (timed && (!startTime || !endTime)) {
      showFormError(errorId, 'Bitte Beginn- und Endzeit angeben.');
      return;
    }
    if (endDate < startDate) {
      showFormError(errorId, 'Das Ende darf nicht vor dem Beginn liegen.');
      return;
    }
    if (timed && endDate === startDate && endTime <= startTime) {
      showFormError(errorId, 'Das Ende muss nach dem Beginn liegen.');
      return;
    }

    var selectedChips = form.querySelectorAll('#event-members .member-chip.is-selected');
    var memberIds = [];
    for (var i = 0; i < selectedChips.length; i++) {
      memberIds.push(parseInt(selectedChips[i].getAttribute('data-member-id'), 10));
    }

    var payload = {
      title: title,
      description: description,
      location: location,
      allDay: !timed,
      startDate: startDate,
      startTime: timed ? startTime : null,
      endDate: endDate,
      endTime: timed ? endTime : null,
      memberIds: memberIds
    };

    var editingId = state.editingEventId;
    var method = editingId ? 'PUT' : 'POST';
    var url = editingId ? '/api/events/' + editingId : '/api/events';
    setBusy(btn, true, 'Speichern …');
    api(method, url, payload).then(function () {
      closeModal();
      toast(editingId ? 'Termin geändert.' : 'Termin gespeichert.');
      refreshCurrent();
    }, function (err) {
      setBusy(btn, false);
      showFormError(errorId, err.message);
    });
  }

  function deleteCurrentEvent(id, btn) {
    if (!window.confirm('Diesen Termin wirklich löschen?')) {
      return;
    }
    setBusy(btn, true, 'Löschen …');
    api('DELETE', '/api/events/' + id).then(function () {
      closeModal();
      toast('Termin gelöscht.');
      refreshCurrent();
    }, function (err) {
      setBusy(btn, false);
      showFormError('event-form-error', err.message);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Einstellungen                                                       */
  /* ------------------------------------------------------------------ */

  function nextMemberColor() {
    var counts = {};
    for (var c = 0; c < COLOR_KEYS.length; c++) {
      counts[COLOR_KEYS[c]] = 0;
    }
    for (var i = 0; i < state.members.length; i++) {
      var color = state.members[i].color;
      if (Object.prototype.hasOwnProperty.call(counts, color)) {
        counts[color]++;
      }
    }
    for (var k = 0; k < COLOR_KEYS.length; k++) {
      if (counts[COLOR_KEYS[k]] === 0) {
        return COLOR_KEYS[k];
      }
    }
    var best = COLOR_KEYS[0];
    for (var m = 1; m < COLOR_KEYS.length; m++) {
      if (counts[COLOR_KEYS[m]] < counts[best]) {
        best = COLOR_KEYS[m];
      }
    }
    return best;
  }

  function swatchButtonsHtml(selectedKey, action) {
    var html = '';
    for (var i = 0; i < COLOR_KEYS.length; i++) {
      var key = COLOR_KEYS[i];
      var selected = key === selectedKey;
      html += '<button type="button" class="swatch-btn c-' + key + (selected ? ' is-selected' : '') + '" data-action="' + action + '" data-color="' + key + '" aria-label="' + esc(COLOR_LABELS[key]) + '" aria-pressed="' + (selected ? 'true' : 'false') + '" title="' + esc(COLOR_LABELS[key]) + '">' + icon('check') + '</button>';
    }
    return html;
  }

  function openSettingsModal(tab) {
    if (state.pickerOpen) {
      state.pickerOpen = false;
      renderApp();
    }
    state.settingsUi = {
      tab: tab || 'family',
      editingId: null,
      editColor: null,
      newColor: nextMemberColor()
    };
    state.activeModal = 'settings';
    var tabs = [
      ['family', 'Familie'],
      ['members', 'Personen'],
      ['access', 'Zugang'],
      ['app', 'App & Kalender']
    ];
    var tabsHtml = '';
    for (var i = 0; i < tabs.length; i++) {
      tabsHtml += '<button type="button" class="tab-btn' + (tabs[i][0] === state.settingsUi.tab ? ' is-active' : '') + '" role="tab" data-action="settings-tab" data-tab="' + tabs[i][0] + '" aria-selected="' + (tabs[i][0] === state.settingsUi.tab ? 'true' : 'false') + '">' + tabs[i][1] + '</button>';
    }
    els.modalRoot.innerHTML = '<div class="modal-backdrop">' +
      '<div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<div class="modal-inner">' +
          '<div class="modal-head">' +
            '<div>' +
              '<div class="modal-kicker">Einstellungen</div>' +
              '<h2 class="modal-title" id="modal-title">Eure Familie, euer Kalender</h2>' +
            '</div>' +
            '<button type="button" class="modal-close" data-action="close-modal" aria-label="Schließen">' + icon('x') + '</button>' +
          '</div>' +
          '<div class="tabs" role="tablist">' + tabsHtml + '</div>' +
          '<div id="settings-body"></div>' +
        '</div>' +
      '</div>' +
    '</div>';
    document.body.classList.add('modal-open');
    renderSettingsBody();
  }

  function renderSettingsBody() {
    var body = byId('settings-body');
    if (!body || !state.settingsUi) {
      return;
    }
    var tabButtons = document.querySelectorAll('#modal-root .tab-btn');
    for (var i = 0; i < tabButtons.length; i++) {
      var active = tabButtons[i].getAttribute('data-tab') === state.settingsUi.tab;
      if (active) {
        tabButtons[i].classList.add('is-active');
      } else {
        tabButtons[i].classList.remove('is-active');
      }
      tabButtons[i].setAttribute('aria-selected', active ? 'true' : 'false');
    }
    if (state.settingsUi.tab === 'family') {
      body.innerHTML = renderFamilyTab();
    } else if (state.settingsUi.tab === 'members') {
      body.innerHTML = renderMembersTab();
    } else if (state.settingsUi.tab === 'access') {
      body.innerHTML = renderAccessTab();
    } else {
      body.innerHTML = renderAppTab();
    }
  }

  function renderFamilyTab() {
    var app = state.app;
    return '<form id="settings-general-form" novalidate>' +
      '<h3 class="settings-section-title">Familie &amp; Bundesland</h3>' +
      '<p class="settings-section-desc">Der Familienname erscheint überall im Kalender. Feiertage und Schulferien richten sich nach dem gewählten Bundesland und werden für jedes Jahr automatisch geladen.</p>' +
      '<div class="form-error" id="settings-general-error" role="alert"></div>' +
      '<div class="field">' +
        '<label class="field-label" for="settings-family-name">Familienname</label>' +
        '<input class="input" id="settings-family-name" type="text" maxlength="60" value="' + esc(app.familyName) + '" autocomplete="organization" autocapitalize="words">' +
      '</div>' +
      '<div class="field">' +
        '<label class="field-label" for="settings-state">Bundesland</label>' +
        '<div class="select-wrap"><select class="select" id="settings-state">' + stateOptionsHtml(app.state, false) + '</select></div>' +
        '<div class="field-hint">Beim Wechsel werden die passenden Feiertage und Schulferien neu geladen. Bereits eingetragene Termine bleiben erhalten.</div>' +
      '</div>' +
      '<div class="modal-actions"><span></span><div class="modal-actions-right"><button type="submit" class="btn btn-primary" id="settings-general-submit">Speichern</button></div></div>' +
    '</form>';
  }

  function renderMembersTab() {
    var ui = state.settingsUi;
    var rows = '';
    if (!state.members.length) {
      rows = '<p class="field-hint">Noch keine Personen angelegt. Füge unten die erste Person hinzu.</p>';
    } else {
      for (var i = 0; i < state.members.length; i++) {
        var m = state.members[i];
        if (ui.editingId === m.id) {
          rows += '<div class="member-edit-box">' +
            '<div class="add-member-title">Person bearbeiten</div>' +
            '<input class="input" id="member-edit-name" type="text" maxlength="40" value="' + esc(m.name) + '" aria-label="Name" autocomplete="off" autocapitalize="words">' +
            '<div class="swatches" data-swatches="edit">' + swatchButtonsHtml(ui.editColor || m.color, 'select-edit-color') + '</div>' +
            '<div class="member-edit-actions">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-edit-member">Abbrechen</button>' +
              '<button type="button" class="btn btn-primary btn-sm" data-action="save-member-edit" data-id="' + m.id + '">Speichern</button>' +
            '</div>' +
            '<div class="form-error" id="member-edit-error" role="alert"></div>' +
          '</div>';
        } else {
          rows += '<div class="member-row">' +
            avatarHtml(m, '') +
            '<span class="member-row-name">' + esc(m.name) + '</span>' +
            '<span class="member-row-actions">' +
              '<button type="button" class="mini-btn" data-action="edit-member" data-id="' + m.id + '" aria-label="' + esc(m.name) + ' bearbeiten" title="Bearbeiten">' + icon('edit') + '</button>' +
              '<button type="button" class="mini-btn is-danger" data-action="delete-member" data-id="' + m.id + '" aria-label="' + esc(m.name) + ' entfernen" title="Entfernen">' + icon('trash') + '</button>' +
            '</span>' +
          '</div>';
        }
      }
    }
    return '<h3 class="settings-section-title">Personen</h3>' +
      '<p class="settings-section-desc">Jede Person hat ihre eigene Farbe. So seht ihr im Kalender auf einen Blick, wer bei welchem Termin dabei ist.</p>' +
      '<div class="members-list">' + rows + '</div>' +
      '<div class="add-member-box">' +
        '<div class="add-member-title">Neue Person hinzufügen</div>' +
        '<div class="add-member-form">' +
          '<input class="input" id="new-member-name" type="text" maxlength="40" placeholder="Name, z. B. Oma" autocomplete="off" autocapitalize="words" aria-label="Name der neuen Person">' +
          '<div class="swatches" data-swatches="new">' + swatchButtonsHtml(ui.newColor, 'select-new-color') + '</div>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="add-member">' + icon('plus') + 'Hinzufügen</button>' +
        '</div>' +
        '<div class="form-error" id="member-error" role="alert"></div>' +
      '</div>';
  }

  function renderAccessTab() {
    return '<form id="settings-password-form" novalidate>' +
      '<h3 class="settings-section-title">Zugang</h3>' +
      '<p class="settings-section-desc">Mit diesem Familienpasswort meldet sich die ganze Familie an. Wenn du es änderst, werden alle anderen Geräte abgemeldet.</p>' +
      '<div class="form-error" id="settings-password-error" role="alert"></div>' +
      '<div class="form-success" id="settings-password-success" role="status"></div>' +
      '<div class="field">' +
        '<label class="field-label" for="pw-current">Aktuelles Passwort</label>' +
        '<input class="input" id="pw-current" type="password" maxlength="200" autocomplete="current-password">' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="form-col"><div class="field">' +
          '<label class="field-label" for="pw-new">Neues Passwort</label>' +
          '<input class="input" id="pw-new" type="password" maxlength="200" placeholder="Mindestens 6 Zeichen" autocomplete="new-password">' +
        '</div></div>' +
        '<div class="form-col"><div class="field">' +
          '<label class="field-label" for="pw-repeat">Neues Passwort wiederholen</label>' +
          '<input class="input" id="pw-repeat" type="password" maxlength="200" autocomplete="new-password">' +
        '</div></div>' +
      '</div>' +
      '<div class="modal-actions"><span></span><div class="modal-actions-right"><button type="submit" class="btn btn-primary" id="pw-submit">Passwort ändern</button></div></div>' +
    '</form>' +
    '<div class="settings-danger-zone">' +
      '<div><div class="danger-title">Gerät abmelden</div><div class="danger-text">Beendet die Anmeldung nur auf diesem Gerät.</div></div>' +
      '<button type="button" class="btn btn-outline btn-sm" data-action="logout">Abmelden</button>' +
    '</div>';
  }

  function renderAppTab() {
    var origin = window.location.origin;
    var token = state.app.calendarToken || '';
    var base = origin + '/calendar/' + encodeURIComponent(token) + '.ics';
    var plainUrl = base;
    var holidayUrl = base + '?holidays=1';
    var standalone = isStandaloneMode();
    var secure = window.isSecureContext !== false;
    var host = window.location.hostname;
    var isLocalHost = host === '127.0.0.1' || host === 'localhost';
    var isZrokHost = /\.zrok\.io$/i.test(host);
    var installButton = deferredInstallPrompt ? '<button type="button" class="btn btn-primary btn-sm" data-action="install-app">' + icon('download') + 'App installieren</button>' : '';

    var installHtml = '<h3 class="settings-section-title">Kleeblatt als App</h3>' +
      '<p class="settings-section-desc">Legt Kleeblatt auf eurem Handy oder Tablet auf den Startbildschirm. Dann öffnet es sich wie eine eigene App – ohne Browserleiste und mit eigenem Icon.</p>' +
      '<div class="app-install-card">' +
        '<img class="app-install-icon" src="/icons/icon-192.png" alt="">' +
        '<div class="app-install-text">' +
          '<div class="app-install-title">Kleeblatt aufs Gerät</div>' +
          '<div class="app-install-sub">' + (standalone ? 'Die App ist auf diesem Gerät bereits geöffnet.' : 'Schneller Zugriff auf den Familienkalender – überall dabei.') + '</div>' +
        '</div>' +
        installButton +
      '</div>';
    if (!standalone) {
      installHtml += '<div class="install-steps">' +
        '<div class="install-step"><div class="install-step-title">Android (Chrome)</div><p>Menü <strong>⋮</strong> öffnen → <strong>App installieren</strong> (oder „Zum Startbildschirm hinzufügen“).</p></div>' +
        '<div class="install-step"><div class="install-step-title">iPhone &amp; iPad (Safari)</div><p>Teilen-Symbol antippen → <strong>Zum Home-Bildschirm</strong> → „Öffnen als Web-App“ einschalten.</p></div>' +
      '</div>';
    }
    if (!secure) {
      installHtml += '<div class="info-box">' + icon('info') + '<span>Hinweis: Damit die App-Installation auf Handys angeboten wird, braucht die Seite eine HTTPS-Adresse. Über die WLAN-Adresse funktioniert Kleeblatt im Browser ganz normal. Auf dem Tablet selbst (127.0.0.1) oder mit HTTPS klappt auch die Installation als App.</span></div>';
    }
    if (isZrokHost && !standalone) {
      installHtml += '<div class="info-box">' + icon('info') + '<span>Beim ersten Öffnen über eure Internetadresse kann eine englische zrok-Hinweisseite erscheinen. Tippt dort auf „Visit Share“ – danach erscheint Kleeblatt. Beim späteren Start als App ist die Seite normalerweise nicht mehr zu sehen.</span></div>';
    }

    var calendarHtml = '<div class="settings-section">' +
      '<h3 class="settings-section-title">In Kalender-Apps abonnieren</h3>' +
      '<p class="settings-section-desc">Ihr könnt euren Familienkalender zusätzlich in Apple Kalender, Google Kalender oder anderen Kalender-Apps abonnieren. Die Abos aktualisieren sich automatisch und sind schreibgeschützt. Neue Termine tragt ihr in Kleeblatt ein – sie erscheinen dann auch im Abo.</p>' +
      '<div class="copy-row">' +
        '<div class="copy-label">Nur Familientermine</div>' +
        '<div class="copy-control">' +
          '<input class="input copy-input" type="text" readonly value="' + esc(plainUrl) + '" aria-label="Link nur Familientermine">' +
          '<button type="button" class="btn btn-outline btn-sm" data-action="copy-url" data-copy="' + esc(plainUrl) + '">' + icon('copy') + 'Kopieren</button>' +
        '</div>' +
      '</div>' +
      '<div class="copy-row">' +
        '<div class="copy-label">Familientermine mit Feiertagen &amp; Schulferien</div>' +
        '<div class="copy-control">' +
          '<input class="input copy-input" type="text" readonly value="' + esc(holidayUrl) + '" aria-label="Link mit Feiertagen und Schulferien">' +
          '<button type="button" class="btn btn-outline btn-sm" data-action="copy-url" data-copy="' + esc(holidayUrl) + '">' + icon('copy') + 'Kopieren</button>' +
        '</div>' +
      '</div>' +
      '<div class="field-hint">In Apple Kalender und vielen Kalender-Apps: „Kalenderabo“ bzw. „Per URL“ hinzufügen und die URL einfügen. Google Kalender lädt Abos von seinen Servern – die URL muss dafür aus dem Internet erreichbar sein. Zum Eintragen nutzt ihr die Kleeblatt-App oder das Web.</div>' +
      (isLocalHost ? '<div class="info-box">' + icon('info') + '<span>Du hast die Einstellungen über 127.0.0.1 geöffnet. Für Handys im WLAN musst du in den Links 127.0.0.1 durch die WLAN-Adresse des Tablets ersetzen. Die Adresse steht beim Start in Termux.</span></div>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm btn-regenerate" data-action="regenerate-token">Abo-Links erneuern (alte werden ungültig)</button>' +
    '</div>';

    return installHtml + calendarHtml;
  }

  function submitGeneralSettings(form) {
    var btn = byId('settings-general-submit');
    clearFormMessage('settings-general-error');
    var family = byId('settings-family-name').value.trim();
    var stateCode = byId('settings-state').value;
    if (!family) {
      showFormError('settings-general-error', 'Bitte einen Familiennamen eingeben.');
      return;
    }
    var previousState = state.app.state;
    setBusy(btn, true, 'Speichern …');
    api('PUT', '/api/settings', { familyName: family, state: stateCode }).then(function (data) {
      state.app = data.app;
      state.members = data.app.members || [];
      renderSettingsBody();
      if (data.app.state !== previousState) {
        state.holidayCache = {};
        state.holidayError = '';
        state.holidayStale = false;
        state.eventsError = '';
        loadMonth({ forceHoliday: true });
      } else {
        renderApp();
      }
      toast('Einstellungen gespeichert.');
    }, function (err) {
      setBusy(btn, false);
      showFormError('settings-general-error', err.message);
    });
  }

  function submitPasswordForm(form) {
    var btn = byId('pw-submit');
    clearFormMessage('settings-password-error');
    clearFormMessage('settings-password-success');
    var current = byId('pw-current').value;
    var next = byId('pw-new').value;
    var repeat = byId('pw-repeat').value;
    if (!current) {
      showFormError('settings-password-error', 'Bitte das aktuelle Passwort eingeben.');
      return;
    }
    if (next.length < 6) {
      showFormError('settings-password-error', 'Das neue Passwort muss mindestens 6 Zeichen lang sein.');
      return;
    }
    if (next !== repeat) {
      showFormError('settings-password-error', 'Die beiden neuen Passwörter stimmen nicht überein.');
      return;
    }
    setBusy(btn, true, 'Wird geändert …');
    api('PUT', '/api/password', { currentPassword: current, newPassword: next }).then(function () {
      setBusy(btn, false);
      form.reset();
      showFormSuccess('settings-password-success', 'Passwort geändert. Andere Geräte wurden abgemeldet.');
    }, function (err) {
      setBusy(btn, false);
      showFormError('settings-password-error', err.message);
    });
  }

  function applyMembers(members) {
    state.members = members || [];
    if (state.app) {
      state.app.members = state.members;
    }
  }

  function addMemberFromSettings() {
    var input = byId('new-member-name');
    var errorId = 'member-error';
    clearFormMessage(errorId);
    if (!input) {
      return;
    }
    var name = input.value.trim();
    if (!name) {
      showFormError(errorId, 'Bitte einen Namen eingeben.');
      input.focus();
      return;
    }
    var btn = document.querySelector('[data-action="add-member"]');
    setBusy(btn, true, 'Einen Moment …');
    api('POST', '/api/members', { name: name, color: state.settingsUi.newColor }).then(function (data) {
      applyMembers(data.members);
      state.settingsUi.newColor = nextMemberColor();
      renderSettingsBody();
      renderApp();
      toast('Person hinzugefügt.');
      if (!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) {
        var newInput = byId('new-member-name');
        if (newInput) { newInput.focus(); }
      }
    }, function (err) {
      setBusy(btn, false);
      showFormError(errorId, err.message);
    });
  }

  function startEditMember(id) {
    var member = findMember(id);
    if (!member) {
      return;
    }
    state.settingsUi.editingId = id;
    state.settingsUi.editColor = member.color;
    renderSettingsBody();
    var input = byId('member-edit-name');
    if (input) {
      input.focus();
      input.select();
    }
  }

  function saveMemberEdit(id) {
    var errorId = 'member-edit-error';
    clearFormMessage(errorId);
    var input = byId('member-edit-name');
    var name = input ? input.value.trim() : '';
    if (!name) {
      showFormError(errorId, 'Bitte einen Namen eingeben.');
      if (input) { input.focus(); }
      return;
    }
    var btn = document.querySelector('[data-action="save-member-edit"]');
    setBusy(btn, true, 'Speichern …');
    api('PUT', '/api/members/' + id, { name: name, color: state.settingsUi.editColor }).then(function (data) {
      applyMembers(data.members);
      state.settingsUi.editingId = null;
      state.settingsUi.editColor = null;
      renderSettingsBody();
      renderApp();
      refreshCurrent();
      toast('Person gespeichert.');
    }, function (err) {
      setBusy(btn, false);
      showFormError(errorId, err.message);
    });
  }

  function deleteMember(id) {
    var member = findMember(id);
    if (!member) {
      return;
    }
    if (!window.confirm('„' + member.name + '“ wirklich entfernen? Termine bleiben erhalten, verlieren aber die Zuordnung zu dieser Person.')) {
      return;
    }
    var btn = document.querySelector('[data-action="delete-member"][data-id="' + id + '"]');
    if (btn) {
      btn.disabled = true;
    }
    api('DELETE', '/api/members/' + id).then(function (data) {
      applyMembers(data.members);
      if (state.settingsUi && state.settingsUi.editingId === id) {
        state.settingsUi.editingId = null;
        state.settingsUi.editColor = null;
      }
      if (state.settingsUi) {
        state.settingsUi.newColor = nextMemberColor();
      }
      renderSettingsBody();
      renderApp();
      refreshCurrent();
      toast('Person entfernt.');
    }, function (err) {
      if (btn) {
        btn.disabled = false;
      }
      var errorId = state.settingsUi && state.settingsUi.editingId === id ? 'member-edit-error' : 'member-error';
      showFormError(errorId, err.message);
    });
  }

  function selectSwatch(button) {
    var color = button.getAttribute('data-color');
    var action = button.getAttribute('data-action');
    if (!state.settingsUi || !COLOR_LABELS[color]) {
      return;
    }
    if (action === 'select-edit-color') {
      state.settingsUi.editColor = color;
    } else {
      state.settingsUi.newColor = color;
    }
    var container = button.parentNode;
    var buttons = container.querySelectorAll('.swatch-btn');
    for (var i = 0; i < buttons.length; i++) {
      var selected = buttons[i].getAttribute('data-color') === color;
      if (selected) {
        buttons[i].classList.add('is-selected');
      } else {
        buttons[i].classList.remove('is-selected');
      }
      buttons[i].setAttribute('aria-pressed', selected ? 'true' : 'false');
    }
  }

  function doLogout() {
    if (!window.confirm('Auf diesem Gerät abmelden?')) {
      return;
    }
    var info = {
      familyName: state.app ? state.app.familyName : '',
      stateName: state.app ? state.app.stateName : ''
    };
    api('POST', '/api/logout', {}).then(function () {
      closeModal();
      state.screen = 'login';
      state.ready = false;
      state.authInfo = info;
      state.app = null;
      state.members = [];
      state.events = [];
      state.eventsByDate = {};
      state.holidaysByDate = {};
      state.holidayCache = {};
      state.upcoming = [];
      state.upcomingLoaded = false;
      state.gridDays = [];
      state.pickerOpen = false;
      render();
      toast('Bis bald!');
    }, function (err) {
      toast(err.message);
    });
  }

  function regenerateToken() {
    if (!window.confirm('Alle bisherigen Abo-Links werden ungültig. Kalender-Apps müssen danach neu eingerichtet werden. Fortfahren?')) {
      return;
    }
    var btn = document.querySelector('[data-action="regenerate-token"]');
    if (btn) {
      btn.disabled = true;
    }
    api('POST', '/api/calendar-token/regenerate', {}).then(function (data) {
      state.app = data.app;
      state.members = data.app.members || [];
      renderSettingsBody();
      renderApp();
      toast('Neue Abo-Links erstellt. Die alten sind jetzt ungültig.');
    }, function (err) {
      if (btn) {
        btn.disabled = false;
      }
      toast(err.message);
    });
  }

  function triggerInstall() {
    if (!deferredInstallPrompt) {
      toast('Die Installation wird von diesem Browser gerade nicht angeboten. Folge einfach der Anleitung.');
      return;
    }
    var promptEvent = deferredInstallPrompt;
    try {
      promptEvent.prompt();
    } catch (err) {
      toast('Die Installation konnte nicht gestartet werden.');
      return;
    }
    if (promptEvent.userChoice && promptEvent.userChoice.then) {
      promptEvent.userChoice.then(function (choice) {
        deferredInstallPrompt = null;
        if (choice && choice.outcome === 'accepted') {
          toast('Kleeblatt wird als App installiert.');
        }
        if (state.activeModal === 'settings') {
          renderSettingsBody();
        }
      });
    } else {
      deferredInstallPrompt = null;
      if (state.activeModal === 'settings') {
        renderSettingsBody();
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Globale Ereignisse                                                  */
  /* ------------------------------------------------------------------ */

  function bindGlobalEvents() {
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('submit', onDocumentSubmit);
    document.addEventListener('change', onDocumentChange);
    document.addEventListener('keydown', onDocumentKeydown);

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.screen === 'app' && state.ready && !state.activeModal) {
        refreshCurrent();
      }
    });
    window.addEventListener('focus', function () {
      if (state.screen === 'app' && state.ready && !state.activeModal) {
        refreshCurrent();
      }
    });
    window.addEventListener('online', function () {
      if (state.screen === 'app' && state.ready) {
        refreshCurrent();
      }
    });
    window.addEventListener('beforeinstallprompt', function (event) {
      event.preventDefault();
      deferredInstallPrompt = event;
      if (state.activeModal === 'settings' && state.settingsUi && state.settingsUi.tab === 'app') {
        renderSettingsBody();
      }
    });
    window.addEventListener('appinstalled', function () {
      deferredInstallPrompt = null;
      if (state.activeModal === 'settings') {
        renderSettingsBody();
      }
      toast('Kleeblatt ist jetzt als App installiert.');
    });
  }

  function onFullscreenChange() {
    if (state.screen === 'app' && state.ready && !state.activeModal) {
      renderApp();
    }
  }

  function findAction(node) {
    while (node && node !== document) {
      if (node.getAttribute && node.getAttribute('data-action')) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  function onDocumentClick(event) {
    var target = event.target;
    if (target && target.classList && target.classList.contains('modal-backdrop')) {
      closeModal();
      return;
    }
    var actionEl = findAction(target);
    if (!actionEl) {
      if (state.pickerOpen && state.screen === 'app') {
        var wrap = target && target.closest ? target.closest('.month-picker-wrap') : null;
        if (!wrap) {
          state.pickerOpen = false;
          renderApp();
        }
      }
      return;
    }
    var action = actionEl.getAttribute('data-action');

    if (action === 'reload-app') {
      window.location.reload();
      return;
    }
    if (action === 'add-setup-member') {
      addSetupMemberRow();
      return;
    }
    if (action === 'remove-setup-member') {
      removeSetupMemberRow(actionEl);
      return;
    }
    if (action === 'prev-month') {
      goRelativeMonth(-1);
      return;
    }
    if (action === 'next-month') {
      goRelativeMonth(1);
      return;
    }
    if (action === 'today') {
      var now = todayDate();
      goToMonth(now.getFullYear(), now.getMonth(), todayIso());
      return;
    }
    if (action === 'toggle-picker') {
      state.pickerOpen = !state.pickerOpen;
      state.pickerYear = state.viewYear;
      renderApp();
      return;
    }
    if (action === 'picker-prev-year') {
      state.pickerYear -= 1;
      renderApp();
      return;
    }
    if (action === 'picker-next-year') {
      state.pickerYear += 1;
      renderApp();
      return;
    }
    if (action === 'pick-month') {
      var month = parseInt(actionEl.getAttribute('data-month'), 10);
      goToMonth(state.pickerYear, month);
      return;
    }
    if (action === 'select-day') {
      handleDaySelect(actionEl.getAttribute('data-date'));
      return;
    }
    if (action === 'open-event') {
      var eventId = parseInt(actionEl.getAttribute('data-id'), 10);
      var found = findEventById(eventId);
      if (found) {
        openEventModal(found);
      } else {
        toast('Der Termin wurde gerade geändert. Bitte aktualisiere den Kalender.');
        refreshCurrent();
      }
      return;
    }
    if (action === 'new-event') {
      openEventModal(null, actionEl.getAttribute('data-date') || state.selectedDate);
      return;
    }
    if (action === 'close-modal') {
      closeModal();
      return;
    }
    if (action === 'set-event-type') {
      setEventFormType(actionEl.getAttribute('data-type'));
      return;
    }
    if (action === 'toggle-member') {
      var selected = actionEl.classList.contains('is-selected');
      if (selected) {
        actionEl.classList.remove('is-selected');
      } else {
        actionEl.classList.add('is-selected');
      }
      actionEl.setAttribute('aria-pressed', selected ? 'false' : 'true');
      return;
    }
    if (action === 'delete-event') {
      deleteCurrentEvent(parseInt(actionEl.getAttribute('data-id'), 10), actionEl);
      return;
    }
    if (action === 'fullscreen') {
      toggleFullscreen();
      return;
    }
    if (action === 'open-settings') {
      openSettingsModal('family');
      return;
    }
    if (action === 'settings-tab') {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.tab = actionEl.getAttribute('data-tab');
      state.settingsUi.editingId = null;
      state.settingsUi.editColor = null;
      renderSettingsBody();
      return;
    }
    if (action === 'retry-load') {
      state.eventsError = '';
      state.holidayError = '';
      state.holidayStale = false;
      loadMonth({ forceHoliday: true });
      loadUpcoming(false);
      return;
    }
    if (action === 'retry-holidays') {
      loadMonth({ silent: true, forceHoliday: true });
      return;
    }
    if (action === 'edit-member') {
      startEditMember(parseInt(actionEl.getAttribute('data-id'), 10));
      return;
    }
    if (action === 'cancel-edit-member') {
      if (state.settingsUi) {
        state.settingsUi.editingId = null;
        state.settingsUi.editColor = null;
      }
      renderSettingsBody();
      return;
    }
    if (action === 'save-member-edit') {
      saveMemberEdit(parseInt(actionEl.getAttribute('data-id'), 10));
      return;
    }
    if (action === 'delete-member') {
      deleteMember(parseInt(actionEl.getAttribute('data-id'), 10));
      return;
    }
    if (action === 'select-edit-color' || action === 'select-new-color') {
      selectSwatch(actionEl);
      return;
    }
    if (action === 'add-member') {
      addMemberFromSettings();
      return;
    }
    if (action === 'copy-url') {
      var copyValue = actionEl.getAttribute('data-copy') || '';
      copyText(copyValue).then(function () {
        toast('Link kopiert.');
      }, function () {
        toast('Kopieren hat nicht geklappt. Bitte den Link markieren und von Hand kopieren.');
      });
      return;
    }
    if (action === 'regenerate-token') {
      regenerateToken();
      return;
    }
    if (action === 'install-app') {
      triggerInstall();
      return;
    }
    if (action === 'logout') {
      doLogout();
      return;
    }
  }

  function onDocumentSubmit(event) {
    var form = event.target;
    if (!form || !form.id) {
      return;
    }
    if (form.id === 'setup-form' || form.id === 'login-form' || form.id === 'event-form' || form.id === 'settings-general-form' || form.id === 'settings-password-form') {
      event.preventDefault();
    }
    if (form.id === 'setup-form') {
      submitSetup(form);
    } else if (form.id === 'login-form') {
      submitLogin(form);
    } else if (form.id === 'event-form') {
      submitEventForm(form);
    } else if (form.id === 'settings-general-form') {
      submitGeneralSettings(form);
    } else if (form.id === 'settings-password-form') {
      submitPasswordForm(form);
    }
  }

  function onDocumentChange(event) {
    var target = event.target;
    if (!target || !target.id) {
      return;
    }
    if (target.id === 'event-start-date') {
      var endDate = byId('event-end-date');
      if (endDate && (!endDate.value || endDate.value < target.value)) {
        endDate.value = target.value;
      }
    }
  }

  function onDocumentKeydown(event) {
    var key = event.key;
    var code = event.keyCode || event.which;
    var isEscape = key === 'Escape' || key === 'Esc' || code === 27;
    if (isEscape) {
      if (state.activeModal) {
        closeModal();
        return;
      }
      if (state.pickerOpen) {
        state.pickerOpen = false;
        renderApp();
        return;
      }
    }
    var isActivate = key === 'Enter' || key === ' ' || key === 'Spacebar' || code === 13 || code === 32;
    if (isActivate && event.target && event.target.classList && event.target.classList.contains('day-inner')) {
      event.preventDefault();
      event.target.click();
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && window.isSecureContext !== false) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('/sw.js').catch(function () {
          /* Ohne Service Worker funktioniert die App weiterhin online. */
        });
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
