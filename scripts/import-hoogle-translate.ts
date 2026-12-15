/**
 * Harvests algorithm groups from `codereport/hoogle-translate/src/data.cljs` into
 * `data/hoogle-translate.json` so `scripts/build.ts` can enrich concepts carrying
 * `hoogleTranslateId` with synonyms across 25+ languages.
 *
 *   bun scripts/import-hoogle-translate.ts [path/to/hoogle-translate]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const hoogleDir = resolve(
  process.argv[2] ?? join(root, "..", "wm-mini", "research", "hoogle-translate"),
);
const dataFile = join(hoogleDir, "src", "data.cljs");

if (!existsSync(dataFile)) {
  console.error(`hoogle-translate data.cljs not found at ${dataFile}`);
  process.exit(1);
}

const LANG_MAP: Record<string, string> = {
  "C#": "csharp",
  "C++": "cpp",
  Clojure: "clojure",
  "Common Lisp": "common_lisp",
  D: "d",
  Elixir: "elixir",
  Erlang: "erlang",
  Gleam: "gleam",
  Haskell: "haskell",
  Java: "java",
  JavaScript: "js",
  Julia: "julia",
  Kotlin: "kotlin",
  OCaml: "ocaml",
  Python: "python",
  Racket: "racket",
  Ruby: "ruby",
  Rust: "rust",
  Scala: "scala",
};

const raw = readFileSync(dataFile, "utf8");
const regex =
  /:lang\s+"([^"]+)"\s+:algo\s+"([^"]+)"\s+:lib\s+"([^"]*)"\s+:id\s+(\d+)\s+:doc\s+"([^"]*)"/g;

const byId: Record<string, Record<string, { symbol: string; lib?: string; doc?: string }[]>> = {};
let imported = 0;

for (const match of raw.matchAll(regex)) {
  const [, rawLang, rawAlgo, lib, idStr, doc] = match;
  const lang = LANG_MAP[rawLang];
  if (!lang) continue;
  // Skip symbolic-only operator names or parenthetical APL annotations
  const symbol = rawAlgo.replace(/\*$/, "").trim();
  if (!symbol || !/[A-Za-z]/.test(symbol) || symbol.includes(" ")) continue;

  byId[idStr] ??= {};
  byId[idStr][lang] ??= [];
  if (!byId[idStr][lang].some((e) => e.symbol === symbol)) {
    const entry: { symbol: string; lib?: string; doc?: string } = { symbol };
    if (lib && lib !== "-") entry.lib = lib;
    if (doc) entry.doc = doc;
    byId[idStr][lang].push(entry);
    imported++;
  }
}

mkdirSync(join(root, "data"), { recursive: true });
const outPath = join(root, "data", "hoogle-translate.json");
writeFileSync(
  outPath,
  JSON.stringify(
    {
      source: "https://github.com/codereport/hoogle-translate",
      license: "MIT",
      groups: byId,
    },
    null,
    2,
  ) + "\n",
);
console.log(`imported ${imported} entries across ${Object.keys(byId).length} groups into ${outPath}`);
