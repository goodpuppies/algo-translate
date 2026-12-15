export interface LangEntry {
  /** Primary symbol name, e.g. "List.filterMap", "Iterator::filter_map", "Array.prototype.flatMap" */
  symbol: string;
  /** Optional module/library qualifier, e.g. "std", "Data.List", "itertools" */
  lib?: string;
  /** Optional language-specific type signature (auto-enriched at build time when available) */
  sig?: string;
  /** Optional short description */
  desc?: string;
  /** Optional documentation URL */
  doc?: string;
  /** Optional extra search terms specific to this language */
  aliases?: string[];
}

export interface Concept {
  /** Stable dot-separated identifier, e.g. "seq.filter_map", "str.starts_with" */
  id: string;
  /** Human-readable short summary */
  summary: string;
  /** Domain category, e.g. "seq", "option_result", "string", "map_set", "queue_heap", "math" */
  category: string;
  /** Canonical polymorphic type shape for candidate matching */
  signature?: string;
  /** Optional corresponding AlgoId from codereport/hoogle-translate */
  hoogleTranslateId?: number;
  /** Per-language mappings keyed by lowercase language id */
  langs: Record<string, LangEntry[]>;
}

export interface ConceptFile {
  category: string;
  concepts: Concept[];
}

export interface TargetAliasRecord {
  conceptId: string;
  summary: string;
  /** Deduplicated cross-language names (excluding the target's own short name) */
  aliases: string[];
  /** Equivalent symbols grouped by source language */
  equivalents: Record<string, string[]>;
}

export interface TargetAliasIndex {
  target: string;
  generatedAt: string;
  conceptCount: number;
  /** Keyed by target symbol, e.g. "List.filterMap" */
  bySymbol: Record<string, TargetAliasRecord>;
}

/** Extracts the unqualified leaf name from a qualified symbol like `List.filterMap` or `Iterator::filter_map`. */
export function shortSymbolName(symbol: string): string {
  const cleaned = symbol.replace(/\*$/, "").trim();
  const byDot = cleaned.split(".").pop() ?? cleaned;
  const byColon = byDot.split("::").pop() ?? byDot;
  return byColon;
}

export function validateConcept(c: Concept, sourceFile: string): string[] {
  const errors: string[] = [];
  if (!c.id || !/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(c.id)) {
    errors.push(`${sourceFile}: invalid concept id "${c.id}"`);
  }
  if (!c.summary || c.summary.trim().length === 0) {
    errors.push(`${sourceFile}: concept "${c.id}" missing summary`);
  }
  if (!c.langs || Object.keys(c.langs).length === 0) {
    errors.push(`${sourceFile}: concept "${c.id}" has no language entries`);
  }
  for (const [lang, entries] of Object.entries(c.langs ?? {})) {
    if (!Array.isArray(entries) || entries.length === 0) {
      errors.push(`${sourceFile}: concept "${c.id}" lang "${lang}" must be a non-empty array`);
      continue;
    }
    for (const entry of entries) {
      if (!entry.symbol || typeof entry.symbol !== "string") {
        errors.push(`${sourceFile}: concept "${c.id}" lang "${lang}" entry missing symbol`);
      }
    }
  }
  return errors;
}
