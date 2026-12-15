/**
 * Automatic cross-language concept discovery using:
 * 1. Currying- & parameter-order-independent canonical type shapes (including Result unwrapping)
 * 2. Morphological stem normalization
 *
 * Extracts real signatures from:
 * - Workman (`../wm-mini/docs/api-catalog.json`)
 * - Standard ML Basis (`../wm-mini/research/sml-basis-spec/Basis/*.html`)
 *
 *   bun scripts/discover.ts
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonicalTypeShapes, normalizeStem } from "../src/type_shape.ts";
import type { Concept } from "../src/schema.ts";

interface DiscoveredSymbol {
  lang: "workman" | "sml";
  symbol: string;
  module: string;
  name: string;
  rawSig: string;
  stem: string;
  shapes: string[];
}

const root = resolve(import.meta.dir, "..");
const wmCatalogPath = join(root, "..", "wm-mini", "docs", "api-catalog.json");
const smlBasisDir = join(root, "..", "wm-mini", "research", "sml-basis-spec", "Basis");
const distConceptsPath = join(root, "dist", "concepts.json");

function loadWorkmanSymbols(): DiscoveredSymbol[] {
  const catalog = JSON.parse(readFileSync(wmCatalogPath, "utf8")) as {
    modules: { name: string; values: { name: string; signature: string }[] }[];
  };
  const out: DiscoveredSymbol[] = [];
  for (const mod of catalog.modules) {
    for (const v of mod.values) {
      const shapes = canonicalTypeShapes(v.signature, "wm");
      if (!shapes) continue;
      out.push({
        lang: "workman",
        symbol: `${mod.name}.${v.name}`,
        module: mod.name,
        name: v.name,
        rawSig: v.signature,
        stem: normalizeStem(v.name),
        shapes: shapes.unwrapped ? [shapes.exact, shapes.unwrapped] : [shapes.exact],
      });
    }
  }
  return out;
}

const SML_FILE_TO_STRUCT: Record<string, string> = {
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

function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function loadSmlSymbols(): DiscoveredSymbol[] {
  if (!existsSync(smlBasisDir)) return [];
  const out: DiscoveredSymbol[] = [];
  for (const [file, structName] of Object.entries(SML_FILE_TO_STRUCT)) {
    const full = join(smlBasisDir, file);
    if (!existsSync(full)) continue;
    const html = readFileSync(full, "utf8");
    const valRe = /<B>val<\/B>&nbsp;<A NAME="SIG:[^"]+:VAL:SPEC"[^>]*>([^<]+)<\/A>&nbsp;<B>:<\/B>&nbsp;([^\n]+)<BR>/g;
    for (const match of html.matchAll(valRe)) {
      const name = decodeHtml(match[1]);
      if (!/^[A-Za-z_][A-Za-z0-9_']*$/.test(name)) continue;
      const rawSig = decodeHtml(match[2]);
      const shapes = canonicalTypeShapes(rawSig, "sml");
      if (!shapes) continue;
      out.push({
        lang: "sml",
        symbol: `${structName}.${name}`,
        module: structName,
        name,
        rawSig,
        stem: normalizeStem(name),
        shapes: [shapes.exact],
      });
    }
  }
  return out;
}

const existingWmMapped = new Set<string>();
if (existsSync(distConceptsPath)) {
  const { concepts } = JSON.parse(readFileSync(distConceptsPath, "utf8")) as { concepts: Concept[] };
  for (const c of concepts) {
    for (const e of c.langs.workman ?? []) existingWmMapped.add(e.symbol);
  }
}

const wmSyms = loadWorkmanSymbols();
const smlSyms = loadSmlSymbols();

// Index SML symbols by canonical type shape
const smlByShape = new Map<string, DiscoveredSymbol[]>();
for (const sym of smlSyms) {
  for (const sh of sym.shapes) {
    const list = smlByShape.get(sh) ?? [];
    list.push(sym);
    smlByShape.set(sh, list);
  }
}

const highConfidence: { wm: DiscoveredSymbol; sml: DiscoveredSymbol; reason: string; shape: string }[] = [];
const uniqueTypeOnly: { wm: DiscoveredSymbol; sml: DiscoveredSymbol; shape: string }[] = [];

for (const wm of wmSyms) {
  const seenSml = new Set<string>();
  for (const sh of wm.shapes) {
    const candidates = smlByShape.get(sh) ?? [];
    for (const sml of candidates) {
      if (seenSml.has(sml.symbol)) continue;
      if (wm.stem === sml.stem) {
        seenSml.add(sml.symbol);
        highConfidence.push({ wm, sml, reason: "shape + stem", shape: sh });
      } else if (candidates.length === 1 && wm.module.toLowerCase().startsWith(sml.module.toLowerCase())) {
        seenSml.add(sml.symbol);
        uniqueTypeOnly.push({ wm, sml, shape: sh });
      }
    }
  }
}

const unmappedHigh = highConfidence.filter((m) => !existingWmMapped.has(m.wm.symbol));
const unmappedUnique = uniqueTypeOnly.filter((m) => !existingWmMapped.has(m.wm.symbol));

console.log(`Scanned ${wmSyms.length} Workman functions & ${smlSyms.length} SML Basis functions.`);
console.log(
  `Auto-matched ${highConfidence.length} high-confidence pairs (shape + stem) and ${uniqueTypeOnly.length} unique-shape module pairs.`,
);
console.log(`\nNew unmapped high-confidence discoveries (${unmappedHigh.length}):`);
for (const m of unmappedHigh.slice(0, 35)) {
  console.log(`  ${m.wm.symbol}  <->  ${m.sml.symbol}   [${m.shape}]`);
}
if (unmappedUnique.length > 0) {
  console.log(`\nNew unmapped unique-type-shape discoveries (${unmappedUnique.length}):`);
  for (const m of unmappedUnique.slice(0, 20)) {
    console.log(`  ${m.wm.symbol}  <->  ${m.sml.symbol}   [${m.shape}]`);
  }
}
