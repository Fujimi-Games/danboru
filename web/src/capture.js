/* Tags for `danboru capture`: which part of the page is a section, and where each placement or Location is.
 * Development builds only: import this file behind your build's development flag. Outside the capture tool every call here does nothing
 * and sends nothing, so a build that still contains it is unharmed.
 *
 * Pages drawn with HTML need no code at all, only attributes:
 *   data-danboru-screen="<screen key>"     the part of the page that is the screen (left out: the whole page)
 *   data-danboru-section="<section key>"   a section
 *   data-danboru-mark="<placement or Location key>"   a spot; its section is the tagged section around it
 *   data-danboru-layer="<layer key>"       on the spot or around it: it opens on top of the screen (a popup)
 * Canvas and WebGL games name rectangles with the functions below.
 */
const tool = () => globalThis.__danboruCapture || null;
function add(kind, key, area, extra) {
  const t = tool();
  if (!t) return () => {};
  const tag = Object.assign({ kind, key, area }, extra);
  t.tags.push(tag);
  return () => { const i = t.tags.indexOf(tag); if (i >= 0) t.tags.splice(i, 1); };
}
/** area: an element, or a function that returns { x, y, width, height } in CSS pixels of the browser window (null while it is not on screen). Returns untag(). */
export function tagSection(key, area, o) { return add("section", key, area, { screen: o && o.screen }); }
export function tagMark(target, area, o) { return add("mark", target, area, { screen: o && o.screen, section: o && o.section, layer: o && o.layer }); }
/** True while the page is open in `danboru capture`. */
export function capturing() { return !!tool(); }
/**
 * captureScreen(screenKey, variantKey?, { layer }?): capture now, in one variant (or every variant the tool was started with).
 * With `layer`, the picture is kept and only the spots of that layer are added: call it once the popup is open.
 */
export function captureScreen(screenKey, variantKey, o) {
  const t = tool();
  if (!t) return Promise.resolve({ ok: false, error: "captureScreen works in a page opened with `danboru capture`" });
  return t.capture(screenKey, variantKey, o && o.layer);
}
