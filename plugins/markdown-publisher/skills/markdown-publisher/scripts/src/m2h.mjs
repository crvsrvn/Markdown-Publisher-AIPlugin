// Markdown-Publisher 命令行
//   build  <doc.md> [-o <out.html>] [--offline]     导出单文件 HTML（默认与 .md 同目录同名）；项目配置启用 feishuHosting 时托管内嵌源码的 HTML 到飞书，--offline 跳过
//   feishu <doc.md> -o <out.xml> | --parent <父级> | --overwrite
//                                                   导出飞书云文档 XML；或经 lark-cli 发布为新的云文档（链接写入 .md 末尾 [feishu-doc]）；
//                                                   或整篇覆盖 [feishu-doc] 指向的云文档
//   check  <doc.md>                                 只检查能否导出（语法、页内链接、PlantUML），不写文件
//   pull   <本地 HTML 路径或飞书链接> <doc.md> [--from <链接>] [--cache <目录>] [--force]
//                                                   提取 HTML 内嵌源码、云文档源码附件或旧版托管的 .md，恢复引用的资源
//   migrate <page.html> <doc.md> [--puml-dir <目录>] 把旧版 html-style 页面转成 Markdown 正文
//   verify <原页面.html> <导出页面.html>             逐项比对两份页面的语义内容
//   render <图.puml | -> [-o <out.svg>]              把单张 PlantUML 图渲染成 SVG（默认与源文件同目录同名；- 表示从标准输入读）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CONFIG_NAME, loadConfig } from './config.mjs';
import { renderFeishu } from './feishu.mjs';
import { hostDocs, sortPublishedDoc } from './feishu-hosting.mjs';
import { overwrite, publish } from './lark.mjs';
import { docRevision, readLink, writeLink } from './links.mjs';
import { convert } from './migrate.mjs';
import { renderPlantUml } from './plantuml.mjs';
import { pull } from './pull.mjs';
import { GENERATOR, renderDocument } from './render.mjs';
import { compare } from './verify.mjs';

const USAGE = `用法：
  node m2h.mjs build <doc.md> [-o <out.html>] [--offline]
  node m2h.mjs feishu <doc.md> -o <out.xml>
  node m2h.mjs feishu <doc.md> --parent <my_library | 知识库节点或文件夹的链接 / token>
  node m2h.mjs feishu <doc.md> --overwrite
  node m2h.mjs check <doc.md>
  node m2h.mjs pull <本地 HTML 路径或飞书链接> <doc.md> [--from <托管的 HTML 或云文档链接>] [--cache <目录>] [--force]
  node m2h.mjs migrate <page.html> <doc.md> [--puml-dir <目录>]
  node m2h.mjs verify <原页面.html> <导出页面.html>
  node m2h.mjs render <图.puml | -> [-o <out.svg>]`;

function option(args, name) {
  const i = args.indexOf(name);
  return i < 0 ? null : args.splice(i, 2)[1];
}

function hasFlag(args, name) {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
}

const kb = text => `${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`;

async function main([command, ...args]) {
  if (command === 'build' || command === 'check') {
    const out = option(args, '-o');
    const offline = hasFlag(args, '--offline');
    const [input] = args;
    if (!input || !/\.md$/i.test(input)) throw new Error(USAGE);
    const { feishuHosting } = loadConfig(input);
    const outPath = out ?? resolve(input).replace(/\.md$/i, '') + '.html';
    if (resolve(outPath) === resolve(input)) throw new Error('输出文件不能覆盖 Markdown 源码');
    const { html, warnings } = await renderDocument(readFileSync(input, 'utf8'), { mdPath: input, outPath });
    for (const w of warnings) console.log(`  提示：${w}`);
    if (command === 'check') return console.log(`可以导出：${input}`);
    writeFileSync(outPath, html);
    console.log(`已导出 ${outPath}（${kb(html)}，${GENERATOR}）`);
    if (offline || !feishuHosting?.enabled) return;
    try {
      const hosted = hostDocs(outPath, input, feishuHosting);
      console.log(`已${hosted.html.created ? '上传' : '覆盖'}到飞书：HTML ${hosted.html.link}（内嵌 Markdown）`);
      if (hosted.sortError) console.log(`  提示：知识库目录排序失败，不影响托管结果：${hosted.sortError}`);
      return console.log(`本地 HTML 已删除${hosted.html.created ? `；新链接已写入 ${input} 末尾` : ''}`);
    } catch (err) {
      throw new Error(`${err.message}\n托管到飞书失败（${CONFIG_NAME} 启用了 feishuHosting），本地 HTML 已保留：${outPath}`);
    }
  }
  if (command === 'feishu') {
    const out = option(args, '-o');
    const parent = option(args, '--parent');
    const replace = hasFlag(args, '--overwrite');
    const [input] = args;
    if (!input || [out, parent, replace].filter(Boolean).length !== 1) throw new Error(USAGE);
    if (out && resolve(out) === resolve(input)) throw new Error('输出文件不能覆盖 Markdown 源码');
    const text = readFileSync(input, 'utf8');
    const doc = readLink(text, 'feishu-doc');
    if (replace && !doc) throw new Error(`${input} 末尾没有 [feishu-doc] 链接，先用 --parent 发布一篇`);
    const { xml, title, warnings } = await renderFeishu(text, { mdPath: input });
    const cwd = dirname(resolve(input));
    let result = { url: out, problems: [] };
    if (out) writeFileSync(out, xml);
    else {
      result = replace ? await overwrite(xml, { doc, cwd, revision: docRevision(text) }) : publish(xml, { parent, cwd });
      writeLink(input, 'feishu-doc', result.url, result.revision);
    }
    if (parent) {
      try { sortPublishedDoc(parent, result); }
      catch (err) { warnings.push(`知识库目录排序失败，不影响发布结果：${err.message}`); }
    }
    const { url, problems } = result;
    console.log(`${out ? '已导出' : `已${replace ? '覆盖' : '发布'}“${title}”`} ${url}（${kb(xml)}）`);
    if (!out && result.revision == null) console.log('  提示：未获取云文档版本，覆盖前请核对线上改动');
    if (parent) console.log(`  链接已写入 ${input} 末尾 [feishu-doc]，之后用 --overwrite 原地覆盖`);
    for (const w of warnings) console.log(`  提示：${w}`);
    for (const p of problems) console.log(`  内容缺失：${p}`);
    process.exitCode = problems.length ? 1 : 0;
    return;
  }
  if (command === 'pull') {
    const from = option(args, '--from');
    const cache = option(args, '--cache');
    const force = hasFlag(args, '--force');
    const [link, target] = args;
    if (!link || !target) throw new Error(USAGE);
    const r = pull(link, target, { from, cache, force });
    console.log(`已提取到缓存目录 ${r.cache}（资源来自${r.source.kind === 'html' ? 'HTML' : '云文档'} ${r.source.link}）`);
    console.log(r.written.length ? `已写入：\n  ${r.written.join('\n  ')}` : '本地文件已是最新，没有写入');
    for (const src of r.missing) console.log(`  缺少资源：${src}（来源里找不到，需要手动补上）`);
    process.exitCode = r.missing.length ? 1 : 0;
    return;
  }
  if (command === 'migrate') {
    const pumlDir = option(args, '--puml-dir');
    const [input, output] = args;
    if (!input || !output) throw new Error(USAGE);
    const { md, warnings } = convert(readFileSync(input, 'utf8'), { pumlDir });
    writeFileSync(output, md);
    console.log(`已转换 ${output}（${kb(md)}）`);
    for (const w of warnings) console.log(`  警告：${w}`);
    return;
  }
  if (command === 'verify') {
    const [orig, regen] = args;
    if (!orig || !regen) throw new Error(USAGE);
    const { ok, report } = compare(readFileSync(orig, 'utf8'), readFileSync(regen, 'utf8'));
    console.log(`${ok ? '一致' : '有差异'}：${orig} ↔ ${regen}\n${report.join('\n')}`);
    process.exitCode = ok ? 0 : 1;
    return;
  }
  if (command === 'render') {
    const out = option(args, '-o');
    const [input] = args;
    if (!input || (input === '-' && !out)) throw new Error(USAGE);
    const outPath = out ?? resolve(input).replace(/\.(puml|plantuml|pu|txt)$/i, '') + '.svg';
    if (!/\.svg$/i.test(outPath)) throw new Error(`只支持输出 SVG：${outPath}`);
    const svg = await renderPlantUml(readFileSync(input === '-' ? 0 : input, 'utf8'));
    writeFileSync(outPath, svg);
    return console.log(`已渲染 ${outPath}（${kb(svg)}）`);
  }
  throw new Error(USAGE);
}

main(process.argv.slice(2)).catch(err => {
  console.error(err.message);
  process.exitCode = 2;
});
