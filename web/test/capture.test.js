/* danboru capture against a real Chrome: the rectangles it writes are checked against the colours in the picture it took. Placeholder words only.
 * Skipped where no Chrome, Edge or Chromium is installed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { findBrowser, openCapture, toRects } from "../src/capture-run.js";
import { expandCaptures, pictureInfo } from "../src/captures.js";
import { validateManifest } from "../src/manifest.js";
import { publishManifest } from "../src/publish.js";
import * as helper from "../src/capture.js";

const skip = !findBrowser() && "no Chrome, Edge or Chromium installed";
const BIN = new URL("../bin/danboru.mjs", import.meta.url).pathname;
const tmp = () => mkdtempSync(join(tmpdir(), "gj-capture-"));

/* the colour of one pixel of an 8-bit RGB or RGBA PNG */
function decode(b) {
  const info = pictureInfo(b), bpp = b[25] === 6 ? 4 : 3, idat = [];
  assert.ok(b[24] === 8 && (b[25] === 6 || b[25] === 2), "an 8-bit RGB(A) picture");
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i); if (b.toString("latin1", i + 4, i + 8) === "IDAT") idat.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const raw = inflateSync(Buffer.concat(idat)), row = info.width * bpp, px = Buffer.alloc(row * info.height);
  for (let y = 0; y < info.height; y++) for (let x = 0; x < row; x++) {
    const f = raw[y * (row + 1)], v = raw[y * (row + 1) + 1 + x], a = x >= bpp ? px[y * row + x - bpp] : 0, u = y ? px[(y - 1) * row + x] : 0, c = x >= bpp && y ? px[(y - 1) * row + x - bpp] : 0;
    const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
    px[y * row + x] = (v + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f]) & 255;
  }
  return { ...info, at: (x, y) => Array.from(px.subarray(y * row + x * bpp, y * row + x * bpp + 3)).join(",") };
}
/* every pixel just inside the rectangle has the colour, every pixel just outside does not */
function assertBox(pic, [x, y, w, h], colour, what) {
  for (const [px, py] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1]]) assert.equal(pic.at(px, py), colour, what + " inside at " + px + "," + py);
  for (const [px, py] of [[x - 1, y], [x, y - 1], [x + w, y], [x, y + h]]) if (px >= 0 && py >= 0 && px < pic.width && py < pic.height) assert.notEqual(pic.at(px, py), colour, what + " outside at " + px + "," + py);
}

/* a screen that scrolls inside a full-window app, with chrome around it, a hidden spot, a canvas spot and a popup drawn outside the screen */
const PAGE = `<!doctype html><meta name=viewport content="width=device-width"><style>
body{margin:0}.app{height:100vh;display:flex;flex-direction:column;background:#fff}.bar{height:40px;background:#222}
.list{flex:1;overflow-y:auto;min-height:0}.sec{margin:10px;padding:10px;background:#ddd}.a{height:120px;background:rgb(10,200,30)}.b{height:900px;margin-top:20px;background:rgb(200,10,30)}
.c{height:300px}canvas{display:block}.pop{position:fixed;left:30px;top:60px;width:100px;height:50px;background:rgb(1,2,250)}
@media(min-width:700px){.a{width:50%}}</style>
<div class=app data-danboru-screen="scr.one"><div class=bar></div><div class=list id=list>
<div class=sec data-danboru-section="part_a"><div class=a data-danboru-mark="spot.a"></div></div>
<div class=sec data-danboru-section="part_b"><div class=b data-danboru-mark="spot_b"></div></div>
<canvas id=cv width=300 height=300 class=c></canvas><div hidden data-danboru-mark="spot_hidden"></div></div></div>
<div data-danboru-screen="scr_two"><i data-danboru-mark="spot_other">x</i></div>
<script type=module>
import { tagMark, capturing, captureScreen } from "/capture.js";
const cv = document.getElementById("cv"), g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0,0,300,300); g.fillStyle = "rgb(250,120,5)"; g.fillRect(20,30,40,50);
tagMark("spot_canvas", () => { const r = cv.getBoundingClientRect(); return { x: r.x + 20, y: r.y + 30, width: 40, height: 50 }; }, { screen: "scr.one" });
document.getElementById("list").scrollTop = 200;
window.openPopup = () => { const d = document.createElement("div"); d.className = "pop"; d.dataset.danboruLayer = "over"; d.dataset.danboruMark = "spot_pop"; document.body.append(d); };
if (new URLSearchParams(location.search).has("self")) window.result = captureScreen("scr.one", "narrow").then(() => { openPopup(); return captureScreen("scr.one", "narrow", { layer: "over" }); })
  .then(() => captureScreen("../evil", "narrow")).then((r) => fetch("/done", { method: "POST", body: JSON.stringify({ r, capturing: capturing() }) }));
</script>`;
/* no marked screen: the page itself scrolls, one spot far down, one fixed to the bottom of the window, and the page is always a bit taller than the window */
const SCROLLING_PAGE = `<!doctype html><style>body{margin:0;background:#fff}.d{margin-top:1500px;height:60px;width:200px;background:rgb(9,90,190)}.f{position:fixed;right:0;bottom:0;width:50px;height:40px;background:rgb(120,0,120)}.v{height:100vh}</style>
<div class=v></div><div class=d data-danboru-mark="spot_deep"></div><div class=f data-danboru-mark="spot_fixed"></div><script>scrollTo(0, 700)</script>`;
const FIXED_PART = `<!doctype html><body style="margin:0;background:#fff"><div data-danboru-screen="scr"><div style="height:200px;overflow:auto"><div style="height:900px"><div data-danboru-mark="spot_a" style="height:30px;background:rgb(3,130,60)"></div></div></div></div>`;
/* starts left of the window, opens a dialog, uses its own onload, has a bad key and a popup with a hidden mark */
const ODD = `<!doctype html><body style="margin:0;background:#fff"><div data-danboru-screen="scr" style="margin-left:-20px;width:300px;height:200px;background:#eee">
<div data-danboru-mark="spot_a" style="margin-left:60px;width:50px;height:40px;background:rgb(3,130,60)"></div><i data-danboru-mark="Bad \u001b[31mKey">x</i><img id=im></div>
<div data-danboru-layer="over" style="position:fixed;left:100px;top:100px"><div data-danboru-mark="spot_pop" style="width:30px;height:20px;background:rgb(1,2,250)"></div><div hidden data-danboru-mark="spot_gone"></div></div>
<script>const im = document.getElementById("im"); im.onload = () => { const d = document.createElement("div"); d.dataset.danboruMark = "spot_late"; d.style.cssText = "margin-left:60px;width:9px;height:9px"; im.after(d); };
im.src = "/slow.svg"; setTimeout(() => alert("hello"), 100)</script>`;
async function serve() {
  let done; const finished = new Promise((r) => { done = r; });
  const s = http.createServer((q, a) => {
    if (q.url === "/capture.js") { a.setHeader("content-type", "text/javascript"); a.end(readFileSync(new URL("../src/capture.js", import.meta.url))); return; }
    if (q.url === "/slow.svg") { a.setHeader("content-type", "image/svg+xml"); setTimeout(() => a.end('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>'), 900); return; }
    if (q.url === "/done") { let t = ""; q.on("data", (d) => { t += d; }); q.on("end", () => { a.end(); done(JSON.parse(t)); }); return; }
    a.setHeader("content-type", "text/html"); a.end(q.url === "/plain" ? "<p>nothing tagged" : q.url === "/page" ? SCROLLING_PAGE : q.url === "/fixed" ? FIXED_PART : q.url === "/odd" ? ODD : q.url === "/loop" ? "<div data-danboru-mark=a>x</div><script>onload = () => setTimeout(() => { for (;;); }, 50)</script>" : q.url === "/late" ? "<p>nothing tagged</p>" : PAGE);
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { url: "http://127.0.0.1:" + s.address().port, finished, close: () => { s.closeAllConnections(); s.close(); } };
}
const run = (args, cwd) => new Promise((resolve) => {
  const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { ...process.env, DANBORU_APP_SECRET: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = ""; p.stdout.on("data", (d) => { stdout += d; }); p.stderr.on("data", (d) => { stderr += d; });
  p.on("close", (code) => resolve({ code, stdout, stderr }));
});
const CONFIGS = (captures) => [
  { key: "lay", behaviour: "b", data_type: "json", schema: "$layout", layout: { params: [{ key: "t", type: "text" }] } },
  ...["spot.a", "spot_b", "spot_canvas", "spot_pop"].map((key) => ({ key, behaviour: "b", data_type: "json", schema: "$placement", placement: { shop: "sh", layouts: ["lay"], max_offers: 1, display: "single" } })),
  { key: "sh", behaviour: "b", data_type: "json", schema: "$shop", shop: { screens: ["scr.one"] } },
  { key: "scr.one", behaviour: "b", data_type: "json", schema: "$screen", screen: { captures, names: { variants: { narrow: "Narrow" }, sections: { part_a: "Part A" } } } },
];

test("in a real browser", { skip, concurrency: 7 }, async (t) => { await Promise.all([
t.test("a page that scrolls itself, and a part with a fixed height", async () => {
  const s = await serve(), dir = tmp();
  const shot = async (path, screen, out) => { const r = await run(["capture", s.url + path, "--screen", screen, "--variant", "v=400x500", "--auto", "--out", out], dir); assert.equal(r.code, 0, r.stderr); const c = JSON.parse(readFileSync(join(dir, out, screen + ".v.json"), "utf8")); return { r, c, pic: decode(readFileSync(join(dir, out, c.picture))) }; };
  try {
    const [page, fixed] = await Promise.all([shot("/page", "scr", "p"), shot("/fixed", "scr", "f")]);
    const at = Object.fromEntries(page.c.marks.map((m) => [m.target, m.rect]));
    assertBox(page.pic, at.spot_deep, "9,90,190", "spot_deep"); assertBox(page.pic, at.spot_fixed, "120,0,120", "spot_fixed");
    assert.equal(page.r.stderr, "");
    assert.match(fixed.r.stderr, /fixed height still scrolls/); assert.deepEqual([fixed.c.width, fixed.c.height], [400, 200]);
    assertBox(fixed.pic, fixed.c.marks[0].rect, "3,130,60", "spot_a");
  } finally { s.close(); }
}),
t.test("capture --auto: a scrolling screen at full height in two variants; every rectangle is where the picture has it", async () => {
  const s = await serve(), dir = tmp();
  try {
    const r = await run(["capture", s.url, "--screen", "scr.one", "--variant", "narrow=390x600", "--variant", "wide=800x700", "--auto"], dir);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /narrow: 'spot_hidden' is tagged but not on screen/);
    const out = join(dir, "metaru/screens");
    for (const [v, w] of [["narrow", 390], ["wide", 800]]) {
      const c = JSON.parse(readFileSync(join(out, "scr.one." + v + ".json"), "utf8")), pic = decode(readFileSync(join(out, c.picture)));
      assert.deepEqual([c.width, c.height, pic.width, pic.height], [w, pic.height, w, c.height]);
      assert.equal(c.height, 40 + 10 + 140 + 10 + 940 + 10 + 300, "the whole list is in the picture, and nothing more");
      const at = Object.fromEntries(c.marks.map((m) => [m.target, m]));
      assert.deepEqual(Object.keys(at).sort(), ["spot.a", "spot_b", "spot_canvas"], "nothing hidden, and nothing of the other screen");
      assertBox(pic, at["spot.a"].rect, "10,200,30", v + " spot.a"); assertBox(pic, at.spot_b.rect, "200,10,30", v + " spot_b"); assertBox(pic, at.spot_canvas.rect, "250,120,5", v + " spot_canvas");
      assert.equal(at["spot.a"].section, "part_a"); assert.equal(at.spot_canvas.section, undefined);
      assertBox(pic, c.sections.part_a, "221,221,221", v + " part_a");
    }
  } finally { s.close(); }
}),

t.test("captureScreen from the page: with --scale 2, a popup's layer is added and the picture is kept; a key that is a path is refused", async () => {
  const s = await serve(), dir = tmp(), log = [];
  const tool = await openCapture({ url: s.url + "/?self", variants: [{ key: "narrow", width: 390, height: 600 }], scale: 2, headless: true, out: join(dir, "shots"), log: (l) => log.push(l) });
  try {
    const { r, capturing } = await Promise.race([s.finished, new Promise((_, no) => setTimeout(() => no(new Error("timed out: " + log.join(" | "))), 40000).unref())]);
    assert.equal(capturing, true);
    assert.equal(r.ok, false); assert.match(r.error, /a screen key is lower snake_case/);
    assert.deepEqual(readdirSync(dir), ["shots"]); assert.deepEqual(readdirSync(join(dir, "shots")).sort(), ["scr.one.narrow.json", "scr.one.narrow.png"]);
    const c = JSON.parse(readFileSync(join(dir, "shots/scr.one.narrow.json"), "utf8")), pic = decode(readFileSync(join(dir, "shots", c.picture)));
    assert.equal(pic.width, 780);
    const at = Object.fromEntries(c.marks.map((m) => [m.target, m]));
    assertBox(pic, at["spot.a"].rect, "10,200,30", "spot.a at scale 2");
    assert.deepEqual(at.spot_pop, { target: "spot_pop", layer: "over", rect: [60, 120, 200, 100] });
    assert.notEqual(pic.at(100, 150), "1,2,250", "the popup is not in the picture");
    /* the files make a manifest the validator accepts and publish can send */
    const manifest = { configs: CONFIGS(["shots/scr.one.narrow.json"]) }, read = async (p) => new Uint8Array(readFileSync(join(dir, p)));
    const x = await expandCaptures(manifest, async (p) => new TextDecoder().decode(await read(p)));
    assert.deepEqual(x.problems, []);
    assert.deepEqual(validateManifest(x.manifest), { ok: true, problems: [], warnings: [] });
    const dry = await publishManifest({ manifest, dryRun: true, readImage: read, sha256: async (b) => createHash("sha256").update(b).digest("hex") });
    assert.equal(dry.ok, true, JSON.stringify(dry)); assert.equal(dry.steps[0].detail.pictures[0].path, "shots/scr.one.narrow.png");
  } finally { await tool.close(); s.close(); }
}),

t.test("a page that starts outside the window, opens a dialog and has a bad key; then a layer at the same and at another scale", async () => {
  const s = await serve(), dir = tmp(), log = [], out = join(dir, "o"), file = join(out, "scr.v.json");
  const open = (scale) => openCapture({ url: s.url + "/odd", variants: [{ key: "v", width: 400, height: 500 }], scale, headless: true, out, log: (l) => log.push(l) });
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const [two, one] = await Promise.all([open(2), open(1)] );
  try {
    const r = await two.capture("scr"), c = read(), pic = decode(readFileSync(join(out, c.picture))), at = Object.fromEntries(c.marks.map((m) => [m.target, m]));
    assert.equal(pic.width, 560); assertBox(pic, at.spot_a.rect, "3,130,60", "spot_a"); assert.deepEqual(at.spot_a.rect, [80, 0, 100, 80]);
    assert.ok(at.spot_late, "the game's own img.onload still ran"); assert.ok(log.some((l) => /opened a dialog \(alert\)/.test(l)));
    assert.ok(r.warnings.some((w) => /starts outside the window/.test(w))); assert.ok(r.warnings.some((w) => /Bad/.test(w) && !w.includes("\u001b"))); assert.equal(c.marks.length, 3);
    await assert.rejects(one.capture("scr", "v", "over"), /same --scale/); assert.deepEqual(read(), c, "nothing written");
    const l = await two.capture("scr", "v", "over"); assert.ok(l.warnings.some((w) => /spot_gone/.test(w)));
    assert.deepEqual(read().marks.find((m) => m.target === "spot_pop"), { target: "spot_pop", layer: "over", rect: [200, 200, 60, 40] });
    writeFileSync(file, JSON.stringify({ ...read(), marks: [{ target: "spot_x", layer: "other", rect: [0, 0, 1, 1] }] }));
    assert.ok((await two.capture("scr")).warnings.some((w) => /are gone; add them again: other/.test(w)));
  } finally { await Promise.all([two.close(), one.close()]); s.close(); }
}),
t.test("a page that never answers ends at --timeout, and Ctrl-C leaves no browser profile behind", async () => {
  const s = await serve(), dir = tmp(), temp = tmp(), args = (path, ...more) => ["capture", s.url + path, "--screen", "scr", "--variant", "v=300x300", "--auto", ...more];
  try {
    const stopped = async (signal, code) => {
      const own = mkdtempSync(join(temp, "t-")), p = spawn(process.execPath, [BIN, ...args("/late")], { cwd: dir, env: { ...process.env, TMPDIR: own, TMP: own, TEMP: own }, stdio: "ignore" });
      const end = new Promise((r) => p.on("close", r));
      for (let i = 0; i < 200 && !readdirSync(own).length; i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(readdirSync(own).filter((x) => x.startsWith("danboru-capture-")).length, 1, "the profile was there"); await new Promise((r) => setTimeout(r, 1000));
      p.kill(signal); assert.equal(await end, code); assert.deepEqual(readdirSync(own).filter((x) => x.startsWith("danboru-capture-")), []);
    };
    const t0 = Date.now();
    const [loop] = await Promise.all([run(args("/loop", "--timeout", "3"), dir), stopped("SIGINT", 130), stopped("SIGTERM", 143)]);
    /* the tag may be seen before the loop starts; either way the tool ends by itself */
    assert.equal(loop.code, 1, loop.stderr); assert.match(loop.stderr, /did not answer|appeared in 3 seconds/); assert.ok(Date.now() - t0 < 80000);
  } finally { s.close(); }
}),
t.test("capture refuses clearly: nothing tagged, a dead address, wrong options", async () => {
  const s = await serve(), dir = tmp();
  try {
    const none = await run(["capture", s.url + "/plain", "--screen", "scr", "--variant", "v=300x300", "--auto", "--timeout", "1"], dir);
    assert.equal(none.code, 1); assert.match(none.stderr, /nothing tagged for scr appeared in 1 seconds/); assert.equal(existsSync(join(dir, "metaru")), false);
  } finally { s.close(); }
  const dead = await run(["capture", "http://127.0.0.1:9", "--screen", "scr", "--variant", "v=300x300", "--auto"], dir);
  assert.equal(dead.code, 1); assert.match(dead.stderr, /cannot open/);
  for (const [args, why] of [[["capture"], /needs the address/], [["capture", "http://x.test"], /--screen is the key/], [["capture", "http://x.test", "--screen", "s"], /1 to 6 different --variant/],
    [["capture", "http://x.test", "--screen", "s", "--variant", "v=big"], /<key>=<width>x<height>/], [["capture", "http://x.test", "--screen", "s", "--variant", "v=3x3"], /needs a terminal/]]) {
    const r = await run(args, dir); assert.equal(r.code, 2, r.stderr); assert.match(r.stderr, why);
  }
}),
]); });

test("outside the capture tool, tags and captureScreen do nothing", async () => {
  assert.equal(helper.capturing(), false); helper.tagSection("a", () => null)(); helper.tagMark("b", () => null)();
  assert.equal((await helper.captureScreen("s", "v")).ok, false);
});

test("a screen too large for a picture is refused before it is written", { skip }, async () => {
  const s = await serve(), dir = tmp(), r = await run(["capture", s.url + "/fixed", "--screen", "scr", "--variant", "v=1200x500", "--scale", "4", "--auto"], dir); s.close();
  assert.equal(r.code, 1); assert.match(r.stderr, /4800 x 800 pixels; a picture is up to 4096/); assert.equal(existsSync(join(dir, "metaru")), false);
});

test("toRects cuts to the picture, joins repeated tags and drops what is outside", () => {
  const box = { x: 10, y: 0, width: 100, height: 100 }, size = { width: 100, height: 100 };
  const r = toRects([{ kind: "section", key: "s", x: 0, y: 0, width: 500, height: 50 }, { kind: "mark", key: "m", x: 20, y: 10, width: 10, height: 10, section: "gone" },
    { kind: "mark", key: "m", x: 40, y: 10, width: 10, height: 20, section: "gone" }, { kind: "mark", key: "o", x: 200, y: 0, width: 5, height: 5 }], box, 1, size);
  assert.deepEqual(r.sections, { s: [0, 0, 100, 50] });
  assert.deepEqual(r.marks, [{ target: "m", rect: [10, 10, 30, 20] }]);
  assert.equal(r.warnings.length, 3);
});
