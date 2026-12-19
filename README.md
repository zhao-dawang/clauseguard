---
domain:
- nlp
tags:
- rag
- contract-review
- fastapi
sdk: docker
app_port: 7860
license: Apache License 2.0
---

# 明签 · ClauseGuard

一个面向租房、入职、实习和培训消费场景的合同审阅网站。上传合同文档或拍照后，按条款标出常见不合规或侵害权益的内容，并附上对应的中国现行法条原文和修改沟通建议。

在线体验（魔搭创空间）：https://modelscope.cn/studios/zyynoah/clauseguard

## 背景

刚出社会签租房合同、劳动合同、实习协议或培训合同时，很容易忽略押金、违约金、试用期、社保和退费条款里的坑。如果直接把合同扔给通用大模型，最大的问题是模型经常记错条号、引用已废止的旧《合同法》，或者把正式员工的《劳动合同法》套到在校实习生身上。

这个项目主要围绕“法条准确、不误导人”来设计：

- **只引用本地核对过的现行法条**：`backend/data/laws.json` 收录了 40 条核对过官方原文的现行中国成文法，包含《民法典》《劳动合同法》《消费者权益保护法》，以及 2024 年施行的《消保法实施条例》和 2025 年 9 月施行的《住房租赁条例》《劳动争议司法解释（二）》。
- **法条 ID 白名单校验**：审阅时模型只能从检索结果里选择 `law_id`，前端显示的法规名称、施行日期和原文全部由 Python 后端按 ID 查表填充，不信任模型自由生成的法条文字；拦截到非法编号时只针对异常条款重试 1 次，仍无匹配则按普通风险提示处理。
- **区分在校实习与正式入职**：在法规库里标明了适用角色；选择或自动识别为在校实习协议时，检索和校验层会过滤掉正式劳动合同专属法条，改用《民法典》相关规定并给出身份边界提示。
- **内存解析不落盘**：上传文件（PDF、DOCX、TXT、MD、HTML、RTF、CSV，5MB 以内）通过 `python-multipart` 流式读入内存解析，不写入服务器临时磁盘。

## 主要页面

- **首页**：说明用途并提供租房、入职、在校实习/培训三类高危样例入口。
- **审阅台**：支持文档上传、拍照/相册传图（需配置支持识图的视觉模型 `AI_VISION_MODEL`）和直接粘贴文本；顶部自动提取月租/薪资、押金、期限、违约金等核心要素速览，右侧按「核心解读 / 官方依据 / 怎么谈（含微信话术与底线折中方案）」分层展开，支持继续追问及纯内存导出带批注 Word（`.docx`）和 Markdown 报告。
- **我的合同夹**：审阅完成的合同自动保存在当前设备浏览器本地（`localStorage`），不上传服务器存储、每人独立隔离，刷新或下次打开后可直接复看、导出 Word 或删除。
- **版本对比**：比对新旧两版合同，忽略空格和标点变动，标出实质修改的条款与风险。
- **法规库**：按类别和关键词浏览全部 40 条内置现行成文法。

## 后端检索与防幻觉自测（开发/CI 评测集）

后端内置 24 条标注条款（20 条高危 + 4 条正常合规对照）和 10 组伪造/越权法条压测用例（随 `pytest` 与 `/api/eval/run` 验证，未暴露在面向普通用户的网站导航中）：
- 20 题检索对比：纯 `BM25` Top-3 召回率 `90.0%`（MRR `0.852`）→ `BM25 + 语义向量 RRF` 混合检索 `100.0%`（MRR `0.975`）
- 4 条正常条款误报率：`0.0%`
- 10 组对抗伪造/越权法条拦截率：`100.0%`（泄漏 `0` 条）

## 技术栈

- **后端**：Python 3.13 / FastAPI / Pydantic v2 / `uv` / `pypdf` / `python-docx` / `jieba` / `rank-bm25` / `numpy` / `openai`
- **前端**：React 19 / TypeScript / Vite / Tailwind CSS v4
- **测试与部署**：`pytest`（40 项）+ Vitest（11 项）+ 两阶段单容器 `Dockerfile`（端口 `7860`）+ GitHub Actions CI

## 本地运行

需要 Python 3.13+（`uv`）和 Node.js 22+（`pnpm`）：

```bash
cp .env.example .env
# 不填 AI_API_KEY 也可以用离线演示模式完整浏览与体验

cd frontend && pnpm install && pnpm build
cd ../backend && uv sync --all-groups
uv run uvicorn app.main:app --host 127.0.0.1 --port 7860
```

打开 `http://127.0.0.1:7860`。前端开发热更新可在 `frontend/` 单独运行 `pnpm dev`（代理 `/api` 到 `7860`）。

### 测试命令

```bash
# 后端测试
cd backend && uv run pytest -v

# 前端检查与测试
cd frontend && pnpm typecheck && pnpm test && pnpm build
```

## Docker 部署

```bash
docker build -t clauseguard .
docker run -p 7860:7860 -e AI_API_KEY=your_key clauseguard
```

> 说明：本工具仅提供基于现行成文法的辅助初审参考，不替代执业律师意见。遇到实际纠纷可免费拨打 12348（公共法律服务）、12333（劳动保障）或 12315（消费者维权）。

## GitHub Pages 静态版

公开入口 https://zhao-dawang.github.io/clauseguard/ 。推送到 main 后，GitHub Actions 运行测试并构建完整版与静态版，通过后发布静态产物。也可在 Actions 中选择 main 手动重跑。旧 static-frontend 和 gh-pages 分支仅保留历史版本。

静态构建从 frontend 运行 pnpm exec vite build --mode pages --base /clauseguard/，再按工作流用后端 load_samples 生成 dist/samples.json。法规和演示样例随 main 一起更新。在线功能跳转魔搭原站。

## 魔搭自动部署

推送 main 或在 Actions 手动运行 main 的工作流后，CI 检查通过即分别发布 Pages 和魔搭。魔搭任务使用仓库 Actions Secret `MODELSCOPE_TOKEN`，仅允许当前免费 CPU Docker 规格。任务将 main 快进推送到 `zyynoah/clauseguard` 的 master，调用部署接口并等待新实例运行。若两端分支分叉，先检查并合并魔搭上的独立改动，再重新运行。平台闲置休眠仍然适用。
