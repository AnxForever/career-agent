# Career Agent interface — DeerFlow replica

## Grouped project writing and explicit background removal

The existing DeerFlow ApprovalDiff presents an explicit “清空项目背景” action
together with the responsibility text that remains. An unchanged companion is
labelled “职责保持不变，供核对”. No new visual component family was added.
Clear requires a server-persisted model/compose candidate and professional
confirmation; legacy/guided/fact collection cannot fall back to an ordinary save.
Confirmation failure keeps the original review context and stable retry identity.

The actual desktop and 390px browser flow covered acceptance, undo, pending-text
preservation and real PDF download. Five synthetic cases were also sent through
the configured real model separately from the deterministic UI fixture. The
normal local build is updated; broader writing quality remains an ongoing
evaluation. See [writing quality](../../docs/career-agent-writing-quality.zh-CN.md).

Final library tests: 784 pass / 1 existing skip; API: 436 pass / 1 existing skip;
Web: 664 pass. Subsequent follow-up copy avoids calling education universally
required for export; types, scoped formatting and production build passed.

## Facts confirmation and professional draft

The existing candidate card now distinguishes facts confirmation from accepting
professional writing. Confirmation waits for the exact saved document and server
continuation before composing; candidates still need explicit acceptance. Pending
input and attachments stay separate. Ready/running/review/unknown states recover
without minting another model request. Facts-only documents show a saved-facts
empty state and do not automatically render a final PDF.

The implementation keeps DeerFlow components and the original reader. The public
EmbedPDF actions.openSequence policy is off so a PDF's /OpenAction /Fit cannot
override fit-width; user-initiated links retain their normal policy. Actual browser
measurement after reload is a 552px page in a 576px viewport, approximately 70%,
instead of the previous 54% fixed zoom. Mobile rendering is checked with the public
picture ready state, not a guessed canvas/image count.

The final full Web run after stable snapshot ordering passed 646 tests; subsequent
empty-state copy and reader-policy changes passed the 52 relevant tests, types and
production build. Real browser/SQLite/PDF evidence used a synthetic provider and
materials. See [automatic composition](../../docs/career-agent-auto-compose.zh-CN.md)
for recovery boundaries and the remaining real-writing-quality gap.

## Delivery inspection for the actual PDF

The file panel now exposes a delivery-check view using the existing DeerFlow
SettingsSection, Task, Button and Alert implementations. The Task default stays
unchanged for chat; an optional icon slot maps report status to existing Lucide
icons and semantic theme colors. This is a data-bound extension, not a new UI kit.

Reports are accepted only after checking the actual PDF SHA-256 and the complete
revision/template/hash tuple. Missing or invalid optional reports retain a valid
download but show unverified checks. Edits, new files, scope changes and late
responses cannot reuse a current green result. Located fields open/focus manual
editing; located pages use the public EmbedPDF Stage navigation API. A blocking
finding requires an explicit export choice bound to that file, with no silent
content rewrite. Unverified glyph appearance and factual sources remain visible.

Browser acceptance covered real Forme/LaTeX results, a controlled missing-name
fixture, actual edit/recheck, explicit download, a three-page short-tail fixture,
navigation to its third page, 390px and dark appearance. Faults altered only the
isolated test compiler; the inspector and report/hash path were genuine. Pending
input stayed intact and no model was called. See
[delivery-inspection implementation](../../docs/career-agent-delivery-inspection.zh-CN.md).
At the delivery-inspection milestone, full regression was Web 611, Agent 707 (one existing skip), API 352 (one
existing skip), with build/type/visual boundaries stated in that record. The
broader commercial-readiness goal remains active.

## Three real source-backed resume layouts

The primary resume workspace now supports ten choices: the seven existing
presets plus Reactive Resume Bronzor, Leafish and Pikachu. The new renderer uses
the actual fixed-commit upstream templates and Forme, with packaged OFL Chinese
fonts and a reproducible narrow CJK semibold adaptation. Templates remain the
actual upstream structures; per-template Chinese geometry/hierarchy follows
measurements from the official PDF examples, with the adaptation stated openly.
Pikachu has real serif headings and all three use verified 600-weight headings.

Homepage cards show real Chinese product output and use container breakpoints
so opening the PDF does not squeeze three cards into the remaining chat column.
The existing DeerFlow shell and conversation state ownership remain. Actual
browser testing also corrected a welcome-pane stacking context that intercepted
the file button, and conflicting mobile Sheet/Dialog scrolling. A mobile gallery
temporarily replaces the file Sheet and returns to it after selection, preserving
pending text/files. No forced JavaScript click bypass was used for acceptance.

One-page samples and three-page long cases retain facts, links and endings. All
three real browser downloads match their visible PDFs and public sample hashes.
This round passes Web 545, Agent 647 (one existing skip), API 346 (one existing
skip), renderer 8 real-worker tests, and the relevant types/Biome/build/dependency
checks. Source/rebuild evidence and visual limitations are in
[the template and reading record](../../docs/career-agent-resume-preview-and-layout.zh-CN.md).
New rendering is enabled in local native mode; public/isolated execution remains
closed pending a separately verified isolation boundary. This is a completed
template slice within the still-active commercial-readiness goal.

## Resume reading and source research correction

This and the following sections retain earlier checkpoints. The template
integration state and verification counts above supersede their earlier plans.

The user rejected narrow PDF reading and asked for source-backed research into
beautiful AI-generated resumes. The actual iframe hid all native PDF tools at
40% of the workspace. Resume reading now uses the complete, pinned EmbedPDF
3.2.0 component with its upstream Chinese toolbar, zoom, fit-width, search,
fullscreen and paging. Only this workspace starts its file panel at 60%; dragged
width memory and the approved DeerFlow shell remain. Opened-document events
report actual page count; the original Blob still owns both preview and download.

Seven local choices are presets over Jake, ModernCV and a historical fork's
Deedy-inspired extension; they are not seven independently designed upstream
templates. The UI now identifies Deedy as a local extension. Official source,
license distinctions and actual Reactive Resume / RenderCV visual research,
adoption decisions, SSR failure/fix and verification boundaries are recorded in
[the dedicated preview and generation note](../../docs/career-agent-resume-preview-and-layout.zh-CN.md).
Three real Reactive Resume layouts are proposed for a later isolated renderer
trial; none is currently advertised as integrated or Chinese-validated.

Final web regression is 45 files / 543 tests passed, with the same seven known
act warnings. Types, scoped Biome, dependency gate and production build pass.
Actual PDF/browser reading used the isolated development setup with no model
calls; one/three-page files and download identity were checked. Starting an
additional production fixture server was rejected by automatic approval, so a
complete independent production PDF journey is not claimed. The regular 3120
entry is restored with the new build and its existing auth/data configuration.

## Resume output quality correction

The user rejected the actual resume examples after the homepage discovery work.
This is a printed-output issue, separate from the approved DeerFlow interface.
Parent and an independent reviewer opened all three old full-page PNGs and then
all seven actual new product pages. Compiled output and successful downloads did
not establish visual quality in the earlier acceptance.

The renderer now supports a validated, optional professional presentation profile.
Career Agent presets explicitly enable it; raw YAMLResume defaults stay unchanged
when the profile is absent. It separates name (24pt), headline (12pt) and contact
details (9.5pt), uses consistent 6pt entry spacing, compact computed date labels,
short visible project-link labels with original targets retained, secondary keyword
lines, calmer ModernCV rules and a balanced Deedy header/31% sidebar. Core and
schema regression cases cover native preservation, unsafe profile rejection, older
dates, missing name, locale labels and actual semantic project-name hierarchy.
Font selection keeps existing guarded fallbacks; no Windows font files were copied.
The professional CJK profile uses the documented xeCJK CheckSingle setting rather
than deleting user facts to hide a lonely final character.

The public synthetic examples have been reworded without adding metrics or facts;
internal QA disclosure is outside the printed resume, in the homepage caption.
All seven PDF/PNG pairs come from the actual product renderer and Tectonic, not
raster editing or a prettier prototype substituted for a broken API. The initial
real compile caught two gaps missed by string tests: ModernCV needed enumitem and
Jake needed xcolor for the new profile. Those are fixed only when opted in.

The first full Core regression is 59 files / **762 passed**; the final complete
Core rerun after fixes is also 762 passed. Presentation tests (14, included in
that Core count), Agent style tests (4), frontend showcase tests (3), type checks,
scoped Biome and package/production builds pass. Seven standard samples are one
page; two 80-bullet long cases are three pages with the exact ending retained.
PDF inspection checked all facts, URLs, glyph bounds and the removal of private
icon-glyph f markers. All seven pages and both long endings received independent
visual review. The remaining non-blocking Campus education short final line and
the natural empty sidebar on continuation pages are recorded in the visual audit;
these do not justify promising every input will fit one page.

An isolated real HTTP check saved the same synthetic draft, rendered PDF with
status 200 and produced a one-page 163142-byte file whose hash matches its response
header; compact dates and separate name/headline were observed. All model methods
were disabled and actual model-call count was zero. The isolated API then closed.
The normal user's data/provider configuration is preserved separately.

New public examples live in a new professional asset directory so the image
optimizer cannot return the old cached previews. Seven legacy PNGs were refreshed
only after their hashes matched our known older generated examples and were backed
up on D:. Homepage preview links now open the corresponding real PDF. Original
repository PDF examples remain unchanged. All source evidence, before/after files,
manifests and inspection are under ignored .data/resume-output-polish-20261114/.

## Home template discovery refinement

The user finds the empty welcome too sparse and asks to see the templates from
the original YAMLResume folder. Local audit confirms five LaTeX templates
(Jake, ModernCV Banking/Classic/Casual, Deedy) and two HTML templates (Calm,
VSCode). The seven student choices are style presets over those original PDF
templates, not seven separate native renderers. Earlier hidden file-panel access
did not make that relationship discoverable.

| Feature | Decision / acceptance | Delivery / coverage / history |
| --- | --- | --- |
| HOME-TEMPLATES | Reuse DeerFlow landing CaseStudySection image-card composition with actual synthetic PDF thumbnails, readable preset/family labels, preview links and explicit style selection | Implemented locally / partial / backfilled |
| HOME-ENTRY | Put only the empty welcome in a natural scroll flow: original Welcome, original InputBox, then preview cards. Preserve the existing bottom composer and session owner after conversation starts | Implemented locally / partial / backfilled |
| HOME-TEMPLATE-SAFETY | Route selection directly through existing selectTemplate; preserve unsent text/files, avoid rendering unnamed drafts, and expose the complete current gallery | Implemented locally / partial / backfilled |

The original default remains ModernCV Banking + Calm in the CLI example.
Homepage examples use the existing seven style images whose synthetic renderer
hashes were previously verified; the repository's original public Andy Dufresne
PDF is also exposed as a byte-identical reference. No template engine or saved
resume is replaced by browsing examples. Research and verification are under
ignored `.data/home-template-discovery-20261114/`.

### Home template verification

The empty welcome now uses a scrolling natural flow with the existing source
Welcome/InputBox first, followed by the copied DeerFlow CaseStudy image-card
composition. Its portrait images are contained rather than cropped, and captions
move below the paper so they remain readable. Three representative presets are
featured; the full seven-choice gallery remains available. Every preset now names
its actual native YAMLResume family. Gallery thumbnails are enlarged from 88x124
to 144x204. The original public repository PDF and first-page image were copied
byte-for-byte; the PDF SHA-256 is
`fb65eb12440b5661a65551d5e1c9451e61f5142f7fa556b2d7c348c55174aa15`.

Focused verification: **3 files / 72 tests passed**, including two meaningful
workspace regressions: browsing all templates makes no model/PDF request, and
choosing a template on an unnamed draft retains unsent text/files, saves only the
chosen style and makes no PDF request. TypeScript, six-file scoped Biome, the UI
dependency gate and production Next build pass. No backend schema/renderer or
default template was changed. This focused run supersedes no unrelated full-suite
count and does not establish new model quality.

Ego inspected 1440x960 and 390x844. The phone page has no horizontal overflow;
the input remains visible above template browsing and the welcome heading clears
the floating 48px workspace header. Selecting creative-sidebar preserved actual
pending text and one File, displayed the selected state and produced no error or
PDF. The real preview link opened a 715x1011 PNG in a new tab. All seven gallery
choices and the original repository PDF link were observed. Screenshots and logs
are in ignored `.data/home-template-discovery-20261114/`. Synthetic API4140 was
isolated from the user's normal3120/4120 database. The final local preview is
rebuilt against the original API configuration; no commit/push/deployment occurred.

> **2026-11-14 approved direction:** the user selected the complete DeerFlow Agent website after viewing its actual original workspace. Earlier admin/editor page compositions are rejected. The implementation now follows a single fixed upstream, `bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059` (MIT). Keep the original whole-screen hierarchy, system fonts, semantic palette, composer/messages and resizable artifact panel; bind the current Career Agent API through explicit adapters. Do not wrap this screen in the rejected multi-header admin shell. Reference research and original screenshots are under `.data/agent-ui-reference-20261114/`; implementation/source archive and matching-viewport acceptance are under `.data/deerflow-replica-20261114/`.

| Feature | Decision / current evidence | Delivery / coverage / history |
| --- | --- | --- |
| DF-SHELL | Actual workspace sidebar/container/header composition and current route/auth guards; original new-chat and artifact screens observed | Implemented locally / partial / backfilled |
| DF-CONVERSATION | Actual DeerFlow ai-elements and input/message/task family, with current controlled uploads, IME, restore, cancellation and factual review contracts | Implemented locally / partial / backfilled |
| DF-ARTIFACT | Actual ChatBox split and artifact file/viewer composition, current revision/save/template/PDF boundaries | Implemented locally / partial / backfilled |
| DF-THEME | Exact pinned globals/system-font stack; no invented Inter font import; preserve existing semantic status aliases only | Implemented locally / partial / backfilled |
| DF-ACCEPTANCE | Same-viewport original/implementation captures plus input/upload/review/save/real-PDF checks; behavior tests cannot establish visual fidelity | Implemented locally / partial / backfilled |

## Approved DeerFlow implementation and acceptance

The user explicitly selected the complete DeerFlow Agent website. Source is pinned at `a68dc2a1a01d776e45cee10b600105beef44f059`, MIT; original archive paths and links were validated before extraction (SHA-256 `9524c437a897d4c56d2b865db23bf320ac9723a745c3dfaf9adfe2c817a228d5`). [Actual source components, hashes and adaptations](src/components/deerflow/provenance.json) and [license](src/components/deerflow/UPSTREAM-LICENSE.txt) ship with the implementation. This supersedes the earlier admin/editor layouts below.

The main screen now follows one original Agent workspace: 256px source sidebar, a single 48px conversation header, source welcome/prompt/messages/tool/approval surfaces and a 40% resizable artifact surface. The original system-font stack, light/dark palette, stylesheet and motion CSS are retained. Empty welcome hides document-only title/save/export controls; manual editing is secondary inside the file panel. Uploaded files/text stay controlled by the existing client. The original conversation controller's 19278 characters were verified unchanged before rendering; source-only IME protection adds Safari's 50ms composition-confirm suppression. Supporting account/profile/jobs/run functions use source workspace/settings surfaces as explicitly documented domain extensions, not invented DeerFlow capabilities.

Independent review found three gaps in the first pass: lost panel-width memory/animation, mismatched old Sheet/Dialog visuals, and plain-text assistant replies. All three were backfilled from original source. The panel now preserves resized width, waits until a zero-width drag settles before closing, and pins content width during 280ms open/close transitions. Shared mobile Sheet/Dialog uses the source dark overlay, full-slide/scale timing and correctly mergeable side width. Real MessageResponse/ClipboardSafeStreamdown renders assistant Markdown, including default sanitizer/link safety and fallback/recovery. The upstream version of Streamdown is pinned; actual renderer tests exposed a newer transitive parser failure, fixed by restoring the pinned source lock's hast-util-raw 9.1.0 under rehype-raw 7.0.0.

Final checks: **43 files / 531 tests passed**, TypeScript passed, all 158 source files passed Biome, UI dependency policy passed, and production Next build passed. Seven React act notices remain in tests (five existing Launcher and two delayed panel updates in a save/delete test); there are no failures or unhandled errors. Renderer tests verify real heading/list/table/code formatting, HTML/URL safety and recovery, rather than accepting a plain-text fallback as success.

Ego browser acceptance used isolated synthetic APIs 4140/4143 and fake/offline models, with actual multipart parsing, SQLite, authentication and Tectonic. Uploading two material files returned six review groups. Source confirmations showed field provenance; acceptance saved the draft. A real Enter key sent a professional rewrite request, which returned two reviewable proposals. Selected file objects and unsent text survived opening auxiliary editing. Dragging a panel to 563.7px, closing and reopening restored exactly 563.7px. Template selection generated the creative-sidebar PDF; browser download was **118073 bytes**, SHA-256 `0d2ad5ff80b21437bdfe3d22367d68f3e746d0d88fd552c8470a4e1e4d9bfb6d`, matching the preview blob exactly. The saved download and proof are in the ignored task directory.

Original and product screens were captured at 1440x960; mobile at 390x844. Original measurements were sidebar 256px, composer 576px and the original system font stack. The mobile artifact width was verified at 374.4px after fixing a source-compatibility specificity issue. Ego held CSS transition timelines at time zero, so finite animations were explicitly finished before final static mobile/modal captures; this is a browser-capture limitation, not evidence of smooth rendered motion. Source timings and panel interaction were separately checked. Current real-model configuration and user data on 3120/4120 remain separate from fixtures. No new provider-quality claim, full accessibility certification, commit, push or external deployment is made. Source/content-specific labels and unsupported feature omissions mean business behavior is adapted; this does not claim that every product feature exists in the original DeerFlow.

> **2026-11-14 RA-038 correction / implemented locally:** the user rejected RA-037's independently composed page layouts and explicitly requires every screen to follow an existing open-source implementation or mature original design. RA-037 tests remain functional evidence only; its visual direction is rejected. This migration uses a complete, consistent upstream application template, preserving its layout hierarchy, proportions, typography and component composition while adapting labels and binding existing Career Agent controllers. The feature inventory includes every shell view, auth/recovery, settings, profile tabs, job detail/assistant/interview, resume chat/manual/template/review/export and task workbench. No view is exempt merely because it uses shadcn buttons. Source mappings and final acceptance are recorded below as work proceeds.

### RA-038 source migration ledger (final implementation)

| ID | User-visible lifecycle | Decision / acceptance | Delivery / evidence / history |
| --- | --- | --- | --- |
| RA-038-SHELL | Global desktop/mobile navigation, account, settings, loading and errors | Adopt one complete upstream shell/header/sidebar and its semantic tokens; preserve route and auth state | Implemented / partial / backfilled |
| RA-038-AUTH | Sign in, register, invite, recovery and reset | Adapt upstream auth page composition to existing forms; preserve validation and credential boundaries | Implemented / partial / backfilled |
| RA-038-RESUME | Material conversation, pending review, manual fields, template picker and PDF export | Use upstream chat/editor panes and form/gallery structures; retain factual confirmation, stale guards, undo and exact preview download | Implemented / partial / backfilled |
| RA-038-JOBS | Job list/create/edit/detail, assistant and interview practice | Use upstream list/detail and chat composition; preserve job/run scope, idempotency and accepted-content boundaries | Implemented / partial / backfilled |
| RA-038-TASKS | New task, preset selection, guide and run history | Use upstream form, app-card and task-list pages; preserve submission and history controls | Implemented / partial / backfilled |
| RA-038-PROFILE | Account, resume, materials and preferences | Use upstream settings navigation/content/form composition; preserve explicit saves and material state | Implemented / partial / backfilled |
| RA-038-WORKBENCH | Active run, stages, interaction approval, version review, editor and artifacts | Use upstream application/editor panels and existing source controls; preserve stream lifecycle and all confirmation/export actions | Implemented / partial / backfilled |

The maintained baseline is 516 passing frontend tests and the unchanged backend;
these do not establish visual acceptance. Screenshots of original source pages,
pinned source/license evidence and the screen-to-source map live under ignored
`.data/frontend-source-redesign-20261114/`. All controllable writes remain on D:.

### RA-038 source and acceptance record

The single primary template is [ShadcnStore Next.js](https://github.com/shadcnstore/shadcn-dashboard-landing-template/tree/866423741fa4b62d5e9427603cb2174aedf00f80/nextjs-version), pinned at `866423741fa4b62d5e9427603cb2174aedf00f80` (MIT, Copyright 2025 ShadcnStore). It is present in the user's captured design/frontend Stars list. The complete archive, license and source files were inspected. The official demo initially returned a transient connection error; a later Ego visit successfully opened the dashboard, chat, mail, tasks and user settings. The demo sign-in URL returned its 404 page, so that screenshot is not auth-layout evidence; the pinned auth source and actual local auth page provide that evidence instead.

The distributed [screen-to-source map](src/components/ui/opensource/page-sources.json) maps nine screen families to exact upstream files and local implementations; all referenced source/local paths were checked to exist. [The MIT notice](src/components/ui/opensource/SHADCNSTORE-LICENSE.txt) is retained. Actual source Sidebar/Sheet/Tooltip/DropdownMenu, Accordion, Table, Checkbox, Skeleton, FieldGroup, Card, Badge, form and page composition are reused. The original neutral palette, radius, 256px sidebar and 56px header replace the rejected warm/indigo design. Domain content replaces mock contacts, metrics, stores and advertisements; no second UI runtime or dependency upgrade was introduced.

An independent inventory audit found four missed nested layouts after the first pass: candidate-review wrappers, old StatusBadge typography, bespoke loading/error surfaces and inner profile/quality metrics. These were backfilled with source Accordion/CardFooter, Badge, Skeleton/Alert and stat-card composition. The old audit is preserved under `audit/final-coverage.md`. Native browser unsaved-change confirmations remain browser UI; domain-specific evidence and question contents remain necessary adaptations. This is source-layout adaptation, not a claim that the product is pixel-identical to an unrelated demo.

Final automated checks: **40 files / 519 frontend tests passed**, TypeScript passed, the UI dependency gate passed, and full `src` Biome checked 134 files. Five existing Launcher tests still emit React act notices without failures or unhandled errors. Production Next build passed. A final CSS-only comparison refinement stacks before/after text according to the comparison container width rather than the browser width; the source-component suite (10 tests), build and browser column measurement were checked afterward. It avoids two unreadably narrow columns in the 400px Agent lane and preserves the original diff presentation at wider sizes.

Ego acceptance used synthetic data and deterministic/offline models on isolated APIs 4140/4143. Actual HTTP, SQLite, authentication and Tectonic ran. Desktop (1440x1000), mobile (390x844) and dark resume screens were inspected, including resume empty/populated/review, manual editing, template gallery, job list/detail/assistant, history, Run editing/versions, local/account profiles, settings and login/register/recovery. The mobile drawer opens and Escape hides it. The job assistant's input initially fell below its pane; the container fix keeps it visible at the desktop pane bottom and usable after scrolling on mobile. The mobile views checked had no horizontal overflow. This is focused visual/interaction acceptance, not a complete accessibility or every-error-state audit.

The material path retained unsent text and both selected files across manual/chat switching. Uploading already-recorded facts returned zero new fields (correctly leaving the draft unchanged); professional rewriting returned two reviewable proposals. The source Accordion expanded both comparison and existing-material evidence. Explicit acceptance saved the draft; changing to creative-sidebar generated the corresponding actual PDF. Native browser download was **118075 bytes**, SHA-256 `e7e507e238e6fd7c96779d9e7b86c76ea11cebd8b8d99a7b519db88fc11aa49e`, exactly matching the preview blob. Evidence: `download-proof.json`, `shots/` and `logs/final-*.log` under the ignored task directory.

The auth check used `ui-fixture.localhost` so its cookies could not overwrite the normal localhost preview session. Login used a public synthetic fixture account; no SMTP, OAuth or external model request was made. The user-facing 3120 preview is rebuilt against the original configured-model API at 4120, preserving the original database. Real-model quality is unchanged and is not newly proven by this frontend run. User visual preference remains for the user to assess. No commit, push or external deployment occurred.

> **2026-11-14 RA-037 update:** the current direction is a document studio with warm paper surfaces, dark ink and restrained indigo selection. A blank resume opens into a focused material conversation; confirmed draft content or an explicit preview request reveals the document stage. Actual MIT-licensed SortUI and AffectUI source adaptations are integrated below the existing controller. Functional tests support the state transitions and safety boundaries; fresh browser visual acceptance is recorded separately. Earlier RA-022/RA-027 evidence below remains historical.

> **2026-10-28 RA-027 update:** the student workspace now opens into a persistent Agent conversation, with manual fields in a secondary view and a real PDF beside the chat. The user explicitly requested this change and new open-source references from their GitHub Stars. BoardUI's free composer/message patterns, SortUI's welcome/composer, and HextaUI's single-question cards are adapted through owned Nova/Base UI controls, with no new UI runtime. Pinned MIT sources are recorded in `src/components/ui/registry-sources.json`; current evidence and limits are in [RA-027](../../docs/student-resume-builder-redesign.zh-CN.md#14-对话成为主入口ra-0272026-10-28). Earlier RA-022 evidence below remains historical.

> 2026-10-20. User rejected the RA-021 visual result and supplied eight references. Delivery: Implemented for development, Enabled locally; evidence: partial; browser acceptance completed, user visual approval pending. History: reopened-by-change / previously-overclaimed. Build and interaction tests supported functionality, not the earlier visual quality claim. This document owns the current visual direction; RA-021 remains the functional contract.

## Outcome and constraints

A job applicant needs to put a real JD beside their own experience, inspect proposed changes, and save a version they can defend in an interview. The interface should feel like an organized document workspace: legible, composed, quiet during reading, and explicit during actions.

Domain: job requirements, candidate materials, evidence citations, review marks, saved versions, export sheets. Color world: white resume paper, graphite text, cool gray desk, pale blue selection, green confirmation. Signature: a single place to prepare materials, followed by an evidence-to-document review workspace with a named version and corresponding files.

Replace three inherited defaults: the oversized split marketing headline with a compact introduction above the actual task; rust-colored competing actions with one graphite primary action and restrained selection color; square nested boxes and rule-heavy labels with consistent inset controls and softly elevated document surfaces. Keep the existing source-owned Nova/Base UI, Lucide, Motion, panels, dnd-kit, Zustand and dependency policy. No added runtime packages, paid components or copied proprietary source.

## Observed references

Captured using Ego Lite task space 3, desktop reference viewport 2048 × 994; local comparison 1440 × 1000. Screenshots and scripts live in ignored `.data/design-study-20261020`. Screenshots were visually inspected. These are observations of the visited state, not a complete audit of the libraries.

| Source | Observed evidence | Adopt / adapt / decline |
| --- | --- | --- |
| [Tailgrids](https://tailgrids.com/docs/installation) | Category navigation, clear content width, bounded code examples and coordinated controls | Adapt consistent scale and categories; do not install another component framework |
| [Bencho](https://bencho.dev/blocks/dynamic-island) | Operated timer and Preview/Code switch; preview and settings form a single detail view. Measured dialog width 1000px and title 17px at capture | Adapt artifact stage plus tools and compact segmented controls; keep settings adjacent; decline timer/island decoration |
| [Arc UI](https://uiarc.dev/components/button) | Operated upload example; inspected explicit usage, states, keyboard, motion and reduced-motion documentation | Adapt clear action hierarchy, labelled icon actions, predictable pending/success states; keep Base UI primitives |
| [OpenSourceUI](https://opensourceui.in/components/github-repo) | Restrained repository card inside an isolated preview; setup lists local file paths | Adapt bounded paper/preview area and direct output affordances; do not import an unrelated widget |
| [Transitions](https://transitions.dev/detail.html?t=card-resize) | Clicked Animate and inspected CSS: 300ms resize with cubic-bezier(.22,1,.36,1), reduced-motion disables transition | Adapt shared motion timing and reduced-motion; avoid animating an entire document or continual layout work |
| [BoardUI](https://www.boardui.com/installation) | Inset rounded navigation, readable row hierarchy, restrained surface layers; documentation resolves component and npm dependencies | Adapt navigation, compact composer and consistent source/dependency policy; decline React Aria/Remix Icon installation alongside Base UI/Lucide |
| [HeroUI](https://heroui.com/en/docs/react/getting-started) | Quiet selected states and coordinated surfaces; current page describes composition/focus/keyboard conventions | Adapt focus and state quality; do not replace the owned Nova source with a package-based second UI system |
| [ReverseUI](https://reverseui.com/components/ripple-transition) | Inspected image stage, parameter/source panel and WebGL implementation | Learn the stage/tool separation; decline ripple shader, particles and another motion import for a text-heavy resume task |

Measured values above are explicitly marked. Other descriptions are visual observations. The following tokens are proposed product choices, not extracted exact CSS values from all eight sites.

## System

### 2026-11-14 document studio redesign (RA-037)

The user rejected the current frontend and asked to rebuild its functional layout
using attractive open-source components from their GitHub Stars. The source and
the preceding browser evidence show a blank 50/50 chat/PDF layout, repeated
headings, a large unused paper placeholder, and long expanded review cards.
The new intent is a document studio: a centered material/chat entry before a
document exists, then a narrower Agent lane beside the saved document. Manual
fields remain auxiliary. The material/review/style strip reflects actual state;
it does not impose a wizard or fabricate model progress.

| ID / lifecycle | Existing evidence and decision | Acceptance and remaining boundary | State / coverage / history |
| --- | --- | --- | --- |
| RA-037-ENTRY / blank to active document | The prior `workspace.tsx` reserved roughly half the desktop for a 520px empty PDF surface. The new entry hides that surface until the user has draft content or explicitly opens preview, keeping the same mounted conversation node. | Empty entry, requested preview, unsent-input retention, candidate acceptance, save and same-PDF export pass workspace tests. The document layout uses a 420/460/500px Agent lane; mobile keeps explicit conversation/manual/preview controls. Browser visual check remains separate. | Implemented / partial / reopened-by-change |
| RA-037-STAGE / understand next action | Material, review and layout controls were distributed across nested headers and messages. A compact actual-state strip now accompanies one document header with name, save state, save and export; manual fields remain auxiliary. | Pending proposals mark review; a valid current PDF marks layout; no percentage, invented completion or disabled step gate. Existing stale/CAS and same-blob download rules remain unchanged. Save/retry stays available on mobile through a labelled compact header action. | Implemented / partial / backfilled |
| RA-037-NAV / main task versus supporting tools | Five equal-priority sidebar entries competed with the resume task. Owned Nova buttons now group job tools and utilities below the primary resume entry, preserving all route IDs and accessible labels. | Navigation/account/logout tests pass, including supporting-route groups. Mobile drawer behavior remains shell-owned and needs browser validation. No fake multi-document library or new backend capabilities. | Implemented / partial / reopened-by-change |
| RA-037-REUSE / visual components | Base controls remain the owned shadcn Nova/Base UI sources. Actual SortUI prompt/welcome/input/attachment/diff source and AffectUI loader/tool-card source are adapted in `src/components/ui/opensource/`. Old `*-pattern` registry entries remain labelled as earlier pattern adaptations. | `provenance.json` records pinned URLs, MIT terms and exact adaptations. No second chat runtime/provider, model selector, microphone, simulated progress or copied Pro component is added. Component/browser validation are separate. | Implemented / partial / backfilled |
| RA-037-CHAT / review without losing control | `conversation.tsx` imports SortUI `PromptInput`, `ChatWelcome`, `DiffView` and AffectUI `ThinkingLoader`, `ToolCallGroup`/`ToolCallCard`. The existing controller still owns input, files, request state and candidate acceptance. | Candidate entries and their sources use separate native disclosures. One explicit batch confirmation retains fingerprint guards and undo. Returned tool results supply actual status; processing has one honest phase and unknown durations are absent. Conversation regressions pass; visual acceptance remains pending. | Implemented / partial / backfilled |

The layout slice owns the student workspace presentation and sidebar only.
Conversation state, candidates, upload behavior and actual open-source chat/card
components are a separate slice. The workspace receives a small presentation
state callback (`busy`, conversation/material presence, pending review) rather
than duplicating request state or inferring it from message wording. Existing
scope keys, abort/generation guards, autosave, candidate fingerprints, undo,
template/revision guards and the actual PDF blob stay in their original owners.
Global semantic colors are adjusted centrally, including the existing
`prefers-color-scheme` dark palette; no local hardcoded light-only surface is
introduced apart from the physical PDF paper.

The pinned SortUI source is `sortui/ui@664a42e05aef13fee59c8da5209eef3ef9a84d4f`
and the pinned AffectUI source is
`flohoeller/affectui@46721aa59276d97927a8cb89ee898027b637834d`, both MIT.
The prompt/welcome preserves upstream composition while binding to existing
controlled values; it does not clear a failed request or introduce provider state.
The narrow diff adaptation displays whole-field before/after prose, without a
semantic diff engine or per-hunk acceptance. The loader and tool group show only
the existing request/returned execution state, not fabricated reasoning stages.
Exact upstream paths, license URLs and adaptations are documented in
[`src/components/ui/opensource/provenance.json`](src/components/ui/opensource/provenance.json).

Layout validation: the focused RED was **4 failed / 22 passed**; after the layout,
stage callback and revised disclosure-aware assertions, workspace/sidebar GREEN
is **2 files / 26 passed** in
`.data/frontend-redesign-20261114/layout/green-layout-final.log`. The four owned
layout source/test files pass scoped Biome; agent-web `tsc --noEmit --incremental
false` exits 0. Conversation validation is **43 passed** in
`.data/frontend-redesign-20261114/logs/conversation-test.log`, including real
workflow callbacks, retained inputs/files across presentation changes and
explicit batch review. Its new regression subset first returned 2 failed / 1
passed / 40 skipped before implementation; that RED is tool-output evidence,
not a saved log. These are separate focused totals, not a full-suite or visual claim.
Fresh desktop/mobile, populated/empty and light/dark browser screenshots and
functional checks belong to the parent acceptance run. All task outputs and
controlled caches remain on D: under ignored `.data/frontend-redesign-20261114/`.

RA-037 final acceptance (2026-11-14): the live GitHub Stars page showed 417
repositories; the design/frontend list contained 39 repositories, read across
both pages and recorded in `research/live-design-list.json`. SortUI's original
composer demo was opened and captured. The pinned source copies and licenses
are in `research/upstream/`; this is actual source reuse, distinct from older
pattern-only registry entries.

Ego acceptance used an isolated frontend at 3130 and fixture API at 4140 with
fictional materials. The model alone was deterministic; multipart parsing,
candidate validation, SQLite persistence, task restoration and Tectonic PDF
generation used the real implementations. The observed sequence was: upload
two files, receive six candidate groups, expand a field comparison and material
quote, explicitly accept, save, preview, switch from campus to creative-sidebar,
and download. The downloaded PDF is 119005 bytes and its SHA-256 equals the
preview blob (see `download-proof.json`). Unsent input survived manual-edit and
conversation switching. Desktop 1440x1000 and mobile 390x844 screenshots were
visually inspected; the mobile document width was 390px. The dark review screen
was inspected after loading with dark appearance already active; switching
appearance on the existing Ego page left CSS transitions at time zero, so those
intermediate captures were not accepted as final dark evidence. The single
compound-input focus frame was corrected after the mobile check.
Its follow-up capture confirms the inner textarea has no separate outline.
The mobile navigation drawer opens and closes with Escape. The rebuilt 3120
entry was then opened in Ego: same-origin capabilities returned HTTP 200, the
new source composer and welcome were present, and no horizontal overflow was
observed. `shots/production-entry.png` records that final empty entry.

The final full frontend suite is **39 files / 516 tests passed**; TypeScript,
the UI dependency gate, scoped Biome and the production Next build pass.
Five pre-existing Launcher tests emit React act notices without test failures.
Logs, screenshots and synthetic downloads are under ignored
`.data/frontend-redesign-20261114/`. The local delivery preview at 3120 is
rebuilt against the original configured-model API at 4120, preserving its
database. This frontend iteration does not add a new real-model quality claim,
does not constitute complete accessibility coverage, and awaits the user's
visual preference feedback. No external deployment or repository push occurred.

### 2026-11-14 resume delivery UI research (RA-034)

User outcome: an applicant can turn confirmed experience into a professional draft,
review every proposed change, choose recognizably different resume layouts, and
download exactly the PDF shown in the preview. Existing Nova/Base UI controls,
conversation-first entry, explicit candidate acceptance and undo remain the base.
No additional UI runtime or disk-backed conversation cache is introduced.

| Feature | Local evidence / decision before implementation | Acceptance / failures | State / coverage / history |
| --- | --- | --- | --- |
| RA-034-UI-COMPOSE | Student interview previously only exposed factual collection; explicit `intent: compose` action now uses the same reviewable candidate contract | Existing facts remain unchanged until accept; draft-source quotes labelled as confirmed draft; typed input survives compose. Focused tests pass; real-model quality is separate | Implemented / partial / backfilled |
| RA-034-UI-STYLES | Previous three hardcoded template IDs/similar line thumbnails replaced by seven renderer-owned layout contracts and real synthetic PDF thumbnails | Old IDs work; style selection preserves content, saves then renders current revision; late earlier render never replaces selected style. Renderer supplied final inspected PNGs; UI browser review pending | Implemented / partial / backfilled |
| RA-034-UI-SESSION | Unsent text and attachment selection should survive view changes without putting private data into browser disk storage | A bounded scope-keyed memory buffer retains only unsent text/File references. Successful history, suggestions and questions are restored from the server task projection instead. Restart invalidates older buffer writes; unmount aborts active requests. No localStorage/sessionStorage | Implemented / partial / backfilled |
| RA-034-UI-PDF | Same-blob preview/download retained; changing style automatically saves and rebuilds preview | Saved draft opens with PDF preview, progress/error/retry visible, stale download disabled. Revision/style and generation guards pass focused race tests; real browser pending | Implemented / partial / backfilled |
| RA-034-UI-UPLOAD | User subsequently requested free-form material upload in the conversation instead of mandatory form fields; existing HeroComposer attachment/clear pattern adapted through Nova | Files may be sent without text/forms, then shown with per-file status and review quotes. Count/type/size checks, remove, stop/failure retention, scope-memory File restoration and multipart boundary handling pass UI/transport tests; real parser/model/browser path separate | Implemented / partial / backfilled |
| RA-034-UI-AGENT-ACTIONS | Adapted the existing job-assistant's explicit tool-result/action pattern to the unified resume Agent response | Only returned executed steps/status are shown, not fabricated live progress or hidden reasoning. Explicit style application uses the existing save/render path; pending text candidates must be confirmed first. Accepted collection leads to professional drafting; accepted compose leads to preview. The 3 new action tests first failed, then passed | Implemented / partial / backfilled |
| RA-034-UI-TASK-RESTORE | Resume-task persistence is owned by the server instead of a browser transcript cache | Read-only GET restores history, pending candidates/next question only when not stale and draft revision matches. Stale tasks retain history/material context only. Recovery retry, old-scope abort/ignore, cleared-task non-resurrection and picture reupload hints pass mocked-boundary UI tests; real store/restart/browser evidence belongs to API/product acceptance | Implemented / partial / backfilled |

Rendering and professional-content evaluation are separate capabilities. These UI
checks do not prove model quality, template pagination or PDF typography; real
browser and generated-file review are required before a visual delivery claim.

UI implementation record: first targeted RED had 5 failed / 35 passed across
workspace and conversation. Initial GREEN was 48 tests across workspace,
conversation and student transport. Additional real failure checks cover late
style responses, clearing before component cleanup, unfinished-request input
recovery, accepting all four new template IDs, and long text followed by another
turn (4000-char composer vs 2000-char history contract). Final focused run before
upload work: 3 files / 57 passed. Scoped Biome and agent-web `tsc --noEmit
--incremental false` passed. Logs and before snapshots are in ignored
`.data/resume-delivery-20261114/ui/`; all task/cache/tmp writes are on D:.

Upload follow-up: final focused UI/transport suite has **3 files / 64 passed**
in `ui/upload-ui.log`; scoped Biome passed. The first upload typecheck exposed a
test-helper mock typed as zero arguments while the new transport assertion read
its request argument; the mock was corrected to the fetch call shape, then
`ui/typecheck-upload-final.log` is empty with exit 0. The renderer's seven final
synthetic previews were copied byte-for-byte from ignored
`.data/resume-delivery-20261114/styles/{id}-1.png` into
`public/resume-templates/{id}.png`; SHA-256 equality was checked for every copy.
No personal resume or external image was used.

The browser buffer is a module-memory map limited to three scopes and two hours,
holding only unsent input and immutable File references. It does not persist
successful assistant/tool results; those come from `GET /v1/resumes/task`.
Refreshing the page clears pending browser inputs, while completed server task
history can be restored on the next mount. Clearing a resume bumps its buffer
generation so an old unmount cleanup cannot revive private input. Server deletion
and in-flight fencing remain backend responsibilities. Image metadata explicitly
notes that the original must be reuploaded for another visual reading.

Successfully processed uploads leave the queue, while HTTP errors, failed or
needs-text files remain available for retry. An independent review exposed an
important distinction: HTTP 200 plus `materials.ready` only proves extraction,
not a successful Agent turn. `failed/limited/cancelled/outcome_unknown` Agent
results therefore preserve original files and nonempty text, while still showing
the actual failed tool trace. A dedicated image regression checks this condition.
The later success-clear branch is also guarded to avoid erasing the restored
text. Completed sent text is not restored as new unsent input.

The latest focused suite is **3 files / 74 passed**, recorded in
`ui/task-final-ui.log`, with no act notices after awaiting task hydration in the
tests. `ui/typecheck-task-final.log` is empty with exit 0; scoped Biome passed.
These counts supersede earlier UI totals rather than adding to them. Ordinary
free-form messages explicitly send `intent: agent`; omitted/collect remains the
legacy API contract, and the writing shortcut still sends `compose`. The upload
area tells users that extracted text/images are sent to their configured AI
service when AI is enabled, and that proposals require confirmation.

The gallery labels its true generated PDF thumbnails as synthetic examples.
File source quotes are labelled with their filename and "pending review", not
presented as spoken user words or certified facts. Actual model quality, the
physical task store, restart recovery and end-to-end browser delivery remain
separate validation streams owned by the product acceptance run.

Broader frontend regression follow-up: the 37-file run surfaced four failures
in the pre-existing job-assistant test file. They were test isolation/selection
defects: a window.confirm spy carried call counts between tests; intentionally
retained old/new feedback caused global text queries to be ambiguous; and the
retry test queried visible button copy instead of its existing accessible name.
Only the tests were repaired: restore spies, scope comparisons to the intended
feedback/disclosure, and assert retry copy plus the original idempotency and
question references. The job-assistant business source SHA-256 stayed unchanged.
The focused job suite passed 29/29 and its Biome/typecheck passed; these results
do not substitute for the root's final full frontend rerun. Evidence is in
`ui/job-tests-fixed.log` and `ui/typecheck-job-tests.log`.

- Typography: a local CJK-capable sans stack, explicit body inheritance; 30px/600 task heading, 18px panel title, 14px body, 12px supporting labels. Mono only for version identifiers and code. No web font dependency.
- Surfaces: cool gray canvas, slightly inset gray controls, white paper cards, one subtle shadow treatment. Border contrast remains quiet; focus uses a distinct 2px outline.
- Spacing: 4px base; controls 36–40px; card padding 20–24px; sections 24–32px. Main input is bounded at approximately 880px. Sidebar around 248px.
- Radius: 8px compact controls, 12px inner controls, 16–20px main surfaces. Avoid sharp frames around rounded widgets.
- Color: graphite primary; muted gray secondary; a restrained blue selection/accent; semantic green, amber and red for actual states. No accent-colored disabled primary CTA.
- Motion: existing Motion only, short opacity/position entry and selected-state transitions. Shared CSS timing for hover and surface changes; reduced-motion removes movement. No continuous ornamental animation.
- Input: explicit job / experience / question modes remain separate. A polished input must not merge assistant suggestions into candidate facts.
- Review: retain immutable original, draft protection, confirmation, version history and corresponding YAML/HTML/PDF. A style change must not weaken these contracts.
- Responsive: desktop has compact navigation and task workspace; mobile uses the existing modal navigation, single-column input and vertical review panels. Focus, accessible labels and usable touch targets remain required.

## Evidence ledger before implementation

| Feature | Parent/lifecycle and outcome | Current evidence / failure | Decision and acceptance | Delivery / coverage / history |
| --- | --- | --- | --- | --- |
| RA-022A | RP-001 entry: prepare JD and material without scanning a marketing page | User rejects current design; before screenshot has oversized headline, small body and several competing frames | Compact task heading, visible material state, one primary action; 1440/390 browser layouts and fact-separation tests checked | Implemented / partial / previously-overclaimed |
| RA-022B | Navigation: identify current page and reach archive/profile | Existing sidebar uses sparse line hierarchy and tiny mono labels; BoardUI/Hero references give stronger selected/group states | Consistent rail, rounded active item, bounded search, quieter empty history; navigation and mobile modal focus checked | Implemented / partial / reopened-by-change |
| RA-022C | Review/edit/export: focus on document while retaining evidence and version state | RA-021 functional tests pass; earlier visual evidence does not establish polish | Bencho stage/tool separation with consistent surfaces; synthetic version selected/saved and three corresponding files actually downloaded | Implemented / partial / reopened-by-change |
| RA-022D | Shared UI: readable type and predictable controls across profile/history/settings | Global tokens exist but local views mix square frames, mono labels, and native control defaults | Shared tokens, controlled Nova components, focus and reduced motion; dependency gate remains green | Implemented / partial / reopened-by-change |
| RA-022E | Browser entry: same-origin API discovery in local development | Ego reproduced `/v1/auth/me` and `/v1/capabilities` 404 at the web origin; direct API capabilities were healthy. Existing rewrite fallback was production-only | Use the existing loopback proxy in development as well; preserve configured URLs and pass the selected local API port; verify real same-origin discovery and Ego entry | Implemented / partial / backfilled |
| RA-022F | Text input: confirm Chinese IME composition without accidentally sending a message | Existing Enter handler does not check composition state; native migration makes this important for the primary Chinese user flow | Browser composition guard; RED/GREEN event regression and existing normal Enter behavior pass | Implemented / partial / inherited-unassessed |

## Verification record

Implementation and observed verification results will be recorded here as they happen. No new model quality claims are part of this visual iteration. Local browser settings from a user profile must be preserved; use an isolated origin/test context for acceptance when needed.

RA-022E was discovered during actual Ego acceptance. Its ledger row was added after the narrow proxy correction, rather than before implementation; this is a backfilled record. The observable RED was HTTP 404 at the web origin, despite direct API health. The candidate correction uses the same existing rewrite target and preserves `AGENT_API_INTERNAL_URL`; it adds no authentication or provider behavior.

Input-purpose TDD: replaced native-select driving with explicit segmented-button actions. RED: 3 failed / 13 passed, including single-selection and retention of typed text. The controlled Nova ToggleGroup keeps the original job/experience/question contract; selection motion uses the existing Motion package with a per-input layout ID.

First GREEN: all 16 launcher tests passed. The four-file regression was 27 passed / 1 failed: profile wiring exceeded its short wait during concurrent compilation. The same failed case passed in isolation (195ms test time), so the failure was retained rather than hidden by a longer assertion timeout. Final verification runs serially to limit memory usage.

Runtime incident: host free memory fell to approximately 400 MiB and WSL service calls timed out. Closing only agent-created acceptance browsers restored over 2 GiB free memory. A diagnostic shell pipeline also lost quoting at the Windows/WSL boundary and accidentally invoked `pnpm install`. The lockfile timestamp remained 20:21 and agent-web manifest timestamp 20:59, both before this visual task; runtime dependencies are unchanged. Subsequent process diagnostics use an ignored Python script with argument arrays, not shell-built pipelines. No user browser storage, private profile or model configuration was cleared. Ego later closed its connection; reference captures completed before this interruption.

The WSL service subsequently returned `E_UNEXPECTED` even for process diagnostics. The user explicitly authorized restarting Ubuntu; the distribution was terminated and a direct readiness command succeeded. Some non-PTY verification helpers were interrupted without a terminal result; their partial logs do not count as passing gates. Verification now uses a persistent PTY, explicit recursive workspace concurrency 1, Vitest worker count 1 and a temporary Node heap ceiling. The existing `check:tsc` script serializes package checks for reproducibility on this host; heap/worker overrides affect only this verification process, not global user configuration. Memory pressure and lifecycle failures were observed, but a complete OS-level root cause was not established.

The first 1440px after capture confirms the centered material composer, compact rail, consistent surfaces and graphite CTA. Browser acceptance is still required for the review stage and mobile layout. Same-origin capabilities returned HTTP 200 after the proxy correction. The installed Next 16 documentation also confirms explicit host matching for `allowedDevOrigins`; only `127.0.0.1` was added, preserving the default localhost/subdomain allowance.

Final acceptance completed on native Windows, documented in [RA-023](../../docs/career-agent-native-windows.zh-CN.md). The prior paragraph records the intermediate state. Ignored native screenshots include `launcher-desktop.png`, `workbench-desktop.png` and `workbench-mobile.png` under `.data/native-windows-20261020`. Desktop uses 1440 × 1000; mobile uses 390 × 844 with no horizontal overflow. Reduced-motion was enabled; mobile navigation kept Tab focus inside its dialog and Escape closed it. These are focused checks, not a complete accessibility audit.

The isolated synthetic Run allowed selecting an existing user version and confirming a new title-only version, “Windows 原生验收”. Native API/Tectonic returned YAML, HTML and PDF without render failures. Actual Edge clicks completed all three downloads; their SHA256 values match that exact saved version, recorded in `download-verification.json`. The first automation download helper cancelled; it was not counted as success. This acceptance used a guest browser and offline Provider, preserving personal profile settings and avoiding new model calls.

IME TDD: an Enter event marked `isComposing` first sent incorrectly (RED 1 failed / 16 skipped); the guard passed the isolated regression. Final Windows focused suite: 4 files / 33 tests passed, covering composer, profile, review and artifact controls. `pnpm check`, native nine-package build, and final `pnpm agent-web build` passed. Existing React act notices and two unrelated non-null lint warnings remain visible; no blanket warning suppression was added. The source-owned Nova UI dependency gate still pins the same 16 runtime entries; this visual iteration adds none.

Ego Lite completed the eight reference visits before its task space connection disappeared. Product acceptance then used isolated automation contexts, without taking over the user's ordinary browser profile. Agent visual review supports the recorded layout observations; the user's assessment of the revised appearance remains pending. Real-model accuracy, broader keyboard/screen-reader coverage and all PDF-reader compatibility remain separate evidence gaps.
