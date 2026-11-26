using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;

namespace Fujimi.Danboru.Editor
{
    /// <summary>One line of the setup checklist. Fix is null when the tool cannot fix it for the developer.</summary>
    public sealed class SetupCheck
    {
        public enum State { Ok, Missing, Manual }
        public string Title;
        public State Status;
        public string Detail;
        public string FixLabel;
        public Action Fix;
        public string CopyText;
    }

    public static class GJSetupChecks
    {
        public const string AndroidManifestPath = "Assets/Plugins/Android/AndroidManifest.xml";

        /// <summary>Scheme part of a return link: "gj-app-x://auth" gives "gj-app-x".</summary>
        public static string Scheme(string redirectUrl)
        {
            int i = (redirectUrl ?? "").IndexOf("://", StringComparison.Ordinal);
            return i > 0 ? redirectUrl.Substring(0, i) : "";
        }

        public static string AndroidSnippet(string scheme)
        {
            return "<intent-filter>\n" +
                   "  <action android:name=\"android.intent.action.VIEW\" />\n" +
                   "  <category android:name=\"android.intent.category.DEFAULT\" />\n" +
                   "  <category android:name=\"android.intent.category.BROWSABLE\" />\n" +
                   "  <data android:scheme=\"" + scheme + "\" />\n" +
                   "</intent-filter>";
        }

        public static List<SetupCheck> Run(DanboruSettings s, DanboruGameDetails d, bool hasSecret, bool unpublished)
        {
            var list = new List<SetupCheck>();
            bool ids = s != null && !string.IsNullOrWhiteSpace(s.ApiUrl) && !string.IsNullOrWhiteSpace(s.PublishableKey) && !string.IsNullOrWhiteSpace(s.AppKey);
            list.Add(new SetupCheck
            {
                Title = "Connection",
                Status = ids ? SetupCheck.State.Ok : SetupCheck.State.Missing,
                Detail = ids ? "API URL, publishable key and game ID are set." : "Fill in API URL, publishable key and game ID above.",
            });
            list.Add(new SetupCheck
            {
                Title = "App secret on this computer",
                Status = hasSecret ? SetupCheck.State.Ok : SetupCheck.State.Missing,
                Detail = hasSecret ? "Stored in this computer's editor preferences, not in the project." : "Paste the app secret you received with the game ID. Needed only to publish.",
            });
            bool published = s != null && !string.IsNullOrEmpty(s.ManifestHash);
            list.Add(new SetupCheck
            {
                Title = "Game details published",
                Status = published && !unpublished ? SetupCheck.State.Ok : SetupCheck.State.Missing,
                Detail = !published ? "Not published yet." : unpublished ? "Changed since version " + s.ManifestVersion + ". Publish again." : "Version " + s.ManifestVersion + " is live.",
            });

            string url = s == null ? "" : s.EffectiveRedirectUrl;
            string scheme = Scheme(url);
            if (scheme.Length == 0)
            {
                list.Add(new SetupCheck { Title = "Sign-in return link", Status = SetupCheck.State.Missing, Detail = "Set the game ID first; the return link is made from it." });
                return list;
            }

            bool ios = (PlayerSettings.iOS.iOSUrlSchemes ?? new string[0]).Contains(scheme);
            bool custom = scheme != "http" && scheme != "https";   // never register http(s) as an app scheme
            list.Add(new SetupCheck
            {
                Title = "iOS URL scheme",
                Status = ios ? SetupCheck.State.Ok : SetupCheck.State.Missing,
                Detail = ios ? scheme + " is registered in Player Settings." : scheme + " is not in Player Settings > iOS > Supported URL schemes.",
                FixLabel = ios || !custom ? null : "Add",
                Fix = ios || !custom ? (Action)null : () => PlayerSettings.iOS.iOSUrlSchemes = (PlayerSettings.iOS.iOSUrlSchemes ?? new string[0]).Concat(new[] { scheme }).ToArray(),
            });

            string manifest = File.Exists(AndroidManifestPath) ? File.ReadAllText(AndroidManifestPath) : null;
            bool android = manifest != null && manifest.Contains("android:scheme=\"" + scheme + "\"");
            list.Add(new SetupCheck
            {
                Title = "Android intent filter",
                Status = android ? SetupCheck.State.Ok : SetupCheck.State.Missing,
                Detail = android ? "Found in " + AndroidManifestPath + "."
                    : (manifest == null ? "Turn on Player Settings > Android > Publishing Settings > Custom Main Manifest, then a" : "A")
                      + "dd this intent filter inside Unity's <activity> in " + AndroidManifestPath + ". The tool does not edit that file for you.",
                CopyText = android ? null : AndroidSnippet(scheme),
            });

            list.Add(new SetupCheck
            {
                Title = "Server allowed redirect list",
                Status = SetupCheck.State.Manual,
                Detail = url + " must be on the Metaru server's allowed redirect URLs. This cannot be checked from the editor.",
                CopyText = url,
            });
            return list;
        }
    }
}
