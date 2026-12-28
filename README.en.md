[中文](./README.md) | [English](./README.en.md)

### Markdown-Publisher

- Lets AI (Claude Code / Codex) read and write documents as Markdown, then export a single-file HTML for people to read once the document is final
    - AI only reads and writes Markdown, saving tokens; the HTML has a right-side outline, automatic numbering, collapsible sections, callouts and status tags, opens with a double-click, and needs no external services
    - Can publish to a Feishu (Lark) cloud doc on request (requires the official `lark-cli`, logged in as the user), with an automatic read-back check; the link is recorded at the end of the `.md`, and `feishu --overwrite` later replaces that doc in place
    - Can host documents in a Feishu wiki per project: put a `markdown-publisher.json` with `{ "feishuHosting": { "enabled": true, "parent": "my_library" } }` in the project. After that, `build` uploads both the HTML and the `.md`, deletes the local HTML and adds two Feishu links at the end of the `.md`. Later builds overwrite the same files, so the links stay the same. `parent` can also be a wiki node link, and `build --offline` skips the upload. Under a wiki node, both `build` and `feishu --parent` place the new HTML file or cloud doc first. Other non-Markdown nodes retain their relative order. Markdown files come last, following the order of matching HTML files or cloud docs, with unmatched files at the end
    - If the local `.md` is lost, `pull` fetches it back from Feishu, restores the images and videos it references from the hosted HTML or the cloud doc (byte-identical to the originals), and puts them where the `.md` references them; local assets live in an `Assets/` folder next to the `.md`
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
