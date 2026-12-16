# 多材料事实冲突检测与合并：RA-033

> 2026-11-11。RP-001 的下一道明确门禁：多份/混合候选材料之间的事实冲突检测、用户确认与合并契约。
> 本切片先交付**结构化材料（YAML/JSON）的确定性合并**；混合批次中，模型会对每份附件单独
> 抽取一份 profile，再与归一化结果按同一冲突规则比对，因此 PDF/DOCX/自由文本/图片之间的矛盾
> 也会变成可确认的问题。单份文件**内部**的自相矛盾由模型在同一次响应里显式报告，
> 再转成同样的可确认问题。

> **2026-11-12 实施状态：**结构化材料的冲突检测、补齐与合并，混合材料逐文件抽取后的跨文件
> 矛盾检测，同一次响应中报告的单文件内部矛盾，冲突交互的稳定 id，以及用户裁决在重新 ingest
> 时的复用均已实现开发级并在本机启用（`Implemented for development / Enabled locally / Partial`）。
> 证据见下方「实施与验证」；真实学生材料、真实浏览器完整人机流程仍未验收，
> 单文件内部矛盾仍依赖模型主动报告，因此不写成 Operational。

## 用户结果

候选人同时提供已保存的 YAML 简历和一份或多份 YAML/JSON 导出文件，或上传 PDF/DOCX/自由文本/图片时，系统不挑一份材料悄悄覆盖另一份：

- 姓名、邮箱、电话、主页、职位、起止时间、学位、专业、成绩、等级等**事实字段**不一致时，
  运行在生成定制稿之前暂停，逐项请用户选择以哪份材料为准，或填写正确值；
- 只在一份材料出现的字段直接从其他材料补齐，缺席不算冲突；
- 完全相同的条目合并为一条；无法安全配对的条目保留为独立条目并提示，不丢弃；
- 用户确认的值写回同一个 `content.*` 字段，随后继续运行；
- 重新上传/重新 ingest 材料时，已确认且取值集未变的冲突不再重复提问；新材料引入新取值时才会重新确认；
- 模型归一化路径提出的问题同样带内容派生的稳定 id，重复 ingest 时若问题相同，已答内容不再追问；
  针对某条经历的提问按条目身份派生 id，材料重读后条目换了位置也不会重问或写错条目；
  冲突问题同样如此：条目冲突的 id 不含下标，条目重排后仍复用同一裁决；
- 没有冲突时不打断；混合材料正常路径只复用同一次归一化调用，仅当某份文件没拿到逐文件抽取时
  才补一次定向调用（失败也不阻断，只保留“未比较”警告）。

## 研究与决定

- **现状（源码）**：`normalizeCandidateInput` 对 canonical + 附件只发一次结构化模型调用，
  由模型隐式合并；没有冲突记录，也没有离线测试能证明事实不会被静默改写。
  `RESUME_SECTION_IDENTITIES` 已有各小节的标识键与事实键，但没有跨材料比较。
- **决定：结构化材料走确定性合并。** 纯函数、离线可测，不产生模型费用；
  同一输入得到同一结果与同一冲突 id。
- **决定：不静默选择。** 默认值按材料优先级（canonical > 附件顺序）留在合并结果里，
  但任何事实冲突都生成 `blocking` 交互，运行在定制前暂停；用户确认后默认值才生效。
- **决定：缺席不是冲突。** 字段只在一方存在时直接补齐，不提问。
- **决定：散文不设冲突。** `summary`/`description` 允许各材料写法不同，保留优先级材料的值，
  缺失时补齐；定制稿的摘要本来就会变化。事实字段才需要确认。
- **决定：不猜配对。** 同一材料内匹配键重复（例如同一公司两段任职）时，
  该键不跨材料配对，条目按出现顺序保留并提示，避免把 A 的日期配到 B 的职位上。
- **决定：冲突 id 由字段路径派生**（`conflict:<path>`），同一材料集稳定，便于测试、重放与排查；
  不使用随机数或时间。命中条目标识时改用 `conflict:e:content.<section>.<rest>`：路径里的条目下标
  被去掉，标识键经签名参与问题 id（见下一条），因此条目重排后同一冲突仍得到同一个 id。
  只有拿不到标识的冲突（如 `content.basics.phone`）才保留原始路径，它本来就没有下标。
- **决定：交互 id 带取值签名。** `FollowUpQuestion` 新增可选 `id`；确定性冲突问题使用
  `conflict:<path>:<sha256(entry identity + 排序后的规范化取值) 前 12 位>`（条目冲突的 path 为
  `e:content.<section>.<rest>`）。取值集合不变则 id 不变，
  新材料引入新取值则 id 改变——旧裁决因此不会被误用到新的分歧上。条目冲突还会把配对键
  （如公司名）纳入签名，避免条目位置变化后旧裁决落到另一条同名取值冲突上。
- **决定：模型问题也有稳定 id。** 模型提供的 id 一律剥离（非法 id 由 schema 丢弃，
  不让整次归一化失败），改由 `modelQuestionId` 从 `field` + 规范化后的 prompt + control 类型
  + 选项值集合派生 `question:<sha256 前 12 位>`。同一材料集重复 ingest 时，模型通常重复同一个问题，
  稳定 id 因此能匹配此前的裁决；改写措辞、改变控件或选项集会产生新 id 并重新提问。
- **决定：条目问题按身份而不是下标派生 id。** 形如 `content.work.0.startDate` 的路径先经
  `canonicalQuestionField` 改写成 `content.work[acme].startDate`（小写、折叠空白的标识键组合），
  再据此派生 `question:e:<sha256 前 12 位>`。材料重新 ingest 后条目换了位置，id 不变，
  已答内容会写到条目当前的下标上，裁决台账里的 `field` 也随之更新。
  作用域优先用未被提问的标识键；标识键重复时改用完整键集或其他单个键；
  唯一标识键正好是被提问字段时，退而使用条目其余事实的内容指纹。
  无法安全定位的索引路径（小节未知、条目缺失、没有可用标识值、所有候选作用域都重复）
  不生成条目级 id，仍退回普通 `question:` id，不参与裁决复用——宁可重问，不写到另一条记录上。
  两种模型 id 只有在写回的仍是同一事实时才生效（路径下标之外必须一致）。
  重复或格式非法的生产者 id 仍回退为位置式 `candidate-normalization:N`，
  仅用于展示，不参与裁决复用。
- **决定：逐文件抽取再比对。** 混合材料（含 PDF/DOCX/自由文本/图片）仍由一次归一化调用处理，
  但同一次调用的响应新增 `artifactResumes`：模型被要求对每个 ARTIFACT id 单独抽取一份
  YAMLResume，明确禁止在文件之间复制或调和事实。调用方把这些独立抽取与归一化结果按同一冲突规则
  确定性合并，因此**跨文件**矛盾（包括两份 PDF、Word、图片之间）会变成 stable-id blocking 问题。
  文件缺少抽取或抽取无法通过 `ResumeSchema` 时，以 `Some uploaded files could not be extracted
  on their own (...)` 警告如实说明“该文件未参与比较”，不当作一致性证据。
- **决定：缺失抽取补一次定向调用。** 一旦归一化响应漏掉了某个非结构化文件的抽取（缺失、
  重复后无有效条目，或解析不通过），而这次运行至少有 2 份上传材料，caller 会用仅包含这些文件的
  文本/图片再发起**一次** `CandidateArtifactExtraction` 结构化调用，只要求 `artifactResumes` 与
  `artifactConflicts`，并把结果补进比较。该调用是尽力而为：失败（超时、校验失败）被吞掉，
  该文件仍按“未比较”处理并保留警告；`signal` 已中止时照常抛出。telemetry 会把两次调用的
  `modelCalls`、耗时与 token 相加，因此 trace 不会少算模型开销。只有一份上传文件时不补调：
  归一化结果本身就是该文件，补一次没有比较对象。
- **决定：裁决持久化在 checkpoint。** 用户回答冲突问题时，运行把
  `{ id, field, value }` 写入 `ResumeTailoringCheckpoint.materialDecisions`；
  `reingestCandidate` 重新合并后由 `applyMaterialDecisions` 复用同一 id 的裁决，
  不再重复提问。id 不匹配（材料取值集变化、问题改写）或写回后不再满足 `ResumeSchema` 的裁决会被丢弃，
  并分别保持原问题 / 给出“不再有效”警告后重新提问。
- **决定：复用既有交互协议。** 冲突表达为 `FollowUpQuestion` → `InteractionRequest` →
  `applyInteractionAnswer`，`single_choice` 2–5 个选项 + `allowCustom`；
  不新增 HTTP 接口、不新增存储、不新增账户模型。
- **决定：超选项上限不丢事实。** 不同取值超过 5 个时，选项按优先级列前 5 个，
  `reason` 说明总数并允许自定义填写；不把未列出的值伪造成选项。
- **决定：无法表达的取值不生成问题。** 单值超过 500 字符时无法作为 `single_choice` 的合法选项，
  该值不进入选项列表；可表达的值不足 2 个时不生成问题。按当前 `ResumeSchema` 的字段长度上限，
  正常材料不会触发这条保护；它保护的是直接调用 `MaterialConflict` / 传入未经 schema 校验的
  `Resume` 的调用方，并有独立用例覆盖。
- **决定：单文件内部矛盾由模型显式报告。** 逐文件抽取返回的是模型对**那一份文件**调和后的视图，
  一份 PDF 里的两个电话已经在它内部收敛成一个，跨文件比对看不出任何异常。因此同一次归一化响应
  新增 `artifactConflicts: [{ artifactId, field, values }]`，要求模型报告“同一份文件里同一事实出现过
  不同取值”的情况；`intraFileConflictQuestions` 校验其 artifact、`content.*` 路径长度与格式，
  确认该字段在归一化 profile 中确实是非空字符串，且报告的值规范化后至少有两个不同，
  然后复用 `materialConflictQuestions` 的同一套交互形态生成 `conflict:<field>:<signature>`
  （条目字段为 `conflict:e:content.<section>.<rest>:<signature>`）
  blocking 问题；归一化 profile 中已存的值会额外作为选项保留（来源标注 `normalized profile`），
  让用户可以直接选择保持现状。与跨文件问题落到同一字段时以跨文件问题为准，模型问题同字段则让位；
  报告无法验证时计入一条 `Some contradictions reported inside a single uploaded file could not be
  verified against the normalized profile...` 警告，不静默丢弃。
  这是**模型报告的**覆盖：模型不报告时系统仍然看不见文件内部矛盾，诚实记为缺口。
- **范围之外（明示缺口）**：单份文件**内部**的自相矛盾只能靠模型在 `artifactConflicts` 中报告，
  系统无法独立复核文件原文——所以模型漏报时仍然不可见；报告的值还必须能对应到归一化 profile
  中已有的字符串字段，否则只计警告。混合路径的正常情况只有一次归一化调用，缺失抽取时最多再补
  一次定向调用；两次都没拿到抽取的文件仍只给警告，不升级为失败。

## 契约与状态

```ts
mergeCandidateMaterials(materials: CandidateMaterial[]): MaterialMergeResult

interface CandidateMaterial {
  id: string // 'canonical' 或 artifact id
  label: string // 可展示来源名（文件名）
  resume: Resume
}

interface MaterialMergeResult {
  resume: Resume
  conflicts: MaterialConflict[]
  warnings: string[]
  sourceIds: string[]
}

interface MaterialDecision {
  id: string // 稳定问题 id：conflict:<path>:<signature>、question:<signature>
             //   或按条目身份派生的 question:e:<signature> / conflict:e:<path>:<signature>
  field: string // 冗余保存字段路径，防止 id 被误配
  value: string // 用户确认的值
}
```

模型归一化响应新增逐文件抽取：

```ts
interface CandidateNormalizationResponse {
  resume: Resume // 模型调和后的 profile，仍是最终结果
  artifactResumes: Array<{
    artifactId: string // ARTIFACT id（或文件名，调用方按文件名映射）
    resume: Resume // 只根据该文件抽取，禁止跨文件复制
  }>
  artifactConflicts: Array<{
    artifactId: string // 报告该矛盾的文件
    field: string // 必须已在归一化 profile 中存在（content.*）
    values: string[] // 该文件对同一事实给出的不同取值（2–5 个）
  }>
  sourceArtifactIds: string[]
  questions: FollowUpQuestion[]
  warnings: string[]
}
```

- **匹配键**：`work.name`、`education.institution`、`projects.name`、
  `volunteer.organization`、`skills.name`、`languages.language`、`profiles.network`、
  `certificates.name`、`awards.title`、`publications.name`、`references.name`、
  `interests.name`。比较前做 trim、空白折叠、大小写规范化。
- **冲突判定**：配对条目内，两边都存在且规范化后不同的标量字段；
  排除 `computed` 与 `summary`/`description`。`basics` 逐字段比较。
- **字段路径**：`content.<section>.<index>.<field>`，`basics` 为
  `content.basics.<field>`；路径直接交给 `applyInteractionAnswer`
  （它要求路径在合并结果中存在且写回后通过 `ResumeSchema`）。
- **数组字段**（`keywords`、`courses`）：按优先级取并集去重；不整体覆盖。
- **显式 `null` 日期**（`startDate`/`endDate`/`date`/`releaseDate`）表示“开放/Present”，
  不能被另一材料的日期静默替换；保留已存值并给出警告，因为交互协议没有 `null` 选项。
- **合并顺序**：优先级材料的条目保持原索引；后续材料的新条目追加；
  配对条目留在优先级材料的位置，冲突路径因此稳定。
- **冲突身份**：条目冲突记录规范化配对键（`identity`，如 `acme`）并纳入问题 id 签名；
  即使条目位置变化后出现相同的取值组合，旧裁决也不会落到另一条目上。
- **输出校验**：合并结果再走 `parseCandidateResume`；无效时以
  `candidate_normalization` 失败关闭，不静默丢弃条目。
- **接入点**：`normalizeCandidateInput` 在**所有候选附件都可解析为 YAML/JSON 简历**
  且材料数 ≥ 2 时走完整确定性合并；只要有一个附件需要文本提取，就保持原模型归一化路径，
  但同一次调用的 `artifactResumes` 会提供逐文件抽取，与归一化结果按同一冲突规则比对，
  只生成问题、不替换归一化结果（混合批次、PDF/DOCX/自由文本/图片之间的矛盾因此同样会被确认）。
  `sourceArtifactIds` 返回全部附件 id。
- **逐文件抽取的覆盖面**：模型为每个 ARTIFACT id 返回一份独立 profile 时，该文件参与跨文件比较；
  缺失、重复或无法通过 `ResumeSchema` 的抽取会被跳过并合并到一条
  “Some uploaded files could not be extracted on their own (...)”警告里。
  文件内部的矛盾不来自比较，而来自模型在同一响应里对 `artifactConflicts` 的报告；
  报告字段必须在归一化 profile 中存在且为非空字符串，否则只计警告。
- **裁决复用**：`reingestCandidate` 会按新的完整材料集重新合并，再调用
  `applyMaterialDecisions(merged, checkpoint.materialDecisions ?? [])`。
  裁决按 `id` + `field` 匹配当前问题：命中则写回并从 `questions` 中移除该问题；
  id 不匹配说明材料取值集或问题本身已变化，裁决被丢弃、问题照常提问；
  写回后被 `ResumeSchema` 拒绝（例如材料变化使该字段不再合法）时，
  追加 `A previously confirmed value for <field> is no longer valid ...` 警告并照常提问。
  返回的 `decisions` 只包含仍然有效的项，避免台账无限增长。

## 证据台账

| ID / 生命周期 | 用户结果 | 状态 / 覆盖 / 历史 | 验收与缺口 |
| --- | --- | --- | --- |
| RA-033A / 冲突检测 | 多份材料矛盾时先确认再生成 | Implemented for development / Enabled locally / Partial | `conflicts.test.ts`：basics 与条目事实冲突、路径可直接写回、条目冲突 id 为不含下标的 `conflict:e:content.work.position`、条目重排后同一冲突得到同一 id、无标识的标量冲突保留 `conflict:content.basics.phone`、缺席不提问、散文不设冲突、关键字数组并集、超过 5 个取值仍可自定义、开放结束日期不被另一材料的有日期值替换；重复键不配对并提示；`materialConflictQuestionId` 在相同取值集上稳定、出现新取值后改变、不同条目即使取值相同也不共用 id |
| RA-033B / 合并与补齐 | 相同条目合并，缺失字段补齐，不丢条目 | Implemented for development / Enabled locally / Partial | `conflicts.test.ts`：按 name/institution 配对、只在一方出现的字段补齐、新条目按材料顺序追加、重复键三条全部保留、确定性输出且不改输入、结果再次通过 `ResumeSchema` |
| RA-033C / 交互接入 | 用户选择后写回同一字段并继续 | Implemented for development / Enabled locally / Partial | `interaction.test.ts`：唯一定义 id 保留，重复/非法 id 回退位置式；`candidate.test.ts`：模型提供的 id 被 content-derived id 替换、非法 id 不使整次归一化失败、混合批次的 YAML 与归一化结果不一致时生成 stable-id blocking 问题；`run.test.ts` 端到端：两份 YAML 冲突时 `needs_input`、交互 id 匹配 `^conflict:content\.basics\.phone:[0-9a-f]{12}$`、模型调用 0 次、回答后进入 `analyzing_jd` 且 checkpoint 记录 `materialDecisions` |
| RA-033D / 裁决复用 | 重新 ingest 时不重复追问已确认的冲突 | Implemented for development / Enabled locally / Partial | `material-decisions.test.ts`：命中裁决写回并移除问题、id 不匹配保留问题、写回非法时警告并重新提问、无裁决时返回原对象、模型问题相同则复用、模型改写问题则不复用、条目换下标后 `conflict:e:` 裁决写到新下标并更新台账字段；`agent.test.ts`：新 ingest 复用已确认值且问题为空；新取值出现后旧裁决丢弃并生成新 id 的问题 |
| RA-033E / 混合材料逐文件比对 | PDF/Word/文本/图片之间的矛盾也先确认再生成 | Implemented for development / Enabled locally / Partial | `candidate.test.ts`：两份文本附件的独立抽取不一致时生成 `conflict:` stable-id blocking 问题；缺少逐文件抽取时给出“未比较”警告；抽取无效时同样警告；缺失抽取时发起一次只含缺失文件的 `CandidateArtifactExtraction` 调用并把结果补进比较、telemetry 计两次模型调用；补调失败（provider 抛错）时保留“未比较”警告且不使归一化失败；`run.test.ts` 端到端：两份文本附件冲突使运行 `needs_input`，模型只调用 1 次，回答后进入 `analyzing_jd`；重复运行同一材料集得到相同问题 id；`server.test.ts`：multipart 上传两份文本材料经 HTTP 触发冲突、回答后 `202` 进入 `analyzing_jd` |
| RA-033F / 模型问题稳定 id | 模型重复提问时复用已答内容，条目换位置也不重问 | Implemented for development / Enabled locally / Partial | `question-ids.test.ts`：同问题同 id、空白规范化、改写/改字段/改控件或选项则 id 改变、选项顺序不影响 id、冲突与模型 id 识别、索引路径的普通 id 不复用；`canonicalQuestionField` 把条目路径改写为身份路径，缺失条目时拒绝，首个标识键重复时退回完整键集，提问标识键时改由其他键定位，标识键缺失时用其余标识键，键都不可用时改用其余事实的内容指纹，指纹重复或无其余事实时拒绝；条目级 id 与下标无关、不同条目不同 id；`candidate.test.ts`：模型对 `content.work.0.startDate` 的提问得到 `question:e:` id；`material-decisions.test.ts`：条目换下标后裁决写到新下标并更新台账字段，同一 id 不得写到另一事实；`run.test.ts` 端到端：文件回答触发重新 ingest 后条目换位置，同一问题被裁决复写、运行继续且 `materialDecisions` 指向新下标 |
| RA-033G / 选项上限保护 | 无法作为选项的长取值不生成不可回答问题 | Implemented for development / Enabled locally / Partial | `conflicts.test.ts`：手工构造 501 字符取值的冲突不生成问题；三个取值中一个超长时只列出可表达的 2 个。按当前 `ResumeSchema` 正常材料不会触发，该分支只保护直接调用方 |
| RA-033H / 单文件内部矛盾 | 一份文件里同一事实出现两个值时也先确认再生成 | Implemented for development / Enabled locally / Partial | `intra-file-conflicts.test.ts`：一次报告生成 `conflict:content.basics.phone:<12hex>` blocking 单选项问题且 `reason` 含文件名；文件名映射到 artifact；已存值保留为选项；多文件报告同一字段时合并；profile 缺失该字段/报告不足两个不同值/取值超长时给出警告或降级；条目冲突 id 不带下标且按身份区分；冲突字段就是标识键时改用其他事实定位，条目重排后 id 不变。`candidate.test.ts`：模型在同一归一化响应里报告 `artifactConflicts` 后，该事实成为 blocking 问题并给出汇总警告。仍依赖模型主动报告 |

## 实施与验证

本机命令与结果（2026-11-12）：

```bash
pnpm --filter @yamlresume/resume-agent test
# 40 files, 544 passed | 1 skipped（新增 question-ids.test.ts、intra-file-conflicts.test.ts；
#   conflicts/candidate/material-decisions/run 增加逐文件抽取、单文件内部矛盾、
#   缺失抽取的定向补调、稳定模型 id、条目级 id、无下标冲突 id 与选项上限保护的用例）
pnpm --filter @yamlresume/resume-agent-api test
# 16 files, 266 passed | 2 skipped（新增 multipart 双材料冲突用例）
pnpm --filter @yamlresume/resume-agent exec tsc --noEmit
pnpm --filter @yamlresume/resume-agent-api exec tsc --noEmit
pnpm --filter @yamlresume/resume-agent build
# 以上均通过；touched 文件 biome check 无告警
```

> 注意：`resume-agent-api` 的测试通过 workspace 依赖读取 `resume-agent` 的 `dist/`，
> 改动 `resume-agent` 后需先 `build` 再跑 API 测试，否则测到的是旧构建。

实现位置：

- `packages/resume-agent/src/input/conflicts.ts`：`mergeCandidateMaterials` /
  `materialConflictQuestions` / `materialConflictQuestionId`，纯函数，无模型、无 I/O；
  选项上限过滤在 `materialConflictQuestions` 里执行。
- `packages/resume-agent/src/input/question-ids.ts`：`modelQuestionId` /
  `canonicalQuestionField` / `canonicalEntryScope` / `isEntryScopedQuestionId` /
  `isEntryScopedAnswerId` / `isStableQuestionId` / `isReusableAnswerId`，模型问题的稳定 id、
  条目作用域（含内容指纹兜底）与复用范围。
- `packages/resume-agent/src/input/candidate.ts`：当所有附件都能解析为 YAML/JSON 且材料 ≥ 2
  时改走确定性合并；否则保持原模型归一化，并用同一次响应的 `artifactResumes`
  与归一化结果做逐文件比对，把 `artifactConflicts` 转成单文件内部矛盾问题。
- `packages/resume-agent/src/input/intra-file-conflicts.ts`：`intraFileConflictQuestions`，
  校验模型报告的 `artifactConflicts` 并复用冲突交互形态；纯函数，无模型、无 I/O。
- `packages/resume-agent/src/workflow/material-decisions.ts`：`applyMaterialDecisions`，
  在重新合并后复用 checkpoint 中的裁决；条目级 id 允许条目换下标但不得写到另一事实。
- `packages/resume-agent/src/workflow/run.ts`：回答可复用 id 的交互时记录裁决；
  位置式 id 和普通（下标）模型问题不进入裁决台账。
- `packages/resume-agent/src/index.ts`：导出 `MaterialDecision` 与新函数。

仍未关闭的缺口：

- **单份文件内部的自相矛盾依赖模型报告。** 系统无法独立复核文件原文来发现同一事实的重复写法；
  只有模型在 `artifactConflicts` 中报告时才会生成问题。模型漏报、报告字段不在归一化 profile 中、
  或报告的值不足两个不同取值时，文件内部矛盾仍然不可见（后者会计入警告）。
  跨文件矛盾（包括 PDF/DOCX/自由文本/图片之间）不依赖这条路径。
- **逐文件抽取依赖模型配合。** 模型没有返回某个 ARTIFACT 的独立 profile、返回重复条目、
  或返回无法通过 `ResumeSchema` 的 profile 时，若这次运行有 ≥2 份材料，系统会补一次只含这些文件的
  定向调用；补调仍失败或仍缺条目时，该文件只产生“未比较”警告，不参与矛盾检测。
  只有 1 份上传材料时不补调。这是诚实的部分覆盖，不声称“混合材料冲突全部解决”。
- **无法用选项表达的取值。** 显式 `null` 日期（开放结束）没有字符串答案，保留已存值并给出警告，
  不生成不可回答的问题。单值超过 500 字符时该值不进入选项列表；按当前
  `ResumeSchema`（普通字段 ≤256，散文不计冲突）正常材料不会触发，但该分支已有手工构造的用例覆盖。
  非字符串标量（当前 schema 中未出现）不做冲突判定。
- **模型问题的裁决覆盖不完整。** `content.basics.*` / `content.location.*` 的模型问题可直接复用；
  条目问题需要某个作用域能在归一化 profile 中唯一定位该条目，才生成 `question:e:` 并复用。
  `canonicalQuestionField` 依次尝试“未被提问的第一个标识键”“完整标识键集”“其余单个标识键”，
  因此同一公司两段任职（`name` 重复）会退回 `name · position`，询问公司名的问题也可以由职位来定位，
  标识键缺失时也能由其余标识键定位。
  若标识键都不可用（唯一标识键正是被提问的字段、标识键缺失且无其他键、所有候选组合重复），
  则改用条目其余事实的内容指纹（排序后的 `field=value` 组合）：只要这些事实不变，回答标识键本身
  不会改变 id。条目没有任何其他事实、或指纹被两个条目共享时，id 仍是位置式，重复追问可能发生。
  另：复用取决于作用域取值本身；作用域里的公司名/职位一旦被改，签名随之改变，旧裁决不会命中。
- **裁决有效期依赖取值/问题签名。** 同一冲突若材料取值集不变，裁决会被反复复用——即使某份材料
  后来事实上被替换但取值恰好相同，系统无法区分。当前没有“裁决来源材料”元数据。
  条目冲突的 id 不再内嵌下标（`conflict:e:`），条目重排不会产生新 id。单文件内部冲突的作用域与
  模型问题同源（`canonicalEntryScope`）：先按标识键，唯一标识键被提问时改用其余事实指纹，因此回答
  公司名这类标识键本身也不必然使旧裁决失效。跨材料合并的冲突按配对键定位；配对键只是大小写/空白
  不同时会被配成一条并报告为该字段的冲突，但作用域取的是规范化后的键，回答后签名不变；
  若作用域依赖的其它事实变了（例如同时改了职位），签名随之改变，旧裁决不会命中——这是有意的保守
  行为。拿不到作用域的冲突（目前只有 `content.basics.*` / `content.location.*`）本来就没有下标，
  不受影响。
  同一小节里如果出现两个同作用域的条目且冲突取值完全相同，两个问题会得到
  同一个 id；交互层按既有规则把重复 id 降级为位置式 `candidate-normalization:N`，这类冲突因此
  不进入裁决台账，宁可重问也不把答案写到另一条记录上。
- **真实学生材料与真实浏览器完整人机流程未验收。** 自动化覆盖了运行服务、HTTP multipart
  与前端交互卡/工作台组件，但没有用真实学生材料跑完整流程，也没有在真实浏览器里完成
  “发起 → 冲突提问 → 回答 → 生成”的端到端人机验收；自动化断言不能替代真实模型质量与真人评审。

