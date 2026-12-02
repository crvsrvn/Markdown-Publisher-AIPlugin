// 项目配置 markdown-publisher.json：从 .md 所在目录逐级向上查找，最近的一份生效；找不到时用默认行为
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const CONFIG_NAME = 'markdown-publisher.json';

// { feishuHosting: { enabled, parent } }：build 后把 HTML 和 .md 托管到飞书，parent 为 my_library 或知识库节点链接
function parse(file) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    throw new Error(`${file} 不是合法的 JSON：${err.message}`);
  }
  const feishu = config.feishuHosting;
  if (feishu === undefined) return {};
  if (typeof feishu?.enabled !== 'boolean') throw new Error(`${file}：feishuHosting.enabled 应为 true 或 false`);
  if (feishu.enabled && typeof feishu.parent !== 'string') throw new Error(`${file}：feishuHosting.parent 应为 my_library 或知识库节点链接`);
  return { feishuHosting: feishu };
}

export function loadConfig(mdPath) {
  for (let dir = dirname(resolve(mdPath)); ; dir = dirname(dir)) {
    const file = join(dir, CONFIG_NAME);
    if (existsSync(file)) return parse(file);
    if (dirname(dir) === dir) return {};
  }
}
