// 从本地或托管的 HTML、飞书云文档、旧版独立 .md 取回源码和资源。只将文件路径和诊断信息交给调用方。
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { attrs, docMedia, docRef, downloadMedia, fetchDocument, lark, quote } from './lark.mjs';
import { readLink, wikiToken, writeLink } from './links.mjs';
import { createMd } from './md.mjs';
import { localMedia, splitFrontMatter } from './render.mjs';

const fileLink = link => {
  const url = /^https:\/\/[\w.-]+\/(?:wiki|file)\/\w+/.exec(link)?.[0];
  if (!url) throw new Error(`应为飞书知识库或云空间文件的链接：${link}`);
  return url;
};

// 下载托管的文件（.md、HTML）到缓存目录
function download(link, dir, name) {
  lark(`drive +download --as user --url ${fileLink(link)} --output ${quote(`./${name}`)} --overwrite`, { cwd: dir });
  return join(dir, name);
}

// .md 引用的本地资源，按出现顺序（同一文件出现几次就有几项，与 HTML、云文档里的资源一一对应）；样式文件另列
export function references(text, mdPath) {
  const [front, source] = splitFrontMatter(text);
  const media = localMedia(createMd().parse(source, { front }), mdPath).map(r => r.src);
  return { media, css: front.css ?? null };
}

// 数据块在 head 中，不执行页面脚本，也不从渲染后的正文反推源码。
export function embeddedMarkdown(html) {
  const match = /<script type="application\/octet-stream" id="m2h-markdown" data-sha256="([a-f0-9]{64})">([A-Za-z0-9+/=]+)<\/script>/.exec(html);
  if (!match) throw new Error('HTML 没有完整的内嵌 Markdown，请提供原始 .md 或旧版托管的 .md 链接');
  const bytes = gunzipSync(Buffer.from(match[2], 'base64'), { maxOutputLength: 64 * 1024 * 1024 });
  if (createHash('sha256').update(bytes).digest('hex') !== match[1]) throw new Error('内嵌 Markdown 校验失败');
  return bytes;
}

// 托管 HTML 里嵌入的资源：{ src, data }；只看正文与文件头样式，模板脚本里的字符串不算
export function htmlResources(html) {
  const main = html.slice(html.indexOf('<main class="hs-doc"'), html.lastIndexOf('</main>'));
  const media = [...main.matchAll(/<img\b[^>]*>|<script type="application\/octet-stream"[^>]*>([^<]*)<\/script>/g)].map(([tag, script]) => {
    const a = attrs(tag.slice(0, tag.indexOf('>') + 1));
    const data = script ?? /^data:[^;]+;base64,(.*)$/.exec(a.src ?? '')?.[1];
    return data == null ? null : { src: a['data-m2h-src'] ?? null, data: () => Buffer.from(data, 'base64') };
  }).filter(Boolean);
  // 页面样式：新版带 data-m2h-src；旧版是紧跟 m2h-presets 的那个 <style>
  const css = /<style data-m2h-src="([^"]*)">\n([\s\S]*?)\n<\/style>/.exec(html)
    ?? /<style id="m2h-presets">[\s\S]*?<\/style>\n<style()>\n([\s\S]*?)\n<\/style>\n<\/head>/.exec(html);
  return { media, css: css && { src: css[1] ? unescape(css[1]) : null, data: () => Buffer.from(html.includes('id="m2h-markdown"') ? css[2] : `${css[2]}\n`) } };
}

// 部分飞书版本回读时保留上传路径的原文件名。只认插件说明之后的唯一 Markdown 附件。
function docResources(link, dir) {
  const document = fetchDocument(link);
  const { media, sources } = docMedia(document);
  const resource = ({ name, token }, i) => ({
    name,
    data: () => downloadMedia(token, dir, `media-${i}`),
  });
  return { media: media.map(resource), css: null, sources: sources.map(s => resource(s, 'source.md')), revision: document.revision_id };
}

// .md 里的每个引用对应哪个资源：HTML 按 data-m2h-src，云文档按文件名，都没有时按顺序（个数必须一致）
export function match(refs, resources) {
  const found = new Map();
  const bySrc = resources.filter(r => r.src);
  const byName = resources.filter(r => r.name);
  const nameOf = src => basename(decodeURIComponent(src.replace(/[?#].*$/, '')));
  for (const src of new Set(refs)) {
    const hit = bySrc.find(r => r.src === src) ?? byName.find(r => r.name === nameOf(src));
    if (hit) found.set(src, hit);
  }
  if (found.size === new Set(refs).size || bySrc.length || (byName.length && byName.length === resources.length)) return found;
  if (refs.length !== resources.length) {
    throw new Error(`按顺序对应失败：.md 引用了 ${refs.length} 处本地资源，来源里有 ${resources.length} 个，且没有可用的路径或文件名标记`);
  }
  refs.forEach((src, i) => found.has(src) || found.set(src, resources[i]));
  return found;
}

function identify(input) {
  if (/^https:\/\/[\w.-]+\/docx\//.test(input)) return { kind: 'doc', link: docRef(input) };
  if (!/^https:\/\//.test(input)) {
    if (!/\.html?$/i.test(input)) throw new Error('本地取回请提供 HTML 文件路径');
    return { kind: 'html', link: resolve(input), local: true };
  }
  const link = fileLink(input);
  if (link.includes('/file/')) return { kind: 'file', link };
  const node = lark(`wiki +node-get --as user --node-token ${wikiToken(link, '')}`);
  if (node.obj_type === 'docx') return { kind: 'doc', link };
  if (node.obj_type !== 'file') throw new Error('该知识库节点不是文件或云文档');
  return { kind: /\.md$/i.test(node.title) ? 'md' : 'html', link };
}

function readSource(source, dir) {
  if (source.kind === 'doc') return docResources(source.link, dir);
  const path = source.local ? source.link : download(source.link, dir, 'download.bin');
  const content = readFileSync(path, 'utf8');
  if (source.kind === 'file') {
    source.kind = /^\s*(?:<!doctype html|<html\b)/i.test(content) ? 'html' : 'md';
  }
  if (source.kind === 'md') {
    if (content.includes('\0') || /^\s*<!doctype html/i.test(content)) throw new Error('取回的文件不是 Markdown');
    return { text: content };
  }
  return { ...htmlResources(content), html: content };
}

// 旧版托管的 .md 没有内嵌资源，沿用原链接。新版只从本次指定的成品提取。
function legacySource(text) {
  const html = readLink(text, 'feishu-html');
  if (html) return { kind: 'html', link: fileLink(html) };
  const doc = readLink(text, 'feishu-doc');
  if (doc) return { kind: 'doc', link: docRef(doc) };
  throw new Error('旧版 .md 没有资源链接，请用 --from 指定 HTML 或云文档');
}

function extract(input, dir, from) {
  const origin = identify(input);
  const data = readSource(origin, dir);
  let bytes;
  if (origin.kind === 'html') bytes = embeddedMarkdown(data.html);
  else if (origin.kind === 'doc') {
    if (data.sources.length !== 1) throw new Error('未找到唯一的 Markdown-Publisher 文末源码附件，请提供原始 .md 或托管的 HTML');
    bytes = data.sources[0].data();
  } else bytes = Buffer.from(data.text);

  // 首次发布时原文还没有自身链接。缓存保留原始字节，工作副本绑定本次取回的目标，避免覆盖旧文档。
  const cachedMd = join(dir, 'working.md');
  writeFileSync(join(dir, 'original.md'), bytes);
  writeFileSync(cachedMd, bytes);
  if (origin.kind === 'doc') writeLink(cachedMd, 'feishu-doc', origin.link, data.revision);
  if (origin.kind === 'html' && !origin.local) writeLink(cachedMd, 'feishu-html', origin.link);
  const source = from ? identify(from) : origin.kind === 'md' ? legacySource(data.text) : origin;
  const res = source === origin ? data : readSource(source, dir);
  if (!res.media) throw new Error('--from 必须指向 HTML 或飞书云文档');
  return { cachedMd, source, res };
}

// 不信任外部文件里的路径。只在目标目录内恢复媒体和样式，拒绝路径穿越和符号链接。
function assetPath(target, src, css) {
  const base = dirname(resolve(target));
  const path = css ? src : decodeURIComponent(src.replace(/[?#].*$/, ''));
  const out = resolve(base, path);
  const rel = relative(base, out);
  if (isAbsolute(path) || isAbsolute(rel) || /^\.\.([\\/]|$)/.test(rel) || /[:\0]/.test(path)
    || !(css ? /\.css$/i : /\.(png|jpe?g|gif|webp|avif|bmp|svg|mp4|m4v|webm|ogv|ogg|mov)$/i).test(out)) {
    throw new Error(`资源路径不安全或类型不支持：${src}`);
  }
  for (let current = out; relative(base, current); current = dirname(current)) {
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`资源路径含符号链接：${src}`);
  }
  return out;
}

// 先检查全部冲突再写入：已有且内容相同的跳过，内容不同时没有 --force 就报错，不写半截
function place(files, force) {
  const sameBytes = (a, b) => readFileSync(a).equals(readFileSync(b));
  const todo = files.filter(f => !existsSync(f.to) || !sameBytes(f.from, f.to));
  const conflicts = todo.filter(f => existsSync(f.to)).map(f => f.to);
  if (conflicts.length && !force) throw new Error(`本地已有内容不同的文件，加 --force 覆盖：\n  ${conflicts.join('\n  ')}`);
  for (const f of todo) {
    mkdirSync(dirname(f.to), { recursive: true });
    copyFileSync(f.from, f.to);
  }
  return todo.map(f => f.to);
}

export function pull(input, target, { from = null, cache = null, force = false } = {}) {
  if (!/\.md$/i.test(target)) throw new Error('取回目标必须为 .md');
  const root = resolve(cache ?? tmpdir());
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'markdown-publisher-'));
  const { cachedMd, source, res } = extract(input, dir, from);
  const text = readFileSync(cachedMd, 'utf8');
  const refs = references(text, target);
  const found = match(refs.media, res.media);
  if (refs.css && res.css) found.set(refs.css, res.css);
  const files = [{ from: cachedMd, to: resolve(target) }];
  [...found].forEach(([src, r], i) => {
    const to = assetPath(target, src, src === refs.css);
    const cached = join(dir, `asset-${i + 1}-${basename(to)}`);
    writeFileSync(cached, r.data());
    files.push({ from: cached, to });
  });
  const missing = [...new Set([...refs.media, ...(refs.css ? [refs.css] : [])])].filter(src => !found.has(src));
  return { cache: dir, source, written: place(files, force), missing };
}
