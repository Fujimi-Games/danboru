/* The capture tool behind `danboru capture`. Node only.
 * It opens the game in the Chrome, Edge or Chromium already on this computer (nothing is downloaded), with an empty temporary profile,
 * and drives it over a private pipe. For each variant it sets the window size, lets a scrolling screen grow to its full height, takes the
 * picture and reads the rectangle of every tagged section and spot. It writes files only; nothing is sent anywhere.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pictureInfo } from "./captures.js";

export const SCREEN_KEY = /^[a-z][a-z0-9_.]{0,254}$/, PART_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_WIDTH = 4096, MAX_HEIGHT = 16384, MAX_BYTES = 4194304;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findBrowser(env = process.env, platform = process.platform) {
  const inFolders = (folders, names) => folders.filter(Boolean).flatMap((f) => names.map((n) => join(f, n)));
  const list = platform === "darwin" ? inFolders(["/Applications", join(env.HOME || "", "Applications")], ["Google Chrome.app/Contents/MacOS/Google Chrome", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Chromium.app/Contents/MacOS/Chromium"])
    : platform === "win32" ? inFolders([env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA], ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe"])
      : inFolders((env.PATH || "").split(":"), ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]);
  return list.find((p) => existsSync(p)) || null;
}

/* the browser's DevTools protocol over its pipe: JSON messages, each ended by a zero byte */
function connect(child) {
  let seq = 0, rest = [], closed = null;
  const waiting = new Map(), handlers = [];
  const end = (why) => { closed = closed || new Error(why); waiting.forEach((w) => w.reject(closed)); waiting.clear(); };
  child.stdio[4].on("data", (chunk) => {
    let from = 0;
    for (let i = chunk.indexOf(0); i >= 0; i = chunk.indexOf(0, from)) {
      rest.push(chunk.subarray(from, i)); from = i + 1;
      const m = JSON.parse(Buffer.concat(rest).toString("utf8")); rest = [];
      if (m.id !== undefined) { const w = waiting.get(m.id); waiting.delete(m.id); if (w) { if (m.error) w.reject(new Error(w.method + ": " + m.error.message)); else w.resolve(m.result); } }
      else handlers.forEach((h) => h(m));
    }
    if (from < chunk.length) rest.push(chunk.subarray(from));
  });
  child.stdio[3].on("error", () => end("the browser was closed"));
  child.on("exit", () => end("the browser was closed"));
  child.on("error", (e) => end("the browser did not start: " + e.message));
  return {
    on: (h) => handlers.push(h),
    closed: () => !!closed,
    /* every call has a time limit: a page that never answers (an endless loop) must not hold the tool */
    send: (method, params, sessionId, limit = 60000) => (closed ? Promise.reject(closed) : new Promise((resolve, reject) => {
      const id = ++seq, timer = setTimeout(() => { waiting.delete(id); reject(new Error("the page did not answer in " + Math.ceil(limit / 1000) + " seconds")); }, limit);
      waiting.set(id, { method, resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      child.stdio[3].write(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) }) + "\0");
    })),
  };
}

/* ---- the next two functions run inside the page (sent as text): they use nothing from this file */
function pageSetup() {
  if (globalThis.__danboruCapture || window.top !== window) return;
  const calls = new Map(); let n = 0;
  Object.defineProperty(globalThis, "__danboruCapture", { value: {
    tags: [],
    capture(screen, variant, layer) { return new Promise((resolve) => { const id = ++n; calls.set(id, resolve); globalThis.__danboruCaptureCall(JSON.stringify({ id, screen, variant, layer })); }); },
    answer(id, result) { const f = calls.get(id); calls.delete(id); if (f) f(result); },
  } });
}
function pageMeasure(screen) {
  const root = Array.from(document.querySelectorAll("[data-danboru-screen]")).find((e) => e.getAttribute("data-danboru-screen") === screen) || null;
  const page = document.scrollingElement || document.documentElement;
  const visible = (e) => (typeof e.checkVisibility === "function" ? e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) : e.getClientRects().length > 0);
  const near = (e, name) => { const x = e.closest("[" + name + "]"); return x ? x.getAttribute(name) : undefined; };
  const found = [], hidden = [];   /* hidden: { key, layer } */
  const put = (kind, key, r, extra) => { if (r && r.width > 0 && r.height > 0) found.push(Object.assign({ kind, key, x: r.x, y: r.y, width: r.width, height: r.height }, extra)); else hidden.push({ key, layer: extra.layer }); };
  const elements = [];
  document.querySelectorAll("[data-danboru-section],[data-danboru-mark]").forEach((e) => {
    const layer = near(e, "data-danboru-layer"), own = near(e, "data-danboru-screen");
    /* another screen's parts are not this screen's; outside the marked screen only a layer counts (popups are often drawn elsewhere in the page) */
    if ((own && own !== screen) || (root && !root.contains(e) && !layer)) return;
    elements.push(e);
    const r = visible(e) ? e.getBoundingClientRect() : null;
    if (e.hasAttribute("data-danboru-section")) put("section", e.getAttribute("data-danboru-section"), r, {});
    if (e.hasAttribute("data-danboru-mark")) put("mark", e.getAttribute("data-danboru-mark"), r, { layer, section: near(e, "data-danboru-section") });
  });
  globalThis.__danboruCapture.tags.forEach((t) => {
    if (t.screen && t.screen !== screen) return;
    const el = t.area instanceof Element ? t.area : null;
    if (el) elements.push(el);
    let r; try { r = el ? (visible(el) ? el.getBoundingClientRect() : null) : t.area(); } catch (e) { r = null; }
    put(t.kind, t.key, r, t.kind === "mark" ? { layer: t.layer, section: t.section } : {});
  });
  /* how much taller the window must be for the scrolling parts that hold the screen to show everything */
  const scrollers = new Set(), html = getComputedStyle(document.documentElement).overflowY, body = document.body;
  if (html !== "visible" && body !== page && /(auto|scroll)/.test(getComputedStyle(body).overflowY)) scrollers.add(body);   /* otherwise the body's scrolling is the page's */
  (root ? [root] : []).concat(elements).forEach((e) => { for (let p = e; p && p !== document.body && p !== page; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) scrollers.add(p); });
  let more = 0, left = 0, moved = false;
  scrollers.forEach((s) => { if (s.scrollTop) { s.scrollTop = 0; moved = true; } const d = s.scrollHeight - s.clientHeight; more = Math.max(more, d); left += d; });
  if (page.scrollTop) { page.scrollTop = 0; moved = true; }
  const box = root ? root.getBoundingClientRect() : { x: 0, y: 0, width: page.clientWidth, height: Math.max(page.scrollHeight, window.innerHeight) };
  /* the page itself: taller only as far as the screen reaches below the window */
  const below = Math.max(0, Math.ceil(root ? box.y + box.height - window.innerHeight : page.scrollHeight - page.clientHeight));
  return { found, hidden, more: Math.max(more, below), left: left + below, inner: left, moved, box: { x: box.x, y: box.y, width: box.width, height: box.height } };
}
function pageSettle(ms) {
  const wait = (n) => new Promise((r) => setTimeout(r, n));
  const loaded = document.readyState === "complete" ? null : new Promise((r) => window.addEventListener("load", r, { once: true }));
  const images = Array.from(document.images).filter((i) => !i.complete).map((i) => new Promise((r) => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }));   /* never the game's own onload */
  return Promise.race([Promise.all([loaded, document.fonts ? document.fonts.ready : null].concat(images)), wait(5000)]).then(() => wait(ms));
}

/* the rectangles of one measurement in the picture's pixels: cut to the picture, several with one key joined */
export function toRects(found, box, scale, size) {
  const sections = {}, marks = new Map(), warnings = [], corners = new Map();
  found.forEach((f) => {
    if (!(f.kind === "section" ? PART_KEY : SCREEN_KEY).test(f.key) || (f.layer && !PART_KEY.test(f.layer))) { warnings.push("the tag " + JSON.stringify(f.key) + " is left out: a mark's key is the key of a placement or Location, a section's or layer's key is snake_case"); return; }
    const x0 = Math.max(0, Math.round((f.x - box.x) * scale)), y0 = Math.max(0, Math.round((f.y - box.y) * scale));
    const x1 = Math.min(size.width, Math.round((f.x + f.width - box.x) * scale)), y1 = Math.min(size.height, Math.round((f.y + f.height - box.y) * scale));
    if (x1 <= x0 || y1 <= y0) { warnings.push("'" + f.key + "' is outside the picture and is left out"); return; }
    const id = f.kind + " " + f.key, was = corners.get(id);
    if (was) warnings.push("'" + f.key + "' is tagged more than once; one rectangle around all of them is used");
    const c = was ? [Math.min(was[0], x0), Math.min(was[1], y0), Math.max(was[2], x1), Math.max(was[3], y1)] : [x0, y0, x1, y1];
    corners.set(id, c);
    const rect = [c[0], c[1], c[2] - c[0], c[3] - c[1]];
    if (f.kind === "section") sections[f.key] = rect;
    else marks.set(f.key, { target: f.key, ...(f.section ? { section: f.section } : {}), ...(f.layer ? { layer: f.layer } : {}), rect });
  });
  marks.forEach((m) => { if (m.section && !Object.hasOwn(sections, m.section)) { warnings.push("'" + m.target + "': its section '" + m.section + "' is not on the picture, so it is left out"); delete m.section; } });
  return { sections, marks: Array.from(marks.values()), warnings };
}

/**
 * openCapture({ url, variants: [{ key, width, height }], out, scale?, headless?, browser?, settle?, log?, started? })
 * started(close) is called as soon as the browser runs, so a caller that is stopped early can close it and remove its profile.
 * -> { capture(screen, variantKey?, layer?), ready(screen), closed(), close() }. captureScreen() calls made by the page are answered too.
 */
export async function openCapture(o) {
  const path = o.browser || findBrowser();
  if (!path) throw new Error("no Chrome, Edge or Chromium found on this computer: pass --browser <path>");
  const scale = o.scale || 1, settle = o.settle === undefined ? 400 : o.settle, log = o.log || (() => {});
  const profile = mkdtempSync(join(tmpdir(), "danboru-capture-"));
  /* the browser never gets the app secret or the other settings of this tool */
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DANBORU|GJ)_/.test(k)));
  const child = spawn(path, [...(o.headless ? ["--headless=new"] : []), "--remote-debugging-pipe", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars",
    "--window-size=" + Math.min(1600, o.variants[0].width + 40) + "," + Math.min(1000, o.variants[0].height + 120), "about:blank"], { env, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const cdp = connect(child);
  let session;
  const send = (m, p, limit) => cdp.send(m, p, session, limit);
  const evaluate = (fn, ...args) => evaluateIn(undefined, fn, ...args);
  const evaluateIn = async (limit, fn, ...args) => {
    const r = await send("Runtime.evaluate", { expression: "(" + fn.toString() + ")(" + args.map((a) => JSON.stringify(a)).join(",") + ")", returnByValue: true, awaitPromise: true }, limit);
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  };
  let closing = null;
  const close = () => (closing = closing || shut());
  async function shut() {
    if (!cdp.closed()) { const gone = new Promise((r) => child.once("exit", r)); cdp.send("Browser.close").catch(() => {}); await Promise.race([gone, sleep(3000)]); if (child.exitCode === null) { child.kill("SIGKILL"); await Promise.race([gone, sleep(2000)]); } }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((e) => log("the temporary browser profile " + profile + " could not be removed: " + e.message));
  }

  if (o.started) o.started(close);

  /* the part of the page the picture shows, in whole CSS pixels: what is left of or above the window cannot be photographed */
  function clipOf(box, name) {
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const clip = { x, y, width: Math.ceil(box.x + box.width - x), height: Math.ceil(box.y + box.height - y), scale: 1 };
    if (clip.width < 1 || clip.height < 1) throw new Error(name + " is outside the window");
    if (clip.width * scale > MAX_WIDTH || clip.height * scale > MAX_HEIGHT) throw new Error(name + " is " + clip.width * scale + " x " + clip.height * scale + " pixels; a picture is up to " + MAX_WIDTH + " x " + MAX_HEIGHT + (scale > 1 ? ": use a smaller --scale" : ""));
    return clip;
  }
  async function shoot(clip) {
    for (const f of [{ format: "png" }, { format: "webp", quality: 90 }, { format: "webp", quality: 75 }, { format: "webp", quality: 50 }]) {
      const bytes = Buffer.from((await send("Page.captureScreenshot", { ...f, clip, captureBeyondViewport: true })).data, "base64");
      if (bytes.length <= MAX_BYTES) return { bytes, info: pictureInfo(bytes) };
    }
    throw new Error("the picture is larger than 4 MB even as WebP: use a smaller --scale");
  }
  async function one(screen, v, layer) {
    const base = join(o.out, screen + "." + v.key), file = base + ".json";
    let height = v.height, m;
    const size = () => send("Emulation.setDeviceMetricsOverride", { width: v.width, height, deviceScaleFactor: scale, mobile: false });
    await size(); await evaluate(pageSettle, settle);
    const measure = async () => { do { m = await evaluate(pageMeasure, screen); if (m.moved) await evaluate(pageSettle, settle); } while (m.moved && ++moves < 5); };
    let moves = 0;
    await measure();
    for (let n = 0; m.more > 0 && n < 6; n++) {   /* a taller window can lay the page out again, so measure again until nothing scrolls */
      const was = height, left = m.left;
      height += m.more;
      if (height * scale > MAX_HEIGHT) throw new Error(screen + " (" + v.key + ") is taller than " + MAX_HEIGHT + " pixels" + (scale > 1 ? ": use a smaller --scale" : ""));
      await size(); await evaluate(pageSettle, settle); await measure();
      if (m.left >= left) { height = was; await size(); await evaluate(pageSettle, settle); await measure(); break; }   /* it did not help (a part with a fixed height): as it was */
    }
    const warnings = [];
    if (m.inner > 0) warnings.push("a part of the screen with a fixed height still scrolls, so the picture does not show all of it");
    if (!m.found.length) throw new Error("nothing on this page is tagged for the screen " + screen + " (data-danboru-section, data-danboru-mark, or tagMark)");
    m.hidden.forEach((h) => { if (!layer || h.layer === layer) warnings.push("'" + h.key + "' is tagged but not on screen, so it is left out"); });
    const clip = clipOf(m.box, screen + " (" + v.key + ")");
    if (clip.x > m.box.x + 1 || clip.y > m.box.y + 1) warnings.push("the screen starts outside the window; the part that is cut off is not in the picture");
    if (layer) {   /* the picture stays; the layer's spots are added to the capture that is there */
      let was; try { was = JSON.parse(await readFile(file, "utf8")); } catch (e) { throw new Error("capture " + screen + " (" + v.key + ") first, then its layer " + layer); }
      if (Math.abs(clip.width * scale - was.width) > scale) throw new Error("the capture that is there is " + was.width + " pixels wide and this one would be " + clip.width * scale + ": use the same --scale and --variant, or capture the screen again");
      if (Math.abs(clip.height * scale - was.height) > scale) warnings.push("the screen's height has changed since its picture was taken: check where the marks of " + layer + " are, or capture the screen again");
      const r = toRects(m.found.filter((f) => f.kind === "mark" && f.layer === layer), clip, scale, was);
      if (!r.marks.length) throw new Error("nothing on screen is tagged with the layer " + layer);
      const marks = was.marks.filter((x) => !r.marks.some((y) => y.target === x.target)).concat(r.marks);
      await writeFile(file, text({ ...was, marks }));
      return { files: [file], warnings: warnings.concat(r.warnings) };
    }
    const { bytes, info } = await shoot(clip);
    if (!info) throw new Error("the browser returned no readable picture");
    const r = toRects(m.found, clip, scale, info);
    const picture = screen + "." + v.key + "." + info.type;
    await mkdir(o.out, { recursive: true });
    let before = null; try { before = JSON.parse(await readFile(file, "utf8")); } catch (e) { /* the first capture of this variant, or not a capture */ }
    const lost = new Set((before && Array.isArray(before.marks) ? before.marks : []).filter((x) => x && x.layer && !r.marks.some((y) => y.target === x.target)).map((x) => String(x.layer)));
    if (lost.size) warnings.push("the marks of these layers were in the previous capture and are gone; add them again: " + Array.from(lost).join(", "));
    for (const t of ["png", "webp", "jpg"]) if (t !== info.type) await rm(base + "." + t, { force: true });   /* the previous picture of this same capture */
    await writeFile(join(o.out, picture), bytes);
    await writeFile(file, text({ danboru_capture: 1, screen, variant: v.key, width: info.width, height: info.height, picture, sections: r.sections, marks: r.marks }));
    return { files: [file, join(o.out, picture)], warnings: warnings.concat(r.warnings) };
  }
  /* one rectangle or mark per line, so a change reads well in a diff */
  const text = (c) => JSON.stringify(c, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+),\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, "[$1, $2, $3, $4]") + "\n";

  let queue = Promise.resolve();
  function capture(screen, variant, layer) {
    const run = async () => {
      if (typeof screen !== "string" || !SCREEN_KEY.test(screen)) throw new Error("a screen key is lower snake_case or dotted");
      if (layer !== undefined && layer !== null && (typeof layer !== "string" || !PART_KEY.test(layer))) throw new Error("a layer key is snake_case");
      const list = variant === undefined || variant === null ? o.variants : o.variants.filter((v) => v.key === variant);
      if (!list.length) throw new Error("no variant '" + variant + "': start the tool with --variant " + variant + "=<width>x<height>");
      const files = [], warnings = [];
      try { for (const v of list) { const r = await one(screen, v, layer); files.push(...r.files); r.warnings.forEach((w) => warnings.push(v.key + ": " + w)); } }
      finally { if (!o.headless && !cdp.closed()) await send("Emulation.clearDeviceMetricsOverride").catch(() => {}); }   /* the window is usable again between captures */
      return { ok: true, files, warnings };
    };
    const p = queue.then(run); queue = p.catch(() => {}); return p;   /* one at a time: they share the window */
  }

  try {
    const { targetInfos } = await cdp.send("Target.getTargets");
    const page = targetInfos.find((t) => t.type === "page") || { targetId: (await cdp.send("Target.createTarget", { url: "about:blank" })).targetId };
    session = (await cdp.send("Target.attachToTarget", { targetId: page.targetId, flatten: true })).sessionId;
    cdp.on((e) => {
      /* nobody is there to answer a dialog in a hidden window, and the page stands still until it is closed */
      if (o.headless && e.method === "Page.javascriptDialogOpening" && e.sessionId === session) {
        log("the page opened a dialog (" + e.params.type + "), which was closed: " + e.params.message);
        send("Page.handleJavaScriptDialog", { accept: e.params.type === "beforeunload" }).catch(() => { /* already gone */ });
        return;
      }
      if (e.method !== "Runtime.bindingCalled" || e.sessionId !== session || e.params.name !== "__danboruCaptureCall") return;
      let c; try { c = JSON.parse(e.params.payload); } catch (x) { return; }
      capture(c.screen, c.variant, c.layer).catch((x) => ({ ok: false, error: x.message })).then((r) => {
        log(r.ok ? "captured " + r.files.join(", ") : "not captured: " + r.error); (r.warnings || []).forEach((w) => log("warning: " + w));
        return evaluate((id, res) => globalThis.__danboruCapture.answer(id, res), c.id, r);
      }).catch(() => { /* the page moved on or the window was closed: nobody is waiting for the answer */ });
    });
    await send("Page.enable"); await send("Runtime.enable");
    await send("Runtime.addBinding", { name: "__danboruCaptureCall" });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + pageSetup.toString() + ")()" });
    if (o.headless) await send("Emulation.setDeviceMetricsOverride", { width: o.variants[0].width, height: o.variants[0].height, deviceScaleFactor: scale, mobile: false });
    const nav = await send("Page.navigate", { url: o.url });
    if (nav.errorText) throw new Error("cannot open " + o.url + " (" + nav.errorText + ")");
  } catch (e) { await close(); throw e; }

  return {
    capture, close, closed: () => cdp.closed(),
    /** true once something tagged for this screen is on the page */
ready: async (screen, limit) => { try { return (await evaluateIn(limit, pageMeasure, screen)).found.length > 0; } catch (e) { if (cdp.closed()) throw e; return false; } },   /* false while the page is still loading */
  };
}
