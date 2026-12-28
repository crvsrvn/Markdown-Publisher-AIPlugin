// 把导出的 HTML 和源 .md 托管到飞书知识库：首次上传后在 .md 末尾写入链接定义，之后按链接原地覆盖，链接不变
import { readFileSync, rmSync } from 'node:fs';
import { lark, parentToken, quote } from './lark.mjs';
import { readLink, wikiToken, writeLink } from './links.mjs';

const KINDS = {
  html: { label: 'feishu-html', create: 'drive +upload', overwrite: 'drive +upload' },
  md: { label: 'feishu-md', create: 'markdown +create', overwrite: 'markdown +overwrite' },
};

// 父级：my_library（个人文档库根目录）或知识库节点链接
function destination(parent) {
  if (parent === 'my_library') return { space: lark('api GET /open-apis/wiki/v2/spaces/my_library --as user').space.space_id, flag: '' };
  return wikiDestination(wikiToken(parent, 'feishuHosting.parent '));
}

function wikiDestination(token) {
  const node = lark(`wiki +node-get --as user --node-token ${token}`);
  return { space: node.space_id, parent: node.node_token, flag: `--target-parent-token ${node.node_token}` };
}

function children({ space, parent }) {
  const nodes = [];
  let page = '';
  do {
    // 参数只有 token，\" 转义在 cmd 和 sh 下都能原样传给 lark-cli
    const params = JSON.stringify({ parent_node_token: parent, page_size: 50, ...(page && { page_token: page }) }).replace(/"/g, '\\"');
    const data = lark(`api GET /open-apis/wiki/v2/spaces/${space}/nodes --as user --params "${params}"`);
    nodes.push(...(data.items ?? []));
    page = data.has_more ? data.page_token : '';
  } while (page);
  return nodes;
}

// 新成品置顶，其余非 .md 节点保持手动顺序。.md 统一在下，按同名 HTML 或云文档的出现次序配对。
export function planMoves(nodes, created = []) {
  const isNew = node => created.includes(node.node_token);
  const nonMarkdown = [], markdown = [];
  for (const node of [...nodes.filter(isNew), ...nodes.filter(node => !isNew(node))]) {
    if (node.obj_type === 'file' && /\.md$/i.test(node.title)) markdown.push(node);
    else nonMarkdown.push(node);
  }
  const ranks = new Map();
  for (let index = nonMarkdown.length - 1; index >= 0; index--) {
    const node = nonMarkdown[index];
    let name;
    if (node.obj_type === 'docx') name = node.title;
    else if (node.obj_type === 'file' && /\.html?$/i.test(node.title)) name = node.title.replace(/\.html?$/i, '');
    else continue;
    if (!ranks.has(name)) ranks.set(name, []);
    ranks.get(name).push(index);
  }
  const matched = [];
  const unmatched = [];
  for (const node of markdown) {
    const rank = ranks.get(node.title.replace(/\.md$/i, ''))?.pop();
    if (rank === undefined) unmatched.push(node);
    else matched[rank] = node;
  }
  const order = [...nonMarkdown, ...matched.filter(Boolean), ...unmatched];

  // 只能移到末尾，未移动的节点必然构成目标前缀。在原序列中贪心匹配最长的这种子序列，剩余节点各移一次即最少。
  let kept = 0;
  for (const node of nodes) {
    if (node === order[kept]) kept++;
  }
  return order.slice(kept);
}

function sortChildren(dest, created, nodes = children(dest)) {
  for (const node of planMoves(nodes, created)) lark(`wiki +move --as user --node-token ${node.node_token} ${dest.flag}`);
}

// 新建云文档的链接可能是 /wiki/ 或 /docx/。只在指定父级中按节点或文档标识定位，避免同名误排。
export function sortPublishedDoc(parent, { url, documentId }) {
  if (parent === 'my_library' || parent.includes('/drive/folder/')) return;
  const dest = wikiDestination(parentToken(parent));
  const nodes = children(dest);
  const token = /\/wiki\/(\w+)/.exec(url)?.[1] ?? documentId;
  const doc = nodes.find(node => node.obj_type === 'docx' && node.node_type !== 'shortcut' &&
    (node.node_token === token || node.obj_token === documentId));
  if (!doc) throw new Error('在指定知识库目录中未找到新建的云文档');
  sortChildren(dest, [doc.node_token], nodes);
}

// 先上传到云空间根目录，再移入知识库
function createIn({ space, flag }, command, path) {
  const { file_token, url } = lark(`${command} --as user --file ${quote(path)}`);
  try {
    const moved = lark(`wiki +move --as user --obj-type file --obj-token ${file_token} --target-space-id ${space} ${flag}`);
    if (!moved.wiki_token) throw new Error(`移入知识库未完成：${JSON.stringify(moved)}`);
    return { link: `${new URL(url).origin}/wiki/${moved.wiki_token}`, token: file_token };
  } catch (err) {
    throw new Error(`${err.message}\n文件已上传到云空间根目录，但没能移入知识库：${url}`);
  }
}

function fileToken(link, label) {
  const node = lark(`wiki +node-get --as user --node-token ${wikiToken(link, `[${label}] `)}`);
  if (node.obj_type !== 'file') throw new Error(`[${label}] 指向的不是文件（${node.obj_type}）：${link}`);
  return node.obj_token;
}

// 有链接就原地覆盖，没有就新建；每新建一个就立即写入链接，后续步骤失败时重跑也不会重复上传
function sync(kind, path, mdPath, dest) {
  const { label, create, overwrite } = KINDS[kind];
  const link = readLink(readFileSync(mdPath, 'utf8'), label);
  if (!link) {
    const created = createIn(dest(), create, path);
    writeLink(mdPath, label, created.link);
    return { ...created, created: true };
  }
  try {
    const token = fileToken(link, label);
    lark(`${overwrite} --as user --file ${quote(path)} --file-token ${token}`);
    return { link, token, created: false };
  } catch (err) {
    throw new Error(`${err.message}\n飞书上的文件已删除或无权访问时，删掉 .md 末尾的 [${label}] 行后重新 build，会上传为新文件`);
  }
}

// 成功后删除本地 HTML；失败时抛错，HTML 保留
export function hostDocs(htmlPath, mdPath, { parent }) {
  let target;
  const dest = () => (target ??= destination(parent));
  const html = sync('html', htmlPath, mdPath, dest);
  const md = sync('md', mdPath, mdPath, dest);
  // 新建的 .md 上传时还没有自己的链接，补传一次
  if (md.created) lark(`markdown +overwrite --as user --file ${quote(mdPath)} --file-token ${md.token}`);
  rmSync(htmlPath);
  // 个人文档库根目录里还有用户自己的文档，不整理；排序只影响观感，失败不算托管失败
  let sortError = null;
  if (parent !== 'my_library') {
    const created = [html, md].filter(file => file.created).map(file => wikiToken(file.link, ''));
    try { sortChildren(dest(), created); } catch (err) { sortError = err.message; }
  }
  return { html, md, sortError };
}
