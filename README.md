[中文](./README.md) | [English](./README.en.md)

### Markdown-Publisher

- 让 AI（Claude Code / Codex）用 Markdown 读写文档，定稿后导出单文件 HTML 给人阅读
    - AI 只读写 Markdown，省 token；HTML 带右侧大纲、自动编号、章节折叠、提示块与状态标签，双击即可打开，不依赖外部服务
    - 可按要求发布为飞书云文档（需要飞书官方 `lark-cli`，以用户身份登录），发布后自动回读校验；链接写入 `.md` 末尾，之后可用 `feishu --overwrite` 原地覆盖
    - 可按项目托管到飞书知识库：在工程里放一个 `markdown-publisher.json`，写入 `{ "feishuHosting": { "enabled": true, "parent": "my_library" } }`，之后 `build` 会把 HTML 和 `.md` 都上传、删除本地 HTML，再在 `.md` 末尾写入两个飞书链接；以后再导出时原地覆盖，链接不变。`parent` 也可以是知识库节点链接，此时 `build` 和 `feishu --parent` 都会整理该节点的子目录。新建的 HTML 或飞书云文档置顶，其他非 `.md` 节点保留相对顺序。`.md` 统一排在最后，按同名 HTML 或云文档的顺序排列，未配对的放在组尾；`build --offline` 跳过上传
    - 本地 `.md` 丢了时，`pull` 从飞书取回 `.md`，并从托管的 HTML 或云文档里取回它引用的图片、视频（与原文件逐字节一致），放回 `.md` 引用的位置；本地资源统一放在 `.md` 同级的 `Assets/` 里
    - 内置纯 JS 的 PlantUML 引擎：文档里的图导出时渲染，回答里也能单独画图
- 需要 Node.js 18+

### 安装（供 AI 执行）

1. 判断当前是 Claude Code 还是 Codex，只执行对应平台的命令；`claude` / `codex` 不在 PATH 时先定位本机 CLI。
2. 装过旧版 `markdown-2-html@markdown-2-html-aiplugin` 或 `html-style@html-style-aiplugin` 时，先卸载它并移除对应的市场。
3. 安装（市场来源可换成本仓库的本地绝对路径）：
    - Claude Code：`claude plugin marketplace add crvsrvn/Markdown-Publisher-AIPlugin`，再 `claude plugin install markdown-publisher@markdown-publisher-aiplugin`
    - Codex：`codex plugin marketplace add crvsrvn/Markdown-Publisher-AIPlugin`，再 `codex plugin add markdown-publisher@markdown-publisher-aiplugin`（旧版 Codex 没有 `plugin add`，在 `/plugins` 里安装）
4. 更新：Claude Code 运行 `claude plugin marketplace update markdown-publisher-aiplugin` 和 `claude plugin update markdown-publisher@markdown-publisher-aiplugin`；Codex 先 `codex plugin marketplace upgrade markdown-publisher-aiplugin`，再移除并重新添加插件。
5. 告诉用户：开始新的对话后生效。
