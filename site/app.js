/* ========================================
   RVA Dance Calendar — app.js
   Vanilla JS, no frameworks
   CRITICAL: textContent only for scraped data
   ======================================== */

(function () {
  'use strict';

  // --- State ---
  let allEvents = [];
  let filteredEvents = [];
  let lastUpdated = null;
  let currentView = 'list';
  let calendarYear = new Date().getFullYear();
  let calendarMonth = new Date().getMonth();
  let selectedCalDay = null;
  let activeQuickFilter = null;

  // --- DOM refs ---
  const eventsContainer = document.getElementById('events-container');
  const noEventsEl = document.getElementById('no-events');
  const listView = document.getElementById('list-view');
  const calendarView = document.getElementById('calendar-view');
  const mapView = document.getElementById('map-view');
  const mapNote = document.getElementById('map-note');
  const calGridBody = document.getElementById('cal-grid-body');
  const calMonthLabel = document.getElementById('cal-month-label');
  const calDayEvents = document.getElementById('cal-day-events');
  const calDayTitle = document.getElementById('cal-day-title');
  const calDayEventsList = document.getElementById('cal-day-events-list');
  const stalenessBanner = document.getElementById('staleness-banner');
  const stalenessMessage = document.getElementById('staleness-message');
  const lastUpdatedEl = document.getElementById('last-updated');
  const themeToggle = document.getElementById('theme-toggle');

  // Filters
  const filterDanceStyle = document.getElementById('filter-dance-style');
  const filterEventType = document.getElementById('filter-event-type');
  const filterLevel = document.getElementById('filter-level');
  const filterCost = document.getElementById('filter-cost');
  const filterLocation = document.getElementById('filter-location');

  // --- Style display names ---
  const styleNames = {
    'salsa': 'Salsa',
    'bachata': 'Bachata',
    'kizomba': 'Kizomba',
    'west-coast-swing': 'West Coast Swing',
    'lindy-hop': 'Lindy Hop',
    'east-coast-swing': 'East Coast Swing',
    'ballroom': 'Ballroom',
    'contra': 'Contra',
    'two-step': 'Two-Step',
    'tango': 'Tango',
    'zouk': 'Zouk',
    'hustle': 'Hustle',
    'line-dancing': 'Line Dancing',
    'hip-hop': 'Hip-Hop',
    'blues': 'Blues',
    'fusion': 'Fusion',
    'carolina-shag': 'Carolina Shag',
    'other': 'Other'
  };

  // --- Init ---
  async function init() {
    initTheme();
    bindEvents();
    setupSubscribeLink();
    setupDanceStyleMultiSelect();
    await loadEvents();
    readFiltersFromHash();
    applyFilters();
  }

  // --- Dance style multi-select dropdown ---
  // Keeps the underlying <select multiple> as the source of truth (so existing
  // change handlers and URL-hash sync code keep working) and layers a
  // button + checkbox popover on top of it.
  function setupDanceStyleMultiSelect() {
    var select = filterDanceStyle;
    if (!select) return;
    var group = select.closest('.filter-group');
    if (!group) return;

    var wrap = document.createElement('div');
    wrap.className = 'multi-select';

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'multi-select-trigger';
    trigger.setAttribute('aria-haspopup', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    var labelSpan = document.createElement('span');
    labelSpan.className = 'multi-select-label';
    var chev = document.createElement('span');
    chev.className = 'multi-select-chevron';
    chev.setAttribute('aria-hidden', 'true');
    chev.textContent = '▾';
    trigger.appendChild(labelSpan);
    trigger.appendChild(chev);

    var panel = document.createElement('div');
    panel.className = 'multi-select-panel';
    panel.hidden = true;

    var actions = document.createElement('div');
    actions.className = 'multi-select-actions';
    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'multi-select-clear';
    clearBtn.textContent = 'Clear';
    actions.appendChild(clearBtn);
    panel.appendChild(actions);

    var list = document.createElement('div');
    list.className = 'multi-select-options';
    panel.appendChild(list);

    var checkboxes = [];
    for (var i = 0; i < select.options.length; i++) {
      var opt = select.options[i];
      var lbl = document.createElement('label');
      lbl.className = 'multi-select-option';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = opt.value;
      cb.checked = opt.selected;
      var span = document.createElement('span');
      span.textContent = opt.textContent;
      lbl.appendChild(cb);
      lbl.appendChild(span);
      list.appendChild(lbl);
      checkboxes.push(cb);

      cb.addEventListener('change', function (ev) {
        var v = ev.target.value;
        for (var j = 0; j < select.options.length; j++) {
          if (select.options[j].value === v) {
            select.options[j].selected = ev.target.checked;
            break;
          }
        }
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    clearBtn.addEventListener('click', function () {
      var changed = false;
      for (var i = 0; i < select.options.length; i++) {
        if (select.options[i].selected) {
          select.options[i].selected = false;
          changed = true;
        }
      }
      if (changed) {
        checkboxes.forEach(function (c) { c.checked = false; });
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    function closePanel() {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }

    trigger.addEventListener('click', function (e) {
      e.stopPropagation();
      var wasOpen = !panel.hidden;
      if (wasOpen) {
        closePanel();
      } else {
        panel.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
      }
    });

    panel.addEventListener('click', function (e) { e.stopPropagation(); });

    document.addEventListener('click', function (e) {
      if (!wrap.contains(e.target)) closePanel();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) {
        closePanel();
        trigger.focus();
      }
    });

    function updateTriggerLabel() {
      var sel = [];
      for (var i = 0; i < select.options.length; i++) {
        if (select.options[i].selected) sel.push(select.options[i].textContent);
      }
      if (sel.length === 0) {
        labelSpan.textContent = 'All styles';
        trigger.classList.remove('has-selection');
      } else if (sel.length === 1) {
        labelSpan.textContent = sel[0];
        trigger.classList.add('has-selection');
      } else if (sel.length === 2) {
        labelSpan.textContent = sel.join(', ');
        trigger.classList.add('has-selection');
      } else {
        labelSpan.textContent = sel[0] + ' +' + (sel.length - 1);
        trigger.classList.add('has-selection');
      }
    }

    // Re-sync checkbox state whenever the underlying select changes (e.g.
    // from URL-hash restoration, or a Clear from elsewhere).
    select.addEventListener('change', function () {
      for (var i = 0; i < checkboxes.length; i++) {
        checkboxes[i].checked = select.options[i].selected;
      }
      updateTriggerLabel();
    });

    select.classList.add('visually-hidden');
    wrap.appendChild(trigger);
    wrap.appendChild(panel);
    group.appendChild(wrap);
    updateTriggerLabel();
  }

  // --- Calendar Subscription ---
  var SUBSCRIBE_OPEN_KEY = 'rva-dance-subscribe-open';

  function setupSubscribeLink() {
    var subscribeBtn = document.getElementById('subscribe-btn');
    var copyBtn = document.getElementById('copy-url-btn');
    var picker = document.getElementById('feed-picker');
    var hint = document.getElementById('subscribe-hint');
    var section = document.getElementById('subscribe-section');

    if (section) {
      // Restore last open/closed state. Default is open (first-time users
      // should discover the feature); once collapsed, stays collapsed.
      var saved = localStorage.getItem(SUBSCRIBE_OPEN_KEY);
      if (saved === 'closed') section.removeAttribute('open');
      section.addEventListener('toggle', function () {
        localStorage.setItem(SUBSCRIBE_OPEN_KEY, section.open ? 'open' : 'closed');
      });
    }

    if (!subscribeBtn || !copyBtn || !picker) return;

    var basePath = window.location.pathname;
    if (basePath.endsWith('/')) {
      basePath = basePath.slice(0, -1);
    } else if (basePath.indexOf('.') !== -1) {
      basePath = basePath.replace(/\/[^/]*$/, '');
    }
    var feedsBase = window.location.origin + basePath + '/data/';

    function urlsForCurrent() {
      var ics = feedsBase + picker.value;
      var webcal = ics.replace(/^https?:/, 'webcal:');
      return { ics: ics, webcal: webcal };
    }

    function refreshButtons() {
      var u = urlsForCurrent();
      subscribeBtn.href = u.webcal;
      hint.textContent = '';
    }

    // Populate picker from feeds.json. Falls back to the inline default if
    // the manifest is missing (e.g. first deploy before generate_ics ran).
    fetch('data/feeds.json')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (feeds) {
        if (!Array.isArray(feeds) || feeds.length === 0) return;
        picker.textContent = '';
        feeds.forEach(function (f) {
          var opt = document.createElement('option');
          opt.value = f.file;
          var countSuffix = (f.count === 0) ? ' — none yet' : ' (' + f.count + ')';
          opt.textContent = f.name + countSuffix;
          picker.appendChild(opt);
        });
      })
      .catch(function () { /* keep inline default option */ })
      .finally(refreshButtons);

    picker.addEventListener('change', refreshButtons);

    copyBtn.addEventListener('click', async function () {
      var u = urlsForCurrent();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(u.ics);
          hint.textContent = 'URL copied! Paste into your calendar app’s "Add by URL" option.';
          hint.style.color = 'var(--accent)';
          return;
        } catch (err) { /* fall through to manual */ }
      }
      hint.textContent = u.ics;
      hint.style.color = 'var(--text-muted)';
    });
  }

  // --- Theme ---
  function initTheme() {
    var saved = localStorage.getItem('rva-dance-theme');
    if (saved === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  function toggleTheme() {
    var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (isDark) {
      document.documentElement.removeAttribute('data-theme');
      localStorage.setItem('rva-dance-theme', 'light');
    } else {
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('rva-dance-theme', 'dark');
    }
  }

  // --- Link safety ---
  // Event URLs are scraped: only absolute http(s) links may be used.
  function safeHref(url) {
    try {
      var parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    } catch (e) {
      return null;
    }
  }

  // --- Per-event "Add to calendar" helpers ---
  function escapeICS(s) {
    if (!s) return '';
    return String(s)
      .replace(/\r\n?/g, '\n')
      .replace(/[\x00-\x08\x0b-\x1f\x7f\u0085\u2028\u2029]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n');
  }

  function foldICSLine(line) {
    var encoder = new TextEncoder();
    var chunks = [];
    var current = '';
    var bytes = 0;
    for (var ch of String(line)) {
      var width = encoder.encode(ch).length;
      var limit = chunks.length === 0 ? 75 : 74;
      if (bytes + width > limit && current.length > 0) {
        chunks.push(current);
        current = '';
        bytes = 0;
      }
      current += ch;
      bytes += width;
    }
    chunks.push(current);
    return chunks.join('\r\n ');
  }

  var RICHMOND_TZ = 'America/New_York';
  var DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;

  function nextDay(dateStr) {
    var parts = dateStr.split('-').map(Number);
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + 1)).toISOString().split('T')[0];
  }

  function richmondParts(utcMs) {
    var fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: RICHMOND_TZ,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23'
    });
    var map = {};
    fmt.formatToParts(new Date(utcMs)).forEach(function (p) { map[p.type] = p.value; });
    return {
      stamp: map.year + map.month + map.day + 'T' + map.hour + map.minute + map.second,
      asUtcMs: Date.UTC(
        Number(map.year), Number(map.month) - 1, Number(map.day),
        Number(map.hour), Number(map.minute), Number(map.second)
      )
    };
  }

  function richmondWallToUtcMs(dateStr, timeStr, fold) {
    var d = dateStr.split('-').map(Number);
    var t = (timeStr || '00:00:00').split(':').map(Number);
    var wallUtc = Date.UTC(d[0], d[1] - 1, d[2], t[0], t[1], t[2] || 0);
    var edt = wallUtc + 4 * 3600 * 1000;
    var est = wallUtc + 5 * 3600 * 1000;
    var matches = [];
    if (richmondParts(edt).asUtcMs === wallUtc) matches.push(edt);
    if (richmondParts(est).asUtcMs === wallUtc) matches.push(est);
    if (matches.length === 2) return matches[fold ? 1 : 0];
    if (matches.length === 1) return matches[0];
    return fold ? edt : est;
  }

  function isFallBackFold(utcMs) {
    return richmondParts(utcMs - 3600 * 1000).stamp === richmondParts(utcMs).stamp;
  }

  function formatUtcStamp(utcMs) {
    var d = new Date(utcMs);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
      'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }

  function resolveEffectiveWindow(event) {
    var startDate = event.date;
    var endDate = event.endDate || null;
    if (!event.startTime) {
      var endDay = endDate || startDate;
      return {
        startUtc: richmondWallToUtcMs(startDate, '00:00:00', 0),
        endUtc: richmondWallToUtcMs(endDay, '23:59:59', 0),
        allDay: true,
        endDateExclusive: nextDay(endDay)
      };
    }
    var startUtc = richmondWallToUtcMs(startDate, event.startTime, 0);
    var endUtc;
    if (event.endTime) {
      if (event.endTime <= event.startTime && (!endDate || endDate === startDate)) {
        endDate = nextDay(startDate);
      }
      var targetDay = endDate || startDate;
      endUtc = richmondWallToUtcMs(targetDay, event.endTime, 0);
      if (endUtc <= startUtc) {
        endUtc = richmondWallToUtcMs(targetDay, event.endTime, 1);
      }
    } else if (endDate && endDate > startDate) {
      endUtc = richmondWallToUtcMs(endDate, '23:59:59', 0);
    } else {
      endUtc = startUtc + DEFAULT_DURATION_MS;
    }
    return { startUtc: startUtc, endUtc: endUtc, allDay: false, endDateExclusive: null };
  }

  function icsTimeLine(name, utcMs) {
    if (isFallBackFold(utcMs)) {
      return name + ':' + formatUtcStamp(utcMs);
    }
    return name + ';TZID=' + RICHMOND_TZ + ':' + richmondParts(utcMs).stamp;
  }

  function eventUID(event) {
    var titleSlug = (event.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24);
    var time = (event.startTime || '0000').replace(':', '');
    var source = event.source || 'unknown';
    return event.date + '-' + time + '-' + source + '-' + titleSlug + '@rvadance';
  }

  function buildSingleEventICS(event) {
    var win = resolveEffectiveWindow(event);
    var fmtDate = function (d) { return d.replace(/-/g, ''); };
    var stampMs = (typeof lastUpdated === 'string' && !Number.isNaN(Date.parse(lastUpdated)))
      ? Date.parse(lastUpdated)
      : win.startUtc;
    var summary = (event.status === 'cancelled' ? '[CANCELLED] ' : '') + (event.title || '');
    var statusValue = event.status === 'cancelled' ? 'CANCELLED' : (event.status === 'projected' ? 'TENTATIVE' : 'CONFIRMED');
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//RVA Dance Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      foldICSLine('UID:' + eventUID(event)),
      'DTSTAMP:' + formatUtcStamp(stampMs)
    ];

    if (!win.allDay) {
      lines.push(icsTimeLine('DTSTART', win.startUtc));
      lines.push(icsTimeLine('DTEND', win.endUtc));
    } else {
      lines.push('DTSTART;VALUE=DATE:' + fmtDate(event.date));
      lines.push('DTEND;VALUE=DATE:' + fmtDate(win.endDateExclusive));
    }

    lines.push(foldICSLine('SUMMARY:' + escapeICS(summary)));

    var location = event.location || '';
    if (event.address) location = location ? location + ', ' + event.address : event.address;
    if (location) lines.push(foldICSLine('LOCATION:' + escapeICS(location)));

    var descParts = [];
    if (event.description) descParts.push(event.description);
    if (event.cost) descParts.push('Cost: ' + event.cost);
    var link = safeHref(event.url);
    if (link) descParts.push('More info: ' + link);
    if (descParts.length) {
      lines.push(foldICSLine('DESCRIPTION:' + descParts.map(escapeICS).join(escapeICS('\n\n'))));
    }
    if (link) lines.push(foldICSLine('URL:' + link));
    lines.push('STATUS:' + statusValue);
    lines.push('END:VEVENT');
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  function buildGoogleCalUrl(event) {
    var win = resolveEffectiveWindow(event);
    var start, end;
    if (!win.allDay) {
      start = formatUtcStamp(win.startUtc);
      end = formatUtcStamp(win.endUtc);
    } else {
      start = event.date.replace(/-/g, '');
      end = win.endDateExclusive.replace(/-/g, '');
    }

    var location = event.location || '';
    if (event.address) location = location ? location + ', ' + event.address : event.address;
    var link = safeHref(event.url);
    var details = [
      event.description,
      event.cost ? 'Cost: ' + event.cost : '',
      link ? 'More info: ' + link : ''
    ].filter(Boolean).join('\n\n');

    var params = new URLSearchParams({
      action: 'TEMPLATE',
      text: (event.status === 'cancelled' ? '[CANCELLED] ' : '') + (event.title || 'Event'),
      dates: start + '/' + end,
      details: details,
      location: location,
      ctz: 'America/New_York'
    });
    return 'https://calendar.google.com/calendar/render?' + params.toString();
  }

  function downloadEventICS(event) {
    var ics = buildSingleEventICS(event);
    var blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var slug = (event.title || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50);
    var a = document.createElement('a');
    a.href = url;
    a.download = event.date + '-' + slug + '.ics';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function closeAllAddToCalMenus() {
    document.querySelectorAll('.add-to-cal-menu').forEach(function (m) { m.hidden = true; });
    document.querySelectorAll('.add-to-cal-btn').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
  }

  function buildAddToCalendarUI(event) {
    var wrapper = document.createElement('div');
    wrapper.className = 'add-to-cal';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'add-to-cal-btn';
    btn.setAttribute('aria-label', 'Add this event to your calendar');
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = '+ Calendar';

    var menu = document.createElement('div');
    menu.className = 'add-to-cal-menu';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;

    var gcal = document.createElement('a');
    gcal.href = buildGoogleCalUrl(event);
    gcal.target = '_blank';
    gcal.rel = 'noopener noreferrer';
    gcal.setAttribute('role', 'menuitem');
    gcal.textContent = 'Google Calendar';
    gcal.addEventListener('click', closeAllAddToCalMenus);

    var dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.setAttribute('role', 'menuitem');
    dlBtn.textContent = 'Download .ics (Apple, Outlook)';
    dlBtn.addEventListener('click', function () {
      downloadEventICS(event);
      closeAllAddToCalMenus();
    });

    menu.appendChild(gcal);
    menu.appendChild(dlBtn);

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var wasOpen = !menu.hidden;
      closeAllAddToCalMenus();
      if (!wasOpen) {
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    wrapper.appendChild(btn);
    wrapper.appendChild(menu);
    return wrapper;
  }

  // --- Data Loading ---
  async function loadEvents() {
    try {
      var resp = await fetch('data/events.json');
      if (!resp.ok) throw new Error('Failed to load events');
      var data = await resp.json();
      lastUpdated = data.lastUpdated ? new Date(data.lastUpdated) : null;
      var rawEvents = Array.isArray(data.events) ? data.events : [];
      // Defense in depth: never show events whose date has already passed.
      // merge.py already prunes, but the deployed events.json only refreshes
      // when the pipeline pushes, so without this clients viewing a stale
      // file would still see past dates.
      var today = todayStr();
      allEvents = rawEvents.filter(function (e) { return e.date && e.date >= today; });
      updateLastUpdated();
      checkStaleness();
      populateLocationFilter();
    } catch (err) {
      console.error('Error loading events:', err);
      eventsContainer.textContent = '';
      noEventsEl.hidden = false;
      var errP = document.createElement('p');
      errP.textContent = 'Unable to load event data. Please try again later.';
      noEventsEl.textContent = '';
      noEventsEl.appendChild(errP);
    }
  }

  // --- Relative time ---
  function relativeTime(date) {
    var now = new Date();
    var diffMs = now - date;
    var diffSec = Math.floor(diffMs / 1000);
    var diffMin = Math.floor(diffSec / 60);
    var diffHr = Math.floor(diffMin / 60);
    var diffDay = Math.floor(diffHr / 24);

    if (diffSec < 60) return 'just now';
    if (diffMin < 60) return diffMin + ' minute' + (diffMin !== 1 ? 's' : '') + ' ago';
    if (diffHr < 24) return diffHr + ' hour' + (diffHr !== 1 ? 's' : '') + ' ago';
    if (diffDay === 1) return 'yesterday';
    if (diffDay < 30) return diffDay + ' day' + (diffDay !== 1 ? 's' : '') + ' ago';
    return date.toLocaleDateString();
  }

  function updateLastUpdated() {
    if (lastUpdated) {
      lastUpdatedEl.textContent = relativeTime(lastUpdated);
    } else {
      lastUpdatedEl.textContent = 'unknown';
    }
  }

  function checkStaleness() {
    if (!lastUpdated) return;
    var hoursOld = (new Date() - lastUpdated) / (1000 * 60 * 60);
    if (hoursOld > 48) {
      stalenessBanner.hidden = false;
      stalenessMessage.textContent =
        'Event data was last updated ' + relativeTime(lastUpdated) +
        '. Some events may be outdated.';
    }
  }

  // --- Populate dynamic filters ---
  function populateLocationFilter() {
    var locations = new Set();
    allEvents.forEach(function (e) {
      if (e.location) locations.add(e.location);
    });
    var sorted = Array.from(locations).sort();
    // Keep the "All Locations" option, remove any others
    while (filterLocation.options.length > 1) {
      filterLocation.remove(1);
    }
    sorted.forEach(function (loc) {
      var opt = document.createElement('option');
      opt.value = loc;
      opt.textContent = loc;
      filterLocation.appendChild(opt);
    });
  }

  // --- Filtering ---
  function getSelectedStyles() {
    var selected = [];
    for (var i = 0; i < filterDanceStyle.options.length; i++) {
      if (filterDanceStyle.options[i].selected) {
        selected.push(filterDanceStyle.options[i].value);
      }
    }
    return selected;
  }

  function todayStr() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function dateInNextDays(dateStr, days) {
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var target = new Date(dateStr + 'T00:00:00');
    var end = new Date(today);
    end.setDate(end.getDate() + days);
    return target >= today && target <= end;
  }

  function applyFilters() {
    var styles = getSelectedStyles();
    var eventType = filterEventType.value;
    var level = filterLevel.value;
    var cost = filterCost.value;
    var location = filterLocation.value;

    filteredEvents = allEvents.filter(function (e) {
      // Quick filter
      if (activeQuickFilter === 'tonight') {
        if (e.date !== todayStr()) return false;
      } else if (activeQuickFilter === 'this-week') {
        if (!dateInNextDays(e.date, 7)) return false;
      }

      // Dance style (multi-select, match any)
      if (styles.length > 0) {
        var eventStyles = e.danceStyles || [];
        var hasMatch = styles.some(function (s) {
          return eventStyles.indexOf(s) !== -1;
        });
        if (!hasMatch) return false;
      }

      // Event type
      if (eventType !== 'all' && e.eventType !== eventType) return false;

      // Level
      if (level !== 'all' && e.level !== level) return false;

      // Cost
      if (cost === 'free' && (e.costValue !== 0 && e.costValue !== null)) return false;
      if (cost === 'free' && e.costValue === null) return false;
      if (cost === 'paid' && (e.costValue === 0 || e.costValue === null)) return false;

      // Location
      if (location !== 'all' && e.location !== location) return false;

      return true;
    });

    // Sort by date, then startTime
    filteredEvents.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.startTime && b.startTime) return a.startTime < b.startTime ? -1 : 1;
      return 0;
    });

    writeFiltersToHash();
    render();
  }

  // --- Hash-based filter state ---
  function writeFiltersToHash() {
    var params = new URLSearchParams();
    var styles = getSelectedStyles();
    if (styles.length > 0) params.set('styles', styles.join(','));
    if (filterEventType.value !== 'all') params.set('type', filterEventType.value);
    if (filterLevel.value !== 'all') params.set('level', filterLevel.value);
    if (filterCost.value !== 'all') params.set('cost', filterCost.value);
    if (filterLocation.value !== 'all') params.set('location', filterLocation.value);
    if (activeQuickFilter) params.set('quick', activeQuickFilter);
    if (currentView !== 'list') params.set('view', currentView);

    var hash = params.toString();
    if (hash) {
      history.replaceState(null, '', '#' + hash);
    } else {
      history.replaceState(null, '', window.location.pathname);
    }
  }

  function readFiltersFromHash() {
    var hash = window.location.hash.slice(1);
    if (!hash) return;
    var params;
    try {
      params = new URLSearchParams(hash);
    } catch (e) {
      return;
    }

    // Styles
    var stylesStr = params.get('styles');
    if (stylesStr) {
      var wantStyles = stylesStr.split(',');
      for (var i = 0; i < filterDanceStyle.options.length; i++) {
        filterDanceStyle.options[i].selected = wantStyles.indexOf(filterDanceStyle.options[i].value) !== -1;
      }
    }

    // Event type
    var type = params.get('type');
    if (type) filterEventType.value = type;

    // Level
    var lvl = params.get('level');
    if (lvl) filterLevel.value = lvl;

    // Cost
    var cst = params.get('cost');
    if (cst) filterCost.value = cst;

    // Location
    var loc = params.get('location');
    if (loc) filterLocation.value = loc;

    // Quick filter
    var quick = params.get('quick');
    if (quick === 'tonight' || quick === 'this-week') {
      activeQuickFilter = quick;
      updateQuickFilterButtons();
    }

    // View
    var view = params.get('view');
    if (view === 'calendar') {
      currentView = 'calendar';
      updateViewToggle();
    }
  }

  function updateQuickFilterButtons() {
    var btns = document.querySelectorAll('.quick-filter-btn');
    btns.forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-quick') === activeQuickFilter);
    });
  }

  function updateViewToggle() {
    document.querySelectorAll('.view-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-view') === currentView);
    });
    listView.hidden = currentView !== 'list';
    calendarView.hidden = currentView !== 'calendar';
    if (mapView) mapView.hidden = currentView !== 'map';
  }

  // --- Rendering ---
  function render() {
    if (currentView === 'list') {
      renderListView();
    } else if (currentView === 'calendar') {
      renderCalendarView();
    } else if (currentView === 'map') {
      renderMapView();
    }
  }

  function formatDate(dateStr) {
    var parts = dateStr.split('-');
    var d = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
    var options = { weekday: 'short', month: 'short', day: 'numeric' };
    return d.toLocaleDateString('en-US', options);
  }

  function formatTime(timeStr) {
    if (!timeStr) return '';
    var parts = timeStr.split(':');
    var h = parseInt(parts[0]);
    var m = parts[1];
    var ampm = h >= 12 ? 'PM' : 'AM';
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
    return h + ':' + m + ' ' + ampm;
  }

  function createEventCard(event) {
    var card = document.createElement('div');
    card.className = 'event-card';
    if (event.source) {
      card.setAttribute('data-source', event.source);
    }

    // Header: date kicker on the left, "+ Calendar" on the right
    var header = document.createElement('div');
    header.className = 'event-card-header';

    if (event.date) {
      var dateEl = document.createElement('div');
      dateEl.className = 'event-date';
      dateEl.textContent = formatDate(event.date);
      header.appendChild(dateEl);

      header.appendChild(buildAddToCalendarUI(event));
    }

    card.appendChild(header);

    // Title \u2014 links to source URL when available
    var title = document.createElement('h3');
    title.className = 'event-title';
    var link = safeHref(event.url);
    if (link) {
      var titleLink = document.createElement('a');
      titleLink.href = link;
      titleLink.target = '_blank';
      titleLink.rel = 'noopener noreferrer';
      titleLink.textContent = event.title || 'Untitled Event';
      title.appendChild(titleLink);
    } else {
      title.textContent = event.title || 'Untitled Event';
    }
    card.appendChild(title);

    // Inline meta row: time \u00B7 location \u00B7 cost
    var meta = document.createElement('div');
    meta.className = 'event-meta';

    if (event.startTime) {
      var timeEl = document.createElement('span');
      timeEl.className = 'event-time';
      var t = formatTime(event.startTime);
      if (event.endTime) t += ' \u2013 ' + formatTime(event.endTime);
      timeEl.textContent = t;
      meta.appendChild(timeEl);
    }

    if (event.location || event.address) {
      var loc = document.createElement('span');
      loc.className = 'event-location';
      loc.textContent = event.location || event.address;
      meta.appendChild(loc);
    }

    if (event.cost) {
      var costEl = document.createElement('span');
      costEl.className = 'event-cost';
      costEl.textContent = event.cost;
      meta.appendChild(costEl);
    }

    if (meta.childElementCount > 0) card.appendChild(meta);

    // Description
    if (event.description) {
      var desc = document.createElement('div');
      desc.className = 'event-description';
      desc.textContent = event.description;
      card.appendChild(desc);
    }

    // Tag row: event type, dance styles, level, recurring, status, registration
    var tags = document.createElement('div');
    tags.className = 'event-tags';

    if (event.eventType) {
      var badge = document.createElement('span');
      badge.className = 'tag tag-type badge-' + event.eventType;
      badge.textContent = event.eventType;
      tags.appendChild(badge);
    }

    if (event.danceStyles && event.danceStyles.length > 0) {
      event.danceStyles.forEach(function (style) {
        var pill = document.createElement('span');
        pill.className = 'tag tag-style style-' + style;
        pill.textContent = styleNames[style] || style;
        tags.appendChild(pill);
      });
    }

    if (event.level && event.level !== 'all-levels') {
      var levelEl = document.createElement('span');
      levelEl.className = 'tag tag-level';
      levelEl.textContent = event.level.replace(/-/g, ' ');
      tags.appendChild(levelEl);
    }

    if (event.recurring) {
      var recurEl = document.createElement('span');
      recurEl.className = 'tag tag-recurring';
      var recurText = 'Recurring';
      if (event.recurringSchedule) {
        recurText += ' \u00B7 ' + event.recurringSchedule.replace(/-/g, ' ');
      }
      recurEl.textContent = recurText;
      tags.appendChild(recurEl);
    }

    if (event.status && event.status !== 'confirmed') {
      var statusEl = document.createElement('span');
      statusEl.className = 'tag tag-status';
      statusEl.textContent = event.status;
      tags.appendChild(statusEl);
    }

    if (event.registrationStatus && event.registrationStatus !== 'unknown') {
      var regEl = document.createElement('span');
      regEl.className = 'tag tag-registration';
      regEl.textContent = event.registrationStatus;
      tags.appendChild(regEl);
    }

    if (tags.childElementCount > 0) card.appendChild(tags);

    return card;
  }

  function renderListView() {
    eventsContainer.textContent = '';
    if (filteredEvents.length === 0) {
      noEventsEl.hidden = false;
      noEventsEl.textContent = 'No events match your filters.';
      return;
    }
    noEventsEl.hidden = true;
    filteredEvents.forEach(function (event) {
      eventsContainer.appendChild(createEventCard(event));
    });
  }

  // --- Map View ---
  var leafletLoaded = false;
  var leafletLoadPromise = null;
  var mapInstance = null;
  var mapMarkers = [];
  var venueCoords = null;
  var venueCoordsPromise = null;

  function loadLeaflet() {
    if (leafletLoaded) return Promise.resolve();
    if (leafletLoadPromise) return leafletLoadPromise;
    leafletLoadPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
      s.crossOrigin = '';
      s.onload = function () { leafletLoaded = true; resolve(); };
      s.onerror = function () { reject(new Error('Failed to load Leaflet')); };
      document.head.appendChild(s);
    });
    return leafletLoadPromise;
  }

  function loadVenueCoords() {
    if (venueCoords) return Promise.resolve(venueCoords);
    if (venueCoordsPromise) return venueCoordsPromise;
    venueCoordsPromise = fetch('data/venues.json')
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (data) { venueCoords = data || {}; return venueCoords; })
      .catch(function () { venueCoords = {}; return venueCoords; });
    return venueCoordsPromise;
  }

  function venueKey(event) {
    // Normalize the address the same way geocode.py does.
    var addr = event.address || '';
    if (!addr) return null;
    return addr.replace(/&#8217;/g, '’').trim().replace(/ {2}/g, ' ');
  }

  function groupEventsByVenue(events) {
    var groups = {};
    events.forEach(function (ev) {
      var key = venueKey(ev);
      if (!key) return;
      if (!groups[key]) {
        groups[key] = {
          key: key,
          address: ev.address,
          location: ev.location,
          events: []
        };
      }
      groups[key].events.push(ev);
    });
    return Object.keys(groups).map(function (k) { return groups[k]; });
  }

  function renderMapView() {
    // Both the venue coords file and Leaflet are needed.
    Promise.all([loadLeaflet(), loadVenueCoords()])
      .then(function () { drawMap(); })
      .catch(function (err) {
        mapNote.textContent = 'Could not load map: ' + err.message;
      });
  }

  function drawMap() {
    if (!window.L) return;

    if (!mapInstance) {
      mapInstance = L.map('map', { scrollWheelZoom: false }).setView([37.5407, -77.4360], 11);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(mapInstance);
    }

    mapMarkers.forEach(function (m) { mapInstance.removeLayer(m); });
    mapMarkers = [];

    var groups = groupEventsByVenue(filteredEvents);
    var missing = [];
    var bounds = [];

    groups.forEach(function (group) {
      var coords = venueCoords[group.key];
      if (!coords || coords.lat == null || coords.lng == null) {
        missing.push(group);
        return;
      }
      var marker = L.marker([coords.lat, coords.lng]).addTo(mapInstance);
      marker.bindPopup(buildVenuePopup(group), { maxWidth: 320, autoPan: true });
      marker.on('mouseover', function () { marker.openPopup(); });
      mapMarkers.push(marker);
      bounds.push([coords.lat, coords.lng]);
    });

    if (bounds.length === 1) {
      mapInstance.setView(bounds[0], 13);
    } else if (bounds.length > 1) {
      mapInstance.fitBounds(bounds, { padding: [40, 40], maxZoom: 13 });
    }

    var msg = [];
    if (groups.length === 0) {
      msg.push('No mappable events match your filters.');
    } else if (bounds.length === 0) {
      msg.push('None of the matching events have geocoded venues yet.');
    } else if (missing.length > 0) {
      var names = missing.map(function (g) { return g.location || g.address; }).join(', ');
      msg.push(missing.length + ' venue(s) not yet on the map: ' + names);
    }
    mapNote.textContent = msg.join(' ');

    // Force a redraw — Leaflet sizes itself based on the container at init
    // time, so if the view was hidden when we initialized, tiles can show
    // up cropped until invalidateSize() kicks in.
    setTimeout(function () { mapInstance.invalidateSize(); }, 0);
  }

  function buildVenuePopup(group) {
    var root = document.createElement('div');
    root.className = 'map-popup';

    var heading = document.createElement('h4');
    heading.className = 'map-popup-title';
    heading.textContent = group.location || group.address;
    root.appendChild(heading);

    if (group.address && group.location) {
      var addr = document.createElement('div');
      addr.className = 'map-popup-address';
      addr.textContent = group.address;
      root.appendChild(addr);
    }

    var list = document.createElement('ul');
    list.className = 'map-popup-events';
    group.events
      .slice()
      .sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); })
      .slice(0, 6)
      .forEach(function (ev) {
        var li = document.createElement('li');
        var when = document.createElement('span');
        when.className = 'map-popup-when';
        when.textContent = formatDate(ev.date) + (ev.startTime ? ' · ' + formatTime(ev.startTime) : '');
        var link = safeHref(ev.url);
        var title = link
          ? Object.assign(document.createElement('a'), {
              href: link, target: '_blank', rel: 'noopener noreferrer', textContent: ev.title
            })
          : Object.assign(document.createElement('span'), { textContent: ev.title });
        li.appendChild(when);
        li.appendChild(document.createTextNode(' — '));
        li.appendChild(title);
        list.appendChild(li);
      });
    root.appendChild(list);

    if (group.events.length > 6) {
      var more = document.createElement('div');
      more.className = 'map-popup-more';
      more.textContent = '+ ' + (group.events.length - 6) + ' more';
      root.appendChild(more);
    }
    return root;
  }

  // --- Calendar View ---
  function renderCalendarView() {
    calGridBody.textContent = '';
    calDayEvents.hidden = true;

    var monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    calMonthLabel.textContent = monthNames[calendarMonth] + ' ' + calendarYear;

    var firstDay = new Date(calendarYear, calendarMonth, 1);
    var startDow = firstDay.getDay();
    var daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();

    // Previous month padding
    var prevMonthDays = new Date(calendarYear, calendarMonth, 0).getDate();
    for (var p = startDow - 1; p >= 0; p--) {
      var pDay = prevMonthDays - p;
      var pCell = createCalCell(pDay, true, null);
      calGridBody.appendChild(pCell);
    }

    // Current month days
    var todayString = todayStr();
    for (var d = 1; d <= daysInMonth; d++) {
      var dateStr = calendarYear + '-' +
        String(calendarMonth + 1).padStart(2, '0') + '-' +
        String(d).padStart(2, '0');
      var isToday = dateStr === todayString;
      var dayEvents = filteredEvents.filter(function (e) {
        return e.date === dateStr;
      });
      var cell = createCalCell(d, false, dayEvents);
      if (isToday) cell.classList.add('today');
      if (dateStr === selectedCalDay) cell.classList.add('selected');
      cell.setAttribute('data-date', dateStr);
      cell.addEventListener('click', function () {
        var dt = this.getAttribute('data-date');
        selectedCalDay = dt;
        renderCalendarView();
        showCalDayEvents(dt);
      });
      calGridBody.appendChild(cell);
    }

    // Next month padding
    var totalCells = startDow + daysInMonth;
    var remaining = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
    for (var n = 1; n <= remaining; n++) {
      var nCell = createCalCell(n, true, null);
      calGridBody.appendChild(nCell);
    }

    // If a day was selected, show its events
    if (selectedCalDay) {
      showCalDayEvents(selectedCalDay);
    }
  }

  function createCalCell(day, otherMonth, events) {
    var cell = document.createElement('div');
    cell.className = 'cal-day';
    if (otherMonth) cell.classList.add('other-month');

    var num = document.createElement('div');
    num.className = 'cal-day-number';
    num.textContent = day;
    cell.appendChild(num);

    if (events && events.length > 0) {
      var dots = document.createElement('div');
      dots.className = 'cal-day-dots';
      var count = Math.min(events.length, 5);
      for (var i = 0; i < count; i++) {
        var dot = document.createElement('div');
        dot.className = 'cal-dot';
        dots.appendChild(dot);
      }
      cell.appendChild(dots);
    }

    return cell;
  }

  function showCalDayEvents(dateStr) {
    var dayEvents = filteredEvents.filter(function (e) {
      return e.date === dateStr;
    });
    calDayEventsList.textContent = '';
    if (dayEvents.length === 0) {
      calDayEvents.hidden = true;
      return;
    }
    calDayEvents.hidden = false;
    calDayTitle.textContent = formatDate(dateStr) + ' (' + dayEvents.length + ' event' + (dayEvents.length !== 1 ? 's' : '') + ')';
    dayEvents.forEach(function (event) {
      calDayEventsList.appendChild(createEventCard(event));
    });
  }

  // --- Event Bindings ---
  function bindEvents() {
    themeToggle.addEventListener('click', toggleTheme);

    // Close any open "Add to calendar" menu on outside click or Escape.
    document.addEventListener('click', closeAllAddToCalMenus);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeAllAddToCalMenus();
    });

    // Filters
    filterDanceStyle.addEventListener('change', function () {
      activeQuickFilter = null;
      updateQuickFilterButtons();
      applyFilters();
    });
    filterEventType.addEventListener('change', function () {
      activeQuickFilter = null;
      updateQuickFilterButtons();
      applyFilters();
    });
    filterLevel.addEventListener('change', function () {
      activeQuickFilter = null;
      updateQuickFilterButtons();
      applyFilters();
    });
    filterCost.addEventListener('change', function () {
      activeQuickFilter = null;
      updateQuickFilterButtons();
      applyFilters();
    });
    filterLocation.addEventListener('change', function () {
      activeQuickFilter = null;
      updateQuickFilterButtons();
      applyFilters();
    });

    // Quick filters
    document.querySelectorAll('.quick-filter-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var quick = this.getAttribute('data-quick');
        if (activeQuickFilter === quick) {
          activeQuickFilter = null;
        } else {
          activeQuickFilter = quick;
        }
        updateQuickFilterButtons();
        applyFilters();
      });
    });

    // View toggle
    document.querySelectorAll('.view-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        currentView = this.getAttribute('data-view');
        updateViewToggle();
        writeFiltersToHash();
        render();
      });
    });

    // Calendar navigation
    document.getElementById('cal-prev').addEventListener('click', function () {
      calendarMonth--;
      if (calendarMonth < 0) {
        calendarMonth = 11;
        calendarYear--;
      }
      selectedCalDay = null;
      renderCalendarView();
    });

    document.getElementById('cal-next').addEventListener('click', function () {
      calendarMonth++;
      if (calendarMonth > 11) {
        calendarMonth = 0;
        calendarYear++;
      }
      selectedCalDay = null;
      renderCalendarView();
    });

    // Hash change
    window.addEventListener('hashchange', function () {
      readFiltersFromHash();
      applyFilters();
    });
  }

  // --- Boot ---
  document.addEventListener('DOMContentLoaded', init);
})();
