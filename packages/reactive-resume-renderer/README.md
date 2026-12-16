# Reactive Resume PDF renderer

Backend-only adapter for the original **Bronzor**, **Leafish** and **Pikachu**
templates from Reactive Resume commit
`e09a4a8a8a78f8499f929733b65ff5bbb613ef31` (6.1.1). No editor, account system,
frontend runtime or AI provider is included.

The vendored runtime retains the upstream template components, semantic document
tree, schema and Forme layout repairs. One documented, reproducible font policy
patch preserves real 600-weight requests for Noto Sans SC and Noto Serif SC;
other CJK families keep the upstream normalization. It is a generated bundle,
not a reimplementation of the template appearance. Its sources and third-party
licenses are recorded under `provenance/` and `vendor/`.

## Runtime

- Node 24 or newer; tested with Node 24.14.0 on Windows.
- `@formepdf/core@0.31.0` retains its own `pkg-node` WASM resource.
- `harfbuzzjs@1.6.4` retains `dist/harfbuzz-subset.wasm` for font subsetting.
- Nine packaged font faces: Noto Sans SC 400/600/700, Noto Sans 400/700,
  Noto Serif SC 600/700 and Noto Serif 400/700. The Latin
  fallback is required by the original renderer even when the selected family is
  Noto Sans SC. Every font is verified against its recorded SHA-256 before use.
- Font URLs are identifiers only. The adapter reads fixed local resources and
  never falls back to downloading a missing font.

The MIT license of this adapter does not replace upstream or font licenses.
Reactive Resume and Forme are MIT; the Noto fonts retain their OFL notices.

## Interfaces

`getDefaultResumeData(template?)` clones the real upstream default document and
selects a per-template Chinese font profile. Geometry, hierarchy and accent colors
are measured from the official gallery PDFs; they are adaptations rather than
unpublished official preset metadata. Body text stays at 10 pt or above. Pikachu
uses Noto Serif SC headings to preserve the original serif role.
`parseResumeData(value)` uses the pinned upstream schema and date normalization.

`renderReactiveResume({ template, data })` returns PDF bytes, the actual page count,
the semantic page map and diagnostics. It rejects unsupported templates, pictures,
missing fonts, missing glyphs and reported layout defects. It is intended to run
inside the bounded worker, rather than directly in an API request process.

Resolve `@yamlresume/reactive-resume-renderer/worker` and start a **bounded Node
child process**. Write one JSON request to stdin:

```json
{ "template": "bronzor", "data": "<structured ResumeData object>" }
```

The worker accepts at most 1 MiB of JSON and writes only raw PDF bytes to stdout
after all checks pass. Failures write the constant `resume_renderer_failed` to
stderr and exit with code 1. Output is limited to 12 MiB and 64 pages. The parent
must enforce execution time, process memory, concurrency, output limits, a clean
environment and a D-drive temporary cwd. The worker rejects remote images and
replaces `fetch` with a rejecting function. It does not implement an OS sandbox.
`disabled` and unsupported isolation modes must be enforced by the parent without
silently falling back to a native process.

The worker loads resources relative to its package, never the cwd, host font
directory or caller-provided resource paths.

## Build and verification

From the workspace, run `pnpm --filter @yamlresume/reactive-resume-renderer build`
and then its `test` script. The normal build resolves TypeScript and esbuild from
installed package/workspace dependencies. It does not access `.data` or fetch
upstream sources. The vendor rebuild script separately pins and checks the
upstream source and dependency snapshot.

Real synthetic Chinese rendering has been checked in all three templates:
regular samples were one page and long samples retained all 55 test bullets and
their end marker across four pages. A successful render is not an aesthetic
guarantee: narrow columns may leave a short last line, and continuation pages keep
the original sidebar or label-column width. Prefer a tested full-width template
for very long content, and inspect actual output before delivery.
