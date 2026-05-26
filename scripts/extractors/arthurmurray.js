const events = [];
const sourceId = defaults.source || 'arthurmurray';
const sourceUrl = defaults.sourceUrl || 'https://arthurmurrayrichmond.com/event-calendar/';
const defaultLocation = defaults.defaultLocation || 'Arthur Murray Dance Studio Richmond';
const defaultAddress = defaults.defaultAddress || '3983 Deep Rock Rd, Richmond, VA 23233';

function parseTime(str) {
  if (!str) return null;
  try {
    const s = str.trim();
    const m = s.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (!m) {
      const m2 = s.match(/(\d{1,2})\s*(am|pm)/i);
      if (!m2) return null;
      let h = parseInt(m2[1]);
      const ap = m2[2].toLowerCase();
      if (ap === 'pm' && h !== 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      return String(h).padStart(2,'0') + ':00';
    }
    let h = parseInt(m[1]);
    const min = m[2];
    const ap = m[3] ? m[3].toLowerCase() : null;
    if (ap === 'pm' && h !== 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return String(h).padStart(2,'0') + ':' + min;
  } catch(e) { return null; }
}

function parseDate(str) {
  if (!str) return null;
  try {
    const s = str.trim();
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[0];
    const mdy = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (mdy) {
      const mo = String(parseInt(mdy[1])).padStart(2,'0');
      const dy = String(parseInt(mdy[2])).padStart(2,'0');
      return mdy[3] + '-' + mo + '-' + dy;
    }
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const mo = String(d.getMonth()+1).padStart(2,'0');
      const dy = String(d.getDate()).padStart(2,'0');
      return y + '-' + mo + '-' + dy;
    }
    return null;
  } catch(e) { return null; }
}

function inferDanceStyles(title, desc) {
  const text = (title + ' ' + desc).toLowerCase();
  const styles = [];
  if (/salsa/.test(text)) styles.push('salsa');
  if (/bachata/.test(text)) styles.push('bachata');
  if (/tango/.test(text)) styles.push('tango');
  if (/swing|lindy|jive/.test(text)) styles.push('east-coast-swing');
  if (/waltz|foxtrot|quickstep|viennese/.test(text)) styles.push('ballroom');
  if (/cha.?cha/.test(text)) styles.push('ballroom');
  if (/rumba/.test(text)) styles.push('ballroom');
  if (/bolero|mambo|samba/.test(text)) styles.push('ballroom');
  if (/hustle/.test(text)) styles.push('hustle');
  if (/two.?step/.test(text)) styles.push('two-step');
  if (/west.?coast/.test(text)) styles.push('west-coast-swing');
  if (styles.length === 0) styles.push('ballroom');
  return [...new Set(styles)];
}

function inferEventType(title, desc) {
  const text = (title + ' ' + desc).toLowerCase();
  if (/workshop/.test(text)) return 'workshop';
  if (/performance|showcase|show/.test(text)) return 'performance';
  if (/social|party|mixer|dance night/.test(text)) return 'social';
  return 'class';
}

function inferLevel(title, desc) {
  const text = (title + ' ' + desc).toLowerCase();
  if (/beginner|intro|newcomer|new student/.test(text)) return 'beginner';
  if (/intermediate/.test(text)) return 'intermediate';
  if (/advanced/.test(text)) return 'advanced';
  return 'all-levels';
}

function parseCost(text) {
  if (!text) return { cost: 'Contact for pricing', costValue: null };
  const t = text.trim();
  if (/free/i.test(t)) return { cost: 'Free', costValue: 0 };
  const m = t.match(/\$(\d+(?:\.\d{2})?)/);
  if (m) return { cost: t, costValue: parseFloat(m[1]) };
  return { cost: t, costValue: null };
}

function makeEvent(title, date, startTime, endTime, url, description, costText) {
  const { cost, costValue } = parseCost(costText);
  return {
    source: sourceId,
    sourceUrl: url || sourceUrl,
    title,
    date,
    startTime: startTime || '19:00',
    endTime: endTime || null,
    location: defaultLocation,
    address: defaultAddress,
    cost,
    costValue,
    url: url || sourceUrl,
    description: description || '',
    danceStyles: inferDanceStyles(title, description || ''),
    eventType: inferEventType(title, description || ''),
    level: inferLevel(title, description || ''),
    status: 'confirmed',
    registrationStatus: 'unknown',
    recurring: false,
    recurringSchedule: null
  };
}

const DATE_RE = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+\d{4}/i;
const TIME_RANGE_RE = /(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;
const SINGLE_TIME_RE = /(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;

function extractTimesFromText(text) {
  let startTime = null, endTime = null;
  const range = text.match(TIME_RANGE_RE);
  if (range) {
    startTime = parseTime(range[1]);
    endTime = parseTime(range[2]);
  } else {
    const single = text.match(SINGLE_TIME_RE);
    if (single) startTime = parseTime(single[1]);
  }
  return { startTime, endTime };
}

// Strategy 1: The Events Calendar (tribe_events)
const tribeItems = document.querySelectorAll('article.type-tribe_events, .tribe-events-list article, .tribe-event');
for (const item of tribeItems) {
  try {
    const titleEl = item.querySelector('.tribe-event-url, .tribe-events-list-event-title a, h2 a, h3 a');
    const title = titleEl ? titleEl.textContent.trim() : null;
    if (!title) continue;
    const url = titleEl ? titleEl.href : sourceUrl;
    const dateEl = item.querySelector('abbr.tribe-events-abbr, time[datetime], .tribe-event-date-start');
    const dateStr = dateEl ? (dateEl.getAttribute('datetime') || dateEl.getAttribute('title') || dateEl.textContent.trim()) : null;
    const date = parseDate(dateStr);
    if (!date) continue;
    const scheduleEl = item.querySelector('.tribe-events-schedule, .tribe-event-schedule-details');
    const scheduleText = scheduleEl ? scheduleEl.textContent.trim() : '';
    const { startTime, endTime } = extractTimesFromText(scheduleText);
    const descEl = item.querySelector('.tribe-events-list-event-description p, .tribe-event-description');
    const description = descEl ? descEl.textContent.trim() : '';
    const costEl = item.querySelector('.tribe-ticket-cost, .tribe-events-divider');
    events.push(makeEvent(title, date, startTime || '19:00', endTime, url, description, costEl ? costEl.textContent.trim() : ''));
  } catch(e) {}
}

// Strategy 2: MetaSlider rendered slides with caption text
if (events.length === 0) {
  const slides = document.querySelectorAll(
    '.metaslider .slides li, .metaslider-wrap li, .flexslider .slides li, ' +
    '.ms-slide, .nivo-wrap .nivo-slice, [id^="metaslider_"] li'
  );
  for (const slide of slides) {
    try {
      const captionEl = slide.querySelector('.ms-caption, .caption, figcaption, .nivo-caption, p');
      const imgEl = slide.querySelector('img');
      const captionText = captionEl ? captionEl.textContent.trim() : '';
      const altText = imgEl ? (imgEl.getAttribute('alt') || imgEl.getAttribute('title') || '') : '';
      const fullText = captionText || altText;
      if (!fullText || fullText.length < 10) continue;
      const dateMatch = fullText.match(DATE_RE);
      if (!dateMatch) continue;
      const date = parseDate(dateMatch[0]);
      if (!date) continue;
      const titleLine = fullText.split(/[\n\r]/)[0].trim().substring(0, 100) || 'Arthur Murray Event';
      const { startTime, endTime } = extractTimesFromText(fullText);
      events.push(makeEvent(titleLine, date, startTime || '19:00', endTime, sourceUrl, fullText, ''));
    } catch(e) {}
  }
}

// Strategy 3: FullCalendar event links
if (events.length === 0) {
  const fcItems = document.querySelectorAll('.fc-event, .fc-event-container a, .fc-daygrid-event');
  for (const item of fcItems) {
    try {
      const titleEl = item.querySelector('.fc-event-title, .fc-title');
      const title = titleEl ? titleEl.textContent.trim() : item.textContent.trim();
      if (!title) continue;
      const dateCell = item.closest('[data-date]');
      const dateStr = dateCell ? dateCell.getAttribute('data-date') : null;
      const date = parseDate(dateStr);
      if (!date) continue;
      events.push(makeEvent(title, date, '19:00', null, item.href || sourceUrl, '', ''));
    } catch(e) {}
  }
}

// Strategy 4: JSON-LD structured data
if (events.length === 0) {
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const data = JSON.parse(script.textContent);
      const items = Array.isArray(data) ? data : (data['@graph'] ? data['@graph'] : [data]);
      for (const item of items) {
        if (item['@type'] === 'Event' || item['@type'] === 'DanceEvent') {
          const title = item.name;
          if (!title) continue;
          const date = parseDate(item.startDate);
          if (!date) continue;
          const startTime = parseTime(item.startDate) || '19:00';
          const endTime = item.endDate ? parseTime(item.endDate) : null;
          const url = item.url || item['@id'] || sourceUrl;
          const description = item.description || '';
          const offers = item.offers || {};
          const price = Array.isArray(offers) ? offers[0] : offers;
          const costText = price ? (price.price === 0 ? 'Free' : (price.price ? '$' + price.price : '')) : '';
          events.push(makeEvent(title, date, startTime, endTime, url, description, costText));
        }
      }
    } catch(e) {}
  }
}

// Strategy 5: WPBakery / generic event rows
if (events.length === 0) {
  const rows = document.querySelectorAll(
    '.wpb_wrapper .event-row, .wpb_wrapper .event-item, .vc_row .event, ' +
    '[class*="event-listing"], [class*="calendar-event"], [class*="event-card"]'
  );
  for (const row of rows) {
    try {
      const titleEl = row.querySelector('h2, h3, h4, .event-title, strong');
      const title = titleEl ? titleEl.textContent.trim() : null;
      if (!title) continue;
      const dateEl = row.querySelector('time, .event-date, [class*="date"]');
      const dateStr = dateEl ? (dateEl.getAttribute('datetime') || dateEl.textContent.trim()) : null;
      const date = parseDate(dateStr);
      if (!date) continue;
      const linkEl = row.querySelector('a');
      const url = linkEl ? linkEl.href : sourceUrl;
      const descEl = row.querySelector('p, .event-description');
      const description = descEl ? descEl.textContent.trim() : '';
      events.push(makeEvent(title, date, '19:00', null, url, description, ''));
    } catch(e) {}
  }
}

// Strategy 6: Any table-based calendar
if (events.length === 0) {
  const tables = document.querySelectorAll('table.calendar, table[class*="event"], .calendar-table');
  for (const table of tables) {
    const cells = table.querySelectorAll('td[data-date], td.has-events');
    for (const cell of cells) {
      try {
        const dateStr = cell.getAttribute('data-date') || cell.getAttribute('data-day');
        const date = parseDate(dateStr);
        if (!date) continue;
        for (const link of cell.querySelectorAll('a')) {
          const title = link.textContent.trim();
          if (!title) continue;
          events.push(makeEvent(title, date, '19:00', null, link.href, '', ''));
        }
      } catch(e) {}
    }
  }
}

// Strategy 7: Any text block containing date patterns with event-like titles
if (events.length === 0) {
  const blocks = document.querySelectorAll(
    '.main-content p, .main-content li, .wpb_wrapper p, .wpb_wrapper li, ' +
    '.entry-content p, .entry-content li, .wpb_text_column p'
  );
  for (const block of blocks) {
    try {
      const text = block.textContent.trim();
      if (!text || text.length < 15) continue;
      const dateMatch = text.match(DATE_RE);
      if (!dateMatch) continue;
      const date = parseDate(dateMatch[0]);
      if (!date) continue;
      const { startTime, endTime } = extractTimesFromText(text);
      const linkEl = block.querySelector('a');
      const url = linkEl ? linkEl.href : sourceUrl;
      const title = (linkEl ? linkEl.textContent.trim() : '') || text.split(/[\n\r]/)[0].trim().substring(0, 80);
      if (!title || title.length < 5) continue;
      events.push(makeEvent(title, date, startTime || '19:00', endTime, url, text, ''));
    } catch(e) {}
  }
}

// Strategy 8: Any anchor tag whose URL is on arthurmurrayrichmond.com and whose
// parent text contains a date — catches manually-linked event pages
if (events.length === 0) {
  const allLinks = document.querySelectorAll('a[href*="arthurmurrayrichmond.com"], a[href^="/"]');
  for (const link of allLinks) {
    try {
      const text = link.textContent.trim();
      if (!text || text.length < 5 || text.length > 120) continue;
      const parent = link.closest('p, li, div') || link.parentElement;
      if (!parent) continue;
      const parentText = parent.textContent;
      const dateMatch = parentText.match(DATE_RE);
      if (!dateMatch) continue;
      const date = parseDate(dateMatch[0]);
      if (!date) continue;
      const { startTime, endTime } = extractTimesFromText(parentText);
      events.push(makeEvent(text, date, startTime || '19:00', endTime, link.href, '', ''));
    } catch(e) {}
  }
}

return events;
