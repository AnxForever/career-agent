# @yamlresume/mini-agent

一个从零手写的**最小 Agent**，用来按“需求 → 设计 → 代码”的顺序学习 Agent 工程。
它不是生产实现：生产版本在 `packages/resume-agent`，这里刻意只保留 6 块积木。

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

## 测试

```bash
pnpm mini-agent test
pnpm mini-agent exec tsc --noEmit
```

54 个用例覆盖：工具调用闭环、未知工具、工具抛错、超时、截断、参数校验、步数/工具预算、取消、
模型错误脱敏、历史重放、整轮裁剪、供应商请求映射与重试；RAG 部分覆盖切分边界、中文分词、
BM25 排序、Recall/MRR 计算与检索工具输出。

## 练习（每个只改一个变量）

1. 删掉 `calculate` 注册，观察模型如何收到“可用工具”变化（不需要改循环）。
2. 给 `read_text_file` 加一个 `maxBytes` 之外的行数上限，写测试后再改实现。
3. 把 `maxSteps` 设为 1，让模型必须调用工具，观察 `step_budget` 的返回。
4. 换一个供应商适配器（同一 `LlmAdapter`），确认 `loop.ts` 一行不改。
5. 故意让监听器抛错，确认运行仍完成（事件消费者不应拖垮主流程）。
6. 把 `maxChars` 从 600 改成 200，重跑 `eval:rag`，记录 Recall/MRR 的变化并解释。
7. 给评测集加一条“同义改写”查询（如“停止原因有哪些”），观察词面检索是否失败。
8. 把 `search_knowledge` 注册进 CLI 的工具表，让模型先检索再回答，并检查引用是否来自观测。
