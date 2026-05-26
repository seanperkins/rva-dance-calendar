const events = [];
const defaultLoc = defaults.defaultLocation || 'Arthur Murray Dance Studio Richmond';
const defaultAddr = defaults.defaultAddress || '3983 Deep Rock Rd, Richmond, VA 23233';

const parseTime24 = (t) => {
  if (!t) return null;
  const m = t.match(/(\d{1,2}):?(\d{2})?\s*(AM|PM)?/i);
  if (!m) return null;
  let h = parseInt(m[1]);
  const min = m[2] || '00';
  const ampm = (m[3] || '').toUpperCase();
  if (ampm === 'PM' && h < 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2,'0')}:${min}`;
};

const parseDateStr = (s) => {
  if (!s) return '';
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const mdy = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (mdy) return `${mdy[3]}-${String(mdy[1]).padStart(2,'0')}-${String(mdy[2]).padStart(2,'0')}`;
  const monthMap = {january:'01',february:'02',march:'03',april:'04',may:'05',june:'06',july:'07',august:'08',september:'09',october:'10',november:'11',december:'12',jan:'01',feb:'02',mar:'03',apr:'04',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};
  const written = s.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (written) {
    const mon = monthMap[written[1].toLowerCase()];
    if (mon) return `${written[3]}-${mon}-${String(parseInt(written[2])).padStart(2,'0')}`;
  }
  const writtenNoYear = s.match(/([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,|\s*$)/);
  if (writtenNoYear) {
    const mon = monthMap[writtenNoYear[1].toLowerCase()];
    if (mon) {
      const year = new Date().getFullYear();
      return `${year}-${mon}-${String(parseInt(writtenNoYear[2])).padStart(2,'0')}`;
    }
  }
  return '';
};

const guessDanceStyles = (text) => {
  const t = text.toLowerCase();
  const styles = [];
  if (t.includes('salsa')) styles.push('salsa');
  if (t.includes('bachata')) styles.push('bachata');
  if (t.includes('west coast swing') || t.includes('wcs')) styles.push('west-coast-swing');
  if (t.includes('lindy hop') || t.includes('lindy')) styles.push('lindy-hop');
  if (t.includes('east coast swing') || t.includes('ecs')) styles.push('east-coast-swing');
  if (t.includes('tango')) styles.push('tango');
  if (t.includes('waltz') || t.includes('foxtrot') || t.includes('cha cha') || t.includes('rumba') || t.includes('ballroom') || t.includes('latin')) styles.push('ballroom');
  if (t.includes('hustle')) styles.push('hustle');
  if (t.includes('two-step') || t.includes('two step')) styles.push('two-step');
  if (t.includes('swing') && !styles.includes('east-coast-swing') && !styles.includes('west-coast-swing') && !styles.includes('lindy-hop')) styles.push('east-coast-swing');
  return styles.length > 0 ? [...new Set(styles)] : ['ballroom'];
};

const guessEventType = (text) => {
  const t = text.toLowerCase();
  if (t.includes('workshop')) return 'workshop';
  if (t.includes('class') || t.includes('lesson') || t.includes('instruction')) return 'class';
  if (t.includes('social') || t.includes('party') || t.includes('dance night') || t.includes('milonga') || t.includes('practica')) return 'social';
  if (t.includes('performance') || t.includes('showcase') || t.includes('competition')) return 'performance';
  return 'social';
};

const guessLevel = (text) => {
  const t = text.toLowerCase();
  if (t.includes('beginner') || t.includes('intro') || t.includes('new student')) return 'beginner';
  if (t.includes('intermediate')) return 'intermediate';
  if (t.includes('advanced')) return 'advanced';
  return 'all-levels';
};

// Strategy 1: The Events Calendar plugin
const tribeArticles = document.querySelectorAll('article.type-tribe_events, .tribe-events-list-event, .tribe-event-list-item');
tribeArticles.forEach(article => {
  try {
    const titleEl = article.querySelector('.tribe-events-list-event-title a, .tribe-event-url, h2 a, h3 a, .entry-title a');
    const title = titleEl?.textContent?.trim() || '';
    if (!title) return;
    const url = titleEl?.href || defaults.sourceUrl;
    const scheduleEl = article.querySelector('.tribe-events-schedule abbr, .tribe-events-start-datetime, time[datetime]');
    const dateAttr = scheduleEl?.getAttribute('datetime') || '';
    const scheduleText = scheduleEl?.textContent?.trim() || article.querySelector('.tribe-events-schedule')?.textContent?.trim() || '';
    const date = parseDateStr(dateAttr || scheduleText);
    if (!date) return;
    const times = scheduleText.match(/(\d{1,2}:?\d{0,2}\s*(?:AM|PM)?)/gi) || [];
    const startTime = parseTime24(times[0]) || '19:00';
    const endTime = times[1] ? parseTime24(times[1]) : null;
    const costEl = article.querySelector('.tribe-events-cost');
    const costText = costEl?.textContent?.trim() || '';
    const isFree = costText.toLowerCase().includes('free') || costText === '$0.00';
    const costMatch = costText.match(/\$(\d+(?:\.\d+)?)/);
    const costValue = isFree ? 0 : (costMatch ? parseFloat(costMatch[1]) : null);
    const descEl = article.querySelector('.tribe-events-list-event-description p, .tribe-events-content p');
    const description = descEl?.textContent?.trim() || '';
    const combined = title + ' ' + description;
    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title,
      date,
      startTime,
      endTime,
      location: defaultLoc,
      address: defaultAddr,
      cost: costText || 'See website',
      costValue,
      url,
      description,
      danceStyles: guessDanceStyles(combined),
      eventType: guessEventType(combined),
      level: guessLevel(combined),
      status: 'confirmed',
      registrationStatus: 'unknown',
      recurring: false,
      recurringSchedule: null
    });
  } catch(e) {}
});

// Strategy 2: Calendar table cells (The Events Calendar grid view)
if (events.length === 0) {
  const calCells = document.querySelectorAll('.tribe-events-calendar td');
  calCells.forEach(cell => {
    const dayLinks = cell.querySelectorAll('a[href]');
    const dayNumEl = cell.querySelector('.tribe-events-calendar-day__cell-date, .tribe-events-day-number');
    const dayNum = dayNumEl?.textContent?.trim();
    dayLinks.forEach(link => {
      try {
        const title = link.textContent?.trim();
        if (!title || title === dayNum) return;
        events.push({
          source: defaults.source,
          sourceUrl: defaults.sourceUrl,
          title,
          date: '',
          startTime: '19:00',
          endTime: null,
          location: defaultLoc,
          address: defaultAddr,
          cost: 'See website',
          costValue: null,
          url: link.href || defaults.sourceUrl,
          description: '',
          danceStyles: guessDanceStyles(title),
          eventType: guessEventType(title),
          level: guessLevel(title),
          status: 'confirmed',
          registrationStatus: 'unknown',
          recurring: false,
          recurringSchedule: null
        });
      } catch(e) {}
    });
  });
}

// Strategy 3: Generic WordPress event items or divs with date+title patterns
if (events.length === 0) {
  const candidates = document.querySelectorAll('.event, .event-item, .wpem-event, [class*="event-list"] li, .tribe_events');
  candidates.forEach(el => {
    try {
      const titleEl = el.querySelector('h2,h3,h4,a');
      const title = titleEl?.textContent?.trim();
      if (!title) return;
      const url = el.querySelector('a')?.href || defaults.sourceUrl;
      const dateEl = el.querySelector('time,[class*="date"],[class*="Date"]');
      const dateStr = dateEl?.getAttribute('datetime') || dateEl?.textContent?.trim() || '';
      const date = parseDateStr(dateStr);
      if (!date) return;
      const timeEls = el.querySelectorAll('time, [class*="time"],[class*="Time"]');
      let startTime = null, endTime = null;
      timeEls.forEach(t => {
        const txt = t.textContent?.trim();
        const parsed = parseTime24(txt);
        if (parsed && !startTime) startTime = parsed;
        else if (parsed) endTime = parsed;
      });
      events.push({
        source: defaults.source,
        sourceUrl: defaults.sourceUrl,
        title,
        date,
        startTime: startTime || '19:00',
        endTime,
        location: defaultLoc,
        address: defaultAddr,
        cost: 'See website',
        costValue: null,
        url,
        description: el.querySelector('p')?.textContent?.trim() || '',
        danceStyles: guessDanceStyles(title),
        eventType: guessEventType(title),
        level: guessLevel(title),
        status: 'confirmed',
        registrationStatus: 'unknown',
        recurring: false,
        recurringSchedule: null
      });
    } catch(e) {}
  });
}

// Strategy 4: WordPress REST API — page uses image-based sliders with no structured HTML events
return (async () => {
  if (events.length === 0) {
    try {
      const apiBase = new URL(defaults.sourceUrl).origin;
      const resp = await fetch(
        `${apiBase}/wp-json/wp/v2/posts?per_page=20&orderby=date&order=desc&_fields=id,title,link,date,content,excerpt`,
        { headers: { 'Accept': 'application/json' } }
      );
      if (resp.ok) {
        const posts = await resp.json();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const cutoff = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

        for (const post of posts) {
          const rawTitle = post.title?.rendered || '';
          const title = rawTitle.replace(/<[^>]*>/g, '').trim();
          if (!title) continue;

          const tmpDiv = document.createElement('div');
          tmpDiv.innerHTML = post.content?.rendered || '';
          const contentText = tmpDiv.textContent || '';

          const combined = title + ' ' + contentText;
          const tl = combined.toLowerCase();

          const isEventLike = ['party', 'social', 'class', 'workshop', 'showcase',
            'dance night', 'event', 'lesson', 'group class', 'friday night',
            'saturday night', 'competition'].some(kw => tl.includes(kw));
          if (!isEventLike) continue;

          // Prefer explicit date from content, fall back to post publication date
          const dateFromContent = parseDateStr(contentText);
          const dateFromPost = parseDateStr(post.date || '');
          const date = dateFromContent || dateFromPost;
          if (!date) continue;

          const eventDate = new Date(date + 'T12:00:00');
          if (eventDate < cutoff) continue;

          const timeMatches = contentText.match(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi) || [];
          const startTime = timeMatches[0] ? (parseTime24(timeMatches[0]) || '19:00') : '19:00';
          const endTime = timeMatches[1] ? parseTime24(timeMatches[1]) : null;

          const isFree = /\bfree\b/i.test(contentText);
          const costMatch = contentText.match(/\$(\d+(?:\.\d+)?)/);
          const costValue = isFree ? 0 : (costMatch ? parseFloat(costMatch[1]) : null);
          const cost = isFree ? 'Free' : (costMatch ? `$${costMatch[1]}` : 'See website');

          const descEl = tmpDiv.querySelector('p');
          const description = (descEl?.textContent || '').trim().slice(0, 300);

          events.push({
            source: defaults.source,
            sourceUrl: defaults.sourceUrl,
            title,
            date,
            startTime,
            endTime,
            location: defaultLoc,
            address: defaultAddr,
            cost,
            costValue,
            url: post.link || defaults.sourceUrl,
            description,
            danceStyles: guessDanceStyles(combined),
            eventType: guessEventType(combined),
            level: guessLevel(combined),
            status: 'confirmed',
            registrationStatus: 'unknown',
            recurring: false,
            recurringSchedule: null
          });
        }
      }
    } catch(e) {}
  }
  return events;
})();
