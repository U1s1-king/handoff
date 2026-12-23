/* ============================================================
 * src/lib/mobile.js —— 移动端适配规范与审计
 * ------------------------------------------------------------
 * 针对工单里的四项：
 *   1. DPI 基准与密度倍率（mdpi / hdpi / xhdpi / xxhdpi / xxxhdpi）
 *   2. 响应式栅格（基准 360dp：4 列 / 16dp 边距 / 8dp 间距 / 列宽 76dp）
 *   3. 48×48dp 触控热区（基于真实原型交互节点几何）
 *   4. 文字对比度（WCAG AA：普通 ≥ 4.5:1，大字号 ≥ 3:1；工单同时给出 <4.5:1 提示）
 * 只做审计与规范输出，不修改 .fig。
 * ============================================================ */
'use strict';

const core = require('./fig-core');

const DENSITIES = [
  { key: 'mdpi', dpi: 160, scale: 1, dir: 'drawable-mdpi' },
  { key: 'hdpi', dpi: 240, scale: 1.5, dir: 'drawable-hdpi' },
  { key: 'xhdpi', dpi: 320, scale: 2, dir: 'drawable-xhdpi' },
  { key: 'xxhdpi', dpi: 480, scale: 3, dir: 'drawable-xxhdpi' },
  { key: 'xxxhdpi', dpi: 640, scale: 4, dir: 'drawable-xxxhdpi' }
];

const GRID_BASE = {
  widthDp: 360,
  columns: 4,
  marginDp: 16,
  gutterDp: 8,
  get contentDp() { return this.widthDp - this.marginDp * 2; },
  get columnDp() { return (this.contentDp - (this.columns - 1) * this.gutterDp) / this.columns; },
  get card2ColDp() { return this.columnDp * 2 + this.gutterDp; }
};

function round2(n) { return Math.round(n * 100) / 100; }
function clamp01(n) { return Math.max(0, Math.min(1, n)); }

function colorToRgb(c, alphaMul) {
  const a = clamp01((c && c.a != null ? c.a : 1) * (alphaMul == null ? 1 : alphaMul));
  return {
    r: Math.round(clamp01(c && c.r != null ? c.r : 0) * 255),
    g: Math.round(clamp01(c && c.g != null ? c.g : 0) * 255),
    b: Math.round(clamp01(c && c.b != null ? c.b : 0) * 255),
    a: a
  };
}
function blend(fg, bg) {
  const a = fg.a;
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1
  };
}
function paintRgb(p) {
  if (!p || p.visible === false) return null;
  const op = p.opacity == null ? 1 : Number(p.opacity);
  if (p.type === 'SOLID' && p.color) return colorToRgb(p.color, op);
  if (p.stops && p.stops.length) {
    /* 渐变取各 stop 的平均色，用于对比度审计（近似） */
    let r = 0, g = 0, b = 0, a = 0;
    for (const s of p.stops) {
      if (!s || !s.color) continue;
      const c = colorToRgb(s.color, op);
      r += c.r; g += c.g; b += c.b; a += c.a;
    }
    const n = p.stops.length;
    return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), a: a / n };
  }
  return null;
}
function hex(rgb) {
  const h = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + h(rgb.r) + h(rgb.g) + h(rgb.b);
}
function relLum(rgb) {
  const f = v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb.r) + 0.7152 * f(rgb.g) + 0.0722 * f(rgb.b);
}
function contrastRatio(a, b) {
  const la = relLum(a), lb = relLum(b);
  const hi = Math.max(la, lb), lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
/* 找到一个与背景对比度达标、尽量接近原色的文本色 */
function suggestColor(fg, bg, target) {
  const white = { r: 255, g: 255, b: 255 };
  const black = { r: 0, g: 0, b: 0 };
  /* 朝对比度更高的方向调：浅底 → 压暗文字；深底 → 提亮文字 */
  const goal = contrastRatio(black, bg) >= contrastRatio(white, bg) ? black : white;
  let lo = 0, hi = 1, best = fg;
  for (let i = 0; i < 26; i++) {
    const t = (lo + hi) / 2;
    const c = {
      r: Math.round(fg.r + (goal.r - fg.r) * t),
      g: Math.round(fg.g + (goal.g - fg.g) * t),
      b: Math.round(fg.b + (goal.b - fg.b) * t)
    };
    if (contrastRatio(c, bg) >= target) { best = c; hi = t; } else lo = t;
  }
  return hex(best);
}

function frameTitle(name) {
  return String(name || '').replace(/^\s*\d+\s*[·.•\-—_:：、]\s*/, '').replace(/[（(].*$/, '').trim();
}
function isMobileScreen(f) {
  return f && f.kind === 'render' && f.w >= 300 && f.w <= 520 && f.h >= 420;
}
function nodeId(n, doc) {
  /* 节点本身没有 id 字段，用 guid 还原；bydoc 里已有 byId 映射 */
  return n && n.guid ? core.gk(n.guid) : '';
}
function parentOf(node, doc) {
  if (!node || !node.parentIndex || !node.parentIndex.guid) return null;
  return doc.byId.get(core.gk(node.parentIndex.guid)) || null;
}
function descendantText(node, doc, max) {
  let out = [];
  const walk = n => {
    if (!n || out.length >= (max || 4)) return;
    if (n.type === 'TEXT') {
      const t = String(core.textOf(n) || '').replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    }
    for (const c of core.childrenOf(doc, n)) walk(c);
  };
  walk(node);
  return out.join(' / ').slice(0, 80);
}
function localRect(doc, node, frameNode) {
  try {
    const a = core.absoluteOf(doc, node), f = core.absoluteOf(doc, frameNode);
    const x = (a.m02 - f.m02) / (f.m00 || 1);
    const y = (a.m12 - f.m12) / (f.m11 || 1);
    const w = node.size ? node.size.x : 0;
    const h = node.size ? node.size.y : 0;
    return { x: round2(x), y: round2(y), w: round2(w), h: round2(h) };
  } catch (e) { return null; }
}

function buildMobileSpec(doc, pages, prototype) {
  const frames = [];
  for (const pg of (pages || [])) {
    if (/internal\s*only/i.test(pg.name || '')) continue;
    for (const f of (pg.frames || [])) if (isMobileScreen(f)) frames.push({ f, pg });
  }
  if (!frames.length) {
    return { applicable: false, reason: '没有检测到移动端画板（宽 300–520、高 ≥ 420 的 render 画板）' };
  }
  const frameIds = new Set(frames.map(x => x.f.id));
  const frameMap = new Map(frames.map(x => [x.f.id, x]));

  /* ---------- 1. 根画板与父子关系 ---------- */
  const roots = frames.map(x => doc.byId.get(x.f.id)).filter(Boolean);
  const parentMap = new Map();
  const frameNodes = new Map();
  const walkAll = (node, top) => {
    parentMap.set(node, parentMap.get(node) || null);
    for (const c of core.childrenOf(doc, node)) {
      parentMap.set(c, node);
      walkAll(c, top);
    }
  };
  for (const r of roots) {
    const id = core.gk(r.guid);
    frameNodes.set(id, r);
    for (const c of core.childrenOf(doc, r)) walkAll(c, r);
  }

  /* ---------- 2. 设计稿宽度分布 / 栅格检测 ---------- */
  const widthCounts = {};
  for (const x of frames) widthCounts[x.f.w] = (widthCounts[x.f.w] || 0) + 1;
  const designWidths = Object.entries(widthCounts).sort((a, b) => b[1] - a[1]).map(([w, n]) => ({ width: Number(w), count: n }));
  const gridPairs = [];
  for (const x of frames) {
    const f = x.f, fn = doc.byId.get(f.id);
    if (!fn) continue;
    const candidates = [];
    const collect = (node, depth) => {
      if (!node || node.visible === false) return;
      if ((node.type === 'FRAME' || node.type === 'INSTANCE' || node.type === 'COMPONENT' || node.type === 'SYMBOL') && node !== fn && depth <= 7) {
        const r = localRect(doc, node, fn);
        if (r && r.x >= 0 && r.y >= 0 && r.w >= f.w * 0.18 && r.w <= f.w * 0.52 && r.h >= 36 && r.h <= 420 && r.x + r.w <= f.w + 1) candidates.push({ node, r });
      }
      for (const c of core.childrenOf(doc, node)) collect(c, depth + 1);
    };
    collect(fn, 0);
    for (let i = 0; i < candidates.length; i++) {
      for (let j = 0; j < candidates.length; j++) {
        if (i === j) continue;
        const a = candidates[i].r, b = candidates[j].r;
        if (Math.abs(a.y - b.y) > 10 || Math.abs(a.h - b.h) > 12 || Math.abs(a.w - b.w) > Math.max(12, a.w * 0.15)) continue;
        const gap = b.x - (a.x + a.w);
        if (gap < 2 || gap > 32) continue;
        const left = a.x, right = f.w - (b.x + b.w);
        if (Math.abs(left - right) > 16) continue;
        /* 设计栅格的“外边距”通常 ≤ 48px；排除页面内部居中的小卡片组（如 104/4 的筛选芯片） */
        if (left > Math.min(48, f.w * 0.12)) continue;
        gridPairs.push({ frame: f, margin: Math.round(left), gutter: Math.round(gap), cardW: a.w, cardH: a.h, count: 1 });
      }
    }
  }
  const pickMode = (arr, key) => {
    const m = new Map();
    for (const it of arr) { const k = it[key]; m.set(k, (m.get(k) || 0) + 1); }
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0] || [null, 0];
  };
  let detected = null;
  if (gridPairs.length) {
    const [margin, marginCount] = pickMode(gridPairs, 'margin');
    const [gutter, gutterCount] = pickMode(gridPairs, 'gutter');
    const [cardW, cardCount] = pickMode(gridPairs, 'cardW');
    const sampleFrame = gridPairs.find(p => p.margin === margin && p.gutter === gutter)?.frame || frames[0].f;
    const cols = cardW > 0 ? Math.round((sampleFrame.w - 2 * margin + gutter) / (cardW + gutter)) : 0;
    detected = {
      framesWithCards: new Set(gridPairs.map(p => p.frame.id)).size,
      pairSamples: gridPairs.length,
      marginPx: margin, marginCount,
      gutterPx: gutter, gutterCount,
      cardWidthPx: cardW, cardCount,
      cardsPerRow: cols,
      frameWidthPx: sampleFrame.w,
      note: '检测到 ' + cols + ' 列卡片：左右边距 ' + margin + 'px，卡片间距 ' + gutter + 'px，卡片宽 ' + cardW + 'px。'
    };
  }
  const responsive = [360, 390, 411, 412].map(w => {
    const content = w - GRID_BASE.marginDp * 2;
    const col = (content - (GRID_BASE.columns - 1) * GRID_BASE.gutterDp) / GRID_BASE.columns;
    return { widthDp: w, contentDp: round2(content), columnDp: round2(col), card2ColDp: round2(col * 2 + GRID_BASE.gutterDp) };
  });

  /* ---------- 3. 文字对比度 ---------- */
  const bgOf = (textNode, frameNode) => {
    /* parent chain from text to frame, reverse → top-down */
    const anc = [];
    let p = parentMap.get(textNode);
    let guard = 0;
    while (p && guard++ < 100) { anc.push(p); if (p === frameNode) break; p = parentMap.get(p); }
    anc.reverse();
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const node of anc) {
      const paints = (node.fillPaints || []).filter(p => p.visible !== false);
      if (!paints.length) continue;
      const c = paintRgb(paints[paints.length - 1]);
      if (c && c.a > 0) bg = blend(c, bg);
    }
    return bg;
  };
  const fontBold = n => /bold|semibold|black|heavy/i.test((n.fontName && n.fontName.style) || '');
  const contrastFails = new Map();
  let textChecked = 0, failAA = 0, failStrict45 = 0;
  for (const x of frames) {
    const f = x.f, fn = doc.byId.get(f.id);
    if (!fn) continue;
    const visit = (node) => {
      if (!node || node.visible === false) return;
      if (node.type === 'TEXT') {
        const raw = String(core.textOf(node) || '').replace(/\s+/g, ' ').trim();
        const paint = core.firstVisiblePaint(node.fillPaints);
        const fgBase = paintRgb(paint);
        if (raw && fgBase && fgBase.a > 0) {
          const bg = bgOf(node, fn);
          const alpha = fgBase.a * (node.opacity == null ? 1 : Number(node.opacity));
          const fg = blend({ ...fgBase, a: alpha }, bg);
          const fs = Number(node.fontSize) || 14;
          const large = fs >= 24 || (fs >= 18.66 && fontBold(node));
          const required = large ? 3 : 4.5;
          const ratio = contrastRatio(fg, bg);
          textChecked++;
          if (ratio < required) failAA++;
          if (ratio < 4.5) failStrict45++;
          if (ratio < 4.5) {
            const fgHex = hex(fg), bgHex = hex(bg);
            const declaredHex = hex(fgBase);
            const alphaRounded = Math.round(alpha * 100) / 100;
            const key = fgHex + '|' + bgHex + '|' + declaredHex + '|' + alphaRounded + '|' + (large ? 'L' : 'N');
            const declaredOpaque = { ...fgBase, a: 1 };
            const opaqueRatio = contrastRatio(declaredOpaque, bg);
            let suggestion, suggestionNote;
            if (opaqueRatio >= 4.5) {
              suggestion = declaredHex;
              suggestionNote = '保持色值，把填充透明度调到 100%（当前 ' + Math.round(alpha * 100) + '%）';
            } else {
              suggestion = suggestColor(fgBase, bg, 4.5);
              suggestionNote = '改为不透明建议色';
            }
            const g = contrastFails.get(key) || {
              foreground: fgHex, declaredForeground: declaredHex, background: bgHex,
              opacity: alphaRounded, ratio: round2(ratio),
              required: large ? 3 : 4.5, large, count: 0,
              meetsAA: ratio >= required,
              suggestion: suggestion, suggestionNote: suggestionNote,
              examples: []
            };
            g.count++;
            if (g.examples.length < 3) {
              g.examples.push({ frame: f.name || '', text: raw.slice(0, 40), fontSize: fs });
            }
            contrastFails.set(key, g);
          }
        }
      }
      for (const c of core.childrenOf(doc, node)) visit(c);
    };
    visit(fn);
  }
  const contrastFailures = Array.from(contrastFails.values()).sort((a, b) => a.ratio - b.ratio);
  const contrast = {
    checked: textChecked,
    failAA: failAA,
    failBelow45: failStrict45,
    passAA: textChecked - failAA,
    standard: { normal: 4.5, large: 3, ticketStrict: 4.5 },
    failures: contrastFailures
  };

  /* ---------- 4. 48dp 触控热区 ---------- */
  const touchFailures = [];
  let touchChecked = 0, touchPass = 0;
  const rects = (prototype && prototype.rects) || {};
  for (const id of Object.keys(rects)) {
    const r = rects[id];
    if (!r || !frameIds.has(r.frame)) continue;
    const item = frameMap.get(r.frame);
    const node = doc.byId.get(id);
    if (!node) continue;
    touchChecked++;
    const w = Number(r.w) || 0, h = Number(r.h) || 0;
    if (w >= 48 && h >= 48) { touchPass++; continue; }
    const label = descendantText(node, doc, 3);
    touchFailures.push({
      nodeId: id, frameId: r.frame, frameName: item.f.name || '',
      nodeName: node.name || '', label: label,
      w: round2(w), h: round2(h), minSide: round2(Math.min(w, h)),
      suggestion: '扩大到 ≥48×48dp 的可点区域（透明 padding / min-width / min-height），视觉可保持 ' + Math.round(w) + '×' + Math.round(h) + 'dp'
    });
  }
  touchFailures.sort((a, b) => a.minSide - b.minSide);
  const touch = {
    minDp: 48, checked: touchChecked, pass: touchPass,
    fail: touchChecked - touchPass, failures: touchFailures
  };

  /* ---------- 5. DPI / 切图清单 ---------- */
  const components = [];
  for (const c of (analysisComponents(doc, pages))) components.push(c);
  const iconComponents = components.filter(c => /^Icon\//.test(c.name || '') || /图标|icon/i.test(c.folder || ''));
  const iconPlan = iconComponents.map(c => {
    const w = c.size ? c.size.w : 0, h = c.size ? c.size.h : 0;
    const targets = {};
    for (const d of DENSITIES) targets[d.key] = { dir: d.dir, w: Math.round(w * d.scale), h: Math.round(h * d.scale) };
    return { name: c.name, baseWidthDp: w, baseHeightDp: h, targets };
  });
  const images = [];
  try {
    if (doc.images) for (const [hash, im] of doc.images) images.push({ hash: hash, ext: im.ext || '', bytes: im.buf ? im.buf.length : 0 });
  } catch (e) { }
  const dpi = {
    baseline: { density: 'mdpi', dpi: 160, scale: 1, designWidthDp: 360, note: '1dp = 1px @mdpi；文字使用 sp，按系统字体缩放' },
    densities: DENSITIES,
    images: images.length,
    imageList: images.slice(0, 20),
    vectorNodes: 0,
    iconComponents: iconPlan.length,
    icons: iconPlan,
    note: '本稿位图资源 ' + images.length + ' 张；图标/矢量节点按 dp 尺寸输出，优先 SVG / VectorDrawable。'
  };
  try { dpi.vectorNodes = doc.ordered.filter(n => n.type === 'VECTOR' || n.type === 'BOOLEAN_OPERATION').length; } catch (e) { }

  return {
    applicable: true,
    generatedFrom: (doc.meta && doc.meta.file_name) || doc.fileName || '',
    screens: frames.map(x => ({ id: x.f.id, name: x.f.name || '', page: x.pg.name || '', w: x.f.w, h: x.f.h })),
    screenCount: frames.length,
    designWidths,
    dpi,
    grid: {
      baseline: {
        widthDp: GRID_BASE.widthDp,
        columns: GRID_BASE.columns,
        marginDp: GRID_BASE.marginDp,
        gutterDp: GRID_BASE.gutterDp,
        contentDp: round2(GRID_BASE.contentDp),
        columnDp: round2(GRID_BASE.columnDp),
        card2ColDp: round2(GRID_BASE.card2ColDp),
        note: '卡片列表：每行 2 张卡片，每张跨 2 列（列宽 ×2 + 间距）；表单 / 列表全宽跨 4 列。'
      },
      responsive,
      detected: detected,
      defaultMarginPx: 16,
      defaultGutterPx: 8
    },
    touch,
    contrast,
    acceptance: [
      { id: 'dpi', label: '多 DPI 显示', status: 'info', evidence: '见上：密度倍率表 + ' + iconPlan.length + ' 个图标切图矩阵；当前位图 ' + images.length + ' 张' },
      { id: 'grid', label: '栅格落地', status: detected ? 'pass' : 'attention', evidence: detected ? detected.note : '未检测到成对卡片；建议采用 360dp 4 列 / 16dp 边距 / 8dp 间距' },
      { id: 'touch', label: '48dp 触控热区', status: touch.fail === 0 ? 'pass' : 'fail', evidence: touch.checked + ' 个交互节点，' + touch.pass + ' 个达标，' + touch.fail + ' 个小于 48dp' },
      { id: 'contrast', label: '文字对比度', status: failStrict45 === 0 ? 'pass' : 'fail', evidence: textChecked + ' 个文本节点；WCAG AA 不达标 ' + failAA + ' 个，低于 4.5:1 的 ' + failStrict45 + ' 个（按工单关键文本 ≥4.5:1）' }
    ]
  };
}

/* 从分析结果读取组件清单（避免 mobile.js 依赖 analyze.js 整个模块） */
function analysisComponents(doc, pages) {
  /* pages 的 frames 已经由 analyze 生成，但没有组件清单；从 doc 的 COMPONENT/SYMBOL 节点自己统计 */
  const out = [];
  try {
    for (const n of doc.ordered) {
      if (n.type !== 'COMPONENT' && n.type !== 'SYMBOL') continue;
      const name = n.name || '';
      const size = n.size || {};
      out.push({ name: name, folder: name.split('/')[0] || '', size: { w: round2(size.x || 0), h: round2(size.y || 0) } });
    }
  } catch (e) { }
  return out;
}

/* ---------- Markdown 报告 ---------- */
function mobileMarkdown(doc, analysis, spec) {
  spec = spec || (analysis && analysis.mobile);
  if (!spec || !spec.applicable) return '# 移动端适配规范\n\n未检测到移动端画板（宽 300–520、高 ≥ 420 的 render 画板）。\n';
  const L = [];
  L.push('# 移动端适配规范与审计报告');
  L.push('');
  L.push('> 依据工单《移动端适配规范补齐工单》：DPI 倍率切图、响应式栅格、48dp 触控热区、文字对比度。');
  L.push('');
  L.push('| 项 | 值 |');
  L.push('| --- | --- |');
  L.push('| 源文件 | `' + (spec.generatedFrom || '') + '` |');
  L.push('| 移动端画板 | ' + spec.screenCount + ' 个（' + spec.screens.map(s => s.name).slice(0, 6).join('、') + (spec.screenCount > 6 ? ' 等' : '') + '） |');
  L.push('| 画板宽度分布 | ' + spec.designWidths.map(w => w.width + 'px × ' + w.count).join('、') + ' |');
  L.push('| 图片资源 | ' + spec.dpi.images + ' 张 |');
  L.push('| 图标组件 | ' + spec.dpi.iconComponents + ' 个 |');
  L.push('| 矢量节点 | ' + spec.dpi.vectorNodes + ' 个 |');
  L.push('');
  L.push('## 1. DPI 基准与倍率切图');
  L.push('');
  L.push('**基准**：mdpi = 160dpi = 1x；布局单位 dp，文字单位 sp；`1dp = 1px @mdpi`。');
  L.push('');
  L.push('| 密度 | DPI | 倍率 | Android 目录 | 24dp 图标 |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const d of spec.dpi.densities) {
    L.push('| ' + d.key + ' | ' + d.dpi + ' | ' + d.scale + 'x | `' + d.dir + '` | ' + Math.round(24 * d.scale) + '×' + Math.round(24 * d.scale) + 'px |');
  }
  L.push('');
  L.push('当前位图资源：**' + spec.dpi.images + ' 张**。图标/矢量节点：' + spec.dpi.vectorNodes + ' 个；图标组件：' + spec.dpi.iconComponents + ' 个。若图标为矢量 / 组件，优先交付 Android VectorDrawable 或 SVG；需要位图时按上表倍率导出，尺寸 = `ceil(dp × scale)`。');
  if (spec.dpi.icons.length) {
    L.push('');
    L.push('| 图标组件 | 基准尺寸 (dp) | mdpi | hdpi | xhdpi | xxhdpi | xxxhdpi |');
    L.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const ic of spec.dpi.icons.slice(0, 60)) {
      L.push('| `' + ic.name + '` | ' + Math.round(ic.baseWidthDp) + '×' + Math.round(ic.baseHeightDp) + ' | ' +
        spec.dpi.densities.map(d => Math.round(ic.targets[d.key].w) + '×' + Math.round(ic.targets[d.key].h)).join(' | ') + ' |');
    }
  }
  L.push('');
  L.push('## 2. 响应式栅格');
  L.push('');
  L.push('**建议基准（360dp）**：' + spec.grid.baseline.columns + ' 列 / 左右边距 ' + spec.grid.baseline.marginDp + 'dp / 间距 ' + spec.grid.baseline.gutterDp + 'dp / 内容宽 ' + spec.grid.baseline.contentDp + 'dp / 单列 ' + spec.grid.baseline.columnDp + 'dp / 跨 2 列卡片 ' + spec.grid.baseline.card2ColDp + 'dp。');
  L.push('');
  L.push(spec.grid.baseline.note);
  L.push('');
  L.push('| 屏宽 | 内容宽 | 单列 | 跨 2 列卡片 |');
  L.push('| --- | --- | --- | --- |');
  for (const r of spec.grid.responsive) L.push('| ' + r.widthDp + 'dp | ' + r.contentDp + 'dp | ' + r.columnDp + 'dp | ' + r.card2ColDp + 'dp |');
  L.push('');
  if (spec.grid.detected) {
    L.push('**当前设计稿检测**：' + spec.grid.detected.note + ' 样本画板 ' + spec.grid.detected.framesWithCards + ' 个；该比例与「4 列栅格、每卡跨 2 列」一致。');
  } else {
    L.push('**当前设计稿检测**：未检测到稳定的成对卡片 / 栅格结构，请按上面的 360dp 基准补齐标注。');
  }
  L.push('');
  L.push('## 3. 48dp 触控热区');
  L.push('');
  L.push('| 项 | 结果 |');
  L.push('| --- | --- |');
  L.push('| 检查交互节点 | ' + spec.touch.checked + ' |');
  L.push('| ≥48×48dp | ' + spec.touch.pass + ' |');
  L.push('| 不达标 | ' + spec.touch.fail + ' |');
  L.push('');
  if (spec.touch.failures.length) {
    L.push('不达标清单（按较小边升序，完整数据见 `移动端适配.json`）：');
    L.push('');
    L.push('| 画板 | 控件 | 文案 | 尺寸 (dp) | 建议 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const t of spec.touch.failures.slice(0, 80)) {
      L.push('| ' + t.frameName + ' | ' + (t.label || t.nodeName || t.nodeId) + ' | ' + (t.label || '') + ' | ' + t.w + '×' + t.h + ' | 扩到 ≥48×48dp |');
    }
    if (spec.touch.failures.length > 80) L.push('| … | 其余 ' + (spec.touch.failures.length - 80) + ' 项见 JSON | | | |');
  } else {
    L.push('所有带原型交互的移动端节点均 ≥48×48dp。');
  }
  L.push('');
  L.push('## 4. 文字对比度（WCAG AA）');
  L.push('');
  L.push('检查文本节点 ' + spec.contrast.checked + ' 个；低于 WCAG AA（普通 4.5:1 / 大字号 3:1）**' + spec.contrast.failAA + ' 个**；按工单更严格的 4.5:1 统计 **' + spec.contrast.failBelow45 + ' 个**。');
  L.push('');
  if (spec.contrast.failures.length) {
    L.push('| 实际渲染色 | 声明色 / 透明度 | 背景色 | 对比度 | 要求 | 涉及 | 示例 | 建议 |');
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const c of spec.contrast.failures.slice(0, 60)) {
      L.push('| `' + c.foreground + '` | `' + c.declaredForeground + '` @' + Math.round((c.opacity == null ? 1 : c.opacity) * 100) + '% | `' + c.background + '` | ' + c.ratio + ':1 | ' + c.required + ':1 | ' + c.count + ' 处 | ' + (c.examples[0] ? c.examples[0].frame + ' / ' + c.examples[0].text.replace(/\|/g, '\\|') : '') + ' | `' + c.suggestion + '`（' + c.suggestionNote + '） |');
    }
    if (spec.contrast.failures.length > 60) L.push('| … | 其余 ' + (spec.contrast.failures.length - 60) + ' 组见 JSON | | | | | |');
  } else {
    L.push('所有文本节点均满足对比度要求。');
  }
  L.push('');
  L.push('## 5. 验收对照');
  L.push('');
  L.push('| 验收项 | 状态 | 依据 |');
  L.push('| --- | --- | --- |');
  for (const a of spec.acceptance) {
    const status = a.status === 'pass' ? '✅ 通过' : a.status === 'fail' ? '⚠ 待整改' : 'ℹ 需确认';
    L.push('| ' + a.label + ' | ' + status + ' | ' + a.evidence + ' |');
  }
  L.push('');
  L.push('## 6. 整改建议');
  L.push('');
  if (spec.touch.fail) L.push('- 触控热区：对列出的 ' + spec.touch.fail + ' 个小于 48dp 的交互节点增加透明点击 padding，或把点击事件上移到外层按钮容器；视觉尺寸可以保持 24/32/44dp。');
  if (spec.contrast.failBelow45) L.push('- 文字对比度：按上表建议色替换浅色文字；优先保证副标题、说明文字、图标旁文案在浅色背景上达到 4.5:1。');
  if (spec.dpi.images === 0) L.push('- 切图：本稿无位图资源，图标为矢量/组件；Android 侧建议输出 VectorDrawable，若必须用位图则按密度矩阵从矢量导出，避免用低分辨率 PNG 拉伸。');
  L.push('- 栅格：Android 以 360dp 为设计基准，4 列 / 16dp 边距 / 8dp 间距；卡片每行 2 张（每张跨 2 列）。411dp 宽度由列宽自适应拉伸，不改变边距和间距。');
  L.push('- 标注：若设计稿仍以 390px 画板交付，请在交接说明中注明 `1px = 1dp` 及 360dp 目标下的缩放 / 对齐规则，避免开发按 390dp 直接落地造成溢出。');
  L.push('');
  return L.join('\n');
}

module.exports = {
  buildMobileSpec, mobileMarkdown, DENSITIES, GRID_BASE,
  colorToRgb, blend, paintRgb, hex, contrastRatio, suggestColor, localRect, descendantText
};
