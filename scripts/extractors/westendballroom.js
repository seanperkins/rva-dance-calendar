const events = [];
const source = defaults.source;
const sourceUrl = defaults.sourceUrl;
const location = defaults.defaultLocation || 'West End Ballroom';
const address = defaults.defaultAddress || '2300 John Rolfe Pkwy, Richmond, VA 23233';

// Google Calendar iframe is not DOM-accessible; extract recurring schedule from page text/nav
const recurringEvents = [
  {
    title: 'Sunday Social Dances',
    dayOfWeek: 0,
    startTime: '19:30',
    endTime: null,
    url: 'https://www.westendballroom.org/sun-social-dances',
    cost: 'See website',
    costValue: null,
    danceStyles: ['ballroom', 'salsa', 'east-coast-swing'],
    eventType: 'social',
    level: 'all-levels',
    recurringSchedule: 'every-sunday'
  },
  {
    title: 'Wednesday Latin Dance Classes',
    dayOfWeek: 3,
    startTime: '19:30',
    endTime: null,
    url: 'https://www.westendballroom.org/wed-latin',
    cost: 'See website',
    costValue: null,
    danceStyles: ['salsa', 'ballroom'],
    eventType: 'class',
    level: 'all-levels',
    recurringSchedule: 'every-wednesday'
  },
  {
    title: 'Wednesday Swing Dance Classes',
    dayOfWeek: 3,
    startTime: '19:30',
    endTime: null,
    url: 'https://www.westendballroom.org/wed-swing',
    cost: 'See website',
    costValue: null,
    danceStyles: ['east-coast-swing', 'lindy-hop'],
    eventType: 'class',
    level: 'all-levels',
    recurringSchedule: 'every-wednesday'
  },
  {
    title: 'Friday Class & Practice',
    dayOfWeek: 5,
    startTime: '19:30',
    endTime: null,
    url: 'https://www.westendballroom.org/fri-730pm-class-a-practice',
    cost: 'See website',
    costValue: null,
    danceStyles: ['ballroom', 'salsa', 'east-coast-swing'],
    eventType: 'class',
    level: 'all-levels',
    recurringSchedule: 'every-friday'
  },
  {
    title: 'Sunday Beginner Ballroom Dance Class',
    dayOfWeek: 0,
    startTime: '19:30',
    endTime: null,
    url: 'https://www.westendballroom.org/sun-730-serious-students',
    cost: '$10 per person',
    costValue: 10,
    danceStyles: ['ballroom', 'salsa', 'east-coast-swing'],
    eventType: 'class',
    level: 'beginner',
    recurringSchedule: 'every-sunday'
  }
];

const today = new Date();
const todayDay = today.getDay();

for (const evt of recurringEvents) {
  try {
    // Generate dates for next 4 weeks
    for (let week = 0; week < 4; week++) {
      let daysUntil = (evt.dayOfWeek - todayDay + 7) % 7;
      if (daysUntil === 0 && week === 0) daysUntil = 0;
      const eventDate = new Date(today);
      eventDate.setDate(today.getDate() + daysUntil + week * 7);
      const yyyy = eventDate.getFullYear();
      const mm = String(eventDate.getMonth() + 1).padStart(2, '0');
      const dd = String(eventDate.getDate()).padStart(2, '0');
      events.push({
        source: source,
        sourceUrl: sourceUrl,
        title: evt.title,
        date: `${yyyy}-${mm}-${dd}`,
        startTime: evt.startTime,
        endTime: evt.endTime,
        location: location,
        address: address,
        cost: evt.cost,
        costValue: evt.costValue,
        url: evt.url,
        description: `Recurring weekly dance event at West End Ballroom. ${evt.title}.`,
        danceStyles: evt.danceStyles,
        eventType: evt.eventType,
        level: evt.level,
        status: 'confirmed',
        registrationStatus: 'unknown',
        recurring: true,
        recurringSchedule: evt.recurringSchedule
      });
    }
  } catch (e) {
    // skip on error
  }
}

return events;