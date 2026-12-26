import { nearest, tidesForDay, parseTable, parseCities, searchCities, zoneOffset } from './engine.js';

const $ = id => document.getElementById(id), MIN = 60000, svg = $('chart'), input = $('city'), list = $('list');
const MAX_KM = 300, FAR_KM = 60;
let place = null;   // { label, here, station, name, km, table }
let day = null;     // tides of the current local day
let ahead = 0;      // 0 shows today, 1 shows tomorrow
let today = null;   // end of the local day that was today when `day` was worked out
let picked = null;  // minutes since midnight being read on the curve, or null for now
let request = 0;    // only the latest place request may change the screen

const files = {};
const load = (path, as) => files[path] ??= fetch(path).then(r => { if (!r.ok) throw new Error(path); return r[as](); })
  .catch(e => { delete files[path]; throw e; });
const store = {
  get() { try { return JSON.parse(localStorage.getItem('mares-city')); } catch { return null; } },
  set(v) { try { localStorage.setItem('mares-city', JSON.stringify(v)); } catch { /* private mode */ } },
};
let regions; try { regions = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* old browser */ }
const country = cc => { try { return regions?.of(cc) ?? cc; } catch { return cc; } };

function message(title, detail = '') {
  place = day = null;
  $('when').textContent = $('height').textContent = '';
  $('state').textContent = title; $('next').textContent = detail;
  $('station').textContent = 'Not for navigation.'; $('other').hidden = true; svg.replaceChildren();
}

async function show(label, lat, lon, here) {
  const id = ++request;
  try {
    const s = nearest(await load('data/index.json', 'json'), lat, lon);
    if (id !== request) return;
    input.value = label; $('locate').setAttribute('aria-pressed', here);
    if (!s || s.km > MAX_KM) return message('No tide here', `The nearest tide station is ${Math.round(s.km)} km away. Type a coastal city.`);
    const station = (await load(`data/stations/${s.cell}.json`, 'json'))[s.pos];
    const table = station.table && parseTable(await load(`data/tables/${station.table}`, 'text'));
    if (id !== request) return;
    place = { label, here, station, table, name: s.name, km: s.km }; day = null; picked = null;
    draw();
  } catch (e) {
    console.error(e);
    if (id === request) message('Could not load the tide', 'Check your connection and try again.');
  }
}

function locate() {
  const id = ++request;
  closeList();
  const failed = denied => {
    if (id !== request) return;
    const last = store.get();
    if (last) return show(last.label, last.lat, last.lon, false);
    input.value = '';
    message(denied ? 'Location is off' : 'Could not find you', 'Type a coastal city to see its tide.');
  };
  if (!navigator.geolocation) return failed(false);
  if (!place) message('Finding your location');
  navigator.geolocation.getCurrentPosition(
    p => { if (id === request) show('Current location', p.coords.latitude, p.coords.longitude, true); },
    e => failed(e.code === 1), { timeout: 12000, maximumAge: 10 * MIN });
}

const pad = n => String(n).padStart(2, '0');
const number = h => { const d = place.station.hi - place.station.lo < 1 ? 2 : 1, v = h.toFixed(d); return (+v === 0 ? (0).toFixed(d) : v).replace('-', '−'); };

function draw() {
  if (!place) return;
  const n = Date.now(), { station } = place, tz = station.tz;
  if (day && n >= today) { ahead = 0; day = null; } // midnight passed
  if (!day) {
    day = tidesForDay(station, n, place.table); today = day.end; picked = null;
    if (ahead) day = tidesForDay(station, today + 6 * 60 * MIN, place.table);
  }
  const { start, end } = day;
  const hm = x => { const m = Math.round(x / MIN) + zoneOffset(x, tz), k = ((m % 1440) + 1440) % 1440; return `${pad(Math.floor(k / 60))}:${pad(k % 60)}`; };
  const live = !ahead && picked === null, whole = ahead && picked === null; // whole: a summary of tomorrow
  const t = picked !== null ? start + picked * MIN : ahead ? start : n, h = day.level(t), nx = day.events.find(e => e.t > t);
  const date = new Date(ahead ? start + 6 * 60 * MIN : n).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz });
  const floor = Math.floor(n / MIN) * MIN, abroad = zoneOffset(n, tz) !== -new Date(n).getTimezoneOffset();
  $('when').textContent = picked !== null ? hm(Math.floor(t / MIN) * MIN) : abroad && live ? `${date}, ${hm(floor)} there` : date;
  $('other').hidden = false; $('other').textContent = ahead ? '‹ Today' : 'Tomorrow ›';
  const inDay = day.events.filter(e => e.t >= start && e.t < end), by = (a, b) => b.h - a.h;
  const best = inDay.filter(e => e.high).sort(by)[0], worst = inDay.filter(e => !e.high).sort(by).at(-1);
  $('height').replaceChildren(number(whole && best ? best.h : h), Object.assign(document.createElement('small'), { textContent: 'm' }));
  if (whole && best) {
    $('state').textContent = `Highest at ${hm(best.t)}`;
    $('next').textContent = worst ? `Lowest at ${hm(worst.t)}, ${number(worst.h)} m` : '';
  } else if (nx) {
    const wait = Math.ceil((nx.t - t) / MIN), hrs = Math.floor(wait / 60);
    $('state').textContent = nx.high ? 'Rising' : 'Falling';
    $('next').textContent = `${nx.high ? 'High' : 'Low'} at ${hm(nx.t)}${nx.t >= end ? ahead ? ' the next day' : ' tomorrow' : ''}` + (live ? `, in ${hrs ? hrs + ' h ' : ''}${wait % 60} min` : '');
  } else { $('state').textContent = 'Almost no tide here'; $('next').textContent = ''; }
  $('station').textContent = `${place.name} tide station, ${place.km < 1 ? 'less than 1' : Math.round(place.km)} km away.${place.km > FAR_KM ? ' Times may differ where you are.' : ''} Not for navigation.`;

  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !H) return;
  const top = 62, base = Math.max(top + 30, H - 74), { lo, hi } = station;
  const x = v => (v - start) / (end - start) * W, y = v => base - (v - lo) / Math.max(hi - lo, .1) * (base - top);
  let line = '';
  for (let i = 0; i <= 180; i++) { const v = start + (end - start) * i / 180; line += `${i ? 'L' : 'M'}${x(v).toFixed(1)} ${y(day.level(v)).toFixed(1)}`; }
  const area = `${line}L${W} ${H}L0 ${H}Z`, px = x(t), py = y(h);
  const labels = inDay.map(e => {
    const X = Math.min(W - 34, Math.max(34, x(e.t))), Y = y(e.h) + (e.high ? -34 : 30);
    return `<g text-anchor="middle" fill="${e.high ? 'var(--ink)' : '#fff'}"><text class="t" x="${X}" y="${Y}">${hm(e.t)}</text><text x="${X}" y="${Y + 18}">${number(e.h)} m</text></g>`;
  }).join('');
  svg.innerHTML = `<defs><clipPath id="past"><rect width="${px}" height="${H}"/></clipPath></defs>
<path d="${area}" fill="var(--sea)"/><path d="${area}" fill="var(--deep)" clip-path="url(#past)"/>
${labels}` + (whole ? '' : `<path d="M${px} ${py}V${H}" stroke="#fff" stroke-opacity=".45"/>
<circle cx="${px}" cy="${py}" r="9" fill="var(--sun)" stroke="var(--sky)" stroke-width="3"/>`);
  svg.setAttribute('aria-valuemax', (end - start) / MIN - 1);
  svg.setAttribute('aria-valuenow', Math.floor((t - start) / MIN));
  svg.setAttribute('aria-valuetext', `${hm(Math.floor(t / MIN) * MIN)}, ${number(h)} metres${nx ? nx.high ? ', rising' : ', falling' : ''}`);
}

// Reading another time on the curve
const read = m => { if (!day) return; picked = Math.max(0, Math.min((day.end - day.start) / MIN - 1, Math.round(m))); draw(); };
const release = () => { picked = null; draw(); };
const drag = e => { const r = svg.getBoundingClientRect(); if (day) read((e.clientX - r.left) / r.width * (day.end - day.start) / MIN); };

// Swipe left for tomorrow, right for today
function go(to) {
  if (!place || to === ahead) return;
  ahead = to; day = null; picked = null; draw();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    for (const el of [svg, $('height'), $('state'), $('next')]) el.animate([{ transform: `translateX(${to ? 60 : -60}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'ease-out' });
}
$('other').addEventListener('click', () => go(ahead ? 0 : 1));

// A finger that moves sideways at once is a swipe; one that rests on the curve first reads it. A mouse reads at once.
let touch = null;
const finish = () => { if (touch) clearTimeout(touch.timer); if (touch?.mode === 'read') release(); touch = null; };
document.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.target.closest('input, button, a, ul')) return;
  finish();
  const onCurve = svg.contains(e.target), mouse = e.pointerType === 'mouse';
  if (mouse && !onCurve) return;
  touch = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: '' };
  const start = () => { touch.mode = 'read'; svg.setPointerCapture(e.pointerId); drag(e); };
  if (mouse) start(); else if (onCurve) touch.timer = setTimeout(start, 250);
});
document.addEventListener('pointermove', e => {
  if (e.pointerId !== touch?.id) return;
  if (touch.mode === 'read') return drag(e);
  const dx = Math.abs(e.clientX - touch.x), dy = Math.abs(e.clientY - touch.y);
  if (!touch.mode && Math.max(dx, dy) > 10) { clearTimeout(touch.timer); touch.mode = dx > dy ? 'swipe' : 'ignore'; }
});
document.addEventListener('pointerup', e => {
  if (e.pointerId !== touch?.id) return;
  const dx = e.clientX - touch.x;
  if (touch.mode === 'swipe' && Math.abs(dx) > 40) go(dx < 0 ? 1 : 0);
  finish();
});
document.addEventListener('pointercancel', e => { if (e.pointerId === touch?.id) finish(); });
svg.addEventListener('blur', () => { if (picked !== null) release(); });
svg.addEventListener('keydown', e => {
  if (e.key === 'Escape') return release();
  const step = { ArrowLeft: -10, ArrowDown: -10, ArrowRight: 10, ArrowUp: 10 }[e.key];
  if (!step || !day) return;
  e.preventDefault(); read((picked ?? (ahead ? 720 : (Date.now() - day.start) / MIN)) + step);
});

// City field
let found = [], active = 0;
let tapping = 0; // timer that runs while a finger is on the list
const cities = () => files.parsed ??= load('data/cities.txt', 'text').then(parseCities).catch(e => { delete files.parsed; throw e; });
function closeList() { list.hidden = true; found = []; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
function mark(i) {
  active = i;
  [...list.children].forEach((li, k) => li.setAttribute('aria-selected', k === i));
  input.setAttribute('aria-activedescendant', `city-${i}`);
}
function note(text) { found = []; list.replaceChildren(Object.assign(document.createElement('li'), { textContent: text })); list.hidden = false; }
async function search() {
  const text = input.value;
  if (!text.trim()) return closeList();
  let rows;
  try { rows = await cities(); } catch { return note('Could not load the city list. Try again.'); }
  if (text !== input.value || document.activeElement !== input) return;
  const hits = searchCities(rows, text, country);
  if (!hits.length) return note('No coastal city with that name');
  list.replaceChildren(...hits.map((c, i) => {
    const li = document.createElement('li'), b = document.createElement('b');
    li.id = `city-${i}`; li.setAttribute('role', 'option'); b.textContent = c.name;
    li.append(b, `, ${c.state ? c.state + ', ' : ''}${country(c.cc)}`); return li;
  }));
  found = hits; list.hidden = false; input.setAttribute('aria-expanded', 'true'); mark(0);
}
function choose(c) {
  if (!c) return;
  const label = c.state ? `${c.name}, ${c.state}` : c.name;
  store.set({ label, lat: c.lat, lon: c.lon });
  closeList(); input.blur(); input.value = label; show(label, c.lat, c.lon, false);
}
input.addEventListener('focus', () => { input.select(); cities().catch(() => {}); });
input.addEventListener('input', search);
const leave = () => { closeList(); if (place) input.value = place.label; };
input.addEventListener('blur', () => { if (!tapping) leave(); });
input.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); choose(found[active]); }
  else if (e.key === 'Escape') input.blur();
  else if (found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); mark((active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length); }
});
// Safari on iPhone takes focus from the field before the click arrives, so the list stays open until the tap is over.
list.addEventListener('pointerdown', () => { clearTimeout(tapping); tapping = setTimeout(endTap, 1500); });
list.addEventListener('mousedown', e => e.preventDefault());
list.addEventListener('pointercancel', () => endTap());
list.addEventListener('click', e => { const c = found[[...list.children].indexOf(e.target.closest('li'))]; endTap(); choose(c); });
function endTap() { clearTimeout(tapping); tapping = 0; if (document.activeElement !== input) leave(); }
$('locate').addEventListener('click', locate);

const ro = new ResizeObserver(draw); ro.observe(svg);
setInterval(draw, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
locate();
