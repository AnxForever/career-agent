# RA-034：基于已确认材料的专业简历成稿

## 目标与当前证据

2026-11-14，用户要求 Career Agent 完整完成专业、多风格、可交付简历；本切片负责内容，风格渲染和工作区分别验收。用户不应为了“润色已有资料”重新在聊天中逐字重复一份已经确认的草稿。

当前 `student/interview.ts` 将候选引用限定为最近十二条用户消息。虽然模型能看到 `currentDraft`，却无法为其中已经确认的事实生成合法引用；`guided` 模式也只提问，不抽取或改写。这解释了“表单可以保存，但对话不能产出专业初稿”的一个缺口。已有采访候选、明确采纳、指纹防陈旧、自动保存、服务端 revision 校验继续复用。

研究依据：`student/interview.ts` 的 `sourceMessages`、`buildRequest`、`createCandidate`；`student/document.ts` 的字段转换；`student-resume-http.ts` 和 `server.ts` 的已存草稿/revision 契约；`student-resume/conversation.tsx` 的候选确认和草稿指纹。没有把旧 RA-026/027 的浏览器通过记录当作此新能力已通过。

## 取舍

- **采用**受控成稿意图，复用已有 API 与候选审阅，不新建第二套简历或版本存储。
- **调整**引用源：采访继续只引用用户原话；成稿只能引用当前请求中的草稿事实，按条目限制来源。
- **拒绝**让模型修改身份、日期、奖项名称、学历和技能熟练度，也不因缺指标补造数字。模型只重写已有条目的 summary/description 和个人简介。
- **采用**动作＋具体任务＋方法/交付物的专业表达，保留原有参与程度、团队/个人归属。结果没有量化证据时只写具体交付，不强凑 STAR 或百分比。
- **采用**初稿＋最多一次定向结构/来源修复；修复失败明确报错，保留原稿。数字/专名/角色检查是有限守卫，不宣称能证明语义忠实。

## 契约与状态

`POST /v1/resumes/interview` 请求增加可选 `intent: 'collect' | 'compose'`；省略时保持原采访行为。已有 `requestId`、`draftRevision`、`currentDraft`、`message`、`recentHistory` 均不变。响应继续是 `StudentResumeInterviewResponse`，不自动保存或修改草稿。

成稿状态：确认材料快照 → 编制条目事实源 → 模型整理 → 运行时 schema/条目来源/关键事实验证 → 必要时一次定向修复 → 返回原文/候选 → 用户明确采纳 → 既有保存。

每个 source 具有 `draft:` 前缀、目标 collection/entryId 和该条目已有文本。个人简介可综合整份草稿；项目等经历只可用该条目来源，禁止借另一个项目的结果增强当前项目。source id 只在当前快照内使用，候选仍绑定 requestId/revision/前端完整指纹。引用不读取别的用户、文件或外部地址，也不代表事实真实性认证。

`collect` 与 `compose` 均最多十二组候选；采访仍一次逻辑模型调用，成稿最多两次（初稿＋修复）。基础/教育/两个项目加六项明确技能会超过原六组上限，提升上限用于保留用户实际提供的内容，不增加采访循环次数。沿用 80,000 input+output tokens 的计量上限、60,000字符上下文上限与取消信号；这是逻辑调用/成功回报的token守卫，不是精确账单控制，底层transport重试仍受既有provider配置限制。超过一次可处理的条目数明确提示，不能伪称整份均已优化。

**技能不强迫评级。** 用户明确提供技能名称即可生成 name/keywords；未说明熟练度时保持空，不虚构 Advanced/Expert，也不丢掉技能。求职方向明确时应保留为 headline。学生转换和上游技能模型的可选level由渲染切片配套修改和验证，不能仅改prompt而让PDF导出继续阻塞。

材料不足时先提问；无模型配置时明确说明只能填写引导，不能把离线原样内容包装为 AI 成稿。未知网络结果/取消不隐式重试或采纳；原稿保持不变。

## 证据台账（实施前）

| ID / 生命周期 | 用户结果 | 交付 / 证据 / 历史 | 验收与失败条件 |
| --- | --- | --- | --- |
| RA-034A / 已确认材料成稿 | 只说“请润色”也能专业整理已有经历 | implemented / partial / backfilled | 合同测试覆盖已有条目引用、原稿不变、八组候选、去掉无变化候选、空材料追问；完整浏览器采纳另验 |
| RA-034B / 来源与事实边界 | 项目成果不串用，不改身份和日期 | implemented / partial / backfilled | 测试拒绝跨条目源、伪造引文、新数字/大小写技术、显式角色/熟练度升级、不可编辑字段；不声称检测全部语义改写错误 |
| RA-034C / 有界修复与取消 | 可诊断失败，原稿仍可继续使用 | implemented / partial / backfilled | 初次结构错后二次成功、重复目标修复、两次仍错失败、预先取消/迟到完成丢弃、未知传输失败不修复、token 上限；真实网络/浏览器另验 |
| RA-034D / 专业表达与质量 | 候选能作为简历文案，而非原话搬运 | implemented / partial / backfilled | prompt 明确专业结构与责任范围，不强求指标；长文本/空泛表述/未处理条目提示；真实模型文案质量与最终版面由主流程另验 |

## TDD 与验证记录

1. RED：新 `student/compose.test.ts` 的13个行为均因 `intent` 尚未被请求schema接受而失败，先复现“已有草稿没有成稿入口”。
2. GREEN：加入可选intent、快照内来源及entryId绑定、专业写作prompt、严格候选范围和一次修复后，13项通过。采访回归中的旧“无level技能应被丢弃”断言不符合本次用户目标，改成保留有名称的技能、不造评级；日期不合法仍只移除该日期字段。
3. RED→GREEN：补充预先取消、provider忽略取消后迟到返回两例，发现只传递signal不足以保护不遵守signal的客户端；在compose适配层每次调用前后检查取消，丢弃迟到完成并阻止第二次修复。
4. 增加重复条目/字段修复、去除原样返回、八条经历分源、token超限与显式六技能加求职方向等回归。定向结果：`interview.test.ts` 21项、`compose.test.ts` 19项，合计40项全部通过。

实施命令（每个进程均设置D盘TEMP/TMP/TMPDIR/XDG_CACHE_HOME/PNPM_STORE_DIR，测试不读取私人资料或密钥）：

```powershell
pnpm --filter @yamlresume/resume-agent test src/student/compose.test.ts src/student/interview.test.ts
pnpm --filter @yamlresume/resume-agent exec tsc --noEmit --tsBuildInfoFile D:\yamlresume\.tmp\resume-delivery-20261114\compose-check.tsbuildinfo
pnpm exec biome check packages/resume-agent/src/student/interview.ts packages/resume-agent/src/student/interview.test.ts packages/resume-agent/src/student/compose.test.ts
```

定向40项和TypeScript已通过，目标文件已按Biome格式化。原有调用 `tsc --incremental false` 对composite工程无效，改为将buildinfo显式写D盘；不以该无效命令冒充类型检查失败或通过。所有可控任务文件仍在D盘。

主流程真实模型/浏览器验证需使用当前build：API通过workspace依赖加载 `resume-agent/dist`，不能只改src就测试旧进程。该切片的fake模型测试证明来源/状态/错误边界，不证明文案优秀、模板美观、最终PDF或生产运营。真实样本与整体验收记录由交付文档补充。

后续按渲染切片发现的Core约束增加两条长度修复回归：summary上限1024、项目description上限128，超长候选先修复再交审阅，防止“采纳成功后PDF报错”。采访/导入生成也使用该上限，现有草稿schema不收窄。最终成稿21项、采访21项；与[自由材料入口](./career-agent-material-intake.zh-CN.md)的9项合计51项定向合同通过。

## RA-034E：统一学生文档 Agent（2026-11-14，实施前架构决定）

前述成稿/材料接口是领域能力，不因为有prompt和重试就成为能推进完整任务的Agent。用户进一步要求结合竞品思考真正的Agent设计，当前主线仍是简历交付。

依据：既有 [RA-029](./career-agent-runtime.zh-CN.md) 与 `assistant/agent.ts` 已实现模型选择工具、接收观察、继续/追问/完成；[Anthropic Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) 的架构区分支持这种动态工具模式；主流程本轮核对了 Reactive Resume 的小型受限工具与内容/设计分离模式。固定源码、MIT/Apache-2.0许可与采纳决定详见 [RA-036 文档Agent设计](./career-agent-document-agent-design.zh-CN.md)。这里采用同样的机制，把现有学生能力统一为领域工具，不复制其整套应用、许可资产或另建一套框架；本节的实现依据同时可由本机源码复核。

新增 `student/agent.ts`，入口 `runStudentResumeAgent(llm, request, options)`。复用预算计量、严格结构化输出、`interviewStudentResume` 的收集与成稿工具、`toStudentResume` 的确定性就绪检查，以及已存在七种模板白名单。模型只选择 `read_resume / assess_resume / collect_facts / compose_resume / recommend_style`，或 `clarify / final`；不接受任意工具、路径、URL、owner或代码参数。

规划器只看有界草稿概况、当前目标、简短历史、材料metadata和已完成观察；大材料全文只发送给收集领域工具，避免每个规划步骤重复发送。工具结果进入下一次决策；同一工具的已得结果复用，不重复执行。产生文案候选立即 `needs_review`，建议模板也仅返回受限提案；Agent不修改草稿、不保存、不删除、不下载文件。明确的compose按钮复用同一个领域工具直达，不用关键词假装做模型决策。

默认每轮最多4次决策、3个实际工具、6次逻辑模型调用、80000个已报告input/output tokens、总90秒、单次30秒；内部配置可以收紧。token上限与transport重试的账单边界沿既有计量定义。取消或超时发生在模型请求中时报告结果未知，不自动再发一轮或采纳迟到结果。trace只返回已执行步骤、简短结果与聚合usage，不包含隐藏推理、材料全文或raw completion。

| ID / 生命周期 | 用户结果 | 交付 / 覆盖 / 历史 | 计划验收与边界 |
| --- | --- | --- | --- |
| RA-034E / 动态任务推进 | 同一句请求可由模型选收集、成稿、追问或风格 | implemented / partial / backfilled | 20个Agent合同包含决策schema、read/assess真实观察回传、同词不强制路由、明确compose直达；真实模型策略另验 |
| RA-034F / 受限工具与确认 | 处理已有材料，不因未填表而停止；只提案 | implemented / partial / backfilled | collect/compose复用、原稿不变、needs_review、七模板建议无应用副作用；planner只见材料metadata，全文仅给收集工具 |
| RA-034G / 有界失败与trace | 取消、预算、无效工具不无限执行 | implemented / partial / backfilled | 重复工具复用、决策/工具/模型/token/单call超时、取消/未知网络结果、无效工具/style拒绝；真实网络时延与持久任务由整体验收补证 |

本轮不新增存储：学生任务的材料/问题/候选跨刷新和重启的持久化仍是独立差距；统一函数和测试不能替代持久任务验收、最终PDF、真人文案/视觉质量或公开运营。

### 统一入口合同与验证

`runStudentResumeAgent` 导出返回runtime schema `StudentResumeAgentResponseSchema`，它在已有response上增加可选agent trace，供服务端任务存储验证；旧strict schema不能直接解析带trace的对象。trace记录status、已执行steps、可选styleRecommendation、聚合usage和安全错误码，不存raw模型输出。

HTTP兼容由路由处理：缺省/`collect`维持原采访domain；前端自由对话显式发送 `intent:'agent'` 走统一入口；`compose`直达相同成稿工具。核心请求enum已允许三个值，但domain自身仍只将compose视为成稿，不能让旧调用方突然多一次规划请求。新的材料入口可默认走统一Agent。

独立代码审阅发现：如果所有请求先把缓存全文加入预检，48k旧材料加14k已确认稿会让只读canonical成稿或风格建议被误拒。已改为预检只校验当前请求，完整source/context守卫在collect真正读取时执行；对应回归证明大缓存不妨碍未使用它的工具。材料metadata仍由API产生和校验，planner不接收全文或图片字节。

TDD：先添加新Agent合同，因模块入口尚不存在而suite加载失败；实现后逐项验证观察、工具选择、review停机与错误边界。额外补了共享token上限、每个planner请求不带全文、注入工具拒绝、大缓存预检问题及provider网络未知结果不续跑。当前 `agent.test.ts` 20项、原domain三文件51项，合计71项通过；TypeScript通过，目标源码/测试Biome检查通过。

```powershell
pnpm --filter @yamlresume/resume-agent test src/student/agent.test.ts src/student/compose.test.ts src/student/materials.test.ts src/student/interview.test.ts
pnpm --filter @yamlresume/resume-agent exec tsc --noEmit --tsBuildInfoFile D:\yamlresume\.tmp\resume-delivery-20261114\student-agent-check.tsbuildinfo
pnpm exec biome check packages/resume-agent/src/student/agent.ts packages/resume-agent/src/student/agent.test.ts packages/resume-agent/src/student/interview.ts
```

以上只使用stub provider和合成材料，测试证明代码尊重模型决策而非关键词分流，不能等同于真实模型每次能选对工具。真实模型、浏览器、API持久化与交付证据见RA-036的后续验收；本模块不擅自扩写这些通过状态。

随后按实际补问链修复缓存材料阻断当前用户纠正的问题，详见RA-035记录；四个文件最终75项通过（Agent20/成稿21/材料13/采访21）。入口、schema和工具名称不变，仍无存储副作用。

### 真实成稿反馈后的写作标准收窄

主流程实际模型已能从确认过的项目description整理出缺失summary，解除该案例的PDF必填障碍；同时观察到个人简介约270字，重复项目职责、技术清单和测试数字。该反馈不是新一轮功能扩展，而是写作默认标准需要收窄：个人简介默认1–2句、中文建议80–160字/英文40–70词，聚焦定位和最相关能力；不重列项目任务、整组技术和数字。用户明确的字数/表达偏好可覆盖软默认，不能覆盖事实来源和字段硬上限。项目description留短背景，职责/方法/交付物进入summary；已有说明足够时不要求用户重输。

确定性补问也定位到真实条目名称；summary缺失但description已有内容时，明确提示可先根据现有说明整理承担内容，或补充具体职责。新增两种描述场景和一次有明确写作偏好的调用合同，未增加任何模型调用或修复次数。四个定向文件现为78项通过（Agent20/成稿22/材料13/采访23），TypeScript与目标Biome通过。prompt合同不证明实际简介已缩短，写作质量仍由主流程在同一任务中重启、真实再次成稿后验收。
