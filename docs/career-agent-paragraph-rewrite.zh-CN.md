# 段落级 AI 修改与工作台重设计：RA-025

日期：2026-10-27。交付状态：Planned。当前证据：Partial；历史缺口：reopened-by-change。

## 用户结果与范围

用户已有明确授权：先完成段落级 AI 修改，支持原文/建议对比、接受、撤销，并自行测试完整流程；同时重新设计界面布局，前端使用开源组件，参考用户 GitHub Stars 和经 Ego 读取的 Twitter 书签。沿用当前工作区，不覆盖 RA-020–024 的既有未提交改动，不提交、推送或部署。

本切片覆盖已完成 Run 的简历简介、工作/项目等受支持文本段落：选择段落 → 输入修改要求 → 生成建议 → 对比 → 接受到内存草稿或放弃 → 撤销 → 明确保存用户版本 → 对应版本导出。模型建议不自动保存，不修改身份/日期字段，不将用户修改重新认证为原模型评分。

## 研究基线

- `workflow/agent.ts` 的 chat 仅返回回复，不操作已完成 Run；`resume-review.tsx` 通过用户手改 YAML 保存版本。
- 现有 Run owner、账号/共享工作准入、版本 CAS、确定性重渲染是复用边界；不新增平行身份或版本存储。
- Teal 官方 resume-builder 页面公开说明定向 summary/bullet 改写、选择经历、版本和版式调整；Rezi 官网提供 bullet writer 和分项反馈。仅作为功能模式参考，不采信效果宣传。
- 组件与书签研究、具体开源来源和设计决定在查证后追加；书签仅记录方法摘要与公开链接，不复制私人列表或账号信息。

## 功能证据台账

| ID | 用户结果 / 生命周期 | 当前证据与决定 | 失败 / 验收 | 交付 / 覆盖 |
| --- | --- | --- | --- | --- |
| RA-025A | 指定当前段落获得有依据的修改建议 | 新建窄接口，限定可写文本路径、输入/输出长度，复用 LLM 结构化校验；可信 Run 提供 JD 与证据，模型不能直接写回 | 非 owner、非 completed、非法路径、原文不一致、模型畸形/超时、无依据数字与事实；错误脱敏 | Planned / Gap |
| RA-025B | 原文与建议清晰对比，用户决定接受/放弃 | 返回建议而非新版本；沿用开源 UI primitives；重复点击、迟到结果和段落变更不能覆盖当前草稿 | 请求中、错误重试、空结果、切换版本/Run/unmount；对比可键盘访问 | Planned / Gap |
| RA-025C | 接受后可撤销，明确保存后版本/导出一致 | 每工作区内存编辑历史；接受不自动保存；撤销回到接受前快照，保留其它草稿工作 | 连续接受/撤销、手动编辑后撤销、版本切换、409、刷新未保存提示 | Planned / Gap |
| RA-025D | 重设计让写作、改写和纸张预览成为工作台主流程 | 先核查 Stars/书签及已有 DESIGN.md；保留同一开源组件体系与许可来源 | 桌面/390px、键盘、焦点、忙碌/失败/空状态、页面无横向溢出、真实截图复核 | Planned / Gap |
| RA-025E | 完整流程可重复验证 | 合成数据和隔离 SQLite/端口；TDD→包级回归→check/build→Ego 操作生成/改写/接受/撤销/保存/导出 | 区分 mock 流程与真实模型质量；不读取用户简历/个人数据库，不输出凭证或 completion | Planned / Gap |

## 契约和状态

`POST /v1/runs/{id}/rewrite-suggestion`：请求 `{ documentYaml, targetPath, originalText, instruction }`；响应 `{ targetPath, originalText, suggestedText, explanation, evidenceIds, warnings }`。

`targetPath` 采用 canonical JSON Pointer，首期只允许 `/content/basics/summary`、`/content/work/{index}/summary|description`、`/content/projects/{index}/summary|description`。整数不允许前导零，禁止身份、日期、任意属性路径。服务端先判断 owner 与 completed，再验证文档、段落与原文；离线 Provider 明确拒绝，真实模型请求复用工作准入。接口只返回建议，不写入 Run/版本。客户端断连传递 AbortSignal。

本地建议状态必须区分 idle、requesting、ready、error；仅 ready 可接受。接受只更新当前内存文档。请求发出后的文档/段落/版本变化会使候选失效，不能覆盖新内容。撤销必须保护接受后又发生的手动编辑。版本保存沿用已有确认和并发契约。

## 开源组件与设计研究

用户授权的 Ego 书签只读查看已完成，提取下列公开方法，未保存私人书签清单：

- [统一开源组件栈](https://x.com/jakevin7/status/2112244985156481059)：Nova、Lucide、Motion、react-resizable-panels、dnd-kit、Zustand。与当前安装一致，采纳统一体系与源码可控原则；不以组件名称代替实际视觉验收。
- [按界面区域研究参考](https://x.com/xiaomovps/status/2102296954458001613)：导航、产品区域分别处理，动效最后。采用到编辑器导航、简历正文、AI改写区的分区设计；不搬用营销 Hero、3D 或背景特效。
- [先查真实产品流程](https://x.com/vista8/status/2052208714526900278)：先研究流程再形成设计说明。采纳流程优先，拒绝仅凭颜色/圆角判断设计完成。

领域：候选人事实、岗位要求、段落、建议、修订、投递版本。颜色来自纸张白、编辑画布冷灰、印刷墨、修订蓝、事实提示绿。标志性交互为“选中段落 → 原文/建议 → 接受/撤销”。用宽文档工作区替代窄聊天 Hero；用集中的改写区替代分散动作卡；将诊断移到次级展开区，主视图突出写作。所有 UI primitives 沿用已有 MIT Nova/Base UI 与 Lucide，应用领域逻辑以组合方式实现。

本轮通过 GitHub 当前 Star 列表核对的候选：

| 开源来源 | 证据 | 采用 / 取舍 |
| --- | --- | --- |
| [SortUI](https://github.com/sortui/ui) | MIT；固定源码 `0f9c5540b666b2b6436932c3a6613c2e0f0e14a8/components/ui/diff.tsx`；React 19 peer | 改编原文/建议双列及差异操作结构，基于现有 Nova primitives 组合；不引入简历文本无须的 Shiki 代码高亮 |
| [AffectUI](https://github.com/flohoeller/affectui) | MIT；source-only React/shadcn 组件 | 学习 MessageActions 的明确动作与 ThinkingLoader 的请求状态；沿用已有组件栈，不搬用伪进度或定时成功状态 |

现有 Nova 组件来源由 `packages/agent-web/src/components/ui/registry-sources.json` 记录。未将 Nova 本身宣称为本轮新核实的 Star 项目。

## 实施与验证记录

尚未实施。后续记录逐个 RED → GREEN 行为、设计取舍、精确命令与结果及未完成边界。
