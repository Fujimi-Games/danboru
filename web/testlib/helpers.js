/* Test host: fake window, document, storage and clock. Placeholder vocabulary only (x1, axis_a, p_one); no game words. */
import { createDanboru, mockTransport } from "../src/danboru.js";

export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    keys: () => Array.from(m.keys()),
    get size() { return m.size; },
  };
}

export async function settle() { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); }

export function fakeHost(o = {}) {
  let t = Date.parse("2026-10-31T12:00:00Z");
  const timers = []; let seq = 0;
  const win = new EventTarget();
  win.navigator = { language: "en-GB", onLine: o.online !== false, globalPrivacyControl: !!o.gpc };
  const doc = new EventTarget(); doc.visibilityState = "visible"; win.document = doc;
  const storage = o.storage || memoryStorage();
  let n = 0;
  const host = {
    window: win, storage, now: () => t,
    setTimeout: (f, ms) => { const id = ++seq; timers.push({ id, at: t + ms, f }); return id; },
    clearTimeout: (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); },
    uuid: () => "id-" + (++n).toString().padStart(4, "0") + "-" + Math.random().toString(36).slice(2, 6),
  };
  return {
    host, win, doc, storage,
    now: () => t,
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift(); t = next.at; next.f(); await settle();
      }
      t = end; await settle();
    },
    jump(ms) { t += ms; },
    hide() { doc.visibilityState = "hidden"; doc.dispatchEvent(new Event("visibilitychange")); },
    show() { doc.visibilityState = "visible"; doc.dispatchEvent(new Event("visibilitychange")); },
  };
}

export const PURPOSES = [
  { purpose_id: "p_one", display_name: "Purpose one", lawful_basis: "consent", exemption_class: "none" },
  { purpose_id: "p_two", display_name: "Purpose two", lawful_basis: "consent", exemption_class: "none", sale_share: true },
];

/* setup({ grant, gpc, storage, init }) -> { gj, mock, fx } with consent purpose p_one as the default and storage purpose */
export async function setup(o = {}) {
  const fx = fakeHost(o);
  const mock = mockTransport({ target: null, backend: o.backend });
  const gj = createDanboru(fx.host);
  const p = gj.init(Object.assign({ apiKey: "k_test", environment: "staging", transport: mock, appVersion: "1.0.0", batchSize: 5, flushIntervalMs: 1000,
    consent: { purposes: PURPOSES, defaultPurpose: "p_one" } }, o.init || {}));
  await settle();
  if (o.grant) { gj.consent.grant(o.grant); await settle(); }
  await p;
  return { gj, mock, fx };
}

export const keys = (mock, k) => mock.received().filter((e) => !k || e.event_key === k);
