// 把内嵌源码的 HTML 托管到飞书知识库：首次上传后在 .md 末尾写入链接定义，之后按链接原地覆盖，链接不变
import { readFileSync, rmSync } from 'node:fs';
import { lark, parentToken, quote } from './lark.mjs';
import { readLink, wikiToken, writeLink } from './links.mjs';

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

// 飞书只能把节点移到末尾。新节点不在首位时，按原顺序依次移尾其余节点。
function putFirst(dest, matches) {
  const nodes = children(dest);
  const index = nodes.findIndex(matches);
  if (index < 0) throw new Error('在指定知识库目录中未找到新建的节点');
  if (index === 0) return;
  for (const node of nodes) {
    if (node !== nodes[index]) lark(`wiki +move --as user --node-token ${node.node_token} ${dest.flag}`);
  }
}

// 新建云文档的链接可能是 /wiki/ 或 /docx/，按标识排除同名文档和快捷方式。
export function pinPublishedDoc(parent, { url, documentId }) {
  if (parent === 'my_library' || parent.includes('/drive/folder/')) return;
  const token = /\/wiki\/(\w+)/.exec(url)?.[1];
  putFirst(wikiDestination(parentToken(parent)), node => node.obj_type === 'docx' && node.node_type !== 'shortcut' &&
    ((token && node.node_token === token) || (documentId && node.obj_token === documentId)));
}

// 先上传到云空间根目录，再移入知识库
function createIn({ space, flag }, path) {
  const { file_token, url } = lark(`drive +upload --as user --file ${quote(path)}`);
  try {
    const moved = lark(`wiki +move --as user --obj-type file --obj-token ${file_token} --target-space-id ${space} ${flag}`);
    if (!moved.wiki_token) throw new Error(`移入知识库未完成：${JSON.stringify(moved)}`);
    return { link: `${new URL(url).origin}/wiki/${moved.wiki_token}`, token: file_token };
  } catch (err) {
    throw new Error(`${err.message}\n文件已上传到云空间根目录，但没能移入知识库：${url}`);
  }
}

function fileToken(link, label) {
  const token = /^https:\/\/[\w.-]+\/file\/(\w+)/.exec(link)?.[1];
  if (token) return token;
  const node = lark(`wiki +node-get --as user --node-token ${wikiToken(link, `[${label}] `)}`);
  if (node.obj_type !== 'file') throw new Error(`[${label}] 指向的不是文件（${node.obj_type}）：${link}`);
  return node.obj_token;
}

// 只托管 HTML，历史 [feishu-md] 链接保留，不再创建或更新独立的 .md。
function syncHtml(path, mdPath, dest) {
  const label = 'feishu-html';
  const link = readLink(readFileSync(mdPath, 'utf8'), label);
  if (!link) {
    const created = createIn(dest(), path);
    writeLink(mdPath, label, created.link);
    return { ...created, created: true };
  }
  try {
    const token = fileToken(link, label);
    lark(`drive +upload --as user --file ${quote(path)} --file-token ${token}`);
    return { link, token, created: false };
  } catch (err) {
    throw new Error(`${err.message}\n飞书上的文件已删除或无权访问时，删掉 .md 末尾的 [${label}] 行后重新 build，会上传为新文件`);
  }
}

// 成功后删除本地 HTML；失败时抛错，HTML 保留
export function hostDocs(htmlPath, mdPath, { parent }) {
  let target;
  const dest = () => (target ??= destination(parent));
  const html = syncHtml(htmlPath, mdPath, dest);
  rmSync(htmlPath);
  let pinError = null;
  if (html.created && parent !== 'my_library') {
    try {
      const token = wikiToken(html.link, '');
      putFirst(dest(), node => node.node_token === token);
    } catch (err) { pinError = err.message; }
  }
  return { html, pinError };
}
