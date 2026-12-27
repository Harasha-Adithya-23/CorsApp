/* Loads the calculation engine and answers the app's own requests with it, so no server is needed. Runs before app.js. */
(() => {
  const FILES = {start: 'start.9d887c6128.bin', map: 'map.bac6133371.bin'}, SIZE = +'12698597';
  const web = window.fetch.bind(window), home = new URL('./', location.href).href, waiting = {}; let last = 0, engine;
  window.CorbettLocal = true;

  /* Downloaded once, then kept on this device. Inside the phone app the files are already there. */
  async function file(name, progress) {
    const url = home + name, c = window.Corbett || !window.caches ? null : await caches.open('corbettmap-data').catch(() => null);
    const kept = await c?.match(url); if (kept) return kept.arrayBuffer();
    const r = await web(url); if (!r.ok) throw Error(r.status);
    const parts = []; let n = 0;
    if (r.body) { const s = r.body.getReader(); for (;;) { const {done, value} = await s.read(); if (done) break; parts.push(value); progress?.(n += value.length); } } else parts.push(await r.arrayBuffer());
    const all = new Blob(parts);
    if (c) (async () => { for (const k of await c.keys()) if (!Object.values(FILES).some(f => k.url === home + f)) await c.delete(k); await c.put(url, new Response(all)); })().catch(() => {});  // private browsing or a full disk: works, but downloads again
    return all.arrayBuffer();
  }
  const pill = () => { let d = document.getElementById('mapload'); if (!d && document.body) { d = document.createElement('button'); d.id = 'mapload'; d.type = 'button'; d.setAttribute('role', 'status'); document.body.append(d); } return d; };
  const say = (text, retry) => { const d = pill(); if (!d) return; d.hidden = !text; d.textContent = text; d.disabled = !retry; d.onclick = retry ?? null; };

  const ready = (async () => {
    const code = await (await web(home + 'engine.js')).text();
    engine = new Worker(URL.createObjectURL(new Blob([code], {type: 'text/javascript'})));
    engine.onmessage = ({data: m}) => {
      if (m.ready === 'map') say('');
      else if (m.failed === 'map') { window.caches?.open('corbettmap-data').then(c => c.delete(home + FILES.map)).catch(() => {}); say('Roads could not be opened. Tap to try again.', roads); }
      else if (m.failed) { say(m.value.detail); for (const k in waiting) { waiting[k](m); delete waiting[k]; } }
      else if (m.id) { waiting[m.id]?.(m); delete waiting[m.id]; }
    };
    engine.onerror = () => { const value = {detail: 'This browser is too old for CorbettMap. Update it and try again.'}; for (const k in waiting) { waiting[k]({ok: false, value}); delete waiting[k]; } };
    const start = await file(FILES.start); engine.postMessage({start, base: home}, [start]);
    roads();
  })();
  async function roads() {
    try {
      let shown = -1;
      const map = await file(FILES.map, n => { const p = Math.min(99, Math.floor(n / SIZE * 100)); if (p !== shown) say(`Loading roads, ${shown = p}%`); });
      say('Preparing roads'); engine.postMessage({map}, [map]);
    } catch { say('Roads did not load. Tap to try again.', roads); }
  }
  window.fetch = async (u, o) => {
    if (typeof u !== 'string' || !u.startsWith('/api/')) return web(u, o);
    await ready;
    const m = await new Promise(done => { waiting[++last] = done; engine.postMessage({id: last, path: u, body: o?.body ? JSON.parse(o.body) : null}); });
    return {ok: m.ok, status: m.ok ? 200 : 400, json: async () => m.value};
  };
})();
