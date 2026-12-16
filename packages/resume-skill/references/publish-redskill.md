# 发布到 RED Skill

## 前置条件

- 实名认证
- 账号注册满 180 天
- 粉丝 ≥ 1000
- 账号无违规

任何一条不满足，先把笔记发起来涨粉，Skill 打包好等着。

## 打包

把本目录打成 zip，`SKILL.md` 必须在根目录：

```
resume-skill.zip
├── SKILL.md
├── references/
├── templates/
├── scripts/
└── examples/
```

不要带：

- `resume.html` / `resume.pdf` 渲染产物
- 用户真实的 `resume.json`
- `.git/`、`node_modules/`

## 上传

- PC：小红书创作者服务平台 → 左侧「Red Skill」
- 手机：发笔记 → 添加组件 → Red Skill

填写名称、简介、场景标签。标签至少覆盖：
`简历`、`求职`、`校招`、`实习`、`JD`、`简历润色`。

## 挂载与说明

审核通过后，在笔记发布页「添加组件 → Red Skill」挂载。

笔记正文必须写清楚：

> 这个 Skill 需要 Claude Code / OpenClaw / Codex 运行，
> 点「去使用」复制口令，粘到你的 AI 助手里即可。

否则用户点进来装不了，数据好看但没转化。

## 指标口径

- 「已使用」= 点击「去使用」的次数，不等于安装量
- 真正要看的是：笔记收藏、评论里「装好了」的数量

## 发布前检查

- [ ] `SKILL.md` 有 frontmatter（name、description）
- [ ] `templates/index.json` 里的模板都能渲染
- [ ] 用 `examples/sample-resume.json` 跑通 HTML 和 PDF
- [ ] 样例数据是虚构的，不含真实姓名、电话、学校
- [ ] 模板许可证写明（Jake MIT / Deedy Apache-2.0）
- [ ] 没有承诺通过率、没有「保证拿到 offer」
