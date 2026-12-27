const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const api = async (u, body) => {
  const r = await fetch(u, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(typeof j.detail === 'string' ? j.detail : 'The request failed. Check the choices and try again.');
  return j;
};
const len = cm => cm == null ? '–' : cm >= 100 ? `${(cm / 100).toFixed(1)} m` : `${cm.toFixed(cm < 10 ? 1 : 0)} cm`;
const dist = k => k < 1 ? `${Math.max(10, Math.round(k * 100) * 10)} m` : `${k.toFixed(1)} km`;
const dur = m => m < 60 ? `${Math.round(m)} min` : `${Math.floor(Math.round(m) / 60)} h${Math.round(m) % 60 ? ` ${Math.round(m) % 60} min` : ''}`;
const pct = v => `${Math.round(v * 100)}%`;
const MON = 'January February March April May June July August September October November December'.split(' ');
// Times arrive in IST, so format them as written, whatever the viewer's time zone.
const at = (iso, addH = 0) => new Date(Date.parse(iso + 'Z') + addH * 36e5);
const clock = (iso, addH) => at(iso, addH).toISOString().slice(11, 16);
const day = (iso, addH) => { const d = at(iso, addH); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
const weekday = (iso, addH) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at(iso, addH).getUTCDay()];
const when = () => `${$('#date').value}T${$('#time').value}`;
const RAMP = [[157, 200, 247], [81, 156, 237], [35, 112, 205], [14, 61, 126]];
const rainColor = p => {
  const x = Math.min(.999, Math.max(0, p)) * 3, i = Math.floor(x), f = x - i;
  return `rgb(${RAMP[i].map((c, k) => Math.round(c + (RAMP[i + 1][k] - c) * f))})`;
};

let D, rain, trip, chosen = 'fastest', driving, tab = 'nav', selected = 'JOSH';
const ends = {from: null, to: null};
const pins = {};

const map = L.map('map', {preferCanvas: true, zoomControl: false, minZoom: 7, zoomSnap: .5, maxBoundsViscosity: .8}).setView([30.05, 79.1], 8);
L.control.zoom({position: 'bottomright'}).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© OpenStreetMap contributors'}).addTo(map);
map.createPane('mask').style.zIndex = 250;  // over the background map, under the roads
const roadLayer = L.layerGroup().addTo(map), smallLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map), chargeLayer = L.layerGroup().addTo(map), stnLayer = L.layerGroup();
let roadLines = [], smallLines = [];

/* ---------- screens ---------- */
const phone = () => innerWidth <= 640;
// Keep the route clear of the search box and the trip sheet.
const room = () => phone() ? {paddingTopLeft: [34, 150], paddingBottomRight: [34, innerHeight * (trip ? .46 : 0) + 34]} : {paddingTopLeft: [Math.min(440, innerWidth * .45), 40], paddingBottomRight: [70, 40]};
function sheet(html) {
  $('#trip-out').innerHTML = html; $('#sheet').hidden = !html; $('#sheet').classList.remove('tall'); $('#sheet').scrollTop = 0;
  document.body.classList.toggle('trip', !!html);
}
$('#grip').onclick = () => $('#sheet').classList.toggle('tall');
let toastTimer;
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => e.hidden = true, 5000); }
function show(t) {
  tab = t;
  for (const s of ['pos', 'net']) $('#' + s).hidden = s !== t;
  if (t !== 'nav') { stopDrive(); $('#' + t).scrollTop = 0; }
}

/* ---------- trip ---------- */
function setEnd(k, p) {
  ends[k] = p;
  $('#' + k).value = p ? p.name : '';
  pins[k]?.remove();
  if (p) pins[k] = L.marker([p.lat, p.lon], {icon: L.divIcon({className: 'pin ' + (k === 'to' ? 'b' : '')}), title: p.name}).addTo(map);
  return route();
}
const KINDS = ['Hotel', 'Restaurant', 'Hospital', 'Petrol pump', 'Temple', 'Railway station', 'Bank', 'School', 'Viewpoint'];
let recent = []; try { recent = JSON.parse(localStorage.recent) ?? []; } catch { /* first visit */ }
const findPlaces = (q, p) => api(`/api/places?q=${encodeURIComponent(q)}${p ? `&lat=${p.lat.toFixed(4)}&lon=${(p.lon ?? p.lng).toFixed(4)}` : ''}`).catch(() => []);
for (const k of ['from', 'to']) {
  const inp = $('#' + k), ul = $(`#${k}-s`);
  let items = [], on = 0, timer, seq = 0, note = '';
  const HERE = {name: 'My location', kind: '', here: true};
  const draw = () => {
    ul.innerHTML = (items[0] === HERE ? `<li class="kinds">${KINDS.map(x => `<button type="button" tabindex="-1">${x}</button>`).join('')}</li>` : '')
      + items.map((p, i) => `<li data-i="${i}" class="${i === on ? 'on' : ''}"><small>${esc(p.kind && p.kind[0].toUpperCase() + p.kind.slice(1))}</small>${esc(p.name)}${p.area || p.far ? `<span>${esc([p.area, p.far && `${p.far} away`].filter(Boolean).join(', '))}</span>` : ''}</li>`).join('') + (note ? `<li class="note">${note}</li>` : '');
  };
  const pick = i => {
    const p = items[i]; items = []; note = ''; draw(); if (!p) return; inp.blur();
    if (p.here) return useHere(k);
    recent = [{name: p.name, lat: p.lat, lon: p.lon, kind: p.kind, area: p.area}, ...recent.filter(r => r.name !== p.name || r.lat !== p.lat)].slice(0, 6); try { localStorage.recent = JSON.stringify(recent); } catch { /* private browsing */ }
    setEnd(k, p).then(() => { const other = k === 'to' ? 'from' : 'to'; if (!ends[other]) { map.setView([p.lat, p.lon], 14); $('#' + other).focus(); } });
  };
  const start = async () => { const me = ++seq; note = ''; items = [HERE, ...recent]; on = 0; draw(); const towns = await findPlaces(''); if (me === seq) { items = [HERE, ...recent, ...towns.filter(t => !recent.some(r => r.name === t.name))]; draw(); } };
  const search = async () => {
    const q = inp.value.trim(); if (q.length < 2) return start();
    const me = ++seq, st = D.stations.filter(s => s.code.toLowerCase().startsWith(q.toLowerCase())).map(s => ({name: `${s.code} station`, lat: s.lat, lon: s.lon, kind: 'CORS'}));
    const other = ends[k === 'to' ? 'from' : 'to'], pl = await findPlaces(q, other ?? (map.getZoom() >= 10 ? map.getCenter() : null));
    if (me !== seq) return;
    items = [...st, ...pl.map(p => other ? {...p, far: dist(map.distance([p.lat, p.lon], [other.lat, other.lon]) / 1000)} : p)]; on = 0; note = items.length ? '' : 'Not found. Try a nearby place, or tap the spot on the map.'; draw(); ul.scrollTop = 0;
  };
  inp.onfocus = () => { inp.select(); start(); };
  inp.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 150); };
  inp.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % (items.length || 1); draw(); ul.querySelector('.on')?.scrollIntoView({block: 'nearest'}); }
    if (e.key === 'Enter') { e.preventDefault(); pick(on); }
    if (e.key === 'Escape') { items = []; note = ''; draw(); }
  };
  ul.onmousedown = e => {
    e.preventDefault();
    const b = e.target.closest('button'), li = e.target.closest('li[data-i]');
    if (b) { inp.value = b.textContent; search(); } else if (li) pick(+li.dataset.i);
  };
  inp.onblur = () => { items = []; note = ''; draw(); seq++; clearTimeout(timer); inp.value = ends[k]?.name ?? ''; };
}
$('#trip').onsubmit = e => e.preventDefault();
$('#swap').onclick = () => { const {from, to} = ends; ends.from = ends.to = null; setEnd('from', to); setEnd('to', from); };
const POP = () => ({autoPanPaddingTopLeft: phone() ? [10, 165] : [430, 20]});
/* The little "Start here / Go here" menu. */
function endMenu(p, head = '') {
  const d = document.createElement('div'); d.innerHTML = head + (tab === 'nav' ? '<div class="pop"><button data-k="from">Start here</button><button data-k="to">Go here</button></div>' : '');
  d.querySelectorAll('button').forEach(b => b.onclick = async () => { map.closePopup(); const q = typeof p === 'function' ? await p() : p; setEnd(b.dataset.k, {name: q.name, lat: q.lat, lon: q.lon}); });
  return d;
}
map.on('click', e => {
  if (tab !== 'nav' || driving) return;
  const {lat, lng: lon} = e.latlng;
  map.openPopup(endMenu(async () => ({lat, lon, name: (await api(`/api/name?lat=${lat}&lon=${lon}`).catch(() => null))?.name ?? `${lat.toFixed(4)}, ${lon.toFixed(4)}`})), e.latlng, POP());
});

/* ---------- electric trip ---------- */
const evKind = () => D.vehicles[$('#ev-kind').value];
const short = {ebike: 'E-bike', scooter: 'E-scooter', car: 'Electric car'};
const evTrip = () => $('#ev-on').checked ? {kind: $('#ev-kind').value, range_km: +$('#ev-range').value, charge: $('#ev-charge').value / 100, sockets: $('#ev-sock').checked} : null;
const PLUGS = c => c.plugs.map(p => `${p.label}, ${p.kw} kW${p.n > 1 ? `, ${p.n} plugs` : ''}`).join('<br>');
let marks = [], evTimer;
function chargers() {
  const k = $('#ev-on').checked ? $('#ev-kind').value : null;
  marks.forEach(({c, m}) => m.getElement()?.classList.toggle('off', !!k && !c.serves.includes(k)));
  $('#ch-text').textContent = k ? `Charging stations (${D.vehicles[k].sites} fit this vehicle)` : `Charging stations (${D.chargers.length})`;
}
function evDraw() {
  $('#ev-more').hidden = !$('#ev-on').checked;
  $('#ev-range-o').textContent = `${$('#ev-range').value} km`; $('#ev-charge-o').textContent = `${$('#ev-charge').value}%`;
  $('#ev-note').textContent = `${$('#ev-sock').checked ? 'Sockets are assumed at hotels and shops in each town, so ask before you rely on one. ' : ''}Hills are included. The plan keeps at least ${pct(D.reserve)} in the battery.`;
  if (!D) return;
  const on = $('#ev-on').checked, k = $('#ev-kind').value;
  $('#chip-ev').textContent = on ? `${short[k]}, ${$('#ev-charge').value}%` : 'Charging stops';
  $('#m-ev').textContent = on ? `${short[k]}, ${$('#ev-range').value} km range, ${$('#ev-charge').value}% now` : 'Charging stops are off';
  document.querySelectorAll('#ev-kinds button').forEach(b => b.setAttribute('aria-checked', b.dataset.k === k));
  localStorage.ev = JSON.stringify({on, k, range: $('#ev-range').value, charge: $('#ev-charge').value, sock: $('#ev-sock').checked});
  chargers();
}
function evChange() { evDraw(); clearTimeout(evTimer); evTimer = setTimeout(route, 200); }
function evStart() {
  $('#ev-kind').innerHTML = Object.entries(D.vehicles).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
  const kind = () => { const v = evKind(), r = $('#ev-range'); r.min = v.lo; r.max = v.hi; r.value = v.range; };
  $('#ev-kinds').innerHTML = Object.entries(D.vehicles).map(([k, v]) => `<button type="button" role="radio" data-k="${k}">${v.name}</button>`).join('');
  document.querySelectorAll('#ev-kinds button').forEach(b => b.onclick = () => { $('#ev-kind').value = b.dataset.k; $('#ev-kind').onchange(); });
  let old = null; try { old = JSON.parse(localStorage.ev); } catch { /* first visit */ }
  $('#ev-kind').value = D.vehicles[old?.k] ? old.k : 'scooter'; kind();
  if (old) { $('#ev-on').checked = old.on; $('#ev-range').value = old.range; $('#ev-charge').value = old.charge; $('#ev-sock').checked = old.sock; }
  $('#ev-kind').onchange = () => { kind(); evChange(); };
  $('#ev-on').onchange = $('#ev-sock').onchange = evChange; $('#ev-range').oninput = $('#ev-charge').oninput = evChange;
  marks = D.chargers.map(c => {
    const m = L.marker([c.lat, c.lon], {icon: L.divIcon({className: 'ch', iconSize: [20, 20]}), title: `${c.by}, ${c.near}`, zIndexOffset: -500}).addTo(chargeLayer);
    m.getElement().innerHTML = '<i class="bolt"></i>';
    m.bindPopup(() => {
      const d = document.createElement('div');
      d.innerHTML = `<b>${esc(c.by)}</b><br>${esc(c.near)}<p>${PLUGS(c)}${c.approx ? '<br>Approximate place, from a 2025 news report' : ''}</p>${tab === 'nav' ? '<div class="pop"><button data-k="from">Start here</button><button data-k="to">Go here</button></div>' : ''}`;
      d.querySelectorAll('button').forEach(b => b.onclick = () => { map.closePopup(); setEnd(b.dataset.k, {name: `${c.by}, ${c.near}`, lat: c.lat, lon: c.lon}); });
      return d;
    });
    return {c, m};
  });
  $('#ch-on').onchange = e => { if (e.target.checked) { map.addLayer(chargeLayer); marks.forEach(({m}) => { if (!m.getElement().innerHTML) m.getElement().innerHTML = '<i class="bolt"></i>'; }); chargers(); } else map.removeLayer(chargeLayer); };
  const near = () => map.getContainer().classList.toggle('near', map.getZoom() >= 11); map.on('zoomend', near); near();
  evDraw();
}
function evFail(f) {
  const tips = [];
  if (f.sockets) tips.push('turn on wall sockets in towns');
  if (f.charge) tips.push(`start with at least ${pct(f.charge)} in the battery`);
  if (f.range) tips.push(`use a vehicle with about ${f.range} km of range`);
  return `<div class="advice wet"><b>Not possible on this battery</b>No set of charging stations for this vehicle gets you there with ${pct(D.reserve)} left.${tips.length ? `</div><div class="advice"><b>What would work</b>${tips.map(t => t[0].toUpperCase() + t.slice(1)).join('.<br>')}.` : ' A bigger battery would not fix it either.'}</div>`;
}
function evCard(t) {
  const e = t.ev, r = t.fastest, n = e.stops.length, W = 360, H = 118, x0 = 34, y = b => 8 + (1 - b) * 88;
  const cum = [0]; for (let i = 1; i < r.coords.length; i++) cum[i] = cum[i - 1] + map.distance(r.coords[i - 1], r.coords[i]);
  const X = i => x0 + cum[i] / Math.max(1, cum.at(-1)) * (W - x0 - 6), step = Math.max(1, Math.floor(r.coords.length / 500));
  const jump = i => Math.abs(r.battery[i] - (r.battery[i - 1] ?? r.battery[i])) > .004 || Math.abs((r.battery[i + 1] ?? r.battery[i]) - r.battery[i]) > .004;
  const d = r.battery.map((b, i) => i % step && i < r.battery.length - 1 && !jump(i) ? '' : `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${y(b).toFixed(1)}`).join('');
  const why = e.after && !e.after.ok ? `<div class="advice wet"><b>Charge where you arrive</b>With ${pct(e.arrive)} left you may not reach the next station, ${esc(e.after.name)} in ${esc(e.after.near)}, ${dur(e.after.min)} away. Any normal socket at your destination will do.</div>` : '';
  return `${why}${n ? `<ol class="chs">${e.stops.map((s, i) => `<li><b>${i + 1}</b><span>${esc(s.name)}, ${esc(s.near)}</span><span>${dur(s.min)}</span><small>Arrive at ${clock(when(), s.after / 60)} with ${pct(s.arrive)}, leave with ${pct(s.leave)}, at ${s.kw} kW${s.approx ? '. Exact place not confirmed' : ''}</small></li>`).join('')}</ol>` : ''}
    <details open><summary>Battery along the way</summary><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Battery level along the route">${[0, .5, 1].map(v => `<path d="M${x0} ${y(v)}H${W - 6}" stroke="#d9dfdb"/><text x="${x0 - 5}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join('')}
    <path d="M${x0} ${y(D.reserve)}H${W - 6}" stroke="var(--bad)" stroke-dasharray="3 4"/><path d="${d}" fill="none" stroke="#0b7a3b" stroke-width="2" stroke-linejoin="round"/><rect id="ev-hit" x="${x0}" y="0" width="${W - x0}" height="100" fill="transparent"/><text x="${x0}" y="${H - 5}">Start</text><text x="${W - 6}" y="${H - 5}" text-anchor="end">${dist(r.km)}</text></svg>
    <p class="hint">The dashed line is the ${pct(D.reserve)} reserve. This trip climbs ${e.climb.toLocaleString('en-IN')} m in total and uses about ${e.kwh} kWh.</p></details>`;
}
function evHover(t) {
  const h = $('#ev-hit'), r = t.fastest; if (!h) return;
  const cum = [0]; for (let i = 1; i < r.coords.length; i++) cum[i] = cum[i - 1] + map.distance(r.coords[i - 1], r.coords[i]);
  h.onmousemove = e => { const b = h.getBoundingClientRect(), k = (e.clientX - b.left) / b.width * cum.at(-1); let i = cum.findIndex(c => c >= k); if (i < 0) i = cum.length - 1; tip(e, `${dist(cum[i] / Math.max(1, cum.at(-1)) * r.km)}: ${pct(r.battery[i])}`); };
  h.onmouseleave = () => $('#tip').hidden = true;
}

let whenTimer;
function timeChip() { const t = when(), soon = Math.abs(at(t) - at(D.now)) < 9e5; $('#chip-time').textContent = $('#m-time').textContent = soon ? 'Leave now' : `${day(t)}, ${clock(t)}`; }
$('#date').onchange = $('#time').onchange = () => { if (!$('#date').value || !$('#time').value) return; timeChip(); clearTimeout(whenTimer); whenTimer = setTimeout(() => { loadRain(); route(); }, 120); };
$('#now').onclick = async () => { try { D.now = (await api('/api/now')).now; } catch { /* keep the last known time */ } [$('#date').value, $('#time').value] = D.now.split('T'); $('#date').onchange(); };
const SOURCE = {
  cors: ok => 'Next 6 hours: AI forecast from CORS water vapour.' + (ok ? ' Later hours: multi-day AI forecast.' : ' The weather service is offline, so later hours reuse the last one.'),
  live: () => 'Multi-day AI forecast, from the latest weather data.',
  none: () => 'The weather service did not answer. Routes work, but without rain. Press Leave now to try again, or pick a day in July 2026.',
  archive: () => 'Multi-day AI forecast, using only what was known on that date.',
};
let rainSeq = 0;
async function loadRain() {
  const me = ++rainSeq;
  $('#source').className = 'hint'; $('#source').textContent = 'Loading the rain forecast';
  try {
    const r = await api('/api/rain?when=' + encodeURIComponent(when()));
    if (me !== rainSeq) return;
    rain = r.source === 'none' ? null : r; $('#source').textContent = SOURCE[r.source](r.model_ok); paint(); station(selected);
  } catch (e) {
    if (me !== rainSeq) return;
    rain = null; $('#source').className = 'err'; $('#source').textContent = e.message; paint();
  }
}
const cellColor = g => rain && $('#rain-on').checked ? rainColor(rain.cells[g]) : '#a9b3ad';
$('#rain-on').onchange = () => paint();
$('#st-on').onchange = e => e.target.checked ? map.addLayer(stnLayer) : map.removeLayer(stnLayer);
function paint() { for (const l of [...roadLines, ...smallLines]) l.line.setStyle({color: cellColor(l.g)}); }

/* Every small road, loaded for the area in view once zoomed in. */
const WIDTH = [4.5, 4.5, 4, 3.5, 3, 2.4, 2, 2, 2, 1.5, 1.2];
let roadSeq = 0, roadTimer;
async function loadRoads() {
  const z = Math.floor(map.getZoom()), me = ++roadSeq;
  if (z < 12) { smallLayer.clearLayers(); smallLines = []; if (!map.hasLayer(roadLayer)) { map.addLayer(roadLayer); routeLayer.eachLayer(l => l.bringToFront?.()); } return; }
  const b = map.getBounds().pad(.15);
  try {
    const r = await api(`/api/roads?s=${b.getSouth()}&w=${b.getWest()}&n=${b.getNorth()}&e=${b.getEast()}&z=${z}`);
    if (me !== roadSeq) return;
    smallLayer.clearLayers();
    smallLines = r.sort((a, b) => b.c - a.c).map(x => ({g: x.g, line: L.polyline(x.p, {color: cellColor(x.g), weight: WIDTH[x.c], interactive: false}).addTo(smallLayer)}));
    map.removeLayer(roadLayer);
    routeLayer.eachLayer(l => l.bringToFront?.());
  } catch { /* the main roads stay visible; the next move retries */ }
}
/* ---------- names on the map ---------- */
const GROUP = {Hospital: 'red', Clinic: 'red', Pharmacy: 'red', Hotel: 'pink', Restaurant: 'orange', Cafe: 'orange', Mall: 'blue', Market: 'blue', Supermarket: 'blue', Shop: 'blue', Park: 'green', Viewpoint: 'green', Attraction: 'green', Lake: 'green', Peak: 'green', Waterfall: 'green'};
const AREAS = ['village', 'Area', 'Colony', 'Hamlet'], markLayer = L.layerGroup().addTo(map), pen = document.createElement('canvas').getContext('2d');
let markSeq = 0, markTimer;
async function loadMarks() {
  const z = Math.floor(map.getZoom()), me = ++markSeq;
  if (z < 13 || !$('#names-on').checked) { markLayer.clearLayers(); return; }
  const b = map.getBounds(), l = await api(`/api/marks?s=${b.getSouth()}&w=${b.getWest()}&n=${b.getNorth()}&e=${b.getEast()}&z=${z}`).catch(() => null);
  if (me !== markSeq || !l) return;
  markLayer.clearLayers(); const taken = []; pen.font = '600 12px "Segoe UI", system-ui, sans-serif';
  for (const p of l) {
    const at = map.latLngToContainerPoint([p.lat, p.lon]), place = AREAS.includes(p.kind), text = p.name.length > 26 ? p.name.slice(0, 25) + '…' : p.name, w = pen.measureText(text).width + (place ? 8 : 22);
    const x = place ? at.x - w / 2 : at.x - 7, box = [x - 5, at.y - 13, x + w + 5, at.y + 13];  // only names that have room
    if (taken.some(t => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1])) continue;
    taken.push(box);
    L.marker([p.lat, p.lon], {title: `${p.name}, ${p.kind}`, zIndexOffset: -900, icon: L.divIcon({className: `name ${place ? 'area' : GROUP[p.kind] ?? ''}`, iconSize: [w, 24], iconAnchor: [place ? w / 2 : 7, 12], html: `<span>${esc(text)}</span>`})})
      .bindPopup(() => endMenu(p, `<b>${esc(p.name)}</b><p>${esc([p.kind[0].toUpperCase() + p.kind.slice(1), p.area].filter(Boolean).join(', '))}</p>`), POP()).addTo(markLayer);
    if (taken.length > 60) break;
  }
}
map.on('moveend', () => { clearTimeout(markTimer); if (driving) markLayer.clearLayers(); else markTimer = setTimeout(loadMarks, 150); });
$('#names-on').onchange = loadMarks;
map.on('moveend', () => { clearTimeout(roadTimer); if (!driving) roadTimer = setTimeout(loadRoads, 120); });

let routeSeq = 0;
async function route() {
  stopDrive();
  const me = ++routeSeq;
  if (!ends.from || !ends.to) { trip = null; routeLayer.clearLayers(); sheet(''); return; }
  try {
    const t = await api('/api/route', {a: [ends.from.lat, ends.from.lon], b: [ends.to.lat, ends.to.lon], when: when(), ev: evTrip()});
    if (me !== routeSeq) return;
    if (t.fail) { trip = null; routeLayer.clearLayers(); sheet(evFail(t.fail)); return; }
    const fit = !trip || JSON.stringify(trip.fastest.coords) !== JSON.stringify(t.fastest.coords);
    trip = t; chosen = 'fastest'; drawTrip(fit);
  } catch (e) {
    if (me !== routeSeq) return;
    trip = null; routeLayer.clearLayers(); sheet(`<p class="err">${esc(e.message)}</p>`);
  }
}
function drawTrip(fit) {
  routeLayer.clearLayers();
  const names = {fastest: ['Fastest', 'var(--ink)', '#17211c'], drier: ['Drier forecast', 'var(--s2)', '#f47230']};
  for (const k of ['fastest', 'drier'].filter(k => trip[k]).sort(a => a === chosen ? 1 : -1)) {
    if (k === chosen) L.polyline(trip[k].coords, {color: '#fff', weight: 10, opacity: .9, interactive: false}).addTo(routeLayer);
    L.polyline(trip[k].coords, {color: names[k][2], weight: k === chosen ? 6 : 4, opacity: k === chosen ? 1 : .6}).addTo(routeLayer).on('click', e => { L.DomEvent.stop(e); chosen = k; drawTrip(); });
  }
  // Join each pin to the point on the road where the route really starts and ends.
  trip.snap.forEach((q, i) => { const p = ends[i ? 'to' : 'from']; if (p && q.m > 5) L.polyline([[p.lat, p.lon], q.at], {color: '#17211c', weight: 3, dashArray: '2 7', interactive: false}).addTo(routeLayer); });
  trip.ev?.stops.forEach((s, i) => L.marker(s.at, {icon: L.divIcon({className: 'stop', iconSize: [28, 28], html: i + 1}), title: `Charge ${dur(s.min)} at ${s.name}`, zIndexOffset: 600}).addTo(routeLayer));
  if (fit) map.fitBounds(L.polyline(trip.fastest.coords).getBounds(), room());
  const r = trip[chosen], dry = trip.source === 'none', now = trip.depart[0]?.wet_min ?? 0, best = trip.depart.reduce((a, b) => b.wet_min < a.wet_min ? b : a, trip.depart[0]);
  const iso = when(), share = now / Math.max(1, trip.fastest.drive_min ?? trip.fastest.min);
  // Advice only where the replay showed it helps: a forecast of 30 % or more of the drive in rain.
  let advice;
  if (dry) advice = '';
  else if (share < .3) advice = `<div class="advice"><b>Good to leave at ${clock(iso)}</b>${now < 1 ? 'Little or no rain is expected on the way.' : `About ${dur(now)} of the drive is likely to be in rain.`}</div>`;
  else if (now - best.wet_min >= 5) advice = `<div class="advice wet"><b>Leave around ${clock(iso, best.delay)}</b>Waiting ${best.delay} h cuts the expected time in rain from ${dur(now)} to ${dur(best.wet_min)}.</div>`;
  else advice = `<div class="advice wet"><b>Expect rain</b>${now < 5 ? 'It is a short drive, but rain is likely on the way.' : `About ${dur(now)} of the drive is likely to be in rain${trip.depart.length > 1 ? ', and waiting is not forecast to help much' : ''}.`}</div>`;
  const e = trip.ev, n = e?.stops.length, bat = !e ? '' : `<p class="state">${n ? `${n} charging stop${n > 1 ? 's' : ''}, ${dur(r.min - r.drive_min)} charging. ` : 'No charging needed. '}You arrive with ${pct(e.arrive)}.</p>`;
  const head = `<div class="sum"><strong>${dur(r.min)}</strong><span>${dist(r.km)}, arrive ${clock(iso, r.min / 60)}</span></div>${bat}<div class="acts"${e ? '' : ' style="margin-top:12px"'}><button type="button" class="go" id="go">Start</button><button type="button" class="go alt" id="sim">Preview</button></div>`;
  const opts = ['fastest', 'drier'].filter(k => trip[k]).map(k => `<button type="button" class="opt" data-k="${k}" aria-pressed="${k === chosen}"><i style="background:${names[k][1]}"></i><span>${names[k][0]}</span><strong>${dur(trip[k].min)}</strong><small>${dist(trip[k].km)}${dry ? '' : `, ${pct(Math.min(1, trip[k].wet_min / Math.max(.1, trip[k].min)))} chance of rain on the way`}</small></button>`).join('');
  const chance = w => Math.min(1, w / Math.max(.1, trip.fastest.drive_min ?? trip.fastest.min));
  const barRows = (list, name) => `<div class="bars">${list.map(d => `<span>${name(d)}</span><div style="width:${100 * chance(d.wet_min)}%"></div><span>${pct(chance(d.wet_min))}</span>`).join('')}</div>`;
  const bars = trip.depart.length < 2 ? '' : `<details><summary>Rain on the way, by departure</summary>${barRows(trip.depart, d => clock(iso, d.delay))}</details>`;
  const days = trip.days.length < 2 ? '' : `<details><summary>Same trip on the next days</summary>${barRows(trip.days, d => `${weekday(iso, 24 * d.day)} ${day(iso, 24 * d.day)}`)}<p class="hint" style="margin-top:8px">Chance of rain on the way, leaving at ${clock(iso)}. Later days are less certain.</p></details>`;
  sheet(`${head}${trip.ev ? advice + evCard(trip) : advice + opts}
    ${trip.beyond_forecast ? '<p class="hint">This drive runs past the end of the forecast. The last part uses the final forecast hour.</p>' : ''}
    ${Math.max(...trip.snap.map(q => q.m)) > 300 ? `<p class="hint">The nearest road is ${(Math.max(...trip.snap.map(q => q.m)) / 1000).toFixed(1)} km from one of your points.</p>` : ''}
    <details><summary>Directions</summary><ol class="steps">${r.steps.map(s => `<li><span>${esc(s.verb)} ${esc(s.road)}</span><span>${s.charge ? dur(s.charge) : dist(s.km)}</span></li>`).join('')}</ol></details>${bars}${days}
    <details><summary>Correction stations along the way</summary><ol class="steps">${r.bases.map(b => `<li><span>${b.station}, up to ${b.far} km away</span><span>${b.km} km</span></li>`).join('')}</ol></details>`);
  document.querySelectorAll('.opt').forEach(b => b.onclick = () => { chosen = b.dataset.k; drawTrip(); });
  $('#go').onclick = () => drive(true); $('#sim').onclick = () => drive(false); if (trip.ev) evHover(trip);
}

/* ---------- position ---------- */
const S = code => D.stations.find(s => s.code === code);
function bases() {
  const r = S($('#rover').value);
  $('#base').innerHTML = (D.fusion ? '<option value="">Best of 3 (AI)</option>' : '') + D.stations.filter(s => s !== r).map(s => ({s, d: map.distance([s.lat, s.lon], [r.lat, r.lon]) / 1000})).sort((a, b) => a.d - b.d)
    .map(({s, d}) => `<option value="${s.code}" ${!D.fusion && s.code === r.base ? 'selected' : ''}>${s.code}, ${Math.round(d)} km</option>`).join('');
}
$('#fix').onsubmit = async e => {
  e.preventDefault();
  const b = $('#run'), st = $('#status');
  b.disabled = true; st.className = 'hint'; st.textContent = 'Starting';
  try {
    const {job} = await api('/api/position', {rover: $('#rover').value, base: $('#base').value || null, doy: +$('#day').value, start: +$('#start').value, hours: +$('#hrs').value});
    for (;;) {
      await new Promise(r => setTimeout(r, 500));
      const j = await api('/api/position/' + job);
      if (j.step === 'error') throw Error(j.msg);
      if (j.step === 'done') { st.textContent = D.examples ? 'Saved result, solved earlier from the raw station files.' : `Unpacked in ${j.result.seconds[0]} s, solved in ${j.result.seconds[1]} s`; result(j.result); break; }
      st.textContent = j.msg;
    }
  } catch (err) { st.className = 'err'; st.textContent = err.message; }
  b.disabled = false;
};
const nice = v => [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(x => x >= v) ?? 10000;
function scatter(r, color) {
  const h = r.e.map((e, i) => Math.max(Math.abs(e), Math.abs(r.n[i]))).sort((a, b) => a - b);
  const R = nice(h[Math.floor(h.length * .95)]), k = 140 / R, out = h.filter(v => v > R).length;
  const pts = r.e.map((e, i) => Math.abs(e) <= R && Math.abs(r.n[i]) <= R ? `<circle cx="${(160 + e * k).toFixed(1)}" cy="${(160 - r.n[i] * k).toFixed(1)}" r="2.6"/>` : '').join('');
  return `<svg viewBox="0 0 320 345" role="img" aria-label="Scatter of position errors, axis limit ${len(R)}"><g fill="none" stroke="#d9dfdb"><circle cx="160" cy="160" r="70"/><circle cx="160" cy="160" r="140"/><path d="M20 160H300M160 20V300"/></g>
    <g fill="${color}" fill-opacity=".45">${pts}</g><text x="163" y="16">North</text><text x="318" y="156" text-anchor="end">East</text><text x="160" y="318" text-anchor="middle">Inner ring ${len(R / 2)}, outer ring ${len(R)}</text><text x="160" y="337" text-anchor="middle">${out ? `${out} of ${h.length} points fall outside` : ''}</text></svg>`;
}
function timeline(c, p) {
  const W = 840, H = 270, x0 = 52, y1 = 236, secs = t => t.split(':').reduce((a, v) => a * 60 + +v, 0);
  const ser = [p, c].map(r => ({t: r.t.map(secs), h: r.e.map((e, i) => Math.max(.1, Math.hypot(e, r.n[i]))), r}));
  const a = Math.min(ser[0].t[0], ser[1].t[0]), z = Math.max(ser[0].t.at(-1), ser[1].t.at(-1));
  const X = t => x0 + (t - a) / Math.max(1, z - a) * (W - x0 - 10), Y = v => y1 - (Math.log10(Math.min(v, 1e4)) + 1) / 5 * (y1 - 14);
  // Break the line where epochs are missing rather than drawing across the gap.
  const path = s => s.t.map((t, i) => `${i && t - s.t[i - 1] <= 90 ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(s.h[i]).toFixed(1)}`).join('');
  const ist = t => { const m = Math.floor(t / 60 + 330) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const ticks = []; for (let t = Math.ceil(a / 1800) * 1800; t <= z; t += (z - a > 12000 ? 3600 : 1800)) ticks.push(t);
  const el = document.createElement('div');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Horizontal error over time, log scale">${[.1, 1, 10, 100, 1000, 1e4].map(v => `<path d="M${x0} ${Y(v)}H${W - 10}" stroke="#e6eae7"/><text x="${x0 - 8}" y="${Y(v) + 4}" text-anchor="end">${v < 1 ? '1 mm' : v < 100 ? v + ' cm' : v / 100 + ' m'}</text>`).join('')}
    ${ticks.map(t => `<text x="${X(t)}" y="${H - 14}" text-anchor="middle">${ist(t)}</text>`).join('')}
    <path d="M${x0} ${Y(7)}H${W - 10}" stroke="#5c6862" stroke-dasharray="4 4"/><text x="${W - 12}" y="${Y(7) - 5}" text-anchor="end">7 cm</text>
    <g fill="none" stroke-width="2" stroke-linejoin="round"><path d="${path(ser[0])}" stroke="var(--s2)"/><path d="${path(ser[1])}" stroke="var(--s1)"/></g><path id="cross" stroke="#17211c" d=""/><rect x="${x0}" y="0" width="${W - x0}" height="${y1}" fill="transparent"/></svg>`;
  const svg = el.firstChild, near = (s, t) => { let b = 0; s.t.forEach((v, i) => { if (Math.abs(v - t) < Math.abs(s.t[b] - t)) b = i; }); return b; };
  svg.onmousemove = e => {
    const m = svg.getBoundingClientRect(), t = a + ((e.clientX - m.left) / m.width * W - x0) / (W - x0 - 10) * (z - a);
    if (t < a || t > z) return svg.onmouseleave();
    const i = near(ser[0], t), j = near(ser[1], t);
    svg.querySelector('#cross').setAttribute('d', `M${X(t)} 14V${y1}`);
    tip(e, `${ist(t)} IST\nCorrected ${len(ser[1].h[j])}${c.fixed[j] ? `, ${c.word}` : `, not ${c.word}`}\nUncorrected ${len(ser[0].h[i])}\n${c.sats[j]} satellites`);
  };
  svg.onmouseleave = () => { $('#tip').hidden = true; svg.querySelector('#cross').setAttribute('d', ''); };
  return el;
}
function tip(e, text) { const t = $('#tip'); t.textContent = text; t.hidden = false; t.style.left = Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8) + 'px'; t.style.top = e.clientY + 14 + 'px'; }
function result(r) {
  const s = r.stats, p = r.phone_stats, w = r.corrected.word = r.auto ? 'trusted' : 'locked';
  $('#lab').innerHTML = `<div class="inner"><p class="verdict">${len(s.h50)} median error</p>
    <p class="sub">${r.rover} corrected from ${r.base}${r.auto ? ', combined by the trained model' : `, ${r.baseline_km} km away`}. Uncorrected, the median error is ${len(p.h50)}.</p>
    <div class="plots"><div class="plot"><h3><i class="key" style="background:var(--s2)"></i>Without corrections</h3>${scatter(r.phone, 'var(--s2)')}</div><div class="plot"><h3><i class="key" style="background:var(--s1)"></i>With CORS corrections</h3>${scatter(r.corrected, 'var(--s1)')}</div></div>
    <div class="plot"><h3>Horizontal error over time (IST)</h3><div class="lg"><span><i class="key" style="background:var(--s2)"></i>Without corrections</span><span><i class="key" style="background:var(--s1)"></i>With corrections</span></div><div id="tl"></div></div>
    <div class="plot" style="margin-top:18px"><table><thead><tr><th>Position error</th><th>Median</th><th>95% within</th><th>Median height</th><th>Within 7 cm</th></tr></thead><tbody>
    <tr><td>Without corrections</td><td>${len(p.h50)}</td><td>${len(p.h95)}</td><td>${len(p.v50)}</td><td>${p.within7}%</td></tr>
    <tr><td>With corrections</td><td>${len(s.h50)}</td><td>${len(s.h95)}</td><td>${len(s.v50)}</td><td>${s.within7}%</td></tr>
    ${s.locked_h50 != null ? `<tr><td>With corrections, while ${w} (${s.fix}% of the time)</td><td>${len(s.locked_h50)}</td><td>${len(s.locked_h95)}</td><td>–</td><td>${s.locked_within7}%</td></tr>` : ''}</tbody></table>
    <p class="hint" style="margin:10px 0 0">${r.auto ? 'Trusted means the model expects a small error. It judges from what the receiver knows at that moment and never sees the true position.' : 'Locked means the carrier-phase cycle counts are resolved. A receiver knows this about itself, so the app can tell when to trust the position.'}</p></div>
    <p style="max-width:260px"><button class="go alt" id="use">Navigate from ${r.rover}</button></p></div>`;
  $('#tl').append(timeline(r.corrected, r.phone));
  $('#use').onclick = () => { const s = S(r.rover); show('nav'); setEnd('from', {name: `${s.code} station`, lat: s.lat, lon: s.lon}); };
}
const july = ([a, b]) => `${a - 181} to ${b - 181} July`;
function streets() {
  if (!D.urban) return '';
  const names = {open: 'Open sky', wide: 'Wide road, low buildings', town: 'Town street', dense: 'Dense street, tall buildings'}, pc = v => `${Math.round(v)}%`;
  return `<h2 style="margin-top:18px">Between buildings</h2><table><thead><tr><th>Within 7 cm</th><th>Nearest only</th><th>Best of 3 (AI)</th><th>Median</th></tr></thead><tbody>${Object.entries(names).map(([k, n]) => {
    const r = D.urban.filter(x => x.street === k), one = r.find(x => x.solution.startsWith('Nearest')), ai = r[r.length - 1];
    return `<tr><td>${n}</td><td>${pc(one.within_7cm_pct)}</td><td>${pc(ai.within_7cm_pct)}</td><td>${len(ai.median_cm)}</td></tr>`;
  }).join('')}</tbody></table><p class="hint" style="margin-top:10px">Same days, with the satellites that buildings would hide removed from the real data. Signals reflected off walls are not included, so real streets will be harder.</p>`;
}
function bench() {
  const f = D.fusion; if (!f) return;
  const row = (n, x) => `<tr><td>${n}</td><td>${len(x.h50)}</td><td>${Math.round(x.within7)}%</td><td>${len(x.h95)}</td></tr>`;
  const a = f.fused, st = Object.entries(f.by_station), bad = st.filter(([, v]) => v.t_within7 != null && v.t_within7 < 85).map(([k]) => k);
  $('#bench').innerHTML = `<h2>Measured on days it never saw</h2>
    <table><thead><tr><th>All 15 stations, ${july(f.test)}</th><th>Median</th><th>Within 7 cm</th><th>95% within</th></tr></thead><tbody>
    ${row('Nearest station only', f.single)}${row('Best of 3 (AI)', a)}
    ${row(`Best of 3, trusted, ${Math.round(a.trusted)}% of the time`, {h50: a.t_h50, within7: a.t_within7, h95: a.t_h95})}</tbody></table>
    <p class="hint" style="margin-top:10px">Horizontal error over ${a.n.toLocaleString()} positions, from one 6-hour window per station per day, start-up included. The model was trained on ${july(f.train)}.${bad.length ? ` The trusted mark is less reliable at ${bad.join(', ')}.` : ''} These are open-sky survey receivers standing still. A phone, or a vehicle in a narrow valley, will do worse.</p>${streets()}`;
  $('#lab').innerHTML = `<div class="inner"><p class="verdict">${len(a.h50)} median error</p><p class="sub">Across ${st.length} stations on ${july(f.test)}, which the model never saw. Height is ${len(a.v50)}. Compute a position to see one station in detail.</p>
    <div class="plot"><table><thead><tr><th>Station</th><th>Nearest only, median</th><th>Best of 3, median</th><th>Nearest only, within 7 cm</th><th>Best of 3, within 7 cm</th><th>Trusted</th><th>Trusted within 7 cm</th></tr></thead><tbody>
    ${st.map(([k, v]) => `<tr><td>${k}</td><td>${len(v.before_h50)}</td><td>${len(v.h50)}</td><td>${Math.round(v.before_within7)}%</td><td>${Math.round(v.within7)}%</td><td>${Math.round(v.trusted)}%</td><td>${v.t_within7 == null ? 'none' : `${Math.round(v.t_within7)}%`}</td></tr>`).join('')}</tbody></table></div></div>`;
}

/* ---------- stations ---------- */
function station(code) {
  selected = code;
  const s = S(code), r = rain?.stations[code]; if (!r) { $('#station').innerHTML = ''; return; }
  const v = r.history ?? [], ok = v.filter(x => x != null);
  let spark = `<p class="hint">${r.history ? 'No water vapour data for this period.' : 'CORS water vapour is only available from 1 to 31 July 2026, when the station data was recorded.'}</p>`;
  if (ok.length > 1) {
    const lo = Math.min(...ok) - 1, hi = Math.max(...ok) + 1, X = i => 8 + i * 26, Y = y => 76 - (y - lo) / (hi - lo) * 60;
    let pen = false; const d = v.map((y, i) => { if (y == null) { pen = false; return ''; } const c = `${pen ? 'L' : 'M'}${X(i)} ${Y(y)}`; pen = true; return c; }).join('');
    spark = `<svg viewBox="0 0 360 100" role="img" aria-label="Water vapour over the last 12 hours"><path d="${d}" fill="none" stroke="var(--s1)" stroke-width="2"/>${v.map((y, i) => y == null ? '' : `<rect x="${X(i) - 13}" y="0" width="26" height="80" fill="transparent" data-t="${12 - i ? `${12 - i} h ago` : 'Now'}: ${y} mm"/>`).join('')}<text x="8" y="96">12 h ago</text><text x="320" y="96" text-anchor="middle">Now</text>${v[12] != null ? `<circle cx="${X(12)}" cy="${Y(v[12])}" r="4" fill="var(--s1)"/><text x="${X(12) + 5}" y="${Y(v[12]) - 8}" text-anchor="middle">${v[12]}</text>` : ''}</svg>`;
  }
  const iso = rain.start.slice(0, 16);
  $('#station').innerHTML = `<h2 style="margin-top:0">${s.code}, near ${esc(s.near)}</h2><p class="hint">${s.elev} m height, ${day(iso)}, ${clock(iso)} IST</p>
    <h2>Water vapour overhead (mm)</h2>${spark}<h2>Chance of rain in each hour ahead</h2>
    ${r.p.some(p => p != null) ? `<div class="bars">${r.p.map((p, i) => `<span>${clock(iso, i)}</span><div style="width:${100 * (p ?? 0)}%"></div><span>${pct(p ?? 0)}</span>`).join('')}</div>` : '<p class="hint">No forecast here at this hour, because the station has a data gap.</p>'}`;
  $('#station').querySelectorAll('[data-t]').forEach(x => { x.onmousemove = e => tip(e, x.dataset.t); x.onmouseleave = () => $('#tip').hidden = true; });
  document.querySelectorAll('tr.pick').forEach(t => t.classList.toggle('on', t.dataset.c === code));
}
function table() {
  $('#stations').innerHTML = `<h2>Station coordinates</h2><p class="hint">Day-to-day repeatability of the 24 h network solution, in mm.</p><table><thead><tr><th>Station</th><th>East</th><th>North</th><th>Up</th><th>3D</th></tr></thead><tbody>
    ${D.stations.map(s => `<tr class="pick" data-c="${s.code}"><td><button>${s.code}</button></td>${[...s.repeat_mm, s.repeat3d_mm].map(v => `<td>${v.toFixed(1)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    ${forecastCard()}`;
  document.querySelectorAll('tr.pick').forEach(t => t.onclick = () => { station(t.dataset.c); $('#net').scrollTo({top: 0}); });
}

function forecastCard() {
  const m = D.model?.leads?.monsoon, c = D.checks ?? {};
  if (!m) return '';
  const row = (n, x) => x?.warned ? `<tr><td>${n}</td><td>${Math.round(x.wet_now)} min</td><td>${Math.round(x.wet_best)} min</td><td>${Math.round(x.wet_random)} min</td></tr>` : '';
  const cal = D.model.calibration?.filter(x => x.lo < .5) ?? [];
  return `<h2>How good is the multi-day forecast?</h2><p class="hint">Trained on March 2024 to February 2026, then tested on June to September 2026. The score is how well it ranks rainy hours above dry ones: 50 is guessing, 100 is perfect.</p>
    <table><thead><tr><th>Days ahead</th><th>CorbettMap model</th><th>Raw weather forecast</th><th>Usual for the season</th></tr></thead><tbody>
    ${Object.entries(m).map(([k, x]) => `<tr><td>${k}</td><td>${Math.round(x.auc * 100)}</td><td>${Math.round(x.auc_raw * 100)}</td><td>${Math.round(x.auc_clim * 100)}</td></tr>`).join('')}</tbody></table>
    <h2>Can you trust the percentages?</h2><table><thead><tr><th>When it said</th><th>It rained</th></tr></thead><tbody>${cal.map(x => `<tr><td>${Math.max(0, Math.round(x.lo * 100))}–${Math.round(x.hi * 100)}%</td><td>${(x.rained * 100).toFixed(0)}% of the time</td></tr>`).join('')}</tbody></table>
    <p class="hint" style="margin-top:8px">March to December 2026, all lead times. Rainfall comes from ERA5 reanalysis, not rain gauges.</p>
    ${corsCard()}
    <h2>Does waiting for the suggested hour help?</h2><table><thead><tr><th>Time in rain, when warned</th><th>Leave now</th><th>Suggested</th><th>Any later hour</th></tr></thead><tbody>${row('CORS forecast', c.cors)}${row('Multi-day forecast', c.model)}</tbody></table>`;
}

function corsCard() {
  const c = D.cors; if (!c?.scores) return '';
  const row = (n, k) => `<tr><td>${n}</td><td>${(c.scores[k].auc * 100).toFixed(1)}</td><td>${(c.scores[k].brier * 100).toFixed(1)}</td></tr>`;
  const names = {forecast: 'Retrained forecast', vapour: 'CORS water vapour alone', both: 'Forecast and CORS water vapour', simple: 'Adjusted forecast', simple_both: 'Adjusted forecast and CORS water vapour'};
  return `<h2>Does CORS water vapour help the next 6 hours?</h2><p class="hint">Trained on ${c.train}, tested on ${c.test}. The app ${c.use === 'raw' ? 'uses the multi-day forecast here too, because that did best in training' : `uses “${names[c.use]}” for July 2026, because that did best in training`}.</p>
    <table><thead><tr><th>Forecast</th><th>Ranking score, higher is better</th><th>Error, lower is better</th></tr></thead><tbody>${row('Multi-day forecast', 'raw')}${row('Same, retrained on July', 'forecast')}${row(names.vapour, 'vapour')}${row(names.both, 'both')}</tbody></table>`;
}

/* ---------- start ---------- */
(async () => {
  try { D = await api('/api/init'); } catch (e) { sheet(`<p class="err">CorbettMap could not start. Check your connection and reload. ${esc(e.message)}</p>`); return; }
  const W = {motorway: 4, trunk: 3.5, primary: 2.5, secondary: 1.6};
  roadLines = D.roads.map(r => ({g: r.g, line: L.polyline(r.p, {color: '#a9b3ad', weight: W[r.hw] ?? 1.6, interactive: false}).addTo(roadLayer)}));
  $('#net-size').textContent = `${D.network.km.toLocaleString('en-IN')} km of road on the map.`;
  const world = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
  L.polygon([world, D.border], {pane: 'mask', renderer: L.svg({pane: 'mask', padding: 1}), stroke: false, fillColor: '#e9ede9', fillOpacity: 1, interactive: false}).addTo(map);
  L.polyline(D.border, {color: '#0f4a38', weight: 2, interactive: false}).addTo(map);
  const frame = L.latLngBounds(D.border); map.invalidateSize(); map.setMaxBounds(frame.pad(.35)); map.fitBounds(frame, phone() ? {padding: [8, 8]} : room());
  evStart();
  D.stations.forEach(s => L.marker([s.lat, s.lon], {icon: L.divIcon({className: 'stn', iconSize: [40, 20], html: `<span>${s.code}</span>`}), title: `${s.code}, near ${s.near}`}).addTo(stnLayer).on('click', () => { if (!driving) { openUi(); show('net'); station(s.code); } }));
  $('#rover').innerHTML = D.stations.map(s => `<option ${s.code === 'JOSH' ? 'selected' : ''}>${s.code}</option>`).join('');
  $('#rover').onchange = bases; bases();
  $('#day').innerHTML = D.days.map(d => `<option value="${181 + d}" ${d === 5 ? 'selected' : ''}>${d} July</option>`).join('');
  $('#start').innerHTML = [...Array(24)].map((_, h) => `<option value="${h}">${String((h + 5) % 24).padStart(2, '0')}:30${h > 18 ? ' next day' : ''}</option>`).join('');
  if (D.examples) {  // online: one saved run per station
    const show = () => { const x = D.examples[$('#rover').value]; $('#day').value = x.doy; $('#start').value = x.start; $('#hrs').value = x.hours; };
    $('#day').innerHTML = [...new Set(Object.values(D.examples).map(x => x.doy))].sort().map(d => `<option value="${d}">${d - 181} July</option>`).join('');
    for (const s of ['base', 'day', 'start', 'hrs']) $('#' + s).disabled = true;
    $('#rover').innerHTML = D.stations.filter(s => D.examples[s.code]).map(s => `<option ${s.code === 'JOSH' ? 'selected' : ''}>${s.code}</option>`).join('');
    $('#rover').onchange = () => { bases(); show(); }; $('#rover').onchange();
    $('#run').textContent = 'Show result'; $('#pos-note').textContent = 'Results solved earlier from the raw station files, one example per station, from days the AI never saw. The rover is a station with a known location, so the error is measured.';
    $('#privacy').hidden = false;
  }
  $('#date').min = D.first; $('#date').max = D.last;
  [$('#date').value, $('#time').value] = D.now.split('T'); timeChip();
  bench(); table(); await loadRain();
})();
