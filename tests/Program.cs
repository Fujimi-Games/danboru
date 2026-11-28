using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;

namespace Fujimi.Danboru.Tests
{
    /// <summary>Real HTTP for the test host; counts requests.</summary>
    sealed class HttpClientTransport : IHttpTransport
    {
        static readonly HttpClient Http = new HttpClient();
        public List<string> Log = new List<string>();
        public async Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            Log.Add(method + " " + new Uri(url).PathAndQuery);
            var req = new HttpRequestMessage(new HttpMethod(method), url);
            foreach (var h in headers) if (h.Key != "Content-Type") req.Headers.TryAddWithoutValidation(h.Key, h.Value);
            if (body != null) req.Content = new StringContent(body, Encoding.UTF8, "application/json");
            var res = await Http.SendAsync(req);
            return new HttpResult((int)res.StatusCode, await res.Content.ReadAsStringAsync());
        }
    }

    /// <summary>Scripted fake: records requests, answers from a queue.</summary>
    sealed class FakeTransport : IHttpTransport
    {
        public List<(string Method, string Url, Dictionary<string, string> Headers, string Body)> Calls = new();
        public Queue<HttpResult> Replies = new();
        public HttpResult Default = new HttpResult(200, "null");
        public Action<string> OnCall;
        public Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            Calls.Add((method, url, new Dictionary<string, string>(headers), body));
            OnCall?.Invoke(url);
            return Task.FromResult(Replies.Count > 0 ? Replies.Dequeue() : Default);
        }
    }

    /// <summary>Real HTTP with two test hooks: a canned PKCE exchange reply, and a request that never answers (app killed).</summary>
    sealed class KillTransport : IHttpTransport
    {
        readonly HttpClientTransport real = new HttpClientTransport();
        public string PkceReply, HangBefore, HangAfter;
        public Func<string, string, HttpResult> Fake;     // (url, body) -> canned reply, or null to send for real
        public TaskCompletionSource<bool> Hung = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            if (PkceReply != null && url.Contains("grant_type=pkce")) return new HttpResult(200, PkceReply);
            var fake = Fake?.Invoke(url, body);
            if (fake != null) return fake;
            if (HangBefore != null && url.Contains(HangBefore)) { Hung.TrySetResult(true); await new TaskCompletionSource<bool>().Task; }
            var r = await real.SendAsync(method, url, headers, body);
            if (HangAfter != null && url.Contains(HangAfter)) { Hung.TrySetResult(true); await new TaskCompletionSource<bool>().Task; }
            return r;
        }
    }

    /// <summary>Passes requests through and records the X-Client-Info header of each.</summary>
    sealed class HeaderSpy : IHttpTransport
    {
        readonly IHttpTransport inner; readonly List<string> seen;
        public HeaderSpy(IHttpTransport inner, List<string> seen) { this.inner = inner; this.seen = seen; }
        public Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            string v; seen.Add(headers.TryGetValue("X-Client-Info", out v) ? v : "(none)");
            return inner.SendAsync(method, url, headers, body);
        }
    }

    static class Program
    {
        const string Anon = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
        static readonly string Url = Environment.GetEnvironmentVariable("GJ_URL") ?? "http://127.0.0.1:56321";
        static int pass, fail;

        static void Check(string name, bool ok, string detail = "")
        {
            if (ok) pass++; else fail++;
            Console.WriteLine((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  " + detail));
        }

        static async Task<GJException> Throws(Func<Task> f)
        {
            try { await f(); return null; } catch (GJException e) { return e; }
        }

        static GJClient Make(string app, MemorySessionStore store = null, IHttpTransport t = null)
        {
            return new GJClient(new GJConfig { ApiUrl = Url, AnonKey = Anon, AppKey = app }, t ?? new HttpClientTransport(), store ?? new MemorySessionStore());
        }

        const string ServiceKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
        static readonly HttpClient Admin = new HttpClient();

        /// <summary>Asks the server (service role, local dev key) whether an auth user exists.</summary>
        static async Task<int> UserStatus(string userId)
        {
            var req = new HttpRequestMessage(HttpMethod.Get, Url + "/auth/v1/admin/users/" + userId);
            req.Headers.TryAddWithoutValidation("apikey", ServiceKey);
            req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + ServiceKey);
            return (int)(await Admin.SendAsync(req)).StatusCode;
        }

        static long L(object o) { return Convert.ToInt64(o); }

        /// <summary>SDK step 3: no public email API, client details, Changed event.</summary>
        static async Task Cleanup(string stamp, string pw)
        {
            var pub = typeof(GJAccount).GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance);
            Check("0.7.0: email sign-in is public only as the plain-message methods (SignInWithPassword, SignUpWithPassword)", !Array.Exists(pub, m => m.Name.Contains("Email"))
                && Array.Exists(pub, m => m.Name == "SignInWithPassword") && Array.Exists(pub, m => m.Name == "SignUpWithPassword"));

            var t = new KillTransport();
            var seenHeaders = new List<string>();
            var g = new GJClient(new GJConfig { ApiUrl = Url, AnonKey = Anon, AppKey = "fixture_a", Runtime = "EngineX", PlatformKey = "x1", BuildVersion = "1.2.3", ManifestHash = "h-fixture" },
                new HeaderSpy(t, seenHeaders), new MemorySessionStore());
            var events = new List<string>();
            g.Account.Changed += i => events.Add(i == null ? "null" : i.Status);
            var gi = await g.Account.SignInGuest();
            Check("step 3: X-Client-Info names the SDK and version on every call", seenHeaders.Count > 0 && seenHeaders.TrueForAll(h => h == "danboru-unity/" + GJ.SdkVersion), string.Join(",", seenHeaders));
            Check("step 3: Changed fires once on guest sign-in", events.Count == 1 && events[0] == "guest", string.Join(",", events));
            var link = GJJson.Arr(await g.Send("GET", "/rest/v1/game_links?select=last_client&app_key=eq.fixture_a", null));
            var lc = GJJson.Obj(GJJson.Obj(link[0])["last_client"]);
            Check("step 3: link_game stored the client details", GJJson.Str(lc, "sdk_version") == GJ.SdkVersion && GJJson.Str(lc, "runtime") == "EngineX" && GJJson.Str(lc, "platform_key") == "x1"
                && GJJson.Str(lc, "build_version") == "1.2.3" && GJJson.Str(lc, "manifest_hash") == "h-fixture", GJJson.Write(link));
            events.Clear();
            await g.Account.SetCountryAndAge("DE", "15");
            var acc = GJJson.Arr(await g.Send("GET", "/rest/v1/accounts?select=country,age_band", null));
            Check("0.3.0: SetCountryAndAge saves country and band", GJJson.Str(acc[0], "country") == "DE" && GJJson.Str(acc[0], "age_band") == "15", GJJson.Write(acc));
            Check("0.3.0: Current carries country, band and consent status (DE 15 = below)", g.Account.Current.Country == "DE" && g.Account.Current.AgeBand == "15" && g.Account.Current.ConsentStatus == "below", g.Account.Current.ConsentStatus);
            Check("0.3.0: SetCountryAndAge does not raise Changed", events.Count == 0, string.Join(",", events));
            var badBand = await Throws(() => g.Account.SetCountryAndAge("DE", "13_15"));
            Check("0.3.0: an unknown age band is rejected", badBand != null, null);
            var restarted = new GJClient(new GJConfig { ApiUrl = Url, AnonKey = Anon, AppKey = "fixture_a" }, new HttpClientTransport(), g.Store as MemorySessionStore);
            Check("0.3.0: a restarted client restores the studio account id, not the login id", restarted.Account.Current.AccountId == g.Account.Current.AccountId
                && g.Account.Current.AccountId != g.Current.UserId && restarted.Account.Current.ConsentStatus == "below", restarted.Account.Current.AccountId);

            // a guest merging into an existing account reports only the outcome
            string mail = $"step3-{stamp}@example.test";
            var x = Make("fixture_a");
            string existing = (await x.Account.SignUpEmail(mail, pw)).AccountId;
            await g.Profile.Save(new Dictionary<string, object> { { "p1", 1 } });
            events.Clear();
            await g.Account.SignInEmail(mail, pw);
            Check("step 3: merge reports one change, to the existing account", events.Count == 1 && events[0] == "active" && g.Account.Current.AccountId == existing, string.Join(",", events));
            events.Clear();
            await g.Account.RefreshAsync();
            Check("step 3: no event when nothing changed", events.Count == 0, string.Join(",", events));

            Exception reported = null;
            g.HandlerError = e => reported = e;
            var later = new List<string>();
            Task<AccountInfo> fromHandler = null;
            g.Account.Changed += _ => throw new InvalidOperationException("handler bug");
            g.Account.Changed += i => { later.Add(i == null ? "null" : i.Status); if (i == null && fromHandler == null) fromHandler = g.Account.SignInGuest(); };
            await g.Account.SignOut();
            Check("step 3: sign-out reports null; a throwing handler goes to HandlerError and the next handler still runs",
                events.Count >= 1 && events[0] == "null" && later.Count >= 1 && later[0] == "null" && reported is InvalidOperationException, string.Join(",", events) + " / " + string.Join(",", later) + " " + reported);
            var fresh = fromHandler == null ? null : await fromHandler;
            Check("step 3: a handler may call the SDK; signing in again from the sign-out event gives a new guest, not the old merge",
                fresh != null && fresh.Status == "guest" && fresh.AccountId != existing && g.Account.Current.AccountId == fresh.AccountId, fresh?.AccountId);
            var h = Make("fixture_a");
            await h.Account.SignInGuest();
            var bad2 = await Throws(() => h.Rpc("link_game", new Dictionary<string, object> { { "p_app_key", "fixture_a" }, { "p_client", new Dictionary<string, object> { { "secret", "x" } } } }));
            Check("step 3: link_game rejects unknown client fields", bad2 != null && bad2.Message.Contains("client.secret"), bad2?.Message);
            var old = await Throws(() => h.Rpc("link_game", new Dictionary<string, object> { { "p_app_key", "fixture_a" }, { "p_source", "login" } }));
            Check("step 3: the two-argument link_game call still works", old == null, old?.Message);
        }

        static async Task Main()
        {
            string stamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString();
            string pw = "Test-pass-12345";
            try
            {
                Units();
                await LiveTests.Run(Check);
                await LiveTests.Backend(Check, Anon, ServiceKey, Url);
                await AccountsTests.Run(Check);
                await Provider();
                await Hardening();
                await Live(stamp, pw);
                await Cleanup(stamp, pw);
                await LiveSignIn(stamp, pw);
            }
            catch (Exception e) { fail++; Console.WriteLine("FAIL  unhandled: " + e); }
            Console.WriteLine($"\n{pass} passed, {fail} failed");
            Environment.Exit(fail == 0 ? 0 : 1);
        }

        /// <summary>0.7.0 sign-in methods against the local backend (email and guests on, no providers).</summary>
        static async Task LiveSignIn(string stamp, string pw)
        {
            var m = await Make("fixture_a").Account.Methods();
            Check("0.7.0 live: Methods matches the local server (email, guests, no providers)", m.Password && m.MagicLink && m.Guest && m.Providers.Count == 0, string.Join(",", m.Providers));
            string mail = $"v07-{stamp}@example.test";
            var c = Make("fixture_a");
            var st = await c.Account.SignUpWithPassword(mail, pw);
            Check("0.7.0 live: SignUpWithPassword (autoconfirm) signs in and links", st == SignInStatus.SignedIn && c.Account.LoginId == c.Current.UserId && c.Account.AccountId != null, st.ToString());
            var wrong = await Throws(() => Make("fixture_a").Account.SignInWithPassword(mail, "wrong-password"));
            Check("0.7.0 live: a wrong password reads 'Email or password is wrong.'", wrong != null && wrong.Message == "Email or password is wrong.", wrong?.ToString());
            var p = Make("fixture_a");
            var ok = await Throws(() => p.Account.SignInWithPassword(mail, pw));
            Check("0.7.0 live: SignInWithPassword signs in to the same account", ok == null && p.Account.AccountId == c.Account.AccountId, ok?.ToString());
            var ml = await Throws(() => Make("fixture_a").Account.SendMagicLink(mail));
            Check("0.7.0 live: the server accepts SendMagicLink with PKCE", ml == null, ml?.ToString());
            var guest = Make("fixture_a");
            await guest.Account.SignInAsGuest();
            string guestAccount = guest.Account.AccountId;
            var up = await guest.Account.UpgradeGuest($"v07up-{stamp}@example.test", pw);
            var back = Make("fixture_a");
            var upIn = await Throws(() => back.Account.SignInWithPassword($"v07up-{stamp}@example.test", pw));
            Check("0.7.0 live: UpgradeGuest(email, password) keeps the account and the password works", up == SignInStatus.SignedIn && guest.Account.AccountId == guestAccount
                && upIn == null && back.Account.AccountId == guestAccount, upIn?.ToString() ?? up.ToString());
            var prov = await Throws(() => Make("fixture_a").Account.SignInWithProvider("google"));
            Check("0.7.0 live: a provider that is off is refused before the browser", prov != null && prov.Code == "provider_disabled", prov?.ToString());
        }

        // ---------------------------------------------------------------- unit level
        static void Units()
        {
            var pkg = System.IO.File.ReadAllText(System.IO.Path.Combine(AppContext.BaseDirectory, "../../../../unity/com.fujimi.danboru/package.json"));
            Check("0.7.0: GJ.SdkVersion matches package.json", pkg.Contains("\"version\": \"" + GJ.SdkVersion + "\""), GJ.SdkVersion);
            var o = GJJson.Obj(GJJson.Parse("{\"a\":1,\"b\":-2.5,\"c\":[true,null,\"x\\u00e9\\n\"],\"d\":{},\"e\":1e2}"));
            Check("json parse int/real/array/escape", L(o["a"]) == 1 && (double)o["b"] == -2.5 && GJJson.Arr(o["c"]).Count == 3 && (string)GJJson.Arr(o["c"])[2] == "xé\n" && (double)o["e"] == 100);
            string w = GJJson.Write(new Dictionary<string, object> { { "n", 5 }, { "f", 62.5 }, { "s", "a\"b" }, { "l", new object[] { 1, null, false } }, { "z", null } });
            Check("json write", w == "{\"n\":5,\"f\":62.5,\"s\":\"a\\\"b\",\"l\":[1,null,false],\"z\":null}", w);
            Check("pkce S256 matches RFC 7636 vector", GJPkce.Challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
            string v = GJPkce.NewVerifier();
            Check("pkce verifier is 43 url-safe chars", v.Length == 43 && v.IndexOfAny(new[] { '+', '/', '=' }) < 0);
        }

        // ---------------------------------------------------------------- provider flow against a fake (OAuth is NOT run end to end)
        static async Task Provider()
        {
            var fake = new FakeTransport();
            var store = new MemorySessionStore();
            var c = new GJClient(new GJConfig { ApiUrl = "http://h.test", AnonKey = "k", AppKey = "app_x" }, fake, store);
            string url = await c.Account.SignInProvider("prov_x");
            var q = new Uri(url);
            Check("authorize URL host/path/provider", q.Host == "h.test" && q.AbsolutePath == "/auth/v1/authorize" && q.Query.Contains("provider=prov_x"), url);
            Check("authorize URL has S256 challenge + redirect", q.Query.Contains("code_challenge_method=s256") && q.Query.Contains("redirect_to=gamejarvis%3A%2F%2Fauth") && q.Query.Contains("code_challenge="), url);
            var pending = GJJson.Obj(GJJson.Parse(store.Get(GJClient.PendingKey)));
            Check("challenge matches stored verifier", q.Query.Contains("code_challenge=" + GJPkce.Challenge((string)pending["verifier"])));
            fake.Replies.Enqueue(new HttpResult(200, "{\"access_token\":\"A\",\"refresh_token\":\"R\",\"expires_in\":3600,\"user\":{\"id\":\"u1\",\"is_anonymous\":false,\"created_at\":\"2020-01-01T00:00:00Z\"}}"));
            await Throws(() => c.Account.HandleCallback("gamejarvis://auth?code=abc123")); // later calls hit the default reply
            var ex = fake.Calls[0];
            var body = GJJson.Obj(GJJson.Parse(ex.Body));
            Check("code exchange request shape", ex.Method == "POST" && ex.Url == "http://h.test/auth/v1/token?grant_type=pkce" && (string)body["auth_code"] == "abc123" && (string)body["code_verifier"] == (string)pending["verifier"], ex.Url + " " + ex.Body);
            Check("code exchange sends anon key as bearer", ex.Headers["Authorization"] == "Bearer k" && ex.Headers["apikey"] == "k");
            Check("session stored after exchange", c.HasSession && c.Current.Access == "A");
            var e1 = await Throws(() => c.Account.HandleCallback("gamejarvis://auth?error=server_error&error_code=identity_already_exists&error_description=Identity+already+linked"));
            Check("callback error maps to GJException", e1 != null && e1.Code == "identity_already_exists" && e1.Message == "Identity already linked", e1?.ToString());
            var e2 = await Throws(() => new GJClient(new GJConfig { ApiUrl = "http://h.test", AnonKey = "k", AppKey = "a" }, fake, new MemorySessionStore()).Account.HandleCallback("gamejarvis://auth?code=zz"));
            Check("callback without pending state is rejected", e2 != null && e2.Code == "no_pending_auth");

            // guest + provider -> identity link request (Link shape)
            var fake2 = new FakeTransport();
            var s2 = new MemorySessionStore();
            s2.Set("gj.session", "{\"access\":\"AG\",\"refresh\":\"RG\",\"user_id\":\"g1\",\"expires_at\":99999999999,\"anon\":true}");
            s2.Set("gj.accounts", "{\"app_x|g1\":{\"account_id\":\"acc_g1\"}}");   // account known on the device (0.3.0)
            var c2 = new GJClient(new GJConfig { ApiUrl = "http://h.test", AnonKey = "k", AppKey = "app_x" }, fake2, s2);
            Check("0.3.0: restored session takes its studio account id from the device", c2.Account.Current.AccountId == "acc_g1", c2.Account.Current.AccountId);
            fake2.Replies.Enqueue(new HttpResult(200, "{\"url\":\"http://h.test/auth/v1/authorize?provider=prov_x&x=1\"}"));
            string link = await c2.Account.SignInProvider("prov_x");
            var lc = fake2.Calls[0];
            Check("guest + provider uses identity link endpoint", lc.Method == "GET" && lc.Url.StartsWith("http://h.test/auth/v1/user/identities/authorize?provider=prov_x") && lc.Url.Contains("code_challenge_method=s256") && lc.Url.Contains("skip_http_redirect=true") && lc.Headers["Authorization"] == "Bearer AG", lc.Url);
            Check("link URL returned to caller", link.Contains("authorize?provider=prov_x"));

            // a session restored with no account on the device (install upgraded from 0.2.0): the first call loads it,
            // and that is part of the restore, so Account.Changed does not fire
            var fake3 = new FakeTransport();
            var s3 = new MemorySessionStore();
            s3.Set("gj.session", "{\"access\":\"AU\",\"refresh\":\"RU\",\"user_id\":\"u9\",\"expires_at\":99999999999,\"anon\":false}");
            var c3 = new GJClient(new GJConfig { ApiUrl = "http://h.test", AnonKey = "k", AppKey = "app_x" }, fake3, s3);
            var fired = new List<string>();
            c3.Account.Changed += i => fired.Add(i?.AccountId ?? "null");
            Check("0.3.0: upgraded install starts with no account id", c3.Account.Current.AccountId == null && c3.Account.Current.Status == "active");
            fake3.Replies.Enqueue(new HttpResult(200, "{\"account_id\":\"acc_u9\",\"status\":\"active\",\"country\":\"IT\",\"age_band\":\"14\",\"consent_status\":\"at_or_above\"}"));
            fake3.Replies.Enqueue(new HttpResult(200, "[]"));                       // my_login_methods
            fake3.Replies.Enqueue(new HttpResult(200, "{\"p1\":1}"));             // save_progress
            await c3.Profile.Save(new Dictionary<string, object> { { "p1", 1 } });
            Check("0.3.0: the first call loads the account first", fake3.Calls[0].Url.Contains("/rpc/get_my_account") && c3.Account.Current.AccountId == "acc_u9" && c3.Account.Current.ConsentStatus == "at_or_above", fake3.Calls[0].Url);
            Check("0.3.0: loading the restored account does not fire Changed", fired.Count == 0, string.Join(",", fired));
            Check("0.3.0: the account is now kept on the device", (s3.Get("gj.accounts") ?? "").Contains("app_x|u9"), s3.Get("gj.accounts"));
            await c3.Account.SignOut();
            Check("0.3.0: sign-out forgets the account on the device", !(s3.Get("gj.accounts") ?? "").Contains("u9"), s3.Get("gj.accounts"));

            // the device keeps at most four logins, never evicting the current one or the guest of a merge in flight
            var s4 = new MemorySessionStore();
            s4.Set("gj.accounts", "{\"app_x|o1\":{},\"app_x|o2\":{},\"app_x|guest\":{\"account_id\":\"acc_guest\"},\"app_x|o3\":{}}");
            s4.Set(GJClient.MergeKey, MergeJson("guest"));
            s4.Set("gj.session", SessionJson("me", false, 99999999999));
            var c4 = new GJClient(new GJConfig { ApiUrl = "http://h.test", AnonKey = "k", AppKey = "app_x" }, new FakeTransport(), s4);
            c4.SetInfo(new AccountInfo { AccountId = "acc_me", Status = "active" });
            var kept = GJJson.Obj(GJJson.Parse(s4.Get("gj.accounts")));
            Check("0.3.0: the cache stays at four and keeps the current login and the merge guest", kept.Count <= 4 && kept.ContainsKey("app_x|me") && kept.ContainsKey("app_x|guest"), s4.Get("gj.accounts"));
        }

        static async Task<Exception> ThrowsAny(Func<Task> f)
        {
            try { await f(); return null; } catch (Exception e) { return e; }
        }

        const string Rate429 = "{\"code\":429,\"error_code\":\"over_request_rate_limit\",\"msg\":\"Request rate limit reached\"}";
        static GJClient FakeClient(FakeTransport f, MemorySessionStore st) { return new GJClient(new GJConfig { ApiUrl = "http://h.test", AnonKey = "k", AppKey = "app_x" }, f, st); }
        static string SessionJson(string user, bool anon, long expiresAt) { return $"{{\"access\":\"A-{user}\",\"refresh\":\"R-{user}\",\"user_id\":\"{user}\",\"expires_at\":{expiresAt},\"anon\":{(anon ? "true" : "false")}}}"; }
        // a 0.3.0 device: the login's studio account is already cached, so no account load precedes the call under test
        static void Known(MemorySessionStore st, string user) { st.Set("gj.accounts", "{\"app_x|" + user + "\":{\"account_id\":\"acc_" + user + "\"}}"); }
        static string MergeJson(string guest) { return "{\"guest\":" + SessionJson(guest, true, 99999999999) + ",\"ticket\":\"t1\"}"; }

        // ---------------------------------------------------------------- review fixes against fakes
        static async Task Hardening()
        {
            // H2: a 429 on refresh keeps the session; an invalid grant clears it
            var f = new FakeTransport(); var st = new MemorySessionStore();
            st.Set("gj.session", SessionJson("g1", true, 1)); Known(st, "g1");
            var c = FakeClient(f, st);
            f.Replies.Enqueue(new HttpResult(429, Rate429));
            var e = await Throws(() => c.Profile.Get());
            Check("H2: 429 on refresh surfaces and keeps the session", e != null && e.HttpStatus == 429 && c.HasSession && st.Get("gj.session") != null, e?.ToString());
            f.Replies.Enqueue(new HttpResult(400, "{\"code\":400,\"error_code\":\"refresh_token_already_used\",\"msg\":\"Invalid Refresh Token: Already Used\"}"));
            e = await Throws(() => c.Profile.Get());
            Check("H2: invalid grant on refresh clears the session", e != null && e.Code == "refresh_token_already_used" && !c.HasSession && st.Get("gj.session") == null, e?.ToString());

            // M1: a captive-portal HTML 200 during recovery does not fault it; calls get GJException bad_response
            f = new FakeTransport { Default = new HttpResult(200, "<html>portal</html>") }; st = new MemorySessionStore();
            st.Set("gj.session", SessionJson("u1", false, 99999999999));
            st.Set(GJClient.MergeKey, MergeJson("g1"));
            c = FakeClient(f, st);
            var ready = await ThrowsAny(() => c.Ready());
            var bad = await ThrowsAny(() => c.Profile.Get());
            Check("M1: HTML 200 does not fault recovery", ready == null, ready?.ToString());
            Check("M1: HTML 200 -> GJException bad_response, record kept", bad is GJException ge && ge.Code == "bad_response" && st.Get(GJClient.MergeKey) != null, bad?.ToString());

            // L1: the session switches to another account during a call that gets a 401 -> not resent with the new token
            f = new FakeTransport(); st = new MemorySessionStore();
            st.Set("gj.session", SessionJson("g1", true, 99999999999)); Known(st, "g1");
            c = FakeClient(f, st);
            var cl = c;
            f.OnCall = url => { if (url.Contains("save_progress")) cl.AdoptSession(GJJson.Parse("{\"access_token\":\"A-u2\",\"refresh_token\":\"R-u2\",\"user\":{\"id\":\"u2\"}}")); };
            f.Replies.Enqueue(new HttpResult(401, "{\"code\":401,\"message\":\"JWT expired\"}"));
            e = await Throws(() => c.Profile.Save(new Dictionary<string, object> { { "f", 1 } }));
            int saves = f.Calls.FindAll(x => x.Url.Contains("save_progress")).Count;
            Check("L1: 401 after a session switch is not retried as the new account", e != null && e.Code == "session_changed" && saves == 1, e + " saves=" + saves);

            // L2: guest refresh answers 200 without a session -> error, record kept, still the signed-in account
            f = new FakeTransport(); st = new MemorySessionStore();
            st.Set("gj.session", SessionJson("u1", false, 99999999999));
            st.Set(GJClient.MergeKey, MergeJson("g1"));
            f.Replies.Enqueue(new HttpResult(200, "\"unknown\""));   // merge_status
            f.Replies.Enqueue(new HttpResult(200, "{}"));              // guest refresh without a session
            c = FakeClient(f, st);
            Check("L2: refresh without a session keeps the record and the current account", st.Get(GJClient.MergeKey) != null && c.Current.UserId == "u1" && f.Calls.Count == 2 && f.Calls[1].Url.Contains("grant_type=refresh_token"), string.Join(" | ", f.Calls.ConvertAll(x => x.Url)));
        }

        // ---------------------------------------------------------------- live backend
        static async Task Live(string stamp, string pw)
        {
            // 1. guest start records progress; second SignInGuest reuses the session
            var gStore = new MemorySessionStore();
            var t1 = new HttpClientTransport();
            var g = Make("fixture_a", gStore, t1);
            var info = await g.Account.SignInGuest();
            Check("guest sign-in returns a guest account", info.Status == "guest" && !string.IsNullOrEmpty(info.AccountId) && g.Account.Current.AccountId == info.AccountId);
            var saved = await g.Profile.Save(new Dictionary<string, object> { { "p1", 14 }, { "p2", 93600 } });
            Check("guest profile.Save stores progress", L(saved["p1"]) == 14 && L(saved["p2"]) == 93600);
            Check("profile.Get reads it back", L((await g.Profile.Get())["p2"]) == 93600);
            var link = GJJson.Arr(await g.Rpc("get_my_games", new Dictionary<string, object> { { "p_app_key", "fixture_a" } }));
            Check("auto link_game created the Game Link with source signup", link.Count == 1 && GJJson.Str(link[0], "source") == "signup");
            var again = Make("fixture_a", gStore);
            Check("restored client keeps guest session and SignInGuest reuses it", (await again.Account.SignInGuest()).AccountId == info.AccountId);
            string guestId = info.AccountId;

            // 2. sign-up with a new email while guest converts in place
            string newMail = $"convert-{stamp}@example.test";
            var up = await g.Account.SignUpEmail(newMail, pw, "IT", "14");
            Check("sign-up while guest keeps the same account id", up.AccountId == guestId);
            Check("converted account is active", up.Status == "active" && !g.IsGuest, up.Status);
            Check("progress kept after conversion", L((await g.Profile.Get())["p1"]) == 14);
            Check("login method listed after conversion", up.LinkedProviders.Contains("email"), string.Join(",", up.LinkedProviders));
            var acc = GJJson.Arr(await g.Send("GET", "/rest/v1/accounts?select=country,age_band,created_via", null));
            Check("country/age band saved, created_via kept as app", GJJson.Str(acc[0], "country") == "IT" && GJJson.Str(acc[0], "age_band") == "14" && GJJson.Str(acc[0], "created_via") == "app:fixture_a" && up.ConsentStatus == "at_or_above", GJJson.Write(acc));

            // 3. existing account with progress (plain sign-up, no guest)
            string mail = $"existing-{stamp}@example.test";
            var x = Make("fixture_a");
            var xi = await x.Account.SignUpEmail(mail, pw);
            Check("plain sign-up creates active account", xi.Status == "active");
            await x.Profile.Save(new Dictionary<string, object> { { "p1", 20 }, { "p2", 100 } });

            // 4. guest signs in to existing account -> merge, registered field_rule
            var g2 = Make("fixture_a");
            await g2.Account.SignInGuest();
            await g2.Profile.Save(new Dictionary<string, object> { { "p1", 14 }, { "p2", 93600 } });
            MergePreview seen = null;
            g2.Account.MergePrompt = p => { seen = p; return Task.FromResult<Dictionary<string, string>>(null); }; // null = registered strategy
            string g2id = g2.Account.Current.AccountId, g2user = g2.Current.UserId, xUser = x.Current.UserId;   // account ids are per studio, not the login (v0.6)
            var merged = await g2.Account.SignInEmail(mail, pw);
            Check("merge prompt got one app with both sides", seen != null && seen.Apps.Count == 1 && seen.Apps[0].AppKey == "fixture_a" && seen.Apps[0].DefaultStrategy == "field_rule" && L(seen.Apps[0].Guest["p1"]) == 14 && L(seen.Apps[0].Existing["p1"]) == 20);
            Check("signed in to the existing account", merged.AccountId == xi.AccountId && merged.AccountId != g2id);
            var pr = await g2.Profile.Get();
            Check("field_rule: p1 max=20, p2 sum=93700", L(pr["p1"]) == 20 && L(pr["p2"]) == 93700, GJJson.Write(pr));
            Check("guest account is gone (no session reuse)", !g2.IsGuest && g2.Current.UserId == xUser);
            int goneStatus = await UserStatus(g2user);
            Check("server: guest user no longer exists after merge", goneStatus == 404, "status " + goneStatus);
            Check("server: existing user still exists", await UserStatus(xUser) == 200);

            // 5. choice override: existing has fixture_b q1=31, guest has q1=5, registered keep_existing
            var xb = Make("fixture_b", new MemorySessionStore());
            await xb.Account.SignInEmail(mail, pw);
            await xb.Profile.Save(new Dictionary<string, object> { { "q1", 31 } });
            var g3 = Make("fixture_b");
            await g3.Account.SignInGuest();
            await g3.Profile.Save(new Dictionary<string, object> { { "q1", 5 } });
            g3.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_b", "guest" } });
            await g3.Account.SignInEmail(mail, pw);
            Check("choice 'guest' overrides registered keep_existing", L((await g3.Profile.Get())["q1"]) == 5);
            var g3bStore = new MemorySessionStore();
            var g3b = Make("fixture_b", g3bStore);
            await g3b.Account.SignInGuest();
            await g3b.Profile.Save(new Dictionary<string, object> { { "q1", 77 } });
            string g3bId = g3b.Current.UserId, g3bAcc = g3b.Account.Current.AccountId;
            g3b.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_b", "bogus" } });
            var bad = await Throws(() => g3b.Account.SignInEmail(mail, pw));
            Check("invalid merge choice is rejected", bad != null && bad.Code == "invalid_choice", bad?.ToString());
            Check("after failed merge the client is the guest again", g3b.IsGuest && g3b.Current.UserId == g3bId && g3b.Account.Current.Status == "guest" && g3b.Account.Current.AccountId == g3bAcc, g3b.Current?.UserId);
            Check("guest session restored and persisted, merge record cleared", StoredUser(g3bStore) == g3bId && g3bStore.Get(GJClient.MergeKey) == null);
            Check("guest progress intact after failed merge", L((await g3b.Profile.Get())["q1"]) == 77);
            Check("server: guest user still exists after failed merge", await UserStatus(g3bId) == 200);
            g3b.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_b", "guest" } });
            var retried = await g3b.Account.SignInEmail(mail, pw);
            Check("retry with a valid choice succeeds", retried.AccountId == xi.AccountId && !g3b.IsGuest, retried.AccountId);
            Check("retry applied choice 'guest'", L((await g3b.Profile.Get())["q1"]) == 77);
            Check("server: guest user gone after the retry", await UserStatus(g3bId) == 404);

            // 5b. choices 'existing' and 'rules' through the SDK (fixture_a: field_rule p1 max, p2 sum)
            var before = await x.Profile.Get();
            var ge = Make("fixture_a");
            await ge.Account.SignInGuest();
            await ge.Profile.Save(new Dictionary<string, object> { { "p1", 500 }, { "p2", 7 } });
            ge.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_a", "existing" } });
            await ge.Account.SignInEmail(mail, pw);
            var afterE = await ge.Profile.Get();
            Check("choice 'existing' keeps the existing values (guest p1=500 would win under max)", L(afterE["p1"]) == L(before["p1"]) && L(afterE["p2"]) == L(before["p2"]), GJJson.Write(afterE));
            var gr = Make("fixture_a");
            await gr.Account.SignInGuest();
            await gr.Profile.Save(new Dictionary<string, object> { { "p1", 1 }, { "p2", 10 } });
            gr.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_a", "rules" } });
            await gr.Account.SignInEmail(mail, pw);
            var afterR = await gr.Profile.Get();
            Check("choice 'rules' applies field rules (p1 max, p2 sum)", L(afterR["p1"]) == L(before["p1"]) && L(afterR["p2"]) == L(before["p2"]) + 10, GJJson.Write(afterR));

            // 6. refresh: expired access token -> refresh before the call
            var rStore = new MemorySessionStore();
            var rt = new HttpClientTransport();
            var r = Make("fixture_a", rStore, rt);
            await r.Account.SignInEmail(mail, pw);
            string oldAccess = r.Current.Access;
            var s = GJJson.Obj(GJJson.Parse(rStore.Get("gj.session")));
            s["expires_at"] = 1L;                                  // pretend it expired long ago
            rStore.Set("gj.session", GJJson.Write(s));
            var rt2 = new HttpClientTransport();
            var r2 = Make("fixture_a", rStore, rt2);               // also proves the session survives a restart
            var pg = await r2.Profile.Get();
            Check("expired token refreshed before the call", rt2.Log[0].Contains("grant_type=refresh_token") && r2.Current.Access != oldAccess && pg.Count > 0, string.Join(" | ", rt2.Log));
            Check("refreshed session persisted", GJJson.Str(GJJson.Obj(GJJson.Parse(rStore.Get("gj.session"))), "access") == r2.Current.Access);
            // 401 path: token looks valid locally but the server rejects it -> exactly one refresh and a retry
            r2.Current.Access = "not.a.jwt";
            r2.Current.ExpiresAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 3000;
            rt2.Log.Clear();
            pg = await r2.Profile.Get();
            Check("401 triggers one refresh then retry", rt2.Log.Count == 3 && rt2.Log[1].Contains("grant_type=refresh_token") && pg.Count > 0, string.Join(" | ", rt2.Log));

            // 7. sign out
            string refreshCopy = rStore.Get("gj.session");
            await r2.Account.SignOut();
            Check("sign-out clears Current and the store", r2.Account.Current == null && rStore.Get("gj.session") == null);
            var ns = await Throws(() => r2.Profile.Get());
            Check("calls after sign-out throw not_signed_in", ns != null && ns.Code == "not_signed_in");
            var old = GJJson.Obj(GJJson.Parse(refreshCopy)); old["expires_at"] = 1L;
            var oStore = new MemorySessionStore(); oStore.Set("gj.session", GJJson.Write(old));
            var revoked = await Throws(() => Make("fixture_a", oStore).Profile.Get());
            Check("revoked refresh token is rejected by the server", revoked != null, "no error");
            Console.WriteLine("      (revoked refresh -> " + revoked + ")");

            // 8. error mapping
            var wrong = await Throws(() => Make("fixture_a").Account.SignInEmail(mail, "wrong-password"));
            Check("bad password -> GJException invalid_credentials", wrong != null && wrong.Code == "invalid_credentials" && wrong.HttpStatus == 400 && wrong.Message.Length > 0, wrong?.ToString());
            var unk = await Throws(() => Make("no_such_app").Account.SignInEmail(mail, pw));
            Check("unknown app -> GJException from link_game", unk != null && unk.Message.Contains("unknown app"), unk?.ToString());
            Console.WriteLine("      (unknown app -> " + unk + ")");
            var f1 = await Throws(() => g.Profile.Save(new Dictionary<string, object> { { "nope", 1 } }));
            Check("profile.Save unknown field -> GJException", f1 != null && f1.Code == "22023" && f1.Message.Contains("unknown profile field"), f1?.ToString());
            var f2 = await Throws(() => g.Profile.Save(new Dictionary<string, object> { { "p1", "x" } }));
            Check("profile.Save wrong type -> GJException", f2 != null && f2.Code == "22023", f2?.ToString());
            var dup = await Throws(() => Make("fixture_a").Account.SignUpEmail(mail, pw));
            Check("sign-up with a taken email -> GJException", dup != null, "no error");
            Console.WriteLine("      (taken email -> " + dup + ")");
            var net = await Throws(() => new GJClient(new GJConfig { ApiUrl = "http://127.0.0.1:1", AnonKey = Anon, AppKey = "fixture_a" }, new HttpClientTransport(), new MemorySessionStore()).Account.SignInGuest());
            Check("unreachable server -> network_error", net != null && net.Code == "network_error");

            // 10-11. OAuth merge rollback, app kill mid-merge
            await OAuthMerge(mail, pw, xi.AccountId, xUser);
            await KillMidMerge(stamp, pw, mail);
            await RollbackFailure(mail, pw);

            // 9. provider authorize URL accepted by the real server's parser (provider is not configured locally)
            var pc = Make("fixture_a");
            string purl = await pc.Account.SignInProvider("google");
            using (var h = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }))
            {
                var res = await h.GetAsync(purl);
                string b = await res.Content.ReadAsStringAsync();
                Check("server parses the authorize URL (disabled provider answers 400, not a PKCE error)", (int)res.StatusCode == 400 && b.Contains("provider is not enabled"), (int)res.StatusCode + " " + b);
            }
        }

        static string StoredUser(MemorySessionStore st) { return GJClient.FromDict(GJClient.SafeParse(st.Get("gj.session")))?.UserId; }

        /// <summary>Real password grant; its JSON stands in for what a provider's PKCE code exchange returns.</summary>
        static async Task<string> PasswordGrant(string mail, string pw)
        {
            var req = new HttpRequestMessage(HttpMethod.Post, Url + "/auth/v1/token?grant_type=password");
            req.Headers.TryAddWithoutValidation("apikey", Anon);
            req.Content = new StringContent(GJJson.Write(new Dictionary<string, object> { { "email", mail }, { "password", pw } }), Encoding.UTF8, "application/json");
            return await (await Admin.SendAsync(req)).Content.ReadAsStringAsync();
        }

        static async Task<int> RefreshStatus(string refreshToken)
        {
            var req = new HttpRequestMessage(HttpMethod.Post, Url + "/auth/v1/token?grant_type=refresh_token");
            req.Headers.TryAddWithoutValidation("apikey", Anon);
            req.Content = new StringContent(GJJson.Write(new Dictionary<string, object> { { "refresh_token", refreshToken } }), Encoding.UTF8, "application/json");
            return (int)(await Admin.SendAsync(req)).StatusCode;
        }

        // ---------------------------------------------------------------- OAuth merge rollback (provider leg faked, rest live)
        static async Task OAuthMerge(string mail, string pw, string existingId, string existingUser)
        {
            var store = new MemorySessionStore();
            var t = new KillTransport();
            var og = Make("fixture_b", store, t);
            await og.Account.SignInGuest();
            await og.Profile.Save(new Dictionary<string, object> { { "q1", 88 } });
            string guestId = og.Current.UserId, guestAcc = og.Account.Current.AccountId;
            await og.Account.SignInProvider("prov_x", existingAccount: true);
            Check("oauth merge: pending state is merge mode with a ticket", GJJson.Str(GJJson.Parse(store.Get(GJClient.PendingKey)), "mode") == "merge" && GJJson.Str(GJJson.Parse(store.Get(GJClient.PendingKey)), "ticket") != null);
            string exchanged = await PasswordGrant(mail, pw);       // the provider identity belongs to the existing account
            t.PkceReply = exchanged;
            og.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_b", "bogus" } });
            var bad = await Throws(() => og.Account.HandleCallback("gamejarvis://auth?code=c1"));
            Check("oauth merge: invalid choice is rethrown", bad != null && bad.Code == "invalid_choice", bad?.ToString());
            Check("oauth merge: client is the guest again", og.IsGuest && og.Current.UserId == guestId && og.Account.Current.Status == "guest" && og.Account.Current.AccountId == guestAcc);
            Check("oauth merge: guest persisted, merge record cleared", StoredUser(store) == guestId && store.Get(GJClient.MergeKey) == null);
            Check("oauth merge: existing account's new session logged out", await RefreshStatus(GJJson.Str(GJJson.Parse(exchanged), "refresh_token")) == 400);
            Check("oauth merge: guest progress intact", L((await og.Profile.Get())["q1"]) == 88);
            Check("oauth merge: server: guest still exists", await UserStatus(guestId) == 200);

            await og.Account.SignInProvider("prov_x", existingAccount: true);
            t.PkceReply = await PasswordGrant(mail, pw);
            og.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_b", "guest" } });
            var ok = await og.Account.HandleCallback("gamejarvis://auth?code=c2");
            Check("oauth merge: retry ends on the existing account", ok.AccountId == existingId && !og.IsGuest && StoredUser(store) == existingUser, ok.AccountId);
            Check("oauth merge: retry applied choice 'guest'", L((await og.Profile.Get())["q1"]) == 88);
            Check("oauth merge: merge record cleared after success", store.Get(GJClient.MergeKey) == null && store.Get(GJClient.PendingKey) == null);
            Check("oauth merge: server: guest gone after the retry", await UserStatus(guestId) == 404);
        }

        // ---------------------------------------------------------------- rollback that cannot reach the guest (H1, M2)
        static async Task RollbackFailure(string mail, string pw)
        {
            var st = new MemorySessionStore();
            var t = new KillTransport();
            var g = Make("fixture_b", st, t);
            await g.Account.SignInGuest();
            await g.Profile.Save(new Dictionary<string, object> { { "q1", 55 } });
            string gid = g.Current.UserId, guestRefresh = g.Current.Refresh;
            HttpResult onGuestRefresh = new HttpResult(429, Rate429);
            t.Fake = (url, body) => url.Contains("grant_type=refresh_token") && body != null && body.Contains(guestRefresh) ? onGuestRefresh : null;
            g.Account.MergePrompt = p => Task.FromResult(new Dictionary<string, string> { { "fixture_b", "bogus" } });
            var e = await Throws(() => g.Account.SignInEmail(mail, pw));
            Check("H1: 429 on the guest refresh -> the claim's error surfaces, rollback error attached", e != null && e.Code == "invalid_choice" && e.RollbackError != null && e.RollbackError.HttpStatus == 429, e + " / " + e?.RollbackError);
            Check("H1: merge record kept", st.Get(GJClient.MergeKey) != null);
            Check("H1: server: guest still exists", await UserStatus(gid) == 200);

            onGuestRefresh = new HttpResult(400, "{\"code\":400,\"error_code\":\"refresh_token_already_used\",\"msg\":\"Invalid Refresh Token: Already Used\"}");
            await ThrowsAny(() => g.Account.RefreshAsync());
            Check("H1: invalid grant while the ticket is pending -> record kept, not treated as claimed", st.Get(GJClient.MergeKey) != null && !g.IsGuest && await UserStatus(gid) == 200);

            t.Fake = null;
            var p = await g.Profile.Get();                          // re-armed recovery runs before the call
            Check("M2: next public call restores the guest once the server answers", g.IsGuest && g.Current.UserId == gid && StoredUser(st) == gid && L(p["q1"]) == 55, g.Current?.UserId + " " + GJJson.Write(p));
            Check("M2: merge record cleared after the restore", st.Get(GJClient.MergeKey) == null);
        }

        // ---------------------------------------------------------------- app kill mid-merge: a new client over the same store
        static async Task KillMidMerge(string stamp, string pw, string mail)
        {
            // (a1) killed after the password sign-in, before the claim; both sides hold progress -> guest restored
            var st = new MemorySessionStore();
            var t = new KillTransport { HangBefore = "/rpc/preview_merge" };
            var k = Make("fixture_a", st, t);
            await k.Account.SignInGuest();
            await k.Profile.Save(new Dictionary<string, object> { { "p1", 3 } });
            string gid = k.Current.UserId;
            _ = k.Account.SignInEmail(mail, pw);                    // hangs at preview_merge: the app "dies" here
            await t.Hung.Task;
            Check("kill (a): record on disk, existing account is the stored session", st.Get(GJClient.MergeKey) != null && StoredUser(st) != gid);
            var k2 = Make("fixture_a", st);
            var p = await k2.Profile.Get();
            Check("kill (a) + conflict: restart restores the guest, no silent choice", k2.IsGuest && k2.Current.UserId == gid && StoredUser(st) == gid && L(p["p1"]) == 3, k2.Current?.UserId);
            Check("kill (a) + conflict: merge record cleared", st.Get(GJClient.MergeKey) == null);
            Check("kill (a) + conflict: server: guest still exists", await UserStatus(gid) == 200);

            // (a2) same kill point, the existing account has no progress for the app -> finished with the registered strategy
            string fresh = $"fresh-{stamp}@example.test";
            var freshClient = Make("fixture_b"); await freshClient.Account.SignUpEmail(fresh, pw); string freshId = freshClient.Current.UserId;
            st = new MemorySessionStore();
            t = new KillTransport { HangBefore = "/rpc/preview_merge" };
            k = Make("fixture_a", st, t);
            await k.Account.SignInGuest();
            await k.Profile.Save(new Dictionary<string, object> { { "p1", 4 } });
            gid = k.Current.UserId;
            _ = k.Account.SignInEmail(fresh, pw);
            await t.Hung.Task;
            k2 = Make("fixture_a", st);
            p = await k2.Profile.Get();
            Check("kill (a) no conflict: restart finishes the merge on the existing account", !k2.IsGuest && k2.Current.UserId == freshId && L(p["p1"]) == 4, GJJson.Write(p));
            Check("kill (a) no conflict: merge record cleared", st.Get(GJClient.MergeKey) == null);
            Check("kill (a) no conflict: server: guest gone", await UserStatus(gid) == 404);

            // (b) killed after the claim ran on the server, before the record was cleared -> stays on the existing account
            st = new MemorySessionStore();
            t = new KillTransport { HangAfter = "/rpc/claim_merge" };
            k = Make("fixture_a", st, t);
            await k.Account.SignInGuest();
            await k.Profile.Save(new Dictionary<string, object> { { "p1", 9 } });
            gid = k.Current.UserId;
            _ = k.Account.SignInEmail(fresh, pw);                   // registered field_rule: p1 max(4, 9)
            await t.Hung.Task;
            Check("kill (b): server: guest already gone", await UserStatus(gid) == 404 && st.Get(GJClient.MergeKey) != null);
            k2 = Make("fixture_a", st);
            p = await k2.Profile.Get();
            Check("kill (b): restart ends on the existing account, not a dead guest", !k2.IsGuest && k2.Current.UserId == freshId && StoredUser(st) == freshId && L(p["p1"]) == 9, k2.Current?.UserId + " " + GJJson.Write(p));
            Check("kill (b): merge record cleared", st.Get(GJClient.MergeKey) == null);
        }
    }
}
