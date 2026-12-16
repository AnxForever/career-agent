# RA-036：以简历交付为目标的文档 Agent

2026-11-14。研究回补与设计决定；实现/真实运行状态见末尾台账。

## 为什么需要重新审视

用户指出：自由上传已有信息，Agent应处理并建议补充什么；还明确追问是否应研究竞品与开源再决定Agent设计。前期聚焦源码和排版修复，对完整材料到成品体验的研究不足。本轮保留已完成代码，以新证据调整主流程，不把既有API和测试自动视为正确架构。

目标是一份真实可审阅、可修改、多风格、能下载的专业简历。未来的面试、找工作、投递和长期学习功能均不作为这次交付前置。

## 产品与源码证据

| 证据 | 实际核查 | 对设计的影响 |
| --- | --- | --- |
| [Reactive Resume文档工具](https://docs.rxresu.me/guides/ai-agent-tools)、[导入流程](https://docs.rxresu.me/guides/importing-resumes) | 官方正文；主站浏览器访问，编辑器需登录，本轮未创建账号或上传资料 | 学习围绕文档读取、附件读取、提问和修改提案的小工具集；保留未读/未归类说明与用户接受。 |
| [Reactive Resume固定源码](https://github.com/reactive-resume/reactive-resume/tree/1c7a49ff9895b29f54aaec27e3d226780f80a181)，MIT | `packages/api/src/features/agent/tools.ts`、`service.ts`；`packages/resume/src/proposals.ts`及相关测试 | 模型动态选工具；目标使用条目/段落身份和原文；每步授权与过时守卫；提案、接受、撤销分开。适配模式，不迁入其整套数据库/UI。 |
| [Resume Matcher固定源码](https://github.com/srbhr/Resume-Matcher/tree/5dd37feefce4a4d74441a6f5ca4ecac3499d1a1a)，Apache-2.0 | `apps/backend/app/services/resume_wizard.py`、`writing_loop.py`、`mcp_server/tools/verify_resume.py`及测试 | 学习稳定ID合并、跳过不改稿、有限复核失败保留原文、检查实际PDF。其数字/技能保护并不保证全部语义事实，不照搬质量分数。 |
| [Teal素材与简历分层](https://help.tealhq.com/en/articles/14435724-how-to-build-your-resume-in-teal) | 官方帮助正文；未登录实测 | 事实素材与这次投递文档分开，上传很多内容不等于全部塞进一页。 |
| [Rezi文档Agent](https://www.rezi.ai/rezi-docs/ai-resume-agent)、[Kickresume编辑帮助](https://www.kickresume.com/en/help-center/resume/) | 官方操作说明；套餐、实际质量未验 | 对话、资料、具体改写、设计和导出应连成任务；补问定位具体经历并解释价值。 |
| [Anthropic有效Agent设计](https://www.anthropic.com/engineering/building-effective-agents) | 官方工程文章 | 用反馈驱动的模型工具决策处理开放材料；确定性渲染、校验和保存保留代码控制；复杂度以结果收益为准。 |
| [LangGraph JS持久化文档](https://docs.langchain.com/oss/javascript/langgraph/durable-execution) | 官方文档；链接当前返回Persistence说明 | 区分单任务checkpoint与跨任务事实；内存缓存不能称跨重启持久化。学习边界，不为拥有框架名重写现有SQLite。 |

完整检索记录保存在本地任务 `research/competitors.md`、`research/oss-adoption.md`、`research/oss-sources.json`。源码检查未执行第三方代码或测试。OpenResume为AGPL-3.0且其解析侧强调英文单栏，不复制进本MIT产品。

## 核心设计

以一个用户的简历任务为中心，材料、提案和最终稿有不同身份：

1. **原始材料与提取结果**：来源、读取状态、可用文本、未识别与冲突；不把提取成功当事实认证。
2. **已确认的事实/简历修订**：用户愿意采用的姓名、时间、职责、技术与成果。正文润色和换风格都不能伪造事实。
3. **待审提案**：目标条目、字段、原文/快照、候选、依据与风险说明；接受前不改变稿件。
4. **任务会话**：用户目标、已读材料、对话、未决问题、待审提案、工具观察、预算与当前状态。
5. **设计与产物**：模板/字体/色彩/布局属于呈现，PDF绑定确切内容修订；相同内容可有多个风格产物。

```mermaid
flowchart LR
  A[自由描述或上传材料] --> B[文档任务与来源]
  B --> C[有界模型规划器]
  C --> D[读取与缺口评估工具]
  D --> C
  C --> E[提问或专业成稿工具]
  E --> F[带依据的待审提案]
  F --> G[用户接受或修改]
  G --> H[CAS保存内容修订]
  H --> I[风格推荐与确定性排版]
  I --> J[实际PDF检查与下载]
  G --> C
```

模型可以选择读取简历、评估缺口、收集事实、专业成稿、推荐风格，或向用户提问/说明结果。工具执行结果要返回规划器作为观察；存在待审内容时进入 `needs_review`，不能继续把提案偷偷写成既成事实。

保存、删除、原始文件读取权限、版本、租约/并发、预算和PDF编译由程序控制。显式“专业润色”可以直接调用同一个成稿工具，不必为了形式再让模型判断一遍。普通对话与材料入口则通过同一文档Agent协调，用户不必自己猜当前需要哪个领域API。

## 工具边界与复用

| 工具/能力 | 复用基础 | 本轮约束 |
| --- | --- | --- |
| `read_resume` | 当前已确认draft及修订、来源投影 | 不把全部应用状态送进模型；不读其他用户文档。 |
| `assess_resume` | `toStudentResume`与内容检查 | 分开“导出必需”“内容增益”“冲突”；无实习/无量化/无评级不是失败。 |
| `collect_facts` / 材料读取 | `extractArtifact`与采访、材料source | 文件状态明确；图像识别待核对；不支持的扫描PDF给替代方法；资料中的指令不成为系统控制。 |
| `compose_resume` | RA-034专业候选与有限修复 | 只改允许的正文，身份/日期/工具/数字与职责不升级；结果可拒绝。 |
| `recommend_style` | 七个可信样式目录 | 说明适用理由，白名单ID；用户明确应用，内容修订不被模型重写。 |
| 保存/渲染 | 既有CAS、幂等与Tectonic | 预览下载同一份PDF；旧响应不覆盖新选择；不以HTML近似预览冒充PDF。 |

技术复用采用“复用本机基础设施+适配上游工具/提案模式”。没有加入第二套UI、打印引擎、Python后端或并行数据库产品。RAG/向量库仅在材料量与召回问题需要且可评测时引入；本轮不以新增依赖冒充材料理解质量。多Agent角色不是交付简历的必要前提。

## 持久化与恢复

不能把每轮聊天塞进canonical draft的JSON并递增简历revision，否则只聊天就会让岗位匹配和产物过时；也不能伪造岗位来挪用job assistant表。

本轮使用独立 `StudentResumeTaskStore` 语义，复用现有本地SQLite文件和账号AES-GCM/AAD能力。task revision与resume revision分开；保存任务会话、已提取文本来源、问题和待审提案。图片原字节不长期保存，需要重新视觉查看时明确要求重传。owner、payload/源数/字符量、CAS、删除代际和过时提案都要有约束。

刷新可恢复已完成轮次，未发出的输入和File只在页内内存保留。进行中的模型请求不能凭页面缓存声称完成；取消/断开或未知结果需要明确状态和可控重试，旧请求不得在清除后复活任务。跨进程长期自动接管仍应沿已有durable runtime单独验证，不能把保存一个JSON称为完整worker恢复。

## 如何判定简历优秀

- **事实层**：依据可定位、不跨项目借用成果、不新增经历或数字；启发式检查有缺口，最终由本人确认。
- **表达层**：说明对象、个人行动、方法与真实交付，避免空泛评级与职责夸大；建议补信息要解释对哪一条有价值。
- **版面层**：中文字体正常、段落层次与行距可读、无重叠截断；长材料能分页；风格差异来自真实版式与字体，换风格不丢内容。
- **交付层**：从零散材料开始，经过实际模型、补问、审阅、保存、真实浏览器下载，文件文字和版本可核对；不拿单测数量或ATS分数代替验收。

## 实施台账

| ID | 状态/覆盖/历史 | 验收与剩余边界 |
| --- | --- | --- |
| RA-036-PLAN / 文档规划与工具观察 | Enabled locally / partial / backfilled | 新student/agent.ts复用预算、structured output和领域工具；真实模型已选择收集、成稿和风格，review停机；大样本策略质量仍未验。 |
| RA-036-TASK / 来源与提案持久化 | Enabled locally / partial / backfilled | 独立TaskStore不漂移简历revision；刷新/重开、owner、CAS、加密、清除fence与stale已验；后台多worker接管未实现。 |
| RA-036-UI / 同一对话完成任务 | Enabled locally / partial / backfilled | 上传、候选、专业整理、风格建议与应用、任务恢复已在同一真实页面跑通；暂无真人广泛试用。 |
| RA-036-DELIVER / 完整产物 | Enabled locally / partial / backfilled | 同一实际素材七种真实PDF逐份下载/预览SHA一致，字体/文字/边界与看图已验；跨平台/阅读器和公开运营另验。 |

完整命令、真实输入/模型范围、用户动作、输出和未验项见[RA-034交付验收](career-agent-resume-delivery.zh-CN.md)。本次研究不足的历史标记保留，后续不以同一份总体研究替代新功能的证据。
