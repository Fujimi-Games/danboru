using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace Fujimi.Danboru.Tests
{
    /// <summary>Answers by URL: each request goes to Handle(method, url, body); records every call.</summary>
    sealed class AuthFake : IHttpTransport
    {
        public List<(string Method, string Url, Dictionary<string, string> Headers, string Body)> Calls = new();
        public Func<string, string, string, HttpResult> Handle;
        public Action<string> OnCall;
        public Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            Calls.Add((method, url, new Dictionary<string, string>(headers), body));
            OnCall?.Invoke(url);
            return Task.FromResult(Handle(method, url, body) ?? new HttpResult(200, "{}"));
        }
        public bool Called(string part) => Calls.Any(c => c.Url.Contains(part));
        public (string Method, string Url, Dictionary<string, string> Headers, string Body) Last(string part) => Calls.Last(c => c.Url.Contains(part));
    }

    /// <summary>The 0.7.0 sign-in methods, the linked login id, and the runtime following the account, against fakes.</summary>
    static class AccountsTests
    {
        static Action<string, bool, string> Check;
        const string Api = "http://h.test", Ret = "gj-app-x://auth";
        const string U1 = "11111111-1111-4111-8111-111111111111", G1 = "22222222-2222-4222-8222-222222222222";

        static string SettingsJson(bool email, bool anon, params string[] providers)
        {
            var ext = new List<string> { "\"anonymous_users\":" + (anon ? "true" : "false"), "\"email\":" + (email ? "true" : "false"), "\"phone\":true", "\"github\":false" };
            ext.AddRange(providers.Select(p => "\"" + p + "\":true"));
            return "{\"external\":{" + string.Join(",", ext) + "},\"disable_signup\":false,\"mailer_autoconfirm\":false}";
        }
        static string Token(string user, bool anon) => "{\"access_token\":\"A-" + user + "\",\"refresh_token\":\"R-" + user + "\",\"expires_in\":3600,\"user\":{\"id\":\"" + user + "\",\"is_anonymous\":" + (anon ? "true" : "false") + ",\"created_at\":\"2020-01-01T00:00:00Z\"}}";
        static string Account(string id, string status) => "{\"account_id\":\"" + id + "\",\"status\":\"" + status + "\"}";

        /// <summary>A server stand-in for the auth and account calls; settings, sign-in replies and failures are set per test.</summary>
        static AuthFake Server(string settings = null, string user = U1, bool anon = false, Func<string, string, string, HttpResult> before = null)
        {
            var f = new AuthFake();
            f.Handle = (m, url, body) =>
            {
                var r = before?.Invoke(m, url, body);
                if (r != null) return r;
                if (url.Contains("/auth/v1/settings")) return new HttpResult(200, settings ?? SettingsJson(true, true, "google"));
                if (url.Contains("/auth/v1/token") || url.Contains("/auth/v1/signup")) return new HttpResult(200, Token(user, anon));
                if (url.Contains("/rpc/get_my_account")) return new HttpResult(200, Account("acc_" + user.Substring(0, 4), anon ? "guest" : "active"));
                if (url.Contains("/rpc/my_login_methods")) return new HttpResult(200, "[]");
                if (url.Contains("/rpc/create_merge_ticket")) return new HttpResult(200, "\"ticket-1\"");
                if (url.Contains("/rpc/preview_merge")) return new HttpResult(200, "[]");
                if (url.Contains("/auth/v1/user/identities/authorize")) return new HttpResult(200, "{\"url\":\"https://provider.test/authorize?x=1\"}");
                return new HttpResult(200, "{}");
            };
            return f;
        }

        static GJClient Client(AuthFake f, MemorySessionStore st = null, List<string> opened = null)
        {
            return new GJClient(new GJConfig { ApiUrl = Api, AnonKey = "k", AppKey = "app_x", RedirectUrl = Ret, OpenUrl = opened == null ? null : (Action<string>)opened.Add }, f, st ?? new MemorySessionStore());
        }

        static string GuestSession(string user) => "{\"access\":\"A-" + user + "\",\"refresh\":\"R-" + user + "\",\"user_id\":\"" + user + "\",\"expires_at\":99999999999,\"anon\":true}";

        static async Task<GJException> Throws(Func<Task> f) { try { await f(); return null; } catch (GJException e) { return e; } }

        public static async Task Run(Action<string, bool, string> check)
        {
            Check = check;
            await MethodsFromSettings();
            await PasswordSignIn();
            await SignUp();
            await MagicLink();
            await Providers();
            await Upgrades();
            await LinkTiming();
            await FacadeFollowsAccount();
            await ReviewFixes();
        }

        static async Task ReviewFixes()
        {
            // the server's text stays off the player's message
            var weak = Server(before: (m, url, b) => url.Contains("/auth/v1/signup") ? new HttpResult(422, "{\"code\":422,\"error_code\":\"weak_password\",\"msg\":\"Password should contain at least one character of each: abc\"}") : null);
            var e = await Throws(() => Client(weak).Account.SignUpWithPassword("w@example.test", "x"));
            Check("review: weak_password gives a player sentence without the server's text", e != null && e.Code == "weak_password" && e.Message.StartsWith("This password is too weak.") && !e.Message.Contains("abc")
                && e.ServerMessage == "Password should contain at least one character of each: abc", e?.Message);
            var anonPw = Server(before: (m, url, b) => m == "PUT" ? new HttpResult(422, "{\"code\":422,\"error_code\":\"validation_failed\",\"msg\":\"Updating password of an anonymous user without an email or phone is not allowed\"}") : null);
            var ast = new MemorySessionStore(); ast.Set("gj.session", GuestSession(G1));
            e = await Throws(() => Client(anonPw, ast).Account.SetPassword("pw-123456"));
            Check("review: a password on a guest without email reads as such, not as a bad email", e != null && e.Message.StartsWith("Add an email address first"), e?.Message);
            var pst = new MemorySessionStore(); pst.Set("gj.session", GuestSession(G1)); pst.Set("gj.accounts", "{\"app_x|" + G1 + "\":{\"account_id\":\"acc_g\"}}");
            var pf = Server(user: G1);
            await Client(pf, pst).Account.SetPassword("pw-123456");
            Check("review: SetPassword sends only the password", pf.Last("/auth/v1/user").Method == "PUT" && pf.Last("/auth/v1/user").Body == "{\"password\":\"pw-123456\"}", pf.Last("/auth/v1/user").Body);

            // no return link: a GJException, not ArgumentNullException
            GJClient NoReturn(AuthFake f, MemorySessionStore st = null) => new GJClient(new GJConfig { ApiUrl = Api, AnonKey = "k", AppKey = "app_x", RedirectUrl = null }, f, st ?? new MemorySessionStore());
            var nf = Server();
            Exception any = null;
            try { await NoReturn(nf).Account.SignInWithProvider("google"); } catch (Exception x) { any = x; }
            Check("review: provider sign-in without a return link gives GJException no_return_link", any is GJException g1 && g1.Code == "no_return_link", any?.GetType().Name + " " + any?.Message);
            var gst = new MemorySessionStore(); gst.Set("gj.session", GuestSession(G1));
            any = null;
            try { await NoReturn(Server(), gst).Account.Link("google"); } catch (Exception x) { any = x; }
            Check("review: Link without a return link gives GJException no_return_link", any is GJException g2 && g2.Code == "no_return_link", any?.GetType().Name + " " + any?.Message);
            var mf = Server(); var mst = new MemorySessionStore();
            any = null;
            try { await NoReturn(mf, mst).Account.SendMagicLink("m@example.test"); } catch (Exception x) { any = x; }
            Check("review: a magic link without a return link is refused before anything is sent", any is GJException g3 && g3.Code == "no_return_link" && !mf.Called("/otp") && mst.Get(GJClient.PendingKey) == null, any?.Message);

            // the caller's options are not changed; sign-out gives a new anonymous id
            var router = new Router();
            var opts = new DanboruOptions { ApiUrl = Api, PublicApiKey = "pk", AppKey = "app_x", Platform = "pc", AppVersion = "1", DefaultPurpose = "play_data", NoticeVersion = "n1", FlushIntervalSeconds = 0,
                Purposes = new List<DanboruPurpose> { new DanboruPurpose("play_data") } };
            Danboru.Shutdown();
            GJ.Init(new GJConfig { ApiUrl = Api, AnonKey = "k", AppKey = "app_x", RedirectUrl = Ret }, Server(), new MemorySessionStore());
            Danboru.Init(opts, router, new MemorySessionStore(), new FakeClock());
            Check("review: Danboru.Init leaves the caller's options unchanged", opts.AccessToken == null, "");
            Danboru.Grant("play_data");
            string anonBefore = Danboru.Client.AnonymousId;
            await Danboru.SignInWithPassword("p@example.test", "pw");
            Check("review: signing in keeps the anonymous id (the same person)", Danboru.Client.AnonymousId == anonBefore, "");
            Danboru.Track("as_player");
            await Danboru.SignOut();
            string anonAfter = Danboru.Client.AnonymousId;
            Danboru.Track("next_person");
            await Danboru.Flush();
            var ev = router.Events();
            var a = ev.First(x => GJJson.Str(x, "key") == "as_player"); var b2 = ev.First(x => GJJson.Str(x, "key") == "next_person");
            Check("review: sign-out resets the runtime: new anonymous id, no login, a new session", anonAfter != anonBefore && GJJson.Str(b2, "actor_id") == anonAfter && GJJson.Str(a, "actor_id") == anonBefore
                && GJJson.Str(b2, "login_id") == null && GJJson.Str(a, "session_id") != GJJson.Str(b2, "session_id"), GJJson.Write(b2));
            Check("review: sign-out ends the old session and starts a new one", ev.Any(x => GJJson.Str(x, "key") == "$session_end") && ev.Count(x => GJJson.Str(x, "key") == "$session_start") >= 2, "");
            await Danboru.SignOut();
            Check("review: signing out again does not reset twice", Danboru.Client.AnonymousId == anonAfter, "");
            Danboru.Shutdown();
        }

        static async Task MethodsFromSettings()
        {
            var f = Server(SettingsJson(true, true, "google", "discord"));
            var m = await Client(f).Account.Methods();
            var call = f.Last("/auth/v1/settings");
            Check("0.7.0: Methods reads GET /auth/v1/settings with the public key", call.Method == "GET" && call.Url == Api + "/auth/v1/settings" && call.Headers["apikey"] == "k" && call.Headers["Authorization"] == "Bearer k", call.Url);
            Check("0.7.0: Methods: email gives password and magic link, anonymous_users gives guest", m.Password && m.MagicLink && m.Guest && m.SignUp, "");
            Check("0.7.0: Methods lists only switched-on providers, not email, phone or anonymous", string.Join(",", m.Providers) == "google,discord", string.Join(",", m.Providers));
            var off = await Client(Server(SettingsJson(false, false))).Account.Methods();
            Check("0.7.0: Methods with everything off", !off.Password && !off.MagicLink && !off.Guest && off.Providers.Count == 0, "");
        }

        static async Task PasswordSignIn()
        {
            var f = Server();
            var c = Client(f);
            var fired = new List<string>();
            c.Account.Changed += i => fired.Add(i?.LoginId + "/" + i?.AccountId);
            var info = await c.Account.SignInWithPassword("p@example.test", "pw-123456");
            var tok = f.Last("grant_type=password");
            var body = GJJson.Obj(GJJson.Parse(tok.Body));
            Check("0.7.0: SignInWithPassword uses the password grant", tok.Method == "POST" && tok.Url == Api + "/auth/v1/token?grant_type=password" && (string)body["email"] == "p@example.test" && (string)body["password"] == "pw-123456", tok.Url);
            Check("0.7.0: SignInWithPassword links the game (source login)", f.Last("/rpc/link_game").Body.Contains("\"p_source\":\"login\""), f.Last("/rpc/link_game").Body);
            Check("0.7.0: LoginId and AccountId are public after sign-in", c.Account.LoginId == U1 && c.Account.AccountId == "acc_1111" && info.LoginId == U1, c.Account.LoginId + " " + c.Account.AccountId);
            Check("0.7.0: Changed fires once with LoginId", fired.Count == 1 && fired[0] == U1 + "/acc_1111", string.Join(",", fired));

            var bad = Server(before: (m, url, b) => url.Contains("grant_type=password") ? new HttpResult(400, "{\"code\":400,\"error_code\":\"invalid_credentials\",\"msg\":\"Invalid login credentials\"}") : null);
            var cb = Client(bad);
            var e = await Throws(() => cb.Account.SignInWithPassword("p@example.test", "wrong"));
            Check("0.7.0: a wrong password gives a plain message and keeps the server code", e != null && e.Code == "invalid_credentials" && e.Message == "Email or password is wrong." && e.HttpStatus == 400, e?.ToString());
            Check("0.7.0: a failed sign-in leaves no login", cb.Account.LoginId == null && cb.Account.Current == null, "");

            var old = Server(before: (m, url, b) => url.Contains("grant_type=password") ? new HttpResult(400, "{\"error\":\"invalid_grant\",\"error_description\":\"Invalid login credentials\"}") : null);
            e = await Throws(() => Client(old).Account.SignInWithPassword("p@example.test", "wrong"));
            Check("0.7.0: an older server's invalid_grant also reads as a wrong password", e != null && e.Message == "Email or password is wrong.", e?.ToString());

            var off = Server(before: (m, url, b) => url.Contains("grant_type=password") ? new HttpResult(422, "{\"code\":422,\"error_code\":\"email_provider_disabled\",\"msg\":\"Email logins are disabled\"}") : null);
            e = await Throws(() => Client(off).Account.SignInWithPassword("p@example.test", "pw"));
            Check("0.7.0: a method that is off says so", e != null && e.Message == "This sign-in method is not switched on.", e?.ToString());

            var g = Server(before: (m, url, b) => url.Contains("/auth/v1/signup") ? new HttpResult(422, "{\"code\":422,\"error_code\":\"anonymous_provider_disabled\",\"msg\":\"Anonymous sign-ins are disabled\"}") : null);
            e = await Throws(() => Client(g).Account.SignInAsGuest());
            Check("0.7.0: SignInAsGuest with guests off says the method is off", e != null && e.Code == "anonymous_provider_disabled" && e.Message == "This sign-in method is not switched on.", e?.ToString());
            var gs = Server(user: G1, anon: true);
            var gc = Client(gs);
            await gc.Account.SignInAsGuest();
            Check("0.7.0: SignInAsGuest signs up anonymously and links (source signup)", gs.Called("/auth/v1/signup") && gs.Last("/rpc/link_game").Body.Contains("\"p_source\":\"signup\"") && gc.Account.LoginId == G1, gc.Account.LoginId);
        }

        static async Task SignUp()
        {
            // confirmation on: no session comes back
            var f = Server(before: (m, url, b) => url.Contains("/auth/v1/signup") ? new HttpResult(200, "{\"id\":\"" + U1 + "\",\"email\":\"n@example.test\",\"confirmation_sent_at\":\"2026-11-26T00:00:00Z\"}") : null);
            var st = new MemorySessionStore();
            var c = Client(f, st);
            var fired = 0; c.Account.Changed += _ => fired++;
            var status = await c.Account.SignUpWithPassword("n@example.test", "pw-123456");
            var call = f.Last("/auth/v1/signup");
            var body = GJJson.Obj(GJJson.Parse(call.Body));
            var pending = GJJson.Obj(GJJson.Parse(st.Get(GJClient.PendingKey) ?? "null"));
            Check("0.7.0: SignUpWithPassword with confirmation on returns CheckEmail", status == SignInStatus.CheckEmail && c.Account.LoginId == null && !f.Called("link_game") && fired == 0, status.ToString());
            Check("0.7.0: sign-up sends the return link and a PKCE challenge", call.Url == Api + "/auth/v1/signup?redirect_to=" + Uri.EscapeDataString(Ret)
                && (string)body["code_challenge_method"] == "s256" && pending != null && (string)body["code_challenge"] == GJPkce.Challenge((string)pending["verifier"]) && (string)pending["mode"] == "signin", call.Url);
            // the confirmation link returns with a code
            await c.Account.HandleCallback(Ret + "?code=conf-1");
            Check("0.7.0: the confirmation return signs in and links", c.Account.LoginId == U1 && f.Called("grant_type=pkce") && fired == 1, c.Account.LoginId);

            // confirmation off: signed in at once
            var f2 = Server();
            var c2 = Client(f2);
            var s2 = await c2.Account.SignUpWithPassword("n2@example.test", "pw-123456");
            Check("0.7.0: SignUpWithPassword with confirmation off signs in (source signup)", s2 == SignInStatus.SignedIn && c2.Account.LoginId == U1 && f2.Last("/rpc/link_game").Body.Contains("\"p_source\":\"signup\""), s2.ToString());

            var dup = Server(before: (m, url, b) => url.Contains("/auth/v1/signup") ? new HttpResult(422, "{\"code\":422,\"error_code\":\"user_already_exists\",\"msg\":\"User already registered\"}") : null);
            var e = await Throws(() => Client(dup).Account.SignUpWithPassword("n@example.test", "pw-123456"));
            Check("0.7.0: signing up an existing email gives a plain message", e != null && e.Code == "user_already_exists" && e.Message.StartsWith("An account with this email already exists"), e?.ToString());
        }

        static async Task MagicLink()
        {
            var f = Server();
            var st = new MemorySessionStore();
            var c = Client(f, st);
            await c.Account.SendMagicLink("m@example.test");
            var call = f.Last("/auth/v1/otp");
            var body = GJJson.Obj(GJJson.Parse(call.Body));
            var pending = GJJson.Obj(GJJson.Parse(st.Get(GJClient.PendingKey) ?? "null"));
            Check("0.7.0: SendMagicLink posts /auth/v1/otp with the return link", call.Method == "POST" && call.Url == Api + "/auth/v1/otp?redirect_to=" + Uri.EscapeDataString(Ret) && (string)body["email"] == "m@example.test" && (bool)body["create_user"], call.Url);
            Check("0.7.0: SendMagicLink uses PKCE and keeps the verifier", pending != null && (string)pending["mode"] == "signin" && (string)body["code_challenge"] == GJPkce.Challenge((string)pending["verifier"]), st.Get(GJClient.PendingKey));
            Check("0.7.0: SendMagicLink does not sign in by itself", c.Account.LoginId == null && !f.Called("link_game"), "");
            await c.Account.HandleCallback(Ret + "?code=ml-1");
            var ex = GJJson.Obj(GJJson.Parse(f.Last("grant_type=pkce").Body));
            Check("0.7.0: the magic-link return exchanges the code with the kept verifier and links", (string)ex["auth_code"] == "ml-1" && (string)ex["code_verifier"] == (string)pending["verifier"] && c.Account.LoginId == U1, c.Account.LoginId);

            // a guest: the link brings the guest's progress along (merge)
            var gst = new MemorySessionStore(); gst.Set("gj.session", GuestSession(G1)); gst.Set("gj.accounts", "{\"app_x|" + G1 + "\":{\"account_id\":\"acc_g\"}}");
            var gf = Server();
            await Client(gf, gst).Account.SendMagicLink("m@example.test");
            var gp = GJJson.Obj(GJJson.Parse(gst.Get(GJClient.PendingKey) ?? "null"));
            Check("0.7.0: a guest's magic link starts a merge with a ticket", gf.Called("/rpc/create_merge_ticket") && gp != null && (string)gp["mode"] == "merge" && (string)gp["ticket"] == "ticket-1", gst.Get(GJClient.PendingKey));

            var limit = Server(before: (m, url, b) => url.Contains("/auth/v1/otp") ? new HttpResult(429, "{\"code\":429,\"error_code\":\"over_email_send_rate_limit\",\"msg\":\"email rate limit exceeded\"}") : null);
            var lst = new MemorySessionStore();
            var e = await Throws(() => Client(limit, lst).Account.SendMagicLink("m@example.test"));
            Check("0.7.0: a refused magic link gives a plain message and keeps no pending sign-in", e != null && e.HttpStatus == 429 && e.Message.StartsWith("Too many attempts") && lst.Get(GJClient.PendingKey) == null, e?.ToString());
        }

        static async Task Providers()
        {
            var opened = new List<string>();
            var f = Server(SettingsJson(true, true, "google"));
            var c = Client(f, null, opened);
            var e = await Throws(() => c.Account.SignInWithProvider("discord"));
            Check("0.7.0: SignInWithProvider refuses a provider that is off, before opening anything", e != null && e.Code == "provider_disabled" && e.Message == "This sign-in method is not switched on." && opened.Count == 0, e?.ToString());
            string url = await c.Account.SignInWithProvider("google");
            var q = new Uri(url);
            Check("0.7.0: SignInWithProvider opens the PKCE authorize URL in the browser", opened.Count == 1 && opened[0] == url && q.AbsolutePath == "/auth/v1/authorize" && q.Query.Contains("provider=google")
                && q.Query.Contains("code_challenge_method=s256") && q.Query.Contains("redirect_to=" + Uri.EscapeDataString(Ret)), url);
            var none = Client(Server(SettingsJson(true, true, "google")));
            string u2 = await none.Account.SignInWithProvider("google");
            Check("0.7.0: without OpenUrl the URL is only returned", u2.Contains("provider=google"), u2);
        }

        static async Task Upgrades()
        {
            // email and password, confirmation off: same login, now full
            var st = new MemorySessionStore(); st.Set("gj.session", GuestSession(G1)); st.Set("gj.accounts", "{\"app_x|" + G1 + "\":{\"account_id\":\"acc_g\"}}");
            var f = Server(user: G1, before: (m, url, b) => m == "PUT" && url.Contains("/auth/v1/user") ? new HttpResult(200, "{\"id\":\"" + G1 + "\",\"email\":\"u@example.test\"}") : null);
            var c = Client(f, st);
            Check("0.7.0: a restored guest counts as linked", c.Account.LoginId == G1, c.Account.LoginId);
            var s = await c.Account.UpgradeGuest("u@example.test", "pw-123456");
            var put = f.Last("/auth/v1/user");
            Check("0.7.0: UpgradeGuest(email, password) updates the guest in place", s == SignInStatus.SignedIn && put.Method == "PUT" && put.Headers["Authorization"] == "Bearer A-" + G1 && c.Account.LoginId == G1
                && f.Called("grant_type=refresh_token") && f.Last("/rpc/link_game").Body.Contains("\"p_source\":\"signup\""), s.ToString());
            var puts = f.Calls.Where(x => x.Method == "PUT").ToList();
            Check("review: the guest gets its email first, then the password (a guest without email may not have one)", puts.Count == 2
                && puts[0].Body == "{\"email\":\"u@example.test\"}" && puts[1].Body == "{\"password\":\"pw-123456\"}", string.Join(" | ", puts.Select(x => x.Body)));

            // confirmation on: the server keeps the address as new_email
            var st2 = new MemorySessionStore(); st2.Set("gj.session", GuestSession(G1));
            var f2 = Server(user: G1, anon: true, before: (m, url, b) => m == "PUT" && url.Contains("/auth/v1/user") ? new HttpResult(200, "{\"id\":\"" + G1 + "\",\"email\":\"\",\"new_email\":\"u@example.test\"}") : null);
            var s2 = await Client(f2, st2).Account.UpgradeGuest("u@example.test", "pw-123456");
            Check("0.7.0: UpgradeGuest returns CheckEmail while the address waits for confirmation", s2 == SignInStatus.CheckEmail && !f2.Called("link_game") && !f2.Called("grant_type=refresh_token"), s2.ToString());
            Check("review: while the email waits, no password is sent", f2.Calls.Count(x => x.Method == "PUT") == 1 && !f2.Calls.Any(x => (x.Body ?? "").Contains("password")), "");

            // a provider: identity link, opened in the browser
            var opened = new List<string>();
            var st3 = new MemorySessionStore(); st3.Set("gj.session", GuestSession(G1));
            var f3 = Server(SettingsJson(true, true, "apple"), G1, true);
            string url = await Client(f3, st3, opened).Account.UpgradeGuest("apple");
            var link = f3.Last("/auth/v1/user/identities/authorize");
            Check("0.7.0: UpgradeGuest(provider) asks for an identity link and opens it", link.Url.Contains("provider=apple") && link.Url.Contains("skip_http_redirect=true") && opened.Count == 1 && url == "https://provider.test/authorize?x=1", link.Url);

            var full = Client(Server());
            await full.Account.SignInWithPassword("p@example.test", "pw");
            var e = await Throws(() => full.Account.UpgradeGuest("u@example.test", "pw"));
            Check("0.7.0: UpgradeGuest refuses a full account", e != null && e.Code == "not_guest", e?.ToString());
        }

        static async Task LinkTiming()
        {
            // while link_game runs, Current may already hold the new login, but LoginId and AccountId stay null
            string seenLogin = "unset", seenAccount = "unset"; bool currentSet = false;
            GJClient c = null;
            var f = Server(user: G1, anon: true);
            f.OnCall = url => { if (url.Contains("/rpc/link_game")) { seenLogin = c.Account.LoginId; seenAccount = c.Account.AccountId; currentSet = c.Account.Current != null; } };
            c = Client(f);
            await c.Account.SignInAsGuest();
            Check("0.7.0: LoginId and AccountId are null until the game is linked", seenLogin == null && seenAccount == null && currentSet, seenLogin + " " + seenAccount);

            // link_game fails for a login whose account is cached on the device: no Changed, no LoginId
            var st = new MemorySessionStore(); st.Set("gj.accounts", "{\"app_x|" + U1 + "\":{\"account_id\":\"acc_1111\"}}");
            var bad = Server(before: (m, url, b) => url.Contains("/rpc/link_game") ? new HttpResult(500, "{\"message\":\"down\"}") : null);
            var cb = Client(bad, st);
            int fired = 0; cb.Account.Changed += _ => fired++;
            var e = await Throws(() => cb.Account.SignInWithPassword("p@example.test", "pw"));
            Check("0.7.0: Changed does not fire when linking the game failed", e != null && fired == 0 && cb.Account.LoginId == null && cb.Account.Current != null, "fired=" + fired);
            var restarted = Client(Server(), st);
            Check("0.7.0: an unlinked session stays unlinked after a restart", restarted.Account.LoginId == null, restarted.Account.LoginId);
            var ok = Server();
            var again = Client(ok, st);
            int fired2 = 0; again.Account.Changed += _ => fired2++;
            await again.Account.SignInWithPassword("p@example.test", "pw");
            Check("0.7.0: the next sign-in links it and fires Changed", again.Account.LoginId == U1 && fired2 == 1, "fired=" + fired2);
        }

        static async Task FacadeFollowsAccount()
        {
            var router = new Router();
            var opts = new DanboruOptions { ApiUrl = Api, PublicApiKey = "pk", AppKey = "app_x", Platform = "pc", AppVersion = "1", DefaultPurpose = "play_data", NoticeVersion = "n1", FlushIntervalSeconds = 0,
                Purposes = new List<DanboruPurpose> { new DanboruPurpose("play_data") } };
            Danboru.Shutdown();
            Danboru.Init(opts, router, new MemorySessionStore(), new FakeClock());
            Danboru.Grant("play_data");
            var f = Server();
            GJ.Init(new GJConfig { ApiUrl = Api, AnonKey = "k", AppKey = "app_x", RedirectUrl = Ret }, f, new MemorySessionStore());
            Danboru.Track("before_sign_in");
            string inHandler = null;
            GJ.Account.Changed += i => { inHandler = Danboru.LoginId; Danboru.Track("in_changed"); };
            await Danboru.SignInWithPassword("p@example.test", "pw");
            Danboru.Track("after_sign_in");
            await Danboru.Flush();
            var ev = router.Events();
            string LoginOf(string key) { var e = ev.FirstOrDefault(x => GJJson.Str(x, "key") == key); return e == null ? "missing" : GJJson.Str(e, "login_id"); }
            Check("0.7.0: the facade sets the login before Changed handlers run", inHandler == U1 && LoginOf("in_changed") == U1, inHandler + " " + LoginOf("in_changed"));
            Check("0.7.0: events after sign-in carry the login; events before do not", LoginOf("after_sign_in") == U1 && LoginOf("before_sign_in") == null, LoginOf("after_sign_in") + " " + LoginOf("before_sign_in"));
            var ing = router.Calls.LastOrDefault(x => x.Fn == "ingest_events");
            Check("0.7.0: without its own AccessToken the runtime sends the player's token", ing.Headers != null && ing.Headers["Authorization"] == "Bearer A-" + U1, ing.Headers?["Authorization"]);

            await Danboru.SignOut();
            Danboru.Track("after_sign_out");
            await Danboru.Flush();
            ev = router.Events();
            Check("0.7.0: sign-out clears the login", LoginOf("after_sign_out") == null && Danboru.LoginId == null, LoginOf("after_sign_out"));

            // GJ restored with a linked session, Danboru started after it: the login is set at Danboru.Init
            var st = new MemorySessionStore(); st.Set("gj.session", GuestSession(G1));
            GJ.Init(new GJConfig { ApiUrl = Api, AnonKey = "k", AppKey = "app_x" }, Server(user: G1, anon: true), st);
            Danboru.Shutdown();
            var r2 = new Router();
            Danboru.Init(new DanboruOptions { ApiUrl = Api, PublicApiKey = "pk", AppKey = "app_x", Platform = "pc", AppVersion = "1", DefaultPurpose = "play_data", NoticeVersion = "n1", FlushIntervalSeconds = 0,
                Purposes = new List<DanboruPurpose> { new DanboruPurpose("play_data") } }, r2, new MemorySessionStore(), new FakeClock());
            Danboru.Grant("play_data");
            Danboru.Track("restored");
            await Danboru.Flush();
            var re = r2.Events().FirstOrDefault(x => GJJson.Str(x, "key") == "restored");
            Check("0.7.0: a restored sign-in is credited from Danboru.Init", re != null && GJJson.Str(re, "login_id") == G1, re == null ? "no event" : GJJson.Write(re));

            r2.Handle = (fn, b) => new HttpResult(200, fn == "network_achievements_list" ? "[{\"key\":\"a1\"}]" : "{}");
            var list = await Danboru.AchievementsList();
            Check("0.7.0: Danboru.AchievementsList passes through", list != null && list.Count == 1 && r2.Calls.Last().Fn == "network_achievements_list", list == null ? "null" : list.Count.ToString());
            Danboru.SetLogin(null);
            Danboru.Track("manual_null");
            await Danboru.Flush();
            Check("0.7.0: Danboru.SetLogin passes through", GJJson.Str(r2.Events().Last(), "login_id") == null, "");
            Danboru.Shutdown();
        }
    }
}
