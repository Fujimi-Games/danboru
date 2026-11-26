using System;
using System.Collections.Generic;
using UnityEngine;

namespace Fujimi.Danboru.Editor
{
    /// <summary>
    /// The game's own details, published as the app manifest. Editor only: keep this asset
    /// outside any Resources folder so it never ships in a build.
    /// </summary>
    public sealed class DanboruGameDetails : ScriptableObject
    {
        public enum DataType { Integer, Decimal, Boolean, String, Timestamp, Array, Object }
        public enum MergeStrategy { KeepExisting, KeepGuest, FieldRule }
        public enum MergeRule { None, Max, Min, Sum, Latest }

        [Serializable]
        public sealed class Platform
        {
            [Tooltip("The value the SDK sends as $platform. Lowercase letters, digits and _.")]
            public string PlatformKey = "";
            [Tooltip("Store identifier, for example the bundle or package id. Optional.")]
            public string StoreIdentifier = "";
            [Tooltip("Store page, https:// only. Optional.")]
            public string StoreUrl = "";
        }

        [Serializable]
        public sealed class ProfileField
        {
            [Tooltip("Key the game saves with GJ.Profile.Save. Lowercase letters, digits and _. Cannot be removed or retyped once published.")]
            public string Key = "";
            [Tooltip("Label players see on their account page.")]
            public string DisplayName = "";
            public DataType Type = DataType.Integer;
            [Tooltip("Optional unit label.")]
            public string Unit = "";
            public bool HasMin;
            public double Min;
            public bool HasMax;
            public double Max;
            [Tooltip("Text fields only. 0 = no limit.")]
            public int MaxLength;
            [Tooltip("Used when Merge strategy is Field rule. Max, Min and Sum need a number field.")]
            public MergeRule Merge = MergeRule.None;
        }

        [Tooltip("Game name shown to players. 1 to 80 characters.")]
        public string DisplayName = "";
        [TextArea(3, 6), Tooltip("Up to 500 characters.")]
        public string Description = "";
        [Tooltip("Square PNG, 128 to 1024 px, at most 256 KB. Sent as the file is, not re-encoded.")]
        public Texture2D Icon;
        [Tooltip("https:// only. Optional.")]
        public string WebsiteUrl = "";
        public List<Platform> Platforms = new List<Platform>();
        public List<ProfileField> ProfileFields = new List<ProfileField>();
        [Tooltip("What happens to this game's progress when a guest signs in to an account that already has progress.")]
        public MergeStrategy Merge = MergeStrategy.KeepExisting;

        // ---------------------------------------------------------------- store page (Game Listing)
        // One set of details shared by this publish, the game's Shing page and the Fujimi site. Only a publish from the
        // production app changes it; the last change wins, whether made here or on Shing. Empty fields are not sent.
        [Header("Store page (shared with Shing and the Fujimi site)")]
        [Tooltip("One line for cards and headers. Up to 300 characters.")]
        public string Pitch = "";
        [Tooltip("Short status, for example the development stage. Up to 40 characters.")]
        public string Status = "";
        [TextArea(4, 12), Tooltip("Store description. Up to 8000 characters.")]
        public string StoreDescription = "";
        [Tooltip("Short lines, up to 10, each 1 to 160 characters.")]
        public List<string> Features = new List<string>();
        [Tooltip("Up to 3 category keys from the shared list (the Shing categories).")]
        public List<string> Tags = new List<string>();
        [Tooltip("Steam store page, https://store.steampowered.com/... Optional.")]
        public string SteamUrl = "";
        [Tooltip("itch.io page, https://<name>.itch.io/... Optional.")]
        public string ItchUrl = "";
        [Tooltip("Epic Games Store page, https://store.epicgames.com/... Optional.")]
        public string EpicUrl = "";
        [Tooltip("Cover, landscape 16:9. PNG, JPEG or WebP, at most 2 MB and 3840 px. Sent as the file is.")]
        public Texture2D Cover;
        [Tooltip("Up to 5. PNG, JPEG or WebP, at most 2 MB and 3840 px each.")]
        public List<Texture2D> Screenshots = new List<Texture2D>();
        [Tooltip("A YouTube link for the trailer. Optional.")]
        public string YouTubeUrl = "";
        [Tooltip("Or an MP4 file in the project (studios whose plan includes uploaded video). At most 200 MB. Used only when no YouTube link is set.")]
        public UnityEngine.Object VideoFile;

        /// <summary>SHA-256 of the last manifest sent successfully, to show unpublished changes. Not the server's hash.</summary>
        [HideInInspector] public string LastPublishedDigest = "";
    }
}
