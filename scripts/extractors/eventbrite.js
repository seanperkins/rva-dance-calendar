const events = [];

function inRichmondMetro(address, location) {
  if (!address) return true;
  const text = String(address) + ' ' + String(location || '');
  if (/\b23[0-3]\d{2}\b/.test(text)) return true;
  if (/Richmond,?\s*VA|Henrico|Glen\s*Allen|Chesterfield|Mechanicsville|Midlothian/i.test(text)) return true;
  return false;
}

try {
  const styleMap = [
    ['salsa', 'salsa'], ['bachata', 'bachata'], ['kizomba', 'kizomba'],
    ['west coast swing', 'west-coast-swing'], ['wcs', 'west-coast-swing'],
    ['lindy hop', 'lindy-hop'], ['east coast swing', 'east-coast-swing'],
    ['ballroom', 'ballroom'], ['contra', 'contra'],
    ['two-step', 'two-step'], ['two step', 'two-step'],
    ['tango', 'tango'], ['zouk', 'zouk'], ['hustle', 'hustle'],
    ['line dance', 'line-dancing'], ['line dancing', 'line-dancing'],
    ['hip hop', 'hip-hop'], ['hip-hop', 'hip-hop'],
    ['blues', 'blues'], ['fusion', 'fusion'],
    ['carolina shag', 'carolina-shag']
  ];

  function getDanceStyles(text) {
    const lower = text.toLowerCase();
    const styles = [];
    for (const [keyword, style] of styleMap) {
      if (lower.includes(keyword) && !styles.includes(style)) styles.push(style);
    }
    return styles;
  }

  function getEventType(text) {
    const lower = text.toLowerCase();
    if (lower.includes('workshop')) return 'workshop';
    if (lower.includes('class') || lower.includes('lesson') || lower.includes('course')) return 'class';
    if (lower.includes('competition') || lower.includes('showcase') || lower.includes('performance') || lower.includes('show')) return 'performance';
    return 'social';
  }

  function getLevel(text) {
    const lower = text.toLowerCase();
    if (lower.includes('beginner')) return 'beginner';
    if (lower.includes('intermediate')) return 'intermediate';
    if (lower.includes('advanced')) return 'advanced';
    return 'all-levels';
  }

  // Eventbrite stores name as {text, html} or a plain string
  function extractString(val) {
    if (!val) return '';
    if (typeof val === 'string') return val;
    if (typeof val === 'object') return val.text || val.html || val.name || '';
    return String(val);
  }

  // Use brace-counting to extract a complete JSON object/array starting at index i in txt
  function extractJsonAt(txt, i) {
    const open = txt[i];
    const close = open === '{' ? '}' : ']';
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < txt.length; j++) {
      const c = txt[j];
      if (esc) { esc = false; continue; }
      if (c === '\\' && inStr) { esc = true; continue; }
      if (c === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (c === open || c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) return txt.slice(i, j + 1);
      }
    }
    return null;
  }

  function findEventsArray(obj, depth) {
    if (depth > 7 || !obj || typeof obj !== 'object') return null;
    if (Array.isArray(obj)) {
      if (obj.length > 0 && obj[0] && typeof obj[0] === 'object') {
        const f = obj[0];
        // Eventbrite events always have a start date and a name/title
        const hasStart = f.start || f.start_date || f.start_utc || f.starts_at;
        const hasName = f.name || f.title;
        if (hasStart && hasName) return obj;
        // Also accept id + name pattern (lighter check)
        if (f.id && hasName) return obj;
      }
      return null;
    }
    for (const key of ['results', 'events', 'items', 'data', 'search']) {
      if (obj[key]) {
        const found = findEventsArray(obj[key], depth + 1);
        if (found) return found;
      }
    }
    for (const key of Object.keys(obj)) {
      if (['results', 'events', 'items', 'data', 'search'].includes(key)) continue;
      const val = obj[key];
      if (!val || typeof val !== 'object') continue;
      const found = findEventsArray(val, depth + 1);
      if (found) return found;
    }
    return null;
  }

  // Extract JSON blobs from inline script tags using brace-counting (handles large objects)
  function extractInlineJsonObjects() {
    const out = [];
    for (const script of document.querySelectorAll('script:not([src])')) {
      const txt = script.textContent || '';

      // JSON-LD structured data
      if (script.type === 'application/ld+json') {
        try { out.push(JSON.parse(txt)); } catch(e) {}
        continue;
      }

      // Named window variable assignments
      const assignRe = /window\.([\w$]+)\s*=\s*([{[])/g;
      let m;
      while ((m = assignRe.exec(txt)) !== null) {
        const jsonStr = extractJsonAt(txt, m.index + m[0].length - 1);
        if (jsonStr) {
          try { out.push(JSON.parse(jsonStr)); } catch(e) {}
        }
      }

      // Next.js __NEXT_DATA__ script tag
      if (script.id === '__NEXT_DATA__') {
        try { out.push(JSON.parse(txt)); } catch(e) {}
      }
    }
    return out;
  }

  function processEvent(ev) {
    const title = extractString(ev.name || ev.title);
    if (!title) return null;

    const rawStart = ev.start_date ||
      (ev.start && (ev.start.local || ev.start.utc || ev.start)) ||
      ev.start_utc || ev.starts_at || '';
    const startStr = typeof rawStart === 'object' ? (rawStart.local || rawStart.utc || '') : String(rawStart);
    const sm = startStr.match(/(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    if (!sm) return null;
    const date = sm[1], startTime = sm[2];

    const rawEnd = ev.end_date ||
      (ev.end && (ev.end.local || ev.end.utc || ev.end)) ||
      ev.end_utc || ev.ends_at || null;
    const endStr = rawEnd ? (typeof rawEnd === 'object' ? (rawEnd.local || rawEnd.utc || '') : String(rawEnd)) : '';
    const em = endStr.match(/[T ](\d{2}:\d{2})/);
    const endTime = em ? em[1] : null;

    const venue = ev.primary_venue || ev.venue || {};
    const location = extractString(venue.name) || defaults.defaultLocation;
    const addr = venue.address || {};
    const address = [
      addr.address_1 || addr.localized_address_display || addr.streetAddress,
      addr.city || addr.addressLocality,
      addr.region || addr.addressRegion,
      addr.postal_code || addr.postalCode
    ].filter(Boolean).join(', ') || defaults.defaultAddress;

    let cost = 'Unknown', costValue = null, registrationStatus = 'unknown';
    const ta = ev.ticket_availability || ev.ticketAvailability;
    if (ta) {
      if (ta.is_free || ta.isFree) { cost = 'Free'; costValue = 0; }
      else {
        const mp = ta.minimum_ticket_price || ta.minimumTicketPrice;
        if (mp) {
          const pv = parseFloat(mp.major_value || mp.value || mp.display || '');
          if (!isNaN(pv)) { costValue = pv; cost = costValue === 0 ? 'Free' : '$' + costValue; }
        }
      }
      if (ta.is_sold_out || ta.isSoldOut) registrationStatus = 'sold-out';
      else if (ta.has_available_tickets || ta.hasAvailableTickets) registrationStatus = 'available';
    } else if (ev.is_free) {
      cost = 'Free'; costValue = 0;
    }

    const eventUrl = ev.url || (ev.id ? 'https://www.eventbrite.com/e/' + ev.id : defaults.sourceUrl);
    const descRaw = ev.summary || (ev.description && extractString(ev.description)) || '';
    const desc = String(descRaw).replace(/<[^>]+>/g, '').substring(0, 300);

    const combined = title + ' ' + desc;
    const danceStyles = getDanceStyles(combined);
    if (danceStyles.length === 0 && !combined.toLowerCase().match(/\bdance\b/)) return null;
    if (danceStyles.length === 0) danceStyles.push('other');
    if (!inRichmondMetro(address, location)) return null;

    return {
      source: defaults.source,
      sourceUrl: eventUrl,
      title, date, startTime, endTime,
      location, address, cost, costValue,
      url: eventUrl, description: desc,
      danceStyles,
      eventType: getEventType(combined),
      level: getLevel(combined),
      status: 'confirmed',
      registrationStatus,
      recurring: false,
      recurringSchedule: null
    };
  }

  let serverEvents = null;

  // Check global window variables (including Next.js __NEXT_DATA__)
  for (const name of ['__SERVER_DATA__', '__INITIAL_DATA__', '__REDUX_STATE__', '__NEXT_DATA__', '__discovery_data__', 'serverData']) {
    try {
      if (window[name]) {
        serverEvents = findEventsArray(window[name], 0);
        if (serverEvents && serverEvents.length > 0) break;
      }
    } catch(e) {}
  }

  // Parse inline script JSON blobs with brace-counting (fixes broken lazy regex)
  if (!serverEvents || serverEvents.length === 0) {
    for (const obj of extractInlineJsonObjects()) {
      const found = findEventsArray(obj, 0);
      if (found && found.length > 0) { serverEvents = found; break; }
    }
  }

  if (serverEvents && serverEvents.length > 0) {
    for (const ev of serverEvents) {
      try {
        const event = processEvent(ev);
        if (event) events.push(event);
      } catch(e) {}
    }
  }

  // Fallback: DOM card scraping
  if (events.length === 0) {
    const cardSelectors = [
      '[data-testid="search-event-card-rectangle"]',
      '[data-testid*="event-card"]',
      '[data-event-id]',
      '[class*="DiscoverHorizontalEventCard"]',
      '[class*="HorizontalEventCard"]',
      '[class*="VerticalEventCard"]',
      '.eds-event-card-content',
      '[class*="EventCard"]',
      '[class*="event-card"]',
    ];
    let cards = [];
    for (const sel of cardSelectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length > 0) { cards = found; break; }
    }
    if (cards.length === 0) {
      cards = Array.from(document.querySelectorAll('article')).filter(
        a => a.querySelector('a[href*="/e/"]')
      );
    }
    for (const card of cards) {
      try {
        const linkEl = card.querySelector('a[href*="eventbrite.com/e/"]') ||
                       card.querySelector('a[href*="/e/"]') ||
                       card.closest('a[href*="/e/"]');
        const eventUrl = linkEl ? linkEl.href.split('?')[0] : defaults.sourceUrl;
        const titleEl = card.querySelector('[class*="title" i], [class*="name" i], [data-testid*="title"], h2, h3, h4');
        const title = titleEl ? titleEl.textContent.trim() : '';
        if (!title) continue;
        let date = '', startTime = '';
        const timeEl = card.querySelector('time[datetime]');
        if (timeEl) {
          const dt = timeEl.getAttribute('datetime') || '';
          const sm = dt.match(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
          if (sm) { date = sm[1]; startTime = sm[2]; }
        }
        if (!date) continue;
        const locationEl = card.querySelector('[class*="location" i], [class*="venue" i]');
        const location = locationEl ? locationEl.textContent.trim() : defaults.defaultLocation;
        const combined = title + ' ' + card.textContent;
        const danceStyles = getDanceStyles(combined);
        if (danceStyles.length === 0 && !combined.toLowerCase().match(/\bdance\b/)) continue;
        if (danceStyles.length === 0) danceStyles.push('other');
        if (!inRichmondMetro(defaults.defaultAddress, location)) continue;
        events.push({
          source: defaults.source,
          sourceUrl: eventUrl,
          title, date, startTime, endTime: null,
          location, address: defaults.defaultAddress,
          cost: 'Unknown', costValue: null,
          url: eventUrl, description: '',
          danceStyles,
          eventType: getEventType(combined),
          level: getLevel(combined),
          status: 'confirmed',
          registrationStatus: 'unknown',
          recurring: false,
          recurringSchedule: null
        });
      } catch(e) {}
    }
  }
} catch(e) {}
return events;
