# RA-036：简历任务的账号加密存储

日期：2026-11-14。状态：Implemented for development；Auth层已验证，完整任务恢复仍以API/UI整体验收为准。

## 用户结果与设计边界

简历制作任务需要在刷新或服务重启后继续保留文字材料、对话、补问与待审提案。任务状态必须独立于已确认简历：保存一轮对话不能让被岗位匹配引用的简历 revision 漂移，也不能借一个虚构岗位使用 JobStore。

现有 `AuthService` 的学生简历及岗位会话存储提供可复用的实现依据：AES-256-GCM、keyring、独立AAD、事务与乐观revision、owner外键。当前没有通用的加密文档接口，本切片新增独立任务表和窄方法，复用已有封套helper；任务JSON结构、材料字符与历史条数由任务store验证，Auth层只处理有界opaque UTF-8 payload。

## 契约

- `readStudentResumeTask(userId)`：只有没有记录时返回 `null`，否则返回 `taskId`、`revision`、ISO创建/更新时间与解密payload。
- `putStudentResumeTask(userId, payload, expectedRevision)`：CAS成功返回saved document；不匹配只返回当前revision，不泄露当前payload。
- `clearStudentResumeTask(userId)`：原子写入加密JSON `null` 并递增revision；无记录也建立revision 1的墓碑。任务ID保持，revision永不归零，旧在飞结果不能在清除后重新创建旧任务。
- payload非空、无NUL、UTF-8字节最多1 MiB；Auth层不代替任务JSON校验。
- ciphertext AAD绑定独立schema、owner、task ID、key ID及revision。篡改owner/任务身份/revision不能被当作有效明文。
- 表与现有账号存储位于同一数据库，owner外键删除时级联；新增表沿现有幂等CREATE，不重写已有业务行。

## 实施前证据台账

| ID / 生命周期 | 用户结果 | 交付 / 覆盖 / 历史 | 依据与决定 | 验收 |
| --- | --- | --- | --- | --- |
| RA-036-AUTH-READ / 保存与重开 | 私有任务重开后可继续，其他账号不可读 | Implemented / partial / backfilled | 已复用AES-GCM helper/keyring并实现独立AAD和任务表 | 账号隔离、文件重开、无明文、key rotation、错误key和7类篡改、密文大小检查通过；实际账号部署另验 |
| RA-036-AUTH-CAS / 并发保存 | 迟到提案不覆盖新任务 | Implemented / partial / backfilled | BEGIN IMMEDIATE、revision CAS及签名revision，独立于canonical draft revision | 双连接同revision仅一次成功、旧revision冲突元数据、失败回滚、公共put的null/undefined revision拒绝通过；API在飞场景另验 |
| RA-036-AUTH-CLEAR / 清除与在飞返回 | 清除后旧请求不复活素材或候选 | Implemented / partial / backfilled | 加密null墓碑递增、taskId保持；不可读旧密文可主动清除 | 无记录清除、重复清除、重开后旧revision 0/旧活跃revision重放拒绝通过；浏览器清除与迟到回包另验 |

## 验证范围

本切片只使用`:memory:`或D盘临时合成数据库、假加密key和虚构任务内容。没有打开真实用户库，没有调用模型，没有提交、推送或部署。Auth方法的单测不能代替完整浏览器恢复、材料权限或Agent效果验收。

## 实施与RED/GREEN

1. 初轮三个用例先因缺少Auth方法全部失败，复现“没有独立任务存储”：owner与canonical revision隔离、加密重开/轮换、清除墓碑。实现后3/3通过。
2. 扩展到16项时捕获一处边界：一个用测试key签名的超大密文仍能被读回。加入解密前的密文长度上限后16/16通过，不依赖解密后再分配/检查整个payload。
3. 单独复现公共 `put` 传入null revision被当作内部clear语义，从而绕过CAS。公共方法加入数字revision检查；null只留在私有clear写入路径，新回归通过。
4. 最终新切片17项与原Auth 50项组合，**2文件67/67通过**。包括AES封套篡改owner/task/revision/key/nonce/ciphertext/tag、错误/缺失key不覆盖旧数据、恰好1MiB UTF-8边界、双连接CAS、清除后重开、未知账号FK失败回滚和删除账号级联。

```powershell
. 'D:\yamlresume\.tmp\resume-delivery-20261114\env.ps1'
pnpm agent-api test src/auth.test.ts src/auth-student-task.test.ts --maxWorkers=1
pnpm --filter @yamlresume/resume-agent-api exec tsc --noEmit --tsBuildInfoFile D:\yamlresume\.tmp\resume-delivery-20261114\cache\auth-task-api.tsbuildinfo
pnpm exec biome check packages/resume-agent-api/src/auth.ts packages/resume-agent-api/src/auth-student-task.test.ts
```

组合日志：`.tmp/resume-delivery-20261114/logs/auth-task-auth-regression.log`；分阶段RED/GREEN日志同目录，均仅合成数据。类型检查、scoped Biome和限定文件 `git diff --check`通过。未构建或重启主流程，由主代理统一集成；未把本切片单测称为真实用户的跨重启Agent恢复验收。
