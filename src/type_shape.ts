/**
 * Order-independent, currying-independent canonical type-shape normalizer and
 * morphological stem normalizer for cross-language algorithm discovery.
 *
 * Handles:
 * - Curried (`a -> b -> c`) vs tupled (`(a, b) -> c` / `a * b -> c`)
 * - Data-first (Workman/SubML) vs data-last (SML/Haskell) via sorted parameter multisets
 * - Fallible return unwrapping (`Result<T, E>` also produces unwrapped shape `T`)
 */

const STEM_SYNONYMS: Readonly<Record<string, string>> = {
  // List / sequence verbs & nouns
  app: "foreach",
  appi: "foreachi",
  iter: "foreach",
  iteri: "foreachi",
  each: "foreach",
  foreach: "foreach",
  foldl: "foldleft",
  foldli: "foldlefti",
  foldleft: "foldleft",
  foldlefti: "foldlefti",
  reduce: "foldleft",
  foldr: "foldright",
  foldri: "foldrighti",
  foldright: "foldright",
  foldrighti: "foldrighti",
  reduceright: "foldright",
  mappartial: "filtermap",
  mapmaybe: "filtermap",
  filtermap: "filtermap",
  choose: "filtermap",
  compactmap: "filtermap",
  concatmap: "flatmap",
  flatmap: "flatmap",
  hd: "head",
  first: "head",
  head: "head",
  tl: "tail",
  rest: "tail",
  tail: "tail",
  rev: "reverse",
  reversed: "reverse",
  reverse: "reverse",
  revappend: "reverseappend",
  reverseappend: "reverseappend",
  null: "isempty",
  empty: "isempty",
  isempty: "isempty",
  nth: "at",
  sub: "at",
  get: "at",
  at: "at",
  len: "length",
  size: "length",
  length: "length",
  any: "exists",
  some: "exists",
  exists: "exists",
  every: "all",
  forall: "all",
  all: "all",
  getopt: "getor",
  unwrapor: "getor",
  withdefault: "getor",
  defaultvalue: "getor",
  getor: "getor",
  andthen: "andthen",
  bind: "andthen",
  startswith: "isprefix",
  isprefix: "isprefix",
  isprefixof: "isprefix",
  hasprefix: "isprefix",
  endswith: "issuffix",
  issuffix: "issuffix",
  issuffixof: "issuffix",
  hassuffix: "issuffix",
  contains: "issubstring",
  includes: "issubstring",
  issubstring: "issubstring",
  isinfixof: "issubstring",
  join: "concatwith",
  concatwith: "concatwith",
  strip: "trim",
  trimspace: "trim",
  trim: "trim",
  lstrip: "trimstart",
  trimleft: "trimstart",
  trimstart: "trimstart",
  rstrip: "trimend",
  trimright: "trimend",
  trimend: "trimend",
  removeprefix: "stripprefix",
  stripprefix: "stripprefix",
  removesuffix: "stripsuffix",
  stripsuffix: "stripsuffix",
  splitlines: "lines",
  lines: "lines",
  replaceall: "replace",
  replace: "replace",
  skip: "drop",
  drop: "drop",
  skipwhile: "dropwhile",
  dropwhile: "dropwhile",
  replicate: "repeat",
  repeat: "repeat",
  chunksof: "chunks",
  chunks: "chunks",
  sliding: "windows",
  windowed: "windows",
  windows: "windows",
  dedup: "dedup",
  dedupby: "dedup",
  uniq: "dedup",
  unique: "dedup",
  sort: "sort",
  sortby: "sort",
  sorted: "sort",
  scan: "scanleft",
  scanl: "scanleft",
  scanleft: "scanleft",
  position: "findindex",
  indexof: "findindex",
  findindex: "findindex",
  zipwith: "zipwith",
  map2: "zipwith",
};

export function normalizeStem(name: string): string {
  // Strip trailing width suffixes like `length32` -> `length`, `at32` -> `at`
  const base = name.replace(/32$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return STEM_SYNONYMS[base] ?? base;
}

function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "<" || ch === "{" || ch === "[") {
      depth++;
    } else if (ch === ")" || ch === "}" || ch === "]" || (ch === ">" && text[i - 1] !== "-")) {
      depth--;
    } else if (depth === 0 && text.startsWith(sep, i)) {
      parts.push(text.slice(start, i).trim());
      i += sep.length - 1;
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function stripOuterParens(s: string): string {
  let cur = s.trim();
  while (cur.startsWith("(") && cur.endsWith(")")) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < cur.length; i++) {
      const ch = cur[i];
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0 && i < cur.length - 1) {
          wrapsAll = false;
          break;
        }
      }
    }
    if (!wrapsAll) break;
    cur = cur.slice(1, -1).trim();
  }
  return cur;
}

function stripParamNames(s: string): string {
  // Strip `name: Type` prefixes in Workman named parameter signatures while leaving `->` intact.
  const parts = splitTopLevel(s, ",");
  return parts
    .map((p) => {
      const colon = p.indexOf(":");
      if (colon > 0 && /^[A-Za-z_$][A-Za-z0-9_]*$/.test(p.slice(0, colon).trim())) {
        return p.slice(colon + 1).trim();
      }
      return p;
    })
    .join(", ");
}

function canonicalizeAtom(raw: string, dialect: "wm" | "sml"): string {
  let s = stripOuterParens(raw).replace(/!/g, "").trim();

  // Arrow inside a parameter (callback function type)
  const arrows = splitTopLevel(s, "->");
  if (arrows.length > 1) {
    const res = canonicalizeAtom(arrows[arrows.length - 1], dialect);
    const paramParts: string[] = [];
    for (let i = 0; i < arrows.length - 1; i++) {
      paramParts.push(...extractTupleItems(arrows[i], dialect));
    }
    const normParams = paramParts.map((p) => canonicalizeAtom(p, dialect)).sort();
    return `(${normParams.join(", ")})->${res}`;
  }

  // Tuples
  const tupleSep = dialect === "sml" ? "*" : ",";
  const tupleItems = splitTopLevel(s, tupleSep);
  if (tupleItems.length > 1) {
    return `(${tupleItems.map((x) => canonicalizeAtom(x, dialect)).join(", ")})`;
  }

  // SML postfix type constructors: `'a list`, `'a option`, `'a vector`, `('a * 'b) list`
  if (dialect === "sml") {
    const postfix = s.match(/^(.+?)\s+(list|option|vector|slice)$/);
    if (postfix) {
      const inner = canonicalizeAtom(postfix[1], "sml");
      const ctor = postfix[2];
      if (ctor === "list") return `Seq<${inner}>`;
      if (ctor === "option") return `Opt<${inner}>`;
      if (ctor === "vector") return `Vec<${inner}>`;
      if (ctor === "slice") return `Slice<${inner}>`;
    }
  }

  // Workman generic applications: `List<T>`, `Option<U>`, `Result<T, E>`, `Vector<T>`
  const lt = s.indexOf("<");
  if (lt > 0 && s.endsWith(">")) {
    const head = s.slice(0, lt).trim().split(".").pop()!;
    const args = splitTopLevel(s.slice(lt + 1, -1), ",").map((a) => canonicalizeAtom(a, dialect));
    if (head === "List") return `Seq<${args.join(", ")}>`;
    if (head === "Option") return `Opt<${args.join(", ")}>`;
    if (head === "Result") return `Res<${args.join(", ")}>`;
    if (head === "Vector" || head === "Word8Vector") return `Vec<${args.join(", ")}>`;
    if (head === "VectorSlice" || head === "Word8VectorSlice") return `Slice<${args.join(", ")}>`;
    if (head === "Map") return `Map<${args.join(", ")}>`;
    if (head === "Set") return `Set<${args.join(", ")}>`;
    if (head === "Queue") return `Queue<${args.join(", ")}>`;
    if (head === "Heap") return `Heap<${args.join(", ")}>`;
    return `${head}<${args.join(", ")}>`;
  }

  // Scalar / primitive / type variable normalization
  const leaf = s.split(".").pop() ?? s;
  if (/^'?[a-z]$/.test(leaf) || /^''[a-z]$/.test(leaf) || /^[A-Z]$/.test(leaf) || /^T\d+$/.test(leaf)) {
    return `$VAR:${leaf.replace(/^'+/, "")}`;
  }
  const lower = leaf.toLowerCase();
  if (lower === "int" || lower === "int32" || lower === "int64" || lower === "largeint") return "Int";
  if (lower === "real" || lower === "real32" || lower === "real64" || lower === "largereal") return "Float";
  if (lower === "word" || lower === "word8" || lower === "word16" || lower === "word32" || lower === "word64") return "Word";
  if (lower === "string" || lower === "text") return "Str";
  if (lower === "char" || lower === "byte") return "Char";
  if (lower === "bool") return "Bool";
  if (lower === "order") return "Ord";
  if (lower === "void" || lower === "unit" || lower === "()") return "Unit";
  if (lower === "vector" || lower === "word8vector") return "Vec<Word>";
  if (lower === "slice") return "Slice<Word>";
  return leaf;
}

function extractTupleItems(segment: string, dialect: "wm" | "sml"): string[] {
  const inner = stripOuterParens(segment);
  if (!inner || inner === "()" || inner === "Void" || inner === "unit") return [];
  const cleaned = dialect === "wm" ? stripParamNames(inner) : inner;
  const sep = dialect === "sml" ? "*" : ",";
  const parts = splitTopLevel(cleaned, sep);
  return parts.length > 1 ? parts : [cleaned];
}

function alphaRenameVars(shape: string): string {
  const map = new Map<string, string>();
  return shape.replace(/\$VAR:[A-Za-z0-9_]+/g, (token) => {
    const existing = map.get(token);
    if (existing) return existing;
    const next = `V${map.size}`;
    map.set(token, next);
    return next;
  });
}

export interface TypeShapes {
  /** Exact canonical shape, order- and currying-independent */
  exact: string;
  /** If return type is `Res<R, E>`, the unwrapped shape `... -> R` (matches raising languages like SML) */
  unwrapped?: string;
}

export function canonicalTypeShapes(rawSignature: string, dialect: "wm" | "sml"): TypeShapes | null {
  const cleaned = rawSignature.replace(/\s+where\s+[\s\S]*$/, "").replace(/!/g, "").trim();
  const arrows = splitTopLevel(cleaned, "->");
  if (arrows.length < 2) return null;

  const resultRaw = arrows[arrows.length - 1];
  const params: string[] = [];
  for (let i = 0; i < arrows.length - 1; i++) {
    params.push(...extractTupleItems(arrows[i], dialect));
  }

  const normParams = params.map((p) => canonicalizeAtom(p, dialect)).sort();
  const normResult = canonicalizeAtom(resultRaw, dialect);
  const exact = alphaRenameVars(`[${normParams.join(", ")}] -> ${normResult}`);

  let unwrapped: string | undefined;
  if (normResult.startsWith("Res<") && normResult.endsWith(">")) {
    const resArgs = splitTopLevel(normResult.slice(4, -1), ",");
    if (resArgs.length >= 1) {
      unwrapped = alphaRenameVars(`[${normParams.join(", ")}] -> ${resArgs[0]}`);
    }
  }
  return unwrapped ? { exact, unwrapped } : { exact };
}
