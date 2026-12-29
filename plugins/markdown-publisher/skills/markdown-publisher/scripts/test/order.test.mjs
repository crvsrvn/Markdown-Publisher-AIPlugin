import assert from 'node:assert/strict';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { pinPublishedDoc } from '../src/feishu-hosting.mjs';

const doc = { obj_type: 'docx', node_token: 'new', obj_token: 'id', title: 'A' };
const siblings = [
  { obj_type: 'file', node_token: 'md', title: 'A.md' },
  { obj_type: 'docx', node_token: 'old', obj_token: 'oldId', title: 'A' },
  { obj_type: 'docx', node_type: 'shortcut', node_token: 'shortcut', obj_token: 'id' },
  { obj_type: 'file', node_token: 'orphan', title: 'B.md' },
  { obj_type: 'file', node_token: 'html', title: 'A.html' },
];
const result = { url: 'https://example.feishu.cn/docx/id', documentId: 'id' };
const originalSpawn = child.spawnSync;
const ok = data => ({ stdout: JSON.stringify({ ok: true, data }), stderr: '' });
let nodes;
const moved = [];

try {
  child.spawnSync = cmd => {
    if (cmd.includes('wiki +node-get')) return ok({ space_id: 'space', node_token: 'parent' });
    if (cmd.includes('spaces/space/nodes')) {
      if (cmd.includes('page_token')) return ok({ items: nodes.slice(2) });
      return ok({ items: nodes.slice(0, 2), has_more: true, page_token: 'next' });
    }
    const token = /wiki \+move --as user --node-token (\w+) --target-parent-token parent$/.exec(cmd)?.[1];
    if (!token) throw new Error('意外的飞书命令：' + cmd);
    const index = nodes.findIndex(node => node.node_token === token);
    assert.ok(index >= 0);
    moved.push(token);
    nodes.push(...nodes.splice(index, 1));
    return ok({});
  };
  syncBuiltinESMExports();

  // 模拟飞书在任意位置插入新文档，验证最终顺序和已置顶时的零移动。
  for (let i = 0; i <= siblings.length; i++) {
    nodes = [...siblings];
    nodes.splice(i, 0, doc);
    moved.length = 0;
    pinPublishedDoc('parent', i % 2 ? result : { url: 'https://example.feishu.cn/wiki/new' });
    assert.deepEqual(nodes, [doc, ...siblings]);
    assert.deepEqual(moved, i ? siblings.map(node => node.node_token) : []);
  }

  nodes = [...siblings];
  moved.length = 0;
  assert.throws(() => pinPublishedDoc('parent', result), /未找到/);
  assert.deepEqual(moved, []);
  console.log('云文档置顶与已有节点顺序：通过');
} finally {
  child.spawnSync = originalSpawn;
  syncBuiltinESMExports();
}
