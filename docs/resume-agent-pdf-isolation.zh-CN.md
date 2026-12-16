# PDF 编译隔离（RA-024A）

> 状态：`Implemented for development`。公开服务选择 `isolated` 后，PDF 编译通过 Linux bubblewrap 单次沙箱；尚未在目标公网主机安装部署或验收。Windows 本地开发沿用原生 XeLaTeX / Tectonic 编译，不能将 `native` 描述为可承载不可信公开输入的隔离边界。

## 用户结果和风险

用户提交的履历与模型生成内容会进入 LaTeX 渲染。XeLaTeX 虽关闭 shell escape，但把文档和 TeX 引擎放在与 API 同一主机环境仍会带来本地文件读取、网络访问、环境变量继承和磁盘耗尽风险。公开服务需要把不可信 TeX 交给资源有界的独立 Linux 命名空间，并在隔离条件不满足时明确失败。

## 证据与选择

| 问题 | 决定 | 可证伪检查 |
| --- | --- | --- |
| 网络与进程是否隔离 | 使用 `/usr/bin/bwrap --unshare-all --die-with-parent --new-session`，不传 `--share-net`；XeLaTeX 关闭 shell escape | 探针检查网络不可达、无法读预置主机文件/环境秘密 |
| 编译器要访问什么 | 将 `/usr`、字体/TeX 系统资源只读挂载；输入 TeX 只读绑定；只允许输出到 24 MiB 有界 `/work` tmpfs，私有缓存写到 12 MiB `/tmp` tmpfs | 真实中文 TeX 编译、超时、输出超限、清理验收 |
| 环境变量如何传递 | bubblewrap 清空环境，只重建固定 PATH、临时 HOME、locale 和私有 TeX 缓存路径 | 命令环境不得包含服务 provider key 或请求内容 |
| 隔离不可用怎么办 | `isolated` 仅支持 Linux 且要求 bubblewrap 和 `/usr/bin/xelatex`；缺依赖、模式拼错或不支持的平台均失败，不退回原生编译 | 缺二进制/错误模式不得启动 xelatex 或 Tectonic |
| 本地开发如何继续 | `RESUME_AGENT_PDF_MODE` 缺省仍是 `native`，保留 Windows 上的 XeLaTeX/Tectonic 选择；可显式选 `disabled` | 两种本地格式继续工作；公开 systemd 环境必须由发布方设置 `isolated` |

安全边界依据 bubblewrap 上游把它定义为非特权隔离工具；Linux namespace 和 mounts 由上游命令选项创建。方案没有将 LaTeX 的 `-no-shell-escape` 当成文件、网络、环境或资源隔离的替代品。[bubblewrap 项目](https://github.com/containers/bubblewrap) · [systemd 服务进程隔离文档](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)。

## 过程和失败状态

1. 校验模式与调用时限（最多 60 秒）。
2. 创建权限受限的随机临时工作目录，以 UTF-8 写入 TeX 输入。
3. 隔离模式以 argv 调用绝对路径 `/usr/bin/bwrap`，无 shell；内部以固定 Node helper 启动 `/usr/bin/xelatex`，只将有效且有大小上限的 PDF 写到标准输出。
4. 外层再设不含 provider 凭证的环境、最多 62 秒超时和 12 MiB 输出缓冲；关闭进程后，最终清理临时输入目录。
5. 失败统一映射成稳定的安全错误。原 TeX、编译日志、路径和 OS 错误不会进入 API 错误正文。其他请求格式仍由既有渲染工作流独立产出。

## 验收台账

| 特性 | 交付 | 本地证据 | 当前覆盖 / 剩余 |
| --- | --- | --- | --- |
| 模式配置（native / isolated / disabled） | 已实现 | 配置单测；未知模式失败关闭 | 单测覆盖；目标部署缺少配置验收 |
| Linux 网络/挂载/环境隔离 | 已实现 | WSL 真实 bwrap + XeLaTeX 渲染含中文的单页 PDF；TeX 读取宿主 `/tmp` 哨兵失败，并在 PDF 中产生 `HOST FILE BLOCKED`；输出视觉检查可见中文，单测覆盖清环境与 tmpfs 参数 | 尚待目标部署 OS 的非特权 namespace 与工具安装验收 |
| 超时、最大 PDF 大小、错误脱敏与清理 | 已实现 | 编译器单测与既有 artifact 失败路径契约 | 仍待恶意大输出与硬超时本机实验 |
| Windows 本地兼容 | 已实现 | XeLaTeX 缺失时回退 Tectonic 的隔离测试 | 取决于本机 LaTeX/Tectonic 工具安装 |
| 公开运行 | 尚未运营 | 目标 systemd 环境需设置 `RESUME_AGENT_PDF_MODE=isolated` | 需要 VPS 安装 bubblewrap / TeX Live，验证非特权 namespace 可用，再做真实中文 PDF 与探针验收 |

单测命令：`pnpm agent test src/rendering/pdf-compiler.test.ts src/rendering/artifacts.test.ts --maxWorkers=1`。26 项通过。单测中模拟进程执行，只证明命令契约与失败行为；上列 WSL 探针才证明了本机 Linux 命名空间可实际创建并输出 PDF，不能替代目标 OS 部署验收。
