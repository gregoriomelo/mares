// Builds data/ from the Neaps tide database and the GeoNames city list. Run: npm install && npm run data
import { stations } from '@neaps/tide-database';
import cities from 'all-the-cities';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { distance, cell } from '../engine.js';

const round = (n, d) => +n.toFixed(d);
const out = new URL('../data/', import.meta.url);
const index = [], cells = {};

function add(lat, lon, name, record) {
  const key = cell(lat, lon);
  cells[key] ??= [];
  index.push([round(lat, 3), round(lon, 3), name, key, cells[key].length]);
  cells[key].push(record);
}

const levels = s => {
  const { datums: d, astronomical_bounds: b } = s;
  const z0 = s.chart_datum in d && 'MSL' in d ? d.MSL - d[s.chart_datum] : 0;
  // astronomical_bounds are already measured from the chart datum
  return { z0, lo: b?.lat ?? d.LAT - d.MSL + z0, hi: b?.hat ?? d.HAT - d.MSL + z0 };
};
const pack = list => list.filter(c => c.amplitude >= 0.002).map(c => [c.name, round(c.amplitude, 4), round(c.phase, 1)]);

// Brazilian Navy ports: official tables in data/tables, plus harmonics fitted to them for other dates.
const navy = JSON.parse(readFileSync(new URL('brazil.json', import.meta.url)));
for (const { name, lat, lon, ...r } of navy) add(lat, lon, name, { ...r, src: 'Marinha do Brasil' });
const covered = s => s.country_code === 'BR' && navy.some(p => distance(p.lat, p.lon, s.latitude, s.longitude) < 40);

for (const s of stations) {
  if (covered(s) || s.kind !== 'tide' || !s.license.commercial_use || !s.harmonic_constituents?.length) continue;
  const l = levels(s);
  if (![l.z0, l.lo, l.hi].every(Number.isFinite)) continue;
  const ticon = s.source.name === 'TICON-4';
  const r = { tz: s.timezone, src: ticon ? 'TICON-4' : s.source.name.includes('NOAA') || s.source.name.startsWith('US') ? 'NOAA' : s.source.name.split(' /')[0], z0: round(l.z0, 3), lo: round(l.lo, 2), hi: round(l.hi, 2), c: pack(s.harmonic_constituents) };
  if (s.offsets) r.off = { height: s.offsets.height, time: s.offsets.time };
  add(s.latitude, s.longitude, (ticon && s.locality) || s.name, r);
}

rmSync(new URL('stations/', out), { recursive: true, force: true });
mkdirSync(new URL('stations/', out), { recursive: true });
for (const [k, v] of Object.entries(cells)) writeFileSync(new URL(`stations/${k}.json`, out), JSON.stringify(v));
writeFileSync(new URL('index.json', out), JSON.stringify(index));

// Towns within 150 km of a station, largest first.
const near = (lat, lon) => index.some(s => Math.abs(s[0] - lat) < 1.36 && distance(lat, lon, s[0], s[1]) <= 150);
const rows = cities.filter(c => c.featureCode !== 'PPLX').map(c => [c, c.loc.coordinates[1], c.loc.coordinates[0]])
  .filter(([, lat, lon]) => near(lat, lon)).sort((a, b) => b[0].population - a[0].population)
  .map(([c, lat, lon]) => [c.name, c.country, /^(US|CA|AU)$/.test(c.country) && /^[A-Z]{2}$/.test(c.adminCode) ? c.adminCode : '', round(lat, 2), round(lon, 2)].join('\t'));
// Beach villages missing from the GeoNames extract.
rows.push(...[['Pipa', -6.23, -35.05], ['Tibau do Sul', -6.19, -35.09], ['Jericoacoara', -2.8, -40.51], ['Porto de Galinhas', -8.5, -35], ['Morro de São Paulo', -13.38, -38.91], ['Trancoso', -16.59, -39.1], ['Caraíva', -16.81, -39.15], ['Praia do Forte', -12.58, -38]]
  .filter(([n]) => !rows.some(r => r.startsWith(n + '\tBR'))).map(([n, lat, lon]) => [n, 'BR', '', lat, lon].join('\t')));
writeFileSync(new URL('cities.txt', out), rows.join('\n'));
console.log(index.length, 'stations,', Object.keys(cells).length, 'cells,', rows.length, 'cities');
