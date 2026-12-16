# resume.json 字段

模板只认这份结构。缺的字段可以省略，不要写空字符串凑数。

```json
{
  "basics": {
    "name": "姓名",
    "headline": "一句话身份，如：2026 届本科 · 软件工程",
    "target": "求职意向，如：后端开发工程师",
    "email": "",
    "phone": "",
    "location": "城市",
    "url": "个人主页",
    "github": "GitHub 地址",
    "summary": "3 行以内的个人简介，不要写成自我评价",
    "photo": "照片路径或 data URI，可空"
  },
  "education": [
    {
      "institution": "",
      "degree": "本科 / 硕士",
      "area": "专业",
      "start": "2022.09",
      "end": "2026.06",
      "score": "GPA 或排名，可空",
      "highlights": ["课程、奖学金、方向"]
    }
  ],
  "work": [
    {
      "name": "公司",
      "position": "职位",
      "location": "城市",
      "start": "",
      "end": "",
      "highlights": ["每条一个动作 + 一个结果"]
    }
  ],
  "projects": [
    {
      "name": "项目名",
      "role": "你的角色",
      "start": "",
      "end": "",
      "url": "",
      "keywords": ["技术栈"],
      "highlights": []
    }
  ],
  "skills": [
    { "category": "语言", "keywords": ["Python", "SQL"] }
  ],
  "awards": [
    { "title": "", "awarder": "", "date": "" }
  ],
  "certificates": [
    { "name": "", "issuer": "", "date": "" }
  ],
  "languages": [
    { "language": "英语", "level": "CET-6 562" }
  ]
}
```

## 规则

- `end` 为空时渲染器会显示「至今」，不要手写「至今」
- `highlights` 每项是一句话，不要带 `-` 或 `•`
- 日期统一用 `2024.09` 或 `2024-09`，模板不做格式转换
- 没有的段落直接给空数组 `[]`，整段会自动隐藏
- `summary` 只写事实与方向，不写「热爱学习、责任心强」
- `photo` 建议留空；用户坚持要照片时，用绝对路径或 data URI（相对路径是相对于输出 HTML 所在目录），不要上传
