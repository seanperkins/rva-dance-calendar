const events = [];
const defaultLoc = defaults.defaultLocation || 'Arthur Murray Richmond';
const defaultAddr = defaults.defaultAddress || '3983 Deep Rock Rd, Richmond, VA 23233';

const monthMap = {
  january: '01', february: '02', march: '03', april: '04', may: '05', june: '06',
  july: '07', august: '08', september: '09', october: '10', november: '11', december: '12',
  jan: '01', feb: '02', mar: '03', apr: '04', jun: '06', jul: '07',
  aug: '08', sep: '09', sept: '09', oct: '10', nov: '11', dec: '12',
};

function parseTime24(t) {
  if (!t) return null;
  const m = t.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] || '00';
  const ap = m[3].toLowerCase();
  if (ap === 'pm' && h !== 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${min}`;
}

function parseDateStr(s) {
  if (!s) return null;
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  // "Monday, 14 December, 2026"
  const dmy = s.match(/(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/);
  if (dmy) {
    const mon = monthMap[dmy[2].toLowerCase()];
    if (mon) return `${dmy[3]}-${mon}-${String(parseInt(dmy[1], 10)).padStart(2, '0')}`;
  }
  // "December 14, 2026"
  const mdy = s.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (mdy) {
    const mon = monthMap[mdy[1].toLowerCase()];
    if (mon) return `${mdy[3]}-${mon}-${String(parseInt(mdy[2], 10)).padStart(2, '0')}`;
  }
  return null;
}

function guessDanceStyles(text) {
  const t = text.toLowerCase();
  const styles = [];
  if (t.includes('salsa')) styles.push('salsa');
  if (t.includes('bachata')) styles.push('bachata');
  if (t.includes('west coast swing') || t.includes('wcs')) styles.push('west-coast-swing');
  if (t.includes('lindy')) styles.push('lindy-hop');
  if (t.includes('swing')) styles.push('east-coast-swing');
  if (t.includes('tango')) styles.push('tango');
  if (t.includes('hustle')) styles.push('hustle');
  if (t.includes('two-step') || t.includes('two step') || t.includes('country')) styles.push('two-step');
  if (!styles.length || /ballroom|bronze|silver|gold|amalgamation|waltz|foxtrot|cha cha|rumba|latin/i.test(t)) {
    styles.push('ballroom');
  }
  return [...new Set(styles)];
}

function guessEventType(text) {
  const t = text.toLowerCase();
  if (t.includes('workshop') || t.includes('coaching')) return 'workshop';
  if (t.includes('party') || t.includes('social') || t.includes('ball') || t.includes('festival')) return 'social';
  if (t.includes('showcase') || t.includes('performance')) return 'performance';
  return 'class';
}

function guessLevel(text) {
  const t = text.toLowerCase();
  if (t.includes('all level')) return 'all-levels';
  if (t.includes('beginner') || t.includes('intro') || t.includes('new student')) return 'beginner';
  if (t.includes('bronze 2') || t.includes('bronze 3') || t.includes('silver') || t.includes('intermediate')) return 'intermediate';
  if (t.includes('gold') || t.includes('advanced')) return 'advanced';
  return 'all-levels';
}

const seen = new Set();
const items = document.querySelectorAll('.events-list .event-item-wrap .event-item, .event-popup .event-item');

for (const item of items) {
  try {
    const title = (item.querySelector('.event-title')?.textContent || '').trim();
    const dateRaw = (item.querySelector('.event-date')?.textContent || '').trim();
    const timeRaw = (item.querySelector('.event-time')?.textContent || '').trim();
    const locRaw = (item.querySelector('.event-location')?.textContent || '').trim();
    const desc = (item.querySelector('.event-intro')?.textContent || '').trim().replace(/\s+/g, ' ');

    const date = parseDateStr(dateRaw);
    const startTime = parseTime24(timeRaw);
    if (!title || !date || !startTime) continue;

    const dedupKey = `${date}|${startTime}|${title.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const combined = `${title} ${desc}`;
    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title,
      date,
      startTime,
      endTime: null,
      location: defaultLoc,
      address: locRaw || defaultAddr,
      cost: 'See website',
      costValue: null,
      url: defaults.sourceUrl,
      description: desc || `${title} at ${defaultLoc}.`,
      danceStyles: guessDanceStyles(combined),
      eventType: guessEventType(combined),
      level: guessLevel(combined),
      status: 'confirmed',
      registrationStatus: 'available',
      recurring: false,
      recurringSchedule: null,
    });
  } catch (e) {
    // skip malformed card
  }
}

return events;
