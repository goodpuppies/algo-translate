/**
 * Enriches language entries across all concepts with real signatures, 1-line descriptions,
 * and official documentation links, caching them into `data/enriched-sigs.json` so
 * standalone builds (e.g. on cachyos) stay fast and self-contained.
 *
 * Sources used automatically:
 * - Workman: `../wm-mini/docs/api-catalog.json`
 * - Standard ML: `../wm-mini/research/sml-basis-spec/Basis/*.html`
 * - JavaScript/TS: `../wm-mini/node_modules/typescript/lib/lib.es*.d.ts` + MDN URLs
 * - Python: `python3` `inspect.signature` + `__doc__` + docs.python.org URLs
 * - Rust, OCaml, Haskell, Gleam, Grain, F#, C++: deterministic official stdlib doc URLs
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Concept, ConceptFile } from "../src/schema.ts";

export interface EnrichedMeta {
  sig?: string;
  desc?: string;
  doc?: string;
  lib?: string;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const conceptsDir = join(root, "concepts");
const wmCatalogPath = join(root, "..", "wm-mini", "docs", "api-catalog.json");
const smlBasisDir = join(root, "..", "wm-mini", "research", "sml-basis-spec", "Basis");
const tsLibDir = join(root, "..", "wm-mini", "node_modules", "typescript", "lib");

const concepts: Concept[] = [];
for (const file of readdirSync(conceptsDir).filter((f) => f.endsWith(".json")).sort()) {
  const parsed = JSON.parse(readFileSync(join(conceptsDir, file), "utf8")) as ConceptFile;
  concepts.push(...parsed.concepts);
}

const byLang: Record<string, Record<string, EnrichedMeta>> = {};
const put = (lang: string, symbol: string, meta: EnrichedMeta) => {
  byLang[lang] ??= {};
  byLang[lang][symbol] = { ...byLang[lang][symbol], ...meta };
};

// 1. Workman
if (existsSync(wmCatalogPath)) {
  const catalog = JSON.parse(readFileSync(wmCatalogPath, "utf8")) as {
    modules: {
      name: string;
      slug: string;
      scope: string;
      values: { name: string; signature: string; doc?: { description?: string } }[];
    }[];
  };
  for (const mod of catalog.modules) {
    for (const v of mod.values) {
      put("workman", `${mod.name}.${v.name}`, {
        sig: v.signature,
        desc: v.doc?.description?.split("\n")[0],
        doc: `https://workman.petplay.fi/#/api/${mod.slug}/${encodeURIComponent(v.name)}`,
        lib: mod.scope,
      });
    }
  }
}

// 2. Standard ML Basis
if (existsSync(smlBasisDir)) {
  const smlFiles: Record<string, string> = {
    "list.html": "List",
    "list-pair.html": "ListPair",
    "option.html": "Option",
    "string.html": "String",
    "char.html": "Char",
    "vector.html": "Vector",
    "vector-slice.html": "VectorSlice",
    "integer.html": "Int",
    "real.html": "Real",
    "math.html": "Math",
    "word.html": "Word",
    "bool.html": "Bool",
    "general.html": "General",
    "byte.html": "Byte",
    "string-cvt.html": "StringCvt",
  };
  const decodeHtml = (s: string) =>
    s
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&gt;/g, ">")
      .replace(/&lt;/g, "<")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
  const valRe = /<B>val<\/B>&nbsp;<A NAME="(SIG:[^"]+:VAL):SPEC"[^>]*>([^<]+)<\/A>&nbsp;<B>:<\/B>&nbsp;([^\n]+)<BR>/g;
  for (const [file, structName] of Object.entries(smlFiles)) {
    const full = join(smlBasisDir, file);
    if (!existsSync(full)) continue;
    const html = readFileSync(full, "utf8");
    for (const m of html.matchAll(valRe)) {
      put("sml", `${structName}.${decodeHtml(m[2])}`, {
        sig: decodeHtml(m[3]),
        doc: `https://smlfamily.github.io/Basis/${file}#${m[1]}`,
        lib: "Basis",
      });
    }
  }
}

// 3. JavaScript / TypeScript (lib.es*.d.ts + MDN URLs)
{
  const dtsTexts: string[] = [];
  if (existsSync(tsLibDir)) {
    for (const f of readdirSync(tsLibDir)) {
      if (/^lib\.es\d+\.(array|string|collection|core|symbol|object)?.*\.d\.ts$/.test(f) || f === "lib.es5.d.ts") {
        dtsTexts.push(readFileSync(join(tsLibDir, f), "utf8"));
      }
    }
  }
  const combinedDts = dtsTexts.join("\n");

  const findTsMethodSig = (iface: string, method: string): string | undefined => {
    const ifaceRe = new RegExp(`interface\\s+${iface}(?:<[^>]+>)?\\s*(?:extends[^{]+)?\\{([\\s\\S]*?)\\n\\}`, "g");
    for (const m of combinedDts.matchAll(ifaceRe)) {
      const body = m[1];
      const methRe = new RegExp(`^\\s*${method}(<[^>]+>)?\\(([^;\\n]*)\\):\\s*([^;\\n]+);`, "m");
      const hit = body.match(methRe);
      if (hit) {
        return `${method}${hit[1] ?? ""}(${hit[2].trim()}): ${hit[3].trim()}`;
      }
    }
    return undefined;
  };

  for (const c of concepts) {
    for (const e of c.langs.js ?? []) {
      if (e.lib && e.lib !== "-") continue;
      const parts = e.symbol.split(".");
      let doc: string | undefined;
      let sig: string | undefined;
      if (parts.length === 3 && parts[1] === "prototype") {
        doc = `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/${parts[0]}/${parts[2]}`;
        sig = findTsMethodSig(parts[0], parts[2]);
      } else if (parts.length === 2) {
        doc = `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/${parts[0]}/${parts[1]}`;
        sig = findTsMethodSig(parts[0], parts[1]);
      } else if (parts.length === 1) {
        doc = `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/${parts[0]}`;
      }
      if (doc || sig) {
        put("js", e.symbol, { ...(sig ? { sig } : {}), ...(doc ? { doc } : {}), lib: "ES" });
      }
    }
  }
}

// 4. Python (live inspect.signature + 1-line __doc__ + docs.python.org)
{
  const pySymbols = new Set<string>();
  for (const c of concepts) {
    for (const e of c.langs.python ?? []) pySymbols.add(e.symbol);
  }
  const pyScript = `
import builtins, collections, functools, heapq, inspect, itertools, json, math, operator, sys
roots = {
  "builtins": builtins, "collections": collections, "functools": functools,
  "heapq": heapq, "itertools": itertools, "math": math, "operator": operator,
  "str": str, "bytes": bytes, "list": list, "dict": dict, "set": set,
}
def doc_url(sym):
  parts = sym.split(".")
  if parts[0] in ("str", "bytes", "list", "dict", "set") and len(parts) == 2:
    return f"https://docs.python.org/3/library/stdtypes.html#{parts[0]}.{parts[1]}"
  if parts[0] in ("itertools", "functools", "math", "heapq", "collections", "operator"):
    return f"https://docs.python.org/3/library/{parts[0]}.html#{sym}"
  return f"https://docs.python.org/3/library/functions.html#{sym}"

out = {}
for sym in json.loads(sys.stdin.read()):
  parts = sym.split(".")
  obj = roots.get(parts[0], getattr(builtins, parts[0], None))
  for p in parts[1:]:
    obj = getattr(obj, p, None) if obj is not None else None
  if obj is None:
    continue
  meta = {"doc": doc_url(sym)}
  try:
    sig = str(inspect.signature(obj))
    meta["sig"] = f"{parts[-1]}{sig}"
  except Exception:
    pass
  doc = inspect.getdoc(obj) or ""
  lines = [l.strip() for l in doc.splitlines() if l.strip()]
  if lines:
    # Skip redundant signature first line if present
    first = lines[0]
    if "sig" not in meta and "(" in first and ")" in first and first.startswith(parts[-1]):
      meta["sig"] = first
      if len(lines) > 1:
        meta["desc"] = lines[1]
    else:
      meta["desc"] = first
  out[sym] = meta
print(json.dumps(out))
`;
  const proc = Bun.spawnSync(["python3", "-c", pyScript], {
    stdin: new TextEncoder().encode(JSON.stringify([...pySymbols])),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode === 0) {
    const pyData = JSON.parse(proc.stdout.toString()) as Record<string, EnrichedMeta>;
    for (const [sym, meta] of Object.entries(pyData)) {
      put("python", sym, meta);
    }
  }
}

// 5. Deterministic official doc URLs for Rust, OCaml, Haskell, Gleam, Grain, F#, C++
for (const c of concepts) {
  for (const e of c.langs.rust ?? []) {
    const [owner, method] = e.symbol.split("::");
    if (!owner || !method) continue;
    let doc: string | undefined;
    if (owner === "Iterator" || owner === "DoubleEndedIterator") {
      doc = `https://doc.rust-lang.org/std/iter/trait.${owner}.html#method.${method}`;
    } else if (owner === "Option") {
      doc = `https://doc.rust-lang.org/std/option/enum.Option.html#method.${method}`;
    } else if (owner === "Result") {
      doc = `https://doc.rust-lang.org/std/result/enum.Result.html#method.${method}`;
    } else if (owner === "Vec") {
      doc = `https://doc.rust-lang.org/std/vec/struct.Vec.html#method.${method}`;
    } else if (owner === "slice" || owner === "str" || owner === "char" || owner === "i64" || owner === "f64") {
      doc = `https://doc.rust-lang.org/std/primitive.${owner}.html#method.${method}`;
    } else if (owner === "BTreeMap" || owner === "BTreeSet" || owner === "HashMap" || owner === "HashSet" || owner === "VecDeque" || owner === "BinaryHeap") {
      doc = `https://doc.rust-lang.org/std/collections/struct.${owner}.html#method.${method}`;
    } else if (owner === "Ord") {
      doc = `https://doc.rust-lang.org/std/cmp/trait.Ord.html#method.${method}`;
    } else if (owner === "Ordering") {
      doc = `https://doc.rust-lang.org/std/cmp/enum.Ordering.html#method.${method}`;
    }
    if (doc) put("rust", e.symbol, { doc, lib: "std" });
  }

  for (const e of c.langs.ocaml ?? []) {
    const parts = e.symbol.split(".");
    if (parts.length === 2) {
      put("ocaml", e.symbol, {
        doc: `https://ocaml.org/manual/latest/api/${parts[0]}.html#VAL${parts[1]}`,
        lib: "Stdlib",
      });
    } else if (parts.length === 3 && parts[1] === "S") {
      put("ocaml", e.symbol, {
        doc: `https://ocaml.org/manual/latest/api/${parts[0]}.S.html#VAL${parts[2]}`,
        lib: "Stdlib",
      });
    } else if (parts.length === 1) {
      put("ocaml", e.symbol, {
        doc: `https://ocaml.org/manual/latest/api/Stdlib.html#VAL${parts[0]}`,
        lib: "Stdlib",
      });
    }
  }

  for (const e of c.langs.haskell ?? []) {
    const mod = (e.lib ?? "Data.List").replaceAll(".", "-");
    if (e.lib === "Data.List.Split") {
      put("haskell", e.symbol, {
        doc: `https://hackage.haskell.org/package/split/docs/Data-List-Split.html#v:${e.symbol}`,
      });
    } else if (e.lib === "Data.Map" || e.lib === "Data.Set") {
      put("haskell", e.symbol, {
        doc: `https://hackage.haskell.org/package/containers/docs/${mod}.html#v:${e.symbol}`,
      });
    } else {
      put("haskell", e.symbol, {
        doc: `https://hackage.haskell.org/package/base/docs/${mod}.html#v:${e.symbol}`,
      });
    }
  }

  for (const e of c.langs.gleam ?? []) {
    const [mod, fn] = e.symbol.split(".");
    if (mod && fn) {
      put("gleam", e.symbol, {
        doc: `https://hexdocs.pm/gleam_stdlib/gleam/${mod}.html#${fn}`,
        lib: "gleam_stdlib",
      });
    }
  }

  for (const e of c.langs.grain ?? []) {
    const [mod, fn] = e.symbol.split(".");
    if (mod && fn) {
      put("grain", e.symbol, {
        doc: `https://grain-lang.org/docs/stdlib/${mod.toLowerCase()}#${mod.toLowerCase()}${fn.toLowerCase()}`,
        lib: "stdlib",
      });
    }
  }

  for (const e of c.langs.fsharp ?? []) {
    const [mod, fn] = e.symbol.split(".");
    if (mod && fn) {
      put("fsharp", e.symbol, {
        doc: `https://fsharp.github.io/fsharp-core-docs/reference/fsharp-collections-${mod.toLowerCase()}module.html#${fn}`,
        lib: "FSharp.Core",
      });
    }
  }

  for (const e of c.langs.cpp ?? []) {
    const name = e.symbol.replace(/^std::/, "");
    const header = (e.lib ?? "<algorithm>").replace(/[<>]/g, "");
    put("cpp", e.symbol, {
      doc: `https://en.cppreference.com/w/cpp/${header}/${name}`,
    });
  }
}

mkdirSync(join(root, "data"), { recursive: true });
const outPath = join(root, "data", "enriched-sigs.json");
writeFileSync(outPath, JSON.stringify(byLang, null, 2) + "\n");

const summary = Object.entries(byLang)
  .map(([lang, entries]) => `${lang}:${Object.keys(entries).length}`)
  .join(", ");
console.log(`enriched ${outPath} (${summary})`);
