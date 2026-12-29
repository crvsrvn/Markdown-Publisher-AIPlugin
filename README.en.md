[中文](./README.md) | [English](./README.en.md)

### Markdown-Publisher

- Lets AI (Claude Code / Codex) read and write documents as Markdown, then export a single-file HTML for people to read once the document is final
    - AI only reads and writes Markdown, saving tokens; the HTML has a right-side outline, automatic numbering, collapsible sections, callouts and status tags, opens with a double-click, and needs no external services
    - Offline and hosted HTML contain compressed Markdown and a SHA-256 digest. Feishu cloud docs end with an editing note and one `.source.md` attachment. Review comments and source links before sharing
    - Use `pull` to recover editable Markdown and assets from HTML, a cloud doc or a legacy hosted Markdown link. AI edits only the Markdown, then regenerates the requested outputs
    - Configure `markdown-publisher.json` with `{ "feishuHosting": { "enabled": true, "parent": "my_library" } }`. Then `build` uploads only HTML and removes the local HTML after success. Subsequent builds update `[feishu-html]` in place. Use `--offline` to skip hosting. Existing standalone Markdown files are left untouched
    - Use `feishu --parent` to create a cloud doc and `feishu --overwrite` to replace `[feishu-doc]` with approval. Both online formats require the official `lark-cli` with user login. Under a wiki node, new HTML files and cloud docs go first. All other nodes keep their relative order. Overwrites leave the order unchanged
    - Built-in pure-JS PlantUML engine: diagrams in documents are rendered on export, and standalone diagrams can be drawn in replies
- Requires Node.js 18+

### Installation (for AI)

1. Determine whether you are running in Claude Code or Codex and run only that platform's commands; if `claude` / `codex` is not on PATH, locate the local CLI first.
2. If the legacy `markdown-2-html@markdown-2-html-aiplugin` or `html-style@html-style-aiplugin` is installed, uninstall it and remove its marketplace first.
3. Install (the marketplace source can be replaced with an absolute local path to this repository):
    - Claude Code: `claude plugin marketplace add crvsrvn/Markdown-Publisher-AIPlugin`, then `claude plugin install markdown-publisher@markdown-publisher-aiplugin`
    - Codex: `codex plugin marketplace add crvsrvn/Markdown-Publisher-AIPlugin`, then `codex plugin add markdown-publisher@markdown-publisher-aiplugin` (older Codex versions lack `plugin add`; install from `/plugins` instead)
4. Update: in Claude Code run `claude plugin marketplace update markdown-publisher-aiplugin` and `claude plugin update markdown-publisher@markdown-publisher-aiplugin`; in Codex run `codex plugin marketplace upgrade markdown-publisher-aiplugin`, then remove and re-add the plugin.
5. Tell the user it takes effect in a new conversation.
