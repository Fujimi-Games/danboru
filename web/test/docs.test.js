/* Doc tests: every ```js block in danboru/docs/*.md and the READMEs must start with `// doctest` (it is executed here, against mockTransport)
 * or `// no-doctest: <reason>`. Also checks that api-reference.md covers every export and member of the .d.ts, and that the CLI commands
 * and options used in bash blocks exist. Docs cannot rot silently.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import * as sdk from "../src/danboru.js";
import * as tools from "../src/tools.js";
import { fakeHost } from "../testlib/helpers.js";

const DOCS_DIR = new URL("../../docs/", import.meta.url);
const FILES = readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md")).sort().map((f) => ({ name: "danboru/docs/" + f, text: readFileSync(new URL(f, DOCS_DIR), "utf8") }))
  .concat([{ name: "danboru/README.md", text: readFileSync(new URL("../../README.md", import.meta.url), "utf8") }, { name: "danboru/web/README.md", text: readFileSync(new URL("../README.md", import.meta.url), "utf8") }]);

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
export function extractBlocks(text) {
  const out = []; const re = /^```([a-z]*)[^\n]*\n([\s\S]*?)^```/gm; let m;
  while ((m = re.exec(text))) out.push({ lang: m[1], code: m[2], line: text.slice(0, m.index).split("\n").length });
  return out;
}

/* rewrite `import ... from "<module>"` into destructuring from the module map */
function rewriteImports(code, modules) {
  return code.replace(/^import\s+([^;]+?)\s+from\s+"([^"]+)";?[ \t]*$/gm, (all, spec, mod) => {
    if (!(mod in modules)) throw new Error("doctest cannot import '" + mod + "'");
    const id = "__m_" + Object.keys(modules).indexOf(mod);
    let def = null, named = null, ns = null;
    const mns = spec.match(/^\*\s+as\s+(\w+)$/);
    if (mns) ns = mns[1];
    else { const m2 = spec.match(/^(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?$/); def = m2[1] || null; named = m2[2] ? m2[2].replace(/\s+as\s+/g, ": ") : null; }
    const parts = [];
    if (ns) parts.push("const " + ns + " = " + id + ";");
    if (def) parts.push("const " + def + " = " + id + ".default;");
    if (named) parts.push("const {" + named + "} = " + id + ";");
    return parts.join(" ");
  });
}

async function runBlock(code) {
  const instances = [];
  const host = fakeHost();
  const wrapped = Object.assign({}, sdk, {
    createDanboru: (h) => { const g = sdk.createDanboru(h || host.host); instances.push(g); return g; },
  });
  wrapped.default = wrapped.createDanboru();
  const modules = { "@danboru/web-sdk": wrapped, "@danboru/web-sdk/tools": tools, "node:assert/strict": assert };
  modules["node:assert/strict"] = { default: assert };
  const body = rewriteImports(code, modules);
  const names = Object.keys(modules).map((_, i) => "__m_" + i);
  const fn = new AsyncFunction("assert", "console", ...names, body);
  const logs = [];
  const quiet = { log: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  try {
    await Promise.race([fn(assert, quiet, ...Object.values(modules)), new Promise((_, rej) => setTimeout(() => rej(new Error("doctest block timed out after 5 s")), 5000).unref())]);
  } finally { instances.forEach((g) => { try { g.destroy(); } catch (e) { /* ignore */ } }); wrapped.default.destroy(); }
}

let doctests = 0, skipped = 0;
for (const f of FILES) {
  for (const b of extractBlocks(f.text)) {
    if (b.lang === "javascript" || b.lang === "mjs" || b.lang === "ts") { /* only `js` blocks are executed; other languages are plain text */ }
    if (b.lang !== "js") continue;
    const first = b.code.split("\n")[0].trim();
    if (first === "// doctest") {
      doctests++;
      test("doctest " + f.name + ":" + b.line, async () => { await runBlock(b.code); });
    } else if (/^\/\/ no-doctest: \S.+/.test(first)) {
      skipped++;
      test("no-doctest has a reason " + f.name + ":" + b.line, () => { assert.ok(first.length > "// no-doctest: ".length + 8, "give a real reason"); });
    } else {
      test("js block is marked " + f.name + ":" + b.line, () => { assert.fail(f.name + " line " + b.line + ": a js block must start with `// doctest` or `// no-doctest: <reason>`"); });
    }
  }
}

test("the docs contain doctests (guard against an empty harness)", () => {
  assert.ok(doctests >= 30, "only " + doctests + " doctest blocks found");
  assert.ok(FILES.some((f) => f.name === "danboru/docs/index.md"));
  console.log("# doctest blocks: " + doctests + ", no-doctest blocks: " + skipped);
});

/* ------------------------------------------------------------ api-reference completeness against the .d.ts */
const DTS = readFileSync(new URL("../src/danboru.d.ts", import.meta.url), "utf8");
const TOOLS_DTS = readFileSync(new URL("../src/tools.d.ts", import.meta.url), "utf8");
const API = FILES.find((f) => f.name === "danboru/docs/api-reference.md").text;
const ALL_DOCS = FILES.filter((f) => f.name.startsWith("danboru/docs/")).map((f) => f.text).join("\n");
const headings = API.split("\n").filter((l) => /^#{2,5} /.test(l)).join("\n").replace(/`/g, "");

function body(src, header) {
  const i = src.indexOf(header); if (i < 0) throw new Error("not found: " + header);
  let depth = 0, start = src.indexOf("{", i), end = start;
  for (let k = start; k < src.length; k++) { if (src[k] === "{") depth++; else if (src[k] === "}") { depth--; if (depth === 0) { end = k; break; } } }
  return src.slice(start + 1, end);
}
function topKeys(b) {   /* member names at the first nesting level of an interface body */
  const keys = []; let depth = 0;
  for (const line of b.split("\n")) {
    if (depth === 0) { const m = line.match(/^\s*(?:readonly\s+)?(?:"([^"]+)"|(\w+))\??\s*[(:<]/); if (m) keys.push(m[1] || m[2]); }
    for (const ch of line.replace(/"[^"]*"/g, "")) { if (ch === "{" || ch === "(" || ch === "[") depth++; else if (ch === "}" || ch === ")" || ch === "]") depth--; }
  }
  return Array.from(new Set(keys));
}
function flatKeys(oneLine) { return Array.from(new Set((oneLine.match(/(?:^|[;{]\s*)(\w+)\??:/g) || []).map((s) => s.replace(/[;{:?\s]/g, "")))); }

test("api-reference lists every exported value and type of danboru.d.ts and tools.d.ts", () => {
  const names = [];
  for (const src of [DTS, TOOLS_DTS]) for (const m of src.matchAll(/^export (?:declare )?(?:const|function|interface|type|class) (\w+)/gm)) names.push(m[1]);
  assert.ok(names.length > 40);
  const missing = Array.from(new Set(names)).filter((n) => !new RegExp("`" + n + "[`(<]|\\b" + n + "\\(").test(API));
  assert.deepEqual(missing, [], "not in api-reference.md: " + missing.join(", "));
  assert.match(API, /`default`|export default|default instance/);
});

test("api-reference has a heading for every member of the client (config.*, consent.*, top level)", () => {
  const b = body(DTS, "export interface DanboruClient");
  const top = topKeys(b), missing = [];
  for (const k of top) {
    if (k === "config" || k === "consent") {
      const inner = topKeys(body(b, "  " + k + ": {"));
      for (const n of inner) if (!headings.includes(k + "." + n)) missing.push(k + "." + n);
    } else if (!headings.includes(k)) missing.push(k);
  }
  assert.ok(top.length > 20);
  assert.deepEqual(missing, [], "no heading in api-reference.md for: " + missing.join(", "));
});

test("api-reference documents every option of init, consent, host overrides, mock transport and fetchTransport", () => {
  const rows = (names) => names.filter((n) => !new RegExp("^\\| `" + n + "`", "m").test(API));
  assert.deepEqual(rows(topKeys(body(DTS, "export interface InitOptions"))), []);
  assert.deepEqual(rows(topKeys(body(DTS, "export interface ConsentOptions"))), []);
  assert.deepEqual(rows(flatKeys(DTS.match(/export interface HostOverrides \{(.*)\}/)[1])), []);
  const mock = topKeys(body(DTS, "export interface MockTransport extends Transport"));
  assert.deepEqual(mock.filter((n) => !headings.includes("mock." + n)), [], "mock transport members need a heading");
  assert.deepEqual(rows(["endpoint", "apiKey", "fetch", "headers", "routes"]), []);
});

test("declaring-knobs documents every field of ConfigDefinition and every constraint", () => {
  const decl = FILES.find((f) => f.name === "danboru/docs/declaring-knobs.md").text;
  const fields = topKeys(body(DTS, "export interface ConfigDefinition"));
  const missing = fields.filter((n) => !new RegExp("^\\| `" + n + "`|[`/ ]" + n + "`", "m").test(decl));
  assert.deepEqual(missing, [], "declaring-knobs.md lacks: " + missing.join(", "));
  const constraints = DTS.match(/constraints\?: \{([^}]*)\}/)[1].split(";").map((s) => s.trim().split("?")[0]).filter(Boolean);
  assert.deepEqual(constraints.filter((n) => !decl.includes("`" + n + "`")), []);
  const schemaKeys = topKeys(body(DTS, "export interface ConfigSchema"));
  assert.deepEqual(schemaKeys.filter((n) => !decl.includes("`" + n + "`")), [], "schema keywords missing in declaring-knobs.md");
});

test("consent-and-privacy documents every Purpose field", () => {
  const consent = FILES.find((f) => f.name === "danboru/docs/consent-and-privacy.md").text;
  const fields = topKeys(body(DTS, "export interface Purpose"));
  assert.deepEqual(fields.filter((n) => !new RegExp("^\\| `" + n + "`", "m").test(consent)), []);
});

/* ------------------------------------------------------------ CLI usage in docs matches the real CLI */
test("every danboru command and option used in bash blocks exists in the CLI help", () => {
  const help = spawnSync(process.execPath, [new URL("../bin/danboru.mjs", import.meta.url).pathname, "--help"], { encoding: "utf8" }).stdout;
  const commands = ["validate", "hash", "diff", "types", "publish", "capture", "init"];
  let seen = 0;
  for (const f of FILES) for (const b of extractBlocks(f.text)) {
    if (b.lang !== "bash") continue;
    for (const line of b.code.split("\n")) {
      const m = line.match(/(?:^|\s|\$\s)(?:npx\s+)?danboru\s+(\w+)(.*)$/);
      if (!m) continue;
      seen++;
      assert.ok(commands.includes(m[1]), f.name + ":" + b.line + " unknown command '" + m[1] + "'");
      for (const opt of m[2].match(/--[a-z-]+/g) || []) assert.ok(help.includes(opt), f.name + ":" + b.line + " option " + opt + " is not in the CLI help");
      assert.doesNotMatch(m[2], /--secret(\s|=)/, f.name + ":" + b.line + " docs must never show the secret on the command line");
    }
  }
  assert.ok(seen >= 10, "expected CLI examples in the docs, found " + seen);
});

test("docs never put an app secret literal in a code block", () => {
  for (const f of FILES) assert.doesNotMatch(f.text, /gjsk_[A-Za-z0-9_-]{20,}/, f.name + " contains something that looks like a real secret");
});
