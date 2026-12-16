# 项目文案互补与可审阅的背景清理

2026-11-15。状态：本机实现、真实模型小样本与隔离浏览器验收通过；商业规模写作质量仍为 partial。沿用现有专业整理、同源约束、一次有界修复与持久确认，不新增 Agent 框架。

## 用户结果与证据

用户应能自由提交背景与职责混杂、材料较薄或已写好的经历，获得易扫读且忠于事实的专业候选。背景说明项目是什么，职责说明实际做了什么；不能为了填满纸面补造结果，也不能把同一段行动换个说法展示两遍。

上一片浏览器样张出现 description 与 summary 重复，但该样张来自固定合成 provider，不能据此声称真实模型失败。现有提示词已经要求互补、有依据与简洁要点；缺口在候选叠加旧字段之后的整条项目检查。YAMLResume 和 Reactive Resume 两条 renderer 都准确展示这两个字段，因此不在 mapper 隐藏文字。研究与官方来源在 `.data/resume-auto-compose-20261114/research/writing-quality-next.md`，合同复核在 `.data/resume-writing-quality-20261115/research/contract.md`。

## 冻结的窄合同

原有非空 set 字段不变：`{field,value,source}`。增加一种显式可审阅操作：

```ts
{ operation: 'clear', field: 'description', value: '', source }
```

仅专业 compose、projects、已经存在的条目允许该操作。collect 原始输出仍拒绝 clear。clear 必须与同组非空 summary set 一起提出；该 summary 可以等于原值，以便用户核对职责仍被保留。此时保留它作为审阅上下文，界面说明“职责保持不变，供核对”。若背景已空且 summary 未变，整组过滤为 no-op。没有真实背景时可以删除重复背景，不能因此编造项目用途或范围。

专业候选整组验证并构建，不能逐字段丢弃后留下残缺修改。引用、数字/名称/技术、角色范围、长度与现有事实守卫保持。只检测高置信的完整职责重复；必要的项目名、技术名和短公共表达不单独触发。不确定的语义重复不能冒称已验证，不能因此静默删掉候选或事实。

后端清空要求持久 response 的 `mode=model`、`candidateOperation=compose_resume`，并且用户确认 `followUp.kind=accept_professional`。save_facts、collect、guided、旧缺来源响应及无持久确认能力的客户端均不能执行 clear。精确应用仍把 description 写为 `''`，不删除 key；一次确认/撤销覆盖整组。普通手动编辑已有可空合同保持。

## 实施与验收台账

| 单元 | 交付 / 覆盖 / 历史 | 需要的证据 |
| --- | --- | --- |
| WQ-ENTRY 互补文案 | Implemented / partial / backfilled | 叠加未返回旧字段后识别高置信文本重复；正常技术重合放行；只复用一次修复；不声称覆盖语义同义重复 |
| WQ-CLEAR 自由材料与背景清理 | Implemented / covered for narrow contract / backfilled | 严格 clear/set union，成组 summary 上下文，no-op，收集/旧响应禁止；真实SQLite重开/失败回滚和HTTP/浏览器已验证 |
| WQ-REVIEW 明确采纳与撤销 | Implemented / partial / backfilled | 桌面和390px真实看见清空标记/保留职责；确认写空、撤销恢复；备注保留；失败不普通保存降级 |
| WQ-FACT 忠于原材料 | Existing / partial / backfilled | 保留同源与角色守卫；薄材料不捏造，不强制两点或量化结果 |
| WQ-LIVE 实际写作效果 | Five-case pilot evaluated / partial / backfilled | 项目已配置模型真实调用，五份虚构材料前后对照与人工逐事实核对；包含新增无独立背景重复案例，不泛化为所有输入/模型 |
| WQ-OUTPUT 可读成品 | Implemented and rendered / partial / backfilled | 两案分别输出Pikachu和campus-clean，完整看图；修正旧引擎不识别行首•导致列表合并，原始草稿不改 |

本片不改变 PDF/下载身份绑定、商业部署边界、用户资料库或框架依赖。所有任务产物、缓存与临时文件在 D 盘；不保存凭证、私人材料或原始模型 completion。评估保存经过合同验证的候选与合成成品，以及调用次数和有界错误状态。

## 实施、真实模型与成品证据

- 核心改动在 `student/interview.ts` 与 `project-writing-quality.ts`，`agent.ts` 使用 Zod safeExtend 保留公共来源约束。专业组原子构建，collect 仍按原有非空字段合同；不删除 mapper 中的事实。
- API 确认按已保存 response 验证操作，public CandidateSchema 校验后仍检查专业来源及确认类型；普通 save_facts 无清空旁路。前端沿用 DeerFlow ApprovalDiff，显示“清空项目背景”与“职责保持不变，供核对”，保留失败重试的原文及原 confirmationId。
- 实际配置模型标识为 deepseek-flash，基线5案共6次调用，新版5案各1次。仅发送虚构 JSON；没有资料库访问、真实用户材料或原始 completion 留存。旧版第五例重复职责并补写未提供的“脚本”形式；新版返回显式 clear 与原样 summary。其余案例保留数字、合成数据性质、前端/队友职责及原有事实。一次小样本不支持质量/成本改善百分比。
- 浏览器独立4146/3130验证：seed revision1→clear确认revision2/专业阶段→撤销revision3恢复背景；待发送备注不变。补入另行定义的虚构日期后再次明确生成/确认，实际下载与离线相同内容的Pikachu SHA一致。没有操作正常3120/4120的用户材料。
- 原评估输入没有项目开始时间，导出正确报“请补充开始时间”。为测试渲染另有 `evaluation/render-context.json` 明确声明虚构起止日期，浏览器也由手动编辑输入；这些不是模型推断，原始评估JSON和输入hash保持不变。
- 逐页图检查发现实际模型的 `• ` 三条列表在旧YAMLResume被当成一段，RR可正常显示。`student/document.ts` 现只对行首普通文本的该标记做Markdown语法适配，保护标准列表、代码/数学块、换行和canonical draft；真实Markdown解析、LaTeX三项与修复后PDF三条视觉结果均验证。
- 两案/两引擎四份PDF均一页；清空例中的职责在每份文件中只出现一次。它们是稀疏材料的功能验收样本，不是完整简历的审美展示；双栏模板空侧栏和大量空白不能作为“所有内容都适配该模板”的证据。

证据根目录：`.data/resume-writing-quality-20261115/`。模型审阅见 `evaluation/review-results.md`，浏览器见 `browser/accept-undo-proof.json`、`delivery-proof.json`、`mobile-review-proof.json`，真实PDF及逐页图见 `evaluation/pdf/`；列表修复前的对照保存在 `pdf/before-bullet-fix/`。

## 验证记录与后续边界

完整library最终784通过、1跳过；完整API436通过、1跳过；完整Web664通过。首个Web进程虽退出0但无最终汇总，未计为通过；已独立重跑并确认JSON报告success与664项完成。全量后仅修改追问的说明，去掉把教育信息一概说成导出必需的错误文案，随后类型和格式检查通过。document定向测试共27项（原12项加15项），另有实际PDF复验覆盖列表适配。

尚未证明所有模型/行业/语言的持续质量。高置信重复检测不是语义评审；薄材料追问目前仍可能优先补教育信息。分项采纳、依据本人内容选择版式、命名交付版本与更大规模评估仍在整体路线图内，不由本片完成替代。

本轮最终递归API构建和Web正式构建通过，普通3120/4120已更新并恢复：网页与health均200，capabilities仍为10个模板、配置模型模式。更新前冷备份正常两个数据库并逐文件核对hash，仍复用原数据；不读取或测试正常私人简历。3130/4146验证服务已停止，配置/回归记录在任务audit目录。实际浏览器验收来自隔离开发环境，普通生产入口的检查仅是可用性与配置核对。
