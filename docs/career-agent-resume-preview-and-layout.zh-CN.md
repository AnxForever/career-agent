# 简历阅读与版式生成：调研及改进

日期：2026-11-14。用户再次指出预览难读，并要求核实模板来源、调研 AI 如何生成美观简历。本记录补回历史研究缺口，不以先前构建或截图通过替代用户视觉认可。

## 用户结果与当前证据

用户应能放大阅读自己的真实 PDF、检查分页，再回到对话修改内容；用户也应知道模板的实际来源，而不是把七个风格名称误认成七套独立设计。当前 `workspace.tsx` 在 40% 的 DeerFlow 文件面板内嵌入 PDF iframe，同时用 `toolbar=0` 隐藏原生阅读工具，未提供替代缩放、适宽、页码和全屏入口。这解释了窄面板里阅读困难的具体原因。

本地 PDF 渲染器有 Jake、ModernCV Banking/Classic/Casual，以及本地扩展的 Deedy；不能把后者说成当前官方 YAMLResume 原生模板。学生工作区七个中文选项映射到这五个渲染器；其中部分只是字体、间距、边距等参数差异。上一轮 `professional` profile 也是本项目增加的排版参数，不是新引入的设计模板。原版 CLI 默认 ModernCV Banking，另有 Calm/VSCode HTML 模板。上游新版本的能力不能直接归到当前 checkout。

## 功能证据台账（实施前）

| ID / 生命周期 | 用户结果 | 交付 / 覆盖 / 历史 | 决定与验收 |
| --- | --- | --- | --- |
| RESUME-READ / 已保存 PDF→阅读→回到对话 | 适宽、缩放、页码、放大阅读；手机也可操作 | Planned / partial / inherited-unassessed | 调研完整开源 PDF 阅读器；保留 DeerFlow 对话布局，不自造另一套仿阅读器。实际浏览器验证中文一页与长稿，检查缩放、宽度变化、明暗主题与移动端。 |
| RESUME-PDF-IDENTITY / 预览→修改→下载 | 下载仍是当前已保存修订的原文件 | Implemented / partial / reopened-by-change | 保留现有 blob/revision/hash/CAS，阅读器不得另行编辑或导出另一份文件；迟到响应、草稿过时、加载失败保留明确提示。 |
| RESUME-TEMPLATE-SOURCE / 选风格→查来源 | 分清模板结构与样式预设 | Implemented / partial / backfilled | 当前映射已在画廊中显示；本次直接解释历史来源，保留原版 PDF 对照。 |
| RESUME-BEAUTIFUL-GENERATION / 材料→内容取舍→排版→审阅 | 文案专业且结构确有差异，不依赖随机设计 | Planned / partial / inherited-unassessed | 对照 Reactive Resume、RenderCV、YAMLResume 官方源码/真实样张。采用事实与文案、版式、输出检查分离；新引擎或新模板接入先编译中文和长稿，不由英文缩略图宣布完成。 |

## 生成方案应采用的分工

### 开源模板接入试点（用户继续授权）

本阶段从调研进入实现：固定 Reactive Resume `e09a4a8a8a78f8499f929733b65ff5bbb613ef31` 的 Bronzor、Leafish、Pikachu 原版模板及其 PDF 渲染依赖，先验证同一份合成中文内容。保留旧七种 ID，新学生模板 ID 为 `rr-bronzor`、`rr-leafish`、`rr-pikachu`。这不是升级整个 YAMLResume 或搬入第二套编辑器。

| 单元 | 生命周期及结果 | 交付 / 当前覆盖 / 历史 | 实施和失败验收 |
| --- | --- | --- | --- |
| RR-SOURCE | 固定源码→许可→可复用模块 | Planned / partial / inherited-unassessed | 使用真实上游模板，保存来源/提交/许可/改动范围；先跑 Node 渲染，若依赖不适配则重新评估，不能自画相似模板充数。 |
| RR-CONTENT | 已确认草稿→上游数据模型 | Planned / partial / inherited-unassessed | 同一事实与旧模板一致，保留中文、链接、日期和要点；不加载照片或抓取用户 URL；纯数据映射须有独立事实保持测试。 |
| RR-RENDER | 已保存修订→有界生成→真实 PDF | Planned / partial / reopened-by-change | 保留 owner/revision/quota/并发槽/原字节 hash；新增引擎不能绕过禁用策略，明确字体和资源，超时/失败可重试且保留上次文件。 |
| RR-CHINESE | 原版版式→中文字体→多页 | Planned / gap / inherited-unassessed | 固定可分发字体；实际检查缺字、长项目名/URL、日期、复制顺序、页数、结尾和留白。先完整看图再发布样张。 |
| RR-DISCOVERY | 查看本人/合成样张→选择→下载 | Planned / partial / reopened-by-change | 沿用 DeerFlow 真实组件和现有选择/保存/预览路径，标明 Reactive Resume 来源；三张首页样张必须是本地实际输出，不能拿官方英文截图替代。 |

实施期间只用独立合成库和 D 盘临时目录 `.data/resume-template-adapter-20261114/`；正常 3120/4120 资料保留，源代码脏工作区不重置。无需为了模板试点调用真实模型。研究结论、离线测试、真实引擎编译、实际浏览器和用户审美认可分开记录。

1. 材料先形成带来源的事实池，Agent 提问补足职责、技术、成果依据；候选经用户确认后才能进入草稿。
2. 明确目标岗位、简历语言、资历与期望页数，再选择展示哪些经历、每段篇幅和章节顺序。缺少数字时不补造指标。
3. AI 输出结构化文案与取舍建议；经过审阅后，由有来源、固定版本的模板和排版引擎负责字号、字族、网格、列宽、颜色、间距和分页。
4. 渲染真实 PDF 后检查页数、文字完整性、边界、链接、末页密度和字体，必要时提出删减或改写建议；不静默缩成小字。
5. 预览与导出同文件，并保留可撤销的内容版本。多款样式比较应使用用户同一份内容，而不是只展示不同人的漂亮样张。

已有事实确认、显式采纳/撤销、结构化草稿、真实 PDF 和修订绑定可继续复用。写作目标、选择性采纳、真实页数/密度报告、按本人内容比较模板仍有缺口，不能因为写入这份方案就视为已实现。

## 阅读器选择与接入边界

### 三款开源模板的本地交付结果

本阶段三款已从 Planned 进入 **Enabled locally / partial / backfilled**：保存后的 `rr-bronzor`、`rr-leafish`、`rr-pikachu` 在原 PDF 接口内分发到独立 Reactive Resume 渲染包，旧七项继续走原路径。通用 Run 的九种样式未扩展。Core 的 `ats-compact` 只作为三个新 ID 的内容校验后备，不能作为实际新模板输出；回归明确验证不调用 LaTeX 后备。

采用固定 Reactive Resume 提交的实际模板和 Forme 0.31.0，不重画类似模板；模板 JSX 保持原版。最初统一参数虽然可生成中文，但 Bronzor 标题列过宽、Pikachu 衬线角色丢失，独立视觉复核明确拒绝将其作为最终首页样张。最终各款几何参数、字级和配色依据官方 PDF 图元、嵌入字体、连续行距及原组件公式反测；它们是**有来源的中文适配**，不是声称找到了官方未公开的配置文件。

Pikachu 使用 Noto Serif SC 标题，其他两款使用 Noto Sans SC。字体均为随包的 OFL 资源，不依赖 Windows 安装字体，也不在生成时下载。上游将 CJK 字重归一为 400/700，因此另以可审阅、可重建的单处字体策略补丁保留实际 600；不把 600 字体伪装成 700。原始 Git 字节清单、补丁、构建依赖锁、结果 hash、字体来源/OFL/校验值均随 `packages/reactive-resume-renderer/provenance` 和 `resources` 保存。新目录完整重建与交付 bundle 一致。

同一份林沐合成资料生成的三份最终 PDF 均为一页；已逐页看图、检查文字/链接与字符边界，字体 OS/2 信息验证了实际 600 字重。长稿三份均三页，54 条合成要点和结尾标记完整，无越界或空白废页。双栏续页的空侧栏和较短末页留白是已记录限制；少数中文短尾行仍可精修，未声称自动排版质量检查或所有输入都美观。

实际 Ego 页面逐款执行了选择、自动保存、真实重排和下载，得到修订 2/3/4；每款可见 Blob、浏览器下载及首页对应 PDF 样张的 SHA-256 相同。切换过程保留未发送文字和待上传 File，模型调用为 0。390px 手机上选择 Pikachu、返回 PDF、亮暗主题均已验收。新发现并修复两处实际操作缺陷：欢迎页滚动区与浮动文件按钮同层时拦截点击；手机文件 Sheet 与模板 Dialog 同时打开时拦截画廊滚动。现在欢迎页层级低于文件按钮，手机选择模板时只保留一个活动弹窗，完成选择返回文件并保留输入。单元覆盖手机单弹窗，实际浏览器验证原生点击与滚动，未用 JS click 绕过。

首页采用三份真正中文输出，顺序为 Pikachu / Leafish / Bronzor。模板卡改为按容器宽度断列，文件面板打开时不再在窄对话区硬排三列。全部十项均标出原版布局、YAMLResume 预设或本地扩展来源，三款源码链接固定提交；没有用官方英文人物图片冒充本地生成。

执行边界由 `ReactivePdfCompiler` 保持：可信固定 worker、stdin JSON 上限 1 MiB、PDF 上限 12 MiB、诊断上限 1 MiB、60 秒超时、退出/签名校验、最小环境及临时目录清理。`disabled`、`isolated` 和公开部署在隔离实现前均拒绝执行，**不回退 native**；512 MiB 参数仅约束 V8 老生代，不能当作总 RSS/WASM 上限。现在新增模板只在本机 native 模式启用，公网隔离运行尚未交付。

最终验证：Agent **647 通过 / 1 既有跳过**；API **346 通过 / 1 既有跳过**；Web **545 通过**（仍有 7 条既有 `act` 提示）；独立 renderer **8 项真实 worker 测试通过**。类型、164 文件前端 Biome、相关源文件 Biome、依赖 gate、API 递归构建与 Next 正式构建通过。启动/打包还修复了新 workspace 链接可能被删除、字体/vendor 可能漏装的问题：25 项脚本通过、5 项既有 Linux 条件跳过；实际公开组装/部署未执行。`3120` 已恢复新正式构建，真实账号、资料和模型配置继续保留。

完整证据位于 `.data/resume-template-adapter-20261114/`，包括产品样张、同内容长稿、可重建来源、接口/执行/映射/视觉/启动审计及浏览器证明。当前完成的是模板与交付基础，不是整个商用 Agent 的完成声明。统一交付检查、自动衔接首稿、分项采纳和命名版本仍待分别实现。

对比了两个仍在维护、能配合当前 React 19 的开源方案。本次选用完整的 EmbedPDF 阅读器，保留它实际发布的工具栏、菜单、选字和移动端界面。外层仍是 DeerFlow 文件面板。

| 方案 | 当前证据与取舍 |
| --- | --- |
| EmbedPDF `@embedpdf/viewer-react@3.2.0` | npm 稳定版发布于 2026-11-11，React peer 为 `>=18`。实际组件包含缩放、适宽、100%、页码、缩略图、搜索、全屏和触摸操作；根据容器宽度适配。SDK 为 Apache-2.0。本次采纳其完整阅读 UI，配置为只读。 |
| React-PDF `react-pdf@11.0.0` | MIT，React 19，依赖 PDF.js `6.3.289`，最低 Node 22.13。官方 Next App Router 样例提供 `Document`/`Page`、容器宽度观察和文本层，并未提供完整阅读工具栏。它适合只需页面画布的产品；本次若采用还需补做一套交互，故不选。 |

官方来源：[EmbedPDF 安装与 Next/SSR](https://www.embedpdf.com/docs/viewer/react/setup)、[实际 React 示例源码](https://github.com/embedpdf/embed-pdf-viewer/blob/d51ef8fdd19da37ac91805d443e561d9168c2da0/examples/viewer-react/src/App.tsx)、[SDK 许可范围](https://github.com/embedpdf/embed-pdf-viewer/blob/d51ef8fdd19da37ac91805d443e561d9168c2da0/LICENSING.md)、[React-PDF 11 发布](https://github.com/wojtekmaj/react-pdf/releases/tag/v11.0.0)、[React-PDF 官方 Next 示例](https://github.com/wojtekmaj/react-pdf/blob/ca2330bcb862dc27aa39849c74657ccf28c4e13f/sample/next-app/app/Sample.tsx)。

`student-resume/pdf-viewer.tsx` 仅包裹实际 `PDFViewer`，初始适宽，将上游 `view:fullscreen` 放在主工具栏，保持上游工具的键盘/响应式行为。`locale: 'zh-CN'`、`readOnly: true`；显式关闭注释和其他编辑域、内部文件打开、下载、打印、标签及附件功能。左右画布留白固定为 12px，底部给上游页码控件留出空间。原页面负责生成、过时状态、重试和下载，不经过阅读器重新导出 PDF，继续使用保存修订对应的同一 Blob URL。阅读器错误通过独立回调传回，不能把后端已经成功生成的 PDF 当作生成失败。取消及旧文件迟到错误不覆盖新文件。

上游单页 PDF 的 `PageNumber()` 主动隐藏数字，未提供显示 `1/1` 的公开开关；没有重写它。适配器新增 `onPageCount`，从实际 `documents.onOpened` 的 `info.pageCount` 回传，供文件标题显示真实页数。预览初次打开会有临时 document id，解析后才可能改成源 URL，因此用 `onDocumentChange` 记录实际活动 id 与当前源，不能直接假设错误事件 id 等于 URL。全屏切换通过原版命令完成：进入后调用 `zoom:100`，避免浏览器还报告原面板宽度时继续显示很小的适宽比例；退出调用 `zoom:fit-width`。手机上的上游窗口全屏也监听相同生命周期；组件卸载时移除监听。

这次新增依赖允许范围限于独立 PDF 工具。完整组件带有自身 Shadow DOM UI 和内部 Preact，不用于产品其他界面；没有新增 MUI、Radix 或其他应用图标库。已核对的固定内部依赖共 47 个 `@embedpdf/*` 包；解包体积合计约 117 MiB，其中包含重复格式、声明与构建资源，不能当作浏览器下载体积。PDF 引擎 WASM 约 6.4 MB；实际路由传输量以本次构建和网络记录为准。外部运行依赖包括 Preact、Zod、Bidi、签名解析及 QuickJS 沙箱；安装后的完整精确解析由 `pnpm-lock.yaml` 固定。组件来源与完整性记录在同目录 `pdf-viewer.provenance.json`，内部依赖图记录于 `.data/resume-generation-research-20261114/research/embedpdf-3.2.0-runtime-closure.json`。

资源使用 npm 包内的本地引擎默认配置：官方的 Next webpack/Turbopack 集成会把 worker 和 WASM 输出为同源构建资源，不引用公共 CDN，不使用 CloudPDF 服务。显式资源模式可将 `@embedpdf/engine/workers/embedpdf-worker.js`、`encoder-worker.js` 和 `@embedpdf/engine-runtime-wasm32/lib/embedpdf.wasm` 复制到自有 `/vendor/embedpdf/`，再配置 `engine: { assetsUrl: '/vendor/embedpdf/', worker: '/vendor/embedpdf/embedpdf-worker.js', encoderWorker: '/vendor/embedpdf/encoder-worker.js' }`；缺失时失败而不向 CDN 回退。本次先采用官方默认模式，实际离线/同源保证必须在浏览器网络记录中确认。[官方完整本地资源清单](https://www.embedpdf.com/docs/viewer/react/self-hosting)、[只读和功能开关](https://www.embedpdf.com/docs/viewer/react/features/turning-off)、[容器响应式与手机交互](https://www.embedpdf.com/docs/viewer/react/customize/small-screens)。

独立适配器的 6 个测试只验证传入同一源、保留上游布局命令、明暗主题、真实页数事件、全屏缩放命令和错误订阅生命周期，明确 mock 了 WASM 阅读器，不把这些测试等同于实际 PDF、中文选字、全屏或手机体验验收。适配器 TypeScript、Biome 和依赖检查已通过，仍需本次真实构建与浏览器检查。

暗色截图核对发现一个浏览器验收限制：Ego 有时在 `transition-colors` 的起点或中间状态捕获、暂停动画时钟，刚切到暗色时工具栏图标仍可能显暗。发布包的真实映射是 `.text-fg { color: var(--epdf-text) }`，公开 token 名仍是 `text`，不应改为 `fg`。本次 DOM 证据中外层、host、shadow root、button 的 `--epdf-text` 都已为亮色，只有 button 的 `color` 仍处于过渡；完成 Shadow DOM 内 30 个有限 CSS 过渡后，button、父元素和 root 的实际颜色均为 `lab(98.26 0 0)`，`browser/dark-settled.png` 显示图标亮白。保留外层 `--resume-pdf-*` 变量桥接；没有新增颜色覆盖、重命名 token，或在产品中禁用过渡。后续明暗截图应等待计算颜色收敛后再判定，必要时仅在验收脚本中完成有限过渡，并记录这一操作。相关证据位于 `browser/theme-evidence.json`、`browser/dark-parent-styles.json` 和 `browser/20-*`，不能用初始过渡截图单独宣布主题失败。

## 研究与复现实验

### 本次实现和验证结果

- 简历工作区使用真实 EmbedPDF 完整阅读器；原 DeerFlow 容器默认仍为 40%，仅简历工作区传入 60% 初始宽度。用户拖拽后的尺寸仍被记住，切换移动端不卸载对话输入。
- 标题显示真实 `onOpened.info.pageCount`。按当前 Blob URL 绑定页数，旧文件的页数不显示到新文件；每个新 Blob 独立挂载阅读器。下载继续由既有工作区导出原 Blob，内部另存/编辑/打印入口关闭。
- 更新模板来源说明：七项是样式预设，Deedy 标记为本地扩展。历史来源核对到 fork 提交 `5f63929ce808b20b3b550f9566a2aad24de089f7`（2026-09-16）；ModernCV 类和 Deedy 原版的许可与本地 MIT TypeScript 分开记录。详见本次调研的 `audit/template-origin-correction.md`。
- 首次正式构建暴露同步引擎 import 仍进入 Next 的 Client Component SSR / Node WASM transport。改为 `next/dynamic(..., { ssr: false })` 后，Turbopack 正式构建通过；没有修改打包器或回退远程引擎。这一失败不是开发环境可用就能排除的。
- 最终前端完整回归 **45 文件 / 543 测试通过**；存在 7 条既有 React `act` 提示（5 条 Launcher、2 条 DeerflowChatBox），无失败或未处理错误。类型检查、定向 Biome、UI 依赖检查、正式构建通过。适配器的 6 项重引擎 mock 测试包含在总数中，不额外相加。
- Ego 实际操作中文一页和三页 PDF：缩放输入 100%、原版适宽菜单、全屏进入/返回、页码到第 3 页、手机 390px Sheet、亮暗主题；完成有限 CSS 过渡后的暗色按钮与祖先文字色一致。全屏/返回保留未发送输入。手机未横向溢出，但整页视图仍需缩放才能读正文，不能承诺手机整页也像桌面一样大。
- 实际下载文件与可见 Blob 的 SHA-256 均为 `9cc8b7ca5808a9e54710e6cf391f174e5b75aada49265964741ac5f8233b38e2`。三页合成稿在第 3 页保留末尾标记；渲染和浏览器验收未调用模型。浏览器主页面资源记录没有跨源请求；worker/WASM 来源另外由已安装包和构建资源确认，不把主页面 performance 记录冒充全部 worker 网络审计。
- 普通入口 `http://localhost:3120` 已恢复新正式构建，原有资料库和模型配置保留。单独在 3130 启动正式构建以连接隔离测试 API 的命令被自动审批拒绝，原因仅显示 `blocked by policy`；未绕过拒绝。故浏览器 PDF 验收来自开发环境，独立生产环境完整 PDF 验收仍未通过，不以构建成功代替。

### 调研采用决定

官方原版样张可直接查看 `.data/resume-generation-research-20261114/research/index.html`，完整报告在同目录 `generation.md`。已经核对实际页面和独立源码的 Reactive Resume **Bronzor / Leafish / Pikachu** 作为下一阶段的三种结构试点；它们尚未接入本地引擎。RenderCV 更适合克制的专业单栏，其九个主题主要是参数默认值，不能继续用主题数量代替真正结构多样性。

当前决定是继续复用事实、内容与审阅工作流，隔离新增模板 adapter，不搬入第二套编辑器。先用同一份合成中文内容比较三种真实结构，固定可分发字体，再验证一页/两页、长项目名/链接、文字提取与视觉。自动分页修复、按本人内容多模板比较、删减建议和完整交付体检仍为 Planned。

本次源码核对、上游样张、许可证/依赖调查及后续浏览器记录保存在 D 盘忽略目录 `.data/resume-generation-research-20261114/`。只使用公开模板样本和合成资料，不向第三方上传私人简历；不触及正常应用的资料库、模型凭证，不推送或部署。
