const events = [];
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

  // Search an object for the first array that looks like Eventbrite event records
  function findEventsArray(obj, depth) {
    if (depth > 4 || !obj || typeof obj !== 'object') return null;
    if (Array.isArray(obj)) {
      if (obj.length > 0 && obj[0] && (obj[0].name || obj[0].title) && (obj[0].id || obj[0].url)) return obj;
      return null;
    }
    // Prioritise well-known keys
    for (const key of ['results', 'events', 'items', 'data']) {
      if (obj[key]) {
        const found = findEventsArray(obj[key], depth + 1);
        if (found) return found;
      }
    }
    // Fall back to scanning all keys
    for (const key of Object.keys(obj)) {
      if (['results', 'events', 'items', 'data'].includes(key)) continue;
      const found = findEventsArray(obj[key], depth + 1);
      if (found) return found;
    }
    return null;
  }

  let serverEvents = null;

  // Try known window globals
  for (const name of ['__SERVER_DATA__', '__INITIAL_DATA__', '__REDUX_STATE__', 'serverData']) {
    try {
      if (window[name]) {
        serverEvents = findEventsArray(window[name], 0);
        if (serverEvents && serverEvents.length > 0) break;
      }
    } catch(e) {}
  }

  // Fallback: scan inline script tags for a JSON blob containing event data
  if (!serverEvents) {
    try {
      for (const script of document.querySelectorAll('script:not([src])')) {
        const txt = script.textContent;
        if (!txt.includes('"name"') || !txt.includes('"start')) continue;
        // Match window.__SERVER_DATA__ = {...}
        const m = txt.match(/window\.__SERVER_DATA__\s*=\s*(\{[\s\S]+?\});\s*(?:window\.|<\/script>|$)/);
        if (m) {
          try {
            const parsed = JSON.parse(m[1]);
            serverEvents = findEventsArray(parsed, 0);
            if (serverEvents && serverEvents.length > 0) break;
          } catch(e) {}
        }
      }
    } catch(e) {}
  }

  if (serverEvents && serverEvents.length > 0) {
    for (const ev of serverEvents) {
      try {
        const title = ev.name || ev.title || '';
        if (!title) continue;
        const rawStart = ev.start_date || (ev.start && ev.start.local) || ev.start_utc || '';
        let date = '', startTime = '';
        const sm = rawStart.match(/(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
        if (sm) { date = sm[1]; startTime = sm[2]; }
        if (!date) continue;
        const rawEnd = ev.end_date || (ev.end && ev.end.local) || ev.end_utc || null;
        let endTime = null;
        const em = rawEnd && rawEnd.match(/[T ](\d{2}:\d{2})/);
        if (em) endTime = em[1];
        const venue = ev.primary_venue || ev.venue || {};
        const location = venue.name || defaults.defaultLocation;
        const addr = venue.address || {};
        const address = [
          addr.address_1 || addr.streetAddress,
          addr.city || addr.addressLocality,
          addr.region || addr.addressRegion,
          addr.postal_code || addr.postalCode
        ].filter(Boolean).join(', ') || defaults.defaultAddress;
        let cost = 'Unknown', costValue = null, registrationStatus = 'unknown';
        const ta = ev.ticket_availability;
        if (ta) {
          if (ta.is_free) { cost = 'Free'; costValue = 0; }
          else if (ta.minimum_ticket_price) {
            const pv = parseFloat(ta.minimum_ticket_price.major_value || ta.minimum_ticket_price.value || '');
            if (!isNaN(pv)) { costValue = pv; cost = costValue === 0 ? 'Free' : '$' + costValue; }
          }
          if (ta.is_sold_out) registrationStatus = 'sold-out';
          else if (ta.has_available_tickets) registrationStatus = 'available';
        }
        const eventUrl = ev.url || ('https://www.eventbrite.com/e/' + ev.id);
        const desc = (ev.summary || (ev.description && ev.description.text) || '').replace(/<[^>]+>/g, '').substring(0, 300);
        const combined = title + ' ' + desc;
        const danceStyles = getDanceStyles(combined);
        if (danceStyles.length === 0 && !combined.toLowerCase().match(/\bdance\b/)) continue;
        if (danceStyles.length === 0) danceStyles.push('other');
        events.push({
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
        });
      } catch(e) {}
    }
  }

  // DOM fallback — Eventbrite uses CSS modules so match substring of class attribute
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
    // Last resort: articles that contain an eventbrite event link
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
