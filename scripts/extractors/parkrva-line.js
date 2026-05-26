const events = [];
try {
  const sourceUrl = 'https://www.thepark.com/line-dancing/';
  const location = defaults.defaultLocation || 'The Park RVA';
  const address = defaults.defaultAddress || '1407 Cummings Drive, Richmond, VA 23220';

  // Grab all text content from the main content area
  const bodyText = document.body.innerText || '';

  // Try to find time info
  const timeMatch = bodyText.match(/(\d{1,2}(?::\d{2})?\s*(?:AM|PM|am|pm))/g);
  let startTime = '20:00';
  let endTime = null;
  if (timeMatch && timeMatch.length >= 1) {
    const parseTime = (t) => {
      const m = t.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM|am|pm)/i);
      if (!m) return null;
      let h = parseInt(m[1]);
      const min = m[2] ? m[2] : '00';
      const ampm = m[3].toUpperCase();
      if (ampm === 'PM' && h !== 12) h += 12;
      if (ampm === 'AM' && h === 12) h = 0;
      return `${String(h).padStart(2,'0')}:${min}`;
    };
    if (timeMatch[0]) startTime = parseTime(timeMatch[0]) || startTime;
    if (timeMatch[1]) endTime = parseTime(timeMatch[1]);
  }

  // Try to find cost
  let cost = 'Unknown';
  let costValue = null;
  const costMatch = bodyText.match(/\$\s*(\d+(?:\.\d{2})?)/i);
  if (costMatch) {
    cost = '$' + costMatch[1];
    costValue = parseFloat(costMatch[1]);
  } else if (/free/i.test(bodyText)) {
    cost = 'Free';
    costValue = 0;
  }

  // Try to find day of week for recurring schedule
  const days = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  let recurringSchedule = null;
  const lowerText = bodyText.toLowerCase();
  for (const day of days) {
    if (lowerText.includes('every ' + day) || lowerText.includes('each ' + day)) {
      recurringSchedule = 'every-' + day;
      break;
    }
  }
  if (!recurringSchedule) {
    // Check for just a day mention near 'line dancing'
    const lineDancingIdx = lowerText.indexOf('line dancing');
    if (lineDancingIdx !== -1) {
      const nearby = lowerText.slice(Math.max(0, lineDancingIdx - 200), lineDancingIdx + 200);
      for (const day of days) {
        if (nearby.includes(day)) {
          recurringSchedule = 'every-' + day;
          break;
        }
      }
    }
  }

  // Try to find explicit upcoming dates (e.g. "May 30" or "06/05")
  const today = new Date();
  const currentYear = today.getFullYear();
  const monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const datePattern = new RegExp('(' + monthNames.join('|') + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?', 'gi');
  const explicitDates = [];
  let dateMatch;
  while ((dateMatch = datePattern.exec(bodyText)) !== null) {
    const monthIdx = monthNames.indexOf(dateMatch[1].toLowerCase());
    if (monthIdx === -1) continue;
    const day = parseInt(dateMatch[2]);
    const year = dateMatch[3] ? parseInt(dateMatch[3]) : currentYear;
    const d = new Date(year, monthIdx, day);
    if (d >= today || (d >= new Date(today - 86400000))) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth()+1).padStart(2,'0');
      const dd = String(d.getDate()).padStart(2,'0');
      explicitDates.push(`${yyyy}-${mm}-${dd}`);
    }
  }

  // Also look for description
  let description = 'Line dancing event at The Park RVA.';
  const metaDesc = document.querySelector('meta[name="description"]');
  const ogDesc = document.querySelector('meta[property="og:description"]');
  const pageDesc = document.querySelector('.c-one-col--text p, .c-hero__subheadline, .event-description, .page-description');
  if (pageDesc && pageDesc.textContent.trim()) {
    description = pageDesc.textContent.trim();
  } else if (ogDesc && ogDesc.getAttribute('content')) {
    description = ogDesc.getAttribute('content');
  }

  const baseEvent = {
    source: defaults.source,
    sourceUrl,
    title: 'Line Dancing',
    startTime,
    endTime,
    location,
    address,
    cost,
    costValue,
    url: sourceUrl,
    description,
    danceStyles: ['line-dancing'],
    eventType: 'social',
    level: 'all-levels',
    status: 'confirmed',
    registrationStatus: 'unknown',
    recurring: true,
    recurringSchedule: recurringSchedule || 'weekly'
  };

  if (explicitDates.length > 0) {
    for (const date of explicitDates) {
      events.push(Object.assign({}, baseEvent, { date, recurring: explicitDates.length === 1 }));
    }
  } else {
    // No explicit dates found — emit one placeholder using today's date
    // so merge.py can project from the recurring schedule
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth()+1).padStart(2,'0');
    const dd = String(today.getDate()).padStart(2,'0');
    events.push(Object.assign({}, baseEvent, { date: `${yyyy}-${mm}-${dd}` }));
  }
} catch(e) {
  // swallow errors so we don't crash the pipeline
}
return events;