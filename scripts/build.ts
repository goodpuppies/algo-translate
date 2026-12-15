/**
 * Validates `concepts/*.json`, merges `data/hoogle-translate.json` enrichments,
 * and emits `dist/concepts.json` + `dist/by-lang/<lang>.json`.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  shortSymbolName,
  validateConcept,
  type Concept,
  type ConceptFile,
  type LangEntry,
  type TargetAliasIndex,
} from "../src/schema.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const conceptsDir = join(root, "concepts");
const hooglePath = join(root, "data", "hoogle-translate.json");
const wmCatalogPath = join(root, "..", "wm-mini", "docs", "api-catalog.json");
const smlBasisDir = join(root, "..", "wm-mini", "research", "sml-basis-spec", "Basis");
const distDir = join(root, "dist");
const byLangDir = join(distDir, "by-lang");

// Load optional Workman API catalog for live signatures, descriptions, and doc links
const wmInfo = new Map<string, { sig: string; desc?: string; doc: string; lib: string }>();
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
      wmInfo.set(`${mod.name}.${v.name}`, {
        sig: v.signature,
        desc: v.doc?.description?.split("\n")[0],
        doc: `https://workman.petplay.fi/#/api/${mod.slug}/${encodeURIComponent(v.name)}`,
        lib: mod.scope,
      });
    }
  }
}

// Load optional SML Basis spec HTML for exact SML signatures and official doc links
const smlInfo = new Map<string, { sig: string; doc: string; lib: string }>();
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
      const anchor = m[1];
      const name = decodeHtml(m[2]);
      const sig = decodeHtml(m[3]);
      smlInfo.set(`${structName}.${name}`, {
        sig,
        doc: `https://smlfamily.github.io/Basis/${file}#${anchor}`,
        lib: "Basis",
      });
    }
  }
}

const enrichedFallbackPath = join(root, "data", "enriched-sigs.json");
if (wmInfo.size > 0 || smlInfo.size > 0) {
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(
    enrichedFallbackPath,
    JSON.stringify(
      {
        workman: Object.fromEntries(wmInfo),
        sml: Object.fromEntries(smlInfo),
      },
      null,
      2,
    ) + "\n",
  );
} else if (existsSync(enrichedFallbackPath)) {
  const cached = JSON.parse(readFileSync(enrichedFallbackPath, "utf8")) as {
    workman?: Record<string, { sig: string; desc?: string; doc: string; lib: string }>;
    sml?: Record<string, { sig: string; doc: string; lib: string }>;
  };
  for (const [k, v] of Object.entries(cached.workman ?? {})) wmInfo.set(k, v);
  for (const [k, v] of Object.entries(cached.sml ?? {})) smlInfo.set(k, v);
}

const hoogleGroups: Record<string, Record<string, LangEntry[]>> = existsSync(hooglePath)
  ? (JSON.parse(readFileSync(hooglePath, "utf8")) as { groups: Record<string, Record<string, LangEntry[]>> }).groups
  : {};

const conceptFiles = readdirSync(conceptsDir)
  .filter((f) => f.endsWith(".json"))
  .sort();

const allConcepts: Concept[] = [];
const seenIds = new Set<string>();
const errors: string[] = [];

for (const file of conceptFiles) {
  const parsed = JSON.parse(readFileSync(join(conceptsDir, file), "utf8")) as ConceptFile;
  for (const concept of parsed.concepts) {
    errors.push(...validateConcept(concept, file));
    if (seenIds.has(concept.id)) {
      errors.push(`${file}: duplicate concept id "${concept.id}"`);
    }
    seenIds.add(concept.id);

    // Clone and merge hoogle-translate entries if linked by hoogleTranslateId
    const mergedLangs: Record<string, LangEntry[]> = {};
    for (const [lang, entries] of Object.entries(concept.langs)) {
      mergedLangs[lang] = entries.map((e) => ({ ...e }));
    }
    if (concept.hoogleTranslateId !== undefined) {
      const extra = hoogleGroups[String(concept.hoogleTranslateId)];
      if (extra) {
        for (const [lang, entries] of Object.entries(extra)) {
          mergedLangs[lang] ??= [];
          const existingShort = new Set(
            mergedLangs[lang].map((e) => shortSymbolName(e.symbol).toLowerCase()),
          );
          for (const entry of entries) {
            const short = shortSymbolName(entry.symbol).toLowerCase();
            if (!existingShort.has(short)) {
              mergedLangs[lang].push({ ...entry });
              existingShort.add(short);
            }
          }
        }
      }
    }

    // Enrich Workman & SML entries with real signatures, descriptions, and doc links
    for (const e of mergedLangs.workman ?? []) {
      const info = wmInfo.get(e.symbol);
      if (info) {
        e.sig ??= info.sig;
        e.lib ??= info.lib;
        e.doc ??= info.doc;
        if (!e.desc && info.desc) e.desc = info.desc;
      }
    }
    for (const e of mergedLangs.sml ?? []) {
      const info = smlInfo.get(e.symbol);
      if (info) {
        e.sig ??= info.sig;
        e.lib ??= info.lib;
        e.doc ??= info.doc;
      }
    }

    allConcepts.push({ ...concept, langs: mergedLangs });
  }
}

if (errors.length > 0) {
  for (const err of errors) console.error(`ERROR: ${err}`);
  process.exit(1);
}

mkdirSync(byLangDir, { recursive: true });
const generatedAt = new Date().toISOString();

writeFileSync(
  join(distDir, "concepts.json"),
  JSON.stringify({ generatedAt, count: allConcepts.length, concepts: allConcepts }, null, 2) + "\n",
);

// Build target alias index for every language that appears in concepts
const allLangs = new Set<string>();
for (const c of allConcepts) {
  for (const lang of Object.keys(c.langs)) allLangs.add(lang);
}

let writtenLangs = 0;
for (const target of [...allLangs].sort()) {
  const bySymbol: TargetAliasIndex["bySymbol"] = {};
  let conceptCount = 0;

  for (const c of allConcepts) {
    const targetEntries = c.langs[target];
    if (!targetEntries || targetEntries.length === 0) continue;
    conceptCount++;

    const equivalents: Record<string, string[]> = {};
    for (const [lang, entries] of Object.entries(c.langs)) {
      if (lang === target) continue;
      equivalents[lang] = entries.map((e) => e.symbol);
    }

    for (const te of targetEntries) {
      const ownShort = shortSymbolName(te.symbol).toLowerCase();
      const aliasSet = new Set<string>();
      for (const [lang, entries] of Object.entries(c.langs)) {
        if (lang === target) continue;
        for (const e of entries) {
          const short = shortSymbolName(e.symbol);
          if (short && short.toLowerCase() !== ownShort) {
            aliasSet.add(short);
          }
          for (const a of e.aliases ?? []) {
            if (a.toLowerCase() !== ownShort) aliasSet.add(a);
          }
        }
      }
      for (const a of te.aliases ?? []) {
        if (a.toLowerCase() !== ownShort) aliasSet.add(a);
      }

      const existing = bySymbol[te.symbol];
      if (existing) {
        const merged = new Set([...existing.aliases, ...aliasSet]);
        existing.aliases = [...merged].sort((a, b) => a.localeCompare(b));
      } else {
        bySymbol[te.symbol] = {
          conceptId: c.id,
          summary: c.summary,
          aliases: [...aliasSet].sort((a, b) => a.localeCompare(b)),
          equivalents,
        };
      }
    }
  }

  if (conceptCount >= 5) {
    const index: TargetAliasIndex = {
      target,
      generatedAt,
      conceptCount,
      bySymbol,
    };
    writeFileSync(join(byLangDir, `${target}.json`), JSON.stringify(index, null, 2) + "\n");
    writtenLangs++;
  }
}

for (const asset of ["index.html", "workman.svg"]) {
  const src = join(root, "web", asset);
  if (existsSync(src)) {
    copyFileSync(src, join(distDir, asset));
  }
}

console.log(
  `built ${allConcepts.length} concepts -> dist/concepts.json + dist/index.html + ${writtenLangs} target indices in dist/by-lang/`,
);
