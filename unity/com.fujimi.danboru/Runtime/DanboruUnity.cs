using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;

namespace Fujimi.Danboru
{
    /// <summary>
    /// Static entry point for the runtime: Danboru.Init(options), then Track, Get, GetLocation, GetShop, GetBundles.
    /// Accounts live on GJ (GJ.Init, GJ.Account); the sign-in calls are also here. With both started, the runtime follows the
    /// signed-in player by itself: SetLogin before Account.Changed handlers run, and the player's token on requests
    /// (unless DanboruOptions.AccessToken is set). A game that needs no accounts uses Danboru alone.
    /// </summary>
    public static class Danboru
    {
        static DanboruClient client;
        public static DanboruClient Client { get { if (client == null) throw new InvalidOperationException("Call Danboru.Init first."); return client; } }
        public static bool IsInitialized { get { return client != null; } }

#if UNITY_5_3_OR_NEWER
        /// <summary>Starts the runtime in Unity: platform and version from Unity unless set, data kept in Application.persistentDataPath, work driven every frame.</summary>
        public static DanboruClient Init(DanboruOptions options)
        {
            if (client != null) { UnityEngine.Debug.LogWarning("Danboru.Init was already called; the second call is ignored."); return client; }
            options = FollowAccounts(options);   // a copy: the caller's options are not changed
            if (string.IsNullOrEmpty(options.Platform) || options.Platform == "unknown") options.Platform = PlatformOf(UnityEngine.Application.platform);
            if (string.IsNullOrEmpty(options.AppVersion)) options.AppVersion = UnityEngine.Application.version;
            if (string.IsNullOrEmpty(options.Store)) options.Store = UnityEngine.Application.platform == UnityEngine.RuntimePlatform.IPhonePlayer ? "app_store" : UnityEngine.Application.platform == UnityEngine.RuntimePlatform.Android ? "google_play" : null;
            if (string.IsNullOrEmpty(options.Locale)) options.Locale = System.Globalization.CultureInfo.CurrentCulture.Name;
            if (options.OnWarning == null) options.OnWarning = (code, msg) => UnityEngine.Debug.LogWarning("Danboru " + code + ": " + msg);
            var store = new FileSessionStore(Path.Combine(UnityEngine.Application.persistentDataPath, "danboru-" + options.AppKey + ".json")) { OnError = e => UnityEngine.Debug.LogWarning("Danboru could not save its data: " + e.Message) };
            client = new DanboruClient(options, new UnityWebRequestTransport(), store);
            FollowAccount(GJ.Instance);
            var go = new UnityEngine.GameObject("Danboru");
            UnityEngine.Object.DontDestroyOnLoad(go);
            go.hideFlags = UnityEngine.HideFlags.HideInHierarchy;
            go.AddComponent<DanboruRunner>().Client = client;
            if (options.CaptureExceptions) UnityEngine.Application.logMessageReceived += OnLog;
            return client;
        }
        // uncaught exceptions reach Unity's log as LogType.Exception; main thread only (logMessageReceived), so the client stays single-threaded
        static void OnLog(string condition, string stackTrace, UnityEngine.LogType type)
        {
            if (type != UnityEngine.LogType.Exception || client == null) return;
            try
            {
                int colon = condition.IndexOf(':');
                client.TrackCrash(colon > 0 ? condition.Substring(0, colon) : "Exception", colon > 0 ? condition.Substring(colon + 1).Trim() : condition, stackTrace, false, "unity_log");
            }
            catch (Exception) { /* a failure here must not log an exception and come back */ }
        }
        /// <summary>The platform name sent with events and used by targeting.</summary>
        public static string PlatformOf(UnityEngine.RuntimePlatform p)
        {
            switch (p)
            {
                case UnityEngine.RuntimePlatform.IPhonePlayer: return "ios";
                case UnityEngine.RuntimePlatform.Android: return "android";
                case UnityEngine.RuntimePlatform.WebGLPlayer: return "web";
                case UnityEngine.RuntimePlatform.WindowsPlayer: case UnityEngine.RuntimePlatform.OSXPlayer: case UnityEngine.RuntimePlatform.LinuxPlayer:
                case UnityEngine.RuntimePlatform.WindowsEditor: case UnityEngine.RuntimePlatform.OSXEditor: case UnityEngine.RuntimePlatform.LinuxEditor: return "pc";
                default: return p.ToString().ToLowerInvariant();
            }
        }
#endif
        /// <summary>Starts the runtime with a custom transport and store (tests, non-Unity hosts). Drive it with Client.Tick().</summary>
        public static DanboruClient Init(DanboruOptions options, IHttpTransport transport, ISessionStore store, IDanboruClock clock = null)
        {
            options = FollowAccounts(options);
            followed = null;
            client = new DanboruClient(options, transport, store, clock);
            FollowAccount(GJ.Instance);
            return client;
        }

        // Returns a copy of the options. Without a token source of its own, the copy sends the GJ player's token (when GJ is started and
        // someone is signed in), so events and network calls are credited to the login.
        static DanboruOptions FollowAccounts(DanboruOptions options)
        {
            if (options == null) return null;
            options = options.Copy();
            if (options.AccessToken == null)
                options.AccessToken = () => GJ.Instance != null ? GJ.Instance.AccessTokenAsync() : Task.FromResult<string>(null);
            return options;
        }

        static string followed;   // the login last passed to the runtime

        /// <summary>
        /// Passes the GJ client's linked login to the runtime. Called on GJ.Init, Danboru.Init and before Account.Changed handlers run.
        /// A sign-out resets the runtime (new anonymous id), so the next person on the device is not joined to the last one.
        /// </summary>
        internal static void FollowAccount(GJClient accounts)
        {
            if (client == null || accounts == null || accounts != GJ.Instance) return;
            string login = accounts.Account.LoginId;
            if (login == null && followed != null) client.Reset();
            else client.SetLogin(login);
            followed = login;
        }
        /// <summary>Forgets the client (tests).</summary>
        public static void Shutdown() { client = null; followed = null; }
#if UNITY_5_3_OR_NEWER
        // Enter Play Mode without a domain reload keeps statics: forget the client of the previous play, whose runner is gone
        [UnityEngine.RuntimeInitializeOnLoadMethod(UnityEngine.RuntimeInitializeLoadType.SubsystemRegistration)]
        static void ResetOnPlay() { client = null; followed = null; UnityEngine.Application.logMessageReceived -= OnLog; }
#endif

        public static string Track(string key, IDictionary<string, object> properties = null, string purpose = null) { return Client.Track(key, properties, purpose); }
        public static List<string> Grant(params string[] purposes) { return Client.Grant(purposes); }
        public static List<string> Deny(params string[] purposes) { return Client.Deny(purposes); }
        public static List<string> Withdraw(params string[] purposes) { return Client.Withdraw(purposes); }
        public static string ConsentState(string purpose) { return Client.ConsentState(purpose); }
        public static T Get<T>(string key, T codedDefault, IDictionary<string, object> scope = null) { return Client.Get(key, codedDefault, scope); }
        public static Task<string> Refresh() { return Client.Refresh(); }
        public static void OnConfigChange(Action<IList<ConfigChange>> handler, params string[] keys) { Client.OnConfigChange(handler, keys); }
        public static Task<List<LocationItem>> GetLocation(string key, IDictionary<string, object> context = null) { return Client.GetLocation(key, context); }
        public static string MarkOverlayShown(string key, LocationItem item) { return Client.MarkOverlayShown(key, item); }
        public static string TrackOverlayClick(string key, LocationItem item, IDictionary<string, object> action = null) { return Client.TrackOverlayClick(key, item, action); }
        public static string TrackOverlayDismiss(string key, LocationItem item) { return Client.TrackOverlayDismiss(key, item); }
        public static Task<Dictionary<string, object>> GetShop(string shopKey) { return Client.GetShop(shopKey); }
        public static string MarkOfferShown(string placementKey, IDictionary<string, object> offer) { return Client.MarkOfferShown(placementKey, offer); }
        public static string TrackOfferClick(string placementKey, IDictionary<string, object> offer, string sku = null) { return Client.TrackOfferClick(placementKey, offer, sku); }
        public static string TrackOfferDismiss(string placementKey, IDictionary<string, object> offer) { return Client.TrackOfferDismiss(placementKey, offer); }
        public static List<BundleInfo> GetBundles() { return Client.GetBundles(); }
        public static Task<int> ReportStoreProducts(string store, IEnumerable<string> found, IEnumerable<string> missing = null) { return Client.ReportStoreProducts(store, found, missing); }
        public static Task<int> Flush() { return Client.Flush(); }
        public static void Register(string key, object value) { Client.Register(key, value); }
        public static void Unregister(string key) { Client.Unregister(key); }
        public static string TrackCrash(string exceptionType, string message, string stackTrace, bool fatal = false) { return Client.TrackCrash(exceptionType, message, stackTrace, fatal); }
        /// <summary>The login events are credited to. Called for you when GJ is started; call it yourself only with another account system.</summary>
        public static void SetLogin(string userId) { Client.SetLogin(userId); }
        /// <summary>This game's achievements with the signed-in player's progress, or null when the call failed.</summary>
        public static Task<List<object>> AchievementsList() { return Client.AchievementsList(); }

        // ------------------------------------------------------------ accounts (GJ.Account; needs GJ.Init)
        /// <summary>The sign-in methods the server has switched on.</summary>
        public static Task<SignInMethods> Methods() { return GJ.Account.Methods(); }
        public static Task<AccountInfo> SignInAsGuest() { return GJ.Account.SignInAsGuest(); }
        public static Task<AccountInfo> SignInWithPassword(string email, string password) { return GJ.Account.SignInWithPassword(email, password); }
        public static Task<SignInStatus> SignUpWithPassword(string email, string password) { return GJ.Account.SignUpWithPassword(email, password); }
        public static Task SendMagicLink(string email) { return GJ.Account.SendMagicLink(email); }
        public static Task<string> SignInWithProvider(string providerKey, bool existingAccount = false) { return GJ.Account.SignInWithProvider(providerKey, existingAccount); }
        public static Task<SignInStatus> UpgradeGuest(string email, string password) { return GJ.Account.UpgradeGuest(email, password); }
        public static Task<string> UpgradeGuest(string providerKey) { return GJ.Account.UpgradeGuest(providerKey); }
        public static Task SetPassword(string password) { return GJ.Account.SetPassword(password); }
        /// <summary>Finishes a provider, magic-link or confirmation return: pass the URL that opened the game.</summary>
        public static Task<AccountInfo> HandleCallback(string callbackUrl) { return GJ.Account.HandleCallback(callbackUrl); }
        public static Task SignOut() { return GJ.Account.SignOut(); }
        /// <summary>The linked login id, or null (signed out, or GJ not started).</summary>
        public static string LoginId { get { return GJ.IsInitialized ? GJ.Account.LoginId : null; } }
        /// <summary>This game's studio account id, or null.</summary>
        public static string AccountId { get { return GJ.IsInitialized ? GJ.Account.AccountId : null; } }
    }

    /// <summary>Keeps key/value strings in one JSON file (Unity: under Application.persistentDataPath). Writes are atomic (temp file, then move).</summary>
    public sealed class FileSessionStore : ISessionStore
    {
        readonly string path;
        readonly Dictionary<string, object> data;
        /// <summary>Receives write failures (a locked file, a full disk); the data stays in memory and the next write tries again.</summary>
        public Action<Exception> OnError;
        public FileSessionStore(string filePath)
        {
            path = filePath;
            data = Read(path) ?? Read(path + ".tmp") ?? new Dictionary<string, object>();   // a crash between writing and replacing leaves the new copy in .tmp
        }
        static Dictionary<string, object> Read(string p) { try { return File.Exists(p) ? GJJson.Obj(GJJson.Parse(File.ReadAllText(p))) : null; } catch (Exception) { return null; } }
        public string Get(string key) { object v; return data.TryGetValue(key, out v) ? v as string : null; }
        public void Set(string key, string value) { data[key] = value; Write(); }
        public void Remove(string key) { if (data.Remove(key)) Write(); }
        void Write()
        {
            try
            {
                var dir = Path.GetDirectoryName(path); if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                var tmp = path + ".tmp";
                File.WriteAllText(tmp, GJJson.Write(data));
                if (File.Exists(path)) File.Replace(tmp, path, null); else File.Move(tmp, path);   // the old file stays whole until the new one replaces it
            }
            catch (Exception e) { if (OnError != null) OnError(e); }
        }
    }

#if UNITY_5_3_OR_NEWER
    /// <summary>Drives the client every frame and on pause and quit. Added by Danboru.Init; not for use on its own.</summary>
    public sealed class DanboruRunner : UnityEngine.MonoBehaviour
    {
        internal DanboruClient Client;
        void Update() { if (Client != null) Client.Tick(); }
        void OnApplicationPause(bool paused) { if (paused && Client != null) { var _ = Client.OnPause(); } }
        void OnApplicationFocus(bool focused) { if (!focused && Client != null) Client.SaveNow(); }
        void OnApplicationQuit() { if (Client != null) { var _ = Client.OnQuit(); } }
    }
#endif
}
