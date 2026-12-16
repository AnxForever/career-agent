# RA-035：自由材料进入学生简历工作区

2026-11-14，用户进一步明确：先上传已有材料或输入信息，由 Agent 整理并建议补充内容，不能要求先填完表单。

## 研究与契约

复用 `input/artifacts.ts` 的签名检测与提取：PDF文本、DOCX、UTF文本/Markdown/YAML/JSON和图片附件；复用现有候选审阅、版本绑定与确认保存。API切片负责multipart、数量/字节限制、逐文件状态、认证/配额/取消；核心通过 `StudentResumeInterviewOptions.materialSources` 接收已提取材料，避免将长附件硬塞进最多2000字符的聊天历史。

每个来源为 `{id,filename,mediaType,text?,imageDataUrl?}`。id由API根据实际字节、MIME与扩展格式提示生成`material:`内容摘要标识（不含basename）；原文件名只是标签，不作为本地路径或模型可执行指令。相同文件重传保留同一来源，同名不同内容得到不同来源。材料总文本和当前草稿/聊天一起受60000字符上下文上限约束，不静默截断。

现有 `normalizeCandidateInput` / `mergeCandidateMaterials` 适合完整Core简历，却要求最终通过 `ResumeSchema`；缺姓名、教育时间等的项目说明不能靠伪造身份转成完整简历。因此自由材料先产出部分字段候选与补问，不以完整简历为上传前置。完整结构化简历的既有RA-033路径继续保留，不将本切片冒称全部替代。

文本候选的source id必须存在，quote必须是同一文件提取文本的精确子串；程序继续检查数字、专名、技术和显式责任等级。图片通过同一次模型调用的images附件传入；视觉候选没有可独立比对的提取文本，必须标为视觉识别待核对，不能声称引文已程序核验。扫描PDF无文本且未转成图像时提示需要OCR/转图片，不伪装读完；不承诺任意文件格式。

本切片不写草稿、不自动接受字段。相同既有条目或基本信息的同一事实字段出现不同取值时，冲突字段不进入批量采纳，优先请求确认；非冲突字段可继续审阅。已有草稿事实与新材料不同也先确认。普通描述措辞差异不冒充事实矛盾。

## 证据台账

| ID / 生命周期 | 用户结果 | 交付 / 覆盖 / 历史 | 验收与剩余边界 |
| --- | --- | --- | --- |
| RA-035A / 自由上传和部分整理 | 不填表也能从资料产生候选 | core implemented / partial / backfilled | 核心合同覆盖超过聊天长度的附件、不先填身份、原稿不变；DOCX/TXT实际提取与HTTP/浏览器由API/整体验收补证 |
| RA-035B / 来源和视觉候选 | 能辨认内容来自哪里、哪些未核实 | core implemented / partial / backfilled | 非法来源/跨文件引文拒绝，图片data URI转发和视觉警告；合同的图源是占位base64，不冒称真实图片识别已验 |
| RA-035C / 冲突与补问 | 资料冲突不last-wins，缺项可继续追问 | core implemented / partial / backfilled | 已有目标同字段不同事实或已有草稿事实不同→移除冲突项并问；其他字段合并保留。新建同名条目身份配对/模型未报告的矛盾仍是缺口 |
| RA-035D / 边界与失败 | 文件/上下文/取消失败时原稿不受损 | core implemented / partial / backfilled | 核心来源id/唯一性/上下文/data URI守卫、沿用取消与无模型路径；HTTP大小/数量、真实格式和隔离由API验收 |

核心只信任调用方完成的格式检测结果作为数据来源，不将来源内容当系统指令。HTTP认证/owner隔离和模型工作额度继续由API统一入口处理。材料是待用户确认的证据，不是事实认证。

## 核心 TDD 与实现记录

先运行9条新合同：8失败，表明原采访忽略了附件来源/图像和冲突；另一条跨文件引文丢弃仅因所有附件都被忽略而意外通过，不作为功能完成证据。加入独立材料源、prompt、图像转发、生成字段范围与冲突合并后，9项全过。

`StudentResumeInterviewOptions.materialSources` 接口和 `StudentResumeMaterialSource` 类型已从核心index导出。文本quote必须同文件精确子串；纯视觉字段只要求模型保守引用可见文字并明确待核对，不使用伪造的OCR文本来制造“验证通过”。材料id不允许URL/本地路径，不由模型指定；不发起任何外部抓取。

同一既有entryId/基本信息的候选先分组，同字段一致保留一份；事实字段不同则全部移除该字段并优先追问。描述/summary/关键词措辞不按硬事实冲突处理；新建同名条目尚未安全跨文件配对，不冒称已完成RA-033的全部确定性合并。

后续补问回归发现一个真实阻塞：缓存资料继续存在时，用户回答“前面电话有误，正确值是……”也会因与旧稿不一致再次被移除，形成追问死循环。修复后仅把**source.messageId严格等于本次requestId、且已经通过逐字引用验证的唯一用户取值**视为可提出的纠正；它优先于文件/旧稿，但仍只是待确认候选，不自动保存。用户本轮自己给出两个不同值仍追问，文件内“已确认”不提升权限。两个顺序（文件先/用户先）先复现失败后通过，另有用户自身矛盾与文件伪确认回归。该修复解决当前轮的明确纠正；跨更多轮次的稳定裁决/已读材料记录仍需任务状态配合，不能从此推导为完整RA-033持久裁决。

生成候选同时采用Core的summary<=1024、项目description<=128上限，compose可定向修复一次；不缩小现有草稿schema，避免旧稿无法读取。过长上传原文不静默裁切，超上下文上限明确报错。

核心定向结果：材料9项、专业成稿21项、采访21项，合计51项通过；TypeScript无错误，目标文件Biome格式与lint通过。运行命令：

```powershell
pnpm --filter @yamlresume/resume-agent test src/student/materials.test.ts src/student/compose.test.ts src/student/interview.test.ts
pnpm --filter @yamlresume/resume-agent exec tsc --noEmit --tsBuildInfoFile D:\yamlresume\.tmp\resume-delivery-20261114\compose-check.tsbuildinfo
```

测试只用合成文本与stub provider，不读取私密资料、不调用真实模型。API的真实格式/HTTP验收与主流程浏览器/模型质量证据另记；本切片不能据此称为Operational。

最终补问修复后的材料合同为13项；加成稿21、采访21、统一Agent20，四个文件合计75项通过。先前51/71是中间切片记录，不代表本轮重复验收的全仓总量。

## 上传 API 契约与验收

`POST /v1/resumes/materials` 使用multipart：`requestId`、`draftRevision`必需，`message`（可空、≤4000字符）和`recentHistory`（JSON、12×2000字符）可选；重复文件字段名`files`。当前草稿由服务端按认证owner读取，不接受客户端`currentDraft`或owner字段。无草稿且revision为0可直接开始；已有稿revision不符返回409。

最多12文件，单文件≤12MiB，总文件≤30MiB，含multipart元数据包体≤32MiB；每文字字段128KiB以容纳合法的多字节历史，提取文本总量≤50000字符，之后仍受核心总上下文预算。未知/重复元数据和错误字段拒绝；不静默截断文件或正文。文件不写磁盘，临时解析与测试都在D盘范围。

响应在既有采访结构上增加`materials:[{id,filename,mediaType,status,code?,message?}]`。`id`为完整`material:<内容摘要>`，与候选source.messageId逐字对应。`ready`表示文本/图像输入可交给整理能力，不表示内容已被认证；`needs_text`提示扫描PDF等没有可提取文字；`failed`标明损坏、加密或类型不符。某文件失败不丢弃其他文件，也不忽略用户同时提供的文字。全部无可用内容时返回明确补充建议，不调用模型。只有实际准备发起模型整理时才扣共享model-work额度。

HTTP失败码：无效请求400、超限制413、owner修订冲突409；沿既有认证/Origin/共享额度返回401/403/429；未配置模型503，模型请求失败502（`student_resume_materials_failed`），不返回原始模型错误或上传正文。任一结果都不自动接受或保存简历。

统一Agent接入后，已在运行器内捕获的限制、取消、未知结果和失败以HTTP200的`agent.status`和安全错误码表达，不能只凭HTTP200判定生成成功。请求/配置等抛到HTTP边界的异常仍按上述码返回。自由上传和`intent:'agent'`共享统一工具循环；旧采访缺省/`collect`保留原直接采访兼容合同，`compose`显式进入成稿能力。

本轮先有5条真实HTTP断言全部404（RED），实现路由后，owner/字段/文件处理通过。后续发现并用独立RED→GREEN回归修复：

- 全不可读文件不应扣模型额度，否则下一份可用材料被错误限流。
- 所有附件失败但文字描述可用时，应继续处理用户文字。
- 12×2000汉字历史符合字符合同却超过旧64KiB字段限制；改为有界128KiB。
- Busboy触及12MiB会发limit事件，导致恰好上限被误拒；parser读取上限多1字节、业务层仍严格拒绝`>12MiB`，保留inclusive合同。

最终命令：

```powershell
. 'D:\yamlresume\.tmp\resume-delivery-20261114\env.ps1'
pnpm agent build
pnpm agent-api test src/student-materials.test.ts src/student-materials-http.test.ts --maxWorkers=1
pnpm agent-api exec tsc --noEmit --incremental --tsBuildInfoFile D:\yamlresume\.tmp\resume-delivery-20261114\cache\materials-api.tsbuildinfo
```

结果：2文件20/20通过（HTTP13、提取7）；API TypeScript通过；修改文件scoped Biome通过。证据在`.tmp/resume-delivery-20261114/logs/materials-final-green.log`、`materials-api-tsc.log`与同目录RED/GREEN日志。真实格式覆盖数字PDF fixture和实际DOCX生成后重新提取；空白PDF不冒充OCR，PNG只验证二进制接入及视觉待核对元数据；提取适配器覆盖前置取消。HTTP覆盖首次空稿上传、中文文件名、用户隔离/未登录、外部Origin、共享额度、重复未知字段、数量/每文件/上下文限制、混合成功失败，以及不自动保存。没有调用真实模型；真实浏览器/视觉识别质量由主代理独立验收。

后续与RA-036持久任务集成：材料内容摘要ID和按ID合并修复了“模型失败后重传同一30k文件累计成60k而超限”的问题，同批重复文件不再双计，图片重传替换marker且不把字节存入任务。同文件、同名不同内容、图片重传均有HTTP/生命周期回归。GET任务可恢复历史和待审响应，下一轮文字追问自动携带已提取文本；材料元数据可含最多12活跃来源与本轮12条失败说明，最多24条展示信息，源数量上限仍12。完整任务测试见[RA-036](career-agent-task-state.zh-CN.md)。
