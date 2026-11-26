// The accounts module against a fake auth server and API (no network): every method, redirect returns, plain error sentences,
// and onChange only after the game is linked. Logins, keys and addresses are placeholders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAccounts, AccountsError, PROVIDERS } from "../src/accounts.js";
import { SDK_VERSION } from "../src/danboru.js";

const API = "https://api.example.invalid";
const LOGIN = "11111111-1111-4111-8111-111111111111", GUEST = "22222222-2222-4222-8222-222222222222";
const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const nowS = () => Math.floor(Date.now() / 1000);
const sessionFor = (id, o = {}) => ({ access_token: "at_" + id + (o.n || ""), refresh_token: "rt_" + id, expires_in: 3600, expires_at: o.expiresAt ?? nowS() + 3600,
  user: { id, email: o.email ?? null, is_anonymous: !!o.anon, created_at: o.createdAt ?? "2026-01-01T00:00:00Z", new_email: o.newEmail } });

/** A fake server. `routes` may override any "METHOD /path" key; every call is recorded. */
function server(routes = {}) {
  const calls = [], log = [];
  const base = {
    "GET /auth/v1/settings": () => [200, { external: { email: true, anonymous_users: true, google: true, apple: false, discord: true, azure: false, phone: false } }],
    "POST /auth/v1/token?grant_type=password": (b) => (b.password === "right-password" ? [200, sessionFor(LOGIN, { email: b.email })] : [400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }]),
    "POST /auth/v1/signup": (b) => (b.email ? [200, { id: LOGIN, email: b.email }] : [200, sessionFor(GUEST, { anon: true })]),
    "POST /auth/v1/otp": () => [200, {}],
    "POST /auth/v1/token?grant_type=pkce": (b) => (b.auth_code === "good-code" ? [200, sessionFor(LOGIN, { email: "player@example.invalid" })] : [404, { error_code: "flow_state_not_found", msg: "invalid flow state" }]),
    "POST /auth/v1/token?grant_type=refresh_token": (b) => [200, sessionFor(b.refresh_token === "rt_" + GUEST ? GUEST : LOGIN, { n: "_2", anon: b.refresh_token === "rt_" + GUEST })],
    "PUT /auth/v1/user": (b) => [200, { id: GUEST, email: b.email, is_anonymous: false }],
    "GET /auth/v1/user": () => [200, { id: LOGIN, email: "player@example.invalid", is_anonymous: false, created_at: new Date().toISOString() }],
    "POST /auth/v1/logout": () => [204, null],
    "POST /rest/v1/rpc/link_game": () => { log.push("link_game"); return [200, { linked: true }]; },
    "POST /rest/v1/rpc/create_merge_ticket": (b, h) => { log.push("create_merge_ticket:" + h.authorization); return [200, "tkt_1"]; },
    "POST /rest/v1/rpc/preview_merge": () => [200, []],
    "POST /rest/v1/rpc/claim_merge": (b, h) => { log.push("claim_merge:" + h.authorization + ":" + JSON.stringify(b)); return [200, null]; },
    "POST /rest/v1/rpc/merge_status": () => [200, "pending"],
    "POST /auth/v1/logout?scope=local": () => [204, null],
    "POST /rest/v1/rpc/get_my_account": (b, h) => { log.push("get_my_account"); return [200, { account_id: h.authorization.includes(GUEST) ? "acc_guest" : "acc_main", handle: "player_one", status: h.authorization.includes(GUEST) ? "guest" : "active" }]; },
  };
  const fetch = async (url, init) => {
    const path = url.slice(API.length), key = init.method + " " + path.split("&redirect_to")[0].replace(/\?redirect_to=.*$/, "");
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, url, path, headers, body });
    const fn = routes[key] || base[key] || (key.startsWith("GET /auth/v1/user/identities/authorize") && (routes.identities || (() => [200, { url: "https://provider.example.invalid/consent" }])));
    if (!fn) return { status: 404, text: async () => JSON.stringify({ message: "no route " + key }) };
    const [status, out] = fn(body, headers, url);
    return { status, text: async () => (out == null ? "" : JSON.stringify(out)) };
  };
  return { fetch, calls, log };
}
function fakeClient() {
  const seen = [];
  return { seen, setLogin: (id) => seen.push(["setLogin", id]), identify: (id) => seen.push(["identify", id]), reset: () => seen.push(["reset"]), getPlayerId: () => null };
}
function make(srv, extra = {}) {
  const storage = extra.storage || memory(), opened = [], replaced = [];
  const location = extra.location || { href: "https://game.example.invalid/play", origin: "https://game.example.invalid", pathname: "/play" };
  const accounts = createAccounts({ apiUrl: API + "/", apiKey: "public-key", appKey: "app_fixture1", storage, fetch: srv.fetch, client: extra.client,
    location, window: extra.window ?? null, locks: extra.locks ?? null, mergePrompt: extra.mergePrompt,
    navigate: (u) => opened.push(u), history: { state: null, replaceState: (s, t, u) => replaced.push(u) }, buildVersion: "1.2.3" });
  return { accounts, storage, opened, replaced, location };
}

test("createAccounts needs the API address, public key and app key", () => {
  assert.throws(() => createAccounts({ apiKey: "k", appKey: "a" }), /apiUrl/);
  assert.throws(() => createAccounts({ apiUrl: API, appKey: "a" }), /apiKey/);
  assert.throws(() => createAccounts({ apiUrl: API, apiKey: "k" }), /appKey/);
  assert.deepEqual(PROVIDERS, ["google", "apple", "discord", "azure"]);
});

test("methods() reads the public auth settings: only switched-on methods and providers", async () => {
  const srv = server();
  const { accounts } = make(srv);
  assert.deepEqual(await accounts.methods(), { password: true, magicLink: true, guest: true, providers: ["google", "discord"] });
  await accounts.methods();
  assert.equal(srv.calls.filter((c) => c.path === "/auth/v1/settings").length, 1, "read once");
  assert.equal(srv.calls[0].headers.apikey, "public-key");
});

test("signInWithPassword: links the game with client details, then onChange fires and the client is kept in step", async () => {
  const srv = server(), client = fakeClient();
  const { accounts } = make(srv, { client });
  const order = [];
  accounts.onChange((s) => order.push(["change", srv.log.slice(), s]));
  assert.deepEqual(await accounts.signInWithPassword("player@example.invalid", "right-password"), { status: "signed_in" });
  const link = srv.calls.find((c) => c.path === "/rest/v1/rpc/link_game");
  assert.deepEqual(link.body, { p_app_key: "app_fixture1", p_source: "login", p_client: { sdk_version: SDK_VERSION, runtime: "web", build_version: "1.2.3" } });
  assert.equal(link.headers.authorization, "Bearer at_" + LOGIN);
  assert.equal(link.headers["x-client-info"], "danboru-web/" + SDK_VERSION);
  assert.equal(order.length, 1);
  assert.deepEqual(order[0][1], ["link_game", "get_my_account"], "onChange fires only after link_game and get_my_account");
  assert.deepEqual(order[0][2], { loginId: LOGIN, accountId: "acc_main", handle: "player_one", guest: false, email: "player@example.invalid" });
  assert.deepEqual(client.seen, [["setLogin", LOGIN], ["identify", "acc_main"]]);
  assert.deepEqual(accounts.current(), order[0][2]);
  assert.equal(await accounts.accessToken(), "at_" + LOGIN);
});

test("onChange does not fire when linking the game fails, and the error is a plain sentence", async () => {
  const srv = server({ "POST /rest/v1/rpc/link_game": () => [403, { code: "42501", message: "this account is restricted in this game", hint: "moderation:act_1" }] });
  const { accounts } = make(srv);
  let fired = 0; accounts.onChange(() => fired++);
  await assert.rejects(accounts.signInWithPassword("player@example.invalid", "right-password"), (e) => e instanceof AccountsError && e.message === "This account is restricted in this game." && e.hint === "moderation:act_1");
  assert.equal(fired, 0);
  assert.equal(accounts.current(), null);
});

test("error sentences: wrong password, bad email, method off, rate limit, network", async () => {
  const { accounts } = make(server());
  await assert.rejects(accounts.signInWithPassword("player@example.invalid", "wrong"), { message: "Email or password is wrong.", code: "invalid_credentials" });
  await assert.rejects(accounts.signInWithPassword("not-an-email", "x"), { message: "Enter a valid email address." });
  const off = make(server({ "POST /auth/v1/signup": () => [422, { error_code: "anonymous_provider_disabled", msg: "Anonymous sign-ins are disabled" }] })).accounts;
  await assert.rejects(off.signInAsGuest(), { message: "This sign-in method is not switched on." });
  const busy = make(server({ "POST /auth/v1/otp": () => [429, { error_code: "over_email_send_rate_limit", msg: "email rate limit exceeded" }] })).accounts;
  await assert.rejects(busy.sendMagicLink("player@example.invalid"), { message: "Too many attempts. Wait a minute and try again." });
  const down = createAccounts({ apiUrl: API, apiKey: "k", appKey: "a", storage: memory(), fetch: async () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(down.methods(), { message: "Cannot reach the sign-in server. Check the connection and try again.", code: "network_error" });
});

test("signUpWithPassword: check_email when the server wants confirmation; signed_in when it answers a session", async () => {
  const srv = server();
  const { accounts, storage } = make(srv);
  assert.deepEqual(await accounts.signUpWithPassword("new@example.invalid", "a-password", { redirectTo: "https://game.example.invalid/back" }), { status: "check_email" });
  const c = srv.calls.find((x) => x.path.startsWith("/auth/v1/signup"));
  assert.match(c.url, /\/auth\/v1\/signup\?redirect_to=https%3A%2F%2Fgame\.example\.invalid%2Fback$/);
  assert.equal(c.body.code_challenge_method, "s256"); assert.ok(c.body.code_challenge.length >= 43); assert.equal(c.body.data.created_via, "app:app_fixture1");
  assert.ok([...storage.m.keys()].some((k) => k.endsWith(":pending")), "the verifier waits for the confirmation return");
  assert.equal(srv.log.length, 0);
  const auto = server({ "POST /auth/v1/signup": (b) => [200, sessionFor(LOGIN, { email: b.email })] });
  const a2 = make(auto).accounts;
  assert.deepEqual(await a2.signUpWithPassword("new@example.invalid", "a-password"), { status: "signed_in" });
  assert.equal(auto.calls.find((x) => x.path === "/rest/v1/rpc/link_game").body.p_source, "signup");
});

test("sendMagicLink posts an OTP request with PKCE and the redirect; handleRedirect exchanges the returned code and tidies the current address", async () => {
  const srv = server(), client = fakeClient();
  const { accounts, replaced, location } = make(srv, { client });
  assert.deepEqual(await accounts.sendMagicLink("player@example.invalid", { redirectTo: "https://game.example.invalid/play" }), { status: "check_email" });
  const otp = srv.calls.find((x) => x.path.startsWith("/auth/v1/otp"));
  assert.match(otp.url, /redirect_to=https%3A%2F%2Fgame\.example\.invalid%2Fplay/);
  assert.equal(otp.body.email, "player@example.invalid"); assert.equal(otp.body.create_user, true); assert.equal(otp.body.code_challenge_method, "s256");
  const changes = []; accounts.onChange((s) => changes.push(s));
  location.href = "https://game.example.invalid/play?code=good-code&keep=1";
  const state = await accounts.handleRedirect();
  assert.equal(state.accountId, "acc_main");
  const pk = srv.calls.find((x) => x.path === "/auth/v1/token?grant_type=pkce");
  assert.equal(pk.body.auth_code, "good-code"); assert.ok(pk.body.code_verifier.length >= 43);
  assert.deepEqual(replaced, ["/play?keep=1"], "the code is removed from the address");
  assert.equal(changes.length, 1); assert.deepEqual(client.seen.slice(-2), [["setLogin", LOGIN], ["identify", "acc_main"]]);
});

test("a url argument that is not the current page is never used to rewrite history", async () => {
  const srv = server();
  const { accounts, replaced } = make(srv);
  await accounts.sendMagicLink("player@example.invalid");
  await accounts.handleRedirect("https://game.example.invalid/elsewhere?code=good-code");
  assert.deepEqual(replaced, []);
});

test("login CSRF: a return without a pending sign-in is ignored and left in the address; tokens in the fragment are never adopted", async () => {
  const srv = server();
  const { accounts, replaced, location } = make(srv);
  assert.equal(await accounts.handleRedirect("https://game.example.invalid/play"), null);
  location.href = "https://game.example.invalid/play#access_token=at_attacker&refresh_token=rt_attacker&expires_in=3600&token_type=bearer&type=magiclink";
  assert.equal(await accounts.handleRedirect(), null);
  location.href = "https://game.example.invalid/play?code=good-code&type=signup";
  assert.equal(await accounts.handleRedirect(), null, "a code with nothing pending is not this module's");
  location.href = "https://game.example.invalid/play?error=access_denied";
  assert.equal(await accounts.handleRedirect(), null);
  assert.equal(accounts.current(), null); assert.deepEqual(replaced, []);
  assert.ok(!srv.calls.some((c) => c.path === "/auth/v1/user" || c.path.startsWith("/auth/v1/token")), "nothing was exchanged or read");
});

test("handleRedirect: an error return for a pending sign-in is a plain sentence and clears it", async () => {
  const srv = server();
  const { accounts, storage } = make(srv);
  await accounts.sendMagicLink("player@example.invalid");
  await assert.rejects(accounts.handleRedirect("https://game.example.invalid/play#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"),
    { message: "This sign-in link has expired. Ask for a new one.", code: "otp_expired", detail: "Email link is invalid or has expired" });
  assert.ok(![...storage.m.keys()].some((k) => k.endsWith(":pending")));
  await accounts.sendMagicLink("player@example.invalid");
  const bad = make(server({ "POST /auth/v1/token?grant_type=pkce": () => [404, { error_code: "flow_state_not_found", msg: "invalid flow state" }] }));
  await bad.accounts.sendMagicLink("player@example.invalid");
  await assert.rejects(bad.accounts.handleRedirect("https://game.example.invalid/play?code=other"), { message: /opened in another browser/ });
});

test("error text: the server's own words stay in detail; an unknown error gives a generic sentence; a JWT expiry is not a link expiry", async () => {
  const srv = server({ "POST /auth/v1/token?grant_type=password": () => [400, { error_code: "something_new", msg: "Internal flag xyz rejected" }] });
  const { accounts } = make(srv);
  await assert.rejects(accounts.signInWithPassword("player@example.invalid", "p"), (e) => e.message === "Sign-in did not work. Try again." && e.detail === "Internal flag xyz rejected" && !e.message.includes("xyz"));
  const jwt = make(server({ "POST /auth/v1/token?grant_type=password": () => [401, { code: "bad_jwt", msg: "JWT expired" }] })).accounts;
  await assert.rejects(jwt.signInWithPassword("player@example.invalid", "p"), (e) => !/link has expired/.test(e.message));
});

test("signInWithProvider: refuses a provider that is off, opens the authorize page with PKCE, and finishes on return", async () => {
  const srv = server();
  const { accounts, opened } = make(srv);
  await assert.rejects(accounts.signInWithProvider("apple", { redirectTo: "https://game.example.invalid/play" }), { message: "This sign-in method is not switched on." });
  await assert.rejects(accounts.signInWithProvider("myspace"), { code: "unknown_provider" });
  const r = await accounts.signInWithProvider("google", { redirectTo: "https://game.example.invalid/play" });
  assert.equal(r.status, "redirecting"); assert.equal(opened.length, 1);
  const u = new URL(opened[0]);
  assert.equal(u.origin + u.pathname, API + "/auth/v1/authorize");
  assert.equal(u.searchParams.get("provider"), "google"); assert.equal(u.searchParams.get("redirect_to"), "https://game.example.invalid/play");
  assert.equal(u.searchParams.get("code_challenge_method"), "s256");
  const verifierUsed = []; const srv2 = srv;
  const state = await accounts.handleRedirect("https://game.example.invalid/play?code=good-code");
  verifierUsed.push(srv2.calls.find((x) => x.path === "/auth/v1/token?grant_type=pkce").body.code_verifier);
  const { createHash } = await import("node:crypto");
  assert.equal(createHash("sha256").update(verifierUsed[0]).digest("base64url"), u.searchParams.get("code_challenge"), "the challenge is the S256 of the verifier");
  assert.equal(state.loginId, LOGIN);
});

test("guest: signInAsGuest links as signup; upgradeGuest with email and password sends PKCE and the redirect, keeps the account; a provider upgrade links an identity", async () => {
  const srv = server(), client = fakeClient();
  const { accounts, opened } = make(srv, { client });
  const g = await accounts.signInAsGuest();
  assert.deepEqual(g, { loginId: GUEST, accountId: "acc_guest", handle: "player_one", guest: true });
  assert.equal(srv.calls.find((x) => x.path === "/rest/v1/rpc/link_game").body.p_source, "signup");
  assert.deepEqual(srv.calls.find((x) => x.path === "/auth/v1/signup").body, { data: { created_via: "app:app_fixture1" } });
  // a provider upgrade asks for the link address with the guest's token, then leaves the page
  const r = await accounts.upgradeGuest({ provider: "discord", redirectTo: "https://game.example.invalid/play" });
  assert.equal(r.url, "https://provider.example.invalid/consent"); assert.deepEqual(opened, ["https://provider.example.invalid/consent"]);
  const ask = srv.calls.find((x) => x.path.startsWith("/auth/v1/user/identities/authorize"));
  assert.equal(ask.headers.authorization, "Bearer at_" + GUEST); assert.match(ask.url, /skip_http_redirect=true/); assert.match(ask.url, /code_challenge_method=s256/);
  // email and password: the guest is updated in place, refreshed, then linked
  const up = await accounts.upgradeGuest({ email: "kept@example.invalid", password: "a-password" });
  assert.deepEqual(up, { status: "signed_in" });
  const puts = srv.calls.filter((x) => x.method === "PUT"), put = puts[0];
  assert.equal(puts.length, 2, "email first, then the password");
  assert.equal(put.body.email, "kept@example.invalid"); assert.equal(put.body.password, undefined);
  assert.deepEqual(puts[1].body, { password: "a-password" });
  assert.equal(put.body.code_challenge_method, "s256"); assert.ok(put.body.code_challenge.length >= 43);
  assert.match(put.url, /\/auth\/v1\/user\?redirect_to=https%3A%2F%2Fgame\.example\.invalid%2Fplay$/);
  assert.equal(put.headers.authorization, "Bearer at_" + GUEST);
  assert.ok(srv.calls.some((x) => x.path === "/auth/v1/token?grant_type=refresh_token"));
  assert.ok(!client.seen.some((x) => x[0] === "reset"), "the same person: the client is not reset");
  await assert.rejects(make(server()).accounts.upgradeGuest({ email: "a@example.invalid", password: "x" }), { code: "not_guest" });
});

test("upgradeGuest confirmation: no password until confirmed; the code is exchanged and linked as a sign-up; then setPassword", async () => {
  const srv = server({ "PUT /auth/v1/user": (b) => [200, b.email ? { id: GUEST, email: "", new_email: b.email, is_anonymous: true } : { id: GUEST, email: "kept@example.invalid" }],
    "POST /auth/v1/token?grant_type=pkce": () => [200, sessionFor(GUEST, { email: "kept@example.invalid" })] });
  const { accounts, storage } = make(srv);
  await accounts.signInAsGuest();
  assert.deepEqual(await accounts.upgradeGuest({ email: "kept@example.invalid", password: "a-password" }), { status: "check_email" });
  assert.equal(srv.calls.filter((x) => x.method === "PUT").length, 1, "no password before the address is confirmed");
  assert.ok(!JSON.stringify([...storage.m.values()]).includes("a-password"), "the password is never stored");
  const s = await accounts.handleRedirect("https://game.example.invalid/play?code=c1");
  assert.equal(s.loginId, GUEST);
  await accounts.setPassword("a-password");
  const last = srv.calls.filter((x) => x.method === "PUT").at(-1);
  assert.deepEqual(last.body, { password: "a-password" }); assert.match(last.headers.authorization, /^Bearer at_/);
  await assert.rejects(make(server()).accounts.setPassword("x"), { code: "not_signed_in" });
  await assert.rejects(accounts.setPassword(""), { code: "password_required" });
  assert.equal(srv.calls.filter((x) => x.path === "/rest/v1/rpc/link_game").at(-1).body.p_source, "signup");
});

test("upgradeGuest: check_email while the new address waits for confirmation, and no onChange", async () => {
  const srv = server({ "PUT /auth/v1/user": (b) => [200, { id: GUEST, email: "", new_email: b.email, is_anonymous: true }] });
  const { accounts } = make(srv);
  await accounts.signInAsGuest();
  let fired = 0; accounts.onChange(() => fired++);
  assert.deepEqual(await accounts.upgradeGuest({ email: "kept@example.invalid", password: "a-password" }), { status: "check_email" });
  assert.equal(fired, 0); assert.equal(accounts.current().guest, true);
});

test("signOut: logs out on the server, clears the session, resets the client and fires onChange with null", async () => {
  const srv = server(), client = fakeClient();
  const { accounts, storage } = make(srv, { client });
  await accounts.signInWithPassword("player@example.invalid", "right-password");
  const seen = []; accounts.onChange((s) => seen.push(s));
  await accounts.signOut();
  assert.equal(srv.calls.at(-1).path, "/auth/v1/logout"); assert.equal(srv.calls.at(-1).headers.authorization, "Bearer at_" + LOGIN);
  assert.deepEqual(seen, [null]); assert.equal(accounts.current(), null); assert.equal(await accounts.accessToken(), null);
  assert.deepEqual(client.seen.slice(-2), [["setLogin", null], ["reset"]]);
  assert.equal([...storage.m.keys()].filter((k) => k.startsWith("danboru-auth:")).length, 0);
  const offline = make(server({ "POST /auth/v1/logout": () => { throw new Error("offline"); } }));
  await offline.accounts.signInWithPassword("player@example.invalid", "right-password");
  await offline.accounts.signOut(); assert.equal(offline.accounts.current(), null);
});

test("refresh and accessToken: an expiring token is refreshed; a dead refresh token signs the player out", async () => {
  const srv = server({ "POST /auth/v1/token?grant_type=password": (b) => [200, sessionFor(LOGIN, { email: b.email, expiresAt: nowS() + 10 })] });
  const { accounts } = make(srv);
  await accounts.signInWithPassword("player@example.invalid", "right-password");
  assert.equal(await accounts.accessToken(), "at_" + LOGIN + "_2", "refreshed: it expired within a minute");
  assert.equal((await accounts.refresh()).loginId, LOGIN);
  const dead = server({ "POST /auth/v1/token?grant_type=refresh_token": () => [400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }] });
  const d = make(dead).accounts, seen = [];
  await d.signInWithPassword("player@example.invalid", "right-password");
  d.onChange((s) => seen.push(s));
  await assert.rejects(d.refresh(), { message: "You were signed out. Sign in again." });
  assert.deepEqual(seen, [null]); assert.equal(await d.accessToken(), null); assert.equal(d.current(), null);
  await assert.rejects(d.refresh(), { message: "Sign in first." });
});

test("a stored session is restored on a new page: current() at once, the client set in step, no onChange", async () => {
  const srv = server(), storage = memory();
  const first = make(srv, { storage }).accounts;
  await first.signInWithPassword("player@example.invalid", "right-password");
  const client = fakeClient();
  const again = make(srv, { storage, client }).accounts;
  assert.equal(again.current().accountId, "acc_main");
  assert.deepEqual(client.seen, [["setLogin", LOGIN], ["identify", "acc_main"]]);
  let fired = 0; again.onChange(() => fired++);
  assert.equal(await again.handleRedirect("https://game.example.invalid/play"), null); assert.equal(fired, 0);
});

test("merge: a guest who signs in with a password makes a ticket while still the guest, then the existing account claims it", async () => {
  const srv = server({ "POST /rest/v1/rpc/preview_merge": () => [200, [{ app_key: "app_fixture1", default_strategy: "rules", existing: { p: 1 }, guest: { p: 2 } }]] }), client = fakeClient();
  const asked = [];
  const { accounts, storage } = make(srv, { client, mergePrompt: async (p) => { asked.push(p); return { app_fixture1: "guest" }; } });
  await accounts.signInAsGuest();
  const s = await accounts.signInWithPassword("player@example.invalid", "right-password");
  assert.deepEqual(s, { status: "signed_in" });
  assert.equal(srv.log.find((x) => x.startsWith("create_merge_ticket")), "create_merge_ticket:Bearer at_" + GUEST, "the ticket is made as the guest");
  assert.equal(srv.log.find((x) => x.startsWith("claim_merge")), 'claim_merge:Bearer at_' + LOGIN + ':{"p_ticket":"tkt_1","p_choices":{"app_fixture1":"guest"}}');
  assert.deepEqual(asked[0].apps[0], { appKey: "app_fixture1", defaultStrategy: "rules", existing: { p: 1 }, guest: { p: 2 } });
  assert.equal(accounts.current().accountId, "acc_main");
  assert.ok(!client.seen.some((x) => x[0] === "reset"), "the guest's own play is not cut off from the account it merges into");
  assert.ok(![...storage.m.keys()].some((k) => k.endsWith(":merge")));
  await assert.rejects(make(server(), {}).accounts.signInWithPassword("player@example.invalid", "wrong"), { code: "invalid_credentials" });
});

test("merge: a failed claim restores the guest session; a wrong password keeps the guest and drops the ticket", async () => {
  const srv = server({ "POST /rest/v1/rpc/claim_merge": () => [500, { message: "boom" }] });
  const { accounts, storage } = make(srv);
  await accounts.signInAsGuest();
  await assert.rejects(accounts.signInWithPassword("player@example.invalid", "right-password"), { message: "The sign-in server had a problem. Try again in a moment." });
  assert.ok(srv.calls.some((c) => c.path === "/auth/v1/logout?scope=local" && c.headers.authorization === "Bearer at_" + LOGIN), "the existing account's new session is dropped on this device");
  assert.equal(accounts.current().loginId, GUEST); assert.equal(accounts.current().guest, true);
  assert.ok(![...storage.m.keys()].some((k) => k.endsWith(":merge")));
  await assert.rejects(accounts.signInWithPassword("player@example.invalid", "wrong"), { code: "invalid_credentials" });
  assert.equal(accounts.current().loginId, GUEST);
  assert.ok(![...storage.m.keys()].some((k) => k.endsWith(":merge")));
});

test("merge: a magic link sent by a guest carries the ticket and merges on return", async () => {
  const srv = server();
  const { accounts } = make(srv);
  await accounts.signInAsGuest();
  await accounts.sendMagicLink("player@example.invalid");
  assert.ok(srv.log.some((x) => x === "create_merge_ticket:Bearer at_" + GUEST));
  const s = await accounts.handleRedirect("https://game.example.invalid/play?code=good-code");
  assert.equal(s.accountId, "acc_main");
  assert.ok(srv.log.some((x) => x.startsWith("claim_merge:Bearer at_" + LOGIN)));
});

test("a guest with existingAccount: true signs in to the provider's existing account and merges, instead of linking", async () => {
  const srv = server();
  const { accounts, opened } = make(srv);
  await accounts.signInAsGuest();
  const r = await accounts.signInWithProvider("google", { existingAccount: true });
  assert.match(r.url, /\/auth\/v1\/authorize\?provider=google/); assert.equal(opened[0], r.url);
  assert.ok(!srv.calls.some((c) => c.path.startsWith("/auth/v1/user/identities")), "not the link path");
  const s = await accounts.handleRedirect("https://game.example.invalid/play?code=good-code");
  assert.equal(s.loginId, LOGIN);
  assert.ok(srv.log.some((x) => x.startsWith("claim_merge")));
});

test("a merge left unfinished by a closed page is settled on the next load", async () => {
  const storage = memory();
  const srv = server({ "POST /rest/v1/rpc/claim_merge": () => { throw new Error("page closed"); } });
  const first = make(srv, { storage }).accounts;
  await first.signInAsGuest();
  await assert.rejects(first.signInWithPassword("player@example.invalid", "right-password"));
  // simulate a page closed after the sign-in but before the claim: the existing account's session and the merge record on disk
  storage.setItem("danboru-auth:app_fixture1:merge", JSON.stringify({ guest: { access_token: "at_" + GUEST, refresh_token: "rt_" + GUEST, expires_at: nowS() + 3600, user: { id: GUEST, is_anonymous: true } }, ticket: "tkt_1" }));
  storage.setItem("danboru-auth:app_fixture1:session", JSON.stringify({ access_token: "at_" + LOGIN, refresh_token: "rt_" + LOGIN, expires_at: nowS() + 3600, user: { id: LOGIN } }));
  const srv2 = server();
  const again = make(srv2, { storage }).accounts;
  assert.equal(await again.handleRedirect("https://game.example.invalid/play"), null);
  assert.ok(srv2.log.some((x) => x.startsWith("claim_merge")), "no progress on both sides: claimed without asking");
  assert.equal(again.current().accountId, "acc_main");
  assert.equal(storage.getItem("danboru-auth:app_fixture1:merge"), null);
});

test("a different person signing in without signing out first resets the Danboru client before the new login is set", async () => {
  const srv = server({ "POST /auth/v1/token?grant_type=password": (b) => [200, sessionFor(b.email === "a@example.invalid" ? LOGIN : "33333333-3333-4333-8333-333333333333", { email: b.email })] });
  const client = fakeClient();
  const { accounts } = make(srv, { client });
  await accounts.signInWithPassword("a@example.invalid", "p");
  client.seen.length = 0;
  await accounts.signInWithPassword("b@example.invalid", "p");
  assert.deepEqual(client.seen.slice(0, 2), [["setLogin", null], ["reset"]]);
  assert.equal(client.seen[2][1], "33333333-3333-4333-8333-333333333333");
});

test("signUpWithPassword leaves no pending sign-in behind when the server refuses it", async () => {
  const srv = server({ "POST /auth/v1/signup": () => [422, { error_code: "weak_password", msg: "Password should be at least 6 characters" }] });
  const { accounts, storage } = make(srv);
  await assert.rejects(accounts.signUpWithPassword("new@example.invalid", "a"), { message: "This password is too weak. Use a longer one." });
  assert.ok(![...storage.m.keys()].some((k) => k.endsWith(":pending")));
});

test("several tabs: a token another tab refreshed is reused, not refreshed again; refresh_token_already_used keeps the other tab's session; storage events are followed", async () => {
  const storage = memory(), target = new EventTarget();
  const srv = server({ "POST /auth/v1/token?grant_type=password": (b) => [200, sessionFor(LOGIN, { email: b.email, expiresAt: nowS() + 10 })],
    "POST /auth/v1/token?grant_type=refresh_token": () => [200, sessionFor(LOGIN, { n: "_2", expiresAt: nowS() + 10 })] });   /* every token is about to expire */
  const lockNames = [];
  const locks = { request: async (name, fn) => { lockNames.push(name); return fn(); } };
  const a = make(srv, { storage, locks }).accounts;
  await a.signInWithPassword("player@example.invalid", "right-password");   /* its token is about to expire */
  // the other tab refreshed: a newer session for the same login is in storage
  const other = { ...JSON.parse(storage.getItem("danboru-auth:app_fixture1:session")), access_token: "at_other_tab", refresh_token: "rt_other_tab", expires_at: nowS() + 3600 };
  storage.setItem("danboru-auth:app_fixture1:session", JSON.stringify(other));
  const before = srv.calls.length;
  assert.equal(await a.accessToken(), "at_other_tab");
  assert.equal(srv.calls.slice(before).filter((c) => c.path.includes("refresh_token")).length, 0);
  assert.ok(lockNames.includes("danboru-auth:app_fixture1:refresh"));
  // a race lost on the server: the stale token is refused as already used, but storage has the winner's
  const race = server({ "POST /auth/v1/token?grant_type=refresh_token": () => { storage.setItem("danboru-auth:app_fixture1:session", JSON.stringify({ ...other, access_token: "at_winner", refresh_token: "rt_winner" })); return [400, { error_code: "refresh_token_already_used", msg: "Invalid Refresh Token: Already Used" }]; } });
  const b = make(race, { storage, locks: null }).accounts;
  assert.equal((await b.refresh()).loginId, LOGIN);
  assert.equal(await b.accessToken(), "at_winner"); assert.ok(storage.getItem("danboru-auth:app_fixture1:session"), "shared storage is not wiped");
  // storage events: another tab signs out, then signs a different person in
  const client = fakeClient();
  const c = make(srv, { storage, window: target, client }).accounts;
  const seen = []; c.onChange((s) => seen.push(s && s.loginId));
  storage.removeItem("danboru-auth:app_fixture1:session"); storage.removeItem("danboru-auth:app_fixture1:account");
  target.dispatchEvent(Object.assign(new Event("storage"), { key: "danboru-auth:app_fixture1:session" }));
  assert.deepEqual(seen, [null]); assert.equal(c.current(), null); assert.deepEqual(client.seen.slice(-2), [["setLogin", null], ["reset"]]);
  storage.setItem("danboru-auth:app_fixture1:session", JSON.stringify(sessionFor(GUEST, { anon: true })));
  target.dispatchEvent(Object.assign(new Event("storage"), { key: "danboru-auth:app_fixture1:session" }));
  assert.deepEqual(seen, [null], "no onChange until the other tab has linked the account");
  storage.setItem("danboru-auth:app_fixture1:account", JSON.stringify({ loginId: GUEST, accountId: "acc_guest", handle: null, guest: true }));
  target.dispatchEvent(Object.assign(new Event("storage"), { key: "danboru-auth:app_fixture1:account" }));
  assert.deepEqual(seen, [null, GUEST]); assert.deepEqual(client.seen.slice(-2), [["setLogin", GUEST], ["identify", "acc_guest"]]);
  target.dispatchEvent(Object.assign(new Event("storage"), { key: "other-app:key" }));
  assert.equal(seen.length, 2);
  c.destroy();
});
