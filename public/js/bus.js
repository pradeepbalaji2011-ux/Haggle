export const cityName = s => s === 'bangalore' ? 'Bengaluru' : s.replace(/(^| )\w/g, c => c.toUpperCase());
export const cityKey = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/^bengaluru$/, 'bangalore').replace(/^new delhi$/, 'delhi');
export const indiaTime = t => new Date(t + 19800000).toISOString().slice(0, 16);
export const travelDay = (offset = 0) => indiaTime(Date.now() + offset * 86400000).slice(0, 10);

export function groupDepartures(rows) {
  const groups = new Map();
  for (const row of rows) {
    // Similar names alone cannot establish the same departure or seat class.
    const key = [row.operator.toLowerCase().replace(/[^a-z0-9]/g, ''), row.start, row.end,
      row.ac, row.sleeper, row.seater].join('|');
    const bucket = groups.get(key) || [];
    bucket.push(row);
    groups.set(key, bucket);
  }
  return Array.from(groups.values()).flatMap(offers => {
    offers.sort((a,b) => a.fare - b.fare);
    // A duplicate departure on one site could represent separate coaches.
    if (new Set(offers.map(o => o.site)).size !== offers.length)
      return offers.map(row => ({ ...row, offers: [row] }));
    return [{ ...offers[0], offers }];
  });
}
