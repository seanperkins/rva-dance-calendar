const events = [];

try {
  const ldJsonScript = document.querySelector('script[type="application/ld+json"]');
  if (!ldJsonScript) return events;

  const data = JSON.parse(ldJsonScript.textContent);
  const eventsArray = Array.isArray(data) ? data : [data];

  function parseISODate(isoStr) {
    const match = isoStr && isoStr.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }

  function parseISOTime(isoStr) {
    const match = isoStr && isoStr.match(/T(\d{2}:\d{2})/);
    return match ? match[1] : null;
  }

  function stripHtml(str) {
    return (str || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#\d+;/g, '').trim();
  }

  for (const event of eventsArray) {
    try {
      const title = event.name || '';

      // Skip board/business meetings — not dance events
      if (/\b(?:board\s+)?meeting\b/i.test(title) || /board-meeting/i.test(event.url || '')) continue;

      const date = parseISODate(event.startDate);
      const startTime = parseISOTime(event.startDate);
      const endTime = parseISOTime(event.endDate);

      if (!date || !startTime) continue;

      const loc = event.location || {};
      const addr = loc.address || {};
      const location = loc.name || defaults.defaultLocation;
      const addressParts = [
        addr.streetAddress,
        addr.addressLocality,
        addr.addressRegion,
        addr.postalCode
      ].filter(Boolean);
      const address = addressParts.length > 0 ? addressParts.join(', ') : defaults.defaultAddress;
      if (!location || !address) continue;

      // Skip events outside Richmond metro ZIP range (230xx-233xx = 23000-23399)
      const zip = addr.postalCode || '';
      if (zip) {
        const zipNum = parseInt(zip, 10);
        if (zipNum < 23000 || zipNum > 23399) continue;
      }

      const desc = stripHtml(event.description);

      // Cost parsing
      let cost = 'Unknown';
      let costValue = null;
      if (event.offers && event.offers.price !== undefined) {
        cost = `$${event.offers.price}`;
        costValue = parseFloat(event.offers.price);
      } else if (desc.includes('$10') && desc.includes('$15')) {
        cost = '$10 members/students, $15 non-members, 14 & under free';
        costValue = 10;
      } else if (desc.match(/\$\d+/)) {
        const m = desc.match(/\$(\d+)/);
        costValue = m ? parseFloat(m[1]) : null;
        cost = m ? `$${m[1]}` : 'Unknown';
      }

      // Recurring schedule inference
      let recurring = false;
      let recurringSchedule = null;
      const titleLower = title.toLowerCase();
      if (titleLower.includes('williamsburg') || titleLower.includes('norge')) {
        recurring = true;
        recurringSchedule = '1st-saturday';
      } else if (titleLower.includes('saturday contra dance (web)')) {
        recurring = true;
        recurringSchedule = '4th-saturday';
      } else if (titleLower.includes('sunday contra dance (lgra)')) {
        recurring = true;
        recurringSchedule = '2nd-sunday';
      } else if (titleLower.includes('rivanna contra')) {
        recurring = true;
        recurringSchedule = '3rd-friday';
      }

      events.push({
        source: defaults.source,
        sourceUrl: defaults.sourceUrl,
        title: title,
        date: date,
        startTime: startTime,
        endTime: endTime || null,
        location: location,
        address: address,
        cost: cost,
        costValue: costValue,
        url: event.url || defaults.sourceUrl,
        description: desc.slice(0, 500),
        danceStyles: ['contra'],
        eventType: 'social',
        level: 'all-levels',
        status: 'confirmed',
        registrationStatus: event.offers && event.offers.availability === 'inStock' ? 'available' : 'unknown',
        recurring: recurring,
        recurringSchedule: recurringSchedule
      });
    } catch (e) {
      // skip malformed event
    }
  }
} catch (e) {
  // return empty on parse failure
}

return events;