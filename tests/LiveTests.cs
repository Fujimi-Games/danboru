using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;

namespace Fujimi.Danboru.Tests
{
    /// <summary>A server stand-in: each request goes to a handler by RPC name; records every call.</summary>
    sealed class Router : IHttpTransport
    {
        public List<(string Fn, Dictionary<string, object> Body, Dictionary<string, string> Headers)> Calls = new List<(string, Dictionary<string, object>, Dictionary<string, string>)>();
        public Func<string, Dictionary<string, object>, HttpResult> Handle = (fn, b) => new HttpResult(200, fn == "resolve_shop" ? "null" : "{}");
        public bool Offline;
        public Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            var fn = url.Substring(url.LastIndexOf('/') + 1);
            var b = GJJson.Obj(GJJson.Parse(body ?? "null"));
            Calls.Add((fn, b, new Dictionary<string, string>(headers)));
            if (Offline) throw new HttpRequestException("offline");
            return Task.FromResult(Handle(fn, b));
        }
        public List<Dictionary<string, object>> Events() => Calls.Where(c => c.Fn == "ingest_events").SelectMany(c => GJJson.Arr(GJJson.Obj(c.Body["p_batch"])["events"]).Select(GJJson.Obj)).ToList();
    }
    sealed class FakeClock : IDanboruClock { public DateTime UtcNow { get; set; } = new DateTime(2026, 11, 24, 12, 0, 0, DateTimeKind.Utc); }

    /// <summary>The Unity runtime against fakes, then against the local backend.</summary>
    static class LiveTests
    {
        static Action<string, bool, string> Check;
        const string Url = "http://127.0.0.1:56321", Key = "public-key";

        static DanboruOptions Opts(Action<DanboruOptions> f = null)
        {
            var o = new DanboruOptions { ApiUrl = Url, PublicApiKey = Key, AppKey = "app_test0001", Platform = "pc", AppVersion = "1.2.3", DefaultPurpose = "play_data", NoticeVersion = "n1",
                Purposes = new List<DanboruPurpose> { new DanboruPurpose("play_data"), new DanboruPurpose("crash_data") { LawfulBasis = "legitimate_interest" } } };
            f?.Invoke(o); return o;
        }

        public static async Task Run(Action<string, bool, string> check)
        {
            Check = check;
            await ConsentAndQueue();
            await SessionsAndBatches();
            await Settings();
            await LocationsShopsBundles();
            await RestartsAndStore();
            await GameControls();
            await Network();
            await Moderation();
        }

        // the player's moderation status, warnings, reports and appeals, all with the player's token (FIXTURE keys)
        static async Task Moderation()
        {
            var r = new Router(); bool acked = false;
            r.Handle = (fn, b) =>
            {
                if (fn == "get_my_moderation") return new HttpResult(200, acked ? "{\"restrictions\":[],\"warnings\":[]}" : "{\"restrictions\":[{\"action_id\":\"mac_r\",\"type\":\"mute_x\",\"notice\":{\"subject\":\"S\",\"body\":\"B\"}}],\"warnings\":[{\"action_id\":\"mac_w\"}]}");
                if (fn == "acknowledge_moderation_warning") { acked = true; return new HttpResult(204, ""); }
                if (fn == "report_player") return new HttpResult(200, "{\"report_id\":\"prp_1\",\"duplicate\":false}");
                if (fn == "appeal_moderation") return new HttpResult(200, "{\"appeal_id\":\"apl_1\"}");
                return new HttpResult(200, "{}");
            };
            var c = new DanboruClient(Opts(o => o.AccessToken = () => Task.FromResult("player-token")), r, new MemorySessionStore(), new FakeClock());
            var st = await c.ModerationStatus();
            Check("ModerationStatus returns restrictions and warnings", st != null && ((List<object>)st["restrictions"]).Count == 1 && ((List<object>)st["warnings"]).Count == 1, GJJson.Write(st));
            Check("moderation calls carry the player's token", r.Calls.Last().Headers["Authorization"] == "Bearer player-token", "");
            Check("AcknowledgeWarning records it and the warning leaves", await c.AcknowledgeWarning("mac_w") && ((List<object>)(await c.ModerationStatus())["warnings"]).Count == 0, "");
            Check("AcknowledgeWarning refuses an empty id without a request", !await c.AcknowledgeWarning("") && r.Calls.Count(x => x.Fn == "acknowledge_moderation_warning") == 1, "");
            Check("ReportPlayer sends the game's context and returns the report id", await c.ReportPlayer("p2", "cheating", null, new Dictionary<string, object> { { "match", "m9" } }) == "prp_1"
                && (string)GJJson.Obj(r.Calls.Last(x => x.Fn == "report_player").Body["p_context"])["match"] == "m9", GJJson.Write(r.Calls.Last().Body));
            Check("ReportPlayer needs a player and a reason", await c.ReportPlayer("", "spam") == null, "");
            Check("Appeal returns the appeal id; an empty statement is refused", await c.Appeal("mac_r", "Not me") == "apl_1" && await c.Appeal("mac_r", "  ") == null, "");
        }

        // the player's token on requests, achievements and backer rewards read-only (FIXTURE keys)
        static async Task Network()
        {
            var r = new Router(); string token = "player-token"; bool claimed = false;
            r.Handle = (fn, b) =>
            {
                if (fn == "network_achievements_list") return new HttpResult(200, "[{\"key\":\"ach_x\",\"display_name\":null,\"hidden\":true,\"points\":10,\"check\":\"rule\",\"progress\":1,\"target\":2,\"unlocked_at\":null}]");
                if (fn == "network_rewards_pending") return new HttpResult(200, claimed ? "[]" : "[{\"grant_id\":\"rgr_1\",\"reward\":{\"kind\":\"resource\",\"key\":\"res_x\",\"quantity\":3}}]");
                if (fn == "network_rewards_claim") { if (claimed) return new HttpResult(400, "{\"message\":\"already claimed\"}"); claimed = true; return new HttpResult(200, "{\"claimed\":true}"); }
                return new HttpResult(200, "{}");
            };
            var c = new DanboruClient(Opts(o => o.AccessToken = () => Task.FromResult(token)), r, new MemorySessionStore(), new FakeClock());
            c.Grant("play_data");
            var list = await c.AchievementsList();
            Check("AchievementsList returns the game's achievements with the player's progress", list != null && list.Count == 1 && (string)GJJson.Obj(list[0])["key"] == "ach_x", GJJson.Write(list));
            Check("requests carry the signed-in player's token instead of the public key", r.Calls.Last().Headers["Authorization"] == "Bearer player-token" && r.Calls.Last().Headers["apikey"] == Key, r.Calls.Last().Headers["Authorization"]);
            var pending = await c.RewardsPending();
            Check("RewardsPending lists rewards waiting for the game", pending != null && pending.Count == 1, GJJson.Write(pending));
            Check("RewardsClaim confirms once and reports a second claim as already claimed", await c.RewardsClaim("rgr_1") == RewardClaim.Claimed && await c.RewardsClaim("rgr_1") == RewardClaim.AlreadyClaimed && (await c.RewardsPending()).Count == 0, "");
            Check("RewardsClaim refuses an empty id without a request", await c.RewardsClaim("") == RewardClaim.Failed && !r.Calls.Any(x => x.Fn == "network_rewards_claim" && (string)x.Body["p_grant_id"] == ""), "");
            await c.Refresh();
            Check("settings keep the public key even when a player is signed in", r.Calls.Last(x => x.Fn == "resolve_config").Headers["Authorization"] == "Bearer " + Key, "");
            c.Track("before_login"); c.SetLogin("22222222-2222-2222-2222-222222222222"); c.Track("after_login"); c.SetLogin("not a uuid"); await c.Flush();
            var stamped = r.Events().ToDictionary(e => (string)e["key"], e => e.ContainsKey("login_id") ? (string)e["login_id"] : null);
            Check("events carry the login they happened under (SetLogin); a bad id is refused", stamped["before_login"] == null && stamped["after_login"] == "22222222-2222-2222-2222-222222222222", GJJson.Write(stamped));
            Check("events go with the player's token", r.Calls.Last(x => x.Fn == "ingest_events").Headers["Authorization"] == "Bearer player-token", "");
            var old = r.Handle; r.Handle = (fn, b) => fn == "ingest_events" ? new HttpResult(401, "{}") : old(fn, b);
            var r401 = new Router(); r401.Handle = (fn, b) => fn == "ingest_events" ? new HttpResult(r401.Calls.Count(x => x.Fn == "ingest_events") == 1 ? 401 : 200, "{\"accepted\":1,\"duplicate\":0,\"rejected\":[]}") : new HttpResult(200, "{}");
            var c2 = new DanboruClient(Opts(o => o.AccessToken = () => Task.FromResult("expired")), r401, new MemorySessionStore(), new FakeClock());
            c2.Grant("play_data"); c2.Track("x_event"); await c2.Flush();
            var sends = r401.Calls.Where(x => x.Fn == "ingest_events").ToList();
            Check("events refused with an expired token are sent again with the public key", sends.Count >= 2 && sends[0].Headers["Authorization"] == "Bearer expired" && sends[1].Headers["Authorization"] == "Bearer " + Key, string.Join(",", sends.Select(x => x.Headers["Authorization"])));
            r.Handle = old;
            token = null; await c.AchievementsList();
            Check("without a signed-in player the public key is sent", r.Calls.Last().Headers["Authorization"] == "Bearer " + Key, r.Calls.Last().Headers["Authorization"]);
            Check("the client has no call that unlocks an achievement", !typeof(DanboruClient).GetMethods().Any(m => m.Name.Contains("Unlock") || m.Name.Contains("GrantAvatar")), "");
            r.Handle = (fn, b) => new HttpResult(500, "{}");
            Check("a failed call answers null, not an empty list", await c.AchievementsList() == null && await c.RewardsPending() == null, "");
        }

        // 0.5.1, asked for by the first Unity game: no disk writes or sends mid-play unless the game allows them, shared properties, quiet consent, fewer coverage events, crashes
        static async Task GameControls()
        {
            var r = new Router(); var clk = new FakeClock(); var st = new MemorySessionStore();
            var c = new DanboruClient(Opts(o => { o.SaveIntervalSeconds = 0; o.FlushIntervalSeconds = 0; }), r, st, clk);
            c.Grant("play_data"); await c.Flush();
            var before = st.Get("danboru.app_test0001.state"); int calls = r.Calls.Count;
            clk.UtcNow = clk.UtcNow.AddMinutes(1);   // so the session's last activity, and with it the saved state, changes
            for (int i = 0; i < 60; i++) c.Track("round_step", new Dictionary<string, object> { { "i", i } });
            clk.UtcNow = clk.UtcNow.AddHours(1); c.Tick();
            Check("manual mode: nothing is sent or written while the game plays, even past the batch size and the old intervals", r.Calls.Count == calls && st.Get("danboru.app_test0001.state") == before && c.QueueLength >= 60, "calls " + (r.Calls.Count - calls));
            await c.Flush();
            Check("manual mode: Flush sends everything and writes the device file", c.QueueLength == 0 && st.Get("danboru.app_test0001.state") != before, "left " + c.QueueLength);
            r.Handle = (fn, b) => new HttpResult(503, "{\"message\":\"busy\"}");
            int configCalls = r.Calls.Count(x => x.Fn == "resolve_config");
            c.Track("round_step");   // an hour later: this starts a new session
            Check("manual mode: a new session fetches no settings by itself", r.Calls.Count(x => x.Fn == "resolve_config") == configCalls, "");
            await c.Flush(); calls = r.Calls.Count; int waiting = c.QueueLength;
            r.Handle = (fn, b) => new HttpResult(200, "{}");
            clk.UtcNow = clk.UtcNow.AddMinutes(20); c.Tick();
            Check("manual mode: a failed send is not retried on a timer", r.Calls.Count == calls && waiting > 0 && c.QueueLength == waiting, "calls +" + (r.Calls.Count - calls) + " queue " + c.QueueLength);
            await c.Flush();
            Check("manual mode: the next Flush retries it", c.QueueLength == 0, "");

            c.Register("build", "1.4.0"); c.Register("seed", 42); c.Register("$platform", "x"); c.Register("bad", new object()); c.Register("nan", double.NaN); c.Register("inf", float.PositiveInfinity);
            c.Track("round_end", new Dictionary<string, object> { { "seed", 7 } }); await c.Flush();
            var ev = r.Events().Last(e => (string)e["key"] == "round_end"); var props = GJJson.Obj(ev["props"]);
            Check("Register adds a property to every event; the event's own value wins; $ keys and odd values are refused", (string)props["build"] == "1.4.0" && (long)props["seed"] == 7 && (string)props["$platform"] == "pc" && !props.ContainsKey("bad") && !props.ContainsKey("nan") && !props.ContainsKey("inf"), GJJson.Write(props));
            c.Unregister("build"); c.Track("round_end"); await c.Flush();
            Check("Unregister stops it", !GJJson.Obj(r.Events().Last(e => (string)e["key"] == "round_end")["props"]).ContainsKey("build"), "");

            int consents = r.Calls.Count(x => x.Fn == "record_consent");
            c.Grant("play_data"); c.Grant("play_data"); await c.Flush();
            Check("repeating the same consent answer records nothing", r.Calls.Count(x => x.Fn == "record_consent") == consents, "");
            var nst = new MemorySessionStore();
            var n1 = new DanboruClient(Opts(), r, nst, clk); n1.Grant("play_data"); await n1.Flush(); int k1 = r.Calls.Count(x => x.Fn == "record_consent");
            var n2 = new DanboruClient(Opts(o => o.NoticeVersion = "n2"), r, nst, clk); n2.Grant("play_data"); await n2.Flush();
            Check("the same answer under a new notice version is recorded", r.Calls.Count(x => x.Fn == "record_consent") == k1 + 1 && (string)r.Calls.Last(x => x.Fn == "record_consent").Body["p_notice_version"] == "n2", "");

            var cb = new DanboruClient(Opts(o => o.ConfigCoverage = "batched"), r, new MemorySessionStore(), clk); cb.Grant("play_data"); await cb.Flush();
            cb.Get("k_a", 1); cb.Get("k_b", 2); cb.Get("k_a", 1); await cb.Flush();
            var cov = r.Events().Where(e => (string)e["key"] == "$config_coverage" && (string)e["actor_id"] == cb.AnonymousId).ToList();
            Check("batched coverage: one event listing the settings read, with each coded default's type", cov.Count == 1 && GJJson.Arr(GJJson.Obj(cov[0]["props"])["config_keys"]).Count == 2
                && (string)GJJson.Obj(GJJson.Obj(cov[0]["props"])["coded_default_types"])["k_a"] == "Int32", cov.Count + "");
            var co = new DanboruClient(Opts(o => o.ConfigCoverage = "off"), r, new MemorySessionStore(), clk); co.Grant("play_data"); co.Get("k_a", 1); await co.Flush();
            Check("coverage off: none", !r.Events().Any(e => (string)e["key"] == "$config_coverage" && (string)e["actor_id"] == co.AnonymousId), "");

            string first = c.TrackCrash("NullReferenceException", "Object reference not set", "at A.B()\nat C.D()");
            string again = c.TrackCrash("NullReferenceException", "Object reference not set", "at A.B()\nat C.D()");
            for (int i = 0; i < 40; i++) c.TrackCrash("E" + i, "m", "at X" + i);
            await c.Flush();
            var crashes = r.Events().Where(e => (string)e["key"] == "$crash" && (string)e["actor_id"] == c.AnonymousId).ToList();
            Check("crashes: each kind once per session, at most 25, with type and stack", first != null && again == null && crashes.Count == 25 && (string)GJJson.Obj(crashes[0]["props"])["$exception_type"] == "NullReferenceException", crashes.Count + "");

            var saver = new MemorySessionStore();
            var cs = new DanboruClient(Opts(o => { o.SaveIntervalSeconds = 0; o.FlushIntervalSeconds = 3600; }), new Router(), saver, clk); cs.Grant("play_data"); var s0 = saver.Get("danboru.app_test0001.state");
            cs.Track("x_y"); clk.UtcNow = clk.UtcNow.AddSeconds(30); cs.Tick();
            Check("SaveIntervalSeconds = 0: no disk write from Tick", saver.Get("danboru.app_test0001.state") == s0, "");
            cs.OnPause(); Check("…but pause writes it", saver.Get("danboru.app_test0001.state") != s0, "");
        }

        static async Task RestartsAndStore()
        {
            var r = new Router(); var clk = new FakeClock(); var st = new MemorySessionStore();
            r.Handle = (fn, b) => new HttpResult(200, "{}");
            var c = new DanboruClient(Opts(), r, st, clk); c.Grant("play_data"); c.Track("a_thing"); await c.Flush(); c.SaveNow();
            clk.UtcNow = clk.UtcNow.AddMinutes(5);
            var c2 = new DanboruClient(Opts(), r, st, clk); await c2.Flush();
            Check("a restart within the session timeout resumes the session (no new $session_start, no $session_end)", r.Events().Count(e => (string)e["key"] == "$session_start") == 1 && !r.Events().Any(e => (string)e["key"] == "$session_end"), GJJson.Write(r.Events().Select(e => e["key"]).ToList()));
            c2.SaveNow(); clk.UtcNow = clk.UtcNow.AddHours(2);
            var c3 = new DanboruClient(Opts(), r, st, clk); await c3.Flush();
            Check("a restart after the timeout ends the old session (even if the app was killed) and starts a new one", r.Events().Count(e => (string)e["key"] == "$session_end") == 1 && r.Events().Count(e => (string)e["key"] == "$session_start") == 2, "");
            Check("$install is sent once per device", r.Events().Count(e => (string)e["key"] == "$install") == 1, "");

            // a denial made offline before any storage consent is sent on the next launch
            var off = new Router { Offline = true }; var st2 = new MemorySessionStore();
            var d1 = new DanboruClient(Opts(), off, st2, clk); d1.Deny("play_data"); await d1.Flush();
            var on = new Router { Handle = (fn, b) => new HttpResult(200, "{}") };
            var d2 = new DanboruClient(Opts(), on, st2, clk); clk.UtcNow = clk.UtcNow.AddSeconds(10); d2.Tick();
            for (int i = 0; i < 20 && !on.Calls.Any(x => x.Fn == "record_consent"); i++) await Task.Yield();
            Check("a consent record waiting on the device is sent at the next launch, even with nothing else to send", on.Calls.Any(x => x.Fn == "record_consent" && (string)GJJson.Obj(x.Body["p_states"])["play_data"] == "denied"), "");
            Check("with storage denied, only the consent choice and the unsent consent record are on the device", st2.Get("danboru.app_test0001.state") == null, "");

            // values: no exception from a scope with text, and big whole numbers stay exact
            var cr = new Router();
            cr.Handle = (fn, b) => fn == "resolve_config" ? new HttpResult(200, "{\"values\":[{\"key\":\"big\",\"value\":9007199254740993},{\"key\":\"lvl\",\"value\":2,\"scope\":{\"stage\":[1,5]}}]}") : new HttpResult(200, "{}");
            var cv = new DanboruClient(Opts(), cr, new MemorySessionStore(), clk); await cv.Refresh();
            bool threw = false; int lvl = 0;
            try { lvl = cv.Get("lvl", 1, new Dictionary<string, object> { { "stage", "three" } }); } catch (Exception) { threw = true; }
            Check("a scope given text where a number is expected does not throw; it just does not match", !threw && lvl == 1, "");
            Check("whole numbers above 2^53 stay exact in Get<long>", cv.Get("big", 0L) == 9007199254740993L, cv.Get("big", 0L).ToString());

            // the file store: survives a restart, recovers a write cut short, keeps going when a write fails
            var dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "danboru-store-" + Guid.NewGuid().ToString("N"));
            var path = System.IO.Path.Combine(dir, "s.json");
            var fs = new FileSessionStore(path); fs.Set("a", "1"); fs.Set("b", "2"); fs.Remove("a");
            Check("the file store keeps values across instances", new FileSessionStore(path).Get("b") == "2" && new FileSessionStore(path).Get("a") == null, "");
            System.IO.File.Move(path, path + ".tmp");
            Check("a write cut between the temporary file and the replace is recovered", new FileSessionStore(path).Get("b") == "2", "");
            System.IO.File.WriteAllText(path, "{not json");
            Check("a damaged file starts over instead of failing", new FileSessionStore(path + ".x").Get("b") == null, "");
            System.IO.Directory.Delete(dir, true);
        }

        static async Task ConsentAndQueue()
        {
            var r = new Router(); var st = new MemorySessionStore(); var clk = new FakeClock();
            var c = new DanboruClient(Opts(), r, st, clk);
            c.Track("level_done", new Dictionary<string, object> { { "score", 12 } });
            await c.Flush();
            Check("events of a purpose without consent are held, not sent", r.Events().Count == 0 && c.QueueLength >= 2, "queue " + c.QueueLength);
            Check("nothing is kept on the device before the storage purpose is granted", st.Get("danboru.app_test0001.state") == null, "");
            c.Track("crash_report", null, "crash_data");
            c.Grant("play_data");
            await c.Flush();
            var consentCall = r.Calls.FirstOrDefault(x => x.Fn == "record_consent");
            Check("granting sends record_consent with the anonymous id and notice version", consentCall.Body != null && (string)consentCall.Body["p_actor_id"] == c.AnonymousId
                && (string)GJJson.Obj(consentCall.Body["p_states"])["play_data"] == "granted" && (string)consentCall.Body["p_notice_version"] == "n1", consentCall.Body == null ? "none" : GJJson.Write(consentCall.Body));
            var ev = r.Events();
            Check("held events are sent once consent is granted, with session, platform and version", ev.Any(e => (string)e["key"] == "level_done" && (long)GJJson.Obj(e["props"])["score"] == 12
                && (string)GJJson.Obj(e["props"])["$platform"] == "pc" && (string)GJJson.Obj(e["props"])["$app_version"] == "1.2.3" && e["session_id"] is string && (string)e["actor_id"] == c.AnonymousId), GJJson.Write(ev));
            Check("a legitimate-interest purpose is sent without consent", ev.Any(e => (string)e["key"] == "crash_report" && (string)e["purpose_id"] == "crash_data"), "");
            Check("the first launch with storage consent sends $install and $session_start", ev.Any(e => (string)e["key"] == "$install") && ev.Any(e => (string)e["key"] == "$session_start"), "");
            Check("the requests carry the public key and the SDK name", consentCall.Headers["apikey"] == Key && consentCall.Headers["X-Client-Info"].StartsWith("danboru-unity/"), "");
            Check("the anonymous id is kept once storage is allowed", (string)GJJson.Obj(GJJson.Parse(st.Get("danboru.app_test0001.state")))["anon"] == c.AnonymousId, st.Get("danboru.app_test0001.state"));
            Check("a bad event key and an unknown system event are refused", c.Track("Level Done") == null && c.Track("$made_up") == null, "");

            // offline: events wait on the device and survive a restart; the same anonymous id comes back
            r.Offline = true;
            c.Track("level_done", new Dictionary<string, object> { { "score", 1 } });
            await c.Flush();
            c.SaveNow();
            var anon = c.AnonymousId;
            var r2 = new Router();
            var c2 = new DanboruClient(Opts(), r2, st, clk);
            await c2.Flush();
            Check("offline events survive a restart and are sent on the next launch, under the same anonymous id", c2.AnonymousId == anon && r2.Events().Any(e => (string)e["key"] == "level_done" && (long)GJJson.Obj(e["props"])["score"] == 1), GJJson.Write(r2.Events().Select(e => e["key"]).ToList()));
            Check("the choice is remembered across launches (no second consent call)", c2.ConsentState("play_data") == "granted" && !r2.Calls.Any(x => x.Fn == "record_consent"), "");

            int before = r2.Events().Count(e => (string)e["key"] == "level_done");
            c2.Deny("play_data");
            c2.Track("level_done");
            await c2.Flush();
            Check("after a denial, events of that purpose are dropped and the device keeps nothing", r2.Events().Count(e => (string)e["key"] == "level_done") == before && c2.QueueLength == 0
                && st.Get("danboru.app_test0001.state") == null && c2.AnonymousId != anon, c2.AnonymousId);
            Check("a denial is recorded too", r2.Calls.Any(x => x.Fn == "record_consent" && (string)GJJson.Obj(x.Body["p_states"])["play_data"] == "denied"), "");
        }

        static async Task SessionsAndBatches()
        {
            var r = new Router(); var clk = new FakeClock();
            var c = new DanboruClient(Opts(), r, new MemorySessionStore(), clk);
            c.Grant("play_data"); await c.Flush();
            clk.UtcNow = clk.UtcNow.AddMinutes(10); c.Track("a_thing");
            clk.UtcNow = clk.UtcNow.AddMinutes(45); c.Track("a_thing");   // past the 30 minute timeout
            await c.Flush();
            var ev = r.Events();
            var end = ev.FirstOrDefault(e => (string)e["key"] == "$session_end");
            Check("a pause longer than the timeout ends the session (duration to the last activity) and starts a new one",
                end != null && (long)GJJson.Obj(end["props"])["$session_duration"] == 600 && ev.Count(e => (string)e["key"] == "$session_start") == 2, GJJson.Write(ev.Select(e => e["key"]).ToList()));

            r.Calls.Clear();
            for (int i = 0; i < 120; i++) c.Track("bulk_event", new Dictionary<string, object> { { "i", i } });
            await c.Flush();
            var sizes = r.Calls.Where(x => x.Fn == "ingest_events").Select(x => GJJson.Arr(GJJson.Obj(x.Body["p_batch"])["events"]).Count).ToList();
            Check("each batch carries the time it was sent, by the device's clock", r.Calls.Where(x => x.Fn == "ingest_events").All(x => (string)GJJson.Obj(x.Body["p_batch"])["sent_at"] == clk.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")), "");
            Check("events go in batches of at most 50", sizes.All(n => n <= 50) && sizes.Sum() >= 120, string.Join(",", sizes));

            r.Calls.Clear(); bool slow = true;
            r.Handle = (fn, b) => fn == "ingest_events" && slow && GJJson.Arr(GJJson.Obj(b["p_batch"])["events"]).Count > 10 ? new HttpResult(500, "{\"message\":\"canceling statement due to statement timeout\"}") : new HttpResult(200, "{}");
            for (int i = 0; i < 40; i++) c.Track("bulk_event");
            await c.Flush();
            sizes = r.Calls.Where(x => x.Fn == "ingest_events").Select(x => GJJson.Arr(GJJson.Obj(x.Body["p_batch"])["events"]).Count).ToList();
            Check("a batch the database times out on is split until it fits", c.QueueLength == 0 && sizes.Last() <= 10, string.Join(",", sizes) + " left " + c.QueueLength);

            r.Calls.Clear();
            r.Handle = (fn, b) => new HttpResult(503, "{}");
            c.Track("a_thing"); await c.Flush();
            int tries = r.Calls.Count(x => x.Fn == "ingest_events");
            r.Handle = (fn, b) => new HttpResult(200, "{}");
            c.Tick();
            Check("a server error keeps the events and does not retry before the backoff", c.QueueLength == 1 && r.Calls.Count(x => x.Fn == "ingest_events") == tries, "");
            clk.UtcNow = clk.UtcNow.AddSeconds(2); c.Tick();
            for (int i = 0; i < 20 && c.QueueLength > 0; i++) await Task.Yield();
            Check("after the backoff, Tick sends the events", c.QueueLength == 0, "left " + c.QueueLength);

            // the intake's per-minute limit answers 429; the events stay queued and wait for the backoff
            r.Calls.Clear();
            r.Handle = (fn, b) => fn == "ingest_events" ? new HttpResult(429, "{\"code\":\"PT429\",\"message\":\"retry later\"}") : new HttpResult(200, "{}");
            c.Track("a_thing"); await c.Flush();
            tries = r.Calls.Count(x => x.Fn == "ingest_events");
            r.Handle = (fn, b) => new HttpResult(200, "{}");
            c.Tick();
            Check("a 429 from the intake keeps the events and does not retry before the backoff", tries == 1 && c.QueueLength == 1 && r.Calls.Count(x => x.Fn == "ingest_events") == tries, "tries " + tries + " left " + c.QueueLength);
            clk.UtcNow = clk.UtcNow.AddSeconds(2); c.Tick();
            for (int i = 0; i < 20 && c.QueueLength > 0; i++) await Task.Yield();
            Check("after a 429 and the backoff, Tick sends the events", c.QueueLength == 0, "left " + c.QueueLength);
            r.Handle = (fn, b) => new HttpResult(200, "<html>Sign in to the Wi-Fi</html>");
            c.Track("a_thing"); await c.Flush();
            Check("a 200 that is not the API's answer (a Wi-Fi portal) keeps the events", c.QueueLength == 1, "left " + c.QueueLength);
            r.Handle = (fn, b) => fn == "ingest_events" ? new HttpResult(200, "{\"accepted\":0,\"rejected\":[{\"event_id\":\"x\",\"reason\":\"too_old\"}]}") : new HttpResult(200, "{}");
            int rej = c.DroppedRejected; clk.UtcNow = clk.UtcNow.AddMinutes(2); await c.Flush();
            Check("events the intake rejects in its answer are counted as rejected, not sent", c.QueueLength == 0 && c.DroppedRejected == rej + 1, "rejected " + c.DroppedRejected);
            r.Handle = (fn, b) => new HttpResult(502, "<html>Bad gateway</html>");
            c.Track("a_thing"); await c.Flush();
            Check("an error page from a proxy keeps the events for a retry", c.QueueLength == 1, "");
            r.Calls.Clear();
            r.Handle = (fn, b) => new HttpResult(400, "{\"message\":\"bad\"}");
            clk.UtcNow = clk.UtcNow.AddMinutes(5);
            c.Track("a_thing"); await c.Flush();
            Check("a batch the server refuses as invalid is dropped, not retried for ever", c.QueueLength == 0 && c.DroppedRejected >= 1, "left " + c.QueueLength);

            // the queue is capped
            r.Offline = true; r.Handle = (fn, b) => new HttpResult(200, "{}");
            var small = new DanboruClient(Opts(o => o.MaxQueue = 10), r, new MemorySessionStore(), clk); small.Grant("play_data");
            for (int i = 0; i < 30; i++) small.Track("bulk_event", new Dictionary<string, object> { { "i", i } });
            Check("the queue keeps the newest events up to MaxQueue", small.QueueLength == 10, "" + small.QueueLength);
            r.Offline = false;
        }

        static string ConfigAnswer(params string[] values) => "{\"snapshot\":\"s1\",\"values\":[" + string.Join(",", values) + "],\"bundles\":[{\"bundle_id\":\"bnd_1\",\"label\":\"An event\",\"phase\":\"active\",\"window\":{\"start\":\"2026-11-01T00:00:00Z\",\"end\":\"2999-01-01T00:00:00Z\"}},{\"bundle_id\":\"bnd_old\",\"window\":{\"end\":\"2020-01-01T00:00:00Z\"}}]}";

        static async Task Settings()
        {
            var r = new Router(); var clk = new FakeClock();
            string answer = ConfigAnswer("{\"key\":\"reward_multiplier\",\"value\":3,\"source\":{\"kind\":\"override\",\"id\":\"ovr_1\"},\"bundle_id\":\"bnd_1\"}",
                "{\"key\":\"title_text\",\"value\":\"Hello\"}", "{\"key\":\"reward_multiplier\",\"value\":5,\"scope\":{\"stage\":[1,10]}}",
                "{\"key\":\"table\",\"value\":{\"rows\":[{\"pic\":{\"asset_id\":\"ast_1\",\"path\":\"app_x/ast_1\"}}]},\"shaped\":true}");
            string current = ConfigAnswer();   // the start-up fetch sees nothing scheduled yet
            r.Handle = (fn, b) => fn == "resolve_config" ? new HttpResult(200, current) : new HttpResult(200, "{}");
            var c = new DanboruClient(Opts(), r, new MemorySessionStore(), clk);
            current = answer;
            c.Grant("play_data");
            var seen = new List<ConfigChange>();
            c.OnConfigChange(ch => seen.AddRange(ch), "reward_multiplier");
            await c.Refresh();
            Check("Get returns the scheduled value with the type the game asks for", c.Get("reward_multiplier", 1) == 3 && c.Get("reward_multiplier", 1.0) == 3.0 && c.Get("title_text", "x") == "Hello", "");
            Check("Get returns the coded default when nothing is scheduled or the type does not fit", c.Get("missing", 7) == 7 && c.Get("title_text", 4) == 4 && c.Get("reward_multiplier", "x") == "x", "");
            Check("a scoped value applies inside its scope only", c.Get("reward_multiplier", 1, new Dictionary<string, object> { { "stage", 4 } }) == 5 && c.Get("reward_multiplier", 1, new Dictionary<string, object> { { "stage", 40 } }) == 3, "");
            var table = c.Get<object>("table", null) as Dictionary<string, object>;
            var pic = GJJson.Obj(GJJson.Obj(GJJson.Arr(table?["rows"])?[0])?["pic"]);
            Check("a structured value comes as objects, and its images gain a url", pic != null && (string)pic["url"] == Url + "/storage/v1/object/public/overlay-assets/app_x/ast_1", pic == null ? "null" : GJJson.Write(pic));
            Check("OnConfigChange tells the game which watched settings changed", seen.Count == 1 && seen[0].Key == "reward_multiplier" && Convert.ToInt64(seen[0].Current) == 3, string.Join(",", seen.Select(x => x.Key)));
            await c.Flush();
            var ev = r.Events();
            Check("reading an override's value logs $override_exposure once per session", ev.Count(e => (string)e["key"] == "$override_exposure") == 1, "");
            Check("the settings request names the player and the build", r.Calls.Where(x => x.Fn == "resolve_config").All(x => (string)GJJson.Obj(x.Body["p_identity"])["anonymous_id"] == c.AnonymousId && (string)GJJson.Obj(x.Body["p_identity"])["app_version"] == "1.2.3"), "");
            Check("live events: the running one with its settings, not the ended one", c.GetBundles().Count == 1 && c.GetBundles()[0].BundleId == "bnd_1" && c.GetBundles()[0].Keys.SequenceEqual(new[] { "reward_multiplier" }) && c.GetBundles()[0].Label == "An event", "");
            // offline start: the kept answer is used
            var st = new MemorySessionStore();
            var c1 = new DanboruClient(Opts(), r, st, clk); c1.Grant("play_data"); await c1.Refresh(); c1.SaveNow();
            var off = new Router { Offline = true };
            var c2 = new DanboruClient(Opts(), off, st, clk);
            await c2.LastRefresh;
            Check("offline, the last kept settings are used", c2.Get("reward_multiplier", 1) == 3, "");
        }

        static async Task LocationsShopsBundles()
        {
            var r = new Router(); var clk = new FakeClock();
            string items = "[{\"item_id\":\"it_1\",\"name\":\"One\",\"layout\":\"card\",\"fields\":{\"headline\":\"A\",\"banner\":{\"asset_id\":\"ast_9\",\"path\":\"app_x/ast_9\"}},\"frequency_cap\":{\"max_impressions\":1,\"per\":\"session\"}},"
                + "{\"item_id\":\"it_2\",\"name\":\"Two\",\"layout\":\"card\",\"fields\":{\"headline\":\"B\"}},{\"item_id\":\"it_3\",\"name\":\"Three\",\"layout\":\"card\",\"fields\":{}}]";
            r.Handle = (fn, b) =>
            {
                if (fn == "resolve_config")
                {
                    var ctx = GJJson.Obj(GJJson.Obj(b["p_identity"]).ContainsKey("context") ? GJJson.Obj(b["p_identity"])["context"] : null);
                    return new HttpResult(200, ConfigAnswer("{\"key\":\"home.top\",\"value\":" + (ctx != null && ctx.ContainsKey("stage") ? "[{\"item_id\":\"it_ctx\",\"layout\":\"card\",\"fields\":{}}]" : items) + ",\"max_items\":2}"));
                }
                if (fn == "resolve_shop") return (string)b["p_shop_key"] == "store" ? new HttpResult(200, "{\"shop_key\":\"store\",\"shop_version\":3,\"placements\":{\"spot_b\":{\"offers\":[]},\"spot_a\":{\"offers\":[{\"offer_id\":\"off_1\",\"layout\":\"lay_a\",\"fields\":{\"pick\":{\"sku\":\"pack_a\",\"purchase\":\"one_time\",\"price\":{\"amount_minor\":499,\"currency\":\"USD\"},\"contents\":[{\"resource\":\"res_a\",\"quantity\":5,\"image\":{\"sha256\":\"abc\",\"path\":\"resources/app_x/abc.png\"}}]}}}]}}}") : new HttpResult(200, "null");
                return new HttpResult(200, "{}");
            };
            var c = new DanboruClient(Opts(), r, new MemorySessionStore(), clk);
            c.Grant("play_data"); await c.Refresh();
            var loc = await c.GetLocation("home.top");
            Check("a Location gives the items best first, at most max_items, with image urls", loc.Count == 2 && loc[0].ItemId == "it_1" && loc[0].Layout == "card" && (string)GJJson.Obj(loc[0].Fields["banner"])["url"] == Url + "/storage/v1/object/public/overlay-assets/app_x/ast_9", loc.Count + "");
            c.MarkOverlayShown("home.top", loc[0]);
            c.TrackOverlayClick("home.top", loc[1], new Dictionary<string, object> { { "type", "game" }, { "key", "open_panel" } });
            loc = await c.GetLocation("home.top");
            Check("an item that reached its cap gives its slot to the next one", loc.Count == 2 && loc[0].ItemId == "it_2" && loc[1].ItemId == "it_3", string.Join(",", loc.Select(x => x.ItemId)));
            clk.UtcNow = clk.UtcNow.AddHours(2);   // a new session: the per-session cap starts again
            loc = await c.GetLocation("home.top");
            Check("a per-session cap starts again in a new session", loc[0].ItemId == "it_1", loc[0].ItemId);
            var withCtx = await c.GetLocation("home.top", new Dictionary<string, object> { { "stage", 3 }, { "Bad Key", 1 } });
            Check("with a context, the Location is asked for again with it (bad keys left out)", withCtx.Count == 1 && withCtx[0].ItemId == "it_ctx"
                && r.Calls.Any(x => x.Fn == "resolve_config" && GJJson.Obj(x.Body["p_identity"]).ContainsKey("context") && GJJson.Obj(GJJson.Obj(x.Body["p_identity"])["context"]).Count == 1), "");
            await c.Flush();
            var ev = r.Events();
            Check("impressions and clicks are sent with the location and item", ev.Any(e => (string)e["key"] == "$overlay_impression" && (string)GJJson.Obj(e["props"])["item_id"] == "it_1")
                && ev.Any(e => (string)e["key"] == "$overlay_click" && (string)GJJson.Obj(e["props"])["action_key"] == "open_panel" && (string)GJJson.Obj(e["props"])["location_key"] == "home.top"), "");
            var shop = await c.GetShop("store");
            var offer = GJJson.Obj(GJJson.Arr(GJJson.Obj(GJJson.Obj(shop?["placements"])?["spot_a"])?["offers"])?[0]);
            var pick = GJJson.Obj(GJJson.Obj(offer?["fields"])?["pick"]);
            var content = GJJson.Obj(GJJson.Arr(pick?["contents"])?[0]);
            Check("an offer arrives with its layout and its product's base price; a placement without offers is an empty list", (string)offer?["layout"] == "lay_a" && (long)GJJson.Obj(pick?["price"])["amount_minor"] == 499
                && GJJson.Arr(GJJson.Obj(GJJson.Obj(shop["placements"])["spot_b"])["offers"]).Count == 0, "");
            var two = GJJson.Obj(GJJson.Parse("{\"offer_id\":\"off_2\",\"fields\":{\"rows\":[{\"a\":{\"sku\":\"s1\",\"purchase\":\"one_time\"}},{\"a\":{\"sku\":\"s2\",\"purchase\":\"one_time\"}}]}}"));
            c.MarkOfferShown("spot_a", offer); c.TrackOfferDismiss("spot_a", two); c.TrackOfferClick("spot_a", two, "s2");
            Check("an offer event without a placement or an offer is refused", c.MarkOfferShown("", offer) == null && c.TrackOfferClick("spot_a", null) == null && c.TrackOfferDismiss("spot_a", new Dictionary<string, object>()) == null, "");
            await c.Flush();
            var oe = r.Events().Where(e => ((string)e["key"]).StartsWith("$offer_")).Select(e => { var p = GJJson.Obj(e["props"]); return e["key"] + " " + p["placement_key"] + " " + p["offer_id"] + " " + (p.ContainsKey("sku") ? p["sku"] : "-"); }).ToList();
            Check("offer events carry the placement, the offer and the SKU when it is certain", string.Join("|", oe) == "$offer_impression spot_a off_1 pack_a|$offer_dismiss spot_a off_2 -|$offer_click spot_a off_2 s2", string.Join("|", oe));
            Check("a shop arrives with its products' contents and resource images with urls", content != null && (string)GJJson.Obj(content["image"])["url"] == Url + "/storage/v1/object/public/overlay-assets/resources/app_x/abc.png", content == null ? "null" : GJJson.Write(content));
            Check("an unpublished shop is null, and a bad key is refused without a request", await c.GetShop("other_shop") == null && await c.GetShop("Bad Key") == null && !r.Calls.Any(x => x.Fn == "resolve_shop" && (string)x.Body["p_shop_key"] == "Bad Key"), "");
            var withStore = new DanboruClient(Opts(o => o.Store = "app_store"), r, new MemorySessionStore(), clk);
            await withStore.GetShop("store");
            Check("the player's store goes with the shop request", r.Calls.Any(x => x.Fn == "resolve_shop" && GJJson.Obj(x.Body["p_identity"]).ContainsKey("store") && (string)GJJson.Obj(x.Body["p_identity"])["store"] == "app_store"), "");
            r.Handle = (fn, b) => fn == "report_store_products" ? new HttpResult(200, "{\"recorded\":2}") : new HttpResult(200, "{}");
            int rec = await withStore.ReportStoreProducts("app_store", new[] { "pack_a", "pack_a", "", "pack_b" }, new[] { "pack_c" });
            var rep = r.Calls.Last(x => x.Fn == "report_store_products").Body;
            Check("ReportStoreProducts sends the store, the ids (without duplicates) and the device id", rec == 2 && (string)rep["p_store"] == "app_store" && GJJson.Arr(rep["p_found"]).Count == 2 && GJJson.Arr(rep["p_missing"]).Count == 1 && (string)rep["p_device"] == withStore.AnonymousId, GJJson.Write(rep));
            Check("ReportStoreProducts refuses an unknown store without a request", await withStore.ReportStoreProducts("nowhere", new[] { "a" }) == -1, "");
            r.Offline = true;
            var kept = await c.GetShop("store");
            Check("offline, the last answer for the shop is returned", kept != null && (long)kept["shop_version"] == 3, "");
        }

        // ---------------------------------------------------------------- the real backend
        public static async Task Backend(Action<string, bool, string> check, string anonKey, string serviceKey, string url)
        {
            Check = check;
            var http = new HttpClient();
            async Task<object> Rpc(string fn, object args, string key)
            {
                var req = new HttpRequestMessage(HttpMethod.Post, url + "/rest/v1/rpc/" + fn) { Content = new StringContent(GJJson.Write(args), Encoding.UTF8, "application/json") };
                req.Headers.TryAddWithoutValidation("apikey", key); req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + key);
                var res = await http.SendAsync(req); var text = await res.Content.ReadAsStringAsync();
                if (!res.IsSuccessStatusCode) throw new Exception(fn + ": " + (int)res.StatusCode + " " + text);
                return GJJson.Parse(text);
            }
            var studio = GJJson.Obj(GJJson.Arr(await Rpc("create_studio", new Dictionary<string, object> { { "p_display_name", "Unity Runtime Studio" } }, serviceKey))[0]);
            var games = GJJson.Arr(await Rpc("create_game", new Dictionary<string, object> { { "p_org_id", studio["org_id"] }, { "p_display_name", "Unity Runtime Game" } }, serviceKey)).Select(GJJson.Obj).ToList();
            var dev = games.First(g => (string)g["environment"] == "development");
            string app = (string)dev["app_key"], secret = (string)dev["app_secret"];
            await Rpc("publish_config_definitions", new Dictionary<string, object> { { "p_app_key", app }, { "p_secret", secret }, { "p_configs", new List<object> {
                new Dictionary<string, object> { { "key", "speed" }, { "data_type", "number" }, { "default", 5 }, { "constraints", new Dictionary<string, object> { { "min", 1 }, { "max", 9 } } } } } } }, anonKey);
            var c = new DanboruClient(new DanboruOptions { ApiUrl = url, PublicApiKey = anonKey, AppKey = app, Platform = "pc", AppVersion = "1.0.0", DefaultPurpose = "play_data",
                Purposes = new List<DanboruPurpose> { new DanboruPurpose("play_data") } }, new HttpClientTransport(), new MemorySessionStore());
            await c.LastRefresh;
            c.Grant("play_data");
            c.Track("round_done", new Dictionary<string, object> { { "score", 42 }, { "mode", "hard" } });
            await c.Flush();
            Check("against the local backend: consent and events are accepted", c.Sent >= 3 && c.QueueLength == 0 && c.DroppedRejected == 0, "sent " + c.Sent + ", left " + c.QueueLength + ", rejected " + c.DroppedRejected);
            Check("against the local backend: a setting with nothing scheduled gives the coded default", c.Get("speed", 5) == 5 && await c.Refresh() == "updated", "");
            Check("against the local backend: an unpublished shop is null", await c.GetShop("shop_main") == null, "");
            await Task.CompletedTask;
            Console.WriteLine("  (backend app " + app + ")");
        }
    }
}
