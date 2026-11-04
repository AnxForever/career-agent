# @yamlresume/xhs-minitool

小红书「小工具」：**简历体检**。粘贴简历全文，30 秒给出 100 分制评分、六维雷达图、
按岗位方向定制的问题清单，并生成一张可直接发笔记的报告卡。

纯前端、离线运行。简历文本不会离开用户手机，也不调用任何外部接口。

## 为什么是离线规则引擎

小工具运行在沙箱 H5 里（`xhs.request` 不可用、无 `fetch`/XHR）。平台 AI 另有人工
白名单和每日调用上限，无法承接爆款笔记带来的流量。因此评分完全由本地确定性规则
完成：同一份简历永远得到同一个分数，分享出去的分数可复现，也不存在配额问题。

## 目录

```
index.html              沙箱入口（无内联脚本、无外链）
src/styles.css          页面样式（系统字体，无 CDN）
src/main.ts             入口
src/types.ts            输入 / 评分 / 问题类型
src/data/lexicon.ts     版块关键词、岗位技能词、弱动词 / 空话词、权重
src/data/roles.ts       岗位方向画像：关注点、排序建议、权重偏移
src/scorer/text.ts      文本归一化、版块识别、条目抽取、JD 关键词
src/scorer/metrics.ts   量化、重复、技能项等计数工具
src/scorer/rules.ts     通用问题规则（每条含证据与改法）
src/scorer/roleRules.ts 岗位方向专属规则（技术栈 / 作品集 / 证书 / 资质等）
src/scorer/score.ts     六维打分、总分、等级、总结
src/report/radar.ts     Canvas 雷达图
src/report/card.ts      1080×1500 报告卡
src/platform/bridge.ts  小工具原生桥（保存相册 / 关注作者）
src/platform/storage.ts localStorage 草稿
src/ui/app.ts           输入页 + 报告页
scripts/package.mjs     校验并打包 resume-checkup.zip
scripts/serve.mjs       本地预览（默认 127.0.0.1:4173）
```

## 开发

在仓库根目录：

```bash
pnpm minitool dev        # 构建 + 打包到 dist + 起本地预览
pnpm minitool build      # 构建并生成 resume-checkup.zip
pnpm minitool test       # Vitest
pnpm minitool build:clean
```

`dev` 之后打开 <http://127.0.0.1:4173> 即可在手机尺寸下预览；浏览器里点「保存报告卡」
会下载 PNG，在小工具里则写入相册。

## 上传

上传 `packages/xhs-minitool/resume-checkup.zip`，`index.html` 已在压缩包根目录。
当前压缩包约 26 KB（限制 10 MB，建议 2 MB 以内）。

## 沙箱约束（改代码前先看）

官方文档给出的兼容基线是 **Android 8.1 出厂 Chrome / WebView 61** 与 **iOS 18.4**：
产物必须编译到 ES2017 / Chrome 61，更高版本的语法与 CSS 只能作为增强，并保留基础样式。

- 禁止 `fetch` / XHR / WebSocket / SSE / Worker / WASM / `eval` / `new Function`；
- 禁止外部 CDN、外部字体、`<base>`、内联 `<script>`、内联事件属性；
- 只支持经典脚本（不能 `type="module"`）；
- 无剪贴板、定位、传感器；`<input type=file>` 仅图片/视频；
- 不允许跳转站外链接、不放二维码。

因此本项目刻意不用 flex `gap`（Chrome 84）、`conic-gradient`（Chrome 69）、
`inset`（Chrome 87）：雷达图与报告卡用 Canvas 绘制，间距用相邻兄弟 margin，
网格间距用 `grid-gap`，`env(safe-area-inset-*)` 前留了普通 padding 兜底。

`scripts/package.mjs` 会在打包时检查上述若干项，体积超标或出现违规外链会直接报错。

## 评分口径

六个维度：基础信息、经历结构、成果量化、动词表达、关键词匹配、可读性。
权重按目标类型（校招 / 社招 / 实习 / 转行）取不同组合，见 `src/data/lexicon.ts` 的
`WEIGHTS`。

选择岗位方向后，会在基础权重上叠加 `src/data/roles.ts` 的 `weightBias`，并启用
`src/scorer/roleRules.ts` 中的方向检查，例如：

- **技术研发**：技术栈 / 工程工具缺失、校招/实习没有项目经历；
- **产品运营 / 市场销售**：方向经历信号缺失、结果指标缺失；
- **设计创意**：作品集链接缺失（替代通用「没有链接」提示）、设计工具缺失；
- **金融财会**：CPA / CFA / 从业资格、Excel / SQL / Wind 等工具；
- **咨询分析**：bullet 量化率低于 50% / 80% 的分级提醒、问题拆解信号；
- **教育科研**：有授课经历但没写教师资格证；
- **医疗法律**：执业医师 / 规培、法律职业资格（法考）等硬门槛。

- 分数是**简历文本的体检结果**，不是录用概率，页面与报告卡均已注明；
- 没有 JD 时，「关键词匹配」只看技能模块的覆盖度；粘贴 JD 后按命中率计分；
- 描述条目不足 6 条时总分封顶 85，不足 8 条封顶 90，避免「内容很少但句式漂亮」拿高分。
