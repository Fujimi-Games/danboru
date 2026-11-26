using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Fujimi.Danboru.Editor
{
    /// <summary>Result of one publish: Ok with the server's version and hash, or the server's error message.</summary>
    public sealed class PublishResult
    {
        public bool Ok;
        public bool Changed;
        public int ManifestVersion;
        public string ManifestHash;
        public string Error;
    }

    /// <summary>
    /// Publishes the game details with the app secret. The secret is kept per computer in
    /// EditorPrefs, never in an asset; CI passes it as GJ_APP_SECRET.
    /// </summary>
    public static class GJPublisher
    {
        public const string Folder = "Assets/Danboru";
        public const string SettingsPath = Folder + "/Resources/" + DanboruSettings.ResourceName + ".asset";
        public const string DetailsPath = Folder + "/DanboruGameDetails.asset";

        static string SecretPref(string appKey) { return "Fujimi.Danboru.AppSecret." + appKey; }

        public static string GetSecret(string appKey)
        {
            return string.IsNullOrEmpty(appKey) ? "" : EditorPrefs.GetString(SecretPref(appKey), "");
        }

        public static void SetSecret(string appKey, string secret)
        {
            if (string.IsNullOrEmpty(appKey)) return;
            if (string.IsNullOrEmpty(secret)) EditorPrefs.DeleteKey(SecretPref(appKey));
            else EditorPrefs.SetString(SecretPref(appKey), secret.Trim());
        }

        public static DanboruSettings FindSettings() { return AssetDatabase.LoadAssetAtPath<DanboruSettings>(SettingsPath); }
        public static DanboruGameDetails FindDetails() { return AssetDatabase.LoadAssetAtPath<DanboruGameDetails>(DetailsPath); }

        /// <summary>Creates whichever of the two assets is missing; existing ones are left as they are.</summary>
        public static void CreateAssets()
        {
            if (!AssetDatabase.IsValidFolder(Folder)) AssetDatabase.CreateFolder("Assets", "Danboru");
            if (!AssetDatabase.IsValidFolder(Folder + "/Resources")) AssetDatabase.CreateFolder(Folder, "Resources");
            if (FindSettings() == null) AssetDatabase.CreateAsset(ScriptableObject.CreateInstance<DanboruSettings>(), SettingsPath);
            if (FindDetails() == null) AssetDatabase.CreateAsset(ScriptableObject.CreateInstance<DanboruGameDetails>(), DetailsPath);
            AssetDatabase.SaveAssets();
        }

        public static string IconPath(DanboruGameDetails d)
        {
            return d.Icon == null ? null : AssetDatabase.GetAssetPath(d.Icon);
        }

        public static byte[] ReadIcon(DanboruGameDetails d)
        {
            string p = IconPath(d);
            if (string.IsNullOrEmpty(p)) return null;
            try { return File.ReadAllBytes(FileUtil.GetPhysicalPath(p)); }   // also resolves Packages/... paths
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { return null; }
        }

        public static async Task<PublishResult> Publish(DanboruSettings s, DanboruGameDetails d, string secret, IHttpTransport transport = null)
        {
            if (s == null || d == null) return Fail("Create the Danboru settings first.");
            if (string.IsNullOrWhiteSpace(s.ApiUrl) || string.IsNullOrWhiteSpace(s.PublishableKey) || string.IsNullOrWhiteSpace(s.AppKey))
                return Fail("API URL, publishable key and game ID are required.");
            if (string.IsNullOrWhiteSpace(secret)) return Fail("App secret is not set on this computer.");
            byte[] icon = ReadIcon(d);
            var problems = GJManifestBuilder.Check(d, IconPath(d), icon);
            if (problems.Count > 0) return Fail(string.Join("\n", problems));

            Dictionary<string, object> manifest;
            try
            {
                manifest = GJManifestBuilder.Build(d, icon);
                GJJson.Write(manifest);   // fails here, not as a network error, on a value JSON cannot hold
            }
            catch (ArgumentException e) { return Fail(e.Message); }
            var body = new Dictionary<string, object>
            {
                { "p_app_key", s.AppKey.Trim() }, { "p_secret", secret.Trim() }, { "p_manifest", manifest },
            };
            var headers = new Dictionary<string, string>
            {
                { "apikey", s.PublishableKey.Trim() }, { "Authorization", "Bearer " + s.PublishableKey.Trim() }, { "Content-Type", "application/json" },
            };
            HttpResult res;
            try
            {
                res = await (transport ?? new UnityWebRequestTransport()).SendAsync("POST",
                    s.ApiUrl.Trim().TrimEnd('/') + "/rest/v1/rpc/publish_app_manifest", headers, GJJson.Write(body));
            }
            catch (Exception e) { return Fail("Could not reach " + s.ApiUrl + ": " + e.Message); }

            object parsed = null;
            try { parsed = string.IsNullOrEmpty(res.Body) ? null : GJJson.Parse(res.Body); } catch (FormatException) { }
            if (res.Status < 200 || res.Status >= 300)
                return Fail(GJJson.Str(parsed, "message") ?? ("Server answered " + res.Status + "."));

            var r = new PublishResult
            {
                Ok = true,
                Changed = GJJson.Obj(parsed) != null && GJJson.Obj(parsed).ContainsKey("changed") && Equals(GJJson.Obj(parsed)["changed"], true),
                ManifestHash = GJJson.Str(parsed, "manifest_hash"),
            };
            int v;
            int.TryParse(GJJson.Str(parsed, "manifest_version"), out v);
            r.ManifestVersion = v;

            // Not an undo step: the server already has this version, so undoing it would make the build lie.
            s.ManifestVersion = r.ManifestVersion;
            s.ManifestHash = r.ManifestHash ?? "";
            EditorUtility.SetDirty(s);
            d.LastPublishedDigest = Digest(manifest);
            EditorUtility.SetDirty(d);
            AssetDatabase.SaveAssets();
            return r;
        }

        /// <summary>Local fingerprint of a manifest, only to notice edits made after the last publish.</summary>
        public static string Digest(Dictionary<string, object> manifest)
        {
            using (var sha = System.Security.Cryptography.SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(GJJson.Write(manifest)))).Replace("-", "").ToLowerInvariant();
        }

        /// <summary>True when the details differ from what was last published from this project.</summary>
        public static bool HasUnpublishedChanges(DanboruGameDetails d)
        {
            return string.IsNullOrEmpty(d.LastPublishedDigest) || d.LastPublishedDigest != Digest(GJManifestBuilder.Build(d, ReadIcon(d)));
        }

        static PublishResult Fail(string why) { return new PublishResult { Ok = false, Error = why }; }

        /// <summary>
        /// For CI: Unity -batchmode -projectPath . -executeMethod Fujimi.Danboru.Editor.GJPublisher.PublishFromCommandLine
        /// with GJ_APP_SECRET set, and without -quit: the request completes on the editor loop, then this exits
        /// with 0 on success or 1 on failure.
        /// </summary>
        public static void PublishFromCommandLine()
        {
            var task = Publish(FindSettings(), FindDetails(), Environment.GetEnvironmentVariable("GJ_APP_SECRET"));
            EditorApplication.CallbackFunction tick = null;
            tick = () =>
            {
                if (!task.IsCompleted) return;
                EditorApplication.update -= tick;
                var r = task.IsFaulted ? Fail(task.Exception.GetBaseException().Message) : task.Result;
                if (r.Ok) Debug.Log("Danboru: published game details, version " + r.ManifestVersion + (r.Changed ? "" : " (no change)") + ", hash " + r.ManifestHash);
                else Debug.LogError("Danboru: publish failed: " + r.Error);
                EditorApplication.Exit(r.Ok ? 0 : 1);
            };
            EditorApplication.update += tick;
        }
    }
}
