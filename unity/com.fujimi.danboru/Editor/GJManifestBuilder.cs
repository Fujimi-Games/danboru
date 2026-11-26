using System;
using System.Collections.Generic;
using System.IO;

namespace Fujimi.Danboru.Editor
{
    /// <summary>
    /// Turns DanboruGameDetails into the app manifest. The server validates everything; the checks
    /// here only catch what is cheaper to explain locally (icon file, missing name).
    /// </summary>
    public static class GJManifestBuilder
    {
        public const int IconMaxBytes = 262144;

        public static readonly Dictionary<DanboruGameDetails.DataType, string> DataTypes = new Dictionary<DanboruGameDetails.DataType, string>
        {
            { DanboruGameDetails.DataType.Integer, "integer" }, { DanboruGameDetails.DataType.Decimal, "decimal" },
            { DanboruGameDetails.DataType.Boolean, "boolean" }, { DanboruGameDetails.DataType.String, "string" },
            { DanboruGameDetails.DataType.Timestamp, "timestamp" }, { DanboruGameDetails.DataType.Array, "array" },
            { DanboruGameDetails.DataType.Object, "object" },
        };

        static readonly string[] Strategies = { "keep_existing", "keep_guest", "field_rule" };
        static readonly string[] Rules = { null, "max", "min", "sum", "latest" };

        public const int ListingImageMaxBytes = 2097152, ListingVideoMaxBytes = 209715200, ListingMaxScreenshots = 5;

        /// <summary>Builds the manifest. iconBytes is the PNG file as it is on disk, or null. listingHashes maps each listing file's
        /// asset path to its SHA-256 (the publisher uploads the files first); null sends the listing's text only.</summary>
        public static Dictionary<string, object> Build(DanboruGameDetails d, byte[] iconBytes, IDictionary<string, string> listingHashes = null)
        {
            var app = new Dictionary<string, object> { { "display_name", (d.DisplayName ?? "").Trim() } };
            if (!string.IsNullOrWhiteSpace(d.Description)) app["description"] = d.Description.Trim();
            if (iconBytes != null)
                app["icon"] = new Dictionary<string, object> { { "content_type", "image/png" }, { "data_base64", Convert.ToBase64String(iconBytes) } };
            if (!string.IsNullOrWhiteSpace(d.WebsiteUrl)) app["website_url"] = d.WebsiteUrl.Trim();
            if (d.Platforms.Count > 0)
            {
                var list = new List<object>();
                foreach (var p in d.Platforms)
                {
                    var o = new Dictionary<string, object> { { "platform_key", (p.PlatformKey ?? "").Trim() } };
                    if (!string.IsNullOrWhiteSpace(p.StoreIdentifier)) o["store_identifier"] = p.StoreIdentifier.Trim();
                    if (!string.IsNullOrWhiteSpace(p.StoreUrl)) o["store_url"] = p.StoreUrl.Trim();
                    list.Add(o);
                }
                app["platforms"] = list;
            }

            var schema = new List<object>();
            var rules = new Dictionary<string, object>();
            foreach (var f in d.ProfileFields)
            {
                string key = (f.Key ?? "").Trim();
                var o = new Dictionary<string, object> { { "key", key }, { "display_name", (f.DisplayName ?? "").Trim() }, { "data_type", DataTypes[f.Type] } };
                if (!string.IsNullOrWhiteSpace(f.Unit)) o["unit"] = f.Unit.Trim();
                var c = new Dictionary<string, object>();
                bool numeric = f.Type == DanboruGameDetails.DataType.Integer || f.Type == DanboruGameDetails.DataType.Decimal;
                bool text = f.Type == DanboruGameDetails.DataType.String || f.Type == DanboruGameDetails.DataType.Timestamp;
                if (numeric && f.HasMin) c["min"] = Number(f.Min);
                if (numeric && f.HasMax) c["max"] = Number(f.Max);
                if (text && f.MaxLength > 0) c["max_length"] = (long)f.MaxLength;
                if (c.Count > 0) o["constraints"] = c;
                schema.Add(o);
                if (d.Merge == DanboruGameDetails.MergeStrategy.FieldRule && f.Merge != DanboruGameDetails.MergeRule.None)
                    rules[key] = Rules[(int)f.Merge];
            }
            var profile = new Dictionary<string, object> { { "schema", schema }, { "merge_strategy", Strategies[(int)d.Merge] } };
            if (rules.Count > 0) profile["merge_rules"] = rules;

            var listing = Listing(d, listingHashes);
            if (listing.Count > 0) app["listing"] = listing;

            return new Dictionary<string, object> { { "app", app }, { "profile", profile } };
        }

        /// <summary>The store-page block (Game Listing). Text fields always; files only when their hashes are known.</summary>
        static Dictionary<string, object> Listing(DanboruGameDetails d, IDictionary<string, string> hashes)
        {
            var l = new Dictionary<string, object>();
            void Text(string key, string v) { if (!string.IsNullOrWhiteSpace(v)) l[key] = v.Trim(); }
            Text("pitch", d.Pitch); Text("status", d.Status); Text("description", d.StoreDescription);
            var features = new List<object>(); foreach (var f in d.Features) if (!string.IsNullOrWhiteSpace(f)) features.Add(f.Trim());
            if (features.Count > 0) l["features"] = features;
            var tags = new List<object>(); foreach (var t in d.Tags) if (!string.IsNullOrWhiteSpace(t)) tags.Add(t.Trim());
            if (tags.Count > 0) l["tags"] = tags;
            var platforms = new List<object>(); foreach (var p in d.Platforms) if (!string.IsNullOrWhiteSpace(p.PlatformKey)) platforms.Add(p.PlatformKey.Trim());
            if (platforms.Count > 0) l["platforms"] = platforms;
            var links = new Dictionary<string, object>();
            if (!string.IsNullOrWhiteSpace(d.SteamUrl)) links["steam"] = d.SteamUrl.Trim();
            if (!string.IsNullOrWhiteSpace(d.ItchUrl)) links["itch"] = d.ItchUrl.Trim();
            if (!string.IsNullOrWhiteSpace(d.EpicUrl)) links["epic"] = d.EpicUrl.Trim();
            if (!string.IsNullOrWhiteSpace(d.WebsiteUrl)) links["website"] = d.WebsiteUrl.Trim();
            if (links.Count > 0) l["links"] = links;
            if (!string.IsNullOrWhiteSpace(d.YouTubeUrl)) l["video"] = new Dictionary<string, object> { { "kind", "youtube" }, { "url", d.YouTubeUrl.Trim() } };
            if (hashes != null)
            {
                string Hash(UnityEngine.Object o) { var p = o == null ? null : UnityEditor.AssetDatabase.GetAssetPath(o); return p != null && hashes.ContainsKey(p) ? hashes[p] : null; }
                var cover = Hash(d.Cover);
                if (cover != null) l["cover"] = new Dictionary<string, object> { { "sha256", cover } };
                var shots = new List<object>(); foreach (var t in d.Screenshots) { var h = Hash(t); if (h != null) shots.Add(new Dictionary<string, object> { { "sha256", h } }); }
                if (shots.Count > 0) l["screenshots"] = shots;
                var video = string.IsNullOrWhiteSpace(d.YouTubeUrl) ? Hash(d.VideoFile) : null;
                if (video != null) l["video"] = new Dictionary<string, object> { { "kind", "file" }, { "sha256", video } };
            }
            return l;
        }

        /// <summary>The listing's files as asset paths: images (cover, then screenshots) and the video, when set.</summary>
        public static List<(string path, bool video)> ListingFiles(DanboruGameDetails d)
        {
            var files = new List<(string, bool)>();
            void Add(UnityEngine.Object o, bool video) { var p = o == null ? null : UnityEditor.AssetDatabase.GetAssetPath(o); if (!string.IsNullOrEmpty(p) && !files.Exists(f => f.Item1 == p)) files.Add((p, video)); }
            Add(d.Cover, false);
            foreach (var t in d.Screenshots) Add(t, false);
            if (string.IsNullOrWhiteSpace(d.YouTubeUrl)) Add(d.VideoFile, true);
            return files;
        }

        /// <summary>Whole numbers are written without a fraction, so 5 stays 5 and not 5.0.</summary>
        static object Number(double v)
        {
            if (Math.Abs(v) < 9e15 && v == Math.Floor(v)) return (long)v;
            return v;
        }

        /// <summary>Problems found locally, in plain words. Empty means ready to send (the server still checks).</summary>
        public static List<string> Check(DanboruGameDetails d, string iconPath, byte[] iconBytes)
        {
            var problems = new List<string>();
            if (string.IsNullOrWhiteSpace(d.DisplayName)) problems.Add("Game name is required.");
            foreach (var f in d.ProfileFields)
            {
                bool numeric = f.Type == DanboruGameDetails.DataType.Integer || f.Type == DanboruGameDetails.DataType.Decimal;
                string name = string.IsNullOrWhiteSpace(f.Key) ? "A profile field" : "Profile field " + f.Key.Trim();
                if ((f.HasMin && !IsFinite(f.Min)) || (f.HasMax && !IsFinite(f.Max))) problems.Add(name + ": min and max must be finite numbers.");
                if (!numeric && (f.HasMin || f.HasMax)) problems.Add(name + ": min and max apply only to Integer and Decimal fields; turn them off.");
                if (f.Merge != DanboruGameDetails.MergeRule.None && d.Merge != DanboruGameDetails.MergeStrategy.FieldRule)
                    problems.Add(name + ": its merge rule is used only when Merge strategy is Field rule.");
                if (!numeric && (f.Merge == DanboruGameDetails.MergeRule.Max || f.Merge == DanboruGameDetails.MergeRule.Min || f.Merge == DanboruGameDetails.MergeRule.Sum))
                    problems.Add(name + ": Max, Min and Sum need an Integer or Decimal field.");
            }
            if (d.Icon != null)
            {
                string why = CheckIcon(iconPath, iconBytes);
                if (why != null) problems.Add(why);
            }
            if (d.Screenshots.Count > ListingMaxScreenshots) problems.Add("Store page: up to " + ListingMaxScreenshots + " screenshots.");
            if (d.Features.Count > 10) problems.Add("Store page: up to 10 features.");
            if (d.Tags.Count > 3) problems.Add("Store page: up to 3 tags.");
            if (d.VideoFile != null && string.IsNullOrWhiteSpace(d.YouTubeUrl) && !UnityEditor.AssetDatabase.GetAssetPath(d.VideoFile).EndsWith(".mp4", StringComparison.OrdinalIgnoreCase))
                problems.Add("Store page: the video file must be an MP4.");
            return problems;
        }

        /// <summary>Null when the file is a square PNG of 128 to 1024 px and at most 256 KB; otherwise the reason.</summary>
        public static string CheckIcon(string path, byte[] bytes)
        {
            if (bytes == null) return "Icon file could not be read.";
            if (!string.Equals(Path.GetExtension(path ?? ""), ".png", StringComparison.OrdinalIgnoreCase) || !IsPng(bytes))
                return "Icon must be a PNG file (" + Path.GetFileName(path) + " is not).";
            if (bytes.Length > IconMaxBytes) return "Icon is " + (bytes.Length / 1024) + " KB; the limit is 256 KB.";
            long w = BigEndian(bytes, 16), h = BigEndian(bytes, 20);
            if (w != h || w < 128 || w > 1024) return "Icon must be square, 128 to 1024 px (it is " + w + " x " + h + ").";
            return null;
        }

        static bool IsFinite(double v) { return !double.IsNaN(v) && !double.IsInfinity(v); }

        static bool IsPng(byte[] b)
        {
            byte[] sig = { 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a };
            if (b.Length < 24) return false;
            for (int i = 0; i < 8; i++) if (b[i] != sig[i]) return false;
            return b[12] == 'I' && b[13] == 'H' && b[14] == 'D' && b[15] == 'R';
        }

        static long BigEndian(byte[] b, int at)
        {
            return ((long)b[at] << 24) | ((long)b[at + 1] << 16) | ((long)b[at + 2] << 8) | b[at + 3];
        }
    }
}
