import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVersion, releaseKind, validateFeed, sdkStatus } from "../src/releases.js";

const rel = (version, kind, released_at, extra = {}) => ({ sdk_name: "danboru-web", version, kind, released_at, changelog_url: "https://example.test/c", ...(kind === "major" ? { migration_url: "https://example.test/m" } : {}), ...extra });
const FEED = { releases: [rel("1.0.0", "major", "2027-01-01T00:00:00Z"), rel("1.1.0", "minor", "2027-02-01T00:00:00Z"), rel("1.1.1", "patch", "2027-02-10T00:00:00Z"),
  rel("2.0.0", "major", "2027-06-01T00:00:00Z"), rel("1.0.1", "patch", "2027-01-05T00:00:00Z", { security: true, deprecated_at: "2027-02-01T00:00:00Z" })] };
const at = (d) => Date.parse(d);

test("versions parse and kinds follow semver", () => {
  assert.deepEqual(parseVersion("1.2.3"), [1, 2, 3]); assert.equal(parseVersion("1.2"), null);
  assert.equal(releaseKind("1.2.3", "1.2.4"), "patch"); assert.equal(releaseKind("1.2.3", "1.3.0"), "minor"); assert.equal(releaseKind("1.2.3", "2.0.0"), "major"); assert.equal(releaseKind(null, "0.1.0"), "major");
});
test("a feed is valid, and a major release without a migration guide is not", () => {
  assert.deepEqual(validateFeed(FEED), []);
  assert.match(validateFeed({ releases: [{ ...rel("2.0.0", "major", "2027-06-01T00:00:00Z"), migration_url: undefined }] }).join(), /migration_url/);
  assert.match(validateFeed({ releases: [rel("1.0.0", "patch", "2027-01-01T00:00:00Z"), rel("1.0.0", "patch", "2027-01-01T00:00:00Z")] }).join(), /duplicate/);
  assert.equal(validateFeed({}).length, 1);
});
test("status: current, update_available, support_ending, support_ended, security_update, unknown", () => {
  const S = (v, d) => sdkStatus(FEED, "danboru-web", v, at(d));
  assert.equal(S("2.0.0", "2027-07-01").status, "current");
  assert.equal(sdkStatus({ releases: FEED.releases.slice(0, 3) }, "danboru-web", "1.1.0", at("2027-03-01")).status, "update_available");
  assert.equal(sdkStatus({ releases: FEED.releases.slice(0, 3) }, "danboru-web", "1.1.1", at("2027-03-01")).status, "current");
  const ending = S("1.1.1", "2027-07-01"); assert.equal(ending.status, "support_ending"); assert.match(ending.support_ends_at, /^2027-12-01T/);
  assert.equal(S("1.1.1", "2027-12-15").status, "support_ended");
  assert.equal(S("1.0.1", "2027-01-20").status, "security_update");
  assert.equal(S("1.0.1", "2028-01-01").status, "security_update", "security always wins, even after support ended");
  assert.equal(S("0.9.0", "2027-01-20").status, "unknown");
  assert.equal(sdkStatus(FEED, "danboru-unity", "1.0.0").status, "unknown");
});
