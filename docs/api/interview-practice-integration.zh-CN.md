# 面试练习 API 接入说明（RA-030）

> 2026-11-04。面向后续前端重构；后端实现与验证以 [RA-030](../career-agent-interview-practice.zh-CN.md) 为准。权威字段定义位于 [OpenAPI](./resume-agent.openapi.yaml)，此文提供状态与请求顺序，不要求使用现有前端组件。

## 接入路径

1. 读取 `GET /v1/capabilities`，检查 `jobAssistant.supportsInterviewPractice` 与 `jobAssistant.maxAnswerLength`。
2. 按现有登录流程获取 session cookie；浏览器请求使用 `credentials: 'include'`，推荐同源代理。无账号本机模式无需登录。
3. 保存岗位和基础简历后，读取 `GET /v1/jobs/{jobId}/assistant`。响应的 `data.session` 可能为 null，`data.mode` 区分 model/offline。
4. 通过普通助手消息请求面试准备。等轮次终态后，从成功的 `prepare_interview` step 的 `interview_preparation` 结果取 `questions`、`sourceRequirements`、`evidence`；保存题目所属 turn.id 与 question.id。
5. 用户选择题目并作答。正文走 `message`，额外只提交题目引用 `answerSubmission`；问题、来源材料和版本由服务端解析，客户端不得自行提供。
6. POST 接受后轮询助手 GET，按提交的 idempotencyKey 找自己的 turn；不能假设响应中最后一个 turn 永远属于这次操作。完成后消费 `interview_feedback` 结构化结果。
7. 再答同题时使用新 idempotencyKey，并提交最新 session.id/revision；服务端填入 previousAttemptTurnId，旧回答和反馈继续保留。

## 请求示例

下面示例中的ID都来自前面的GET，答案仅为示意。普通聊天不传 answerSubmission，旧接口行为继续兼容。

```ts
const request = {
  idempotencyKey: crypto.randomUUID(),
  expectedSessionId: session.id,
  expectedRevision: session.revision,
  message: answerText,
  answerSubmission: {
    sourceTurnId: questionTurn.id,
    questionId: question.id,
  },
}

const response = await fetch(
  `/v1/jobs/${encodeURIComponent(jobId)}/assistant/messages`,
  {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  }
)
const envelope = await response.json()
```

`202` 表示轮次已持久接收，不表示反馈已完成。网络响应丢失时重发**完全相同**的 request；换题、改答案属于新操作，应生成新key。不要在自动重试时更新旧请求正文或悄悄把旧题换成新题。

## 数据与呈现契约

- `turn.message` 保存本次回答。`turn.practice` 记录题目引用、题目文本、岗位/简历来源版本和可选 previousAttemptTurnId；这些由服务端生成。
- 成功 step 的 `tool` 为 `review_interview_answer`，`result.kind` 为 `interview_feedback`。这是用户明确提交答案的只读评审命令，不是一次需要模型猜测意图的工具选择。
- `dimensions` 包含 relevance、structure、specificity、evidence 各一次；status为 clear/partial/missing，表示表达反馈，不是事实真假或录用得分。
- `answerQuotes` 是当前答案的逐字引用；`evidenceIds` 对应此题的已保存材料摘录。`sourceRequirement` 是提炼出的岗位要求，不保证是招聘原文逐字引用。
- `claimsToVerify` 标记需要用户核实的自述，特别是本题参考材料里没有的量化说法；缺少依据不等于说法为假。
- 数字提醒使用有限的数字/单位词面匹配，不是语义认证；相同数字出现在不同语境时可能不会提醒，普通计数也可能需要用户自行判断。`clear` 仅描述表达情况，不是“事实已证实”。
- `improvements` 与 `followUps` 用于下一次练习。不要将反馈或用户答案直接写回基础简历，不要解析自然语言 reply 来驱动保存、投递或确认等操作。
- previousAttemptTurnId 关联旧回答供并列展示；它不代表新回答一定更好。反馈未成功、来源版本不相容的记录不会被当作上一份有效反馈。

## 状态和错误处理

| 情况 | HTTP / 错误码 | 前端应采取的动作 |
| --- | --- | --- |
| 未登录 / 无权访问岗位 | 401 / 404 | 按现有认证流程处理，不从错误推断其他人的资源 |
| 正文或字段格式无效 | 400 `invalid_assistant_message` | 保留输入，提示检查长度/字段 |
| 题目不属于当前会话，或来源结果不合法 | 422 `assistant_interview_source_invalid` | 保留回答并重新选取有效题目；不要重试伪造来源 |
| 岗位/简历版本已经变化 | 409 `assistant_context_stale` | 重新准备题目；旧题和答案可回看，不自动换材料继续评审 |
| 同key改题或改答案 | 409 `assistant_turn_idempotency_conflict` | 找回原操作或显式作为新回答提交，不能用新key掩盖不确定的旧提交 |
| session ID / revision冲突 | 409 `assistant_session_conflict` / `assistant_revision_conflict` | GET最新会话并保留未发送答案；同一session仅采纳更高revision，换session需明确重置选择 |
| 已清空会话的旧key重放 | 409 `assistant_session_deleted` | 不自动重发到新会话；让用户重新选择题目 |
| 当前还有活动轮次 | 409 `assistant_turn_active` | 等待或显式取消；不会并行覆盖上下文 |
| 工作额度不足 | 429 `work_rate_limited` | 按 Retry-After 提示，不循环提交新key |
| 反馈阶段失败 / 引用校验未通过 | GET中turn.status=`failed` | 展示稳定错误和保留的答案；通过专用retry恢复同一操作 |
| 进程中断 / 外部模型结果未知 | `interrupted` / `outcome_unknown` | 用户明确重试；远端可能已经处理，不能承诺无额外费用 |

取消、重试和清空沿用 RA-029 路由及 expectedSessionId/expectedRevision。取消助手轮次不取消先前已创建的独立 Run。清空会话删除练习历史，不删除基础简历、岗位和已有 Run；来源题目随会话清除后不可再答。

当前题目绑定的是整个岗位记录 revision；修改岗位记录后应重新准备题目，包括目前共用该 revision 的跟进字段。后续任务/事实模型重构应区分岗位内容版本与申请进度版本，减少不必要的失效；当前客户端不能自行跳过409。

## 重构验收清单

选题及未发答案应按账号/后端/岗位/会话隔离；切换来源、清空或退出时不得静默丢弃输入。请求未确认成功时保留原key和答案。刷新恢复依赖服务端会话，不需要把正文存入 localStorage。模型输出用文本安全呈现，引用和“待核实”状态可展开。离线规则示例须明确标记，不能冒充真实模型反馈。

后端自动化测试、真实合成样例和当前限制会在 RA-030 验收记录中持续同步；此文不声称现有前端已经实现或验收上述交互。
