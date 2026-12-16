# RA-031 给最小 Agent 加 RAG：检索、引用与检索评测

> 状态：**Implemented（教学切片）**。在 `packages/mini-agent` 上新增一组不依赖
> 网络的检索模块与评测脚本，用来练习“检索质量要用标注集证明，而不是凭感觉”。
> 它不是生产 RAG：没有向量库、没有 rerank、语料是仓库内的教学示例。

## 1. 用户结果

- 能解释为什么“把整篇文档塞进 prompt”不是 RAG，以及 chunk 粒度如何影响回答；
- 能写出一个带行号引用的检索工具，让 Agent 的回答可回查；
- 能用 Recall@k / MRR 比较两种检索策略，并说清标注集怎么建；
- 有一个可运行、可测试的实现：切分 → BM25 索引 → 工具 → 评测。

## 2. 证据台账

### 2.1 岗位需求（2026-11-07，BOSS 收藏夹 15 条）

| 关键词 | 命中 | 说明 |
| --- | --- | --- |
| 工作流编排 | 12/15 | workflow / 编排 / 任务分解 |
| 上下文 / Prompt | 11/15 | context engineering、提示词 |
| Python | 11/15 | 语言门槛 |
| 后端 / API | 11/15 | 服务化交付 |
| 数据库 | 10/15 | SQL / 向量库 |
| **RAG / 知识库** | **10/15** | 文档解析、检索、混合检索 |
| LangChain / LangGraph / Dify | 10/15 | 框架经验 |
| **评测 / Eval** | **9/15** | 效果评估、实验对比 |
| Function Calling | 8/15 | 工具调用 |
| TypeScript / 前端 | 8/15 | 全栈岗位 |
| Docker | 8/15 | 部署 |
| 多 Agent | 4/15 | 协同 |
| Memory | 4/15 | 长期记忆 |
| 微调 | 4/15 | 加分项 |
| MCP | 0/15 | 本批样本未出现 |

样本：BOSS 收藏夹 15 条 JD，原文落盘于 `round-41-favorite-jds.json`，未进入仓库。
结论只代表这批样本。RAG 与评测合计覆盖 10/15 与 9/15，是当前最高性价比的学习切片。

### 2.2 为什么选 BM25 而不是向量

- 教学目标是把“检索—引用—评测”闭环讲清，不是复刻生产检索栈；
- BM25 完全确定、无网络、无嵌入成本，评测结果可复现；
- 中文没有空格，需要专门的分词策略；这本身是一个值得写清的设计决策；
- 向量检索的增量价值（同义改写、语义漂移）留到下一阶段用同一套标注集对照。

## 3. 设计问题与推导

**Q1：为什么不能把整篇文档塞进 prompt？**
上下文有预算，长文档会挤掉指令与历史；模型也无法指出“依据在哪一行”。RAG 的最小职责是
**先选片段，再让模型只基于片段回答**。

**Q2：chunk 怎么切？**
按 Markdown 标题切，保留 `docId` 与 `startLine/endLine`。标题是作者给出的语义边界，
行号是引用与回查的锚点。超长行按最大字符数硬切，避免单块撑爆观察输出。

**Q3：中文怎么分词？**
ASCII 按单词、CJK 按字符 bigram（“预算控制”→“预算”“算控”“控制”）。不引入词典，
也不做停用词表；代价是索引膨胀，收益是零依赖且可解释。

**Q4：怎么证明检索变好？**
建标注集：每条 query 标 1–2 个 `expectedChunkIds`。指标用 Recall@k（前 k 是否命中）
与 MRR（第一个命中排多前）。同时跑一个**词袋 OR baseline**（只数命中的 query 词，不做
IDF 与长度归一化），避免“只跟自己比”。

**Q5：引用怎么交给模型？**
工具输出固定格式 `[docId:start-end] (score) text`，并要求回答引用这些标记。模型只能
引用检索结果，不能编造行号。

## 4. 契约与数据流

```text
markdown files
   │ chunkDocument(docId, text)
   ▼
KnowledgeChunk { id, docId, heading?, text, startLine, endLine }
   │ createBm25Index(chunks)
   ▼
search(query, k) ──► RetrievalHit { chunk, score }
   │ createSearchKnowledgeTool(index)
   ▼
Agent loop ──► observation: "[doc:1-12] (3.42) ..."
   │
   └─ evaluateRetrieval(index, cases, k) ──► { recall, mrr, perCase }
```

- `id` 稳定：`docId#序号`，评测标注直接引用它；
- 检索无命中时返回明确文本，而不是空字符串；
- 评测与工具共用同一个索引对象，避免“评测一套、线上另一套”。

## 5. 验收证据

```text
$ pnpm mini-agent test
# 见 5.1 的运行记录

$ pnpm mini-agent eval:rag
# 见 5.2 的运行记录
```

### 5.1 测试

```text
$ pnpm mini-agent test
✓ src/rag/chunk.test.ts (6)
✓ src/rag/bm25.test.ts (6)
✓ src/rag/eval.test.ts (6)
✓ src/tools/knowledge.test.ts (5)
✓ 既有 5 个测试文件 (30)
Test Files  9 passed (9)
Tests       54 passed (54)
```

覆盖点：标题切分与行号、纯标题块跳过、超长行硬切、CRLF、空文档；中文 bigram、英文大小写、
k 上限、标题参与索引；Recall/MRR（含多标注命中与全 miss）、baseline 排序；检索工具输出格式、
无命中提示、`topK` 越界被注册表拒绝。

### 5.2 检索评测

```text
$ pnpm mini-agent eval:rag
bm25 · Recall@3 100.0% · MRR 0.900 · 15 cases
token-overlap-baseline · Recall@3 93.3% · MRR 0.822 · 15 cases
delta recall 0.067 · delta mrr 0.078
```

baseline 的唯一 MISS 是“引用格式是什么”：词袋把“引用”与“格式”分散匹配到多个块，
BM25 的 IDF 与长度归一化把它拉回正确块。差距只有 1 条用例，说明在这份小语料上词面检索
本来就很容易；结论只能说明“BM25 不劣于 baseline”，不能外推为生产增益。

## 6. 边界与后续

- 不做：向量嵌入、rerank、多路召回融合、增量索引、持久化；
- 语料是教学示例，不代表真实业务文档的分布；
- 标注集规模小，结论只用于教学对照，不能当作生产指标；
- 下一步（可选）：同一标注集上对照 hybrid（BM25 + 向量）与 rerank，观察 Recall 与
  MRR 的变化，并记录延迟与成本。
