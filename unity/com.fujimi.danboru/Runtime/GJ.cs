using System;

namespace Fujimi.Danboru
{
    /// <summary>Static entry point: GJ.Init(config), then GJ.Account / GJ.Profile.</summary>
    public static class GJ
    {
        /// <summary>This SDK's version; matches package.json.</summary>
        public const string SdkVersion = "0.7.0";

        static GJClient client;

        public static GJClient Client
        {
            get { if (client == null) throw new InvalidOperationException("Call GJ.Init first."); return client; }
        }
        public static GJAccount Account { get { return Client.Account; } }
        public static bool IsInitialized { get { return client != null; } }
        internal static GJClient Instance { get { return client; } }
        public static GJProfile Profile { get { return Client.Profile; } }

#if UNITY_5_3_OR_NEWER
        /// <summary>Uses the DanboruSettings asset made in Project Settings > Danboru.</summary>
        public static GJClient Init()
        {
            var s = DanboruSettings.Load();
            if (s == null || string.IsNullOrWhiteSpace(s.ApiUrl) || string.IsNullOrWhiteSpace(s.PublishableKey) || string.IsNullOrWhiteSpace(s.AppKey))
                throw new InvalidOperationException("Danboru is not set up: open Project Settings > Danboru.");
            var config = s.ToConfig();
            config.Runtime = UnityEngine.Application.platform.ToString();
            config.BuildVersion = UnityEngine.Application.version;
            config.ManifestHash = string.IsNullOrEmpty(s.ManifestHash) ? null : s.ManifestHash;
            return Init(config);
        }

        public static GJClient Init(GJConfig config)
        {
            if (config.HandlerError == null) config.HandlerError = UnityEngine.Debug.LogException;
            if (config.OpenUrl == null) config.OpenUrl = UnityEngine.Application.OpenURL;
            return Init(config, new UnityWebRequestTransport(), new PlayerPrefsSessionStore());
        }
#endif

        /// <summary>Custom transport and store (tests, non-Unity hosts).</summary>
        public static GJClient Init(GJConfig config, IHttpTransport transport, ISessionStore store)
        {
            client = new GJClient(config, transport, store);
            Danboru.FollowAccount(client);   // a restored sign-in credits events from the start
            return client;
        }
    }
}
