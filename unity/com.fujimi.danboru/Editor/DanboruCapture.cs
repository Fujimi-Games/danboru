using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;

namespace Fujimi.Danboru.Editor
{
    /// <summary>
    /// Captures the Game view as one variant of a screen: the picture, and where the DanboruCaptureTag objects are. Writes the same files as `danboru capture`,
    /// which the manifest names under screen.captures. Editor only, in Play Mode.
    /// </summary>
    public static class DanboruCapture
    {
        public const string DefaultFolder = "metaru/screens";
        const int MaxWidth = 4096, MaxHeight = 16384, MaxBytes = 4 * 1024 * 1024;
        static readonly Regex ScreenKey = new Regex(@"^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$"), PartKey = new Regex("^[a-z][a-z0-9_]*$");

        public sealed class Result
        {
            public bool Ok; public string Error;
            public List<string> Files = new List<string>(), Warnings = new List<string>();
        }
        /// <summary>One measured part: corners in picture pixels from the top left.</summary>
        public struct Part { public bool Section; public string Key, InSection, Layer; public float X0, Y0, X1, Y1; }

        /// <summary>Captures now (at the end of this frame) and calls done. With a layer, the picture is kept and only that layer's marks are added: open the popup first.</summary>
        public static void Capture(string screen, string variant, string layer = null, string folder = null, Action<Result> done = null)
        {
            done = done ?? Log;
            if (string.IsNullOrEmpty(layer)) layer = null;
            string bad = !ScreenKey.IsMatch(screen ?? "") ? "A screen key is lower snake_case or dotted." : !PartKey.IsMatch(variant ?? "") ? "A variant key is snake_case." : layer != null && !PartKey.IsMatch(layer) ? "A layer key is snake_case."
                : !Application.isPlaying ? "Enter Play Mode and open the screen first." : EditorApplication.isPaused ? "The Editor is paused: a capture needs the next frame. Resume, then capture." : null;
            var tags = bad == null ? Tags(screen) : null;
            if (bad == null && tags.Count == 0) bad = "Nothing in the open scenes has a Danboru Capture Tag for the screen " + screen + ".";
            if (bad != null) { done(new Result { Error = bad }); return; }
            // on an object of its own, so nothing the game does to the tagged objects stops it; and an answer comes even when no frame does
            var go = new GameObject("Danboru capture") { hideFlags = HideFlags.HideAndDontSave };
            host = go.AddComponent<DanboruCaptureTag>();
            bool answered = false; double until = EditorApplication.timeSinceStartup + 10; EditorApplication.CallbackFunction watch = null;
            Action<Result> once = r => { if (answered) return; answered = true; EditorApplication.update -= watch; if (go != null) UnityEngine.Object.DestroyImmediate(go); done(r); };
            watch = () => { if (go == null || EditorApplication.timeSinceStartup > until) once(new Result { Error = "The Game view drew no frame: keep it visible and Play Mode running, then capture again." }); };
            EditorApplication.update += watch;
            host.StartCoroutine(Shoot(screen, variant, layer, folder ?? DefaultFolder, once));
        }
        static DanboruCaptureTag host;
        static void Log(Result r)
        {
            if (!r.Ok) { Debug.LogError("Danboru capture: " + r.Error); return; }
            foreach (var w in r.Warnings) Debug.LogWarning("Danboru capture: " + w);
            Debug.Log("Danboru capture: wrote " + string.Join(", ", r.Files));
        }
        static List<DanboruCaptureTag> Tags(string screen)
        {
#if UNITY_6000_6_OR_NEWER
            var all = UnityEngine.Object.FindObjectsByType<DanboruCaptureTag>();
#elif UNITY_2022_2_OR_NEWER
            var all = UnityEngine.Object.FindObjectsByType<DanboruCaptureTag>(FindObjectsSortMode.None);
#else
            var all = UnityEngine.Object.FindObjectsOfType<DanboruCaptureTag>();
#endif
            return all.Where(t => t != host && t.isActiveAndEnabled && (string.IsNullOrEmpty(t.Screen) || t.Screen == screen)).OrderBy(Path, StringComparer.Ordinal).ToList();
        }
        // the order of the hierarchy, so capturing again writes the same file
        static string Path(DanboruCaptureTag t)
        {
            var s = new List<string>(); for (var p = t.transform; p != null; p = p.parent) s.Add(p.GetSiblingIndex().ToString("D6")); s.Reverse(); return string.Join("/", s);
        }

        static IEnumerator Shoot(string screen, string variant, string layer, string folder, Action<Result> done)
        {
            yield return new WaitForEndOfFrame();
            Texture2D shot = null; var r = new Result();
            try
            {
                shot = ScreenCapture.CaptureScreenshotAsTexture();
                float sx = (float)shot.width / Screen.width, sy = (float)shot.height / Screen.height;
                var parts = new List<Part>();
                foreach (var t in Tags(screen))
                {
                    if (string.IsNullOrEmpty(t.Key)) { r.Warnings.Add("the tag on '" + t.name + "' has no key and is left out"); continue; }
                    var rect = ScreenRectOf(t);
                    if (rect == null) { if (layer == null || t.Layer == layer) r.Warnings.Add("'" + t.Key + "' is tagged but not on screen, so it is left out"); continue; }
                    var up = t.transform.parent != null ? t.transform.parent.GetComponentsInParent<DanboruCaptureTag>() : new DanboruCaptureTag[0];   // nearest first
                    var section = up.FirstOrDefault(p => p.Kind == DanboruCaptureTag.TagKind.Section);
                    parts.Add(new Part { Section = t.Kind == DanboruCaptureTag.TagKind.Section, Key = t.Key, Layer = string.IsNullOrEmpty(t.Layer) ? null : t.Layer, InSection = section != null ? section.Key : null,
                        X0 = rect.Value.xMin * sx, X1 = rect.Value.xMax * sx, Y0 = shot.height - rect.Value.yMax * sy, Y1 = shot.height - rect.Value.yMin * sy });
                }
                Write(shot, parts, screen, variant, layer, folder, r);
            }
            catch (Exception e) { r.Ok = false; r.Error = e.Message; }
            finally { if (shot != null) UnityEngine.Object.Destroy(shot); }
            done(r);
        }

        static Rect? ScreenRectOf(DanboruCaptureTag t)
        {
            if (t.ScreenRect != null) return t.ScreenRect();
            var rt = t.transform as RectTransform;
            var points = new Vector3[rt != null ? 4 : 8]; Camera cam;
            if (rt != null)
            {
                var canvas = t.GetComponentInParent<Canvas>(); if (canvas == null || !canvas.enabled) return null;
                canvas = canvas.rootCanvas; cam = canvas.renderMode == RenderMode.ScreenSpaceOverlay ? null : canvas.worldCamera != null ? canvas.worldCamera : canvas.renderMode == RenderMode.WorldSpace ? Camera.main : null;
                if (cam == null && canvas.renderMode == RenderMode.WorldSpace) return null;
                foreach (var g in t.GetComponentsInParent<CanvasGroup>()) { if (g.alpha <= 0) return null; if (g.ignoreParentGroups) break; }
                rt.GetWorldCorners(points);
            }
            else
            {
                var body = t.GetComponent<Renderer>(); cam = Camera.main; if (body == null || !body.enabled || cam == null) return null;
                var b = body.bounds; for (int i = 0; i < 8; i++) points[i] = b.center + Vector3.Scale(b.extents, new Vector3((i & 1) == 0 ? -1 : 1, (i & 2) == 0 ? -1 : 1, (i & 4) == 0 ? -1 : 1));
            }
            float x0 = float.MaxValue, y0 = float.MaxValue, x1 = float.MinValue, y1 = float.MinValue;
            foreach (var p in points)
            {
                var s = cam != null ? cam.WorldToScreenPoint(p) : p;   // an overlay canvas is already in screen pixels
                if (cam != null && s.z <= 0) return null;              // behind the camera
                x0 = Mathf.Min(x0, s.x); y0 = Mathf.Min(y0, s.y); x1 = Mathf.Max(x1, s.x); y1 = Mathf.Max(y1, s.y);
            }
            return Rect.MinMaxRect(x0, y0, x1, y1);
        }

        /// <summary>Writes the files of one capture. Public for tests.</summary>
        public static void Write(Texture2D shot, IList<Part> parts, string screen, string variant, string layer, string folder, Result r)
        {
            string name = screen + "." + variant, file = System.IO.Path.Combine(folder, name + ".json");
            if (layer != null)
            {
                Dictionary<string, object> was = null;
                try { if (File.Exists(file)) was = GJJson.Obj(GJJson.Parse(File.ReadAllText(file))); } catch (FormatException) { }
                if (was == null || GJJson.Arr(was["marks"]) == null) { r.Error = "Capture " + screen + " (" + variant + ") first, then its layer " + layer + "."; return; }
                int w = Convert.ToInt32(was["width"]), h = Convert.ToInt32(was["height"]);
                if (w != shot.width || h != shot.height) { r.Error = "The Game view is " + shot.width + " x " + shot.height + ", but the capture is " + w + " x " + h + ": set the same size."; return; }
                var add = Rects(parts.Where(p => !p.Section && p.Layer == layer), w, h, null, r.Warnings);
                if (add.Count == 0) { r.Error = "Nothing on screen is tagged with the layer " + layer + "."; return; }
                var sections = GJJson.Obj(was["sections"]);
                foreach (var m in add) Settle(m, sections, r.Warnings);
                var keep = GJJson.Arr(was["marks"]).Select(GJJson.Obj).Where(m => m != null && add.All(a => (string)a["target"] != GJJson.Str(m, "target")));
                was["marks"] = keep.Concat(add).Cast<object>().ToList();
                File.WriteAllText(file, Text(was)); r.Files.Add(file); r.Ok = true; return;
            }
            if (shot.width > MaxWidth || shot.height > MaxHeight) { r.Error = "The Game view is " + shot.width + " x " + shot.height + " pixels; a picture is up to " + MaxWidth + " x " + MaxHeight + "."; return; }
            var sec = new Dictionary<string, object>(); var marks = Rects(parts, shot.width, shot.height, sec, r.Warnings);
            foreach (var m in marks) Settle(m, sec, r.Warnings);
            if (marks.Count == 0 && sec.Count == 0) { r.Error = "Nothing tagged for " + screen + " is on screen."; return; }
            string type = "png"; var bytes = Opaque(shot, true);
            for (int q = 90; bytes.Length > MaxBytes && q >= 50; q -= 20) { type = "jpg"; bytes = Opaque(shot, false, q); }
            if (bytes.Length > MaxBytes) { r.Error = "The picture is larger than 4 MB: use a smaller Game view size."; return; }
            try
            {
                var old = File.Exists(file) ? GJJson.Arr(GJJson.Obj(GJJson.Parse(File.ReadAllText(file)))?["marks"]) : null;
                var lost = (old ?? new List<object>()).Where(m => GJJson.Str(m, "layer") != null && marks.All(n => (string)n["target"] != GJJson.Str(m, "target"))).Select(m => GJJson.Str(m, "layer")).Distinct().ToList();
                if (lost.Count > 0) r.Warnings.Add("the marks of these layers were in the previous capture and are gone; add them again: " + string.Join(", ", lost));
            }
            catch (Exception e) when (e is FormatException || e is KeyNotFoundException) { r.Warnings.Add("the previous " + name + ".json was not a capture file and is replaced"); }
            Directory.CreateDirectory(folder);
            foreach (var t in new[] { "png", "webp", "jpg" }) if (t != type) File.Delete(System.IO.Path.Combine(folder, name + "." + t));   // the previous picture of this same capture
            string picture = System.IO.Path.Combine(folder, name + "." + type);
            File.WriteAllBytes(picture, bytes);
            File.WriteAllText(file, Text(new Dictionary<string, object> { { "danboru_capture", 1L }, { "screen", screen }, { "variant", variant }, { "width", (long)shot.width }, { "height", (long)shot.height },
                { "picture", name + "." + type }, { "sections", sec }, { "marks", marks.Cast<object>().ToList() } }));
            r.Files.Add(file); r.Files.Add(picture); r.Ok = true;
        }
        // the Game view's alpha is not part of what the player sees
        static byte[] Opaque(Texture2D shot, bool png, int quality = 90)
        {
            var t = new Texture2D(shot.width, shot.height, TextureFormat.RGB24, false);
            try { t.SetPixels32(shot.GetPixels32()); return png ? t.EncodeToPNG() : t.EncodeToJPG(quality); } finally { UnityEngine.Object.DestroyImmediate(t); }
        }
        static void Settle(Dictionary<string, object> mark, Dictionary<string, object> sections, List<string> warnings)
        {
            object s; if (!mark.TryGetValue("section", out s) || sections != null && sections.ContainsKey((string)s)) return;
            warnings.Add("'" + mark["target"] + "': its section '" + s + "' is not on the picture, so it is left out"); mark.Remove("section");
        }
        // whole pixels, cut to the picture, several with one key joined; sections go to `sections`, marks are returned
        static List<Dictionary<string, object>> Rects(IEnumerable<Part> parts, int width, int height, Dictionary<string, object> sections, List<string> warnings)
        {
            var marks = new List<Dictionary<string, object>>();
            foreach (var g in parts.GroupBy(p => (p.Section ? "s " : "m ") + p.Key))
            {
                var p = g.First();
                if (g.Count() > 1) warnings.Add("'" + p.Key + "' is tagged more than once; one rectangle around all of them is used");
                long x0 = long.MaxValue, y0 = long.MaxValue, x1 = 0, y1 = 0;
                foreach (var q in g)
                {
                    long a = Math.Max(0, (long)Math.Round(q.X0)), b = Math.Max(0, (long)Math.Round(q.Y0)), c = Math.Min(width, (long)Math.Round(q.X1)), d = Math.Min(height, (long)Math.Round(q.Y1));
                    if (c <= a || d <= b) { warnings.Add("'" + p.Key + "' is outside the picture and is left out"); continue; }
                    x0 = Math.Min(x0, a); y0 = Math.Min(y0, b); x1 = Math.Max(x1, c); y1 = Math.Max(y1, d);
                }
                if (x1 == 0) continue;
                var rect = new List<object> { x0, y0, x1 - x0, y1 - y0 };
                if (p.Section) { if (sections != null) sections[p.Key] = rect; continue; }
                var m = new Dictionary<string, object> { { "target", p.Key } };
                if (p.InSection != null) m["section"] = p.InSection;
                if (p.Layer != null) m["layer"] = p.Layer;
                m["rect"] = rect; marks.Add(m);
            }
            return marks;
        }
        // one part per line, so a change reads well in a diff
        static string Text(Dictionary<string, object> c)
        {
            var b = new StringBuilder("{\n");
            foreach (var k in new[] { "danboru_capture", "screen", "variant", "width", "height", "picture" }) b.Append("  \"" + k + "\": " + GJJson.Write(c[k]) + ",\n");
            var s = GJJson.Obj(c["sections"]) ?? new Dictionary<string, object>();
            b.Append("  \"sections\": {" + string.Join(",", s.Select(x => "\n    " + GJJson.Write(x.Key) + ": " + GJJson.Write(x.Value))) + (s.Count > 0 ? "\n  " : "") + "},\n");
            var m = GJJson.Arr(c["marks"]);
            b.Append("  \"marks\": [" + string.Join(",", m.Select(x => "\n    " + GJJson.Write(x))) + (m.Count > 0 ? "\n  " : "") + "]\n}\n");
            return b.ToString();
        }
    }

    /// <summary>Window > Danboru > Capture Screen.</summary>
    public sealed class DanboruCaptureWindow : EditorWindow
    {
        [SerializeField] string screen = "", variant = "", layer = "", folder = DanboruCapture.DefaultFolder;
        DanboruCapture.Result last;
        [MenuItem("Window/Danboru/Capture Screen")]
        static void Open() { GetWindow<DanboruCaptureWindow>("Capture Screen"); }
        void OnGUI()
        {
            screen = EditorGUILayout.TextField(new GUIContent("Screen key", "The $screen in the manifest"), screen);
            variant = EditorGUILayout.TextField(new GUIContent("Variant key", "The shape of the Game view, one key per size you capture"), variant);
            layer = EditorGUILayout.TextField(new GUIContent("Layer key", "Empty: take the picture. A popup's layer: keep the picture and add its marks"), layer);
            folder = EditorGUILayout.TextField(new GUIContent("Folder", "Relative to the project; the manifest names the .json files in it"), folder);
            using (new EditorGUI.DisabledScope(!EditorApplication.isPlaying))
                if (GUILayout.Button(string.IsNullOrEmpty(layer) ? "Capture" : "Add layer")) DanboruCapture.Capture(screen, variant, layer, folder, r => { last = r; Repaint(); });
            if (!EditorApplication.isPlaying) EditorGUILayout.HelpBox("Enter Play Mode, open the screen and set the Game view to the size of the variant.", MessageType.Info);
            if (last == null) return;
            EditorGUILayout.HelpBox(last.Ok ? "Wrote " + string.Join(", ", last.Files) : last.Error, last.Ok ? MessageType.Info : MessageType.Error);
            foreach (var w in last.Warnings) EditorGUILayout.HelpBox(w, MessageType.Warning);
        }
    }
}
