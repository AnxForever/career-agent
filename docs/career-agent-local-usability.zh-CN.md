# Career Agent 本地可用性收尾

> Feature：RA-020，父能力 RP-001。复核日期：2026-10-20。
> 状态：Implemented for development、Enabled locally；离线主流程、两组真实模型样本、完整 check/build 与 persistence smoke 通过。适用范围为本地单用户，尚不 Operational。

## 用户结果与边界

用户明确指出 Career Agent 尚未做好，要求先完善当前项目，再判断是否放入简历。
本轮交付聚焦本地单用户的“输入岗位与候选人材料 → 定制 → 补充事实 → 审阅依据与差异 → 下载”闭环。
以完整用户流程确定范围；已有的长期职业规划、招聘采集等 Idea 不属于这次收尾。
保留开始时十个未提交的界面文件及其设计；个人简历、密钥和原始模型响应不进入版本库。

代码存在、离线通过、真实模型通过和浏览器可用是四种不同证据。离线模式不改写简历，不能作为定制质量证据。

## 当前证据与历史缺口

- 基线提交 `31ecd95`；本机项目已迁至 `/mnt/d/yamlresume`，依赖仍由 WSL 运行。
- 浏览器从 `http://127.0.0.1:3130` 连接独立的离线 API `http://127.0.0.1:8877`，只使用合成材料和独立 SQLite。
- API 的 capabilities 报告 `authentication=disabled`，但实际网页持续显示登录/注册。
  浏览器 `fetch(..., {credentials: 'include'})` 返回 `Failed to fetch`。
  `server.ts` 无认证 CORS 路径返回 `Access-Control-Allow-Origin: *`；客户端始终带 credentials。
- TypeScript 基线有 React 18/19 类型混用、Avatar shape 以及两个未使用导入错误。
- 原本 15 秒的本地 API 启动测试在 D 盘超时；保持断言、放宽启动等待后实测约 21–22 秒就绪并恢复同一 Run。
- 默认 `pnpm local-app` 没有私密配置时选择 offline；其 draft 返回原候选人简历。
- 旧 RA-013 证据主要是组件测试和构建；缺少实际浏览器主流程证据。保留该历史缺口，不以已有测试代替验收。

## 功能证据台账

| ID / 生命周期 | 用户结果 | 交付 / 覆盖 / 历史 | 决策与反证问题 | 验收与剩余缺口 |
| --- | --- | --- | --- | --- |
| RA-020A / 连接与身份 | 本地无账号模式直接进入工作台；真实连接失败可恢复 | Enabled locally / Partial / Gap-backfilled | 修复 credentialed CORS；只对明确允许的来源开放，不能随意回显任意网站。认证模式仍保留精确来源规则 | 71 项 API Origin/credentials 回归；实际浏览器进入无账号工作台；非法来源安全失败，providerMode 已经实际 runtime 核对 |
| RA-020B / 输入与生成 | JD 和候选人事实分别进入对应处理路径 | Implemented / Partial / Gap-backfilled | 对话、助手回复与 JD 不应无区分成为候选人证据。独立用途和可编辑来源优于依赖聊天模型判定可生成 | 15 项 launcher 回归；浏览器验证 YAML 附件、未发送 JD 直接定制和保存档案复用；所有附件组合与所有模型行为未穷尽 |
| RA-020C / 补充与恢复 | 用户能回答必要问题并继续同一运行 | Implemented / Partial / Gap-backfilled | 文件只在内存保留；显式本机保存未加密，账号模式仍走服务器；缺字段不补造 | 组件与真实 multipart HTTP 回归；浏览器档案保存/刷新、Run 重启恢复与历史状态通过；file 追问跨浏览器人工流程未覆盖 |
| RA-020D / 结果与下载 | 用户能审阅变更、证据、警告并取得可读文件 | Enabled locally / Partial / Gap-backfilled | 核对预览、质量与实际下载；独立浏览器对照排除捕获工具失败，不做无证据修复 | Edge 实际下载 HTML/YAML/PDF，PDF 解析及中英文页面复核；更广输入、十格式和跨阅读器矩阵仍待补 |
| RA-020E / 启动与构建 | 一个本地入口可稳定启动，质量门禁可通过 | Enabled locally / Partial / Gap-backfilled | 在实际 D 盘冷启动预算上修复等待；在包边界统一 React 类型，保留原界面 | 9 项启动回归、完整 check/check:ci 和串行 build exit 0；包级测试与 runner 退出边界见门禁结果；不依赖手改 node_modules |
| RA-020F / 真实模型质量 | 配置实际 Provider 后能生成有依据的定制结果 | Enabled locally / Partial / Gap-backfilled | 从用户明确授权的 Magpie 本地配置取一组接口；仅合成候选人用于外部模型验收 | deepseek-flash 中英文两组均完成，各 4 次调用含 2 次结构修复；联系方式和日期保留，三种产物可读；样本不足以证明普遍质量或生产效果 |
| RA-020G / 匹配依据审阅 | 用户能读到该次匹配实际使用的候选条目，不只看到证据编号 | Enabled locally / Partial / Gap-backfilled | 生成后的简历可能重排，不能据其路径倒推原条目。返回当次原始匹配索引中的选中条目快照，明确它来自归一化后的候选材料；旧 Run 不假装有快照 | workflow 17 项、前端 2 项、OpenAPI 7 项回归通过；最新离线运行实际展开原条目、刷新后恢复、旧 Run 无快照提示均通过；原始 PDF/OCR 字符级来源仍是独立缺口 |
| RA-020H / 历史隔离与文件回答完整性 | 切换账户/后端不会看到前一身份的运行标题；文件回答遵守允许类型和同键同内容约束 | Implemented / Partial / Gap-backfilled | 独立复核发现全局历史索引跨身份复用；文件 JSON 引用与实际上传类型未绑定，幂等指纹未包含文件内容。按作用域隔离本机索引，校验实际附件并把内容哈希纳入 file receipt | 30 项 Run 回归、10 项索引回归及 62 项档案/壳层相关回归通过；旧无文件 receipt 兼容，无法验证的旧文件 receipt 返回安全 409；跨浏览器人工验收未穷尽 |

## 研究依据与选择

- 当前 API/client、启动脚本、Agent contracts 与现有功能文档是本地行为证据。
- [MDN：credentialed CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS/Errors/CORSNotSupportingCredentials)
  说明 credentials 请求不能接受通配的 Allow-Origin。
- [React 19 升级指南](https://react.dev/blog/2024/04/25/react-19-upgrade-guide)说明 JSX 类型命名空间变化；
  具体修复以当前依赖解析和类型检查验证，不用类型断言掩盖不匹配。
- 已有浏览器失败和独立 API 成功构成不同证据流。优先补用户路径，不据已有大量测试推断完成度。

需覆盖的失败情况包括：后端关闭、不同来源/端口、offline 与真实模型区别、无材料、附件解析失败、
候选人事实冲突、模型超时/无效结构、必要提问、重复提交、刷新恢复、部分渲染失败和下载失效。
真实个人材料只在本机保留；外部模型验收用合成数据，私密配置只写 Git 忽略文件。

## 实现与验证记录

> 2026-10-20 增量：下列 A/G 与安全错误记录更新上方初始台账的验收结论；总表和最终 gate 区保留原样。

### 连接与 Provider 识别

- RED：独立浏览器的 credentials 请求被通配 CORS 阻止，API 健康但登录页无法离开。
  备选原因包括旧后端地址、身份响应形状和 CORS；网络请求确认地址正确、直接 API 报告无认证，
  只有浏览器 credentialed fetch 失败，定位到 CORS。
- GREEN：无认证默认只允许规范的 localhost / 127.0.0.1 HTTP(S) origin，返回明确 origin、
  credentials 与 Vary；远端、伪造 host、null、非法 origin 被拒绝。配置 CORS_ORIGIN 时精确匹配；
  无 Origin 的 CLI 路径保留。认证模式已有精确来源规则保持原语义。
- providerMode 最初只在直接 server factory 的测试中通过，实际 executable runtime 装配漏传；
  浏览器 capabilities 揭示该缺陷后，加 startAgentApiServer seam 的 RED→GREEN，避免用 env 猜注入模型。
- `pnpm --filter @yamlresume/resume-agent-api exec vitest --run src/auth-http.test.ts src/server.test.ts`：71 passed。
  实际 credentialed browser fetch 已从登录死路进入工作台。可执行 runtime 对 offline、unconfigured、model 的
  providerMode 传递由 server tests 覆盖；本地真实模型 Run 也已完成，结果见下文。此证据只覆盖本机开发配置，不代表生产运行。
- 新证据确认无认证 localhost CORS 返回明确 Origin、credentials 和 Vary；任意远端、`null`、host spoof、非法 Origin
  均不获准，显式 CORS_ORIGIN 仍精确匹配，认证来源原行为通过回归。
- RA-020A 状态：Implemented for development、Enabled locally；覆盖为 Partial，历史缺口已 backfill。浏览器能进入无账号工作台，
  不代表公共网络部署、跨主机或生产可用性已经验收。

### 输入事实边界

- RED：未发送的 JD 无法直接使用、助手回复被混入候选人 conversation 文件、岗位附件没有正确入口。
- GREEN：输入用途区分岗位、个人经历、提问；助手文字不进入 JD 或候选人证据。
  资料齐全即可直接定制；未发送的岗位/经历也进入本次输入，未发送的普通提问则明确阻止提交。
  档案退出本次使用时，连聊天 context 也不再携带该档案。
- 新的候选人补充只使用用户明确填写的经历，作为 candidate-notes.txt；上传岗位文件进入 jobFiles。
  附件只在 React 会话内保留供返回编辑，不能宣称刷新后仍保存文件。
- 单行为 RED→GREEN：聊天 Promise 意外 reject 原本让 busy 卡住；现在固定安全提示并保留已接收的材料，
  对话失败后材料齐全仍能定制。又为返回修改 JD 增加可编辑的已录入来源。
- 调试缺陷：capabilities.fileTypes 是 MIME 列表，最初误当扩展名；先加文件选择提示测试复现，再保留 MIME，
  仅在 API 实际给出扩展名时加点。YAML 额外提供 .yaml/.yml 选择提示，安全判断仍由后端完成。
- `pnpm agent-web test src/components/launcher/launcher.test.tsx`：15 passed。
  首轮测试工具不提供 toBeDisabled matcher，已改为直接断言 DOM disabled，未以工具问题代替行为证据。

### 本机档案、状态与问题回答

- 无认证入口没有服务端档案能力。只在无认证单用户模式提供显式本机保存，按后端地址隔离；
  登录账户仍走原有服务端加密档案，不能静默降级明文。
- 界面说明本机档案未加密、同一浏览器可读，只有用户点保存后才落盘；不迁移旧明文键。
  退出、换后端、换身份或清除本站数据时清会话材料；清除本地数据也清本机档案。
- 浏览器已经验证合成档案保存、刷新后重新载入，及不先聊天的 Run 创建。
- 第一次验收样本缺少 projects[0].startDate。YAML 语法有效不代表 ResumeSchema 有效；
  本机保存校验和 Run 错误映射因此重新打开。不得替用户补造日期。
- RunService 原本将 CandidateValidationError / DraftValidationError 统一降成 agent_run_failed；
  新增真实 schema 缺字段和敏感 marker 的 RED→GREEN，返回固定 candidate_input_invalid /
  draft_validation_failed，不泄露异常正文、路径或 completion。稳定用户提示分别是“候选人材料不符合简历必填结构，请检查必填字段后重试。”和“生成草稿未通过结构或事实校验，请核对材料后重试。”
  `pnpm --filter @yamlresume/resume-agent exec vitest --run src/workflow/run.test.ts`：26 passed。
- 文件追问原本明确不可回答。现以受控 File[] 进入 answer multipart，JSON 只带 fileId/mediaType；
  错误重试复用文件与幂等键，更换文件才换键。45 项前端测试及 1 项真实 multipart route 集成通过。
- 运行状态由 Workbench 的可选稳定回调更新本机索引，忽略 idle 和相同状态；列表说明从 runtime.runStore 得出。
  最终浏览器已确认完成状态与 needs_input → completed 变更同步到侧栏。历史和同材料重试不保证模型重跑必定成功。

### 启动和类型

- D 盘真实启动约 21–22 秒，原 15 秒门禁失败。共享解析器统一 demo 与 smoke 的等待预算，
  RESUME_AGENT_LOCAL_API_STARTUP_TIMEOUT_MS 默认 120000，上限 300000，仍在进程早退时立即失败。
- React 19 包本地类型与 pnpm hidden hoist 的 React 18 被同时加载；jsx: react-jsx 加包本地 typeRoots
  消除冲突，不使用 any/cast 或修改 node_modules。
- `pnpm exec node --test scripts/local-app-startup.test.mjs scripts/local-app-process.test.mjs`：9 passed。
  `pnpm exec bash -n scripts/demo.sh` 通过。最终全仓 check/build 与 smoke 结果见“集成门禁结果”。
- 首轮全仓测试的前端包为 314 passed / 1 failed：失败来自 Schema 动态导入回归的内部 waitFor 已设 20 秒，
  外层仍继承 10 秒 testTimeout。将该测试外层改为 30 秒，保持成功断言和内部 20 秒边界。
  随后一次 focused fork runner 在执行断言前发生 worker 启动超时；另一次旧 Playground runner 停在
  6/26 文件且线程均为事件/同步等待，已停止本次任务自己的进程组，改以 threads 重验。
  这些 runner 事件不计作产品功能通过，也不以放宽全局断言时间代替成功证据。

### RA-020G：匹配依据快照

- 状态：Implemented for development、Enabled locally；覆盖为 Partial，历史缺口已 backfill。
- `complete()` 从同一次匹配与起草使用的原始 evidence 索引中，按原顺序只复制 matched/selected IDs 对应条目；未选候选条目不进入 `result.sourceEvidence`，也不从已改写或重排的生成简历倒推来源。
- 后端 RED→GREEN 回归证明草稿改写并交换项目顺序后，快照仍保留原候选摘要与关键词，并排除未匹配项目。`agent.test.ts` 17/17 通过；MatchPanel 的 2 个测试覆盖展开、来源标签、React 文本转义和无快照 fallback。
- 新 Run 的 `sourceEvidence` 是归一化候选条目/上传材料提取文本，不是原文件逐字引文。旧 Run 没有内容快照，不能回填；缺快照时前端只显示字段位置。workbench 已将新结果的 `sourceEvidence` 传给 MatchPanel；真实浏览器的旧/新记录对照仍是剩余验收。
- 快照与既有 Run 结果同权限，不额外调用模型或写日志；PDF/OCR 原始字符级来源仍未实现。

### 当前浏览器和模型边界

- 合成输入补齐真实合成日期后，Run completed，YAML/HTML/PDF 三种 artifact 全部生成，无格式失败。
  这次是 offline，只证明主流程；API warnings 明确正文未改写，结果页现显示中文警告，旧 Run 也可辨认。
- agent-browser 的 Chrome 下载捕获报告 canceled；同会话连独立的 data URL 文本对照也无法完成，只留下 crdownload。
  随后使用独立 Edge 155 临时 profile，通过实际页面按钮下载同一 Run 的 PDF/YAML/HTML，CDP 报告 completed、
  文件大小与 API 一致，PDF 可解析。这是捕获环境的反证，未据此改动 artifact-pane 的下载实现。
  新增的 Blob/MIME/文件名测试只证明前端下载契约，实际落盘另由 Edge 验收。
- 用户授权从 Magpie 已存配置读取一组接口。已用认证 GET /models 核实 deepseek-flash 可用，
  仅在被 Git 忽略且 ACL 限定为当前用户/SYSTEM 的本机配置中保存 key。
  极小连接探针 HTTP 200，但 16-token 上限下未得到有效 JSON；它只证明连接，后续完整 Run 才用于定制验收。

### 真实模型与实际产物

以下均是合成候选人，使用 deepseek-flash；未发送用户个人简历，未存储原始 completion。

| 样本 / 入口 | 观察结果 | 事实与质量检查 | 产物 |
| --- | --- | --- | --- |
| 中文 JD / HTTP | 约 39 秒，4 次调用，JD 与 draft 各 1 次 repair；完成 | 联系方式和日期保留；必选覆盖 0.83，需求覆盖 0.71；缺少的 Kubernetes 未写入经历 | YAML 1536 B、HTML 8198 B、PDF 32694 B；PDF 1 页，中文可读 |
| 英文 JD / 浏览器上传 YAML、未发送 JD 直接生成 | 4 次调用，JD 与 draft 各 1 次 repair；完成 | 联系方式和日期保留；2 处 diff 为简介改写和换行；需求/必选覆盖 1.00，关键词 0.75 | Edge 实际下载 YAML 1405 B、HTML 8021 B、PDF 25893 B；PDF 1 页，可提取 Demo Candidate |

词法得分存在同义表达漏计，不能当作真实招聘匹配率。两个样本均需要 repair，不能宣称首轮结构输出稳定、
零幻觉或已满足生产质量门槛。PDF 页面检查只覆盖这些样本；没有证明任意材料都能单页或所有阅读器都一致。

### 最新浏览器集成复核

- 重建后的 API 使用独立离线 SQLite，浏览器上传合成 YAML，未发送 JD 即直接创建 Run。
  `a285c2f5-2240-469c-ad52-728d276cb9d2` 在约 2.1 秒完成；实际展开项目 summary，
  可读到源条目的三行 HTTP API / SQLite / Vitest / React 经历；刷新后恢复同一结果及中文离线警告。
- 旧 Run `59f2609f-faa0-4c6a-84e8-e7f3b0fc56fb` 展开同一字段时显示“未保存对应的证据内容快照”，
  没有拿生成后简历倒推来源。
- 上传不含姓名的合成 TXT 后，`1209ce8a-a88c-4e86-bc4e-6f39d5c8d1d3` 进入 needs_input，
  浏览器填写 Demo Candidate、提交后同一 Run completed，三格式生成、预览姓名正确，侧栏从等待补充变为已完成。
  这验证 text 追问；file 追问仍以组件与 HTTP 集成证据为限。

### 集成门禁结果（分次执行）

- `pnpm check` 与最终 `npm_config_workspace_concurrency=1 pnpm check:ci` 均 exit 0；
  最终 Biome 检查 424 个文件，无修改、2 个既有 non-null assertion warning，全仓 TypeScript 通过。
  `addlicense` 二进制缺失，仓库脚本按原有约定跳过；另行检查 changed/new TS/TSX 的 MIT 头均存在。
- 包级测试用例：core 718、agent-web 316（初轮 314 通过；原失败的 Schema 文件与新增隐私回归集中 18/18 重验通过）、
  CLI 134、json2yamlresume 44、playground 116、web 4、resume-agent 348 + 1 skipped、API 166、
  create-yamlresume 45；根启动助手 9。按当前测试用例去重后合计 1900 项通过，1 项显式真实嵌入模型用例未启用。
- 上述是分包与定向重验的断言证据，**不是一次完整 `pnpm test` 干净退出的记录**。
  Playground 的 forks runner 曾挂起，threads 下 26 个文件完整通过；Agent 的 threads runner 在所有断言摘要后
  因 Transformers unavailable-model 路径的 worker 无法终止而未退出，已仅停止本次任务进程组。
  同一 `transformers-embeddings.test.ts` 用 `--pool=forks --maxWorkers=1` 独立复验，2 passed / 1 skipped，
  exit 0 且无终止警告。保留这条运行时路径的进程隔离边界，不扩大断言超时或把强制停止算作成功退出。
- `pnpm -r --workspace-concurrency=1 build` exit 0，包含 Next 16 工作台、Next 15 编辑器及全部库/CLI。
- `pnpm local-app:smoke` exit 0：默认 120 秒有界等待下，独立临时 SQLite 的异步 Run 完成并生成 YAML，
  新 API 进程读回同一个 completed Run；未调用真实模型或读取个人 Run payload。
- 最终以 `pnpm local-app` 启动默认入口 `http://localhost:3100` / API `http://127.0.0.1:8787`，
  capabilities 实测 `providerMode=model`、`providerConfigured=true`、`runStore=sqlite`、`authentication=disabled`。
  默认页面可直接进入新建定制，无登录表单；只核对页面和 capabilities，没有自动提交个人材料。
  SQLite/WAL/SHM 在本次启动后仍只继承当前 Windows 用户和 SYSTEM 的 ACL；Next 自动生成的 next-env 文件回到原状态。

### 隔离与恢复契约

- 本机 Run 索引按规范后端地址和账户隔离；匿名/身份未确定时不显示账号历史，不读回旧全局键。
  后端地址会去掉凭证、查询和 fragment。真正切换身份/后端时清工作台与会话草稿，首次合法 Run 深链仍保留。
- 文件回答要求 JSON 引用与实际上传一一对应，声明 MIME、实际 MIME 和控件允许类型一致；拒绝重复或未引用附件。
  幂等指纹包含文件 ID、名称、MIME 与内容 SHA-256；同键换字节不能复用成功 receipt。
  旧无文件 receipt 指纹保持兼容；旧文件 receipt 缺少可验证哈希时返回 409，避免无依据地重放或重复模型调用。
- 用户文件只在内存保留供会话重试，receipt 不写原始文件字节；恢复与索引的开发级测试不能代替生产存储隔离。
- 迁移复核发现当前 D 盘 DrvFs 未启用 POSIX metadata，SQLite、WAL 和私密 env 的 Linux stat 均为 777；
  因而 runtime 的 chmod 0600 不能作为本机数据已隔离的证据。私密 env 原本已有独立 Windows ACL；
  本轮将 `.data/resume-agent` 及完整迁移备份目录的 Windows ACL 收紧为当前用户与 SYSTEM，
  并复核 SQLite/WAL/SHM 与备份的继承规则没有 Everyone 或其他主体。此结论仅针对本机已配置目录，
  其他 Windows/DrvFs 部署应另行设置并验证 ACL。
- RED→GREEN（无效后端 URL 档案 key）：`local-profile.ts` 在 `new URL()` 失败时原本截掉 query/fragment 后保留原始前缀；
  设置页只接收普通文本并去掉尾斜杠，不校验 URL，因此带 userinfo 的无效端口可到达 fallback。新增的合成回归
  首次运行时实际观察到 key 含 URL 凭据标记并失败；修复后解析失败统一使用固定 `invalid-backend`。
  `pnpm --filter @yamlresume/agent-web test src/lib/local-profile.test.ts src/components/profile/profile-resume.test.tsx --pool=threads --maxWorkers=1`
  为 2 files、18 passed；聚焦 Biome 通过。该修复只避免把原始 userinfo 编码进档案 key，不更改 settings 中后端地址本身的保存约定；API key 仍只应配置在后端环境中。

## 2026-12-12 增量：崩溃后自锁与失败原因不可见

> 状态：Implemented、Enabled locally；未重新评估模型质量，也未改变导出与版本契约。

- RED：`pnpm local-app:doctor` 在本机稳定失败，输出 `Local Run database must be closed`。
  实际没有服务在运行；`local-app.sqlite-wal` 是 2026-10-18 未正常关闭遗留的 292 KB 日志。
  旧实现把“WAL 非空”直接当作“仍在使用”，因此一次异常退出会让备份、恢复与 doctor 永久拒绝启动。
- GREEN：`checkLocalRunDatabase` 改为读取一致快照——无 WAL 时保留 `immutable=1` 只读（不产生 sidecar），
  有 WAL 时把数据库与 `-wal`/`-shm` 复制到临时目录后检查，源文件不被修改；
  `restoreLocalRunDatabase` 只在目标仍被占用（Windows 无法删除 live `-wal`）时返回 `database_in_use`，
  遗留 sidecar 不再阻断恢复。
  验证：`pnpm agent-api test src/local-data.test.ts` 为 15 passed，含“写入方未关闭就崩溃后仍可读”与“WAL 打开时不改动文件”两条回归；
  `pnpm local-app:doctor` 输出 `Database status: ready`、`Schema version: 2`。
- 失败原因此前随请求丢失：客户端只收到 `student_agent_tool_failed`，服务端不留任何记录，无法区分 Provider 故障与工具缺陷。
  现在 agent trace 增加可选 `cause`（仅错误类名，100 字符上限，不含消息、提示词、材料或模型输出），
  API 在失败回合写一行 `student interview failed request=… code=… cause=…`。
  验证：`pnpm agent-api test src/openapi.test.ts` 17 passed、`pnpm agent test src/student/agent.test.ts` 23 passed。
  这不改变任何已有 DTO 字段，也不把诊断信息回传给浏览器以外的地方。
- 浏览器实测（合成候选人、真实模型 `deepseek-flash`，非离线）：经历对话 → 5 组候选 → 确认写入草稿（revision 1）
  → 缺少入学时间/项目开始时间/项目内容时 PDF 返回 422 并逐字段指出 → 补齐后 `POST /v1/resumes/current/pdf` 返回 200、73595 字节 `application/pdf`。
- 未覆盖：多设备、真实个人材料、崩溃恢复后的并发写、以及 Biome 在仓库根重复配置导致的 `pnpm check` 失败（先于本次改动存在）。
