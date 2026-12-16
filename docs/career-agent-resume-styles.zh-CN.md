# RA-034：可交付简历的样式与真实 PDF

2026-11-14。用户要求“能够做出五花八门的优秀的简历”，本切片以成品简历的排版与预览/下载一致为目标，不以新增模板名字或 Agent 框架数量为验收。

## 当前证据与决定

- 学生主线 `StudentResumeTemplateSchema` 原先仅三个 ID；后端现有五个样式映射到 Jake、Moderncv banking/classic/casual 与 Deedy。采用现有排版引擎，不另加第二套 PDF 运行时。
- 学生预览嵌入的就是服务端生成的 PDF，下载沿用同一 PDF Blob。保留此契约，避免 HTML 近似预览被误当成最终排版。
- 上游 [YAMLResume Moderncv 实现](https://github.com/yamlresume/yamlresume/blob/main/packages/core/src/renderer/latex/moderncv.ts) 与本地 core 均为 MIT；上游已有显式主题颜色与字体思路。本次小范围扩展可选颜色/CJK 字体，不整体覆盖已修改的上游文件，不改变未配置主题时的黑色默认值。
- [Reactive Resume](https://github.com/AmruthPillai/Reactive-Resume) 的 MIT 许可与 README 已读取；借鉴“真实 PDF 预览、按布局选模板、内容与设计分离”。没有复制其完整应用或引入其渲染依赖。
- HTML 导出仍是可阅读文档，不作与 LaTeX PDF 像素一致的承诺；产品中的成品预览使用真实 PDF。

## 契约

保留既有 `campus-clean`、`modern-professional`、`academic-classic`，新增：

| ID | 排版基础 | 明确差异 |
| --- | --- | --- |
| campus-clean | Jake | 黑白、单栏、居中姓名与清晰分节 |
| modern-professional | Moderncv banking | 商务单栏、深蓝标题、无衬线 |
| academic-classic | Moderncv classic | 日期侧栏、学术层级 |
| executive-serif | Moderncv banking | 衬线字体、棕色细节、舒展留白 |
| creative-sidebar | Deedy | 青绿色、真实左右双栏、技能侧栏 |
| technical-compact | Jake | 左对齐标题、无衬线、紧凑行距与较窄边距，保持 10pt 可读字号 |
| editorial-modern | Moderncv casual | 非对称标题/页脚、酒红色、编辑式层级 |

学生草稿仍是 schemaVersion 1，新增 ID 兼容旧草稿；基础内容与事实不因换模板而变更。换模板必须保存新 revision 后渲染，不允许旧 PDF 被当成新模板结果。此文档的实现范围为 core 配置、preset 与学生草稿转换；UI/API 生命周期由同一功能的集成切片验收。

## 证据台账与验收计划

| 功能 | 交付 | 覆盖 | 历史 | 接受/失败证据 |
| --- | --- | --- | --- | --- |
| RS-STYLE-CONTRACT | implemented | partial | backfilled | 七 ID 已解析、旧 ID 保留；同事实七种不同排版、source不变；UI/API集成见主交付验收 |
| RS-PDF-THEME | implemented | partial | backfilled | schema保留主题与CJK字体，真实PDF生效，未配置保持默认；拒绝不合法颜色并在绕过校验时安全忽略 |
| RS-PDF-LAYOUT | implemented | partial | backfilled | 七份单页+单栏/双栏各一份两页长条目已实际编译、文字/字体/边界/逐页图已验；其余OS/阅读器未验 |
| RS-PREVIEW | implemented | partial | reopened-by-change | 预览/下载同一 PDF；换模板时旧结果失效，过期 revision 拒绝 |

风险与方法：长条目应自然分页而非挤压到不可读；双栏布局是可选风格，不能标为已证明 ATS 保证；缺字体使用可信系统字体回退，不下载个人材料或发送到在线排版服务。模板不改写内容，专业措辞与材料事实的评估由生成切片负责。

## 实施记录

先补 schema/渲染行为的失败测试，再最小扩展配置和 preset，最后执行相关回归、类型检查与实际 PDF 编译，不以 fake PDF 测试作为真实排版验收。

### 2026-11-14：实现与 RED → GREEN

1. 核心主题/CJK字体初始测试4失败/1通过，补可选`theme.color`、`typography.cjkFontFamily`与安全颜色读取后5通过。随后增加技术版左标题与Casual日期/技能排版的两个失败用例，修复后7通过。原始上游无theme仍调用`moderncvcolor{black}`；新颜色只由明确的preset开启。
2. 七模板草稿测试最初在新增ID处失败；补枚举、映射和preset后，同一份事实可生成七份不同TeX，并通过Core schema。保留旧ID和旧草稿schemaVersion。
3. 实际材料有技能名但没有熟练度时，旧转换器阻断PDF。以失败用例复现，改成Core的`level`可选、空值不推断、学生条目仍保留name/keywords。`showSkillLevels:false`的Moderncv技能区去掉“关键词:”和右侧挤压，项目关键字未修改；Core聚合验证旧必填fixture改为真正非法的枚举值，同时加入无评级合法样例。
4. 长文本试验发现学生draft的文本容量比Core宽：summary超过1024、项目简介超过128时不能导出。保留历史draft容量，不改写或截断原文；转换器给出精确条目/字段、限额与精简/拆分建议。测试确认原草稿不变。生成器另约束模型输出不超这些成品字段限制。
5. 首次真实PDF暴露Windows已安装的Noto SC变量字体使Tectonic的xdvipdfmx报`Invalid TTC index`，这是单元测试未发现的运行问题。回退链收窄为静态Noto CJK优先、Windows雅黑/宋体回退，不再选择有问题的Noto SC变量字体；后续九份真实PDF全部编译成功。
6. 主交付切片同时修复了本机全局MiKTeX优先于项目Tectonic的问题，本次验证固定项目内Tectonic，不调用全局MiKTeX。

### 实际命令与结果

所有命令均先把TEMP/TMP/TMPDIR、XDG与npm可控缓存重定向至D盘，Tectonic使用`D:/yamlresume/.data/tectonic-cache`，无模型调用。

- `pnpm core test` 对base/Jake/Deedy/Moderncv/presentation、LaTeX schema、skills和transform等10文件：**264通过**。
- `pnpm agent test src/rendering/styles.test.ts src/student/document.test.ts src/student/contracts.test.ts`：**18通过**。
- `pnpm core test src/schema/content/content.test.ts`：**2通过**，回补聚合schema的旧技能fixture。
- 两包类型检查及`pnpm core build`、`pnpm agent build`通过；跨切片的最终全量检查由主交付统一记录，不叠加子集计数。
- `biome check`仅作用于本切片持有的源文件，未批量格式化整个脏工作区。

实际PDF、对应TeX/HTML/YAML、渲染PNG与校验脚本在忽略目录：

`D:/yamlresume/.data/resume-delivery-20261114/styles/`

`manifest.json`记录九份PDF字节哈希；`inspection.json`记录页数、嵌入字体和文字/边界结果。七个常规模板均一页，`technical-compact-long`和`creative-sidebar-long`均两页。长项目使用符合现行1024字符限制的多行合成文本，验证末尾标记、后续项目及奖项保留；两种布局逐页PNG无裁切。衬线样本实际嵌入Georgia/SimSun，无衬线实际嵌入Arial/MicrosoftYaHei。成品浏览器操作、模型生成专业性与资料上传属于其他切片，本记录不代其验收。

剩余边界：Linux字体与编译隔离、跨阅读器矩阵、更多纸张/内容组合仍未验；HTML导出不承诺和LaTeX PDF像素相同。生产服务不可从本机PDF成功直接外推。

### 后续：无评级技能的成品排版

真实生成与七风格导出发现：合法的name-only技能在Moderncv产生“名称:”空详情，其他模板每项独占一行浪费版面。RS-SKILL-FLOW因此重新打开，当前 implemented / partial / reopened-by-change；修复只改变排版，不增加评级、关键词或技能类别。

决定：仅当整组技能都没有level与keywords时，在原技能正文区域按原顺序行内显示，使用可自然断行的分隔符；连续长拉丁词提供TeX断行机会，不改变可见文字。混合组沿原逐项语义呈现，Moderncv的空详情条目不再生成空冒号。先补全三种渲染器/五布局的组别、长词、混合组回归，再作最小核心实现与构建；实际七风格下载由主交付重新验收。

该切片已实现并冻结：共用逻辑仅检测整组无评级/关键词的条目，按原顺序用可换行的圆点分隔；连续长拉丁词每12字符提供`allowbreak`机会，不添加连字符、不改字词。Jake复用正文adjustwidth，Deedy复用当前栏宽，Moderncv用一条无标签cvline在正文区域自然排版；混合组保留原逐条呈现，空详情不打印空冒号。20个新用例初始13失败/7通过，实现后20通过；连同既有Jake/Deedy/Moderncv与presentation回归，5文件174项通过，core类型检查与构建通过。最终实际七风格复下载由主交付记录，不能将本次TeX测试充作新的PDF视觉证据。
