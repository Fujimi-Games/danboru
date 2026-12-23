/* Danboru web SDK. ES module, zero dependencies.
 * Implements the Metaru SDK surface, system event roles, privacy and consent
 * and Remote Config reads. The SDK ships mechanisms only: every event, property, config key, purpose,
 * progress step and action key comes from the game through init() and register(). Built-in names start with "$".
 */
import { fetchTransport, postgrestRoutes, mockTransport, toMockManifest } from "./transports.js";
import {
  validateManifest, checkValue, validateGuardrails, normalizeManifest, canonicalJson, hashManifest, defaultSha256, fnv, clone, safeStringify,
  SYSTEM_PURPOSE, EVENT_KEY, TARGET_KEY, DISCORD_POST_KINDS,
} from "./manifest.js";

export { fetchTransport, postgrestRoutes, mockTransport, toMockManifest, validateManifest, checkValue, validateGuardrails, hashManifest, DISCORD_POST_KINDS };
export const SDK_VERSION = "0.10.0";

const CONSENT_STATES = ["granted", "denied", "withdrawn", "objected", "unset"];
const PROGRESS_STATUSES = ["start", "complete", "fail"];
const ERROR_KINDS = ["crash", "anr", "oom", "non_fatal"];
/* $ events this SDK may send. $identify, $user_properties_set and $config_coverage are SDK proposals the platform does not define yet. */
const SYSTEM_EVENTS = ["$install", "$session_start", "$session_end", "$purchase", "$ad_revenue", "$crash", "$attribution", "$progress", "$performance", "$resource_flow",
  "$exposure", "$override_exposure", "$bundle_join", "$identify", "$user_properties_set", "$config_coverage", "$overlay_impression", "$overlay_click", "$overlay_dismiss",
  "$offer_impression", "$offer_click", "$offer_dismiss"];
const MAX_EVENT_CHARS = 32000;
const MAX_STACK_CHARS = 4000;
const MAX_CRASHES_PER_SESSION = 25;
const KEEPALIVE_BYTES = 60000;          /* the Fetch spec caps in-flight keepalive bodies at 64 KiB */
const MAX_TIMER_MS = 2147483647;        /* setTimeout overflows above 2^31-1 ms */

const DEFAULTS = {
  batchSize: 20, flushIntervalMs: 5000, maxQueue: 1000, maxBatch: 100, sessionTimeoutSeconds: 1800,
  retryBaseMs: 1000, maxBackoffMs: 60000, captureErrors: true, crashKind: "crash", autoInstall: true,
  configRefreshSeconds: 0, platform: "web", appVersion: undefined, debug: false,
};

/**
 * createDanboru(host?) returns an independent SDK instance. `host` injects the environment for tests:
 * { window, storage, now, setTimeout, clearTimeout, uuid, sha256 }.
 */
export function createDanboru(host) {
  host = host || {};
  const win = "window" in host ? host.window : (typeof window !== "undefined" ? window : null);
  const now = host.now || (() => Date.now());
  const setT = host.setTimeout || ((f, ms) => setTimeout(f, ms));
  const clearT = host.clearTimeout || ((id) => clearTimeout(id));
  const uuid = host.uuid || defaultUuid;
  const sha256 = host.sha256 || defaultSha256;
  function hostStorage() {
    if ("storage" in host) return host.storage;
    try { return win && win.localStorage ? win.localStorage : null; } catch (e) { return null; }
  }

  let opts = null, transport = null, readyPromise = null;
  const preInit = [];
  const listeners = [];   /* [target, type, fn] for destroy() */
  const changeHandlers = [], consentHandlers = [], linkHandlers = [];
  const warned = new Set();
  const S = {
    anonId: null, anonConsented: false, playerId: null, login: null, userProps: {},
    session: null, sessionCount: 0, hiddenAt: null,
    queue: [], dropped: { overflow: 0, consent: 0, rejected: 0 }, sent: 0,
    inFlight: false, flushTimer: null, retryTimer: null, backoffStep: 0,
    purposes: {}, consent: {}, consentChosen: {}, gpc: false, pendingConsent: [],
    persist: false,
    manifest: null, manifestHash: null, registerSeq: 0, configSeq: 0, batchCap: 0, sentManifestHash: null, registerPending: false,
    eventPurposes: {}, progress: {}, configs: {}, actionKeys: {},
    snapshot: null, etag: null, expiryTimer: null, refreshTimer: null,
    exposed: new Set(), covered: new Set(), crashSeen: new Set(), crashCount: 0,
    motd: {}, purchases: new Set(), placements: {}, locations: {}, shops: {},
  };

  /* ------------------------------------------------------------ storage: memory until the storage purpose is allowed */
  let prefix = "gjsdk:";
  const store = {
    get(k) { if (!S.persist) return null; const s = hostStorage(); if (!s) return null; try { const v = s.getItem(prefix + k); return v === null ? null : JSON.parse(v); } catch (e) { return null; } },
    set(k, v) { if (!S.persist) return; const s = hostStorage(); if (!s) return; try { s.setItem(prefix + k, JSON.stringify(v)); } catch (e) { /* quota or blocked */ } },
    remove(k) { const s = hostStorage(); if (!s) return; try { s.removeItem(prefix + k); } catch (e) { /* ignore */ } },
    /* the consent choice is stored once the player makes one, as a first-party copy */
    getPendingConsent() { const s = hostStorage(); if (!s) return []; try { const v = s.getItem(prefix + "consent_pending"); return v ? JSON.parse(v) : []; } catch (e) { return []; } },
    setPendingConsent(list) { const s = hostStorage(); if (!s) return; try { if (list.length) s.setItem(prefix + "consent_pending", JSON.stringify(list.slice(-200))); else s.removeItem(prefix + "consent_pending"); } catch (e) { /* ignore */ } },
    getChoice() { const s = hostStorage(); if (!s) return null; try { const v = s.getItem(prefix + "consent"); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    setChoice(v) { const s = hostStorage(); if (!s) return; try { s.setItem(prefix + "consent", JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const PERSISTED = ["anon", "install", "queue", "snapshot", "session", "player", "motd", "purchases", "manifest_hash", "session_count"];

  function warn(code, msg) {
    if (opts && typeof opts.onError === "function") { try { opts.onError({ code, message: msg }); } catch (e) { /* ignore */ } }
    if (opts && opts.debug && !warned.has(code + msg)) { warned.add(code + msg); try { console.warn("[Danboru] " + msg); } catch (e) { /* ignore */ } }
  }
  function warnOnce(code, msg) { if (warned.has("once:" + code)) return; warned.add("once:" + code); warn(code, msg); }

  /* ------------------------------------------------------------ consent */
  function purposeDecision(purposeId) {
    if (!purposeId) return "hold";
    if (purposeId === SYSTEM_PURPOSE) return "send";
    const p = S.purposes[purposeId];
    if (!p) { warnOnce("unknown_purpose:" + purposeId, "Purpose '" + purposeId + "' is not registered; its events are held."); return "hold"; }
    const state = S.consent[purposeId] || "unset";
    if (p.exemption_class === "strictly_necessary") return "send";
    const objected = state === "denied" || state === "withdrawn" || state === "objected";
    if (p.exemption_class === "measurement_exempt" || p.lawful_basis !== "consent") return objected ? "drop" : "send";
    if (state === "granted") return "send";
    return objected ? "drop" : "hold";
  }
  function initialConsent() {
    const choice = store.getChoice();
    const region = opts.consent.region || "unknown";
    Object.keys(S.purposes).forEach((id) => {
      if (S.consent[id] && S.consentChosen[id]) return;
      const p = S.purposes[id];
      let state = (choice && choice.states && choice.states[id]) || (p.default_state_by_region && p.default_state_by_region[region]) || "unset";
      if (CONSENT_STATES.indexOf(state) < 0) state = "unset";
      if (choice && choice.states && choice.states[id]) S.consentChosen[id] = true;
      if (S.gpc && p.sale_share) state = "denied";
      S.consent[id] = state;
    });
  }
  function addPurposes(list, origin) {
    (list || []).forEach((p) => { if (p && p.purpose_id && p.purpose_id !== SYSTEM_PURPOSE) S.purposes[p.purpose_id] = Object.assign({ lawful_basis: "consent", exemption_class: "none" }, clone(p), { origin }); });
    if (opts) initialConsent();
  }
  function storagePurpose() { return opts.consent.storagePurpose || opts.consent.defaultPurpose || null; }
  function applyStorageMode() {
    const sp = storagePurpose();
    const want = !!sp && purposeDecision(sp) === "send" && !!hostStorage();
    if (want && !S.persist) {
      S.persist = true;
      /* at start-up, reuse the id stored on an earlier visit; mid-session, keep the id the held events already carry */
      const storedAnon = store.get("anon");
      if (storedAnon && !S.session && !S.queue.length) S.anonId = storedAnon;
      store.set("anon", S.anonId); S.anonConsented = true;
      S.queue.forEach((e) => { if (e.anonymous_id === S.anonId) e.anonymous_id_consented = true; });
      const storedQueue = store.get("queue");
      if (Array.isArray(storedQueue)) { const ids = new Set(S.queue.map((e) => e.event_id)); S.queue = storedQueue.filter((e) => !ids.has(e.event_id)).concat(S.queue); }
      const snap = store.get("snapshot"); if (snap && !S.snapshot) { S.snapshot = snap.snapshot; S.etag = snap.etag; }
      const pl = store.get("player"); if (pl && !S.playerId) S.playerId = pl;
      if (S.playerId) store.set("player", S.playerId);
      S.motd = Object.assign(store.get("motd") || {}, S.motd);
      (store.get("purchases") || []).forEach((t) => S.purchases.add(t));
      const storedCount = store.get("session_count") || 0;
      if (S.session && storedCount >= S.sessionCount) { S.sessionCount = storedCount + 1; S.session.index = S.sessionCount; } else S.sessionCount = Math.max(S.sessionCount, storedCount);
      saveAll();
      if (opts.autoInstall && !store.get("install")) { store.set("install", new Date(now()).toISOString()); enqueue("$install", {}, {}); }
    } else if (!want && S.persist) {
      PERSISTED.forEach((k) => store.remove(k));
      S.persist = false;
      S.anonId = uuid(); S.anonConsented = false;   /* the stored id is retired with the consent that allowed it */
      S.queue.forEach((e) => { if (purposeDecision(e.purpose_id) !== "drop") { e.anonymous_id = S.anonId; e.anonymous_id_consented = false; } });
    }
  }
  function saveAll() {
    if (!S.persist) return;
    store.set("queue", S.queue.slice(-opts.maxQueue));
    if (S.snapshot) store.set("snapshot", { snapshot: S.snapshot, etag: S.etag });
    if (S.session) store.set("session", S.session);
    store.set("session_count", S.sessionCount);
    store.set("motd", S.motd);
    store.set("purchases", Array.from(S.purchases).slice(-200));
  }
  function setConsent(changes, meta) {
    if (!opts) return { ok: false, problems: ["init() first"], refused: [], applied: [] };
    const problems = [], refused = [], applied = [];
    const ts = new Date(now()).toISOString();
    Object.keys(changes || {}).forEach((id) => {
      const state = changes[id];
      if (CONSENT_STATES.indexOf(state) < 0) { problems.push(id + ": not a consent state"); return; }
      if (!S.purposes[id]) { problems.push(id + ": not a registered purpose"); return; }
      if (state === "granted" && S.gpc && S.purposes[id].sale_share) { refused.push({ purpose_id: id, reason: "gpc" }); return; }
      S.consent[id] = state; S.consentChosen[id] = true;
      applied.push(id);
      S.pendingConsent.push({ purpose_id: id, state, ts, notice_version: opts.consent.noticeVersion || null, source: (meta && meta.source) || "sdk", region: opts.consent.region || "unknown", ui_hash: (meta && meta.uiHash) || null, gpc_signal: S.gpc, anonymous_id: S.anonId, player_id: S.playerId });
    });
    if (applied.length) {
      const states = {}; Object.keys(S.consentChosen).forEach((id) => { states[id] = S.consent[id]; });
      store.setChoice({ states, ts, notice_version: opts.consent.noticeVersion || null });
      store.setPendingConsent(S.pendingConsent);
      S.etag = null;   /* targeting inputs may change with consent */
      applyStorageMode();
      purgeQueue();
      saveAll();
      consentHandlers.slice().forEach((fn) => { try { fn(allConsent()); } catch (e) { warn("handler_error", String(e && e.message)); } });
      flush();
    }
    return { ok: problems.length === 0, problems, refused, applied };
  }
  function allConsent() { const out = { [SYSTEM_PURPOSE]: "granted" }; Object.keys(S.purposes).forEach((id) => { out[id] = S.consent[id] || "unset"; }); return out; }
  function idsOf(ids) { return ids === "all" || ids === undefined ? Object.keys(S.purposes) : [].concat(ids); }
  function bulk(ids, state) { const ch = {}; idsOf(ids).forEach((id) => { ch[id] = state; }); return ch; }

  /* ------------------------------------------------------------ sessions (session_timeout_seconds) */
  function startSession() {
    S.sessionCount++;
    S.session = { id: uuid(), start: now(), last: now(), index: S.sessionCount };
    S.exposed.clear(); S.covered.clear(); S.crashSeen.clear(); S.crashCount = 0;
    enqueue("$session_start", { $session_index: S.session.index }, {});
    if (S.persist) { store.set("session", S.session); store.set("session_count", S.sessionCount); }
    S.lastRefresh = refreshConfig();
  }
  function endSession(lastAt) {
    if (!S.session) return;
    const s = S.session; const end = lastAt || s.last;
    enqueue("$session_end", { $session_duration: Math.max(0, Math.round((end - s.start) / 1000)), $session_index: s.index }, { session: s, at: end });
    S.session = null; if (S.persist) store.remove("session");
  }
  function touch() {
    const t = now();
    if (!S.session) { startSession(); return; }
    if (t - S.session.last > opts.sessionTimeoutSeconds * 1000) { endSession(); startSession(); return; }
    S.session.last = t;
  }

  /* ------------------------------------------------------------ events */
  function context() {
    const c = { $platform: opts.platform };
    if (opts.appVersion) c.$app_version = opts.appVersion;
    if (opts.osVersion) c.$os_version = opts.osVersion;
    if (opts.deviceModel) c.$device_model = opts.deviceModel;
    try { const nav = win && win.navigator; if (nav && nav.language) c.$locale = nav.language; } catch (e) { /* ignore */ }
    try { c.$timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* ignore */ }
    return c;
  }
  function purposeFor(eventKey, o) {
    return (o && o.purpose) || S.eventPurposes[eventKey] || (opts.consent.eventPurposes || {})[eventKey] || opts.consent.defaultPurpose || null;
  }
  function enqueue(eventKey, props, o) {
    const sess = (o && o.session) || S.session;
    const env = {
      event_id: uuid(), event_key: eventKey, ts: new Date((o && o.at) || now()).toISOString(),
      anonymous_id: S.anonId, anonymous_id_consented: S.anonConsented, player_id: S.playerId,
      login_id: S.login || undefined,   /* credited to this login only if the token it is sent with is the same login */
      purpose_id: purposeFor(eventKey, o),
      properties: Object.assign(context(), sess ? { $session_id: sess.id } : {}, props || {}),
    };
    const size = safeStringify(env).length;
    if (size > MAX_EVENT_CHARS) { S.dropped.rejected++; warn("event_too_large", eventKey + " is " + size + " characters; the limit is " + MAX_EVENT_CHARS + ". Dropped."); return null; }
    if (purposeDecision(env.purpose_id) === "drop") { S.dropped.consent++; return null; }
    if (!env.purpose_id) warnOnce("no_purpose", "No consent purpose for '" + eventKey + "' (set consent.defaultPurpose or a per-event purpose); events are held, not sent.");
    S.queue.push(env);
    while (S.queue.length > opts.maxQueue) { S.queue.shift(); S.dropped.overflow++; }
    if (S.persist) store.set("queue", S.queue);
    if (S.queue.length >= opts.batchSize && !S.retryTimer) flush(); else scheduleFlush();
    return env.event_id;
  }
  function track(eventKey, props, o) {
    if (!opts) { const c = props === undefined ? undefined : safeStringify(props); if (preInit.length < 100) preInit.push([eventKey, c === undefined ? props : JSON.parse(c), o, now()]); return null; }
    if (typeof eventKey !== "string" || !eventKey) { warn("bad_event_key", "track() needs an event key"); return null; }
    if (eventKey[0] === "$") { if (SYSTEM_EVENTS.indexOf(eventKey) < 0) { warn("unknown_system_event", eventKey + " is not a system event; '$' names are reserved."); return null; } }
    else if (!EVENT_KEY.test(eventKey)) { warn("bad_event_key", "Event key '" + eventKey + "' must be snake_case, up to 40 characters."); return null; }
    if (props !== undefined && (props === null || typeof props !== "object" || Array.isArray(props))) { warn("bad_properties", "Properties of '" + eventKey + "' must be an object."); return null; }
    const json = props === undefined ? "{}" : safeStringify(props);
    if (json === undefined) { warn("bad_properties", "Properties of '" + eventKey + "' are not JSON (cyclic or not serialisable)."); return null; }
    try { touch(); return enqueue(eventKey, JSON.parse(json), o); }
    catch (e) { warn("track_failed", String(e && e.message)); return null; }
  }
  function purgeQueue() {
    const before = S.queue.length;
    S.queue = S.queue.filter((e) => purposeDecision(e.purpose_id) !== "drop");
    S.dropped.consent += before - S.queue.length;
  }
  function scheduleFlush() {
    if (S.flushTimer || S.retryTimer) return;
    S.flushTimer = setT(() => { S.flushTimer = null; flush(); }, opts.flushIntervalMs);
  }
  function online() { try { return !(win && win.navigator && win.navigator.onLine === false); } catch (e) { return true; } }
  function retryable(status) { return status === 408 || status === 429 || status >= 500; }
  function scheduleRetry() {
    S.backoffStep++;
    const base = Math.min(opts.maxBackoffMs, opts.retryBaseMs * Math.pow(2, S.backoffStep - 1));
    const delay = Math.round(base / 2 + Math.random() * base / 2);
    if (S.retryTimer) clearT(S.retryTimer);
    S.retryTimer = setT(() => { S.retryTimer = null; flush(); }, delay);
  }
  function flush(fo) {
    if (!opts || !transport) return Promise.resolve({ sent: 0 });
    if (S.flushTimer) { clearT(S.flushTimer); S.flushTimer = null; }
    /* one request at a time: a caller waits for the current one (started by a timer or a consent change), and its count includes those events */
    if (S.inFlight) return S.flight.then((a) => flush(fo).then((b) => ({ sent: ((a && a.sent) || 0) + b.sent })));
    if (!online()) return Promise.resolve({ sent: 0 });
    S.inFlight = true;
    S.flight = doFlush(!!(fo && fo.keepalive));
    return S.flight;
  }
  function takeBatch(maxBytes) {
    const out = []; let bytes = 200;
    for (const e of S.queue) {
      if (out.length >= Math.min(opts.maxBatch, S.batchCap || Infinity)) break;
      if (purposeDecision(e.purpose_id) !== "send") continue;
      const n = (safeStringify(e) || "").length + 1;
      if (out.length && bytes + n > maxBytes) break;
      if (!out.length && bytes + n > maxBytes) continue;   /* too big for a keepalive request; it waits for the next visit or flush */
      out.push(e); bytes += n;
    }
    return out;
  }
  async function doFlush(keepalive) {
    let sentNow = 0;
    try {
      if (S.registerPending && !keepalive) await sendRegister();
      if (S.pendingConsent.length && !keepalive) {
        const records = S.pendingConsent.slice();
        try {
          const r = await transport.request("consent", { environment: opts.environment, keepalive, body: { environment: opts.environment, records } });
          if (r.status < 300 || !retryable(r.status)) { S.pendingConsent.splice(0, records.length); store.setPendingConsent(S.pendingConsent); } else scheduleRetry();
        } catch (e) { scheduleRetry(); }
      }
      purgeQueue();
      for (;;) {
        const batch = takeBatch(keepalive ? KEEPALIVE_BYTES : Infinity);
        if (!batch.length) break;
        let res;
        try { res = await transport.request("events", { environment: opts.environment, keepalive, body: { sdk: { name: "danboru-web", version: SDK_VERSION }, environment: opts.environment, sent_at: new Date(now()).toISOString(), events: batch } }); }
        catch (e) { scheduleRetry(); break; }
        const ids = new Set(batch.map((e) => e.event_id));
        if (res.status >= 200 && res.status < 300) { S.queue = S.queue.filter((e) => !ids.has(e.event_id)); S.sent += batch.length; sentNow += batch.length; S.backoffStep = 0; S.batchCap = 0; }
        else if (retryable(res.status) || res.status === 401 || res.status === 403) {
          if (res.status === 401 || res.status === 403) warnOnce("auth_" + res.status, "Ingest refused the API key (status " + res.status + "); events are kept and retried.");
          scheduleRetry(); break;
        }
        else if (res.status === 413 && batch.length > 1) { S.batchCap = Math.max(1, Math.floor(batch.length / 2)); continue; }
        else { S.queue = S.queue.filter((e) => !ids.has(e.event_id)); S.dropped.rejected += batch.length; warn("batch_rejected", "Ingest rejected a batch with status " + res.status + "; " + batch.length + " events dropped."); }
      }
    } finally {
      S.inFlight = false;
      if (S.persist) store.set("queue", S.queue);
    }
    return { sent: sentNow };
  }

  /* ------------------------------------------------------------ registration */
  function register(manifest) {
    const result = validateManifest(manifest);
    if (!result.ok) { result.problems.forEach((p) => warn("manifest_invalid", p)); return Promise.resolve(Object.assign(result, { sent: false })); }
    const m = normalizeManifest(manifest);
    /* a client cannot publish: its definitions are 'observed' until the developer publish step */
    if (opts && opts.environment === "production") warnOnce("register_production", "register() from a running client only produces 'observed' definitions. Publish the manifest with `danboru publish` so the console can use it.");
    S.manifest = m; const seq = ++S.registerSeq;
    (m.events || []).forEach((e) => { if (e.purpose) S.eventPurposes[e.key] = e.purpose; });
    (m.progressDefinitions || []).forEach((p) => { S.progress[p.key] = p; });
    (m.configs || []).forEach((c) => { S.configs[c.key] = c; });
    (m.actionKeys || []).forEach((a) => { S.actionKeys[a.key] = a; });
    if (m.purposes) addPurposes(m.purposes, "sdk");
    if (opts) { applyStorageMode(); }
    return sha256(canonicalJson(m)).then((h) => {
      if (seq !== S.registerSeq) return Object.assign(result, { manifestHash: h, noop: false, sent: false, superseded: true, status: "observed" });
      S.manifestHash = h;
      const stored = store.get("manifest_hash");
      if (h === S.sentManifestHash || h === stored) return Object.assign(result, { manifestHash: h, noop: true, sent: false, status: "observed" });
      S.registerPending = true;
      if (!opts) return Object.assign(result, { manifestHash: h, noop: false, sent: false, status: "observed" });
      return sendRegister().then((r) => { const mine = !!r && r.manifest_hash === h; return Object.assign(result, { manifestHash: h, noop: mine && !!r.noop, sent: mine, manifestVersion: mine ? r.manifest_version : undefined, status: "observed" }); });
    });
  }
  function sendRegister() {
    if (!S.registerPending || !transport || !S.manifest) return Promise.resolve(null);
    if (S.registering) return S.registering.then(() => sendRegister());
    S.registering = doRegister().finally(() => { S.registering = null; });
    return S.registering;
  }
  async function doRegister() {
    const hash = S.manifestHash, manifest = S.manifest;   /* captured: a newer register() during the request is sent after it */
    let out = null;
    try {
      const res = await transport.request("register", { environment: opts.environment, body: { environment: opts.environment, sdk_version: SDK_VERSION, origin: "client_sdk", manifest_hash: hash, manifest } });
      if (res.status >= 200 && res.status < 300) { S.sentManifestHash = hash; store.set("manifest_hash", hash); out = Object.assign({ manifest_hash: hash }, res.body || {}); }
      else if (!retryable(res.status)) warn("register_rejected", "register() was rejected with status " + res.status + ".");
      else return null;
      if (S.manifestHash === hash) S.registerPending = false;
    } catch (e) { return null; /* retried on the next flush */ }
    return out;
  }

  /* ------------------------------------------------------------ remote config */
  function identity() {
    const id = { anonymous_id: S.anonId, player_id: S.playerId, platform: opts.platform, app_version: opts.appVersion || null };
    if (opts.store) id.store = opts.store;   /* which store this build sells through: shops leave out products that store has not confirmed */
    try { if (win && win.navigator && win.navigator.language) id.locale = win.navigator.language; } catch (e) { /* ignore */ }
    /* user properties go to targeting only when the analytics purpose allows it */
    if (purposeDecision(purposeFor("$user_properties_set")) === "send") id.user_properties = clone(S.userProps);
    return id;
  }
  function liveEntries(key) {
    const t = now();
    return ((S.snapshot && S.snapshot.values) || []).filter((v) => v.key === key && !(v.expires_at && Date.parse(v.expires_at) <= t));
  }
  function resolvedMap(snap) {
    const out = {}; ((snap && snap.values) || []).forEach((v) => { (out[v.key] = out[v.key] || []).push({ value: v.value, scope: v.scope || null, source: v.source || null, shaped: !!v.shaped }); });
    return out;
  }
  async function refreshConfig() {
    if (!opts || !transport) return { status: "error" };
    const seq = ++S.configSeq;
    let res;
    try { res = await transport.request("config", { environment: opts.environment, etag: S.etag, body: { environment: opts.environment, sdk_version: SDK_VERSION, identity: identity() } }); }
    catch (e) { warn("config_fetch_failed", "Config fetch failed; cached values stay in use."); return { status: "error" }; }
    if (seq !== S.configSeq) return { status: "superseded" };   /* a newer request (new identity or session) owns the cache */
    if (res.status === 304) { scheduleExpiry(); return { status: "not_modified" }; }
    if (res.status < 200 || res.status >= 300 || !res.body) { warn("config_fetch_failed", "Config fetch returned status " + res.status + "."); return { status: "error" }; }
    const before = resolvedMap(S.snapshot), after = resolvedMap(res.body);
    S.snapshot = { snapshot: res.body.snapshot, values: res.body.values || [], bundles: res.body.bundles || [], fetched_at: new Date(now()).toISOString() };
    S.etag = res.etag || null;
    if (S.persist) store.set("snapshot", { snapshot: S.snapshot, etag: S.etag });
    const changed = Object.keys(Object.assign({}, before, after)).filter((k) => safeStringify(before[k]) !== safeStringify(after[k]));
    if (changed.length) notifyChange(changed, before, after);
    scheduleExpiry();
    return { status: "updated", changed };
  }
  function notifyChange(keys, before, after) {
    changeHandlers.slice().forEach((h) => {
      const mine = keys.filter((k) => !h.keys || h.keys.indexOf(k) >= 0);
      if (!mine.length) return;
      const changes = mine.map((k) => ({ key: k, previous: unscoped(before[k]), current: unscoped(after[k]), scoped: !!((after[k] || before[k] || []).some((e) => e.scope)) }));
      try { h.fn(changes); } catch (e) { warn("handler_error", String(e && e.message)); }
    });
  }
  function unscoped(list) { const e = (list || []).filter((x) => !x.scope)[0]; return e ? shapedValue(e) : undefined; }
  /* a copy of an entry's value; a value of a config with declared parameters ("shaped" by the server) gains image URLs */
  function shapedValue(e) { const v = clone(e.value); return e.shaped && v && typeof v === "object" ? addUrls(v, assetBase()) : v; }
  function scheduleExpiry() {
    if (S.expiryTimer) { clearT(S.expiryTimer); S.expiryTimer = null; }
    const t = now();
    const next = ((S.snapshot && S.snapshot.values) || []).map((v) => v.expires_at ? Date.parse(v.expires_at) : Infinity)
      .concat(((S.snapshot && S.snapshot.bundles) || []).map((b) => b.window && b.window.end ? Date.parse(b.window.end) : Infinity))
      .filter((x) => x > t).sort((a, b) => a - b)[0];
    if (next === undefined || next === Infinity) return;
    const wait = Math.max(30000, next - t);
    if (wait > MAX_TIMER_MS) { S.expiryTimer = setT(() => { S.expiryTimer = null; scheduleExpiry(); }, MAX_TIMER_MS); return; }   /* re-arm; no fetch yet */
    S.expiryTimer = setT(() => { S.expiryTimer = null; refreshConfig(); }, wait);
  }
  function isScoped(e) { return !!(e.scope && Object.keys(e.scope).length); }
  function scopeMatches(scope, ctx) {
    if (!scope || !Object.keys(scope).length) return true;
    if (!ctx) return false;
    return Object.keys(scope).every((axis) => {
      const spec = scope[axis], v = ctx[axis];
      if (v === undefined) return false;
      if (Array.isArray(spec) && spec.length === 2 && typeof spec[0] === "number") return v >= spec[0] && v <= spec[1];
      if (spec && typeof spec === "object" && Array.isArray(spec.in)) return spec.in.indexOf(v) >= 0;
      return spec === v;
    });
  }
  function sameShape(value, codedDefault) {
    if (codedDefault === null || codedDefault === undefined) return true;
    if (Array.isArray(codedDefault)) return Array.isArray(value);
    if (typeof codedDefault === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
    return typeof value === typeof codedDefault;
  }
  function get(key, codedDefault, scopeContext) {
    if (arguments.length < 2) throw new TypeError("Danboru.config.get(key, codedDefault): the coded default is required");
    if (!opts) return codedDefault;
    if (!S.covered.has(key)) {
      S.covered.add(key);
      const cd = safeStringify(codedDefault);
      enqueue("$config_coverage", { config_key: key, coded_default: cd !== undefined && cd.length <= 1024 ? codedDefault : null, coded_default_type: typeOf(codedDefault), registered: !!S.configs[key] }, {});
    }
    const entries = liveEntries(key);
    const entry = (scopeContext ? entries.filter((e) => isScoped(e) && scopeMatches(e.scope, scopeContext))[0] : null) || entries.filter((e) => !isScoped(e))[0];
    if (!entry) return codedDefault;
    if (!sameShape(entry.value, codedDefault)) { warnOnce("type_mismatch:" + key, "Config '" + key + "' has a value of type " + typeOf(entry.value) + " but the coded default is " + typeOf(codedDefault) + "; the coded default is used."); return codedDefault; }
    logExposure(key, entry);
    return shapedValue(entry);
  }
  /* explain(key, scopeContext?): the source trace the server sent for a key. No exposure event, no coverage event. */
  function explain(key, scopeContext) {
    const entries = liveEntries(key);
    const chosen = (scopeContext ? entries.filter((e) => isScoped(e) && scopeMatches(e.scope, scopeContext))[0] : null) || entries.filter((e) => !isScoped(e))[0] || null;
    const view = (e) => ({ value: clone(e.value), scope: e.scope || null, source: e.source ? clone(e.source) : null, bundleId: e.bundle_id || null, variantKey: e.variant_key || null, expiresAt: e.expires_at || null, trace: e.trace ? clone(e.trace) : null });
    return {
      key, snapshot: S.snapshot ? S.snapshot.snapshot : null, fetchedAt: S.snapshot ? S.snapshot.fetched_at : null,
      definition: S.configs[key] ? clone(S.configs[key]) : null,
      usedCodedDefault: !chosen, applied: chosen ? view(chosen) : null,
      candidates: entries.map((e) => Object.assign(view(e), { applied: e === chosen })),
    };
  }
  /* getKnobGroup(feature): the master switch and every knob of a feature, read with get() using the manifest default as the coded default */
  function getKnobGroup(feature) {
    const defs = Object.keys(S.configs).map((k) => S.configs[k]).filter((d) => d.feature === feature);
    if (!defs.length) return null;
    const master = defs.filter((d) => d.is_master)[0] || null;
    const knobs = {}; defs.forEach((d) => { knobs[d.key] = get(d.key, d.default === undefined ? null : d.default); });
    return { feature, label: (defs.filter((d) => d.feature_label)[0] || {}).feature_label || null, master: master ? master.key : null, enabled: master ? knobs[master.key] === true : true, knobs, keys: defs.map((d) => d.key) };
  }
  function logExposure(key, entry) {
    const src = entry.source || {};
    if (src.kind === "experiment") {
      const id = "x:" + src.id; if (S.exposed.has(id)) return; S.exposed.add(id);
      enqueue("$exposure", { experiment_key: src.id, variant_key: entry.variant_key || null, config_key: key }, {});
    } else if (src.kind === "override") {
      const id = "o:" + src.id; if (S.exposed.has(id)) return; S.exposed.add(id);
      enqueue("$override_exposure", { override_id: src.id, bundle_id: entry.bundle_id || null, config_key: key }, {});
    }
  }
  function getBundles() {
    const t = now(), values = (S.snapshot && S.snapshot.values) || [];
    return ((S.snapshot && S.snapshot.bundles) || []).filter((b) => !(b.window && b.window.end && Date.parse(b.window.end) <= t)).map((b) => ({
      bundleId: b.bundle_id, label: b.label === undefined ? null : b.label, phase: b.phase || null, window: clone(b.window || null),
      keys: values.filter((v) => v.bundle_id === b.bundle_id).map((v) => v.key).filter((k, i, a) => a.indexOf(k) === i),
    }));
  }
  function motdId(key) { const e = liveEntries(key).filter((x) => !x.scope)[0]; return key + "|" + (e && e.source ? e.source.id : "none"); }
  function capReached(id, cap) {
    if (!cap || !(cap.max_impressions > 0)) return false;
    const list = S.motd[id] || [], t = now();
    const win2 = { day: 864e5, week: 7 * 864e5 }[cap.per];
    const n = cap.per === "session" ? list.filter((x) => S.session && x.s === S.session.id).length : win2 ? list.filter((x) => t - x.t < win2).length : list.length;
    return n >= cap.max_impressions;
  }
  function getMotd(key) {
    const v = get(key, null);
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    if (capReached(motdId(key), v.frequency_cap)) return null;
    return v;
  }
  function markMotdShown(key) {
    const id = motdId(key);
    (S.motd[id] = S.motd[id] || []).push({ t: now(), s: S.session ? S.session.id : null });
    if (S.motd[id].length > 1000) S.motd[id] = S.motd[id].slice(-1000);
    if (S.persist) store.set("motd", S.motd);
  }
  /* ------------------------------------------------------------ Locations: the game draws, the SDK picks, caps and counts */
  const CONTEXT_KEY = /^[a-z][a-z0-9_]{0,63}$/;
  function cleanContext(ctx) {
    const out = {};
    Object.keys(ctx || {}).forEach((k) => {
      const v = ctx[k];
      if (!CONTEXT_KEY.test(k)) { warnOnce("context_key:" + k, "Location context key '" + k + "' is not snake_case and is not sent."); return; }
      if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && isFinite(v))) out[k] = v;
      else warnOnce("context_value:" + k, "Location context '" + k + "' must be text, a number or true/false; it is not sent.");
    });
    return out;
  }
  /* the server sends every eligible item by priority plus max_items; capped items are dropped first, so the next one takes the slot */
  function itemsOf(entry) {
    const list = entry && Array.isArray(entry.value) ? entry.value.filter((x) => x && typeof x === "object" && typeof x.item_id === "string") : [];
    return { list, max: entry && Number.isInteger(entry.max_items) && entry.max_items > 0 ? entry.max_items : list.length };
  }
  /* a Location entry's expires_at is its earliest item end (it schedules the refresh); each item carries its own, so one item ending hides only that item */
  function snapshotItems(key) { return itemsOf(((S.snapshot && S.snapshot.values) || []).filter((v) => v.key === key && !v.scope)[0]); }
  function capId(key, itemId) { return "loc:" + key + "|" + itemId; }
  function uncapped(key, items) {
    const t = now();
    return items.list.filter((it) => !(it.expires_at && Date.parse(it.expires_at) <= t) && !capReached(capId(key, it.item_id), it.frequency_cap)).slice(0, items.max);
  }
  /* image fields arrive as {asset_id, path, width, height}; the SDK adds the URL the game loads them from */
  function assetBase() {
    if (typeof opts.assetBaseUrl === "string" && opts.assetBaseUrl) return opts.assetBaseUrl.replace(/\/+$/, "");
    const ep = opts.endpoint || (transport && transport.endpoint);
    return ep ? String(ep).replace(/\/+$/, "") + "/storage/v1/object/public/overlay-assets" : null;
  }
  /* every image value ({asset_id, path, ...}) at any depth of a value gains its url (image parameters, list entries included) */
  function addUrls(v, base) {
    if (Array.isArray(v)) { v.forEach((x) => addUrls(x, base)); return v; }
    if (!v || typeof v !== "object") return v;
    if ((typeof v.asset_id === "string" || typeof v.sha256 === "string") && typeof v.path === "string") {   /* a library image or a resource image */ v.url = base ? base + "/" + v.path.split("/").map(encodeURIComponent).join("/") : null; return v; }
    Object.keys(v).forEach((k) => addUrls(v[k], base));
    return v;
  }
  function withUrls(items) { const base = assetBase(); items.forEach((it) => addUrls(it && it.fields, base)); return items; }
  /* getLocation(key, context?): the items to show at a Location, best first. With context, a resolve call that carries it; otherwise the snapshot. */
  async function getLocation(key, context) {
    if (!opts) return [];
    touch();   /* per-session caps are judged against the current session */
    const ctx = cleanContext(context);
    if (!Object.keys(ctx).length || !transport) return withUrls(clone(uncapped(key, snapshotItems(key))));
    /* the answer is per player: the cache key names who asked, and reset() clears it */
    const ck = (S.playerId || "") + "|" + S.anonId + "|" + key + "|" + safeStringify(Object.keys(ctx).sort().map((k) => [k, ctx[k]]));
    let items;
    try {
      const res = await transport.request("config", { environment: opts.environment, body: { environment: opts.environment, sdk_version: SDK_VERSION, identity: Object.assign(identity(), { context: ctx }) } });
      if (res.status >= 200 && res.status < 300 && res.body) {
        const v = (res.body.values || []).filter((x) => x.key === key && !x.scope)[0];
        items = itemsOf(v);
        delete S.locations[ck]; S.locations[ck] = items;
        const ks = Object.keys(S.locations); if (ks.length > 50) delete S.locations[ks[0]];   /* the 50 most recent contexts */
      }
    } catch (e) { /* offline: the last answer for this context, else the snapshot */ }
    if (!items) items = S.locations[ck] || snapshotItems(key);
    return withUrls(clone(uncapped(key, items)));
  }
  function itemRef(item) { return { item_id: typeof item === "string" ? item : item && item.item_id }; }
  function overlayEvent(eventKey, key, item, extra) {
    if (!opts) { warn("not_initialized", eventKey + " needs init() first; nothing was recorded."); return null; }
    const r = itemRef(item);
    if (typeof key !== "string" || !key || typeof r.item_id !== "string" || !r.item_id) { warn("overlay_event_invalid", eventKey + " needs a location key and an item (or its item_id)."); return null; }
    touch();
    return enqueue(eventKey, Object.assign({ location_key: key, item_id: r.item_id }, extra || {}), {});
  }
  /* markOverlayShown(key, item): one impression for the device cap, and $overlay_impression */
  function markOverlayShown(key, item) {
    if (!opts) { warn("not_initialized", "markOverlayShown needs init() first; nothing was recorded."); return null; }
    touch();   /* a session that timed out ends first, so the impression counts in the session the player sees */
    const r = itemRef(item);
    if (typeof key === "string" && key && typeof r.item_id === "string" && r.item_id) {
      const id = capId(key, r.item_id);
      (S.motd[id] = S.motd[id] || []).push({ t: now(), s: S.session ? S.session.id : null });
      if (S.motd[id].length > 1000) S.motd[id] = S.motd[id].slice(-1000);
      if (S.persist) store.set("motd", S.motd);
    }
    return overlayEvent("$overlay_impression", key, item);
  }
  function trackOverlayClick(key, item, action) {
    const a = action && typeof action === "object" ? action : null;
    return overlayEvent("$overlay_click", key, item, a ? { action_type: a.type || null, action_key: a.key || null, target_item_id: a.item_id || null } : {});
  }
  function trackOverlayDismiss(key, item) { return overlayEvent("$overlay_dismiss", key, item); }

  async function getPlacement(placementKey, po) {
    if (!opts || !transport) return null;
    const cached = S.placements[placementKey];
    let res;
    try { res = await transport.request("placement", { environment: opts.environment, placementKey, etag: cached && cached.etag, body: { environment: opts.environment, locale: (po && po.locale) || (identity().locale || null), identity: identity() } }); }
    catch (e) { return cached ? clone(cached.body) : null; }
    if (res.status === 304 && cached) return clone(cached.body);
    if (res.status === 404) return null;
    if (res.status >= 200 && res.status < 300) { S.placements[placementKey] = { etag: res.etag, body: res.body }; return clone(res.body); }
    return cached ? clone(cached.body) : null;
  }

  /* ------------------------------------------------------------ Shops: the game owns the screen, the studio fills its placements with offers */
  /* getShop(shopKey): { shop_key, shop_version, etag, placements: { <key>: { offers: [{ offer_id, layout, fields }] } } } of a shop the game declared
     ($shop), or null when nothing is published or the shop is not in this build. Every placement of this build is there, best offer first and at
     most max_offers; an empty list means the game draws what it shows without an offer.
     The answer is per player: an offer that follows a Live Ops event is in it only while the event reaches this player.
     It is kept per player and shop key (reset() clears it); offline or on a server error, the last answer of this session for this player is returned.
     A 304 reuses the kept answer where the route supports If-None-Match; resolve_shop through postgrestRoutes answers in full each time. */
  async function getShop(shopKey) {
    if (!opts) { warn("not_initialized", "getShop needs init() first."); return null; }
    if (typeof shopKey !== "string" || !TARGET_KEY.test(shopKey)) { warn("bad_shop_key", "getShop needs the key of a shop the game declared with schema '$shop'."); return null; }
    const ck = (S.playerId || "") + "|" + S.anonId + "|" + shopKey;
    const cached = S.shops[ck];
    const out = (sh) => (sh ? addUrls(clone(sh), assetBase()) : null);
    if (!transport) return out(cached && cached.body);
    let res;
    try { res = await transport.request("shop", { environment: opts.environment, shopKey, etag: cached && cached.etag, body: { environment: opts.environment, sdk_version: SDK_VERSION, identity: identity() } }); }
    catch (e) { return out(cached && cached.body); }
    if (res.status === 304 && cached) return out(cached.body);
    if (res.status >= 200 && res.status < 300) {
      const body = res.body && typeof res.body === "object" && !Array.isArray(res.body) ? res.body : null;
      delete S.shops[ck]; S.shops[ck] = { etag: res.etag || (body && body.etag) || null, body };
      const ks = Object.keys(S.shops); if (ks.length > 20) delete S.shops[ks[0]];   /* the 20 most recent */
      return out(body);
    }
    if (res.status === 404) { delete S.shops[ck]; return null; }
    warnOnce("shop_status:" + res.status, "getShop('" + shopKey + "') was answered with status " + res.status + "; the last answer is used.");
    return out(cached && cached.body);
  }

  /* the products of an offer, wherever its layout puts them (list entries included) */
  function skusOf(v, out) {
    if (Array.isArray(v)) v.forEach((x) => skusOf(x, out));
    else if (v && typeof v === "object") { if (typeof v.sku === "string" && typeof v.purchase === "string") out.add(v.sku); else Object.keys(v).forEach((k) => skusOf(v[k], out)); }
    return out;
  }
  /* sku is sent when it is certain: the one the game names, else the offer's product when it has exactly one */
  function offerEvent(eventKey, placementKey, offer, sku) {
    if (!opts) { warn("not_initialized", eventKey + " needs init() first; nothing was recorded."); return null; }
    if (typeof placementKey !== "string" || !placementKey || !offer || typeof offer.offer_id !== "string" || !offer.offer_id) { warn("offer_event_invalid", eventKey + " needs a placement key and an offer from getShop()."); return null; }
    touch();
    const all = Array.from(skusOf(offer.fields, new Set()));
    const one = typeof sku === "string" && sku ? sku : all.length === 1 ? all[0] : null;
    return enqueue(eventKey, Object.assign({ placement_key: placementKey, offer_id: offer.offer_id }, one ? { sku: one } : {}), {});
  }
  const markOfferShown = (placementKey, offer) => offerEvent("$offer_impression", placementKey, offer);
  const trackOfferClick = (placementKey, offer, sku) => offerEvent("$offer_click", placementKey, offer, sku);
  const trackOfferDismiss = (placementKey, offer) => offerEvent("$offer_dismiss", placementKey, offer);

  /* ------------------------------------------------------------ store availability */
  const STORES = ["steam", "app_store", "google_play", "epic", "stripe"];
  /* reportStoreProducts(store, found, missing): after loading products from its store, the game says which ids the store returned and which
     it did not. A product becomes available on a store once 3 different devices agree; only then do shops offer it to that store's players. */
  async function reportStoreProducts(store, found, missing) {
    if (!opts || !transport) { warn("not_initialized", "reportStoreProducts needs init() first."); return { ok: false }; }
    const ids = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === "string" && x) : []);
    const f = ids(found), m = ids(missing);
    if (STORES.indexOf(store) < 0) { warn("bad_store", "reportStoreProducts: store is one of " + STORES.join(", ")); return { ok: false }; }
    if (f.length + m.length > 500) { warn("too_many_ids", "reportStoreProducts: up to 500 ids at a time"); return { ok: false }; }
    try {
      const r = await transport.request("store_report", { environment: opts.environment, body: { store, found: f, missing: m, anonymous_id: S.anonId } });
      return { ok: r.status >= 200 && r.status < 300, recorded: r.body && r.body.recorded };
    } catch (e) { return { ok: false }; }
  }

  /* ------------------------------------------------------------ Danboru network
     Read-only for the game client: nothing here unlocks anything. Rule achievements unlock from the events the SDK already sends;
     server achievements are reported by the studio's game server with its API key. These calls need the signed-in player's token
     (fetchTransport accessToken). Each answers null when the call failed, so the game can tell "none" from "unknown". */
  async function networkCall(op, body, what) {
    if (!opts || !transport) { warn("not_initialized", what + " needs init() first."); return null; }
    let r; try { r = await transport.request(op, { environment: opts.environment, body }); } catch (e) { warnOnce(op + ":network", what + " could not reach the server."); return null; }
    if (r.status >= 200 && r.status < 300) return r.body;
    warnOnce(op + ":" + r.status, what + " was answered with status " + r.status + ((r.body && r.body.message) ? ": " + r.body.message : ""));
    return null;
  }
  /* setLogin(userId | null): the signed-in player's login id (the auth user id), set at sign-in and cleared at sign-out. Each event carries the
     login it happened under; the server credits it to that login only when the token it is sent with is the same login, so play queued
     before another player signs in on this device never counts for them. */
  function setLogin(userId) {
    if (userId !== null && (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId))) { warn("bad_login", "setLogin needs the signed-in user's id (a UUID) or null."); return; }
    S.login = userId;
  }
  /* each image ({sha256, path, ...}) gains the url the game loads it from, as resource and library images do */
  const achievementsList = () => networkCall("achievements_list", {}, "achievements.list()").then((r) => (r ? addUrls(r, assetBase()) : r));
  const rewardsPending = () => networkCall("rewards_pending", {}, "rewards.pending()").then((r) => (r ? addUrls(r, assetBase()) : r));
  /* rewards.claim(grantId): call it after the game has granted the reward its own way; a second claim of the same reward is refused */
  async function rewardsClaim(grantId) {
    if (typeof grantId !== "string" || !grantId) { warn("bad_grant_id", "rewards.claim needs the grant_id from rewards.pending()."); return { ok: false }; }
    if (!opts || !transport) { warn("not_initialized", "rewards.claim needs init() first."); return { ok: false }; }
    let r; try { r = await transport.request("rewards_claim", { environment: opts.environment, body: { grant_id: grantId } }); } catch (e) { return { ok: false, error: "network" }; }
    if (r.status >= 200 && r.status < 300) return { ok: true };
    return { ok: false, error: (r.body && r.body.message) || ("HTTP " + r.status) };
  }

  /* ------------------------------------------------------------ player moderation
     The studio's decisions on the signed-in player in this game. `$access` is enforced by the server at sign-in; the game enforces any
     restriction type it declared and shows the notice text, which the server composes. All need the player's token (fetchTransport accessToken). */
  const moderationStatus = () => networkCall("moderation_status", {}, "moderation.status()");
  async function moderationSend(op, body, what) {
    if (!opts || !transport) { warn("not_initialized", what + " needs init() first."); return { ok: false, error: "not_initialized" }; }
    let r; try { r = await transport.request(op, { environment: opts.environment, body }); } catch (e) { return { ok: false, error: "network" }; }
    if (r.status >= 200 && r.status < 300) return Object.assign({ ok: true }, r.body && typeof r.body === "object" ? r.body : {});
    return { ok: false, error: (r.body && r.body.message) || ("HTTP " + r.status) };
  }
  function moderationAck(actionId) {
    if (typeof actionId !== "string" || !actionId) { warn("bad_action_id", "moderation.acknowledgeWarning needs the action_id of a warning from moderation.status()."); return Promise.resolve({ ok: false }); }
    return moderationSend("moderation_ack", { action_id: actionId }, "moderation.acknowledgeWarning");
  }
  function moderationReport(playerId, reason, note, context) {
    if (typeof playerId !== "string" || !playerId || typeof reason !== "string" || !reason) { warn("bad_report", "moderation.report needs the reported player's id and a reason key."); return Promise.resolve({ ok: false }); }
    if (context !== undefined && context !== null && (typeof context !== "object" || Array.isArray(context))) { warn("bad_report", "moderation.report context must be an object."); return Promise.resolve({ ok: false }); }
    return moderationSend("moderation_report", { player_id: playerId, reason, note: note ?? null, context: context ?? null }, "moderation.report");
  }
  function moderationAppeal(actionId, statement) {
    if (typeof actionId !== "string" || !actionId || typeof statement !== "string" || !statement.trim()) { warn("bad_appeal", "moderation.appeal needs the action_id and the player's statement."); return Promise.resolve({ ok: false }); }
    return moderationSend("moderation_appeal", { action_id: actionId, statement }, "moderation.appeal");
  }

  /* ------------------------------------------------------------ role helpers */
  function trackCrash(error, co) {
    co = co || {};
    if (!opts) return null;
    const kind = co.kind || "non_fatal";
    if (ERROR_KINDS.indexOf(kind) < 0) { warn("bad_error_kind", "Error kind must be one of " + ERROR_KINDS.join(", ")); return null; }
    const name = error && error.name ? String(error.name) : (error instanceof Error ? "Error" : typeof error === "string" ? "Error" : typeOf(error));
    const message = error && error.message !== undefined ? String(error.message) : typeof error === "string" ? error : safeStringify(error) || String(error);
    const stack = String((error && error.stack) || (name + ": " + message)).slice(0, MAX_STACK_CHARS);
    const fp = name + "|" + stack.split("\n").slice(0, 3).join("|");
    if (S.crashSeen.has(fp) || S.crashCount >= MAX_CRASHES_PER_SESSION) return null;
    S.crashSeen.add(fp); S.crashCount++;
    const props = { $error_kind: kind, $exception_type: name, $stack_trace: stack, $is_fatal: co.fatal === undefined ? kind !== "non_fatal" : !!co.fatal };
    if (co.severity !== undefined) props.$error_severity = co.severity;
    return track("$crash", Object.assign(props, co.properties || {}));
  }
  function trackProgress(progressId, status, po, extra) {
    if (PROGRESS_STATUSES.indexOf(status) < 0) { warn("bad_progress_status", "Progress status must be one of " + PROGRESS_STATUSES.join(", ")); return null; }
    if (typeof progressId !== "string" || !progressId) { warn("bad_progress_id", "trackProgress() needs a progress id"); return null; }
    if (!S.progress[progressId]) warnOnce("unregistered_progress:" + progressId, "Progress id '" + progressId + "' is not in progressDefinitions; it will register as observed.");
    po = po || {};
    const props = { $progress_id: progressId, $progress_status: status };
    if (po.value !== undefined) props.$progress_value = Number(po.value);
    if (po.attempt !== undefined) props.$progress_attempt = Math.round(Number(po.attempt));
    if (po.duration !== undefined) props.$progress_duration = Number(po.duration);
    return track("$progress", Object.assign(props, extra || {}));
  }
  function trackPurchase(p) {
    p = p || {};
    const problems = [];
    if (typeof p.amount !== "number" || !isFinite(p.amount) || p.amount < 0) problems.push("amount must be a number of at least 0");
    if (typeof p.currency !== "string" || !/^[A-Z]{3}$/.test(p.currency)) problems.push("currency must be an ISO 4217 code");
    if (typeof p.transactionId !== "string" || !p.transactionId) problems.push("transactionId is required (dedupe key)");
    if (typeof p.productId !== "string" || !p.productId) problems.push("productId is required (a registered product)");
    if (problems.length) { problems.forEach((x) => warn("bad_purchase", x)); return { ok: false, problems }; }
    if (S.purchases.has(p.transactionId)) return { ok: true, duplicate: true, eventId: null };
    const props = { $amount: p.amount, $currency: p.currency, $transaction_id: p.transactionId, $product_id: p.productId };
    [["store", "$store"], ["quantity", "$quantity"], ["isSandbox", "$is_sandbox"], ["offerId", "$offer_id"], ["placementId", "$placement_id"]].forEach(([a, b]) => { if (p[a] !== undefined) props[b] = p[a]; });
    const eventId = track("$purchase", Object.assign(props, p.properties || {}));
    if (eventId) { S.purchases.add(p.transactionId); if (S.persist) store.set("purchases", Array.from(S.purchases).slice(-200)); }
    return { ok: !!eventId, duplicate: false, eventId, problems: eventId ? undefined : ["the event was not queued (consent or size); see onError"] };
  }

  /* ------------------------------------------------------------ identity */
  function identify(playerId, userProperties) {
    if (!opts) return;
    if (typeof playerId !== "string" || !playerId) { warn("bad_player_id", "identify() needs a player id"); return; }
    const previous = S.playerId;
    if (playerId !== previous) {
      S.playerId = playerId; S.etag = null; if (S.persist) store.set("player", playerId);
      track("$identify", previous ? { previous_player_id: previous } : {});
      const info = { playerId, previousPlayerId: previous, anonymousId: S.anonId, anonymousIdConsented: S.anonConsented };
      linkHandlers.slice().forEach((fn) => { try { fn(info); } catch (e) { warn("handler_error", String(e && e.message)); } });
    }
    if (userProperties) setUserProperties(userProperties);
    if (playerId !== previous) refreshConfig();
  }
  function setUserProperties(props) {
    if (!props || typeof props !== "object" || Array.isArray(props)) { warn("bad_properties", "setUserProperties() needs an object"); return; }
    Object.assign(S.userProps, JSON.parse(safeStringify(props)));
    track("$user_properties_set", props);
  }
  function reset() {
    if (!opts) return;
    flush({ keepalive: true });
    endSession();
    S.playerId = null; S.login = null; S.userProps = {};
    S.anonId = uuid(); S.anonConsented = S.persist;
    if (S.persist) { store.remove("player"); store.set("anon", S.anonId); }
    S.snapshot = null; S.etag = null; S.placements = {}; S.locations = {}; S.shops = {}; S.configSeq++; if (S.persist) store.remove("snapshot");
    startSession();
  }

  /* ------------------------------------------------------------ browser hooks */
  function on(target, type, fn) { if (target && typeof target.addEventListener === "function") { target.addEventListener(type, fn); listeners.push([target, type, fn]); } }
  let inHandler = false;
  function installHooks() {
    if (!win) return;
    if (opts.captureErrors) {
      on(win, "error", (e) => { if (inHandler) return; inHandler = true; try { if (e && (e.error || e.message)) trackCrash(e.error || { name: "Error", message: String(e.message), stack: e.filename ? e.message + "\n    at " + e.filename + ":" + e.lineno + ":" + e.colno : undefined }, { kind: opts.crashKind, fatal: false }); } finally { inHandler = false; } });
      on(win, "unhandledrejection", (e) => { if (inHandler) return; inHandler = true; try { const r = e && e.reason; trackCrash(r instanceof Error || (r && r.name) ? r : { name: "UnhandledRejection", message: typeof r === "string" ? r : safeStringify(r) || String(r) }, { kind: opts.crashKind, fatal: false }); } finally { inHandler = false; } });
    }
    const doc = win.document;
    on(doc, "visibilitychange", () => {
      if (!doc) return;
      if (doc.visibilityState === "hidden") { S.hiddenAt = now(); if (S.session) S.session.last = S.hiddenAt; saveAll(); flush({ keepalive: true }); }
      else if (doc.visibilityState === "visible") {
        const away = S.hiddenAt === null ? 0 : now() - S.hiddenAt; S.hiddenAt = null;
        if (away > opts.sessionTimeoutSeconds * 1000) { endSession(); startSession(); } else if (S.session) S.session.last = now();
      }
    });
    on(win, "pagehide", () => { if (S.persist) saveAll(); else endSession(); flush({ keepalive: true }); });
    on(win, "online", () => { S.backoffStep = 0; flush(); });
  }

  /* ------------------------------------------------------------ environment */
  /* The environment belongs to the key. The first server response that names it is kept and exposed read-only; a 409
     environment_mismatch means the asserted environment is not the key's, and nothing was written. */
  function watchEnvironment(t) {
    return Object.assign(Object.create(t), {
      async request(op, params) {
        const res = await t.request(op, params);
        const b = res && res.body;
        if (res && res.status === 409 && b && (b.error === "environment_mismatch" || b.message === "environment_mismatch" || b.code === "environment_mismatch")) {
          S.environmentMismatch = true;
          let d = b.details; if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = null; } }
          const exp = (d && d.expected) || b.expected, act = (d && d.actual) || b.actual || (opts && opts.environment);
          warnOnce("environment_mismatch", "The key belongs to the '" + exp + "' environment but init() asserted '" + act + "'. Nothing was sent. Use the key of the environment you mean, or drop the environment option.");
        } else if (b && typeof b.environment === "string" && !S.environment) {
          S.environment = b.environment;
          if (b.environment !== "production") warn("environment", "Running in the '" + b.environment + "' environment (key " + (opts && opts.apiKey ? opts.apiKey.slice(0, 8) : "?") + ").");
        }
        return res;
      },
    });
  }

  /* ------------------------------------------------------------ init */
  function init(o) {
    if (readyPromise) { warn("double_init", "init() was already called; the second call is ignored."); return readyPromise; }
    if (!o || typeof o.apiKey !== "string" || !o.apiKey) throw new TypeError("init() needs an apiKey");
    /* `environment` is an optional assertion: the server derives the environment from the key and answers 409 environment_mismatch when it differs */
    if (o.environment !== undefined && o.environment !== "development" && o.environment !== "staging" && o.environment !== "production") throw new TypeError("environment, when given, must be 'development', 'staging' or 'production'");
    if (!o.transport && !o.endpoint) throw new TypeError("init() needs an endpoint, or a transport (fetchTransport or mockTransport)");
    opts = Object.assign({}, DEFAULTS, o, { consent: Object.assign({ purposes: [], honorGpc: true }, o.consent || {}) });
    transport = watchEnvironment(o.transport || fetchTransport({ endpoint: o.endpoint, apiKey: o.apiKey, clientInfo: "danboru-web/" + SDK_VERSION }));
    prefix = "gjsdk:" + fnv(o.apiKey) + ":" + (o.environment || "key") + ":";
    try { S.gpc = !!(opts.consent.honorGpc && win && win.navigator && win.navigator.globalPrivacyControl === true); } catch (e) { S.gpc = false; }
    addPurposes(opts.consent.purposes, "init");
    if (S.manifest && S.manifest.purposes) addPurposes(S.manifest.purposes, "sdk");
    initialConsent();
    S.pendingConsent = store.getPendingConsent();
    S.anonId = uuid();
    applyStorageMode();
    /* resume a stored session that is still inside the timeout, else close it */
    const stored = S.persist ? store.get("session") : null;
    if (stored && now() - stored.last <= opts.sessionTimeoutSeconds * 1000) { S.session = stored; S.session.last = now(); S.lastRefresh = refreshConfig(); }
    else { if (stored) { S.session = stored; endSession(); } startSession(); }
    installHooks();
    if (S.queue.length) scheduleFlush();   /* events left from an earlier visit */
    preInit.splice(0).forEach(([k, p, oo, at]) => { track(k, p, Object.assign({}, oo || {}, { at })); });
    if (opts.configRefreshSeconds > 0) { const loop = () => { S.refreshTimer = setT(() => { refreshConfig(); loop(); }, Math.min(MAX_TIMER_MS, opts.configRefreshSeconds * 1000)); }; loop(); }
    readyPromise = Promise.all([sendRegister(), S.lastRefresh]).then(() => api, () => api);
    return readyPromise;
  }
  function destroy() {
    listeners.splice(0).forEach(([t, ty, fn]) => { try { t.removeEventListener(ty, fn); } catch (e) { /* ignore */ } });
    [S.flushTimer, S.retryTimer, S.expiryTimer, S.refreshTimer].forEach((t) => { if (t) clearT(t); });
    S.flushTimer = S.retryTimer = S.expiryTimer = S.refreshTimer = null;
  }

  const api = {
    version: SDK_VERSION,
    init, register, track, flush, identify, setUserProperties, reset, destroy,
    trackCrash, trackProgress, trackPurchase,
    getAnonymousId: () => S.anonId,
    /** the environment the key belongs to, once a server response has named it (read-only); undefined before that */
    getEnvironment: () => S.environment,
    getPlayerId: () => S.playerId,
    onAccountLink(fn) { linkHandlers.push(fn); return () => remove(linkHandlers, fn); },
    config: {
      get,
      refresh: () => refreshConfig(),
      onConfigChange(keys, fn) { return api.onConfigChange(keys, fn); },
      explain,
      getKnobGroup,
      definitions: () => clone(Object.keys(S.configs).map((k) => S.configs[k])),
      snapshotVersion: () => (S.snapshot ? S.snapshot.snapshot : null),
    },
    get, getKnobGroup, explain,
    onConfigChange(keys, fn) { const h = { keys: keys === null || keys === undefined || keys === "*" ? null : [].concat(keys), fn }; changeHandlers.push(h); return () => remove(changeHandlers, h); },
    getBundles, getMotd, markMotdShown, getPlacement, getLocation, getShop, markOfferShown, trackOfferClick, trackOfferDismiss, reportStoreProducts, markOverlayShown, trackOverlayClick, trackOverlayDismiss,
    setLogin,
    achievements: { list: achievementsList },
    rewards: { pending: rewardsPending, claim: rewardsClaim },
    moderation: { status: moderationStatus, acknowledgeWarning: moderationAck, report: moderationReport, appeal: moderationAppeal },
    consent: {
      purposes: () => [{ purpose_id: SYSTEM_PURPOSE, lawful_basis: "contract", exemption_class: "strictly_necessary", origin: "system" }].concat(Object.keys(S.purposes).map((id) => clone(S.purposes[id]))),
      get: (id) => (id === SYSTEM_PURPOSE ? "granted" : S.consent[id] || "unset"),
      all: allConsent,
      set: setConsent,
      grant: (ids, meta) => setConsent(bulk(ids, "granted"), meta),
      deny: (ids, meta) => setConsent(bulk(ids, "denied"), meta),
      withdraw: (ids, meta) => setConsent(bulk(ids, "withdrawn"), meta),
      object: (ids, meta) => setConsent(bulk(ids, "objected"), meta),
      gpc: () => S.gpc,
      /* true while a consent-based purpose still waits for the player's choice: show the banner */
      needsPrompt: () => Object.keys(S.purposes).some((id) => { const p = S.purposes[id]; return p.lawful_basis === "consent" && p.exemption_class === "none" && (S.consent[id] || "unset") === "unset"; }),
      storagePersistent: () => S.persist,
      onChange(fn) { consentHandlers.push(fn); return () => remove(consentHandlers, fn); },
    },
    stats: () => ({ queued: S.queue.length, sendable: S.queue.filter((e) => purposeDecision(e.purpose_id) === "send").length, held: S.queue.filter((e) => purposeDecision(e.purpose_id) === "hold").length, sent: S.sent, dropped: clone(S.dropped), session: S.session ? { id: S.session.id, index: S.session.index, startedAt: new Date(S.session.start).toISOString() } : null, persistent: S.persist, snapshot: S.snapshot ? S.snapshot.snapshot : null }),
  };
  return api;
}

/* ------------------------------------------------------------ utilities */
function remove(list, item) { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); }
function typeOf(v) { return v === null ? "null" : Array.isArray(v) ? "array" : typeof v; }
function defaultUuid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}
/* the default instance for pages: import Danboru from ".../danboru.js" */
const Danboru = createDanboru();
export default Danboru;
