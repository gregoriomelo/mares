// Tide maths: no DOM here, so it also runs in Node for the tests.
import { createTidePredictor } from './vendor/tide-predictor.js';

const MIN = 60000, HOUR = 60 * MIN, STEP = 5 * MIN, rad = Math.PI / 180;

/** Kilometres between two points. */
export function distance(lat1, lon1, lat2, lon2) {
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/** Name of the 10 degree square that holds a point; each square is one data file. */
export const cell = (lat, lon) => `${Math.floor((lat + 90) / 10)}-${Math.floor((lon + 180) / 10)}`;

/** Nearest entry of data/index.json: { name, cell, pos, km }. */
export function nearest(index, lat, lon) {
  let best = null, km = Infinity;
  for (const s of index) {
    const d = distance(lat, lon, s[0], s[1]);
    if (d < km) { km = d; best = s; }
  }
  return best && { name: best[2], cell: best[3], pos: best[4], km };
}

const formats = {};
/** Minutes that a time zone is ahead of UTC at time t. */
export function zoneOffset(t, tz) {
  const f = formats[tz] ??= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, +x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / MIN) * MIN) / MIN);
}

/** Start and end of the local calendar day that holds t. Days with a clock change last 23 or 25 hours. */
export function dayBounds(t, tz) {
  const midnight = Math.floor((t + zoneOffset(t, tz) * MIN) / (24 * HOUR)) * 24 * HOUR;
  const at = local => { const guess = local - zoneOffset(local, tz) * MIN; return local - zoneOffset(guess, tz) * MIN; };
  return [at(midnight), at(midnight + 24 * HOUR)];
}

/** Reads an official table: date, then "HHMM centimetres" pairs, in UTC-3. */
export function parseTable(text) {
  const events = text.trim().split('\n').flatMap(line => {
    const [d, ...p] = line.trim().split(' '), out = [];
    for (let i = 0; i < p.length; i += 2) out.push({ t: Date.parse(`${d}T${p[i].slice(0, 2)}:${p[i].slice(2)}:00-03:00`), h: p[i + 1] / 100 });
    return out;
  });
  events.forEach((e, i) => { // rounded neighbours can be equal, so compare with both
    const a = events[i - 1] ?? events[i + 1], b = events[i + 1] ?? a;
    e.high = 2 * e.h > a.h + b.h;
  });
  return events;
}

/**
 * Tides for the local day that holds t.
 * Returns { start, end, events: [{t, h, high}], level(t) }. Events run two days past the end.
 */
export function tidesForDay(station, t, table) {
  const [start, end] = dayBounds(t, station.tz), from = start - 24 * HOUR, to = end + 48 * HOUR;
  if (table && table[0].t <= start && table.at(-1).t >= end + 14 * HOUR) {
    // Between a high and a low the sea follows half a cosine wave.
    const level = x => {
      const i = table.findIndex(e => e.t > x), a = table[i - 1], b = table[i];
      return a.h + (b.h - a.h) * (1 - Math.cos(Math.PI * (x - a.t) / (b.t - a.t))) / 2;
    };
    return { start, end, official: true, events: table.filter(e => e.t >= from && e.t <= to), level };
  }
  // Offsets of secondary ports scale heights above the chart datum, so the datum goes in the predictor.
  const p = createTidePredictor(station.c.map(([name, amplitude, phase]) => ({ name, amplitude, phase })), { offset: station.z0 });
  const events = p.getExtremesPrediction({ start: new Date(from), end: new Date(to), offsets: station.off })
    .map(e => ({ t: Math.round(e.time.getTime() / MIN) * MIN, h: e.level, high: e.high }));
  const line = p.getTimelinePrediction({ start: new Date(start), end: new Date(end + 2 * STEP), timeFidelity: STEP / 1000, offsets: station.off });
  const t0 = line[0].time.getTime();
  const level = x => {
    const q = Math.max(0, (x - t0) / STEP), i = Math.min(Math.floor(q), line.length - 2);
    return line[i].level + (line[i + 1].level - line[i].level) * (q - i);
  };
  return { start, end, official: false, events, level };
}

export const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-'’.]/g, ' ').toLowerCase().trim();

const ALIASES = { lisboa: 'lisbon', 'nova york': 'new york city', 'nova iorque': 'new york city', 'new york': 'new york city', genova: 'genoa', napoli: 'naples', venezia: 'venice', veneza: 'venice', kobenhavn: 'copenhagen', københavn: 'copenhagen', copenhague: 'copenhagen', gothenburg: 'goteborg', seville: 'sevilla', 'cidade do cabo': 'cape town', sevilha: 'sevilla', londres: 'london' };

/** Turns data/cities.txt into rows for search. */
export const parseCities = text => text.split('\n').map(l => {
  const [name, cc, state, lat, lon] = l.split('\t');
  return { name, cc, state, lat: +lat, lon: +lon, key: plain(name) };
});

/** Best matches for "name" or "name, country", biggest towns first. */
export function searchCities(cities, text, country = cc => cc, limit = 6) {
  const [head, ...tail] = text.split(','), rest = plain(tail.join(' '));
  const typed = plain(head), q = ALIASES[typed] ?? typed;
  if (!q) return [];
  const rank = [[], [], [], []];
  for (const c of cities) {
    const r = c.key === q ? 0 : c.key.startsWith(q) ? 1 : c.key.includes(' ' + q) ? 2 : -1;
    if (r < 0) continue;
    if (rest && !plain(country(c.cc)).startsWith(rest) && c.cc.toLowerCase() !== rest && c.state.toLowerCase() !== rest) continue;
    rank[r].push(c);
  }
  return rank.flat().slice(0, limit);
}
