const events = [];
const now = new Date();
const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

const months = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7,
  aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const MONTH_PAT = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)';

function parseTime(str) {
  if (!str) return null;
  const m = str.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const mer = m[3].toLowerCase();
  if (mer === 'pm' && h !== 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function inferYear(monthNum, dayNum, explicitYear, contextYear) {
  if (explicitYear) return parseInt(explicitYear, 10);
  if (contextYear) return contextYear;
  const curYear = now.getFullYear();
  const candidate = Date.UTC(curYear, monthNum - 1, dayNum);
  // Roll forward to next year if the month/day is more than 30 days in the past.
  const year = (todayUtc - candidate) > 30 * 86400000 ? curYear + 1 : curYear;
  return year;
}

function parseDate(str, contextYear) {
  if (!str) return null;
  const re = new RegExp(`\\b(${MONTH_PAT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[,\\s]+(\\d{4}))?`, 'i');
  const m = str.match(re);
  if (!m) return null;
  const mo = months[m[1].toLowerCase()];
  if (!mo) return null;
  const day = parseInt(m[2], 10);
  const yr = inferYear(mo, day, m[3], contextYear);
  return `${yr}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getEventTitle(div) {
  if (div.querySelector(':scope > div')) return null;
  const text = div.textContent.replace(/\u00a0/g, ' ').trim().replace(/\s+/g, ' ');
  if (!text || text.length < 3 || text.length > 100) return null;

  let isTitleSize = false;
  for (const b of div.querySelectorAll(':scope > b')) {
    const bStyle = b.getAttribute('style') || '';
    if (/font-size:\s*large/i.test(bStyle)) { isTitleSize = true; break; }
    for (const s of b.querySelectorAll(':scope > span')) {
      if (/font-size:\s*medium/i.test(s.getAttribute('style') || '')) { isTitleSize = true; break; }
    }
    if (isTitleSize) break;
  }
  if (!isTitleSize) {
    for (const s of div.querySelectorAll(':scope > span')) {
      if (/font-size:\s*medium/i.test(s.getAttribute('style') || '') && s.querySelector(':scope > b')) {
        isTitleSize = true; break;
      }
    }
  }

  if (!isTitleSize) return null;
  if (div.querySelector('u')) return null;
  if (/yoga|burlesque|scarlet|jacqueline/i.test(text)) return null;
  if (/^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}\s+classes:?$/i.test(text)) {
    return null;
  }

  return text.replace(/\s*just added!?\s*/gi, '').replace(/🌻/g, '').trim();
}

let pageLocation = 'RVA Swing';
let pageAddress = '6114 Lakeside Ave Suite C, Henrico, VA 23228';
const contactWidget = document.querySelector('#Text3 .widget-content');
if (contactWidget) {
  const lines = contactWidget.innerHTML
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map(l => l.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    if (/\d{5}/.test(lines[i]) && /\d+\s+\w/.test(lines[i]) && /VA|Virginia/i.test(lines[i])) {
      pageAddress = lines[i];
      if (i > 0 && lines[i - 1].length > 2 && lines[i - 1].length < 60) pageLocation = lines[i - 1];
      break;
    }
  }
}

const location = defaults.defaultLocation || pageLocation;
const address = defaults.defaultAddress || pageAddress;

const postBody = document.querySelector('.post-body');
if (!postBody) return events;

const postTitleEl = document.querySelector('h3.post-title a');
const postUrl = postTitleEl ? postTitleEl.href : defaults.sourceUrl;

const allDivs = Array.from(postBody.querySelectorAll('div'));
const sections = [];
let cur = null;
let headingYear = null;

for (const div of allDivs) {
  const rawText = div.textContent.replace(/\u00a0/g, ' ').trim();
  const yrHeading = rawText.match(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\s+classes/i);
  if (yrHeading) {
    headingYear = parseInt(yrHeading[1], 10);
    if (cur) { sections.push(cur); cur = null; }
    continue;
  }
  if (/classes\s*&\s*events\s*from\s*our\s*renters/i.test(rawText)) {
    if (cur) { sections.push(cur); cur = null; }
    break;
  }
  const title = getEventTitle(div);
  if (title) {
    if (cur) sections.push(cur);
    cur = { title, contextYear: headingYear, divs: [div] };
  } else if (cur) {
    cur.divs.push(div);
  }
}
if (cur) sections.push(cur);

const startDateRe = new RegExp(`starting\\s+(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\\s+)?${MONTH_PAT}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:[,\\s]+\\d{4})?`, 'i');
const anyDateRe = new RegExp(`(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\\s+)?${MONTH_PAT}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:[,\\s]+\\d{4})?`, 'i');

for (const section of sections) {
  try {
    const sectionText = section.divs.map(d => d.textContent).join('\n').replace(/\u00a0/g, ' ');

    let date = null;
    const startM = sectionText.match(startDateRe);
    if (startM) date = parseDate(startM[0], section.contextYear);
    if (!date) {
      const dateM = sectionText.match(anyDateRe);
      if (dateM) date = parseDate(dateM[0], section.contextYear);
    }
    if (!date) continue;

    const timePat = /(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*[-\u2013to]+\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;
    const timeMatch = sectionText.match(timePat);
    let startTime = timeMatch ? parseTime(timeMatch[1]) : null;
    const endTime = timeMatch ? parseTime(timeMatch[2]) : null;
    if (!startTime) {
      const singleT = sectionText.match(/(?:at|from)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
      if (singleT) startTime = parseTime(singleT[1]);
    }
    if (!startTime) continue;

    let cost = 'See website';
    let costValue = null;
    const costNums = Array.from(sectionText.matchAll(/\$(\d+(?:\.\d{2})?)/g)).map(m => parseFloat(m[1]));
    if (costNums.length > 0) {
      costValue = Math.min(...costNums);
      const unique = Array.from(new Set(costNums)).sort((a, b) => a - b);
      cost = unique.length > 1 ? 'sliding scale $' + unique.join('/$') : '$' + unique[0];
    } else if (/\bfree\b/i.test(sectionText)) {
      cost = 'Free';
      costValue = 0;
    }

    let eventType = 'social';
    if (/\b(?:class|series|lesson)\b/i.test(section.title + ' ' + sectionText.slice(0, 200))) eventType = 'class';
    else if (/\bworkshop\b/i.test(section.title)) eventType = 'workshop';

    const fullText = section.title + ' ' + sectionText;
    const danceStyles = [];
    if (/balboa|shag/i.test(fullText)) danceStyles.push('east-coast-swing');
    if (/lindy|jazz/i.test(fullText)) danceStyles.push('lindy-hop');
    if (!danceStyles.includes('lindy-hop') && /swing/i.test(fullText)) danceStyles.push('lindy-hop');
    if (danceStyles.includes('lindy-hop') && !danceStyles.includes('east-coast-swing')) danceStyles.push('east-coast-swing');
    if (danceStyles.length === 0) danceStyles.push('lindy-hop', 'east-coast-swing');

    let level = 'all-levels';
    if (/\b(?:beginner|intro)\b/i.test(section.title + ' ' + sectionText.slice(0, 120))) level = 'beginner';
    else if (/\b(?:intermediate|improver|continuing)\b/i.test(section.title + ' ' + sectionText.slice(0, 150))) level = 'intermediate';
    else if (/\badvanced\b/i.test(section.title)) level = 'advanced';

    let eventUrl = postUrl || defaults.sourceUrl;
    for (let di = 0; di < section.divs.length; di++) {
      const link = section.divs[di].querySelector('a[href]');
      if (link && link.href && /rvaswing\.blogspot\.com/i.test(link.href)) {
        eventUrl = link.href;
        break;
      }
    }
    if (!eventUrl) eventUrl = defaults.sourceUrl;

    let recurring = false;
    let recurringSchedule = null;
    const dayPlural = sectionText.match(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)s\s+at\b/i);
    const everyDay = sectionText.match(/every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i);
    if (everyDay) {
      recurring = true;
      recurringSchedule = 'every-' + everyDay[1].toLowerCase();
    } else if (dayPlural && /\b(?:4|6)\s*week\s+series\b/i.test(sectionText)) {
      recurring = false;
    }

    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title: section.title,
      date,
      startTime,
      endTime,
      location,
      address,
      cost,
      costValue,
      url: eventUrl,
      description: sectionText.slice(0, 300).trim().replace(/\s+/g, ' '),
      danceStyles,
      eventType,
      level,
      status: 'confirmed',
      registrationStatus: 'available',
      recurring,
      recurringSchedule,
    });
  } catch (e) {
    // skip malformed section
  }
}

return events;
