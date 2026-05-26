const events = [];

try {
  // Parse JSON-LD Event schema
  let eventLd = null;
  document.querySelectorAll('script[type="application/ld+json"]').forEach(s => {
    try {
      const d = JSON.parse(s.textContent);
      if (d['@type'] === 'Event') eventLd = d;
    } catch (e) {}
  });

  const title = eventLd?.name || 'Salsa Dancing';
  const eventUrl = eventLd?.sameAs || defaults.sourceUrl;
  const rawDesc = eventLd?.description || '';

  // Determine year from startDate in LD+JSON
  const startDateStr = eventLd?.startDate || '';
  let year = new Date().getFullYear();
  if (startDateStr) {
    const y = parseInt(startDateStr.substring(0, 4));
    if (!isNaN(y)) year = y;
  }

  // Extract month+day pairs from description text
  const monthMap = {
    january: '01', february: '02', march: '03', april: '04',
    may: '05', june: '06', july: '07', august: '08',
    september: '09', october: '10', november: '11', december: '12'
  };
  const dateRegex = /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d+)(?:st|nd|rd|th)?/gi;
  const matches = [...rawDesc.matchAll(dateRegex)];

  for (const match of matches) {
    const month = monthMap[match[1].toLowerCase()];
    const day = parseInt(match[2]);
    if (!month || isNaN(day)) continue;
    const date = `${year}-${month}-${String(day).padStart(2, '0')}`;
    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title,
      date,
      startTime: '19:00',
      endTime: '22:00',
      location: defaults.defaultLocation,
      address: defaults.defaultAddress,
      cost: 'See Eventbrite',
      costValue: null,
      url: eventUrl,
      description: 'Salsa dancing social with DJ Inferno every other Wednesday 7–10PM at The Park RVA Beer Garden.',
      danceStyles: ['salsa'],
      eventType: 'social',
      level: 'all-levels',
      status: 'confirmed',
      registrationStatus: 'available',
      recurring: true,
      recurringSchedule: 'every-other-wednesday'
    });
  }

  // Fallback: use startDate from LD+JSON if no dates parsed
  if (events.length === 0 && startDateStr) {
    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title,
      date: startDateStr,
      startTime: '19:00',
      endTime: '22:00',
      location: defaults.defaultLocation,
      address: defaults.defaultAddress,
      cost: 'See Eventbrite',
      costValue: null,
      url: eventUrl,
      description: 'Salsa dancing social with DJ Inferno every other Wednesday 7–10PM at The Park RVA Beer Garden.',
      danceStyles: ['salsa'],
      eventType: 'social',
      level: 'all-levels',
      status: 'confirmed',
      registrationStatus: 'available',
      recurring: true,
      recurringSchedule: 'every-other-wednesday'
    });
  }
} catch (e) {}

return events;