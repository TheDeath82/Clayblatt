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
  var wallTimer = null;
  var CACHE_KEY = 'kleeblatt.offline.v1';
  var RECENT_KEY = 'kleeblatt.recent.v1';
  var WALL_KEY = 'kleeblatt.wall.v1';
  var EVENT_OUTBOX_KEY = 'kleeblatt.events.outbox.v1';
  var CACHE_MONTH_LIMIT = 8;
  var WALL_NIGHT_START = 21;
  var WALL_NIGHT_END = 7;
  var SECTION_KEY = 'kleeblatt.section.v1';
  var SECTIONS = [
    ['heute', 'Heute', 'home'],
    ['calendar', 'Kalender', 'calendar'],
    ['week', 'Woche', 'list'],
    ['shopping', 'Einkauf', 'cart'],
    ['tasks', 'Aufgaben', 'check-square'],
    ['kitchen', 'Küche', 'pot'],
    ['family', 'Familie', 'users'],
    ['search', 'Suche', 'search']
  ];

  var state = {
    screen: 'loading',
    ready: false,
    loading: false,
    loadSeq: 0,
    offline: false,
    syncAt: '',
    cache: null,
    app: null,
    members: [],
    authInfo: null,
    fatalMessage: '',
    viewYear: 0,
    viewMonth: 0,
    selectedDate: '',
    gridDays: [],
    events: [],
    eventsBase: [],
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
    section: 'calendar',
    hubRendered: false,
    editingEventId: null,
    settingsUi: null,
    wallMode: false,
    wall: {
      date: '',
      tomorrow: '',
      events: [],
      holidays: {},
      family: null,
      loaded: false,
      error: '',
      offlineMissing: false,
      updatedAt: '',
      seq: 0
    },
    currentToday: '',
    formEvents: null,
    formEventsRange: null,
    conflictSeq: 0,
    eventOutbox: readEventOutbox(),
    outboxFlushing: false,
    outboxFlushPromise: null,
    nextTempEventId: 0,
    syncVersion: 0,
    syncTimer: null,
    liveState: 'online',
    syncNotice: ''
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

  function formatRecurrence(rec) {
    var labels = { daily: 'täglich', weekly: 'wöchentlich', biweekly: 'alle 2 Wochen', monthly: 'monatlich', yearly: 'jährlich' };
    return labels[rec] || '';
  }

  function formatEventTimeMeta(ev) {
    var base;
    if (ev.allDay) {
      if (ev.startDate === ev.endDate) {
        base = 'Ganztägig';
      } else {
        base = 'Ganztägig · ' + formatDateShort(ev.startDate) + ' – ' + formatDateShort(ev.endDate);
      }
    } else if (ev.startDate === ev.endDate) {
      base = ev.startTime + '–' + ev.endTime + ' Uhr';
    } else {
      base = formatDateShort(ev.startDate) + ', ' + ev.startTime + ' – ' + formatDateShort(ev.endDate) + ', ' + ev.endTime;
    }
    if (ev.recurrence) {
      base += ' · ' + formatRecurrence(ev.recurrence);
    }
    return base;
  }

  function reminderOptionsHtml(timed, selected) {
    var options = timed
      ? [[null, 'Keine'], [0, 'Zum Beginn'], [10, '10 Minuten vorher'], [30, '30 Minuten vorher'], [60, '1 Stunde vorher'], [120, '2 Stunden vorher'], [1440, '1 Tag vorher']]
      : [[null, 'Keine'], [360, 'Am Vortag um 18:00'], [900, 'Am Vortag um 09:00']];
    var html = '';
    var found = false;
    for (var i = 0; i < options.length; i++) {
      var value = options[i][0] === null ? '' : String(options[i][0]);
      var isSelected = selected !== null && selected !== undefined && String(selected) === value;
      if (isSelected) { found = true; }
      html += '<option value="' + value + '"' + (isSelected ? ' selected' : '') + '>' + esc(options[i][1]) + '</option>';
    }
    if (selected !== null && selected !== undefined && !found) {
      html += '<option value="' + selected + '" selected>' + selected + ' Minuten vorher</option>';
    }
    return html;
  }

  function recurrenceOptionsHtml(selected) {
    var options = [['', 'Einmalig'], ['daily', 'Täglich'], ['weekly', 'Wöchentlich'], ['biweekly', 'Alle 2 Wochen'], ['monthly', 'Monatlich'], ['yearly', 'Jährlich']];
    var html = '';
    for (var i = 0; i < options.length; i++) {
      html += '<option value="' + options[i][0] + '"' + (options[i][0] === selected ? ' selected' : '') + '>' + esc(options[i][1]) + '</option>';
    }
    return html;
  }

  function syncReminderOptions(timed) {
    var select = byId('event-reminder');
    if (!select) {
      return;
    }
    var current = select.value === '' ? null : parseInt(select.value, 10);
    var allowed = timed ? [null, 0, 10, 30, 60, 120, 1440] : [null, 360, 900];
    var next = allowed.indexOf(current) !== -1 ? current : null;
    select.innerHTML = reminderOptionsHtml(timed, next);
  }

  function syncRecurrenceFields() {
    var rec = byId('event-recurrence');
    var wrap = byId('event-recurrence-until-wrap');
    if (rec && wrap) {
      wrap.hidden = !rec.value;
    }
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

  function enterFullscreenQuietly() {
    if (isFullscreenNow() || isStandaloneMode()) {
      return;
    }
    var el = document.documentElement;
    var reqFn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!reqFn) {
      return;
    }
    try {
      var result = reqFn.call(el);
      if (result && result.catch) {
        result.catch(function () {});
      }
    } catch (err) {
      /* ignorieren */
    }
  }

  function exitFullscreenQuietly() {
    if (!isFullscreenNow()) {
      return;
    }
    var doc = document;
    var exitFn = doc.exitFullscreen || doc.webkitExitFullscreen;
    if (!exitFn) {
      return;
    }
    try {
      var result = exitFn.call(doc);
      if (result && result.catch) {
        result.catch(function () {});
      }
    } catch (err) {
      /* ignorieren */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Lokaler Speicher: Offline-Stand und zuletzt genutzte Angaben        */
  /* ------------------------------------------------------------------ */

  function isoDayKey(year, month) {
    return year + '-' + pad2(month + 1);
  }

  function nowIso() {
    return new Date().toISOString();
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

  function formatLocalDateTime(value) {
    if (!value) {
      return '';
    }
    var d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) {
      return '';
    }
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() + ', ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function getRecent() {
    var result = { times: [], members: [] };
    var raw = storageGet(RECENT_KEY);
    if (!raw) {
      return result;
    }
    try {
      var data = JSON.parse(raw);
      if (data && data.times && data.times.length) {
        for (var i = 0; i < data.times.length && result.times.length < 4; i++) {
          var pair = data.times[i];
          if (pair && /^\d{2}:\d{2}$/.test(pair.start) && /^\d{2}:\d{2}$/.test(pair.end)) {
            result.times.push({ start: pair.start, end: pair.end });
          }
        }
      }
      if (data && data.members && data.members.length) {
        for (var j = 0; j < data.members.length; j++) {
          if (typeof data.members[j] === 'number') {
            result.members.push(data.members[j]);
          }
        }
      }
    } catch (err) {
      return { times: [], members: [] };
    }
    return result;
  }

  function rememberEventUsage(startTime, endTime, memberIds) {
    var recent = getRecent();
    if (startTime && endTime) {
      var times = [{ start: startTime, end: endTime }];
      for (var i = 0; i < recent.times.length; i++) {
        if (recent.times[i].start !== startTime || recent.times[i].end !== endTime) {
          times.push(recent.times[i]);
        }
      }
      recent.times = times.slice(0, 4);
    }
    if (memberIds && memberIds.length) {
      recent.members = memberIds.slice(0);
    }
    storageSet(RECENT_KEY, JSON.stringify(recent));
  }

  function readOfflineCache() {
    var raw = storageGet(CACHE_KEY);
    if (!raw) {
      return null;
    }
    try {
      var data = JSON.parse(raw);
      if (!data || typeof data !== 'object' || !data.app || !data.months) {
        return null;
      }
      if (!data.app.state || !data.app.stateName) {
        return null;
      }
      if (!data.app.members) {
        data.app.members = [];
      }
      return data;
    } catch (err) {
      return null;
    }
  }

  function hasCachedMonths(cache) {
    if (!cache || !cache.months) {
      return false;
    }
    for (var key in cache.months) {
      if (Object.prototype.hasOwnProperty.call(cache.months, key)) {
        return true;
      }
    }
    return false;
  }

  function ensureCache() {
    var cache = state.cache;
    if (!cache || typeof cache !== 'object') {
      cache = readOfflineCache();
    }
    if (!cache || typeof cache !== 'object') {
      cache = {};
    }
    if (!cache.months || typeof cache.months !== 'object') {
      cache.months = {};
    }
    if (!cache.holidays || typeof cache.holidays !== 'object') {
      cache.holidays = {};
    }
    state.cache = cache;
    return cache;
  }

  function cacheAppInfo() {
    return {
      familyName: state.app.familyName,
      state: state.app.state,
      stateName: state.app.stateName,
      members: state.members
    };
  }

  function persistCache(cache) {
    if (!cache || !cache.app || !cache.app.state) {
      return;
    }
    cache.v = 1;
    cache.savedAt = nowIso();
    state.cache = cache;
    state.syncAt = cache.savedAt;
    storageSet(CACHE_KEY, JSON.stringify(cache));
  }

  function pruneCache(cache) {
    var keys = [];
    for (var key in cache.months) {
      if (Object.prototype.hasOwnProperty.call(cache.months, key)) {
        keys.push(key);
      }
    }
    keys.sort(function (a, b) {
      var sa = cache.months[a].savedAt || '';
      var sb = cache.months[b].savedAt || '';
      if (sa < sb) { return 1; }
      if (sa > sb) { return -1; }
      return a < b ? 1 : -1;
    });
    for (var i = CACHE_MONTH_LIMIT; i < keys.length; i++) {
      delete cache.months[keys[i]];
    }
    var usedYears = {};
    for (var mk in cache.months) {
      if (!Object.prototype.hasOwnProperty.call(cache.months, mk)) {
        continue;
      }
      var years = cache.months[mk].years || [];
      for (var y = 0; y < years.length; y++) {
        usedYears[String(years[y])] = true;
      }
    }
    if (cache.wall && cache.wall.years) {
      for (var wy = 0; wy < cache.wall.years.length; wy++) {
        usedYears[String(cache.wall.years[wy])] = true;
      }
    }
    for (var hy in cache.holidays) {
      if (Object.prototype.hasOwnProperty.call(cache.holidays, hy) && !usedYears[hy]) {
        delete cache.holidays[hy];
      }
    }
  }

  function syncCachedApp() {
    if (state.offline || !state.app || !state.cache) {
      return;
    }
    if (!state.cache.app || !state.cache.app.state) {
      return;
    }
    state.cache.app = cacheAppInfo();
    pruneCache(state.cache);
    persistCache(state.cache);
  }

  function clearOfflineCache() {
    storageRemove(CACHE_KEY);
    storageRemove(EVENT_OUTBOX_KEY);
    state.cache = null;
    state.syncAt = '';
    state.eventOutbox = [];
    if (window.KleeblattHub && window.KleeblattHub.clear) {
      window.KleeblattHub.clear();
    }
  }

  function readSection() {
    var saved = storageGet(SECTION_KEY);
    for (var i = 0; i < SECTIONS.length; i++) {
      if (SECTIONS[i][0] === saved && saved !== 'calendar') {
        return saved;
      }
    }
    return 'calendar';
  }

  function switchSection(name) {
    var valid = false;
    for (var i = 0; i < SECTIONS.length; i++) {
      if (SECTIONS[i][0] === name) {
        valid = true;
      }
    }
    if (!valid || state.screen !== 'app' || !state.ready || !state.app) {
      return;
    }
    if (window.KleeblattHub && window.KleeblattHub.leave) {
      window.KleeblattHub.leave();
    }
    state.pickerOpen = false;
    state.section = name;
    state.hubRendered = false;
    if (name === 'calendar') {
      storageRemove(SECTION_KEY);
    } else {
      storageSet(SECTION_KEY, name);
    }
    renderApp();
    if (name === 'calendar') {
      refreshCurrent();
    }
  }

  function updateCacheFromMonth(year, month, events, holidayCache) {
    if (!state.app || state.offline) {
      return;
    }
    var cache = ensureCache();
    cache.app = cacheAppInfo();
    var grid = buildMonthGrid(year, month);
    var startIso = isoDate(grid[0]);
    var endIso = isoDate(grid[grid.length - 1]);
    var storedEvents = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.endDate >= startIso && ev.startDate <= endIso) {
        storedEvents.push(ev);
      }
    }
    var years = [];
    for (var g = 0; g < grid.length; g++) {
      var gy = grid[g].getFullYear();
      if (years.indexOf(gy) === -1) {
        years.push(gy);
      }
    }
    var stamp = nowIso();
    var key = isoDayKey(year, month);
    cache.months[key] = {
      key: key,
      year: year,
      month: month,
      start: startIso,
      end: endIso,
      events: storedEvents,
      years: years,
      savedAt: stamp
    };
    for (var h = 0; h < years.length; h++) {
      var yr = years[h];
      var data = holidayCache[yr];
      if (data && data.state === state.app.state) {
        cache.holidays[String(yr)] = data;
      } else if (cache.holidays[String(yr)] && cache.holidays[String(yr)].state !== state.app.state) {
        delete cache.holidays[String(yr)];
      }
    }
    var today = todayDate();
    var todayKey = isoDate(today);
    var tomorrowDate = addDays(today, 1);
    var tomorrowKey = isoDate(tomorrowDate);
    // Den Wandstand nur aktualisieren, wenn der geladene Monat heute und
    // morgen wirklich abdeckt (sonst würde ein fremder Monat ihn leeren).
    if (todayKey >= startIso && tomorrowKey <= endIso) {
      var wallEvents = [];
      for (var w = 0; w < events.length; w++) {
        var wev = events[w];
        if (wev.startDate <= tomorrowKey && wev.endDate >= todayKey) {
          wallEvents.push(wev);
        }
      }
      var wallYears = [today.getFullYear()];
      if (tomorrowDate.getFullYear() !== today.getFullYear()) {
        wallYears.push(tomorrowDate.getFullYear());
      }
      cache.wall = {
        savedAt: stamp,
        date: todayKey,
        tomorrow: tomorrowKey,
        events: wallEvents,
        years: wallYears
      };
      for (var wy = 0; wy < wallYears.length; wy++) {
        var wdata = holidayCache[wallYears[wy]];
        if (wdata && wdata.state === state.app.state) {
          cache.holidays[String(wallYears[wy])] = wdata;
        }
      }
    }
    pruneCache(cache);
    persistCache(cache);
  }

  function updateCacheFromUpcoming(upcoming) {
    if (!state.app || state.offline) {
      return;
    }
    var cache = ensureCache();
    cache.app = cacheAppInfo();
    cache.upcoming = { savedAt: nowIso(), events: upcoming || [] };
    persistCache(cache);
  }

  function updateCacheFromWall(todayKey, tomorrowKey, events, years, holidayCache, family) {
    if (!state.app || state.offline) {
      return;
    }
    var cache = ensureCache();
    cache.app = cacheAppInfo();
    for (var i = 0; i < years.length; i++) {
      var data = holidayCache[years[i]];
      if (data && data.state === state.app.state) {
        cache.holidays[String(years[i])] = data;
      }
    }
    cache.wall = {
      savedAt: nowIso(),
      date: todayKey,
      tomorrow: tomorrowKey,
      events: events || [],
      years: years,
      family: family || null
    };
    pruneCache(cache);
    persistCache(cache);
  }

  function applyCachedMonth(key) {
    var cache = state.cache;
    if (!cache || !cache.months || !cache.months[key] || !state.app) {
      return false;
    }
    var snap = cache.months[key];
    state.viewYear = snap.year;
    state.viewMonth = snap.month;
    state.gridDays = buildMonthGrid(snap.year, snap.month);
    state.eventsBase = snap.events || [];
    state.events = overlayPendingEvents(state.eventsBase);
    state.eventsByDate = {};
    state.holidaysByDate = {};
    state.holidayCache = {};
    var holidays = cache.holidays || {};
    var years = snap.years || [];
    for (var i = 0; i < years.length; i++) {
      var data = holidays[String(years[i])];
      if (data && data.state === state.app.state) {
        state.holidayCache[years[i]] = data;
      }
    }
    var gridStart = isoDate(state.gridDays[0]);
    var gridEnd = isoDate(state.gridDays[state.gridDays.length - 1]);
    var today = todayIso();
    if (today >= gridStart && today <= gridEnd) {
      state.selectedDate = today;
    } else if (!state.selectedDate || state.selectedDate < gridStart || state.selectedDate > gridEnd) {
      state.selectedDate = isoDate(new Date(snap.year, snap.month, 1));
    }
    state.eventsError = '';
    state.holidayError = '';
    state.holidayStale = false;
    state.loading = false;
    state.ready = true;
    state.currentToday = today;
    applyCachedUpcoming(cache);
    rebuildDerived();
    return true;
  }

  function applyCachedUpcoming(cache) {
    if (!cache || !cache.upcoming || !cache.upcoming.events) {
      return;
    }
    var today = todayIso();
    var events = cache.upcoming.events;
    var filtered = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev && ev.endDate && ev.endDate >= today) {
        filtered.push(ev);
      }
    }
    state.upcoming = overlayPendingEvents(filtered);
    state.upcomingLoaded = true;
  }

  /* ------------------------------------------------------------------ */
  /* Offline-Warteschlange für Termine                                   */
  /* ------------------------------------------------------------------ */

  function readEventOutbox() {
    var raw = storageGet(EVENT_OUTBOX_KEY);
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

  function saveEventOutbox() {
    storageSet(EVENT_OUTBOX_KEY, JSON.stringify(state.eventOutbox));
  }

  function nextTempEventId() {
    state.nextTempEventId++;
    return -Math.floor(Date.now() / 1000) - state.nextTempEventId;
  }

  function eventFromPayload(payload, id, pending) {
    payload = payload || {};
    var allDay = !!payload.allDay;
    return {
      id: id,
      title: payload.title || '',
      description: payload.description || '',
      location: payload.location || '',
      allDay: allDay,
      startDate: payload.startDate || '',
      startTime: allDay ? null : (payload.startTime || null),
      endDate: payload.endDate || payload.startDate || '',
      endTime: allDay ? null : (payload.endTime || null),
      reminderMinutes: payload.reminderMinutes === undefined ? null : payload.reminderMinutes,
      recurrence: payload.recurrence || '',
      recurrenceUntil: payload.recurrenceUntil || null,
      memberIds: (payload.memberIds || []).slice(0),
      readOnly: false,
      pending: !!pending,
      createdAt: '',
      updatedAt: ''
    };
  }

  function cloneEvent(ev) {
    var out = {};
    for (var key in ev) {
      if (Object.prototype.hasOwnProperty.call(ev, key)) {
        out[key] = ev[key];
      }
    }
    out.memberIds = (ev.memberIds || []).slice(0);
    return out;
  }

  function overlayPendingEvents(baseEvents) {
    var events = [];
    var i;
    for (i = 0; i < baseEvents.length; i++) {
      events.push(cloneEvent(baseEvents[i]));
    }
    for (var a = 0; a < state.eventOutbox.length; a++) {
      var action = state.eventOutbox[a];
      if (action.method === 'POST') {
        var created = eventFromPayload(action.payload, action.tempId, true);
        var replaced = false;
        for (i = 0; i < events.length; i++) {
          if (events[i].id === action.tempId) {
            events[i] = created;
            replaced = true;
            break;
          }
        }
        if (!replaced) {
          events.push(created);
        }
      } else if (action.method === 'PUT') {
        var updatedFound = false;
        for (i = 0; i < events.length; i++) {
          if (events[i].id === action.id) {
            var updated = eventFromPayload(action.payload, events[i].id, true);
            updated.createdAt = events[i].createdAt || '';
            events[i] = updated;
            updatedFound = true;
            break;
          }
        }
        if (!updatedFound && action.id > 0) {
          events.push(eventFromPayload(action.payload, action.id, true));
        }
      } else if (action.method === 'DELETE') {
        var kept = [];
        for (i = 0; i < events.length; i++) {
          if (events[i].id !== action.id) {
            kept.push(events[i]);
          }
        }
        events = kept;
      }
    }
    return events;
  }

  function applyLocalEventChange() {
    if (state.screen !== 'app' || !state.ready) {
      return;
    }
    state.events = overlayPendingEvents(state.eventsBase || []);
    if (state.wallMode) {
      return;
    }
    if (state.section === 'calendar') {
      rebuildDerived();
      renderApp();
    } else if ((state.section === 'heute' || state.section === 'week') && window.KleeblattHub) {
      window.KleeblattHub.refresh();
    }
  }

  function eventOverlay(baseEvents, startIso, endIso) {
    var events = overlayPendingEvents(baseEvents || []);
    if (!startIso || !endIso) {
      return events;
    }
    var result = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      var evEnd = ev.endDate || ev.startDate || '';
      if (ev.startDate && ev.startDate <= endIso && evEnd >= startIso) {
        result.push(ev);
      }
    }
    return result;
  }

  function queueOfflineEvent(editingId, payload, isDelete) {
    var action;
    if (editingId && editingId < 0) {
      // Noch nicht übertragener Termin: lokale Warteschlange direkt anpassen.
      var kept = [];
      for (var i = 0; i < state.eventOutbox.length; i++) {
        var pendingAction = state.eventOutbox[i];
        if (pendingAction.method === 'POST' && pendingAction.tempId === editingId) {
          if (!isDelete) {
            pendingAction.payload = payload;
            kept.push(pendingAction);
          }
        } else if (pendingAction.id !== editingId) {
          kept.push(pendingAction);
        }
      }
      state.eventOutbox = kept;
      saveEventOutbox();
      applyLocalEventChange();
      return;
    }
    if (isDelete) {
      action = { method: 'DELETE', id: editingId };
    } else if (editingId) {
      action = { method: 'PUT', id: editingId, payload: payload };
    } else {
      var tempId = nextTempEventId();
      action = { method: 'POST', id: tempId, tempId: tempId, payload: payload };
    }
    state.eventOutbox.push(action);
    saveEventOutbox();
    applyLocalEventChange();
  }

  function flushEventOutbox() {
    if (state.outboxFlushing) {
      return state.outboxFlushPromise || Promise.resolve(false);
    }
    if (state.offline || !state.eventOutbox.length || state.screen !== 'app' || !state.ready) {
      return Promise.resolve(false);
    }
    state.outboxFlushing = true;
    var changed = false;

    function step() {
      if (!state.eventOutbox.length) {
        return Promise.resolve(changed);
      }
      var action = state.eventOutbox[0];
      var url = '/api/events' + (action.method === 'POST' ? '' : '/' + action.id);
      var body = action.method === 'DELETE' ? undefined : action.payload;
      return api(action.method, url, body).then(function (data) {
        state.eventOutbox.shift();
        changed = true;
        if (action.method === 'POST' && data && data.event && action.tempId) {
          for (var i = 0; i < state.eventOutbox.length; i++) {
            if (state.eventOutbox[i].id === action.tempId) {
              state.eventOutbox[i].id = data.event.id;
            }
          }
        }
        saveEventOutbox();
        return step();
      }, function (err) {
        if (err && err.network) {
          state.offline = true;
          return changed;
        }
        if (err && (err.status === 404 || err.status === 400 || err.status === 409)) {
          state.eventOutbox.shift();
          saveEventOutbox();
          changed = true;
          state.syncNotice = err.status === 404
            ? 'Ein Termin wurde inzwischen auf einem anderen Gerät geändert oder gelöscht. Die Offline-Änderung konnte nicht übertragen werden.'
            : (err.message || 'Eine Offline-Änderung am Termin wurde vom Server abgelehnt.');
          toast('Konflikt beim Abgleich: ' + state.syncNotice);
          return step();
        }
        return changed;
      });
    }

    state.outboxFlushPromise = step().then(function (didChange) {
      state.outboxFlushing = false;
      state.outboxFlushPromise = null;
      if (didChange && state.screen === 'app' && state.ready && !state.offline) {
        if (state.activeModal) {
          renderApp();
        } else {
          refreshActiveView();
        }
      }
      return didChange;
    }, function () {
      state.outboxFlushing = false;
      state.outboxFlushPromise = null;
      return changed;
    });
    return state.outboxFlushPromise;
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
    return request(method, url, body).then(function (data) {
      if (state.offline && state.screen === 'app' && state.ready) {
        state.offline = false;
      }
      return data;
    }, function (err) {
      if (err && err.network && state.screen === 'app' && state.ready) {
        state.offline = true;
        renderApp();
      }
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
    clearOfflineCache();
    closeModal();
    state.screen = 'login';
    state.ready = false;
    state.offline = false;
    state.wallMode = false;
    state.authInfo = info;
    state.app = null;
    state.members = [];
    state.eventsBase = [];
    state.events = [];
    state.syncVersion = 0;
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
    state.cache = readOfflineCache();
    bindGlobalEvents();
    registerServiceWorker();
    startWallClock();
    startLiveSync();
    checkAuth();
  }

  function checkAuth() {
    request('GET', '/api/auth/status').then(function (status) {
      if (status.setupRequired) {
        clearOfflineCache();
        state.screen = 'setup';
        state.authInfo = {};
        render();
        return;
      }
      if (status.authenticated && status.app) {
        enterApp(status.app);
        return;
      }
      clearOfflineCache();
      state.screen = 'login';
      state.authInfo = { familyName: status.familyName || '', stateName: status.stateName || '' };
      render();
    }, function (err) {
      if (err && err.network) {
        var cached = readOfflineCache();
        if (cached && hasCachedMonths(cached)) {
          enterOfflineApp(cached);
          return;
        }
      }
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
    state.offline = false;
    state.syncAt = '';
    state.cache = readOfflineCache();
    state.loadSeq++;
    state.eventsBase = [];
    state.events = [];
    state.syncVersion = 0;
    state.syncNotice = '';
    state.eventOutbox = readEventOutbox();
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
    state.editingEventIsSeries = false;
    state.settingsUi = null;
    state.formEvents = null;
    state.formEventsRange = null;
    state.conflictSeq++;
    state.section = readSection();
    state.hubRendered = false;
    state.wall.seq++;
    state.wall.events = [];
    state.wall.holidays = {};
    state.wall.family = null;
    state.wall.loaded = false;
    state.wall.error = '';
    state.wall.offlineMissing = false;
    state.wall.updatedAt = '';
    state.wallMode = storageGet(WALL_KEY) === '1';
    els.modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');

    var now = todayDate();
    state.viewYear = now.getFullYear();
    state.viewMonth = now.getMonth();
    state.selectedDate = todayIso();
    state.currentToday = todayIso();
    state.gridDays = buildMonthGrid(state.viewYear, state.viewMonth);
    state.loading = true;
    render();
    loadMonth({ initial: true });
    loadUpcoming(false);
    startAutoRefresh();
    if (state.wallMode) {
      loadWallData();
    }
  }

  function enterOfflineApp(cache) {
    state.offline = true;
    state.cache = cache;
    state.syncAt = cache.savedAt || '';
    state.app = {
      familyName: cache.app.familyName || '',
      state: cache.app.state || '',
      stateName: cache.app.stateName || '',
      calendarToken: '',
      members: cache.app.members || [],
      version: ''
    };
    state.members = state.app.members || [];
    state.screen = 'app';
    state.ready = false;
    state.loading = false;
    state.loadSeq++;
    state.upcomingSeq++;
    state.wall.seq++;
    state.eventsBase = [];
    state.events = [];
    state.syncVersion = 0;
    state.eventOutbox = readEventOutbox();
    state.eventsByDate = {};
    state.holidaysByDate = {};
    state.holidayCache = {};
    state.holidayError = '';
    state.holidayStale = false;
    state.eventsError = '';
    state.upcoming = [];
    state.upcomingLoaded = false;
    state.upcomingError = '';
    state.pickerOpen = false;
    state.activeModal = null;
    state.editingEventId = null;
    state.editingEventIsSeries = false;
    state.settingsUi = null;
    state.formEvents = null;
    state.formEventsRange = null;
    state.section = readSection();
    state.hubRendered = false;
    state.wall.family = null;
    els.modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
    var today = todayDate();
    state.viewYear = today.getFullYear();
    state.viewMonth = today.getMonth();
    state.selectedDate = todayIso();
    state.currentToday = todayIso();
    state.gridDays = buildMonthGrid(state.viewYear, state.viewMonth);
    applyCachedUpcoming(cache);
    var currentKey = isoDayKey(state.viewYear, state.viewMonth);
    if (!cache.months[currentKey]) {
      var bestKey = '';
      var bestSaved = '';
      for (var key in cache.months) {
        if (!Object.prototype.hasOwnProperty.call(cache.months, key)) {
          continue;
        }
        var saved = cache.months[key].savedAt || '';
        if (saved > bestSaved) {
          bestSaved = saved;
          bestKey = key;
        }
      }
      if (bestKey) {
        currentKey = bestKey;
      }
    }
    state.ready = true;
    if (currentKey && cache.months[currentKey]) {
      applyCachedMonth(currentKey);
    }
    state.wallMode = storageGet(WALL_KEY) === '1';
    if (state.wallMode) {
      loadWallData();
    }
    render();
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
      '<p class="splash-text">Euer Familienmanager wird geladen …</p>' +
      '<div class="splash-dots" aria-hidden="true"><span></span><span></span><span></span></div></div>';
  }

  function renderAuthPage(cardHtml, headline) {
    return '<div class="auth-page">' +
      '<section class="auth-hero" aria-label="Über Kleeblatt">' +
        '<div class="auth-brand"><img src="/icons/icon-192.png" alt=""><span class="auth-brand-name">Kleeblatt</span></div>' +
        '<div class="auth-hero-body">' +
          '<div class="auth-hero-kicker">Euer eigener Familienmanager</div>' +
          '<h1 class="auth-hero-title">' + headline + '</h1>' +
          '<p class="auth-hero-text">Termine, Einkaufslisten, Aufgaben, Rezepte, Vorrat und Kontakte an einem Ort – auf dem Küchentablet, auf jedem Handy und auf Wunsch als App.</p>' +
          '<ul class="auth-features">' +
            '<li>' + icon('check') + 'Kalender mit Ferien und Feiertagen für euer Bundesland</li>' +
            '<li>' + icon('check') + 'Einkauf, Aufgaben, Küche, Abholplan und Erinnerungen</li>' +
            '<li>' + icon('check') + 'Eure Daten bleiben auf eurem eigenen Gerät</li>' +
          '</ul>' +
        '</div>' +
        '<div class="auth-hero-foot">Für zu Hause gemacht · Kleeblatt Familienmanager</div>' +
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
    return renderAuthPage(card, 'Mehr als ein Familienkalender.');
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
      clearOfflineCache();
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
    var viewYear = state.viewYear;
    var viewMonth = state.viewMonth;
    var grid = buildMonthGrid(viewYear, viewMonth);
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
        state.eventsBase = evResult.events;
        state.events = overlayPendingEvents(state.eventsBase);
        state.eventsError = '';
        state.offline = false;
        state.syncAt = nowIso();
        state.currentToday = todayIso();
      } else {
        var networkFailure = !!(evResult.error && evResult.error.network);
        if (networkFailure && state.screen === 'app') {
          state.offline = true;
        } else if (state.screen === 'app') {
          state.offline = false;
        }
        if (!isSilent) {
          state.eventsError = (evResult.error && evResult.error.message) || 'Termine konnten nicht geladen werden.';
        }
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
          failedHolidayMessage = (hr.error && hr.error.message) || 'Feiertage und Ferien konnten nicht geladen werden.';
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
      if (state.screen === 'app') {
        state.loading = false;
        state.ready = true;
        rebuildDerived();
        if (evResult.ok && state.app && !state.offline) {
          updateCacheFromMonth(viewYear, viewMonth, state.events, state.holidayCache);
        }
        renderApp();
        if (state.syncVersion === 0 && !state.offline) {
          pollSync();
        }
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
      var baseList = (data.events || []).filter(function (ev) {
        return ev.endDate >= today;
      });
      var list = overlayPendingEvents(baseList);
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
      if (state.screen === 'app' && state.app && !state.offline) {
        updateCacheFromUpcoming(state.upcoming);
      }
      if (state.screen === 'app' && state.ready) {
        renderApp();
      }
    }, function (err) {
      if (seq !== state.upcomingSeq) {
        return;
      }
      state.upcomingLoaded = true;
      if (err && err.network && state.screen === 'app') {
        state.offline = true;
      }
      if (!silent || !state.upcoming.length) {
        state.upcomingError = (err && err.message) || 'Demnächst konnte nicht geladen werden.';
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
    if (state.section !== 'calendar' && window.KleeblattHub) {
      window.KleeblattHub.refresh();
    }
    loadMonth({ silent: true });
    loadUpcoming(true);
  }

  function refreshActiveView() {
    if (state.screen !== 'app') {
      return;
    }
    if (state.wallMode) {
      loadWallData();
      return;
    }
    if (state.section !== 'calendar' && window.KleeblattHub) {
      window.KleeblattHub.refresh();
      return;
    }
    refreshCurrent();
  }

  function startAutoRefresh() {
    if (refreshTimer) {
      return;
    }
    refreshTimer = setInterval(function () {
      if (state.screen === 'app' && state.ready && !state.activeModal && document.visibilityState !== 'hidden') {
        refreshActiveView();
      }
    }, 60000);
  }

  function setLiveIndicator(online) {
    state.liveState = online ? 'online' : 'offline';
    var el = byId('live-status');
    if (!el) {
      return;
    }
    el.className = 'live-status is-' + state.liveState;
    el.innerHTML = '<span class="live-dot"></span>' + (online ? 'Live' : 'Offline');
    el.setAttribute('title', online ? 'Verbunden – Änderungen erscheinen automatisch auf allen Geräten.' : 'Keine Verbindung zum Server.');
  }

  function pollSync() {
    if (state.screen !== 'app' || !state.ready || document.visibilityState === 'hidden') {
      return;
    }
    var wasOffline = state.offline;
    api('GET', '/api/sync').then(function (data) {
      setLiveIndicator(true);
      if (wasOffline) {
        state.offline = false;
        state.syncVersion = data && data.version !== undefined ? data.version : 0;
        if (state.section !== 'calendar' && window.KleeblattHub && window.KleeblattHub.reconnect) {
          window.KleeblattHub.reconnect();
        } else if (state.wallMode) {
          loadWallData();
        } else {
          refreshCurrent();
        }
        flushEventOutbox();
        return;
      }
      if (!data || data.version === undefined) {
        return;
      }
      if (state.syncVersion === 0) {
        state.syncVersion = data.version;
        flushEventOutbox();
        return;
      }
      if (data.version === state.syncVersion) {
        flushEventOutbox();
        return;
      }
      if (state.loading || state.activeModal) {
        return;
      }
      if (state.section !== 'calendar' && window.KleeblattHub && window.KleeblattHub.isEditing && window.KleeblattHub.isEditing()) {
        return;
      }
      if (state.section !== 'calendar' && window.KleeblattHub && window.KleeblattHub.isOffline && window.KleeblattHub.isOffline()) {
        state.syncVersion = data.version;
        window.KleeblattHub.reconnect();
        flushEventOutbox();
        return;
      }
      if (state.outboxFlushing || state.eventOutbox.length) {
        flushEventOutbox();
        return;
      }
      state.syncVersion = data.version;
      refreshActiveView();
    }, function (err) {
      if (err && err.network) {
        setLiveIndicator(false);
      }
    });
  }

  function startLiveSync() {
    if (state.syncTimer) {
      return;
    }
    state.syncTimer = setInterval(pollSync, 5000);
  }

  /* ------------------------------------------------------------------ */
  /* App-Ansicht rendern                                                 */
  /* ------------------------------------------------------------------ */

  function renderApp() {
    if (!els.app || state.screen !== 'app' || !state.ready || !state.app) {
      return;
    }
    if (state.wallMode) {
      els.app.innerHTML = renderWall();
      return;
    }
    if (state.section !== 'calendar' && window.KleeblattHub) {
      if (state.hubRendered && byId('hub-root')) {
        return;
      }
      els.app.innerHTML = '<div class="app-shell hub-shell">' + renderTopbar() + renderSectionNav() + '<div id="hub-root" class="hub-root"></div></div>';
      state.hubRendered = true;
      window.KleeblattHub.mount(state.section);
      return;
    }
    state.hubRendered = false;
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
      renderSectionNav() +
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
      (state.offline ? '' : '<button type="button" class="fab" data-action="new-event" aria-label="Neuen Termin eintragen" title="Neuer Termin">' + icon('plus') + '</button>') +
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
          '<div class="brand-sub">Familienmanager · ' + esc(app.stateName) + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="top-center">' +
        (state.section === 'calendar' ? '<div class="month-controls">' +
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
        '</div>' : '') +
      '</div>' +
      '<div class="top-actions">' +
        '<span id="live-status" class="live-status is-' + (state.offline ? 'offline' : 'online') + '" title="' + (state.offline ? 'Keine Verbindung zum Server.' : 'Verbunden – Änderungen erscheinen automatisch auf allen Geräten.') + '"><span class="live-dot"></span>' + (state.offline ? 'Offline' : 'Live') + '</span>' +
        renderAvatarStack(state.members, 4) +
        '<button type="button" class="icon-btn wall-btn" data-action="enter-wall" aria-label="Wandmodus" title="Wandmodus für die Küchenwand">' + icon('screen') + '</button>' +
        (fullscreenSupported ? '<button type="button" class="icon-btn fullscreen-btn" data-action="fullscreen" aria-label="' + fullscreenTitle + '" title="' + fullscreenTitle + '">' + icon(fullscreenNow ? 'fullscreen-exit' : 'fullscreen') + '</button>' : '') +
        (state.offline ? '' : '<button type="button" class="icon-btn" data-action="open-settings" aria-label="Einstellungen" title="Einstellungen">' + icon('settings') + '</button>') +
        (state.offline ? '' : '<button type="button" class="btn btn-primary btn-add" data-action="new-event" aria-label="Neuer Termin" title="Neuer Termin">' + icon('plus') + '<span class="btn-add-label">Termin eintragen</span></button>') +
      '</div>' +
    '</header>';
  }

  function renderSectionNav() {
    var html = '<nav class="section-nav" aria-label="Bereiche">';
    for (var i = 0; i < SECTIONS.length; i++) {
      var active = SECTIONS[i][0] === state.section;
      html += '<button type="button" class="section-tab' + (active ? ' is-active' : '') + '"' +
        (active ? ' aria-current="page"' : '') +
        ' data-action="switch-section" data-section="' + SECTIONS[i][0] + '">' + icon(SECTIONS[i][2]) + '<span>' + SECTIONS[i][1] + '</span></button>';
    }
    return html + '</nav>';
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
    var noticeHtml = '';
    if (state.syncNotice) {
      noticeHtml = '<div class="holiday-warning sync-notice" role="status"><span>' + esc(state.syncNotice) + '</span>' +
        '<button type="button" data-action="dismiss-notice">Schließen</button></div>';
    }
    var offlineHtml = '';
    if (state.offline) {
      var stand = state.syncAt ? formatLocalDateTime(state.syncAt) : '';
      offlineHtml = '<div class="offline-banner" role="status">' + icon('info') +
        '<span><strong>Offline:</strong> Du siehst den gespeicherten Stand' + (stand ? ' vom ' + esc(stand) : '') + '. Neue Termine sind erst wieder mit Verbindung möglich.</span></div>';
    }
    if (state.eventsError) {
      return noticeHtml + offlineHtml + '<div class="holiday-warning" role="status"><span>' + esc(state.eventsError) + '</span>' +
        '<button type="button" data-action="retry-load">Erneut versuchen</button></div>';
    }
    if (state.holidayError) {
      return noticeHtml + offlineHtml + '<div class="holiday-warning" role="status"><span>' + esc(state.holidayError) + '</span>' +
        '<button type="button" data-action="retry-holidays">Erneut versuchen</button></div>';
    }
    if (state.holidayStale) {
      return noticeHtml + offlineHtml + '<div class="holiday-warning" role="status"><span>Ferien und Feiertage sind möglicherweise nicht ganz aktuell (gespeicherter Stand).</span>' +
        '<button type="button" data-action="retry-holidays">Aktualisieren</button></div>';
    }
    return noticeHtml + offlineHtml;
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
        if (ev.readOnly) {
          meta += '<span>' + icon('link') + esc(ev.source || 'extern') + '</span>';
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
      (state.offline ? '' : '<button type="button" class="btn btn-cream" data-action="new-event" data-date="' + iso + '">' + icon('plus') + 'Termin hinzufügen</button>') +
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
  /* Wandmodus (Küchenwand), Tageswechsel und Offline-Stand              */
  /* ------------------------------------------------------------------ */

  function isNightTime(date) {
    var hour = date.getHours();
    return hour >= WALL_NIGHT_START || hour < WALL_NIGHT_END;
  }

  function formatWallDay(iso) {
    var d = parseIso(iso);
    return WEEKDAYS[(d.getDay() + 6) % 7] + ', ' + d.getDate() + '. ' + MONTHS[d.getMonth()];
  }

  function holidayNamesForDate(iso, sourceCache) {
    var result = { 'public': [], school: [] };
    if (!iso || !state.app) {
      return result;
    }
    var year = parseIso(iso).getFullYear();
    var data = sourceCache[year] || sourceCache[String(year)];
    if (!data || data.state !== state.app.state) {
      return result;
    }
    var kinds = ['public', 'school'];
    for (var k = 0; k < kinds.length; k++) {
      var list = data[kinds[k]] || [];
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (item && item.startDate <= iso && item.endDate >= iso) {
          if (result[kinds[k]].indexOf(item.name) === -1) {
            result[kinds[k]].push(item.name);
          }
        }
      }
    }
    return result;
  }

  function applyOfflineWall() {
    var cache = state.cache;
    var today = todayDate();
    var todayKey = isoDate(today);
    var tomorrowDate = addDays(today, 1);
    var tomorrowKey = isoDate(tomorrowDate);
    state.wall.date = todayKey;
    state.wall.tomorrow = tomorrowKey;
    state.wall.loaded = true;
    state.wall.error = '';
    state.wall.offlineMissing = false;
    state.wall.updatedAt = (cache && cache.wall && cache.wall.savedAt) || state.syncAt || '';
    var holidays = (cache && cache.holidays) ? cache.holidays : {};
    var years = [today.getFullYear()];
    if (tomorrowDate.getFullYear() !== today.getFullYear()) {
      years.push(tomorrowDate.getFullYear());
    }
    for (var i = 0; i < years.length; i++) {
      var data = holidays[years[i]] || holidays[String(years[i])];
      if (data && state.app && data.state === state.app.state) {
        state.holidayCache[years[i]] = data;
      }
    }
    if (cache && cache.wall && cache.wall.date === todayKey) {
      state.wall.events = cache.wall.events || [];
      state.wall.family = cache.wall.family || null;
    } else {
      state.wall.events = [];
      state.wall.family = null;
      state.wall.offlineMissing = true;
    }
    state.wall.holidays = {
      today: holidayNamesForDate(todayKey, state.holidayCache),
      tomorrow: holidayNamesForDate(tomorrowKey, state.holidayCache)
    };
  }

  function loadWallData() {
    if (!state.app || state.screen !== 'app') {
      return;
    }
    if (state.offline) {
      applyOfflineWall();
      if (state.wallMode) {
        renderApp();
      }
      return;
    }
    var today = todayDate();
    var todayKey = isoDate(today);
    var tomorrowDate = addDays(today, 1);
    var tomorrowKey = isoDate(tomorrowDate);
    var years = [today.getFullYear()];
    if (tomorrowDate.getFullYear() !== today.getFullYear()) {
      years.push(tomorrowDate.getFullYear());
    }
    var seq = ++state.wall.seq;
    var eventsReq = api('GET', '/api/events?start=' + todayKey + '&end=' + tomorrowKey).then(function (data) {
      return { ok: true, events: data.events || [] };
    }, function (err) {
      return { ok: false, error: err };
    });
    var holReqs = years.map(function (year) {
      var cached = state.holidayCache[year];
      if (cached && cached.state === state.app.state) {
        return Promise.resolve({ ok: true, year: year, data: cached });
      }
      return api('GET', '/api/holidays?year=' + year).then(function (data) {
        return { ok: true, year: year, data: data };
      }, function (err) {
        return { ok: false, year: year, error: err };
      });
    });
    var familyReq = api('GET', '/api/today?date=' + todayKey).then(function (data) {
      return { ok: true, data: data };
    }, function () {
      return { ok: false, data: null };
    });
    Promise.all([eventsReq, Promise.all(holReqs), familyReq]).then(function (results) {
      if (seq !== state.wall.seq) {
        return;
      }
      if (state.screen !== 'app' || !state.app) {
        return;
      }
      var evResult = results[0];
      var holResults = results[1];
      state.wall.family = results[2] && results[2].ok ? results[2].data : null;
      for (var h = 0; h < holResults.length; h++) {
        if (holResults[h].ok && holResults[h].data && holResults[h].data.state === state.app.state) {
          state.holidayCache[holResults[h].year] = holResults[h].data;
        }
      }
      if (!evResult.ok) {
        if (evResult.error && evResult.error.network) {
          state.offline = true;
          applyOfflineWall();
        } else {
          state.wall.loaded = true;
          state.wall.date = todayKey;
          state.wall.tomorrow = tomorrowKey;
          state.wall.error = (evResult.error && evResult.error.message) || 'Termine konnten nicht geladen werden.';
        }
        if (state.wallMode) {
          renderApp();
        }
        return;
      }
      state.offline = false;
      state.syncAt = nowIso();
      var list = evResult.events || [];
      var events = [];
      for (var i = 0; i < list.length; i++) {
        var ev = list[i];
        if (ev.startDate <= tomorrowKey && ev.endDate >= todayKey) {
          events.push(ev);
        }
      }
      state.wall.date = todayKey;
      state.wall.tomorrow = tomorrowKey;
      state.wall.events = events;
      state.wall.loaded = true;
      state.wall.error = '';
      state.wall.offlineMissing = false;
      state.wall.updatedAt = nowIso();
      state.wall.holidays = {
        today: holidayNamesForDate(todayKey, state.holidayCache),
        tomorrow: holidayNamesForDate(tomorrowKey, state.holidayCache)
      };
      updateCacheFromWall(todayKey, tomorrowKey, events, years, state.holidayCache, state.wall.family);
      if (state.wallMode) {
        renderApp();
      }
    });
  }

  function renderWallDay(iso, label, hol, events) {
    var chips = '';
    var kinds = ['public', 'school'];
    for (var k = 0; k < kinds.length; k++) {
      var list = (hol && hol[kinds[k]]) || [];
      for (var c = 0; c < list.length; c++) {
        chips += '<span class="holiday-chip ' + (kinds[k] === 'public' ? 'holiday-public' : 'holiday-school') + '">' + esc(list[c]) + '</span>';
      }
    }
    var dayEvents = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.startDate <= iso && ev.endDate >= iso) {
        dayEvents.push(ev);
      }
    }
    dayEvents.sort(compareEventsForDay);
    var body = '';
    if (!dayEvents.length) {
      body = '<div class="wall-empty">Keine Termine</div>';
    } else {
      body = '<div class="wall-event-list">';
      for (var e = 0; e < dayEvents.length; e++) {
        var item = dayEvents[e];
        body += '<div class="wall-event ' + eventColorClass(item) + '">' +
          '<span class="wall-event-bar"></span>' +
          '<span class="wall-event-body">' +
            '<span class="wall-event-title">' + esc(item.title) + '</span>' +
            '<span class="wall-event-meta">' + esc(formatEventTimeMeta(item)) + (item.location ? ' · ' + esc(item.location) : '') + (item.readOnly ? ' · extern' : '') + '</span>' +
          '</span>' +
          renderAvatars(item.memberIds, 3, 'wall-event-avatars', 'avatar-sm') +
        '</div>';
      }
      body += '</div>';
    }
    return '<section class="wall-day" aria-label="' + esc(label) + '">' +
      '<div class="wall-day-head">' +
        '<div class="wall-day-label">' + esc(label) + '</div>' +
        '<div class="wall-day-date">' + esc(formatWallDay(iso)) + '</div>' +
      '</div>' +
      (chips ? '<div class="holiday-chips wall-holidays">' + chips + '</div>' : '') +
      body +
    '</section>';
  }

  function renderWallFamily(family) {
    if (!family) {
      return '';
    }
    var tasksHtml = '';
    var tasks = (family.tasks || []).concat(family.trash || []);
    for (var i = 0; i < tasks.length && i < 5; i++) {
      var task = tasks[i];
      var when = 'heute';
      if (task.dueDate < family.date) {
        when = 'überfällig';
      } else if (task.dueDate > family.date) {
        when = task.dueDate === isoDate(addDays(parseIso(family.date), 1)) ? 'morgen' : formatDateShort(task.dueDate);
      }
      tasksHtml += '<div class="wall-fam-row"><span class="wall-fam-main">' + esc(task.title) + '</span><span class="wall-fam-meta">' + esc(when) + '</span></div>';
    }
    if (tasks.length > 5) {
      tasksHtml += '<div class="wall-fam-more">+' + (tasks.length - 5) + ' weitere</div>';
    }
    var shop = family.shopping || { lists: [], openCount: 0 };
    var shopHtml = '';
    for (var l = 0; l < shop.lists.length && l < 3; l++) {
      var list = shop.lists[l];
      if (!list.openCount) {
        continue;
      }
      var names = [];
      for (var n = 0; n < list.items.length && n < 4; n++) {
        names.push((list.items[n].urgent ? '!' : '') + list.items[n].name);
      }
      shopHtml += '<div class="wall-fam-row"><span class="wall-fam-main">' + esc(list.name) + ' <span class="wall-fam-meta">' + list.openCount + ' offen</span></span><span class="wall-fam-meta">' + esc(names.join(', ')) + (list.openCount > names.length ? ' …' : '') + '</span></div>';
    }
    var pickupHtml = '';
    var pickups = family.pickups || [];
    for (var p = 0; p < pickups.length && p < 4; p++) {
      pickupHtml += '<div class="wall-fam-row"><span class="wall-fam-main">' + (pickups[p].time ? esc(pickups[p].time) + ' · ' : '') + esc(pickups[p].person) + '</span><span class="wall-fam-meta">' + esc(pickups[p].child ? pickups[p].child + ' abholen' : '') + (pickups[p].note ? ' · ' + esc(pickups[p].note) : '') + '</span></div>';
    }
    var notes = family.notes || [];
    var notesHtml = '';
    for (var n = 0; n < notes.length && n < 6; n++) {
      var note = notes[n];
      var noteMeta = [];
      if (note.authorName) { noteMeta.push('von ' + note.authorName); }
      if (note.targetName) { noteMeta.push('für ' + note.targetName); }
      notesHtml += '<div class="wall-fam-row"><span class="wall-fam-main">' + esc(note.text) + '</span><span class="wall-fam-meta">' + esc(noteMeta.join(' · ')) + '</span></div>';
    }
    if (notes.length > 6) {
      notesHtml += '<div class="wall-fam-more">+' + (notes.length - 6) + ' weitere</div>';
    }
    var notesBlock = notes.length
      ? '<div class="wall-family wall-family-notes"><section class="wall-fam-col wall-notes"><div class="wall-fam-title">Pinnwand</div>' + notesHtml + '</section></div>'
      : '';
    return '<div class="wall-family">' +
      '<section class="wall-fam-col"><div class="wall-fam-title">Aufgaben &amp; Müll</div>' + (tasksHtml || '<div class="wall-fam-empty">Alles erledigt</div>') + '</section>' +
      '<section class="wall-fam-col"><div class="wall-fam-title">Einkauf</div>' + (shopHtml || '<div class="wall-fam-empty">Nichts offen</div>') + '</section>' +
      '<section class="wall-fam-col"><div class="wall-fam-title">Abholung</div>' + (pickupHtml || '<div class="wall-fam-empty">Heute nichts geplant</div>') + '</section>' +
    '</div>' + notesBlock;
  }

  function renderWall() {
    var now = new Date();
    var todayDateOnly = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var todayKey = isoDate(todayDateOnly);
    var tomorrowKey = isoDate(addDays(todayDateOnly, 1));
    var night = isNightTime(now);
    var clock = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    var loaded = state.wall.loaded && state.wall.date === todayKey;
    var hol = state.wall.holidays || {};
    if (loaded && (!hol.today || !hol.tomorrow)) {
      hol = {
        today: holidayNamesForDate(todayKey, state.holidayCache),
        tomorrow: holidayNamesForDate(tomorrowKey, state.holidayCache)
      };
    }
    var content = '';
    if (!loaded) {
      if (state.wall.error) {
        content = '<div class="wall-message">' + esc(state.wall.error) +
          '<div><button type="button" class="btn btn-outline btn-sm wall-retry" data-action="wall-retry">' + icon('refresh') + 'Erneut versuchen</button></div></div>';
      } else {
        content = '<div class="wall-message">Termine werden geladen …</div>';
      }
    } else if (state.offline && state.wall.offlineMissing) {
      content = '<div class="wall-message">Offline: Für heute liegt noch kein gespeicherter Stand vor.</div>';
    } else {
      content = '<div class="wall-days">' +
        renderWallDay(todayKey, 'Heute', hol.today, state.wall.events) +
        renderWallDay(tomorrowKey, 'Morgen', hol.tomorrow, state.wall.events) +
      '</div>' + renderWallFamily(state.wall.family);
    }
    var foot = '';
    if (state.offline) {
      foot = 'Offline' + (state.syncAt ? ' · Stand ' + formatLocalDateTime(state.syncAt) : '');
    } else if (state.wall.updatedAt) {
      foot = 'Aktualisiert ' + formatLocalDateTime(state.wall.updatedAt);
    }
    return '<div class="wall-screen' + (night ? ' is-night' : '') + '">' +
      '<div class="wall-top">' +
        '<div class="wall-brand">' +
          '<img src="/icons/icon-192.png" alt="" width="40" height="40">' +
          '<span>' + esc(state.app.familyName) + '</span>' +
        '</div>' +
        '<button type="button" class="wall-exit" data-action="exit-wall">' + icon('calendar') + 'Zum Kalender</button>' +
      '</div>' +
      '<div class="wall-main">' +
        '<div class="wall-clock-block">' +
          '<div class="wall-clock" id="wall-clock">' + clock + '</div>' +
          '<div class="wall-today">' + esc(formatWallDay(todayKey) + ' ' + parseIso(todayKey).getFullYear()) + '</div>' +
        '</div>' +
        content +
      '</div>' +
      '<div class="wall-foot">' + esc(foot) + '</div>' +
    '</div>';
  }

  function enterWallMode(skipFullscreen) {
    if (state.screen !== 'app' || !state.ready) {
      return;
    }
    if (state.activeModal) {
      closeModal();
    }
    if (window.KleeblattHub && window.KleeblattHub.leave) {
      window.KleeblattHub.leave();
    }
    state.pickerOpen = false;
    state.wallMode = true;
    state.hubRendered = false;
    storageSet(WALL_KEY, '1');
    renderApp();
    loadWallData();
    if (!skipFullscreen && !isStandaloneMode() && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      enterFullscreenQuietly();
    }
  }

  function exitWallMode() {
    state.wallMode = false;
    storageRemove(WALL_KEY);
    exitFullscreenQuietly();
    renderApp();
    if (state.section === 'calendar') {
      refreshActiveView();
    }
  }

  function handleDayChange(newToday) {
    var oldToday = state.currentToday;
    state.currentToday = newToday;
    if (state.wallMode) {
      if (state.offline) {
        applyOfflineWall();
      } else {
        loadWallData();
      }
      renderApp();
      return;
    }
    if (state.section !== 'calendar' && window.KleeblattHub) {
      if (!state.activeModal && !state.offline) {
        window.KleeblattHub.refresh();
      }
      return;
    }
    if (state.activeModal) {
      if (!state.offline) {
        refreshCurrent();
      }
      return;
    }
    if (state.offline) {
      var day = parseIso(newToday);
      var key = isoDayKey(day.getFullYear(), day.getMonth());
      if (state.cache && state.cache.months && state.cache.months[key]) {
        applyCachedMonth(key);
      }
      state.selectedDate = newToday;
      rebuildDerived();
      renderApp();
      return;
    }
    if (oldToday && state.selectedDate === oldToday) {
      var target = parseIso(newToday);
      goToMonth(target.getFullYear(), target.getMonth(), newToday);
    } else {
      refreshCurrent();
    }
  }

  function wallTick() {
    if (state.screen !== 'app' || !state.ready) {
      return;
    }
    var today = todayIso();
    if (state.currentToday && state.currentToday !== today) {
      handleDayChange(today);
    } else if (!state.currentToday) {
      state.currentToday = today;
    }
    if (state.wallMode) {
      var now = new Date();
      var clock = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
      var clockEl = byId('wall-clock');
      if (clockEl && clockEl.textContent !== clock) {
        clockEl.textContent = clock;
      }
      var screenEl = document.querySelector('.wall-screen');
      if (screenEl) {
        var night = isNightTime(now);
        if (night && !screenEl.classList.contains('is-night')) {
          screenEl.classList.add('is-night');
        } else if (!night && screenEl.classList.contains('is-night')) {
          screenEl.classList.remove('is-night');
        }
      }
    }
  }

  function startWallClock() {
    if (wallTimer) {
      return;
    }
    wallTimer = setInterval(wallTick, 10000);
  }

  /* ------------------------------------------------------------------ */
  /* Monatsnavigation und Tagesauswahl                                   */
  /* ------------------------------------------------------------------ */

  function goToMonth(year, month, selectedIso) {
    while (month < 0) { month += 12; year -= 1; }
    while (month > 11) { month -= 12; year += 1; }
    if (state.offline) {
      state.pickerOpen = false;
      var offlineKey = isoDayKey(year, month);
      if (state.cache && state.cache.months && state.cache.months[offlineKey]) {
        applyCachedMonth(offlineKey);
        if (selectedIso) {
          var gridStart = isoDate(state.gridDays[0]);
          var gridEnd = isoDate(state.gridDays[state.gridDays.length - 1]);
          if (selectedIso >= gridStart && selectedIso <= gridEnd) {
            state.selectedDate = selectedIso;
          }
        }
        rebuildDerived();
        renderApp();
      } else {
        toast('Dieser Monat ist offline nicht gespeichert.');
        renderApp();
      }
      return;
    }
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

  function openEventModal(ev, presetDate, options) {
    options = options || {};
    var readOnly = !!options.readOnly;
    var externalEvent = !!(ev && ev.readOnly);
    var isCopy = !!options.copy && !!ev;
    var isEdit = !!ev && !isCopy;
    state.editingEventIsSeries = !!(isEdit && ev.recurrence);
    if (state.pickerOpen) {
      state.pickerOpen = false;
      renderApp();
    }
    var recent = getRecent();
    var defaultPair = recent.times.length ? recent.times[0] : null;
    var seriesDates = isEdit && ev.recurrence && ev.seriesStartDate;
    var startDate = ev ? (seriesDates ? ev.seriesStartDate : ev.startDate) : (presetDate || state.selectedDate || todayIso());
    var endDate = ev ? (seriesDates ? (ev.seriesEndDate || ev.seriesStartDate) : ev.endDate) : startDate;
    var isTimed = ev ? !ev.allDay : false;
    var startTimeVal = ev && ev.startTime ? ev.startTime : (defaultPair ? defaultPair.start : '09:00');
    var endTimeVal = ev && ev.endTime ? ev.endTime : (defaultPair ? defaultPair.end : '10:00');
    var title = ev ? ev.title : '';
    var location = ev ? ev.location : '';
    var description = ev ? ev.description : '';
    var reminderMinutes = ev && ev.reminderMinutes !== null && ev.reminderMinutes !== undefined ? ev.reminderMinutes : null;
    var recurrence = ev ? (ev.recurrence || '') : '';
    var recurrenceUntil = ev ? (ev.recurrenceUntil || '') : '';
    var dis = readOnly ? ' disabled' : '';

    var selectedMemberIds = [];
    if (ev && ev.memberIds) {
      selectedMemberIds = ev.memberIds.slice(0);
    } else {
      for (var r = 0; r < recent.members.length; r++) {
        if (findMember(recent.members[r])) {
          selectedMemberIds.push(recent.members[r]);
        }
      }
    }

    var memberChips = '';
    if (!state.members.length) {
      memberChips = '<span class="field-hint">Noch keine Personen angelegt. Du kannst sie in den Einstellungen hinzufügen.</span>';
    } else {
      for (var i = 0; i < state.members.length; i++) {
        var member = state.members[i];
        var selected = selectedMemberIds.indexOf(member.id) !== -1;
        memberChips += '<button type="button" class="member-chip c-' + esc(member.color) + (selected ? ' is-selected' : '') + '" data-action="toggle-member" data-member-id="' + member.id + '" aria-pressed="' + (selected ? 'true' : 'false') + '"' + dis + '>' +
          '<span class="dot"></span>' + esc(member.name) + icon('check', 'chip-check') + '</button>';
      }
    }

    var recentTimesHtml = '';
    if (!readOnly && recent.times.length) {
      recentTimesHtml = '<div class="time-suggestions" id="event-time-suggestions"' + (isTimed ? '' : ' hidden') + '>' +
        '<span class="time-suggestions-label">Zuletzt genutzt:</span>';
      for (var t = 0; t < recent.times.length; t++) {
        recentTimesHtml += '<button type="button" class="time-chip" data-action="apply-time-pair" data-start="' + esc(recent.times[t].start) + '" data-end="' + esc(recent.times[t].end) + '">' + esc(recent.times[t].start) + '–' + esc(recent.times[t].end) + '</button>';
      }
      recentTimesHtml += '</div>';
    }

    var kickerText = readOnly ? 'Termin ansehen' : (isCopy ? 'Kopie' : (isEdit ? 'Termin bearbeiten' : 'Neuer Termin'));
    var headingText = readOnly ? 'Termindetails' : (isCopy ? 'Termin kopieren' : (isEdit ? 'Was ändert sich?' : 'Was steht an?'));

    var html = '<div class="modal-backdrop">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<div class="modal-inner">' +
          '<div class="modal-head">' +
            '<div>' +
              '<div class="modal-kicker">' + kickerText + '</div>' +
              '<h2 class="modal-title" id="modal-title">' + headingText + '</h2>' +
            '</div>' +
            '<button type="button" class="modal-close" data-action="close-modal" aria-label="Schließen">' + icon('x') + '</button>' +
          '</div>' +
          '<form id="event-form" novalidate' + (readOnly ? ' data-readonly="1"' : '') + '>' +
            '<div class="form-error" id="event-form-error" role="alert"></div>' +
            (readOnly ? '<div class="info-box offline-note">' + icon('info') + '<span>' + (externalEvent ? 'Dieser Termin stammt aus einem externen Kalender und ist nur lesbar.' : 'Offline: Du kannst den Termin gerade nur ansehen. Änderungen sind wieder mit Verbindung möglich.') + '</span></div>' : '') +
            (!readOnly && state.offline ? '<div class="info-box offline-note">' + icon('info') + '<span>Offline: Deine Änderung wird auf diesem Gerät gespeichert und automatisch übertragen, sobald die Verbindung wieder da ist.</span></div>' : '') +
            '<div class="field">' +
              '<label class="field-label" for="event-title">Titel</label>' +
              '<input class="input input-title" id="event-title" type="text" maxlength="120" placeholder="z. B. Zahnarzt, Fußball, Omas Geburtstag" autocomplete="off" value="' + esc(title) + '"' + dis + '>' +
            '</div>' +
            '<div class="field">' +
              '<span class="field-label">Wann?</span>' +
              '<div class="segmented" role="group" aria-label="Terminart">' +
                '<button type="button" class="segmented-btn' + (!isTimed ? ' is-active' : '') + '" data-action="set-event-type" data-type="allDay" aria-pressed="' + (!isTimed ? 'true' : 'false') + '"' + dis + '>' + icon('calendar') + 'Ganztägig</button>' +
                '<button type="button" class="segmented-btn' + (isTimed ? ' is-active' : '') + '" data-action="set-event-type" data-type="timed" aria-pressed="' + (isTimed ? 'true' : 'false') + '"' + dis + '>' + icon('clock') + 'Mit Uhrzeit</button>' +
              '</div>' +
              '<div class="form-row">' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-start-date">Beginn</label>' +
                  '<div class="datetime-flex">' +
                    '<div class="datetime-date"><input class="input" id="event-start-date" type="date" value="' + esc(startDate) + '" aria-label="Beginn-Datum"' + dis + '></div>' +
                    '<div class="datetime-time time-field"' + (!isTimed ? ' hidden' : '') + '><input class="input" id="event-start-time" type="time" value="' + esc(startTimeVal) + '" aria-label="Beginn-Uhrzeit"' + dis + '></div>' +
                  '</div>' +
                '</div>' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-end-date">Ende</label>' +
                  '<div class="datetime-flex">' +
                    '<div class="datetime-date"><input class="input" id="event-end-date" type="date" value="' + esc(endDate) + '" aria-label="Ende-Datum"' + dis + '></div>' +
                    '<div class="datetime-time time-field"' + (!isTimed ? ' hidden' : '') + '><input class="input" id="event-end-time" type="time" value="' + esc(endTimeVal) + '" aria-label="Ende-Uhrzeit"' + dis + '></div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              recentTimesHtml +
              '<div class="conflict-hint" id="event-conflicts" role="status" hidden></div>' +
              '<div class="field-hint">Bei ganztägigen Terminen ist das Ende der letzte Tag, an dem der Termin gilt.</div>' +
            '</div>' +
            '<div class="field">' +
              '<div class="form-row">' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-reminder">Erinnerung</label>' +
                  '<div class="select-wrap"><select class="select" id="event-reminder"' + dis + '>' + reminderOptionsHtml(isTimed, reminderMinutes) + '</select></div>' +
                '</div>' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-recurrence">Wiederholung</label>' +
                  '<div class="select-wrap"><select class="select" id="event-recurrence"' + dis + '>' + recurrenceOptionsHtml(recurrence) + '</select></div>' +
                '</div>' +
              '</div>' +
              '<div class="form-row" id="event-recurrence-until-wrap"' + (recurrence ? '' : ' hidden') + '>' +
                '<div class="form-col">' +
                  '<label class="field-label field-label-sub" for="event-recurrence-until">Serie endet am <span class="optional">(optional)</span></label>' +
                  '<input class="input" id="event-recurrence-until" type="date" value="' + esc(recurrenceUntil) + '"' + dis + '>' +
                '</div>' +
              '</div>' +
              '<div class="field-hint">Erinnerungen kommen per ntfy (einzurichten unter Familie → Erinnerungen). Wiederkehrende Termine gelten für die ganze Serie.</div>' +
            '</div>' +
            '<div class="field">' +
              '<span class="field-label">Wer ist dabei?</span>' +
              '<div class="chip-list" id="event-members">' + memberChips + '</div>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="event-location">Ort <span class="optional">(optional)</span></label>' +
              '<input class="input" id="event-location" type="text" maxlength="160" placeholder="z. B. Turnhalle, Praxis" autocomplete="off" value="' + esc(location) + '"' + dis + '>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field-label" for="event-description">Notiz <span class="optional">(optional)</span></label>' +
              '<textarea class="textarea" id="event-description" maxlength="2000" placeholder="z. B. Was mitbringen, wer holt ab …"' + dis + '>' + esc(description) + '</textarea>' +
            '</div>' +
            '<div class="modal-actions">' +
              (readOnly
                ? '<span></span><div class="modal-actions-right"><button type="button" class="btn btn-primary" data-action="close-modal">Schließen</button></div>'
                : '<div class="modal-actions-left">' +
                    (isEdit ? '<button type="button" class="btn btn-danger btn-sm" data-action="delete-event" data-id="' + ev.id + '">' + icon('trash') + 'Löschen</button>' : '') +
                    (isEdit ? '<button type="button" class="btn btn-outline btn-sm" data-action="copy-event" data-id="' + ev.id + '">' + icon('copy') + 'Kopieren</button>' : '') +
                  '</div>' +
                  '<div class="modal-actions-right">' +
                    '<button type="button" class="btn btn-ghost" data-action="close-modal">Abbrechen</button>' +
                    '<button type="submit" class="btn btn-primary" id="event-save-btn">' + (isEdit ? 'Änderungen speichern' : 'Termin speichern') + '</button>' +
                  '</div>') +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>' +
    '</div>';

    state.activeModal = 'event';
    state.editingEventId = isEdit && !readOnly ? ev.id : null;
    state.formEvents = null;
    state.formEventsRange = null;
    state.conflictSeq++;
    els.modalRoot.innerHTML = html;
    document.body.classList.add('modal-open');
    if (!readOnly) {
      refreshConflictCheck();
    }
    if (!readOnly && !(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) {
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
    state.editingEventIsSeries = false;
    state.settingsUi = null;
    state.formEvents = null;
    state.formEventsRange = null;
    state.conflictSeq++;
    if (state.screen === 'app' && state.ready) {
      renderApp();
    }
  }

  function setEventFormType(type) {
    var timed = type === 'timed';
    var form = byId('event-form');
    if (!form || form.getAttribute('data-readonly') === '1') {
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
    var suggestions = byId('event-time-suggestions');
    if (suggestions) {
      suggestions.hidden = !timed;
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
    syncReminderOptions(timed);
    refreshConflictCheck();
  }

  function getEventFormInterval() {
    var form = byId('event-form');
    if (!form) {
      return null;
    }
    var activeType = form.querySelector('.segmented-btn.is-active');
    var timed = !!(activeType && activeType.getAttribute('data-type') === 'timed');
    var startDateEl = byId('event-start-date');
    var endDateEl = byId('event-end-date');
    if (!startDateEl || !endDateEl) {
      return null;
    }
    var startDate = startDateEl.value;
    var endDate = endDateEl.value;
    if (!startDate || !endDate || endDate < startDate) {
      return null;
    }
    if (timed) {
      var startTime = byId('event-start-time') ? byId('event-start-time').value : '';
      var endTime = byId('event-end-time') ? byId('event-end-time').value : '';
      if (!startTime || !endTime) {
        return null;
      }
      var start = startDate + 'T' + startTime;
      var end = endDate + 'T' + endTime;
      if (end <= start) {
        return null;
      }
      return { timed: true, start: start, end: end, startDate: startDate, endDate: endDate };
    }
    var dayAfter = isoDate(addDays(parseIso(endDate), 1));
    return { timed: false, start: startDate + 'T00:00', end: dayAfter + 'T00:00', startDate: startDate, endDate: endDate };
  }

  function eventInterval(ev) {
    if (ev.allDay) {
      return {
        start: ev.startDate + 'T00:00',
        end: isoDate(addDays(parseIso(ev.endDate), 1)) + 'T00:00'
      };
    }
    return {
      start: ev.startDate + 'T' + (ev.startTime || '00:00'),
      end: ev.endDate + 'T' + (ev.endTime || '23:59')
    };
  }

  function refreshConflictCheck() {
    var hint = byId('event-conflicts');
    if (!hint) {
      return;
    }
    var interval = getEventFormInterval();
    if (!interval || state.offline) {
      hint.hidden = true;
      hint.innerHTML = '';
      return;
    }
    var range = state.formEventsRange;
    if (range && state.formEvents && range.start <= interval.startDate && range.end >= interval.endDate) {
      showConflictHint(interval);
      return;
    }
    // Für den neuen Zeitraum nicht mit dem alten Hinweis weiterarbeiten.
    hint.hidden = true;
    hint.innerHTML = '';
    state.formEvents = null;
    state.formEventsRange = null;
    var seq = ++state.conflictSeq;
    var fetchStart = isoDate(addDays(parseIso(interval.startDate), -1));
    var fetchEnd = isoDate(addDays(parseIso(interval.endDate), 1));
    api('GET', '/api/events?start=' + fetchStart + '&end=' + fetchEnd).then(function (data) {
      if (seq !== state.conflictSeq || state.activeModal !== 'event') {
        return;
      }
      state.formEvents = data.events || [];
      state.formEventsRange = { start: fetchStart, end: fetchEnd };
      if (!byId('event-conflicts')) {
        return;
      }
      var current = getEventFormInterval();
      if (current) {
        showConflictHint(current);
      }
    }, function () {
      /* Der Hinweis ist nur eine Hilfe; Fehler werden hier nicht angezeigt. */
    });
  }

  function showConflictHint(interval) {
    var hint = byId('event-conflicts');
    if (!hint) {
      return;
    }
    var events = state.formEvents || [];
    var conflicts = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (state.editingEventId && ev.id === state.editingEventId) {
        continue;
      }
      if (interval.timed && ev.allDay) {
        continue;
      }
      if (!interval.timed && !ev.allDay) {
        continue;
      }
      var iv = eventInterval(ev);
      if (interval.start < iv.end && iv.start < interval.end) {
        conflicts.push(ev);
      }
    }
    if (!conflicts.length) {
      hint.hidden = true;
      hint.innerHTML = '';
      return;
    }
    conflicts.sort(compareEventsForDay);
    var parts = [];
    for (var c = 0; c < conflicts.length && c < 4; c++) {
      var item = conflicts[c];
      var when = item.allDay ? 'ganztägig' : (item.startDate === item.endDate ? item.startTime + '–' + item.endTime : formatEventTimeMeta(item));
      parts.push('<strong>' + esc(item.title) + '</strong> (' + esc(when) + ')');
    }
    if (conflicts.length > 4) {
      parts.push('und ' + (conflicts.length - 4) + ' weitere');
    }
    hint.innerHTML = icon('info') + '<span>Überschneidet sich mit: ' + parts.join(' · ') + '. Speichern ist trotzdem möglich.</span>';
    hint.hidden = false;
  }

  function applyTimePair(button) {
    var start = button.getAttribute('data-start');
    var end = button.getAttribute('data-end');
    var startInput = byId('event-start-time');
    var endInput = byId('event-end-time');
    if (startInput && start) {
      startInput.value = start;
    }
    if (endInput && end) {
      endInput.value = end;
    }
    refreshConflictCheck();
  }

  function copyEvent(id) {
    var source = findEventById(id);
    if (!source) {
      toast('Der Termin wurde gerade geändert. Bitte aktualisiere den Kalender.');
      refreshCurrent();
      return;
    }
    openEventModal(source, null, { copy: true });
  }

  function submitEventForm(form) {
    if (form.getAttribute('data-readonly') === '1') {
      return;
    }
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

    var reminderEl = byId('event-reminder');
    var reminderMinutes = reminderEl && reminderEl.value !== '' ? parseInt(reminderEl.value, 10) : null;
    var recurrenceEl = byId('event-recurrence');
    var recurrence = recurrenceEl ? recurrenceEl.value : '';
    var untilEl = byId('event-recurrence-until');
    var recurrenceUntil = recurrence && untilEl ? untilEl.value : '';
    if (recurrence && recurrenceUntil && recurrenceUntil < startDate) {
      showFormError(errorId, 'Das Serienende darf nicht vor dem Beginn liegen.');
      return;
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
      reminderMinutes: reminderMinutes,
      recurrence: recurrence,
      recurrenceUntil: recurrenceUntil || null,
      memberIds: memberIds
    };

    var editingId = state.editingEventId;
    var method = editingId ? 'PUT' : 'POST';
    var url = editingId ? '/api/events/' + editingId : '/api/events';
    if (state.offline || (editingId && editingId < 0)) {
      queueOfflineEvent(editingId, payload, false);
      closeModal();
      if (!state.offline) {
        flushEventOutbox();
      }
      toast(editingId ? 'Gespeichert – Änderung wird übertragen.' : 'Offline gespeichert – Termin wird übertragen, sobald Verbindung da ist.');
      return;
    }
    setBusy(btn, true, 'Speichern …');
    api(method, url, payload).then(function () {
      rememberEventUsage(timed ? startTime : null, timed ? endTime : null, memberIds);
      closeModal();
      toast(editingId ? 'Termin geändert.' : 'Termin gespeichert.');
      refreshCurrent();
    }, function (err) {
      if (err && err.network) {
        state.offline = true;
        queueOfflineEvent(editingId, payload, false);
        closeModal();
        toast('Keine Verbindung – Termin offline gespeichert und wird übertragen.');
        return;
      }
      setBusy(btn, false);
      showFormError(errorId, err.message);
    });
  }

  function deleteCurrentEvent(id, btn) {
    var question = state.editingEventIsSeries ? 'Diese Terminserie wirklich löschen?' : 'Diesen Termin wirklich löschen?';
    if (!window.confirm(question)) {
      return;
    }
    if (state.offline || id < 0) {
      queueOfflineEvent(id, null, true);
      closeModal();
      if (!state.offline) {
        flushEventOutbox();
      }
      toast(id < 0 && !state.offline ? 'Termin entfernt.' : 'Offline gelöscht – wird übertragen, sobald Verbindung da ist.');
      return;
    }
    setBusy(btn, true, 'Löschen …');
    api('DELETE', '/api/events/' + id).then(function () {
      closeModal();
      toast('Termin gelöscht.');
      refreshCurrent();
    }, function (err) {
      if (err && err.network) {
        state.offline = true;
        queueOfflineEvent(id, null, true);
        closeModal();
        toast('Keine Verbindung – Löschung wird übertragen, sobald Verbindung da ist.');
        return;
      }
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
      newColor: nextMemberColor(),
      backups: null,
      backupsLoading: false,
      backupsError: '',
      backupsShared: null,
      subscriptions: null,
      subscriptionsLoading: false,
      subscriptionsError: ''
    };
    state.activeModal = 'settings';
    var tabs = [
      ['family', 'Familie'],
      ['members', 'Personen'],
      ['access', 'Zugang'],
      ['app', 'App & Kalender'],
      ['backup', 'Sicherung']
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
    if (state.settingsUi && state.settingsUi.tab === 'backup') {
      loadBackups();
    }
    if (state.settingsUi && state.settingsUi.tab === 'app') {
      loadSubscriptions();
    }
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
    } else if (state.settingsUi.tab === 'backup') {
      body.innerHTML = renderBackupTab();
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

  var BACKUP_KIND_LABELS = {
    'daily': 'Täglich',
    'weekly': 'Wöchentlich',
    'pre-restore': 'Vor Wiederherstellung'
  };

  function formatBackupSize(bytes) {
    if (typeof bytes !== 'number' || bytes < 0) {
      return '';
    }
    if (bytes < 1024) {
      return bytes + ' B';
    }
    if (bytes < 1024 * 1024) {
      return Math.round(bytes / 1024) + ' KB';
    }
    return (Math.round(bytes / (1024 * 1024) * 10) / 10) + ' MB';
  }

  function renderBackupTab() {
    var ui = state.settingsUi;
    var header = '<h3 class="settings-section-title">Datensicherung</h3>' +
      '<p class="settings-section-desc">Kleeblatt sichert eure Termine jede Nacht automatisch auf dem Tablet. Aufbewahrt werden die letzten 7 Tagesstände und 4 Wochenstände.</p>' +
      '<div class="info-box">' + icon('info') + '<span>Sicherungen enthalten eure Termine, Personen und Einstellungen. Bewahrt sie sicher auf und gebt sie nicht weiter – sie enthalten auch eure Abo-Links.</span></div>';
    var listHtml;
    if (ui.backupsError && ui.backups === null) {
      listHtml = '<p class="field-hint">Sicherungen konnten nicht geladen werden.</p>';
    } else if (ui.backups === null) {
      listHtml = '<p class="field-hint">Sicherungen werden geladen …</p>';
    } else if (!ui.backups.length) {
      listHtml = '<p class="field-hint">Noch keine Sicherung vorhanden. Mit „Jetzt sichern“ legst du die erste an.</p>';
    } else {
      listHtml = '<div class="backup-list">';
      for (var i = 0; i < ui.backups.length; i++) {
        var item = ui.backups[i];
        var label = BACKUP_KIND_LABELS[item.kind] || 'Sicherung';
        var when = formatLocalDateTime(item.createdAt);
        listHtml += '<div class="backup-row">' +
          '<div class="backup-info">' +
            '<div class="backup-title">' + esc(label) + ' <span class="backup-when">' + esc(when) + '</span></div>' +
            '<div class="backup-meta">' + esc(formatBackupSize(item.size)) + ' · ' + esc(item.name) + '</div>' +
          '</div>' +
          '<div class="backup-actions">' +
            '<button type="button" class="btn btn-outline btn-sm" data-action="download-backup" data-name="' + esc(item.name) + '">' + icon('download') + 'Herunterladen</button>' +
            '<button type="button" class="btn btn-outline btn-sm btn-restore-backup" data-action="restore-backup" data-name="' + esc(item.name) + '" data-label="' + esc(label + ', ' + when) + '">Wiederherstellen</button>' +
          '</div>' +
        '</div>';
      }
      listHtml += '</div>';
    }
    var shared = ui.backupsShared;
    var sharedHtml = '';
    if (shared && shared.available && shared.present) {
      sharedHtml = '<div class="info-box">' + icon('check') + '<span>Zusätzlich liegt die neueste Sicherung im gemeinsamen Speicher des Tablets: <strong>' + esc(shared.folder) + '/' + esc(shared.file) + '</strong>. Von dort kannst du sie auf einen USB-Stick oder in einen Cloud-Ordner kopieren.</span></div>';
    } else if (shared && shared.available) {
      sharedHtml = '<div class="info-box">' + icon('info') + '<span>Der gemeinsame Speicher ist eingerichtet. Die neueste Sicherung wird beim nächsten Sichern zusätzlich nach <strong>' + esc(shared.folder) + '/' + esc(shared.file) + '</strong> kopiert.</span></div>';
    } else if (shared) {
      sharedHtml = '<div class="info-box">' + icon('info') + '<span>Tipp: Möchtest du die Sicherung zusätzlich im gemeinsamen Speicher ablegen? Führe in Termux einmal <strong>termux-setup-storage</strong> aus, erlaube den Zugriff und starte Kleeblatt neu. Dann landet die neueste Sicherung automatisch im Ordner „' + esc(shared.folder) + '“.</span></div>';
    }
    return header + listHtml + sharedHtml +
      '<div class="backup-toolbar">' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="run-backup"' + (ui.backupsLoading ? ' disabled' : '') + '>' + icon('check') + (ui.backupsLoading ? 'Sichert …' : 'Jetzt sichern') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="reload-backups">' + icon('refresh') + 'Aktualisieren</button>' +
      '</div>' +
      '<div class="form-error' + (ui.backupsError && ui.backups !== null ? ' is-visible' : '') + '" id="backup-error" role="alert">' + esc(ui.backupsError && ui.backups !== null ? ui.backupsError : '') + '</div>' +
      '<div class="form-success" id="backup-success" role="status"></div>' +
      '<div class="settings-danger-zone backup-note"><div><div class="danger-title">Wiederherstellen</div><div class="danger-text">Beim Wiederherstellen wird der Kalender auf den gewählten Stand zurückgesetzt. Termine, die danach eingetragen wurden, gehen verloren. Vorher legt Kleeblatt automatisch eine Sicherung des aktuellen Stands an. Andere Geräte werden abgemeldet.</div></div></div>';
  }

  function loadBackups() {
    var ui = state.settingsUi;
    if (!ui || ui.backupsLoading) {
      return;
    }
    ui.backupsLoading = true;
    ui.backupsError = '';
    if (ui.backups === null) {
      renderSettingsBody();
    }
    api('GET', '/api/backups').then(function (data) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.backupsLoading = false;
      state.settingsUi.backups = data.backups || [];
      state.settingsUi.backupsShared = data.shared || null;
      state.settingsUi.backupsError = '';
      if (state.activeModal === 'settings' && state.settingsUi.tab === 'backup') {
        renderSettingsBody();
      }
    }, function (err) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.backupsLoading = false;
      state.settingsUi.backupsError = (err && err.message) || 'Sicherungen konnten nicht geladen werden.';
      if (state.activeModal === 'settings' && state.settingsUi.tab === 'backup') {
        renderSettingsBody();
      }
    });
  }

  function runBackupNow() {
    var ui = state.settingsUi;
    if (!ui || ui.backupsLoading) {
      return;
    }
    ui.backupsLoading = true;
    ui.backupsError = '';
    renderSettingsBody();
    api('POST', '/api/backups/run', {}).then(function (data) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.backupsLoading = false;
      state.settingsUi.backups = data.backups || [];
      state.settingsUi.backupsShared = data.shared || null;
      state.settingsUi.backupsError = '';
      if (state.activeModal === 'settings' && state.settingsUi.tab === 'backup') {
        renderSettingsBody();
      }
      toast('Sicherung angelegt.');
    }, function (err) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.backupsLoading = false;
      state.settingsUi.backupsError = (err && err.message) || 'Sicherung konnte nicht angelegt werden.';
      if (state.activeModal === 'settings' && state.settingsUi.tab === 'backup') {
        renderSettingsBody();
      }
    });
  }

  function downloadBackup(name, btn) {
    if (!name) {
      return;
    }
    if (btn) {
      btn.disabled = true;
    }
    fetch('/api/backups/' + encodeURIComponent(name), {
      credentials: 'same-origin',
      headers: { 'Accept': '*/*', 'skip_zrok_interstitial': '1' }
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (text) {
          var message = 'Die Sicherung konnte nicht heruntergeladen werden.';
          try {
            var data = JSON.parse(text);
            if (data && data.error) {
              message = data.error;
            }
          } catch (err) {
            /* ignorieren */
          }
          if (res.status === 401) {
            handleSessionExpired();
          }
          throw new Error(message);
        });
      }
      return res.blob().then(function (blob) {
        var url = window.URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.style.display = 'none';
        document.body.appendChild(link);
        try {
          link.click();
        } catch (err) {
          /* ignorieren */
        }
        document.body.removeChild(link);
        setTimeout(function () {
          window.URL.revokeObjectURL(url);
        }, 2000);
        toast('Sicherung wird heruntergeladen.');
      });
    }).catch(function (err) {
      toast((err && err.message) || 'Die Sicherung konnte nicht heruntergeladen werden.');
    }).then(function () {
      if (btn) {
        btn.disabled = false;
      }
    });
  }

  function restoreBackup(name, label, btn) {
    if (!name) {
      return;
    }
    if (state.offline) {
      toast('Offline können keine Sicherungen wiederhergestellt werden.');
      return;
    }
    if (!window.confirm('Sicherung „' + label + '“ wiederherstellen?\n\nDer Kalender wird auf diesen Stand zurückgesetzt. Termine, die danach eingetragen wurden, gehen verloren. Vorher wird automatisch eine Sicherung des aktuellen Stands angelegt. Andere Geräte werden abgemeldet.')) {
      return;
    }
    setBusy(btn, true, 'Wird hergestellt …');
    api('POST', '/api/backups/restore', { name: name }).then(function (data) {
      clearOfflineCache();
      closeModal();
      if (data && data.app) {
        enterApp(data.app);
      } else {
        window.location.reload();
      }
      toast('Sicherung wiederhergestellt.');
    }, function (err) {
      setBusy(btn, false);
      showFormError('backup-error', (err && err.message) || 'Die Sicherung konnte nicht wiederhergestellt werden.');
    });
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

    var importHtml = '<div class="settings-section">' +
      '<h3 class="settings-section-title">Kalender importieren (.ics)</h3>' +
      '<p class="settings-section-desc">Termine aus einer iCalendar-Datei übernehmen, zum Beispiel von einer Schul- oder Vereinsseite. Bereits vorhandene Termine werden erkannt und nicht doppelt angelegt.</p>' +
      '<div class="settings-import-row">' +
        '<input class="input ics-file-input" id="ics-import-file" type="file" accept=".ics,text/calendar" aria-label="iCalendar-Datei auswählen">' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="import-ics">' + icon('download') + 'Importieren</button>' +
      '</div>' +
      '<div class="form-error" id="ics-import-error" role="alert"></div>' +
      '<div class="form-success" id="ics-import-success" role="status"></div>' +
    '</div>';

    var ui = state.settingsUi || {};
    var subsHtml = '<div class="settings-section">' +
      '<h3 class="settings-section-title">Fremde Kalender abonnieren (nur lesen)</h3>' +
      '<p class="settings-section-desc">Externe iCalendar-Adressen (https://…/kalender.ics) werden regelmäßig aktualisiert und nur lesend im Kalender angezeigt. Sie lassen sich hier nicht bearbeiten und werden nicht in eure Abo-Links übernommen.</p>';
    if (ui.subscriptionsError) {
      subsHtml += '<div class="form-error is-visible">' + esc(ui.subscriptionsError) + '</div>';
    }
    if (!ui.subscriptions) {
      subsHtml += '<p class="field-hint">Kalender-Abos werden geladen …</p>';
    } else if (!ui.subscriptions.length) {
      subsHtml += '<p class="field-hint">Noch keine fremden Kalender abonniert.</p>';
    } else {
      subsHtml += '<div class="sub-list">';
      for (var s = 0; s < ui.subscriptions.length; s++) {
        var sub = ui.subscriptions[s];
        var metaParts = [];
        metaParts.push(sub.lastFetchedAt ? 'Zuletzt geladen ' + formatLocalDateTime(sub.lastFetchedAt) : 'Noch nicht geladen');
        metaParts.push(sub.eventCount + ' Termine');
        if (sub.lastError) {
          metaParts.push('Fehler: ' + sub.lastError);
        }
        subsHtml += '<div class="sub-row' + (sub.lastError ? ' has-error' : '') + '">' +
          '<div class="sub-info"><div class="sub-name">' + esc(sub.name) + '</div>' +
          '<div class="sub-url">' + esc(sub.url) + '</div>' +
          '<div class="sub-meta">' + esc(metaParts.join(' · ')) + '</div></div>' +
          '<div class="sub-actions">' +
            '<button type="button" class="mini-btn" data-action="refresh-subscription" data-id="' + sub.id + '" aria-label="' + esc(sub.name) + ' aktualisieren" title="Jetzt aktualisieren">' + icon('refresh') + '</button>' +
            '<button type="button" class="mini-btn is-danger" data-action="delete-subscription" data-id="' + sub.id + '" aria-label="' + esc(sub.name) + ' entfernen" title="Abo entfernen">' + icon('trash') + '</button>' +
          '</div>' +
        '</div>';
      }
      subsHtml += '</div>';
    }
    subsHtml += '<div class="sub-add-row">' +
      '<input class="input" id="settings-sub-name" type="text" maxlength="80" placeholder="Name, z. B. Schulkalender" autocomplete="off" aria-label="Name des Kalenders">' +
      '<input class="input" id="settings-sub-url" type="url" maxlength="500" placeholder="https://…/kalender.ics" autocomplete="off" aria-label="Adresse des Kalenders">' +
      '<button type="button" class="btn btn-primary btn-sm" data-action="add-subscription">' + icon('plus') + 'Abonnieren</button>' +
    '</div>' +
    '<div class="form-error" id="sub-add-error" role="alert"></div>' +
    '</div>';

    return installHtml + calendarHtml + importHtml + subsHtml;
  }

  function loadSubscriptions() {
    if (!state.settingsUi) {
      return;
    }
    state.settingsUi.subscriptionsLoading = true;
    state.settingsUi.subscriptionsError = '';
    api('GET', '/api/calendar/subscriptions').then(function (data) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.subscriptionsLoading = false;
      state.settingsUi.subscriptions = data.subscriptions || [];
      if (state.settingsUi.tab === 'app') {
        renderSettingsBody();
      }
    }, function (err) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.subscriptionsLoading = false;
      state.settingsUi.subscriptionsError = (err && err.message) || 'Kalender-Abos konnten nicht geladen werden.';
      if (state.settingsUi.tab === 'app') {
        renderSettingsBody();
      }
    });
  }

  function importIcsFile() {
    if (!state.settingsUi) {
      return;
    }
    clearFormMessage('ics-import-error');
    clearFormMessage('ics-import-success');
    var input = byId('ics-import-file');
    if (!input || !input.files || !input.files.length) {
      showFormError('ics-import-error', 'Bitte zuerst eine .ics-Datei auswählen.');
      return;
    }
    var file = input.files[0];
    if (file.size > 2 * 1024 * 1024) {
      showFormError('ics-import-error', 'Die Datei ist zu groß (höchstens 2 MB).');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      api('POST', '/api/calendar/import', { content: String(reader.result || '') }).then(function (data) {
        var parts = [];
        parts.push((data.imported || 0) + ' neu');
        if (data.updated) { parts.push(data.updated + ' aktualisiert'); }
        if (data.skipped) { parts.push(data.skipped + ' übersprungen (schon vorhanden)'); }
        var message = 'Import fertig: ' + parts.join(', ') + '.';
        showFormSuccess('ics-import-success', message);
        toast(message);
        input.value = '';
        refreshCurrent();
      }, function (err) {
        showFormError('ics-import-error', (err && err.message) || 'Der Import hat nicht geklappt.');
      });
    };
    reader.onerror = function () {
      showFormError('ics-import-error', 'Die Datei konnte nicht gelesen werden.');
    };
    reader.readAsText(file);
  }

  function addSubscription() {
    if (!state.settingsUi) {
      return;
    }
    clearFormMessage('sub-add-error');
    var nameEl = byId('settings-sub-name');
    var urlEl = byId('settings-sub-url');
    var name = nameEl ? nameEl.value.trim() : '';
    var url = urlEl ? urlEl.value.trim() : '';
    if (!name) {
      showFormError('sub-add-error', 'Bitte einen Namen für den Kalender eingeben.');
      if (nameEl) { nameEl.focus(); }
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      showFormError('sub-add-error', 'Bitte eine gültige Adresse angeben (beginnend mit http:// oder https://).');
      if (urlEl) { urlEl.focus(); }
      return;
    }
    api('POST', '/api/calendar/subscriptions', { name: name, url: url }).then(function (data) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.subscriptions = data.subscriptions || [];
      renderSettingsBody();
      refreshCurrent();
      toast('Kalender abonniert.');
    }, function (err) {
      showFormError('sub-add-error', (err && err.message) || 'Der Kalender konnte nicht abonniert werden.');
    });
  }

  function refreshSubscription(id, btn) {
    if (!state.settingsUi) {
      return;
    }
    if (btn) { btn.disabled = true; }
    api('POST', '/api/calendar/subscriptions/' + id + '/refresh', {}).then(function (data) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.subscriptions = data.subscriptions || [];
      renderSettingsBody();
      refreshCurrent();
      toast('Kalender aktualisiert.');
    }, function (err) {
      toast((err && err.message) || 'Der Kalender konnte nicht aktualisiert werden.');
      loadSubscriptions();
    });
  }

  function deleteSubscription(id) {
    if (!state.settingsUi || !window.confirm('Diesen Kalender und seine angezeigten Termine entfernen?')) {
      return;
    }
    api('DELETE', '/api/calendar/subscriptions/' + id).then(function (data) {
      if (!state.settingsUi) {
        return;
      }
      state.settingsUi.subscriptions = data.subscriptions || [];
      renderSettingsBody();
      refreshCurrent();
      toast('Kalender-Abo entfernt.');
    }, function (err) {
      toast((err && err.message) || 'Das Kalender-Abo konnte nicht entfernt werden.');
    });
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
      syncCachedApp();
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
    syncCachedApp();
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
      clearOfflineCache();
      closeModal();
      state.screen = 'login';
      state.ready = false;
      state.offline = false;
      state.wallMode = false;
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
        refreshActiveView();
        pollSync();
      }
    });
    window.addEventListener('focus', function () {
      if (state.screen === 'app' && state.ready && !state.activeModal) {
        refreshActiveView();
        pollSync();
      }
    });
    window.addEventListener('online', function () {
      if (state.screen === 'app' && state.ready) {
        state.offline = false;
        setLiveIndicator(true);
        if (state.section !== 'calendar' && window.KleeblattHub) {
          if (window.KleeblattHub.reconnect) {
            window.KleeblattHub.reconnect();
          } else {
            state.hubRendered = false;
            renderApp();
          }
        } else {
          refreshActiveView();
        }
        flushEventOutbox();
        pollSync();
      }
    });
    window.addEventListener('offline', function () {
      setLiveIndicator(false);
      if (state.screen === 'app' && state.ready && !state.offline) {
        state.offline = true;
        renderApp();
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
        openEventModal(found, null, { readOnly: !!found.readOnly });
      } else {
        toast('Der Termin wurde gerade geändert. Bitte aktualisiere den Kalender.');
        refreshCurrent();
      }
      return;
    }
    if (action === 'enter-wall') {
      enterWallMode(false);
      return;
    }
    if (action === 'exit-wall') {
      exitWallMode();
      return;
    }
    if (action === 'wall-retry') {
      loadWallData();
      return;
    }
    if (action === 'new-event') {
      var fallbackDate = state.section === 'calendar' ? state.selectedDate : todayIso();
      openEventModal(null, actionEl.getAttribute('data-date') || fallbackDate);
      return;
    }
    if (action === 'dismiss-notice') {
      state.syncNotice = '';
      renderApp();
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
    if (action === 'copy-event') {
      copyEvent(parseInt(actionEl.getAttribute('data-id'), 10));
      return;
    }
    if (action === 'apply-time-pair') {
      applyTimePair(actionEl);
      return;
    }
    if (action === 'fullscreen') {
      toggleFullscreen();
      return;
    }
    if (action === 'switch-section') {
      switchSection(actionEl.getAttribute('data-section'));
      return;
    }
    if (action === 'open-settings') {
      if (state.offline) {
        toast('Einstellungen sind offline nicht verfügbar.');
        return;
      }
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
      if (state.settingsUi.tab === 'backup') {
        loadBackups();
      }
      if (state.settingsUi.tab === 'app') {
        loadSubscriptions();
      }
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
    if (action === 'import-ics') {
      importIcsFile();
      return;
    }
    if (action === 'add-subscription') {
      addSubscription();
      return;
    }
    if (action === 'refresh-subscription') {
      refreshSubscription(parseInt(actionEl.getAttribute('data-id'), 10), actionEl);
      return;
    }
    if (action === 'delete-subscription') {
      deleteSubscription(parseInt(actionEl.getAttribute('data-id'), 10));
      return;
    }
    if (action === 'regenerate-token') {
      regenerateToken();
      return;
    }
    if (action === 'run-backup') {
      runBackupNow();
      return;
    }
    if (action === 'reload-backups') {
      if (state.settingsUi) {
        state.settingsUi.backupsError = '';
      }
      loadBackups();
      return;
    }
    if (action === 'download-backup') {
      downloadBackup(actionEl.getAttribute('data-name'), actionEl);
      return;
    }
    if (action === 'restore-backup') {
      restoreBackup(actionEl.getAttribute('data-name'), actionEl.getAttribute('data-label') || 'Sicherung', actionEl);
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
    if (target.id === 'event-start-date' || target.id === 'event-end-date' || target.id === 'event-start-time' || target.id === 'event-end-time') {
      refreshConflictCheck();
    }
    if (target.id === 'event-recurrence') {
      syncRecurrenceFields();
    }
  }

  function onDocumentKeydown(event) {
    var key = event.key;
    var code = event.keyCode || event.which;
    var isEscape = key === 'Escape' || key === 'Esc' || code === 27;
    if (isEscape) {
      if (state.wallMode) {
        exitWallMode();
        return;
      }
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

  function openEventById(id, dateIso) {
    if (state.screen !== 'app' || !state.ready) {
      return;
    }
    var local = findEventById(id);
    if (local) {
      openEventModal(local, null, { readOnly: !!local.readOnly });
      return;
    }
    var day = dateIso || todayIso();
    api('GET', '/api/events?start=' + day + '&end=' + day).then(function (data) {
      var list = data.events || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) {
          openEventModal(list[i], null, { readOnly: !!list[i].readOnly });
          return;
        }
      }
      toast('Der Termin wurde nicht gefunden.');
    }, function (err) {
      toast((err && err.message) || 'Der Termin konnte nicht geladen werden.');
    });
  }

  window.KleeblattApp = {
    toast: toast,
    switchSection: switchSection,
    openEventById: openEventById,
    eventOverlay: eventOverlay,
    newEvent: function (dateIso) {
      if (state.screen !== 'app' || !state.ready) {
        return;
      }
      openEventModal(null, dateIso || todayIso());
    }
  };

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
