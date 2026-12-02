// 把导出的 HTML 托管到飞书知识库：首次上传并在 .md 末尾写入链接定义，之后按该链接原地覆盖，链接不变
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { lark } from './lark.mjs';

const LINK_LABEL = 'feishu-html';
// 正文不引用的链接定义不会被渲染，写进 .md 不改变导出结果
const LINK_DEF = new RegExp(`^ {0,3}\\[${LINK_LABEL}\\]:[ \\t]*<?([^\\s>]+)>?`, 'mi');

// lark-cli 经 shell 调用：Windows 的 cmd 只认双引号，且双引号内仍会展开 %VAR%
function quote(path) {
  if (process.platform !== 'win32') return `'${path.replace(/'/g, `'\\''`)}'`;
  if (/["%]/.test(path)) throw new Error(`路径含 " 或 %，无法交给 lark-cli：${path}`);
  return `"${path}"`;
}

const wikiToken = (link, what) => {
  const token = /\/wiki\/(\w+)/.exec(link)?.[1];
  if (!token) throw new Error(`${what}应为知识库链接（…/wiki/<token>）：${link}`);
  return token;
};

// 父级：my_library（个人文档库根目录）或知识库节点链接
function destination(parent) {
  if (parent === 'my_library') return { space: lark('api GET /open-apis/wiki/v2/spaces/my_library --as user').space.space_id, flag: '' };
  const node = lark(`wiki +node-get --as user --node-token ${wikiToken(parent, 'feishuHtml.parent ')}`);
  return { space: node.space_id, flag: `--target-parent-token ${node.node_token}` };
}

function upload(htmlPath, parent) {
  const { space, flag } = destination(parent);
  const { file_token, url } = lark(`drive +upload --as user --file ${quote(htmlPath)}`);
  try {
    const moved = lark(`wiki +move --as user --obj-type file --obj-token ${file_token} --target-space-id ${space} ${flag}`);
    if (!moved.wiki_token) throw new Error(`移入知识库未完成：${JSON.stringify(moved)}`);
    return `${new URL(url).origin}/wiki/${moved.wiki_token}`;
  } catch (err) {
    throw new Error(`${err.message}\n文件已上传到云空间根目录，但没能移入知识库：${url}`);
  }
}

function overwrite(htmlPath, link) {
  const node = lark(`wiki +node-get --as user --node-token ${wikiToken(link, `[${LINK_LABEL}] `)}`);
  if (node.obj_type !== 'file') throw new Error(`[${LINK_LABEL}] 指向的不是文件（${node.obj_type}）：${link}`);
  lark(`drive +upload --as user --file ${quote(htmlPath)} --file-token ${node.obj_token}`);
}

const OVERWRITE_HINT = `\n飞书上的文件已删除或无权访问时，删掉 .md 末尾的 [${LINK_LABEL}] 行后重新 build，会上传为新文件`;

// 成功后删除本地 HTML；失败时抛错，HTML 保留
export function hostHtml(htmlPath, mdPath, { parent }) {
  const md = readFileSync(mdPath, 'utf8');
  let url = LINK_DEF.exec(md)?.[1];
  const created = !url;
  if (created) {
    url = upload(htmlPath, parent);
    const eol = md.includes('\r\n') ? '\r\n' : '\n';
    writeFileSync(mdPath, `${md.trimEnd()}${eol}${eol}[${LINK_LABEL}]: ${url} "飞书在线版（自动维护）"${eol}`);
  } else {
    try { overwrite(htmlPath, url); } catch (err) { throw new Error(err.message + OVERWRITE_HINT); }
  }
  rmSync(htmlPath);
  return { url, created };
}
