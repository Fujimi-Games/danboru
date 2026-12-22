/* Danboru web SDK transports.
 * A transport has one method: request(op, params) -> Promise<{ status, etag?, body? }>.
 * Operations: "register", "events", "config", "placement", "consent", "shop".
 * It resolves for any HTTP status and rejects only when the network is unreachable.
 * No game vocabulary lives here. The wire format is a proposal: no backend implements it yet.
 */

/* Default routes for the future Metaru API (proposal, [GJ]). Each returns { method, path, body?, headers? }. */
const DEFAULT_ROUTES = {
  register: (p) => ({ method: "POST", path: "/v1/register", body: p.body }),
  events: (p) => ({ method: "POST", path: "/v1/events", body: p.body, keepalive: !!p.keepalive }),
  config: (p) => ({ method: "POST", path: "/v1/config/resolve", body: p.body, headers: p.etag ? { "If-None-Match": p.etag } : {} }),
  placement: (p) => ({ method: "POST", path: "/v1/placements/" + encodeURIComponent(p.placementKey) + "/resolve", body: p.body, headers: p.etag ? { "If-None-Match": p.etag } : {} }),
  consent: (p) => ({ method: "POST", path: "/v1/consent", body: p.body, keepalive: !!p.keepalive }),
  shop: (p) => ({ method: "POST", path: "/v1/shops/" + encodeURIComponent(p.shopKey) + "/resolve", body: p.body, headers: p.etag ? { "If-None-Match": p.etag } : {} }),
  store_report: (p) => ({ method: "POST", path: "/v1/store-reports", body: p.body }),
};

/**
 * postgrestRoutes({ appKey }) -> routes for fetchTransport that call the Metaru backend as it exists today (PostgREST functions):
 * events go to ingest_events, config fetches to resolve_config, shops to resolve_shop and consent records to record_consent. Other operations keep the default routes, which are still a proposal. The public API key of the
 * backend goes in fetchTransport's `headers` ({ apikey, Authorization }); the app key names the app and its environment.
 */
export function postgrestRoutes(o) {
  if (!o || !o.appKey) throw new TypeError("postgrestRoutes needs an appKey");
  const playerIdentity = (i) => { const out = {}; for (const k of ["platform", "app_version", "locale", "anonymous_id", "player_id", "country", "store"]) if (i && i[k] !== undefined && i[k] !== null) out[k] = i[k]; return out; };
  return {
    /* a shop is answered per player since Live Ops hooks: the identity goes in the body of a POST, never in a URL */
    /* which product ids the player's store returned (counts once 3 devices agree) */
    store_report: (p) => ({ method: "POST", path: "/rest/v1/rpc/report_store_products", body: { p_app_key: o.appKey, p_store: p.body.store, p_found: p.body.found, p_missing: p.body.missing, p_device: p.body.anonymous_id } }),
    shop: (p) => ({ method: "POST", path: "/rest/v1/rpc/resolve_shop", body: { p_app_key: o.appKey, p_shop_key: p.shopKey, p_identity: playerIdentity(p.body && p.body.identity) } }),
    config: (p) => {
      const i = (p.body && p.body.identity) || {};
      const identity = playerIdentity(i);
      if (i.context && typeof i.context === "object") identity.context = i.context;   /* Location context: targeting reads context.<key> */
      return { method: "POST", path: "/rest/v1/rpc/resolve_config", body: { p_app_key: o.appKey, p_identity: identity } };
    },
    consent: (p) => {
      const recs = ((p.body && p.body.records) || []).filter((r) => r.anonymous_id && ["granted", "denied", "withdrawn", "objected"].includes(r.state));
      const states = {}; for (const r of recs) states[r.purpose_id] = r.state;
      return { method: "POST", path: "/rest/v1/rpc/record_consent", keepalive: !!p.keepalive,
        body: { p_app_key: o.appKey, p_actor_id: recs.length ? recs[recs.length - 1].anonymous_id : "", p_states: states, p_notice_version: (recs[recs.length - 1] || {}).notice_version || null } };
    },
    /* Danboru network: read-only for the game client; a signed-in player's token is needed (fetchTransport accessToken) */
    achievements_list: () => ({ method: "POST", path: "/rest/v1/rpc/network_achievements_list", body: { p_app_key: o.appKey } }),
    rewards_pending: () => ({ method: "POST", path: "/rest/v1/rpc/network_rewards_pending", body: { p_app_key: o.appKey } }),
    rewards_claim: (p) => ({ method: "POST", path: "/rest/v1/rpc/network_rewards_claim", body: { p_app_key: o.appKey, p_grant_id: p.body.grant_id } }),
    /* player moderation: the signed-in player's restrictions and warnings in this game, reports and appeals */
    moderation_status: () => ({ method: "POST", path: "/rest/v1/rpc/get_my_moderation", body: { p_app_key: o.appKey } }),
    moderation_ack: (p) => ({ method: "POST", path: "/rest/v1/rpc/acknowledge_moderation_warning", body: { p_action: p.body.action_id } }),
    moderation_report: (p) => ({ method: "POST", path: "/rest/v1/rpc/report_player", body: { p_app_key: o.appKey, p_player: p.body.player_id, p_reason: p.body.reason, p_note: p.body.note ?? null, p_context: p.body.context ?? null } }),
    moderation_appeal: (p) => ({ method: "POST", path: "/rest/v1/rpc/appeal_moderation", body: { p_action: p.body.action_id, p_statement: p.body.statement } }),
    events: (p) => ({
      method: "POST", path: "/rest/v1/rpc/ingest_events", keepalive: !!p.keepalive,
      body: { p_app_key: o.appKey, p_batch: { sdk: p.body.sdk, sent_at: p.body.sent_at, events: (p.body.events || []).map((e) => {
        const props = Object.assign({}, e.properties); const sid = props.$session_id; delete props.$session_id;
        return { event_id: e.event_id, key: e.event_key, at: e.ts, actor_id: e.anonymous_id || undefined, session_id: sid, purpose_id: e.purpose_id || undefined, login_id: e.login_id || undefined, props };
      }) } },
    }),
  };
}

/**
 * fetchTransport({ endpoint, apiKey, fetch?, routes?, headers?, accessToken? })
 * `routes` overrides the request built for one operation, for example to call an existing RPC.
 * `accessToken()` returns the signed-in player's session token (or null; may return a promise). When it returns one, it is sent as the
 * Authorization bearer instead of the public key on events and the network calls only (TOKEN_OPS), so the backend credits events,
 * achievements and rewards to that login. Config, shops and placements always use the public key. If the server refuses
 * the token on events (an expired session), they are sent again with the public key: kept, but not credited.
 */
const TOKEN_OPS = ["events", "achievements_list", "rewards_pending", "rewards_claim", "moderation_status", "moderation_ack", "moderation_report", "moderation_appeal"];
export function fetchTransport(opts) {
  if (!opts || !opts.endpoint) throw new TypeError("fetchTransport needs an endpoint");
  const base = String(opts.endpoint).replace(/\/+$/, "");
  const doFetch = opts.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
  if (!doFetch) throw new TypeError("No fetch available; pass opts.fetch");
  const routes = Object.assign({}, DEFAULT_ROUTES, opts.routes || {});
  return {
    kind: "fetch",
    endpoint: base,   /* getLocation builds image URLs from it unless init() names assetBaseUrl */
    async request(op, params) {
      const route = routes[op];
      if (!route) return { status: 404, body: { error: "unknown_operation" } };
      const r = route(params || {});
      const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {}, r.headers || {});
      if (opts.apiKey) headers["X-GJ-Api-Key"] = opts.apiKey;
      if (opts.clientInfo) headers["X-Client-Info"] = opts.clientInfo;   /* "<sdk_name>/<version>": the SDK Version Record keys on it */
      if (params && params.environment) headers["X-GJ-Environment"] = params.environment;
      let withToken = false;
      if (typeof opts.accessToken === "function" && TOKEN_OPS.indexOf(op) >= 0) {
        let token = null; try { token = await opts.accessToken(); } catch (e) { token = null; }
        if (typeof token === "string" && token) { headers.Authorization = "Bearer " + token; withToken = true; }
      }
      const send = (h) => doFetch(/^https?:/.test(r.path) ? r.path : base + r.path, {
        method: r.method, headers: h, body: r.body === undefined ? undefined : JSON.stringify(r.body), keepalive: !!r.keepalive,
      });
      let res = await send(headers);
      if (withToken && res.status === 401 && op === "events") {
        const h = Object.assign({}, headers); delete h.Authorization;
        if (opts.headers && opts.headers.Authorization) h.Authorization = opts.headers.Authorization;
        res = await send(h);
      }
      let body = null;
      if (res.status !== 204 && res.status !== 304) { try { body = await res.json(); } catch (e) { body = null; } }
      return { status: res.status, etag: res.headers && res.headers.get ? res.headers.get("ETag") : undefined, body };
    },
  };
}

/**
 * mockTransport({ backend?, resolver?, target?, latencyMs? })
 * In-memory stand-in for the Metaru API, for pages and tests.
 * - Records every request and response in traffic() and calls onTraffic listeners.
 * - Dispatches a "danboru:traffic" CustomEvent on `target` (default: window, when present) so a page can show SDK traffic.
 * - With `backend` (the browser mock, window.GJ), register() is also merged through backend.sdk.register, so the console pages show the
 *   registered definitions with origin "registered by game". Nothing is forwarded unless a backend is passed.
 * - Config snapshots come from setValue / setBundle / setSnapshot, or from `resolver(identity)` when given.
 */
export function mockTransport(opts) {
  opts = opts || {};
  const traffic = [];
  const listeners = [];
  const state = { values: [], bundles: [], placements: {}, shops: {}, consent: [], events: [], registers: [], achievements: [], rewards: [], moderation: { restrictions: [], warnings: [] }, reports: [], appeals: [], manifestHash: null, manifestVersion: 0, version: 0 };
  let offline = false;
  const failures = [];
  const target = opts.target !== undefined ? opts.target : (typeof window !== "undefined" ? window : null);

  function record(op, params, res) {
    const entry = { at: new Date().toISOString(), op, request: clone(params && params.body !== undefined ? params.body : params), status: res ? res.status : "network_error", response: res ? clone(res.body) : null };
    traffic.push(entry);
    if (traffic.length > 500) traffic.shift();
    listeners.slice().forEach((fn) => { try { fn(entry); } catch (e) { /* listener errors stay local */ } });
    if (target && typeof target.dispatchEvent === "function" && typeof CustomEvent === "function") {
      try { target.dispatchEvent(new CustomEvent("danboru:traffic", { detail: entry })); } catch (e) { /* ignore */ }
    }
  }
  function snapshot(identity) {
    const resolved = opts.resolver ? opts.resolver(identity) : null;
    if (resolved) return resolved;
    return { snapshot: "mock-" + state.version, values: clone(state.values), bundles: clone(state.bundles) };
  }
  function bump() { state.version++; }

  async function handle(op, params) {
    const body = params && params.body;
    switch (op) {
      case "register": {
        state.registers.push(clone(body));
        if (body && body.manifest_hash === state.manifestHash) return { status: 200, body: { noop: true, manifest_hash: state.manifestHash, manifest_version: state.manifestVersion } };
        state.manifestHash = body && body.manifest_hash; state.manifestVersion++;
        let forwarded = false;
        if (opts.backend && opts.backend.sdk && typeof opts.backend.sdk.register === "function") {
          try { opts.backend.sdk.register(toMockManifest(body.manifest)); forwarded = true; } catch (e) { return { status: 500, body: { error: "backend_register_failed", message: String(e && e.message) } }; }
        }
        return { status: 200, body: { noop: false, manifest_hash: state.manifestHash, manifest_version: state.manifestVersion, forwarded } };
      }
      case "events": {
        const list = (body && body.events) || [];
        const seen = new Set(state.events.map((e) => e.event_id));
        let dup = 0;
        list.forEach((e) => { if (seen.has(e.event_id)) dup++; else { state.events.push(clone(e)); seen.add(e.event_id); } });
        return { status: 200, body: { accepted: list.length - dup, duplicates: dup } };
      }
      case "config": {
        const snap = snapshot(body && body.identity);
        const etag = '"' + snap.snapshot + '"';
        if (params.etag && params.etag === etag) return { status: 304, etag };
        return { status: 200, etag, body: snap };
      }
      case "placement": {
        const p = state.placements[params.placementKey];
        if (!p) return { status: 404, body: { error: "placement_not_found" } };
        const etag = '"' + (p.version || "1") + '"';
        if (params.etag && params.etag === etag) return { status: 304, etag };
        return { status: 200, etag, body: clone(p) };
      }
      case "consent": {
        ((body && body.records) || []).forEach((r) => state.consent.push(clone(r)));
        return { status: 200, body: { stored: ((body && body.records) || []).length } };
      }
      case "store_report": {
        (state.storeReports = state.storeReports || []).push(clone(body));
        return { status: 200, body: { recorded: ((body && body.found) || []).length + ((body && body.missing) || []).length } };
      }
      case "shop": {
        const sh = state.shops[params.shopKey];
        if (sh === undefined || sh === null) return { status: 200, body: null };
        const etag = '"' + (sh.etag || sh.shop_version || "1") + '"';
        if (params.etag && params.etag === etag) return { status: 304, etag };
        return { status: 200, etag, body: clone(sh) };
      }
      case "achievements_list": return { status: 200, body: clone(state.achievements) };
      case "rewards_pending": return { status: 200, body: clone(state.rewards.filter((r) => !r.claimed)).map((r) => { delete r.claimed; return r; }) };
      case "rewards_claim": {
        const r = state.rewards.find((x) => x.grant_id === (body && body.grant_id));
        if (!r) return { status: 400, body: { message: "no such reward for this player in this game" } };
        if (r.claimed) return { status: 400, body: { message: "already claimed" } };
        r.claimed = true; return { status: 200, body: { grant_id: r.grant_id, claimed: true } };
      }
      case "moderation_status": return { status: 200, body: clone(state.moderation) };
      case "moderation_ack": {
        const i = state.moderation.warnings.findIndex((w) => w.action_id === (body && body.action_id));
        if (i < 0) return { status: 400, body: { message: "no open warning with that id" } };
        state.moderation.warnings.splice(i, 1); return { status: 200, body: null };
      }
      case "moderation_report": { const id = "prp_mock" + (state.reports.length + 1); state.reports.push(Object.assign({ report_id: id }, clone(body))); return { status: 200, body: { report_id: id, duplicate: false } }; }
      case "moderation_appeal": { const id = "apl_mock" + (state.appeals.length + 1); state.appeals.push(Object.assign({ appeal_id: id }, clone(body))); return { status: 200, body: { appeal_id: id } }; }
      default: return { status: 404, body: { error: "unknown_operation" } };
    }
  }

  return {
    kind: "mock",
    async request(op, params) {
      if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
      if (offline) { record(op, params, null); throw new Error("mock transport offline"); }
      const f = failures.length && (failures[0].op === "*" || failures[0].op === op) ? failures.shift() : null;
      if (f && f.status === "network") { record(op, params, null); throw new Error("mock network failure"); }
      const res = f ? { status: f.status, body: { error: "mock_failure" } } : await handle(op, params);
      record(op, params, res);
      return res;
    },
    /* control surface for pages and tests (mock data; label it as mock in any UI) */
    traffic: () => traffic.slice(),
    onTraffic(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
    clearTraffic() { traffic.length = 0; },
    received: () => clone(state.events),
    registrations: () => clone(state.registers),
    consentRecords: () => clone(state.consent),
    setOffline(v) { offline = !!v; },
    /* failNext(count, status = 503, op = "*"): the next `count` requests fail; status "network" simulates an unreachable server */
    failNext(count, status, op) { for (let i = 0; i < (count || 1); i++) failures.push({ status: status === undefined ? 503 : status, op: op || "*" }); },
    setValue(key, value, meta) {
      meta = meta || {};
      state.values = state.values.filter((v) => !(v.key === key && JSON.stringify(v.scope || null) === JSON.stringify(meta.scope || null)));
      if (value !== undefined) state.values.push({ key, value: clone(value), scope: meta.scope || null, source: meta.source || { kind: "override", id: "ovr_mock" + state.values.length }, bundle_id: meta.bundle_id || null, variant_key: meta.variant_key || null, expires_at: meta.expires_at || null, ...(meta.max_items ? { max_items: meta.max_items } : {}), ...(meta.shaped ? { shaped: true } : {}) });
      bump();
    },
    removeValue(key) { state.values = state.values.filter((v) => v.key !== key); bump(); },
    setBundle(bundle) { state.bundles = state.bundles.filter((b) => b.bundle_id !== bundle.bundle_id).concat([clone(bundle)]); bump(); },
    setSnapshot(snap) { state.values = clone(snap.values || []); state.bundles = clone(snap.bundles || []); bump(); },
    setPlacement(key, payload) { state.placements[key] = clone(payload); },
    /* the answer of resolve_shop for a shop key; null or undefined: nothing published */
    setShop(key, payload) { state.shops[key] = payload === undefined ? undefined : clone(payload); },
    /* what achievements.list() and rewards.pending() answer (the signed-in player's view) */
    setAchievements(list) { state.achievements = clone(list || []); },
    setRewards(list) { state.rewards = clone(list || []); },
    setModeration(status) { state.moderation = clone(status || { restrictions: [], warnings: [] }); },
  };
}

/* The Metaru browser mock reads snake_case manifest fields. Translate the SDK manifest to that shape. */
export function toMockManifest(m) {
  if (!m) return {};
  const out = {};
  if (m.app) out.app = clone(m.app);
  if (m.events) out.events = clone(m.events);
  if (m.properties) out.user_properties = clone(m.properties);
  if (m.roleMappings) out.roleMappings = clone(m.roleMappings);
  if (m.configs) out.config_parameters = clone(m.configs);
  if (m.progressDefinitions) out.progress_definitions = clone(m.progressDefinitions);
  if (m.actionKeys) out.action_keys = clone(m.actionKeys);
  if (m.scopeAxes) out.scope_axes = clone(m.scopeAxes);
  ["items", "entitlements", "placements", "products"].forEach((k) => { if (m[k]) out[k] = clone(m[k]); });
  /* purposes are not forwarded: the mock keeps them inside app.privacy with region rules, and a partial patch could replace that policy */
  return out;
}

function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
