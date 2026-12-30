/* Kleeblatt Familienmanager – Bereiche Heute, Einkauf, Aufgaben, Küche, Familie.
   Eigenständiges Modul ohne Abhängigkeiten; nutzt die Anmeldung der App mit. */
(function () {
  'use strict';

  var CACHE_PREFIX = 'kleeblatt.hub.';
  var OUTBOX_KEY = 'kleeblatt.hub.outbox.v1';
  var WHO_KEY = 'kleeblatt.who.v1';
  var LIST_KEY = 'kleeblatt.hub.list.v1';
  var MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  var WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  var WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  var LOCATIONS = ['Vorratsschrank', 'Kühlschrank', 'Gefrierschrank', 'Obst & Gemüse', 'Sonstiges'];
  var REPEAT_CHOICES = [['', 'nie'], ['7', 'alle 7 Tage'], ['14', 'alle 14 Tage'], ['30', 'alle 30 Tage']];
  var UNITS = ['g', 'kg', 'ml', 'l', 'el', 'tl', 'stück', 'stk', 'prise', 'packung', 'pck', 'päckchen', 'bund', 'dose', 'glas', 'becher', 'scheibe', 'scheiben', 'zehe', 'zehen', 'zweig', 'stange', 'handvoll', 'msp', 'tl.', 'el.'];

  var S = {
    section: '',
    root: null,
    members: [],
    appLoaded: false,
    offline: false,
    focusId: '',
    today: null,
    todayError: '',
    todayLoading: false,
    todaySavedAt: '',
    shopping: null,
    shoppingError: '',
    shoppingSavedAt: '',
    activeListId: null,
    editItemId: null,
    listEditOpen: false,
    storesOpen: false,
    newListOpen: false,
    scanOpen: false,
    scanError: '',
    scanCode: '',
    scanBusy: false,
    detector: null,
    scanProduct: null,
    scanStream: null,
    scanTimer: null,
    tasks: null,
    tasksError: '',
    taskFormOpen: false,
    taskEditId: null,
    taskFormCategory: 'task',
    kitchen: null,
    pantry: [],
    kitchenError: '',
    kitchenTab: 'plan',
    weekStart: '',
    calWeekStart: '',
    week: null,
    weekError: '',
    weekLoading: false,
    searchQuery: '',
    searchScope: 'all',
    searchMemberId: '',
    searchResult: null,
    searchError: '',
    searchLoading: false,
    searchRan: false,
    suggestions: null,
    syncNotice: '',
    nextTempTaskId: 0,
    planAddDate: '',
    recipeFormOpen: false,
    recipeEditId: null,
    pantryFormOpen: false,
    pantryEditId: null,
    family: null,
    familyError: '',
    familyTab: 'contacts',
    contactFormOpen: false,
    contactEditId: null,
    pickupFormOpen: false,
    pickupEditId: null,
    reminders: null,
    remindersError: '',
    who: storageGet(WHO_KEY) || '',
    outbox: readOutbox()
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

  function nowIso() {
    return new Date().toISOString();
  }

  function startOfWeekMonday(d) {
    return addDays(d, -((d.getDay() + 6) % 7));
  }

  function currentWeekStart() {
    if (!S.weekStart) {
      S.weekStart = isoDate(startOfWeekMonday(todayDate()));
    }
    return S.weekStart;
  }

  function daysBetween(fromIso, toIso) {
    return Math.round((parseIso(toIso) - parseIso(fromIso)) / 86400000);
  }

  function formatShort(iso) {
    var d = parseIso(iso);
    return d.getDate() + '. ' + MONTHS_SHORT[d.getMonth()];
  }

  function formatLong(iso) {
    var d = parseIso(iso);
    return d.getDate() + '. ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function weekdayLong(iso) {
    var d = parseIso(iso);
    return WEEKDAYS[(d.getDay() + 6) % 7];
  }

  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (err) {
      return false;
    }
  }

  function storageRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      /* ignorieren */
    }
  }

  function findMember(id) {
    for (var i = 0; i < S.members.length; i++) {
      if (S.members[i].id === id) {
        return S.members[i];
      }
    }
    return null;
  }

  function memberChip(memberId, fallbackName, fallbackColor) {
    var member = findMember(memberId);
    var name = member ? member.name : (fallbackName || '');
    var color = member ? member.color : (fallbackColor || '');
    if (!name) {
      return '';
    }
    return '<span class="hub-person' + (color ? ' c-' + esc(color) : '') + '"><span class="dot"></span>' + esc(name) + '</span>';
  }

  function memberSelectHtml(selectedId, placeholder) {
    var html = '<option value="">' + esc(placeholder || 'Niemand') + '</option>';
    for (var i = 0; i < S.members.length; i++) {
      var m = S.members[i];
      html += '<option value="' + m.id + '"' + (m.id === selectedId ? ' selected' : '') + '>' + esc(m.name) + '</option>';
    }
    return html;
  }

  function toast(message) {
    if (window.KleeblattApp && window.KleeblattApp.toast) {
      window.KleeblattApp.toast(message);
    }
  }

  function switchSection(name) {
    if (window.KleeblattApp && window.KleeblattApp.switchSection) {
      window.KleeblattApp.switchSection(name);
    }
  }

  function newEvent(dateIso) {
    if (window.KleeblattApp && window.KleeblattApp.newEvent) {
      window.KleeblattApp.newEvent(dateIso || todayIso());
    }
  }

  function request(method, url, body) {
    var options = {
      method: method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json', 'skip_zrok_interstitial': '1' }
    };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return fetch(url, options).then(function (res) {
      return res.text().then(function (text) {
        var data = {};
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (err) {
            data = { error: text };
          }
        }
        if (!res.ok) {
          var error = new Error(data.error || 'Etwas ist schiefgelaufen. Bitte versuche es erneut.');
          error.status = res.status;
          throw error;
        }
        return data;
      });
    }, function () {
      var netError = new Error('Keine Verbindung. Bitte prüfe dein WLAN und versuche es erneut.');
      netError.network = true;
      throw netError;
    }).then(function (data) {
      return data;
    }, function (err) {
      if (err && err.status === 401) {
        toast('Deine Anmeldung ist abgelaufen. Seite wird neu geladen …');
        window.setTimeout(function () { window.location.reload(); }, 900);
      }
      throw err;
    });
  }

  function handleError(err) {
    if (err && err.network) {
      S.offline = true;
      toast('Keine Verbindung. Bitte später erneut versuchen.');
    } else if (err && err.status !== 401) {
      toast(err.message || 'Etwas ist schiefgelaufen.');
    }
  }

  function requireOnline() {
    if (S.offline) {
      toast('Offline ist das gerade nicht möglich.');
      return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Offline-Speicher und Warteschlange                                  */
  /* ------------------------------------------------------------------ */

  function cacheKey(name) {
    return CACHE_PREFIX + name + '.v1';
  }

  function cacheSave(name, data) {
    storageSet(cacheKey(name), JSON.stringify({ savedAt: nowIso(), data: data }));
  }

  function cacheLoad(name) {
    var raw = storageGet(cacheKey(name));
    if (!raw) {
      return null;
    }
    try {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.data) {
        return parsed;
      }
    } catch (err) {
      /* ignorieren */
    }
    return null;
  }

  function readOutbox() {
    var raw = storageGet(OUTBOX_KEY);
    if (!raw) {
      return [];
    }
    try {
      var list = JSON.parse(raw);
      return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
    } catch (err) {
      return [];
    }
  }

  function saveOutbox() {
    storageSet(OUTBOX_KEY, JSON.stringify(S.outbox));
  }

  function queueToggle(itemId, checked) {
    var next = [];
    for (var i = 0; i < S.outbox.length; i++) {
      var isSame = (S.outbox[i].kind || 'shopping-toggle') === 'shopping-toggle' && S.outbox[i].itemId === itemId;
      if (!isSame) {
        next.push(S.outbox[i]);
      }
    }
    next.push({ kind: 'shopping-toggle', itemId: itemId, checked: !!checked });
    S.outbox = next;
    saveOutbox();
  }

  function queueOutbox(action) {
    S.outbox.push(action);
    saveOutbox();
  }

  function nextTempTaskId() {
    S.nextTempTaskId++;
    return -Math.floor(Date.now() / 1000) - S.nextTempTaskId;
  }

  function isTaskPending(id) {
    if (id < 0) {
      return true;
    }
    for (var i = 0; i < S.outbox.length; i++) {
      var action = S.outbox[i];
      if ((action.kind === 'task-toggle' || action.kind === 'task-delete' || action.kind === 'task-save') && action.taskId === id) {
        return true;
      }
    }
    return false;
  }

  function flushOutbox() {
    if (!S.outbox.length) {
      return Promise.resolve();
    }
    var action = S.outbox[0];
    var kind = action.kind || 'shopping-toggle';
    var method;
    var url;
    var body;
    if (kind === 'shopping-toggle') {
      method = 'PUT';
      url = '/api/shopping/items/' + action.itemId;
      body = { checked: action.checked };
    } else if (kind === 'task-toggle') {
      method = 'POST';
      url = '/api/tasks/' + action.taskId + '/toggle';
      body = {};
    } else if (kind === 'task-save') {
      method = action.taskId ? 'PUT' : 'POST';
      url = action.taskId ? '/api/tasks/' + action.taskId : '/api/tasks';
      body = action.payload;
    } else if (kind === 'task-delete') {
      method = 'DELETE';
      url = '/api/tasks/' + action.taskId;
      body = undefined;
    } else {
      S.outbox.shift();
      saveOutbox();
      return flushOutbox();
    }
    return request(method, url, body).then(function (data) {
      S.outbox.shift();
      if (kind === 'task-save' && !action.taskId && data && data.id) {
        var newId = data.id;
        for (var i = 0; i < S.outbox.length; i++) {
          if (S.outbox[i].taskId === action.tempId) {
            S.outbox[i].taskId = newId;
          }
          if (S.outbox[i].tempId === action.tempId) {
            S.outbox[i].taskId = newId;
          }
        }
      }
      saveOutbox();
      return flushOutbox();
    }, function (err) {
      if (err && err.status === 404) {
        S.outbox.shift();
        saveOutbox();
        S.syncNotice = 'Ein Eintrag wurde inzwischen auf einem anderen Gerät geändert oder gelöscht.';
        return flushOutbox();
      }
      if (err && err.status === 400) {
        S.outbox.shift();
        saveOutbox();
        S.syncNotice = err.message || 'Eine Offline-Änderung wurde vom Server abgelehnt.';
        return flushOutbox();
      }
      throw err;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Einstieg, Laden und Zeichnen                                        */
  /* ------------------------------------------------------------------ */

  function isEditing() {
    var el = document.activeElement;
    if (el && S.root && S.root.contains(el)) {
      if (el.tagName === 'TEXTAREA') {
        return true;
      }
      if (el.tagName === 'INPUT') {
        var type = String(el.getAttribute('type') || 'text').toLowerCase();
        if (['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color'].indexOf(type) === -1) {
          return true;
        }
      }
    }
    return !!S.scanOpen;
  }

  function ensureMembers() {
    if (S.appLoaded) {
      return Promise.resolve();
    }
    return request('GET', '/api/app').then(function (data) {
      S.members = (data.app && data.app.members) || [];
      S.appLoaded = true;
      cacheSave('members', S.members);
    }, function () {
      var cached = cacheLoad('members');
      if (cached && cached.data) {
        S.members = cached.data;
      }
    });
  }

  function loadSectionNow(section, soft) {
    if (section === 'heute') {
      loadToday(soft);
    } else if (section === 'shopping') {
      loadShopping(soft);
    } else if (section === 'tasks') {
      loadTasks(soft);
    } else if (section === 'kitchen') {
      loadKitchen(soft);
    } else if (section === 'family') {
      loadFamily(soft);
    } else if (section === 'week') {
      loadWeek(soft);
    }
  }

  function loadSection(section, soft) {
    // Wartende Offline-Änderungen immer zuerst versuchen. War S.offline nur
    // kurz gesetzt, holt bereits der nächste Ladevorgang die Outbox nach.
    if (S.outbox.length) {
      flushOutbox().then(function () {
        loadSectionNow(section, soft);
      }, function (err) {
        if (err && err.network) {
          S.offline = true;
        }
        loadSectionNow(section, soft);
      });
      return;
    }
    loadSectionNow(section, soft);
  }

  function mount(section) {
    S.section = section;
    S.root = byId('hub-root');
    if (!S.root) {
      return;
    }
    stopScan();
    ensureMembers().then(function () {
      if (S.section === section && !isEditing()) {
        paint();
      }
    });
    paint();
    loadSection(section, true);
  }

  function refresh() {
    if (!S.section) {
      return;
    }
    if (!S.appLoaded) {
      loadSection(S.section, true);
      return;
    }
    S.appLoaded = false;
    ensureMembers().then(function () {
      if (S.section) {
        loadSection(S.section, true);
      }
    });
  }

  function reconnect() {
    S.offline = false;
    S.appLoaded = false;
    S.syncNotice = '';
    ensureMembers().then(function () {
      if (!isEditing()) {
        paint();
      }
    });
    loadSection(S.section, true);
  }

  function clear() {
    stopScan();
    var keys = [OUTBOX_KEY, LIST_KEY, cacheKey('today'), cacheKey('shopping'), cacheKey('tasks'), cacheKey('kitchen'), cacheKey('pantry'), cacheKey('family'), cacheKey('members'), cacheKey('week'), cacheKey('suggestions'), cacheKey('reminders')];
    for (var i = 0; i < keys.length; i++) {
      storageRemove(keys[i]);
    }
    S.today = null;
    S.shopping = null;
    S.tasks = null;
    S.kitchen = null;
    S.pantry = [];
    S.family = null;
    S.reminders = null;
    S.week = null;
    S.suggestions = null;
    S.searchResult = null;
    S.searchRan = false;
    S.syncNotice = '';
    S.members = [];
    S.appLoaded = false;
    S.outbox = [];
    S.root = null;
  }

  function paint() {
    if (!S.root) {
      return;
    }
    var activeId = '';
    var activeEl = document.activeElement;
    if (activeEl && activeEl.id && S.root.contains(activeEl)) {
      activeId = activeEl.id;
    }
    var html = '';
    if (S.section === 'heute') {
      html = renderToday();
    } else if (S.section === 'shopping') {
      html = renderShopping();
    } else if (S.section === 'tasks') {
      html = renderTasks();
    } else if (S.section === 'kitchen') {
      html = renderKitchen();
    } else if (S.section === 'family') {
      html = renderFamily();
    } else if (S.section === 'week') {
      html = renderWeek();
    } else if (S.section === 'search') {
      html = renderSearch();
    }
    S.root.innerHTML = html;
    if (S.focusId) {
      var el = byId(S.focusId);
      S.focusId = '';
      if (el) {
        try {
          el.focus();
        } catch (err) {
          /* ignorieren */
        }
      }
    } else if (activeId) {
      var keep = byId(activeId);
      if (keep) {
        try {
          keep.focus();
        } catch (err) {
          /* ignorieren */
        }
      }
    }
    if (S.section === 'shopping' && S.scanOpen && S.scanStream) {
      attachStreamToVideo();
    }
  }

  function offlineBanner() {
    var html = '';
    if (S.offline) {
      var extra = '';
      if (S.section === 'shopping' || S.section === 'tasks' || S.section === 'week' || S.section === 'heute') {
        extra = ' Änderungen werden gespeichert und übertragen, sobald Verbindung da ist' + (S.outbox.length ? ' (' + S.outbox.length + ' wartet)' : '') + '.';
      }
      html += '<div class="hub-banner is-offline">' + icon('info') + '<span>Offline: Du siehst den gespeicherten Stand.' + extra + '</span></div>';
    }
    if (S.syncNotice) {
      html += '<div class="hub-banner is-warn">' + icon('info') + '<span>' + esc(S.syncNotice) + '</span><button type="button" class="btn btn-outline btn-sm" data-hub="dismiss-notice">OK</button></div>';
    }
    return html;
  }

  function errorBanner(message) {
    if (!message) {
      return '';
    }
    return '<div class="hub-banner is-error">' + icon('info') + '<span>' + esc(message) + '</span><button type="button" class="btn btn-outline btn-sm" data-hub="retry">' + icon('refresh') + 'Erneut versuchen</button></div>';
  }

  function loadingCard(text) {
    return '<div class="hub-card hub-loading">' + esc(text || 'Wird geladen …') + '</div>';
  }

  function sectionHead(kicker, title, sub, actions) {
    return '<div class="hub-head"><div><div class="hub-kicker">' + esc(kicker) + '</div><h2 class="hub-title">' + esc(title) + '</h2>' +
      (sub ? '<div class="hub-sub">' + esc(sub) + '</div>' : '') + '</div>' +
      (actions ? '<div class="hub-head-actions">' + actions + '</div>' : '') + '</div>';
  }

  function hubTabs(tabs, active, action) {
    var html = '<div class="hub-tabs" role="tablist">';
    for (var i = 0; i < tabs.length; i++) {
      var isActive = tabs[i][0] === active;
      html += '<button type="button" class="hub-tab' + (isActive ? ' is-active' : '') + '" role="tab" aria-selected="' + (isActive ? 'true' : 'false') + '" data-hub="' + action + '" data-tab="' + esc(tabs[i][0]) + '">' + esc(tabs[i][1]) + '</button>';
    }
    return html + '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* Heute                                                              */
  /* ------------------------------------------------------------------ */

  function dueBadge(iso) {
    if (!iso) {
      return '';
    }
    var days = daysBetween(todayIso(), iso);
    if (days < 0) {
      return '<span class="hub-badge is-danger">Überfällig · ' + esc(formatShort(iso)) + '</span>';
    }
    if (days === 0) {
      return '<span class="hub-badge is-warn">Heute</span>';
    }
    if (days === 1) {
      return '<span class="hub-badge is-info">Morgen</span>';
    }
    return '<span class="hub-badge">Fällig ' + esc(formatShort(iso)) + '</span>';
  }

  function expiryBadge(iso) {
    if (!iso) {
      return '';
    }
    var days = daysBetween(todayIso(), iso);
    if (days < 0) {
      return '<span class="hub-badge is-danger">Abgelaufen</span>';
    }
    if (days === 0) {
      return '<span class="hub-badge is-danger">Heute haltbar</span>';
    }
    if (days <= 7) {
      return '<span class="hub-badge is-warn">Noch ' + days + ' Tage</span>';
    }
    return '<span class="hub-badge">bis ' + esc(formatShort(iso)) + '</span>';
  }

  function loadToday(soft) {
    var day = todayIso();
    if (!soft) {
      S.todayLoading = true;
      paint();
    }
    return request('GET', '/api/today?date=' + day).then(function (data) {
      S.offline = false;
      S.today = data;
      S.todaySavedAt = nowIso();
      S.todayError = '';
      S.todayLoading = false;
      cacheSave('today', { date: day, data: data });
      if (!soft || !isEditing()) {
        paint();
      }
    }, function (err) {
      S.todayLoading = false;
      if (err && err.network) {
        S.offline = true;
        var cached = cacheLoad('today');
        if (cached && cached.data && cached.data.date === day) {
          S.today = cached.data.data;
          S.todaySavedAt = cached.savedAt;
        } else if (!S.today || S.today.date !== day) {
          S.today = null;
          S.todayError = 'Offline – für heute liegt noch kein gespeicherter Stand vor.';
        }
        if (!soft || !isEditing()) {
          paint();
        }
      } else {
        S.todayError = err.message || 'Die Übersicht konnte nicht geladen werden.';
        paint();
      }
    });
  }

  function todayTaskRow(task) {
    return '<div class="hub-task-row">' +
      '<button type="button" class="hub-check" data-hub="toggle-task" data-id="' + task.id + '" aria-label="' + esc(task.title) + ' erledigt" title="Erledigt">' + icon('check') + '</button>' +
      '<div class="hub-task-body"><div class="hub-task-title">' + esc(task.title) + '</div>' +
      '<div class="hub-task-meta">' + dueBadge(task.dueDate) + memberChip(task.memberId, task.memberName, task.memberColor) + '</div></div>' +
    '</div>';
  }

  function renderToday() {
    var day = todayIso();
    var head = sectionHead(weekdayLong(day) + ', ' + formatLong(day), 'Heute', 'Alles, was eure Familie heute beschäftigt.',
      '<button type="button" class="btn btn-primary btn-sm" data-hub="today-new-event">' + icon('plus') + 'Termin</button>');
    var html = head + offlineBanner() + errorBanner(S.todayError);
    var t = S.today && S.today.date === day ? S.today : null;
    if (!t) {
      return html + (S.todayError ? '' : loadingCard('Heute wird geladen …'));
    }

    // Termine (inklusive noch nicht übertragener Offline-Termine)
    var events = t.events || [];
    if (window.KleeblattApp && window.KleeblattApp.eventOverlay) {
      events = window.KleeblattApp.eventOverlay(events, day, day);
    }
    var eventsHtml = '';
    if (!events.length) {
      eventsHtml = '<div class="hub-empty">Keine Termine heute.</div>';
    } else {
      for (var e = 0; e < events.length; e++) {
        var ev = events[e];
        var time = ev.allDay ? 'Ganztägig' : (ev.startTime + '–' + ev.endTime);
        eventsHtml += '<div class="hub-line"><span class="hub-line-time">' + esc(time) + '</span><span class="hub-line-main"><strong>' + esc(ev.title) + '</strong>' +
          (ev.location ? '<span class="hub-muted"> · ' + esc(ev.location) + '</span>' : '') + '</span></div>';
      }
    }

    // Aufgaben
    var tasks = t.tasks || [];
    var tasksHtml = tasks.length ? tasks.map(todayTaskRow).join('') : '<div class="hub-empty">Für heute ist alles erledigt.</div>';

    // Müllabfuhr
    var trash = t.trash || [];
    var trashHtml = '';
    if (!trash.length) {
      trashHtml = '<div class="hub-empty">Keine Müllabfuhr in Sicht.</div>';
    } else {
      for (var tr = 0; tr < trash.length; tr++) {
        var item = trash[tr];
        var moment = item.dueDate === day ? 'heute' : (item.dueDate === isoDate(addDays(parseIso(day), 1)) ? 'morgen' : formatShort(item.dueDate));
        trashHtml += '<div class="hub-task-row">' +
          '<button type="button" class="hub-check" data-hub="toggle-task" data-id="' + item.id + '" aria-label="' + esc(item.title) + ' erledigt" title="Erledigt">' + icon('check') + '</button>' +
          '<div class="hub-task-body"><div class="hub-task-title">' + esc(item.title) + '</div>' +
          '<div class="hub-task-meta"><span class="hub-badge' + (item.dueDate === day ? ' is-warn' : ' is-info') + '">' + esc(moment) + '</span>' +
          (item.reminderTime ? '<span class="hub-muted">rausstellen' + (item.remindDayBefore ? ' am Vortag' : '') + ' · ' + esc(item.reminderTime) + '</span>' : '') + '</div></div>' +
        '</div>';
      }
    }

    // Einkauf
    var shop = t.shopping || { lists: [], openCount: 0, urgentCount: 0 };
    var shopHtml = '';
    if (!shop.openCount) {
      shopHtml = '<div class="hub-empty">Nichts offen – die Einkaufslisten sind leer.</div>';
    } else {
      for (var l = 0; l < shop.lists.length; l++) {
        var list = shop.lists[l];
        if (!list.openCount) {
          continue;
        }
        var names = [];
        for (var n = 0; n < list.items.length && n < 5; n++) {
          names.push((list.items[n].urgent ? '!' : '') + list.items[n].name);
        }
        shopHtml += '<div class="hub-shop-summary"><div><strong>' + esc(list.name) + '</strong> <span class="hub-muted">' + list.openCount + ' offen' + (list.urgentCount ? ' · ' + list.urgentCount + ' dringend' : '') + '</span></div>' +
          '<div class="hub-muted">' + esc(names.join(', ')) + (list.openCount > names.length ? ' …' : '') + '</div></div>';
      }
    }

    // Abholung
    var pickups = t.pickups || [];
    var pickupHtml = '';
    if (!pickups.length) {
      pickupHtml = '<div class="hub-empty">Heute keine Abholung geplant.</div>';
    } else {
      for (var p = 0; p < pickups.length; p++) {
        var pu = pickups[p];
        pickupHtml += '<div class="hub-line">' + (pu.time ? '<span class="hub-line-time">' + esc(pu.time) + '</span>' : '') +
          '<span class="hub-line-main"><strong>' + esc(pu.person) + '</strong>' + (pu.child ? ' holt ' + esc(pu.child) + ' ab' : '') +
          (pu.note ? '<span class="hub-muted"> · ' + esc(pu.note) + '</span>' : '') + '</span></div>';
      }
    }

    // Vorrat
    var expiring = t.pantryExpiring || [];
    var pantryHtml = '';
    if (!expiring.length) {
      pantryHtml = '<div class="hub-empty">Nichts läuft in den nächsten Tagen ab.</div>';
    } else {
      for (var pe = 0; pe < expiring.length; pe++) {
        var food = expiring[pe];
        pantryHtml += '<div class="hub-line"><span class="hub-line-main"><strong>' + esc(food.name) + '</strong>' +
          (food.quantity || food.unit ? '<span class="hub-muted"> · ' + esc((food.quantity + ' ' + food.unit).trim()) + '</span>' : '') + '</span>' + expiryBadge(food.expiresOn) + '</div>';
      }
    }

    // Erinnerungen
    var reminders = t.reminders || [];
    var remindersHtml = '';
    for (var ri = 0; ri < reminders.length; ri++) {
      var reminder = reminders[ri];
      var when = '';
      if (reminder.dueAt) {
        var dueDate = String(reminder.dueAt).slice(0, 10);
        var dueTime = String(reminder.dueAt).slice(11, 16);
        when = dueDate === day ? ('heute' + (dueTime ? ' ' + dueTime : '')) : (formatShort(dueDate) + (dueTime ? ' ' + dueTime : ''));
      }
      remindersHtml += '<div class="hub-reminder-row">' +
        '<div class="hub-task-body"><div class="hub-task-title">' + esc(reminder.title) + '</div>' +
        '<div class="hub-task-meta"><span class="hub-badge is-warn">' + esc(when || 'fällig') + '</span><span class="hub-muted">' + esc(reminder.message || '') + '</span></div></div>' +
        '<div class="shop-item-actions">' +
          '<button type="button" class="btn btn-outline btn-sm" data-hub="reminder-snooze" data-key="' + esc(reminder.key) + '"' + (S.offline ? ' disabled' : '') + ' title="In 10 Minuten noch einmal erinnern">Später</button>' +
          '<button type="button" class="mini-btn" data-hub="reminder-done" data-key="' + esc(reminder.key) + '" aria-label="Erinnerung erledigt" title="Erledigt"' + (S.offline ? ' disabled' : '') + '>' + icon('check') + '</button>' +
        '</div>' +
      '</div>';
    }
    var remindersCard = reminders.length
      ? '<section class="hub-card"><div class="hub-card-head"><h3>Erinnerungen</h3><span class="hub-muted">' + reminders.length + ' fällig</span></div>' + remindersHtml + '</section>'
      : '';

    // Pinnwand
    var notes = t.notes || [];
    var defaultAuthorId = null;
    if (S.who) {
      for (var wa = 0; wa < S.members.length; wa++) {
        if (S.members[wa].name === S.who) {
          defaultAuthorId = S.members[wa].id;
        }
      }
    }
    var notesHtml = '';
    if (!notes.length) {
      notesHtml = '<div class="hub-empty">Noch keine Nachrichten an der Pinnwand.</div>';
    } else {
      for (var ni = 0; ni < notes.length; ni++) {
        var note = notes[ni];
        notesHtml += '<div class="hub-note-row' + (note.seenAt ? '' : ' is-new') + '">' +
          '<div class="hub-note-body"><div class="hub-note-text">' + esc(note.text) + '</div>' +
          '<div class="hub-note-meta">' + (!note.seenAt ? '<span class="hub-badge is-warn">Neu</span>' : '') +
            memberChip(note.authorId, note.authorName, note.authorColor) +
            (note.targetName ? '<span class="hub-muted">für ' + esc(note.targetName) + '</span>' : '') +
          '</div></div>' +
          '<div class="shop-item-actions">' +
            (!note.seenAt ? '<button type="button" class="btn btn-outline btn-sm" data-hub="note-seen" data-id="' + note.id + '"' + (S.offline ? ' disabled' : '') + '>' + icon('check') + 'Gesehen</button>' : '') +
            '<button type="button" class="mini-btn" data-hub="note-done" data-id="' + note.id + '" aria-label="Notiz erledigt" title="Erledigt"' + (S.offline ? ' disabled' : '') + '>' + icon('check') + '</button>' +
            '<button type="button" class="mini-btn is-danger" data-hub="note-delete" data-id="' + note.id + '" aria-label="Notiz löschen" title="Löschen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button>' +
          '</div>' +
        '</div>';
      }
    }
    var disNote = S.offline ? ' disabled' : '';
    var notesCard = '<section class="hub-card hub-notes-card">' +
      '<div class="hub-card-head"><h3>Pinnwand</h3><span class="hub-muted">' + notes.length + ' offen</span></div>' +
      '<form class="hub-note-form" data-hub-form="add-note">' +
        '<div class="hub-form-grid">' +
          '<input class="input hub-span-2" id="hub-note-text" type="text" maxlength="300" placeholder="Kurze Nachricht für die Pinnwand …" autocomplete="off"' + disNote + '>' +
          '<select class="select" id="hub-note-author" aria-label="Von"' + disNote + '>' + memberSelectHtml(defaultAuthorId, 'Von: ohne Name') + '</select>' +
          '<select class="select" id="hub-note-target" aria-label="Für"' + disNote + '>' + memberSelectHtml(null, 'Für: alle') + '</select>' +
        '</div>' +
        '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + disNote + '>' + icon('plus') + 'Anpinnen</button></div>' +
      '</form>' +
      notesHtml +
    '</section>';

    return html +
      '<div class="hub-grid">' +
        notesCard +
        remindersCard +
        '<section class="hub-card"><div class="hub-card-head"><h3>Termine</h3><button type="button" class="hub-link-btn" data-hub="go" data-section="calendar">Kalender ' + icon('arrow-right') + '</button></div>' + eventsHtml + '</section>' +
        '<section class="hub-card"><div class="hub-card-head"><h3>Aufgaben</h3><button type="button" class="hub-link-btn" data-hub="go" data-section="tasks">Alle ' + icon('arrow-right') + '</button></div>' + tasksHtml + '</section>' +
        '<section class="hub-card"><div class="hub-card-head"><h3>Müllabfuhr</h3><button type="button" class="hub-link-btn" data-hub="go" data-section="tasks">Alle ' + icon('arrow-right') + '</button></div>' + trashHtml + '</section>' +
        '<section class="hub-card"><div class="hub-card-head"><h3>Einkauf</h3><button type="button" class="hub-link-btn" data-hub="go" data-section="shopping">Zur Liste ' + icon('arrow-right') + '</button></div>' + shopHtml + '</section>' +
        '<section class="hub-card"><div class="hub-card-head"><h3>Abholung</h3><button type="button" class="hub-link-btn" data-hub="go" data-section="family" data-tab="pickups">Abholplan ' + icon('arrow-right') + '</button></div>' + pickupHtml + '</section>' +
        '<section class="hub-card"><div class="hub-card-head"><h3>Vorrat</h3><button type="button" class="hub-link-btn" data-hub="go" data-section="kitchen" data-tab="pantry">Zum Vorrat ' + icon('arrow-right') + '</button></div>' + pantryHtml + '</section>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* Einkauf                                                            */
  /* ------------------------------------------------------------------ */

  function loadShopping(soft) {
    if (!soft) {
      paint();
    }
    return request('GET', '/api/shopping').then(function (data) {
      S.offline = false;
      S.shoppingError = '';
      S.shopping = data;
      S.shoppingSavedAt = nowIso();
      cacheSave('shopping', data);
      if (S.outbox.length) {
        return flushOutbox().then(function () {
          return request('GET', '/api/shopping');
        }).then(function (fresh) {
          S.shopping = fresh;
          cacheSave('shopping', fresh);
          if (!soft || !isEditing()) {
            paint();
          }
        }, function (err) {
          if (err && err.network) {
            S.offline = true;
          }
          if (!soft || !isEditing()) {
            paint();
          }
        });
      }
      if (!soft || !isEditing()) {
        paint();
      }
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        var cached = cacheLoad('shopping');
        if (cached && cached.data) {
          S.shopping = cached.data;
          S.shoppingSavedAt = cached.savedAt;
        }
        if (!soft || !isEditing()) {
          paint();
        }
      } else {
        S.shoppingError = err.message || 'Einkauf konnte nicht geladen werden.';
        paint();
      }
    });
  }

  function activeList() {
    var s = S.shopping;
    if (!s || !s.lists || !s.lists.length) {
      return null;
    }
    var wanted = S.activeListId;
    if (wanted === null || wanted === undefined) {
      wanted = parseInt(storageGet(LIST_KEY) || '0', 10) || s.lists[0].id;
    }
    for (var i = 0; i < s.lists.length; i++) {
      if (s.lists[i].id === wanted) {
        S.activeListId = wanted;
        return s.lists[i];
      }
    }
    S.activeListId = s.lists[0].id;
    return s.lists[0];
  }

  function pickList(id) {
    S.activeListId = id;
    storageSet(LIST_KEY, String(id));
    S.editItemId = null;
    S.listEditOpen = false;
  }

  function storeName(storeId) {
    var stores = (S.shopping && S.shopping.stores) || [];
    for (var i = 0; i < stores.length; i++) {
      if (stores[i].id === storeId) {
        return stores[i].name;
      }
    }
    return '';
  }

  function storeOptionsHtml(selectedId) {
    var stores = (S.shopping && S.shopping.stores) || [];
    var html = '<option value="">Ohne Markt</option>';
    for (var i = 0; i < stores.length; i++) {
      html += '<option value="' + stores[i].id + '"' + (stores[i].id === selectedId ? ' selected' : '') + '>' + esc(stores[i].name) + '</option>';
    }
    return html;
  }

  function scanSupported() {
    return !!(window.BarcodeDetector && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  function renderShopping() {
    var head = sectionHead('Einkauf', 'Einkaufszettel', 'Gemeinsam einkaufen, nach Märkten sortiert.',
      '<button type="button" class="btn btn-outline btn-sm" data-hub="scan-toggle">' + icon('scan') + 'Barcode</button>' +
      '<button type="button" class="btn btn-outline btn-sm" data-hub="stores-toggle">' + icon('pin') + 'Märkte</button>');
    var html = head + offlineBanner() + errorBanner(S.shoppingError);
    var s = S.shopping;
    if (!s) {
      return html + (S.shoppingError ? '' : loadingCard('Einkaufslisten werden geladen …'));
    }

    // Märkte verwalten
    if (S.storesOpen) {
      html += '<section class="hub-card hub-subcard"><div class="hub-card-head"><h3>Lieblingsmärkte</h3><button type="button" class="mini-btn" data-hub="stores-toggle" aria-label="Märkte schließen">' + icon('x') + '</button></div>' +
        '<p class="hub-hint">Die Reihenfolge hier ist die Sortierung auf der Einkaufsliste. So läufst du den Markt in einer Runde ab.</p>';
      if (!s.stores.length) {
        html += '<div class="hub-empty">Noch keine Märkte angelegt.</div>';
      } else {
        html += '<div class="hub-chip-row">';
        for (var st = 0; st < s.stores.length; st++) {
          html += '<span class="hub-tag">' + esc(s.stores[st].name) + '<button type="button" class="hub-tag-x" data-hub="delete-store" data-id="' + s.stores[st].id + '" aria-label="Markt entfernen" title="Entfernen">' + icon('x') + '</button></span>';
        }
        html += '</div>';
      }
      html += '<form class="hub-inline-form" data-hub-form="add-store"><input class="input" id="hub-store-name" type="text" maxlength="60" placeholder="Neuer Markt, z. B. Rewe" autocomplete="off"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Hinzufügen</button></form></section>';
    }

    // Listen-Reiter
    html += '<div class="shop-list-bar"><div class="hub-tabs shop-list-tabs">';
    for (var li = 0; li < s.lists.length; li++) {
      var isActive = activeList() && activeList().id === s.lists[li].id;
      var openCount = 0;
      for (var oc = 0; oc < s.items.length; oc++) {
        if (s.items[oc].listId === s.lists[li].id && !s.items[oc].checked) {
          openCount++;
        }
      }
      html += '<button type="button" class="hub-tab' + (isActive ? ' is-active' : '') + '" role="tab" aria-selected="' + (isActive ? 'true' : 'false') + '" data-hub="pick-list" data-id="' + s.lists[li].id + '">' + esc(s.lists[li].name) + (openCount ? ' <span class="hub-tab-count">' + openCount + '</span>' : '') + '</button>';
    }
    html += '<button type="button" class="hub-tab hub-tab-add" data-hub="new-list-toggle" aria-label="Neue Liste" title="Neue Liste">' + icon('plus') + '</button></div></div>';

    if (S.newListOpen) {
      html += '<form class="hub-card hub-subcard hub-inline-form" data-hub-form="add-list"><input class="input" id="hub-new-list-name" type="text" maxlength="60" placeholder="Name der neuen Liste, z. B. Drogerie" autocomplete="off"><select class="select" id="hub-new-list-store">' + storeOptionsHtml(null) + '</select><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Anlegen</button><button type="button" class="btn btn-ghost btn-sm" data-hub="new-list-toggle">Abbrechen</button></form>';
    }

    var list = activeList();
    if (!list) {
      return html + loadingCard('Keine Einkaufsliste vorhanden.');
    }

    // Liste bearbeiten
    if (S.listEditOpen) {
      html += '<form class="hub-card hub-subcard hub-inline-form" data-hub-form="edit-list" data-id="' + list.id + '">' +
        '<input class="input" id="hub-list-name" type="text" maxlength="60" value="' + esc(list.name) + '" aria-label="Listenname">' +
        '<select class="select" id="hub-list-store" aria-label="Standard-Markt">' + storeOptionsHtml(list.storeId) + '</select>' +
        '<button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Speichern</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-hub="list-edit-toggle">Abbrechen</button>' +
        (s.lists.length > 1 ? '<button type="button" class="btn btn-danger btn-sm" data-hub="delete-list" data-id="' + list.id + '">' + icon('trash') + 'Liste löschen</button>' : '') +
      '</form>';
    }

    // Neuer Artikel
    var recent = s.recent || [];
    var openNames = {};
    for (var on = 0; on < s.items.length; on++) {
      if (s.items[on].listId === list.id && !s.items[on].checked) {
        openNames[s.items[on].name.trim().toLowerCase()] = true;
      }
    }
    var chips = '';
    for (var r = 0; r < recent.length; r++) {
      var key = recent[r].name.trim().toLowerCase();
      if (openNames[key]) {
        continue;
      }
      chips += '<button type="button" class="hub-chip" data-hub="quick-add" data-index="' + r + '">' + icon('plus') + esc(recent[r].name) + '</button>';
      if (chips.split('<button').length > 9) {
        break;
      }
    }
    var whoHtml = '<select class="select" data-hub-change="who" aria-label="Wer trägt ein?"><option value="">Wer? (optional)</option>';
    for (var m = 0; m < S.members.length; m++) {
      whoHtml += '<option value="' + esc(S.members[m].name) + '"' + (S.members[m].name === S.who ? ' selected' : '') + '>' + esc(S.members[m].name) + '</option>';
    }
    whoHtml += '</select>';
    html += '<section class="hub-card shop-add-card">' +
      '<form class="shop-add-form" data-hub-form="add-item">' +
        '<div class="hub-form-grid">' +
          '<input class="input shop-add-name" id="hub-add-name" type="text" maxlength="120" placeholder="Artikel eintragen, z. B. Milch" autocomplete="off"' + (S.offline ? ' disabled' : '') + '>' +
          '<input class="input" id="hub-add-qty" type="text" maxlength="40" placeholder="Menge, z. B. 2 l" autocomplete="off"' + (S.offline ? ' disabled' : '') + '>' +
          '<input class="input" id="hub-add-price" type="text" maxlength="40" placeholder="Preisnotiz, z. B. 1,29 €" autocomplete="off"' + (S.offline ? ' disabled' : '') + '>' +
          '<select class="select" id="hub-add-store" aria-label="Markt"' + (S.offline ? ' disabled' : '') + '>' + storeOptionsHtml(list.storeId) + '</select>' +
          '<select class="select" id="hub-add-repeat" aria-label="Wiederholen"' + (S.offline ? ' disabled' : '') + '>';
    for (var rc = 0; rc < REPEAT_CHOICES.length; rc++) {
      html += '<option value="' + REPEAT_CHOICES[rc][0] + '">' + (rc === 0 ? 'Nicht wiederholen' : 'Wiederholen: ' + REPEAT_CHOICES[rc][1]) + '</option>';
    }
    html += '</select>' + whoHtml +
        '</div>' +
        '<div class="shop-add-row">' +
          '<input class="input" id="hub-add-note" type="text" maxlength="300" placeholder="Notiz (optional), z. B. laktosefrei" autocomplete="off"' + (S.offline ? ' disabled' : '') + '>' +
          '<label class="hub-checkbox"><input type="checkbox" id="hub-add-urgent"' + (S.offline ? ' disabled' : '') + '> Dringend</label>' +
          '<button type="submit" class="btn btn-primary"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Hinzufügen</button>' +
        '</div>' +
      '</form>' +
      (chips ? '<div class="shop-recent"><span class="hub-hint">Zuletzt gekauft:</span><div class="hub-chip-row">' + chips + '</div></div>' : '') +
    '</section>';

    // Barcode-Suche
    if (S.scanOpen) {
      html += renderScanPanel();
    }

    // Offene Artikel nach Märkten gruppiert
    var listItems = [];
    var checkedItems = [];
    for (var it = 0; it < s.items.length; it++) {
      var entry = s.items[it];
      if (entry.listId !== list.id) {
        continue;
      }
      if (entry.checked) {
        checkedItems.push(entry);
      } else {
        listItems.push(entry);
      }
    }
    var storeOrder = {};
    for (var so = 0; so < s.stores.length; so++) {
      storeOrder[s.stores[so].id] = so;
    }
    var noneOrder = s.stores.length;
    var groups = {};
    var groupOrder = [];
    for (var g = 0; g < listItems.length; g++) {
      var gi = listItems[g];
      var gk = gi.storeId && storeOrder[gi.storeId] !== undefined ? 's' + gi.storeId : 'none';
      if (!groups[gk]) {
        groups[gk] = [];
        groupOrder.push(gk);
      }
      groups[gk].push(gi);
    }
    groupOrder.sort(function (a, b) {
      var oa = a === 'none' ? noneOrder : storeOrder[parseInt(a.slice(1), 10)];
      var ob = b === 'none' ? noneOrder : storeOrder[parseInt(b.slice(1), 10)];
      return oa - ob;
    });
    var pending = {};
    for (var pq = 0; pq < S.outbox.length; pq++) {
      pending[S.outbox[pq].itemId] = true;
    }
    var itemsHtml = '';
    if (!listItems.length && !checkedItems.length) {
      itemsHtml = '<div class="hub-card hub-empty">Die Liste ist leer. Trag oben ein, was du brauchst – oder nimm einen Vorschlag aus „Zuletzt gekauft“.</div>';
    }
    for (var go = 0; go < groupOrder.length; go++) {
      var gkey = groupOrder[go];
      var gitems = groups[gkey];
      gitems.sort(function (a, b) {
        if (a.urgent !== b.urgent) {
          return a.urgent ? -1 : 1;
        }
        var an = a.name.toLowerCase();
        var bn = b.name.toLowerCase();
        return an < bn ? -1 : (an > bn ? 1 : a.id - b.id);
      });
      var title = gkey === 'none' ? 'Ohne Markt' : storeName(parseInt(gkey.slice(1), 10));
      itemsHtml += '<div class="shop-group"><div class="shop-group-head">' + icon('pin') + '<span>' + esc(title || 'Ohne Markt') + '</span><span class="shop-group-count">' + gitems.length + '</span></div>';
      for (var gi2 = 0; gi2 < gitems.length; gi2++) {
        itemsHtml += renderShoppingItem(gitems[gi2], list, pending[gitems[gi2].id]);
      }
      itemsHtml += '</div>';
    }

    var checkedHtml = '';
    if (checkedItems.length) {
      checkedItems.sort(function (a, b) {
        var aa = a.checkedAt || '';
        var bb = b.checkedAt || '';
        return aa < bb ? 1 : (aa > bb ? -1 : b.id - a.id);
      });
      checkedHtml = '<details class="hub-details"><summary>Erledigt (' + checkedItems.length + ')</summary><div class="shop-checked-list">';
      for (var ci = 0; ci < checkedItems.length; ci++) {
        var cItem = checkedItems[ci];
        checkedHtml += '<div class="shop-item is-checked">' +
          '<button type="button" class="hub-check is-checked" data-hub="toggle-item" data-id="' + cItem.id + '" aria-label="Wieder öffnen" title="Wieder öffnen">' + icon('check') + '</button>' +
          '<div class="shop-item-main"><div class="shop-item-title">' + esc(cItem.name) + (cItem.quantity ? ' <span class="shop-item-qty">' + esc(cItem.quantity) + '</span>' : '') + '</div>' +
          (cItem.priceNote ? '<div class="shop-item-meta"><span class="hub-badge is-price">' + esc(cItem.priceNote) + '</span></div>' : '') + '</div>' +
          '<div class="shop-item-actions">' +
            '<button type="button" class="mini-btn" data-hub="to-pantry" data-id="' + cItem.id + '" aria-label="In den Vorrat" title="In den Vorrat">' + icon('pot') + '</button>' +
            '<button type="button" class="mini-btn is-danger" data-hub="delete-item" data-id="' + cItem.id + '" aria-label="Löschen" title="Löschen">' + icon('trash') + '</button>' +
          '</div>' +
        '</div>';
      }
      checkedHtml += '<div class="shop-checked-foot"><button type="button" class="btn btn-ghost btn-sm" data-hub="clear-checked" data-id="' + list.id + '"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + 'Erledigte löschen</button></div></div></details>';
    }

    html += '<section class="shop-list">' +
      '<div class="shop-list-head"><div><div class="shop-list-title">' + esc(list.name) + '</div><div class="hub-hint">' + esc(list.storeId ? 'Standard-Markt: ' + storeName(list.storeId) : 'Kein Standard-Markt festgelegt') + '</div></div>' +
      '<button type="button" class="mini-btn" data-hub="list-edit-toggle" aria-label="Liste bearbeiten" title="Liste bearbeiten">' + icon('edit') + '</button></div>' +
      itemsHtml + checkedHtml +
    '</section>';
    return html;
  }

  function renderShoppingItem(item, list, isPending) {
    if (S.editItemId === item.id) {
      var repeatVal = '';
      for (var r = 0; r < REPEAT_CHOICES.length; r++) {
        if (parseInt(REPEAT_CHOICES[r][0], 10) === item.repeatDays) {
          repeatVal = REPEAT_CHOICES[r][0];
        }
      }
      if (!repeatVal && item.repeatDays) {
        repeatVal = String(item.repeatDays);
      }
      var repeatHtml = '';
      for (var r2 = 0; r2 < REPEAT_CHOICES.length; r2++) {
        repeatHtml += '<option value="' + REPEAT_CHOICES[r2][0] + '"' + (REPEAT_CHOICES[r2][0] === repeatVal ? ' selected' : '') + '>' + (r2 === 0 ? 'Nicht wiederholen' : 'Wiederholen: ' + REPEAT_CHOICES[r2][1]) + '</option>';
      }
      return '<form class="shop-item-edit" data-hub-form="edit-item" data-id="' + item.id + '">' +
        '<div class="hub-form-grid">' +
          '<input class="input" id="hub-edit-name" type="text" maxlength="120" value="' + esc(item.name) + '" placeholder="Artikel" aria-label="Artikel">' +
          '<input class="input" id="hub-edit-qty" type="text" maxlength="40" value="' + esc(item.quantity) + '" placeholder="Menge" aria-label="Menge">' +
          '<input class="input" id="hub-edit-price" type="text" maxlength="40" value="' + esc(item.priceNote) + '" placeholder="Preisnotiz" aria-label="Preisnotiz">' +
          '<select class="select" id="hub-edit-store" aria-label="Markt">' + storeOptionsHtml(item.storeId) + '</select>' +
          '<select class="select" id="hub-edit-repeat" aria-label="Wiederholen">' + repeatHtml + '</select>' +
        '</div>' +
        '<input class="input" id="hub-edit-note" type="text" maxlength="300" value="' + esc(item.note) + '" placeholder="Notiz (optional)" aria-label="Notiz">' +
        '<div class="shop-add-row"><label class="hub-checkbox"><input type="checkbox" id="hub-edit-urgent"' + (item.urgent ? ' checked' : '') + '> Dringend</label>' +
          '<button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Speichern</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-hub="cancel-edit-item">Abbrechen</button></div>' +
      '</form>';
    }
    var meta = '';
    if (item.quantity) {
      meta += '<span class="shop-item-qty">' + esc(item.quantity) + '</span>';
    }
    if (item.priceNote) {
      meta += '<span class="hub-badge is-price">' + esc(item.priceNote) + '</span>';
    }
    if (item.urgent) {
      meta += '<span class="hub-badge is-danger">Dringend</span>';
    }
    if (item.repeatDays) {
      meta += '<span class="hub-badge is-info">' + icon('repeat') + 'alle ' + item.repeatDays + ' Tage</span>';
    }
    if (isPending) {
      meta += '<span class="hub-badge is-warn">wird übertragen</span>';
    }
    var by = '';
    if (item.createdBy) {
      by = '<div class="shop-item-note">von ' + esc(item.createdBy) + '</div>';
    }
    return '<div class="shop-item">' +
      '<button type="button" class="hub-check" data-hub="toggle-item" data-id="' + item.id + '" aria-label="' + esc(item.name) + ' abhaken" title="Abhaken">' + icon('check') + '</button>' +
      '<div class="shop-item-main">' +
        '<div class="shop-item-title">' + esc(item.name) + '</div>' +
        (meta || by ? '<div class="shop-item-meta">' + meta + '</div>' : '') +
        (item.note ? '<div class="shop-item-note">' + esc(item.note) + '</div>' : '') + by +
      '</div>' +
      '<div class="shop-item-actions">' +
        '<button type="button" class="mini-btn" data-hub="edit-item" data-id="' + item.id + '" aria-label="' + esc(item.name) + ' bearbeiten" title="Bearbeiten">' + icon('edit') + '</button>' +
        '<button type="button" class="mini-btn is-danger" data-hub="delete-item" data-id="' + item.id + '" aria-label="' + esc(item.name) + ' löschen" title="Löschen">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>';
  }

  function renderScanPanel() {
    var html = '<section class="hub-card hub-subcard scan-panel"><div class="hub-card-head"><h3>Produkt per Barcode</h3><button type="button" class="mini-btn" data-hub="scan-close" aria-label="Schließen">' + icon('x') + '</button></div>' +
      '<p class="hub-hint">Barcode eintippen oder mit der Kamera scannen. Die Produktdaten kommen von Open Food Facts (Name, Marke, Nutri-Score, Allergene). Preise stehen dort nicht.</p>' +
      '<form class="hub-inline-form" data-hub-form="scan-code">' +
        '<input class="input" id="hub-scan-code" type="text" inputmode="numeric" maxlength="14" placeholder="Barcode, z. B. 3017620422003" value="' + esc(S.scanCode || '') + '" autocomplete="off" aria-label="Barcode">' +
        '<button type="submit" class="btn btn-primary btn-sm"' + (S.offline || S.scanBusy ? ' disabled' : '') + '>' + icon('scan') + 'Suchen</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-hub="scan-camera"' + (S.scanBusy ? ' disabled' : '') + '>' + icon('camera') + (S.scanStream ? 'Kamera läuft' : 'Kamera scannen') + '</button>' +
      '</form>' +
      (S.scanStream ? '<video id="hub-scan-video" class="scan-video" playsinline muted></video><p class="hub-hint">Barcode vor die Kamera halten.</p>' : '') +
      (S.scanBusy ? '<div class="hub-hint">Wird gesucht …</div>' : '') +
      (S.scanError ? '<div class="hub-banner is-error">' + icon('info') + '<span>' + esc(S.scanError) + '</span></div>' : '');
    if (S.scanProduct) {
      var p = S.scanProduct;
      html += '<div class="scan-result">' +
        '<div class="scan-result-name">' + esc(p.name) + '</div>' +
        '<div class="hub-muted">' + esc([p.brand, p.quantity].filter(Boolean).join(' · ')) + '</div>' +
        '<div class="scan-badges">' +
          (p.nutriscore ? '<span class="hub-badge is-nutri nutriscore-' + esc(p.nutriscore) + '">Nutri-Score ' + esc(p.nutriscore.toUpperCase()) + '</span>' : '') +
          (p.nova ? '<span class="hub-badge">NOVA ' + p.nova + '</span>' : '') +
        '</div>' +
        (p.allergens && p.allergens.length ? '<div class="scan-line"><strong>Allergene:</strong> ' + esc(p.allergens.join(', ')) + '</div>' : '') +
        (p.ingredients ? '<div class="scan-line"><strong>Zutaten:</strong> ' + esc(p.ingredients) + '</div>' : '') +
        '<div class="hub-chip-row scan-actions">' +
          '<button type="button" class="btn btn-primary btn-sm" data-hub="scan-to-shopping"' + (S.offline ? ' disabled' : '') + '>' + icon('cart') + 'Auf die Einkaufsliste</button>' +
          '<button type="button" class="btn btn-outline btn-sm" data-hub="scan-to-pantry"' + (S.offline ? ' disabled' : '') + '>' + icon('pot') + 'In den Vorrat</button>' +
        '</div>' +
      '</div>';
    }
    return html + '</section>';
  }

  /* --- Einkauf: Aktionen --------------------------------------------- */

  function findShoppingItem(id) {
    var items = (S.shopping && S.shopping.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === id) {
        return items[i];
      }
    }
    return null;
  }

  function applyShopping(data) {
    if (data && data.shopping) {
      S.shopping = data.shopping;
      cacheSave('shopping', S.shopping);
    }
    paint();
  }

  function toggleItem(id) {
    var item = findShoppingItem(id);
    if (!item) {
      return;
    }
    var target = !item.checked;
    item.checked = target;
    item.checkedAt = target ? nowIso() : null;
    cacheSave('shopping', S.shopping);
    paint();
    if (S.offline) {
      queueToggle(id, target);
      paint();
      toast('Offline abgehakt – wird übertragen, sobald Verbindung da ist.');
      return;
    }
    request('PUT', '/api/shopping/items/' + id, { checked: target }).then(function (data) {
      S.offline = false;
      applyShopping(data);
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        queueToggle(id, target);
        cacheSave('shopping', S.shopping);
        paint();
        toast('Offline abgehakt – wird übertragen, sobald Verbindung da ist.');
      } else {
        item.checked = !target;
        item.checkedAt = null;
        paint();
        handleError(err);
      }
    });
  }

  function submitAddItem(form) {
    if (!requireOnline()) {
      return;
    }
    var list = activeList();
    if (!list) {
      return;
    }
    var nameInput = byId('hub-add-name');
    var name = nameInput ? nameInput.value.trim() : '';
    if (!name) {
      toast('Bitte einen Artikel eintragen.');
      if (nameInput) { nameInput.focus(); }
      return;
    }
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    var storeValue = byId('hub-add-store').value;
    var payload = {
      listId: list.id,
      name: name,
      quantity: byId('hub-add-qty').value.trim(),
      note: byId('hub-add-note').value.trim(),
      priceNote: byId('hub-add-price').value.trim(),
      urgent: byId('hub-add-urgent').checked,
      storeId: storeValue ? parseInt(storeValue, 10) : null,
      repeatDays: parseInt(byId('hub-add-repeat').value, 10) || 0,
      createdBy: S.who || ''
    };
    request('POST', '/api/shopping/items', payload).then(function (data) {
      S.focusId = 'hub-add-name';
      applyShopping(data);
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function submitEditItem(form, id) {
    if (!requireOnline()) {
      return;
    }
    var name = byId('hub-edit-name').value.trim();
    if (!name) {
      toast('Bitte einen Artikel eintragen.');
      byId('hub-edit-name').focus();
      return;
    }
    var storeValue = byId('hub-edit-store').value;
    var payload = {
      name: name,
      quantity: byId('hub-edit-qty').value.trim(),
      note: byId('hub-edit-note').value.trim(),
      priceNote: byId('hub-edit-price').value.trim(),
      urgent: byId('hub-edit-urgent').checked,
      storeId: storeValue ? parseInt(storeValue, 10) : null,
      repeatDays: parseInt(byId('hub-edit-repeat').value, 10) || 0
    };
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request('PUT', '/api/shopping/items/' + id, payload).then(function (data) {
      S.editItemId = null;
      applyShopping(data);
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function quickAdd(index) {
    if (!requireOnline()) {
      return;
    }
    var list = activeList();
    var recent = (S.shopping && S.shopping.recent) || [];
    var entry = recent[index];
    if (!list || !entry) {
      return;
    }
    request('POST', '/api/shopping/items', {
      listId: list.id,
      name: entry.name,
      quantity: '',
      note: '',
      priceNote: entry.priceNote || '',
      urgent: false,
      storeId: entry.storeId || null,
      repeatDays: 0,
      createdBy: S.who || ''
    }).then(applyShopping, handleError);
  }

  function deleteItem(id) {
    if (!requireOnline()) {
      return;
    }
    request('DELETE', '/api/shopping/items/' + id).then(applyShopping, handleError);
  }

  function toPantryFromItem(id) {
    if (!requireOnline()) {
      return;
    }
    var item = findShoppingItem(id);
    if (!item) {
      return;
    }
    request('POST', '/api/pantry', {
      name: item.name,
      quantity: item.quantity || '',
      unit: '',
      location: 'Vorratsschrank',
      expiresOn: null,
      note: item.priceNote ? 'Preis: ' + item.priceNote : ''
    }).then(function (data) {
      S.pantry = data.items || [];
      cacheSave('pantry', S.pantry);
      toast('„' + item.name + '“ ist im Vorrat.');
    }, handleError);
  }

  function clearChecked(listId) {
    if (!requireOnline()) {
      return;
    }
    if (!window.confirm('Alle erledigten Artikel dieser Liste löschen?')) {
      return;
    }
    request('POST', '/api/shopping/clear-checked', { listId: listId }).then(applyShopping, handleError);
  }

  function submitAddList(form) {
    if (!requireOnline()) {
      return;
    }
    var name = byId('hub-new-list-name').value.trim();
    if (!name) {
      toast('Bitte einen Namen für die Liste eingeben.');
      byId('hub-new-list-name').focus();
      return;
    }
    var storeValue = byId('hub-new-list-store').value;
    request('POST', '/api/shopping/lists', { name: name, storeId: storeValue ? parseInt(storeValue, 10) : null }).then(function (data) {
      S.newListOpen = false;
      pickList(data.id);
      applyShopping(data);
    }, handleError);
  }

  function submitEditList(form, id) {
    if (!requireOnline()) {
      return;
    }
    var name = byId('hub-list-name').value.trim();
    if (!name) {
      toast('Bitte einen Namen für die Liste eingeben.');
      byId('hub-list-name').focus();
      return;
    }
    var storeValue = byId('hub-list-store').value;
    request('PUT', '/api/shopping/lists/' + id, { name: name, storeId: storeValue ? parseInt(storeValue, 10) : null }).then(function (data) {
      S.listEditOpen = false;
      applyShopping(data);
    }, handleError);
  }

  function deleteList(id) {
    if (!requireOnline()) {
      return;
    }
    if (!window.confirm('Diese Liste mit allen Artikeln löschen?')) {
      return;
    }
    request('DELETE', '/api/shopping/lists/' + id).then(function (data) {
      S.activeListId = null;
      S.listEditOpen = false;
      applyShopping(data);
    }, handleError);
  }

  function submitAddStore(form) {
    if (!requireOnline()) {
      return;
    }
    var input = byId('hub-store-name');
    var name = input ? input.value.trim() : '';
    if (!name) {
      toast('Bitte einen Marktnamen eingeben.');
      if (input) { input.focus(); }
      return;
    }
    request('POST', '/api/stores', { name: name }).then(function (data) {
      S.focusId = 'hub-store-name';
      applyShopping(data);
    }, handleError);
  }

  function deleteStore(id) {
    if (!requireOnline()) {
      return;
    }
    if (!window.confirm('Markt entfernen? Die Artikel bleiben erhalten und stehen dann unter „Ohne Markt“.')) {
      return;
    }
    request('DELETE', '/api/stores/' + id).then(applyShopping, handleError);
  }

  /* --- Barcode-Scan -------------------------------------------------- */

  function stopScan() {
    if (S.scanTimer) {
      window.clearInterval(S.scanTimer);
      S.scanTimer = null;
    }
    if (S.scanStream) {
      try {
        var tracks = S.scanStream.getTracks();
        for (var i = 0; i < tracks.length; i++) {
          tracks[i].stop();
        }
      } catch (err) {
        /* ignorieren */
      }
      S.scanStream = null;
    }
  }

  function closeScan() {
    stopScan();
    S.scanOpen = false;
    S.scanError = '';
    S.scanProduct = null;
    S.scanBusy = false;
  }

  function attachStreamToVideo() {
    var video = byId('hub-scan-video');
    if (!video || !S.scanStream) {
      return;
    }
    try {
      video.srcObject = S.scanStream;
      video.muted = true;
      var playing = video.play();
      if (playing && playing.catch) {
        playing.catch(function () {});
      }
    } catch (err) {
      /* ignorieren */
    }
  }

  function detectScanFrame() {
    var video = byId('hub-scan-video');
    if (!video || !S.scanStream || video.readyState < 2) {
      return;
    }
    if (!S.detector) {
      try {
        S.detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
      } catch (err) {
        try {
          S.detector = new window.BarcodeDetector();
        } catch (err2) {
          stopScan();
          S.scanError = 'Der Kamera-Scan wird von diesem Browser nicht unterstützt. Bitte den Barcode eintippen.';
          paint();
          return;
        }
      }
    }
    S.detector.detect(video).then(function (codes) {
      if (!codes || !codes.length) {
        return;
      }
      var code = String(codes[0].rawValue || '').replace(/\D/g, '');
      if (code.length >= 8) {
        stopScan();
        lookupBarcode(code);
      }
    }, function () {});
  }

  function startScanCamera() {
    if (S.scanStream) {
      return;
    }
    if (!window.isSecureContext) {
      S.scanError = 'Der Kamera-Scan braucht eine sichere HTTPS-Adresse. Bitte den Barcode eintippen.';
      paint();
      return;
    }
    if (!scanSupported()) {
      S.scanError = 'Dieser Browser kann hier nicht per Kamera scannen. Bitte den Barcode eintippen.';
      paint();
      return;
    }
    S.scanError = '';
    S.scanBusy = true;
    paint();
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (stream) {
      if (!S.scanOpen) {
        var tracks = stream.getTracks();
        for (var i = 0; i < tracks.length; i++) { tracks[i].stop(); }
        return;
      }
      S.scanStream = stream;
      S.scanBusy = false;
      S.scanTimer = window.setInterval(detectScanFrame, 350);
      paint();
      attachStreamToVideo();
    }, function () {
      S.scanBusy = false;
      S.scanError = 'Die Kamera konnte nicht geöffnet werden. Erlaube den Kamerazugriff oder tippe den Barcode ein.';
      paint();
    });
  }

  function lookupBarcode(code) {
    code = String(code || '').replace(/\s+/g, '');
    if (!/^\d{8,14}$/.test(code)) {
      S.scanError = 'Bitte eine gültige Barcode-Nummer (8 bis 14 Ziffern) eingeben.';
      paint();
      return;
    }
    stopScan();
    S.scanCode = code;
    S.scanError = '';
    S.scanProduct = null;
    S.scanBusy = true;
    paint();
    request('GET', '/api/off/product/' + encodeURIComponent(code)).then(function (data) {
      S.scanBusy = false;
      if (data && data.found && data.product) {
        S.scanProduct = data.product;
        S.offline = false;
      } else {
        S.scanError = 'Produkt nicht gefunden. Du kannst den Artikel oben von Hand eintragen.';
      }
      paint();
    }, function (err) {
      S.scanBusy = false;
      S.scanError = err.message || 'Open Food Facts ist gerade nicht erreichbar.';
      paint();
    });
  }

  function submitScanCode(form) {
    lookupBarcode(byId('hub-scan-code') ? byId('hub-scan-code').value : '');
  }

  function scanToShopping() {
    var p = S.scanProduct;
    var list = activeList();
    if (!p || !list || !requireOnline()) {
      return;
    }
    request('POST', '/api/shopping/items', {
      listId: list.id,
      name: p.name,
      quantity: '',
      note: p.brand || '',
      priceNote: '',
      urgent: false,
      storeId: list.storeId,
      repeatDays: 0,
      createdBy: S.who || ''
    }).then(function (data) {
      closeScan();
      S.shopping = data.shopping;
      cacheSave('shopping', S.shopping);
      paint();
      toast('„' + p.name + '“ steht auf der Einkaufsliste.');
    }, handleError);
  }

  function scanToPantry() {
    var p = S.scanProduct;
    if (!p || !requireOnline()) {
      return;
    }
    var noteParts = [];
    if (p.brand) { noteParts.push(p.brand); }
    if (p.nutriscore) { noteParts.push('Nutri-Score ' + p.nutriscore.toUpperCase()); }
    if (p.nova) { noteParts.push('NOVA ' + p.nova); }
    request('POST', '/api/pantry', {
      name: p.name,
      quantity: p.quantity || '',
      unit: '',
      location: 'Vorratsschrank',
      expiresOn: null,
      note: noteParts.join(' · ')
    }).then(function (data) {
      S.pantry = data.items || [];
      cacheSave('pantry', S.pantry);
      closeScan();
      paint();
      toast('„' + p.name + '“ ist im Vorrat.');
    }, handleError);
  }

  /* ------------------------------------------------------------------ */
  /* Aufgaben und Müllabfuhr                                            */
  /* ------------------------------------------------------------------ */

  var TASK_REPEATS = [['', 'Nicht wiederholen'], ['day:1', 'Täglich'], ['week:1', 'Wöchentlich'], ['week:2', 'Alle 2 Wochen'], ['week:4', 'Alle 4 Wochen'], ['month:1', 'Monatlich'], ['year:1', 'Jährlich']];

  function loadTasks(soft) {
    return request('GET', '/api/tasks').then(function (data) {
      S.offline = false;
      S.tasks = data;
      S.tasksError = '';
      cacheSave('tasks', data);
      if (!soft || !isEditing()) {
        paint();
      }
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        var cached = cacheLoad('tasks');
        if (cached && cached.data) {
          S.tasks = cached.data;
        }
        if (!soft || !isEditing()) {
          paint();
        }
      } else {
        S.tasksError = err.message || 'Aufgaben konnten nicht geladen werden.';
        paint();
      }
    });
  }

  function taskRepeatLabel(unit, every) {
    if (!unit) {
      return '';
    }
    var names = { day: 'täglich', week: 'wöchentlich', month: 'monatlich', year: 'jährlich' };
    if (every > 1) {
      var plural = { day: 'Tage', week: 'Wochen', month: 'Monate', year: 'Jahre' };
      return 'alle ' + every + ' ' + (plural[unit] || '');
    }
    return names[unit] || '';
  }

  function taskRepeatValue(task) {
    if (!task || !task.repeatUnit) {
      return '';
    }
    return task.repeatUnit + ':' + (task.repeatEvery || 1);
  }

  function renderTaskRow(task) {
    var meta = dueBadge(task.dueDate);
    if (task.memberId || task.memberName) {
      meta += memberChip(task.memberId, task.memberName, task.memberColor);
    }
    if (task.repeatUnit) {
      meta += '<span class="hub-badge is-info">' + icon('repeat') + esc(taskRepeatLabel(task.repeatUnit, task.repeatEvery)) + '</span>';
    }
    if (task.reminderTime) {
      meta += '<span class="hub-muted hub-reminder-note">' + icon('bell') + esc(task.reminderTime) + (task.remindDayBefore ? ' am Vortag' : '') + '</span>';
    }
    if (isTaskPending(task.id)) {
      meta += '<span class="hub-badge is-warn">wird übertragen</span>';
    }
    return '<div class="hub-task-row' + (task.done ? ' is-done' : '') + '">' +
      '<button type="button" class="hub-check' + (task.done ? ' is-checked' : '') + '" data-hub="toggle-task" data-id="' + task.id + '" aria-label="' + esc(task.title) + (task.done ? ' wieder öffnen' : ' erledigt') + '" title="' + (task.done ? 'Wieder öffnen' : 'Erledigt') + '">' + icon('check') + '</button>' +
      '<div class="hub-task-body"><div class="hub-task-title">' + esc(task.title) + '</div>' +
      (task.note ? '<div class="hub-task-note">' + esc(task.note) + '</div>' : '') +
      '<div class="hub-task-meta">' + meta + '</div></div>' +
      '<div class="shop-item-actions">' +
        '<button type="button" class="mini-btn" data-hub="task-edit" data-id="' + task.id + '" aria-label="' + esc(task.title) + ' bearbeiten" title="Bearbeiten">' + icon('edit') + '</button>' +
        '<button type="button" class="mini-btn is-danger" data-hub="task-delete" data-id="' + task.id + '" aria-label="' + esc(task.title) + ' löschen" title="Löschen">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>';
  }

  function renderTaskForm(editing) {
    var task = editing || {};
    var category = editing ? editing.category : S.taskFormCategory;
    var selectedRepeat = taskRepeatValue(editing);
    var repeatHtml = '';
    for (var i = 0; i < TASK_REPEATS.length; i++) {
      repeatHtml += '<option value="' + TASK_REPEATS[i][0] + '"' + (TASK_REPEATS[i][0] === selectedRepeat ? ' selected' : '') + '>' + TASK_REPEATS[i][1] + '</option>';
    }
    return '<form class="hub-card hub-subcard hub-form-card" data-hub-form="save-task"' + (editing ? ' data-id="' + editing.id + '"' : '') + '>' +
      '<div class="hub-card-head"><h3>' + (editing ? 'Eintrag bearbeiten' : (category === 'trash' ? 'Neue Müllabfuhr' : 'Neue Aufgabe')) + '</h3><button type="button" class="mini-btn" data-hub="task-cancel" aria-label="Schließen">' + icon('x') + '</button></div>' +
      '<div class="hub-form-grid">' +
        '<input class="input hub-span-2" id="hub-task-title" type="text" maxlength="120" placeholder="' + (category === 'trash' ? 'z. B. Restmüll, Gelber Sack' : 'z. B. Bad putzen, Turnzeug einpacken') + '" value="' + esc(task.title || '') + '" autocomplete="off">' +
        '<select class="select" id="hub-task-category" aria-label="Art"><option value="task"' + (category !== 'trash' ? ' selected' : '') + '>Aufgabe</option><option value="trash"' + (category === 'trash' ? ' selected' : '') + '>Müllabfuhr</option></select>' +
        '<select class="select" id="hub-task-member" aria-label="Person">' + memberSelectHtml(task.memberId || null, 'Niemand') + '</select>' +
        '<input class="input" id="hub-task-due" type="date" value="' + esc(task.dueDate || '') + '" aria-label="Fällig am">' +
        '<select class="select" id="hub-task-repeat" aria-label="Wiederholung">' + repeatHtml + '</select>' +
        '<input class="input" id="hub-task-reminder" type="time" value="' + esc(task.reminderTime || '') + '" aria-label="Erinnerungszeit">' +
        '<label class="hub-checkbox"><input type="checkbox" id="hub-task-daybefore"' + (task.remindDayBefore ? ' checked' : '') + '> Am Vortag erinnern</label>' +
        '<input class="input hub-span-2" id="hub-task-note" type="text" maxlength="500" placeholder="Notiz (optional)" value="' + esc(task.note || '') + '" autocomplete="off">' +
      '</div>' +
      '<p class="hub-hint">Erinnerungen kommen per ntfy (einzurichten unter Familie → Erinnerungen). Bei Müllabfuhr zum Beispiel 18:00 Uhr am Vortag.</p>' +
      '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm">Speichern</button><button type="button" class="btn btn-ghost btn-sm" data-hub="task-cancel">Abbrechen</button></div>' +
    '</form>';
  }

  function renderTasks() {
    var head = sectionHead('Aufgaben', 'Aufgaben & Müllabfuhr', 'Putzplan, Ämter und wiederkehrende Termine im Blick.',
      '<button type="button" class="btn btn-outline btn-sm" data-hub="task-new" data-category="trash">' + icon('trash') + 'Müllabfuhr</button>' +
      '<button type="button" class="btn btn-primary btn-sm" data-hub="task-new" data-category="task">' + icon('plus') + 'Neue Aufgabe</button>');
    var html = head + offlineBanner() + errorBanner(S.tasksError);
    var data = S.tasks;
    if (!data) {
      return html + (S.tasksError ? '' : loadingCard('Aufgaben werden geladen …'));
    }
    var editing = null;
    if (S.taskFormOpen && S.taskEditId) {
      for (var e = 0; e < data.tasks.length; e++) {
        if (data.tasks[e].id === S.taskEditId) {
          editing = data.tasks[e];
        }
      }
    }
    if (S.taskFormOpen) {
      html += renderTaskForm(editing);
    }

    // Diese Woche erledigt
    var weekDone = data.weekDone || [];
    if (weekDone.length) {
      var stats = '';
      for (var w = 0; w < weekDone.length; w++) {
        var wd = weekDone[w];
        var label = wd.memberId ? (findMember(wd.memberId) ? findMember(wd.memberId).name : 'Person') : 'Ohne Person';
        stats += '<span class="hub-stat"><strong>' + wd.count + '</strong> ' + esc(label) + '</span>';
      }
      html += '<div class="hub-card hub-stats"><span class="hub-hint">Diese Woche erledigt:</span> ' + stats + '</div>';
    }

    var openTasks = [];
    var openTrash = [];
    var doneTasks = [];
    for (var i = 0; i < data.tasks.length; i++) {
      var task = data.tasks[i];
      if (task.done) {
        doneTasks.push(task);
      } else if (task.category === 'trash') {
        openTrash.push(task);
      } else {
        openTasks.push(task);
      }
    }

    html += '<section class="hub-card"><div class="hub-card-head"><h3>Aufgaben</h3><span class="hub-muted">' + openTasks.length + ' offen</span></div>';
    if (!openTasks.length) {
      html += '<div class="hub-empty">Keine offenen Aufgaben. Zeit für etwas Schönes!</div>';
    } else {
      for (var t = 0; t < openTasks.length; t++) {
        html += renderTaskRow(openTasks[t]);
      }
    }
    html += '</section>';

    html += '<section class="hub-card"><div class="hub-card-head"><h3>Müllabfuhr</h3><span class="hub-muted">' + openTrash.length + ' Termine</span></div>';
    if (!openTrash.length) {
      html += '<div class="hub-empty">Noch keine Müllabfuhr eingetragen. Mit „Müllabfuhr“ oben legst du Abholtage mit Erinnerung an.</div>';
    } else {
      for (var tr = 0; tr < openTrash.length; tr++) {
        html += renderTaskRow(openTrash[tr]);
      }
    }
    html += '</section>';

    if (doneTasks.length) {
      html += '<details class="hub-details hub-card"><summary>Erledigt (' + doneTasks.length + ')</summary>';
      for (var d = 0; d < doneTasks.length; d++) {
        html += renderTaskRow(doneTasks[d]);
      }
      html += '</details>';
    }
    return html;
  }

  function startTaskForm(category) {
    S.taskFormOpen = true;
    S.taskEditId = null;
    S.taskFormCategory = category === 'trash' ? 'trash' : 'task';
    paint();
    S.focusId = 'hub-task-title';
    paint();
  }

  function addTaskRepeat(day, unit, every) {
    every = Math.max(1, parseInt(every, 10) || 1);
    var x = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    if (unit === 'day') {
      x.setDate(x.getDate() + every);
    } else if (unit === 'week') {
      x.setDate(x.getDate() + 7 * every);
    } else if (unit === 'month') {
      x.setMonth(x.getMonth() + every);
    } else if (unit === 'year') {
      x.setFullYear(x.getFullYear() + every);
    }
    return x;
  }

  function applyOptimisticTaskToggle(task) {
    if (task.done) {
      task.done = false;
      task.doneAt = null;
      return;
    }
    if (task.repeatUnit) {
      var today = todayDate();
      var base = task.dueDate ? parseIso(task.dueDate) : todayDate();
      var next = addTaskRepeat(base, task.repeatUnit, task.repeatEvery || 1);
      var guard = 0;
      while (next <= today && guard < 1000) {
        next = addTaskRepeat(next, task.repeatUnit, task.repeatEvery || 1);
        guard++;
      }
      task.dueDate = isoDate(next);
      task.lastDoneAt = nowIso();
      task.done = false;
      task.doneAt = null;
    } else {
      task.done = true;
      task.doneAt = nowIso();
      task.lastDoneAt = task.doneAt;
    }
  }

  function collectTaskCopies(id) {
    var refs = [];
    function add(list) {
      if (!list) { return; }
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id && refs.indexOf(list[i]) === -1) {
          refs.push(list[i]);
        }
      }
    }
    add(S.tasks && S.tasks.tasks);
    add(S.today && S.today.tasks);
    add(S.today && S.today.trash);
    add(S.week && S.week.tasks);
    return refs;
  }

  function pruneTodayLocal() {
    if (!S.today) {
      return;
    }
    var day = todayIso();
    var tomorrow = isoDate(addDays(todayDate(), 1));
    S.today.tasks = (S.today.tasks || []).filter(function (t) {
      return !t.done && t.dueDate && t.dueDate <= day;
    });
    S.today.trash = (S.today.trash || []).filter(function (t) {
      return !t.done && t.dueDate && t.dueDate <= tomorrow;
    });
  }

  function saveTaskCaches() {
    if (S.tasks) {
      cacheSave('tasks', S.tasks);
    }
    if (S.today) {
      cacheSave('today', { date: S.today.date, data: S.today });
    }
    if (S.week) {
      cacheSave('week', S.week);
    }
  }

  function applyTaskFields(task, payload) {
    task.title = payload.title;
    task.note = payload.note;
    task.memberId = payload.memberId;
    task.dueDate = payload.dueDate;
    task.repeatUnit = payload.repeatUnit;
    task.repeatEvery = payload.repeatEvery;
    task.reminderTime = payload.reminderTime;
    task.remindDayBefore = payload.remindDayBefore;
    task.category = payload.category;
    var member = findMember(payload.memberId);
    task.memberName = member ? member.name : '';
    task.memberColor = member ? member.color : '';
    task.updatedAt = nowIso();
  }

  function buildLocalTask(payload, id) {
    var member = findMember(payload.memberId);
    var stamp = nowIso();
    return {
      id: id,
      title: payload.title,
      note: payload.note,
      memberId: payload.memberId,
      memberName: member ? member.name : '',
      memberColor: member ? member.color : '',
      dueDate: payload.dueDate,
      repeatUnit: payload.repeatUnit,
      repeatEvery: payload.repeatEvery,
      reminderTime: payload.reminderTime,
      remindDayBefore: payload.remindDayBefore,
      category: payload.category,
      done: false,
      doneAt: null,
      lastDoneAt: null,
      createdAt: stamp,
      updatedAt: stamp
    };
  }

  function saveTaskOffline(id, payload) {
    if (id) {
      if (id < 0) {
        var queued = false;
        for (var i = 0; i < S.outbox.length; i++) {
          if (S.outbox[i].kind === 'task-save' && S.outbox[i].tempId === id) {
            S.outbox[i].payload = payload;
            queued = true;
          }
        }
        if (!queued) {
          queueOutbox({ kind: 'task-save', taskId: id, payload: payload });
        } else {
          saveOutbox();
        }
      } else {
        queueOutbox({ kind: 'task-save', taskId: id, payload: payload });
      }
      var copies = collectTaskCopies(id);
      for (var c = 0; c < copies.length; c++) {
        applyTaskFields(copies[c], payload);
      }
    } else {
      var tempId = nextTempTaskId();
      queueOutbox({ kind: 'task-save', tempId: tempId, taskId: null, payload: payload });
      if (!S.tasks) {
        S.tasks = { tasks: [], weekDone: [] };
      }
      S.tasks.tasks.unshift(buildLocalTask(payload, tempId));
    }
    S.taskFormOpen = false;
    S.taskEditId = null;
    saveTaskCaches();
    paint();
    toast('Offline gespeichert – wird übertragen, sobald Verbindung da ist.');
  }

  function toggleTaskOffline(id) {
    var copies = collectTaskCopies(id);
    if (!copies.length) {
      return;
    }
    for (var i = 0; i < copies.length; i++) {
      applyOptimisticTaskToggle(copies[i]);
    }
    queueOutbox({ kind: 'task-toggle', taskId: id });
    pruneTodayLocal();
    saveTaskCaches();
    paint();
    toast('Offline erledigt – wird übertragen, sobald Verbindung da ist.');
  }

  function deleteTaskOffline(id) {
    if (id < 0) {
      var kept = [];
      for (var i = 0; i < S.outbox.length; i++) {
        var a = S.outbox[i];
        var isTempSave = a.kind === 'task-save' && a.tempId === id;
        var isRelated = (a.kind === 'task-toggle' || a.kind === 'task-delete' || a.kind === 'task-save') && a.taskId === id;
        if (!isTempSave && !isRelated) {
          kept.push(a);
        }
      }
      S.outbox = kept;
      saveOutbox();
    } else {
      queueOutbox({ kind: 'task-delete', taskId: id });
    }
    if (S.tasks) {
      S.tasks.tasks = S.tasks.tasks.filter(function (t) { return t.id !== id; });
    }
    if (S.today) {
      S.today.tasks = (S.today.tasks || []).filter(function (t) { return t.id !== id; });
      S.today.trash = (S.today.trash || []).filter(function (t) { return t.id !== id; });
    }
    if (S.week) {
      S.week.tasks = (S.week.tasks || []).filter(function (t) { return t.id !== id; });
    }
    if (S.taskEditId === id) {
      S.taskFormOpen = false;
      S.taskEditId = null;
    }
    saveTaskCaches();
    paint();
    toast('Offline gelöscht – wird übertragen, sobald Verbindung da ist.');
  }

  function submitTaskForm(form, id) {
    var title = byId('hub-task-title').value.trim();
    if (!title) {
      toast('Bitte einen Titel eingeben.');
      byId('hub-task-title').focus();
      return;
    }
    var repeatValue = byId('hub-task-repeat').value;
    var repeatUnit = '';
    var repeatEvery = 1;
    if (repeatValue) {
      var parts = repeatValue.split(':');
      repeatUnit = parts[0];
      repeatEvery = parseInt(parts[1], 10) || 1;
    }
    var memberValue = byId('hub-task-member').value;
    var category = byId('hub-task-category').value;
    var payload = {
      title: title,
      note: byId('hub-task-note').value.trim(),
      memberId: memberValue ? parseInt(memberValue, 10) : null,
      dueDate: byId('hub-task-due').value || null,
      repeatUnit: repeatUnit,
      repeatEvery: repeatEvery,
      reminderTime: byId('hub-task-reminder').value || null,
      remindDayBefore: byId('hub-task-daybefore').checked,
      category: category
    };
    if (category === 'trash' && payload.remindDayBefore && !payload.reminderTime) {
      payload.reminderTime = '18:00';
    }
    if (S.offline) {
      saveTaskOffline(id, payload);
      return;
    }
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request(id ? 'PUT' : 'POST', id ? '/api/tasks/' + id : '/api/tasks', payload).then(function (data) {
      S.offline = false;
      S.tasks = data;
      cacheSave('tasks', data);
      S.taskFormOpen = false;
      S.taskEditId = null;
      paint();
      toast(category === 'trash' ? 'Müllabfuhr gespeichert.' : 'Aufgabe gespeichert.');
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        saveTaskOffline(id, payload);
        return;
      }
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function findTaskEverywhere(id) {
    if (S.tasks) {
      for (var i = 0; i < S.tasks.tasks.length; i++) {
        if (S.tasks.tasks[i].id === id) {
          return S.tasks.tasks[i];
        }
      }
    }
    if (S.today) {
      var lists = [S.today.tasks || [], S.today.trash || []];
      for (var l = 0; l < lists.length; l++) {
        for (var t = 0; t < lists[l].length; t++) {
          if (lists[l][t].id === id) {
            return lists[l][t];
          }
        }
      }
    }
    return null;
  }

  function toggleTask(id) {
    var before = findTaskEverywhere(id);
    if (S.offline) {
      toggleTaskOffline(id);
      return;
    }
    request('POST', '/api/tasks/' + id + '/toggle', {}).then(function (data) {
      S.offline = false;
      var after = null;
      for (var i = 0; i < data.tasks.length; i++) {
        if (data.tasks[i].id === id) {
          after = data.tasks[i];
        }
      }
      S.tasks = data;
      cacheSave('tasks', data);
      if (S.section === 'tasks') {
        paint();
        if (after) {
          if (after.done && (!before || !before.done)) {
            toast('Erledigt.');
          } else if (before && after.dueDate && after.dueDate !== before.dueDate) {
            toast('Erledigt – nächster Termin: ' + formatShort(after.dueDate));
          }
        }
      } else if (S.section === 'heute') {
        loadToday(false);
      } else if (S.section === 'week') {
        loadWeek(false);
      }
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        toggleTaskOffline(id);
        return;
      }
      handleError(err);
    });
  }

  function deleteTask(id) {
    if (!window.confirm('Diesen Eintrag wirklich löschen?')) {
      return;
    }
    if (S.offline) {
      deleteTaskOffline(id);
      return;
    }
    request('DELETE', '/api/tasks/' + id).then(function (data) {
      S.offline = false;
      S.tasks = data;
      cacheSave('tasks', data);
      if (S.taskEditId === id) {
        S.taskFormOpen = false;
        S.taskEditId = null;
      }
      if (S.section === 'week') {
        loadWeek(false);
      } else {
        paint();
      }
      toast('Eintrag gelöscht.');
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        deleteTaskOffline(id);
        return;
      }
      handleError(err);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Küche: Wochenplan, Rezepte, Vorrat                                 */
  /* ------------------------------------------------------------------ */

  function loadKitchen(soft) {
    var start = currentWeekStart();
    var end = isoDate(addDays(parseIso(start), 6));
    return Promise.all([
      request('GET', '/api/kitchen?start=' + start + '&end=' + end),
      request('GET', '/api/pantry'),
      request('GET', '/api/kitchen/suggestions')
    ]).then(function (results) {
      S.offline = false;
      S.kitchenError = '';
      S.kitchen = results[0];
      S.kitchen.weekStart = start;
      S.pantry = results[1].items || [];
      S.suggestions = results[2];
      cacheSave('kitchen', S.kitchen);
      cacheSave('pantry', S.pantry);
      cacheSave('suggestions', S.suggestions);
      if (!soft || !isEditing()) {
        paint();
      }
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        var cached = cacheLoad('kitchen');
        var base = cached && cached.data ? cached.data : null;
        if (!S.kitchen) {
          S.kitchen = {
            recipes: base ? base.recipes || [] : [],
            plan: base && base.weekStart === start ? base.plan || [] : [],
            lists: base ? base.lists || [] : [],
            slots: ['Mittag', 'Abend', 'Snack'],
            weekStart: start
          };
        } else if (base && base.weekStart === start) {
          S.kitchen.plan = base.plan || [];
        } else {
          S.kitchen.plan = [];
        }
        var pantryCache = cacheLoad('pantry');
        if (pantryCache && pantryCache.data) {
          S.pantry = pantryCache.data;
        }
        var suggestCache = cacheLoad('suggestions');
        if (suggestCache && suggestCache.data) {
          S.suggestions = suggestCache.data;
        }
        if (!soft || !isEditing()) {
          paint();
        }
      } else {
        S.kitchenError = err.message || 'Küche konnte nicht geladen werden.';
        paint();
      }
    });
  }

  function findRecipe(id) {
    var recipes = (S.kitchen && S.kitchen.recipes) || [];
    for (var i = 0; i < recipes.length; i++) {
      if (recipes[i].id === id) {
        return recipes[i];
      }
    }
    return null;
  }

  function linkHost(url) {
    try {
      var a = document.createElement('a');
      a.href = url;
      return a.hostname.replace(/^www\./, '');
    } catch (err) {
      return url;
    }
  }

  function recipeLines(recipe) {
    var lines = [];
    var ingredients = (recipe && recipe.ingredients) || [];
    for (var i = 0; i < ingredients.length; i++) {
      var parts = [];
      if (ingredients[i].quantity) { parts.push(ingredients[i].quantity); }
      if (ingredients[i].unit) { parts.push(ingredients[i].unit); }
      parts.push(ingredients[i].name);
      lines.push(parts.join(' '));
    }
    return lines.join('\n');
  }

  function parseIngredientLine(line) {
    var text = String(line || '').replace(/\s+/g, ' ').trim();
    if (!text) {
      return null;
    }
    var m = text.match(/^(\d+(?:[.,]\d+)?(?:\s*[-–\/]\s*\d+(?:[.,]\d+)?)?)\s*(.*)$/);
    if (!m) {
      return { name: text.slice(0, 120), quantity: '', unit: '' };
    }
    var quantity = m[1];
    var rest = m[2].trim();
    if (!rest) {
      return { name: text.slice(0, 120), quantity: '', unit: '' };
    }
    var space = rest.indexOf(' ');
    var first = space === -1 ? rest : rest.slice(0, space);
    var remainder = space === -1 ? '' : rest.slice(space + 1).trim();
    if (remainder && UNITS.indexOf(first.toLowerCase()) !== -1) {
      return { name: remainder.slice(0, 120), quantity: quantity.slice(0, 40), unit: first.slice(0, 30) };
    }
    return { name: rest.slice(0, 120), quantity: quantity.slice(0, 40), unit: '' };
  }

  function weekLabel(startIso) {
    var s = parseIso(startIso);
    var e = addDays(s, 6);
    var sm = MONTHS_SHORT[s.getMonth()];
    var em = MONTHS_SHORT[e.getMonth()];
    if (s.getFullYear() !== e.getFullYear()) {
      return s.getDate() + '. ' + sm + ' ' + s.getFullYear() + ' – ' + e.getDate() + '. ' + em + ' ' + e.getFullYear();
    }
    if (s.getMonth() !== e.getMonth()) {
      return s.getDate() + '. ' + sm + ' – ' + e.getDate() + '. ' + em + ' ' + e.getFullYear();
    }
    return s.getDate() + '.–' + e.getDate() + '. ' + em + ' ' + e.getFullYear();
  }

  function renderPlanTab() {
    var kitchen = S.kitchen || { plan: [], recipes: [], lists: [] };
    var start = currentWeekStart();
    var today = todayIso();
    var isCurrent = start === isoDate(startOfWeekMonday(todayDate()));
    var lists = kitchen.lists || [];
    var listSelect = '';
    if (lists.length) {
      listSelect = '<select class="select" id="hub-week-list" aria-label="Einkaufsliste">';
      for (var l = 0; l < lists.length; l++) {
        listSelect += '<option value="' + lists[l].id + '">' + esc(lists[l].name) + '</option>';
      }
      listSelect += '</select>';
    }
    var html = '<section class="hub-card">' +
      '<div class="kitchen-week-bar">' +
        '<button type="button" class="icon-btn" data-hub="week-prev" aria-label="Vorherige Woche" title="Vorherige Woche">' + icon('chevron-left') + '</button>' +
        '<div class="kitchen-week-label">' + esc(weekLabel(start)) + '</div>' +
        '<button type="button" class="icon-btn" data-hub="week-next" aria-label="Nächste Woche" title="Nächste Woche">' + icon('chevron-right') + '</button>' +
        (isCurrent ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-hub="week-current">Diese Woche</button>') +
      '</div>' +
      '<div class="kitchen-week-shop"><span class="hub-hint">Alle Zutaten der geplanten Rezepte auf die Liste:</span>' + (listSelect ? listSelect + '<button type="button" class="btn btn-outline btn-sm" data-hub="week-to-shopping"' + (S.offline || !lists.length ? ' disabled' : '') + '>' + icon('cart') + 'Woche einkaufen</button>' : '<span class="hub-muted">Lege zuerst im Bereich Einkauf eine Liste an.</span>') + '</div>';
    for (var d = 0; d < 7; d++) {
      var dayDate = addDays(parseIso(start), d);
      var dayIso = isoDate(dayDate);
      var entries = [];
      for (var p = 0; p < kitchen.plan.length; p++) {
        if (kitchen.plan[p].date === dayIso) {
          entries.push(kitchen.plan[p]);
        }
      }
      html += '<div class="kitchen-day' + (dayIso === today ? ' is-today' : '') + '">' +
        '<div class="kitchen-day-head"><span class="kitchen-day-name">' + WEEKDAYS_SHORT[d] + '</span><span class="kitchen-day-date">' + esc(formatShort(dayIso)) + '</span>' + (dayIso === today ? '<span class="hub-badge is-warn">Heute</span>' : '') + '</div>' +
        '<div class="kitchen-day-body">';
      for (var e = 0; e < entries.length; e++) {
        var entry = entries[e];
        var recipe = entry.recipeId ? findRecipe(entry.recipeId) : null;
        var titleHtml = recipe && recipe.url
          ? '<a class="hub-ext-link" href="' + esc(recipe.url) + '" target="_blank" rel="noopener noreferrer">' + esc(entry.title) + icon('external') + '</a>'
          : '<strong>' + esc(entry.title) + '</strong>';
        html += '<div class="kitchen-entry">' +
          '<span class="hub-badge">' + esc(entry.slot) + '</span>' +
          '<div class="kitchen-entry-main">' + titleHtml + (entry.note ? '<div class="hub-muted">' + esc(entry.note) + '</div>' : '') + '</div>' +
          '<div class="shop-item-actions">' +
            (entry.recipeId && recipe ? '<button type="button" class="mini-btn" data-hub="recipe-to-shopping" data-id="' + entry.recipeId + '" data-select="hub-week-list" aria-label="Zutaten auf die Einkaufsliste" title="Zutaten auf die Einkaufsliste"' + (S.offline ? ' disabled' : '') + '>' + icon('cart') + '</button>' : '') +
            '<button type="button" class="mini-btn is-danger" data-hub="delete-plan" data-id="' + entry.id + '" aria-label="Eintrag löschen" title="Löschen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button>' +
          '</div>' +
        '</div>';
      }
      if (S.planAddDate === dayIso) {
        var slotOptions = kitchen.slots || ['Mittag', 'Abend', 'Snack'];
        var slotHtml = '';
        for (var so = 0; so < slotOptions.length; so++) {
          slotHtml += '<option value="' + esc(slotOptions[so]) + '"' + (slotOptions[so] === 'Abend' ? ' selected' : '') + '>' + esc(slotOptions[so]) + '</option>';
        }
        var recipeOptions = '<option value="">Freitext / Reste</option>';
        for (var r = 0; r < kitchen.recipes.length; r++) {
          recipeOptions += '<option value="' + kitchen.recipes[r].id + '">' + esc(kitchen.recipes[r].title) + '</option>';
        }
        html += '<form class="kitchen-plan-form" data-hub-form="save-plan">' +
          '<div class="hub-form-grid">' +
            '<select class="select" id="hub-plan-slot" aria-label="Mahlzeit">' + slotHtml + '</select>' +
            '<select class="select" id="hub-plan-recipe" aria-label="Rezept">' + recipeOptions + '</select>' +
            '<input class="input" id="hub-plan-title" type="text" maxlength="120" placeholder="Oder eigener Titel, z. B. Reste" autocomplete="off">' +
            '<input class="input" id="hub-plan-note" type="text" maxlength="300" placeholder="Notiz (optional)" autocomplete="off">' +
          '</div>' +
          '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Eintragen</button><button type="button" class="btn btn-ghost btn-sm" data-hub="plan-cancel">Abbrechen</button></div>' +
        '</form>';
      } else {
        html += '<button type="button" class="kitchen-add-btn" data-hub="plan-add" data-date="' + dayIso + '"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Eintrag</button>';
      }
      html += '</div></div>';
    }
    return html + '</section>';
  }

  function renderRecipesTab() {
    var kitchen = S.kitchen || { recipes: [], lists: [] };
    var lists = kitchen.lists || [];
    var listSelect = '';
    if (lists.length) {
      listSelect = '<select class="select" id="hub-recipe-list" aria-label="Einkaufsliste">';
      for (var l = 0; l < lists.length; l++) {
        listSelect += '<option value="' + lists[l].id + '">' + esc(lists[l].name) + '</option>';
      }
      listSelect += '</select>';
    }
    var html = '<section class="hub-card"><div class="hub-card-head"><h3>Rezepte</h3><button type="button" class="btn btn-primary btn-sm" data-hub="recipe-new"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Neues Rezept</button></div>' +
      '<p class="hub-hint">Rezepte von <a class="hub-ext-link" href="https://www.chefkoch.de/" target="_blank" rel="noopener noreferrer">chefkoch.de' + icon('external') + '</a> oder <a class="hub-ext-link" href="https://www.monsieur-cuisine.com/de/rezepte" target="_blank" rel="noopener noreferrer">monsieur-cuisine.com' + icon('external') + '</a> hier speichern: Link eintragen, Zutatenzeilen hineinkopieren – fertig. Die Zutaten landen mit einem Klick auf der Einkaufsliste.</p>';
    if (S.recipeFormOpen) {
      var editing = S.recipeEditId ? findRecipe(S.recipeEditId) : null;
      html += '<form class="hub-form-card recipe-form" data-hub-form="save-recipe"' + (editing ? ' data-id="' + editing.id + '"' : '') + '>' +
        '<div class="hub-form-grid">' +
          '<input class="input hub-span-2" id="hub-recipe-title" type="text" maxlength="120" placeholder="Rezepttitel" value="' + esc(editing ? editing.title : '') + '" autocomplete="off">' +
          '<input class="input hub-span-2" id="hub-recipe-url" type="url" maxlength="500" placeholder="Link zum Rezept (https://www.chefkoch.de/… oder https://www.monsieur-cuisine.com/de/rezepte/…)" value="' + esc(editing ? editing.url : '') + '" autocomplete="off">' +
          '<input class="input" id="hub-recipe-servings" type="text" maxlength="40" placeholder="Portionen, z. B. 4" value="' + esc(editing ? editing.servings : '') + '" autocomplete="off">' +
          '<input class="input" id="hub-recipe-note" type="text" maxlength="1000" placeholder="Notiz (optional)" value="' + esc(editing ? editing.note : '') + '" autocomplete="off">' +
          '<textarea class="textarea hub-span-2" id="hub-recipe-ingredients" rows="6" placeholder="Eine Zutat pro Zeile, z. B.:\n500 g Mehl\n2 Eier\n1 Prise Salz\nMilch">' + esc(recipeLines(editing)) + '</textarea>' +
        '</div>' +
        '<p class="hub-hint">Menge und Einheit dürfen am Zeilenanfang stehen (z. B. „500 g Mehl“), müssen aber nicht. Einfach die Zutatenliste von der Rezeptseite hineinkopieren.</p>' +
        '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>' + (editing ? 'Änderungen speichern' : 'Rezept speichern') + '</button><button type="button" class="btn btn-ghost btn-sm" data-hub="recipe-cancel">Abbrechen</button></div>' +
      '</form>';
    }
    if (!kitchen.recipes.length) {
      html += '<div class="hub-empty">Noch keine Rezepte gespeichert.</div>';
    } else {
      for (var i = 0; i < kitchen.recipes.length; i++) {
        var recipe = kitchen.recipes[i];
        var ingredients = recipe.ingredients || [];
        var ingHtml = '';
        for (var g = 0; g < ingredients.length; g++) {
          var part = ((ingredients[g].quantity || '') + ' ' + (ingredients[g].unit || '')).trim();
          ingHtml += '<li>' + (part ? '<span class="recipe-qty">' + esc(part) + '</span> ' : '') + esc(ingredients[g].name) + '</li>';
        }
        html += '<div class="recipe-card">' +
          '<div class="recipe-head"><div><div class="recipe-title">' + esc(recipe.title) + '</div><div class="hub-muted">' +
            esc([recipe.servings ? 'für ' + recipe.servings : '', ingredients.length ? ingredients.length + ' Zutaten' : ''].filter(Boolean).join(' · ')) +
          '</div></div>' +
          (recipe.url ? '<a class="btn btn-outline btn-sm" href="' + esc(recipe.url) + '" target="_blank" rel="noopener noreferrer">' + icon('external') + esc(linkHost(recipe.url)) + '</a>' : '') +
          '</div>' +
          (recipe.note ? '<div class="recipe-note">' + esc(recipe.note) + '</div>' : '') +
          (ingHtml ? '<ul class="recipe-ingredients">' + ingHtml + '</ul>' : '<div class="hub-hint">Keine Zutaten hinterlegt.</div>') +
          '<div class="recipe-actions"><button type="button" class="btn btn-outline btn-sm" data-hub="recipe-to-shopping" data-id="' + recipe.id + '" data-select="hub-recipe-list"' + (S.offline || !lists.length || !ingredients.length ? ' disabled' : '') + '>' + icon('cart') + 'Zutaten auf die Liste</button>' +
            '<button type="button" class="mini-btn" data-hub="recipe-edit" data-id="' + recipe.id + '" aria-label="Bearbeiten" title="Bearbeiten"' + (S.offline ? ' disabled' : '') + '>' + icon('edit') + '</button>' +
            '<button type="button" class="mini-btn is-danger" data-hub="recipe-delete" data-id="' + recipe.id + '" aria-label="Löschen" title="Löschen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button></div>' +
        '</div>';
      }
    }
    return html + (listSelect ? '<div class="recipe-list-select"><span class="hub-hint">Zutaten kommen auf:</span>' + listSelect + '</div>' : '') + '</section>';
  }

  function renderPantryForm(editing) {
    var item = editing || {};
    var location = item.location || 'Vorratsschrank';
    var locHtml = '';
    for (var i = 0; i < LOCATIONS.length; i++) {
      locHtml += '<option value="' + esc(LOCATIONS[i]) + '"' + (LOCATIONS[i] === location ? ' selected' : '') + '>' + esc(LOCATIONS[i]) + '</option>';
    }
    if (LOCATIONS.indexOf(location) === -1 && location) {
      locHtml += '<option value="' + esc(location) + '" selected>' + esc(location) + '</option>';
    }
    return '<form class="hub-subcard hub-form-card" data-hub-form="save-pantry"' + (editing ? ' data-id="' + editing.id + '"' : '') + '>' +
      '<div class="hub-card-head"><h3>' + (editing ? 'Vorrat bearbeiten' : 'Neuer Vorratseintrag') + '</h3><button type="button" class="mini-btn" data-hub="pantry-cancel" aria-label="Schließen">' + icon('x') + '</button></div>' +
      '<div class="hub-form-grid">' +
        '<input class="input hub-span-2" id="hub-pantry-name" type="text" maxlength="120" placeholder="z. B. Haferflocken, Joghurt" value="' + esc(item.name || '') + '" autocomplete="off">' +
        '<input class="input" id="hub-pantry-qty" type="text" maxlength="40" placeholder="Menge, z. B. 2" value="' + esc(item.quantity || '') + '" autocomplete="off">' +
        '<input class="input" id="hub-pantry-unit" type="text" maxlength="30" placeholder="Einheit, z. B. Packungen" value="' + esc(item.unit || '') + '" autocomplete="off">' +
        '<select class="select" id="hub-pantry-location" aria-label="Ort">' + locHtml + '</select>' +
        '<input class="input" id="hub-pantry-expires" type="date" value="' + esc(item.expiresOn || '') + '" aria-label="Haltbar bis">' +
        '<input class="input hub-span-2" id="hub-pantry-note" type="text" maxlength="300" placeholder="Notiz (optional), z. B. angebrochen" value="' + esc(item.note || '') + '" autocomplete="off">' +
      '</div>' +
      '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Speichern</button><button type="button" class="btn btn-ghost btn-sm" data-hub="pantry-cancel">Abbrechen</button></div>' +
    '</form>';
  }

  function renderPantryTab() {
    var kitchen = S.kitchen || { lists: [] };
    var lists = kitchen.lists || [];
    var listSelect = '';
    if (lists.length) {
      listSelect = '<select class="select" id="hub-pantry-list" aria-label="Einkaufsliste">';
      for (var l = 0; l < lists.length; l++) {
        listSelect += '<option value="' + lists[l].id + '">' + esc(lists[l].name) + '</option>';
      }
      listSelect += '</select>';
    }
    var items = S.pantry || [];
    var soon = [];
    for (var s = 0; s < items.length; s++) {
      if (items[s].expiresOn && daysBetween(todayIso(), items[s].expiresOn) <= 7) {
        soon.push(items[s]);
      }
    }
    var html = '<section class="hub-card"><div class="hub-card-head"><h3>Vorrat</h3><button type="button" class="btn btn-primary btn-sm" data-hub="pantry-new"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Neuer Vorrat</button></div>' +
      '<p class="hub-hint">Was im Schrank, Kühlschrank oder Gefrierschrank liegt – mit Haltbarkeit. Was bald abläuft, steht oben und erscheint auch bei „Heute“.</p>';
    if (soon.length) {
      var soonNames = [];
      for (var sn = 0; sn < soon.length && sn < 6; sn++) {
        soonNames.push(soon[sn].name);
      }
      html += '<div class="hub-banner is-warn">' + icon('info') + '<span><strong>' + (soon.length === 1 ? '1 Ding bald weg:' : soon.length + ' Dinge bald weg:') + '</strong> ' + esc(soonNames.join(', ')) + (soon.length > soonNames.length ? ' …' : '') + '</span></div>';
    }
    if (S.pantryFormOpen) {
      var editing = null;
      if (S.pantryEditId) {
        for (var e = 0; e < items.length; e++) {
          if (items[e].id === S.pantryEditId) {
            editing = items[e];
          }
        }
      }
      html += renderPantryForm(editing);
    }
    if (!items.length) {
      html += '<div class="hub-empty">Der Vorrat ist leer. Was du einkaufst und abhakst, kannst du mit einem Klick hierher buchen.</div>';
    } else {
      var groups = {};
      var order = LOCATIONS.slice(0);
      for (var i = 0; i < items.length; i++) {
        var loc = items[i].location || 'Sonstiges';
        if (order.indexOf(loc) === -1) {
          order.push(loc);
        }
        if (!groups[loc]) {
          groups[loc] = [];
        }
        groups[loc].push(items[i]);
      }
      for (var o = 0; o < order.length; o++) {
        var group = groups[order[o]];
        if (!group || !group.length) {
          continue;
        }
        html += '<div class="pantry-group"><div class="shop-group-head">' + icon('pot') + '<span>' + esc(order[o]) + '</span><span class="shop-group-count">' + group.length + '</span></div>';
        for (var g = 0; g < group.length; g++) {
          var item = group[g];
          var qty = ((item.quantity || '') + ' ' + (item.unit || '')).trim();
          html += '<div class="pantry-item"><div class="pantry-item-main"><div class="shop-item-title">' + esc(item.name) + (qty ? ' <span class="shop-item-qty">' + esc(qty) + '</span>' : '') + '</div>' +
            '<div class="shop-item-meta">' + (item.expiresOn ? expiryBadge(item.expiresOn) : '') + '</div>' +
            (item.note ? '<div class="shop-item-note">' + esc(item.note) + '</div>' : '') + '</div>' +
            '<div class="shop-item-actions">' +
              '<button type="button" class="mini-btn" data-hub="pantry-to-shopping" data-id="' + item.id + '" aria-label="Auf die Einkaufsliste" title="Auf die Einkaufsliste"' + (S.offline ? ' disabled' : '') + '>' + icon('cart') + '</button>' +
              '<button type="button" class="mini-btn" data-hub="pantry-edit" data-id="' + item.id + '" aria-label="Bearbeiten" title="Bearbeiten"' + (S.offline ? ' disabled' : '') + '>' + icon('edit') + '</button>' +
              '<button type="button" class="mini-btn is-danger" data-hub="pantry-delete" data-id="' + item.id + '" aria-label="Löschen" title="Löschen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button>' +
            '</div></div>';
        }
        html += '</div>';
      }
    }
    return html + (listSelect ? '<div class="recipe-list-select"><span class="hub-hint">Auf die Liste:</span>' + listSelect + '</div>' : '') + '</section>';
  }

  function renderSuggestionsTab() {
    var data = S.suggestions;
    var html = '<section class="hub-card"><div class="hub-card-head"><h3>Was kochen?</h3>' +
      (data && typeof data.pantryCount === 'number' ? '<span class="hub-muted">' + data.pantryCount + ' im Vorrat' + (data.expiringCount ? ' · ' + data.expiringCount + ' bald fällig' : '') + '</span>' : '') +
      '</div>';
    if (!data) {
      return html + '<div class="hub-empty">Kochvorschläge werden geladen …</div></section>';
    }
    var suggestions = data.suggestions || [];
    if (!suggestions.length) {
      return html + '<div class="hub-empty">Noch keine Vorschläge. Lege unter Rezepte Gerichte mit Zutaten an und trage ein, was im Vorrat ist.</div></section>';
    }
    html += '<p class="hub-hint">Vorschläge vergleichen die Zutaten eurer Rezepte mit dem Vorrat. Bald ablaufende Lebensmittel werden zuerst genannt.</p>';
    var lists = (S.kitchen && S.kitchen.lists) || [];
    var listSelect = '';
    if (lists.length) {
      listSelect = '<select class="select" id="hub-suggest-list" aria-label="Einkaufsliste">';
      for (var l = 0; l < lists.length; l++) {
        listSelect += '<option value="' + lists[l].id + '">' + esc(lists[l].name) + '</option>';
      }
      listSelect += '</select>';
    }
    for (var i = 0; i < suggestions.length; i++) {
      var s = suggestions[i];
      var expiring = s.expiring || [];
      var missing = s.missing || [];
      var have = s.have || [];
      html += '<div class="suggest-card">' +
        '<div class="suggest-head"><div class="suggest-title">' + esc(s.title) + (s.url ? ' <a class="suggest-link" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(linkHost(s.url)) + '</a>' : '') + '</div>' +
        '<span class="hub-badge' + (s.missing && s.missing.length ? ' is-warn' : ' is-info') + '">' + esc(s.matchPercent) + ' %</span></div>' +
        '<div class="suggest-meter"><span style="width:' + Math.max(0, Math.min(100, s.matchPercent || 0)) + '%"></span></div>';
      if (expiring.length) {
        var expNames = [];
        for (var ex = 0; ex < expiring.length; ex++) {
          expNames.push(expiring[ex].name + (expiring[ex].expiresOn ? ' (' + formatShort(expiring[ex].expiresOn) + ')' : ''));
        }
        html += '<div class="hub-banner is-warn">' + icon('info') + '<span>Bald verbrauchen: ' + esc(expNames.join(', ')) + '</span></div>';
      }
      if (s.canCook) {
        html += '<div class="hub-banner is-ok">' + icon('check') + '<span>Alles vorhanden – ihr könnt loskochen.</span></div>';
      } else {
        var missNames = [];
        for (var m = 0; m < missing.length; m++) {
          var parts = [];
          if (missing[m].quantity) { parts.push(missing[m].quantity); }
          if (missing[m].unit) { parts.push(missing[m].unit); }
          parts.push(missing[m].name);
          missNames.push(parts.join(' '));
        }
        html += '<div class="suggest-missing"><strong>Fehlt noch (' + missing.length + '):</strong> ' + esc(missNames.join(', ')) + '</div>';
        if (have.length) {
          var haveNames = [];
          for (var h = 0; h < have.length; h++) { haveNames.push(have[h].name); }
          html += '<div class="suggest-have">Vorhanden: ' + esc(haveNames.join(', ')) + '</div>';
        }
        var addBtn = '<button type="button" class="btn btn-outline btn-sm" data-hub="suggest-to-shopping" data-id="' + s.recipeId + '" data-select="hub-suggest-list"' + (S.offline || !lists.length ? ' disabled' : '') + '>' + icon('cart') + 'Fehlende auf die Liste</button>';
        html += '<div class="suggest-actions">' + addBtn + (lists.length ? listSelect : '<span class="hub-hint">Lege im Einkauf zuerst eine Liste an.</span>') + '</div>';
      }
      html += '</div>';
    }
    return html + '</section>';
  }

  function renderKitchen() {
    var head = sectionHead('Küche', 'Essen & Vorrat', 'Wochenplan, Rezepte und was bald weg muss.', '');
    var html = head + hubTabs([['plan', 'Wochenplan'], ['recipes', 'Rezepte'], ['pantry', 'Vorrat'], ['suggest', 'Was kochen?']], S.kitchenTab, 'kitchen-tab') + offlineBanner() + errorBanner(S.kitchenError);
    if (!S.kitchen) {
      return html + (S.kitchenError ? '' : loadingCard('Küche wird geladen …'));
    }
    if (S.kitchenTab === 'recipes') {
      return html + renderRecipesTab();
    }
    if (S.kitchenTab === 'pantry') {
      return html + renderPantryTab();
    }
    if (S.kitchenTab === 'suggest') {
      return html + renderSuggestionsTab();
    }
    return html + renderPlanTab();
  }

  function suggestToShopping(recipeId, selectId) {
    if (!requireOnline()) {
      return;
    }
    var listId = selectListValue(selectId || 'hub-suggest-list');
    if (!listId) {
      toast('Bitte zuerst im Bereich Einkauf eine Liste anlegen.');
      return;
    }
    request('POST', '/api/kitchen/suggestions/' + recipeId + '/to-shopping', { listId: listId }).then(function (data) {
      var count = data.added || 0;
      var already = data.alreadyListed || 0;
      if (count) {
        toast(count + ' fehlende Zutat' + (count === 1 ? '' : 'en') + ' auf die Einkaufsliste gesetzt.');
      } else if (already) {
        toast('Fehlende Zutaten stehen schon auf der Einkaufsliste.');
      } else {
        toast('Es fehlt nichts – alles ist im Vorrat.');
      }
      if (S.section === 'shopping') {
        loadShopping(true);
      }
    }, handleError);
  }

  /* ------------------------------------------------------------------ */
  /* Wochenansicht                                                       */
  /* ------------------------------------------------------------------ */

  function calWeekStartIso() {
    if (!S.calWeekStart) {
      S.calWeekStart = isoDate(startOfWeekMonday(todayDate()));
    }
    return S.calWeekStart;
  }

  function loadWeek(soft) {
    var start = calWeekStartIso();
    if (!soft) {
      S.weekLoading = true;
      paint();
    }
    return request('GET', '/api/week?start=' + start).then(function (data) {
      S.offline = false;
      S.week = data;
      S.weekError = '';
      S.weekLoading = false;
      cacheSave('week', data);
      if (!soft || !isEditing()) {
        paint();
      }
    }, function (err) {
      S.weekLoading = false;
      if (err && err.network) {
        S.offline = true;
        var cached = cacheLoad('week');
        if (cached && cached.data && cached.data.start === start) {
          S.week = cached.data;
        } else if (!S.week || S.week.start !== start) {
          S.week = null;
        }
        if (!soft || !isEditing()) {
          paint();
        }
      } else {
        S.weekError = err.message || 'Die Wochenansicht konnte nicht geladen werden.';
        paint();
      }
    });
  }

  function weekTaskRow(task) {
    return '<div class="hub-task-row week-task">' +
      '<button type="button" class="hub-check" data-hub="toggle-task" data-id="' + task.id + '" aria-label="' + esc(task.title) + ' erledigt" title="Erledigt">' + icon('check') + '</button>' +
      '<div class="hub-task-body"><div class="hub-task-title">' + esc(task.title) + '</div>' +
      '<div class="hub-task-meta">' + (task.category === 'trash' ? '<span class="hub-badge">Müll</span>' : '') + dueBadge(task.dueDate) + memberChip(task.memberId, task.memberName, task.memberColor) + '</div></div>' +
      '<div class="shop-item-actions"><button type="button" class="mini-btn" data-hub="shift-task" data-id="' + task.id + '" aria-label="' + esc(task.title) + ' einen Tag später" title="Einen Tag später"' + (S.offline ? ' disabled' : '') + '>' + icon('chevron-right') + '</button></div>' +
    '</div>';
  }

  function renderWeek() {
    var head = sectionHead('Woche', 'Woche auf einen Blick', 'Termine, Essen, Abholung und offene Aufgaben für sieben Tage.', '');
    var html = head + offlineBanner() + errorBanner(S.weekError);
    var start = calWeekStartIso();
    var data = S.week && S.week.start === start ? S.week : null;
    html += '<div class="hub-card week-nav">' +
      '<button type="button" class="btn btn-outline btn-sm" data-hub="cal-week-prev" aria-label="Vorige Woche">' + icon('chevron-left') + 'Vorige</button>' +
      '<strong class="week-nav-label">' + esc(weekLabel(start)) + '</strong>' +
      '<button type="button" class="btn btn-outline btn-sm" data-hub="cal-week-current">Diese Woche</button>' +
      '<button type="button" class="btn btn-outline btn-sm" data-hub="cal-week-next" aria-label="Nächste Woche">Nächste' + icon('chevron-right') + '</button>' +
    '</div>';
    if (!data) {
      return html + (S.weekError ? '' : loadingCard('Woche wird geladen …'));
    }
    var today = todayIso();
    var tasks = data.tasks || [];
    var events = data.events || [];
    if (window.KleeblattApp && window.KleeblattApp.eventOverlay) {
      events = window.KleeblattApp.eventOverlay(events, start, isoDate(addDays(parseIso(start), 6)));
    }
    var overdue = [];
    for (var o = 0; o < tasks.length; o++) {
      if (!tasks[o].done && tasks[o].dueDate && tasks[o].dueDate < start) {
        overdue.push(tasks[o]);
      }
    }
    if (overdue.length) {
      html += '<section class="hub-card week-overdue"><div class="hub-card-head"><h3>Überfällig</h3><span class="hub-badge is-warn">' + overdue.length + '</span></div>';
      for (var oi = 0; oi < overdue.length; oi++) {
        html += weekTaskRow(overdue[oi]);
      }
      html += '</section>';
    }
    html += '<div class="week-grid">';
    var days = data.days || [];
    for (var d = 0; d < days.length; d++) {
      var day = days[d];
      var date = day.date;
      var dayIndex = (parseIso(date).getDay() + 6) % 7;
      var dayEvents = [];
      for (var e = 0; e < events.length; e++) {
        var ev = events[e];
        var evEnd = ev.endDate || ev.startDate;
        if (ev.startDate <= date && evEnd >= date) {
          dayEvents.push(ev);
        }
      }
      dayEvents.sort(function (a, b) {
        if (!!a.allDay !== !!b.allDay) { return a.allDay ? -1 : 1; }
        return String(a.startTime || '').localeCompare(String(b.startTime || ''));
      });
      var dayPlan = day.plan || [];
      var dayPickups = day.pickups || [];
      var dayTasks = [];
      for (var t = 0; t < tasks.length; t++) {
        if (!tasks[t].done && tasks[t].dueDate === date) {
          dayTasks.push(tasks[t]);
        }
      }
      var hasContent = dayEvents.length || dayPlan.length || dayPickups.length || dayTasks.length;
      html += '<section class="hub-card week-day' + (date === today ? ' is-today' : '') + '">' +
        '<div class="week-day-head"><div class="week-day-title">' + WEEKDAYS_SHORT[dayIndex] + ' <span>' + esc(formatShort(date)) + '</span>' + (date === today ? ' <span class="hub-badge is-warn">Heute</span>' : '') + '</div>' +
        '<button type="button" class="hub-link-btn" data-hub="today-new-event" data-date="' + date + '">' + icon('plus') + 'Termin</button></div>';
      if (dayEvents.length) {
        html += '<div class="week-block"><div class="week-block-title">Termine</div>';
        for (var de = 0; de < dayEvents.length; de++) {
          var devent = dayEvents[de];
          var evTime = devent.allDay ? 'Ganztägig' : (devent.startTime || '') + (devent.endTime ? '–' + devent.endTime : '');
          if (devent.allDay && devent.startDate < date) { evTime = 'Ganztägig (läuft)'; }
          html += '<button type="button" class="week-event" data-hub="week-open-event" data-id="' + devent.id + '" data-date="' + date + '">' +
            '<span class="week-event-time">' + esc(evTime) + '</span>' +
            '<span class="week-event-title">' + esc(devent.title) + (devent.readOnly ? ' <span class="hub-badge">extern</span>' : '') + '</span>' +
            (devent.location ? '<span class="week-event-loc">' + esc(devent.location) + '</span>' : '') +
          '</button>';
        }
        html += '</div>';
      }
      if (dayPlan.length) {
        html += '<div class="week-block"><div class="week-block-title">Essen</div>';
        for (var p = 0; p < dayPlan.length; p++) {
          var plan = dayPlan[p];
          var planTitle = plan.title || plan.recipeTitle || 'Essen';
          var nextPlanDate = isoDate(addDays(parseIso(date), 1));
          html += '<div class="week-plan-row"><span class="hub-badge">' + esc(plan.slot || '') + '</span><span class="week-plan-title">' + esc(planTitle) + '</span>' +
            '<span class="shop-item-actions">' +
              '<button type="button" class="mini-btn" data-hub="shift-plan" data-id="' + plan.id + '" data-date="' + nextPlanDate + '" aria-label="' + esc(planTitle) + ' einen Tag später" title="Einen Tag später"' + (S.offline ? ' disabled' : '') + '>' + icon('chevron-right') + '</button>' +
              '<button type="button" class="mini-btn is-danger" data-hub="week-delete-plan" data-id="' + plan.id + '" aria-label="' + esc(planTitle) + ' entfernen" title="Entfernen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button>' +
            '</span></div>';
        }
        html += '</div>';
      }
      if (dayPickups.length) {
        html += '<div class="week-block"><div class="week-block-title">Abholung</div>';
        for (var pk = 0; pk < dayPickups.length; pk++) {
          var pu = dayPickups[pk];
          html += '<div class="week-pickup">' + icon('users') + '<span><strong>' + esc(pu.person) + '</strong> holt ' + esc(pu.child || '') + (pu.time ? ' · ' + esc(pu.time) : '') + '</span></div>';
        }
        html += '</div>';
      }
      if (dayTasks.length) {
        html += '<div class="week-block"><div class="week-block-title">Aufgaben</div>';
        for (var dt = 0; dt < dayTasks.length; dt++) {
          html += weekTaskRow(dayTasks[dt]);
        }
        html += '</div>';
      }
      if (!hasContent) {
        html += '<div class="hub-empty week-empty">Nichts geplant.</div>';
      }
      html += '</section>';
    }
    html += '</div>';
    return html;
  }

  function shiftTask(id) {
    if (!requireOnline()) {
      return;
    }
    var task = findTaskEverywhere(id);
    if (!task && S.week) {
      for (var i = 0; i < (S.week.tasks || []).length; i++) {
        if (S.week.tasks[i].id === id) { task = S.week.tasks[i]; }
      }
    }
    if (!task) {
      toast('Aufgabe nicht gefunden.');
      return;
    }
    var nextDate = isoDate(addDays(parseIso(task.dueDate || todayIso()), 1));
    var payload = {
      title: task.title,
      note: task.note || '',
      memberId: task.memberId || null,
      dueDate: nextDate,
      repeatUnit: task.repeatUnit || '',
      repeatEvery: task.repeatEvery || 1,
      reminderTime: task.reminderTime || null,
      remindDayBefore: !!task.remindDayBefore,
      category: task.category || 'task'
    };
    request('PUT', '/api/tasks/' + id, payload).then(function () {
      toast('Aufgabe auf ' + formatShort(nextDate) + ' verschoben.');
      loadWeek(false);
    }, handleError);
  }

  function shiftPlan(id, nextDate) {
    if (!requireOnline() || !S.week) {
      return;
    }
    var plan = null;
    for (var d = 0; d < (S.week.days || []).length; d++) {
      var list = S.week.days[d].plan || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) { plan = list[i]; }
      }
    }
    if (!plan) {
      return;
    }
    var payload = {
      date: nextDate,
      slot: plan.slot || 'Abend',
      recipeId: plan.recipeId || null,
      title: plan.title || '',
      note: plan.note || ''
    };
    request('PUT', '/api/plan/' + id, payload).then(function () {
      toast('Essen auf ' + formatShort(nextDate) + ' verschoben.');
      loadWeek(false);
    }, handleError);
  }

  function deletePlanWeek(id) {
    if (!requireOnline()) {
      return;
    }
    request('DELETE', '/api/plan/' + id).then(function () {
      toast('Eintrag entfernt.');
      loadWeek(false);
    }, handleError);
  }

  /* ------------------------------------------------------------------ */
  /* Globale Suche                                                       */
  /* ------------------------------------------------------------------ */

  var SEARCH_SCOPES = [['all', 'Alle'], ['events', 'Termine'], ['shopping', 'Einkauf'], ['tasks', 'Aufgaben'], ['kitchen', 'Rezepte'], ['pantry', 'Vorrat'], ['family', 'Familie'], ['notes', 'Pinnwand']];

  function runSearch() {
    var q = (S.searchQuery || '').trim();
    if (!q) {
      S.searchResult = null;
      S.searchRan = false;
      S.searchError = '';
      S.searchLoading = false;
      paint();
      return;
    }
    S.searchLoading = true;
    S.searchError = '';
    paint();
    var url = '/api/search?q=' + encodeURIComponent(q) + '&scope=' + encodeURIComponent(S.searchScope || 'all');
    if (S.searchMemberId) {
      url += '&memberId=' + encodeURIComponent(S.searchMemberId);
    }
    request('GET', url).then(function (data) {
      S.searchLoading = false;
      S.searchResult = data;
      S.searchRan = true;
      paint();
    }, function (err) {
      S.searchLoading = false;
      S.searchError = (err && err.message) || 'Die Suche hat nicht geklappt.';
      paint();
    });
  }

  function renderSearch() {
    var head = sectionHead('Suche', 'Alles finden', 'Termine, Einkauf, Aufgaben, Rezepte, Vorrat, Kontakte und Pinnwand durchsuchen.', '');
    var html = head + offlineBanner();
    html += '<form class="hub-card search-form" data-hub-form="search">' +
      '<div class="search-row">' +
        '<input class="input search-input" id="hub-search-input" type="search" maxlength="100" placeholder="Suchen, z. B. Zahnarzt, Mehl, Müll …" value="' + esc(S.searchQuery) + '" autocomplete="off">' +
        '<select class="select search-member" id="hub-search-member" data-hub-change="search-member" aria-label="Person">' +
          '<option value="">Alle Personen</option>';
    for (var m = 0; m < S.members.length; m++) {
      html += '<option value="' + S.members[m].id + '"' + (String(S.searchMemberId) === String(S.members[m].id) ? ' selected' : '') + '>' + esc(S.members[m].name) + '</option>';
    }
    html += '</select>' +
        '<button type="submit" class="btn btn-primary btn-sm">' + icon('search') + 'Suchen</button>' +
      '</div>' +
      '<div class="search-scopes">';
    for (var s = 0; s < SEARCH_SCOPES.length; s++) {
      var active = S.searchScope === SEARCH_SCOPES[s][0];
      html += '<button type="button" class="search-chip' + (active ? ' is-active' : '') + '" data-hub="search-scope" data-scope="' + SEARCH_SCOPES[s][0] + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + esc(SEARCH_SCOPES[s][1]) + '</button>';
    }
    html += '</div></form>';
    if (S.searchError) {
      html += errorBanner(S.searchError);
    }
    if (S.searchLoading) {
      return html + loadingCard('Suche läuft …');
    }
    if (!S.searchQuery || !S.searchQuery.trim()) {
      return html + '<div class="hub-card"><div class="hub-empty">Gib oben einen Suchbegriff ein. Du kannst auch nach einer Person filtern.</div></div>';
    }
    if (!S.searchRan && !S.searchResult) {
      return html + '<div class="hub-card"><div class="hub-empty">Noch nicht gesucht.</div></div>';
    }
    var result = S.searchResult;
    if (!result) {
      return html;
    }
    if (!result.total) {
      return html + '<div class="hub-card"><div class="hub-empty">Keine Treffer für „' + esc(S.searchQuery) + '“.</div></div>';
    }
    var groups = result.groups || [];
    html += '<div class="search-summary hub-muted">' + result.total + ' Treffer für „' + esc(result.query || S.searchQuery) + '“</div>';
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      if (!group.items || !group.items.length) {
        continue;
      }
      html += '<section class="hub-card search-group"><div class="hub-card-head"><h3>' + esc(group.label) + '</h3><span class="hub-muted">' + group.items.length + '</span></div>';
      for (var it = 0; it < group.items.length; it++) {
        var item = group.items[it];
        html += '<button type="button" class="search-result" data-hub="search-open" data-scope="' + esc(item.scope || '') + '" data-section="' + esc(item.section || '') + '" data-tab="' + esc(item.tab || '') + '" data-id="' + esc(String(item.id)) + '" data-date="' + esc(item.date || '') + '" data-event="' + (item.event ? '1' : '0') + '">' +
          '<span class="search-result-main"><span class="search-result-title">' + esc(item.title) + '</span>' + (item.subtitle ? '<span class="search-result-sub">' + esc(item.subtitle) + '</span>' : '') + '</span>' +
          (item.readOnly ? '<span class="hub-badge">extern</span>' : '') + icon('arrow-right') +
        '</button>';
      }
      html += '</section>';
    }
    return html;
  }

  function openSearchResult(el) {
    var id = el.getAttribute('data-id');
    var date = el.getAttribute('data-date') || '';
    if (el.getAttribute('data-event') === '1') {
      if (window.KleeblattApp && window.KleeblattApp.openEventById) {
        window.KleeblattApp.openEventById(parseInt(id, 10), date);
      }
      return;
    }
    var section = el.getAttribute('data-section') || '';
    var tab = el.getAttribute('data-tab') || '';
    if (section === 'kitchen' && tab) {
      S.kitchenTab = tab;
    }
    if (section === 'family' && tab) {
      S.familyTab = tab;
    }
    if (section) {
      switchSection(section);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Pinnwand und Erinnerungen (Heute)                                   */
  /* ------------------------------------------------------------------ */

  function submitNoteForm(form) {
    if (!requireOnline()) {
      return;
    }
    var text = byId('hub-note-text').value.trim();
    if (!text) {
      toast('Bitte eine Nachricht eingeben.');
      byId('hub-note-text').focus();
      return;
    }
    var authorValue = byId('hub-note-author').value;
    var targetValue = byId('hub-note-target').value;
    var payload = {
      text: text,
      authorId: authorValue ? parseInt(authorValue, 10) : null,
      targetId: targetValue ? parseInt(targetValue, 10) : null
    };
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request('POST', '/api/notes', payload).then(function (data) {
      S.offline = false;
      if (S.today) {
        S.today.notes = data.notes || [];
        cacheSave('today', { date: S.today.date, data: S.today });
      }
      paint();
      S.focusId = 'hub-note-text';
      toast('Nachricht angepinnt.');
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function noteAction(id, payload) {
    if (!requireOnline()) {
      return;
    }
    request('PUT', '/api/notes/' + id, payload).then(function (data) {
      S.offline = false;
      if (S.today) {
        S.today.notes = data.notes || [];
        cacheSave('today', { date: S.today.date, data: S.today });
      }
      paint();
    }, handleError);
  }

  function deleteNote(id) {
    if (!requireOnline()) {
      return;
    }
    if (!window.confirm('Diese Nachricht von der Pinnwand löschen?')) {
      return;
    }
    request('DELETE', '/api/notes/' + id).then(function (data) {
      S.offline = false;
      if (S.today) {
        S.today.notes = data.notes || [];
        cacheSave('today', { date: S.today.date, data: S.today });
      }
      paint();
      toast('Nachricht gelöscht.');
    }, handleError);
  }

  function reminderAction(key, action, minutes) {
    if (!requireOnline()) {
      return;
    }
    var payload = { key: key, action: action };
    if (minutes) {
      payload.minutes = minutes;
    }
    request('POST', '/api/reminders/actions', payload).then(function () {
      S.offline = false;
      loadToday(false);
      if (action === 'snooze') {
        toast('Erinnert in ' + (minutes || 10) + ' Minuten noch einmal.');
      } else {
        toast('Erinnerung erledigt.');
      }
    }, handleError);
  }

  /* --- Küche: Aktionen ------------------------------------------------ */

  function weekShift(delta) {
    S.weekStart = isoDate(addDays(parseIso(currentWeekStart()), delta * 7));
    S.planAddDate = '';
    paint();
    loadKitchen(true);
  }

  function selectListValue(id) {
    var el = byId(id);
    if (!el || !el.value) {
      return null;
    }
    return parseInt(el.value, 10) || null;
  }

  function recipeToShopping(recipeId, selectId) {
    if (!requireOnline()) {
      return;
    }
    var listId = selectListValue(selectId || 'hub-recipe-list') || selectListValue('hub-week-list');
    if (!listId) {
      toast('Bitte zuerst im Bereich Einkauf eine Liste anlegen.');
      return;
    }
    request('POST', '/api/recipes/' + recipeId + '/to-shopping', { listId: listId }).then(function (data) {
      var count = data.added || 0;
      toast(count ? count + ' Zutat' + (count === 1 ? '' : 'en') + ' auf die Einkaufsliste gesetzt.' : 'Keine Zutaten hinterlegt.');
    }, handleError);
  }

  function weekToShopping() {
    if (!requireOnline()) {
      return;
    }
    var listId = selectListValue('hub-week-list');
    if (!listId) {
      toast('Bitte zuerst im Bereich Einkauf eine Liste anlegen.');
      return;
    }
    var start = currentWeekStart();
    var end = isoDate(addDays(parseIso(start), 6));
    request('POST', '/api/plan/week-to-shopping', { start: start, end: end, listId: listId }).then(function (data) {
      var count = data.added || 0;
      toast(count ? count + ' Zutaten auf die Einkaufsliste gesetzt.' : 'In dieser Woche ist kein Rezept geplant.');
    }, handleError);
  }

  function submitPlanForm(form) {
    if (!requireOnline()) {
      return;
    }
    var recipeValue = byId('hub-plan-recipe').value;
    var payload = {
      date: S.planAddDate,
      slot: byId('hub-plan-slot').value,
      recipeId: recipeValue ? parseInt(recipeValue, 10) : null,
      title: byId('hub-plan-title').value.trim(),
      note: byId('hub-plan-note').value.trim()
    };
    if (!payload.recipeId && !payload.title) {
      toast('Bitte ein Rezept wählen oder einen Titel eingeben.');
      byId('hub-plan-title').focus();
      return;
    }
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request('POST', '/api/plan', payload).then(function () {
      S.planAddDate = '';
      loadKitchen(false);
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function deletePlan(id) {
    if (!requireOnline()) {
      return;
    }
    request('DELETE', '/api/plan/' + id).then(function () {
      loadKitchen(false);
    }, handleError);
  }

  function submitRecipeForm(form, id) {
    if (!requireOnline()) {
      return;
    }
    var title = byId('hub-recipe-title').value.trim();
    if (!title) {
      toast('Bitte einen Rezepttitel eingeben.');
      byId('hub-recipe-title').focus();
      return;
    }
    var lines = byId('hub-recipe-ingredients').value.split(/\r?\n/);
    var ingredients = [];
    for (var i = 0; i < lines.length && ingredients.length < 80; i++) {
      var parsed = parseIngredientLine(lines[i]);
      if (parsed) {
        ingredients.push(parsed);
      }
    }
    var payload = {
      title: title,
      url: byId('hub-recipe-url').value.trim(),
      servings: byId('hub-recipe-servings').value.trim(),
      note: byId('hub-recipe-note').value.trim(),
      ingredients: ingredients
    };
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request(id ? 'PUT' : 'POST', id ? '/api/recipes/' + id : '/api/recipes', payload).then(function () {
      S.recipeFormOpen = false;
      S.recipeEditId = null;
      loadKitchen(false);
      toast('Rezept gespeichert.');
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function deleteRecipe(id) {
    if (!requireOnline()) {
      return;
    }
    if (!window.confirm('Rezept wirklich löschen? Geplante Einträge bleiben mit dem Titel erhalten.')) {
      return;
    }
    request('DELETE', '/api/recipes/' + id).then(function () {
      if (S.recipeEditId === id) {
        S.recipeFormOpen = false;
        S.recipeEditId = null;
      }
      loadKitchen(false);
      toast('Rezept gelöscht.');
    }, handleError);
  }

  function submitPantryForm(form, id) {
    if (!requireOnline()) {
      return;
    }
    var name = byId('hub-pantry-name').value.trim();
    if (!name) {
      toast('Bitte einen Artikel eingeben.');
      byId('hub-pantry-name').focus();
      return;
    }
    var payload = {
      name: name,
      quantity: byId('hub-pantry-qty').value.trim(),
      unit: byId('hub-pantry-unit').value.trim(),
      location: byId('hub-pantry-location').value,
      expiresOn: byId('hub-pantry-expires').value || null,
      note: byId('hub-pantry-note').value.trim()
    };
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request(id ? 'PUT' : 'POST', id ? '/api/pantry/' + id : '/api/pantry', payload).then(function (data) {
      S.pantry = data.items || [];
      cacheSave('pantry', S.pantry);
      S.pantryFormOpen = false;
      S.pantryEditId = null;
      paint();
      toast('Vorrat gespeichert.');
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function deletePantry(id) {
    if (!requireOnline()) {
      return;
    }
    request('DELETE', '/api/pantry/' + id).then(function (data) {
      S.pantry = data.items || [];
      cacheSave('pantry', S.pantry);
      if (S.pantryEditId === id) {
        S.pantryFormOpen = false;
        S.pantryEditId = null;
      }
      paint();
    }, handleError);
  }

  function pantryToShopping(id) {
    if (!requireOnline()) {
      return;
    }
    var item = null;
    for (var i = 0; i < S.pantry.length; i++) {
      if (S.pantry[i].id === id) {
        item = S.pantry[i];
      }
    }
    var listId = selectListValue('hub-pantry-list');
    if (!item || !listId) {
      toast(!listId ? 'Bitte zuerst im Bereich Einkauf eine Liste anlegen.' : 'Eintrag nicht gefunden.');
      return;
    }
    var qty = ((item.quantity || '') + ' ' + (item.unit || '')).trim();
    request('POST', '/api/shopping/items', {
      listId: listId,
      name: item.name,
      quantity: qty,
      note: '',
      priceNote: '',
      urgent: false,
      storeId: null,
      repeatDays: 0,
      createdBy: S.who || ''
    }).then(function () {
      toast('„' + item.name + '“ steht auf der Einkaufsliste.');
    }, handleError);
  }

  /* ------------------------------------------------------------------ */
  /* Familie: Kontakte, Abholplan, Erinnerungen                         */
  /* ------------------------------------------------------------------ */

  function loadFamily(soft) {
    return Promise.all([
      request('GET', '/api/family'),
      request('GET', '/api/reminders')
    ]).then(function (results) {
      S.offline = false;
      S.familyError = '';
      S.family = results[0];
      S.reminders = results[1];
      cacheSave('family', S.family);
      cacheSave('reminders', S.reminders);
      if (!soft || !isEditing()) {
        paint();
      }
    }, function (err) {
      if (err && err.network) {
        S.offline = true;
        var cached = cacheLoad('family');
        if (cached && cached.data) {
          S.family = cached.data;
        } else if (!S.family) {
          S.family = { contacts: [], pickups: [] };
        }
        if (!S.reminders) {
          var remCache = cacheLoad('reminders');
          if (remCache && remCache.data) {
            S.reminders = remCache.data;
          }
        }
        if (!soft || !isEditing()) {
          paint();
        }
      } else {
        S.familyError = err.message || 'Familie konnte nicht geladen werden.';
        paint();
      }
    });
  }

  function telHref(phone) {
    return String(phone || '').replace(/[^0-9+]/g, '');
  }

  function renderContactForm(editing) {
    var c = editing || {};
    return '<form class="hub-card hub-subcard hub-form-card" data-hub-form="save-contact"' + (editing ? ' data-id="' + editing.id + '"' : '') + '>' +
      '<div class="hub-card-head"><h3>' + (editing ? 'Kontakt bearbeiten' : 'Neuer Kontakt') + '</h3><button type="button" class="mini-btn" data-hub="contact-cancel" aria-label="Schließen">' + icon('x') + '</button></div>' +
      '<div class="hub-form-grid">' +
        '<input class="input" id="hub-contact-name" type="text" maxlength="80" placeholder="Name, z. B. Oma Inge" value="' + esc(c.name || '') + '" autocomplete="off">' +
        '<input class="input" id="hub-contact-role" type="text" maxlength="60" placeholder="Rolle, z. B. Kinderarzt, Schule" value="' + esc(c.role || '') + '" autocomplete="off">' +
        '<input class="input" id="hub-contact-phone" type="tel" maxlength="40" placeholder="Telefon" value="' + esc(c.phone || '') + '" autocomplete="off">' +
        '<input class="input" id="hub-contact-email" type="email" maxlength="120" placeholder="E-Mail (optional)" value="' + esc(c.email || '') + '" autocomplete="off">' +
        '<input class="input hub-span-2" id="hub-contact-note" type="text" maxlength="500" placeholder="Notiz (optional)" value="' + esc(c.note || '') + '" autocomplete="off">' +
        '<label class="hub-checkbox"><input type="checkbox" id="hub-contact-emergency"' + (c.emergency ? ' checked' : '') + '> Notfallkontakt (ganz oben anzeigen)</label>' +
      '</div>' +
      '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Speichern</button><button type="button" class="btn btn-ghost btn-sm" data-hub="contact-cancel">Abbrechen</button></div>' +
    '</form>';
  }

  function renderContactsTab() {
    var contacts = (S.family && S.family.contacts) || [];
    var html = '';
    if (S.contactFormOpen) {
      var editing = null;
      if (S.contactEditId) {
        for (var e = 0; e < contacts.length; e++) {
          if (contacts[e].id === S.contactEditId) {
            editing = contacts[e];
          }
        }
      }
      html += renderContactForm(editing);
    }
    html += '<section class="hub-card"><div class="hub-card-head"><h3>Kontakte</h3><button type="button" class="btn btn-primary btn-sm" data-hub="contact-new"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Neuer Kontakt</button></div>';
    if (!contacts.length) {
      html += '<div class="hub-empty">Noch keine Kontakte. Großeltern, Kinderarzt, Schule oder Notfallnummern – hier findet sie jeder auf einen Blick.</div>';
    } else {
      for (var i = 0; i < contacts.length; i++) {
        var c = contacts[i];
        html += '<div class="contact-card' + (c.emergency ? ' is-emergency' : '') + '">' +
          '<div class="contact-main"><div class="contact-name">' + esc(c.name) + (c.role ? ' <span class="hub-muted">· ' + esc(c.role) + '</span>' : '') + (c.emergency ? ' <span class="hub-badge is-danger">Notfall</span>' : '') + '</div>' +
          '<div class="contact-links">' +
            (c.phone ? '<a class="btn btn-outline btn-sm" href="tel:' + esc(telHref(c.phone)) + '">' + icon('phone') + esc(c.phone) + '</a>' : '') +
            (c.email ? '<a class="btn btn-ghost btn-sm" href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' : '') +
          '</div>' +
          (c.note ? '<div class="shop-item-note">' + esc(c.note) + '</div>' : '') +
          '</div>' +
          '<div class="shop-item-actions">' +
            '<button type="button" class="mini-btn" data-hub="contact-edit" data-id="' + c.id + '" aria-label="Bearbeiten" title="Bearbeiten"' + (S.offline ? ' disabled' : '') + '>' + icon('edit') + '</button>' +
            '<button type="button" class="mini-btn is-danger" data-hub="contact-delete" data-id="' + c.id + '" aria-label="Löschen" title="Löschen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button>' +
          '</div>' +
        '</div>';
      }
    }
    return html + '</section>';
  }

  function renderPickupForm(editing) {
    var p = editing || {};
    var weekday = editing ? editing.weekday : ((new Date().getDay() + 6) % 7);
    var dayHtml = '';
    for (var i = 0; i < 7; i++) {
      dayHtml += '<option value="' + i + '"' + (i === weekday ? ' selected' : '') + '>' + WEEKDAYS[i] + '</option>';
    }
    return '<form class="hub-card hub-subcard hub-form-card" data-hub-form="save-pickup"' + (editing ? ' data-id="' + editing.id + '"' : '') + '>' +
      '<div class="hub-card-head"><h3>' + (editing ? 'Abholung bearbeiten' : 'Neue Abholung') + '</h3><button type="button" class="mini-btn" data-hub="pickup-cancel" aria-label="Schließen">' + icon('x') + '</button></div>' +
      '<div class="hub-form-grid">' +
        '<select class="select" id="hub-pickup-weekday" aria-label="Wochentag">' + dayHtml + '</select>' +
        '<input class="input" id="hub-pickup-time" type="time" value="' + esc(p.time || '') + '" aria-label="Uhrzeit">' +
        '<input class="input" id="hub-pickup-child" type="text" maxlength="60" list="hub-children" placeholder="Kind (optional)" value="' + esc(p.child || '') + '" autocomplete="off">' +
        '<input class="input" id="hub-pickup-person" type="text" maxlength="60" list="hub-persons" placeholder="Wer holt ab?" value="' + esc(p.person || '') + '" autocomplete="off">' +
        '<input class="input hub-span-2" id="hub-pickup-note" type="text" maxlength="200" placeholder="Notiz (optional), z. B. vom Hort" value="' + esc(p.note || '') + '" autocomplete="off">' +
      '</div>' +
      '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Speichern</button><button type="button" class="btn btn-ghost btn-sm" data-hub="pickup-cancel">Abbrechen</button></div>' +
    '</form>';
  }

  function renderPickupsTab() {
    var pickups = (S.family && S.family.pickups) || [];
    var contacts = (S.family && S.family.contacts) || [];
    var childNames = {};
    var personNames = {};
    var i;
    for (i = 0; i < S.members.length; i++) {
      childNames[S.members[i].name] = true;
      personNames[S.members[i].name] = true;
    }
    for (i = 0; i < contacts.length; i++) {
      personNames[contacts[i].name] = true;
    }
    for (i = 0; i < pickups.length; i++) {
      if (pickups[i].child) { childNames[pickups[i].child] = true; }
      if (pickups[i].person) { personNames[pickups[i].person] = true; }
    }
    var childOptions = '';
    for (var cn in childNames) {
      if (Object.prototype.hasOwnProperty.call(childNames, cn)) {
        childOptions += '<option value="' + esc(cn) + '"></option>';
      }
    }
    var personOptions = '';
    for (var pn in personNames) {
      if (Object.prototype.hasOwnProperty.call(personNames, pn)) {
        personOptions += '<option value="' + esc(pn) + '"></option>';
      }
    }
    var html = '<datalist id="hub-children">' + childOptions + '</datalist><datalist id="hub-persons">' + personOptions + '</datalist>';
    if (S.pickupFormOpen) {
      var editing = null;
      if (S.pickupEditId) {
        for (var e = 0; e < pickups.length; e++) {
          if (pickups[e].id === S.pickupEditId) {
            editing = pickups[e];
          }
        }
      }
      html += renderPickupForm(editing);
    }
    html += '<section class="hub-card"><div class="hub-card-head"><h3>Abholplan</h3><button type="button" class="btn btn-primary btn-sm" data-hub="pickup-new"' + (S.offline ? ' disabled' : '') + '>' + icon('plus') + 'Neue Abholung</button></div>';
    if (!pickups.length) {
      html += '<div class="hub-empty">Noch keine Abholung geplant. Trag ein, wer Montag bis Freitag die Kinder abholt – heute steht es dann bei „Heute“ und an der Küchenwand.</div>';
    } else {
      var todayIndex = (new Date().getDay() + 6) % 7;
      for (var d = 0; d < 7; d++) {
        var entries = [];
        for (var p = 0; p < pickups.length; p++) {
          if (pickups[p].weekday === d) {
            entries.push(pickups[p]);
          }
        }
        if (!entries.length) {
          continue;
        }
        html += '<div class="pickup-day' + (d === todayIndex ? ' is-today' : '') + '"><div class="pickup-day-name">' + WEEKDAYS[d] + (d === todayIndex ? ' <span class="hub-badge is-warn">Heute</span>' : '') + '</div>';
        for (var k = 0; k < entries.length; k++) {
          var pu = entries[k];
          html += '<div class="pickup-row">' + (pu.time ? '<span class="hub-line-time">' + esc(pu.time) + '</span>' : '') +
            '<span class="hub-line-main"><strong>' + esc(pu.person) + '</strong>' + (pu.child ? ' holt ' + esc(pu.child) + ' ab' : '') +
            (pu.note ? '<span class="hub-muted"> · ' + esc(pu.note) + '</span>' : '') + '</span>' +
            '<span class="shop-item-actions"><button type="button" class="mini-btn" data-hub="pickup-edit" data-id="' + pu.id + '" aria-label="Bearbeiten" title="Bearbeiten"' + (S.offline ? ' disabled' : '') + '>' + icon('edit') + '</button>' +
            '<button type="button" class="mini-btn is-danger" data-hub="pickup-delete" data-id="' + pu.id + '" aria-label="Löschen" title="Löschen"' + (S.offline ? ' disabled' : '') + '>' + icon('trash') + '</button></span></div>';
        }
        html += '</div>';
      }
    }
    return html + '</section>';
  }

  function renderRemindersTab() {
    var r = S.reminders;
    var html = '<section class="hub-card"><div class="hub-card-head"><h3>Erinnerungen per ntfy</h3></div>';
    if (!r) {
      return html + (S.remindersError ? errorBanner(S.remindersError) : '<div class="hub-empty">Erinnerungen werden geladen …</div>') + '</section>';
    }
    html += '<p class="hub-hint">Kleeblatt schickt Erinnerungen für Termine und Aufgaben an <strong>ntfy</strong>. Installiert die kostenlose ntfy-App auf euren Handys (Android und iPhone) und abonniert dort dasselbe Thema. Das Tablet schickt die Nachricht – es braucht dafür Internet. Jede Person kann ein eigenes Thema bekommen.</p>' +
      '<div class="hub-banner ' + (r.enabled ? 'is-ok' : 'is-info') + '">' + icon(r.enabled ? 'check' : 'bell') + '<span>' + (r.enabled ? 'Erinnerungen sind aktiv über <strong>' + esc(r.url) + '</strong>, Thema <strong>' + esc(r.topic) + '</strong>.' : 'Noch nicht aktiv: Trag Server und Thema ein und speichere.') + '</span></div>';
    if (r.lastError) {
      var errStamp = String(r.lastErrorAt || '');
      var errWhen = errStamp ? ' (' + formatShort(errStamp.slice(0, 10)) + (errStamp.length >= 16 ? ' ' + errStamp.slice(11, 16) : '') + ')' : '';
      html += '<div class="hub-banner is-error">' + icon('bell') + '<span><strong>ntfy hat zuletzt nicht geantwortet' + esc(errWhen) + ':</strong> ' + esc(r.lastError) + '</span></div>';
    } else if (r.lastOk) {
      var okStamp = String(r.lastOk);
      html += '<p class="hub-hint">Zuletzt erfolgreich gesendet: ' + esc(formatShort(okStamp.slice(0, 10)) + (okStamp.length >= 16 ? ' ' + okStamp.slice(11, 16) : '')) + '</p>';
    }
    var memberTopics = r.memberTopics || [];
    var memberInputs = '';
    for (var mi = 0; mi < memberTopics.length; mi++) {
      var mt = memberTopics[mi];
      memberInputs += '<input class="input" id="hub-rem-member-' + mt.id + '" type="text" maxlength="64" placeholder="Eigenes Thema für ' + esc(mt.name) + ' (optional)" value="' + esc(mt.topic || '') + '" autocomplete="off" aria-label="Thema für ' + esc(mt.name) + '">';
    }
    html += '<form data-hub-form="save-reminders">' +
        '<div class="hub-form-grid">' +
          '<input class="input" id="hub-rem-url" type="url" maxlength="300" placeholder="ntfy-Server, z. B. https://ntfy.sh" value="' + esc(r.url || 'https://ntfy.sh') + '" autocomplete="off">' +
          '<input class="input" id="hub-rem-topic" type="text" maxlength="64" placeholder="Thema, z. B. familie-mueller-kueche" value="' + esc(r.topic || '') + '" autocomplete="off">' +
          '<input class="input hub-span-2" id="hub-rem-token" type="password" maxlength="300" placeholder="' + (r.hasToken ? 'Zugangs-Token gespeichert – leer lassen zum Behalten' : 'Zugangs-Token (optional, nur bei geschütztem Server)') + '" autocomplete="off">' +
        '</div>' +
        (memberInputs ? '<div class="hub-rem-member-topics"><p class="hub-hint">Personen-Themen: Erinnerungen für eine Aufgabe oder einen Termin gehen zusätzlich an das Thema der zugeordneten Person (praktisch für Handy-Benachrichtigungen nur für die eigene Person).</p><div class="hub-form-grid">' + memberInputs + '</div></div>' : '') +
        '<div class="hub-form-actions"><button type="submit" class="btn btn-primary btn-sm"' + (S.offline ? ' disabled' : '') + '>Speichern</button>' +
          '<button type="button" class="btn btn-outline btn-sm" data-hub="reminders-test"' + (S.offline || !r.enabled ? ' disabled' : '') + '>' + icon('bell') + 'Test senden</button>' +
          (r.hasToken ? '<button type="button" class="btn btn-ghost btn-sm" data-hub="reminders-clear-token"' + (S.offline ? ' disabled' : '') + '>Token entfernen</button>' : '') +
        '</div>' +
      '</form>' +
      '<div class="hub-note"><strong>Gut zu wissen:</strong><ul>' +
        '<li>Bei Terminen wählt ihr im Termin-Dialog eine Erinnerung (z. B. 30 Minuten vorher). Bei Aufgaben und Müllabfuhr stellt ihr Uhrzeit und „am Vortag“ ein.</li>' +
        '<li>Themen bei ntfy.sh sind nicht geheim: Wer das Thema kennt, kann mitlesen. Nehmt ein schwer zu erratendes Thema oder betreibt ntfy selbst (z. B. als kleine Anwendung auf einem Raspberry Pi oder Server zu Hause).</li>' +
        '<li>Die Erinnerung kommt nur, solange das Tablet läuft und Internet hat. Läuft es später wieder, werden verpasste Erinnerungen bis zu 24 Stunden nachgetragen. Erledigte oder auf „Später“ verschobene Erinnerungen stehen in <strong>Heute</strong>.</li>' +
      '</ul></div></section>';
    return html;
  }

  function renderFamily() {
    var head = sectionHead('Familie', 'Kontakte, Abholplan & Erinnerungen', 'Wer holt ab, wen rufe ich an – und wie erinnert Kleeblatt?', '');
    var html = head + hubTabs([['contacts', 'Kontakte'], ['pickups', 'Abholplan'], ['reminders', 'Erinnerungen']], S.familyTab, 'family-tab') + offlineBanner() + errorBanner(S.familyError);
    if (S.familyTab === 'reminders') {
      return html + renderRemindersTab();
    }
    if (!S.family) {
      return html + (S.familyError ? '' : loadingCard('Familie wird geladen …'));
    }
    if (S.familyTab === 'pickups') {
      return html + renderPickupsTab();
    }
    return html + renderContactsTab();
  }

  /* --- Familie: Aktionen ---------------------------------------------- */

  function submitContactForm(form, id) {
    if (!requireOnline()) {
      return;
    }
    var name = byId('hub-contact-name').value.trim();
    if (!name) {
      toast('Bitte einen Namen eingeben.');
      byId('hub-contact-name').focus();
      return;
    }
    var payload = {
      name: name,
      role: byId('hub-contact-role').value.trim(),
      phone: byId('hub-contact-phone').value.trim(),
      email: byId('hub-contact-email').value.trim(),
      note: byId('hub-contact-note').value.trim(),
      emergency: byId('hub-contact-emergency').checked
    };
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request(id ? 'PUT' : 'POST', id ? '/api/contacts/' + id : '/api/contacts', payload).then(function (data) {
      S.family = data;
      cacheSave('family', data);
      S.contactFormOpen = false;
      S.contactEditId = null;
      paint();
      toast('Kontakt gespeichert.');
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function deleteContact(id) {
    if (!requireOnline()) {
      return;
    }
    if (!window.confirm('Kontakt wirklich löschen?')) {
      return;
    }
    request('DELETE', '/api/contacts/' + id).then(function (data) {
      S.family = data;
      cacheSave('family', data);
      if (S.contactEditId === id) {
        S.contactFormOpen = false;
        S.contactEditId = null;
      }
      paint();
      toast('Kontakt gelöscht.');
    }, handleError);
  }

  function submitPickupForm(form, id) {
    if (!requireOnline()) {
      return;
    }
    var person = byId('hub-pickup-person').value.trim();
    if (!person) {
      toast('Bitte eintragen, wer abholt.');
      byId('hub-pickup-person').focus();
      return;
    }
    var payload = {
      weekday: parseInt(byId('hub-pickup-weekday').value, 10),
      time: byId('hub-pickup-time').value || null,
      child: byId('hub-pickup-child').value.trim(),
      person: person,
      note: byId('hub-pickup-note').value.trim()
    };
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request(id ? 'PUT' : 'POST', id ? '/api/pickups/' + id : '/api/pickups', payload).then(function (data) {
      S.family = data;
      cacheSave('family', data);
      S.pickupFormOpen = false;
      S.pickupEditId = null;
      paint();
      toast('Abholung gespeichert.');
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function deletePickup(id) {
    if (!requireOnline()) {
      return;
    }
    request('DELETE', '/api/pickups/' + id).then(function (data) {
      S.family = data;
      cacheSave('family', data);
      if (S.pickupEditId === id) {
        S.pickupFormOpen = false;
        S.pickupEditId = null;
      }
      paint();
    }, handleError);
  }

  function submitRemindersForm(form) {
    if (!requireOnline()) {
      return;
    }
    var payload = {
      url: byId('hub-rem-url').value.trim(),
      topic: byId('hub-rem-topic').value.trim(),
      memberTopics: []
    };
    var memberTopics = (S.reminders && S.reminders.memberTopics) || [];
    for (var i = 0; i < memberTopics.length; i++) {
      var input = byId('hub-rem-member-' + memberTopics[i].id);
      payload.memberTopics.push({
        memberId: memberTopics[i].id,
        topic: input ? input.value.trim() : ''
      });
    }
    var tokenValue = byId('hub-rem-token').value.trim();
    if (tokenValue) {
      payload.token = tokenValue;
    }
    var btn = form.querySelector('[type="submit"]');
    if (btn) { btn.disabled = true; }
    request('PUT', '/api/reminders', payload).then(function (data) {
      S.reminders = data;
      cacheSave('reminders', data);
      paint();
      toast(data.enabled ? 'Erinnerungen gespeichert und aktiv.' : 'Erinnerungen gespeichert.');
    }, function (err) {
      if (btn) { btn.disabled = false; }
      handleError(err);
    });
  }

  function testReminders() {
    if (!requireOnline()) {
      return;
    }
    request('POST', '/api/reminders/test', {}).then(function () {
      toast('Testnachricht geschickt – schau in der ntfy-App nach.');
      loadFamily(true);
    }, function (err) {
      handleError(err);
      loadFamily(true);
    });
  }

  function clearReminderToken() {
    if (!requireOnline() || !S.reminders) {
      return;
    }
    if (!window.confirm('Zugangs-Token entfernen?')) {
      return;
    }
    request('PUT', '/api/reminders', { url: S.reminders.url, topic: S.reminders.topic, clearToken: true }).then(function (data) {
      S.reminders = data;
      cacheSave('reminders', data);
      paint();
      toast('Token entfernt.');
    }, handleError);
  }

  /* ------------------------------------------------------------------ */
  /* Globale Ereignisse                                                  */
  /* ------------------------------------------------------------------ */

  function findHub(node, attr) {
    while (node && node !== document) {
      if (node.getAttribute && node.getAttribute(attr)) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  function onClick(event) {
    var el = findHub(event.target, 'data-hub');
    if (!el) {
      return;
    }
    var action = el.getAttribute('data-hub');
    var id = parseInt(el.getAttribute('data-id') || '0', 10) || null;
    var tab = el.getAttribute('data-tab');

    if (action === 'retry') {
      S.todayError = '';
      S.shoppingError = '';
      S.tasksError = '';
      S.kitchenError = '';
      S.familyError = '';
      S.remindersError = '';
      S.weekError = '';
      S.searchError = '';
      loadSection(S.section, false);
      return;
    }
    if (action === 'dismiss-notice') {
      S.syncNotice = '';
      paint();
      return;
    }
    if (action === 'go') {
      var target = el.getAttribute('data-section');
      if (target === 'kitchen' && tab) { S.kitchenTab = tab; }
      if (target === 'family' && tab) { S.familyTab = tab; }
      switchSection(target);
      return;
    }
    if (action === 'today-new-event') {
      newEvent(el.getAttribute('data-date') || todayIso());
      return;
    }
    if (action === 'note-seen') {
      noteAction(id, { seen: true });
      return;
    }
    if (action === 'note-done') {
      noteAction(id, { done: true });
      return;
    }
    if (action === 'note-delete') {
      deleteNote(id);
      return;
    }
    if (action === 'reminder-snooze') {
      reminderAction(el.getAttribute('data-key'), 'snooze', parseInt(el.getAttribute('data-minutes') || '10', 10) || 10);
      return;
    }
    if (action === 'reminder-done') {
      reminderAction(el.getAttribute('data-key'), 'done');
      return;
    }
    if (action === 'suggest-to-shopping') {
      suggestToShopping(id, el.getAttribute('data-select'));
      return;
    }
    if (action === 'cal-week-prev' || action === 'cal-week-next') {
      var baseWeek = parseIso(calWeekStartIso());
      S.calWeekStart = isoDate(addDays(baseWeek, action === 'cal-week-prev' ? -7 : 7));
      S.weekError = '';
      loadWeek(false);
      return;
    }
    if (action === 'cal-week-current') {
      S.calWeekStart = isoDate(startOfWeekMonday(todayDate()));
      S.weekError = '';
      loadWeek(false);
      return;
    }
    if (action === 'week-open-event') {
      if (window.KleeblattApp && window.KleeblattApp.openEventById) {
        window.KleeblattApp.openEventById(id, el.getAttribute('data-date') || '');
      }
      return;
    }
    if (action === 'shift-task') {
      shiftTask(id);
      return;
    }
    if (action === 'shift-plan') {
      shiftPlan(id, el.getAttribute('data-date'));
      return;
    }
    if (action === 'week-delete-plan') {
      deletePlanWeek(id);
      return;
    }
    if (action === 'search-scope') {
      var scopeInput = byId('hub-search-input');
      if (scopeInput) {
        S.searchQuery = scopeInput.value;
      }
      S.searchScope = el.getAttribute('data-scope') || 'all';
      if ((S.searchQuery || '').trim()) {
        runSearch();
      } else {
        S.searchResult = null;
        S.searchRan = false;
        paint();
      }
      return;
    }
    if (action === 'search-open') {
      openSearchResult(el);
      return;
    }
    if (action === 'toggle-task') {
      toggleTask(id);
      return;
    }
    if (action === 'task-new') {
      startTaskForm(el.getAttribute('data-category'));
      return;
    }
    if (action === 'task-edit') {
      S.taskFormOpen = true;
      S.taskEditId = id;
      S.focusId = 'hub-task-title';
      paint();
      return;
    }
    if (action === 'task-cancel') {
      S.taskFormOpen = false;
      S.taskEditId = null;
      paint();
      return;
    }
    if (action === 'task-delete') {
      deleteTask(id);
      return;
    }
    if (action === 'scan-toggle') {
      if (S.scanOpen) {
        closeScan();
      } else {
        S.scanOpen = true;
        S.scanError = '';
        S.scanCode = '';
        S.scanProduct = null;
      }
      paint();
      return;
    }
    if (action === 'scan-close') {
      closeScan();
      paint();
      return;
    }
    if (action === 'scan-camera') {
      startScanCamera();
      return;
    }
    if (action === 'scan-to-shopping') {
      scanToShopping();
      return;
    }
    if (action === 'scan-to-pantry') {
      scanToPantry();
      return;
    }
    if (action === 'stores-toggle') {
      S.storesOpen = !S.storesOpen;
      paint();
      return;
    }
    if (action === 'new-list-toggle') {
      S.newListOpen = !S.newListOpen;
      S.focusId = S.newListOpen ? 'hub-new-list-name' : '';
      paint();
      return;
    }
    if (action === 'pick-list') {
      pickList(id);
      paint();
      return;
    }
    if (action === 'list-edit-toggle') {
      S.listEditOpen = !S.listEditOpen;
      S.focusId = S.listEditOpen ? 'hub-list-name' : '';
      paint();
      return;
    }
    if (action === 'delete-list') {
      deleteList(id);
      return;
    }
    if (action === 'delete-store') {
      deleteStore(id);
      return;
    }
    if (action === 'quick-add') {
      quickAdd(parseInt(el.getAttribute('data-index'), 10));
      return;
    }
    if (action === 'edit-item') {
      S.editItemId = id;
      S.focusId = 'hub-edit-name';
      paint();
      return;
    }
    if (action === 'cancel-edit-item') {
      S.editItemId = null;
      paint();
      return;
    }
    if (action === 'delete-item') {
      deleteItem(id);
      return;
    }
    if (action === 'toggle-item') {
      toggleItem(id);
      return;
    }
    if (action === 'to-pantry') {
      toPantryFromItem(id);
      return;
    }
    if (action === 'clear-checked') {
      clearChecked(id);
      return;
    }
    if (action === 'kitchen-tab') {
      S.kitchenTab = tab;
      S.planAddDate = '';
      S.recipeFormOpen = false;
      S.recipeEditId = null;
      S.pantryFormOpen = false;
      S.pantryEditId = null;
      paint();
      return;
    }
    if (action === 'week-prev' || action === 'week-next') {
      weekShift(action === 'week-prev' ? -1 : 1);
      return;
    }
    if (action === 'week-current') {
      S.weekStart = isoDate(startOfWeekMonday(todayDate()));
      S.planAddDate = '';
      paint();
      loadKitchen(true);
      return;
    }
    if (action === 'week-to-shopping') {
      weekToShopping();
      return;
    }
    if (action === 'plan-add') {
      S.planAddDate = el.getAttribute('data-date');
      S.focusId = 'hub-plan-title';
      paint();
      return;
    }
    if (action === 'plan-cancel') {
      S.planAddDate = '';
      paint();
      return;
    }
    if (action === 'delete-plan') {
      deletePlan(id);
      return;
    }
    if (action === 'recipe-new') {
      S.recipeFormOpen = true;
      S.recipeEditId = null;
      S.focusId = 'hub-recipe-title';
      paint();
      return;
    }
    if (action === 'recipe-edit') {
      S.recipeFormOpen = true;
      S.recipeEditId = id;
      S.focusId = 'hub-recipe-title';
      paint();
      return;
    }
    if (action === 'recipe-cancel') {
      S.recipeFormOpen = false;
      S.recipeEditId = null;
      paint();
      return;
    }
    if (action === 'recipe-delete') {
      deleteRecipe(id);
      return;
    }
    if (action === 'recipe-to-shopping') {
      recipeToShopping(id, el.getAttribute('data-select'));
      return;
    }
    if (action === 'pantry-new') {
      S.pantryFormOpen = true;
      S.pantryEditId = null;
      S.focusId = 'hub-pantry-name';
      paint();
      return;
    }
    if (action === 'pantry-edit') {
      S.pantryFormOpen = true;
      S.pantryEditId = id;
      S.focusId = 'hub-pantry-name';
      paint();
      return;
    }
    if (action === 'pantry-cancel') {
      S.pantryFormOpen = false;
      S.pantryEditId = null;
      paint();
      return;
    }
    if (action === 'pantry-delete') {
      deletePantry(id);
      return;
    }
    if (action === 'pantry-to-shopping') {
      pantryToShopping(id);
      return;
    }
    if (action === 'family-tab') {
      S.familyTab = tab;
      S.contactFormOpen = false;
      S.contactEditId = null;
      S.pickupFormOpen = false;
      S.pickupEditId = null;
      paint();
      if (tab === 'reminders' && !S.reminders && !S.offline) {
        loadFamily(true);
      }
      return;
    }
    if (action === 'contact-new') {
      S.contactFormOpen = true;
      S.contactEditId = null;
      S.focusId = 'hub-contact-name';
      paint();
      return;
    }
    if (action === 'contact-edit') {
      S.contactFormOpen = true;
      S.contactEditId = id;
      S.focusId = 'hub-contact-name';
      paint();
      return;
    }
    if (action === 'contact-cancel') {
      S.contactFormOpen = false;
      S.contactEditId = null;
      paint();
      return;
    }
    if (action === 'contact-delete') {
      deleteContact(id);
      return;
    }
    if (action === 'pickup-new') {
      S.pickupFormOpen = true;
      S.pickupEditId = null;
      S.focusId = 'hub-pickup-person';
      paint();
      return;
    }
    if (action === 'pickup-edit') {
      S.pickupFormOpen = true;
      S.pickupEditId = id;
      S.focusId = 'hub-pickup-person';
      paint();
      return;
    }
    if (action === 'pickup-cancel') {
      S.pickupFormOpen = false;
      S.pickupEditId = null;
      paint();
      return;
    }
    if (action === 'pickup-delete') {
      deletePickup(id);
      return;
    }
    if (action === 'reminders-test') {
      testReminders();
      return;
    }
    if (action === 'reminders-clear-token') {
      clearReminderToken();
      return;
    }
  }

  function onSubmit(event) {
    var form = event.target;
    if (!form || !form.getAttribute) {
      return;
    }
    var kind = form.getAttribute('data-hub-form');
    if (!kind) {
      return;
    }
    event.preventDefault();
    var id = parseInt(form.getAttribute('data-id') || '0', 10) || null;
    if (kind === 'add-item') { submitAddItem(form); }
    else if (kind === 'edit-item') { submitEditItem(form, id); }
    else if (kind === 'add-list') { submitAddList(form); }
    else if (kind === 'edit-list') { submitEditList(form, id); }
    else if (kind === 'add-store') { submitAddStore(form); }
    else if (kind === 'scan-code') { submitScanCode(form); }
    else if (kind === 'save-task') { submitTaskForm(form, id); }
    else if (kind === 'save-plan') { submitPlanForm(form); }
    else if (kind === 'save-recipe') { submitRecipeForm(form, id); }
    else if (kind === 'save-pantry') { submitPantryForm(form, id); }
    else if (kind === 'save-contact') { submitContactForm(form, id); }
    else if (kind === 'save-pickup') { submitPickupForm(form, id); }
    else if (kind === 'save-reminders') { submitRemindersForm(form); }
    else if (kind === 'add-note') { submitNoteForm(form); }
    else if (kind === 'search') {
      var searchInput = byId('hub-search-input');
      var searchMember = byId('hub-search-member');
      S.searchQuery = searchInput ? searchInput.value : '';
      S.searchMemberId = searchMember ? searchMember.value : '';
      runSearch();
    }
  }

  function onChange(event) {
    var el = event.target;
    if (!el || !el.getAttribute) {
      return;
    }
    if (el.getAttribute('data-hub-change') === 'who') {
      S.who = el.value;
      storageSet(WHO_KEY, S.who);
      return;
    }
    if (el.getAttribute('data-hub-change') === 'search-member') {
      var searchInput = byId('hub-search-input');
      S.searchQuery = searchInput ? searchInput.value : S.searchQuery;
      S.searchMemberId = el.value;
      if ((S.searchQuery || '').trim()) {
        runSearch();
      } else {
        paint();
      }
    }
  }

  function init() {
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('change', onChange);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.KleeblattHub = {
    mount: mount,
    refresh: refresh,
    reconnect: reconnect,
    isEditing: isEditing,
    isOffline: function () { return !!S.offline; },
    clear: clear,
    leave: function () {
      stopScan();
      S.scanOpen = false;
      S.scanProduct = null;
    }
  };
})();
