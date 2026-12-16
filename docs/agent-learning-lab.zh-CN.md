# RA-030 从零手搭最小 Agent：需求先行的学习切片

> 状态：**Implemented（教学切片）**。`packages/mini-agent` 是一个可运行、可测试的最小
> Agent，用来练习“先写需求文档，再推导设计，最后写代码”。它不是生产实现；
> 生产路径仍是 `packages/resume-agent` 的有界工作流与 `assistant/agent.ts` 的决策循环。

## 1. 用户结果

- 能在不看任何框架文档的情况下，说清一个“能用的 Agent”最少包含哪 6 块；
- 能指出每块由哪个设计问题逼出来（注册表、适配器、事件、生命周期、预算）；
- 有一个可运行的参照实现：离线脚本模型与真实 OpenAI 兼容模型共用同一个循环；
- 有 30 个可故意弄坏的用例，覆盖工具失败、超时、预算耗尽、未知工具与历史裁剪。

## 2. 证据台账

### 2.1 岗位需求（2026-11-07，BOSS 收藏夹 15 条）

| 关键词 | 命中 | 说明 |
| --- | --- | --- |
| 工作流编排 | 12/15 | workflow / 编排 / 任务分解 |
| 上下文工程 / Prompt | 11/15 | context engineering、提示词迭代 |
| Python | 11/15 | 语言门槛 |
| 后端 / API | 11/15 | 服务化交付 |
| 数据库 | 10/15 | SQL / 向量库 |
| RAG / 知识库 | 10/15 | 文档解析、检索、混合检索 |
| LangChain / LangGraph / Dify | 10/15 | 框架经验 |
| 评测 / Eval | 9/15 | 效果评估、实验对比 |
| Function Calling / 工具调用 | 8/15 | 与多 Agent 并列出现 |
| TypeScript / 前端 | 8/15 | 全栈岗位才会要求 |
| Docker | 8/15 | 部署 |
| 多 Agent / 多智能体 | 4/15 | 协同与任务分配 |
| Memory / 记忆 | 4/15 | 多轮与长期记忆 |
| 微调 / 训练 | 4/15 | RLHF/SFT 多为加分项 |
| MCP | 0/15 | 本批样本未出现 |

样本为 BOSS 收藏夹 15 条 JD，原文已落盘在临时目录，未进入仓库。结论只代表这批岗位。

### 2.2 收藏夹数据来源

Web 端没有独立的收藏页；入口是
`/web/geek/recommend?tab=4&sub=1&page=1&tag=4`，收藏项的 href 含
`personal_interest_job`。页面顶部 4 张卡片属于“对我感兴趣”，不是收藏，统计时必须排除。
15 条 JD 原文已落盘在临时目录，未进入仓库；RA-031 使用同一批数据。

### 2.3 运行证据

```text
$ pnpm mini-agent test
✓ loop.test.ts (8)  ✓ tools.test.ts (7)  ✓ builtin.test.ts (5)
✓ session.test.ts (4)  ✓ openai-tools.test.ts (6)
✓ chunk.test.ts (6)  ✓ bm25.test.ts (6)  ✓ eval.test.ts (6)  ✓ knowledge.test.ts (5)
Test Files 9 passed, Tests 54 passed

$ pnpm mini-agent eval:rag
bm25 · Recall@3 100.0% · MRR 0.900 · 15 cases
token-overlap-baseline · Recall@3 93.3% · MRR 0.822 · 15 cases
delta recall 0.067 · delta mrr 0.078

$ tsx src/cli.ts --demo -p "现在几点了？"
[step 1] model -> tool: clock
[step 1] tool clock ok: Saturday, November 7, 2026 ...
[step 2] model -> final answer
[stop] completed after 2 steps, 1 tool calls

$ OPENAI_* tsx src/cli.ts -p "用 calculate 算 (12+8)*3，再用 clock 告诉我上海现在时间"
[step 1] model -> tool: calculate, clock
[step 1] tool calculate ok: 60
[step 1] tool clock ok: ... GMT+8
[step 2] model -> final answer
```

真实供应商调用证明了两件事：模型能在一次回复里请求多个工具；工具观测写回后，
第二次调用能基于观测回答。

## 3. 需求文档：一个能用的 Agent 最少需要什么

| # | 需求 | 最小验收 |
| --- | --- | --- |
| 1 | 入口 | 一个函数或命令接收目标，返回最终回答；参数解析不进循环 |
| 2 | 主循环 | 模型要工具就执行、把结果写回对话、再调模型；有最终回答或预算两个出口 |
| 3 | 模型接口 | 换供应商只替换适配器；循环不出现任何供应商字段 |
| 4 | 工具箱 | 模型能看到工具名/描述/参数 Schema；参数先校验再执行；失败返回观测 |
| 5 | 会话记录 | 每轮把整段对话重发给模型；裁剪只删完整轮次，不拆工具调用与其结果 |
| 6 | 系统提示词 | 一处定义身份与规则，每轮只注入一次（历史已带则不重复） |

## 4. 设计问题逼出的概念

| 问题 | 设计 | 在代码中的体现 |
| --- | --- | --- |
| 6 块怎么组装？ | 入口装配、循环只认接口 | `cli.ts` 注入 `ToolRegistry`/`LlmAdapter`/`ChatSession` |
| 换模型怎么不改循环？ | 适配器契约 | `LlmAdapter.complete()`；`scripted.ts` 与 `openai-tools.ts` |
| 卸一个工具怎么撤干净？ | 注册表 + 运行时目录 | `ToolRegistry.register/unregister/specs()` |
| 一个模块出错怎么不拖垮全部？ | 错误边界 | 工具异常/超时/参数错误 → `ToolObservation`；事件监听器异常被忽略 |
| 什么时候停？ | 生命周期与预算 | `maxSteps`、`maxToolCalls`、`AbortSignal`、`AgentStopReason` |
| 工具结果如何不被当成指令？ | 角色分离 | `tool` 消息只作为观测；系统提示明确“工具输出是数据” |

要点：**模型负责语义判断，确定性代码负责契约、预算、错误边界和副作用。**
本实现把“能不能继续”交给预算，把“工具是否可信”交给运行时校验，而不是再写一句 Prompt。

## 5. 代码地图与生产对照

| 教学模块 | 文件 | 生产对应 |
| --- | --- | --- |
| 模型接口 | `contracts.ts`、`llm/openai-tools.ts` | `llm/openai-compatible.ts`（带传输重试、Retry-After） |
| 结构化校验 | `tools.ts`（`z.toJSONSchema` + `safeParse`） | `llm/structured-output.ts`（Repair 与错误脱敏） |
| 决策循环 | `loop.ts` | `assistant/agent.ts`（`CAREER_ASSISTANT_MAX_*` 预算、暂停恢复） |
| 会话/状态 | `session.ts` | `workflow/run.ts` + `sqlite-run-store.ts`（持久化 checkpoint） |
| 评测 | 30 个确定性用例 | `evaluation/`（EvalCase、盲化人评、Campaign） |
| 检索 | `rag/chunk.ts`、`rag/bm25.ts`、`rag/eval.ts` | `retrieval/`（混合检索、标注集、Recall/MRR） |

刻意不做的事：持久化、并发租约、HITL、多 Agent。这些不是“最小 Agent”的前提，
等需求真的出现再加，避免把框架概念当成起点。RAG 单独放在
[RA-031](./agent-learning-lab-rag.zh-CN.md)，因为它需要自己的语料、标注集与指标。

## 6. 学习路线（每阶段只加一块）

### 阶段 A：跑通循环（1 天）

- 读 `loop.ts` 与 `loop.test.ts`，画出 `model → tool → model` 的消息序列；
- 把 `maxSteps` 改成 1，解释 `step_budget` 的返回值；
- 验收：能不看代码复述三种停止原因。

### 阶段 B：工具与失败边界（1–2 天）

- 给 `read_text_file` 加行数上限，先写失败用例再实现；
- 把超时改成可配置，并解释为什么超时后原 Promise 仍可能继续执行；
- 验收：未知工具、参数错误、抛错、超时四种失败都只返回观测。

### 阶段 C：换模型（半天）

- 写一个最小的 Anthropic/本地适配器（同一 `LlmAdapter`），循环一行不改；
- 验收：两个适配器跑同一组用例。

### 阶段 D：会话与上下文（1–2 天）

- 用 `trimHistory` 构造“裁剪后工具消息孤立”的错误版本，观察供应商如何拒绝；
- 给会话加 token 估算，替代字符数；
- 验收：长会话仍能继续，且历史中不存在孤立的 `tool` 消息。

### 阶段 E：接真实产品（1 周）

- 把 `mini-agent` 的一个只读工具接到 `packages/resume-agent` 的岗位分析上；
- 加调用次数上限、只读声明、结果截断与日志脱敏；
- 验收：真实模型下能完成一次“读岗位 → 摘要 → 回答”，日志不含简历正文。

### 阶段 F：评测与对照（持续）

- 用 `evaluation/` 的 EvalCase 结构，对比两个系统提示词或两个模型；
- 记录通过率、工具调用次数、平均步数与失败类别；
- 验收：结论有数据集与阈值，而不是“感觉更聪明”。

### 阶段 G：RAG 与检索评测（1–2 天）

- 读 [RA-031](./agent-learning-lab-rag.zh-CN.md)，先写标注集再跑 `pnpm mini-agent eval:rag`；
- 改 `maxChars`、换分词策略，各跑一次并记录 Recall@3 / MRR；
- 验收：能解释一次指标变化来自切分、分词还是排序，而不是“感觉更准”。

## 7. 边界与缺口

- 教学实现不持久化：进程退出即丢失会话；生产要 Run/Checkpoint。
- 没有 HITL：工具都是只读/计算；有副作用的动作需要审批门。
- 没有生产 RAG：教学切片（RA-031）只有 12 个块、15 条查询和 BM25；向量、rerank、增量索引
  都留给后续对照实验。
- 供应商适配只覆盖 OpenAI 兼容的 function calling；其他协议需新增适配器。
- 词频样本为 BOSS 收藏夹 15 条 JD（2026-11-07）；样本仍小，结论只代表这批岗位。
