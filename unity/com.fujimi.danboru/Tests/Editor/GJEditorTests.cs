using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading.Tasks;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using D = Fujimi.Danboru.Editor.DanboruGameDetails;

namespace Fujimi.Danboru.Editor.Tests
{
    // FIXTURE vocabularies only (two, so nothing works for one game alone). Not real game data.
    public class GJEditorTests
    {
        static D FixtureA()
        {
            var d = ScriptableObject.CreateInstance<D>();
            d.DisplayName = "  Fixture App One ";
            d.Description = "Fixture description.";
            d.WebsiteUrl = "https://example.test";
            d.Platforms.Add(new D.Platform { PlatformKey = "x1", StoreIdentifier = "id.one", StoreUrl = "https://store.example.test/one" });
            d.ProfileFields.Add(new D.ProfileField { Key = "p1", DisplayName = "Field one", Type = D.DataType.Integer, HasMin = true, Min = 0, Merge = D.MergeRule.Max });
            d.ProfileFields.Add(new D.ProfileField { Key = "p2", DisplayName = "Field two", Type = D.DataType.Decimal, HasMax = true, Max = 99.5, Unit = "u" });
            d.Merge = D.MergeStrategy.FieldRule;
            return d;
        }

        static D FixtureB()
        {
            var d = ScriptableObject.CreateInstance<D>();
            d.DisplayName = "Fixture App Two";
            d.ProfileFields.Add(new D.ProfileField { Key = "q1", DisplayName = "Other field", Type = D.DataType.String, MaxLength = 20 });
            return d;
        }

        static byte[] Png(int w, int h)
        {
            var t = new Texture2D(w, h, TextureFormat.RGBA32, false);
            try { return t.EncodeToPNG(); } finally { UnityEngine.Object.DestroyImmediate(t); }
        }

        static Dictionary<string, object> Obj(object o, string k) { return (Dictionary<string, object>)((Dictionary<string, object>)o)[k]; }

        [Test]
        public void BuildsTheContractShapeForFixtureA()
        {
            var m = GJManifestBuilder.Build(FixtureA(), null);
            var app = Obj(m, "app");
            Assert.AreEqual("Fixture App One", app["display_name"], "name is trimmed");
            Assert.AreEqual("https://example.test", app["website_url"]);
            Assert.IsFalse(app.ContainsKey("icon"));
            var platform = (Dictionary<string, object>)((List<object>)app["platforms"])[0];
            Assert.AreEqual("x1", platform["platform_key"]);
            var profile = Obj(m, "profile");
            Assert.AreEqual("field_rule", profile["merge_strategy"]);
            var p1 = (Dictionary<string, object>)((List<object>)profile["schema"])[0];
            Assert.AreEqual("integer", p1["data_type"]);
            Assert.AreEqual(0L, Obj(p1, "constraints")["min"], "whole numbers are written without a fraction");
            Assert.AreEqual(99.5, Obj((Dictionary<string, object>)((List<object>)profile["schema"])[1], "constraints")["max"]);
            var rules = Obj(profile, "merge_rules");
            Assert.AreEqual("max", rules["p1"]);
            Assert.IsFalse(rules.ContainsKey("p2"), "a field with no rule is left out");
        }

        [Test]
        public void FixtureBDropsRulesAndConstraintsThatDoNotApply()
        {
            var b = FixtureB();
            b.ProfileFields[0].HasMin = true; b.ProfileFields[0].Min = 3;   // flagged by Check, dropped by Build
            b.ProfileFields[0].Merge = D.MergeRule.Latest;                  // flagged by Check (strategy is not field rule), dropped by Build
            var m = GJManifestBuilder.Build(b, null);
            var profile = Obj(m, "profile");
            Assert.AreEqual("keep_existing", profile["merge_strategy"]);
            Assert.IsFalse(profile.ContainsKey("merge_rules"), "rules are sent only with the field rule strategy");
            var q1 = (Dictionary<string, object>)((List<object>)profile["schema"])[0];
            var c = Obj(q1, "constraints");
            Assert.AreEqual(20L, c["max_length"]);
            Assert.IsFalse(c.ContainsKey("min"), "min is a number constraint; not sent for a text field");
            Assert.IsFalse(Obj(m, "app").ContainsKey("platforms"));
        }

        [Test]
        public void IconIsSentByteForByte()
        {
            var png = Png(128, 128);
            var icon = Obj(Obj(GJManifestBuilder.Build(FixtureA(), png), "app"), "icon");
            Assert.AreEqual("image/png", icon["content_type"]);
            CollectionAssert.AreEqual(png, Convert.FromBase64String((string)icon["data_base64"]));
        }

        [Test]
        public void IconChecks()
        {
            Assert.IsNull(GJManifestBuilder.CheckIcon("Assets/i.png", Png(128, 128)));
            StringAssert.Contains("square", GJManifestBuilder.CheckIcon("Assets/i.png", Png(128, 256)));
            StringAssert.Contains("square", GJManifestBuilder.CheckIcon("Assets/i.png", Png(64, 64)));
            StringAssert.Contains("PNG", GJManifestBuilder.CheckIcon("Assets/i.jpg", Png(128, 128)));
            StringAssert.Contains("PNG", GJManifestBuilder.CheckIcon("Assets/i.png", new byte[40]));
            var big = new byte[GJManifestBuilder.IconMaxBytes + 1];
            Array.Copy(Png(128, 128), big, 24);
            StringAssert.Contains("256 KB", GJManifestBuilder.CheckIcon("Assets/i.png", big));
            Assert.Contains("Game name is required.", GJManifestBuilder.Check(ScriptableObject.CreateInstance<D>(), null, null));
        }

        [Test]
        public void SettingsThatWouldBeDroppedSilentlyAreFlagged()
        {
            var d = FixtureB();
            d.ProfileFields[0].Merge = D.MergeRule.Sum;
            d.ProfileFields[0].HasMin = true;
            var problems = string.Join("\n", GJManifestBuilder.Check(d, null, null));
            StringAssert.Contains("min and max apply only", problems);
            StringAssert.Contains("used only when Merge strategy is Field rule", problems);
            StringAssert.Contains("need an Integer or Decimal", problems);
            var a = FixtureA();
            a.ProfileFields[0].Min = double.PositiveInfinity;
            StringAssert.Contains("finite", string.Join("\n", GJManifestBuilder.Check(a, null, null)));
            Assert.IsEmpty(GJManifestBuilder.Check(FixtureA(), null, null));
        }

        [Test]
        public void RuntimeConfigIsTrimmed()
        {
            var s = ScriptableObject.CreateInstance<DanboruSettings>();
            s.ApiUrl = " http://h \n"; s.PublishableKey = "pk "; s.AppKey = " app_ab2cd3ef\n";
            var c = s.ToConfig();
            Assert.AreEqual("http://h", c.ApiUrl);
            Assert.AreEqual("app_ab2cd3ef", c.AppKey);
            Assert.AreEqual("gj-app-ab2cd3ef://auth", c.RedirectUrl);
        }

        [Test]
        public void ReturnLinkIsOneSchemePerGame()
        {
            Assert.AreEqual("gj-app-ab2cd3ef://auth", DanboruSettings.DefaultRedirectUrl("app_ab2cd3ef"));
            Assert.AreEqual("gj-app-ab2cd3ef", GJSetupChecks.Scheme("gj-app-ab2cd3ef://auth"));
            StringAssert.Contains("android:scheme=\"gj-app-ab2cd3ef\"", GJSetupChecks.AndroidSnippet("gj-app-ab2cd3ef"));
        }

        sealed class FakeTransport : IHttpTransport
        {
            public string Url, Body; public IDictionary<string, string> Headers;
            readonly HttpResult reply;
            public FakeTransport(int status, string body) { reply = new HttpResult(status, body); }
            public Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
            {
                Url = url; Headers = headers; Body = body; return Task.FromResult(reply);
            }
        }

        static DanboruSettings Settings()
        {
            var s = ScriptableObject.CreateInstance<DanboruSettings>();
            s.ApiUrl = "http://127.0.0.1:1/"; s.PublishableKey = "pk"; s.AppKey = "app_ab2cd3ef";
            return s;
        }

        [Test]
        public void PublishSendsTheSecretAndStoresTheServerVersion()
        {
            var s = Settings(); var d = FixtureA();
            var t = new FakeTransport(200, "{\"app_key\":\"app_ab2cd3ef\",\"manifest_version\":4,\"manifest_hash\":\"h4\",\"changed\":true}");
            var r = GJPublisher.Publish(s, d, " gjsk_secret ", t).GetAwaiter().GetResult();
            Assert.IsTrue(r.Ok, r.Error);
            Assert.IsTrue(r.Changed);
            Assert.AreEqual("http://127.0.0.1:1/rest/v1/rpc/publish_app_manifest", t.Url);
            Assert.AreEqual("pk", t.Headers["apikey"]);
            var body = (Dictionary<string, object>)GJJson.Parse(t.Body);
            Assert.AreEqual("gjsk_secret", body["p_secret"], "secret is trimmed");
            Assert.AreEqual(4, s.ManifestVersion);
            Assert.AreEqual("h4", s.ManifestHash);
            Assert.IsFalse(GJPublisher.HasUnpublishedChanges(d));
            d.DisplayName = "Changed";
            Assert.IsTrue(GJPublisher.HasUnpublishedChanges(d));
        }

        [Test]
        public void PublishShowsTheServerErrorAndChangesNothing()
        {
            var s = Settings();
            var t = new FakeTransport(400, "{\"code\":\"22023\",\"message\":\"manifest.app.icon: must be square\"}");
            var r = GJPublisher.Publish(s, FixtureA(), "gjsk_x", t).GetAwaiter().GetResult();
            Assert.IsFalse(r.Ok);
            Assert.AreEqual("manifest.app.icon: must be square", r.Error);
            Assert.AreEqual(0, s.ManifestVersion);
            Assert.IsTrue(GJPublisher.Publish(s, FixtureA(), " ", t).GetAwaiter().GetResult().Error.Contains("secret"));
        }

        static DanboruCapture.Part Part(bool section, string key, float x0, float y0, float x1, float y1, string inSection = null, string layer = null)
        { return new DanboruCapture.Part { Section = section, Key = key, X0 = x0, Y0 = y0, X1 = x1, Y1 = y1, InSection = inSection, Layer = layer }; }

        [TestCase("scr.front", "tall", "part_a", "spot_a", "spot_b", "over")]
        [TestCase("view_one", "v1", "q", "zeta.wall", "xylo", "top")]
        public void CaptureWritesTheFilesTheManifestReads(string screen, string variant, string section, string mark, string popupMark, string layer)
        {
            var folder = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "danboru-capture-" + Guid.NewGuid());
            var shot = new Texture2D(40, 30, TextureFormat.RGBA32, false);
            try
            {
                var parts = new List<DanboruCapture.Part> { Part(true, section, -5, 0, 40, 15.4f), Part(false, mark, 1, 2, 11, 7, section), Part(false, mark, 20, 2, 25, 9, section), Part(false, "gone", 50, 0, 60, 5), Part(false, popupMark, 0, 0, 5, 5, "absent", layer) };
                var early = new DanboruCapture.Result(); DanboruCapture.Write(shot, parts, screen, variant, layer, folder, early);
                Assert.IsFalse(early.Ok); StringAssert.Contains("first, then its layer", early.Error);
                var r = new DanboruCapture.Result(); DanboruCapture.Write(shot, parts.GetRange(0, 4), screen, variant, null, folder, r);
                Assert.IsTrue(r.Ok, r.Error); Assert.AreEqual(2, r.Files.Count); Assert.AreEqual(2, r.Warnings.Count, string.Join("|", r.Warnings));
                var file = System.IO.Path.Combine(folder, screen + "." + variant + ".json");
                var c = GJJson.Obj(GJJson.Parse(System.IO.File.ReadAllText(file)));
                Assert.AreEqual(screen + "." + variant + ".png", c["picture"]); Assert.IsTrue(System.IO.File.Exists(System.IO.Path.Combine(folder, (string)c["picture"])));
                Assert.AreEqual("[1,\"" + screen + "\",\"" + variant + "\",40,30]", GJJson.Write(new List<object> { c["danboru_capture"], c["screen"], c["variant"], c["width"], c["height"] }));
                Assert.AreEqual("{\"" + section + "\":[0,0,40,15]}", GJJson.Write(c["sections"]));
                string first = "{\"target\":\"" + mark + "\",\"section\":\"" + section + "\",\"rect\":[1,2,24,7]}";
                Assert.AreEqual("[" + first + "]", GJJson.Write(c["marks"]));
                for (int i = 0; i < 2; i++) { var l = new DanboruCapture.Result(); DanboruCapture.Write(shot, parts, screen, variant, layer, folder, l); Assert.IsTrue(l.Ok, l.Error); }
                c = GJJson.Obj(GJJson.Parse(System.IO.File.ReadAllText(file)));
                Assert.AreEqual("[" + first + ",{\"target\":\"" + popupMark + "\",\"layer\":\"" + layer + "\",\"rect\":[0,0,5,5]}]", GJJson.Write(c["marks"]), "the layer is added once, and the rest is kept");
            }
            finally { UnityEngine.Object.DestroyImmediate(shot); if (System.IO.Directory.Exists(folder)) System.IO.Directory.Delete(folder, true); }
        }

        [Test]
        public void CaptureRefusesBadKeysAndEditMode()
        {
            foreach (var k in new[] { new[] { "../x", "v", null, "screen key" }, new[] { "s", "a/b", null, "variant key" }, new[] { "s", "v", "..", "layer key" }, new[] { "s", "v", null, "Play Mode" } })
            { DanboruCapture.Result r = null; DanboruCapture.Capture(k[0], k[1], k[2], null, x => r = x); Assert.IsFalse(r.Ok); StringAssert.Contains(k[3], r.Error); }
        }

        // Real boundary: needs the local backend and an app made with backend/tests/create-app.mjs.
        [UnityTest]
        public IEnumerator PublishesToTheLocalBackend()
        {
            string key = Environment.GetEnvironmentVariable("GJ_TEST_APP_KEY"), secret = Environment.GetEnvironmentVariable("GJ_TEST_APP_SECRET");
            if (string.IsNullOrEmpty(key)) Assert.Ignore("GJ_TEST_APP_KEY not set");
            var s = ScriptableObject.CreateInstance<DanboruSettings>();
            s.ApiUrl = Environment.GetEnvironmentVariable("GJ_URL") ?? "http://127.0.0.1:56321";
            s.PublishableKey = Environment.GetEnvironmentVariable("GJ_ANON");
            s.AppKey = key;
            var task = GJPublisher.Publish(s, FixtureB(), secret);
            while (!task.IsCompleted) yield return null;
            Assert.IsTrue(task.Result.Ok, task.Result.Error);
            Assert.Greater(s.ManifestVersion, 0);
            var again = GJPublisher.Publish(s, FixtureB(), secret);
            while (!again.IsCompleted) yield return null;
            Assert.IsTrue(again.Result.Ok && !again.Result.Changed, "same details again is a no-op");
            var wrong = GJPublisher.Publish(s, FixtureB(), "gjsk_wrong");
            while (!wrong.IsCompleted) yield return null;
            Assert.AreEqual("invalid app key or secret", wrong.Result.Error);
        }
    }
}
