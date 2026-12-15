/**
 * Scans unmapped symbols in a Workman API catalog and suggests candidate concepts
 * by normalized name overlap against all languages in `dist/concepts.json`.
 *
 *   bun scripts/suggest.ts [path/to/api-catalog.json]
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { shortSymbolName, type Concept } from "../src/schema.ts";

const root = resolve(import.meta.dir, "..");
const catalogPath = resolve(
  process.argv[2] ?? join(root, "..", "wm-mini", "docs", "api-catalog.json"),
);
const conceptsPath = join(root, "dist", "concepts.json");

if (!existsSync(catalogPath) || !existsSync(conceptsPath)) {
  console.error("Run `bun run build` first and ensure api-catalog.json exists.");
  process.exit(1);
}

const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as {
  modules: { name: string; values: { name: string; signature: string }[] }[];
};
const { concepts } = JSON.parse(readFileSync(conceptsPath, "utf8")) as { concepts: Concept[] };

const mapped = new Set<string>();
const termToConcepts = new Map<string, Set<string>>();

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

for (const c of concepts) {
  for (const e of c.langs.workman ?? []) mapped.add(e.symbol);
  for (const entries of Object.values(c.langs)) {
    for (const e of entries) {
      const key = normalize(shortSymbolName(e.symbol));
      if (key.length < 3) continue;
      termToConcepts.set(key, (termToConcepts.get(key) ?? new Set()).add(c.id));
    }
  }
}

let suggestions = 0;
for (const mod of catalog.modules) {
  for (const v of mod.values) {
    const fq = `${mod.name}.${v.name}`;
    if (mapped.has(fq)) continue;
    const key = normalize(v.name);
    const hits = termToConcepts.get(key);
    if (hits && hits.size > 0) {
      console.log(`${fq} (${v.signature}) -> candidate concepts: ${[...hits].join(", ")}`);
      suggestions++;
    }
  }
}

console.log(`\n${mapped.size} Workman symbols mapped; ${suggestions} unmapped name-match candidates found.`);
