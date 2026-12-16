# 面试练习与回答反馈：RA-030

> 2026-11-04。用户要求继续推进项目。当前为 Planned，先建立研究、契约和验收，再实现。上一轮 RA-029 的历史测试数字不作为本轮通过证据。

> **同日范围调整：**用户反馈界面臃肿，明确要求先完成后端功能和接口，前端留待之后重构。本轮交付收敛为领域工具、HTTP契约、OpenAPI、后端验证与接入说明；前端变更保留为未验收 WIP，不继续设计或界面验收。重答比较通过结构化历史接口提供。

> **2026-11-11 实施状态：**后端 A–D 已实现开发级并在本机启用（`Implemented for development / Enabled locally`）；
> 前端按 2026-11-04 的范围调整继续暂缓。证据见下方「实施与验证」。真实模型反馈质量、真人评审与浏览器完整流程仍是缺口，
> 因此不把本切片写成 Operational，也不把自动化断言当作练习效果证明。

## 用户结果

用户从岗位助手已经准备的问题中选择一道，提交自己的回答，看到引用原话的表达反馈、需要核实的说法和下一步练习建议；可以重新作答并对照两次回答。刷新后题目、原回答与反馈仍在。回答属于练习中的用户自述，不自动修改简历或投递状态。

当前缺口来自源码：`interview_preparation` 已保存 questionId、岗位要求和经历引用，但界面只有问题列表；`AssistantMessageRequestSchema` 不接受答题来源，核心没有评审协议。现有持久 turn、加密、CAS、幂等、取消、配额与恢复可以复用，本轮不新增一套账户或练习数据库。

## 研究与决定

- [Princeton 行为面试指导](https://careerdevelopment.princeton.edu/interview-guide/types-interview-questions/behavioral-or-situational) 将回答组织为情境、任务、行动和结果，并强调个人做法及其原因。采用其结构用于表达建议，不把 STAR 机械地作为所有技术问题的评分标准。
- [Google 2022 年 Interview Warmup 官方介绍](https://blog.google/company-news/outreach-and-initiatives/grow-with-google/interview-warmup/) 提供基于回答的描述性观察和重复练习，而非给回答评级。采用“回看原话→描述性反馈→再回答”的方式；这是历史产品设计证据，本轮没有验证该产品当前可用性或效果数据。
- MIT 官方搜索摘要也支持 STAR，但页面读取返回429，因此不将其作为本轮独立全文证据。Firecrawl余额不足后使用网页工具读取上述两项官方来源，未重试消耗额度。
- 本地 RA-029 的版本固定、持久会话和真实工具结果可直接复用。领域反馈采用严格 schema 和引用校验；模型反馈本身仍需用户判断，不能证明职业能力或招聘结果。

## 契约与状态

复用 `POST /v1/jobs/:id/assistant/messages`：原有 `message` 是用户回答正文，可附 `answerSubmission:{sourceTurnId,questionId}`。不重复发送问题正文或允许客户端提供证据。既有 expectedSessionId、expectedRevision、idempotencyKey 继续必需。

服务端从当前 owner/job/session 的已保存成功 `prepare_interview` 结果解析原题及引用，校验岗位 revision、简历 ID/revision 与当前材料一致，并构造可信的来源上下文。旧题仍可回看；资料更新后旧题不能静默用新材料批改，用户需重新准备题目。

用户选择题目并提交回答是一个明确的动作，因此进入 `review_interview_answer` 只读领域工具；无需再用模型猜测应否批改。这条直接工具路径与现有模型选择四种求职能力的循环分别说明。批改结果自带可展示的摘要，不做第二次模型改写以免丢失引用。

反馈结果包含：题目/来源、总体建议、问题回应/表达结构/个人行动/证据结果四项描述性反馈、回答原话引用、下一步建议、追问、待核实自述以及可查看的保存材料。每项 positive/明确覆盖反馈必须引用当前答案的原话；不存在的引文或不属于该题来源的 evidence ID 应拒绝或有界修复。

模型不输出录用分数、排名或整段第一人称代写答案。百分比等新增量化说法应标为待核实自述，不认证为事实；生成的建议不得凭空添加新的量化成果。引用是复核入口，不是语义真实性认证。

保存的 `AssistantTurn` 增加可选 practice/source 引用；历史 turn 无此字段继续可读。重答产生新 turn，保留上一回答与反馈；服务端定位同题最新有效 attempt，UI 并列回看，不自动宣称评分提升。幂等指纹必须包含答题来源；相同key改题/改答案返回409。retry恢复同一题/答案，版本过期明确拒绝；取消/清除/账号切换沿用既有 fence 与墓碑。

## 证据台账

| ID / 生命周期 | 用户结果 | 状态 / 覆盖 / 历史 | 验收与缺口 |
| --- | --- | --- | --- |
| RA-030A / 选题与提交 | 对自己的已存问题作答 | Implemented for development / Enabled locally / Partial | 端到端 HTTP 验收：跨 owner 或伪造的 `sourceTurnId` / `questionId` 在额度与模型调用前返回 422；合法提交把 `practice` 指针写入 turn 并在刷新后保留；同 key 改题返回 409；相同 key 与内容原样回放、不重复计费；取消与迟到回复在核心循环测试中覆盖 |
| RA-030B / 表达反馈 | 能回到原话和经历看建议依据 | Implemented for development / Enabled locally / Partial | exact quote 与 evidence 闭合、未知证据拒绝、无依据新数字进入 `claimsToVerify`、提示注入不改能力与 owner 参数、只读评审不写基础稿；反馈是否“好”仍需真人评审与真实模型样本 |
| RA-030C / 重答与回看 | 保留历次回答并可比较 | 后端 Implemented for development / Enabled locally；前端暂缓 / Partial | 第二次作答生成新 turn，`previousAttemptTurnId` 指向上一 attempt，旧 turn 与旧反馈都保留；历史通过 `GET /v1/jobs/:id/assistant` 返回；retry 从已存题目与回答继续；UI 并列回看留待前端重构 |
| RA-030D / 评估与展示 | 可重跑且清楚说明能力边界 | Implemented for development / Enabled locally / Partial | fake contract + 有界合成样例 + live 模式显式资格；重放最新 attempt、伪造引文/未知证据/招聘评分声明均判失败；报告只含稳定错误码，不含目标、输入、工具摘要或模型原文；不以模型自评当效果指标 |

至少覆盖：空/超长回答、伪造来源、同questionId不同sourceTurn、旧资料、无证据的新成绩、改写冒充引文、未知证据ID、答案提示注入、同key不同题、重复提交、取消后迟到回复、清空后不复活、重答保留旧版本。先观察每个行为的 RED，再实现 GREEN；所有测试用合成资料与隔离库。

## 实施与验证

本机命令与结果（2026-11-11）：

```bash
pnpm --filter @yamlresume/resume-agent test
# 35 files, 460 passed | 1 skipped
pnpm --filter @yamlresume/resume-agent-api test
# 16 files, 265 passed | 2 skipped
pnpm --filter @yamlresume/resume-agent exec tsc --noEmit
pnpm --filter @yamlresume/resume-agent-api exec tsc --noEmit
# 两者均通过
```

与面试练习直接相关的自动化证据：

1. **提交与来源**（`auth-http.test.ts`）：伪造 `sourceTurnId` 返回 422
   `assistant_interview_source_invalid`，且该请求前后模型调用数不变；同一账户随后的配额检查仍能成功一次、再返回 429，
   说明无效来源发生在额度预留之前。合法回答把 `sourceTurnId`、`questionId`、题目原文与岗位/简历版本写进 turn。
2. **幂等与改题**：相同 key 与相同内容原样回放且不新增 turn；相同 key 改成另一道题返回 409
   `assistant_turn_idempotency_conflict`，没有产生第二次反馈调用。
3. **重答与历史**（`auth-http.test.ts`）：第二次作答生成新 turn，`previousAttemptTurnId` 指向第一次回答；
   会话中两条回答与两份反馈都保留，`GET /v1/jobs/:id/assistant` 可直接回看。
4. **旧资料**：简历 revision 更新后，用旧题再次作答返回 409 `assistant_context_stale`；
   `assistant-runtime.test.ts` 覆盖过期 practice turn 从已存题目与回答继续，而不是重新选题。
5. **反馈闭合**（`assistant/agent.test.ts`、`interview-feedback-evaluation.test.ts`）：四个维度的
   `answerQuotes` 都必须是当前答案的子串，`evidenceIds` 必须闭合到该题保存的证据；未知证据、伪造引文、
   招聘评分声明与改写冒充引文均判失败；回答里的新百分比进入 `claimsToVerify`，不被认证为事实。
6. **提示注入与只读边界**：岗位描述里的指令不能增加工具或 owner 参数；评审路径只读，不写基础简历、
   不产生 Run 或投递状态变化。
7. **取消与迟到回复**（`assistant/agent.test.ts`）：调用方取消、provider 忽略 abort 后迟到返回两种情形
   都收敛为明确状态，不会把迟到结果写入 turn。
8. **评估报告**（`assistant-evaluation.test.ts`）：报告只含稳定错误码与计数，不含用户目标、输入、
   工具摘要或模型回复；fake contract 与有界合成样例可离线重跑。

仍未关闭的缺口：

- 真实模型反馈质量：本切片的确定性断言只证明契约、引用闭合与安全边界，不证明反馈“有帮助”；
  需要重复的真实供应商运行与真人评审，两个合成样本不能关闭质量门禁。
- 前端与浏览器验收按 2026-11-04 的范围调整继续暂缓；并列回看、文件控件与可访问性未做浏览器验收。
- “同 `questionId`、不同合法 `sourceTurn`”的组合没有单独用例；当前实现会按传入 turn 解析，需在接入文档中说明。
- 练习回答不自动修改简历或投递状态，这是刻意的边界，不是待补功能。
