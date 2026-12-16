# 简历定制产品完善：RA-021

> 2026-10-20；用户确认范围：档案、可靠运行、审阅编辑、版本与导出。状态：Implemented for development；本地浏览器已验收主要闭环，尚未 Operational。最终命令结果见文末。

> 本文记录功能交付。用户随后否定了首轮视觉，统一视觉与参考研究由 [RA-022 / DESIGN.md](../packages/agent-web/DESIGN.md) 接续；测试通过不代表视觉质量已被用户认可。

## 结果与设计

面向准备投递的求职者：导入已有简历和 JD，在同一工作台检查依据、修改文字与章节顺序，明确保存版本，再下载对应版本。已有 RA-020 提供可用的生成闭环，本次复用其证据、Schema、渲染器与 SQLite Run Store。

界面采用 Nova 的紧凑组件尺度，纸张白、暖灰、墨黑、校对棕和成功绿；使用中文系统字体与等宽字段标识。领域元素是岗位要求、候选条目、校对差异、定制版本、导出稿。标志性交互为“左侧依据 / 右侧纸张”，版本明确区分模型原稿和用户修改稿。固定三栏改为可调双面板；装饰性的能力广场保留入口兼容，主导航强调实际可用的定制、记录与档案；大数字评分改为与依据并列的审阅信息。

## 依赖约束与研究

| 领域 | 选择 | 原因及边界 |
| --- | --- | --- |
| UI | shadcn/ui Nova，Base UI 底层，本地源码 | Appica 现有 render/Field 组合可平滑迁移；不并存第二套 UI 框架，不同时引入 Radix |
| 图标 | lucide-react | 已有统一图标，保留单一版本 |
| 动效 | Motion | 仅用于工作区与状态的短过渡，尊重 reduced-motion；不另装动画运行时 |
| 面板 | react-resizable-panels | 原生键盘分隔条与百分比约束；小屏改纵向 |
| 排序 | dnd-kit core/sortable/utilities | 只用于真实的章节排序，保留键盘/上下移动入口，不用于装饰 |
| 状态 | Zustand vanilla + React store | 每个工作区创建实例，个人简历不放模块全局或隐式 localStorage |
| 校验与渲染 | 现有 ResumeSchema / YAML / renderResumeVariant | 可视化字段编辑，保留高级 YAML 入口；不引入第二个 schema、表单框架或编辑器 |
| 版本持久化 | 现有 Run Store CAS / SQLite JSON record | 不加第二个数据库驱动；模型原稿不可变，用户版本单独存储 |

官方依据：[Nova registry](https://ui.shadcn.com/r/styles/base-nova/button.json)、[Dialog 源码](https://ui.shadcn.com/r/styles/base-nova/dialog.json)、[Resizable](https://ui.shadcn.com/docs/components/base/resizable)、[Zustand Next.js](https://zustand.docs.pmnd.rs/guides/nextjs)、[Motion reduced motion](https://motion.dev/docs/react-use-reduced-motion)。registry 源码中的多图标占位只保留 Lucide；classnames 统一在一个本地 helper，版本锁在 lockfile。

`packages/agent-web/components.json` 固定 `base-nova`；`src/components/ui/registry-sources.json` 记录 15 个实际下载组件的来源与改动。Field 和目录导航是本地薄封装。`pnpm check:agent-ui` 随 `check` / `check:ci` 执行：运行时依赖白名单、精确版本、主要 React 消费者实际解析到同一个 React，以及冲突 UI / 图标 / 状态 / 动画 import 检查。该规则限制 agent-web；上游 playground 等包的独立 React 版本不在本次改动范围内。

取舍：不安装富文本编辑器与第二套表单框架，以受控字段修改 YAML 文档，保留高级入口承载非高频字段；不增加 versions 表或数据库驱动，沿用 Run Store 的 JSON record 与 compare-and-set。代价是版本和产物随记录读取，20 个版本上限只能约束增长，不能替代大型文件性能验证。如果多人协作、长期历史或大型产物成为需求，需要重新评估独立版本表及对象存储。

## 功能台账与契约

| 单元 | 当前证据 / 历史缺口 | 交付 / 覆盖 | 验收 |
| --- | --- | --- | --- |
| RA-021A 统一组件 | Appica import / CSS 已移除；Nova 本地源码及来源清单 | Implemented / partial | 组件、档案、设置和工作台回归；依赖门禁通过；浏览器视觉核验 |
| RA-021B 编辑与版本 | 追加用户版本，原始 Run/result 不覆盖 | Implemented / partial | 校验、明确确认、幂等重试、并发冲突、SQLite 关闭重开单测；浏览器保存与原稿切换 |
| RA-021C 对应版本导出 | 复用确定性渲染器；无额外模型调用 | Implemented / partial | Edge 实际下载三个修改稿文件，逐一与保存产物哈希一致；PDF 文本与版面复核 |
| RA-021D 工作台 | 可调双面板、可视化编辑、真实章节排序、小屏纵向布局 | Implemented / partial | 键盘拖动章节、分隔条 43→48→43、390px 无横向溢出、导航焦点与 Escape |
| RA-021E 档案与可靠运行 | 保留 RA-020 档案与 durable Run；增加草稿保护、重新连接与设置校验 | Implemented / partial | 档案回归；取消离开后保留草稿；无效后端地址不持久化；本地烟测见文末 |

版本契约：`GET /v1/runs/:id/versions` 返回合成的模型原稿及已保存用户版本；`POST` 接受 YAML、父版本与幂等键。仅 completed Run 可编辑。版本用 CAS 原子保存，父版本不再是最新时返回 409；同键同内容返回已有版本，同键换内容拒绝。最多 20 个用户版本，标题/输入均有上限。服务器保留来源快照与原稿，不把用户改写自动认证为原证据。版本渲染仅复用确定性渲染器，不调用 LLM；渲染失败不覆盖原稿或旧产物。

隐私：既有运行权限检查同样覆盖版本；账号模式不能跨用户读写。用户版本属于简历数据，随 Run 同存，不进日志、Git 或浏览器的隐式持久化。页面保留的未保存编辑仅内存；切换版本或离开时提示。不能把先前的两组模型样本扩大为生产质量保证。

工作区状态：模型原稿 / 已保存版本 → 内存草稿 → 用户确认 → 校验与渲染中 → 新版本保存。失败回到保留草稿；保存成功才替换预览和下载。相同请求重试复用幂等键；409 提示查看最新版本、合并或明确从当前内容创建新修改稿。修改进行中隐藏旧预览/产物，允许单独下载标有 unsaved 的 YAML。版本读取和保存期间禁用编辑/切换入口，避免过期响应覆盖新草稿。原稿质量评分不因人工改写自动重新认证。

页面刷新不会自动恢复未保存草稿；beforeunload 和路由切换会提醒。显式保存的本机档案仍遵循 RA-020 的 localStorage 明文与 Windows ACL 边界。后端地址拒绝 userinfo、query、fragment，防止把 URL 内的密钥保存到设置。无效历史设置被移除并退回默认值。

## 开发与验收记录

开始前保留原有工作树，并在迁移备份目录中另存本次组件/依赖改动前快照。没有提交或推送。实验只用合成候选人；私密 Provider 配置、模型输出和个人简历不进入文档或 Git。

### 行为与 RED → GREEN

| 行为 | 可观察的 RED | GREEN 与设计含义 |
| --- | --- | --- |
| 原稿是可读版本 | 初始版本列表为空，baseline 断言失败 | 合成 `generated` 版本；无需改写原始记录 |
| 明确保存修改稿 | 没有 save 接口 | 追加用户版本、保留原稿；结构、确认、过期父版本、同键冲突和并发覆盖都有断言 |
| 重启可读 | 内存结果不足以证明持久化 | SQLite 关闭重开后读取相同版本；API 测试覆盖 owner 隔离和原始 Run 不变 |
| 草稿有隔离状态 | review store 模块尚不存在 | 每个工作台独立 Zustand store，未保存内容不写浏览器存储 |
| 排序可复核 | 原 diff 漏掉 layouts 变化 | 增补 layouts / locale 差异，排序只改变排版，保留事实内容 |
| 设置拒绝携密钥 URL | userinfo / query 地址仍被保存 | 校验与存量清理；16 个设置用例通过 |
| 原稿可编辑往返 | 浏览器保存返回 400，generated roundtrip 复现 | 修复下述历史 HTML setting；相关 28 个 Agent 用例通过 |

重要缺陷与根因：旧渲染预设在 HTML advanced 中写入 ResumeSchema 不支持的 `showSkillLevels`。严格拒绝未知字段后，它使合法旧原稿也无法保存。修复包括：HTML 预设不再生成该字段；受信任历史原稿先规范化为可编辑视图，存储原稿不变；前端兼容该已知字段；渲染器收到深拷贝，避免排版富化污染保存文档。用户提交的其它未知字段仍明确拒绝，避免无声丢失信息。

Nova 迁移暴露两个真实交互问题：native textarea 缺少 label 关联，以及档案测试在 PUT 发出后过早导航。前者补齐 useId/htmlFor，后者等待实际“已保存”。不使用宽泛 confirm stub 掩盖草稿保护。

### 浏览器实验

隔离的 SQLite、API 8879、Web 3131，离线 Provider。合成案例包含 TypeScript / Node.js / SQLite / Vitest / React 项目。通过字段编辑修改简介，选择 Modern Professional，使用 Space / ArrowUp / Space 将项目排在技能前，核对确认后保存。随后切换模型原稿和修改稿，核验两者文字与顺序各自正确。

独立访客 Edge 实际点击 YAML / HTML / PDF 下载，三文件分别为 1637 / 8021 / 34293 bytes，与 API 保存产物 SHA-256 一致；PDF 一页，修改文字、邮箱、Jan–Dec 2024 项目日期与项目先于技能均核验，Poppler 图片未见裁切和重叠。Edge 下载浮层会改变活动 tab，后续点击先返回工作台；工具找不到按钮不代表应用丢失导出。访客下载最终进入系统 Downloads，副本保存在忽略的验收目录。未操作账号或接受同步提示。

390×844 下无横向溢出，面板变为纵向；分隔条可键盘调整；导航 Dialog 的 Tab 焦点留在对话框，Escape 关闭后返回触发按钮。未保存内容离开时出现原生 confirm，取消后页面与草稿均保留。Motion 使用 reduced-motion，尚无多设备动效感知验收。

axe 4.12.1 在移动导航打开的范围发现浅文字对比度 3.59；调整 foreground-subtle 后复测为 35 passes、0 violations、1 incomplete。incomplete 是 Base UI 模态背景/焦点 guard 的 aria-hidden-focus，另做了 Tab/Escape 人工核验。关闭导航的全工作台扫描有一次工具超时，不能记作通过，也不构成完整 WCAG 验收。

本轮无新的真实模型调用，验证对象是确定性编辑、版本和导出。RA-020 的两组合成模型实验仍只有原有证据力度；没有扩大为新的人群/岗位质量结论。

### 本机运行问题

迁移到 DrvFs 后，Windows 修改文件未触发 Turbopack HMR。开发启动器仅在 Linux `/mnt/` 路径默认使用 webpack + WATCHPACK_POLLING=1000，其它路径保持 Next 默认；显式 bundler 参数优先。实际从 Windows 添加、移除临时 CSS 标记，两次均自动刷新，标记已移除。生产构建仍直接执行 `next build`。

机器全局 pnpm 11 与仓库固定 10.12.1 的工具切换一度报 SQLite cache 错误；项目 `.npmrc` 指向现有 `~/.local/share/pnpm/store`，正常 pnpm 已解析到 10.12.1。不修改全局配置；源码、node_modules 仍在 D 盘，内容缓存沿用 WSL 已有位置。

### 可重复验证与剩余门禁

当前已完成：前端全套 30 files / 324 tests；兼容修复后聚焦 6 files / 35 tests；最终审阅组件 3 tests，无先前的 act 警告；最终 API 全套 8 files / 167 tests；Agent 版本、样式、工作流组合 28 tests。测试数字对应各自命令，不相加为全仓统计。

`pnpm check` 和最终只读 `pnpm check:ci` 均通过：454 文件检查、TypeScript 通过，保留两处既有非空断言警告。机器没有 addlicense 二进制，脚本提示跳过，另逐个检查本工作树 34 个新增 TS/TSX 的 MIT 文件头。`pnpm -r --workspace-concurrency=1 build` 的 9 个子项目全部通过，包括 Agent Web Next 16、上游 Web Next 15 和 Agent/API 声明构建。`git diff --check` 通过。

停止隔离验收进程后，用新 API 进程打开原 SQLite，HTTP 读回两个版本，修改文字、原稿不变和三个格式均通过。初次脚本从非登录 WSL PATH 启动了旧 Node，SQLite 无法打开；改用登录开发环境的 `pnpm ... exec node` 后通过。这是验收启动方式的问题，不能记成应用恢复失败或模型失败。

最终 `pnpm local-app:smoke` 通过：临时 SQLite、离线 Provider 健康，异步 Run 生成 YAML，新 API 进程恢复同一 completed Run。烟测不读取私密配置，不产生真实模型调用。默认数据库启动前只读检查为 1 个 completed Run、0 个待处理任务，再恢复正常 `pnpm local-app` 环境；API 8787 的 capabilities 确认为 model 模式、SQLite、无账号，未提交新的模型任务。

默认 Web `http://localhost:3100` 已由 Windows 浏览器重新打开，HTTP 200；WSL 挂载路径使用 webpack 开发服务。隔离验收 API/Web 和访客 Edge 已停止，正常应用继续运行。

```sh
pnpm check
pnpm -r --workspace-concurrency=1 build
pnpm agent-web test
pnpm agent test src/workflow/versions.test.ts src/rendering/styles.test.ts src/workflow/agent.test.ts --pool=forks
pnpm agent-api test
pnpm local-app:smoke
```

尚未关闭：授权匿名真实候选人/岗位的重复模型质量评估；完整 file-HITL 跨浏览器端到端；全页面可访问性与大型版本性能；PDF 编译隔离和公开服务运营边界。接口/组件/合成浏览器测试证明当前本地产品行为，不证明生产安全或语义准确率。更广的 Career Agent Runtime、岗位采集与学习计划仍按 RP-000 / RP-003–006 单独调研，不进入本轮实现。
