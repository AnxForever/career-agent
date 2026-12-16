# 公开邀请测试版的共享工作配额

## 问题与决定

账号级配额限制单个用户，但服务使用同一把服务器端模型 Key。多账号可以绕开单用户阈值，因此公开邀请测试版还需要一个与账号总数无关的准入上限。

每个账号的现有限额保持不变。`RESUME_AGENT_DEPLOYMENT=public` 时，另加共享 SQLite 时间窗，默认 100 个获准的模型工作请求 / 24 小时。可配置 `RESUME_AGENT_GLOBAL_WORK_RATE_LIMIT` 和 `RESUME_AGENT_GLOBAL_WORK_RATE_WINDOW_MS`；这两个整数有上限和最小时间窗校验。非公开运行不启用共享配额。一个“获准请求”可能产生多次模型调用或 token，**不是消费金额上限**，也不是 exact model call 限额；预算需要按模型使用和供应商账单监控单独管理。

计数器在 Auth SQLite 中用单例主键存放，不关联用户，因此删除账号不会清空总额度。`BEGIN IMMEDIATE` 在同一个数据库事务里读取账号与共享窗口：只有两者都可用时才同时加一。任何拒绝都不消耗另一层额度。该事务跨多个 API 进程竞争同一个 SQLite 文件仍只有一个赢家；数据库损坏或不可写时失败关闭，由现有稳定 storage 错误路径处理。

账号窗口和共享窗口可采用不同的时间长度。请求被拒时 `Retry-After` 等待所有当前阻断它的窗口均重置；此响应没有暴露全局剩余额度或计数。既有回归断言单个账号窗口的错误和重启语义保持不变。

## 台账与验证

| ID | 生命周期 / 结果 | 风险与证据 | 覆盖 |
| --- | --- | --- | --- |
| RA-024H-1 | 多账号同时请求共用最后一个总额度 | 同一 SQLite 多连接 `BEGIN IMMEDIATE`；仅一个成功 | Shared limit race; restart persistence |
| RA-024H-2 | 每账号被拒时不消耗全局预算 | 两道门都先读，拒绝时零写入 | 单账号达到上限后新账号仍能用剩余的 shared slot |
| RA-024H-3 | 全局额度耗尽时不消耗新账号的额度 | shared window 为上限，账号计数保持 | denied account retains quota and becomes admissible after shared reset |
| RA-024H-4 | 局部运行保持原始默认行为 | 未配置 `public` profile 时不创建/消耗共享 bucket | settings/parser test |

交付状态和当前测试结果会由实现者在完成后填写；单元/SQLite集成通过不证明token/费用限额或真实服务过载行为。
