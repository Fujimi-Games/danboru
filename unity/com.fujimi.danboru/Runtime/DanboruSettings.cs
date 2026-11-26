#if UNITY_5_3_OR_NEWER
using UnityEngine;

namespace Fujimi.Danboru
{
    /// <summary>
    /// Runtime connection settings. Lives in a Resources folder so GJ.Init() can load it;
    /// edit it in Project Settings > Danboru. Holds no secret: the publishable key is public by design.
    /// </summary>
    public sealed class DanboruSettings : ScriptableObject
    {
        public const string ResourceName = "DanboruSettings";

        [Tooltip("Metaru API base URL.")]
        public string ApiUrl = "";
        [Tooltip("Publishable (anon) key of the Metaru project. Safe to ship in a build.")]
        public string PublishableKey = "";
        [Tooltip("Game ID issued by Metaru (app_...).")]
        public string AppKey = "";
        [Tooltip("OAuth return link. Must be registered as a URL scheme and on the server's allowed redirect list.")]
        public string RedirectUrl = "";

        [Tooltip("Set by Publish game details: the manifest this build was made with.")]
        public int ManifestVersion;
        public string ManifestHash = "";

        /// <summary>Default return link for an app key: one scheme per game, so two installed games never share one.</summary>
        public static string DefaultRedirectUrl(string appKey)
        {
            appKey = (appKey ?? "").Trim();
            return appKey.Length == 0 ? "" : "gj-" + appKey.Replace('_', '-') + "://auth";
        }

        public string EffectiveRedirectUrl
        {
            get { return string.IsNullOrWhiteSpace(RedirectUrl) ? DefaultRedirectUrl(AppKey) : RedirectUrl.Trim(); }
        }

        public static DanboruSettings Load() { return Resources.Load<DanboruSettings>(ResourceName); }

        public GJConfig ToConfig()
        {
            // Trimmed: pasted values often carry a trailing space or newline.
            return new GJConfig { ApiUrl = (ApiUrl ?? "").Trim(), AnonKey = (PublishableKey ?? "").Trim(), AppKey = (AppKey ?? "").Trim(), RedirectUrl = EffectiveRedirectUrl };
        }
    }
}
#endif
