# Career Agent

面向应届生与实习求职者的本地简历工作区：通过对话和材料上传收集经历，生成带来源依据的候选内容与改写，人工确认后实时预览并导出真实 PDF。

[English](README.en.md) · [文档索引](docs/README.md)

> 基于上游 [YAMLResume](https://github.com/yamlresume/yamlresume) 的排版引擎（MIT）。YAMLResume 提供 YAML 简历模型、CLI 与 LaTeX/PDF 排版流水线；Career Agent 的对话工作流、证据校验、HTTP API、工作台与评测在本仓库实现。

## 它解决什么问题

模型写的简历条目往往流畅，但错了也不容易看出来——直到面试官追问。Career Agent 把生成内容当作待验证的假设：每条候选或改写都要能指回上传材料或用户回答；材料冲突和关键信息缺口先暂停追问；结果逐条审阅，确认后才保存版本并导出。

## 当前能力

- **学生基础简历**：无需 JD，对话采集经历、追问补全、保存、实时预览并导出 YAML / HTML / PDF。
- **多材料冲突确认**：多份 YAML / JSON / 文档中的姓名、任职时间等事实冲突时暂停并逐项确认；裁决写入检查点，重新解析或条目重排时复用。
- **可选岗位定制与求职看板**：岗位收藏、筛选、投递阶段记录；从基础稿发起匹配、定制与面试准备。
- **本地运行时**：SQLite 任务状态、服务重启续跑、版本校验防覆盖、取消/重试与调用预算；`pnpm local-app` 无需账号或模型密钥即可运行离线路径。

## 现状与边界

项目处于 **Implemented for development**（本机开发级交付），不是生产级 SaaS：

- 真实模型验证只覆盖少量合成样例，不代表普遍的语义准确率或求职效果；没有真人对照实验。
- 公开部署配置、隔离 PDF 编译与部署脚本在仓库中，但目标服务器的 HTTPS、邮件送达、重启与备份恢复尚未验收。
- 无账号本地模式下，浏览器 `localStorage` 中的个人档案和 `.data/resume-agent/` 下的 SQLite 均为未加密本地数据；请勿提交或上传。Windows 上需通过 ACL 限制 `.data/resume-agent` 访问权限。
- 完整证据台账、未完成项与范围边界见[产品路线图](docs/resume-agent-product-roadmap.zh-CN.md)、[交付记录](docs/career-agent-resume-delivery.zh-CN.md)和[公开部署说明](docs/career-agent-public-deployment.zh-CN.md)。

## 快速开始

```bash
pnpm install
pnpm local-app
```

打开 <http://localhost:3100>。Windows 也可以双击根目录的 `启动CareerAgent.cmd`。

- 没有 `.env.local-app` 时，运行离线启发式 Provider：可体验材料、追问、审阅、渲染与导出，但不会改写简历文本，不代表真实模型质量。
- 要启用真实模型，在 Git 忽略的 `.env.local-app` 中设置 `RESUME_AGENT_LLM_PROVIDER=openai-compatible`，并配置 `OPENAI_BASE_URL`、`OPENAI_MODEL`、`OPENAI_API_KEY`。密钥不要提交到仓库。
- Run 默认保存到 `.data/resume-agent/local-app.sqlite`。`pnpm local-app:doctor` 只读检查数据库完整性；`pnpm local-app:smoke` 使用临时 SQLite 跑一遍不调用真实模型的本地主链路。

## 架构

| 包 | 作用 |
| --- | --- |
| `packages/resume-agent` | Agent 本体：阶段工作流、证据绑定、评估框架、学生简历与多材料冲突处理 |
| `packages/resume-agent-api` | HTTP API：Run、产物、认证、human-in-the-loop 提问、限流与本地运行时 |
| `packages/agent-web` | Next.js / React 学生简历制作与对话工作区，保留岗位定制、依据复核与运行记录 |
| `packages/reactive-resume-renderer` | Reactive Resume 三套模板的后端渲染适配器与离线 CJK 字体 |
| `packages/mini-agent` | 最小 Agent / RAG / Harness 教学切片与离线脚本 |
| `packages/core`、`packages/cli` 等 | 上游 YAMLResume 排版引擎与 CLI（见下方上游归属） |

## 文档

- **开始使用**：[快速开始与样例](docs/career-agent-resume-quickstart.zh-CN.md)、[材料输入](docs/career-agent-material-intake.zh-CN.md)、[多材料冲突合并](docs/career-agent-material-merge.zh-CN.md)
- **设计与证据**：[文档 Agent 设计](docs/career-agent-document-agent-design.zh-CN.md)、[简历交付记录](docs/career-agent-resume-delivery.zh-CN.md)、[项目作品与演示记录](docs/career-agent-portfolio.zh-CN.md)、[产品路线图](docs/resume-agent-product-roadmap.zh-CN.md)
- **运行时与部署**：[后端设计](docs/resume-agent-backend.md)、[本地运行时](docs/career-agent-runtime.zh-CN.md)、[原生 Windows 运行](docs/career-agent-native-windows.zh-CN.md)、[公开部署](docs/career-agent-public-deployment.zh-CN.md)
- **质量与评测**：[评估框架](docs/resume-agent-evaluation-harness.zh-CN.md)、[结构化输出可靠性](docs/resume-agent-structured-output-reliability.zh-CN.md)、[语义证据检索](docs/resume-agent-semantic-evidence-retrieval.zh-CN.md)
- **学习切片**：[工程学习指南](docs/career-agent-learning-guide.zh-CN.md)、[最小 Agent](docs/agent-learning-lab.zh-CN.md)、[RAG 与检索评测](docs/agent-learning-lab-rag.zh-CN.md)、[Agent Harness](docs/agent-harness-learning.zh-CN.md)
- 完整文档清单见 [docs/README.md](docs/README.md)。

## 上游与许可

- 本仓库基于 [yamlresume/yamlresume](https://github.com/yamlresume/yamlresume)（[PPResume](https://ppresume.com)，MIT）。`packages/core`、CLI、YAML 模型、模板与 LaTeX 流水线的功劳属于上游；初始的翻译与排版说明可在上游项目查看。
- 本仓库整体同样采用 MIT（见 [LICENSE](LICENSE)）。Reactive Resume / Forme / Noto 字体等第三方许可记录在 `packages/reactive-resume-renderer/` 的 `vendor/`、`resources/` 与 `provenance/` 中。
