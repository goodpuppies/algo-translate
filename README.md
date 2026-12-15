# algo-translate

A maintained, CI-verified cross-language standard library and algorithm translation registry
(inspired by [codereport/hoogle-translate](https://github.com/codereport/hoogle-translate)).

Live site: **https://algotranslate.petplay.fi/** · Coverage dashboard: **https://algotranslate.petplay.fi/#coverage**

## What it does

1. **Canonical concept registry (`concepts/*.json`)**: Maps stable concepts (`seq.filter_map`,
   `seq.flat_map`, `str.starts_with`, `opt.unwrap_or`, `map.update`, ...) across languages
   (`workman`, `sml`, `ocaml`, `haskell`, `rust`, `js`, `python`, `gleam`, `grain`, `fsharp`,
   `scala`, `cpp`, `kotlin`, `swift`, `elixir`, `clojure`, plus harvested `hoogle-translate`
   equivalents).
2. **Automated CI verification (`bun run verify`)**:
   - **Workman**: verifies every `workman` symbol against `../wm-mini/docs/api-catalog.json`.
   - **JavaScript**: verifies built-in `Array.prototype`, `String.prototype`, `Map.prototype`,
     `Set.prototype`, `Math`, and global symbols directly against the JS runtime.
   - **Python**: verifies `builtins`, `str`, `list`, `dict`, `set`, `math`, `itertools`,
     `functools`, `collections.deque`, and `heapq` directly against `python3`.
3. **Target alias index generation (`bun run build`)**:
   - Emits `dist/concepts.json` and per-language search indices `dist/by-lang/<lang>.json`
     so documentation sites (such as Workman's) get instant, accurate cross-language symbol
     search (`mapPartial` -> `List.filterMap`, `unwrapOr` -> `Option.getOr`, etc.).
4. **Candidate suggester (`bun run suggest`)**:
   - Scans unmapped symbols in a language's API catalog and proposes concept matches by
     normalized type shape and name similarity.

## Commands

```sh
bun run build          # validate concepts/*.json and emit dist/ (concepts.json, coverage.json, index.html)
bun run verify         # verify symbols against real language stdlibs (Workman, JS, Python)
bun run enrich         # extract signatures, descriptions, and official doc links into data/enriched-sigs.json
bun run inventories    # refresh SML Basis, Grain stdlib, and Workman inventories in data/stdlib-inventories.json
bun run discover       # discover cross-language pairs by canonical type shape & stem
bun run suggest        # suggest concept mappings for unmapped Workman symbols
bun run import:hoogle  # merge additional synonyms from hoogle-translate/src/data.cljs
```
