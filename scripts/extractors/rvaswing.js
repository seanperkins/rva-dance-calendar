const events = [];
const currentYear = new Date().getFullYear();

const months = {
  'january':'01','february':'02','march':'03','april':'04','may':'05','june':'06',
  'july':'07','august':'08','september':'09','october':'10','november':'11','december':'12',
  'jan':'01','feb':'02','mar':'03','apr':'04','jun':'06','jul':'07',
  'aug':'08','sep':'09','oct':'10','nov':'11','dec':'12'
};

function parseTime(str) {
  if (!str) return null;
  const m = str.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (!m) return null;
  let h = parseInt(m[1]);
  const min = m[2] ? parseInt(m[2]) : 0;
  const mer = m[3].toLowerCase();
  if (mer === 'pm' && h !== 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`;
}

function parseDate(str) {
  if (!str) return null;
  const m = str.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?(?:[,\s]+(\d{4}))?/i);
  if (!m) return null;
  const mo = months[m[1].toLowerCase()];
  if (!mo) return null;
  const day = String(parseInt(m[2])).padStart(2,'0');
  const yr = m[3] || currentYear;
  return `${yr}-${mo}-${day}`;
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

  return text.replace(/\s*just added!?\s*/gi, '').trim();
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
      if (i > 0 && lines[i-1].length > 2 && lines[i-1].length < 60) pageLocation = lines[i-1];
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

for (const div of allDivs) {
  const title = getEventTitle(div);
  if (title) {
    if (cur) sections.push(cur);
    cur = { title, divs: [div] };
  } else if (cur) {
    cur.divs.push(div);
  }
}
if (cur) sections.push(cur);

for (const section of sections) {
  try {
    const sectionText = section.divs.map(d => d.textContent).join('\n').replace(/\u00a0/g, ' ');

    let date = null;
    const startM = sectionText.match(/starting\s+(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:st|nd|rd|th)?/i);
    if (startM) date = parseDate(startM[0]);
    if (!date) {
      const dateM = sectionText.match(/(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:st|nd|rd|th)?/i);
      if (dateM) date = parseDate(dateM[0]);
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

    let cost = 'See website';
    let costValue = null;
    const costNums = Array.from(sectionText.matchAll(/\$(\d+(?:\.\d{2})?)/g)).map(function(m) { return parseFloat(m[1]); });
    if (costNums.length > 0) {
      costValue = Math.min.apply(null, costNums);
      const unique = Array.from(new Set(costNums)).sort(function(a, b) { return a - b; });
      cost = unique.length > 1 ? 'sliding scale $' + unique.join('/$') : '$' + unique[0];
    } else if (/\bfree\b/i.test(sectionText)) {
      cost = 'Free'; costValue = 0;
    }

    let eventType = 'social';
    if (/\b(?:class|series|lesson)\b/i.test(section.title + ' ' + sectionText.slice(0, 200))) eventType = 'class';
    else if (/\bworkshop\b/i.test(section.title)) eventType = 'workshop';

    const fullText = section.title + ' ' + sectionText;
    const danceStyles = [];
    if (/balboa/i.test(fullText)) danceStyles.push('east-coast-swing');
    if (/lindy/i.test(fullText)) danceStyles.push('lindy-hop');
    if (!danceStyles.includes('lindy-hop') && /swing/i.test(fullText)) danceStyles.push('lindy-hop');
    if (danceStyles.includes('lindy-hop') && !danceStyles.includes('east-coast-swing')) danceStyles.push('east-coast-swing');
    if (danceStyles.length === 0) danceStyles.push('lindy-hop', 'east-coast-swing');

    let level = 'all-levels';
    if (/\bbeginner\b/i.test(section.title)) level = 'beginner';
    else if (/\b(?:intermediate|improver)\b/i.test(section.title + ' ' + sectionText.slice(0, 150))) level = 'intermediate';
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

    const recurring = /every\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\bweekly\b/i.test(sectionText);
    let recurringSchedule = null;
    if (recurring) {
      const dayM = sectionText.match(/every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i);
      if (dayM) recurringSchedule = 'every-' + dayM[1].toLowerCase();
    }

    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title: section.title,
      date: date,
      startTime: startTime,
      endTime: endTime,
      location: location,
      address: address,
      cost: cost,
      costValue: costValue,
      url: eventUrl,
      description: sectionText.slice(0, 300).trim().replace(/\s+/g, ' '),
      danceStyles: danceStyles,
      eventType: eventType,
      level: level,
      status: 'confirmed',
      registrationStatus: 'available',
      recurring: recurring,
      recurringSchedule: recurringSchedule
    });
  } catch(e) {
    // skip malformed section
  }
}

return events;