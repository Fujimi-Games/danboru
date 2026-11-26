// publishManifest and the Game Listing: files are uploaded through listing-media before publish_app_manifest, and each
// path in app.listing is replaced by the file's SHA-256; a non-production app sends the text only. Fake backend, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { publishManifest } from "../src/publish.js";

const sha = async (b) => createHash("sha256").update(b).digest("hex");
const files = { "art/cover.png": Buffer.from("cover"), "art/s1.png": Buffer.from("s1"), "art/trailer.mp4": Buffer.from("....ftyp-mp4") };
const manifest = { app: { display_name: "Fixture Game", listing: { pitch: "A pitch", cover: "art/cover.png", screenshots: ["art/s1.png"], video: { file: "art/trailer.mp4" } } } };

function backend(environment) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = init.body && typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ url, body });
    const ok = (b) => ({ status: 200, ok: true, json: async () => b });
    if (url.endsWith("/rpc/app_environment")) return ok({ environment });
    if (url.endsWith("/functions/v1/listing-media")) {
      if (body.action === "missing") return ok({ missing: body.hashes });
      if (body.action === "video_start") return ok({ upload_path: "/storage/v1/object/upload/sign/listing-media/x.mp4?token=t" });
      return ok({ sha256: body.sha256 });
    }
    if (url === "https://api.example/storage/v1/object/upload/sign/listing-media/x.mp4?token=t") return { status: 200, ok: true, json: async () => ({}) };
    if (url.endsWith("/rpc/publish_app_manifest")) return ok({ changed: true });
    return { status: 404, ok: false, json: async () => ({ message: "unexpected " + url }) };
  };
  return { calls, fetch };
}
const run = (b) => publishManifest({ manifest, apiUrl: "https://api.example", apiKey: "anon", appKey: "app_x", secret: "s3cret", fetch: b.fetch, readImage: async (p) => files[p], sha256: sha });

test("production: listing files are uploaded, then sent as SHA-256 references", async () => {
  const b = backend("production");
  const r = await run(b);
  assert.equal(r.ok, true, r.error);
  const uploads = b.calls.filter((c) => c.url.endsWith("listing-media")).map((c) => c.body.action);
  assert.deepEqual(uploads, ["missing", "upload", "upload", "video_start", "video_done"]);
  const pub = b.calls.find((c) => c.url.endsWith("publish_app_manifest")).body.p_manifest.app.listing;
  assert.deepEqual(pub.cover, { sha256: await sha(files["art/cover.png"]) });
  assert.deepEqual(pub.screenshots, [{ sha256: await sha(files["art/s1.png"]) }]);
  assert.deepEqual(pub.video, { kind: "file", sha256: await sha(files["art/trailer.mp4"]) });
  assert.equal(pub.pitch, "A pitch");
  assert.ok(!JSON.stringify(b.calls.find((c) => c.url.endsWith("publish_app_manifest")).body).includes("art/"), "no file path reaches the server");
});

test("development: the listing text is sent, no file is uploaded", async () => {
  const b = backend("development");
  const r = await run(b);
  assert.equal(r.ok, true, r.error);
  assert.equal(b.calls.filter((c) => c.url.endsWith("listing-media")).length, 0);
  const pub = b.calls.find((c) => c.url.endsWith("publish_app_manifest")).body.p_manifest.app.listing;
  assert.deepEqual(pub, { pitch: "A pitch" });
});

test("a YouTube link is sent as {kind: youtube, url}", async () => {
  const b = backend("production");
  const m = { app: { display_name: "Fixture Game", listing: { video: { youtube: "https://youtu.be/abcdefghijk" } } } };
  const r = await publishManifest({ manifest: m, apiUrl: "https://api.example", apiKey: "anon", appKey: "app_x", secret: "s", fetch: b.fetch, readImage: async () => null, sha256: sha });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(b.calls.find((c) => c.url.endsWith("publish_app_manifest")).body.p_manifest.app.listing.video, { kind: "youtube", url: "https://youtu.be/abcdefghijk" });
});

test("an unreadable cover stops the publish before anything is sent", async () => {
  const b = backend("production");
  const m = { app: { display_name: "Fixture Game", listing: { cover: "missing.png" } } };
  const r = await publishManifest({ manifest: m, apiUrl: "https://api.example", apiKey: "anon", appKey: "app_x", secret: "s", fetch: b.fetch, readImage: async () => { throw Object.assign(new Error("nope"), { code: "ENOENT" }); }, sha256: sha });
  assert.equal(r.ok, false);
  assert.match(r.error, /app\.listing\.cover: cannot read missing\.png/);
  assert.equal(b.calls.length, 0);
});
