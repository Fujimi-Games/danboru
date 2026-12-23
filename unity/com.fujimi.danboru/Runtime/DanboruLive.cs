using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;

namespace Fujimi.Danboru
{
    /// <summary>A consent purpose the game declares. Events of a purpose wait for its consent unless its legal basis says otherwise.</summary>
    public sealed class DanboruPurpose
    {
        public string Id;
        /// <summary>consent (default), legitimate_interest, contract, legal_obligation</summary>
        public string LawfulBasis = "consent";
        /// <summary>none (default), strictly_necessary, measurement_exempt</summary>
        public string ExemptionClass = "none";
        public DanboruPurpose() { }
        public DanboruPurpose(string id) { Id = id; }
    }

    /// <summary>What RewardsClaim recorded.</summary>
    public enum RewardClaim { Claimed, AlreadyClaimed, Failed }

    /// <summary>Settings for Danboru.Init. Every key, purpose and event name comes from the game.</summary>
    public sealed class DanboruOptions
    {
        /// <summary>A copy whose own fields can change without touching this one (lists and handlers are shared).</summary>
        internal DanboruOptions Copy() { return (DanboruOptions)MemberwiseClone(); }
        /// <summary>The API address of the Metaru server.</summary>
        public string ApiUrl;
        /// <summary>The server's public API key (not a secret).</summary>
        public string PublicApiKey;
        /// <summary>The signed-in player's session token, or null. When it gives one, requests carry it instead of the public key, so Metaru
        /// credits events, achievements and backer rewards to the player's login. With the account client: <c>AccessToken = () => GJ.Client.AccessTokenAsync()</c>.</summary>
        public Func<Task<string>> AccessToken;
        /// <summary>The game's app key for one environment; it decides the environment.</summary>
        public string AppKey;
        /// <summary>The platform sent with every event and used by targeting, for example "pc", "ios", "android".</summary>
        public string Platform = "unknown";
        public string AppVersion;
        public string Locale;
        /// <summary>The store this build sells through: steam, app_store, google_play, epic or stripe. Shops then give only products that store has confirmed.
        /// Unity's Danboru.Init sets app_store on iOS and google_play on Android; PC and web games set it.</summary>
        public string Store;
        public List<DanboruPurpose> Purposes = new List<DanboruPurpose>();
        /// <summary>The purpose of events without their own; without one, such events are held.</summary>
        public string DefaultPurpose;
        public Dictionary<string, string> EventPurposes = new Dictionary<string, string>();
        /// <summary>The purpose that allows keeping data on the device (the anonymous id, the queue, caps). Defaults to DefaultPurpose.</summary>
        public string StoragePurpose;
        public string NoticeVersion;
        public int BatchSize = 20;
        /// <summary>Events per request. The intake runs with a 3 second limit, so keep this modest.</summary>
        public int MaxBatch = 50;
        public int MaxQueue = 1000;
        /// <summary>Seconds between automatic sends. 0 = manual: nothing is sent, retried or refreshed on a timer; the game calls Flush() (and Refresh()) when it suits it.</summary>
        public double FlushIntervalSeconds = 5;
        /// <summary>Seconds between writes of the device file while something changed. 0 = only on Flush, SaveNow, pause, focus loss and quit (no disk write mid-play).</summary>
        public double SaveIntervalSeconds = 2;
        /// <summary>Refresh settings by itself when a scheduled value or live event ends. Off in manual mode (FlushIntervalSeconds = 0).</summary>
        public bool AutoRefreshAtExpiry = true;
        /// <summary>$config_coverage: "each" (one event per setting read, once per session, as the web SDK), "batched" (one event listing the settings read, at the next send) or "off".</summary>
        public string ConfigCoverage = "each";
        /// <summary>Unity: report uncaught exceptions as $crash (at most 25 per session, each kind once). Set by Danboru.Init.</summary>
        public bool CaptureExceptions = true;
        public int SessionTimeoutSeconds = 1800;
        public double RetryBaseSeconds = 1;
        public double MaxBackoffSeconds = 60;
        public bool AutoInstall = true;
        /// <summary>Base for image URLs; default: ApiUrl + /storage/v1/object/public/overlay-assets.</summary>
        public string AssetBaseUrl;
        /// <summary>Receives warnings (code, message). Unity's Danboru.Init logs them.</summary>
        public Action<string, string> OnWarning;
    }

    public interface IDanboruClock { DateTime UtcNow { get; } }
    public sealed class SystemClock : IDanboruClock { public DateTime UtcNow { get { return DateTime.UtcNow; } } }

    /// <summary>One changed setting, for OnConfigChange.</summary>
    public sealed class ConfigChange { public string Key; public object Previous; public object Current; }

    /// <summary>An item to show at a Location: the game draws it with the Layout it names.</summary>
    public sealed class LocationItem
    {
        public string ItemId;
        public string Name;
        public string Layout;
        /// <summary>The Layout's parameter values; images carry "url".</summary>
        public Dictionary<string, object> Fields;
        public Dictionary<string, object> FrequencyCap;
        public string ExpiresAt;
        public Dictionary<string, object> Raw;
    }

    /// <summary>A live event (bundle) reaching this player.</summary>
    public sealed class BundleInfo { public string BundleId; public string Label; public string Phase; public Dictionary<string, object> Window; public List<string> Keys; }

    /// <summary>
    /// The Danboru runtime: consent, events with an offline queue, sessions, settings, Locations, shops and live events.
    /// Plain C#: the Unity layer (Danboru.Init) drives Tick() from Update and calls OnPause/OnQuit. Not thread-safe: call it from one thread.
    /// </summary>
    public sealed class DanboruClient
    {
        public const string SystemPurpose = "$system";
        static readonly string[] ConsentStates = { "granted", "denied", "withdrawn", "objected", "unset" };
        static readonly HashSet<string> SystemEvents = new HashSet<string> { "$install", "$session_start", "$session_end", "$purchase", "$ad_revenue", "$crash", "$attribution", "$progress",
            "$performance", "$resource_flow", "$exposure", "$override_exposure", "$bundle_join", "$config_coverage", "$overlay_impression", "$overlay_click", "$overlay_dismiss" };
        const int MaxEventChars = 32000;

        readonly DanboruOptions o;
        readonly IHttpTransport http;
        readonly ISessionStore store;
        readonly IDanboruClock clock;
        readonly string prefix;
        readonly Random rng = new Random();   // jitter only

        readonly Dictionary<string, DanboruPurpose> purposes = new Dictionary<string, DanboruPurpose>();
        readonly Dictionary<string, string> consent = new Dictionary<string, string>();
        readonly HashSet<string> chosen = new HashSet<string>();
        List<object> pendingConsent = new List<object>();
        bool persist;
        List<Dictionary<string, object>> queue = new List<Dictionary<string, object>>();
        Dictionary<string, object> snapshot;           // {snapshot, values, bundles}
        Dictionary<string, object> session;            // {id, start, last, index}
        long sessionCount;
        Dictionary<string, List<object>> caps = new Dictionary<string, List<object>>();   // cap id -> [{t, s}]
        readonly HashSet<string> exposed = new HashSet<string>(), covered = new HashSet<string>();
        readonly Dictionary<string, Dictionary<string, object>> locations = new Dictionary<string, Dictionary<string, object>>();
        readonly Dictionary<string, Dictionary<string, object>> shops = new Dictionary<string, Dictionary<string, object>>();
        readonly List<KeyValuePair<HashSet<string>, Action<IList<ConfigChange>>>> changeHandlers = new List<KeyValuePair<HashSet<string>, Action<IList<ConfigChange>>>>();
        DateTime? flushDue, retryDue, expiryDue;
        int backoffStep, batchCap, configSeq;
        Task<int> inFlight;
        bool dirty;
        DateTime lastSave;
        readonly Dictionary<string, object> shared = new Dictionary<string, object>();
        string choiceNotice;
        readonly Dictionary<string, object> coveragePending = new Dictionary<string, object>();   // key -> coded default type
        readonly HashSet<string> crashSeen = new HashSet<string>(); int crashCount;
        string installAt;
        Dictionary<string, object> restoredSession;

        /// <summary>The anonymous id of this device (kept across launches only while the storage purpose allows it).</summary>
        public string AnonymousId { get; private set; }
        string login;
        /// <summary>The signed-in player's login id (the auth user id) at sign-in; null at sign-out. Each event carries the login it happened under,
        /// and Metaru credits it only when it arrives with that same login's token (AccessToken), so play queued before another player signs in never counts for them.</summary>
        public void SetLogin(string userId)
        {
            Guid g;
            if (userId != null && !Guid.TryParse(userId, out g)) { Warn("bad_login", "SetLogin needs the signed-in user's id (a UUID) or null."); return; }
            login = userId;
        }

        /// <summary>
        /// Starts over as a new player on this device (sign-out): ends the session, forgets the login, takes a new anonymous id and drops the
        /// settings, Locations and shops fetched for the previous player, then starts a new session. Events already queued keep the ids they were
        /// tracked under. Consent and registered properties stay (they belong to the device). The Danboru facade calls it when GJ signs out.
        /// </summary>
        public void Reset()
        {
            EndSession();
            login = null;
            AnonymousId = NewId();
            snapshot = null; configSeq++;
            locations.Clear(); shops.Clear();
            StartSession();
            if (persist) SaveNow(); else dirty = true;
        }
        public int QueueLength { get { return queue.Count; } }
        public int Sent { get; private set; }
        public int DroppedByConsent { get; private set; }
        public int DroppedRejected { get; private set; }
        public Task LastRefresh { get; private set; }

        public DanboruClient(DanboruOptions options, IHttpTransport transport, ISessionStore sessionStore, IDanboruClock clk = null)
        {
            if (options == null || string.IsNullOrEmpty(options.AppKey)) throw new ArgumentException("DanboruOptions.AppKey is required");
            if (string.IsNullOrEmpty(options.ApiUrl) || string.IsNullOrEmpty(options.PublicApiKey)) throw new ArgumentException("DanboruOptions.ApiUrl and PublicApiKey are required");
            o = options; http = transport; store = sessionStore; clock = clk ?? new SystemClock();
            prefix = "danboru." + o.AppKey + ".";
            foreach (var p in o.Purposes) if (p != null && !string.IsNullOrEmpty(p.Id) && p.Id != SystemPurpose) purposes[p.Id] = p;
            var choice = GJJson.Obj(Load("choice"));
            choiceNotice = choice != null && choice.ContainsKey("$notice_version") ? choice["$notice_version"] as string : null;
            foreach (var id in purposes.Keys)
            {
                object st; string s = null;
                if (choice != null && choice.TryGetValue(id, out st)) { s = st as string; if (Array.IndexOf(ConsentStates, s) >= 0) chosen.Add(id); else s = null; }
                consent[id] = s ?? "unset";
            }
            pendingConsent = GJJson.Arr(Load("pending_consent")) ?? new List<object>();
            AnonymousId = NewId();
            ApplyStorageMode(true);
            var stored = restoredSession; restoredSession = null;
            if (stored != null && Now - Time(stored, "last") <= o.SessionTimeoutSeconds * 1000.0) { session = stored; session["last"] = Now; LastRefresh = Refresh(); }
            else { if (stored != null) { session = stored; EndSession(); } StartSession(); }
            if (queue.Count > 0 || pendingConsent.Count > 0) ScheduleFlush();
        }

        // ------------------------------------------------------------ time and storage
        double Now { get { return (clock.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; } }
        static double Time(Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) && v != null ? Convert.ToDouble(v, CultureInfo.InvariantCulture) : 0; }
        string Iso(double ms) { return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(ms).ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture); }
        static string NewId() { return Guid.NewGuid().ToString(); }   // System.Random is seeded from the boot time on Mono/IL2CPP: two devices could get one id
        object Load(string k) { var s = store.Get(prefix + k); if (s == null) return null; try { return GJJson.Parse(s); } catch (FormatException) { store.Remove(prefix + k); return null; } }
        void Save(string k, object v) { store.Set(prefix + k, GJJson.Write(v)); }
        readonly HashSet<string> warned = new HashSet<string>();
        void Warn(string code, string msg) { if (!warned.Add(code + "|" + msg)) return; if (o.OnWarning != null) { try { o.OnWarning(code, msg); } catch (Exception) { /* a warning handler must not break the SDK */ } } }

        /// <summary>Writes what may be kept on the device (only while the storage purpose allows it).</summary>
        public void SaveNow()
        {
            dirty = false; lastSave = clock.UtcNow;
            if (!persist) return;
            // one key, so a save is one write of the store
            Save("state", new Dictionary<string, object> { { "anon", AnonymousId }, { "install", installAt }, { "queue", queue.Skip(Math.Max(0, queue.Count - o.MaxQueue)).Cast<object>().ToList() },
                { "snapshot", snapshot }, { "session", session }, { "session_count", sessionCount }, { "caps", caps.ToDictionary(kv => kv.Key, kv => (object)kv.Value) } });
        }

        // ------------------------------------------------------------ consent (22)
        string Decision(string purposeId)
        {
            if (string.IsNullOrEmpty(purposeId)) return "hold";
            if (purposeId == SystemPurpose) return "send";
            DanboruPurpose p;
            if (!purposes.TryGetValue(purposeId, out p)) { Warn("unknown_purpose", "Purpose '" + purposeId + "' is not declared; its events are held."); return "hold"; }
            string st; consent.TryGetValue(purposeId, out st); st = st ?? "unset";
            if (p.ExemptionClass == "strictly_necessary") return "send";
            bool objected = st == "denied" || st == "withdrawn" || st == "objected";
            if (p.ExemptionClass == "measurement_exempt" || p.LawfulBasis != "consent") return objected ? "drop" : "send";
            if (st == "granted") return "send";
            return objected ? "drop" : "hold";
        }
        string StoragePurposeId { get { return o.StoragePurpose ?? o.DefaultPurpose; } }
        bool Manual { get { return o.FlushIntervalSeconds <= 0; } }

        void ApplyStorageMode(bool starting)
        {
            bool want = StoragePurposeId != null && Decision(StoragePurposeId) == "send";
            if (want && !persist)
            {
                persist = true;
                var st = GJJson.Obj(Load("state")) ?? new Dictionary<string, object>();
                object x;
                var anon = st.TryGetValue("anon", out x) ? x as string : null;
                if (anon != null && (starting || (session == null && queue.Count == 0))) AnonymousId = anon;
                installAt = st.TryGetValue("install", out x) ? x as string : null;
                if (starting && st.TryGetValue("session", out x)) restoredSession = GJJson.Obj(x);
                var q = GJJson.Arr(st.TryGetValue("queue", out x) ? x : null);
                if (q != null) { var ids = new HashSet<string>(queue.Select(e => e["event_id"] as string)); queue = q.Select(GJJson.Obj).Where(e => e != null && !ids.Contains(e["event_id"] as string)).Concat(queue).ToList(); }
                if (snapshot == null) snapshot = GJJson.Obj(st.TryGetValue("snapshot", out x) ? x : null);
                if (st.TryGetValue("session_count", out x) && IsNumber(x)) sessionCount = Math.Max(sessionCount, Convert.ToInt64(x, CultureInfo.InvariantCulture));
                var cp = GJJson.Obj(st.TryGetValue("caps", out x) ? x : null); if (cp != null) foreach (var kv in cp) if (!caps.ContainsKey(kv.Key)) caps[kv.Key] = GJJson.Arr(kv.Value) ?? new List<object>();
                if (o.AutoInstall && installAt == null) { installAt = Iso(Now); Enqueue("$install", new Dictionary<string, object>(), null, null); }
                SaveNow();   // the $install event and its mark are written together
            }
            else if (!want && persist)
            {
                store.Remove(prefix + "state");
                persist = false;
                AnonymousId = NewId();   // the stored id is retired with the consent that allowed it
                foreach (var e in queue) if (Decision(e["purpose_id"] as string) != "drop") e["anonymous_id"] = AnonymousId;
            }
        }

        /// <summary>The player's consent for each declared purpose: granted, denied, withdrawn, objected or unset.</summary>
        public Dictionary<string, string> AllConsent() { return new Dictionary<string, string>(consent); }
        public string ConsentState(string purposeId) { string s; return consent.TryGetValue(purposeId, out s) ? s : null; }

        /// <summary>Records the player's choices and sends them to record_consent. Returns the purposes that were changed.</summary>
        public List<string> SetConsent(IDictionary<string, string> changes)
        {
            var applied = new List<string>();
            foreach (var kv in changes)
            {
                if (Array.IndexOf(ConsentStates, kv.Value) < 0 || kv.Value == "unset") { Warn("bad_consent_state", kv.Key + ": not a consent state"); continue; }
                if (!purposes.ContainsKey(kv.Key)) { Warn("unknown_purpose", kv.Key + ": not a declared purpose"); continue; }
                if (chosen.Contains(kv.Key) && consent[kv.Key] == kv.Value && choiceNotice == o.NoticeVersion) continue;   // the same answer under the same notice (a game repeating it at launch): nothing to record
                consent[kv.Key] = kv.Value; chosen.Add(kv.Key); applied.Add(kv.Key);
            }
            if (applied.Count == 0) return applied;
            var states = new Dictionary<string, object>(); foreach (var id in chosen) states[id] = consent[id];
            states["$notice_version"] = o.NoticeVersion; choiceNotice = o.NoticeVersion;
            Save("choice", states);   // written at once even with SaveIntervalSeconds = 0: the player's choice must survive a crash
            pendingConsent.Add(new Dictionary<string, object> { { "states", applied.ToDictionary(id => id, id => (object)consent[id]) }, { "actor", AnonymousId }, { "notice_version", o.NoticeVersion } });
            Save("pending_consent", pendingConsent);
            ApplyStorageMode(false);
            int before = queue.Count; queue = queue.Where(e => Decision(e["purpose_id"] as string) != "drop").ToList(); DroppedByConsent += before - queue.Count;
            dirty = true; SaveNow();
            if (!Manual) { var _ = Send(); }
            return applied;
        }
        public List<string> Grant(params string[] purposeIds) { return SetConsent(purposeIds.ToDictionary(p => p, p => "granted")); }
        public List<string> Deny(params string[] purposeIds) { return SetConsent(purposeIds.ToDictionary(p => p, p => "denied")); }
        public List<string> Withdraw(params string[] purposeIds) { return SetConsent(purposeIds.ToDictionary(p => p, p => "withdrawn")); }

        // ------------------------------------------------------------ sessions
        void StartSession()
        {
            sessionCount++;
            session = new Dictionary<string, object> { { "id", NewId() }, { "start", Now }, { "last", Now }, { "index", sessionCount } };
            exposed.Clear(); covered.Clear(); crashSeen.Clear(); crashCount = 0;
            Enqueue("$session_start", new Dictionary<string, object> { { "$session_index", sessionCount } }, null, null);
            dirty = true;
            if (!Manual || LastRefresh == null) LastRefresh = Refresh();   // manual mode: only the first fetch at start-up; later the game calls Refresh()
        }
        /// <summary>Ends the current session (app quit). The next activity starts a new one.</summary>
        public void EndSession()
        {
            if (session == null) return;
            var s = session; double end = Time(s, "last");
            Enqueue("$session_end", new Dictionary<string, object> { { "$session_duration", (long)Math.Max(0, Math.Round((end - Time(s, "start")) / 1000)) }, { "$session_index", s["index"] } }, s, end);
            session = null; dirty = true;
        }
        void Touch()
        {
            if (session == null) { StartSession(); return; }
            if (Now - Time(session, "last") > o.SessionTimeoutSeconds * 1000.0) { EndSession(); StartSession(); return; }
            session["last"] = Now;
        }

        // ------------------------------------------------------------ events
        string PurposeFor(string key, string explicitPurpose)
        {
            if (!string.IsNullOrEmpty(explicitPurpose)) return explicitPurpose;
            string p; if (o.EventPurposes != null && o.EventPurposes.TryGetValue(key, out p)) return p;
            return o.DefaultPurpose;
        }
        string Enqueue(string key, Dictionary<string, object> props, Dictionary<string, object> sess, double? at, string purpose = null)
        {
            var s = sess ?? session;
            var all = new Dictionary<string, object> { { "$platform", o.Platform } };
            if (!string.IsNullOrEmpty(o.AppVersion)) all["$app_version"] = o.AppVersion;
            if (!string.IsNullOrEmpty(o.Locale)) all["$locale"] = o.Locale;
            foreach (var kv in shared) all[kv.Key] = kv.Value;   // the game's properties for every event (Register); the event's own win
            foreach (var kv in props) all[kv.Key] = kv.Value;
            var env = new Dictionary<string, object> {
                { "event_id", NewId() }, { "key", key }, { "at", Iso(at ?? Now) }, { "anonymous_id", AnonymousId },
                { "session_id", s != null ? s["id"] : null }, { "purpose_id", PurposeFor(key, purpose) }, { "props", all } };
            if (login != null) env["login_id"] = login;
            if (GJJson.Write(env).Length > MaxEventChars) { DroppedRejected++; Warn("event_too_large", key + " is larger than " + MaxEventChars + " characters; dropped."); return null; }
            var d = Decision(env["purpose_id"] as string);
            if (d == "drop") { DroppedByConsent++; return null; }
            if (env["purpose_id"] == null) Warn("no_purpose", "No consent purpose for '" + key + "' (set DefaultPurpose or EventPurposes); it is held, not sent.");
            queue.Add(env);
            while (queue.Count > o.MaxQueue) queue.RemoveAt(0);
            dirty = true;
            if (!Manual && retryDue == null && queue.Count >= o.BatchSize && queue.Count(e => Decision(e["purpose_id"] as string) == "send") >= o.BatchSize) { var _ = Send(); } else ScheduleFlush();
            return env["event_id"] as string;
        }

        static readonly System.Text.RegularExpressions.Regex EventKey = new System.Text.RegularExpressions.Regex("^[a-z][a-z0-9_]{0,39}$");
        /// <summary>Sends an event the game declared (snake_case) or a system event ($...). Returns its id, or null when it was not queued.</summary>
        public string Track(string key, IDictionary<string, object> properties = null, string purpose = null)
        {
            if (string.IsNullOrEmpty(key)) { Warn("bad_event_key", "Track needs an event key"); return null; }
            if (key[0] == '$') { if (!SystemEvents.Contains(key)) { Warn("unknown_system_event", key + " is not a system event; '$' names are reserved."); return null; } }
            else if (!EventKey.IsMatch(key)) { Warn("bad_event_key", "Event key '" + key + "' must be snake_case, up to 40 characters."); return null; }
            Dictionary<string, object> props;
            try { props = properties == null ? new Dictionary<string, object>() : GJJson.Obj(GJJson.Parse(GJJson.Write(new Dictionary<string, object>(properties)))); }
            catch (Exception e) { Warn("bad_properties", "Properties of '" + key + "' are not JSON: " + e.Message); return null; }
            Touch();
            return Enqueue(key, props, null, null, purpose);
        }

        void ScheduleFlush() { if (!Manual && flushDue == null && retryDue == null) flushDue = clock.UtcNow.AddSeconds(o.FlushIntervalSeconds); }

        /// <summary>A property sent with every event from now on (a build, a store, a seed). Text, a number or true/false. The event's own property of the same name wins.</summary>
        public void Register(string key, object value)
        {
            if (string.IsNullOrEmpty(key) || key[0] == '$') { Warn("bad_property", "Register: a key of your own, not starting with $"); return; }
            if (!(value is string || value is bool || IsNumber(value))) { Warn("bad_property", "Register(" + key + "): text, a number or true/false"); return; }
            if ((value is double && (double.IsNaN((double)value) || double.IsInfinity((double)value))) || (value is float && (float.IsNaN((float)value) || float.IsInfinity((float)value)))) { Warn("bad_property", "Register(" + key + "): a finite number"); return; }
            shared[key] = value;
        }
        public void Unregister(string key) { shared.Remove(key); }
        void ScheduleRetry()
        {
            backoffStep++;
            double b = Math.Min(o.MaxBackoffSeconds, o.RetryBaseSeconds * Math.Pow(2, backoffStep - 1));
            retryDue = clock.UtcNow.AddSeconds(b / 2 + rng.NextDouble() * b / 2);
        }
        static bool Retryable(int s) { return s == 0 || s == 408 || s == 429 || s >= 500; }

        Dictionary<string, string> Headers()
        {
            return new Dictionary<string, string> { { "Content-Type", "application/json" }, { "apikey", o.PublicApiKey }, { "Authorization", "Bearer " + o.PublicApiKey }, { "X-Client-Info", "danboru-unity/" + GJ.SdkVersion } };
        }
        // the player's token goes only on events and the network calls; config, shops and placements keep the public key
        static readonly HashSet<string> TokenFns = new HashSet<string> { "ingest_events", "network_achievements_list", "network_rewards_pending", "network_rewards_claim",
            "get_my_moderation", "acknowledge_moderation_warning", "report_player", "appeal_moderation" };
        async Task<HttpResult> Rpc(string fn, Dictionary<string, object> args)
        {
            try
            {
                var h = Headers(); bool withToken = false;
                if (o.AccessToken != null && TokenFns.Contains(fn))
                {
                    string token = null;
                    try { token = await o.AccessToken(); } catch (Exception) { token = null; }   // not signed in or no answer: the public key is used
                    if (!string.IsNullOrEmpty(token)) { h["Authorization"] = "Bearer " + token; withToken = true; }
                }
                string url = o.ApiUrl.TrimEnd('/') + "/rest/v1/rpc/" + fn, body = GJJson.Write(args);
                var r = await http.SendAsync("POST", url, h, body);
                // an expired session must not stop events: send them again with the public key (kept, not credited to the login)
                if (withToken && r.Status == 401 && fn == "ingest_events") r = await http.SendAsync("POST", url, Headers(), body);
                return r;
            }
            catch (Exception) { return new HttpResult(0, null); }   // no answer: offline
        }

        /// <summary>Sends pending consent records and queued events now. Returns how many events were accepted.</summary>
        /// <summary>Sends now (and retries at once), then writes the device file: a moment the game chose.</summary>
        public async Task<int> Flush()
        {
            int n = await Send();
            if (dirty) SaveNow();   // after the send, so events already sent are not kept to be sent again
            return n;
        }
        async Task<int> Send()
        {
            flushDue = null; retryDue = null;
            while (inFlight != null && !inFlight.IsCompleted) { try { await inFlight; } catch (Exception) { /* the earlier flush reports its own failure */ } }   // one request at a time, resumed on the caller's thread
            inFlight = DoFlush();
            return await inFlight;
        }
        async Task<int> DoFlush()
        {
            int sentNow = 0;
            if (coveragePending.Count > 0) { Enqueue("$config_coverage", new Dictionary<string, object> { { "config_keys", coveragePending.Keys.Cast<object>().ToList() }, { "coded_default_types", new Dictionary<string, object>(coveragePending) } }, null, null); coveragePending.Clear(); }
            try
            {
                while (pendingConsent.Count > 0)
                {
                    var rec = GJJson.Obj(pendingConsent[0]);
                    if (rec == null || !rec.ContainsKey("states") || !rec.ContainsKey("actor")) { pendingConsent.RemoveAt(0); Save("pending_consent", pendingConsent); continue; }   // a damaged record must not block sending
                    var r = await Rpc("record_consent", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_actor_id", rec["actor"] }, { "p_states", rec["states"] }, { "p_notice_version", rec["notice_version"] } });
                    if (r.Status >= 200 && r.Status < 300 || !Retryable(r.Status)) { if (r.Status >= 300) Warn("consent_rejected", "record_consent answered " + r.Status + "; the record is dropped."); pendingConsent.RemoveAt(0); Save("pending_consent", pendingConsent); }
                    else { ScheduleRetry(); return sentNow; }
                }
                while (true)
                {
                    int max = batchCap > 0 ? Math.Min(batchCap, o.MaxBatch) : o.MaxBatch;
                    var batch = queue.Where(e => Decision(e["purpose_id"] as string) == "send").Take(max).ToList();
                    if (batch.Count == 0) break;
                    var events = batch.Select(e => { var x = new Dictionary<string, object> { { "event_id", e["event_id"] }, { "key", e["key"] }, { "at", e["at"] }, { "actor_id", e["anonymous_id"] },
                        { "session_id", e["session_id"] }, { "purpose_id", e["purpose_id"] }, { "props", e["props"] } }; if (e.ContainsKey("login_id")) x["login_id"] = e["login_id"]; return (object)x; }).ToList();
                    var r = await Rpc("ingest_events", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_batch", new Dictionary<string, object> {
                        { "sdk", new Dictionary<string, object> { { "name", "danboru-unity" }, { "version", GJ.SdkVersion } } },
                        { "sent_at", Iso(Now) }, { "events", events } } } });   // the server corrects this device's clock error from sent_at
                    var ids = new HashSet<string>(batch.Select(e => e["event_id"] as string));
                    Dictionary<string, object> answer = null;
                    if (r.Status >= 200 && r.Status < 300) { try { answer = GJJson.Obj(GJJson.Parse(r.Body ?? "")); } catch (FormatException) { answer = null; } }
                    if (r.Status >= 200 && r.Status < 300 && answer == null) { Warn("not_the_api", "The intake answered " + r.Status + " with something that is not the API's answer (a portal or proxy?); events are kept and retried."); ScheduleRetry(); break; }
                    if (answer != null)
                    {
                        int rejected = GJJson.Arr(answer.ContainsKey("rejected") ? answer["rejected"] : null)?.Count ?? 0;
                        if (rejected > 0) { DroppedRejected += rejected; Warn("events_rejected", rejected + " event(s) were rejected by the intake: " + GJJson.Write(answer["rejected"])); }
                        queue.RemoveAll(e => ids.Contains(e["event_id"] as string)); Sent += batch.Count - rejected; sentNow += batch.Count - rejected; backoffStep = 0; batchCap = 0; dirty = true;
                    }
                    else if ((r.Status == 413 || IsTimeout(r)) && batch.Count > 1) { batchCap = Math.Max(1, batch.Count / 2); }
                    else if (Retryable(r.Status) || r.Status == 401 || r.Status == 403) { if (r.Status == 401 || r.Status == 403) Warn("auth_" + r.Status, "The intake refused the key; events are kept and retried."); ScheduleRetry(); break; }
                    else if (!FromApi(r)) { Warn("not_the_api", "The intake answered " + r.Status + " with something that is not the API's answer; events are kept and retried."); ScheduleRetry(); break; }
                    else { queue.RemoveAll(e => ids.Contains(e["event_id"] as string)); DroppedRejected += batch.Count; dirty = true; Warn("batch_rejected", "The intake rejected a batch with status " + r.Status + ": " + (r.Body ?? "") + "; " + batch.Count + " events dropped."); }
                }
            }
            finally { }   // saving is throttled in Tick, and done at once on pause and quit
            return sentNow;
        }
        // Postgres cancels a statement over the anon role's time limit; a smaller batch then fits (seen with 200 rich events, 2026-11-24)
        // PostgREST answers errors as a JSON object with a message; anything else came from something in between
        static bool FromApi(HttpResult r) { try { var d = GJJson.Obj(GJJson.Parse(r.Body ?? "")); return d != null && (d.ContainsKey("message") || d.ContainsKey("code")); } catch (FormatException) { return false; } }
        static bool IsTimeout(HttpResult r) { return r.Status >= 400 && r.Body != null && r.Body.Contains("statement timeout"); }

        // ------------------------------------------------------------ settings
        Dictionary<string, object> Identity(Dictionary<string, object> context = null)
        {
            var id = new Dictionary<string, object> { { "anonymous_id", AnonymousId }, { "platform", o.Platform } };
            if (!string.IsNullOrEmpty(o.AppVersion)) id["app_version"] = o.AppVersion;
            if (!string.IsNullOrEmpty(o.Locale)) id["locale"] = o.Locale;
            if (!string.IsNullOrEmpty(o.Store)) id["store"] = o.Store;
            if (context != null && context.Count > 0) id["context"] = context;
            return id;
        }
        List<Dictionary<string, object>> Values(Dictionary<string, object> snap)
        {
            object v; return snap != null && snap.TryGetValue("values", out v) && v is List<object> ? ((List<object>)v).Select(GJJson.Obj).Where(x => x != null).ToList() : new List<Dictionary<string, object>>();
        }
        List<Dictionary<string, object>> Live(string key)
        {
            double t = Now;
            return Values(snapshot).Where(v => (v["key"] as string) == key && !Expired(v, t)).ToList();
        }
        static bool Expired(Dictionary<string, object> v, double now)
        {
            object e; DateTime d;
            return v.TryGetValue("expires_at", out e) && e is string && DateTime.TryParse((string)e, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out d)
                && (d - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds <= now;
        }
        static bool Scoped(Dictionary<string, object> e) { object s; return e.TryGetValue("scope", out s) && s is Dictionary<string, object> && ((Dictionary<string, object>)s).Count > 0; }
        static Dictionary<string, object> Unscoped(List<Dictionary<string, object>> list) { return list.FirstOrDefault(e => !Scoped(e)); }

        /// <summary>Fetches this player's settings (resolve_config). Values are kept and used offline.</summary>
        public async Task<string> Refresh()
        {
            int seq = ++configSeq;
            var r = await Rpc("resolve_config", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_identity", Identity() } });
            if (seq != configSeq) return "superseded";
            if (r.Status < 200 || r.Status >= 300 || r.Body == null) { Warn("config_fetch_failed", "Settings fetch answered " + r.Status + "; the kept values stay in use."); return "error"; }
            Dictionary<string, object> body;
            try { body = GJJson.Obj(GJJson.Parse(r.Body)); } catch (FormatException) { return "error"; }
            if (body == null) return "error";
            var before = Values(snapshot); var after = Values(body);
            snapshot = new Dictionary<string, object> { { "snapshot", body.ContainsKey("snapshot") ? body["snapshot"] : null }, { "values", after.Cast<object>().ToList() }, { "bundles", body.ContainsKey("bundles") ? body["bundles"] : new List<object>() } };
            dirty = true;
            ScheduleExpiry();
            var keys = new HashSet<string>(before.Concat(after).Select(v => v["key"] as string));
            var changed = new List<ConfigChange>();
            foreach (var k in keys)
            {
                var b = before.Where(v => (v["key"] as string) == k).ToList(); var a = after.Where(v => (v["key"] as string) == k).ToList();
                if (GJJson.Write(b) == GJJson.Write(a)) continue;
                var pb = Unscoped(b); var pa = Unscoped(a);
                changed.Add(new ConfigChange { Key = k, Previous = pb != null ? Shaped(pb) : null, Current = pa != null ? Shaped(pa) : null });
            }
            if (changed.Count > 0)
                foreach (var h in changeHandlers.ToList())
                {
                    var mine = changed.Where(c => h.Key == null || h.Key.Contains(c.Key)).ToList();
                    if (mine.Count == 0) continue;
                    try { h.Value(mine); } catch (Exception e) { Warn("handler_error", e.Message); }
                }
            return "updated";
        }
        void ScheduleExpiry()
        {
            double t = Now; double next = double.MaxValue; DateTime d;
            foreach (var v in Values(snapshot)) { object e; if (v.TryGetValue("expires_at", out e) && e is string && DateTime.TryParse((string)e, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out d)) { double ms = (d - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; if (ms > t && ms < next) next = ms; } }
            object bl; foreach (var b in (snapshot != null && snapshot.TryGetValue("bundles", out bl) ? GJJson.Arr(bl) ?? new List<object>() : new List<object>()).Select(GJJson.Obj).Where(z => z != null))
            { var w = GJJson.Obj(b.ContainsKey("window") ? b["window"] : null); object e; if (w != null && w.TryGetValue("end", out e) && e is string && DateTime.TryParse((string)e, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out d)) { double ms = (d - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; if (ms > t && ms < next) next = ms; } }
            expiryDue = next == double.MaxValue ? (DateTime?)null : clock.UtcNow.AddMilliseconds(Math.Max(30000, next - t));
        }
        /// <summary>Calls handler with the settings that changed after a refresh; keys null or empty = every setting.</summary>
        public void OnConfigChange(Action<IList<ConfigChange>> handler, params string[] keys)
        {
            changeHandlers.Add(new KeyValuePair<HashSet<string>, Action<IList<ConfigChange>>>(keys == null || keys.Length == 0 ? null : new HashSet<string>(keys), handler));
        }

        object Shaped(Dictionary<string, object> e)
        {
            object v; e.TryGetValue("value", out v);
            v = Clone(v);
            object shaped; if (e.TryGetValue("shaped", out shaped) && shaped is bool && (bool)shaped) AddUrls(v);
            return v;
        }
        static object Clone(object v) { return v == null ? null : GJJson.Parse(GJJson.Write(v)); }

        /// <summary>
        /// The value of a setting the game declared, or the coded default when nothing is scheduled, the value does not fit T, or the SDK is offline with no kept value.
        /// T may be bool, int, long, float, double, string, or object (a structured value: Dictionary&lt;string,object&gt; / List&lt;object&gt;).
        /// </summary>
        public T Get<T>(string key, T codedDefault, IDictionary<string, object> scope = null)
        {
            if (o.ConfigCoverage != "off" && !covered.Contains(key))
            {
                covered.Add(key);
                if (o.ConfigCoverage == "batched") coveragePending[key] = typeof(T).Name;
                else Enqueue("$config_coverage", new Dictionary<string, object> { { "config_key", key }, { "coded_default_type", typeof(T).Name } }, null, null);
            }
            var entries = Live(key);
            Dictionary<string, object> entry = null;
            if (scope != null) entry = entries.FirstOrDefault(e => Scoped(e) && ScopeMatches(GJJson.Obj(e["scope"]), scope));
            if (entry == null) entry = Unscoped(entries);
            if (entry == null) return codedDefault;
            T value;
            if (!TryConvert(Shaped(entry), out value)) { Warn("type_mismatch", "Setting '" + key + "' does not fit " + typeof(T).Name + "; the coded default is used."); return codedDefault; }
            LogExposure(key, entry);
            return value;
        }
        static bool ScopeMatches(Dictionary<string, object> spec, IDictionary<string, object> ctx)
        {
            foreach (var kv in spec)
            {
                object v; if (!ctx.TryGetValue(kv.Key, out v)) return false;
                var range = kv.Value as List<object>;
                if (range != null && range.Count == 2 && IsNumber(range[0])) { if (!IsNumber(v) || !IsNumber(range[1])) return false; double x = Convert.ToDouble(v, CultureInfo.InvariantCulture); if (x < Convert.ToDouble(range[0], CultureInfo.InvariantCulture) || x > Convert.ToDouble(range[1], CultureInfo.InvariantCulture)) return false; continue; }
                var set = GJJson.Obj(kv.Value); object inList;
                if (set != null && set.TryGetValue("in", out inList) && inList is List<object>) { if (!((List<object>)inList).Any(x => Equals(Norm(x), Norm(v)))) return false; continue; }
                if (!Equals(Norm(kv.Value), Norm(v))) return false;
            }
            return true;
        }
        static bool IsNumber(object x) { return x is long || x is int || x is double || x is float || x is short || x is byte || x is sbyte || x is ushort || x is uint || x is ulong || x is decimal; }
        static object Norm(object x) { return IsNumber(x) ? (object)Convert.ToDouble(x, CultureInfo.InvariantCulture) : x; }
        static bool TryConvert<T>(object v, out T result)
        {
            result = default(T);
            var t = typeof(T);
            try
            {
                if (t == typeof(object)) { result = (T)v; return true; }
                if (v == null) return !t.IsValueType;
                if (t == typeof(bool)) { if (!(v is bool)) return false; result = (T)v; return true; }
                if (t == typeof(string)) { if (!(v is string)) return false; result = (T)v; return true; }
                if (t == typeof(int) || t == typeof(long))
                {
                    if (v is long) { if (t == typeof(int) && ((long)v < int.MinValue || (long)v > int.MaxValue)) return false; result = (T)Convert.ChangeType(v, t, CultureInfo.InvariantCulture); return true; }   // no detour through double: precision above 2^53
                    if (!IsNumber(v)) return false; double d = Convert.ToDouble(v, CultureInfo.InvariantCulture); if (d % 1 != 0) return false; result = (T)Convert.ChangeType(d, t, CultureInfo.InvariantCulture); return true;
                }
                if (t == typeof(float) || t == typeof(double)) { if (!IsNumber(v)) return false; result = (T)Convert.ChangeType(v, t, CultureInfo.InvariantCulture); return true; }
                if (v is T) { result = (T)v; return true; }
            }
            catch (Exception) { return false; }
            return false;
        }
        void LogExposure(string key, Dictionary<string, object> e)
        {
            var src = GJJson.Obj(e.ContainsKey("source") ? e["source"] : null); if (src == null) return;
            var kind = src.ContainsKey("kind") ? src["kind"] as string : null; var id = GJJson.Str(src, "id");
            if (kind == "experiment" && exposed.Add("x:" + id)) Enqueue("$exposure", new Dictionary<string, object> { { "experiment_key", id }, { "variant_key", e.ContainsKey("variant_key") ? e["variant_key"] : null }, { "config_key", key } }, null, null);
            else if (kind == "override" && exposed.Add("o:" + id)) Enqueue("$override_exposure", new Dictionary<string, object> { { "override_id", id }, { "bundle_id", e.ContainsKey("bundle_id") ? e["bundle_id"] : null }, { "config_key", key } }, null, null);
        }

        /// <summary>The live events reaching this player (from the last settings answer).</summary>
        public List<BundleInfo> GetBundles()
        {
            var values = Values(snapshot); double t = Now;
            object b; var list = snapshot != null && snapshot.TryGetValue("bundles", out b) ? GJJson.Arr(b) ?? new List<object>() : new List<object>();
            return list.Select(GJJson.Obj).Where(x => x != null).Where(x => { var w = GJJson.Obj(x.ContainsKey("window") ? x["window"] : null); return w == null || !w.ContainsKey("end") || !Expired(new Dictionary<string, object> { { "expires_at", w["end"] } }, t); })
                .Select(x => new BundleInfo { BundleId = GJJson.Str(x, "bundle_id"), Label = GJJson.Str(x, "label"), Phase = GJJson.Str(x, "phase"), Window = GJJson.Obj(x.ContainsKey("window") ? x["window"] : null),
                    Keys = values.Where(v => GJJson.Str(v, "bundle_id") == GJJson.Str(x, "bundle_id")).Select(v => v["key"] as string).Distinct().ToList() }).ToList();
        }

        // ------------------------------------------------------------ images
        string AssetBase { get { return !string.IsNullOrEmpty(o.AssetBaseUrl) ? o.AssetBaseUrl.TrimEnd('/') : o.ApiUrl.TrimEnd('/') + "/storage/v1/object/public/overlay-assets"; } }
        /// <summary>Every image value ({asset_id or sha256, path, ...}) at any depth gains "url".</summary>
        void AddUrls(object v)
        {
            var l = v as List<object>; if (l != null) { foreach (var x in l) AddUrls(x); return; }
            var d = v as Dictionary<string, object>; if (d == null) return;
            if ((d.ContainsKey("asset_id") && d["asset_id"] is string || d.ContainsKey("sha256") && d["sha256"] is string) && d.ContainsKey("path") && d["path"] is string)
            { d["url"] = AssetBase + "/" + string.Join("/", ((string)d["path"]).Split('/').Select(Uri.EscapeDataString)); return; }
            foreach (var k in d.Keys.ToList()) AddUrls(d[k]);
        }

        // ------------------------------------------------------------ Locations
        static readonly System.Text.RegularExpressions.Regex ContextKey = new System.Text.RegularExpressions.Regex("^[a-z][a-z0-9_]{0,63}$");
        string CapId(string key, string itemId) { return "loc:" + key + "|" + itemId; }
        bool CapReached(string id, Dictionary<string, object> cap)
        {
            if (cap == null) return false;
            long max = cap.ContainsKey("max_impressions") && IsNumber(cap["max_impressions"]) ? Convert.ToInt64(cap["max_impressions"], CultureInfo.InvariantCulture) : 0;
            if (max <= 0) return false;
            List<object> list; if (!caps.TryGetValue(id, out list)) return false;
            string per = cap.ContainsKey("per") ? cap["per"] as string : null; double t = Now;
            var hits = list.Select(GJJson.Obj).Where(x => x != null);
            long n = per == "session" ? hits.Count(x => session != null && GJJson.Str(x, "s") == (session["id"] as string))
                : per == "day" ? hits.Count(x => t - Time(x, "t") < 864e5) : per == "week" ? hits.Count(x => t - Time(x, "t") < 7 * 864e5) : hits.Count();
            return n >= max;
        }
        static Dictionary<string, object> ItemsOf(Dictionary<string, object> entry, out int max)
        {
            var list = entry != null ? GJJson.Arr(entry.ContainsKey("value") ? entry["value"] : null) : null;
            var items = (list ?? new List<object>()).Select(GJJson.Obj).Where(x => x != null && x.ContainsKey("item_id") && x["item_id"] is string).Cast<object>().ToList();
            max = entry != null && entry.ContainsKey("max_items") && IsNumber(entry["max_items"]) && Convert.ToInt64(entry["max_items"], CultureInfo.InvariantCulture) > 0 ? (int)Convert.ToInt64(entry["max_items"], CultureInfo.InvariantCulture) : items.Count;
            return new Dictionary<string, object> { { "items", items }, { "max", (long)max } };
        }
        List<LocationItem> Pick(string key, Dictionary<string, object> got)
        {
            double t = Now; int max = (int)(long)got["max"];
            return ((List<object>)got["items"]).Select(GJJson.Obj)
                .Where(it => !Expired(it, t) && !CapReached(CapId(key, it["item_id"] as string), GJJson.Obj(it.ContainsKey("frequency_cap") ? it["frequency_cap"] : null)))
                .Take(max).Select(it =>
                {
                    var c = GJJson.Obj(Clone(it)); var fields = GJJson.Obj(c.ContainsKey("fields") ? c["fields"] : null); AddUrls(fields);
                    return new LocationItem { ItemId = c["item_id"] as string, Name = GJJson.Str(c, "name"), Layout = GJJson.Str(c, "layout"), Fields = fields ?? new Dictionary<string, object>(),
                        FrequencyCap = GJJson.Obj(c.ContainsKey("frequency_cap") ? c["frequency_cap"] : null), ExpiresAt = GJJson.Str(c, "expires_at"), Raw = c };
                }).ToList();
        }
        /// <summary>The items to show at a Location, best first, after frequency caps. With a context, one resolve call carries it; otherwise the kept settings answer.</summary>
        public async Task<List<LocationItem>> GetLocation(string key, IDictionary<string, object> context = null)
        {
            Touch();
            var ctx = new Dictionary<string, object>();
            if (context != null) foreach (var kv in context)
            {
                if (!ContextKey.IsMatch(kv.Key)) { Warn("context_key", "Location context key '" + kv.Key + "' is not snake_case and is not sent."); continue; }
                if (kv.Value is string || kv.Value is bool || IsNumber(kv.Value)) ctx[kv.Key] = kv.Value; else Warn("context_value", "Location context '" + kv.Key + "' must be text, a number or true/false.");
            }
            int max;
            var fromSnapshot = ItemsOf(Unscoped(Values(snapshot).Where(v => (v["key"] as string) == key).ToList()), out max);
            if (ctx.Count == 0) return Pick(key, fromSnapshot);
            string ck = AnonymousId + "|" + key + "|" + GJJson.Write(ctx.OrderBy(kv => kv.Key).Select(kv => (object)new List<object> { kv.Key, kv.Value }).ToList());
            var r = await Rpc("resolve_config", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_identity", Identity(ctx) } });
            Dictionary<string, object> got = null;
            if (r.Status >= 200 && r.Status < 300 && r.Body != null)
            {
                try { var body = GJJson.Obj(GJJson.Parse(r.Body)); got = ItemsOf(Unscoped(Values(body).Where(v => (v["key"] as string) == key).ToList()), out max); } catch (FormatException) { got = null; }
                if (got != null) { locations.Remove(ck); locations[ck] = got; if (locations.Count > 50) locations.Remove(locations.Keys.First()); }
            }
            if (got == null && !locations.TryGetValue(ck, out got)) got = fromSnapshot;
            return Pick(key, got);
        }
        string OverlayEvent(string eventKey, string key, string itemId, Dictionary<string, object> extra = null)
        {
            if (string.IsNullOrEmpty(key) || string.IsNullOrEmpty(itemId)) { Warn("overlay_event_invalid", eventKey + " needs a location key and an item."); return null; }
            Touch();
            var p = new Dictionary<string, object> { { "location_key", key }, { "item_id", itemId } };
            if (extra != null) foreach (var kv in extra) p[kv.Key] = kv.Value;
            return Enqueue(eventKey, p, null, null);
        }
        /// <summary>Call when the item is on screen: counts toward its frequency cap and sends $overlay_impression.</summary>
        public string MarkOverlayShown(string key, LocationItem item)
        {
            Touch();
            if (item != null && !string.IsNullOrEmpty(key))
            {
                var id = CapId(key, item.ItemId); List<object> l;
                if (!caps.TryGetValue(id, out l)) caps[id] = l = new List<object>();
                l.Add(new Dictionary<string, object> { { "t", Now }, { "s", session != null ? session["id"] : null } });
                if (l.Count > 1000) l.RemoveRange(0, l.Count - 1000);
                dirty = true;
            }
            return OverlayEvent("$overlay_impression", key, item != null ? item.ItemId : null);
        }
        /// <summary>Call with the action the player chose ({type, key} or {type: "open", item_id}).</summary>
        public string TrackOverlayClick(string key, LocationItem item, IDictionary<string, object> action = null)
        {
            var extra = new Dictionary<string, object>();
            if (action != null) { object v; extra["action_type"] = action.TryGetValue("type", out v) ? v : null; extra["action_key"] = action.TryGetValue("key", out v) ? v : null; extra["target_item_id"] = action.TryGetValue("item_id", out v) ? v : null; }
            return OverlayEvent("$overlay_click", key, item != null ? item.ItemId : null, extra);
        }
        public string TrackOverlayDismiss(string key, LocationItem item) { return OverlayEvent("$overlay_dismiss", key, item != null ? item.ItemId : null); }

        // ------------------------------------------------------------ shops
        static readonly System.Text.RegularExpressions.Regex ShopKey = new System.Text.RegularExpressions.Regex("^[a-z][a-z0-9_.]{0,254}$");
        /// <summary>
        /// The published offers of a shop the game declared ($shop) for this player: placements.&lt;key&gt;.offers, each {offer_id, layout, fields}, in the studio's order.
        /// Null when nothing is published or the shop is not in this build. A placement with an empty list has no offer now: draw the spot without one.
        /// Offline or on a server error, the last answer of this run is returned. Products in it are descriptions: the game sells them and grants the contents itself.
        /// </summary>
        public async Task<Dictionary<string, object>> GetShop(string shopKey)
        {
            if (shopKey == null || !ShopKey.IsMatch(shopKey)) { Warn("bad_shop_key", "GetShop needs the key of a shop the game declared."); return null; }
            string ck = AnonymousId + "|" + shopKey; Dictionary<string, object> kept; shops.TryGetValue(ck, out kept);
            var r = await Rpc("resolve_shop", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_shop_key", shopKey }, { "p_identity", Identity() } });
            Dictionary<string, object> body = kept;
            if (r.Status >= 200 && r.Status < 300)
            {
                try { body = r.Body == null ? null : GJJson.Obj(GJJson.Parse(r.Body)); } catch (FormatException) { body = kept; }
                shops.Remove(ck); if (body != null) { shops[ck] = body; if (shops.Count > 20) shops.Remove(shops.Keys.First()); }
            }
            else if (r.Status == 404) { shops.Remove(ck); return null; }
            else if (r.Status != 0) Warn("shop_status", "GetShop('" + shopKey + "') was answered with " + r.Status + "; the last answer is used.");
            if (body == null) return null;
            var copy = GJJson.Obj(Clone(body)); AddUrls(copy); return copy;
        }

        string OfferEvent(string eventKey, string placementKey, IDictionary<string, object> offer, string sku)
        {
            object id = null; if (offer != null) offer.TryGetValue("offer_id", out id);
            if (string.IsNullOrEmpty(placementKey) || string.IsNullOrEmpty(id as string)) { Warn("offer_event_invalid", eventKey + " needs a placement key and an offer from GetShop."); return null; }
            Touch();
            var p = new Dictionary<string, object> { { "placement_key", placementKey }, { "offer_id", id } };
            if (string.IsNullOrEmpty(sku))
            {
                var skus = new HashSet<string>(); object fields; if (offer.TryGetValue("fields", out fields)) SkusIn(fields, skus);
                sku = skus.Count == 1 ? skus.First() : null;   // several products: which one is not known unless the game says it
            }
            if (sku != null) p["sku"] = sku;
            return Enqueue(eventKey, p, null, null);
        }
        // a product field is an object with sku and purchase; the resources inside it are not looked at
        static void SkusIn(object v, HashSet<string> found)
        {
            var l = GJJson.Arr(v); if (l != null) { foreach (var x in l) SkusIn(x, found); return; }
            var d = GJJson.Obj(v); if (d == null) return;
            object s; if (d.TryGetValue("sku", out s) && s is string && d.ContainsKey("purchase")) { found.Add((string)s); return; }
            foreach (var x in d.Values) SkusIn(x, found);
        }
        /// <summary>Call when the offer is on screen: sends $offer_impression with the placement, the offer and its product's SKU.</summary>
        public string MarkOfferShown(string placementKey, IDictionary<string, object> offer) { return OfferEvent("$offer_impression", placementKey, offer, null); }
        /// <summary>Sends $offer_click. sku: the product the player chose, needed only when the offer has several.</summary>
        public string TrackOfferClick(string placementKey, IDictionary<string, object> offer, string sku = null) { return OfferEvent("$offer_click", placementKey, offer, sku); }
        /// <summary>Sends $offer_dismiss.</summary>
        public string TrackOfferDismiss(string placementKey, IDictionary<string, object> offer) { return OfferEvent("$offer_dismiss", placementKey, offer, null); }

        // ------------------------------------------------------------ store availability
        static readonly string[] Stores = { "steam", "app_store", "google_play", "epic", "stripe" };
        /// <summary>
        /// After loading products from its store, the game says which ids the store returned and which it did not. A product becomes available on a store
        /// once 3 different devices agree; only then do shops give it to that store's players. Returns how many ids the server kept, or -1 when not sent.
        /// </summary>
        public async Task<int> ReportStoreProducts(string store, IEnumerable<string> found, IEnumerable<string> missing = null)
        {
            if (Array.IndexOf(Stores, store) < 0) { Warn("bad_store", "ReportStoreProducts: store is one of " + string.Join(", ", Stores)); return -1; }
            var f = (found ?? Enumerable.Empty<string>()).Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
            var m = (missing ?? Enumerable.Empty<string>()).Where(x => !string.IsNullOrEmpty(x)).Distinct().ToList();
            if (f.Count + m.Count > 500) { Warn("too_many_ids", "ReportStoreProducts: up to 500 ids at a time"); return -1; }
            var r = await Rpc("report_store_products", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_store", store }, { "p_found", f.Cast<object>().ToList() },
                { "p_missing", m.Cast<object>().ToList() }, { "p_device", AnonymousId } });
            if (r.Status < 200 || r.Status >= 300) { Warn("store_report_failed", "ReportStoreProducts answered " + r.Status + "; try again next time the store loads."); return -1; }
            try { var d = GJJson.Obj(GJJson.Parse(r.Body ?? "")); return d != null && d.ContainsKey("recorded") ? Convert.ToInt32(d["recorded"], CultureInfo.InvariantCulture) : 0; } catch (FormatException) { return 0; }
        }

        // ------------------------------------------------------------ Danboru network
        // Read-only for the game client: nothing here unlocks an achievement. Rule achievements unlock from the events already sent; server
        // achievements are reported by the studio's game server with its API key. These calls need AccessToken (a signed-in player).

        /// <summary>This game's achievements with the player's progress (key, display_name, description, hidden, points, check, image, target, progress,
        /// unlocked_at, verified, rarity_pct), or null when the call failed. A hidden achievement has no name or description until unlocked.</summary>
        public async Task<List<object>> AchievementsList()
        {
            return await NetworkList("network_achievements_list", "AchievementsList");
        }
        /// <summary>Resources and cards waiting for this player in this game (grant_id, source, feature_id, feature, action_id, campaign_id, note, earned_at, reward), or null when the call failed.
        /// source "backer": a Shing backer reward; "grant": given to this player on the Grants page; "campaign": given to everyone or an audience.
        /// reward.kind "resource": grant reward.quantity; "card": a backer's numbered copy of a card the game declares (manifest cards), with reward.serial the copy number; give it in the game, then claim.
        /// Show the note. Call it after sign-in and on resume: a grant to an audience reaches the player the first time it is read while the grant runs.</summary>
        public async Task<List<object>> RewardsPending()
        {
            return await NetworkList("network_rewards_pending", "RewardsPending");
        }
        /// <summary>Call after the game granted the reward its own way. AlreadyClaimed: this environment claimed it before. Failed: not recorded (offline or refused);
        /// the reward is listed again by RewardsPending, so keep the grant_id with what you granted and skip a reward you already granted.</summary>
        public async Task<RewardClaim> RewardsClaim(string grantId)
        {
            if (string.IsNullOrEmpty(grantId)) { Warn("bad_grant_id", "RewardsClaim needs the grant_id from RewardsPending."); return RewardClaim.Failed; }
            var r = await Rpc("network_rewards_claim", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_grant_id", grantId } });
            if (r.Status >= 200 && r.Status < 300) return RewardClaim.Claimed;
            if (r.Body != null && r.Body.Contains("already claimed")) return RewardClaim.AlreadyClaimed;
            if (r.Status != 0) Warn("reward_claim_" + r.Status, "RewardsClaim answered " + r.Status + (string.IsNullOrEmpty(r.Body) ? "" : ": " + r.Body));
            return RewardClaim.Failed;
        }
        async Task<List<object>> NetworkList(string fn, string what)
        {
            var r = await Rpc(fn, new Dictionary<string, object> { { "p_app_key", o.AppKey } });
            if (r.Status < 200 || r.Status >= 300) { if (r.Status != 0) Warn(fn + "_" + r.Status, what + " answered " + r.Status + "."); return null; }
            try { return GJJson.Parse(r.Body ?? "[]") as List<object> ?? new List<object>(); } catch (FormatException) { return null; }
        }

        // ------------------------------------------------------------ player moderation
        // The studio's decisions on the signed-in player. "$access" (a suspension or ban) is enforced by Metaru at sign-in; restriction types the game
        // declared are enforced by the game. Show each entry's notice. These calls need AccessToken (a signed-in player).

        /// <summary>{ restrictions: [...], warnings: [...] } in force for this player in this game (or the whole studio); each entry has action_id, kind, type,
        /// scope, starts_at, ends_at, type_label, reason_label, facts, notice { subject, body }, appeal. Null when the call failed.</summary>
        public async Task<Dictionary<string, object>> ModerationStatus()
        {
            var r = await Rpc("get_my_moderation", new Dictionary<string, object> { { "p_app_key", o.AppKey } });
            if (r.Status < 200 || r.Status >= 300) { if (r.Status != 0) Warn("moderation_status_" + r.Status, "ModerationStatus answered " + r.Status + "."); return null; }
            try { return GJJson.Parse(r.Body ?? "{}") as Dictionary<string, object>; } catch (FormatException) { return null; }
        }
        /// <summary>Call once the player has read a warning. False when not recorded.</summary>
        public async Task<bool> AcknowledgeWarning(string actionId)
        {
            if (string.IsNullOrEmpty(actionId)) { Warn("bad_action_id", "AcknowledgeWarning needs the action_id of a warning from ModerationStatus."); return false; }
            var r = await Rpc("acknowledge_moderation_warning", new Dictionary<string, object> { { "p_action", actionId } });
            return r.Status >= 200 && r.Status < 300;
        }
        /// <summary>Reports another player of this game: playerId is their Account id, reason a reason key (spam, harassment, hate, cheating, impersonation,
        /// inappropriate_name, personal_info, illegal, other, or one the studio added; other needs a note); context is the game's own data. Returns the
        /// report id, "" for a duplicate of an open report, or null when it was not recorded.</summary>
        public async Task<string> ReportPlayer(string playerId, string reason, string note = null, Dictionary<string, object> context = null)
        {
            if (string.IsNullOrEmpty(playerId) || string.IsNullOrEmpty(reason)) { Warn("bad_report", "ReportPlayer needs the reported player's id and a reason key."); return null; }
            var r = await Rpc("report_player", new Dictionary<string, object> { { "p_app_key", o.AppKey }, { "p_player", playerId }, { "p_reason", reason }, { "p_note", note }, { "p_context", context } });
            if (r.Status < 200 || r.Status >= 300) { if (r.Status != 0) Warn("report_" + r.Status, "ReportPlayer answered " + r.Status + (string.IsNullOrEmpty(r.Body) ? "" : ": " + r.Body)); return null; }
            try { var b = GJJson.Parse(r.Body ?? "{}") as Dictionary<string, object>; return b != null && b.TryGetValue("report_id", out var id) && id is string s ? s : ""; } catch (FormatException) { return null; }
        }
        /// <summary>The player's appeal of a decision, quoting its action_id; one per decision. Returns the appeal id, or null when it was not recorded.</summary>
        public async Task<string> Appeal(string actionId, string statement)
        {
            if (string.IsNullOrEmpty(actionId) || string.IsNullOrEmpty(statement) || statement.Trim().Length == 0) { Warn("bad_appeal", "Appeal needs the action_id and the player's statement."); return null; }
            var r = await Rpc("appeal_moderation", new Dictionary<string, object> { { "p_action", actionId }, { "p_statement", statement } });
            if (r.Status < 200 || r.Status >= 300) { if (r.Status != 0) Warn("appeal_" + r.Status, "Appeal answered " + r.Status + (string.IsNullOrEmpty(r.Body) ? "" : ": " + r.Body)); return null; }
            try { var b = GJJson.Parse(r.Body ?? "{}") as Dictionary<string, object>; return b != null && b.TryGetValue("appeal_id", out var id) ? id as string : null; } catch (FormatException) { return null; }
        }

        // ------------------------------------------------------------ crashes (as the web SDK's trackCrash)
        /// <summary>Reports an exception as $crash: each kind once per session, at most 25 per session. Unity reports uncaught ones itself (CaptureExceptions).</summary>
        public string TrackCrash(string exceptionType, string message, string stackTrace, bool fatal = false, string kind = null)
        {
            if (!o.CaptureExceptions && kind == "unity_log") return null;
            string type = string.IsNullOrEmpty(exceptionType) ? "Exception" : exceptionType;
            string stack = (string.IsNullOrEmpty(stackTrace) ? type + ": " + message : stackTrace);
            if (stack.Length > 4000) stack = stack.Substring(0, 4000);
            string fp = type + "|" + string.Join("|", stack.Split('\n').Take(3));
            if (crashCount >= 25 || !crashSeen.Add(fp)) return null;
            crashCount++;
            return Track("$crash", new Dictionary<string, object> { { "$error_kind", fatal ? "crash" : "non_fatal" }, { "$exception_type", type }, { "$stack_trace", stack }, { "$is_fatal", fatal }, { "message", message ?? "" } });
        }

        // ------------------------------------------------------------ driver
        /// <summary>Runs due work: queued sends, retries and the refresh at the next expiry. Call often (Unity: every frame).</summary>
        public void Tick()
        {
            var now = clock.UtcNow;
            if (!Manual)
            {
                if (retryDue != null && now >= retryDue) { retryDue = null; var _ = Send(); }
                else if (flushDue != null && now >= flushDue) { var _ = Send(); }
                if (o.AutoRefreshAtExpiry && expiryDue != null && now >= expiryDue) { expiryDue = null; LastRefresh = Refresh(); }
            }
            if (o.SaveIntervalSeconds > 0 && dirty && (now - lastSave).TotalSeconds >= o.SaveIntervalSeconds) SaveNow();
        }
        /// <summary>The app went to the background: send what is queued and keep everything on the device.</summary>
        public Task<int> OnPause() { SaveNow(); return Flush(); }
        /// <summary>The app is closing: end the session and send what can be sent.</summary>
        public Task<int> OnQuit() { EndSession(); SaveNow(); return Flush(); }
    }
}
