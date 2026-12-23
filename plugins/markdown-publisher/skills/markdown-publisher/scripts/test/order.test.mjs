import assert from 'node:assert/strict';
import { planMoves } from '../src/feishu-hosting.mjs';

const file = title => ({ obj_type: 'file', title });
const a = file('A.html'), b = file('B.htm'), ma = file('A.md'), mb = file('B.md');
const doc = { obj_type: 'docx', title: 'B' };
const other = file('x.pdf'), orphan = file('C.md');
assert.deepEqual(planMoves([a, doc, b, ma, mb, orphan, other]), []);
assert.deepEqual(planMoves([b, a, ma, mb]), [ma]);
assert.deepEqual(planMoves([a, ma, b, mb]), [ma, mb]);
assert.deepEqual(planMoves([b, a, orphan, ma, mb, other]), [ma, orphan, other]);

// 本次新建的文件排到组内最前；同名时新 HTML 配新 .md，只新建 .md 时仍跟随同名 HTML。
const created = title => ({ ...file(title), node_token: title });
const n = created('N.html'), mn = created('N.md'), a2 = created('A.html'), ma2 = created('A.md');
assert.deepEqual(planMoves([a, doc, ma, other, n, mn], ['N.html', 'N.md']), [a, doc, mn, ma, other]);
assert.deepEqual(planMoves([a, b, ma, mb, a2, ma2], ['A.html', 'A.md']), [a, b, ma2, ma, mb]);
assert.deepEqual(planMoves([a, b, mb, ma2], ['A.md']), [mb]);
assert.deepEqual(planMoves([n, a, doc, mn, ma, other], ['N.html', 'N.md']), []);
assert.deepEqual(planMoves([n, a, doc, mn, ma, other]), []);

// 穷举所有排列，用广度优先搜索独立求出移到末尾的最短路径。
function* permutations(items) {
  if (!items.length) yield [];
  for (const item of items) {
    for (const rest of permutations(items.filter(x => x !== item))) yield [item, ...rest];
  }
}

function distance(start, goal) {
  const queue = [[start, 0]];
  const seen = new Set();
  for (const [state, count] of queue) {
    if (state === goal) return count;
    if (seen.has(state)) continue;
    seen.add(state);
    for (const key of state) queue.push([state.replace(key, '') + key, count + 1]);
  }
}

const all = [a, b, doc, ma, mb, other];
const key = nodes => nodes.map(node => all.indexOf(node)).join('');
for (const nodes of permutations(all)) {
  const docs = nodes.filter(node => [a, b, doc].includes(node));
  const goal = [...docs, ...(docs.indexOf(a) < docs.indexOf(b) ? [ma, mb] : [mb, ma]), other];
  const moves = planMoves(nodes);
  assert.deepEqual([...nodes.filter(node => !moves.includes(node)), ...moves], goal);
  assert.equal(moves.length, distance(key(nodes), key(goal)));
}
