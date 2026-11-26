/* Danboru accounts: player sign-in for web games, on the Metaru server's auth service (Supabase Auth REST), with no dependency.
 *   import { createAccounts } from "@danboru/web-sdk/accounts";
 * Methods: email + password, magic link (an emailed sign-in link), providers (Google, Apple, Discord, Microsoft), guest play, upgrading a
 * guest (keeps its progress), sign-out, session refresh. Only the methods the server has switched on work: methods() says which.
 *
 * Every flow that returns through the page address uses PKCE: a return is accepted only while this browser holds the matching
 * sign-in it started (the "pending" record), so a link made by someone else cannot sign the player in to another account.
 * One sign-in at a time: starting a new one replaces the pending one.
 *
 * After every sign-in the game is linked to the player's account (rpc/link_game, with this SDK's client details), then the account is read
 * (rpc/get_my_account). Only then does onChange fire, and a Danboru client given as `client` is kept in step: setLogin(login id) and
 * identify(account id), so the events it sends are credited to that player. Sign-out, or a different person signing in, first clears
 * the client (setLogin(null), reset()) so two people's play is never joined.
 *
 * A guest who signs in to an existing account (password, magic link, or a provider with existingAccount) brings its progress along: a merge
 * ticket is made while still the guest, then claimed by the existing account (rpc/create_merge_ticket, preview_merge, claim_merge). When
 * both hold progress for a game, `mergePrompt` lets the player choose. If the claim fails, the guest session is restored.
 *
 * Several tabs share one session: a refresh re-reads storage first and runs under a Web Lock when the browser has them, and a change made
 * by another tab (sign-in, sign-out, refresh) is picked up from the storage event.
 *
 * One page, one auth client: this module keeps its session under its own storage key ("danboru-auth:..."). If the page also runs
 * supabase-js, give that client another storageKey and detectSessionInUrl: false, or the two will race for the same sign-in return.
 */
import { SDK_VERSION } from "./danboru.js";

export const PROVIDERS = ["google", "apple", "discord", "azure"];
const REFRESH_MARGIN_S = 60;
const MERGE_CHOICES = ["existing", "guest", "rules"];

/** An error whose message is a plain sentence to show the player; `code` is the server's code (or the SDK's) for the game's own logic,
 * `detail` the server's own text. */
export class AccountsError extends Error {
  constructor(code, message, extra) { super(message); this.name = "AccountsError"; this.code = code; Object.assign(this, extra || {}); }
}

const SENTENCES = [
  [/^(invalid_credentials|invalid_grant)$|invalid login credentials/i, "Email or password is wrong."],
  [/email_not_confirmed|email not confirmed/i, "Confirm your email address first: open the link in the email we sent you."],
  [/user_already_exists|email_exists|already registered/i, "An account with this email already exists. Sign in instead."],
  [/weak_password|password should be/i, "This password is too weak. Use a longer one."],
  [/identity_already_exists|identity is already linked/i, "This sign-in is already used by another account."],
  [/provider_disabled|signup_disabled|anonymous_provider_disabled|email_provider_disabled|otp_disabled|provider is not enabled|unsupported provider|signups not allowed/i, "This sign-in method is not switched on."],
  [/otp_expired|flow_state_expired|link is invalid or has expired/i, "This sign-in link has expired. Ask for a new one."],
  [/flow_state_not_found|bad_code_verifier|code verifier|invalid flow state/i, "This sign-in link was opened in another browser or has already been used. Ask for a new one and open it in this browser."],
  [/over_email_send_rate_limit|over_request_rate_limit|rate limit/i, "Too many attempts. Wait a minute and try again."],
  [/email_address_invalid|invalid email|unable to validate email/i, "Enter a valid email address."],
  [/restricted in this game/i, "This account is restricted in this game."],
  [/session_not_found|refresh_token_not_found|refresh_token_already_used|user_not_found/i, "You were signed out. Sign in again."],
];
/* a plain sentence for the player; the server's own text never reaches it (it stays in the error's `detail`) */
function sentence(code, msg, status) {
  const text = (code || "") + " " + (msg || "");
  for (const [re, s] of SENTENCES) if (re.test(text)) return s;
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (status >= 500) return "The sign-in server had a problem. Try again in a moment.";
  return "Sign-in did not work. Try again.";
}

function memoryStorage() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; }
function defaultStorage() { try { const s = globalThis.localStorage; if (s) { s.getItem("danboru-auth:probe"); return s; } } catch (e) { /* blocked */ } return memoryStorage(); }
function b64url(bytes) {
  let s = ""; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function pkcePair() {
  const c = globalThis.crypto;
  if (!c || !c.getRandomValues || !c.subtle) throw new AccountsError("no_crypto", "This browser cannot sign in securely (Web Crypto is missing).");
  const verifier = b64url(c.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await c.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}
function parseReturn(url) {
  const out = {};
  let u; try { u = new URL(url); } catch (e) { return out; }
  u.searchParams.forEach((v, k) => { out[k] = v; });
  new URLSearchParams(u.hash.replace(/^#/, "")).forEach((v, k) => { out[k] = v; });
  return out;
}
const RETURN_KEYS = ["code", "type", "error", "error_code", "error_description"];
const isDeadToken = (status, code) => status >= 400 && status < 500 && status !== 429 && status !== 408 && /refresh_token_not_found|refresh_token_already_used|session_not_found|user_not_found|invalid_grant/.test(code);

/**
 * createAccounts({ apiUrl, apiKey, appKey, storage?, client?, mergePrompt?, fetch?, location?, navigate?, history?, window?, locks?,
 *                  platformKey?, buildVersion?, manifestHash? })
 */
export function createAccounts(o) {
  if (!o || typeof o.apiUrl !== "string" || !o.apiUrl) throw new TypeError("createAccounts needs apiUrl (the API address of the Metaru server)");
  if (typeof o.apiKey !== "string" || !o.apiKey) throw new TypeError("createAccounts needs apiKey (the public API key)");
  if (typeof o.appKey !== "string" || !o.appKey) throw new TypeError("createAccounts needs appKey (the game's app key)");
  const api = o.apiUrl.replace(/\/+$/, "");
  const doFetch = o.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
  if (!doFetch) throw new TypeError("No fetch available; pass fetch");
  const storage = o.storage || defaultStorage();
  const win = o.window !== undefined ? o.window : typeof window !== "undefined" ? window : null;
  const loc = () => o.location || (win && win.location) || null;
  const navigate = o.navigate || ((url) => { const l = loc(); if (!l || typeof l.assign !== "function") throw new AccountsError("no_browser", "Provider sign-in needs a browser page to open."); l.assign(url); });
  const locks = o.locks !== undefined ? o.locks : (globalThis.navigator && globalThis.navigator.locks) || null;
  const prefix = "danboru-auth:" + o.appKey + ":";
  const store = {
    get(k) { try { const v = storage.getItem(prefix + k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set(k, v) { try { storage.setItem(prefix + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked: the session lasts this page */ } },
    remove(k) { try { storage.removeItem(prefix + k); } catch (e) { /* ignore */ } },
  };
  let session = store.get("session"), info = store.get("account"), settings = null, refreshing = null, announced = null;
  const handlers = [];
  if (info && (!session || !session.user || info.loginId !== session.user.id)) { info = null; store.remove("account"); }

  /* ------------------------------------------------------------ HTTP */
  async function raw(method, path, body, bearer) {
    const headers = { apikey: o.apiKey, Authorization: "Bearer " + (bearer || o.apiKey), Accept: "application/json", "X-Client-Info": "danboru-web/" + SDK_VERSION };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res; try { res = await doFetch(api + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { throw new AccountsError("network_error", "Cannot reach the sign-in server. Check the connection and try again."); }
    let data = null; try { const t = await res.text(); data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
    return { status: res.status, body: data };
  }
  const codeOf = (r) => { const b = r.body || {}; return String(b.error_code || b.code || b.error || "http_" + r.status); };
  function fail(r) {
    const b = r.body || {}, code = codeOf(r), msg = b.msg || b.message || b.error_description || "";
    return new AccountsError(code, sentence(code, msg, r.status), { status: r.status, detail: msg || undefined, hint: b.hint || undefined });
  }
  async function send(method, path, body, useSession) {
    let token = null;
    if (useSession) { token = await accessToken(); if (!token) throw new AccountsError("not_signed_in", "Sign in first."); }
    let r = await raw(method, path, body, token);
    if (useSession && r.status === 401 && session) { await refresh(); r = await raw(method, path, body, session && session.access_token); }
    if (r.status < 200 || r.status >= 300) throw fail(r);
    return r.body;
  }
  const rpc = (fn, args) => send("POST", "/rest/v1/rpc/" + fn, args || {}, true);
  const withRedirect = (path, redirectTo) => (redirectTo ? path + (path.indexOf("?") >= 0 ? "&" : "?") + "redirect_to=" + encodeURIComponent(redirectTo) : path);
  function defaultRedirect() { const l = loc(); return l && l.origin ? l.origin + (l.pathname || "/") : null; }
  function requireRedirect(opts) {
    const r = (opts && opts.redirectTo) || defaultRedirect();
    if (!r) throw new AccountsError("redirect_required", "Pass redirectTo: the page the player returns to (it must be on the server's list of allowed addresses).");
    return r;
  }
  const validEmail = (e) => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
  function checkEmail(email) { if (!validEmail(email)) throw new AccountsError("email_address_invalid", "Enter a valid email address."); return email.trim(); }
  function checkPassword(p) { if (typeof p !== "string" || !p) throw new AccountsError("password_required", "Enter a password."); return p; }
  const isGuest = () => !!(session && session.user.is_anonymous);

  /* ------------------------------------------------------------ session */
  /* adopt(body, samePerson): a different login than the current one clears the Danboru client first, unless the change keeps the same
     person (a refresh, a merge of their own guest, a guest restored) */
  function adopt(body, samePerson) {
    if (!body || typeof body.access_token !== "string" || typeof body.refresh_token !== "string") return null;
    const now = Math.floor(Date.now() / 1000);
    const u = body.user || (session && session.user) || {};
    if (session && session.user && u.id && session.user.id !== u.id) {
      if (!samePerson) syncClientSignOut();
      info = null; store.remove("account");
    }
    session = {
      access_token: body.access_token, refresh_token: body.refresh_token,
      expires_at: Number(body.expires_at) || now + (Number(body.expires_in) || 3600),
      user: { id: u.id, email: u.email || null, is_anonymous: !!u.is_anonymous, created_at: u.created_at || null },
    };
    store.set("session", session);
    return session;
  }
  function clearLocal() {
    session = null; info = null;
    store.remove("session"); store.remove("account"); store.remove("pending"); store.remove("merge");
  }
  const withLock = (fn) => (locks && typeof locks.request === "function" ? locks.request(prefix + "refresh", fn) : fn());
  /* the stored session, when another tab has already replaced this one's refresh token for the same login */
  function newerStored(stale) {
    const s = store.get("session");
    return s && s.user && session && s.user.id === session.user.id && s.refresh_token !== stale ? s : null;
  }
  async function refresh() {
    if (!session) throw new AccountsError("not_signed_in", "Sign in first.");
    if (refreshing) return refreshing;
    const stale = session.refresh_token;
    refreshing = withLock(async () => {
      const other = newerStored(stale);
      if (other) { session = other; return session; }
      const r = await raw("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: stale });
      if (r.status >= 200 && r.status < 300 && adopt(r.body, true)) return session;
      const again = newerStored(stale);   /* another tab won the race: its token is good */
      if (again) { session = again; return session; }
      const e = fail(r);
      if (isDeadToken(r.status, codeOf(r))) { syncClientSignOut(); clearLocal(); emit(); }   /* the token is dead: signed out */
      throw e;
    });
    try { return await refreshing; } finally { refreshing = null; }
  }
  async function accessToken() {
    if (!session) return null;
    if (session.expires_at - Math.floor(Date.now() / 1000) < REFRESH_MARGIN_S) { try { await refresh(); } catch (e) { if (!session) return null; throw e; } }
    return session ? session.access_token : null;
  }

  /* ------------------------------------------------------------ link the game, then tell the game */
  function clientDetails() {
    const d = { sdk_version: SDK_VERSION, runtime: "web" };
    if (o.platformKey) d.platform_key = o.platformKey;
    if (o.buildVersion) d.build_version = o.buildVersion;
    if (o.manifestHash) d.manifest_hash = o.manifestHash;
    return d;
  }
  function current() {
    if (!session || !info) return null;
    const out = { loginId: info.loginId, accountId: info.accountId, handle: info.handle, guest: info.guest };
    if (info.email) out.email = info.email;
    return out;
  }
  const keyOf = (c) => (c ? c.loginId + "|" + c.accountId + "|" + c.guest : null);
  function emit() {
    const c = current(); announced = keyOf(c);
    handlers.slice().forEach((fn) => { try { fn(c); } catch (e) { /* a failing handler does not stop the others */ } });
  }
  function syncClient() {
    const c = o.client, now = current();
    if (!c || !now) return;
    if (typeof c.setLogin === "function") c.setLogin(now.loginId);
    if (typeof c.identify === "function" && now.accountId) c.identify(now.accountId);
  }
  function syncClientSignOut() {
    const c = o.client;
    if (!c) return;
    if (typeof c.setLogin === "function") c.setLogin(null);
    if (typeof c.reset === "function") c.reset();   /* a new anonymous id: the next player on this device starts clean */
  }
  async function loadAccount() {
    const acc = await rpc("get_my_account", { p_app_key: o.appKey });
    if (!acc || typeof acc.account_id !== "string") throw new AccountsError("bad_response", "The server returned no account.");
    info = { loginId: session.user.id, accountId: acc.account_id, handle: acc.handle ?? null, guest: acc.status === "guest" || !!session.user.is_anonymous, email: session.user.email || null };
    store.set("account", info);
  }
  async function finish(source) {
    await rpc("link_game", { p_app_key: o.appKey, p_source: source, p_client: clientDetails() });
    await loadAccount();
    syncClient();
    emit();
    return current();
  }

  /* ------------------------------------------------------------ merge: a guest signing in to an existing account */
  async function createTicket() {
    const t = await rpc("create_merge_ticket", { p_app_key: o.appKey });
    if (typeof t !== "string" || !t) throw new AccountsError("bad_response", "The server returned no merge ticket.");
    return t;
  }
  async function claimMerge(ticket, unattended) {
    const rows = await rpc("preview_merge", { p_ticket: ticket });
    const apps = (Array.isArray(rows) ? rows : []).map((x) => ({ appKey: x.app_key, defaultStrategy: x.default_strategy, existing: x.existing ?? null, guest: x.guest ?? null }));
    if (unattended && apps.length) throw new AccountsError("merge_needs_choice", "Both accounts hold progress; the player must confirm the merge.");
    const choices = {};
    if (apps.length && typeof o.mergePrompt === "function") {
      const picked = await o.mergePrompt({ apps });
      Object.keys(picked || {}).forEach((k) => {
        if (MERGE_CHOICES.indexOf(picked[k]) < 0) throw new AccountsError("invalid_choice", "Merge choice for " + k + " must be existing, guest or rules.");
        choices[k] = picked[k];
      });
    }
    await rpc("claim_merge", { p_ticket: ticket, p_choices: choices });
  }
  /* back to the guest after a failed merge; the existing account's new session is dropped on this device only */
  async function restoreGuest(guest, ticketPending) {
    const r = await raw("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: guest.refresh_token });
    if (isDeadToken(r.status, codeOf(r))) {
      if (!ticketPending) store.remove("merge");
      throw new AccountsError("guest_session_lost", "The guest session can no longer be restored. Sign in again.", { status: r.status });
    }
    if (r.status < 200 || r.status >= 300) throw fail(r);
    if (session && session.user.id !== guest.user.id) { try { await raw("POST", "/auth/v1/logout?scope=local", {}, session.access_token); } catch (e) { /* dropped locally below */ } }
    adopt({ ...r.body, user: r.body.user || guest.user }, true) || badSession();
    store.remove("merge");
    try { await loadAccount(); } catch (e) { /* offline: tried again on the next call */ }
  }
  async function finishMerge(ticket, guest) {
    try { await claimMerge(ticket, false); }
    catch (e) {
      if (!guest) throw e;
      let claimed = false;
      try {
        let status = null;
        if (session && session.user.id !== guest.user.id) { status = await rpc("merge_status", { p_ticket: ticket }); claimed = status === "claimed"; }
        if (!claimed) await restoreGuest(guest, status === "pending");
      } catch (x) { e.rollbackError = x; }
      if (!claimed) throw e;
      /* the server says the claim went through; only its reply was lost */
    }
    await finish("login");
    store.remove("merge");
    return current();
  }
  /* a merge left unfinished (the page closed mid-way): settle it without asking the player; never throws */
  async function resumeMerge() {
    const m = store.get("merge");
    if (!m) return;
    try {
      if (!m.guest || !m.ticket || (session && session.user.id === m.guest.user.id)) { store.remove("merge"); return; }
      let status = null;
      if (session) {
        status = await rpc("merge_status", { p_ticket: m.ticket });
        if (status === "pending") { try { await claimMerge(m.ticket, true); status = "claimed"; } catch (e) { if (e.code !== "merge_needs_choice") throw e; } }
        if (status === "claimed") { await finish("login"); store.remove("merge"); return; }
      }
      await restoreGuest(m.guest, status === "pending");
    } catch (e) { /* the record stays; the next page load tries again */ }
  }
  async function withGuestMerge(signIn) {
    const ticket = await createTicket(), guest = session;
    store.set("merge", { guest, ticket });   /* kept until the merge is settled, also across a closed page */
    let body;
    try { body = await signIn(); } catch (e) { store.remove("merge"); throw e; }   /* still the guest */
    if (!body || typeof body.access_token !== "string") { store.remove("merge"); badSession(); }
    adopt(body, true);
    return finishMerge(ticket, guest);
  }

  /* ------------------------------------------------------------ methods */
  async function methods() {
    if (!settings) {
      const r = await raw("GET", "/auth/v1/settings");
      if (r.status !== 200 || !r.body) throw fail(r);
      settings = r.body;
    }
    const ext = settings.external || {};
    return { password: !!ext.email, magicLink: !!ext.email, guest: !!ext.anonymous_users, providers: PROVIDERS.filter((p) => !!ext[p]) };
  }
  async function requireMethod(test) {
    let m; try { m = await methods(); } catch (e) { return; }   /* unknown: let the server decide */
    if (!test(m)) throw new AccountsError("method_disabled", "This sign-in method is not switched on.");
  }

  async function signUpWithPassword(email, password, opts) {
    email = checkEmail(email); checkPassword(password);
    if (isGuest()) return upgradeGuest({ email, password, redirectTo: opts && opts.redirectTo });
    const redirectTo = (opts && opts.redirectTo) || defaultRedirect();
    const { verifier, challenge } = await pkcePair();
    const r = await send("POST", withRedirect("/auth/v1/signup", redirectTo), { email, password, data: { created_via: "app:" + o.appKey }, code_challenge: challenge, code_challenge_method: "s256" }, false);
    if (!adopt(r)) { store.set("pending", { verifier, mode: "signin" }); return { status: "check_email" }; }   /* the confirmation link returns with a code */
    await finish("signup");
    return { status: "signed_in" };
  }
  async function signInWithPassword(email, password) {
    email = checkEmail(email); checkPassword(password);
    const signIn = () => send("POST", "/auth/v1/token?grant_type=password", { email, password }, false);
    if (isGuest()) { await withGuestMerge(signIn); return { status: "signed_in" }; }
    adopt(await signIn()) || badSession();
    await finish("login");
    return { status: "signed_in" };
  }
  async function sendMagicLink(email, opts) {
    email = checkEmail(email);
    const redirectTo = requireRedirect(opts);
    const ticket = isGuest() ? await createTicket() : null;
    const { verifier, challenge } = await pkcePair();
    await send("POST", withRedirect("/auth/v1/otp", redirectTo), { email, create_user: true, data: { created_via: "app:" + o.appKey }, code_challenge: challenge, code_challenge_method: "s256" }, false);
    store.set("pending", { verifier, mode: ticket ? "merge" : "signin", ticket });
    return { status: "check_email" };
  }
  function checkProvider(provider) {
    if (PROVIDERS.indexOf(provider) < 0) throw new AccountsError("unknown_provider", "Unknown sign-in provider '" + provider + "' (" + PROVIDERS.join(", ") + ").");
  }
  async function signInWithProvider(provider, opts) {
    checkProvider(provider);
    const redirectTo = requireRedirect(opts);
    await requireMethod((m) => m.providers.indexOf(provider) >= 0);
    if (isGuest() && !(opts && opts.existingAccount)) return upgradeGuest({ provider, redirectTo });
    const ticket = isGuest() ? await createTicket() : null;
    const { verifier, challenge } = await pkcePair();
    store.set("pending", { verifier, mode: ticket ? "merge" : "signin", provider, ticket });
    const url = api + "/auth/v1/authorize?provider=" + encodeURIComponent(provider) + "&redirect_to=" + encodeURIComponent(redirectTo) + "&code_challenge=" + challenge + "&code_challenge_method=s256";
    navigate(url);
    return { status: "redirecting", url };
  }
  async function signInAsGuest() {
    if (session) return finish("login");
    const r = await send("POST", "/auth/v1/signup", { data: { created_via: "app:" + o.appKey } }, false);
    adopt(r) || badSession();
    return finish("signup");
  }
  async function upgradeGuest(how) {
    if (!isGuest()) throw new AccountsError("not_guest", "Only a guest can be upgraded. Sign in as a guest first.");
    if (how && how.provider !== undefined) {
      checkProvider(how.provider);
      const redirectTo = requireRedirect(how);
      await requireMethod((m) => m.providers.indexOf(how.provider) >= 0);
      const { verifier, challenge } = await pkcePair();
      const r = await send("GET", "/auth/v1/user/identities/authorize?provider=" + encodeURIComponent(how.provider) + "&redirect_to=" + encodeURIComponent(redirectTo) + "&code_challenge=" + challenge + "&code_challenge_method=s256&skip_http_redirect=true", undefined, true);
      if (!r || typeof r.url !== "string") throw new AccountsError("bad_response", "The server returned no sign-in address.");
      store.set("pending", { verifier, mode: "link", provider: how.provider });
      navigate(r.url);
      return { status: "redirecting", url: r.url };
    }
    const email = checkEmail(how && how.email), password = checkPassword(how && how.password);
    const redirectTo = (how && how.redirectTo) || defaultRedirect();
    const { verifier, challenge } = await pkcePair();
    // the guest becomes a full account in place, so its progress stays on the same account. The server refuses a password for a guest
    // with no email, so the email goes first; the password follows once the address is set.
    const user = await send("PUT", withRedirect("/auth/v1/user", redirectTo), { email, code_challenge: challenge, code_challenge_method: "s256" }, true);
    if (user && user.new_email && String(user.email || "").toLowerCase() !== email.toLowerCase()) {
      store.set("pending", { verifier, mode: "upgrade" });   /* the confirmation link returns with a code; the password is never stored */
      return { status: "check_email" };   /* still a guest until the address is confirmed; then call setPassword */
    }
    await send("PUT", "/auth/v1/user", { password }, true);
    await refresh();   /* new claims */
    await finish("signup");
    return { status: "signed_in" };
  }
  /* setPassword(password): adds or changes the signed-in player's password, for example after a guest upgrade confirmed its email */
  async function setPassword(password) {
    checkPassword(password);
    if (!session) throw new AccountsError("not_signed_in", "Sign in first.");
    await send("PUT", "/auth/v1/user", { password }, true);
  }
  function badSession() { throw new AccountsError("bad_response", "The sign-in returned no session."); }

  /* handleRedirect(url?): a return is accepted only while a sign-in this browser started is pending; anything else is left alone */
  async function handleRedirect(url) {
    const l = loc();
    const here = (l && l.href) || "";
    const href = url || here;
    const q = parseReturn(href);
    const pending = store.get("pending");
    const isReturn = !!(pending && pending.verifier && (q.code || q.error || q.error_code));
    if (!isReturn) {
      await resumeMerge();
      if (session && !info) { try { await loadAccount(); } catch (e) { /* offline: tried again on the next call */ } }
      if (session && info) syncClient();   /* a restored session: no onChange, nothing changed */
      return null;
    }
    if (!url || url === here) cleanUrl(href);
    store.remove("pending");
    if (q.error || q.error_code) {
      const code = q.error_code || q.error;
      throw new AccountsError(code, sentence(code, q.error_description, 400), { detail: q.error_description || undefined });
    }
    const guest = pending.mode === "merge" && isGuest() ? session : null;
    if (guest) store.set("merge", { guest, ticket: pending.ticket });
    const r = await raw("POST", "/auth/v1/token?grant_type=pkce", { auth_code: q.code, code_verifier: pending.verifier });
    if (r.status < 200 || r.status >= 300) { if (guest) store.remove("merge"); throw fail(r); }
    const sameUser = !!(session && r.body && r.body.user && r.body.user.id === session.user.id);
    const s = adopt(r.body, pending.mode === "merge" || pending.mode === "link" || pending.mode === "upgrade" || sameUser);
    if (!s) { if (guest) store.remove("merge"); badSession(); }
    if (pending.mode === "merge") return finishMerge(pending.ticket, guest);
    if (pending.mode === "link") { await loadAccount(); syncClient(); emit(); return current(); }   /* the same account, with one more sign-in */
    return finish(pending.mode === "upgrade" || isNew(s) ? "signup" : "login");
  }
  /* a login created within the last minute was created by this sign-in */
  function isNew(s) { const t = Date.parse(s.user.created_at || ""); return !isNaN(t) && Math.abs(Date.now() - t) < 60000; }
  function cleanUrl(href) {
    const h = o.history || (win && win.history);
    if (!h || typeof h.replaceState !== "function") return;
    try {
      const u = new URL(href);
      RETURN_KEYS.forEach((k) => u.searchParams.delete(k));
      const frag = new URLSearchParams(u.hash.replace(/^#/, "")); RETURN_KEYS.forEach((k) => frag.delete(k));
      u.hash = frag.toString();
      h.replaceState(h.state, "", u.pathname + u.search + u.hash);
    } catch (e) { /* leave the address as it is */ }
  }

  async function signOut() {
    const token = session ? session.access_token : null;
    syncClientSignOut();
    clearLocal();
    if (token) { try { await raw("POST", "/auth/v1/logout", {}, token); } catch (e) { /* signing out here must work offline too */ } }
    emit();
  }

  /* another tab signed in, signed out or refreshed */
  function onStorage(e) {
    if (e && e.key != null && String(e.key).indexOf(prefix) !== 0) return;
    const before = session && session.user ? session.user.id : null;
    session = store.get("session"); info = store.get("account");
    if (info && (!session || !session.user || info.loginId !== session.user.id)) info = null;
    const after = session && session.user ? session.user.id : null;
    if (before && before !== after) syncClientSignOut();
    const c = current();
    if ((c || !session) && keyOf(c) !== announced) { syncClient(); emit(); }
  }
  if (win && typeof win.addEventListener === "function") win.addEventListener("storage", onStorage);

  if (session && info) { syncClient(); announced = keyOf(current()); }   /* a restored session: events are credited from the start */

  return {
    methods, signUpWithPassword, signInWithPassword, setPassword, sendMagicLink, signInWithProvider, signInAsGuest, upgradeGuest, handleRedirect, signOut,
    refresh: async () => { await refresh(); return current(); },
    accessToken,
    current,
    onChange(fn) { handlers.push(fn); return () => { const i = handlers.indexOf(fn); if (i >= 0) handlers.splice(i, 1); }; },
    destroy() { if (win && typeof win.removeEventListener === "function") win.removeEventListener("storage", onStorage); },
  };
}
