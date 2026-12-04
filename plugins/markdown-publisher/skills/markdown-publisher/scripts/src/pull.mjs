// 从飞书取回 .md 及其引用的本地资源：先全部下载到缓存目录，再按 .md 里的引用放回本地。
// 资源来源是托管的 HTML（嵌入的数据带 data-m2h-src，记着 .md 里写的路径）或发布的云文档（图片与附件按文件名对应）。
// 旧版 HTML 没有 data-m2h-src，云文档缺文件名时，按出现顺序对应
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fetchDoc, lark, quote } from './lark.mjs';
import { readLink, wikiToken } from './links.mjs';
import { createMd } from './md.mjs';
import { localMedia, splitFrontMatter } from './render.mjs';

const ENTITIES = { '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const unescape = s => s.replace(/&(?:quot|#39|lt|gt|amp);/g, e => ENTITIES[e]);
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescape(v)]));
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
  return { media, css: css && { src: css[1] ? unescape(css[1]) : null, data: () => Buffer.from(`${css[2]}\n`) } };
}

// 云文档里的图片与附件：{ name, data }；外链图片（有 url）不是 .md 的本地资源，跳过
function docResources(doc, dir) {
  const media = [];
  for (const [tag, kind] of fetchDoc(doc).matchAll(/<(img|source)\b[^>]*>/g)) {
    const a = attrs(tag);
    const token = kind === 'img' ? a.src : a.token;
    if (a.url || !/^\w+$/.test(token ?? '')) continue;
    const out = `media-${media.length + 1}`;
    media.push({
      name: a.name ?? null,
      data: () => readFileSync(lark(`docs +media-download --as user --token ${token} --output ./${out} --overwrite`, { cwd: dir }).saved_path),
    });
  }
  return { media, css: null };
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
  if (found.size === new Set(refs).size || bySrc.length) return found;
  if (refs.length !== resources.length) {
    throw new Error(`按顺序对应失败：.md 引用了 ${refs.length} 处本地资源，来源里有 ${resources.length} 个，且没有可用的路径或文件名标记`);
  }
  refs.forEach((src, i) => found.has(src) || found.set(src, resources[i]));
  return found;
}

// 资源来源的类型：[feishu-html] 是 HTML、[feishu-doc] 是云文档；--from 给的链接按链接本身判断
function sourceOf(text, from) {
  if (!from) {
    const html = readLink(text, 'feishu-html');
    if (html) return { kind: 'html', link: html };
    const doc = readLink(text, 'feishu-doc');
    if (doc) return { kind: 'doc', link: doc };
    throw new Error('.md 末尾没有 [feishu-html] 或 [feishu-doc] 链接，用 --from 指定资源来源（托管的 HTML 或发布的云文档）');
  }
  if (/\/docx\//.test(from)) return { kind: 'doc', link: from };
  const node = lark(`wiki +node-get --as user --node-token ${wikiToken(from, '--from ')}`);
  return { kind: node.obj_type === 'docx' ? 'doc' : 'html', link: from };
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

// mdLink：托管的 .md（[feishu-md] 链接）；target：本地 .md 路径；cache：缓存目录（缺省为系统临时目录）
export function pull(mdLink, target, { from = null, cache = null, force = false } = {}) {
  const dir = resolve(cache ?? join(tmpdir(), 'markdown-publisher-pull', fileLink(mdLink).split('/').pop()));
  mkdirSync(join(dir, 'assets'), { recursive: true });
  const cachedMd = download(mdLink, dir, basename(target));
  const text = readFileSync(cachedMd, 'utf8');
  const source = sourceOf(text, from);
  const res = source.kind === 'html'
    ? htmlResources(readFileSync(download(source.link, dir, `${basename(target, extname(target))}.html`), 'utf8'))
    : docResources(source.link, dir);
  const refs = references(text, target);
  const found = match(refs.media, res.media);
  if (refs.css && res.css) found.set(refs.css, res.css);
  // 资源先解到缓存目录（按序号命名，避开 .md 里的 ../ 路径），再统一放到 .md 引用的位置
  const files = [{ from: cachedMd, to: resolve(target) }];
  [...found].forEach(([src, r], i) => {
    const path = decodeURIComponent(src.replace(/[?#].*$/, ''));
    const cached = join(dir, 'assets', `${i + 1}-${basename(path)}`);
    writeFileSync(cached, r.data());
    files.push({ from: cached, to: resolve(dirname(resolve(target)), path) });
  });
  const missing = [...new Set([...refs.media, ...(refs.css ? [refs.css] : [])])].filter(src => !found.has(src));
  return { cache: dir, source, written: place(files, force), missing };
}
