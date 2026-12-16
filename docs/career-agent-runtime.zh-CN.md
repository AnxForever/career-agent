# 岗位 Agent、持久会话与项目验收：RA-029

> 2026-11-01。用户授权持续完善，直到项目能够成为个人简历和面试中有实际作用的 Agent 工程项目。本文件先于实现建立，当前为 Implemented for development / Enabled locally，证据 Partial。岗位内 Agent 已完成真实模型小样本和本机浏览器闭环；不宣称公开生产运营或真实求职效果。

## 用户结果与简历项目验收

用户在已收藏岗位中向“岗位助手”表达目标，例如“分析这个岗位，看看我的经历哪里不足，再准备申请”。模型从受限工具中选择下一步，服务端验证并执行，将真实工具结果反馈给模型，再选择下一步或结束/追问。对生成新简历的提议必须由用户确认。刷新后仍能读到会话、分析报告、面试准备和同一任务链接。

本轮完成标准：至少三种不同用户目标通过同一 Agent 决策循环；至少两类只读工具与一种需确认的副作用工具；服务端持久会话、明确失败/取消/恢复；真实模型的小样本工具选择评估；可以独立运行的合成演示、可重复 Eval、可据实描述的简历项目素材。不是以文件数量、框架名称或页面数量判断成熟度。

不因本次功能完成宣称生产 Operational、真实学生效果、招聘收益或通用自主 Agent。真实用户盲评与目标主机运营无法用模拟测试代替；公开部署/推送需要另行授权。

## 研究与设计决定

- 本地证据：`LlmClient.completeJson` 已提供 provider-agnostic 结构化调用；旧 `/v1/chat` 只有 reply/readyToGenerate，不能称为工具调度。RA-028 已解决岗位、基础稿版本、固定 Run ID、事务配额和恢复，应复用；现有 Run 的 stop 只停止前端观察，不等于取消生成。
- [Anthropic agentic systems](https://www.anthropic.com/research/building-effective-agents) 区分预先编排工作流与模型根据观测动态选择工具的 Agent；采用有界决策循环和工具反馈。该文章注明最初发表于 2024 年，部分工具生态已更新，本轮只引用架构概念。
- [OpenAI 官方工具调用指南](https://developers.openai.com/api/docs/guides/function-calling) 说明模型请求工具、应用执行并返回观测、模型继续或完成的循环。采用这一责任分工；本项目通过现有 JSON seam 实现应用层结构化工具协议，不虚称采用原生 Responses/function_call wire protocol，也不绑定特定厂商 SDK。
- [LangGraph persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence) 区分线程内 checkpoint 与跨线程事实存储。采用这一分离：会话/工具日志不自动成为简历事实，已确认基础稿才是候选人材料；本次不迁移原有 SQLite/outbox。对比而言，立即换框架需要重验既有认证、HITL 与副作用路径，目前没有相应用户收益证据。

## 特性证据台账

| ID | 用户结果与生命周期 | 状态 / 覆盖 / 历史 | 验收与主要边界 |
| --- | --- | --- | --- |
| RA-029A | 模型按目标选择工具、看到结果后继续或追问 | Implemented / Enabled locally / Partial / none | 20 项核心测试；同文本不同模型决策、未知工具、预算与中止；真实 v2 六个合成目标满足策略断言。缺真实用户与独立泛化集 |
| RA-029B | 会话跨刷新/重启恢复、删除、停止和重试 | Implemented / Enabled locally / Partial / none | AES/owner/CAS/幂等/墓碑/fence 回归；真实会话刷新与已完成状态重启恢复；假时钟验证活动租约过期可见恢复。缺目标主机/多实例运营演练 |
| RA-029C | 岗位分析与简历匹配可单独使用 | Implemented / Enabled locally / Partial / reopened-by-change | JobSpec 与词法证据匹配只读；结果反馈与版本相容观察复用；真实浏览器匹配不创建Run。引用不等于语义真实性认证 |
| RA-029D | 面试准备来自岗位要求与已确认经历 | Implemented / Enabled locally / Partial / none | 模型选择准备工具，确定性问题模板引用岗位原文/经历；真实跨轮直接复用匹配结果。未进行真人面试质量评估，也不含完整模拟面试评分 |
| RA-029E | 审核生成动作后启动既有可靠任务 | Implemented / Enabled locally / Partial / reopened-by-change | 确认前零Run、重复确认、确认/停止竞态和写引用故障恢复回归；真实生成后实际PDF下载，基础稿独立。默认输出PDF/HTML/YAML，样式沿用保存模板 |
| RA-029F | 可重跑Eval和可讲述的项目成果 | Implemented / Enabled locally / Partial / reopened-by-change | `pnpm assistant:eval`；8个scripted场景、独立v1/v2真实报告、源码摘要、作品说明和隔离演示配置。均为合成开发集，不外推人群效果 |

## 契约与运行边界

```mermaid
flowchart LR
  U[用户目标] --> S[持久会话与版本检查]
  S --> M[模型选择下一动作]
  M --> V[Schema 与工具白名单]
  V --> R[只读分析 匹配 面试准备]
  R --> O[结构化结果与来源]
  O --> M
  V --> H[生成提议 等待用户确认]
  H --> J[既有 JobRun 幂等服务]
  J --> W[工作台审阅 版本与导出]
  M --> F[完成或追问]
```

模型可以选择动作，但不能绕过确认门或给自己增加工具。会话数据库保存状态，模型本身不拥有数据库权限；用户看到的工具事件来自服务端实际执行。原有简历生成仍是确定性的阶段编排，作为新 Agent 调用的一项领域能力。

- 每岗位一个线程，以 owner + jobId 隔离；服务端保存用户可见消息、turn、工具状态与结果。默认上下文只取有限最近消息和必要工具摘要，整份历史不反复拼接；不写浏览器 localStorage。
- 工具白名单：`analyze_job`（只读岗位结构）、`match_resume`（只读需求与证据）、`prepare_interview`（面试准备）、`tailor_resume`（生成提议，等待确认）。工具不能接受由模型指定的任意 owner、路径、URL fetch 或 shell 命令，资源作用域由服务端绑定。
- 每次决策是严格 schema 的 final/clarify/tool，不保存隐藏推理或 raw completion。可展示简短行动目的及真实执行事件。模型控制能力选择；权限、预算、版本检查、确认与副作用由确定性代码控制。
- 每 turn 最多 3 次工具动作、有限模型调用与 token；重复同一只读工具可复用本 turn 的结果。达到限额返回可理解的边界，不继续无限循环。
- 用户消息先持久预留幂等操作，后启动后台计算；UI 通过GET读取真实状态。只读GET不触发模型。停止会话计算会使后续提交无效；已创建的独立Run仍继续，UI明确提示。
- 操作 phase 与用户可见 turn 状态分开。确认前持久化 `confirming` 以及由 sessionId/turnId 导出的稳定 JobRun 幂等键；如果 Run 已创建而会话引用未写回就中断，显式恢复优先读取同一 RA-028 receipt，并补回原 run_reference，不重新规划或重新消费相同任务额度。恢复已创建任务也不能被后来修改的基础稿阻断。
- 会话状态与Job投递状态分开；基础稿只读。确认生成时复核job revision、resume ID/revision，使用稳定动作幂等键调用RA-028能力；重复确认不会产生重复Run。
- Provider收到请求到结果持久化之间无法保证恰好一次；中断标记可恢复/结果未知，用户明确重试可能再次发生模型调用。不能以SQLite事务宣称外部模型billing原子性。
- GET 对租约已过期的 planning/confirming 轮次做纯读投影，分别显示 outcome_unknown/interrupted，不改 revision、不续租、不触发模型。这样异常重启后能从界面发起恢复，而不是永久显示处理中。未过期租约仍显示 running。
- 写入消息、删除会话及轮次动作提交 expectedSessionId + expectedRevision，防止清除重建后的版本号 ABA。删除后保留 scope 内幂等键的哈希墓碑，不保留正文；旧首条请求不能重建已清除会话或再次消耗额度。
- 认证模式AES-GCM加密会话、AAD绑定owner/job；本机无账号SQLite遵循已有本机数据边界。消息、报告、总turn数和payload字节有明确上限，删除会话不删基础稿/岗位/既有Run。

## 反例与实现顺序

先写并运行失败测试，再实现单个行为。优先：持久消息/owner、模型工具选择、只读工具、不完整材料追问、未知工具/JD注入、预算停止、工具结果反馈、确认前零副作用、确认后稳定Run、版本ABA、重复请求/配额、取消迟到写入、进程中断重试、删除会话、账号切换与未发送输入保护。不能把实现后补测试记成历史RED。

随后进行核心/API/UI集成、构建、全仓check、独立HTTP/浏览器、合成真实模型小样本。最终写下实际命令、样本数、工具决策/执行结果、失败、延迟及usage；不保存真实简历、原始Prompt、Provider completion或密钥。

## 实现与验收记录

### 已观察的初始 RED

- API：`pnpm agent-api test src/assistant-http.test.ts` 的空会话 GET 为 404（预期 200），首次消息 POST 为 404（预期 202）；确认生成的端到端测试也先在消息 POST 404 处失败。
- 核心：`pnpm agent test --maxWorkers=1 src/assistant/agent.test.ts` 初次因缺少 `assistant/agent.ts` 失败；先建立结构化契约，再逐行为实现。初始 import RED 不单独算某个语义边界已被验证，仍需后续断言结果。
- Eval：测试首先因缺少 `assistant-evaluation` 模块失败；独立合成场景与工具序列/禁止动作/澄清/报告脱敏断言先建立，后接生产核心。

### 设计反例

1. 只向 Provider 传 AbortSignal 不足以证明会话能及时停止：忽略信号的适配器会使 await 永久悬挂。需要真正竞速中止信号、清理监听/计时器，迟到结果不得推动下一工具或提交状态。
2. 使用预算上限作为 usage schema 上限会丢失“实际已超限”的失败证据。执行预算与可观测数据校验必须分开，记录实际安全数值，不截断成看似未超限。
3. 工具结果裁剪证据时可能留下无处查看的 evidenceId；匹配与面试问题需要引用闭合，并给出可见来源。
4. 确认生成后的跨存储失败窗口需要独立 phase 和稳定回执，不能当成普通模型 turn 重试。

### 实际缺陷与修复

1. **模型修复开销与澄清策略。** 首轮真实 v1 为 4/6：定制前的只读准备被过窄 allowlist 误判；纯泛指请求先分析再澄清则是真实策略失败。保留原报告，只修评估误判和通用澄清策略。初始岗位分析请求没有给完整 JSON 键/枚举形状，expectedShape 仅在失败修复时注入；新增失败断言后，把格式和边界放到首个分析请求，保留原结构修复保险。v2 用同一六场景重跑，6/6 满足策略断言；不拼接不同轮次成功数，也不把两次观察当严格 A/B。
2. **真正的启动链与注入测试。** 单测显式注入 assistantLlm 能通过，但 runtime 默认启动曾遗漏将已配置 Provider 传给岗位助手，真实页面显示 503。修正启动接线，并使用实际 `startAgentApiServer` + 本地 mock Provider HTTP 验证配置路径。
3. **确认重放。** 首次确认已经成功，重发原 expectedRevision 却被 CAS 拒绝。现在先识别同 session/turn 已确认的同一动作，返回原引用；相反决策仍冲突，不创建新 Run。
4. **确认中取消。** 三种存储原先都允许 confirming 变成 cancelled，但独立 Run 仍可能创建且引用无法写回。实际 RED 后在事务内拒绝该状态取消；HTTP 竞争回归证明返回 409、随后只有一个 Run 和完整引用。UI 此时显示已确认/启动中，不显示停止按钮。
5. **跨存储中断。** 注入 Run 创建成功但会话写引用失败，推进租约后显式重试；测试得到相同 runId、规划器没有重跑、只消费原规划和 Run 两份工作额度。GET 租约投影另有 HTTP 假时钟回归。
6. **删除/恢复。** 实测旧首消息 key 能在删除后重建线程、旧 sessionId 能撞上重建后的相同 revision；先观察 RED，再加入哈希墓碑与 expectedSessionId，清除后不复活。
7. **导出默认项。** 首个真实 Agent 创建的 Run 只有文本/HTML格式。助手提议现在从学生模板派生样式，默认 PDF/HTML/YAML；测试使用非默认 academic-classic→modern-classic。第二次真实生成完成后，已由浏览器点击下载 PDF。
8. **界面运行问题。** Base UI 实际提供 data-orientation，但旧 Tabs 样式使用 data-horizontal，标签栏被拉到约2800px并把内容挤向右侧；修正真实属性/方向传递。只读报告折叠、会话面板限定高度、面试来源可展开；创建时的 queued 引用不能覆盖岗位最新 completed/missing 状态。
9. **调用前检查报告目的地。** Eval CLI 曾到完成模型调用后才发现输出文件已存在。现在在创建 client/运行场景前检查目录与目标文件；重复输出路径立即以稳定错误退出，末尾仍独占写入防并发覆盖。
10. **最终静态门禁。** 全仓 Biome 发现核心 finish 分支重赋参数；改为不可变的终态派生值，并将 deadline 初始化范围收敛，原取消/失败相关 30 项测试复验通过。没有改模型提示或评估门槛。

### 本机证据与验证边界

| 验证 | 结果 | 说明 |
| --- | --- | --- |
| 核心全包 `pnpm agent test --maxWorkers=1` | 34 files / 449 passed / 1 skipped | 跳过显式真实 embedding 实验；最终静态小修后核心/structured-output 30 项复验通过 |
| API全包 `pnpm agent-api test --maxWorkers=1` | 16 files / 263 passed / 1 skipped | 包含授权、加密、CAS、墓碑、租约、确认竞争、故障恢复、真实启动配置与关闭恢复；环境依赖PDF测试跳过 |
| 前端全包 `pnpm agent-web test --maxWorkers=1` | 36 files / 461 passed | 包含迟到响应、未发输入、模式标签、确认过渡、来源展开、旧Run状态不覆盖与缺失记录不复活 |
| fake Eval | 8/8，17次scripted调用 | 只证明固定场景和评估器行为，非模型质量 |
| 真实 Eval v1 | 4/6，28次调用，21,722输入/9,335输出token，70.929s | 一项评测误判、一项真实过早分析；旧报告保留 |
| 真实 Eval v2 | 6/6，16次调用，14,038输入/3,723输出token，29.733s | DeepSeek flash；同一组六个合成开发场景，单轮探索，不外推准确率或真实求职收益 |
| 独立HTTP烟测 | 7项通过 | 消息幂等/CAS、确认前零Run、确认重放、GET只读、删除不删Job/Run、旧请求不复活 |
| 真实模型浏览器 | 4个持久turn、2个完成Run，实际PDF下载 | match→刷新→直接prepare_interview→生成提议→确认；修复默认格式后再次生成含PDF；基础稿仍revision1 |
| 原生PDF下载 | 40,250字节，头部 `%PDF-1.7` | SHA-256 `8bc5f90780158b5ca35330ac298914b63e78419cec0075903169b007e963e4fb`；不代表更多模板/设备排版矩阵 |
| 本机重启与布局 | 已完成会话重启后保留；桌面Tabs为column/32px，Panel720px；390px下scrollWidth390、composer底775<844，浅/深色截图已查看 | 活动任务崩溃用假时钟和故障注入证明；不是目标服务器或真机键盘验收 |

三包合计 1,173 项通过、2 项环境相关实验跳过。最终 `pnpm check` 退出 0：498 个源文件、UI依赖门禁和全仓 TypeScript 通过，保留 email/oauth 两条旧 non-null warning；addlicense 二进制缺失会跳过，另核对当前 78 个未跟踪 TS/TSX 均有 MIT 头。核心/API 的 ESM+DTS 与前端生产构建通过，最新 API 重启后的独立 7 项 HTTP 烟测再次通过。使用指南已同步基础简历→岗位助手→审阅导出流程。

Ego曾出现 `chrome-extension://.../inpage.js` 的 `func sseError not found`；调用栈来自浏览器扩展，不计作产品运行错误，也未改动/禁用用户扩展。生产构建预览重新验证恢复四轮会话，界面没有开发错误浮层；390px 的生产浅/深色截图和展开的面试原文/经历引用已查看。测试数据与截图/PDF在 Git 忽略的 `.data/ra029-20261101`；只有合成 fixtures、代码、配置样例和安全摘要进入项目文档。

可复制的演示配置、评估命令、项目表述与面试追问见 [项目作品记录](./career-agent-portfolio.zh-CN.md)。剩余边界仍包括真实学生试用、独立 held-out 数据、人类盲评、长期事实记忆、跨岗位规划、自动投递和公网运营；不声明 Operational。
