using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace Fujimi.Danboru
{
    /// <summary>HTTP, session and token refresh. Account and Profile are thin layers on top.</summary>
    public sealed class GJClient
    {
        const string SessionKey = "gj.session";
        internal const string PendingKey = "gj.pending";
        internal const string MergeKey = "gj.merge";     // guest session + ticket while a merge is in flight
        internal const string AccountsKey = "gj.accounts"; // login id -> this game's studio account, last few logins
        const int RefreshMarginSeconds = 60;

        internal sealed class Session
        {
            public string Access, Refresh, UserId;
            public long ExpiresAt;                  // unix seconds
            public bool IsAnonymous;
            public string CreatedAt;
            public bool Linked;                     // link_game succeeded for this login in this game
        }

        public GJConfig Config { get; private set; }
        public GJAccount Account { get; private set; }
        public GJProfile Profile { get; private set; }
        /// <summary>Clock in unix seconds; replaceable in tests.</summary>
        public Func<long> Clock = () => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

        internal readonly ISessionStore Store;
        readonly IHttpTransport transport;
        readonly SemaphoreSlim gate = new SemaphoreSlim(1, 1);
        internal Session Current;
        internal AccountInfo Info;
        Task resume;
        internal bool Merging;                      // a merge is in flight in this run; recovery must not interfere
        int busy;                                   // public calls in progress
        string announced = "";                      // account and status Account.Changed last reported

        /// <summary>Called when an Account.Changed handler throws; other handlers still run.</summary>
        public Action<Exception> HandlerError;

        /// <summary>
        /// Wraps a public call. When the last running call ends, with its session, merge and pending records
        /// already saved, Account.Changed fires if the account or its status differs from the last report.
        /// </summary>
        internal IDisposable Op()
        {
            Interlocked.Increment(ref busy);
            return new OpScope(this);
        }

        sealed class OpScope : IDisposable
        {
            GJClient c;
            public OpScope(GJClient client) { c = client; }
            public void Dispose()
            {
                var client = Interlocked.Exchange(ref c, null);
                if (client != null && Interlocked.Decrement(ref client.busy) == 0) client.Announce();
            }
        }

        static string Key(AccountInfo i) { return i == null ? "" : i.AccountId + "|" + i.Status; }

        void Announce()
        {
            if (Info != null && Info.AccountId == null) return;   // signed in, account not loaded yet: report once it is
            if (Info != null && (Current == null || !Current.Linked)) return;   // signed in, game not linked yet: report once it is
            string key = Key(Info);
            if (key == announced) return;
            announced = key;
            Danboru.FollowAccount(this);                          // the runtime credits events to this login before any handler runs
            Account.RaiseChanged(Info);
        }

        internal void ReportHandlerError(Exception e)
        {
            if (HandlerError != null) HandlerError(e);
            else System.Diagnostics.Trace.TraceError("Danboru: Account.Changed handler threw: " + e);
        }

        public GJClient(GJConfig config, IHttpTransport transport, ISessionStore store)
        {
            if (config == null || string.IsNullOrEmpty(config.ApiUrl) || string.IsNullOrEmpty(config.AnonKey) || string.IsNullOrEmpty(config.AppKey))
                throw new ArgumentException("GJConfig needs ApiUrl, AnonKey and AppKey");
            Config = config;
            HandlerError = config.HandlerError;
            this.transport = transport;
            Store = store;
            Account = new GJAccount(this);
            Profile = new GJProfile(this);
            Restore();
            // the restored account is the starting state (read Account.Current after Init); a login whose game link never finished is not,
            // so the sign-in that links it reports it
            announced = Current != null && !Current.Linked ? "" : Key(Info);
            Ready();
        }

        /// <summary>
        /// Recovery of an interrupted merge (app kill, or a rollback that could not reach the server). Started with
        /// the client and re-checked by every public call while a merge record is on disk. Never faults.
        /// </summary>
        internal Task Ready()
        {
            if (resume != null && !resume.IsCompleted) return resume;
            if (Merging) return Task.CompletedTask;
            if (Store.Get(MergeKey) != null) return resume = Resume();
            if (Current != null && Info != null && Info.AccountId == null) return resume = FillRestored();
            return Task.CompletedTask;
        }

        // The restored session has no cached account (first start after an upgrade from 0.2.0, or the cache was
        // pruned). Loading it is part of the restore, so it is not reported through Account.Changed. On failure
        // (offline) AccountId stays null and the next public call tries again.
        async Task FillRestored()
        {
            string before = Key(Info);
            try { await Account.Load(); }
            catch (GJException) { return; }
            if (announced == before) announced = Key(Info);   // same login and status, now with its id
        }

        async Task Resume()
        {
            using (Op()) await Account.ResumeMerge();
        }

        internal bool HasSession { get { return Current != null; } }
        internal bool IsGuest { get { return Current != null && Current.IsAnonymous; } }

        // ------------------------------------------------------------ session persistence
        void Restore()
        {
            Current = FromDict(SafeParse(Store.Get(SessionKey)));
            if (Current != null) Info = InfoFor(Current);
        }

        // The account id is the studio account, not the login, so the session alone
        // does not give it. The last known account of each recent login is kept on disk; a login seen for the
        // first time has a null AccountId until the call that signed it in reloads the account.
        AccountInfo InfoFor(Session s)
        {
            var all = GJJson.Obj(SafeParse(Store.Get(AccountsKey)));
            object one = null;
            if (all != null && s.UserId != null) all.TryGetValue(CacheKey(s.UserId), out one);
            var known = GJJson.Obj(one);
            return new AccountInfo
            {
                LoginId = s.UserId,
                AccountId = GJJson.Str(known, "account_id"), Status = s.IsAnonymous ? "guest" : "active",
                Country = GJJson.Str(known, "country"), AgeBand = GJJson.Str(known, "age_band"),
                ConsentStatus = GJJson.Str(known, "consent_status")
            };
        }

        // Keyed by game and login: two games sharing one store may be in different studio pools.
        string CacheKey(string userId) { return Config.AppKey + "|" + userId; }

        /// <summary>Forgets this login's account on the device (sign-out).</summary>
        internal void ForgetAccount()
        {
            var all = GJJson.Obj(SafeParse(Store.Get(AccountsKey)));
            if (Current == null || all == null || !all.Remove(CacheKey(Current.UserId))) return;
            Store.Set(AccountsKey, GJJson.Write(all));
        }

        /// <summary>Sets the current account loaded from the server and remembers it for this login.</summary>
        internal void SetInfo(AccountInfo info)
        {
            Info = info;
            if (Current == null || Current.UserId == null) return;
            info.LoginId = Current.UserId;
            // At most four logins; the current one and the guest of a merge in flight are never evicted.
            var all = GJJson.Obj(SafeParse(Store.Get(AccountsKey))) ?? new Dictionary<string, object>();
            string me = CacheKey(Current.UserId);
            var merge = GJJson.Obj(SafeParse(Store.Get(MergeKey)));
            object g = null;
            if (merge != null) merge.TryGetValue("guest", out g);
            var guest = FromDict(g);
            string keep = guest == null ? null : CacheKey(guest.UserId);
            foreach (string k in new List<string>(all.Keys))
                if (all.Count >= 4 && k != me && k != keep) all.Remove(k);
            all[me] = new Dictionary<string, object>
            {
                { "account_id", info.AccountId }, { "country", info.Country }, { "age_band", info.AgeBand },
                { "consent_status", info.ConsentStatus }
            };
            Store.Set(AccountsKey, GJJson.Write(all));
        }

        internal static object SafeParse(string s)
        {
            if (string.IsNullOrEmpty(s)) return null;
            try { return GJJson.Parse(s); } catch (FormatException) { return null; }
        }

        internal static Dictionary<string, object> ToDict(Session s)
        {
            return new Dictionary<string, object>
            {
                { "access", s.Access }, { "refresh", s.Refresh }, { "user_id", s.UserId },
                { "expires_at", s.ExpiresAt }, { "anon", s.IsAnonymous }, { "linked", s.Linked }
            };
        }

        internal static Session FromDict(object json)
        {
            var o = GJJson.Obj(json);
            if (o == null || GJJson.Str(o, "access") == null || GJJson.Str(o, "refresh") == null) return null;
            return new Session
            {
                Access = GJJson.Str(o, "access"), Refresh = GJJson.Str(o, "refresh"), UserId = GJJson.Str(o, "user_id"),
                ExpiresAt = long.Parse(GJJson.Str(o, "expires_at") ?? "0"), IsAnonymous = GJJson.Str(o, "anon") == "True",
                Linked = GJJson.Str(o, "linked") != "False"   // saved before 0.7.0: only linked sessions were kept
            };
        }

        internal void Persist()
        {
            if (Current == null) { Store.Remove(SessionKey); return; }
            Store.Set(SessionKey, GJJson.Write(ToDict(Current)));
        }

        /// <summary>Puts a previously held session back as the current one (merge rollback).</summary>
        internal void RestoreSession(Session s)
        {
            Current = s;
            Info = InfoFor(s);
            Persist();
        }

        internal void ClearSession()
        {
            Current = null;
            Info = null;
            Persist();
        }

        /// <summary>Stores the session from a GoTrue token/signup response; returns null when it holds none.</summary>
        internal Session AdoptSession(object response)
        {
            var o = GJJson.Obj(response);
            string access = GJJson.Str(o, "access_token");
            if (access == null) return null;
            var user = GJJson.Obj(o.ContainsKey("user") ? o["user"] : null);
            long expiresIn = long.Parse(GJJson.Str(o, "expires_in") ?? "3600");
            string userId = GJJson.Str(user, "id");
            bool linked = Current != null && Current.Linked && Current.UserId == userId;   // a refresh keeps the link; a new login is not linked yet
            Current = new Session
            {
                Access = access,
                Refresh = GJJson.Str(o, "refresh_token"),
                ExpiresAt = Clock() + expiresIn,
                UserId = userId,
                Linked = linked,
                IsAnonymous = user != null && user.ContainsKey("is_anonymous") && user["is_anonymous"] is bool && (bool)user["is_anonymous"],
                CreatedAt = GJJson.Str(user, "created_at")
            };
            // Current account follows the session at once, even if a later step of the call fails.
            Info = InfoFor(Current);
            Persist();
            return Current;
        }

        // ------------------------------------------------------------ requests
        /// <summary>
        /// Sends a request and returns the parsed JSON body (null when empty). With useSession the call is
        /// authorised as the player: the token is refreshed before expiry, and once after a 401.
        /// </summary>
        internal async Task<object> Send(string method, string path, object body, bool useSession = true)
        {
            string used = null, user = null;
            if (useSession)
            {
                if (Current == null) throw new GJException("not_signed_in", "No active session.");
                user = Current.UserId;
                if (Current.ExpiresAt - Clock() < RefreshMarginSeconds) await Refresh(Current.Access);
                used = SameUserAccess(user);
            }
            HttpResult r = await Raw(method, path, body, used);
            if (useSession && r.Status == 401)
            {
                await Refresh(used);
                r = await Raw(method, path, body, SameUserAccess(user));
            }
            if (r.Status < 200 || r.Status >= 300) throw ToException(r);
            return ParseBody(r);
        }

        /// <summary>The signed-in player's access token, refreshed when it is about to expire; null when no one is signed in (guests count as signed in).
        /// Pass it to Danboru: <c>DanboruOptions.AccessToken = () => client.AccessTokenAsync()</c>.</summary>
        public async Task<string> AccessTokenAsync()
        {
            if (Current == null) return null;
            if (Current.ExpiresAt - Clock() < RefreshMarginSeconds) await Refresh(Current.Access);
            return Current?.Access;
        }

        /// <summary>The current access token, unless the session switched to another account mid-call (merge).</summary>
        string SameUserAccess(string user)
        {
            if (Current == null || Current.UserId != user)
                throw new GJException("session_changed", "The signed-in account changed during the call; it was not sent again.");
            return Current.Access;
        }

        /// <summary>Parses a 2xx body; a body that is not JSON (for example a captive portal page) is "bad_response".</summary>
        internal static object ParseBody(HttpResult r)
        {
            if (string.IsNullOrEmpty(r.Body)) return null;
            try { return GJJson.Parse(r.Body); }
            catch (FormatException) { throw new GJException("bad_response", "The server answered with a body that is not JSON.", r.Status); }
        }

        /// <summary>
        /// True when GoTrue rejected the refresh token itself (revoked, rotated away, session or user gone), as
        /// opposed to rate limits, timeouts or server errors, after which the same token may still work.
        /// </summary>
        internal static bool IsInvalidGrant(HttpResult r)
        {
            if (r.Status < 400 || r.Status >= 500) return false;
            string code = ToException(r).Code;
            return code == "refresh_token_not_found" || code == "refresh_token_already_used"
                || code == "session_not_found" || code == "user_not_found" || code == "invalid_grant";
        }

        internal Task<object> Rpc(string fn, Dictionary<string, object> args)
        {
            return Send("POST", "/rest/v1/rpc/" + fn, args ?? new Dictionary<string, object>());
        }

        internal async Task<HttpResult> Raw(string method, string path, object body, string bearer)
        {
            var headers = new Dictionary<string, string>
            {
                { "apikey", Config.AnonKey },
                { "Authorization", "Bearer " + (bearer ?? Config.AnonKey) },
                { "Accept", "application/json" },
                { "X-Client-Info", "danboru-unity/" + GJ.SdkVersion }
            };
            string json = body == null ? null : GJJson.Write(body);
            if (json != null) headers["Content-Type"] = "application/json";
            try { return await transport.SendAsync(method, Config.ApiUrl.TrimEnd('/') + path, headers, json); }
            catch (GJException) { throw; }
            catch (Exception e) { throw new GJException("network_error", e.Message); }
        }

        /// <summary>Refreshes the session unless another caller already replaced the stale access token.</summary>
        async Task Refresh(string staleAccess)
        {
            await gate.WaitAsync();
            try
            {
                if (Current == null) throw new GJException("not_signed_in", "No active session.");
                if (Current.Access != staleAccess) return;
                HttpResult r = await Raw("POST", "/auth/v1/token?grant_type=refresh_token",
                    new Dictionary<string, object> { { "refresh_token", Current.Refresh } }, null);
                if (r.Status < 200 || r.Status >= 300)
                {
                    if (IsInvalidGrant(r)) ClearSession();   // the token is dead; 429, 408 and 5xx keep the session
                    throw ToException(r);
                }
                if (AdoptSession(ParseBody(r)) == null) throw new GJException("bad_response", "The refresh returned no session.", r.Status);
            }
            finally { gate.Release(); }
        }

        internal static GJException ToException(HttpResult r)
        {
            var o = GJJson.Obj(SafeParse(r.Body));
            string code = GJJson.Str(o, "error_code") ?? GJJson.Str(o, "code") ?? GJJson.Str(o, "error") ?? ("http_" + r.Status);
            string msg = GJJson.Str(o, "msg") ?? GJJson.Str(o, "message") ?? GJJson.Str(o, "error_description")
                         ?? (string.IsNullOrEmpty(r.Body) ? "HTTP " + r.Status : r.Body);
            return new GJException(code, msg, r.Status);
        }
    }
}
