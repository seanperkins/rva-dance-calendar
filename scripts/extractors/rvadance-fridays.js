const events = [];

function parseTime(str) {
  if (!str) return null;
  const m = str.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!m) return null;
  let h = parseInt(m[1]);
  const min = m[2] ? parseInt(m[2]) : 0;
  const period = m[3].toLowerCase();
  if (period === 'pm' && h !== 12) h += 12;
  if (period === 'am' && h === 12) h = 0;
  return String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}

function parseCostValue(str) {
  if (!str) return null;
  if (/free/i.test(str)) return 0;
  const m = str.match(/\$?(\d+(?:\.\d{2})?)/);
  return m ? parseFloat(m[1]) : null;
}

function nextWeekday(dayOfWeek) {
  const today = new Date();
  let diff = dayOfWeek - today.getDay();
  if (diff <= 0) diff += 7;
  const d = new Date(today);
  d.setDate(today.getDate() + diff);
  return d.toISOString().split('T')[0];
}

try {
  const pageText = document.body.innerText || '';

  const timeRangeMatch = pageText.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*[-\u2013to]+\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
  let startTime = '20:00';
  let endTime = null;
  if (timeRangeMatch) {
    startTime = parseTime(timeRangeMatch[1]) || '20:00';
    endTime = parseTime(timeRangeMatch[2]);
  } else {
    const singleTime = pageText.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
    if (singleTime) startTime = parseTime(singleTime[1]) || '20:00';
  }

  const costMatch = pageText.match(/\$\d+(?:\.\d{2})?|\bfree\b/i);
  const costStr = costMatch ? costMatch[0] : null;
  const costValue = costStr ? parseCostValue(costStr) : null;

  let title = 'Friday Salsa Social';
  const headings = document.querySelectorAll('h1, h2, h3, [class*="heading"]');
  for (const h of headings) {
    const text = (h.textContent || '').trim();
    if (text.length > 3 && text.length < 100) {
      title = text;
      break;
    }
  }

  const paragraphs = document.querySelectorAll('[data-testid="richTextElement"] p, .wixui-rich-text p, article p, main p, [class*="richText"] p');
  const descParts = [];
  for (const p of paragraphs) {
    const text = (p.textContent || '').trim();
    if (text.length > 20 && descParts.length < 3) descParts.push(text);
  }
  const description = descParts.join(' ').trim() || 'Weekly Friday salsa social and dancing';

  const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  const fbEventLinks = Array.from(document.querySelectorAll('a[href*="facebook.com/events"]'));

  if (fbEventLinks.length > 0) {
    for (const link of fbEventLinks) {
      const container = link.closest('[data-testid="richTextElement"], .wixui-rich-text, article, section, [class*="richText"]');
      const containerText = container ? (container.innerText || '') : '';
      const dateMatch = containerText.match(/(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?/i);
      let dateStr = nextWeekday(5);
      if (dateMatch) {
        try {
          const monthKey = dateMatch[0].substring(0, 3).toLowerCase();
          const monthNum = months[monthKey];
          const day = parseInt(dateMatch[1]);
          const year = dateMatch[2] ? parseInt(dateMatch[2]) : new Date().getFullYear();
          if (monthNum !== undefined && day) {
            dateStr = new Date(year, monthNum, day).toISOString().split('T')[0];
          }
        } catch (e) {}
      }
      events.push({
        source: defaults.source,
        sourceUrl: defaults.sourceUrl,
        title: title,
        date: dateStr,
        startTime: startTime,
        endTime: endTime,
        location: defaults.defaultLocation,
        address: defaults.defaultAddress,
        cost: costStr || 'Unknown',
        costValue: costValue,
        url: defaults.sourceUrl,
        description: description,
        danceStyles: ['salsa'],
        eventType: 'social',
        level: 'all-levels',
        status: 'confirmed',
        registrationStatus: 'unknown',
        recurring: true,
        recurringSchedule: 'every-friday'
      });
    }
  } else {
    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title: title,
      date: nextWeekday(5),
      startTime: startTime,
      endTime: endTime,
      location: defaults.defaultLocation,
      address: defaults.defaultAddress,
      cost: costStr || 'Unknown',
      costValue: costValue,
      url: defaults.sourceUrl,
      description: description,
      danceStyles: ['salsa'],
      eventType: 'social',
      level: 'all-levels',
      status: 'confirmed',
      registrationStatus: 'unknown',
      recurring: true,
      recurringSchedule: 'every-friday'
    });
  }
} catch (e) {}

return events;