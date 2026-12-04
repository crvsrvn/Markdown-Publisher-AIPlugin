// pull 的资源对应规则：带 data-m2h-src 的 HTML、旧版无标记 HTML（按顺序）、云文档（按文件名）、个数对不上时报错
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { htmlResources, match, references } from '../src/pull.mjs';
import { renderDocument } from '../src/render.mjs';

const mdPath = 'test/sample.md';
const text = readFileSync(mdPath, 'utf8');
const refs = references(text, mdPath).media;
const original = src => readFileSync(resolve(dirname(mdPath), decodeURIComponent(src)));
const { html } = await renderDocument(text, { mdPath });
assert.ok(refs.length >= 3, 'sample.md 至少引用 3 个本地资源');

for (const [name, page] of [['带标记', html], ['旧版无标记', html.replace(/ data-m2h-src="[^"]*"/g, '')]]) {
  const found = match(refs, htmlResources(page).media);
  for (const src of new Set(refs)) assert.deepEqual(found.get(src).data(), original(src), `${name}：${src}`);
}

// 云文档的资源顺序可以和 .md 不同，按文件名对应
const doc = [...new Set(refs)].reverse().map(src => ({ name: basename(decodeURIComponent(src)), data: () => src }));
const byName = match(refs, doc);
for (const src of new Set(refs)) assert.equal(byName.get(src).data(), src, `云文档：${src}`);

assert.throws(() => match(refs, [{ data: () => null }]), /按顺序对应失败/);
console.log('pull 资源对应：通过');
