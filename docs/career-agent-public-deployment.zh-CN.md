# Career Agent 公开单机部署包（邀请制测试）

Feature ID：RA-PUBLIC-01。状态：部署模板与 release 校验器已实现；公开 runtime 构建、部署、备份演练和 HTTPS smoke 尚未验收，因此当前**不是可直接上线的 release**。

## 用户结果与边界

模板覆盖一台 Linux x64 主机上的 Web、API、SQLite、TLS 反向代理和服务重启。API 的 public guard 会要求生产环境、HTTPS、服务端认证、两个独立 SQLite 文件、启用邀请码、有效邮件投递、服务端模型、循环地址监听和隔离 PDF 编译。进程在配置不满足时拒绝启动。

此版本按邀请制测试提供共享的服务端模型额度。邀请是注册凭据，不代表用户有独立模型余额；目前加密凭证库尚未接入模型调用，因此页面提交材料会使用全站 API key。发送邀请即让该用户使用此共享预算。不要把用户 API key 保存为本服务已支持的 BYOK。

现有账号与简历数据库包含个人信息。**Run SQLite 中的简历正文、附件来源、生成结果和导出物目前没有应用层加密**；600 文件权限只限制其他本机账号读取，不能抵御磁盘、root 账号或未加密备份的泄漏。部署前必须在主机选择加密的数据盘或加密分区挂载 `/var/lib/career-agent`，并验证重启挂载和恢复；还需确认 swap、快照与托管备份的保护策略。

API 有每账号工作限额和 SQLite 事务内共享的跨账号工作请求限额；Nginx 模板另外限制认证/注册来源 IP 并限制并发。public 示例为每 24 小时最多接受 100 个跨账号生成、对话和版本保存/渲染等请求。邀请码可重复使用，不是一次性注册令牌。请求数限制不是精确 token 或金额账单；一次工作可能触发不同数量的 provider 调用，运营者仍应监控 provider 用量。

## Feature evidence ledger

| ID | 用户结果与生命周期 | 实现决策 | 证据 / 当前状态 / 尚缺验证 |
| --- | --- | --- | --- |
| PUB-01 Runtime guard | Web/API 启动时加载配置并监听 | 复用 API runtime 的 `assertPublicDeploymentConfiguration`；不另造第二套 public env 规则；只监听回环地址 | source guard 已实现；此文档与示例待 review。Linux public profile 实际启动与缺变量拒绝测试待跑 |
| PUB-02 Release assembly | 从当前 monorepo 得到可校验的 Linux release | Linux x64 / Node 24 上编译 API，部署 API 生产依赖，编译 Next standalone；仅复制运行包，不打包整个仓库或 `node_modules` 工作区缓存 | 脚本与合成 fixture 测试；真实 Linux 构建、bundle 运行及内容差异检查待跑 |
| PUB-03 Public ingress | 浏览器通过一个 HTTPS origin 访问 Web/API | Nginx `/v1` 代理 Web，由 Next 转到 loopback API；`/api/v1` 可选兼容直达；拒绝其他 Host 重定向到固定域名；认证 endpoint 有独立限速 | Nginx 目前未安装；真实 `nginx -t`、Cookie 路径、改写路径和每路由 limit 需在目标机验收 |
| PUB-04 Secret separation | 用户密钥只由服务端读取 | 不把 API 环境文件或模型 key 放进 release/Web service；密码重置要求真实 SMTP；源码中的 auth guard 校验 keyring 与邀请码 | release 路径安全校验与 drycheck；systemd 重启、邮件回执、日志无秘密及恶意 key 检查待验收 |
| PUB-05 Stored user data | Run 和账户信息持久、可备份和恢复 | 独立 Run/Auth SQLite；停机后以静态加密档案保存两库，密钥另行托管；先恢复到新的隔离目标再切换 | 还没有账户整体删除/导出；存量 SQLite 非应用层加密；正式用户前须补完整删除策略及加密存储/恢复证据 |
| PUB-06 Model/PDF resources | 限制共享模型花费与不可信 PDF 编译 | invitation beta + 账号限额 + Nginx IP 限速；XeLaTeX 走 bubblewrap，public guard 不允许 native/无隔离回退 | 模板资源限额不是费用预算；须实测 bubblewrap namespace、内存/CPU/并发与 provider 最坏等待 |
| PUB-07 Acceptance | Operator 可核对候选 release 和 HTTPS 服务入口 | manifest 绑定 Git HEAD、dirty source hash、逐文件 SHA-256；HTTPS smoke 只查 health/capabilities/cache header，不调用模型、不登录 | 脚本支持合成测试；目标 TLS、真实运维账号、从公网入站到 restart/restore acceptance 仍未实测 |

将“release 的文件可以验哈希”和“这台服务器可安全地公开给用户”分开处理。manifest 记录 dirty 状态和 source hash，不把未提交 WIP 说成某个 Git commit 构建物。

## 目录与运行链路

```text
Internet → Nginx HTTPS → Web canary 127.0.0.1:3109
                               ├─ 页面资源
                               └─ /v1 → Next rewrite → API canary 127.0.0.1:8789
                                          ├─ Run SQLite
                                          ├─ Auth/Credentials SQLite
                                          ├─ SMTP
                                          └─ HTTPS provider API
```

API 和 Web 用 `career-agent` 专用用户运行；API 环境文件只让 root 可读，由 systemd 在启动前读取。Web 单元不加载 API 环境文件，也不继承 provider key。本候选占用独立 canary 端口 8789/3109；API/Web 只绑定回环，不添加云防火墙入站口。原 8787/3100 服务继续保留供回滚。

## 构建和校验

在目标同架构、相同 Linux libc 运行时的干净工作区构建。Windows Next build 会输出不同产物，脚本会停止且不会复制它。

```bash
cd /srv/src/yamlresume
node --version                  # v24.x
pnpm --version                  # 10.12.1
node scripts/public-release.mjs assemble artifacts/public-releases/candidate-01
node scripts/public-release.mjs validate artifacts/public-releases/candidate-01
```

脚本要求系统可执行 `bwrap` 与 `xelatex`，在源目录构建 API 与 Next；API 依赖通过 pnpm deploy 安装到候选目录。输出目录必须是新目录，存在时拒绝覆盖。最终 manifest 包含 release 内每个文件的相对路径、长度、SHA-256、Node 主版本、Git HEAD、dirty 标记和对未跟踪源变更的摘要。脚本不会把工作树复制进 release。发布之前，应先将 `git status` 收敛到明确审查过的改动并保存归档哈希。

不要在当前 Windows `.next` 上手工补 `standalone/server.js`。目标机 Node 与 Next 版本、目录结构和 native module ABI 必须来自同一个 Linux build。

配置文件准备好后，在 Linux release 环境上执行只读检查。该命令用 Node 的 env parser 读取文件，再直接调用此 release 的 API public guard，不创建数据库、不启动监听、不发邮件、不调用模型；输出不回显配置和路径：

```bash
node scripts/public-release.mjs drycheck \
  /opt/career-agent/releases/candidate-01 \
  /etc/career-agent/api.env
```

只能通过系统安全随机数生成真实邀请、AES key、SMTP 与 provider 密钥；值放在 `/etc/career-agent/api.env`，root owner、0600 权限。示例密钥不能用于部署。SMTP 端口限定为 465/587，其中 587 使用 STARTTLS。所有安全 key 的备份放在独立受控位置，不与 SQLite/源代码一起入库。

```bash
umask 077
openssl rand -base64 32                 # API credential encryption key
openssl rand -hex 24                     # each invitation code; issue individually
install -o root -g root -m 0600 /secure-source/api.env /etc/career-agent/api.env
```

示例仅作为格式参考：[public API env](../deploy/public/api.env.example)。该文件里是假的占位内容，必须完整替换；它不是密钥生成脚本。`OPENAI_API_KEY` 属于服务端公用预算。浏览器和 Web systemd 单元不接触该 key。

## Host files

- [API systemd unit](../deploy/public/systemd/career-agent-api.service)：认证/Run 两库写在 `/var/lib/career-agent`；单服务用户；仅为 API 开写权限。
- [Web systemd unit](../deploy/public/systemd/career-agent-web.service)：只启动 Next standalone；不读 API env。
- [Nginx HTTP rate-limit zones](../deploy/public/nginx/http-security.conf)：必须从 Nginx `http {}` 上下文包含。
- [Nginx site](../deploy/public/nginx/resume.example.com.conf)：把示例域名及证书改成已拥有的域名；将 proxy headers 文件安装到模板引用的 Nginx snippet 路径。

示例通过 `RESUME_AGENT_GLOBAL_WORK_RATE_LIMIT=100` 和 `RESUME_AGENT_GLOBAL_WORK_RATE_WINDOW_MS=86400000` 设定跨账号工作请求上限。低于上限表示 API 接受这类工作请求；它不预测或保证该请求会消耗多少 token。重置这两个值须结合服务容量与实际 provider 用量观察。

主机安装顺序：先申请证书并确认域名，再创建受限 `career-agent` 用户与加密且持久的 data/cache 目录；安装 bubblewrap、XeLaTeX/CJK 字体、Node 24、Nginx；安装 release 到新的 `/opt/career-agent/releases/<id>` 真实目录；安装 env 和 unit；启动候选服务；`nginx -t`；确认 API/Web 监听为 loopback、认证打开、邀请码模式生效；最后才切换域名流量。配置里若开启 `ProtectSystem=strict`，只给 `/var/lib/career-agent` 和 `/var/cache/career-agent` 写权限，不要用通配授权 `/opt`、`/etc` 或用户家目录。

在生产 systemd sandbox 中，别增加 `MemoryDenyWriteExecute`，它和 Node/V8 JIT 冲突。不要把 API key 写到 `NODE_OPTIONS`、`NEXT_PUBLIC_*`、命令行参数、浏览器 local storage、release manifest 或日志。

发布前检查 `bwrap` 是否能在 `career-agent` 用户的真实 systemd restrictions 下创建 namespace 并限制网络；仅在 shell 里运行成功不足以验收 unit。把 XeLaTeX/字体 cache 预热放在受限临时目录内；API 不可绕过 `RESUME_AGENT_PDF_MODE=isolated` 回退到宿主 compiler。

## Offline checks and network smoke

本机测试不读取真实 `data/` 或 `.env.local-app`，也不连真实 provider。部署 smoke 只发送两个公开 GET：`/healthz` 和 `/v1/capabilities`。它要求 production auth enabled、注册为 invite、SQLite、provider configured 及 `Cache-Control: no-store`，但不会提交假账号、简历、PDF、注册、密码重置或运行任务，因此不会产生模型账单：

```bash
node scripts/public-release.mjs smoke https://resume.example.com
```

`node --test scripts/public-release.test.mjs` 使用临时目录和内存响应验证 artifact 哈希篡改、dotenv/SQLite 泄漏拒绝和 HTTPS smoke 的请求形态。它不替代跨用户授权、Cookie/SameSite、邮件、真实 Next rewrite、reverse proxy cache、systemd namespace 或真实 PDF sandbox 演练。

## Backup and recovery

Run 与 Auth 是两个 SQLite 数据库。取一致性备份前先停 Web/API，确保 worker 不在写任务；备份两个库、SQLite WAL/SHM（服务停稳后通常已 checkpoint），连同备份时间、release manifest 哈希和 SQLite integrity check 结果放入加密归档。credential AES key、邀请码、SMTP/provider 凭据按各自的 secret rotation plan 单独托管。不要把未加密主数据库复制到一般对象存储或 Git。

恢复时使用新目录和新文件名解密，先验证归档签名/哈希、两库 `PRAGMA integrity_check`、schema 版本、Web/API owner 与权限，再只启动 loopback，做脱敏只读 health/capabilities 检查。数据库迁移必须先备份；如果不能确认 provider 主密钥能解密 credential vault，就停在维护态，不生成空的新 credential key 覆盖原数据。

release 采用不可变版本目录与 `current` symlink；切换前解析旧 `current` 的真实路径并保留旧 release。不得对 symlink 本身执行 `cp -a` 作为备份。新版本失败时先停止新 unit，再把 `current` 原子切回已验证 release；若数据库 schema 已前进，只有经过兼容性验证的旧 release 才能复用升级后数据库，否则先按恢复演练建立独立恢复目标。

## 未关闭的发布门禁

以下结果仍未获得目标机器证据：

- 从 Linux release assembler 生成并启动 API + Next standalone；manifest 校验与真实文件树一致。
- 用新临时加密数据盘验证两个 DB 的权限、备份恢复、重启挂载和破坏恢复。
- 真实反代下注册邀请码、密码重置邮件到达、secure HttpOnly cookie、登出/撤销与两用户数据隔离；本轮只对静态模板和 guard 做契约检查。
- 在真实 systemd unit 下审查公开端口、Nginx auth rate-limit、large upload、服务器缓存与不可信文件导出。
- XeLaTeX namespace/network/filesystem denial、CPU/内存/timeout、输出 PDF 抽取和失败 cleanup 的真实子进程验收。
- 用户可删除自己的完整账户资料；目前只支持已完成/失败的单条 Run 删除和个人档案清理，需要公布保存期和完成账户删除流程。
- Provider 全局预算是生成/对话/版本渲染等工作 API 请求的跨账户请求数，不是精确 token/金额预算或紧急停机断路器；需以真实 provider 用量做运营监控。

目标域名、主机登录凭据、外部 provider 账号和正式 SMTP 均不属于本地可推断的事实。模板可以审查，部署 target 必须后续单独确认并按完整 production smoke 逐项验收。
