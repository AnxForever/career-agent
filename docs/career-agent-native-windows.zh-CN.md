# Windows 原生运行：RA-023

> 2026-10-20。用户明确确认将 Node、pnpm、启动方式和 PDF 编译改为 Windows 原生。状态：Implemented for development / Enabled locally；证据 Partial，尚未 Operational。视觉系统见 [RA-022](../packages/agent-web/DESIGN.md)，产品功能契约见 [RA-021](./career-agent-product-completion.zh-CN.md)。

## 用户结果与迁移边界

实际项目和 Git 根为 `D:\yamlresume`。原来只迁移了文件，运行时仍使用 WSL；这次重建 Windows 依赖并替换默认启动编排。Windows 本机 Node 24.14.0、项目固定 pnpm 10.12.1，复用已有安装，不改全局 Node 版本。现在默认入口不执行 WSL/Bash。

源码、node_modules、项目 pnpm store、Run SQLite、编译临时文件、Tectonic 工具与缓存均在 D 盘项目内。已有 Node/pnpm 的机器级安装仍在 `C:\nvm4w\nodejs`。旧 WSL `/home/anx4758/yamlresume` 兼容链接保留，不再参与日常启动；没有迁移或清理其他项目的全局缓存。

启动：

```powershell
cd D:\yamlresume
pnpm install --frozen-lockfile
pnpm local-app
```

本机依赖已安装，也可双击 `D:\yamlresume\启动CareerAgent.cmd`。访问 [localhost:3100](http://localhost:3100)，API 仅绑定 `127.0.0.1:8787`；终端 Ctrl+C 关闭两项服务。可用 `PORT` / `RESUME_AGENT_WEB_PORT` 改端口。`scripts/demo.sh` 仅保留为 Unix 用户调用同一个 Node 入口的兼容薄层。

## 研究与设计决定

- [上游安装指南](https://yamlresume.dev/docs/installation) 支持 Windows/Tectonic；复用现有 `rendering/artifacts.ts` 的编译器回退，不引入第二套 PDF 渲染库。
- [Node process 文档](https://nodejs.org/docs/latest-v24.x/api/process.html) 和内置 `util.parseEnv` 用于解析私密 `.env.local-app`；替代 Bash `source`，不执行配置里的 shell 代码，不新增 dotenv。
- [Node child_process 文档](https://nodejs.org/docs/latest-v24.x/api/child_process.html) 与实际进程实验用于 IPC、就绪和关闭。Windows 不能套用 POSIX 信号契约；API 子进程通过 IPC 正常关闭，断开连接也触发清理。Web wrapper 只终止自己拥有的 Next 子进程树。
- Windows 无法直接 spawn pnpm.cmd：`local-app-command.mjs` 解析 pnpm/Corepack 的 JS 入口交给现有 Node；当前环境没有 `npm_execpath`，因此保留 Node 安装目录内的可信 fallback，不拼接 shell 命令。
- Windows cmd 不展开 `packages/*/src`：`check-biome.mjs` 通过 Node 枚举实际目录；不改变检查范围。Next standalone 在当前机器出现 symlink EPERM：仅 Windows 使用普通 Next 构建，其他系统保留 standalone；没有修改系统 Developer Mode。
- 本地运行继续使用现有 SQLite、Provider、Nova 与渲染器，没有新增运行依赖。生产安装器、语义检索原生引擎和公开部署隔离不属于本次验收。

## 契约与状态

`读取可选环境文件 → 解析/验证配置 → 准备 D 盘目录 → 构建 API → API ready → Web ready + HTTP 200 → 等待关闭 → API IPC close + Web 子树退出`。

`local-app-config.mjs` 是纯配置边界：文件设置覆盖 ambient 环境，默认离线模式会移除继承的 OPENAI 凭证；只有明确配置真实 Provider 才启用。API 密钥不传给 Web 子进程，不打印配置内容。默认强制 loopback、SQLite 和本地单用户无账号模式。

原 `/mnt/d/...` 数据路径映射为 Windows 路径，未映射的 Linux/WSL UNC 路径安全失败，避免静默创建空库。API 允许端口 0 供隔离测试分配，Web 端口必须为 1–65535；无效输入不回显私密值。API/Web 任一异常退出时清理另一项；启动失败不删除数据库。

个人档案 localStorage、Run SQLite 均未加密。POSIX 的 0600 断言仅在支持该语义的平台检查；Windows 应检查 ACL。本机 `.data/resume-agent` 的实际 ACL 只有当前 Windows 用户和 SYSTEM。临时合成测试库的 Windows mode 666 不能据此认定权限泄露或宣称具备 0600 隔离。

## 实施前台账与当前证据

| 单元 | 用户结果 / 生命周期 | 设计与重要边界 | 当前验收 / 状态 |
| --- | --- | --- | --- |
| RA-023A | 安装构建：Windows 解析项目依赖 | Linux 布局先保留再重建；项目缓存置于 D，不移动共享 store | frozen-lockfile 安装、九包原生 build、依赖门禁、全仓 check；Implemented / Partial |
| RA-023B | 启动关闭：一条命令启动 API/Web | Node 编排、内置 env、可信子进程 IPC；不依赖 WSL/Bash | 原生 HTTP 就绪、受控中断恢复；终止 QA 父进程后 API/Web 端口均释放；Implemented / Partial |
| RA-023C | PDF：Windows 编译保存版本 | 官方本地 Tectonic、确定性渲染；编译失败不冒充 PDF 成功 | 中英文合成 PDF 视觉/文本检查，浏览器三格式实际下载并与保存版本 SHA256 一致；Implemented / Partial |
| RA-023D | 原有数据和配置可继续使用 | 不输出秘密；启动前只读确认无待执行私密任务 | 原库 1 条 Run / 0 个任务、现有 Provider 的认证 models 请求 200、Windows ACL；Implemented / Partial |

该台账在迁移实现前建立，后续补入结果。Windows 权限与 npm_execpath 等继承的平台假设由失败实验补录，不视为最初已有证据。

## RED → GREEN 与缺陷根因

1. Windows 配置默认值测试先 RED：没有原生数据/缓存契约；加入纯配置解析后 GREEN。文件覆盖、离线凭证隔离、WSL 路径和端口错误扩展为 5 项；pnpm 入口回归补为 6 项。
2. API 子进程 Windows 直接入口、IPC 关闭先失败；规范化反斜杠路径并增加最小 child wrapper 后通过。此前 API 启动、进程与超时测试合计 16 项通过。
3. 初次九包构建在 Next standalone symlink 处报 EPERM。条件化 Windows 构建输出后九包构建通过，生产页面仍由正常 `next start` 输出提供。
4. 初次 API 测试 3 个失败均把 POSIX mode 当作跨平台权限契约。保留备份、恢复、数据一致性断言，限定 mode 断言到 POSIX；1 个专门 chmod 修复实验在 Windows 跳过。最终 166 passed / 1 skipped。
5. Tectonic 首次冷缓存编译超时，补齐 bundle 后可复用缓存。仅验收进程临时使用已有本机代理加速下载；没有把代理写入用户 Provider 配置或全局环境。
6. 前端中文输入法回车先复现误发送 RED，composition guard 后 GREEN；见 RA-022。该修复不改变正常 Enter 发送和输入用途事实边界。

## 原生验证命令与结果

日志均在 Git 忽略的 `.data/native-windows-20261020`，只使用合成候选人材料。命令均在 Windows PowerShell、D 盘工作目录执行：

| 命令 / 实验 | 可观察结果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | pnpm 10.12.1，Windows 布局安装成功；`.modules.yaml` storeDir 指向项目 `.data/pnpm-store/v10` |
| `pnpm test:local-app` | 16 passed，含纯配置、启动预算、进程就绪与关闭契约 |
| `pnpm agent-api test --maxWorkers=1` | 8 文件，166 passed / 1 POSIX-only skipped |
| `pnpm agent-web test src/components/launcher/launcher.test.tsx src/components/profile/profile-view.test.tsx src/components/workbench/artifact-pane.test.tsx src/components/workbench/resume-review.test.tsx --maxWorkers=1` | 最终 4 文件 / 33 passed；有 React act 测试提示，无失败 |
| `pnpm local-app:smoke` | 原生异步 Run、SQLite、YAML，以及新进程读取同一结果 |
| `pnpm local-app:data-smoke` | 临时库在线备份、恢复后 HTTP 读取同一 Run/YAML；Windows 使用 ACL 说明 |
| `pnpm local-app:shutdown-smoke` | 本地 mock 的在途请求中断、原进程正常退出、接管同一 Run 后完成 |
| `pnpm build` | 九包原生构建通过；最终 IME 小改后又执行 `pnpm agent-web build` 通过 |
| `pnpm check` | 454 个源文件、依赖门禁、串行全仓 TypeScript 通过；保留 2 个既有 non-null 警告。addlicense 程序未安装会跳过，45 个新增 TS/TSX/MJS 源文件另行检查 MIT 头均通过 |
| 浏览器合成 Run | 原版/已保存版本切换、确认保存新版本、三格式无渲染失败；Edge 实际点击下载三格式，字节数及 SHA256 均匹配该版本 API |

隔离 UI 验收使用离线库和 API 8879 / Web 3131；不修改原来的个人资料。验收完成后关闭 QA 进程，恢复默认端口和原私密配置。Provider 验证仅认证 GET `/models` 返回 200，不发送简历或触发新模型补全；这不等价于新一轮模型质量验收。

最终默认服务已启动并保留：Windows `node.exe` 父进程及两个原生子进程，Web 3100、API 8787、Web 同源 capabilities 均 HTTP 200；QA 8879/3131 均释放。隔离浏览器已关闭，`git diff --check` 通过，私密配置/SQLite/验收目录均未进入 Git 跟踪。摘要为忽略目录的 `final-runtime.json`，不含密钥或简历正文。

## Tectonic 的可复现安装与 PDF 证据

官方 [0.17.0 release](https://github.com/tectonic-typesetting/tectonic/releases/tag/tectonic@0.17.0)，资产 `tectonic-0.17.0-x86_64-pc-windows-msvc.zip`。下载后用 `Get-FileHash -Algorithm SHA256` 核对发布者校验值：

```text
f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f
```

解压 `tectonic.exe` 到 `D:\yamlresume\.data\tools\tectonic`，执行 `tectonic.exe --version` 应为 0.17.0。启动器只给自己的子进程 PATH 加入该目录。缓存 `.data/tectonic-cache`、临时输出 `.data/resume-agent/tmp` 均在 D；首次排版需要下载 bundle，离线冷机器不能保证首次导出。中文实验复用现有 SimSun / Microsoft YaHei；不为机器全局装字体。

忽略目录的 `pdf-acceptance.mjs` 通过实际导出器生成英文 ATS、中文 Modern Professional 样本；两例各有 YAML / HTML / PDF，失败数 0。PDF 均一页，页面渲染 PNG 视觉检查未见缺字、裁切、重叠；pdfminer/pdfplumber 提取的中文、邮箱和年份正确。pypdf 对中文样本提取异常，仍需扩大阅读器兼容矩阵；不能把当前结果描述为所有 PDF 阅读器均兼容。

Edge 下载的第三个用户版本标题为“Windows 原生验收”；对应 YAML 1637 字节、HTML 8021 字节、PDF 37625 字节，三者与版本 API 字节摘要一致。浏览器默认下载目录可能位于 C 盘；这是浏览器设置，项目运行目录和缓存仍在 D。验收副本存于 `.data/native-windows-20261020/downloads`，不更改用户全局下载位置。

## 回退与剩余边界

Linux 的根/各包 node_modules 和 Next 目录精确移动到 `.data/native-windows-20261020/linux-layout`，清单 `moves.json`；移动前核对绝对目标与重解析点。更早的项目全量归档仍在 `D:\.yamlresume-migration-20261020\original.tar.gz`。没有删除旧依赖或原数据库。

需要回退时先停止本项目服务并备份当前 SQLite，再按清单恢复目录；不要把 Linux 和 Windows 的 node_modules 混用。项目 pnpm store 由 `.npmrc` 固定在 `.data/pnpm-store`；全局管理器输出的另一版本 store 路径不代表此次安装的实际位置。

本次确认的是当前 Windows 主机的本地开发闭环。公开部署、编译隔离、完整可访问性/浏览器/阅读器矩阵、模型事实保真、未保存草稿跨重启持久化均未因此升级。安装日志提示的可选 onnxruntime-node/protobufjs/sharp 构建未批量放行；默认词法检索不受影响，语义原生运行时需要单独验收。
