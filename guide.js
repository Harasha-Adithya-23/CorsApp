/* Menu, location, turn-by-turn guidance, voice and installing. Uses the helpers in app.js. */

/* ---------- menu ---------- */
const PANELS = ['vehicle', 'time', 'layers', 'voice', 'install', 'about'];
// One history entry while something is open, so the phone's back button closes it.
function openUi() { if (!history.state?.ui) history.pushState({ui: 1}, ''); }
function menu(p) {
  openUi(); $('#drawer').hidden = $('#shade').hidden = false; $('#drawer').scrollTop = 0;
  $('#items').hidden = !!p; $('#dback').hidden = !p; $('#dlogo').hidden = !!p;
  PANELS.forEach(x => $('#p-' + x).hidden = x !== p);
  $('#dtitle').textContent = p ? $('#p-' + p).dataset.title : 'CorbettMap';
  $(p ? '#dback' : '#dclose').focus();
}
const shut = () => { $('#drawer').hidden = $('#shade').hidden = true; };
const back = () => { shut(); if (history.state?.ui) history.back(); else show('nav'); };
addEventListener('popstate', () => { shut(); if (tab !== 'nav') show('nav'); });
$('#menu').onclick = () => menu(); $('#dback').onclick = () => menu(); $('#dclose').onclick = $('#shade').onclick = back;
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#drawer').hidden) back(); });
document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => menu(b.dataset.open));
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
  const g = b.dataset.go;
  if (g === 'pos' || g === 'net') { shut(); show(g); return; }
  back(); if (g === 'near') nearest(); else if (b.closest('#drawer')) $('#to').focus();
});

/* ---------- location ---------- */
const inside = (la, lo) => { let c = false; for (let i = 0, j = D.border.length - 1; i < D.border.length; j = i++) { const [a, b] = D.border[i], [x, y] = D.border[j]; if (b > lo !== y > lo && la < (x - a) * (lo - b) / (y - b) + a) c = !c; } return c; };
const locate = () => new Promise((ok, no) => {
  if (!navigator.geolocation || !isSecureContext) return no(Error('Location needs a secure (https) address.'));
  navigator.geolocation.getCurrentPosition(p => ok(p.coords), e => no(Error(e.code === 1 ? 'Location is turned off for this app. Allow it in your phone or browser settings.' : 'Your location is not available right now.')), {enableHighAccuracy: true, timeout: 10000, maximumAge: 20000});
});
let me;
function dot(p, acc) {
  me?.remove();
  me = L.layerGroup([L.circle(p, {radius: Math.min(acc, 2000), stroke: false, fillColor: '#257de0', fillOpacity: .13, interactive: false}), L.marker(p, {icon: L.divIcon({className: 'car', iconAnchor: [11, 11]}), interactive: false})]).addTo(map);
}
async function whereAmI() {
  const c = await locate();
  if (!inside(c.latitude, c.longitude)) throw Error('You are outside Uttarakhand, so pick a starting point on the map.');
  return {name: 'My location', lat: c.latitude, lon: c.longitude, acc: c.accuracy};
}
async function useHere(k) { try { const p = await whereAmI(); dot([p.lat, p.lon], p.acc); await setEnd(k, p); return true; } catch (e) { toast(e.message); return false; } }
$('#here').onclick = async () => { try { const p = await whereAmI(); dot([p.lat, p.lon], p.acc); map.setView([p.lat, p.lon], 14); toast(`Accurate to about ${Math.round(p.acc)} m`); } catch (e) { toast(e.message); } };

async function nearest() {
  let p; try { p = await whereAmI(); } catch { p = ends.from; }
  const from = p ? (p === ends.from ? p.name : 'you') : 'the middle of the map', c = p ? [p.lat, p.lon] : [map.getCenter().lat, map.getCenter().lng];
  const k = $('#ev-on').checked ? $('#ev-kind').value : null;
  const l = D.chargers.filter(x => !k || x.serves.includes(k)).map(x => ({x, d: map.distance(c, [x.lat, x.lon]) / 1000})).sort((a, b) => a.d - b.d).slice(0, 6);
  sheet(`<h2 style="margin-top:4px">Chargers nearest to ${esc(from)}</h2><p class="hint">${k ? `Only those that fit your ${short[k].toLowerCase()}. ` : ''}Straight-line distance. Tap one to go there.</p><ol class="chs">${l.map(({x, d}, i) => `<li data-i="${i}"><b>${i + 1}</b><span>${esc(x.by)}, ${esc(x.near)}</span><span>${dist(d)}</span><small>${PLUGS(x).replace(/<br>/g, '. ')}</small></li>`).join('')}</ol>`);
  document.querySelectorAll('#trip-out li').forEach(li => li.onclick = async () => { const {x} = l[li.dataset.i]; if (p && p !== ends.from) await setEnd('from', p); setEnd('to', {name: `${x.by}, ${x.near}`, lat: x.lat, lon: x.lon}); });
  map.fitBounds(L.latLngBounds([c, ...l.map(({x}) => [x.lat, x.lon])]), room());
  return l[0];
}

/* ---------- speech ---------- */
const voice = {on: localStorage.voice !== 'off', lang: localStorage.lang === 'hi' ? 'hi' : 'en'};
const pick = l => { const v = window.speechSynthesis?.getVoices() ?? []; return v.find(x => x.lang.replace('_', '-') === l + '-IN') ?? v.find(x => x.lang.startsWith(l)); };
const hindi = () => voice.lang === 'hi' && !!pick('hi');
function say(en, hi, now) {
  if (!voice.on || !window.speechSynthesis) return;
  const h = hindi() && hi, u = new SpeechSynthesisUtterance(h ? hi : en.replace(/\bNH(\d+)/g, 'N H $1').replace(/\bSH(\d+)/g, 'S H $1'));
  u.voice = pick(h ? 'hi' : 'en') ?? null; u.lang = h ? 'hi-IN' : 'en-IN';
  if (now) speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
const HI = [[/^Sharp left/, 'तेज़ बाएँ मुड़ें'], [/^Sharp right/, 'तेज़ दाएँ मुड़ें'], [/^Turn left/, 'बाएँ मुड़ें'], [/^Turn right/, 'दाएँ मुड़ें'], [/^Head/, 'चलना शुरू करें'], [/^Continue/, 'सीधे चलते रहें']];
const inHindi = s => s.verb === 'Charge at' ? `${s.road} पर चार्ज करें` : (HI.find(([r]) => r.test(s.verb))?.[1] ?? 'आगे बढ़ें') + (s.road.startsWith('the ') ? '' : `, ${s.road} पर`);
const far = km => { const m = km * 1000; return m < 950 ? [`${Math.max(50, Math.round(m / 50) * 50)} metres`, `${Math.max(50, Math.round(m / 50) * 50)} मीटर`] : [`${+km.toFixed(1)} kilometre${km < 1.05 ? '' : 's'}`, `${+km.toFixed(1)} किलोमीटर`]; };
const step = s => `${s.verb} ${s.road}`;
function voiceUi() {
  $('#v-on').checked = voice.on; $('#v-lang').value = voice.lang;
  $('#m-voice').textContent = voice.on ? (voice.lang === 'hi' ? 'Directions in Hindi' : 'Directions in English') : 'Off';
  $('#d-voice use').setAttribute('href', voice.on ? '#i-sound' : '#i-mute'); $('#d-voice').setAttribute('aria-label', voice.on ? 'Turn voice off' : 'Turn voice on');
  $('#v-note').textContent = !window.speechSynthesis ? 'This browser cannot speak.' : voice.lang === 'hi' && !pick('hi') ? 'This device has no Hindi voice, so directions will be in English. You can add one in its language settings.' : '';
  localStorage.voice = voice.on ? 'on' : 'off'; localStorage.lang = voice.lang;
}
const mute = v => { voice.on = v; if (!v) window.speechSynthesis?.cancel(); voiceUi(); };
$('#v-on').onchange = e => mute(e.target.checked); $('#d-voice').onclick = () => mute(!voice.on);
$('#v-lang').onchange = e => { voice.lang = e.target.value; voiceUi(); };
$('#v-test').onclick = () => { if (!voice.on) mute(true); say('In 200 metres, turn left onto NH7', '200 मीटर में, बाएँ मुड़ें, NH7 पर', true); };
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = voiceUi;
voiceUi();

/* ---------- driving ---------- */
function drive(live) {
  if (live && (!navigator.geolocation || !isSecureContext)) { toast('Live guidance needs a secure (https) address. You can still preview the drive.'); return; }
  stopDrive(); begin(live); wake();
}
function begin(live) {
  const r = trip[chosen], cum = [0], stepEnd = [];
  for (let i = 1; i < r.coords.length; i++) cum[i] = cum[i - 1] + map.distance(r.coords[i - 1], r.coords[i]) / 1000;
  const k = r.km / Math.max(1e-6, cum.at(-1)); cum.forEach((c, i) => cum[i] = c * k);
  r.steps.reduce((a, s, i) => stepEnd[i] = a + s.km, 0);
  // Each charging stop sits where the clock stands still, between two points at the same place.
  const c = driving = {live, r, cum, stepEnd, i: 0, km: 0, said: {}, off: 0, roads: 0, arrived: false, car: L.marker(r.coords[0], {icon: L.divIcon({className: 'car', iconAnchor: [11, 11]}), zIndexOffset: 1000}).addTo(map)};
  document.body.classList.add('driving'); $('#turn').hidden = $('#bar').hidden = false;
  map.setView(r.coords[0], live ? 16 : r.km < 30 ? 15 : 12);
  say(step(r.steps[0]), inHindi(r.steps[0]), true);
  if (live) {
    $('#d-step').textContent = 'Finding your location'; $('#d-next').textContent = ''; $('#d-eta').textContent = dur(r.min); $('#d-meta').textContent = dist(r.km);
    c.watch = navigator.geolocation.watchPosition(p => { if (driving === c) follow(c, p.coords); }, e => { if (driving === c) $('#d-step').textContent = e.code === 1 ? 'Allow location to start' : 'Waiting for your location'; }, {enableHighAccuracy: true, maximumAge: 1000, timeout: 20000});
    return;
  }
  const total = r.minutes.at(-1), secs = Math.min(75, Math.max(20, total / 5)), t0 = performance.now();
  const tick = now => {
    if (driving !== c) return;
    const t = Math.min(total, (now - t0) / 1000 / secs * total);
    while (c.i < r.minutes.length - 2 && r.minutes[c.i + 1] <= t) c.i++;
    const a = r.minutes[c.i], span = r.minutes[c.i + 1] - a, f = span > 0 ? Math.min(1, (t - a) / span) : 1;
    const p = [0, 1].map(j => r.coords[c.i][j] + (r.coords[c.i + 1][j] - r.coords[c.i][j]) * f);
    c.km = cum[c.i] + (cum[c.i + 1] - cum[c.i]) * f; guide(c, p, f, t >= total, t);
    if (t < total) c.f = requestAnimationFrame(tick);
  };
  c.f = requestAnimationFrame(tick);
}
/* Nearest place on the route. Looks a little ahead first, so a road that passes twice does not make it jump. */
function snapTo(c, la, lo) {
  const {coords} = c.r, ky = 110.95, kx = 111.32 * Math.cos(la * Math.PI / 180);
  const scan = (a, b) => { let m = {d: 1e9}; for (let i = a; i < b; i++) {
    const x1 = (coords[i][1] - lo) * kx, y1 = (coords[i][0] - la) * ky, x2 = (coords[i + 1][1] - lo) * kx, y2 = (coords[i + 1][0] - la) * ky, dx = x2 - x1, dy = y2 - y1, q = dx * dx + dy * dy;
    const f = q ? Math.min(1, Math.max(0, -(x1 * dx + y1 * dy) / q)) : 0, d = Math.hypot(x1 + f * dx, y1 + f * dy); if (d < m.d) m = {d, i, f}; } return m; };
  let end = c.i + 1; while (end < coords.length - 1 && c.cum[end] < c.km + 2) end++;
  const m = scan(Math.max(0, c.i - 3), end); return m.d < .06 ? m : (n => n.d < m.d ? n : m)(scan(0, coords.length - 1));
}
function follow(c, g) {
  const m = snapTo(c, g.latitude, g.longitude), here = [g.latitude, g.longitude];
  if (m.d * 1000 > Math.max(60, 2 * g.accuracy)) {
    c.car.setLatLng(here); map.panTo(here, {animate: false}); $('#d-step').textContent = 'You are off the route'; $('#d-next').textContent = `The route is ${dist(m.d)} away`;
    if (++c.off >= 3 && !c.busy && Date.now() - (c.tried ?? 0) > 15000) reroute(c, here);
    return;
  }
  c.off = 0; c.i = m.i; c.km = c.cum[m.i] + (c.cum[m.i + 1] - c.cum[m.i]) * m.f; c.acc = g.accuracy;
  const p = [0, 1].map(j => c.r.coords[m.i][j] + (c.r.coords[m.i + 1][j] - c.r.coords[m.i][j]) * m.f);
  guide(c, p, m.f, c.r.km - c.km < .03, c.r.minutes[m.i] + (c.r.minutes[m.i + 1] - c.r.minutes[m.i]) * m.f);
}
async function reroute(c, here) {
  c.busy = true; c.tried = Date.now(); $('#d-step').textContent = 'Finding a new route';
  try {
    if (!inside(...here)) throw Error('You have left Uttarakhand, so there is no route from here.');
    const ev = trip.ev ? {...evTrip(), charge: Math.min(1, Math.max(.05, c.r.battery[c.i]))} : null;
    const t = await api('/api/route', {a: here, b: [ends.to.lat, ends.to.lon], when: when(), ev});
    if (driving !== c) return;
    if (t.fail) throw Error('No charging plan works from here. Charge at the nearest station.');
    stopDrive(); trip = t; chosen = 'fastest'; ends.from = {name: 'My location', lat: here[0], lon: here[1]}; $('#from').value = 'My location'; pins.from?.setLatLng(here);
    drawTrip(); begin(true); driving.tried = c.tried; wake();
  } catch (e) { if (driving === c) $('#d-next').textContent = e.message; } finally { c.busy = false; }
}
function guide(c, p, f, done, t) {
  const {r, stepEnd} = c, i = c.i, ev = trip.ev;
  c.car.setLatLng(p); map.panTo(p, {animate: false});
  if (done) { if (!c.arrived) { c.arrived = true; say('You have arrived', 'आप पहुँच गए हैं', true); } $('#d-step').textContent = 'You have arrived'; $('#d-next').textContent = ''; $('#d-eta').textContent = dist(r.km); $('#d-meta').textContent = dur(r.min); return; }
  let k = Math.max(0, stepEnd.findIndex(e => e > c.km + 1e-6)), n = k + 1;
  const next = r.steps[n], left = Math.max(0, stepEnd[k] - c.km), mins = r.minutes.at(-1) - t;
  const stop = !c.live && ev?.stops.find(s => t >= s.after && t <= s.after + s.min);
  $('#d-step').textContent = stop ? `Charging at ${stop.name}, ${stop.near}` : next ? `${dist(left)}: ${step(next)[0].toLowerCase()}${step(next).slice(1)}` : `Arriving in ${dist(Math.max(0, r.km - c.km))}`;
  $('#d-next').textContent = stop ? `${dur(stop.min)}, up to ${pct(stop.leave)}` : r.steps[n + 1] ? `Then ${step(r.steps[n + 1])[0].toLowerCase()}${step(r.steps[n + 1]).slice(1)}` : '';
  if (stop) { if (!c.said[stop.id]) { c.said[stop.id] = 1; say(`Charge here for ${dur(stop.min)}`, `यहाँ ${dur(stop.min).replace('min', 'मिनट').replace('h', 'घंटे')} चार्ज करें`); } }
  else if (next && c.live) {
    // Once well ahead on long stretches, and once just before the turn.
    const soon = left < .15;
    if (soon ? !c.said['n' + n] : left < 1 && r.steps[k].km > 2 && !c.said['f' + n]) { c.said[(soon ? 'n' : 'f') + n] = 1; const [e, h] = far(left); say(`In ${e}, ${step(next).replace(/^./, x => x.toLowerCase())}`, `${h} में, ${inHindi(next)}`); }
  } else if (next && !c.said['n' + n] && r.steps[k].km > .3 && !window.speechSynthesis?.speaking) { c.said['n' + n] = 1; say(step(next), inHindi(next)); }
  const start = c.live ? new Date(Date.now() + 198e5).toISOString().slice(0, 16) : when();
  $('#d-eta').textContent = `Arrive ${clock(start, (c.live ? mins : t + mins) / 60)}`;
  const near = D.stations.reduce((a, s) => { const d = map.distance(p, [s.lat, s.lon]); return d < a.d ? {d, c: s.code} : a; }, {d: 1e9});
  $('#d-meta').textContent = [`${dur(mins)}, ${dist(Math.max(0, r.km - c.km))}`, r.battery && `battery ${pct(r.battery[i] + (r.battery[i + 1] - r.battery[i]) * f)}`, trip.source !== 'none' && `rain ${pct(r.risk[i + 1])}`, c.live ? `location within ${Math.round(c.acc)} m` : `CORS ${near.c} ${Math.round(near.d / 1000)} km`].filter(Boolean).join(', ');
  const now = performance.now(); if (!c.loading && now - c.roads > 1500) { c.roads = now; c.loading = true; loadRoads().finally(() => { c.loading = false; }); }
}
let lock;
async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* the screen may dim */ } }
addEventListener('visibilitychange', () => { if (!document.hidden && driving) wake(); });
function stopDrive() {
  if (!driving) return;
  cancelAnimationFrame(driving.f); if (driving.watch != null) navigator.geolocation.clearWatch(driving.watch);
  driving.car.remove(); driving = null; window.speechSynthesis?.cancel(); lock?.release?.().catch(() => {}); lock = null;
  document.body.classList.remove('driving'); $('#turn').hidden = $('#bar').hidden = true;
}
$('#d-stop').onclick = () => { stopDrive(); if (trip) drawTrip(true); };

/* ---------- voice commands ---------- */
const Rec = window.SpeechRecognition ?? window.webkitSpeechRecognition;
let rec;
const told = t => { $('#t-state').textContent = t; say(t, null, true); };
// Some browsers have no speech service, or offer one that never answers. The phone's keyboard can always listen instead.
const touch = matchMedia('(pointer: coarse)').matches;
const noEar = why => { $('#talk').classList.remove('live'); $('#t-state').textContent = `${why} ${touch ? 'Tap the box below and use the microphone on your keyboard.' : 'Open this page in Chrome or Edge, or type below.'}`; $('#t-text').focus(); };
function listen(lang) {
  window.speechSynthesis?.cancel();
  if (typeof lang !== 'string') lang = 'en-IN';
  if (!Rec) return noEar('This browser cannot listen.');
  rec?.abort(); const r = rec = new Rec(); r.lang = lang; r.interimResults = true;
  let text = '', again = false;
  const slow = setTimeout(() => { if (rec === r && !$('#talk').classList.contains('live')) $('#t-state').textContent = 'Waiting for the microphone. Allow it if your phone asks.'; }, 1500);
  $('#t-state').textContent = 'Starting the microphone';
  r.onstart = () => { $('#talk').classList.add('live'); $('#t-state').textContent = 'Listening. Say “Go to Nainital”.'; };
  r.onresult = e => { text = [...e.results].map(x => x[0].transcript).join(' '); $('#t-state').textContent = text; };
  r.onerror = ({error: e}) => {
    if (e === 'aborted' || rec !== r) return;
    if (e === 'no-speech') $('#t-state').textContent = 'I did not hear anything. Tap the microphone to try again.';
    else if (e === 'not-allowed') noEar('The microphone is blocked. Allow it for this page in the browser or phone settings.');
    else if (e === 'audio-capture') noEar('No microphone was found.');
    else if (lang === 'en-IN' && !window.Corbett) again = true;  // the Indian English voice may be missing: try the common one
    else if (e === 'network') noEar(navigator.onLine ? 'The speech service of this browser did not answer.' : 'Voice needs the internet.');
    else noEar('This phone or browser has no speech service.');
  };
  r.onend = () => { clearTimeout(slow); if (rec !== r) return; $('#talk').classList.remove('live'); if (again) listen('en-US'); else if (text) command(text); };
  try { r.start(); } catch { noEar('Listening could not start.'); }
}
$('#mic').onclick = () => { $('#t-text').value = ''; $('#talk').showModal(); listen(); };
$('#t-mic').onclick = () => listen(); $('#t-close').onclick = () => $('#talk').close();
$('#talk').onclose = () => { const r = rec; rec = null; r?.abort(); $('#talk').classList.remove('live'); };
$('#t-form').onsubmit = e => { e.preventDefault(); const t = $('#t-text').value.trim(); if (t) { const r = rec; rec = null; r?.abort(); command(t); } };
async function find(q) { const p = (await findPlaces(q, ends.from))[0]; if (!p) told(`I could not find ${q} in Uttarakhand.`); return p; }
function summary() {
  if (!trip) return $('#trip-out').querySelector('.advice, .err')?.innerText.replace(/\n+/g, '. ') ?? 'I could not find a route.';
  const r = trip.fastest, e = trip.ev, n = e?.stops.length;
  return `${Math.round(r.km)} kilometres, ${dur(r.min).replace(' h', ' hours').replace(' min', ' minutes')}.${e ? n ? ` ${n} charging stop${n > 1 ? 's' : ''}, first at ${e.stops[0].near}.` : ' No charging needed.' : ''}`;
}
async function command(text) {
  const t = text.toLowerCase().replace(/[.?!,]/g, '').replace(/\b(please|hey|ok|okay|corbett ?map)\b/g, '').replace(/\s+/g, ' ').trim();
  let m;
  if (/^(stop|end|cancel)\b/.test(t)) { stopDrive(); $('#talk').close(); return; }
  if (/^(start|begin)( navigation| driving| the drive)?$/.test(t)) { if (!trip) return told('Choose where to go first.'); $('#talk').close(); return drive(true); }
  if (/^(preview|show)( the)?( drive| trip| route)?$/.test(t)) { if (!trip) return told('Choose where to go first.'); $('#talk').close(); return drive(false); }
  if (/charg/.test(t) && /near|clos|find|where/.test(t)) { const c = await nearest(); told(`The nearest charger is ${c.x.by} in ${c.x.near}, ${far(c.d)[0]} away in a straight line.`); return; }
  if (/rain|weather/.test(t)) {
    if (!trip?.depart.length) return told(trip ? 'There is no rain forecast right now.' : 'Choose a trip first, then ask me about rain.');
    const w = trip.depart[0].wet_min; return told(w < 1 ? 'Little or no rain is expected on the way.' : `About ${dur(w).replace(' min', ' minutes')} of the drive is likely to be in rain.`);
  }
  if ((m = t.match(/battery.*?(\d{1,3})/))) { $('#ev-on').checked = true; $('#ev-charge').value = m[1]; evChange(); return told(`Battery set to ${$('#ev-charge').value} percent.`); }
  let from = null, to = null;
  if ((m = t.match(/from (.+?) to (.+)/))) [, from, to] = m; else if ((m = t.match(/(?:^|\b)(?:to|for) (.+)/))) to = m[1]; else if ((m = t.match(/^(?:navigate|find|show) (.+)/))) to = m[1]; else to = t;
  const b = await find(to); if (!b) return;
  if (from) { const a = await find(from); if (!a) return; ends.from = null; ends.to = null; await setEnd('from', a); }
  $('#t-state').textContent = `Finding a route to ${b.name}`;
  await setEnd('to', b);
  if (!ends.from && !(await useHere('from'))) { told(`Going to ${b.name}. Where are you starting from? Say, from Dehradun to ${b.name}.`); return; }
  told(summary()); const d = $('#talk'); setTimeout(() => { if (trip && !d.classList.contains('live')) d.close(); }, 3500);
}

/* ---------- installing ---------- */
let offer;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; $('#install').hidden = false; });
$('#install').onclick = async () => { offer?.prompt(); await offer?.userChoice; offer = null; $('#install').hidden = true; };
if ('serviceWorker' in navigator && isSecureContext && !window.Corbett) navigator.serviceWorker.register('sw.js').catch(() => {});
