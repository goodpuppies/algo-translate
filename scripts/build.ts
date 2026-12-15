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
const distDir = join(root, "dist");
const byLangDir = join(distDir, "by-lang");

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

const webIndex = join(root, "web", "index.html");
if (existsSync(webIndex)) {
  copyFileSync(webIndex, join(distDir, "index.html"));
}

console.log(
  `built ${allConcepts.length} concepts -> dist/concepts.json + dist/index.html + ${writtenLangs} target indices in dist/by-lang/`,
);
