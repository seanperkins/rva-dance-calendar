const events = [];
const source = defaults.source;
const sourceUrl = defaults.sourceUrl;
const defaultLocation = defaults.defaultLocation || 'The Dance Space';
const defaultAddress = defaults.defaultAddress || '';

const monthMap = {january:1,february:2,march:3,april:4,may:5,june:6,july:7,august:8,september:9,october:10,november:11,december:12,jan:1,feb:2,mar:3,apr:4,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};

function parseTime(t) {
  if (!t) return null;
  const m = t.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!m) return null;
  let h = parseInt(m[1]), min = m[2] ? parseInt(m[2]) : 0, ap = m[3].toLowerCase();
  if (ap === 'pm' && h !== 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return String(h).padStart(2,'0') + ':' + String(min).padStart(2,'0');
}

function parseDate(s) {
  if (!s) return null;
  const stripped = s.replace(/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s*/i, '');
  const m = stripped.match(/(\w+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i);
  if (!m) return null;
  const month = monthMap[m[1].toLowerCase()];
  if (!month) return null;
  const day = parseInt(m[2]);
  const year = m[3] ? parseInt(m[3]) : new Date().getFullYear();
  return year + '-' + String(month).padStart(2,'0') + '-' + String(day).padStart(2,'0');
}

function getStyles(text) {
  const t = text.toLowerCase();
  const styles = [];
  if (t.includes('salsa')) styles.push('salsa');
  if (t.includes('bachata')) styles.push('bachata');
  if (t.includes('kizomba')) styles.push('kizomba');
  if (t.includes('west coast swing') || t.includes('wcs')) styles.push('west-coast-swing');
  if (t.includes('lindy')) styles.push('lindy-hop');
  if (t.includes('east coast swing') || t.includes('ecs')) styles.push('east-coast-swing');
  if (t.includes('ballroom')) styles.push('ballroom');
  if (t.includes('tango')) styles.push('tango');
  if (t.includes('zouk')) styles.push('zouk');
  if (t.includes('hustle')) styles.push('hustle');
  if (t.includes('contra')) styles.push('contra');
  if (t.includes('two step') || t.includes('two-step')) styles.push('two-step');
  if (t.includes('blues')) styles.push('blues');
  if (t.includes('fusion')) styles.push('fusion');
  if (t.includes('hip hop') || t.includes('hip-hop')) styles.push('hip-hop');
  if (t.includes('line danc') || t.includes('line-danc')) styles.push('line-dancing');
  return styles.length ? styles : ['other'];
}

function getType(text) {
  const t = text.toLowerCase();
  if (t.includes('workshop')) return 'workshop';
  if (t.includes('class') || t.includes('lesson')) return 'class';
  if (t.includes('performance') || t.includes('show')) return 'performance';
  return 'social';
}

function getLevel(text) {
  const t = text.toLowerCase();
  if (t.includes('beginner')) return 'beginner';
  if (t.includes('intermediate')) return 'intermediate';
  if (t.includes('advanced')) return 'advanced';
  return 'all-levels';
}

function getCost(text) {
  const m = text.match(/\$(\d+(?:\.\d{2})?)/);
  if (m) return { cost: '$' + m[1], costValue: parseFloat(m[1]) };
  if (/free/i.test(text)) return { cost: 'Free', costValue: 0 };
  return { cost: 'See website', costValue: null };
}

// Collect lines: skip container elements whose children also carry content classes,
// then split each element's text by newlines so multi-event paragraphs are handled.
const lines = [];
const seen = new Set();
const contentEls = Array.from(document.querySelectorAll('.zfr3Q, .OmQG5e, .JYVBee, .duRjpb'));
for (const el of contentEls) {
  if (el.querySelector('.zfr3Q, .OmQG5e, .JYVBee, .duRjpb')) continue;
  const raw = el.textContent ? el.textContent.trim() : '';
  if (!raw) continue;
  for (const line of raw.split(/\n/)) {
    const t = line.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    lines.push(t);
  }
}

// Fallback: parse full body text when the above selectors match nothing
if (lines.length === 0) {
  const bodyText = document.body ? document.body.innerText : '';
  for (const line of bodyText.split(/\n/)) {
    const t = line.trim();
    if (t.length > 2 && !seen.has(t)) {
      seen.add(t);
      lines.push(t);
    }
  }
}

const DATE_RE = /(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}/i;
const TIME_RE = /(\d{1,2}(?::\d{2})?\s*[ap]m)/i;

let currentDate = null;

for (const text of lines) {
  try {
    const hasDate = DATE_RE.test(text);
    const hasTime = TIME_RE.test(text);

    if (hasDate) {
      const d = parseDate(text);
      if (d) currentDate = d;
      // If this line is only a date header (no time), move on
      if (!hasTime) continue;
      // Otherwise fall through — the same line also describes an event
    }

    if (!hasTime || !currentDate) continue;

    const timeMatch = text.match(TIME_RE);
    if (!timeMatch) continue;
    const startTime = parseTime(timeMatch[1]);
    if (!startTime) continue;

    const rangeMatch = text.match(/(\d{1,2}(?::\d{2})?\s*[ap]m)\s*[-–to]+\s*(\d{1,2}(?::\d{2})?\s*[ap]m)/i);
    const endTime = rangeMatch ? parseTime(rangeMatch[2]) : null;

    let title = text
      .replace(/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s*/i, '')
      .replace(/(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?\s*/i, '')
      .replace(/(\d{1,2}(?::\d{2})?\s*[ap]m\s*[-–to]*\s*\d{0,2}(?::\d{2})?\s*(?:[ap]m)?)/gi, '')
      .replace(/^[-–:,|\s]+/, '')
      .replace(/[-–:,|\s]+$/, '')
      .trim();
    if (!title || title.length < 2) title = text.substring(0, 80).trim();

    const costInfo = getCost(text);
    const combined = title + ' ' + text;

    events.push({
      source: source,
      sourceUrl: sourceUrl,
      title: title,
      date: currentDate,
      startTime: startTime,
      endTime: endTime,
      location: defaultLocation,
      address: defaultAddress,
      cost: costInfo.cost,
      costValue: costInfo.costValue,
      url: sourceUrl,
      description: text,
      danceStyles: getStyles(combined),
      eventType: getType(combined),
      level: getLevel(combined),
      status: 'confirmed',
      registrationStatus: 'unknown',
      recurring: false,
      recurringSchedule: null
    });
  } catch(e) {
    // skip malformed lines
  }
}

return events;
