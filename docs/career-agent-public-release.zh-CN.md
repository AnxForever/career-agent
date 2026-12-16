# Career Agent 单机公开测试版：RA-024

日期：2026-10-26。用户明确将本轮目标从本地单用户收尾改为“优先做成可公开部署的服务”。本轮授权覆盖开发、隔离验收和部署包准备；目标主机尚待确认，不据旧部署文件修改线上服务。

## 产品范围与当前事实

第一版沿用已经实现的“导入材料和 JD → 必要追问 → 定制 → 证据/Diff 审阅 → 用户版本 → 对应导出”，新增公开部署所需的账号边界、数据清理、编译隔离和可复核交付。使用单机 SQLite、服务器端统一配置的模型以及邀请注册。凭证库的用户 Key CRUD 尚未接入实际模型路由，因此不提供误导性的 BYOK 配置入口。

邀请制只用于限制首轮共享费用和试用范围，不等于邮箱已验证、付费产品或无限开放注册。暂不扩展岗位抓取、学习规划、顶层自治 Agent、多主机 worker、计费或真实求职内容质量保证。长期产品路线仍由 RP-000–006 分别跟踪。

## 基线与研究

基线分支 `codex/career-agent-usability`，HEAD `31ecd95`。包含大量既有未提交的 RA-020/021/022/023 改动；这些功能不是本轮新写。开始时记录了本地差异与未跟踪文件 hash，存于忽略目录 `.data/public-service-20261026/`，不包含个人运行数据库。本轮不重置、提交或推送这些改动。

本地证据：`docs/resume-agent-product-roadmap.zh-CN.md`、RA-016 认证设计、RA-019 单账号限流、RA-021/023、现有 `deploy/` 和实际源码。旧线上部署记录表明应用层 auth 曾被关闭、依靠 Nginx Basic Auth；不能将它继承为当前公开多用户服务的验收。

主要官方依据：

- [systemd 执行隔离](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)：服务进程文件系统/权限隔离不能自动替代不可信编译器的独立沙箱。
- [Bubblewrap 上游](https://github.com/containers/bubblewrap)：使用明确允许的挂载、命名空间和环境配置构造沙箱；隔离强度取决于实际参数与宿主能力，不能只检查二进制存在。
- [OWASP 会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)：保留服务端可撤销的不透明会话，避免私人响应缓存以及会话凭据日志。

对安全修改采用 Deep 深度：检查输入、权限、生命周期、并发、日志、费用、存储、恢复和部署。对没有重新验证的能力保留 Partial，不用旧测试总数宣布生产就绪。

## 分项证据台账

| ID | 用户结果及生命周期 | 当前证据/历史缺口 | 决定 | 验收与失败边界 | 状态 |
| --- | --- | --- | --- | --- | --- |
| RA-024A | 公开进程启动前拒绝不安全配置 | 旧入口允许 auth disabled、无邀请、无 SMTP、宿主原生 TeX；继承缺口 | 单独 `RESUME_AGENT_DEPLOYMENT=public`，在开库和恢复任务前验证 Linux、HTTPS、loopback、鉴权、持久库、强邀请码、邮件和隔离 PDF | 错误不回显配置；本地原生入口保持独立；静态通过不等于域名、邮件、模型、沙箱真实可用 | Implemented / partial / backfilled |
| RA-024B | 密码重置和私有请求不泄漏到日志/缓存 | 默认 logging adapter 曾输出邮箱和 bearer reset URL；私有 Run/profile 未统一 no-store | 默认邮件端口只记录未配置；公开版必须有 SMTP；STARTTLS 不允许降级；所有 API 响应 no-store | 测日志不含地址/token/URL/到期信息；成功和失败响应均禁缓存；邮件送达另验 | Implemented / partial / inherited-unassessed |
| RA-024C | 用户删除自己的终态定制及版本产物 | profile DELETE 不删 Run；缺 Run 删除生命周期 | 仅 completed/failed 且无 durable task 的 Run 可删；事务校验与 tombstone 防止旧写入恢复 | 当前 owner 可删、越权404、活动409、重启和晚到 CAS；两 SQLite 不是一个分布式事务；备份/已下载文件不承诺同步擦除 | In progress / gap / inherited-unassessed |
| RA-024D | 不可信 PDF 编译不接触宿主秘密和网络 | 原生临时目录/no-shell/timeout 不能证明系统隔离 | Linux Bubblewrap 独立允许挂载、清空环境、禁网、有界编译，无宿主回退；本地 native 独立 | 正常中英文 PDF + 敏感 sentinel/环境/网络/写入拒绝探针；缺能力显式失败 | In progress / gap / inherited-unassessed |
| RA-024E | 注销与删除结果可确认，不显示虚假成功 | logout 未检查 ApiResult；历史没有服务端删除入口 | 失败保留身份并给重试；删除显式确认，成功后同步所属身份索引/当前工作台 | 网络失败、204、404、409；不同身份/后端与迟到响应隔离 | In progress / gap / inherited-unassessed |
| RA-024F | 操作者有可核对的单机发布/回滚工件 | 旧部署 Basic Auth、硬编码历史域名，Windows build 不等于 Linux standalone | 新 `deploy/public/` 与 source/build manifest；禁止混入 .env、个人数据与私有 trace；同时覆盖 Run/Auth 库和外置主密钥的备份说明 | 构建存在性、源hash、秘密路径排除；Nginx/systemd/HTTPS/邮件/远端恢复需目标主机验收 | In progress / gap / inherited-unassessed |
| RA-024G | 内容质量、账号生命周期和运维可诚实评估 | 只有小样本真实模型与既有受控测试；未实施整账号删除；Run SQLite 未加密 | 不将这些缺口包装成通过；邀请测试版使用说明明确保留、TLS、磁盘权限及备份责任 | 不宣称真实求职命中率、完整账户注销、数据库加密、多机配额或全面合规；正式扩大开放前再补证 | Existing / partial / inherited-unassessed |

RA-024A 的台账在 RED/GREEN 后补记：初始 RED 为模块缺失，随后 25 个配置/日志边界用例通过，另 8 个 SMTP 用例通过；不是最初已有研究。RA-024B 的缓存修正待通过真实 HTTP 用户边界回归后更新覆盖。

## 本轮实现与验证记录

此处随真实结果更新。阶段测试计数保持各命令独立，不能相加冒充去重全仓总数。模型假服务、合成材料与真实模型质量分别记录。任何生产切流先形成可复核 release、备份与回滚路径，再确认具体目标。
