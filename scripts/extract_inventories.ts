/**
 * Extracts full stdlib symbol inventories for SML Basis, Grain stdlib, and Workman
 * into `data/stdlib-inventories.json` so `scripts/build.ts` can compute accurate
 * module-by-module coverage without needing sibling repos or network access at build time.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface ModuleInventory {
  name: string;
  scope?: string;
  docUrl?: string;
  symbols: string[];
}

export interface LangInventory {
  lang: string;
  label: string;
  source: string;
  modules: ModuleInventory[];
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wmCatalogPath = join(root, "..", "wm-mini", "docs", "api-catalog.json");
const smlBasisDir = join(root, "..", "wm-mini", "research", "sml-basis-spec", "Basis");

const inventories: Record<string, LangInventory> = {};

// 1. Standard ML Basis Library
if (existsSync(smlBasisDir)) {
  const smlFiles: [string, string][] = [
    ["array.html", "Array"],
    ["array-slice.html", "ArraySlice"],
    ["bool.html", "Bool"],
    ["byte.html", "Byte"],
    ["char.html", "Char"],
    ["general.html", "General"],
    ["integer.html", "Int"],
    ["list.html", "List"],
    ["list-pair.html", "ListPair"],
    ["math.html", "Math"],
    ["option.html", "Option"],
    ["real.html", "Real"],
    ["string.html", "String"],
    ["string-cvt.html", "StringCvt"],
    ["substring.html", "Substring"],
    ["vector.html", "Vector"],
    ["vector-slice.html", "VectorSlice"],
    ["word.html", "Word"],
  ];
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

  const modules: ModuleInventory[] = [];
  for (const [file, structName] of smlFiles) {
    const full = join(smlBasisDir, file);
    if (!existsSync(full)) continue;
    const html = readFileSync(full, "utf8");
    const symSet = new Set<string>();
    for (const m of html.matchAll(valRe)) {
      const name = decodeHtml(m[2]);
      if (name) symSet.add(`${structName}.${name}`);
    }
    if (symSet.size > 0) {
      modules.push({
        name: structName,
        scope: "Basis",
        docUrl: `https://smlfamily.github.io/Basis/${file}`,
        symbols: [...symSet].sort(),
      });
    }
  }
  inventories.sml = {
    lang: "sml",
    label: "Standard ML Basis",
    source: "smlfamily.github.io/Basis",
    modules,
  };
}

// 2. Grain Standard Library (fetched from grain-lang/grain main/stdlib)
{
  const grainModules: [string, string][] = [
    ["array.gr", "Array"],
    ["bigint.gr", "BigInt"],
    ["buffer.gr", "Buffer"],
    ["bytes.gr", "Bytes"],
    ["char.gr", "Char"],
    ["float32.gr", "Float32"],
    ["float64.gr", "Float64"],
    ["int32.gr", "Int32"],
    ["int64.gr", "Int64"],
    ["json.gr", "Json"],
    ["list.gr", "List"],
    ["map.gr", "Map"],
    ["number.gr", "Number"],
    ["option.gr", "Option"],
    ["priorityqueue.gr", "PriorityQueue"],
    ["queue.gr", "Queue"],
    ["range.gr", "Range"],
    ["rational.gr", "Rational"],
    ["regex.gr", "Regex"],
    ["result.gr", "Result"],
    ["set.gr", "Set"],
    ["stack.gr", "Stack"],
    ["string.gr", "String"],
    ["uint32.gr", "Uint32"],
    ["uint64.gr", "Uint64"],
  ];

  const fetched = await Promise.all(
    grainModules.map(async ([file, modName]) => {
      const url = `https://raw.githubusercontent.com/grain-lang/grain/main/stdlib/${file}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const src = await res.text();
      const symSet = new Set<string>();
      for (const line of src.split(/\r?\n/)) {
        const m = line.match(/^provide\s+let\s+(?:rec\s+)?([A-Za-z_][A-Za-z0-9_]*)\b/);
        if (m) symSet.add(`${modName}.${m[1]}`);
      }
      if (symSet.size === 0) return null;
      return {
        name: modName,
        scope: "stdlib",
        docUrl: `https://grain-lang.org/docs/stdlib/${modName.toLowerCase()}`,
        symbols: [...symSet].sort(),
      } satisfies ModuleInventory;
    }),
  );

  const modules = fetched.filter((m): m is ModuleInventory => m !== null);
  inventories.grain = {
    lang: "grain",
    label: "Grain stdlib",
    source: "github.com/grain-lang/grain/tree/main/stdlib",
    modules,
  };
}

// 3. Workman std & basis
if (existsSync(wmCatalogPath)) {
  const catalog = JSON.parse(readFileSync(wmCatalogPath, "utf8")) as {
    modules: {
      name: string;
      slug: string;
      scope: string;
      values: { name: string }[];
    }[];
  };
  const modules: ModuleInventory[] = [];
  for (const mod of catalog.modules) {
    const syms = [...new Set(mod.values.map((v) => `${mod.name}.${v.name}`))].sort();
    if (syms.length === 0) continue;
    modules.push({
      name: mod.name,
      scope: mod.scope,
      docUrl: `https://workman.petplay.fi/#/api/${mod.slug}`,
      symbols: syms,
    });
  }
  inventories.workman = {
    lang: "workman",
    label: "Workman std & basis",
    source: "workman.petplay.fi/#/api",
    modules,
  };
}

mkdirSync(join(root, "data"), { recursive: true });
const outPath = join(root, "data", "stdlib-inventories.json");
writeFileSync(
  outPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), inventories }, null, 2) + "\n",
);

for (const inv of Object.values(inventories)) {
  const total = inv.modules.reduce((acc, m) => acc + m.symbols.length, 0);
  console.log(`[${inv.lang}] ${inv.modules.length} modules, ${total} symbols`);
}
