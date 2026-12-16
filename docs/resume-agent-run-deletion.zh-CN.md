# RA-024：删除终态简历定制 Run

> 状态：Implemented for development；聚焦后端与存储验收通过。范围：删除单个已完成或已失败 Run 的请求、检查点、输出、用户版本和 durable queue 行。账户删除、整库加密、保留期和备份擦除属于不同生命周期，本功能不覆盖。

## 用户结果与调用链

用户能从自己的历史记录中删除已完成或已失败的定制任务及其产物。复用当前所有权边界：

```text
DELETE /v1/runs/{id}
  → session authentication
  → AuthService.isRunOwner(user, id)
  → ResumeAgentRunService.deleteRun(id)
  → RunStore.deleteTerminalRun(id)
  → release the owner mapping after the RunStore commit
```

公开响应不区分其他账户的 Run 和不存在的 ID（`404 run_not_found`）。活动阶段、排队、等待用户回答、失败后仍有 durable task 等所有未确认静止的状态均返回 `409 run_not_deletable`。本接口不会试图取消一个已经发出的模型调用，也不会把没有确认的取消说成已完成。

## 状态与数据契约

- 仅 `completed` 与 `failed` 是可删除的终态；`needs_input` 等待用户，不能删除。
- SQLite 在一个 `BEGIN IMMEDIATE` 事务里读取并检查状态、检查是否仍有 task、插入不含正文的 Run ID 墓碑，再删除 Run 行。外键级联删除 prepare/complete task。
- 一旦删除提交，正常 CAS 只会 `UPDATE` 已有行，不会插入缺失 Run；墓碑也拒绝将来重复使用同一 ID 创建新任务，防止迟到写入碰到重用的 revision 0。
- 删除后读取 Run、版本列表和版本正文均为 404；重复删除对不存在对象返回 404，效果仍是无数据保留。
- Auth ownership 数据库与 Run SQLite 是两个独立事务域。先提交 Run 删除，再释放 owner mapping；进程恰好在两者之间退出时，重试由 RunStore 返回“已不存在”，再完成 owner 清理。这个过程不会重新暴露 Run 正文。
- 内存 RunStore 实现相同的 terminal-only、墓碑、CAS no-resurrection 行为，以便本地无状态/测试调用不扩大接口语义。

## 证据与历史研究缺口

继承的 `DurableRunStore` 有 revision CAS、task lease 与带 task generation 的 fenced CAS；SQLite 任务表以 Run 外键 `ON DELETE CASCADE`。当前没有 Run 删除方法或 DELETE API，且版本列表/用户版本都保存在 Run 的 `record_json` 内，因此删除仅从 UI 历史记录隐藏是不充分的。

本切片回填原 Run 生命周期缺失删除契约的历史研究缺口。关键反证是排队/租约中的任务、HTTP 请求可能已离开本机；不尝试在删除请求里宣称撤销供应商请求。源状态和数据库任务行是删除判定的权威来源，浏览器显示状态不能放行。

## 功能证据台账

| ID / lifecycle | 用户结果 | Delivery | 当前证据覆盖 | 历史缺口 | 验收与剩余边界 |
| --- | --- | --- | --- | --- | --- |
| RA-024-A terminal classification | 只有 completed/failed 可删除 | Implemented | Covered for in-memory/SQLite | Backfilled | queued、needs_input、非终态、终态但有未确认任务返回 409 |
| RA-024-B atomic store delete | 已删除正文不再读到，重启不复活 | Implemented | Covered for local SQLite lifecycle | Backfilled | 数据库事务检查 terminal/task、删除 payload、保存 id-only 墓碑；CAS 不能补回或重用 ID；关闭重开仍不可读 |
| RA-024-C account boundary/API | 仅 owner 可删除 | Implemented | Covered for loopback HTTP | Backfilled | Owner 204；未登录 401；越权与 unknown 404；busy 409；RunStore 先提交后单独清理 auth owner 行 |
| RA-024-D history UI | 用户能审阅确认后删除历史 | Implemented in development | Covered by agent-web suite | Backfilled | 删除动作确认弹窗；204/404 从本地列表清理；409 保留执行中任务并提示稍后再试 |

RED→GREEN：先新增终态/墓碑与迁移断言，第一次运行按预期因缺少 `deleteTerminalRun`、schema 仍为 v2 而失败；随后实现内存 store、SQLite schema v3/事务、RunService、API 路由和确认弹窗。聚焦存储 **84/84**、认证/API **72/72**、本地数据库 doctor/备份 **14/14**、公开部署 admission 与 PDF 配置判定 **26/26**、server admission case **2/2** 均通过；前端已运行全套 `agent-web` 测试通过。`pnpm agent build`、`pnpm agent-api build`、Agent API TypeScript 检查和 11 个受影响 TypeScript 文件的 Biome check 均通过。单项测试套件的次数彼此不相加为全仓测试统计。

## 风险、恢复和不变量

- 409 是可重试边界：用户稍后刷新最新 Run，只有 terminal 且所有后台 task 已 ack 后才能再删。
- SQLite 删除与 auth ownership cleanup 不原子。owner cleanup 失败不能回滚已删的内容；同一用户重试时清理残留 mapping。若响应丢失且 owner mapping 已删，用户看到 404；删除结果仍然成立。
- SQLite tombstone 只保留随机/不透明 Run ID，不含删除时间或其他用户内容；删除后的 Run 行不保留 request、checkpoint、source evidence、answer receipt、resume、artifact 或 task payload。
- 已发送至 Provider 的输入、浏览器已下载文件、操作系统备份或已有外部日志不在 RunStore 删除事务内；这些数据需各自的生命周期政策，不能谎称远端擦除。

## 验收方法

1. RED：SQLite/in-memory 缺少删除接口；HTTP 未知 DELETE 当前返回 404 not_found；构造 needs_input 和仍有 task 的 terminal fixture 以证明保护条件。
2. GREEN：终态删除运行及所有版本/task；snapshot、source、checkpoint、artifact markers 不再从数据库找到；重开数据库仍为 absent。
3. 对抗竞态：旧 revision CAS 在删除后失败；旧 Run ID create 被墓碑拒绝；active lease/待重试/needs_input 并发仍 409；删除与 worker acknowledge 不会留下孤儿 task 或正文。
4. 两账户 HTTP：owner completed/failed 得 204；anonymous 为 401；other account/unknown 均为同一 404；owner active/waiting 得 409；删后 Run/versions 404。
5. 验收证据限于代码测试、隔离临时 SQLite 和 loopback API；不表示供应商取消、完整账户擦除、备份过期或生产集群验收。
