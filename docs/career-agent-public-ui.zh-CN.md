# 公开服务的账户退出与运行删除

日期：2026-10-26。范围是登录浏览器的安全退出和用户主动删除一条定制运行，服务端所有权及状态判断为最终裁决。按用户已选择的公开邀请制试用服务推进；不添加个人 Provider key 页面。

## 证据台账

| ID | 用户结果 / 生命周期 | 当前证据与缺口 | 方案与失败边界 | 状态 / 验收 |
| --- | --- | --- | --- | --- |
| PUI-LOGOUT-01 | 注销后确认服务端会话已撤销，浏览器不再以旧身份显示数据 | `AppShell.logout` 原先忽略 `client.logout()` 的 `ApiResult`，任一失败都切到匿名 UI；认证端点返回 cookie 清除结果，前端不得把失败或未决请求报告成成功 | 仅成功接收服务端 logout 结果后清本机瞬态身份并显示登录页；明确失败时保留身份，显示可重试错误；请求结果不确定时不声称完成 | Implemented / 337 front-end tests pass |
| PUI-RUN-DELETE-01 | 用户确认删除后，服务端与该账户本地索引不再提供该次定制 | 历史页原先仅能打开记录；索引按 backend/user 隔离；后端 DELETE 契约：204 删除或幂等已不存在，409 `run_not_deletable` 表示运行尚未到可删状态，404 `run_not_found` 表示服务端无此运行或无权限 | AlertDialog 独立于“打开运行”按钮。正文说明只删这次定制及版本/产物，不删账户与个人档案；仅 204 或 404 清理目标身份索引，409 保留并说明任务结束后重试；删除当前打开运行时丢弃未保存复核并回到历史 | Implemented / 337 front-end tests pass; server route coverage is separate |

### 重要状态边界

- 历史卡片中的状态只是浏览器索引最后一次观察值，可能过期或缺失。UI 不根据缺失状态推断运行已完成；服务端只允许 `completed` / `failed` 删除。
- 409、网络失败和其他服务端错误都保留本地索引，避免网络故障造成“看起来已删、服务端仍在运行或仍存有资料”的状态。
- 404 只删除请求用户和当前 backend scope 中对应的元数据条目。该响应合并了不存在与无权两种情形，不显示 run 正文或泄露所有权信息。
- 用户确认删除后，如服务端明确返回 204，则一并删除服务端保存的整条运行、其版本与导出物。账户、个人档案和其他运行都保留。服务端负责原子删除与活动任务检查。
- 注销错误时保留当前身份与页面状态，方便重试；不能只切换本机 UI 并让存活的 HttpOnly cookie 重新认证。

### 代码与验证证据

实现位于 `packages/agent-web/src/components/shell/app-shell.tsx`、`packages/agent-web/src/components/launcher/run-history-view.tsx`、相邻测试、API client 与本地运行索引。服务端契约是 `DELETE /v1/runs/{id}`；204、404 `run_not_found`、409 `run_not_deletable`。RED→GREEN 定向验收覆盖注销失败重试、危险操作确认、409 保留历史、404 清理本地索引和 backend/user scope 隔离；完整 `pnpm agent-web test --maxWorkers=1` 为 **31 files / 337 passed**，`pnpm agent-web exec tsc --noEmit`、9 个分配源文件的 Biome check 和 `git diff --check` 通过。行为测试使用合成 API/组件，并不代表线上删除或全服务部署已经启用。
