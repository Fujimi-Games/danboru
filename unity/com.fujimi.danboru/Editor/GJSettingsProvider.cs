using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace Fujimi.Danboru.Editor
{
    /// <summary>Project Settings > Danboru: connection, app secret, game details, publish, setup checks.</summary>
    sealed class GJSettingsProvider : SettingsProvider
    {
        DanboruSettings settings;
        DanboruGameDetails details;
        SerializedObject settingsSo;
        UnityEditor.Editor detailsEditor;
        string secretInput = "";
        bool publishing;
        PublishResult last;
        bool unpublished = true;
        List<string> problems = new List<string>();
        List<SetupCheck> checks = new List<SetupCheck>();
        bool hasSecret;
        double nextDigestCheck;
        Vector2 scroll;

        GJSettingsProvider() : base("Project/Danboru", SettingsScope.Project, new[] { "Danboru", "publish", "app secret", "game details", "icon" }) { }

        [SettingsProvider]
        static SettingsProvider Create() { return new GJSettingsProvider(); }

        public override void OnActivate(string searchContext, UnityEngine.UIElements.VisualElement rootElement) { Load(); }

        public override void OnDeactivate()
        {
            if (detailsEditor != null) Object.DestroyImmediate(detailsEditor);
            detailsEditor = null;
        }

        void Load()
        {
            settings = GJPublisher.FindSettings();
            details = GJPublisher.FindDetails();
            settingsSo = settings == null ? null : new SerializedObject(settings);
            if (detailsEditor != null) Object.DestroyImmediate(detailsEditor);
            detailsEditor = details == null ? null : UnityEditor.Editor.CreateEditor(details);
            nextDigestCheck = 0;
        }

        public override void OnGUI(string searchContext)
        {
            if (settings == null || details == null)
            {
                if (GJPublisher.FindSettings() != null && GJPublisher.FindDetails() != null) { Load(); return; }
                EditorGUILayout.HelpBox("Danboru is not set up in this project. This creates " + GJPublisher.SettingsPath +
                    " (connection, included in builds) and " + GJPublisher.DetailsPath + " (game details, editor only).", MessageType.Info);
                if (GUILayout.Button("Create Danboru settings", GUILayout.Width(220))) { GJPublisher.CreateAssets(); Load(); }
                return;
            }

            // State that decides how many controls are drawn changes only on Layout, so a click or keystroke
            // never adds or removes a control between the layout and repaint passes of one frame.
            if (Event.current.type == EventType.Layout) Refresh();
            scroll = EditorGUILayout.BeginScrollView(scroll);
            Connection();
            Secret();
            Details();
            Publish();
            Checks();
            EditorGUILayout.EndScrollView();
        }

        void Refresh()
        {
            hasSecret = !string.IsNullOrEmpty(GJPublisher.GetSecret(settings.AppKey));
            if (EditorApplication.timeSinceStartup >= nextDigestCheck)
            {
                problems = GJManifestBuilder.Check(details, GJPublisher.IconPath(details), GJPublisher.ReadIcon(details));   // reads files: throttled
                try { unpublished = GJPublisher.HasUnpublishedChanges(details); } catch (System.ArgumentException) { unpublished = true; }
                checks = GJSetupChecks.Run(settings, details, hasSecret, unpublished);
                nextDigestCheck = EditorApplication.timeSinceStartup + 2;
            }
        }

        static void Header(string title)
        {
            EditorGUILayout.Space(12);
            EditorGUILayout.LabelField(title, EditorStyles.boldLabel);
        }

        void Connection()
        {
            Header("Connection");
            settingsSo.Update();
            EditorGUILayout.PropertyField(settingsSo.FindProperty("ApiUrl"), new GUIContent("API URL"));
            EditorGUILayout.PropertyField(settingsSo.FindProperty("PublishableKey"), new GUIContent("Publishable key"));
            EditorGUILayout.PropertyField(settingsSo.FindProperty("AppKey"), new GUIContent("Game ID"));
            var redirect = settingsSo.FindProperty("RedirectUrl");
            EditorGUILayout.PropertyField(redirect, new GUIContent("Sign-in return link"));
            if (string.IsNullOrEmpty(redirect.stringValue))
                EditorGUILayout.LabelField(" ", "Default: " + DanboruSettings.DefaultRedirectUrl(settings.AppKey), EditorStyles.miniLabel);
            settingsSo.ApplyModifiedProperties();
            EditorGUILayout.LabelField(" ", "Included in builds. GJ.Init() reads these values.", EditorStyles.miniLabel);
        }

        void Secret()
        {
            Header("App secret");
            bool has = hasSecret;
            EditorGUILayout.LabelField("Status", string.IsNullOrEmpty(settings.AppKey) ? "Set the game ID first" : has ? "Set on this computer" : "Not set");
            using (new EditorGUI.DisabledScope(string.IsNullOrEmpty(settings.AppKey)))
            using (new EditorGUILayout.HorizontalScope())
            {
                secretInput = EditorGUILayout.PasswordField(has ? "Replace secret" : "Secret", secretInput);
                using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(secretInput)))
                    if (GUILayout.Button("Save", GUILayout.Width(60))) { GJPublisher.SetSecret(settings.AppKey, secretInput); secretInput = ""; GUI.FocusControl(null); nextDigestCheck = 0; }
                using (new EditorGUI.DisabledScope(!has))
                    if (GUILayout.Button("Remove", GUILayout.Width(70))) { GJPublisher.SetSecret(settings.AppKey, ""); nextDigestCheck = 0; }
            }
            EditorGUILayout.LabelField(" ", "Kept in this computer's editor preferences (plain text, outside the project), never in the project or a build. Only needed to publish.", EditorStyles.wordWrappedMiniLabel);
        }

        void Details()
        {
            Header("Game details");
            EditorGUILayout.LabelField(" ", "Sent to Metaru when you publish. Editor only; not included in builds.", EditorStyles.wordWrappedMiniLabel);
            EditorGUI.BeginChangeCheck();
            detailsEditor.OnInspectorGUI();
            if (EditorGUI.EndChangeCheck()) nextDigestCheck = 0;
        }

        async void Publish()
        {
            Header("Publish");
            string state = string.IsNullOrEmpty(settings.ManifestHash) ? "Not published"
                : "Version " + settings.ManifestVersion + (unpublished ? ", with unpublished changes" : ", up to date");
            EditorGUILayout.LabelField("Live version", state);
            foreach (var p in problems) EditorGUILayout.HelpBox(p, MessageType.Warning);

            bool click;
            using (new EditorGUI.DisabledScope(publishing || problems.Count > 0 || !hasSecret))
                click = GUILayout.Button(publishing ? "Publishing…" : "Publish game details", GUILayout.Height(28), GUILayout.Width(220));
            if (!hasSecret) EditorGUILayout.LabelField(" ", "Add the app secret to publish.", EditorStyles.miniLabel);
            if (last != null)
                EditorGUILayout.HelpBox(last.Ok ? (last.Changed ? "Published version " + last.ManifestVersion + "." : "No changes: version " + last.ManifestVersion + " is already live.")
                    : "Not published. " + last.Error, last.Ok ? MessageType.Info : MessageType.Error);

            if (!click) return;
            publishing = true;
            last = null;
            try { last = await GJPublisher.Publish(settings, details, GJPublisher.GetSecret(settings.AppKey)); }
            catch (System.Exception e) { last = new PublishResult { Error = e.Message }; }
            finally { publishing = false; nextDigestCheck = 0; Repaint(); }
        }

        void Checks()
        {
            Header("Setup checks");
            foreach (var c in checks)
            {
                string mark = c.Status == SetupCheck.State.Ok ? "Done" : c.Status == SetupCheck.State.Manual ? "Manual" : "To do";
                var icon = EditorGUIUtility.IconContent(c.Status == SetupCheck.State.Ok ? "TestPassed" : c.Status == SetupCheck.State.Manual ? "console.infoicon.sml" : "console.warnicon.sml");
                using (new EditorGUILayout.HorizontalScope())
                {
                    GUILayout.Label(icon, GUILayout.Width(18), GUILayout.Height(18));
                    EditorGUILayout.LabelField(c.Title, mark, EditorStyles.boldLabel);
                    if (c.Fix != null && GUILayout.Button(c.FixLabel, GUILayout.Width(60))) { c.Fix(); nextDigestCheck = 0; }
                    if (c.CopyText != null && GUILayout.Button("Copy", GUILayout.Width(60))) EditorGUIUtility.systemCopyBuffer = c.CopyText;
                }
                EditorGUILayout.LabelField(" ", c.Detail, EditorStyles.wordWrappedMiniLabel);
            }
        }
    }
}
