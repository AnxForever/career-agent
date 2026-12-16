# Career Agent PDF 输入修复

Feature ID：RA-024I（公开服务的 PDF 简历输入）

## 用户结果

Web 上传的 PDF 能在 Windows API、Linux API 和当前锁定的 `pdfjs-dist` 版本中提取文字。解析错误保持通用，不把用户文档内容、文件路径、系统信息或标准字体读取错误带进 HTTP 错误和日志；字体文件缺失时继续尽可能提取 PDF 中的文本。

## 证据与根因

使用 `pnpm agent test src/input/artifacts.test.ts --pool=forks --maxWorkers=1` 重现五项失败，46 项用例中 41 项通过。失败包括两种有效文本 PDF 导入、两种字体缺失/损坏降级，以及损坏 PDF 的错误分类。

当前依赖为 `pdfjs-dist@6.3.289`。PDF.js 在 `getDocument()` 中校验 `cMapUrl`、`standardFontDataUrl` 和 `wasmUrl` 这些目录参数；其校验要求路径用正斜杠结尾。原实现用 Node `fileURLToPath()` 从依赖包位置取标准字体目录。Windows 返回 native `D:\\...\\standard_fonts\\`，所以 PDF.js 在调用读取器之前就以 `Invalid factory url` 同步退出；错误捕获随后把有效、损坏和字体测试都折叠成“PDF parsing failed”。

修复只规范化打包依赖目录的分隔符为 `/`，保留由 `fileURLToPath()` 定位已安装 PDF.js 包的逻辑。Windows Node 可直接读取 `D:/...` 形式的绝对路径；PDF 解码路径和输入校验均保持不变。

另核对到上一版 `PdfBinaryDataFactory` 是 `pdfjs-dist` 5.x 的扩展点，当前 6.3.289 `getDocument()` 已不读取这个选项。本次未将它误当作这组失败的根因，也没有扩大改动范围；现有字体缺失/损坏用例在 Windows 真实文件路径下继续通过。

## 验收

- RED：上述定向测试最初 5 failed / 41 passed。
- GREEN：同一原始测试命令 46 passed / 0 failed。
- 五个原有断言均保留，包括坏 PDF 必须报告 `invalid or corrupted PDF`，未降级安全校验或改期待值。
- 结果只证明 Windows Node 24.14.0 + 当前锁定 PDF.js + 仓库这份数字文本 PDF 和字体故障夹具。公开 Linux standalone 构建也必须将随 `pdfjs-dist` 安装的 `standard_fonts/` 运行资源包含在 production dependency tree；本修复不替代 release 检查、真实字体覆盖矩阵、OCR 或扫描图片识别。

证据状态：`Implemented` / `covered for current fixtures` / `inherited failure backfilled`。当前的真实简历内容、OCR、每家 PDF 阅读器布局、编译器的独立沙箱由不同 lifecycle 验证，不从此测试推断通过。
