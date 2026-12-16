# RA-034：专业、多风格简历的实际交付

日期：2026-11-14。状态：Implemented / Enabled locally。下述简历交付主链路已完成本轮本机虚构材料端到端验收；真人广泛质量、跨机器与公开运营不因此视为通过。

**用户要求的竞品/开源与整体Agent研究已回补：**见[RA-036 文档Agent设计](career-agent-document-agent-design.zh-CN.md)，包含固定上游提交/许可/核心源码、采用与拒绝决定、统一任务和持久化边界。前期对完整竞品流程研究不足，保留历史记录，不把刚加的材料/采访/成稿函数直接称为完整Agent。

## 用户结果与范围

本轮用户明确指出：项目做了很久，却无法稳定做出一份可交付的简历。唯一首要目标是根据用户真实经历，生成书写专业、风格多样且美观的简历，能够预览、审阅修改、保存并下载真实PDF。其他职业功能暂不扩张。

“真正的Agent”在这个范围里意味着能处理材料不足、选择收集或整理任务、生成候选、检查事实与结构、必要时有限修复、请求确认、保存与交付；不是把所有同行使用过的框架都装进仓库。既有工具循环、结构化输出、来源校验、HITL、持久化与幂等继续复用。LangGraph等框架、向量库、多Agent角色只有在真实问题需要时才引入，不以依赖数量作完成指标。

## 当前问题与取舍

- 学生主线已有对话采访，但它主要从最近用户消息提取事实；用户让它整理已确认草稿时，草稿无法成为有效引用源，缺少明确的专业成稿动作。
- 只有三个学生模板，且前端与后端多处硬编码。现有预览实际上就是PDF，不需要再增加HTML预览运行时；应扩充可信样式、真实布局差异和风格选择后的自动预览。
- 模板卡以相同灰线模拟，不能说明实际布局；切主导航会卸载采访会话；风格选择后还需另找更新预览按钮。
- 既有源码和历史测试不代表用户当前流程可用。保留旧历史边界，重新做完整实际流程和最终文件视觉检查。

采纳：YAMLResume/Moderncv/Deedy的MIT渲染能力、既有Nova/Base UI与真实PDF预览、现有候选确认/撤销与修订CAS。

不采纳：静默替换用户事实、虚构量化成果、把换色当全部模板差异、引入第二套UI/打印引擎、为技术清单重写整个项目。

专项研究、契约、源许可与RED/GREEN记录由本轮样式及内容能力文档补充。

## 功能证据台账（实施前）

| ID / 生命周期 | 用户结果 | 交付 / 覆盖 / 历史 | 当前证据与决定 | 失败场景与验收 |
| --- | --- | --- | --- | --- |
| RA-034-COMPOSE / 已有草稿→专业候选 | 不重新输入全部事实也可专业整理 | Planned / partial / inherited-unassessed | student/interview已实现采访；增加显式compose intent与草稿来源 | 空材料先追问、模型不可用明确失败、假引用/新数字拒绝、最多一次修复、取消不采纳；真实合成材料模型小样本 |
| RA-034-REVIEW / 候选→确认→撤销→保存 | AI建议不静默覆盖真实经历 | Implemented / partial / reopened-by-change | 沿已有candidates与指纹保护 | 跨条目引用、已编辑过时、采纳/撤销、重试；浏览器亲手完成 |
| RA-034-STYLES / 风格→PDF | 至少七种有实际差异的专业简历 | Planned / partial / inherited-unassessed | 保留三旧ID，新增四样式；复用真实LaTeX | 中文字体、单/双栏、多页、长URL、缺可选字段、完整内容与文本可提取；实际编译并逐份查看 |
| RA-034-GALLERY / 选择→自动预览 | 能预见风格，切换后预览与下载一致 | Planned / gap / inherited-unassessed | 现同类灰线卡+手动更新；改真实布局卡/适用场景/自动保存预览 | 快切风格/迟到PDF、保存失败、恢复旧文档、窄屏、亮暗主题、下载绑定修订 |
| RA-034-CONVERSATION / 主导航切换→返回 | 不丢问题、输入和待审候选 | Planned / gap / inherited-unassessed | 当前组件内存会卸载；优先scope隔离的内存会话 | 跨scope不泄露、删除清除、草稿变化候选过时、输入保留、取消/失败可重试 |
| RA-034-RUNTIME / 启动→真实交付 | 可重复启动并走完制作与下载 | Implemented / partial / reopened-by-change | 当前pnpm local-app、D盘Tectonic；本轮使用隔离合成库与端口 | 不碰真实库/密钥输出、不以offline冒充AI、服务异常明确、真实浏览器下载/文件验证 |
| RA-034-MATERIALS / 自由材料→解析→补问→确认 | 用户先上传手头材料，Agent建议补充职责/时间/成果依据，无需先填表 | Planned / partial / reopened-by-change | 用户本轮补充自由上传要求；复用extractArtifacts，新增multipart入口与单次采访事实源 | 多文件、坏格式/签名、超量、部分失败、扫描PDF提示、视觉引用待核对、矛盾先追问、取消保留队列、无账号串资料；真实浏览器上传与实际模型小样本 |

### 2026-11-14 用户补充：自由上传与建议

材料可以是旧简历、项目文档、截图、纯文本和零散描述。Agent负责提取可用事实，给出需要补充的信息与理由；缺失项允许跳过，候选必须先审阅。材料上传并不表示模型识别必然正确，文件不能提取时必须逐份说明。继续保持同一份简历的内容与风格独立，不以上传文件替用户认证事实。

传输采用独立 `POST /v1/resumes/materials`，表单字段 `requestId`、`draftRevision`、可空 `message`、可选JSON `recentHistory`，重复 `files`。草稿从当前owner的存储读取，不由client指定其他用户。每批最多12文件、每份12MiB、文件总量30MiB、multipart总量32MiB；同一任务累计最多12个唯一材料源、50k字符的提取文字，相同内容重传不重复计数。分批上传不能绕过任务累计上限；超出应精简材料，或先下载当前简历后重新开始，不能静默截断。返回沿采访候选协议并增加逐文件状态，不自动写入草稿。

图片通过当前模型的图像能力处理时明确提示视觉识别需核对；扫描PDF目前没有自动OCR，建议转清晰图片或可选中文本PDF。结构化完整简历可复用确定性事实处理，散乱文档不强迫先通过完整Core ResumeSchema。

## 文件与并行边界

- 渲染：core schema/renderer、resume-agent rendering/styles、student模板契约/转换。
- 成稿：student/interview与内部来源/compose模块及测试。
- UI：student-resume工作区/对话、API客户端与类型、画廊及测试。
- 集成：StylePreset契约、运行诊断、构建/类型/依赖门禁、真实浏览器与PDF成品检查、文档状态。

已有大量未提交改动必须保留，不reset/stash/清理。所有任务产物、临时文件、编译缓存、浏览器截图和下载写在D盘。测试只用合成资料，真实模型请求有界且不发送用户个人材料，不显示凭证。没有推送或部署授权。

## 验收记录

### 实际完整流程

使用独立D盘合成库、当前已配置模型和生产构建，Ego真实页面执行：

1. 空白稿直接上传 `profile-notes.txt` 与 `project-notes.md`，没有先填表，也没有文字输入；Agent真实选择 `collect_facts`，2次模型调用，形成11组带文件来源的候选。
2. 刷新后恢复同task、11候选和2来源；确认写入，再生成专业初稿。模型从已确认项目description补全summary，解除导出缺项。
3. 首版简介复述项目细节，已据实际输出修正默认写作标准。重启API后同一任务恢复，旧建议因正式稿已更新而stale；普通自由消息经planner选择compose，得到120字简介和具体项目要点，候选再次确认后才保存。
4. Agent提出“资料助手”使用情况/交付结果的具体补问，明确没有数据也可以保持现状；未捏造用户、收入或效果提升。
5. 普通对话要求双栏，Agent真实选择 `recommend_style` 并提出白名单建议，正式稿当时仍是campus-clean/revision3；点击应用后才变creative-sidebar。
6. 最终版经真实界面依次选择七种风格、自动保存和排版、实际点击下载。七份均与当时可见预览逐份SHA-256一致；排除template后的内容哈希始终相同。最终技能name-only排版也重新做了七份下载，不沿用修正前文件。
7. 另外一个独立API/合成库实际提交PNG简历截图，2次模型调用读取正确的姓名、邮箱、求职方向，返回视觉待核对候选；不污染主任务。
8. 390px真页面无横向溢出；对话/预览切换保留未发送输入。按实际CSS `prefers-color-scheme` 检查亮/暗渲染，恢复原设置。该项不证明设置持久化或手机真机兼容。

全部模型输入为虚构资料。首轮材料/成稿/精简/风格/视觉分别记录2/1/3/1/2次逻辑模型调用（精简含一次受限修复），不是模型准确率或总体效果统计。更早基线探测另有一次采访，不计入最终主线。来源与启发式事实检查仍需用户审阅。

### 最终文件与视觉

- 本机对照：`D:/yamlresume/.data/resume-delivery-20261114/exports/index.html`。
- 七份PDF各1页，关键事实、中文字体、文字层与页面边界检查通过；逐份查看最终PNG。另两种长条目压力样例各2页，后续项目/奖项与末尾标记保留。
- 预览/下载与内容哈希：`.tmp/resume-delivery-20261114/proof/downloaded-styles.json`。
- 文件检查：同目录 `export-validation.json`；任务恢复/截图/主题证据均位于 `proof/`。
- 合成样张包：`.data/resume-delivery-20261114/career-agent-seven-resume-examples.zip`。不含用户个人材料、原始模型完成或凭证。

### 修复过程与验证

本轮实际发现并修复：已确认草稿不能成为成稿引用源；无评级技能被丢弃或阻断PDF；系统XeLaTeX抢先于项目Tectonic；变量CJK字体造成真实编译失败；候选/材料只在组件内存；同文件重试重复消耗50k/12份预算；HTTP200的Agent失败仍清掉待重试附件；缺口/风格建议被任务错记为completed；当前用户纠正仍被旧文件值反复拦截；空技能详情的冒号和竖排。对应RED→GREEN见专项文档及任务logs。

复现命令（先将TEMP/TMP/TMPDIR/XDG/npm缓存指向D盘，启动器现在也把D盘环境传给构建子进程，并去除运行时模型凭证）：

```powershell
pnpm core test --maxWorkers=1
pnpm agent test --maxWorkers=1
pnpm agent-api test --maxWorkers=1
pnpm agent-web test --maxWorkers=1
pnpm test:local-app
pnpm check:ci
pnpm --filter '@yamlresume/resume-agent-api...' build
pnpm --filter @yamlresume/agent-web build
```

最终具体输出以 `logs/release-*.log` 和 `startup-env-green.log` 为准。全仓类型检查、UI依赖门禁、构建通过。Biome保留2个既有non-null警告；外部addlicense二进制缺失，工具检查跳过，另检查项目新增TypeScript的MIT头，不把它称为完整法务审计。三项旧测试期望随skills可选/样式扩展更新；旧job-assistant四项失败仅修测试spy隔离和上下文定位，业务文件SHA未变。

最终四个相关包：Core **752通过**；Agent **609通过/1跳过**；API **334通过/1跳过**；Web **500通过**，合计2195通过、2项既有环境相关跳过。本机启动/关闭/环境与进程测试另17项通过。后续只更新文档和验收元数据，不继续扩功能。

验收结束后通过真实界面的“重新开始”清除**本轮独立库中的虚构林澈稿**，先验证姓名、邮箱与完整内容哈希仍为本次fixture，再删除；刷新后正式稿与任务GET均为null。七份下载样张和证据保留；原3100本地应用数据库没有用于此清除。3120页面已回到空白材料入口，供本人试用。

### 当前覆盖更新

| 能力 | 当前交付 / 覆盖 / 历史 | 证据与剩余边界 |
| --- | --- | --- |
| 成稿、审阅与专业表达 | Enabled locally / partial / backfilled | 真实模型与浏览器接受已过；只合成小样本，不保证所有语义事实和文案质量。 |
| 七风格与实际PDF | Enabled locally / covered on tested Windows / backfilled | 最终7份实际下载、哈希、文字/字体/边界与看图；长稿两页；其他机器字体/阅读器另验。 |
| 自由材料与具体补问 | Enabled locally / partial / backfilled | 两文本源与PNG真实模型，PDF/DOCX真实提取测试；扫描PDF自动OCR未实现。 |
| 统一规划与任务恢复 | Enabled locally / partial / backfilled | 动态工具、review停机、刷新/API重开、owner/CAS/加密/删除fence；完整后台多worker接管未实现。 |

本地任务表含提取文本和会话，沿本地明文SQLite边界；账号模式AES-GCM加密。图片原字节不持久化，需要再次识别/对照时重传。跨任意未来轮次永久复用已接受材料裁决、真实用户多样材料、公开目标主机、邮件和运营验收仍未完成。未推送、部署或向他人投递。
