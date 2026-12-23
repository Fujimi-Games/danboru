/* Screens on disk: the capture files `danboru capture` and the Unity package write, read back into a $screen.
 * Used by the CLI and publishManifest, not by the browser runtime. Pure functions: files are read through the caller's reader.
 *
 * One capture file is one screen in one variant:
 *   { danboru_capture: 1, screen, variant, width, height, picture, sections: { <key>: [x, y, w, h] }, marks: [{ target, section?, layer?, rect }] }
 * `picture` is a file name next to the capture file.
 */
import { clone, checkScreen, SCREEN_SCHEMA } from "./manifest.js";

const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
/* the picture sits in the capture file's folder: no folders, so a capture cannot name a file elsewhere */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|webp)$/;
const folderOf = (path) => { const i = path.lastIndexOf("/"); return i < 0 ? "" : path.slice(0, i + 1); };

/** One $screen from its capture files, in the order given: the first capture that names a section or a layer decides its place in the list. */
export function screenFromCaptures(files, names, screenKey) {
  const problems = [], variants = [], sections = new Map(), marks = new Map(), nm = names || {};
  const label = (kind, key) => (isObj(nm[kind]) && nm[kind][key] !== undefined ? { display_name: nm[kind][key] } : {});
  files.forEach(({ path, data }) => {
    const P = (m) => problems.push(path + ": " + m);
    if (!isObj(data) || data.danboru_capture !== 1) { P("is not a capture file this version reads (danboru_capture: 1)"); return; }
    if (data.screen !== screenKey) { P("is a capture of the screen '" + data.screen + "', not of '" + screenKey + "'"); return; }
    if (typeof data.variant !== "string" || !data.variant) { P("names no variant"); return; }
    if (variants.some((v) => v.key === data.variant)) { P("the variant '" + data.variant + "' is already in another capture of this screen"); return; }
    if (typeof data.picture !== "string" || !FILE_NAME.test(data.picture)) { P("picture is the name of a .png, .jpg or .webp file in the same folder"); return; }
    if (!isObj(data.sections || {}) || !Array.isArray(data.marks || [])) { P("sections is an object and marks is a list"); return; }
    const v = data.variant;
    variants.push({ key: v, ...label("variants", v), width: data.width, height: data.height, picture: folderOf(path) + data.picture });
    Object.keys(data.sections || {}).forEach((k) => {
      if (!sections.has(k)) sections.set(k, { key: k, ...label("sections", k), rects: {} });
      sections.get(k).rects[v] = data.sections[k];
    });
    (data.marks || []).forEach((m) => {
      if (!isObj(m) || typeof m.target !== "string") { P("a mark has no target"); return; }
      const layer = m.layer === undefined ? null : m.layer, section = m.section === undefined ? null : m.section, was = marks.get(m.target);
      if (!was) marks.set(m.target, { layer, section, first: path, rects: { [v]: m.rect } });
      else if (was.layer !== layer || was.section !== section) P("'" + m.target + "' is in another section or layer than in " + was.first);
      else if (was.rects[v]) P("'" + m.target + "' is marked twice");
      else was.rects[v] = m.rect;
    });
  });
  const used = { variants: variants.map((x) => x.key), sections: Array.from(sections.keys()), layers: Array.from(marks.values()).map((m) => m.layer) };
  Object.keys(used).forEach((kind) => Object.keys(nm[kind] || {}).forEach((k) => { if (used[kind].indexOf(k) < 0) problems.push("screen.names." + kind + " names '" + k + "', which is in none of the captures"); }));
  const screen = { variants, sections: Array.from(sections.values()),
    marks: Array.from(marks, ([target, m]) => ({ target, ...(m.section ? { section: m.section } : {}), ...(m.layer ? { layer: { key: m.layer, ...label("layers", m.layer) } } : {}), rects: m.rects })) };
  return { screen, problems };
}

/**
 * expandCaptures(manifest, readText) -> { manifest, problems }: a copy of the manifest with every screen that names capture files written out.
 * readText(path) gives the text of a file, by its path relative to the manifest.
 */
export async function expandCaptures(manifest, readText) {
  const needs = (c) => isObj(c) && c.schema === SCREEN_SCHEMA && isObj(c.screen) && Array.isArray(c.screen.captures);
  if (!isObj(manifest) || !Array.isArray(manifest.configs) || !manifest.configs.some(needs)) return { manifest, problems: [] };
  const m = clone(manifest), problems = [];
  for (const c of m.configs) {
    if (!needs(c)) continue;
    const files = [], P = (x) => problems.push("configs (" + c.key + "): " + x);
    let wrong = 0; checkScreen(c.screen, () => { wrong++; });
    if (wrong) continue;   /* left as it is: validateManifest says what is wrong with it */
    for (const path of c.screen.captures) {
      if (path.indexOf("\\") >= 0) { P("write the capture path with /, not \\: " + path.replace(/\\/g, "/")); continue; }
      let text; try { text = await readText(path); } catch (e) { P("cannot read the capture " + path + " (" + ((e && e.code) || (e && e.message)) + ")"); continue; }
      try { files.push({ path, data: JSON.parse(text) }); } catch (e) { P("the capture " + path + " is not valid JSON"); }
    }
    if (files.length !== c.screen.captures.length) continue;
    const r = screenFromCaptures(files, c.screen.names, c.key);
    r.problems.forEach(P);
    if (!r.problems.length) c.screen = r.screen;
  }
  return { manifest: m, problems };
}

/** The type and size in pixels from a picture's own first bytes; null when it is not a PNG, JPEG or WebP. Reads what the server reads. */
export function pictureInfo(b) {
  const be16 = (i) => (b[i] << 8) | b[i + 1], be32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const le16 = (i) => b[i] | (b[i + 1] << 8), le24 = (i) => le16(i) | (b[i + 2] << 16), str = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (b.length > 24 && b[0] === 0x89 && str(1, 3) === "PNG" && str(12, 4) === "IHDR") return { type: "png", width: be32(16), height: be32(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: "jpg", width: be16(i + 7), height: be16(i + 5) };   /* start of frame */
      i += 2 + be16(i + 2);
    }
    return null;
  }
  if (b.length > 30 && str(0, 4) === "RIFF" && str(8, 4) === "WEBP") {
    const kind = str(12, 4);
    if (kind === "VP8X") return { type: "webp", width: le24(24) + 1, height: le24(27) + 1 };
    if (kind === "VP8L" && b[20] === 0x2f) { const v = (le24(21) | (b[24] << 24)) >>> 0; return { type: "webp", width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 }; }
    if (kind === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: "webp", width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
  }
  return null;
}
