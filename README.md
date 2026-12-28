[中文](./README.md) | [English](./README.en.md)

### Markdown-Publisher

- 让 AI（Claude Code / Codex）用 Markdown 读写文档，定稿后导出单文件 HTML 给人阅读
    - AI 只读写 Markdown，省 token；HTML 带右侧大纲、自动编号、章节折叠、提示块与状态标签，双击即可打开，不依赖外部服务
    - 离线和在线 HTML 都内嵌压缩的 Markdown 源码和 SHA-256 摘要。飞书云文档末尾有 AI 编辑说明和一份 `.source.md` 附件。分享前请检查源码里的注释和链接
    - 本地没有源文件时，用 `pull` 从 HTML、云文档或旧版独立 Markdown 链接取回源码和资源。AI 只读写 Markdown，修改后重新导出
    - 工程中配置 `markdown-publisher.json` 为 `{ "feishuHosting": { "enabled": true, "parent": "my_library" } }`，`build` 会只上传 HTML，成功后移除本地 HTML。后续按 `[feishu-html]` 原位更新，`--offline` 跳过上传。旧的独立 Markdown 不会自动删除
    - 用 `feishu --parent` 新建云文档，`feishu --overwrite` 按 `[feishu-doc]` 更新（需用户同意）。两种在线发布均使用已登录的官方 `lark-cli`。父级为知识库节点时，新成品置顶，其他非 Markdown 节点保留相对顺序，旧 Markdown 排在最后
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
