/* SDK release feed and version status. Pure functions; no network. The feed is the file
 * `releases.json` that the release pipeline attaches to each Git release of the public repository.
 * No game vocabulary lives here. */

/* "six months" in calendar months, the same as the SQL twin's interval '6 months' */
const plusSixMonths = (ms) => { const d = new Date(ms); d.setUTCMonth(d.getUTCMonth() + 6); return d.getTime(); };

export const parseVersion = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The kind of a release from the version before it: major, minor or patch. Before 1.0.0 a minor may break (changelog says so). */
export function releaseKind(prev, next) {
  const a = parseVersion(prev), b = parseVersion(next);
  if (!b) throw new TypeError("not a version: " + next);
  if (!a) return "major";
  if (b[0] !== a[0]) return "major";
  if (b[1] !== a[1]) return "minor";
  return "patch";
}

/** Check a feed; returns a list of problems (empty when valid). */
export function validateFeed(feed) {
  const problems = [];
  if (!feed || typeof feed !== "object" || !Array.isArray(feed.releases)) return ["feed.releases must be an array"];
  const seen = new Set();
  feed.releases.forEach((r, i) => {
    const at = "releases[" + i + "]";
    if (!r.sdk_name || !/^danboru-[a-z]+$/.test(r.sdk_name)) problems.push(at + ".sdk_name: danboru-<name>");
    if (!parseVersion(r.version)) problems.push(at + ".version: x.y.z");
    if (!r.released_at || Number.isNaN(Date.parse(r.released_at))) problems.push(at + ".released_at: a date");
    if (!["patch", "minor", "major"].includes(r.kind)) problems.push(at + ".kind: patch, minor or major");
    if (r.kind === "major" && !r.migration_url) problems.push(at + ".migration_url: required for a major release");
    if (!r.changelog_url) problems.push(at + ".changelog_url: required");
    const id = r.sdk_name + "@" + r.version; if (seen.has(id)) problems.push(at + ": duplicate " + id); seen.add(id);
  });
  return problems;
}

/**
 * sdkStatus(feed, sdk_name, version, now?) -> { status, latest, support_ends_at? }
 * status: current | update_available | support_ending | support_ended | security_update | unknown
 * security_update always wins; then support_ended, support_ending, update_available.
 */
export function sdkStatus(feed, sdkName, version, now) {
  const t = now === undefined ? Date.now() : (typeof now === "number" ? now : Date.parse(now));
  const v = parseVersion(version);
  const rels = (feed.releases || []).filter((r) => r.sdk_name === sdkName && parseVersion(r.version));
  if (!v || !rels.some((r) => cmp(parseVersion(r.version), v) === 0)) return { status: "unknown" };
  const sorted = rels.slice().sort((a, b) => cmp(parseVersion(a.version), parseVersion(b.version)));
  const latest = sorted[sorted.length - 1].version;
  const own = sorted.find((r) => cmp(parseVersion(r.version), v) === 0);
  if (own.security && own.deprecated_at) return { status: "security_update", latest };
  const nextMajor = sorted.filter((r) => parseVersion(r.version)[0] > v[0]).sort((a, b) => Date.parse(a.released_at) - Date.parse(b.released_at))[0];
  if (nextMajor) {
    const ends = plusSixMonths(Date.parse(nextMajor.released_at));
    return { status: t >= ends ? "support_ended" : "support_ending", latest, support_ends_at: new Date(ends).toISOString() };
  }
  const newer = sorted.some((r) => parseVersion(r.version)[0] === v[0] && cmp(parseVersion(r.version), v) > 0);
  return { status: newer ? "update_available" : "current", latest };
}
