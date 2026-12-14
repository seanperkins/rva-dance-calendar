const events = [];
const source = defaults.source;
const sourceUrl = defaults.sourceUrl;
const defaultLocation = defaults.defaultLocation || 'The Dance Space';
const defaultAddress = defaults.defaultAddress || '6004 West Broad St, Richmond, VA 23230';

const now = new Date();
const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
const monthMap = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function inferYear(month, day, explicitYear) {
  if (explicitYear) return parseInt(explicitYear, 10);
  const cur = now.getFullYear();
  const cand = Date.UTC(cur, month - 1, day);
  return (todayUtc - cand) > 30 * 86400000 ? cur + 1 : cur;
}

function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseTime(t, fallbackPeriod) {
  if (!t) return null;
  const m = t.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const ap = (m[3] || fallbackPeriod || '').toLowerCase();
  if (!ap) return null;
  if (ap === 'pm' && h !== 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function parseTimeRange(text) {
  const m = text.match(/(\d{1,2}(?::\d{2})?)\s*(am|pm)?\s*[-–to]+\s*(\d{1,2}(?::\d{2})?)\s*(am|pm)/i);
  if (m) {
    const endPeriod = m[4].toLowerCase();
    return {
      startTime: parseTime(m[1] + (m[2] || endPeriod)),
      endTime: parseTime(m[3] + endPeriod),
    };
  }
  const single = text.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
  return { startTime: single ? parseTime(single[1]) : null, endTime: null };
}

function parseMonthDay(text) {
  const slash = text.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*[-–]\s*(.+)$/);
  if (slash) {
    const month = parseInt(slash[1], 10);
    const day = parseInt(slash[2], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const yr = slash[3] ? (slash[3].length === 2 ? 2000 + parseInt(slash[3], 10) : parseInt(slash[3], 10)) : inferYear(month, day);
      return { date: isoDate(yr, month, day), rest: slash[4].trim() };
    }
  }
  const named = text.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i);
  if (named) {
    const month = monthMap[named[1].toLowerCase()];
    const day = parseInt(named[2], 10);
    if (month && day >= 1 && day <= 31) {
      return { date: isoDate(inferYear(month, day, named[3]), month, day), rest: text };
    }
  }
  return null;
}

function getStyles(text) {
  const t = text.toLowerCase();
  const styles = [];
  if (t.includes('salsa')) styles.push('salsa');
  if (t.includes('bachata')) styles.push('bachata');
  if (t.includes('west coast swing') || t.includes('wcs') || t.includes('west coast')) styles.push('west-coast-swing');
  if (t.includes('lindy')) styles.push('lindy-hop');
  if (t.includes('east coast swing') || t.includes('ecs')) styles.push('east-coast-swing');
  if (t.includes('ballroom') || t.includes('waltz') || t.includes('cha cha') || t.includes('rumba') || t.includes('foxtrot') || t.includes('usa dance')) styles.push('ballroom');
  if (t.includes('tango')) styles.push('tango');
  if (t.includes('hustle')) styles.push('hustle');
  if (t.includes('contra')) styles.push('contra');
  if (t.includes('country') || t.includes('two step') || t.includes('two-step')) styles.push('two-step');
  if (t.includes('line danc')) styles.push('line-dancing');
  return styles.length ? [...new Set(styles)] : ['ballroom'];
}

function getCost(text, fallbackCost, fallbackVal) {
  if (/free\s+admission|\bfree\b/i.test(text) && !/\$\d/.test(text)) {
    return { cost: 'Free', costValue: 0 };
  }
  const nums = Array.from(text.matchAll(/\$(\d+(?:\.\d{2})?)/g)).map(m => parseFloat(m[1]));
  if (nums.length) {
    const min = Math.min(...nums);
    return { cost: nums.length > 1 ? `$${min}–$${Math.max(...nums)}` : `$${min}`, costValue: min };
  }
  return { cost: fallbackCost || 'See website', costValue: fallbackVal !== undefined ? fallbackVal : null };
}

const rawText = (document.body ? document.body.innerText : '').replace(/\u00a0/g, ' ');
const lines = rawText.split(/\n/).map(l => l.trim()).filter(Boolean);
const seenKeys = new Set();

function pushEvent(ev) {
  const key = `${ev.date}|${ev.startTime}|${ev.title.toLowerCase()}`;
  if (seenKeys.has(key)) return;
  seenKeys.add(key);
  events.push(ev);
}

// 1. Parse section-based schedules (Sunday Weekly Dance, Sunday 6pm Beginner Class, and Monthly Event blocks)
let mode = null;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/^Upcoming Dances\/DJs:?$/i.test(line)) { mode = 'sunday-dance'; continue; }
  if (/^Class Schedule:?$/i.test(line)) { mode = 'sunday-class'; continue; }
  if (/^_{5,}$/.test(line) || /^Monthly Events/i.test(line)) { mode = null; continue; }

  if (mode === 'sunday-dance' || mode === 'sunday-class') {
    const parsed = parseMonthDay(line);
    if (!parsed) continue;
    const isClass = mode === 'sunday-class';
    const title = isClass ? `Sunday Beginner Class: ${parsed.rest}` : `Sunday Weekly Dance — ${parsed.rest}`;
    pushEvent({
      source,
      sourceUrl,
      title,
      date: parsed.date,
      startTime: isClass ? '18:00' : '19:00',
      endTime: isClass ? '19:00' : '21:00',
      location: defaultLocation,
      address: defaultAddress,
      cost: isClass ? '$5' : '$10 (includes 6pm beginner class)',
      costValue: isClass ? 5 : 10,
      url: sourceUrl,
      description: isClass
        ? `${parsed.rest}. $5 Beginner Level 1 Ballroom/Latin/Swing drop-in class at The Dance Space.`
        : `${parsed.rest}. Weekly Sunday social dance at The Dance Space, 7pm–9pm.`,
      danceStyles: getStyles(parsed.rest),
      eventType: isClass ? 'class' : 'social',
      level: isClass ? 'beginner' : 'all-levels',
      status: 'confirmed',
      registrationStatus: 'available',
      recurring: true,
      recurringSchedule: 'every-sunday',
    });
  }
}

// 2. Parse separator-delimited Monthly Event detail blocks
const blocks = rawText.split(/_{8,}/).map(b => b.trim()).filter(Boolean);
for (const block of blocks) {
  if (/Upcoming Dances\/DJs|Class Schedule|Monthly Events \(see details below\)/i.test(block)) continue;
  const bLines = block.split(/\n/).map(l => l.trim()).filter(Boolean);
  if (bLines.length < 2) continue;

  // Find first line with a named month + day
  let dateIdx = -1;
  let dateParsed = null;
  for (let idx = 0; idx < Math.min(bLines.length, 6); idx++) {
    const p = parseMonthDay(bLines[idx]);
    if (p && !/^\d{1,2}\/\d{1,2}/.test(bLines[idx])) {
      dateIdx = idx;
      dateParsed = p;
      break;
    }
  }
  if (!dateParsed) continue;

  const title = bLines.slice(0, Math.max(1, dateIdx)).join(' ').replace(/^["“]|["”]$/g, '').replace(/\s+/g, ' ').trim();
  if (!title || title.length < 3 || title.length > 100) continue;

  const cancelled = /cancelled|canceled/i.test(bLines.slice(0, dateIdx + 2).join(' '));
  const timeSearch = bLines.slice(dateIdx, dateIdx + 5).join(' ');
  const { startTime, endTime } = parseTimeRange(timeSearch);
  if (!startTime) continue;

  const costInfo = getCost(block);
  const fullDesc = bLines.slice(dateIdx).join(' ').replace(/\s+/g, ' ').slice(0, 400);

  pushEvent({
    source,
    sourceUrl,
    title,
    date: dateParsed.date,
    startTime,
    endTime,
    location: defaultLocation,
    address: defaultAddress,
    cost: costInfo.cost,
    costValue: costInfo.costValue,
    url: sourceUrl,
    description: fullDesc,
    danceStyles: getStyles(title + ' ' + fullDesc),
    eventType: /workshop/i.test(title) ? 'workshop' : /class|lesson/i.test(title) && !/dance/i.test(title) ? 'class' : 'social',
    level: /beginner/i.test(title) ? 'beginner' : /intermediate/i.test(title) ? 'intermediate' : 'all-levels',
    status: cancelled ? 'cancelled' : 'confirmed',
    registrationStatus: 'available',
    recurring: false,
    recurringSchedule: null,
  });
}

// 3. Also check the "Monthly Events" summary block for any event without a full detail block (e.g. TDS Holiday Dance)
const summaryIdx = lines.findIndex(l => /^Monthly Events/i.test(l));
if (summaryIdx >= 0) {
  for (let i = summaryIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^_{5,}$/.test(line)) break;
    const next = lines[i + 1] || '';
    const dateP = parseMonthDay(next);
    if (!dateP) continue;
    const { startTime, endTime } = parseTimeRange(next);
    if (!startTime) continue;
    const title = line.replace(/^["“]|["”]$/g, '').trim();
    if (!title || /cancelled|canceled/i.test(next)) continue;
    const costInfo = getCost(lines[i + 2] || '');
    pushEvent({
      source,
      sourceUrl,
      title,
      date: dateP.date,
      startTime,
      endTime,
      location: defaultLocation,
      address: defaultAddress,
      cost: costInfo.cost,
      costValue: costInfo.costValue,
      url: sourceUrl,
      description: `${title} — ${next}`.slice(0, 300),
      danceStyles: getStyles(title + ' ' + next),
      eventType: 'social',
      level: 'all-levels',
      status: 'confirmed',
      registrationStatus: 'available',
      recurring: false,
      recurringSchedule: null,
    });
  }
}

return events;
