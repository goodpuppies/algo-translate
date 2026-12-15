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
const enrichedPath = join(root, "data", "enriched-sigs.json");
const distDir = join(root, "dist");
const byLangDir = join(distDir, "by-lang");

type EnrichedMeta = { sig?: string; desc?: string; doc?: string; lib?: string };
const enrichedByLang: Record<string, Record<string, EnrichedMeta>> = existsSync(enrichedPath)
  ? (JSON.parse(readFileSync(enrichedPath, "utf8")) as Record<string, Record<string, EnrichedMeta>>)
  : {};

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

    // Enrich all languages from data/enriched-sigs.json
    for (const [lang, entries] of Object.entries(mergedLangs)) {
      const table = enrichedByLang[lang];
      if (!table) continue;
      for (const e of entries) {
        const info = table[e.symbol];
        if (!info) continue;
        if (!e.sig && info.sig) e.sig = info.sig;
        if (!e.lib && info.lib) e.lib = info.lib;
        if (!e.doc && info.doc) e.doc = info.doc;
        if (!e.desc && info.desc) e.desc = info.desc;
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
  const bySymbol: TargetAliasIndex["bySymbol"] = Object.create(null);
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

// Build coverage report from data/stdlib-inventories.json
const invPath = join(root, "data", "stdlib-inventories.json");
if (existsSync(invPath)) {
  const invFile = JSON.parse(readFileSync(invPath, "utf8")) as {
    generatedAt: string;
    inventories: Record<
      string,
      {
        lang: string;
        label: string;
        source: string;
        modules: { name: string; scope?: string; docUrl?: string; symbols: string[] }[];
      }
    >;
  };

  // Map lang -> symbol -> conceptIds[]
  const coveredByLang = new Map<string, Map<string, string[]>>();
  const conceptCountsByLang: Record<string, number> = {};
  for (const c of allConcepts) {
    for (const [lang, entries] of Object.entries(c.langs)) {
      if (!entries || entries.length === 0) continue;
      conceptCountsByLang[lang] = (conceptCountsByLang[lang] ?? 0) + 1;
      let map = coveredByLang.get(lang);
      if (!map) {
        map = new Map();
        coveredByLang.set(lang, map);
      }
      for (const e of entries) {
        const list = map.get(e.symbol) ?? [];
        if (!list.includes(c.id)) list.push(c.id);
        map.set(e.symbol, list);
      }
    }
  }

  const languages = Object.values(invFile.inventories).map((inv) => {
    const symMap = coveredByLang.get(inv.lang) ?? new Map<string, string[]>();
    let totalSymbols = 0;
    let coveredSymbols = 0;
    const modules = inv.modules.map((mod) => {
      const covered: { symbol: string; concepts: string[] }[] = [];
      const missing: string[] = [];
      for (const sym of mod.symbols) {
        const hits = symMap.get(sym);
        if (hits && hits.length > 0) {
          covered.push({ symbol: sym, concepts: hits });
        } else {
          missing.push(sym);
        }
      }
      totalSymbols += mod.symbols.length;
      coveredSymbols += covered.length;
      return {
        name: mod.name,
        scope: mod.scope,
        docUrl: mod.docUrl,
        total: mod.symbols.length,
        covered: covered.length,
        percent: mod.symbols.length > 0 ? Math.round((covered.length / mod.symbols.length) * 1000) / 10 : 0,
        coveredItems: covered,
        missingItems: missing,
      };
    });
    return {
      lang: inv.lang,
      label: inv.label,
      source: inv.source,
      totalSymbols,
      coveredSymbols,
      percent: totalSymbols > 0 ? Math.round((coveredSymbols / totalSymbols) * 1000) / 10 : 0,
      modules,
    };
  });

  writeFileSync(
    join(distDir, "coverage.json"),
    JSON.stringify(
      {
        generatedAt,
        inventoryGeneratedAt: invFile.generatedAt,
        totalConcepts: allConcepts.length,
        conceptCountsByLang,
        languages,
      },
      null,
      2,
    ) + "\n",
  );
}

for (const asset of ["index.html", "workman.svg", "grain.svg"]) {
  const src = join(root, "web", asset);
  if (existsSync(src)) {
    copyFileSync(src, join(distDir, asset));
  }
}

console.log(
  `built ${allConcepts.length} concepts -> dist/concepts.json + dist/coverage.json + dist/index.html + ${writtenLangs} target indices in dist/by-lang/`,
);
