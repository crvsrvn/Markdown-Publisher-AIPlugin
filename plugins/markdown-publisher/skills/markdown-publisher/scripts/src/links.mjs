// .md 末尾由工具维护的飞书链接：[feishu-html] / [feishu-md]（托管）、[feishu-doc]（发布的云文档）。
// 它们是正文不引用的链接定义，不会被渲染，写进 .md 不改变导出结果
import { readFileSync, writeFileSync } from 'node:fs';

const NOTE = '飞书在线版（自动维护）';
const linkDef = label => new RegExp(`^ {0,3}\\[${label}\\]:[ \\t]*<?([^\\s>]+)>?.*$`, 'mi');
const ANY_LINK_DEF = /^ {0,3}\[feishu-[\w-]+\]:/;

export const readLink = (text, label) => linkDef(label).exec(text)?.[1] ?? null;

// 已有同名链接时原地替换，没有时追加到末尾（紧跟其他飞书链接，不空行）
export function writeLink(mdPath, label, link) {
  const text = readFileSync(mdPath, 'utf8');
  const line = `[${label}]: ${link} "${NOTE}"`;
  if (readLink(text, label)) return writeFileSync(mdPath, text.replace(linkDef(label), line));
  const body = text.trimEnd();
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const gap = ANY_LINK_DEF.test(body.split(/\r?\n/).pop()) ? eol : eol + eol;
  writeFileSync(mdPath, `${body}${gap}${line}${eol}`);
}

// 知识库链接里的节点 token
export function wikiToken(link, what) {
  const token = /\/wiki\/(\w+)/.exec(link)?.[1];
  if (!token) throw new Error(`${what}应为知识库链接（…/wiki/<token>）：${link}`);
  return token;
}
