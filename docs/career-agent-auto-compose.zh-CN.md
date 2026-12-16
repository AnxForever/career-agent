# 确认事实后自动生成专业初稿

状态：后端与前端已实现，2026-11-15；隔离合成模型浏览器验收进行中。沿用现学生简历任务，不新增 Agent 框架。模型返回仍为待确认候选。

## 用户合同

用户明确确认事实并要求生成初稿后，联合提交“事实稿 + 一次专业整理授权”；当前页面保存成功后使用服务器给出的稳定 requestId 发起现 compose。专业候选再确认后才将文档阶段标为 professional。刷新恢复已有 ready/running/needs_review/unknown 状态，不在 mount 时创建新付费请求。未知结果须明确重新生成，不能承诺外部 provider exactly-once 扣费。

## 精确 wire

普通 `PUT /v1/resumes/current` 仍接受 `{draft, expectedRevision}`，响应仍直接为 document（不包 document 字段）。可选字段：

```ts
followUp?: {
  kind: 'compose' | 'accept_professional' | 'save_facts'
  sourceRequestId: string
  expectedTaskId: string
  expectedTaskRevision: number
  expectedDocumentId: string | null
  confirmationId: string
}
```

`compose` 要求当前持久响应为 model/collect_facts；`accept_professional` 要求 model/compose_resume；`save_facts` 为未知/旧响应的安全确认路径，无自动模型调用。候选来源来自服务器代码生成的 `candidateOperation`，不是客户端声明。保存目标必须等于在当前权威文档上精确应用该响应全部候选的结果。旧请求/任务修订/文档generation/指纹不匹配均拒绝。

document 增加可选 `metadata: {stage:'draft'|'facts_confirmed'|'professional'}`，以及当前 continuation 摘要。旧文档没有 metadata 兼容。普通 PUT 保留既有阶段，不能因改模板/自动保存就把 facts_confirmed 升级为 professional。

```ts
continuation?: {
  id: string
  requestId: string
  confirmationId: string
  sourceRequestId: string
  documentId: string
  draftRevision: number
  draftFingerprint: string
  status: 'ready'|'running'|'needs_review'|'needs_input'|'completed'|
          'interrupted'|'unknown'|'stale'|'blocked'
  reason?: string
} | null
```

`GET /v1/resumes/task` 同样返回 continuation 摘要。确认前前端 GET task，核对 source response.requestId/stale，再取得 taskId/revision；父级加当前 documentId。无额外实时响应 task receipt。

`POST /v1/resumes/interview` 可带 `continuationId`；自动/继续提交必须使用该 continuation 的稳定 requestId、保存后的 draftRevision、`intent:'compose'` 和以下冻结文案（无末尾空格）：

> 请根据我已确认的经历整理一份专业简历，保留事实，不新增成果。

生成已完成且 response 仍保留、目标修订仍一致时，可重放该 response，不再次限流准入或调用模型；running 返回 busy。专业稿已被确认后的 completed 是采纳终态：此时 response 已清除，文档修订已推进，旧 compose 不再作为可采纳候选重放。未知或已派发而无结果不得自动换 ID 重发。用户明确新尝试可走普通手动 compose，它是新授权，不是旧请求重放。

## 存储与生命周期

默认SQLite及Auth均必须一事务读新snapshot、校验CAS、写document与task。`confirmationId` 重放不增document revision、不更换 operation key。未知自定义store缺联合能力返回明确 unsupported，不串两次put冒充原子。task continuation保留原材料/history，清除已采纳候选；专业确认不能再排下一轮compose。

模型从可用变不可用时，确认事实仍可保存，continuation显式blocked且0模型，不造ready进度。没有写作材料也blocked，提示继续补充。普通编辑导致目标revision/fingerprint变化后 continuation视图为stale；旧候选/旧operation不能覆盖新稿。清理通过task tombstone/generation使旧确认和请求失效。

facts_confirmed 阶段供前端阻止初次加载、自动换模板和采纳事实后的自动正式预览；保留用户显式生成整理稿预览的自由，原交付检查仍适用。短事实不能padding、删除或降低Core阈值来冒充专业稿。

## 台账与验收

| 单元 | 现证据/验收 | 状态 |
| --- | --- | --- |
| 原子确认 | 默认SQLite与Auth均单连接联合事务；实际task SQL写入故障回滚document、关闭重开、owner隔离、迁移旧库、重复确认 | 已通过存储与HTTP测试 |
| 稳定专业整理 | 同时POST仅一个claim；同ID只重放；provider撤销保留事实并blocked；expired/迟到结果均不隐藏重发 | 已通过生命周期与HTTP测试 |
| 阶段语义 | 6字事实原样保存为facts_confirmed；只有服务器compose候选确认才professional；旧operation采纳后不能再次重放 | 已通过planner与HTTP测试；自动预览由前端验证 |
| stale/clear | 修改后旧确认拒绝；旧continuation不能被无关手动compose冒称完成；清理tombstone与迟到结果不复活状态 | 已通过planner、生命周期与HTTP测试 |
| UI续接 | 等CAS、保留未发text/File、停止/失败可恢复、无递归 | 前端定向115通过；隔离浏览器验收进行中 |

后端实现入口为 `student-resume-confirmation.ts`（纯确认计划）、`student-resume-confirmation-store.ts` / `auth-student-resume-confirmation-store.ts`（联合保存），以及既有 `student-resume-task.ts`（claim/replay/finish/interrupt）。`server.ts` 仅接入这些合同与错误映射。自定义独立document/task store未提供联合能力时明确503，不回退到两次独立保存。

2026-11-15 验证：planner 8、continuation 6、既有task 9，共23定向测试通过；实际HTTP7项通过，含默认SQLite关闭重开及过期请求迟到响应；完整API测试29文件396通过、1跳过，含真实中文PDF回归。TypeScript通过。日志分别为 `.data/commercial-resume-readiness-20261114/auto-compose/logs/lifecycle-final.log`、HTTP测试代理的定向记录及主审阅 `.data/resume-auto-compose-20261114/audit/full-api-tests.log`。本证据不等于真实provider付费或生产用户验收。

### 隔离浏览器与实际文件验收

2026-11-15，Ego 在独立 3130/4142 环境从空库上传两份虚构 Markdown 材料。真实 SQLite、API、候选校验、原子确认、PDF renderer 与 inspector 保持启用；仅 provider 为可计数的合成实现。

- 首次确认保存 revision 1、facts_confirmed，两条 6 字事实原样保留；此时 PDF 请求为 0。自动专业整理仅调用一次，返回的两组候选尚未写入。
- 专业候选确认前，另开页面并刷新可恢复同一次 needs_review；合成模型调用总数仍为 planner 1、collect 1、compose 1。专业候选确认后才保存 revision 2、professional，并自动生成真实 PDF。
- 首次确认、自动整理和专业采纳均保留未发送的文字与 File。该证据限于存活页面及视图切换；浏览器关闭或完整重载后的 File 不作持久保存承诺。
- 原版 Pikachu 与旧 campus-clean 均实际生成。Pikachu 的四项自动检查通过，字形与事实来源仍为 not_checked；旧 LaTeX 的项目名分隔符 `·` 提取为 `∙`，因此保留一条 key_text warning，没有隐藏报告。
- 浏览器下载 Pikachu 为 51,381 bytes、SHA-256 `1edfa35aefff6fcdad52dbe93f82979268bb75421221720f725bc60ebcb2efd6`，与独立 HTTP 验证的相同修订/内容输出一致。
- 最终稳定字段排序修复后的完整 Web 测试为 47 文件、646 通过。随后仅补充事实已保存时的空态文案，类型与格式检查通过。

证据在 `.data/resume-auto-compose-20261114/browser/` 与 `runtime/verify-report.json`。首次缩放问题已定位并修复：LaTeX PDF 的 `/OpenAction /Fit` 覆盖了适宽配置，现使用公开 `plugins.actions.openSequence='off'`；完整重载后读取到 fit-width，576px 容器内页面宽 552px、缩放约 70%，此前为 custom、约 54%。新增配置回归先 RED 后 GREEN，阅读器 13 项通过。用户主动链接策略保持原样。

手机白页的初步判断已撤回：原验收脚本错误地要求多张图片，手机实际可只生成一张；链接注释就绪也早于像素就绪。改用公开 `render.getPictureState(0, 'stage').status === 'ready'` 后，直接打开手机版和桌面切到手机版均自然显示内容，后者在手动诊断渲染之前已 ready，没有修改 encoder/worker。完整记录在 `browser/reader-lifecycle-evidence.md`。合成文案仍存在背景与职责重复，后续必须验证真实写作质量，不能用流程测试替代专业成稿评估。

最终空态与适宽策略修改后，workspace 39、reader 13，共 52 项定向测试通过；API 依赖递归构建、Web 正式构建与 TypeScript 通过。正常 `http://localhost:3120` / `127.0.0.1:4120` 已恢复新构建，health 与首页均 200，capabilities 返回 10 个模板。启动前对正常两个数据库做了停止服务后的逐文件 hash 备份；没有清空、seed 或向正常材料发送测试请求。独立 3130/4142/4144 均已停止。正常入口这里只验证可用与配置，实际浏览器流程证据来自独立开发环境。

研究基线位于忽略目录 `.data/commercial-resume-readiness-20261114/research/auto-compose.md`。该目录中的合成短事实probe验证了6字事实在可编辑合同合法、Core summary 16字最小值下不可直接导出；未调用模型或renderer。
