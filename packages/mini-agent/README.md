# @yamlresume/mini-agent

一个从零手写的**最小 Agent**，用来按“需求 → 设计 → 代码”的顺序学习 Agent 工程。
它不是生产实现：生产版本在 `packages/resume-agent`，这里刻意只保留 6 块积木；
RAG（RA-031）和 harness（RA-032）是之后按同一方法追加的两个学习切片。

## 6 块积木

| # | 需求（先问“最少需要什么”） | 代码 | 验收 |
| --- | --- | --- | --- |
| 1 | 入口：输入从哪来，回答往哪去 | `src/cli.ts` | `--demo` 与 `-p` 两种入口都能跑通 |
| 2 | 主循环：调模型 → 执行工具 → 写回结果 → 再调模型 | `src/loop.ts` | 最终回答 / 步数预算 / 工具预算三种停止原因 |
| 3 | 模型接口：换模型不改循环 | `src/contracts.ts`（`LlmAdapter`）、`src/llm/` | 脚本模型与真实供应商可互换 |
| 4 | 工具箱：能执行，还要告诉模型有哪些工具 | `src/tools.ts`、`src/tools/builtin.ts` | 参数校验、超时、截断、未知工具都变成观测 |
| 5 | 会话记录：模型失忆，每轮重发整段对话 | `src/session.ts` | 旧轮次被重放；裁剪只删整轮 |
| 6 | 系统提示词：它是谁、守什么规矩 | `src/prompt.ts` | 一处定义，每轮注入一次 |

## 设计问题 → 被逼出来的概念

- **6 块怎么组装？** 入口负责装配（工具、模型、会话），循环只认接口 → 依赖注入。
- **换模型怎么不改循环？** `LlmAdapter` 是唯一契约 → 服务/适配器模式。
- **卸一个工具怎么撤干净？** `ToolRegistry.unregister` 一处删除，循环从不写死工具名 → 插件注册表。
- **一个模块出错怎么不拖垮全部？** 工具异常/超时/参数错误都转成 observation，监听器异常被吞掉，模型错误才终止 → 错误边界 + 事件。
- **什么时候停？** 最终回答、`maxSteps`、`maxToolCalls`、`AbortSignal` → 生命周期与预算。

## 运行

```bash
# 离线演示：脚本模型 + clock 工具，不需要密钥
pnpm mini-agent exec tsx src/cli.ts --demo -p "现在几点了？"

# 真实模型（OpenAI 兼容接口，原生 function calling）
OPENAI_API_KEY=... OPENAI_BASE_URL=... OPENAI_MODEL=... \
  pnpm mini-agent exec tsx src/cli.ts -p "用 calculate 算 (12+8)*3"

# 交互式 REPL；/reset 清空会话，/exit 退出
pnpm mini-agent exec tsx src/cli.ts
```

工具默认只有 `clock`、`calculate`、`read_text_file`（根目录越权会被拒绝、单文件 16 KiB 上限）。

## RAG 与检索评测（RA-031）

在 6 块积木之外，仓库里还有一组不依赖网络的检索模块，用来练习“检索质量要有标注集”：

| 步骤 | 代码 | 说明 |
| --- | --- | --- |
| 切分 | `src/rag/chunk.ts` | 按 Markdown 标题切块，保留 `docId` 与起止行号 |
| 索引 | `src/rag/bm25.ts` | BM25；中文按字符 bigram，英文按单词 |
| 工具 | `src/tools/knowledge.ts` | `search_knowledge` 返回 `[docId:start-end]` 引用头 |
| 评测 | `src/rag/eval.ts` | Recall@k、MRR，并与词袋 baseline 对照 |

```bash
# 语料在 examples/knowledge/，标注在 examples/rag-cases.ts
pnpm mini-agent eval:rag            # 评测并对比 baseline
pnpm mini-agent exec tsx scripts/eval-rag.ts --list   # 打印 chunk 清单
```

教学语料只有 12 个块、15 条查询；数字用于理解指标，不代表生产检索质量。

## 恢复与持久化（RA-032 H1）

`runAgent` 只在内存里跑；harness 负责一次任务的生命周期。循环在每次状态变化后把
`messages / steps / toolCalls` 交给调用方，`FileRunStore` 一个 run 一个 JSON 快照，
先写临时文件再 rename。

| 概念 | 代码 | 说明 |
| --- | --- | --- |
| 记录 | `src/harness/store.ts` | `RunRecord`（zod 校验 + `version`）、`RunSummary` |
| 存储 | `FileRunStore` | `save` / `load` / `list`；截断、版本不符、非法 id 都明确报错 |
| 启动 | `runWithCheckpoint` | 每次模型回复、工具观测、最终答案后落盘 |
| 恢复 | `resumeRun` | 重放整段对话；已完成的 run 直接返回，不重复回答 |
| 幂等 | `toolCallId` | 恢复时跳过已有观测的工具调用，只补做缺失的调用 |

```bash
# 离线演示：第一次运行在第一个副作用后中断，第二次从磁盘恢复
pnpm mini-agent harness:demo
```

演示会打印两次运行的 `status`、消息序列与副作用计数：`a` 只执行一次，恢复后补做 `b`。

## 多阶段工作流（RA-032 H2）

一次 `runAgent` 回答一个问题；工作流把多个阶段串起来，并在每个阶段边界落盘。阶段失败后
从第一个未完成阶段继续；已记录的副作用直接重放结果，不会再次执行。

| 概念 | 代码 | 说明 |
| --- | --- | --- |
| 工作流 | `WorkflowDefinition` | `name` + 有序 `stages`；状态在阶段之间显式传递 |
| 记录 | `src/harness/workflow.ts` | `WorkflowRecord`：`completed`、`state`、`effects` 台账 |
| 存储 | `FileWorkflowStore` | 与 `FileRunStore` 共用原子写、id 校验与 `HarnessStoreError` |
| 启动/恢复 | `runWorkflow` / `resumeWorkflow` | 已完成原样返回；`completed` 必须是定义的前缀 |
| 幂等 | `effect(stage:key, run)` | 结果立即落盘，重试时直接返回；语义是 at-least-once |

```bash
# 离线演示：send 阶段发信后失败，恢复后邮件只发一次
pnpm mini-agent workflow:demo
```

演示会打印失败记录、`effects` 台账与恢复后的最终状态；`已发出的邮件` 始终只有一封。

## 审批门（RA-032 H3）

有副作用的阶段可以要求人工批准：`gatedEffect(key, detail, run)` 先写审批单再执行。没有
决定时工作流停在 `awaiting_approval`；批准后继续，拒绝后记录 `rejected` 与原因，副作用
都不会发生。决定存在独立的 approval store，重启与重复 resume 都不会重置。

| 概念 | 代码 | 说明 |
| --- | --- | --- |
| 审批单 | `ApprovalRecord` | `pending` / `approved` / `rejected`，含原因与决定时间 |
| 存储 | `FileApprovalStore` | 复用原子写与 `HarnessStoreError`；`requestId` 由三元组哈希得到 |
| 门 | `ApprovalGate` | `request` 幂等；`decide` 只能从 pending 出发，翻转报 `approval_conflict` |
| 暂停 | `awaiting_approval` | 记录带 `approval` 指针；没有决定时效果不执行 |
| 拒绝 | `rejected` | 记录带错误原因；再次 resume 仍拒绝 |
| 失败关闭 | 缺少 `gate` | 要求审批却没接门时直接失败，绝不无审批执行 |

```bash
# 离线演示：同一工作流分别走拒绝与批准两条路径
pnpm mini-agent approval:demo
```

演示的拒绝路径 `已发出的邮件` 始终为空；批准路径只发一封，`effects` 里有授权结果。

## 结构化遥测与脱敏（RA-032 H4）

排障需要时间线，但日志不能复制正文。`harness/telemetry.ts` 的事件契约只有 id、名字、计数、
状态与摘要：goal 与工具预览记成 `{ chars, digest }`，错误只记长度，审批 `detail` 根本不进
日志。

| 概念 | 代码 | 说明 |
| --- | --- | --- |
| 事件 | `TelemetryEvent` | 11 种类型，zod 按 type 校验；未知字段在写入时被剥掉 |
| 脱敏 | `redactText` / `probeText` | 屏蔽 email、Bearer、API key；正文只留长度与 sha256 摘要 |
| 记录 | `TelemetryRecorder` | 同步入队、后台串行写；`flush()` 报告写失败 |
| 采样 | `sampleRate` | 只采 step/tool 事件，起点/终态/阶段边界永远保留 |
| 存储 | `FileTelemetryStore` | 一个 run 一个 `.ndjson`；末行截断可丢弃，中间损坏报错 |
| 重放 | `replayTelemetry` | 只读日志、按文件顺序重建时间线，不重跑任务 |
| 接入 | `attachAgentTelemetry` / `attachWorkflowTelemetry` | 逐字段投影 loop/workflow 事件 |

```bash
pnpm mini-agent telemetry:demo
```

演示会打印 8 条事件、重放摘要，以及“日志里有没有正文”的检查：收件人、邮件正文与假 key
全部 absent；采样段显示 boundaries 被保留、step 事件按比例丢弃。

## 测试

```bash
pnpm mini-agent test
pnpm mini-agent exec tsc --noEmit
```

172 个用例覆盖：工具调用闭环、未知工具、工具抛错、超时、截断、参数校验、步数/工具预算、取消、
模型错误脱敏、历史重放、整轮裁剪、供应商请求映射与重试；RAG 部分覆盖切分边界、中文分词、
BM25 排序、Recall/MRR 计算与检索工具输出；harness 部分覆盖快照读写、损坏/版本/非法 id、
中断后只补做缺失工具调用、预算跨恢复累计与已完成 run 的幂等恢复；工作流部分覆盖阶段顺序与
状态传递、失败记录、阶段边界取消、前缀不匹配拒恢复，以及“重试不重复副作用”的完整验收；
审批门部分覆盖幂等请求、批准/拒绝路径、决定冲突、失败关闭与“已执行副作用不再询问”；遥测
部分覆盖脱敏与摘要、JSONL 追加/截断/损坏/版本、采样边界、重放折叠与三处 harness 集成。

## 练习（每个只改一个变量）

1. 删掉 `calculate` 注册，观察模型如何收到“可用工具”变化（不需要改循环）。
2. 给 `read_text_file` 加一个 `maxBytes` 之外的行数上限，写测试后再改实现。
3. 把 `maxSteps` 设为 1，让模型必须调用工具，观察 `step_budget` 的返回。
4. 换一个供应商适配器（同一 `LlmAdapter`），确认 `loop.ts` 一行不改。
5. 故意让监听器抛错，确认运行仍完成（事件消费者不应拖垮主流程）。
6. 把 `maxChars` 从 600 改成 200，重跑 `eval:rag`，记录 Recall/MRR 的变化并解释。
7. 给评测集加一条“同义改写”查询（如“停止原因有哪些”），观察词面检索是否失败。
8. 把 `search_knowledge` 注册进 CLI 的工具表，让模型先检索再回答，并检查引用是否来自观测。
9. 把 `harness:demo` 里的中断点从“第一次工具观测后”改到“第一次模型回复后”，观察快照里
   多出哪条消息、恢复后又补做了哪些调用。
10. 给 `RunRecord` 加一个 `notes` 字段，把 `version` 改成 2，确认旧快照报 `run_incompatible`
    而不是被静默丢弃。
11. 把 `workflow:demo` 的失败点移到 `effect` 调用之前，观察 `effects` 台账里少了什么，
    以及恢复后邮件会发几次、为什么。
12. 把 `workflow:demo` 的 `follow-up` 移到 `send` 前面再恢复旧记录，确认报
    `run_incompatible` 而不是按新顺序继续。
13. 把 `approval:demo` 的 `detail` 改成空串或超长文本，观察审批列表是否仍可读；想清楚
    `detail` 应该放什么、绝不该放什么。
14. 把 `workflow-demo` 的 `send` 阶段改成 `gatedEffect`，批准后重跑，确认审批单没有
    重复创建、副作用只发生一次。
15. 把 `telemetry:demo` 的 `sampleRate` 改成 0，观察哪些事件仍在；再解释采样后
    `toolCalls` 统计为什么仍以 `run_finished` 为准。
16. 给 telemetry 事件加一个 `attempt` 字段并把 `version` 改成 2，确认旧日志报
    `run_incompatible` 而不是被当成损坏；想清楚为什么版本错误不能按“末行截断”处理。
