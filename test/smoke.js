#!/usr/bin/env node
/* ============================================================
 * test/smoke.js —— 冒烟测试（不依赖 npm 包，不需要联网）
 * ------------------------------------------------------------
 *   npm test          # 或 node test/smoke.js
 *
 * 会找一个示例 .fig 来跑完整链路：解码 → 提炼 → 渲染 → 导出文本。
 * 找文件的顺序：
 *   1. 环境变量 FIG_TEST_FILE 指定的路径
 *   2. 仓库外层的 设计稿\ 目录里的第一个 .fig（这个仓库的默认位置）
 *   3. 仓库外层的 UI设计\ 目录里的第一个 .fig
 * 找不到就跳过依赖样例的用例（仍然检查模块加载和 Markdown 生成逻辑）。
 * ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'src/lib/fig-core.js'));
const render = require(path.join(ROOT, 'src/lib/render.js'));
const analyzeLib = require(path.join(ROOT, 'src/lib/analyze.js'));

let passed = 0;
function ok(name, fn) {
  const t = Date.now();
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name + '  (' + (Date.now() - t) + ' ms)');
  } catch (e) {
    console.error('  ✗ ' + name + '\n    ' + e.message);
    process.exitCode = 1;
  }
}
function findSample() {
  if (process.env.FIG_TEST_FILE && fs.existsSync(process.env.FIG_TEST_FILE)) return process.env.FIG_TEST_FILE;
  const parent = path.join(ROOT, '..');
  for (const dir of ['设计稿', 'UI设计']) {
    const d = path.join(parent, dir);
    if (!fs.existsSync(d)) continue;
    const f = fs.readdirSync(d).find(n => /\.fig$/i.test(n));
    if (f) return path.join(d, f);
  }
  return null;
}

console.log('Handoff 冒烟测试');
console.log('  仓库：' + ROOT);

ok('模块加载（含 vendor/kiwi-schema）', () => {
  assert.ok(core.decodeBuffer, 'fig-core 应导出 decodeBuffer');
  assert.ok(core.hashHex, 'fig-core 应导出 hashHex');
  assert.ok(render.createRenderer, 'render 应导出 createRenderer');
  assert.ok(analyzeLib.analyze, 'analyze 应导出 analyze');
});

ok('OpenPencil 单行文本补丁与渲染依赖', () => {
  const opDir = path.join(ROOT, 'vendor', 'openpencil');
  const opCli = fs.readFileSync(path.join(opDir, 'op-cli.mjs'), 'utf8');
  assert.ok(opCli.includes('Handoff patch: Figma 里单行固定文本框'), 'op-cli.mjs 应包含单行文本防折行补丁');
  assert.ok(opCli.includes('直接从 op 目录读取 canvaskit.wasm'), 'op-cli.mjs 应使用本地 canvaskit.wasm');
  assert.ok(opCli.includes('直接从 op/assets 读取内置字体'), 'op-cli.mjs 应使用本地 assets 字体');
  assert.ok(fs.existsSync(path.join(opDir, 'node_modules', 'css-tree', 'package.json')), '应随仓库携带 css-tree 依赖');
  assert.ok(fs.existsSync(path.join(opDir, 'assets')), '应包含内置字体 assets');
});

const sample = findSample();
if (!sample) {
  console.log('  - 没找到示例 .fig，跳过解码相关用例（可设置 FIG_TEST_FILE 指定）');
} else {
  console.log('  示例：' + sample + '  (' + (fs.statSync(sample).size / 1048576).toFixed(1) + ' MB)');
  let doc = null;
  let analysis = null;
  ok('解码 .fig', () => {
    doc = core.decodeFile(sample);
    assert.ok(doc.ordered.length > 10, '节点数应大于 10');
    assert.ok(doc.pages.length >= 1, '应至少有一个页面');
    assert.ok(doc.images.size >= 0, '图片表应存在');
    assert.ok(doc.version >= 1, 'fig-kiwi 版本应有值');
  });
  ok('提炼设计标准 / 组件 / 页面 / 资源', () => {
    const a = analyzeLib.analyze(doc);
    analysis = a;
    assert.ok(a.tokens.topColors.length > 0, '应有颜色');
    assert.ok(a.tokens.typography.length >= 0);
    assert.ok(a.components.length >= 0);
    assert.ok(a.pages.length >= 1);
    assert.ok(a.assets.length === doc.images.size, '资源数量应与图片数量一致');
    const md = analyzeLib.toMarkdown(doc, a);
    assert.ok(md.length > 500, '提炼.md 内容太短');
  });
  ok('渲染一个画板 / 组件', () => {
    const r = render.createRenderer(doc, { imgUrl: h => 'images/' + h });
    let rendered = 0;
    for (const pg of doc.pages) {
      for (const f of core.childrenOf(doc, pg)) {
        if (f.type !== 'FRAME' && f.type !== 'SYMBOL') continue;
        if (!f.size || f.size.x < 100) continue;
        const art = r.renderArtboard(f);
        assert.ok(art.html.length > 0, '画板 HTML 不应为空');
        rendered++;
        if (rendered >= 2) break;
      }
      if (rendered >= 2) break;
    }
    assert.ok(rendered > 0, '至少渲染一个画板');
  });
  ok('SVG 矢量路径解码', () => {
    const sp = require(path.join(ROOT, 'src/lib/svg-path.js'));
    const vec = doc.ordered.find(n => n.type === 'VECTOR' && (n.fillGeometry || n.vectorData));
    if (!vec) return;
    const paths = sp.vectorPaths(doc, vec);
    assert.ok(paths.fill.length + paths.stroke.length > 0, '矢量节点应解出路径');
  });
  ok('移动端适配审计 / Markdown', () => {
    const mobileLib = require(path.join(ROOT, 'src/lib/mobile.js'));
    assert.ok(analysis && analysis.mobile, 'analysis 应包含 mobile 审计结果');
    assert.ok(typeof analysis.mobile.applicable === 'boolean');
    if (analysis.mobile.applicable) {
      assert.ok(Array.isArray(analysis.mobile.touch.failures), '应输出触控热区不达标清单');
      assert.ok(Array.isArray(analysis.mobile.contrast.failures), '应输出对比度不达标清单');
      assert.ok(analysis.mobile.grid && analysis.mobile.grid.baseline.columns === 4, '应输出 360dp 4 列栅格基准');
      const md = mobileLib.mobileMarkdown(doc, analysis, analysis.mobile);
      assert.ok(md.includes('DPI 基准与倍率切图') && md.includes('48dp 触控热区'), '移动端 Markdown 应包含 DPI 与触控热区章节');
    }
  });
  ok('页面规范 / 设计语言', () => {
    const pageSpecLib = require(path.join(ROOT, 'src/lib/pagespec.js'));
    assert.ok(Array.isArray(analysis.pageSpecs) && analysis.pageSpecs.length > 0, 'analysis 应包含 pageSpecs');
    const s = analysis.pageSpecs[0];
    assert.ok(s.density && s.density.targets.length > 0, '应输出 DPI 目标尺寸');
    assert.ok(s.typography && s.typography.length > 0, '应输出字体排版');
    assert.ok(s.designLanguage && s.designLanguage.narrative.length > 20, '应输出设计语言讲述稿');
    const md = pageSpecLib.pageSpecMarkdown(s);
    assert.ok(md.includes('DPI') && md.includes('设计语言讲述稿'), '页面规范 Markdown 应包含 DPI 与设计语言章节');
  });
  ok('全部页面综合解析', () => {
    const pageSpecLib = require(path.join(ROOT, 'src/lib/pagespec.js'));
    const g = analysis.globalSpec;
    assert.ok(g && g.applicable, 'analysis 应包含 globalSpec');
    assert.ok(g.pageCount === analysis.pageSpecs.length, '综合解析页数应与页面规范一致');
    assert.ok(g.designLanguage && g.designLanguage.narrative.length > 20, '应输出全稿设计语言总结');
    const md = pageSpecLib.globalSpecMarkdown(g);
    assert.ok(md.includes('逐页摘要') && md.includes('跨页面建议'), '综合解析 Markdown 应包含逐页摘要与建议');
  });
}

if (!process.exitCode) console.log('\n全部通过（' + passed + ' 项）');
else console.log('\n有失败用例，请查看上面的错误');
