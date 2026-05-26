const events = [];

function parseTime(str) {
  if (!str) return null;
  const iso = str.match(/T(\d{2}):(\d{2})/);
  if (iso) return `${iso[1]}:${iso[2]}`;
  const m = str.trim().match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const mer = m[3].toLowerCase();
  if (mer === 'pm' && h !== 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function parseDate(str) {
  if (!str) return null;
  const isodt = str.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isodt) return isodt[1];
  const iso = str.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const months = {january:'01',february:'02',march:'03',april:'04',may:'05',june:'06',july:'07',august:'08',september:'09',october:'10',november:'11',december:'12',jan:'01',feb:'02',mar:'03',apr:'04',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};
  const m = str.match(/(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?[,\s]+(\d{4})/i);
  if (m) {
    const mo = months[m[1].toLowerCase()];
    if (mo) return `${m[3]}-${mo}-${String(parseInt(m[2])).padStart(2, '0')}`;
  }
  return null;
}

function inferStyles(text) {
  const t = text.toLowerCase();
  const styles = [];
  if (/salsa/.test(t)) styles.push('salsa');
  if (/bachata/.test(t)) styles.push('bachata');
  if (/kizomba/.test(t)) styles.push('kizomba');
  if (/ballroom/.test(t)) styles.push('ballroom');
  if (/tango/.test(t)) styles.push('tango');
  if (/hustle/.test(t)) styles.push('hustle');
  if (/merengue|cumbia|cha.?cha|mambo/.test(t)) styles.push('other');
  return styles.length > 0 ? [...new Set(styles)] : ['salsa'];
}

function inferEventType(text) {
  const t = text.toLowerCase();
  if (/workshop/.test(t)) return 'workshop';
  if (/\bclass\b|\blesson\b/.test(t)) return 'class';
  if (/performance|show/.test(t)) return 'performance';
  return 'social';
}

function inferLevel(text) {
  const t = text.toLowerCase();
  if (/beginner/.test(t)) return 'beginner';
  if (/intermediate/.test(t)) return 'intermediate';
  if (/advanced/.test(t)) return 'advanced';
  return 'all-levels';
}

function parseCost(text) {
  if (!text) return { cost: 'See website', costValue: null };
  const t = (text || '').toLowerCase().trim();
  if (/\bfree\b/.test(t)) return { cost: 'Free', costValue: 0 };
  const m = text.match(/\$\s*(\d+(?:\.\d{2})?)/);
  if (m) return { cost: `$${m[1]}`, costValue: parseFloat(m[1]) };
  return { cost: text.substring(0, 50), costValue: null };
}

function buildEvent(title, rawStart, rawEnd, desc, slug, locName, locAddr, costText, costVal) {
  const date = parseDate(String(rawStart || ''));
  if (!title || !date) return null;
  const startTime = parseTime(String(rawStart || '')) || '';
  const endTime = rawEnd ? parseTime(String(rawEnd)) : null;
  const url = slug
    ? (slug.startsWith('http') ? slug : `https://www.rvadance.net/event-details/${slug}`)
    : defaults.sourceUrl;
  const combined = String(title) + ' ' + String(desc || '');
  return {
    source: defaults.source,
    sourceUrl: defaults.sourceUrl,
    title: String(title),
    date,
    startTime,
    endTime,
    location: locName || defaults.defaultLocation,
    address: locAddr || defaults.defaultAddress,
    cost: costText || 'See website',
    costValue: costVal != null ? costVal : null,
    url,
    description: String(desc || '').substring(0, 300),
    danceStyles: inferStyles(combined),
    eventType: inferEventType(combined),
    level: inferLevel(combined),
    status: 'confirmed',
    registrationStatus: 'unknown',
    recurring: false,
    recurringSchedule: null
  };
}

// Strategy 1: JSON-LD structured data
try {
  const ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of ldScripts) {
    try {
      const data = JSON.parse(script.textContent);
      const items = [];
      if (Array.isArray(data)) items.push(...data);
      else if (data['@graph']) items.push(...data['@graph']);
      else items.push(data);
      for (const item of items) {
        if (item['@type'] !== 'Event') continue;
        const title = item.name || item.title || '';
        const desc = item.description || '';
        const url = item.url || item['@id'] || defaults.sourceUrl;
        const loc = (item.location && item.location.name) || defaults.defaultLocation;
        const addrObj = item.location && item.location.address;
        const addr = addrObj && addrObj.streetAddress
          ? `${addrObj.streetAddress}, ${addrObj.addressLocality || 'Richmond'}, VA ${addrObj.postalCode || ''}`.trim()
          : defaults.defaultAddress;
        const offerPrice = item.offers && item.offers.price;
        let costText = 'See website', costVal = null;
        if (offerPrice === 0 || offerPrice === '0') { costText = 'Free'; costVal = 0; }
        else if (offerPrice != null) { costText = `$${offerPrice}`; costVal = parseFloat(offerPrice); }
        const avail = item.offers && item.offers.availability;
        const ev = buildEvent(title, item.startDate, item.endDate, desc, url, loc, addr, costText, costVal);
        if (ev) {
          ev.registrationStatus = (avail && avail.includes('InStock')) ? 'available' : 'unknown';
          events.push(ev);
        }
      }
    } catch(e) {}
  }
} catch(e) {}

// Strategy 2: Wix warmup data — handles both flat and scheduling.config nesting
if (events.length === 0) {
  try {
    const warmupEl = document.getElementById('wix-warmup-data');
    if (warmupEl) {
      const warmup = JSON.parse(warmupEl.textContent);
      const seen = new Set();

      function extractCost(obj) {
        if (obj.isFree === true || obj.price === 0 || obj.price === '0') return { costText: 'Free', costVal: 0 };
        if (obj.price) return { costText: `$${obj.price}`, costVal: parseFloat(obj.price) };
        // ticketingInfo.lowestTicketPrice pattern (modern Wix Events)
        const lp = obj.ticketingInfo && obj.ticketingInfo.lowestTicketPrice;
        if (lp != null) {
          const v = lp.value != null ? lp.value : lp;
          if (v === 0 || v === '0') return { costText: 'Free', costVal: 0 };
          if (v) return { costText: `$${v}`, costVal: parseFloat(v) };
        }
        // registration.initialType FREE pattern
        if (obj.registration && obj.registration.initialType === 'FREE') return { costText: 'Free', costVal: 0 };
        return { costText: 'See website', costVal: null };
      }

      function findWixEvents(obj, depth) {
        if (!obj || typeof obj !== 'object' || depth > 15) return;
        if (Array.isArray(obj)) { obj.forEach(function(v) { findWixEvents(v, depth + 1); }); return; }

        const title = obj.title || obj.name || obj.eventName || '';

        // Modern Wix Events: dates under scheduling.config
        const sched = obj.scheduling && obj.scheduling.config;
        const rawStart = obj.startDate || obj.start || obj.dateStart || obj.scheduledStartTime ||
                         (sched && sched.startDate) || '';
        const rawEnd = obj.endDate || obj.end || obj.dateEnd ||
                       (sched && sched.endDate) || '';

        if (title && rawStart) {
          const date = parseDate(String(rawStart));
          if (date) {
            const dedupeKey = title + date;
            if (!seen.has(dedupeKey)) {
              seen.add(dedupeKey);
              const desc = obj.description || obj.shortDescription || obj.excerpt || '';
              const slug = obj.slug || obj.eventUrl || obj.url || '';
              const locName = (obj.location && obj.location.name) || defaults.defaultLocation;
              const locAddr = (obj.location && (obj.location.address || obj.location.formattedAddress)) || defaults.defaultAddress;
              const { costText, costVal } = extractCost(obj);
              const ev = buildEvent(title, rawStart, rawEnd, desc, slug, locName, locAddr, costText, costVal);
              if (ev) events.push(ev);
            }
          }
        }

        Object.values(obj).forEach(function(v) { findWixEvents(v, depth + 1); });
      }
      findWixEvents(warmup, 0);
    }
  } catch(e) {}
}

// Strategy 3: Wix Events DOM selectors — expanded for modern Wix versions
if (events.length === 0) {
  try {
    const selectors = [
      '[data-hook="ev-list-event"]',
      '[data-hook="event-list-item"]',
      '[data-testid="ev-list-event"]',
      '[data-testid="event-list-item"]',
      '[class*="EventListItem"]',
      '[class*="listItem_root"]',
      '[class*="event-list-item"]',
      '[class*="EventCard"]',
      '[class*="eventCard"]',
      '[class*="eventsWidget"] li',
      '[class*="events-list"] li',
      'article[class*="event" i]',
      'li[class*="event" i]'
    ];
    let eventEls = [];
    for (const sel of selectors) {
      try {
        const found = Array.from(document.querySelectorAll(sel));
        if (found.length > 0) { eventEls = found; break; }
      } catch(e) {}
    }
    for (const el of eventEls) {
      try {
        const titleEl = el.querySelector('[data-hook="ev-list-title"], [data-hook*="title"], [class*="title" i], h2, h3, h4');
        const dateEl = el.querySelector('[data-hook="ev-list-date"], [data-hook*="date"], time, [class*="date" i]');
        const linkEl = el.querySelector('a[href]');
        const costEl = el.querySelector('[class*="price" i], [data-hook*="price"], [class*="ticket" i]');
        const descEl = el.querySelector('[data-hook="ev-list-description"], [class*="description" i], [class*="summary" i]');
        const title = titleEl ? titleEl.textContent.trim() : '';
        const dateAttr = dateEl ? (dateEl.getAttribute('datetime') || '') : '';
        const dateText = dateEl ? dateEl.textContent.trim() : '';
        const costRaw = costEl ? costEl.textContent.trim() : '';
        const desc = descEl ? descEl.textContent.trim() : '';
        const url = linkEl ? linkEl.href : defaults.sourceUrl;
        const date = parseDate(dateAttr) || parseDate(dateText);
        if (!title || !date) continue;
        // Try time range from the date text block
        const timeRng = dateText.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
        const startTime = timeRng ? (parseTime(timeRng[1]) || '') : (parseTime(dateAttr) || '');
        const endTime = timeRng ? parseTime(timeRng[2]) : null;
        const costParsed = parseCost(costRaw);
        const combined = title + ' ' + desc;
        events.push({
          source: defaults.source,
          sourceUrl: defaults.sourceUrl,
          title,
          date,
          startTime,
          endTime,
          location: defaults.defaultLocation,
          address: defaults.defaultAddress,
          cost: costParsed.cost,
          costValue: costParsed.costValue,
          url,
          description: desc.substring(0, 300),
          danceStyles: inferStyles(combined),
          eventType: inferEventType(combined),
          level: inferLevel(combined),
          status: 'confirmed',
          registrationStatus: 'unknown',
          recurring: false,
          recurringSchedule: null
        });
      } catch(e) {}
    }
  } catch(e) {}
}

return events;
