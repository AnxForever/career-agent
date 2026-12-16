# RA-036：学生简历任务的服务端状态

2026-11-14，本机开发级实现。本轮用户要求持续整理自由材料、主动补问与提案，刷新后仍可继续；浏览器内存会话不足以承担这个任务。HTTP/存储与合成模型验证已完成，主代理的真实浏览器与模型质量验收另记。

## 研究与取舍

当前`StudentResumeDocumentStore`只存最终/编辑中的简历草稿，其revision被岗位匹配引用；每轮聊天写进draft会制造错误的内容修订。现`JobStore`的assistant会话有加密、CAS、租约与取消，但强绑定真实岗位与简历版本，学生起稿没有岗位，不应造一个假岗位。

新增独立的`StudentResumeTaskStore`。本地与现有学生简历共用数据库文件但使用独立表；认证模式由AuthService独立加密表、AAD与adapter处理，复用既有密钥环，不创建第二套认证。服务端持有消息、提案和材料来源；客户端只有GET恢复与现有用户输入接口，不允许PUT伪造assistant结果。

任务记录包含taskId、单调revision、绑定简历revision/SHA-256、goal/history、文本材料及图片需重传元数据、pending response/nextQuestion和状态。历史最多64条，每条4000字符；最多12材料、50000材料字符；整个JSON UTF-8不超过1MiB。超限明确返回，不偷偷丢弃材料。图片原字节不持久化，跨轮保留文件标签和需重传标记。

状态数据与简历revision独立。GET按当前owner已保存稿校验绑定，稿变化时只返回历史/材料，pending提案标stale且不再可采纳。用户新的消息可以在最新稿上继续。相同requestId/fingerprint的成功重试可回放，不重复模型工作；同ID不同内容拒绝。

清除不是物理删除task行：写入null tombstone并递增revision，即使从未有记录也建立屏障。请求在读取/解析材料之前捕获task revision；开始和完成都用CAS，删除或并发修改后的旧请求不能重新写回。简历删除先使任务失效，再删除草稿。请求中断保留已接收的消息/文字材料，运行结果不伪称完成。

## 生命周期证据台账

| ID | 用户结果 | 实施前状态 / 覆盖 / 历史 | 验收 |
| --- | --- | --- | --- |
| RA-036-STORE | 重启仍能读会话和文字材料 | Implemented / partial / backfilled | 真实API关闭/同配置重开GET相等、本地SQLite重开、Auth加密封套、owner隔离、payload预算；长期运行另验 |
| RA-036-CAS | 并发/清除不会复活旧提案 | Implemented / partial / backfilled | 初始0与已有revision冲突、null tombstone、HTTP模型迟到409不复活；后台多主机另验 |
| RA-036-RESTORE | 刷新后恢复待问/待审状态 | Implemented / partial / backfilled | GET安全投影、绑定稿变化stale、history与material保留；真实浏览器另记 |
| RA-036-CONTINUE | 上传后补问可继续引用材料 | Implemented / partial / backfilled | HTTP新消息仍有前轮材料；原图片字节不再持久，需重传可见，稳定ID重传不重复计预算 |
| RA-036-INPUT | 服务端记录用户与agent操作 | Implemented / partial / backfilled | 初始兼容输入只采纳用户角色，既有Task历史为准；同key回放/异内容拒绝、请求中断不伪成功 |

完整后台租约接管、原始文件长期存储、多主机任务调度不由本切片自动宣称完成。运行验收使用隔离合成数据库，绝不迁移、清理或覆盖用户现有数据。所有产物与缓存均在D盘。

## 实际验收记录

代码：`student-resume-task-store.ts`提供Memory/SQLite/Auth adapter；`student-resume-task.ts`负责begin/finish/interrupt、幂等指纹、安全投影和当前稿检查；`server.ts`在读请求体前捕获task版本，接入GET、统一Agent消息和材料、删除及Runtime关闭。认证加密实现与17项专门回归见[Auth任务记录](career-agent-resume-task-auth.zh-CN.md)。

接口：`GET /v1/resumes/task`返回任务元数据、history、当前可用response、status、材料文件标签/字符数/需重传标记；不返回缓存的材料全文或图片原字节。稿变化时`stale:true,status:stale,response:null`，旧提案不能作为新稿结果。`intent:'agent'`和显式`compose`使用持久任务；旧缺省/`collect`保持原直接采访兼容合同。不给客户端提供任意PUT任务或assistant结果的接口。

本轮发现并修复的具体问题：

- 重复history ID会让来源有歧义；Memory/SQLite两条RED断言后加唯一性校验，13项存储回归通过。
- runner clarify可没有旧`nextQuestion`，风格建议可没有候选；若只按旧字段推状态会误写completed。先复现两条失败，再让任务优先保留`agent.needs_input/needs_review`。
- 模型失败后同文件重传不能把30k文字翻倍或把12源变24源；内容摘要ID、提取和task按ID合并有三条RED→GREEN与HTTP复证。同名不同内容不合并，图片新字节只用于本轮。
- 清除先写递增null tombstone，正在模型中的旧请求完成返回409且GET仍null，不回填历史/材料。

后台运行使用120秒操作有效窗，大于统一runner的90秒总预算；窗口后状态可见为interrupted，必须由用户显式继续。请求正常取消/连接中断时保留已收到的文字输入与材料，标interrupted；不自动重发未知结果的模型调用。此处不是通用后台租约/多worker接管。

最终focused验证为4文件50项：材料HTTP19、提取8、task store14、task lifecycle9。运行命令：

```powershell
. 'D:\yamlresume\.tmp\resume-delivery-20261114\env.ps1'
pnpm agent-api test src/student-materials.test.ts src/student-materials-http.test.ts src/student-resume-task-store.test.ts src/student-resume-task.test.ts --maxWorkers=1
pnpm agent-api exec tsc --noEmit --incremental --tsBuildInfoFile D:\yamlresume\.tmp\resume-delivery-20261114\cache\materials-api.tsbuildinfo
```

证据在`.tmp/resume-delivery-20261114/logs/task-material-integrated.log`、`task-runtime-restart.log`、`task-store-red.log`、`task-store-green.log`、`task-lifecycle-red.log`、`task-lifecycle-green.log`与`task-retry-material-{red,green}.log`。Runtime测试在D盘临时SQLite中完成首次附件-only上传、GET会话/待问结果、关闭API、同配置重开、再次GET完全相等；没有迁移真实数据库，没有调用真实模型。
