// 通过飞书官方 lark-cli（用户身份）把 XML 发布为新的云文档，并回读校验
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { boardXml } from './feishu.mjs';
import { DOMParser } from 'linkedom';
import { AI_MARKER } from './util.mjs';

const TIMEOUT_MS = 180_000;
const COUNTED_TAGS = ['whiteboard', 'table', 'img', 'source'];

// Windows 上 lark-cli 是 .cmd，需要经过 shell；拼进命令的外部输入只有校验过的 token 和加了引号的路径
export function lark(args, options) {
  const { stdout, stderr, error } = spawnSync(`lark-cli ${args}`, { shell: true, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, ...options });
  if (error) throw new Error(`lark-cli 运行失败：${error.message}`);
  let result = null;
  try { result = JSON.parse(stdout); } catch { /* 输出不是 JSON：命令不存在等 */ }
  if (!result?.ok) throw new Error(`lark-cli 返回失败：\n${(stdout + stderr).trim()}`);
  return result.data;
}

// lark-cli 经 shell 调用：Windows 的 cmd 只认双引号，且双引号内仍会展开 %VAR%
export function quote(path) {
  if (process.platform !== 'win32') return `'${path.replace(/'/g, `'\\''`)}'`;
  if (/["%]/.test(path)) throw new Error(`路径含 " 或 %，无法交给 lark-cli：${path}`);
  return `"${path}"`;
}

// 云文档链接（…/docx/<id> 或 …/wiki/<token>，去掉查询串）或 token；拼进命令前校验字符
export function docRef(link) {
  const ref = /^https:\/\/[\w.-]+\/(?:docx|wiki)\/\w+/.exec(link)?.[0] ?? link;
  if (!/^(https:\/\/[\w.-]+\/(docx|wiki)\/)?\w+$/.test(ref)) throw new Error(`应为飞书云文档链接或 token：${link}`);
  return ref;
}

// 只在插件内部处理正文与版本信息。
export const fetchDocument = doc => lark(`docs +fetch --as user --doc ${docRef(doc)} --doc-format xml --detail full`).document;

// 父级：my_library（个人文档库）、知识库节点或文件夹的链接 / token
export function parentToken(parent) {
  const token = /\/(?:wiki|drive\/folder)\/(\w+)/.exec(parent)?.[1] ?? parent;
  if (!/^\w+$/.test(token)) throw new Error(`--parent 应为 my_library，或知识库节点、文件夹的链接 / token：${parent}`);
  return token;
}

const ENTITIES = { '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };

export const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)]
  .map(([, k, v]) => [k, v.replace(/&(?:quot|#39|lt|gt|amp);/g, e => ENTITIES[e])]));

// 回读校验和 pull 共用同一套附件识别规则。兼容 XML 直接返回 token 和通过 ref 引用属性。
export function docMedia({ content, reference_map: refs }) {
  const marker = content.lastIndexOf(AI_MARKER);
  const media = [], sources = [];
  for (const match of content.matchAll(/<(img|source)\b[^>]*>/g)) {
    const kind = match[1];
    const attr = attrs(match[0]);
    const a = { ...attr, ...refs?.[kind]?.[attr.ref] };
    const token = a.token ?? a.src;
    if (a.url || !/^\w+$/.test(token ?? '')) continue;
    const isSource = kind === 'source' && marker >= 0 && match.index > marker && /\.md$/i.test(a.name ?? '');
    (isSource ? sources : media).push({ name: a.name ?? null, token });
  }
  return { media, sources };
}

// 正文里的文字片段，去掉空白；画板内容不参与比对
const segments = xml => xml.replace(/<whiteboard[\s\S]*?<\/whiteboard>/g, '<>').split(/<[^>]*>/)
  .map(s => s.replace(/&(?:quot|#39|lt|gt|amp);/g, e => ENTITIES[e]).replace(/\s+/g, ''));

// 飞书遇到不支持的内容会直接丢弃：比对发布前后的文字与图表数量
function missing(sent, received) {
  const text = segments(received).join('');
  const problems = [...new Set(segments(sent))].filter(s => !text.includes(s)).map(s => `文字“${s.slice(0, 40)}”`);
  for (const tag of COUNTED_TAGS) {
    const count = xml => xml.split(new RegExp(`<${tag}[ >/]`)).length - 1;
    if (count(received) < count(sent)) problems.push(`${tag} 应有 ${count(sent)} 个，实际 ${count(received)} 个`);
  }
  return problems;
}

// 飞书 XML 允许段落嵌套。确认说明及附件都在折叠段落内，避免标题进入大纲或附件露在外面。
function foldedSource(content) {
  const root = new DOMParser().parseFromString(`<root>${content}</root>`, 'text/xml').documentElement;
  const footer = root.lastElementChild;
  return footer?.localName === 'p' && footer.getAttribute('folded') === 'true'
    && footer.textContent.trimStart().startsWith('AI读写源码')
    && footer.querySelector('p')?.textContent.includes(AI_MARKER) && footer.querySelector('figure > source');
}

// 远端写入已经成功，回读失败也要交回链接，避免重试时重复创建。
function verifyPublished(xml, doc, warnings) {
  try {
    const document = fetchDocument(doc);
    const problems = [...warnings, ...missing(xml, document.content)];
    if (docMedia(document).sources.length !== 1) problems.push('未确认唯一的文末源码附件');
    if (!foldedSource(document.content)) problems.push('文末说明和附件未在默认折叠的普通段落内');
    return { revision: document.revision_id, problems };
  } catch (err) {
    return { problems: [...warnings, `回读失败：${err.message}`] };
  }
}

// cwd 是 .md 所在目录，XML 里的本地图片路径相对它；XML 走标准输入，不落临时文件
export function publish(xml, { parent, cwd }) {
  const flag = parent === 'my_library' ? '--parent-position my_library' : `--parent-token ${parentToken(parent)}`;
  const { document, warnings = [] } = lark(`docs +create --as user --doc-format xml --content - ${flag}`, { cwd, input: xml });
  return { url: document.url, documentId: document.document_id, ...verifyPublished(xml, document.document_id, warnings) };
}

export function downloadMedia(token, dir, out) {
  const result = lark(`docs +media-download --as user --token ${token} --output ./${out} --overwrite`, { cwd: dir });
  const path = resolve(dir, result.saved_path);
  if (dirname(path) !== resolve(dir)) throw new Error('下载结果不在指定的缓存目录');
  const data = readFileSync(path);
  rmSync(path);
  return data;
}

// 同名但内容不同的文件仍须上传。源码附件始终用当前工作副本，不能复用旧版。
export async function reuseMedia(xml, document, cwd) {
  const { media, sources } = docMedia(document);
  const dir = mkdtempSync(join(tmpdir(), 'publisher-compare-'));
  try {
    const matches = new Map();
    const updated = xml.replace(/<(img|source) path="@\.\/[^"]+"[^>]*>/g, (tag, kind) => {
      const { path, name } = attrs(tag);
      if (!name || /\.md$/i.test(name)) return tag;
      const existing = media.find(r => r.name === name);
      if (!existing) return tag;
      if (!matches.has(path)) {
        const local = readFileSync(resolve(cwd, path.slice(3)));
        const same = local.equals(downloadMedia(existing.token, dir, 'original.bin'));
        matches.set(path, same ? existing.token : null);
      }
      const token = matches.get(path);
      return token ? tag.replace(/path="[^"]*"/, `${kind === 'img' ? 'src' : 'token'}="${token}"`) : tag;
    });

    const boards = [...document.content.matchAll(/<whiteboard\b[^>]*>/g)].map(m => attrs(m[0]).token);
    if (!boards.length || !updated.includes('<whiteboard ') || sources.length !== 1) return updated;
    const previous = await boardXml(downloadMedia(sources[0].token, dir, 'previous.md').toString('utf8'));
    if (previous.length !== boards.length) throw new Error('线上画板数量与源码不一致，请先核对文档');
    return updated.replace(/<whiteboard [^>]*>[\s\S]*?<\/whiteboard>/g, tag => {
      const index = previous.indexOf(tag);
      if (index < 0 || !/^\w+$/.test(boards[index] ?? '')) return tag;
      previous[index] = null;
      return `<whiteboard src="${boards[index]}"/>`;
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

// 整篇覆盖已有云文档（评论、文档里另加的内容都会丢），同样回读校验
export async function overwrite(xml, { doc, cwd, revision }) {
  const current = fetchDocument(doc);
  if (revision && String(current.revision_id) !== String(revision)) throw new Error('云文档版本已变化，请先核对改动，未覆盖');
  revision = current.revision_id;
  const content = await reuseMedia(xml, current, cwd);
  const base = /^\d+$/.test(revision) ? ` --revision-id ${revision}` : '';
  const { warnings = [] } = lark(`docs +update --as user --doc ${docRef(doc)} --command overwrite${base} --doc-format xml --content -`, { cwd, input: content });
  return { url: doc, ...verifyPublished(xml, doc, warnings) };
}
