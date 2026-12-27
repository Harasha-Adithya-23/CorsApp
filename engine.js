/* CorbettMap without a server: routes, charging stops and rain, calculated on this device.
   A translation of routing.py, ev.py, forecast.py and server.py. check_web.py compares the two. Runs in a Web Worker. */
'use strict';
const HOUR = 36e5, DAY = 864e5, IST = 5.5 * HOUR, FIRST = Date.UTC(2026, 6, 1), DAYS_AHEAD = 6, HOURS = 156;
const RESERVE = .15, STEP = .02, MAX_GRADE = .15, DRIVE = .85, MAX_SNAP_KM = 5;
const LABEL = {motorway: 'motorway', trunk: 'highway', primary: 'main road', secondary: 'main road', tertiary: 'local road', unclassified: 'minor road',
  residential: 'street', living_street: 'street', road: 'road', service: 'service road', track: 'track'};
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
class Refuse extends Error {}
const rad = d => d * Math.PI / 180, mod = (a, n) => ((a % n) + n) % n;
const rnd = (v, d = 0) => { const k = 10 ** d; return Math.round(v * k) / k; };
const num = (v, d = 2) => Number.isFinite(v) ? rnd(v, d) : null;
const hypot = (a, b) => Math.sqrt(a * a + b * b);
const km = (la1, lo1, la2, lo2) => 111.195 * hypot(la1 - la2, (lo1 - lo2) * Math.cos(rad((la1 + la2) / 2)));

let G, R, base = '';  // G: small start data. R: road network

/* ---------- files ---------- */
async function unpack(buf) {
  if (typeof DecompressionStream === 'undefined' || ![].at) throw new Refuse('This browser is too old for CorbettMap. Update it, or on Android update “Android System WebView”, and try again.');
  const b = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new DataView(b).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
  const out = {json: head.json};
  for (const [k, a] of Object.entries(head.arrays)) {
    const part = b.slice(4 + n + a.at, 4 + n + a.at + a.bytes);
    out[k] = a.kind === 'varint' ? varint(new Uint8Array(part), a.n, a.delta) : new {f32: Float32Array, f64: Float64Array, u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i32: Int32Array}[a.kind](part);
  }
  return out;
}
function varint(b, n, delta) {
  const out = new Int32Array(n); let p = 0, last = 0;
  for (let i = 0; i < n; i++) {
    let x = 0, s = 0, c;
    do { c = b[p++]; x += (c & 127) * 2 ** s; s += 7; } while (c & 128);
    const v = x % 2 ? -(x + 1) / 2 : x / 2;
    out[i] = last = delta ? last + v : v;
  }
  return out;
}

/* ---------- priority queue ---------- */
class Heap {
  constructor(size = 4096) { this.k = new Float64Array(size); this.v = new Int32Array(size); this.n = 0; }
  push(key, val) {
    if (this.n === this.k.length) { const k = new Float64Array(this.n * 2), v = new Int32Array(this.n * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v; }
    const {k, v} = this; let i = this.n++;
    while (i) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {  // leaves the key in this.key
    const {k, v} = this, top = v[0]; this.key = k[0];
    const n = --this.n, key = k[n], val = v[n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= key) break; k[i] = k[c]; v[i] = v[c]; i = c; }
    k[i] = key; v[i] = val;
    return top;
  }
}

/* ---------- roads ---------- */
const B = .02;  // snapping grid, degrees
function csr(tail, head, arc, n) {
  const ptr = new Int32Array(n + 1), m = tail.length, h = new Int32Array(m), a = new Int32Array(m);
  for (let i = 0; i < m; i++) ptr[tail[i] + 1]++;
  for (let i = 0; i < n; i++) ptr[i + 1] += ptr[i];
  const at = ptr.slice(0, n);
  for (let i = 0; i < m; i++) { const k = at[tail[i]]++; h[k] = head[i]; a[k] = arc[i]; }
  return {ptr, head: h, arc: a};
}
function network(m) {
  const {lat, lon, z, u, dv, count, cls, name, kmh, oneway, inside, km} = m, P = u.length, {W, S, NX, NY, CELL} = G.json.grid;
  const off = new Int32Array(P + 1); for (let p = 0; p < P; p++) off[p + 1] = off[p] + count[p];
  const v = new Int32Array(P), sec = new Float64Array(P), cell = new Int32Array(P); let N = 0, back = 0;
  for (let p = 0; p < P; p++) {
    v[p] = u[p] + dv[p]; N = Math.max(N, u[p] + 1, v[p] + 1); back += !oneway[p];
    sec[p] = Math.max(km[p] / kmh[p] * 3600, .01);
    const c = (off[p] + off[p + 1]) >> 1;
    const x = Math.min(NX - 1, Math.max(0, Math.trunc((lon[c] / 1e5 - W) / CELL) + 1)), y = Math.min(NY - 1, Math.max(0, Math.trunc((lat[c] / 1e5 - S) / CELL) + 1));
    cell[p] = y * NX + x;
  }
  const tail = new Int32Array(P + back), head = new Int32Array(P + back), arc = new Int32Array(P + back); let k = P;
  for (let p = 0; p < P; p++) { tail[p] = u[p]; head[p] = v[p]; arc[p] = 2 * p; if (!oneway[p]) { tail[k] = v[p]; head[k] = u[p]; arc[k++] = 2 * p + 1; } }
  const r = {lat, lon, z, u, v, off, cls, name, oneway, inside, km, sec, cell, N, P, NC: NX * NY, out: csr(tail, head, arc, N), in: csr(head, tail, arc, N)};
  // Straight segments in small squares, for finding the road nearest to a point.
  const gw = Math.ceil((m.json.box[3] - m.json.box[1]) / B) + 1, gh = Math.ceil((m.json.box[2] - m.json.box[0]) / B) + 1;
  const sq = i => Math.floor((lat[i] / 1e5 - m.json.box[0]) / B) * gw + Math.floor((lon[i] / 1e5 - m.json.box[1]) / B);
  const ptr = new Int32Array(gw * gh + 1);
  for (let p = 0; p < P; p++) for (let i = off[p]; i < off[p + 1] - 1; i++) ptr[sq(i) + 1]++;
  for (let i = 0; i < gw * gh; i++) ptr[i + 1] += ptr[i];
  const at = ptr.slice(0, gw * gh), seg = new Int32Array(ptr[gw * gh]);
  for (let p = 0; p < P; p++) for (let i = off[p]; i < off[p + 1] - 1; i++) seg[at[sq(i)]++] = i;
  return Object.assign(r, {box: m.json.box, gw, gh, sptr: ptr, seg});
}
function snap(la0, lo0) {
  const k = Math.cos(rad(la0)), {lat, lon, box, gw, gh} = R;
  for (const r of [.02, .1, .6]) {
    let best = Infinity, s = -1, t = 0;
    const lim = (v, n) => Math.min(n - 1, Math.max(0, Math.floor(v / B)));
    const x0 = lim(lo0 - r - box[1], gw), x1 = lim(lo0 + r - box[1], gw);
    for (let y = lim(la0 - r - box[0], gh); y <= lim(la0 + r - box[0], gh); y++) for (let q = R.sptr[y * gw + x0]; q < R.sptr[y * gw + x1 + 1]; q++) {
      const i = R.seg[q], la = lat[i] / 1e5, lo = lon[i] / 1e5;
      if (la < la0 - r || la > la0 + r || Math.abs(lo - lo0) >= r) continue;
      const ay = la - la0, ax = (lo - lo0) * k, dy = lat[i + 1] / 1e5 - la, dx = (lon[i + 1] / 1e5 - lo) * k;
      const f = Math.min(1, Math.max(0, -(ay * dy + ax * dx) / Math.max(dy * dy + dx * dx, 1e-18))), d = hypot(ay + f * dy, ax + f * dx);
      if (d < best) { best = d; s = i; t = f; }
    }
    if (s >= 0 && (best < r / 2 || r === .6)) {
      let a = 0, b = R.P; while (b - a > 1) { const m = (a + b) >> 1; R.off[m] <= s ? a = m : b = m; }
      let sum = 0, to = 0;
      for (let i = R.off[a]; i < R.off[a + 1] - 1; i++) { const L = km(lat[i] / 1e5, lon[i] / 1e5, lat[i + 1] / 1e5, lon[i + 1] / 1e5); if (i < s) to += L; else if (i === s) to += t * L; sum += L; }
      return {piece: a, f: Math.min(to / Math.max(sum, 1e-9), 1), at: [(lat[s] + t * (lat[s + 1] - lat[s])) / 1e5, (lon[s] + t * (lon[s + 1] - lon[s])) / 1e5], km: best * 111.195};
    }
  }
  return null;
}
let W1;  // work arrays, reused between searches
const work = () => W1 || (W1 = {dist: new Float64Array(R.N), time: new Float64Array(R.N), prev: new Int32Array(R.N), done: new Uint8Array(R.N), heap: new Heap(1 << 16)});
/* Quickest path, or the driest worthwhile one when lam > 0. Path: list of [arc, from fraction, to fraction]. */
function route(sec, a, b, risk, lam = 0, delay = 0) {
  const {piece: pa, f: fa} = a, {piece: pb, f: fb} = b, {u, v, oneway, cell, out, NC} = R, last = risk.length / NC - 1;
  let same = null;
  if (pa === pb && (fb >= fa || !oneway[pa])) same = fb >= fa ? [[2 * pa, fa, fb]] : [[2 * pa + 1, 1 - fa, 1 - fb]];
  const from = [[v[pa], (1 - fa) * sec[pa], [2 * pa, fa, 1]]], goal = [[u[pb], fb * sec[pb], [2 * pb, 0, fb]]];
  if (!oneway[pa]) from.push([u[pa], fa * sec[pa], [2 * pa + 1, 1 - fa, 1]]);
  if (!oneway[pb]) goal.push([v[pb], (1 - fb) * sec[pb], [2 * pb + 1, 0, 1 - fb]]);
  const {dist, time, prev, done, heap} = work(); dist.fill(Infinity); prev.fill(-1); done.fill(0); heap.n = 0;
  const row = h => Math.min(Math.trunc(h), last) * NC;
  for (const [n, s] of from) { const c = s * (1 + lam * risk[row(delay) + cell[pa]]); if (c < dist[n]) { dist[n] = c; time[n] = s; heap.push(c, n); } }
  let best = Infinity, end = -1;
  while (heap.n) {
    const x = heap.pop(), c = heap.key; if (c >= best) break; if (done[x]) continue; done[x] = 1;
    const t = time[x], r = row(delay + t / 3600);
    for (let i = 0; i < goal.length; i++) if (goal[i][0] === x) { const all = c + goal[i][1] * (1 + lam * risk[r + cell[pb]]); if (all < best) { best = all; end = i; } }
    for (let k = out.ptr[x]; k < out.ptr[x + 1]; k++) {
      const y = out.head[k]; if (done[y]) continue;
      const p = out.arc[k] >> 1, nc = c + sec[p] * (1 + lam * risk[r + cell[p]]);
      if (nc < dist[y]) { dist[y] = nc; time[y] = t + sec[p]; prev[y] = out.arc[k]; heap.push(nc, y); }
    }
  }
  if (same && Math.abs(fb - fa) * sec[pa] * (1 + lam) <= best) return same;
  if (end < 0) return null;
  const path = [goal[end][2]]; let n = goal[end][0];
  while (prev[n] >= 0) { const x = prev[n]; path.push([x, 0, 1]); n = x & 1 ? v[x >> 1] : u[x >> 1]; }
  path.push(from.filter(s => s[0] === n).sort((p, q) => p[1] - q[1])[0][2]);
  const good = path.reverse().filter(p => p[2] - p[1] > 1e-9);
  return good.length ? good : [path.at(-1)];
}
const seconds = (sec, path) => path.reduce((s, [x, f0, f1]) => s + sec[x >> 1] * (f1 - f0), 0);
/* Points of a stretch of road: latitudes, longitudes and how far along the stretch each one is. */
function points(x, f0, f1) {
  const p = x >> 1, i = R.off[p], n = R.off[p + 1] - i, la = new Array(n), lo = new Array(n), c = new Array(n);
  for (let k = 0; k < n; k++) { const j = x & 1 ? i + n - 1 - k : i + k; la[k] = R.lat[j] / 1e5; lo[k] = R.lon[j] / 1e5; c[k] = k ? c[k - 1] + km(la[k - 1], lo[k - 1], la[k], lo[k]) : 0; }
  const sum = c[n - 1]; for (let k = 0; k < n; k++) c[k] = sum > 0 ? c[k] / sum : k / (n - 1);
  const at = f => { let k = 1; while (k < n - 1 && c[k] < f) k++; const w = c[k] > c[k - 1] ? Math.min(1, Math.max(0, (f - c[k - 1]) / (c[k] - c[k - 1]))) : 0; return [la[k - 1] + w * (la[k] - la[k - 1]), lo[k - 1] + w * (lo[k] - lo[k - 1])]; };
  const A = [], O = [], F = [], add = (f, a, o) => { A.push(a); O.push(o); F.push((f - f0) / Math.max(f1 - f0, 1e-9)); };
  add(f0, ...at(f0)); for (let k = 0; k < n; k++) if (c[k] > f0 + 1e-9 && c[k] < f1 - 1e-9) add(c[k], la[k], lo[k]); add(f1, ...at(f1));
  return [A, O, F];
}
const bearing = (la0, lo0, la1, lo1) => mod(Math.atan2((lo1 - lo0) * Math.cos(rad(la0)), la1 - la0) * 180 / Math.PI, 360);
/* Minutes expected in the wet: time on each road x chance of rain on arrival there. */
function exposure(sec, path, risk, delay = 0) {
  let t = 0, sum = 0; const last = risk.length / R.NC - 1;
  for (const [x, f0, f1] of path) { const s = sec[x >> 1] * (f1 - f0); sum += s * risk[Math.min(Math.trunc(delay + t / 3600), last) * R.NC + R.cell[x >> 1]]; t += s; }
  return sum / 60;
}
function describe(sec, path, risk, delay = 0) {
  const coords = [], risks = [], mins = [], steps = [], bases = [], last = risk.length / R.NC - 1, st = G.json.stations; let t = 0, far = 0;
  for (const [x, f0, f1] of path) {
    const p = x >> 1, [la, lo, f] = points(x, f0, f1), s = sec[p] * (f1 - f0), d = R.km[p] * (f1 - f0), n = la.length;
    const r = rnd(risk[Math.min(Math.trunc(delay + t / 3600), last) * R.NC + R.cell[p]], 3);
    for (let i = coords.length ? 1 : 0; i < n; i++) { coords.push([rnd(la[i], 5), rnd(lo[i], 5)]); mins.push(rnd((t + s * f[i]) / 60, 3)); risks.push(r); }
    const name = R.names[R.name[p]], road = name || 'the ' + LABEL[R.classes[R.cls[p]]];
    const i2 = Math.min(2, n - 1), i3 = Math.max(n - 3, 0), b0 = bearing(la[0], lo[0], la[i2], lo[i2]), b1 = bearing(la[i3], lo[i3], la[n - 1], lo[n - 1]), step = steps.at(-1);
    if (!step) steps.push({verb: `Head ${COMPASS[Math.round(b0 / 45) % 8]} on`, road, km: d, b1});
    else {
      const turn = mod(b0 - step.b1 + 180, 360) - 180;
      if (step.road === road && (name || Math.abs(turn) < 50) || d < .015) { step.km += d; step.b1 = b1; }
      else steps.push({verb: Math.abs(turn) < 35 ? 'Continue onto' : (Math.abs(turn) > 120 ? 'Sharp ' : 'Turn ') + (turn > 0 ? 'right' : 'left') + ' onto', road, km: d, b1});
    }
    const mid = (R.off[p] + R.off[p + 1]) >> 1; let near = Infinity, code;
    for (const q of st) { const e = km(q.lat, q.lon, R.lat[mid] / 1e5, R.lon[mid] / 1e5); if (e < near) { near = e; code = q.code; } }
    if (bases.at(-1)?.station !== code) bases.push({station: code, km: 0, far: 0});
    const q = bases.at(-1); q.km += d; q.far = Math.max(q.far, near);
    t += s; far += d;
  }
  return {coords, risk: risks, minutes: mins, km: rnd(far, 1), min: rnd(t / 60, 1), wet_min: rnd(exposure(sec, path, risk, delay), 1),
    steps: steps.map(s => ({verb: s.verb, road: s.road, km: rnd(s.km, 2)})), bases: bases.map(b => ({station: b.station, km: rnd(b.km, 1), far: Math.round(b.far)}))};
}

/* ---------- electric vehicles ---------- */
let fleetNow;  // one vehicle type at a time, to save memory
function fleet(kind) {
  if (fleetNow?.kind === kind) return fleetNow;
  const v = G.json.vehicles[kind], {P, off, lat, lon, z} = R, sec = new Float64Array(P), e = new Float64Array(2 * P), need = new Float64Array(2 * P), climb = new Float32Array(P), drop = new Float32Array(P);
  const D = new Float64Array(20000), wh = v.wh / 1e6, lift = v.kg * 9.81 / 3.6e6;
  const use = (flat, up) => Math.max(up > 0 ? flat + up / DRIVE : flat + up * v.regen, -Math.abs(up));
  for (let p = 0; p < P; p++) {
    sec[p] = Math.max(R.sec[p], R.km[p] / v.top * 3600);
    const i = off[p], n = off[p + 1] - i - 1; let sum = 0, c0 = 0, c1 = 0, hi = 0, lo = 0, up = 0, down = 0;
    for (let k = 0; k < n; k++) sum += D[k] = 1.11195 * hypot(lat[i + k + 1] - lat[i + k], (lon[i + k + 1] - lon[i + k]) * Math.cos(lat[i + k] * (Math.PI / 18e6)));
    const fix = sum > 0 ? R.km[p] * 1000 / sum : 0;  // positions are rounded to 1 m, the length is not
    for (let k = 0; k < n; k++) {
      const d = D[k] * fix, dz = Math.max(-MAX_GRADE * d, Math.min(MAX_GRADE * d, (z[i + k + 1] - z[i + k]) / 10));
      if (dz > 0) up += dz; else down -= dz;
      c0 += use(wh * d, lift * dz); c1 += use(wh * d, -lift * dz); if (c0 > hi) hi = c0; if (c1 < lo) lo = c1;
    }
    e[2 * p] = c0; e[2 * p + 1] = c1; need[2 * p] = hi; need[2 * p + 1] = Math.max(c1 - lo, 0); climb[p] = up; drop[p] = down;
  }
  const ids = G.json.fleet[kind], n = ids.length, all = G.json.sites, sites = ids.map(q => all[q[0]]);
  return fleetNow = {kind, v, sec, e, need, climb, drop, n, sites, at: sites.map(s => s.snap), kw: ids.map(q => q[1]), public: sites.map(s => s.src !== 'town'), T: R[kind + '_T'], E: R[kind + '_E'], M: R[kind + '_M']};
}
/* Junctions next to a point on a road, with seconds and battery to leave from it (off) or arrive at it. */
function ways(F, p, off) {
  const q = p.piece, f = p.f, rows = [off ? [R.v[q], 1 - f, 2 * q] : [R.u[q], f, 2 * q]];
  if (!R.oneway[q]) rows.push(off ? [R.u[q], f, 2 * q + 1] : [R.v[q], 1 - f, 2 * q + 1]);
  return rows.map(([n, g, a]) => [n, g * F.sec[q], g * F.e[a], Math.max(g * F.need[a], 0)]);
}
/* Quickest time to every junction, with the battery used on the way (E) and the most it is ever down by (M). */
function reach(F, p, off) {
  const g = off ? R.out : R.in, T = new Float64Array(R.N).fill(Infinity), E = new Float64Array(R.N), M = new Float64Array(R.N), {done, heap} = work(), {sec, e, need} = F;
  done.fill(0); heap.n = 0;
  for (const [n, c, x, m] of ways(F, p, off)) if (c < T[n]) { T[n] = c; E[n] = x; M[n] = m; heap.push(c, n); }
  while (heap.n) {
    const u = heap.pop(), t = heap.key; if (done[u]) continue; done[u] = 1;
    for (let k = g.ptr[u]; k < g.ptr[u + 1]; k++) {
      const v = g.head[k]; if (done[v]) continue;
      const a = g.arc[k], nt = t + sec[a >> 1];
      if (nt < T[v]) { T[v] = nt; E[v] = E[u] + e[a]; M[v] = off ? Math.max(M[u], E[u] + need[a]) : Math.max(need[a], e[a] + M[u]); heap.push(nt, v); }
    }
  }
  return {T, E, M};
}
function ends(F, a, b) {
  const S = [], D = [], fwd = reach(F, a, true), bwd = reach(F, b, false);
  for (const p of F.at) {
    let s = [Infinity, Infinity, Infinity], d = s;
    for (const [q, c, e, m] of ways(F, p, false)) if (fwd.T[q] + c < s[0]) s = [fwd.T[q] + c, fwd.E[q] + e, Math.max(fwd.M[q], fwd.E[q] + m)];
    for (const [q, c, e, m] of ways(F, p, true)) if (bwd.T[q] + c < d[0]) d = [bwd.T[q] + c, e + bwd.E[q], Math.max(m, e + bwd.M[q])];
    S.push(s); D.push(d);
  }
  return [S, D];
}
/* Net battery use and lowest point (kWh) of an actual path. */
function measure(F, path) {
  let c = 0, low = 0;
  for (const [x, f0, f1] of path) { const g = f1 - f0; low = Math.max(low, c + g * F.need[x]); c += g * F.e[x]; }
  return [c, low];
}
/* Quickest order of stops, as [site, arrive, leave]. A state is (charger, battery on arrival), rounded down so it is never optimistic. */
function search(F, S, D, direct, cap, s0, sockets) {
  if (s0 * cap - direct[1] >= RESERVE * cap) return [];
  const u = []; for (let i = 0; i < F.n; i++) if (F.public[i] || sockets) u.push(i);
  const n = u.length, L = Math.round(1 / STEP) + 1, best = new Float64Array((n + 1) * L).fill(Infinity), came = new Int32Array((n + 1) * L).fill(-1), leave = new Float64Array((n + 1) * L), arrive = new Float64Array((n + 1) * L);
  const heap = new Heap(), wait = F.v.stop / 60;
  for (let i = 0; i < n; i++) {
    const [t, e, m] = S[u[i]];
    if (Number.isFinite(t) && s0 - m / cap >= RESERVE) { const s = Math.min(1, s0 - e / cap), x = i * L + Math.trunc(s / STEP + 1e-6); best[x] = t / 3600; arrive[x] = s; heap.push(t / 3600, x); }
  }
  let end = -1;
  while (heap.n) {
    const x = heap.pop(), t = heap.key, i = Math.trunc(x / L), q = x % L;
    if (t > best[x]) continue;
    if (i === n) { end = x; break; }
    const s = q * STEP, kw = F.kw[u[i]], full = cap / kw, knee = kw > 10 ? .8 : 1;
    for (let j = 0; j <= n; j++) {
      let T1, E1, M1;
      if (j === n) { const d = D[u[i]]; T1 = d[0] / 3600; E1 = d[1] / cap; M1 = d[2] / cap; } else { const k = u[i] * F.n + u[j]; T1 = F.T[k] / 3600; E1 = F.E[k] / cap; M1 = F.M[k] / cap; }
      const req = RESERVE + M1 + .01;
      if (req > 1 || !Number.isFinite(T1)) continue;
      for (const level of [req, .8, 1]) {
        if (level < req) continue;
        const go = Math.max(level, s), h = Math.max(Math.min(go, knee) - Math.min(s, knee), 0) + Math.max(Math.max(go, knee) - Math.max(s, knee), 0) / .35;
        const t1 = t + wait + h * full + T1, s1 = Math.min(1, go - E1), y = j * L + Math.trunc(s1 / STEP + 1e-6);
        if (t1 < best[y] - 1e-9) { best[y] = t1; came[y] = x; leave[y] = go; arrive[y] = s1; heap.push(t1, y); }
      }
    }
  }
  if (end < 0) return null;
  const out = []; for (let x = end; came[x] >= 0; x = came[x]) out.push([u[Math.trunc(came[x] / L)], arrive[came[x]], leave[x]]);
  return out.reverse();
}
function hours(F, i, s0, s1, cap) {
  const knee = F.kw[i] > 10 ? .8 : 1;
  return (Math.max(Math.min(s1, knee) - Math.min(s0, knee), 0) + Math.max(Math.max(s1, knee) - Math.max(s0, knee), 0) / .35) * cap / F.kw[i];
}
function evPlan(F, a, b, range, charge, sockets) {
  const none = new Float64Array(R.NC), go = (p, q) => route(F.sec, p, q, none), path = go(a, b);
  if (!path) return null;
  const cap = range * F.v.wh / 1000, direct = measure(F, path), [S, D] = ends(F, a, b), found = search(F, S, D, direct, cap, charge, sockets);
  if (!found) {
    const works = (k, c) => search(F, S, D, direct, k * F.v.wh / 1000, c, sockets) !== null, tip = {};
    if (!sockets && search(F, S, D, direct, cap, charge, true) !== null) tip.sockets = true;
    if (charge < 1 && works(range, 1)) for (let c = Math.floor(Math.trunc(charge * 100 + 1e-9) / 5) * 5 + 5; c <= 100; c += 5) if (works(range, c / 100)) { tip.charge = c / 100; break; }
    let lo = Math.floor(range / 10), hi = 200;
    if (works(hi * 10, charge)) { while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (works(mid * 10, charge)) hi = mid; else lo = mid; } tip.range = hi * 10; }
    return {fail: tip};
  }
  const pts = [a, ...found.map(f => F.at[f[0]]), b], legs = found.length ? pts.slice(1).map((q, i) => go(pts[i], q)) : [path], stops = [], levels = [];
  let s = charge, lowest = Infinity;
  legs.forEach((leg, k) => {
    const [net, low] = measure(F, leg);
    lowest = Math.min(lowest, s - low / cap); levels.push([s, cap]); s = Math.min(1, s - net / cap);
    if (k < found.length) { const i = found[k][0], to = Math.max(found[k][2], s); stops.push({site: F.sites[i], at: F.at[i].at, arrive: s, leave: to, kw: F.kw[i], min: F.v.stop + 60 * hours(F, i, s, to, cap)}); s = to; }
  });
  let climb = 0; for (const l of legs) for (const [x, f0, f1] of l) climb += (f1 - f0) * (x & 1 ? F.drop : F.climb)[x >> 1];
  return {legs, stops, levels, arrive: s, lowest, kwh: legs.reduce((t, l) => t + measure(F, l)[0], 0), climb, after: after(F, b, s, cap, sockets)};
}
/* Nearest charger from the destination, and whether the battery left on arrival gets there. */
function after(F, b, s, cap, sockets) {
  const {T, E, M} = reach(F, b, true); let best = null;
  for (let i = 0; i < F.n; i++) if (F.public[i] || sockets) for (const [q, , , m] of ways(F, F.at[i], false)) {
    const low = Math.max(M[q], E[q] + m);
    if (Number.isFinite(T[q]) && (!best || low < best[0] || low === best[0] && T[q] < best[1])) best = [low, T[q], i];
  }
  return best && {site: F.sites[best[2]], ok: s - best[0] / cap > .03, min: Math.round(best[1] / 60)};
}
function battery(F, leg, s, cap) {
  const out = []; let c = 0;
  for (const [x, f0, f1] of leg) { const f = points(x, f0, f1)[2], e = F.e[x] * (f1 - f0); for (let i = out.length ? 1 : 0; i < f.length; i++) out.push(rnd(Math.min(1, s - (c + e * f[i]) / cap), 3)); c += e; }
  return out;
}

/* ---------- rain ---------- */
const VARS = ['precipitation', 'dew_point_2m', 'relative_humidity_2m', 'cape', 'cloud_cover'];
function chance(x) {  // the trained model: 300 small decision trees
  const {feat, left, right, cut, nanleft} = G; let s = G.json.model.start;
  for (const root of G.json.model.roots) {
    let n = root;
    while (feat[n] !== 255) { const v = x[feat[n]]; n = root + ((Number.isNaN(v) ? nanleft[n] : v <= cut[n]) ? left[n] : right[n]); }
    s += cut[n];
  }
  return 1 / (1 + Math.exp(-s));
}
/* Hourly weather at the 15 stations -> {t0, n, p}: rain chance per hour and station. */
function table(list, lead, suffix = '') {
  const st = G.json.stations, K = st.length, n = list[0].hourly.time.length, t0 = Date.parse(list[0].hourly.time[0] + 'Z'), p = new Float64Array(n * K);
  const col = VARS.map(v => list.map(s => Float64Array.from(s.hourly[v + suffix], q => q ?? NaN)));
  const mean = c => { const o = new Float64Array(n); for (let i = 0; i < n; i++) { let s = 0, k = 0; for (const a of c) if (!Number.isNaN(a[i])) { s += a[i]; k++; } o[i] = k ? s / k : NaN; } return o; };
  const [rain, dew, rh, cape, cloud] = col, rainNet = mean(rain), dewNet = mean(dew);
  for (let i = 0; i < n; i++) {
    const d = new Date(t0 + i * HOUR), h = 2 * Math.PI * d.getUTCHours() / 24, y = 2 * Math.PI * (Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY) + 1) / 365.25;
    for (let j = 0; j < K; j++) {
      const r = rain[j]; if (Number.isNaN(r[i])) { p[i * K + j] = NaN; continue; }
      let hi = -Infinity, sum = 0;
      for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) if (!Number.isNaN(r[k])) { sum += r[k]; if (Math.abs(k - i) < 2) hi = Math.max(hi, r[k]); }
      p[i * K + j] = chance([lead, r[i], hi, sum, rainNet[i], dew[j][i], i < 6 ? NaN : dew[j][i] - dew[j][i - 6], dewNet[i], rh[j][i], cape[j][i], cloud[j][i], st[j].grid_elev, st[j].lat, st[j].lon, Math.sin(h), Math.cos(h), Math.sin(y), Math.cos(y)]);
    }
  }
  return {t0, n, p};
}
async function weather(host, extra) {
  const st = G.json.stations, at = k => st.map(s => rnd(s[k], 3)).join(','), url = `https://${host}/v1/forecast?latitude=${at('lat')}&longitude=${at('lon')}&timezone=GMT&${extra}`;
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, {signal: AbortSignal.timeout?.(20000)});
      if (r.ok) return await r.json();
      if (r.status < 500 || k > 1) throw new Refuse('weather service: ' + r.status);
    } catch (e) { if (e instanceof Refuse || k > 1) throw e; }
    await new Promise(r => setTimeout(r, 800 * (k + 1)));
  }
}
const store = () => caches.open('corbettmap-weather').catch(() => null);
const known = {};  // planning day -> [when fetched, promise of tables by lead]
const midnight = t => Math.floor(t / DAY) * DAY, ymd = t => new Date(t).toISOString().slice(0, 10);
async function live() {
  const c = typeof caches === 'undefined' ? null : await store(), key = base + 'last-weather'; let j, saved = null;
  try { const r = await c?.match(key); if (r) saved = await r.json(); } catch { /* no saved forecast */ }
  if (saved && Date.now() - saved.at < HOUR / 2) j = saved.j;
  else try { j = await weather('api.open-meteo.com', `hourly=${VARS}&past_days=1&forecast_days=8`); c?.put(key, new Response(JSON.stringify({at: Date.now(), j}))).catch(() => {}); }
  catch (e) { if (!saved || Date.now() - saved.at > DAY) throw e; j = saved.j; }  // a forecast from the last day beats none
  const out = {}; for (let k = 1; k <= 6; k++) out[k] = table(j, k); return out;
}
async function past(day) {
  const i = G.json.archive.days.indexOf(ymd(day));
  if (i >= 0) { const out = {}; for (const [k, t0, n, at] of G.json.archive.tables[i]) { const p = new Float64Array(n * 15); for (let q = 0; q < p.length; q++) { const v = G.archive[at + q]; p[q] = v === 65535 ? NaN : v / 65000; } out[k] = {t0, n, p}; } return out; }
  const end = midnight(Date.now()) + DAY, out = {};
  const one = async k => {
    const a = day + (k - 2) * DAY, b = Math.min(day + (k + 1) * DAY, end); if (a > b) return;
    out[k] = table(await weather('previous-runs-api.open-meteo.com', `start_date=${ymd(a)}&end_date=${ymd(b)}&hourly=${VARS.map(v => `${v}_previous_day${k}`)}`), k, `_previous_day${k}`);
  };
  for (const pair of [[1, 2], [3, 4], [5, 6]]) await Promise.all(pair.map(one));
  return out;
}
/* Row k = chance of rain between hour+k and hour+k+1, using only forecasts issued by the planning time. */
async function forecast(hour) {
  const isLive = hour >= midnight(Date.now()), key = isLive ? 'live' : midnight(hour), K = 15;
  let got = known[key];
  if (!got || isLive && Date.now() - got[0] > HOUR / 2) { got = known[key] = [Date.now(), isLive ? live() : past(key)]; got[1].catch(() => { if (known[key] === got) delete known[key]; }); }
  const t = await got[1], issued = Math.min(hour, Math.floor(Date.now() / HOUR) * HOUR), out = new Float64Array(HOURS * K).fill(NaN); let rows = 0;
  for (let i = 0; i < HOURS; i++) {
    const T = hour + (i + 1) * HOUR, b = t[Math.min(6, Math.max(1, Math.ceil((T - issued) / DAY)))], q = b ? (T - b.t0) / HOUR : -1;
    if (q >= 0 && q < b?.n) for (let j = 0; j < K; j++) { const v = b.p[q * K + j]; out[i * K + j] = v; if (Number.isFinite(v)) rows = i + 1; }
  }
  return out.slice(0, rows * K);
}
const istNow = () => new Date(Date.now() + IST).toISOString().slice(0, 16), lastDay = () => midnight(Date.now() + IST) + DAYS_AHEAD * DAY;
const DATE = {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'};
async function plan(when) {
  const t = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(when) ? Date.parse(when + 'Z') : NaN;
  if (Number.isNaN(t)) throw new Refuse('That date or time is not valid.');
  if (t < FIRST || t >= lastDay() + DAY) throw new Refuse(`Pick a date from 1 July 2026 to ${new Date(lastDay()).toLocaleDateString('en-GB', DATE)}.`);
  const utc = t - IST, hour = Math.floor(utc / HOUR) * HOUR, frac = (utc - hour) / HOUR, i = G.json.cors.hours.indexOf(hour);
  let p; try { p = await forecast(hour); } catch (e) { console.warn('weather service:', e.message); p = new Float64Array(0); }
  const model_ok = p.length > 0;
  if (i >= 0) { const c = Float64Array.from(G.cors.subarray(i * 90, i * 90 + 90), v => v === 65535 ? NaN : v / 65000), rest = p.slice(90); p = new Float64Array(90 + rest.length); p.set(c); p.set(rest, 90); }
  if (!p.length) return {hour, frac, p: new Float64Array(15), source: 'none', model_ok};
  return {hour, frac, p, source: i >= 0 ? 'cors' : hour >= midnight(Date.now()) ? 'live' : 'archive', model_ok};
}
/* Station values -> map cells, nearer stations counting more. */
let near;
function spread(p) {
  const {W, S, NX, NY, CELL} = G.json.grid, NC = NX * NY, K = 15, H = p.length / K, out = new Float64Array(H * NC);
  if (!near) { near = new Float64Array(NC * K); for (let c = 0; c < NC; c++) G.json.stations.forEach((s, j) => { near[c * K + j] = 1 / Math.max(km(S + (Math.floor(c / NX) - .5) * CELL, W + (c % NX - .5) * CELL, s.lat, s.lon), 3) ** 2; }); }
  for (let h = 0; h < H; h++) for (let c = 0; c < NC; c++) { let a = 0, b = 0; for (let j = 0; j < K; j++) { const v = p[h * K + j]; if (Number.isFinite(v)) { a += v * near[c * K + j]; b += near[c * K + j]; } } out[h * NC + c] = a / Math.max(b, 1e-12); }
  return out;
}

/* ---------- answers, same shape as the server's ---------- */
function inState(la, lo) {
  let yes = false; const b = G.json.init.border;
  for (let i = 0, j = b.length - 1; i < b.length; j = i++) if ((b[i][0] > la) !== (b[j][0] > la) && lo < (b[j][1] - b[i][1]) * (la - b[i][0]) / (b[j][0] - b[i][0]) + b[i][1]) yes = !yes;
  return yes;
}
async function trip(t) {
  const f = await plan(t.when), pts = [];
  for (const [name, [la, lo]] of [['start', t.a], ['destination', t.b]]) {
    if (!inState(la, lo)) throw new Refuse(`The ${name} is outside Uttarakhand. Pick a point inside the state border.`);
    const p = snap(la, lo); if (!p || p.km > MAX_SNAP_KM) throw new Refuse(`The ${name} is more than ${MAX_SNAP_KM} km from any road on this map.`);
    pts.push(p);
  }
  const [a, b] = pts, risk = spread(f.p), d0 = f.frac, H = risk.length / R.NC, near = pts.map(p => ({at: p.at, m: Math.round(p.km * 1000)}));
  const later = (wet, hrs) => f.source === 'none' ? {depart: [], days: [], beyond_forecast: false} : {
    depart: [0, 1, 2, 3, 4, 5, 6].filter(k => !k || d0 + k + hrs <= H).map(k => ({delay: k, wet_min: wet(k)})),
    days: [0, 1, 2, 3, 4, 5].filter(k => d0 + 24 * k + hrs <= H).map(k => ({day: k, wet_min: wet(24 * k)})), beyond_forecast: d0 + hrs > H};
  if (t.ev) return electric(t.ev, f, a, b, risk, d0, near, later);
  const fast = route(R.sec, a, b, risk, 0, d0);
  if (!fast) throw new Refuse('No road route between these points.');
  const dry = route(R.sec, a, b, risk, t.avoid ?? 2, d0), out = {source: f.source, fastest: describe(R.sec, fast, risk, d0), snap: near};
  if (JSON.stringify(dry) !== JSON.stringify(fast)) { const d = describe(R.sec, dry, risk, d0); if (d.wet_min < out.fastest.wet_min - 5) out.drier = d; }
  return {...out, ...later(k => rnd(exposure(R.sec, fast, risk, d0 + k), 1), seconds(R.sec, fast) / 3600)};
}
function electric(v, f, a, b, risk, d0, near, later) {
  const F = fleet(v.kind), p = evPlan(F, a, b, v.range_km, v.charge, !!v.sockets);
  if (!p) throw new Refuse('No road route between these points.');
  if (p.fail) return {source: f.source, snap: near, fail: p.fail};
  const out = {coords: [], risk: [], minutes: [], battery: [], steps: [], bases: []}, drives = [], stops = []; let t = 0, far = 0, drive = 0;
  const add = (to, from) => { for (const q of from) to.push(q); };
  p.legs.forEach((leg, k) => {
    const x = describe(F.sec, leg, risk, d0 + t / 60); drives.push([leg, t / 60]);
    add(out.coords, x.coords); add(out.risk, x.risk); for (const m of x.minutes) out.minutes.push(rnd(t + m, 3)); add(out.battery, battery(F, leg, ...p.levels[k])); add(out.steps, x.steps);
    for (const c of x.bases) { const q = out.bases.at(-1); if (q?.station === c.station) { q.km = rnd(q.km + c.km, 1); q.far = Math.max(q.far, c.far); } else out.bases.push(c); }
    t += x.min; drive += seconds(F.sec, leg) / 60; for (const [y, f0, f1] of leg) far += R.km[y >> 1] * (f1 - f0);
    const q = p.stops[k];
    if (q) {
      stops.push({id: q.site.id, name: q.site.by, near: q.site.near, approx: q.site.approx, at: q.at, after: Math.round(t), min: Math.round(q.min), kw: q.kw, arrive: rnd(q.arrive, 3), leave: rnd(q.leave, 3)});
      out.steps.push({verb: 'Charge at', road: `${q.site.by}, ${q.site.near}`, km: 0, charge: Math.round(q.min)}); t += q.min;
    }
  });
  const wet = k => rnd(drives.reduce((s, [l, h]) => s + exposure(F.sec, l, risk, d0 + k + h), 0), 1), z = p.after;
  Object.assign(out, {km: rnd(far, 1), min: rnd(t, 1), drive_min: rnd(drive, 1), wet_min: wet(0)});
  return {source: f.source, fastest: out, snap: near, ev: {kind: v.kind, stops, arrive: rnd(p.arrive, 3), lowest: rnd(p.lowest, 3), kwh: rnd(p.kwh, 2), climb: Math.round(p.climb),
    after: z && {ok: z.ok, min: z.min, name: z.site.by, near: z.site.near, id: z.site.id}}, ...later(wet, t / 60)};
}
async function rain(when) {
  const f = await plan(when), K = 15, H = f.p.length / K, p3 = new Float64Array(K).fill(1), c = G.json.cors, h0 = (f.hour - c.pwv0) / HOUR, hist = h0 >= 0 && h0 < c.pwvn;
  for (let h = 0; h < Math.min(3, H); h++) for (let j = 0; j < K; j++) p3[j] *= 1 - f.p[h * K + j];
  const stations = {};
  G.json.stations.forEach((s, j) => { stations[s.code] = {p: Array.from({length: Math.min(12, H)}, (_, h) => num(f.p[h * K + j])),
    history: hist ? Array.from({length: 13}, (_, i) => { const q = h0 - 12 + i, v = q < 0 ? 65535 : G.pwv[q * K + j]; return v === 65535 ? null : rnd(v / 100, 1); }) : null}; });
  return {source: f.source, model_ok: f.model_ok, cells: Array.from(spread(p3.map(v => 1 - v)), v => rnd(v, 3)), start: new Date(f.hour + IST).toISOString().slice(0, 19), stations};
}
/* Share of matching letters, as in Python's difflib, for misspelt or misheard names. */
function alike(a, b) {
  const same = (i0, i1, j0, j1) => {
    let bi = i0, bj = j0, n = 0, run = {};
    for (let i = i0; i < i1; i++) { const now = {}; for (let j = j0; j < j1; j++) if (a[i] === b[j]) { const k = now[j] = (run[j - 1] ?? 0) + 1; if (k > n) { n = k; bi = i - k + 1; bj = j - k + 1; } } run = now; }
    return n ? n + same(i0, bi, j0, bj) + same(bi + n, i1, bj + n, j1) : 0;
  };
  return 2 * same(0, a.length, 0, b.length) / (a.length + b.length);
}
const plain = t => { const w = t.toLowerCase().replaceAll("'", '').split(/[^a-z0-9]+/).filter(Boolean), k = w.filter(x => !['in', 'near', 'at', 'the', 'of'].includes(x)); return (k.length ? k : w).join(' '); };
let found;
function names() {
  if (found) return found;
  const j = G.json.search, rank = {city: 0, town: 1, village: 2, Area: 2, Colony: 2, Hamlet: 5, Hospital: 3, Airport: 3, 'Railway station': 3, 'Bus station': 3, University: 3, Mall: 3};
  const A = j.areas.map(plain), K = j.kinds.map(plain); found = [];
  j.name.forEach((name, i) => { const low = plain(name), kind = j.kinds[j.kind[i]]; if (low) found.push({out: {name, lat: j.lat[i] / 1e5, lon: j.lon[i] / 1e5, kind, area: j.areas[j.area[i]]}, low, full: `${low} ${A[j.area[i]]}`, hay: ` ${low} ${A[j.area[i]]} ${K[j.kind[i]]}`, rank: rank[kind] ?? 4}); });
  return found;
}
function places(q, lat, lon) {
  const rows = names(); q = plain(q);
  if (!q) return rows.filter(r => r.rank < 2).sort((a, b) => a.rank - b.rank).map(r => r.out);
  if (q.length < 2) return [];
  const words = q.split(' ').map(w => ' ' + w), Q = ' ' + q, hit = [];
  const kinds = new Map(G.json.search.kinds.map(k => [plain(k), k])), kind = kinds.get(q) ?? (q.endsWith('s') ? kinds.get(q.slice(0, -1)) : undefined);  // "hotel" or "hotels": all of them, nearest first
  rows.forEach((r, i) => {
    const n = ' ' + r.low, ofKind = kind !== undefined && r.out.kind === kind, t = ofKind || n === Q || q === r.full ? 0 : n.startsWith(Q) ? 1 : n.includes(Q) ? 2 : words.every(w => n.includes(w)) ? 3 : n.includes(q) ? 4 : words.every(w => r.hay.includes(w)) ? 5 : 9;
    if (t < 9) hit.push([t, ofKind ? 0 : r.rank, lat == null || lon == null ? 0 : Math.floor(Math.hypot((r.out.lat - lat) * 111, (r.out.lon - lon) * 96) * 10), r.low.length, i]);
  });
  if (!hit.length && q.length > 3) for (const top of [2, 9]) {
    const sum = s => { const c = {}; for (const x of s) c[x] = (c[x] ?? 0) + 1; return c; }, mine = sum(q);
    const could = n => { let k = 0; const c = sum(n); for (const x in c) k += Math.min(c[x], mine[x] ?? 0); return 2 * k / (n.length + q.length) >= .72; };
    const near = [...new Set(rows.filter(r => r.rank <= top).map(r => r.low))].filter(could).map(n => [alike(n, q), n]).filter(x => x[0] >= .72).sort((x, y) => y[0] - x[0] || (y[1] > x[1] ? 1 : -1)).slice(0, 4);
    if (near.length) return near.flatMap(([, n]) => rows.filter(r => r.low === n && r.rank <= top)).slice(0, 20).map(r => r.out);
  }
  return hit.sort((a, b) => { for (let k = 0; k < 5; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; }).slice(0, 20).map(x => rows[x[4]].out);
}
const SHOW = {}, HIDE = ['city', 'town', 'Street', 'Business', 'Charging station', 'Locality'];
[[13, 'village,Area,Colony'], [14, 'Hospital,Airport,Railway station,Bus station,University,Mall,Attraction,Viewpoint,Waterfall,Lake,Peak'], [15, 'Hamlet,College,Temple,Gurdwara,Mosque,Church,Monastery,Park,Petrol pump,Market,Police,Historic place,Stadium,Cinema,Museum,Government office'],
  [16, 'Hotel,School,Bank,Restaurant,Cafe,Clinic,Pharmacy,Supermarket,Post office']].forEach(([z, k]) => k.split(',').forEach(x => { SHOW[x] = z; }));
/* Names to write on the map, the most useful first. */
function marks(s, w, n, e, z) {
  if (z < 13 || !((n - s) * (e - w) >= 0 && (n - s) * (e - w) <= .15)) return [];
  const rows = names(), hit = [];
  rows.forEach(({out: o, rank}, i) => { if (o.lat > s && o.lat < n && o.lon > w && o.lon < e && !HIDE.includes(o.kind)) { const at = SHOW[o.kind] ?? 17; if (at <= z) hit.push([at, rank, o.name.length, i]); } });
  return hit.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]).slice(0, 220).map(x => rows[x[3]].out);
}
function nameOf(lat, lon) {
  let best = 9e9, b = '', area = 9e9, a = '';
  for (const {out: o, rank} of names()) {
    const d = Math.hypot((o.lat - lat) * 111000, (o.lon - lon) * 96000);
    if (d < best) { best = d; b = o.name; }
    if (d < area && (rank <= 2 || o.kind === 'Hamlet' || o.kind === 'Street')) { area = d; a = o.name; }
  }
  return {name: best < 80 ? b : area < 4000 ? `Near ${a}` : `${lat.toFixed(4)}, ${lon.toFixed(4)}`};
}
function roads(s, w, n, e, z) {
  if (z < 12 || !((n - s) * (e - w) >= 0 && (n - s) * (e - w) <= (z < 14 ? .5 : .15))) throw new Refuse('Zoom in to load small roads');
  const top = z === 12 ? 4 : z === 13 ? 5 : 99, out = new Map();
  for (let p = 0; p < R.P; p++) {
    if (R.cls[p] > top || !(R.inside[p >> 3] >> (p & 7) & 1)) continue;
    const m = (R.off[p] + R.off[p + 1]) >> 1, la = R.lat[m] / 1e5, lo = R.lon[m] / 1e5; if (la <= s || la >= n || lo <= w || lo >= e) continue;
    const k = R.cls[p] * 1e6 + R.cell[p]; if (!out.has(k)) out.set(k, {c: R.cls[p], g: R.cell[p], p: []});
    const line = []; for (let i = R.off[p]; i < R.off[p + 1]; i++) line.push([R.lat[i] / 1e5, R.lon[i] / 1e5]); out.get(k).p.push(line);
  }
  return [...out.values()];
}

/* ---------- messages from the page ---------- */
let gotStart, gotMap; const started = new Promise(r => gotStart = r), mapped = new Promise(r => gotMap = r);
async function answer(path, body) {
  const u = new URL(path, 'https://app/'), q = k => u.searchParams.get(k); await started;
  switch (u.pathname) {
    case '/api/init': return {...G.json.init, days: [], examples: Object.fromEntries(Object.entries(G.json.examples).map(([k, v]) => [k, v.ask])), now: istNow(), last: ymd(lastDay()), local: true};
    case '/api/now': return {now: istNow()};
    case '/api/places': return places(q('q') ?? '', q('lat') && +q('lat'), q('lon') && +q('lon'));
    case '/api/marks': return marks(...['s', 'w', 'n', 'e', 'z'].map(k => +q(k)));
    case '/api/name': return nameOf(+q('lat'), +q('lon'));
    case '/api/position': if (!G.json.examples[body.rover]) throw new Refuse('There is no saved example for that station.'); return {job: body.rover};
    case '/api/rain': return rain(q('when'));
    case '/api/roads': await mapped; return roads(...['s', 'w', 'n', 'e', 'z'].map(k => +q(k)));
    case '/api/route': await mapped; return trip(body);
    default: { const x = G.json.examples[u.pathname.split('/').pop()]; if (!x) throw new Refuse('Unknown run'); return {step: 'done', result: x.result}; }
  }
}
onmessage = async ({data: m}) => {
  try {
    if (m.start) { base = m.base; G = await unpack(m.start); gotStart(); postMessage({ready: 'start'}); return; }
    if (m.map) { await started; const f = await unpack(m.map); R = Object.assign(network(f), f.json, Object.fromEntries(Object.keys(f).filter(k => /_[TEM]$/.test(k)).map(k => [k, f[k]]))); gotMap(); postMessage({ready: 'map'}); return; }
    postMessage({id: m.id, ok: true, value: await answer(m.path, m.body)});
  } catch (e) {
    if (!(e instanceof Refuse)) console.error(e);
    postMessage({id: m.id, failed: m.start ? 'start' : m.map ? 'map' : undefined, ok: false, value: {detail: e instanceof Refuse ? e.message : 'Something went wrong in CorbettMap. Reload and try again.'}});
  }
};
