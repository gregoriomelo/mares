import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { nearest, tidesForDay, parseTable, parseCities, searchCities, dayBounds } from './engine.js';

const file = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const index = JSON.parse(file('data/index.json')), cities = parseCities(file('data/cities.txt'));
const station = (lat, lon) => { const s = nearest(index, lat, lon); return { ...s, ...JSON.parse(file(`data/stations/${s.cell}.json`))[s.pos] }; };
const table = parseTable(file('data/tables/cabedelo.txt'));

test('João Pessoa uses the official Cabedelo table', () => {
  const s = station(-7.12, -34.86);
  assert.equal(s.name, 'Cabedelo');
  const d = tidesForDay(s, Date.parse('2026-12-25T12:00:00-03:00'), table);
  assert.ok(d.official);
  assert.deepEqual(d.events.filter(e => e.t >= d.start && e.t < d.end).map(e => [new Date(e.t).toISOString().slice(11, 16), e.h]),
    [['08:12', 2.32], ['14:10', 0.12], ['20:29', 2.48], ['02:47', -0.08]]);
});

test('the Cabedelo harmonics stay close to the official table', () => {
  const s = station(-7.12, -34.86), dt = [], dh = [];
  for (let t = table[8].t; t < table.at(-12).t; t += 864e5) {
    const d = tidesForDay(s, t);
    for (const e of table.filter(e => e.t >= d.start && e.t < d.end)) {
      const m = d.events.filter(x => x.high === e.high).sort((a, b) => Math.abs(a.t - e.t) - Math.abs(b.t - e.t))[0];
      dt.push(Math.abs(m.t - e.t) / 6e4); dh.push(Math.abs(m.h - e.h));
    }
  }
  const p95 = a => a.sort((x, y) => x - y)[Math.floor(a.length * .95)];
  console.log('minutes: median', dt.sort((x, y) => x - y)[dt.length >> 1], 'p95', p95(dt), 'max', Math.max(...dt), '| metres: p95', p95(dh).toFixed(3));
  assert.ok(p95(dt) <= 12 && p95(dh) <= .05);
});

test('official Brazilian tables read cleanly', () => {
  const names = readdirSync(new URL('data/tables/', import.meta.url));
  assert.equal(names.length, 55);
  for (const n of names) {
    const t = parseTable(file(`data/tables/${n}`));
    for (let i = 1; i < t.length; i++) assert.ok(t[i].t > t[i - 1].t && t[i].t - t[i - 1].t < 16 * 36e5, `${n} ${new Date(t[i].t).toISOString()}`);
  }
});

test('Mucuripe, 25 December 2026, from the fit', () => {
  // Published from the 2026 Navy table, which is not in the app: 05:27 2.81, 11:23 0.25, 17:46 3.09
  const d = tidesForDay(station(-3.73, -38.52), Date.parse('2026-12-25T15:00:00Z'));
  for (const [time, h] of [['05:27', 2.81], ['11:23', .25], ['17:46', 3.09]]) {
    const t = Date.parse(`2026-12-25T${time}:00-03:00`);
    assert.ok(d.events.some(e => Math.abs(e.t - t) < 10 * 6e4 && Math.abs(e.h - h) < .08), `${time}: ${d.events.map(e => new Date(e.t).toISOString() + ' ' + e.h.toFixed(2))}`);
  }
});

test('every station gives a sane curve that meets its events', () => {
  let n = 0;
  const now = Date.parse('2026-12-25T12:00:00Z');
  for (const row of index) {
    const s = JSON.parse(files[row[3]] ??= file(`data/stations/${row[3]}.json`))[row[4]], d = tidesForDay(s, now);
    for (let t = d.start; t <= d.end; t += 36e5) assert.ok(Number.isFinite(d.level(t)), row[2]);
    for (const e of d.events.filter(e => e.t >= d.start && e.t < d.end)) assert.ok(Math.abs(d.level(e.t) - e.h) < .05 + (s.hi - s.lo) * .03, `${row[2]} ${d.level(e.t)} ${e.h}`);
    for (const e of d.events) assert.ok(e.h > s.lo - .1 - (s.hi - s.lo) * .15 && e.h < s.hi + .1 + (s.hi - s.lo) * .15, `${row[2]} ${e.h} outside ${s.lo}..${s.hi}`);
    n++;
  }
  assert.ok(n > 5000);
});
const files = {};

test('days with a clock change', () => {
  const h = (t, tz) => { const [a, b] = dayBounds(Date.parse(t), tz); return (b - a) / 36e5; };
  assert.equal(h('2027-03-14T18:00:00Z', 'America/New_York'), 23);
  assert.equal(h('2026-11-01T18:00:00Z', 'America/New_York'), 25);
  assert.equal(h('2027-03-28T12:00:00Z', 'Europe/Lisbon'), 23);
  assert.equal(new Date(dayBounds(Date.parse('2026-12-25T01:00:00Z'), 'Pacific/Auckland')[0]).toISOString(), '2026-12-24T11:00:00.000Z');
});

test('NOAA predictions for 25 December 2026', () => {
  // Published by NOAA, in feet above MLLW: San Francisco 11:30, 7.1; Los Angeles 09:16, 7.1.
  for (const [lat, lon, time, feet] of [[37.8063, -122.4659, '2026-12-25T11:30:00-08:00', 7.1], [33.72, -118.272, '2026-12-25T09:16:00-08:00', 7.1]]) {
    const t = Date.parse(time), top = tidesForDay(station(lat, lon), t).events.filter(e => e.high).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    assert.ok(Math.abs(top.t - t) <= 5 * 6e4 && Math.abs(top.h - feet * .3048) < .06, `${new Date(top.t).toISOString()} ${top.h}`);
  }
});

test('city search', () => {
  const country = cc => new Intl.DisplayNames(['en'], { type: 'region' }).of(cc), first = q => searchCities(cities, q, country)[0];
  assert.equal(first('joao pess').name, 'João Pessoa');
  assert.equal(first('Lisboa').cc, 'PT');
  assert.equal(first('portland, me').state, 'ME');
  assert.equal(first('Pipa').cc, 'BR');
  assert.equal(first('barcelona, spain').cc, 'ES');
  assert.deepEqual(searchCities(cities, 'Brasília', country).filter(c => c.name === 'Brasília'), []);
});
