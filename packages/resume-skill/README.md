# resume-skill

一个可上传到小红书 RED Skill 的简历润色技能：按 JD 诊断、追问补全、
用固定模板生成可打印的 HTML / PDF。

## 目录

```
.
├── SKILL.md                 # 技能入口，Agent 读这个
├── references/              # 规则与话术
│   ├── data-model.md        # resume.json 字段说明
│   ├── intake.md            # 收材料时问什么
│   ├── jd-analysis.md       # JD 拆解规则
│   ├── questions.md         # 六维追问清单
│   ├── rewrite-rules.md     # 中文简历改写规则
│   ├── red-lines.md         # 不编造、隐私与合规
│   └── publish-redskill.md  # 打包与发布到 RED Skill
├── templates/               # 固定版式，Agent 不改结构
│   ├── index.json           # 模板注册表
│   ├── jake-single/         # 单栏极简
│   └── campus-photo/        # 中文校招（带照片位）
├── scripts/
│   ├── render.mjs           # 零依赖：resume.json + 模板 → 单文件 HTML
│   └── export-pdf.mjs       # 可选：Playwright/Chrome → PDF + 溢出检测
└── examples/
    └── sample-resume.json   # 虚构样例
```

## 本地试跑

```bash
node scripts/render.mjs \
  --data examples/sample-resume.json \
  --template jake-single \
  --out /tmp/resume.html

node scripts/export-pdf.mjs --html /tmp/resume.html --out /tmp/resume.pdf
```

`render.mjs` 只用 Node 内置模块。`export-pdf.mjs` 会尝试加载
`playwright` 或 `playwright-core`；都没有时打印浏览器打印步骤，不会报错。

## 新增模板

1. 复制 `templates/jake-single` 为新目录
2. 改 `meta.json` 与 `styles.css`（颜色用 `--accent` 变量）
3. 在 `templates/index.json` 注册
4. 用样例数据跑一遍，检查是否一页

## 许可

`jake-single` 的版式参考 Jake's Resume（MIT）；
`campus-photo` 为本项目原创。仓库整体遵循 MIT。
