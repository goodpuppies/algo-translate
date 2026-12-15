/**
 * Automated stdlib verifier: checks that curated language symbols actually exist in
 * real language standard libraries (Workman, JavaScript, Python).
 *
 *   bun scripts/verify.ts [--wm-catalog path/to/api-catalog.json]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Concept, ConceptFile } from "../src/schema.ts";

const root = resolve(import.meta.dir, "..");
const conceptsDir = join(root, "concepts");

const wmCatalogIdx = process.argv.indexOf("--wm-catalog");
const wmCatalogPath = resolve(
  wmCatalogIdx >= 0 && process.argv[wmCatalogIdx + 1]
    ? process.argv[wmCatalogIdx + 1]
    : join(root, "..", "wm-mini", "docs", "api-catalog.json"),
);

const concepts: Concept[] = [];
for (const file of readdirSync(conceptsDir).filter((f) => f.endsWith(".json")).sort()) {
  const parsed = JSON.parse(readFileSync(join(conceptsDir, file), "utf8")) as ConceptFile;
  concepts.push(...parsed.concepts);
}

let failures = 0;

// 1. Verify Workman symbols against wm-mini/docs/api-catalog.json
if (existsSync(wmCatalogPath)) {
  const catalog = JSON.parse(readFileSync(wmCatalogPath, "utf8")) as {
    modules: { name: string; values: { name: string }[]; types: { name: string }[] }[];
  };
  const validWm = new Set<string>();
  for (const m of catalog.modules) {
    for (const v of m.values) validWm.add(`${m.name}.${v.name}`);
    for (const t of m.types) validWm.add(`${m.name}.${t.name}`);
  }
  let checked = 0;
  let bad = 0;
  for (const c of concepts) {
    for (const entry of c.langs.workman ?? []) {
      checked++;
      if (!validWm.has(entry.symbol)) {
        console.error(`[workman] MISSING: ${entry.symbol} (in concept ${c.id})`);
        bad++;
        failures++;
      }
    }
  }
  console.log(`[workman] verified ${checked - bad}/${checked} symbols against api-catalog.json`);
} else {
  console.log(`[workman] skipped (${wmCatalogPath} not found)`);
}

// 2. Verify JavaScript built-in symbols directly against the JS runtime
{
  const roots: Record<string, unknown> = {
    Array,
    String,
    Map,
    Set,
    Math,
    Object,
    Number,
    parseInt,
    parseFloat,
  };
  const resolveJs = (symbol: string): boolean => {
    const parts = symbol.split(".");
    let cur: unknown = roots[parts[0]];
    if (cur === undefined) return false;
    for (let i = 1; i < parts.length; i++) {
      if (cur === null || (typeof cur !== "object" && typeof cur !== "function")) return false;
      cur = (cur as Record<string, unknown>)[parts[i]];
      if (cur === undefined) return false;
    }
    return true;
  };
  let checked = 0;
  let bad = 0;
  for (const c of concepts) {
    for (const entry of c.langs.js ?? []) {
      if (entry.lib && entry.lib !== "-") continue; // skip external libs like ramda
      checked++;
      if (!resolveJs(entry.symbol)) {
        console.error(`[js] MISSING: ${entry.symbol} (in concept ${c.id})`);
        bad++;
        failures++;
      }
    }
  }
  console.log(`[js]      verified ${checked - bad}/${checked} built-in symbols against runtime`);
}

// 3. Verify Python stdlib symbols directly against python3
{
  const pySymbols: { conceptId: string; symbol: string }[] = [];
  for (const c of concepts) {
    for (const entry of c.langs.python ?? []) {
      pySymbols.push({ conceptId: c.id, symbol: entry.symbol });
    }
  }
  const pyScript = `
import builtins, collections, functools, heapq, itertools, json, math, operator, sys
roots = {
  "builtins": builtins,
  "collections": collections,
  "functools": functools,
  "heapq": heapq,
  "itertools": itertools,
  "math": math,
  "operator": operator,
  "str": str,
  "bytes": bytes,
  "list": list,
  "dict": dict,
  "set": set,
}
items = json.loads(sys.stdin.read())
missing = []
for item in items:
  sym = item["symbol"]
  parts = sym.split(".")
  obj = roots.get(parts[0], getattr(builtins, parts[0], None))
  ok = obj is not None
  for p in parts[1:]:
    if not ok:
      break
    obj = getattr(obj, p, None)
    ok = obj is not None
  if not ok:
    missing.append(item)
print(json.dumps(missing))
`;
  const proc = Bun.spawnSync(["python3", "-c", pyScript], {
    stdin: new TextEncoder().encode(JSON.stringify(pySymbols)),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode === 0) {
    const missing = JSON.parse(proc.stdout.toString()) as { conceptId: string; symbol: string }[];
    for (const m of missing) {
      console.error(`[python]  MISSING: ${m.symbol} (in concept ${m.conceptId})`);
      failures++;
    }
    console.log(
      `[python]  verified ${pySymbols.length - missing.length}/${pySymbols.length} stdlib symbols against python3`,
    );
  } else {
    console.log(`[python]  skipped (python3 unavailable: ${proc.stderr.toString().trim()})`);
  }
}

if (failures > 0) {
  console.error(`\nVerification failed with ${failures} missing symbol(s).`);
  process.exit(1);
}
console.log("\nAll automated stdlib verifications passed.");
