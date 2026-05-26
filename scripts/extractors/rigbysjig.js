const events = [];
const sourceId = defaults.source || 'rigbysjig';
const sourceUrl = defaults.sourceUrl || 'https://rigbysjig.com/pages/calendar.php';
const defaultLocation = defaults.defaultLocation || "Rigby's Jig Dance Studio";
const defaultAddress = defaults.defaultAddress || '2880 Mountain Road, Glen Allen, Virginia 23060';

try {
  // Try to find calendar/event table rows or divs
  const rows = document.querySelectorAll('table tr, .event, .calendar-event, .cal-event, [class*="event"]');
  
  rows.forEach(row => {
    try {
      const text = row.textContent?.trim();
      if (!text || text.length < 10) return;
      
      // Skip header rows
      const tag = row.tagName?.toLowerCase();
      if (tag === 'tr') {
        const cells = row.querySelectorAll('td');
        if (cells.length < 2) return;
        
        const cellTexts = Array.from(cells).map(c => c.textContent?.trim() || '');
        
        // Try to parse date from first or second cell
        let dateStr = null;
        let title = null;
        let timeStr = null;
        
        for (let i = 0; i < cellTexts.length; i++) {
          const t = cellTexts[i];
          const dateMatch = t.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s*\d{4})/i);
          if (dateMatch && !dateStr) {
            dateStr = dateMatch[1];
          }
          const timeMatch = t.match(/(\d{1,2}:\d{2}\s*(?:am|pm)?)/i);
          if (timeMatch && !timeStr) {
            timeStr = timeMatch[1];
          }
        }
        
        // Find the most descriptive cell as title
        title = cellTexts.find(t => t.length > 5 && !t.match(/^\d{1,2}[\/\-]/)) || cellTexts[0];
        
        if (!dateStr || !title) return;
        
        let parsedDate = null;
        try {
          const d = new Date(dateStr);
          if (!isNaN(d.getTime())) {
            parsedDate = d.toISOString().split('T')[0];
          }
        } catch (e) { return; }
        
        if (!parsedDate) return;
        
        let startTime = '19:00';
        let endTime = null;
        if (timeStr) {
          const timeParts = timeStr.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
          if (timeParts) {
            let hours = parseInt(timeParts[1]);
            const mins = timeParts[2];
            const ampm = (timeParts[3] || '').toLowerCase();
            if (ampm === 'pm' && hours < 12) hours += 12;
            if (ampm === 'am' && hours === 12) hours = 0;
            startTime = `${String(hours).padStart(2,'0')}:${mins}`;
          }
        }
        
        const link = row.querySelector('a');
        const url = link?.href || sourceUrl;
        
        // Detect dance styles
        const lowerTitle = title.toLowerCase();
        const danceStyles = [];
        if (lowerTitle.includes('swing') || lowerTitle.includes('lindy')) danceStyles.push('east-coast-swing');
        if (lowerTitle.includes('lindy hop')) { danceStyles.splice(danceStyles.indexOf('east-coast-swing'), 1); danceStyles.push('lindy-hop'); }
        if (lowerTitle.includes('salsa')) danceStyles.push('salsa');
        if (lowerTitle.includes('bachata')) danceStyles.push('bachata');
        if (lowerTitle.includes('tango')) danceStyles.push('tango');
        if (lowerTitle.includes('ballroom')) danceStyles.push('ballroom');
        if (lowerTitle.includes('line danc')) danceStyles.push('line-dancing');
        if (lowerTitle.includes('west coast')) danceStyles.push('west-coast-swing');
        if (lowerTitle.includes('contra')) danceStyles.push('contra');
        if (danceStyles.length === 0) danceStyles.push('other');
        
        const lowerFull = text.toLowerCase();
        let eventType = 'social';
        if (lowerFull.includes('class') || lowerFull.includes('lesson')) eventType = 'class';
        if (lowerFull.includes('workshop')) eventType = 'workshop';
        if (lowerFull.includes('performance') || lowerFull.includes('show')) eventType = 'performance';
        
        let level = 'all-levels';
        if (lowerFull.includes('beginner')) level = 'beginner';
        else if (lowerFull.includes('intermediate')) level = 'intermediate';
        else if (lowerFull.includes('advanced')) level = 'advanced';
        
        let cost = '';
        let costValue = null;
        const costMatch = text.match(/\$([\d\.]+)/);
        if (costMatch) {
          costValue = parseFloat(costMatch[1]);
          cost = `$${costMatch[1]}`;
        } else if (lowerFull.includes('free')) {
          cost = 'Free';
          costValue = 0;
        }
        
        events.push({
          source: sourceId,
          sourceUrl,
          title: title.substring(0, 200),
          date: parsedDate,
          startTime,
          endTime,
          location: defaultLocation,
          address: defaultAddress,
          cost,
          costValue,
          url,
          description: text.substring(0, 300),
          danceStyles,
          eventType,
          level,
          status: 'confirmed',
          registrationStatus: 'unknown',
          recurring: false,
          recurringSchedule: null
        });
      }
    } catch (e) {}
  });
} catch (e) {}

// If nothing found from calendar table, fall back to known recurring event from homepage
if (events.length === 0) {
  // Compute next few Thursdays from today
  const today = new Date();
  for (let i = 0; i < 4; i++) {
    const d = new Date(today);
    const dayOfWeek = d.getDay();
    const daysUntilThursday = (4 - dayOfWeek + 7) % 7 || 7;
    d.setDate(d.getDate() + daysUntilThursday + (i * 7));
    const dateStr = d.toISOString().split('T')[0];
    events.push({
      source: sourceId,
      sourceUrl: 'https://rigbysjig.com/pages/calendar.php',
      title: '$5 Dance Party',
      date: dateStr,
      startTime: '19:30',
      endTime: '21:00',
      location: defaultLocation,
      address: defaultAddress,
      cost: '$5',
      costValue: 5,
      url: 'https://rigbysjig.com/pages/calendar.php',
      description: '$5 Dance Party every Thursday 7:30 to 9pm at Rigby\'s Jig Dance Studio',
      danceStyles: ['other'],
      eventType: 'social',
      level: 'all-levels',
      status: 'confirmed',
      registrationStatus: 'unknown',
      recurring: true,
      recurringSchedule: 'every-thursday'
    });
  }
}

return events;