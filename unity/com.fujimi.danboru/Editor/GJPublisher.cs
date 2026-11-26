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
    /// EditorPrefs, never in an asset; CI passes it as DANBORU_APP_SECRET.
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

            var headers = new Dictionary<string, string>
            {
                { "apikey", s.PublishableKey.Trim() }, { "Authorization", "Bearer " + s.PublishableKey.Trim() }, { "Content-Type", "application/json" },
            };
            var http = transport ?? new UnityWebRequestTransport();
            string api = s.ApiUrl.Trim().TrimEnd('/');

            // store-page files first (Game Listing): uploaded once, then referenced by SHA-256; only the production app publishes them
            Dictionary<string, string> hashes = null;
            var files = GJManifestBuilder.ListingFiles(d);
            if (files.Count > 0)
            {
                string upErr;
                (hashes, upErr) = await UploadListingFiles(http, api, headers, s.AppKey.Trim(), secret.Trim(), files);
                if (upErr != null) return Fail(upErr);
            }

            Dictionary<string, object> manifest;
            try
            {
                manifest = GJManifestBuilder.Build(d, icon, hashes);
                GJJson.Write(manifest);   // fails here, not as a network error, on a value JSON cannot hold
            }
            catch (ArgumentException e) { return Fail(e.Message); }
            var body = new Dictionary<string, object>
            {
                { "p_app_key", s.AppKey.Trim() }, { "p_secret", secret.Trim() }, { "p_manifest", manifest },
            };
            HttpResult res;
            try
            {
                res = await http.SendAsync("POST", api + "/rest/v1/rpc/publish_app_manifest", headers, GJJson.Write(body));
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
            d.LastPublishedDigest = Digest(GJManifestBuilder.Build(d, icon, ListingHashesNow(d)));
            EditorUtility.SetDirty(d);
            AssetDatabase.SaveAssets();
            return r;
        }

        /// <summary>
        /// Uploads the store page's images (and video) through the listing-media function with the app secret. Returns the
        /// SHA-256 of every file by asset path, or null hashes when this is not the production app (the text is still sent).
        /// </summary>
        static async Task<(Dictionary<string, string> hashes, string error)> UploadListingFiles(IHttpTransport http, string api, Dictionary<string, string> headers,
            string appKey, string secret, List<(string path, bool video)> files)
        {
            async Task<(int status, object body)> Call(string url, Dictionary<string, object> b)
            {
                try { var r = await http.SendAsync("POST", url, headers, GJJson.Write(b)); object o = null; try { o = string.IsNullOrEmpty(r.Body) ? null : GJJson.Parse(r.Body); } catch (FormatException) { } return (r.Status, o); }
                catch (Exception e) { return (0, new Dictionary<string, object> { { "error", "could not reach " + api + ": " + e.Message } }); }
            }
            string Why((int status, object body) r) => GJJson.Str(r.body, "error") ?? GJJson.Str(r.body, "message") ?? ("server answered " + r.status);

            var env = await Call(api + "/rest/v1/rpc/app_environment", new Dictionary<string, object> { { "p_app_key", appKey } });
            if (env.status != 200) return (null, "Store page: " + Why(env));
            if (GJJson.Str(env.body, "environment") != "production") return (null, null);   // other builds send the text only

            var bytes = new Dictionary<string, byte[]>();
            var hashes = new Dictionary<string, string>();
            foreach (var f in files)
            {
                byte[] b;
                try { b = File.ReadAllBytes(FileUtil.GetPhysicalPath(f.path)); }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { return (null, "Store page: cannot read " + f.path + "."); }
                int max = f.video ? GJManifestBuilder.ListingVideoMaxBytes : GJManifestBuilder.ListingImageMaxBytes;
                if (b.Length == 0 || b.Length > max) return (null, "Store page: " + Path.GetFileName(f.path) + " is " + (b.Length / 1024) + " KB; the limit is " + (max / 1048576) + " MB.");
                bytes[f.path] = b;
                using (var sha = System.Security.Cryptography.SHA256.Create())
                    hashes[f.path] = BitConverter.ToString(sha.ComputeHash(b)).Replace("-", "").ToLowerInvariant();
            }
            string fn = api + "/functions/v1/listing-media";
            Dictionary<string, object> Body(string action) => new Dictionary<string, object> { { "action", action }, { "app_key", appKey }, { "secret", secret } };
            var askB = Body("missing"); askB["hashes"] = new List<object>(new HashSet<string>(hashes.Values));
            var ask = await Call(fn, askB);
            if (ask.status != 200) return (null, "Store page files: " + Why(ask));
            var missing = new HashSet<string>();
            if (GJJson.Obj(ask.body) != null && GJJson.Obj(ask.body).TryGetValue("missing", out var m) && m is List<object> ml) foreach (var x in ml) missing.Add(x as string);
            foreach (var f in files)
            {
                string h = hashes[f.path];
                if (!missing.Contains(h)) continue;
                missing.Remove(h);
                if (!f.video)
                {
                    var up = Body("upload"); up["sha256"] = h; up["data"] = Convert.ToBase64String(bytes[f.path]);
                    var r = await Call(fn, up);
                    if (r.status != 200) return (null, "Store page " + Path.GetFileName(f.path) + ": " + Why(r));
                }
                else
                {
                    var st = Body("video_start"); st["sha256"] = h; st["bytes"] = (long)bytes[f.path].Length;
                    var r = await Call(fn, st);
                    if (r.status != 200) return (null, "Store page video: " + Why(r));
                    string path = GJJson.Str(r.body, "upload_path");
                    if (!await PutBytes(path != null ? api + path : GJJson.Str(r.body, "upload_url"), bytes[f.path])) return (null, "Store page video: the upload did not finish.");
                    var dn = Body("video_done"); dn["sha256"] = h; dn["bytes"] = (long)bytes[f.path].Length;
                    var fin = await Call(fn, dn);
                    if (fin.status != 200) return (null, "Store page video: " + Why(fin));
                }
            }
            return (hashes, null);
        }

        /// <summary>Puts a file at a one-time upload address (the video; too large for a JSON body).</summary>
        static Task<bool> PutBytes(string url, byte[] data)
        {
            var tcs = new TaskCompletionSource<bool>();
            if (string.IsNullOrEmpty(url)) { tcs.SetResult(false); return tcs.Task; }
            var req = new UnityEngine.Networking.UnityWebRequest(url, "PUT")
            {
                uploadHandler = new UnityEngine.Networking.UploadHandlerRaw(data),
                downloadHandler = new UnityEngine.Networking.DownloadHandlerBuffer(),
            };
            req.SetRequestHeader("content-type", "video/mp4");
            req.SendWebRequest().completed += _ => { tcs.SetResult(req.result == UnityEngine.Networking.UnityWebRequest.Result.Success); req.Dispose(); };
            return tcs.Task;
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
            return string.IsNullOrEmpty(d.LastPublishedDigest) || d.LastPublishedDigest != Digest(GJManifestBuilder.Build(d, ReadIcon(d), ListingHashesNow(d)));
        }

        /// <summary>The listing files' hashes as they are on disk now (for the unpublished-changes check; nothing is sent).</summary>
        static Dictionary<string, string> ListingHashesNow(DanboruGameDetails d)
        {
            var files = GJManifestBuilder.ListingFiles(d);
            if (files.Count == 0) return null;
            var h = new Dictionary<string, string>();
            foreach (var f in files)
            {
                try
                {
                    // the settings page asks every few seconds: a file is hashed again only when its size or time changed
                    var info = new FileInfo(FileUtil.GetPhysicalPath(f.path));
                    if (HashCache.TryGetValue(f.path, out var c) && c.size == info.Length && c.time == info.LastWriteTimeUtc) { h[f.path] = c.hash; continue; }
                    string hash;
                    using (var sha = System.Security.Cryptography.SHA256.Create()) using (var st = info.OpenRead())
                        hash = BitConverter.ToString(sha.ComputeHash(st)).Replace("-", "").ToLowerInvariant();
                    HashCache[f.path] = (info.Length, info.LastWriteTimeUtc, hash);
                    h[f.path] = hash;
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { }
            }
            return h;
        }

        static readonly Dictionary<string, (long size, DateTime time, string hash)> HashCache = new Dictionary<string, (long, DateTime, string)>();

        /// <summary>The first of the named environment variables that is set: the DANBORU_* name, then its older aliases.</summary>
        internal static string Env(params string[] names)
        {
            foreach (string n in names)
            {
                string v = Environment.GetEnvironmentVariable(n);
                if (!string.IsNullOrEmpty(v)) return v;
            }
            return null;
        }

        static PublishResult Fail(string why) { return new PublishResult { Ok = false, Error = why }; }

        /// <summary>
        /// For CI: Unity -batchmode -projectPath . -executeMethod Fujimi.Danboru.Editor.GJPublisher.PublishFromCommandLine
        /// with DANBORU_APP_SECRET set (GJ_APP_SECRET is read as an alias), and without -quit: the request completes on the
        /// editor loop, then this exits with 0 on success or 1 on failure.
        /// </summary>
        public static void PublishFromCommandLine()
        {
            var task = Publish(FindSettings(), FindDetails(), Env("DANBORU_APP_SECRET", "GJ_APP_SECRET"));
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
