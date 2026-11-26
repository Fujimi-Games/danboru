// prepack: bundle the SDK documentation so the server can serve it offline (docs_list, docs_read).
import { cpSync, rmSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, "..", "..", "docs"), to = join(here, "..", "docs");
rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
console.log("copied docs to", to);
