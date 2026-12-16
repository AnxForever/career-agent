# Reactive Resume renderer provenance and rebuild

This package's vendor runtime is built from Reactive Resume sources at commit `e09a4a8a8a78f8499f929733b65ff5bbb613ef31` (upstream root version 6.1.1), with one separately recorded narrow font normalization patch. Template source files remain unmodified. It does not include the editor, database, authentication, application workspace or another frontend runtime.

Source repository: https://github.com/reactive-resume/reactive-resume

## What is distributed

- `vendor/runtime.mjs`: one backend Node ESM bundle. The upstream central template registry remains intact; the public adapter may expose only Bronzor, Leafish and Pikachu.
- `vendor/runtime.mjs.LEGAL.txt`: esbuild's linked legal comments. The bundle's trailing notice references this exact filename.
- `vendor/THIRD_PARTY_LICENSES.txt`: full license texts for 21 bundled/external npm packages. Packages whose tarball omits LICENSE use the official repository license at a fixed version commit.
- `vendor/LICENSE.reactive-resume`: upstream Reactive Resume MIT notice.
- `provenance/source-manifest.json`: raw Git blob SHA-256 for 277 source files, plus Git object IDs and the initial Windows checkout hashes.
- `provenance/vendor-provenance.json`: exact bundle input hashes, npm versions, license origins and all four distributed output hashes.
- `provenance/metafile.json`: esbuild's complete module graph.
- `provenance/build/`: the export entry, source-copy preparation, build/provenance helpers and frozen isolated lockfile. No npm install in the product workspace is needed to rebuild the vendor runtime.

The initial source acquisition inherited Windows Git `core.autocrlf=true`. Its source files differed from raw Git blobs only by LF→CRLF conversion. That history is retained in the source manifest rather than erased. Rebuilds explicitly set `core.autocrlf=false` and check every copied source against the raw Git blob SHA-256 before installing dependencies.

## Deliberate font normalization patch

`provenance/build/patches/noto-sc-weight-600.patch.json` changes only font registration in `packages/pdf/src/hooks/use-register-fonts.ts`: requested weight 600 remains 600 for the exact families `Noto Sans SC` and `Noto Serif SC`. Every other family and requested weight keeps upstream normalization. This allows the adapter's selected semibold heading to use the actual semibold font file rather than silently registering its bold 700 sibling. No template or layout source changes.

The preparation helper first copies the original sources and keeps the original 277 raw Git blob hashes intact. It then applies this exact source replacement only after a strict before-file SHA-256 check, checks a unique source match and the expected after-file SHA-256, and records the patch file SHA-256. Runtime provenance permits only the explicitly recorded before/after pair; any other source modification fails the build. `sourcePatches` in the generated vendor provenance records the applied patch. This edits the runtime source copy before esbuild; it does not perform string replacement on the compiled bundle.

## Runtime dependency boundary

The bundle retains `@formepdf/core@0.31.0` as an external dependency so its Node WASM engine can load its own packaged `pkg-node/forme_bg.wasm`. Its peer React graph was tested with React 19.3.1. Do not replace the Node import with the browser/worker engine initializer.

Upstream server font subsetting uses `harfbuzzjs@1.6.4`. Its WASM must remain resolvable as `harfbuzzjs/dist/harfbuzz-subset.wasm`, or be copied to `vendor/wasm/harfbuzz-subset.wasm`, matching upstream's first lookup. The adapter may instead load the exact bytes and use the exported `createFontSubsetter`/`createFontPreparer`, keeping the same subsetting implementation.

Fonts and document data are separate package-owned integration resources. This script rebuilds the vendor runtime and notices only; it does not change fonts or the public adapter.

## Rebuild without touching the product workspace

Requirements: Node, Git, network access, and writable D:. The renderer subset's bundle import/schema validation was actually verified on Node 24.14; upstream's full application declares Node 26.x, so this is not a claim about every upstream application module.

From the repository, run:

```powershell
node packages/reactive-resume-renderer/scripts/rebuild-vendor.mjs
```

The script creates a new `D:\codex-work\_tmp\rr-vendor-*` workspace (or `/mnt/d/codex-work/_tmp/rr-vendor-*` under WSL). It verifies existing ancestors resolve inside D:, redirects process-local temporary/cache/npm/Corepack/pnpm paths to that workspace, and performs no cleanup or global configuration changes. A custom `--workdir` must also resolve inside D: and must be new or empty.

The script sparse-fetches only the five source paths `packages/pdf`, `packages/schema`, `packages/fonts`, `packages/utils`, `packages/resume`, plus Git's root metadata. It creates a separate nearest pnpm workspace, bootstraps pnpm 10.12.3 under its D: cache (or accepts an existing `--pnpm-cli`), and installs with the checked-in frozen lockfile and lifecycle scripts disabled. Build tools are esbuild 0.25.12 and tsx 4.20.6. Generated font catalog, section title catalog and icon JSON are already in the fixed source and require no extra generation tooling.

Default behavior rebuilds in isolation and compares all four vendor artifact hashes. It leaves product files unchanged and retains the temporary workspace for review. To intentionally replace the vendor artifacts and generated provenance after reviewing a changed build, add `--write`. That option writes only `vendor/` and the generated files in `provenance/`; it does not modify root manifests, locks, adapter source, fonts or build output.

## Why the build has two interoperability choices

Untouched upstream source imported directly through Node/tsx fails when `@uiw/color-convert` is consumed through named ESM exports; its installed distribution is CommonJS. Bundling its CJS implementation resolves that without editing Reactive Resume.

css-tree's ESM entry uses `createRequire(import.meta.url)` for relative JSON data. Once bundled, that path refers to the output directory and breaks. The esbuild resolver selects css-tree's official CJS export, allowing those JSON files and mdn-data to be bundled. This is a build resolution adaptation, separate from the single font source patch above.

Both common and remaining Phosphor icon JSON are included. The esbuild metafile records their inputs, so no delayed icon download is needed by the Node bundle.

The output is initially built as `index.mjs`; distribution renames it to `runtime.mjs` and updates only the trailing linked-license comment. The output hash is recalculated after this rename. This filename/comment change does not modify template logic.

## License sources missing from npm tarballs

- Forme 0.31.0 core/react/shared: MIT, copyright 2026 Daniel Molitor; tag resolves to commit `a46ef40dda421ea51dc7770ee102f82b23d22cc9`.
  https://github.com/formepdf/forme/blob/a46ef40dda421ea51dc7770ee102f82b23d22cc9/LICENSE
- @uiw/color-convert 2.10.3: MIT, copyright 2021 uiw; annotated tag v2.10.3 peels to commit `89fa80e9bdd3bddd24ba1c002f585660d8cb6c53`.
  https://github.com/uiwjs/react-color/blob/89fa80e9bdd3bddd24ba1c002f585660d8cb6c53/LICENSE

Both downloaded license texts are hash checked during rebuild. esbuild legal comments are retained in addition to these full notices, not used as their replacement.
