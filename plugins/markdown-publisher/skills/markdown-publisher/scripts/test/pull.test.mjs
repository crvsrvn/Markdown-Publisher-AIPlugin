// pull 的资源对应规则：带 data-m2h-src 的 HTML、旧版无标记 HTML（按顺序）、云文档（按文件名）、个数对不上时报错
import assert from 'node:assert/strict';
import child from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { renderFeishu } from '../src/feishu.mjs';
import { hostDocs } from '../src/feishu-hosting.mjs';
import { publish, overwrite } from '../src/lark.mjs';
import { docRevision, readLink } from '../src/links.mjs';
import { AI_MARKER, AI_NOTE } from '../src/util.mjs';
import { embeddedMarkdown, htmlResources, match, pull, references } from '../src/pull.mjs';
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

assert.equal(match(['Assets/a.png'], [{ name: 'b.png' }]).size, 0);
assert.throws(() => match(refs, [{ data: () => null }]), /按顺序对应失败/);
console.log('pull 资源对应：通过');

// 通过真实渲染器生成成品，仅模拟飞书命令。原始 Markdown 和资源应能逐字节取回。
const dir = mkdtempSync(join(tmpdir(), 'publisher-test-'));
const target = name => join(dir, name, 'sample.md');
const page = join(dir, 'sample.html');
const host = 'https://example.feishu.cn';
const url = host + '/wiki/doc';
const source = '\uFEFF' + text.replace(/\r?\n/g, '\r\n') + '\r\n<!-- </script> -->  \r\n';
const bytes = Buffer.from(source);
const published = (await renderDocument(source, { mdPath })).html;
const { xml } = await renderFeishu(source, { mdPath });
assert.ok(xml.endsWith('<figure view-type="Card"><source path="@./sample.md" name="sample.source.md"/></figure></p>\n'));
assert.deepEqual(embeddedMarkdown(published), bytes);
assert.throws(() => embeddedMarkdown(published.replace(/data-sha256="\w+"/, 'data-sha256="' + '0'.repeat(64) + '"')), /校验失败/);
assert.throws(() => embeddedMarkdown('<html></html>'), /内嵌 Markdown/);
assert.ok(published.includes(AI_NOTE));
assert.ok(xml.includes(`<p folded="true"><span text-color="gray">AI读写源码</span><p><span text-color="gray">${AI_MARKER}`));

let content = xml.replace(/path="@\.\/Assets\/(\w+)\.\w+"/g, 'token="$1"')
  .replace('path="@./sample.md"', 'token="source"');
const calls = [];
const originalSpawn = child.spawnSync;
const ok = data => ({ stdout: JSON.stringify({ ok: true, data }), stderr: '' });
const legacy = source + '\r\n[feishu-html]: ' + host + '/wiki/html\r\n';
function fakeLark(cmd, opts) {
  calls.push(cmd);
  if (cmd.includes('wiki +node-get')) {
    const key = cmd.split(' ').pop();
    if (key === 'parent') return ok({ space_id: 'space', node_token: key });
    return ok({ obj_type: key === 'doc' ? 'docx' : 'file', title: key === 'legacy' ? 'sample.md' : 'sample.html', obj_token: key });
  }
  if (cmd.includes('drive +download') || cmd.includes('docs +media-download')) {
    const out = cmd.match(/--output ['"]?([^'" ]+)/)[1];
    const token = cmd.match(/--token (\w+)/)?.[1];
    const file = token && refs.find(src => basename(src).startsWith(token + '.'));
    const data = token ? (file ? original(file) : bytes) : cmd.includes('wiki/legacy') ? legacy : published;
    writeFileSync(join(opts.cwd, out), data);
    return ok({ saved_path: out });
  }
  if (cmd.includes('docs +fetch')) return ok({ document: { content, revision_id: 7 } });
  if (cmd.includes('docs +update')) {
    assert.ok(opts.input.includes('<whiteboard src="board"/>'));
    assert.ok(opts.input.includes('<source token="clip"'));
    assert.ok(opts.input.includes('<img src="arch"'));
    assert.equal((opts.input.match(/path="@\.\//g) ?? []).length, 1);
    return ok({});
  }
  if (cmd.includes('docs +create')) return ok({ document: { url, document_id: 'doc' } });
  if (cmd.includes('spaces/space/nodes')) {
    return ok({ items: [{ node_token: 'md', obj_type: 'file', title: 'sample.md' }, { node_token: 'html' }] });
  }
  if (cmd.includes('spaces/my_library')) return ok({ space: { space_id: 'root' } });
  if (cmd.includes('drive +upload')) return ok({ file_token: 'file', url: host + '/file/file' });
  if (cmd.includes('wiki +move')) return ok({ wiki_token: 'html' });
  throw new Error('意外的飞书命令：' + cmd);
}

function checkPull(input, name, expected = bytes) {
  const result = pull(input, target(name), { cache: dir });
  assert.deepEqual(readFileSync(join(result.cache, 'original.md')), expected);
  assert.deepEqual(result.missing, []);
  for (const src of refs) assert.deepEqual(readFileSync(resolve(dirname(target(name)), src)), original(src));
  return readFileSync(target(name), 'utf8');
}

try {
  child.spawnSync = fakeLark;
  syncBuiltinESMExports();
  writeFileSync(page, published);
  assert.equal(checkPull(page, 'local'), source);
  assert.equal(calls.length, 0);
  writeFileSync(target('local'), '本地修改');
  assert.throws(() => pull(page, target('local'), { cache: dir }), /已有内容不同/);
  assert.equal(readFileSync(target('local'), 'utf8'), '本地修改');

  const hosted = checkPull(host + '/wiki/html', 'online');
  assert.equal(readLink(hosted, 'feishu-html'), host + '/wiki/html');
  assert.equal(checkPull(host + '/wiki/legacy', 'legacy', Buffer.from(legacy)), legacy);
  const restored = checkPull(url + '?from=share', 'doc');
  assert.equal(readLink(restored, 'feishu-doc'), url);
  assert.equal(docRevision(restored), '7');
  assert.equal(readLink(checkPull(host + '/docx/new', 'new'), 'feishu-doc'), host + '/docx/new');

  assert.deepEqual(publish(xml, { parent: 'my_library', cwd: dir }).problems, []);
  const folded = content;
  for (const invalid of [
    folded.replace('<p folded="true">', '<p>'),
    folded.replace('<p folded="true">', '<h9 folded="true">').replace('</figure></p>', '</figure></h9>'),
    folded.replace('</p><figure view-type="Card">', '</p></p><figure view-type="Card">').replace('</figure></p>', '</figure>'),
  ]) {
    content = invalid;
    assert.deepEqual(publish(xml, { parent: 'my_library', cwd: dir }).problems, ['文末说明和附件未在默认折叠的普通段落内']);
  }
  content = folded;
  content = content.replace(/<whiteboard [\s\S]*?<\/whiteboard>/, '<whiteboard token="board"/>');
  await assert.rejects(overwrite(xml, { doc: url, cwd: dir, revision: '6' }), /版本已变化/);
  assert.deepEqual((await overwrite(xml, { doc: url, cwd: dirname(resolve(mdPath)), revision: docRevision(restored) })).problems, []);
  assert.ok(calls.some(cmd => cmd.includes('--revision-id 7')));
  content += '<source token="extra" name="duplicate.md"/>';
  assert.throws(() => pull(url, target('duplicate'), { cache: dir }), /唯一/);
  content = '<p>普通文档</p><source token="other" name="other.md"/>';
  assert.throws(() => pull(url, target('missing'), { cache: dir }), /唯一/);
  assert.equal(existsSync(target('missing')), false);

  writeFileSync(target('local'), source);
  hostDocs(page, target('local'), { parent: 'my_library' });
  assert.equal(readLink(readFileSync(target('local'), 'utf8'), 'feishu-html'), host + '/wiki/html');
  assert.ok(!calls.some(cmd => cmd.includes('markdown +')));
  assert.equal(calls.filter(cmd => cmd.includes('drive +upload')).length, 1);
  const config = { parent: host + '/wiki/parent' };
  writeFileSync(target('local'), source);
  writeFileSync(page, published);
  assert.equal(hostDocs(page, target('local'), config).pinError, null);
  assert.deepEqual(calls.filter(cmd => cmd.includes('wiki +move') && cmd.includes('--node-token')),
    ['lark-cli wiki +move --as user --node-token md --target-parent-token parent']);

  // 原位覆盖 HTML 只查询文件并上传，不读取父目录或移动节点。
  calls.length = 0;
  writeFileSync(page, published);
  assert.equal(hostDocs(page, target('local'), config).html.created, false);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /wiki \+node-get .*--node-token html$/);
  assert.match(calls[1], /drive \+upload .*--file-token html$/);
  console.log('离线、托管 HTML、飞书文档附件与旧版源码往返：通过');
} finally {
  child.spawnSync = originalSpawn;
  syncBuiltinESMExports();
  if (dirname(dir) === resolve(tmpdir()) && basename(dir).startsWith('publisher-test-')) rmSync(dir, { recursive: true });
}
