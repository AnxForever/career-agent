# RA-032 Agent Harness 学习路线：从“能跑”到“可恢复、可观测、可评测”

> 状态：**H4 Implemented for development / Enabled locally**（离线脚本模型 + 文件快照）。
> H5–H6 仍为 Planned。本文是学习契约：先写需求，再推导设计，最后才写代码。
> 代码基线是 `packages/mini-agent`（已完成循环、工具、会话、RAG 切片）。
> 本机验收命令见 §5.8、§6.8、§7.8 与 §8.8；H1 取舍见 §5.7，H2 见 §6.5–§6.9，
> H3 见 §7.5–§7.9，H4 见 §8.5–§8.9。

## 1. 方法：截图里的三步

1. **先当产品经理**：写清用户结果、边界、非目标、验收证据；没有验收标准不写代码。
2. **用设计问题逼出概念**：每个模块都由一个具体故障或约束逼出来，而不是先背框架名词。
3. **最后写代码**：一次只加一个行为，先让测试失败，再实现，再跑真实场景。

RA-030（最小 Agent）与 RA-031（RAG + 检索评测）已经按这个顺序走过一遍。本文件把它
推进到 harness 层。

## 2. 什么叫 harness

harness 不是“更多功能的 Agent”，而是**模型外面的运行外壳**：它决定一次任务如何开始、
如何保存、失败后如何恢复、什么时候停、谁能批准、留下什么证据。

用边界定义，比用功能清单更清楚：

| 问题 | 归谁 | mini-agent 现状 |
| --- | --- | --- |
| 调模型、执行工具、回填观测 | 循环 | 已有 `loop.ts` |
| 工具目录、参数校验、超时、截断 | 工具箱 | 已有 `tools.ts` |
| 对话历史与整轮裁剪 | 会话 | 已有 `session.ts` |
| 检索与引用 | RAG | 已有 `rag/`、`tools/knowledge.ts` |
| **一次任务的生命周期与持久化** | **harness** | **缺** |
| **崩溃后的恢复与预算累计** | **harness** | **缺** |
| **人工审批门（HITL）** | **harness** | **缺** |
| **结构化事件、脱敏、可观测** | **harness** | 已有 `harness/telemetry.ts`（H4） |
| **端到端评测与对照** | **评测 harness** | 只有检索评测 |

生产实现可在 `packages/resume-agent/src/workflow/`、`evaluation/`、
`docs/resume-agent-durable-run-store.zh-CN.md`、`docs/resume-agent-hitl-interaction.zh-CN.md`
对照阅读。

## 3. 证据台账

### 3.1 岗位需求（2026-11-07，BOSS 收藏夹 15 条）

| 关键词 | 命中 | 与 harness 的关系 |
| --- | --- | --- |
| 工作流编排 | 12/15 | 多阶段状态机、暂停/恢复 |
| 上下文 / Prompt | 11/15 | 历史裁剪、预算、注入策略 |
| 后端 / API | 11/15 | 任务持久化、服务化运行 |
| 数据库 | 10/15 | Run/Checkpoint 存储 |
| 评测 / Eval | 9/15 | 端到端案例与对照 |
| Docker | 8/15 | 部署与资源上限 |

### 3.2 本仓库可对照的生产证据

- `workflow/run.ts`：阶段化工作流与 Run 状态；
- `workflow/sqlite-run-store.ts`：持久化 checkpoint；
- `evaluation/`：`EvalCase`、确定性 runner、安全报告；
- 既有设计约束：trace、错误与评测汇总不保存 prompt、简历正文或原始 completion。

## 4. 阶段计划

每个阶段都按“需求文档 → 设计问题 → 代码 → 运行证据”交付；上一阶段通过后再开下一阶段。

| 阶段 | 需求问题 | 逼出的概念 | 产物 | 验收 |
| --- | --- | --- | --- | --- |
| H1 | 进程崩了，任务如何继续？ | RunRecord、Checkpoint、恢复语义、预算累计 | `harness/store.ts`、`harness/run.ts`、测试、`harness:demo` — **已完成开发级实现** | 崩溃后恢复不重复已执行工具；预算跨恢复累计 |
| H2 | 多阶段任务如何表达与暂停？ | 状态机、阶段边界、幂等 | `harness/workflow.ts`、示例工作流、`workflow:demo` — **已完成开发级实现** | 任一阶段失败可重试；重试不重复副作用 |
| H3 | 有副作用的动作谁来批？ | 审批门、暂停状态、批准/拒绝路径 | `harness/approval.ts`、`approval:demo` — **已完成开发级实现** | 未批准不执行；拒绝后状态可解释 |
| H4 | 出问题怎么查，且不泄露数据？ | 结构化事件、脱敏、采样 | `harness/telemetry.ts`、事件契约、`telemetry:demo` — **已完成开发级实现** | 事件可重放；不含敏感正文 |
| H5 | 改动到底有没有变好？ | EvalCase、确定性 runner、对照 | `harness/eval.ts`、案例集 | 同一案例集可比较两个 harness 配置 |
| H6 | 与生产 harness 差在哪？ | 差异清单、取舍 | 对照报告 | 每项差异有代码或文档证据 |

## 5. H1 需求文档：可恢复的 Run

### 5.1 用户问题

`runAgent` 只在内存里跑。进程退出、机器重启或用户中断后，已经花掉的模型调用与工具观测
全部丢失；重跑会重复执行只读工具尚可接受，但一旦工具带副作用（发邮件、写文件、提交表单），
重跑就是事故。

### 5.2 成功结果

调用方可以用一个 `RunStore` 启动任务；每次模型回复与工具结果后写入快照；进程中断后，
用同一个 `runId` 恢复，harness 从最后快照继续，并保证：

- 已成功的工具调用不会被再次执行；
- 步数与工具预算跨恢复累计，不会因重启而“刷新”；
- 快照损坏或版本不兼容时明确报错，不静默从头开始。

### 5.3 范围（已实现）

- `RunRecord`：`runId`、`goal`、`messages`、`steps`、`toolCalls`、`status`、
  `updatedAt`、`version`；zod 在读取时校验结构，`version` 不符直接报错；
- `RunStatus`：`running`、`completed`、`step_budget`、`tool_budget`、`failed`、
  `cancelled`——预算停止是终态记录，但仍可用更大的预算恢复；
- `RunStore` 接口：`save`、`load`、`list`；`list` 返回不含消息正文的 `RunSummary`；
- `FileRunStore`：一个 run 一个 JSON 文件；写入采用临时文件 + rename，读取时校验
  JSON、schema、文件名与 `version`；非法 `runId`（如 `../escape`）直接拒绝；
- `runWithCheckpoint(goal, options)`：包装 `runAgent`，在初始目标、`model_reply`、
  `tool_result`、最终答案后落盘；已存在的 `runId` 不会被覆盖（`run_exists`）；
- `resumeRun(runId, options)`：读取快照并继续；已完成 run 原样返回，不重复回答；
- 恢复语义：重放整段 `messages`；若快照停在工具批次中间，先补做没有观测的调用；
- 工具幂等键：协议里的 `toolCallId`；已有 `tool` 观测的调用不再执行；
- 循环新增一个 harness 钩子：`onCheckpoint(state)` 在每次会话变化后 await；
  `onCheckpoint` 抛错会终止本次运行——未落盘的进度不能继续当成成功。

### 5.4 非目标

- 并发与多进程锁；数据库；分布式存储；
- HITL、工作流阶段、telemetry 脱敏（留给 H2–H4）；
- token 计费与精确成本；
- 自动清理旧快照；
- 供应商原始响应：循环只持有协议消息，快照里没有 completion、prompt 或密钥。

### 5.5 设计问题与决策

- **恢复时模型看到什么？** 完整 `messages` 重放，模型无状态，不能只给“最后一句”。
  决策：`resume` 直接以快照消息为起点，不再追加 goal，也不重新注入 system——
  否则系统提示会重复一次，且 goal 会变成第二条 user 消息。
- **预算怎么算？** 决策：快照保存累计 `steps` / `toolCalls`，恢复时用同一个
  `maxSteps` / `maxToolCalls` 继续；预算不会因为重启而“刷新”。
- **写到一半崩了怎么办？** 决策：临时文件写完再 rename；读取时校验 JSON、schema、
  文件名一致性、`version`，任一不符抛 `HarnessStoreError`，不静默从头开始。
- **工具重复执行怎么防？** 决策：不只看“整轮是否结束”，而是按 `toolCallId` 找出
  最后一个 assistant 消息中缺少观测的调用。这样即使崩在一批工具的中间，也只补做
  剩下的调用，而不是把整批重跑。
- **中断时已花掉的模型步数怎么办？** 决策：`model_reply` 之后、执行工具之前就落盘
  assistant 消息。恢复时若看到该批次工具已全部有观测，就只重新调用模型，不重放工具。
  已收到最终答案（transcript 以普通 assistant 结尾）则直接返回 `completed`，不花
  额外模型调用。
- **快照里能放什么？** 决策：只放协议消息；`RunRecord` 由 zod 校验，未知字段被丢弃，
  供应商响应、密钥与原始 prompt 不进快照。
- **为什么把钩子放在循环里？** 备选是让 harness 定时轮询会话，但那会漏掉“工具刚
  执行完、模型还没回”的窗口。决策：循环在每次状态变化后主动 `await onCheckpoint`，
  harness 只负责序列化与存储，职责边界仍然清晰。

### 5.6 验收证据

本机已用 `pnpm mini-agent test`（H1 落地时为 83 个用例；当前 172）与
`pnpm mini-agent harness:demo` 验证：

```text
1. 首次运行在第二个工具调用前中断 → 恢复后只执行剩余调用；
   断言副作用计数 {a:1,b:1} 与 toolCallId 集合。
2. 中断前的 steps 已计入预算 → 恢复后总步数不超过 maxSteps（断言 0 次模型调用）。
3. 快照文件被截断 → resume 抛 run_corrupt，模型未被调用，也没有任何写入。
4. 两个 runId 互不影响 → list 返回两条独立记录，按 updatedAt 倒序。
5. 临时文件残留不会覆盖有效快照 → 读取仍是完整记录，半写文件被忽略。
6. 已完成 run 再次 resume → 原样返回，脚本为空也会成功。
7. 同一 runId 第二次 start → run_exists，不覆盖原快照。
```

`harness:demo` 的真实输出（本机，2026-11-11）：

```text
第一次运行（中断后从磁盘读回）
  status    cancelled
  steps     1
  toolCalls 1
  messages  user -> assistant -> tool
  已执行的副作用 { a: 1 }

恢复之后（只补做缺失的工具调用）
  status    completed
  steps     2
  toolCalls 2
  messages  user -> assistant -> tool -> tool -> assistant
  已执行的副作用 { a: 1, b: 1 }
```

### 5.7 实现过程（RED → GREEN）

1. **先改循环契约**：给 `runAgent` 加 `resume` 与 `onCheckpoint`，并补测试——
   只补做缺失调用、已回答不重复调用、预算跨恢复累计、快照是拷贝而非活引用。
   这一步先让 4 个新用例失败，再实现 `pendingToolCalls` / `isFinalTranscript`。
2. **再写 store**：先写 `FileRunStore` 的 9 个用例（往返、排序、缺失、截断、schema
   不符、版本不符、路径逃逸、残留临时文件、目录尚不存在），再实现 store。
3. **最后写 harness**：`runWithCheckpoint` / `resumeRun` 的 7 个用例，其中一个用
   `onEvent` + `AbortController` 模拟“真实进程在第二个副作用前死掉”，断言恢复后
   副作用只执行一次。
4. **离线演示**：`scripts/harness-demo.ts` 把同一场景跑成可读输出，作为人工可复核证据。
5. **设计阶段的修正**：最初草图只打算在 `tool_result` 之后保存，这样崩在一批工具的
   中间时只能把整批重跑，违背“不重复副作用”。改成“assistant 批次先落盘，恢复时按
   `toolCallId` 求差集补做”后，才满足只执行剩余调用；`isFinalTranscript` 最初的实现
   写成了多余的三元表达式，简化后才符合本仓库的可读性要求。

### 5.8 验证命令

```bash
pnpm mini-agent test                 # 172 passed（H1 落地时为 83）
pnpm mini-agent exec tsc --noEmit    # 类型检查
pnpm mini-agent harness:demo         # 中断 → 恢复的离线演示
```

### 5.9 仍然缺的证据

- 真实进程 kill（SIGKILL）而不只是 `AbortController`；Windows 下 rename 语义另需验证；
- 并发写同一 `runId`（本切片明确不做锁）；
- 真实供应商下的恢复，尤其是“模型已收到但客户端未落盘”的窗口；
- 旧 `version` 的迁移策略（当前选择报错）；
- ~~H2 起的阶段工作流如何复用这个 store~~——已在 §6 完成：文件机械与
  `HarnessStoreError` 被抽成共享函数，两个 store 共用。

## 6. H2 需求文档：多阶段工作流与暂停/幂等

### 6.1 用户问题

一次 `runAgent` 只能回答一个问题。真实任务是多阶段的：收集信息 → 起草 → 发送 → 跟进。
如果第 2 阶段在“邮件已发出、但请求超时”时失败，重跑不能把第 1 阶段和第 2 阶段的副作用
再做一遍。需要回答三个问题：阶段如何表达？失败后从哪里继续？重试如何不重复副作用？

### 6.2 成功结果

调用方用一个有序的 `WorkflowDefinition` 描述阶段；每个阶段边界都落盘；任一阶段失败后，
用同一个 `runId` 恢复，harness 从第一个未完成阶段继续，并保证：

- 已完成的阶段不会重跑；
- 恢复后重试失败阶段时，已记录的副作用直接复用结果，不会再次执行；
- 阶段顺序变化、记录损坏或版本不兼容时明确报错，不静默按错误顺序执行。

### 6.3 范围（已实现）

- `WorkflowRecord`：`runId`、`workflow`、`status`、`completed`、`stage`、`state`、
  `effects`、`error`、`updatedAt`、`version`；`state` 与 `effects` 都必须是可 JSON
  往返的值（`JsonValue`），读取时由 zod 校验；
- `WorkflowStatus`：`running`、`completed`、`failed`、`cancelled`；
- `WorkflowDefinition`：`name` + 有序 `stages`；每个 stage 是
  `run({ state, effect }) => state`，状态在阶段之间显式传递；
- `runWorkflow(definition, options)`：写初始记录 → 逐阶段执行；阶段开始、成功、失败
  和整体完成都会更新记录并发出事件；已存在的 `runId` 不被覆盖（`run_exists`）；
- `resumeWorkflow(runId, definition, options)`：已完成工作流原样返回；工作流名必须
  一致；已完成的阶段必须是定义的前缀，否则 `run_incompatible`；
- `effect(key, run)`：每个 run 内至多执行一次的副作用；结果按 `stage:key` 记入
  `effects`，并在阶段继续之前立即落盘；重试时直接返回记录值；
- **阶段边界暂停**：`AbortSignal` 在阶段之间检查；阶段内部要细粒度取消，可抛
  `AgentError('cancelled')`，记录标为 `cancelled` 而不是 `failed`；
- **共享存储机械**：`FileWorkflowStore` 复用 H1 的 `writeJsonAtomically`、
  `readJsonAtomically`、`assertRecordId`、`recordExists` 与 `HarnessStoreError`
  （原 `RunStoreError` 因此改名，两个 store 只有一套错误码）。

### 6.4 非目标

- **不是 exactly-once**：如果在 `effect` 返回后、落盘前进程死亡，重试会再执行一次。
  本切片是 at-least-once，副作用下游需要自带幂等键；
- 并行/分支阶段、动态阶段图、阶段级超时与自动重试/退避（何时重试由调用方决定）；
- 补偿事务（saga）、审批门（H3）、telemetry 脱敏（H4）；
- 自动推导 effect key：key 必须由阶段作者显式命名，参数变化不会让旧结果失效。

### 6.5 设计问题与决策

- **阶段边界放在哪？** H1 的快照点来自循环内部；工作流没有循环，选择在阶段开始、
  成功、失败、整体完成四个点持久化。恢复时按 `completed` 跳过，而不是“从失败阶段
  重跑整个工作流”。
- **幂等键是什么？** 决策：`stage:key`，作者显式命名。不从参数哈希推导——参数可能
  随时间变化，哈希也不稳定，反而会把同一次副作用算成两次。
- **副作用结果存在哪？** 决策：存返回值本身，重试时当作普通返回值使用。阶段因此要
  把 `effect` 看成“结果的来源”，而不是“调用的记录”。
- **`effect` 何时落盘？** 决策：在阶段继续之前立即持久化。崩溃窗口因此只剩“副作用
  已发生、台账未写入”这一小段，这也是文档里明确写 at-least-once 的原因。
- **失败时状态怎么处理？** 决策：只有阶段正常返回才把返回值写进 `record.state`；
  失败保留上一个已提交状态。半成品不会污染恢复，也不会被误当成完成。
- **阶段顺序能变吗？** 不能。最初只校验“已完成的名字都认识”，但重排后状态会沿错误
  的阶段传递；改成“`completed` 必须是定义的前缀”，顺序变化直接 `run_incompatible`。
- **暂停怎么表达？** 决策：本切片只在阶段边界响应 `AbortSignal`；阶段内部的长任务
  自己检查信号并抛 `AgentError('cancelled')`。这样“暂停”有明确的可观测语义。
- **监听器抛错怎么办？** 决策：`onEvent` 是诊断通道，不是控制路径；监听器异常被
  吞掉，避免观测代码杀死业务运行。
- **失败记录写不进去怎么办？** 决策：原始错误优先重抛；磁盘上保留阶段开始前的最后
  一份好快照，仍可恢复。

### 6.6 验收证据

本机已用 `pnpm mini-agent test`（H2 落地时为 108 个；当前 172，其中 `workflow.test.ts` 34 个）与
`pnpm mini-agent workflow:demo` 验证：

```text
1. send 阶段发信后失败 → 记录 failed，completed 只有 draft，effects 中有 send:send-email。
2. 恢复 → draft 跳过；send 的 effect 从台账重放，outbox 仍只有 1 封；follow-up 继续。
3. 同一 runId 第二次 start → run_exists，不覆盖原记录。
4. completed 与定义的前缀不匹配（未知阶段或顺序变化）→ run_incompatible。
5. 阶段边界中断 → status cancelled，后续阶段未执行，已完成阶段保留。
6. 阶段抛 AgentError('cancelled') → 记为 cancelled 而非 failed。
7. 失败无法落盘 → 原始错误仍抛出，磁盘保留阶段开始前的快照，可恢复。
```

`workflow:demo` 的真实输出（本机，2026-11-11）：

```text
  event     stage_start
  event     stage_done
  event     stage_start
  event     stage_failed

第一次运行（send 阶段失败后从磁盘读回）
  status    failed
  completed draft
  stage     send
  effects   {"send:send-email":"msg_1"}
  已发出的邮件 [ 'hello, are you hiring?' ]

  event     stage_start
  event     stage_done
  event     stage_start
  event     stage_done
  event     completed

恢复之后（重试 send 并继续 follow-up）
  status    completed
  completed draft -> send -> follow-up
  stage     (none)
  effects   {"send:send-email":"msg_1","follow-up:schedule":"reminder:msg_1"}
  已发出的邮件 [ 'hello, are you hiring?' ]
  最终状态 {"drafted":"hello, are you hiring?","sent":"msg_1","followedUp":"reminder:msg_1"}
```

### 6.7 实现过程（RED → GREEN）

1. **先重构共享层**：把 H1 store 里的原子写/读、id 校验、存在性检查抽成导出函数，
   并把 `RunStoreError` 改名为 `HarnessStoreError`。H1 的 83 个用例保持全绿，证明
   重构没有改变语义。
2. **再写 store 用例**（10 个）：往返与排序、缺失、路径逃逸、截断、schema 不符、
   文件名不符、版本不符、目录尚不存在、非“缺失”的 list 错误、临时/无关文件。
3. **再写 runner 用例**（9 个）：状态传递与事件顺序、空工作流、`run_exists`、自动
   id、非法定义、失败记录、阶段边界取消、`AgentError('cancelled')`、监听器抛错。
4. **最后写恢复用例**（5 个）：不重复副作用的完整验收、已完成原样返回、工作流名不符、
   阶段前缀不符、失败无法落盘。
5. **设计阶段的修正**：初始恢复校验只检查“名字是否认识”，漏掉重排；改成前缀校验后
   才满足“状态沿同一顺序传递”。
6. **离线演示**：`scripts/workflow-demo.ts` 把失败 → 恢复 → 副作用只发一次跑成可读输出。

### 6.8 验证命令

```bash
pnpm mini-agent test                 # 172 passed（H2 落地时为 108）
pnpm mini-agent exec tsc --noEmit    # 类型检查
pnpm mini-agent workflow:demo        # 阶段失败 → 恢复的离线演示
```

### 6.9 仍然缺的证据

- at-least-once 的边界（effect 返回后、落盘前）需要下游幂等键来兜底，当前只有文档
  声明，没有对接真实邮件/表单 API 的验证；
- 真实进程 kill 与并发 resume 同一 `runId`（与 H1 相同，本切片不加锁）；
- 阶段内细粒度暂停、超时与调用方重试策略；
- 与真实 agent loop 的组合：阶段内部调用 `runWithCheckpoint`，把“工作流阶段”和
  “一次工具回合”两层快照拼起来。

## 7. H3 需求文档：有副作用的动作谁来批

### 7.1 用户问题

Agent 会调用有副作用的工具：发邮件、提交表单、删文件。没有门控时，模型的一次判断就直接
产生外部后果；只在内存里问一次也不够——进程重启后审批状态丢失，要么重复执行，要么把
“还没批”当成“已批准”。需要回答：审批在哪里等？决定存在哪？拒绝之后状态怎么解释？

### 7.2 成功结果

阶段作者用 `gatedEffect` 标出需要人批准的副作用；没有决定时工作流停在
`awaiting_approval`，副作用绝不执行；批准后继续，拒绝后记录 `rejected` 与原因；
进程重启、重复 resume 都不会让同一请求被批两次或偷偷执行。

### 7.3 范围（已实现）

- `ApprovalRecord`：`requestId`、`runId`、`action`、`detail`、`status`、`createdAt`、
  `decidedAt`、`reason`、`version`；zod 读取校验；
- `ApprovalStatus`：`pending`、`approved`、`rejected`；
- `FileApprovalStore`：一条请求一个 JSON，复用 H1 的原子写、id 校验与
  `HarnessStoreError`；`list` 按 `createdAt` 倒序；
- `ApprovalGate`：`request`（幂等创建，不重置已有决定）、`read`（缺失返回 `null`）、
  `decide`（只能从 `pending` 出发）、`list`；
- **决定不可翻转**：同一决定重复提交是 no-op；`approved` ↔ `rejected` 返回
  `approval_conflict`，不覆盖审计记录；
- `approvalRequestId(runId, stage, key)`：`sha256` 前 32 位加 `ap-` 前缀——稳定、
  可复现、符合文件名约束；
- 工作流集成：`gatedEffect(key, detail, run)`；`runWorkflow` / `resumeWorkflow` 的
  `gate` 选项；新状态 `awaiting_approval` / `rejected`；`record.approval` 记录当前
  或授权的请求指针；事件 `stage_paused` / `stage_rejected`；
- **失败关闭**：声明了审批却没有 `gate`，直接抛错并把工作流记为 `failed`；暂停中的
  工作流没有 `gate` 就 resume，也会在开始前报错；
- **已执行的 effect 不再询问**：台账优先，恢复时直接取值，不会为已经发生的副作用再要
  一次批准。

### 7.4 非目标

- 工具调用级审批（agent loop 的 `ToolDefinition` 层）：本切片把门放在工作流 effect
  边界，loop 不持有存储，硬接会把 I/O 带进 core；工具级门留给后续集成（H6 对照项）；
- 审批 UI、通知、多人会签、超时自动拒绝/升级；
- 审批人身份与权限模型（谁能批准），审计导出与 `detail` 的统一脱敏（H4）；
- 并发 `decide` 同一请求的锁；当前无锁，最后写入者生效；
- 修改已作出的决定：变更需求应新开 run，而不是覆盖审计记录。

### 7.5 设计问题与决策

- **审批放在工具还是 effect？** 工具在 loop 里执行，而 loop 是纯库、没有存储。决策：
  先在已经拥有存储与阶段边界的工作流 effect 上落地；工具级审批列为非目标，避免把
  I/O 责任塞回 core。
- **“等待”是错误还是状态？** 如果抛异常，调用方会把它当成失败清理现场。决策：pending
  是暂停——`awaiting_approval` 加返回记录；rejected 是决定结果——`rejected` 加原因，
  两者都不 throw。
- **决定存在哪？** 放进工作流记录会让审批无法复用，也会把审计数据混进执行快照。决策：
  独立的 `FileApprovalStore`；工作流记录只保留 `requestId` 指针。
- **请求 id 怎么来？** `${runId}:${stage}:${key}` 在 Windows 上因冒号非法，而且可能超过
  64 字符。决策：对三元组做 sha256 取前 32 位，稳定、无特殊字符、可跨进程复现。
- **重复请求怎么办？** 恢复会重新执行到 `gatedEffect`。决策：`request` 幂等，存在即返回，
  已有决定不被重置；因此重复询问是安全的。
- **决定能改吗？** 不能。同决定幂等；翻转返回 `approval_conflict`。改主意要新开 run，
  审计记录保持单一事实。
- **拒绝之后还能继续吗？** 门只负责记录拒绝；阶段可以自己 catch
  `ApprovalRejectedError` 选择“跳过并完成”。不 catch 时记录 `rejected`，再次 resume
  仍是 `rejected`，效果不会偷偷执行。
- **没有门却要求审批怎么办？** 失败关闭：抛错并记 `failed`。绝不能退化成“无审批执行”。
- **已执行过的 gated effect 恢复时还问吗？** 不问。台账里有值就直接用；审批只作用于
  尚未发生的副作用。

### 7.6 验收证据

本机已用 `pnpm mini-agent test`（H3 落地时为 137 个用例，其中 `approval.test.ts` 20 个、
`workflow.test.ts` 34 个）与 `pnpm mini-agent approval:demo` 验证：

```text
1. gatedEffect 没有决定 → awaiting_approval；副作用 0 次；审批表 1 条 pending。
2. 未决定时 resume → 仍 awaiting_approval；请求不重复（仍 1 条）；副作用仍 0 次。
3. 批准后 resume → completed；副作用 1 次；effects 有值；记录指向批准单。
4. 拒绝后 resume → rejected + 原因；副作用 0 次；再次 resume 仍 rejected。
5. 要求审批但没有 gate → 抛错且工作流 failed；副作用 0 次。
6. 暂停中的工作流没有 gate 就 resume → 开始前明确报错。
7. 批准后副作用已执行、阶段随后崩溃 → 恢复直接用台账，不再询问，副作用仍 1 次。
```

`approval:demo` 的真实输出（本机，2026-11-11）：

```text
--- 拒绝路径 ---
  event     stage_start
  event     stage_done
  event     stage_start
  event     stage_paused

等待审批
  status    awaiting_approval
  completed draft
  stage     send
  approval  ap-176a9e65ec7e3c64a613f923c8db2c47
  effects   {}
  已发出的邮件 []
  event     stage_start
  event     stage_rejected

拒绝之后
  status    rejected
  completed draft
  stage     send
  approval  ap-176a9e65ec7e3c64a613f923c8db2c47
  effects   {}
  error     Approval rejected for "send-email": right person, wrong time
  已发出的邮件 []

--- 批准路径 ---
  event     stage_start
  event     stage_done
  event     stage_start
  event     stage_paused

等待审批
  status    awaiting_approval
  completed draft
  stage     send
  approval  ap-8ff2d01477b05e9fa1b04c503c3ed7e1
  effects   {}
  event     stage_start
  event     stage_done
  event     completed

批准之后
  status    completed
  completed draft -> send
  stage     (none)
  approval  ap-8ff2d01477b05e9fa1b04c503c3ed7e1
  effects   {"send:send-email":"msg_1"}
  已发出的邮件 [ 'email to alice' ]

审批记录：
  demo-approved send-email -> approved @ 2026-11-11T12:50:22.380Z
  demo-rejected send-email -> rejected @ 2026-11-11T12:50:22.362Z
```

### 7.7 实现过程（RED → GREEN）

1. **先写门本身**：`approval.test.ts` 20 个用例（存储往返/排序、缺失、路径逃逸、截断、
   schema、文件名、版本、空目录、非“缺失”错误；门创建、重复请求不重置、批准、拒绝、
   同决定幂等、翻转冲突、决定缺失、读取、非法 id、请求 id 稳定性），再实现
   `approval.ts`。
2. **再接工作流**：`gatedEffect` 加两个新状态与两个新事件，先写 9 个集成用例再实现。
3. **设计阶段的修正一**：最初把拒绝当成普通异常，记录只能写 `failed`，无法解释“为什么
   没执行”。拆出 `ApprovalRejectedError` 与 `rejected` 状态后，记录能直接回答这个问题。
4. **设计阶段的修正二**：最初 gated effect 每次执行都先问门，恢复已执行过的批次时会为
   同一个副作用再要一次批准；改为台账优先。
5. **授权留痕**：批准后先把 `record.approval` 落盘再执行副作用，完成的工作流也能指回
   是哪张批准单放行的。
6. **离线演示**：`scripts/approval-demo.ts` 同时跑拒绝与批准两条路径，输出可直接复核。

### 7.8 验证命令

```bash
pnpm mini-agent test                 # 172 passed（H3 落地时为 137）
pnpm mini-agent exec tsc --noEmit    # 类型检查
pnpm mini-agent approval:demo        # 拒绝 / 批准两条路径的离线演示
```

### 7.9 仍然缺的证据

- 工具调用级审批（loop 层）尚未实现，只有工作流 effect 层；
- 并发 `decide` 与并发 resume 同一 `runId` 仍无锁；
- 审批人身份、权限、通知、超时策略，以及 `detail` 的脱敏规则（H4）；
- 与真实下游 API 的幂等键联调（配合 H2 的 at-least-once 语义）；
- 用真实 UI 或聊天渠道完成一次人工审批。

## 8. H4 需求文档：出问题怎么查，且不泄露数据

### 8.1 用户问题

H1–H3 已经能恢复、能暂停、能审批，但失败之后能看到的只有最后一帧快照和一句 `error`：哪一步
慢、哪个工具先失败、一次 resume 是不是又走了一遍、审批卡了多久——这些都没有时间线。与此同时，
快照里本来就有对话与观测正文（H1 为了恢复必须存），所以“把快照原样倒进日志”是最糟的做法：
一次线上排障就会把提示词、简历正文、工具读到的文件内容复制到日志系统。需要回答：到底记录
什么才有用？记下来的东西能不能在不重跑任务的前提下重放？采样之后还剩下什么？

### 8.2 成功结果

每次 run 有一条追加写的 JSONL 时间线，事件只有 id、名字、计数、状态与摘要（digest），没有
提示词、对话、工具参数、观测正文、简历内容、凭据或模型原文；读回文件可以按发生顺序重放出
“起点—步数—工具—阶段—终态”的摘要，而不是重新执行任务；高频事件可以按比例采样，但起点、
终态、暂停、拒绝、失败这些边界事件永远保留。

### 8.3 范围（已实现）

- 事件契约 `TelemetryEvent`：`version`、`runId`、`type`、`at`、`fields`；类型封闭为 11 个：
  `run_started`、`step_completed`、`tool_completed`、`run_finished`、`workflow_started`、
  `stage_started`、`stage_completed`、`stage_paused`、`stage_rejected`、`stage_failed`、
  `workflow_finished`；
- 每个 `type` 的 `fields` 是独立的强类型载荷，zod 读取时按 type 分别校验
  （`telemetryEventSchema`）；
- **没有正文位置**：goal 与工具预览只以 `{ chars, digest }` 记录；错误只记 `TextProbe`，
  拒绝原因只记 `reasonChars`；
- 脱敏 `redactText`：屏蔽 email、`Bearer` token、常见 API key 形状，并把任意字符串截到
  120 字符；`redactFields` 递归应用；
- 采样：`sampleRate` ∈ [0,1]，只作用于 `step_completed` / `tool_completed`，边界事件不受
  影响；`accepted` / `dropped` 计数可查；
- 存储 `FileTelemetryStore`：一个 run 一个 `<runId>.ndjson`，逐行追加；`runId` 复用
  `assertRecordId`（拒绝路径逃逸）；读取逐行校验，末行被截断时丢弃该行，中间行损坏则报
  `telemetry_corrupt`；版本不符报 `run_incompatible`；
- 重放 `replayTelemetry(events, handler?)`：**按文件顺序**（不按时间戳重排）折叠出时间线，
  可选把每个事件交给 handler；
- 适配器 `attachAgentTelemetry` / `attachWorkflowTelemetry`：把 `AgentEvent` /
  `WorkflowEvent` 逐字段投影成遥测事件，只发送安全的字段；
- 记录失败不拖垮任务：`record` 同步入队，写入在后台串行；写失败在下一次 `flush()` 报告。

### 8.4 非目标

- 日志采集/导出后端（OTel、Sentry、ELK）、跨进程聚合与索引：本切片只产出本地 JSONL；
- trace/span 的父子关系与耗时分布：只记录事件顺序与计数，不建 span 树；
- 加密、访问控制与保留期（谁能读 telemetry 文件）；
- approval store 自身的事件（`decide` 目前没有回调；审批可见性来自 `stage_paused` /
  `stage_rejected`），列为缺口；
- 日志轮转与多进程同时追加同一文件；
- 全量内容审计：本切片的立场是“日志里不该有正文”，需要正文时读快照，而不是放宽事件契约。

### 8.5 设计问题与决策

- **记录什么才有用？** 排障问题几乎都是“哪一步、什么、多久、结果如何”。决策：事件只携带
  名字、计数、状态和 id；`step` / `toolCalls` / `completed` / `stages` 足以重建时间线。
- **脱敏怎么做才可靠？** 事后用正则清洗正文一定会漏一个字段。决策：**契约上就没有正文
  位置**——白名单投影，适配器逐字段手写；正则脱敏只作为名称字段的第二道防线。
- **既要能关联又不要正文怎么办？** 决策：`probeText` 输出 `{ chars, digest }`；同一段文本
  得到同一摘要，可跨事件关联，但不能从摘要还原文本。
- **采样会不会把结论采没？** 会，如果采到终态。决策：只采高频的 step/tool 事件；
  `run_started`、`run_finished`、阶段边界永远保留。并且**计数以终态事件为准**，采样后的
  工具统计只代表“被保留下来的事件”。
- **为什么是 JSONL 追加而不是 H1 的原子写？** 快照每次都要整体替换，日志只需要追加。决策：
  每行一个事件、`appendFile`；因此末行可能被崩溃截断——读取时只丢弃最后一行，中间行损坏
  仍然报错。这是“日志”和“记录”的区别。
- **重放按时间戳排序吗？** 不。多进程/时钟回拨会让时间戳与因果顺序不一致。决策：文件顺序
  就是发生顺序，`at` 只做展示。
- **写日志失败要不要让 run 失败？** 不要。可观测性是旁路。决策：`record` 同步入队、不
  await；写错误留给 `flush()`，主流程不受影响（与 H1–H3 吞掉监听器异常是同一原则）。
- **版本与损坏怎么区分？** 未知 `version` 是契约不兼容（`run_incompatible`）；同版本但
  结构不符是损坏（`telemetry_corrupt`）。错误信息只带行号，不带该行内容，避免把疑似泄露的
  内容再抄进错误日志。

### 8.6 验收证据

本机已用 `pnpm mini-agent test`（172 个用例，其中 `telemetry.test.ts` 35 个）与
`pnpm mini-agent telemetry:demo` 验证：

```text
1. 同一条 gated 工作流：暂停 → 批准 → 完成；时间线 8 条，按文件顺序可重放。
2. 重放摘要：restarts=1、pauses=1、stages=[send]、status=completed；任务没有重跑。
3. 审批 detail 里有收件人、正文与假 key；日志文件里三者都不出现。
4. 采样 50%（random 固定 0.9）：step 事件被丢弃，起点/终态保留；accepted/dropped 计数可查。
5. run harness 的时间线在没有 prompt 与观测正文的情况下仍能重建步数与工具统计。
6. 恢复的 run 在时间线里记为 restarted；失败的 run 记为 failed + finished。
```

`telemetry:demo` 的真实输出（本机，2026-11-11）：

```text
--- 时间线（文件顺序）---
  01 workflow_started  {"workflow":"outreach","stages":1,"resumed":false}
  02 stage_started     {"stage":"send","step":1}
  03 stage_paused      {"stage":"send","step":1,"requestId":"ap-13837bcf2a42374646343cdabec7f8eb","action":"send-email"}
  04 workflow_finished {"status":"awaiting_approval","stages":0}
  05 workflow_started  {"workflow":"outreach","stages":1,"resumed":true}
  06 stage_started     {"stage":"send","step":1}
  07 stage_completed   {"stage":"send","step":1,"completed":1}
  08 workflow_finished {"status":"completed","stages":1}

--- 重放摘要（不重跑任务）---
  runId    demo-trace
  events   8
  restarts 1
  stages   send
  pauses   1
  status   completed (finished=true)

--- 日志里有没有正文 ---
  "alice@example.com"    absent
  "are you hiring"       absent
  "sk-live"              absent
  "email to alice"       absent
  日志大小   1174 bytes

--- 采样 50%（random 固定为 0.9）---
  accepted 2
  dropped  4
  保留的事件 workflow_started, workflow_finished
  已发出的邮件 1 封
```

### 8.7 实现过程（RED → GREEN）

1. **先写契约与存储**：`telemetry.test.ts` 先覆盖脱敏、摘要、JSONL 追加/读取、截断末行、
   中间行损坏、版本不符、路径逃逸，再实现 `telemetry.ts`。
2. **再接运行器**：给 `runWithCheckpoint` / `resumeWorkflow` 加 `telemetry` 选项，用
   集成测试断言“日志里搜不到收件人与观测正文”，而不是只断言字段形状。
3. **设计阶段的修正一**：最初把 `stop` 直接映射成 `run_finished`；但 loop 每次尝试都会发
   `stop`，恢复后就会有两条终态。改为由 harness 在成功分支与 catch 分支各写一条，
   `run_finished.status` 因此能区分 `failed` / `cancelled`。
4. **设计阶段的修正二**：workflow 的 `completed` 事件不带状态，无法表达
   `awaiting_approval` / `rejected`。改为在四个返回/抛错出口统一写 `workflow_finished`。
5. **设计阶段的修正三**：最初想在 `workflow.ts` 里 import `TelemetryRecorder` 并让
   schema 复用 `WORKFLOW_STATUSES`，会形成运行时循环依赖；改为 `import type` + 本地
   状态字面量，并注释两者必须同步。
6. **可观测性不能杀死任务**：`record` 同步入队、后台串行写；写失败在 `flush()` 报告，
   demo 与测试都只对 `flush()` 断言。
7. **离线演示**：`scripts/telemetry-demo.ts` 复用 H3 的 gated workflow，并直接打印
   “日志里有没有正文”的检查结果。

### 8.8 验证命令

```bash
pnpm mini-agent test                 # 172 passed
pnpm mini-agent exec tsc --noEmit    # 类型检查
pnpm mini-agent telemetry:demo       # 时间线、重放摘要与脱敏检查
```

### 8.9 仍然缺的证据

- 没有接真实日志后端（OTel / Sentry / ELK），也没有跨进程聚合与检索；
- 没有 span/耗时分布，只有事件顺序与计数；
- 审批 `decide` 没有事件回调，审批动作只能通过 `stage_paused` / `stage_rejected` 间接观察；
- 日志文件的加密、访问控制、保留期、轮转，以及多进程同时追加同一文件；
- 未在真实模型输出上验证脱敏正则的召回率（当前主要依赖“契约里没有正文位置”）。

## 9. 边界

- 这是教学 harness，不追求生产级并发与存储性能；
- 快照格式会随阶段演进，`version` 不兼容时选择报错而不是迁移；
- 评测数字只用于对照，不写进简历，除非有可复核的案例集与命令。
