using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Fujimi.Danboru
{
    /// <summary>Player account flows.</summary>
    public sealed class GJAccount
    {
        readonly GJClient c;
        internal GJAccount(GJClient client) { c = client; }

        /// <summary>Signed-in account, or null. LinkedProviders is filled after a sign-in or RefreshAsync.</summary>
        public AccountInfo Current { get { return c.Info; } }

        /// <summary>
        /// Asked when a guest signs in to an existing account and both hold progress for an app.
        /// Return app_key -> "existing" | "guest" | "rules". Null or missing keys use the app's registered strategy.
        /// </summary>
        public Func<MergePreview, Task<Dictionary<string, string>>> MergePrompt;

        /// <summary>
        /// Fires with Current (null when signed out) when the account or its status changes: sign-in, sign-up,
        /// merge, linking a provider to a guest, sign-out, or a session the server no longer accepts. It fires once,
        /// when the SDK call ends and its state is saved, so a merge reports only its outcome and a handler may call
        /// the SDK. Not fired for the account restored at start: read Current after Init. Runs on the thread that
        /// awaited the SDK call (the main thread in Unity).
        /// </summary>
        public event Action<AccountInfo> Changed;

        internal void RaiseChanged(AccountInfo info)
        {
            var h = Changed;
            if (h == null) return;
            foreach (Action<AccountInfo> one in h.GetInvocationList())
            {
                try { one(info); }
                catch (Exception e) { c.ReportHandlerError(e); }   // one failing handler does not stop the others
            }
        }

        // ------------------------------------------------------------ guest
        public async Task<AccountInfo> SignInGuest()
        {
            using var op = c.Op();
            await c.Ready();
            string source = "login";
            if (!c.HasSession)
            {
                var data = new Dictionary<string, object> { { "created_via", "app:" + c.Config.AppKey } };
                c.AdoptSession(await c.Send("POST", "/auth/v1/signup", new Dictionary<string, object> { { "data", data } }, false));
                source = "signup";
            }
            return await Finish(source);
        }

        /// <summary>
        /// Country (ISO 3166-1 alpha-2, e.g. "DE") and age band (a band key, never a birth date).
        /// Updates Current, including ConsentStatus; does not raise Changed (the account and status stay the same).
        /// </summary>
        public async Task SetCountryAndAge(string country, string ageBand)
        {
            using var op = c.Op();
            await c.Ready();
            if (!c.HasSession) throw new GJException("not_signed_in", "No active session.");
            ApplyAccount(await c.Rpc("update_my_account", AgeArgs(country, ageBand)));
        }

        Dictionary<string, object> AgeArgs(string country, string ageBand)
        {
            return new Dictionary<string, object> { { "p_app_key", c.Config.AppKey }, { "p_country", country }, { "p_age_band", ageBand } };
        }

        // ------------------------------------------------------------ email (internal)
        // Not public API: players sign in as a guest or with a provider. Kept as the test seam
        // for the merge flow it shares with providers, and for local development.
        internal async Task<AccountInfo> SignUpEmail(string email, string password, string country = null, string ageBand = null)
        {
            using var op = c.Op();
            await c.Ready();
            if (c.IsGuest)
            {
                // New identity: convert the guest in place so progress stays on the same account.
                await c.Send("PUT", "/auth/v1/user", new Dictionary<string, object> { { "email", email }, { "password", password } });
                c.AdoptSession(await c.Send("POST", "/auth/v1/token?grant_type=refresh_token",
                    new Dictionary<string, object> { { "refresh_token", c.Current.Refresh } }, false)); // new claims
            }
            else
            {
                var data = new Dictionary<string, object> { { "created_via", "app:" + c.Config.AppKey } };
                object r = await c.Send("POST", "/auth/v1/signup", new Dictionary<string, object>
                    { { "email", email }, { "password", password }, { "data", data } }, false);
                if (c.AdoptSession(r) == null)
                    throw new GJException("email_confirmation_required", "Account created; confirm the email address, then sign in.");
            }
            await Finish("signup");
            if (country != null || ageBand != null) ApplyAccount(await c.Rpc("update_my_account", AgeArgs(country, ageBand)));
            return Current;
        }

        internal async Task<AccountInfo> SignInEmail(string email, string password)
        {
            using var op = c.Op();
            await c.Ready();
            var body = new Dictionary<string, object> { { "email", email }, { "password", password } };
            if (!c.IsGuest)
            {
                c.AdoptSession(await c.Send("POST", "/auth/v1/token?grant_type=password", body, false));
                return await Finish("login");
            }
            // Guest signing in to an existing account: ticket first, while still the guest.
            string ticket = await CreateMergeTicket();
            var guest = c.Current;
            SaveMerge(guest, ticket);                       // kept (also on disk) until the merge is settled
            c.Merging = true;
            try
            {
                object r;
                try { r = await c.Send("POST", "/auth/v1/token?grant_type=password", body, false); }
                catch (GJException) { ClearMerge(); throw; }    // still the guest
                if (c.AdoptSession(r) == null) { ClearMerge(); throw new GJException("bad_response", "The sign-in returned no session."); }
                return await FinishMerge(ticket, guest);
            }
            finally { c.Merging = false; }
        }

        // ------------------------------------------------------------ OAuth with PKCE
        /// <summary>
        /// Returns the authorize URL (PKCE S256) for the caller to open; finish with HandleCallback.
        /// A guest links the provider to its own account. If the provider identity already belongs to another
        /// account, HandleCallback throws "identity_already_exists"; call again with existingAccount=true to sign in
        /// to that account and merge.
        /// </summary>
        public async Task<string> SignInProvider(string providerKey, bool existingAccount = false)
        {
            using var op = c.Op();
            await c.Ready();
            if (c.IsGuest && !existingAccount) return await StartLink(providerKey);
            string ticket = c.IsGuest ? await CreateMergeTicket() : null;
            return BeginPkce(providerKey, ticket != null ? "merge" : "signin", ticket, "/auth/v1/authorize?provider=" + Uri.EscapeDataString(providerKey));
        }

        /// <summary>Adds a login method to the signed-in account; returns the authorize URL. Finish with HandleCallback.</summary>
        public async Task<string> Link(string providerKey)
        {
            using var op = c.Op();
            await c.Ready();
            if (!c.HasSession) throw new GJException("not_signed_in", "No active session.");
            return await StartLink(providerKey);
        }

        async Task<string> StartLink(string providerKey)
        {
            string verifier = GJPkce.NewVerifier();
            string path = "/auth/v1/user/identities/authorize?provider=" + Uri.EscapeDataString(providerKey)
                + "&redirect_to=" + Uri.EscapeDataString(c.Config.RedirectUrl)
                + "&code_challenge=" + GJPkce.Challenge(verifier) + "&code_challenge_method=s256&skip_http_redirect=true";
            string url = GJJson.Str(await c.Send("GET", path, null), "url");
            if (url == null) throw new GJException("link_failed", "The server returned no authorize URL.");
            SavePending(verifier, "link", providerKey, null);
            return url;
        }

        string BeginPkce(string providerKey, string mode, string ticket, string authorizePath)
        {
            string verifier = GJPkce.NewVerifier();
            SavePending(verifier, mode, providerKey, ticket);
            return c.Config.ApiUrl.TrimEnd('/') + authorizePath
                + "&redirect_to=" + Uri.EscapeDataString(c.Config.RedirectUrl)
                + "&code_challenge=" + GJPkce.Challenge(verifier) + "&code_challenge_method=s256";
        }

        void SavePending(string verifier, string mode, string provider, string ticket)
        {
            c.Store.Set(GJClient.PendingKey, GJJson.Write(new Dictionary<string, object>
                { { "verifier", verifier }, { "mode", mode }, { "provider", provider }, { "ticket", ticket } }));
        }

        /// <summary>Completes a provider flow from the redirect URL (code exchange).</summary>
        public async Task<AccountInfo> HandleCallback(string callbackUrl)
        {
            using var op = c.Op();
            await c.Ready();
            var q = ParseParams(callbackUrl);
            string err;
            if (q.TryGetValue("error_code", out err) || q.TryGetValue("error", out err))
            {
                string desc;
                q.TryGetValue("error_description", out desc);
                throw new GJException(err, desc ?? err);   // pending state is kept so the caller can retry as a merge
            }
            string code;
            if (!q.TryGetValue("code", out code)) throw new GJException("missing_code", "The callback URL has no code.");
            var pending = GJJson.Obj(GJJson.Parse(c.Store.Get(GJClient.PendingKey) ?? "null"));
            if (pending == null) throw new GJException("no_pending_auth", "No provider sign-in is in progress.");

            string mode = GJJson.Str(pending, "mode"), ticket = GJJson.Str(pending, "ticket");
            var guest = mode == "merge" && c.IsGuest ? c.Current : null;   // kept (also on disk) until the merge is settled
            if (guest != null) { SaveMerge(guest, ticket); c.Merging = true; }
            try { return await ExchangeCode(code, pending, mode, ticket, guest); }
            finally { if (guest != null) c.Merging = false; }   // only a merge this call started
        }

        async Task<AccountInfo> ExchangeCode(string code, Dictionary<string, object> pending, string mode, string ticket, GJClient.Session guest)
        {
            object r;
            try
            {
                r = await c.Send("POST", "/auth/v1/token?grant_type=pkce", new Dictionary<string, object>
                    { { "auth_code", code }, { "code_verifier", GJJson.Str(pending, "verifier") } }, false);
            }
            catch (GJException) { if (guest != null) ClearMerge(); throw; }   // still the guest
            c.Store.Remove(GJClient.PendingKey);
            var s = c.AdoptSession(r);
            if (s == null)
            {
                if (guest != null) ClearMerge();
                throw new GJException("exchange_failed", "The code exchange returned no session.");
            }
            if (mode == "merge") return await FinishMerge(ticket, guest);
            if (mode == "link") { await Reload(); return Current; }
            // A user created within the last minute means this sign-in created the account.
            DateTimeOffset created;
            bool isNew = DateTimeOffset.TryParse(s.CreatedAt ?? "", out created) && Math.Abs(c.Clock() - created.ToUnixTimeSeconds()) < 60;
            return await Finish(isNew ? "signup" : "login");
        }

        static Dictionary<string, string> ParseParams(string url)
        {
            var d = new Dictionary<string, string>();
            int hash = url.IndexOf('#');
            string frag = hash >= 0 ? url.Substring(hash + 1) : "";
            string head = hash >= 0 ? url.Substring(0, hash) : url;
            int qm = head.IndexOf('?');
            foreach (string part in ((qm >= 0 ? head.Substring(qm + 1) : "") + "&" + frag).Split('&'))
            {
                int eq = part.IndexOf('=');
                if (eq <= 0) continue;
                d[part.Substring(0, eq)] = Uri.UnescapeDataString(part.Substring(eq + 1).Replace('+', ' '));
            }
            return d;
        }

        // ------------------------------------------------------------ sign out, refresh
        public async Task SignOut()
        {
            using var op = c.Op();
            await c.Ready();
            if (c.HasSession)
            {
                c.ForgetAccount();                          // country and age band do not stay on a shared device
                try { await c.Send("POST", "/auth/v1/logout", null); }
                catch (GJException) { /* local sign-out must succeed even if the token is already invalid or offline */ }
            }
            c.ClearSession();
            c.Store.Remove(GJClient.PendingKey);
            ClearMerge();
        }

        /// <summary>Reloads Current (status and linked providers) from the server.</summary>
        public async Task RefreshAsync()
        {
            using var op = c.Op();
            await c.Ready();
            await Reload();
        }

        // The account is the one in this game's studio pool, not the login: one login can hold
        // accounts in several studios, each with its own id.
        internal Task Load() { return Reload(); }

        async Task Reload()
        {
            object acc = await c.Rpc("get_my_account", new Dictionary<string, object> { { "p_app_key", c.Config.AppKey } });
            var methods = GJJson.Arr(await c.Rpc("my_login_methods", null));
            var info = ToInfo(acc);
            if (methods != null)
                foreach (object m in methods) info.LinkedProviders.Add(GJJson.Str(m, "provider"));
            c.SetInfo(info);
        }

        static AccountInfo ToInfo(object acc)
        {
            if (GJJson.Str(acc, "account_id") == null) throw new GJException("bad_response", "The server returned no account.");
            return new AccountInfo
            {
                AccountId = GJJson.Str(acc, "account_id"), Status = GJJson.Str(acc, "status"),
                Country = GJJson.Str(acc, "country"), AgeBand = GJJson.Str(acc, "age_band"),
                ConsentStatus = GJJson.Str(acc, "consent_status")
            };
        }

        void ApplyAccount(object acc)
        {
            var info = ToInfo(acc);
            if (c.Info != null) info.LinkedProviders = c.Info.LinkedProviders;
            c.SetInfo(info);
        }

        async Task<string> CreateMergeTicket()
        {
            return (string)await c.Rpc("create_merge_ticket", new Dictionary<string, object> { { "p_app_key", c.Config.AppKey } });
        }

        Dictionary<string, object> ClientDetails()
        {
            var d = new Dictionary<string, object> { { "sdk_version", GJ.SdkVersion } };
            var cfg = c.Config;
            if (!string.IsNullOrEmpty(cfg.Runtime)) d["runtime"] = cfg.Runtime;
            if (!string.IsNullOrEmpty(cfg.PlatformKey)) d["platform_key"] = cfg.PlatformKey;
            if (!string.IsNullOrEmpty(cfg.BuildVersion)) d["build_version"] = cfg.BuildVersion;
            if (!string.IsNullOrEmpty(cfg.ManifestHash)) d["manifest_hash"] = cfg.ManifestHash;
            return d;
        }

        // ------------------------------------------------------------ shared tail
        async Task<AccountInfo> Finish(string source)
        {
            await c.Rpc("link_game", new Dictionary<string, object> { { "p_app_key", c.Config.AppKey }, { "p_source", source }, { "p_client", ClientDetails() } });
            await Reload();
            return Current;
        }

        /// <summary>
        /// Merges the guest behind the ticket into the signed-in account. If the claim fails, the server is asked
        /// whether it went through anyway; if not, the session is rolled back to the guest (when known) so the player
        /// can retry. The claim's error is rethrown; a failed rollback is attached to it (RollbackError) and the
        /// merge record stays on disk, re-checked by the next public call.
        /// </summary>
        async Task<AccountInfo> FinishMerge(string ticket, GJClient.Session guest)
        {
            try { await ClaimMerge(ticket, false); }
            catch (Exception e)
            {
                if (guest == null) throw;
                bool claimed = false;
                Exception rollback = null;
                try { claimed = await SettleFailedMerge(ticket, guest); }
                catch (Exception x) { rollback = x; }
                if (rollback != null)
                {
                    var ge = e as GJException;
                    if (ge != null) ge.RollbackError = rollback as GJException ?? new GJException("rollback_failed", rollback.Message);
                    else e.Data["gj.rollback_error"] = rollback.Message;
                }
                if (!claimed) throw;
                // The server says the claim went through; only its reply was lost.
            }
            await Finish("login");   // the guest is gone; no rollback from here on
            ClearMerge();
            return Current;
        }

        /// <summary>
        /// After a failed claim: true when the server says this account claimed the ticket anyway (stay signed in),
        /// false after the guest was restored. Throws when neither can be done; see RestoreGuest for the record.
        /// </summary>
        async Task<bool> SettleFailedMerge(string ticket, GJClient.Session guest)
        {
            string status = null;
            if (c.Current != null && c.Current.UserId != guest.UserId)
            {
                status = await MergeStatus(ticket);
                if (status == "claimed") return true;
            }
            await RestoreGuest(guest, status == "pending");
            return false;
        }

        async Task<string> MergeStatus(string ticket)
        {
            return await c.Rpc("merge_status", new Dictionary<string, object> { { "p_ticket", ticket } }) as string;
        }

        /// <summary>
        /// Makes the guest the current session again (fresh tokens) and drops the other session locally.
        /// Throws when that is not possible. The merge record is kept for a retry, except when the guest's token is
        /// dead ("guest_session_lost") and the ticket can no longer be claimed either.
        /// </summary>
        async Task RestoreGuest(GJClient.Session guest, bool ticketPending)
        {
            HttpResult r = await c.Raw("POST", "/auth/v1/token?grant_type=refresh_token",
                new Dictionary<string, object> { { "refresh_token", guest.Refresh } }, null);
            if (GJClient.IsInvalidGrant(r))
            {
                if (!ticketPending) ClearMerge();
                throw new GJException("guest_session_lost", "The guest session can no longer be restored.", r.Status);
            }
            if (r.Status < 200 || r.Status >= 300) throw GJClient.ToException(r);   // 429, 5xx: retried later
            object fresh = GJClient.ParseBody(r);
            if (GJJson.Str(fresh, "access_token") == null)
                throw new GJException("bad_response", "The guest refresh returned no session.", r.Status);
            if (c.Current != null && c.Current.UserId != guest.UserId)
            {
                try { await c.Send("POST", "/auth/v1/logout?scope=local", null); }   // drop only the existing account's new session
                catch (GJException) { /* best effort: the session is dropped locally below either way */ }
            }
            c.AdoptSession(fresh);
            c.RestoreSession(c.Current);
            ClearMerge();
        }

        /// <summary>
        /// Settles a merge record left by an app kill or a failed rollback. Signed in to the existing account: the
        /// server says whether the ticket was claimed; a pending ticket is claimed with the registered strategies
        /// only when no app needs the player's choice; otherwise the guest is restored. Never throws: on failure the
        /// record stays and the next public call checks again.
        /// </summary>
        internal async Task ResumeMerge()
        {
            try
            {
                var m = GJJson.Obj(GJClient.SafeParse(c.Store.Get(GJClient.MergeKey)));
                var guest = GJClient.FromDict(m != null && m.ContainsKey("guest") ? m["guest"] : null);
                string ticket = GJJson.Str(m, "ticket");
                if (guest == null || ticket == null) { ClearMerge(); return; }
                if (c.Current != null && c.Current.UserId == guest.UserId) { ClearMerge(); return; }   // killed before the sign-in: still the guest
                string status = null;
                if (c.Current != null)
                {
                    status = await MergeStatus(ticket);
                    if (status == "pending" && await TryClaimUnattended(ticket)) status = "claimed";
                    if (status == "claimed") { await Finish("login"); ClearMerge(); return; }
                }
                await RestoreGuest(guest, status == "pending");
            }
            catch (Exception) { /* the record stays (see RestoreGuest); the next public call checks again */ }
        }

        async Task<bool> TryClaimUnattended(string ticket)
        {
            try { await ClaimMerge(ticket, true); return true; }
            catch (GJException e) when (e.Code == "merge_needs_choice") { return false; }
        }

        void SaveMerge(GJClient.Session guest, string ticket)
        {
            c.Store.Set(GJClient.MergeKey, GJJson.Write(new Dictionary<string, object>
                { { "guest", GJClient.ToDict(guest) }, { "ticket", ticket } }));
        }

        void ClearMerge() { c.Store.Remove(GJClient.MergeKey); }

        async Task<MergePreview> Preview(string ticket)
        {
            var preview = new MergePreview();
            var rows = GJJson.Arr(await c.Rpc("preview_merge", new Dictionary<string, object> { { "p_ticket", ticket } }));
            if (rows != null)
                foreach (object row in rows)
                {
                    var o = GJJson.Obj(row);
                    preview.Apps.Add(new MergeApp
                    {
                        AppKey = GJJson.Str(o, "app_key"), DefaultStrategy = GJJson.Str(o, "default_strategy"),
                        Existing = GJJson.Obj(o["existing"]), Guest = GJJson.Obj(o["guest"])
                    });
                }
            return preview;
        }

        /// <summary>Claims the merge. Unattended (resume after a kill) it refuses when both sides hold progress for an app.</summary>
        async Task ClaimMerge(string ticket, bool unattended)
        {
            var preview = await Preview(ticket);
            if (unattended && preview.Apps.Count > 0)
                throw new GJException("merge_needs_choice", "Both accounts hold progress; the player must confirm the merge.");
            var choices = new Dictionary<string, object>();
            if (preview.Apps.Count > 0 && MergePrompt != null)
            {
                var picked = await MergePrompt(preview);
                if (picked != null)
                    foreach (var kv in picked)
                    {
                        if (kv.Value != "existing" && kv.Value != "guest" && kv.Value != "rules")
                            throw new GJException("invalid_choice", "Merge choice for " + kv.Key + " must be existing, guest or rules.");
                        choices[kv.Key] = kv.Value;
                    }
            }
            await c.Rpc("claim_merge", new Dictionary<string, object> { { "p_ticket", ticket }, { "p_choices", choices } });
        }
    }
}
