# Career Agent

A local-first resume workspace for students and internship applicants: collect experience through conversation and uploaded materials, generate source-backed suggestions and rewrites, review and confirm them, then preview and export real PDFs.

[简体中文](README.md) · [Documentation index (Chinese)](docs/README.md)

> Built on the upstream [YAMLResume](https://github.com/yamlresume/yamlresume) typesetting engine (MIT). YAMLResume provides the YAML resume model, CLI and LaTeX/PDF pipeline; Career Agent's conversational workflow, evidence checks, HTTP API, workspace and evaluation harness are implemented in this repository.

## Why it exists

LLM-written resume bullets are fluent — and fluently wrong claims look identical to correct ones until an interviewer asks a follow-up. Career Agent treats generated content as hypotheses: each suggestion or rewrite should point back to uploaded material or the user's answer; conflicts and missing facts pause for confirmation; results are reviewed item by item before versions are saved and exported.

## Current capabilities

- **Student resume workspace**: build a resume without a JD through conversation, fill gaps with targeted questions, save, preview and export YAML / HTML / PDF.
- **Multi-material conflict confirmation**: when name, dates or other facts disagree across YAML / JSON / documents, the run pauses and asks the user to decide. Decisions are stored in the checkpoint and reused across re-ingestion and reordering.
- **Optional job tailoring and job board**: save/filter jobs and application stages; tailor from a saved base resume with matching and interview preparation.
- **Local runtime**: SQLite task state, restart recovery, version checks against silent overwrite, cancellation/retry and call budgets. `pnpm local-app` runs the offline path without an account or model key.

## Status and limits

**Implemented for development**, not a production SaaS:

- Real-model checks cover a small set of synthetic cases only. They are not evidence of general semantic accuracy or job-search outcomes; there is no human controlled trial.
- Public-deployment configs, isolated PDF compilation and deployment scripts are in the repository, but target-host HTTPS, mail delivery, restart and restore acceptance are not verified.
- In anonymous local mode, the browser `localStorage` profile and the SQLite files under `.data/resume-agent/` are unencrypted local data. Never commit or upload them. On Windows, restrict `.data/resume-agent` with an ACL.
- See the [product roadmap](docs/resume-agent-product-roadmap.zh-CN.md), [delivery record](docs/career-agent-resume-delivery.zh-CN.md) and [deployment runbook](docs/career-agent-public-deployment.zh-CN.md) (Chinese) for the evidence ledger and remaining gaps.

## Quick start

```bash
pnpm install
pnpm local-app
```

Open <http://localhost:3100>. On Windows you can also double-click `启动CareerAgent.cmd`.

- Without `.env.local-app`, the app runs an offline heuristic provider: materials, questions, review, rendering and export work, but resume text is not rewritten and this is not a real-model quality check.
- To use a real model, set `RESUME_AGENT_LLM_PROVIDER=openai-compatible`, `OPENAI_BASE_URL`, `OPENAI_MODEL` and `OPENAI_API_KEY` in the git-ignored `.env.local-app`. Never commit secrets.
- Runs are stored in `.data/resume-agent/local-app.sqlite` by default. `pnpm local-app:doctor` checks database integrity read-only; `pnpm local-app:smoke` runs the local path with a temporary SQLite database without calling a real model.

## Architecture

| Package | Role |
| --- | --- |
| `packages/resume-agent` | Agent core: staged workflow, evidence binding, evaluation harness, student resume and multi-material conflict handling |
| `packages/resume-agent-api` | HTTP API: runs, artifacts, auth, human-in-the-loop questions, quotas and local runtime |
| `packages/agent-web` | Next.js / React student resume conversation workspace with optional job tailoring, evidence review and run history |
| `packages/reactive-resume-renderer` | Backend renderer for three Reactive Resume templates with offline CJK fonts |
| `packages/mini-agent` | Small Agent / RAG / Harness learning slices and offline scripts |
| `packages/core`, `packages/cli` and others | Upstream YAMLResume typesetting engine and CLI (see attribution below) |

## Documentation

Most detailed design and evidence documents are currently written in Chinese. Start with the [documentation index](docs/README.md), or these entry points:

- [Resume quickstart and samples](docs/career-agent-resume-quickstart.zh-CN.md)
- [Document-agent design and tradeoffs](docs/career-agent-document-agent-design.zh-CN.md)
- [Resume delivery record](docs/career-agent-resume-delivery.zh-CN.md)
- [Backend design](docs/resume-agent-backend.md) · [Product roadmap](docs/resume-agent-product-roadmap.zh-CN.md)
- [Evaluation harness](docs/resume-agent-evaluation-harness.zh-CN.md) · [Structured-output reliability](docs/resume-agent-structured-output-reliability.zh-CN.md)
- [Learning guide](docs/career-agent-learning-guide.zh-CN.md)

## Upstream and license

- Built on [yamlresume/yamlresume](https://github.com/yamlresume/yamlresume) ([PPResume](https://ppresume.com), MIT). `packages/core`, the CLI, the YAML model, templates and LaTeX pipeline belong to the upstream project.
- This repository is released under the MIT License (see [LICENSE](LICENSE)). Third-party notices for Reactive Resume, Forme and Noto fonts live under `packages/reactive-resume-renderer/` (`vendor/`, `resources/`, `provenance/`).
