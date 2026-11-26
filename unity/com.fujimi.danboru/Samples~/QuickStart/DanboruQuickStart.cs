using System;
using System.Collections.Generic;
using System.Text;
using Fujimi.Danboru;
using UnityEngine;

namespace Fujimi.Danboru.Samples
{
    /// <summary>
    /// Quick-start sample: guest sign-in, provider sign-in and linking, the return link, the account-changed event,
    /// country and age, profile reading and sign-out. Plain IMGUI so the sample needs no other package.
    /// It holds no game vocabulary: provider keys come from the Inspector, profile fields from the server.
    /// </summary>
    public sealed class DanboruQuickStart : MonoBehaviour
    {
        [Tooltip("Provider keys enabled on your Metaru server, one per button. Empty shows no provider buttons.")]
        public string[] ProviderKeys = new string[0];

        [Tooltip("Country (ISO 3166-1 alpha-2, e.g. DE) and an age band key from your Metaru server (e.g. 16_17). Empty hides the button.")]
        public string Country = "";
        public string AgeBand = "";

        // The provider the player last started, kept across restarts: the OS may close the game while the browser is
        // open, and the merge offer after "identity_already_exists" needs to know which provider it was.
        const string LastProviderPref = "gj.sample.last_provider";

        string status = "";
        string profileText = "";
        bool offerMerge;
        bool busy;
        readonly Queue<string> pendingLinks = new Queue<string>();
        Vector2 scroll;

        static bool coldStartLinkHandled;

        void Awake()
        {
            try { GJ.Init(); }
            catch (InvalidOperationException e) { status = e.Message; return; }
            GJ.Account.Changed += OnAccountChanged;
            // Changed is not raised for the account restored at start, so read it once here.
            status = Describe(GJ.Account.Current);
            // A link that arrives while the game runs.
            Application.deepLinkActivated += OnDeepLink;
            // A cold start through the return link arrives here instead. absoluteURL keeps its value for the whole
            // run, so handle it once, not again when this scene reloads.
            if (!coldStartLinkHandled && !string.IsNullOrEmpty(Application.absoluteURL))
            {
                coldStartLinkHandled = true;
                OnDeepLink(Application.absoluteURL);
            }
        }

        void OnDestroy()
        {
            Application.deepLinkActivated -= OnDeepLink;
            try { GJ.Account.Changed -= OnAccountChanged; } catch (InvalidOperationException) { }
        }

        void OnAccountChanged(AccountInfo info)
        {
            status = Describe(info);
            profileText = "";
            offerMerge = false;
        }

        static bool IsGuest(AccountInfo info) { return info != null && info.Status == "guest"; }

        static string Describe(AccountInfo info)
        {
            if (info == null) return "Signed out.";
            return "Account " + info.AccountId + " (" + info.Status + ")"
                + (info.LinkedProviders.Count > 0 ? ", linked: " + string.Join(", ", info.LinkedProviders) : "");
        }

        // ------------------------------------------------------------ the return link

        void OnDeepLink(string url)
        {
            // Only links for this game: other deep links (and a WebGL page URL) are not ours.
            if (!IsReturnLink(url)) return;
            // Never drop a return link: if another action is running, handle it when that one ends.
            if (busy) { pendingLinks.Enqueue(url); return; }
            Run(async () =>
            {
                try
                {
                    await GJ.Account.HandleCallback(url);
                    // Changed fires only when the account or its status changes; a provider linked to an existing
                    // account changes neither, so show the current state here.
                    status = Describe(GJ.Account.Current);
                }
                catch (GJException e) when (e.Code == "identity_already_exists")
                {
                    // The provider account already has its own Metaru account: offer to sign in to it and merge.
                    offerMerge = IsGuest(GJ.Account.Current);
                    throw;
                }
            });
        }

        void Update()
        {
            if (!busy && pendingLinks.Count > 0) OnDeepLink(pendingLinks.Dequeue());
        }

        static bool IsReturnLink(string url)
        {
            string redirect;
            try { redirect = GJ.Client.Config.RedirectUrl; } catch (InvalidOperationException) { return false; }
            return !string.IsNullOrEmpty(redirect) && url.StartsWith(redirect, StringComparison.OrdinalIgnoreCase);
        }

        // ------------------------------------------------------------ actions

        // Signed out: sign in. Guest: link the provider to the guest (or, with existingAccount, sign in to the
        // provider's account and merge). Full account: add the provider with Link; SignInProvider would switch accounts.
        void StartProvider(string key, bool existingAccount)
        {
            PlayerPrefs.SetString(LastProviderPref, key);
            PlayerPrefs.Save();
            var current = GJ.Account.Current;
            Run(async () =>
            {
                string url = current != null && !IsGuest(current)
                    ? await GJ.Account.Link(key)
                    : await GJ.Account.SignInProvider(key, existingAccount);
                if (Application.isEditor)
                    Debug.Log("[Danboru sample] The Editor cannot receive the return link. Test provider sign-in in a device build.");
                Application.OpenURL(url);
            });
        }

        void LoadProfile()
        {
            Run(async () =>
            {
                var fields = await GJ.Profile.Get();
                var sb = new StringBuilder();
                foreach (KeyValuePair<string, object> kv in fields) sb.Append(kv.Key).Append(" = ").Append(kv.Value).Append('\n');
                profileText = sb.Length > 0 ? sb.ToString() : "No profile fields yet.";
            });
        }

        // UI buttons cannot await, so every action goes through here: one at a time, errors shown, never thrown away.
        async void Run(Func<System.Threading.Tasks.Task> action)
        {
            if (busy) return;
            busy = true;
            try { await action(); }
            catch (GJException e) { status = "Error " + e.Code + ": " + e.Message; }
            catch (Exception e) { status = "Error: " + e.Message; Debug.LogException(e); }
            finally { busy = false; }
        }

        // ------------------------------------------------------------ UI

        void OnGUI()
        {
            float scale = Mathf.Max(1f, Screen.dpi / 160f);
            GUI.matrix = Matrix4x4.Scale(new Vector3(scale, scale, 1f));
            GUILayout.BeginArea(new Rect(16, 16, Screen.width / scale - 32, Screen.height / scale - 32));
            scroll = GUILayout.BeginScrollView(scroll);

            GUILayout.Label("Danboru quick start");
            GUILayout.Label(busy ? "Working…" : status);

            bool ready;
            try { ready = GJ.Client != null; } catch (InvalidOperationException) { ready = false; }
            if (!ready) { GUILayout.EndScrollView(); GUILayout.EndArea(); return; }

            GUI.enabled = !busy;
            var current = GJ.Account.Current;
            if (current == null && GUILayout.Button("Play as guest")) Run(() => GJ.Account.SignInGuest());

            foreach (string key in ProviderKeys)
            {
                if (string.IsNullOrWhiteSpace(key)) continue;
                string label = current == null ? "Sign in with " + key : "Link " + key;
                if (current != null && current.LinkedProviders.Contains(key)) continue;
                if (GUILayout.Button(label)) StartProvider(key, false);
            }

            string lastProvider = PlayerPrefs.GetString(LastProviderPref, "");
            if (offerMerge && IsGuest(current) && lastProvider.Length > 0
                && GUILayout.Button("Sign in to your existing " + lastProvider + " account and merge this guest"))
                StartProvider(lastProvider, true);

            if (current != null)
            {
                if (!string.IsNullOrWhiteSpace(Country) && !string.IsNullOrWhiteSpace(AgeBand) && GUILayout.Button("Set country and age"))
                    Run(() => GJ.Account.SetCountryAndAge(Country, AgeBand));
                if (GUILayout.Button("Show profile")) LoadProfile();
                if (GUILayout.Button("Sign out")) Run(() => GJ.Account.SignOut());
            }
            GUI.enabled = true;

            if (profileText.Length > 0) GUILayout.Label(profileText);
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }
    }
}
