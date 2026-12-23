#if UNITY_5_3_OR_NEWER
using System;
using UnityEngine;

namespace Fujimi.Danboru
{
    /// <summary>
    /// Says what a part of a screen is, for Window > Danboru > Capture Screen: a section, or the spot of a placement or a Location.
    /// Put it on a UI object (its RectTransform is measured) or on an object with a Renderer. It holds data only: in a build it does nothing.
    /// </summary>
    [DisallowMultipleComponent, AddComponentMenu("Danboru/Capture Tag")]
    public sealed class DanboruCaptureTag : MonoBehaviour
    {
        public enum TagKind { Mark, Section }
        [Tooltip("Mark: a spot that shows a placement or a Location. Section: a part of the screen.")]
        public TagKind Kind = TagKind.Mark;
        [Tooltip("Mark: the key of the placement or Location in the manifest. Section: a key you choose, snake_case.")]
        public string Key = "";
        [Tooltip("Optional: the screen this tag belongs to. Empty: whichever screen is captured.")]
        public string Screen = "";
        [Tooltip("Marks only, optional: the key of a layer that opens on top of the screen, for example a popup.")]
        public string Layer = "";
        /// <summary>Set from code for parts drawn another way (UI Toolkit, IMGUI): the rectangle in screen pixels from the bottom left, or null while it is not shown.</summary>
        public Func<Rect?> ScreenRect;
    }
}
#endif
