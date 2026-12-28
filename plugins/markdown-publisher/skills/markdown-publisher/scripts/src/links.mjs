// .md 末尾由工具维护的飞书链接：[feishu-html]（托管）、[feishu-md]（只读旧版）、[feishu-doc]（发布的云文档）。
// 它们是正文不引用的链接定义，不会被渲染，写进 .md 不改变导出结果
import { readFileSync, writeFileSync } from 'node:fs';

const NOTE = '飞书在线版（自动维护）';
const linkDef = label => new RegExp(`^ {0,3}\\[${label}\\]:[ \\t]*<?([^\\s>]+)>?.*$`, 'mi');
const ANY_LINK_DEF = /^ {0,3}\[feishu-[\w-]+\]:/;

export const readLink = (text, label) => linkDef(label).exec(text)?.[1] ?? null;

// 记录最近一次发布或取回的版本，避免意外覆盖之后的改动。
export function docRevision(text) {
  const line = linkDef('feishu-doc').exec(text)?.[0] ?? '';
  return / rev=(\d+)"\s*$/.exec(line)?.[1];
}

// 已有同名链接时原地替换，没有时追加到末尾（紧跟其他飞书链接，不空行）
export function writeLink(mdPath, label, link, revision) {
  const text = readFileSync(mdPath, 'utf8');
  const rev = /^\d+$/.test(revision) ? ` rev=${revision}` : '';
  const line = `[${label}]: ${link} "${NOTE}${rev}"`;
  if (readLink(text, label)) return writeFileSync(mdPath, text.replace(linkDef(label), line));
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const body = text.replace(/(?:\r?\n)+$/, '');
  const gap = ANY_LINK_DEF.test(body.split(/\r?\n/).pop()) ? eol : eol + eol;
  const prefix = text.endsWith(eol + eol) ? text : body + gap;
  writeFileSync(mdPath, `${prefix}${line}${eol}`);
}

// 知识库链接里的节点 token
export function wikiToken(link, what) {
  const token = /\/wiki\/(\w+)/.exec(link)?.[1];
  if (!token) throw new Error(`${what}应为知识库链接（…/wiki/<token>）：${link}`);
  return token;
}
