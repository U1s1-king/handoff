/* ============================================================
 * src/lib/pagespec.js —— 每个页面的专业化交付数据
 * ------------------------------------------------------------
 * 给 UI / 前端工程师准备「可以讲述、可以落地」的页面级事实：
 *   设备 / DPI、栅格与布局、字体排版、色彩系统、组件清单、
 *   交互与可达性（48dp 热区 / WCAG 对比度）、设计语言讲述稿。
 * 只基于 .fig 已有数据推断，不修改源文件。
 * ============================================================ */
'use strict';

const core = require('./fig-core');
const mob = require('./mobile.js');

function round2(n) { return Math.round(n * 100) / 100; }
function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
function hex(rgb) { return mob.hex(rgb); }
function lum(rgb) { return 0.2126 * (rgb.r / 255) + 0.7152 * (rgb.g / 255) + 0.0722 * (rgb.b / 255); }
function hsl(rgb) {
  const r = rgb.r / 255, g = rgb.g / 255, b = rgb.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let s = 0;
  if (max !== min) s = l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
  return { s: s, l: l };
}
function textWidthPx(node) {
  if (!node) return 0;
  const ls = node.letterSpacing;
  const extra = ls && ls.unit === 'PERCENT' ? ((node.fontSize || 14) * (ls.value || 0) / 100) : (ls && ls.value || 0);
  return extra;
}
function lineHeightPx(node, fs) {
  const lh = node.lineHeight;
  if (typeof lh === 'number') return lh;
  if (lh && typeof lh === 'object') {
    if (lh.unit === 'PERCENT') return (fs || 14) * (Number(lh.value) || 0) / 100;
    if (Number(lh.value) > 0) return Number(lh.value);
  }
  return (fs || 14) * 1.4;
}
function fontBold(node) {
  return /bold|semibold|black|heavy/i.test((node.fontName && node.fontName.style) || '');
}
function numFontWeight(node) {
  const st = String((node.fontName && node.fontName.style) || '').toLowerCase();
  if (/black|heavy/.test(st)) return 800;
  if (/bold/.test(st)) return 700;
  if (/semibold/.test(st)) return 600;
  if (/medium/.test(st)) return 500;
  if (/light/.test(st)) return 300;
  return 400;
}
function mode(arr) {
  const m = new Map();
  for (const x of arr) m.set(x, (m.get(x) || 0) + 1);
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1])[0] || [null, 0];
}
function deviceOf(f) {
  if (f.w <= 520 && f.h >= 420) return 'mobile';
  if (f.w <= 900) return 'tablet';
  return 'desktop';
}
function deviceLabel(device) {
  return device === 'mobile' ? '移动端' : device === 'tablet' ? '平板' : '桌面端';
}
function densitySpec(f, device) {
  const scales = device === 'mobile'
    ? [{ key: 'mdpi', dpi: 160, scale: 1 }, { key: 'hdpi', dpi: 240, scale: 1.5 }, { key: 'xhdpi', dpi: 320, scale: 2 }, { key: 'xxhdpi', dpi: 480, scale: 3 }, { key: 'xxxhdpi', dpi: 640, scale: 4 }]
    : [{ key: '@1x', dpi: 96, scale: 1 }, { key: '@1.5x', dpi: 144, scale: 1.5 }, { key: '@2x', dpi: 192, scale: 2 }];
  return {
    baseWidthDp: device === 'mobile' ? 360 : (device === 'tablet' ? 768 : 1440),
    designWidthPx: f.w,
    designHeightPx: f.h,
    pxPerDp: 1,
    note: device === 'mobile'
      ? '设计稿按 1px = 1dp 记录；Android 基准 360dp，接入时按页宽与 360dp 的缩放关系处理。'
      : (device === 'tablet' ? '设计稿按 1px = 1dp 记录；基准 768dp。' : 'Web / 桌面按 CSS px；素材按 @1x / @1.5x / @2x 输出。'),
    targets: scales.map(s => ({
      key: s.key, dpi: s.dpi, scale: s.scale,
      widthPx: Math.round(f.w * s.scale), heightPx: Math.round(f.h * s.scale)
    }))
  };
}

function buildPageSpecs(doc, analysis) {
  const out = [];
  const pages = (analysis && analysis.pages) || [];
  for (const pg of pages) {
    if (/internal\s*only/i.test(pg.name || '')) continue;
    for (const f of (pg.frames || [])) {
      if (f.kind !== 'render' || f.w < 300 || f.h < 280) continue;
      const fn = doc.byId.get(f.id);
      if (!fn) continue;
      try { out.push(buildSpec(doc, analysis, pg, f, fn)); } catch (e) { /* 单页失败不影响其它页 */ }
    }
  }
  return out;
}

function buildSpec(doc, analysis, pg, f, fn) {
  const device = deviceOf(f);
  const proto = analysis.prototype || {};
  const mobileSpec = analysis.mobile && analysis.mobile.applicable ? analysis.mobile : null;
  const nodes = [];
  const parentMap = new Map();
  const walk = (n, depth) => {
    if (!n || n.visible === false) return;
    nodes.push({ n: n, depth: depth });
    for (const c of core.childrenOf(doc, n)) { parentMap.set(c, n); walk(c, depth + 1); }
  };
  walk(fn, 0);

  /* ---------- 色彩 ---------- */
  const colorStats = new Map();
  const textColorStats = new Map();
  const strokeColorStats = new Map();
  function addColor(map, p, kind) {
    const rgb = mob.paintRgb(p);
    if (!rgb || rgb.a <= 0) return;
    const h = hex(rgb);
    const g = map.get(h) || { hex: h, count: 0, a: rgb.a, kind: kind, rgb: rgb };
    g.count++;
    if (rgb.a > (g.a || 0)) g.a = rgb.a;
    map.set(h, g);
  }
  for (const it of nodes) {
    const n = it.n;
    for (const p of (n.fillPaints || [])) if (p.visible !== false) addColor(colorStats, p, n.type === 'TEXT' ? 'text' : 'fill');
    if (n.type === 'TEXT') {
      for (const p of (n.fillPaints || [])) if (p.visible !== false) addColor(textColorStats, p, 'text');
    }
    for (const p of (n.strokePaints || [])) if (p.visible !== false) addColor(strokeColorStats, p, 'stroke');
  }
  const frameBg = (() => {
    const paints = (fn.fillPaints || []).filter(p => p.visible !== false);
    const c = paints.length ? mob.paintRgb(paints[paints.length - 1]) : null;
    return c ? mob.blend(c, { r: 255, g: 255, b: 255, a: 1 }) : { r: 255, g: 255, b: 255, a: 1 };
  })();
  const colors = Array.from(colorStats.values()).sort((a, b) => b.count - a.count);
  const accent = colors
    .filter(c => c.a >= 0.8 && c.kind !== 'text')
    .map(c => ({ c: c, h: hsl(c.rgb) }))
    .filter(x => x.h.s >= 0.35 && x.h.l > 0.12 && x.h.l < 0.86)
    .sort((a, b) => (b.h.s * Math.log(1 + b.c.count)) - (a.h.s * Math.log(1 + a.c.count)))[0];
  const textColorList = Array.from(textColorStats.values()).sort((a, b) => b.count - a.count);
  const bgLumForText = lum(frameBg);
  const textCandidates = textColorList.filter(c => bgLumForText > 0.55 ? lum(c.rgb) < bgLumForText - 0.12 : lum(c.rgb) > bgLumForText + 0.12);
  const textPrimary = textCandidates[0] || textColorList[0] || null;
  const surfaces = colors.filter(c => c.kind !== 'text' && lum(c.rgb) > 0.78).slice(0, 4);

  /* ---------- 字体排版 ---------- */
  const typoMap = new Map();
  const textNodes = nodes.filter(x => x.n.type === 'TEXT' && String(core.textOf(x.n) || '').trim());
  for (const it of textNodes) {
    const n = it.n;
    const fs = Number(n.fontSize) || 14;
    const family = (n.fontName && n.fontName.family) || 'Inter';
    const style = (n.fontName && n.fontName.style) || 'Regular';
    const lhRaw = n.lineHeight;
    const lh = lineHeightPx(n, fs);
    const lsRaw = n.letterSpacing;
    let ls = 0;
    if (lsRaw && typeof lsRaw === 'object') ls = lsRaw.unit === 'PERCENT' ? fs * (lsRaw.value || 0) / 100 : (lsRaw.value || 0);
    const key = [family, style, fs, round2(lh), round2(ls)].join('|');
    const g = typoMap.get(key) || { family: family, style: style, weight: numFontWeight(n), fontSize: fs, lineHeight: round2(lh), lineHeightRatio: fs ? round2(lh / fs) : 0, letterSpacing: round2(ls), count: 0, sample: String(core.textOf(n) || '').replace(/\s+/g, ' ').slice(0, 24) };
    g.count++;
    typoMap.set(key, g);
  }
  const typography = Array.from(typoMap.values()).sort((a, b) => b.fontSize - a.fontSize || b.count - a.count);
  const fontFamilies = Array.from(new Set(typography.map(t => t.family)));
  const fontStyles = Array.from(new Set(typography.map(t => t.style)));
  const minFontSize = typography.length ? Math.min(...typography.map(t => t.fontSize)) : 0;
  const maxFontSize = typography.length ? Math.max(...typography.map(t => t.fontSize)) : 0;
  const dominantFont = mode(typography.flatMap(t => Array(t.count).fill(t.family)))[0];

  /* ---------- 组件 / 圆角 / 阴影 / 描边 ---------- */
  const compMap = new Map();
  for (const it of nodes) {
    if (it.n.type !== 'INSTANCE') continue;
    const name = it.n.name || '(未命名组件)';
    const g = compMap.get(name) || { name: name, count: 0, width: round2(it.n.size ? it.n.size.x : 0), height: round2(it.n.size ? it.n.size.y : 0) };
    g.count++;
    compMap.set(name, g);
  }
  const components = Array.from(compMap.values()).sort((a, b) => b.count - a.count);
  const radii = [];
  let shadowCount = 0;
  const shadowTypes = new Map();
  const strokeWeights = new Map();
  for (const it of nodes) {
    const n = it.n;
    if (typeof n.cornerRadius === 'number' && n.cornerRadius > 0) radii.push(round2(n.cornerRadius));
    if (Array.isArray(n.rectangleCornerRadii)) for (const r of n.rectangleCornerRadii) if (r > 0) radii.push(round2(r));
    for (const e of (n.effects || [])) {
      if (!e || e.visible === false) continue;
      if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW' || e.type === 'LAYER_BLUR') {
        shadowCount++;
        shadowTypes.set(e.type, (shadowTypes.get(e.type) || 0) + 1);
      }
    }
    if (n.strokeWeight && n.strokeWeight > 0 && (n.strokePaints || []).some(p => p.visible !== false)) {
      strokeWeights.set(round2(n.strokeWeight), (strokeWeights.get(round2(n.strokeWeight)) || 0) + 1);
    }
  }
  const radiusMode = mode(radii)[0] || 0;

  /* ---------- 栅格 / 内容宽度 ---------- */
  let grid = null;
  let layout = { contentWidthPx: f.w, marginPx: 0, note: '' };
  if (device === 'mobile') {
    const baseline = {
      columns: mob.GRID_BASE.columns, marginDp: mob.GRID_BASE.marginDp, gutterDp: mob.GRID_BASE.gutterDp,
      contentDp: round2(mob.GRID_BASE.contentDp), columnDp: round2(mob.GRID_BASE.columnDp), card2ColDp: round2(mob.GRID_BASE.card2ColDp)
    };
    /* 页面级卡片检测（与全局 mobile 审计同一规则） */
    const cands = [];
    for (const it of nodes) {
      const n = it.n;
      if (it.depth > 8 || !['FRAME', 'INSTANCE', 'COMPONENT', 'SYMBOL'].includes(n.type) || n === fn) continue;
      const r = mob.localRect(doc, n, fn);
      if (!r || r.x < 0 || r.y < 0 || r.w < f.w * 0.18 || r.w > f.w * 0.52 || r.h < 36 || r.h > 420 || r.x + r.w > f.w + 1) continue;
      cands.push({ n: n, r: r });
    }
    const pairs = [];
    for (let i = 0; i < cands.length; i++) for (let j = 0; j < cands.length; j++) {
      if (i === j) continue;
      const a = cands[i].r, b = cands[j].r;
      if (Math.abs(a.y - b.y) > 10 || Math.abs(a.h - b.h) > 12 || Math.abs(a.w - b.w) > Math.max(12, a.w * 0.15)) continue;
      const gap = b.x - (a.x + a.w);
      if (gap < 2 || gap > 32) continue;
      const left = a.x, right = f.w - (b.x + b.w);
      if (Math.abs(left - right) > 16 || left > Math.min(48, f.w * 0.12)) continue;
      pairs.push({ margin: Math.round(left), gutter: Math.round(gap), cardWidth: round2(a.w) });
    }
    let detected = null;
    if (pairs.length) {
      const m = mode(pairs.map(p => p.margin))[0];
      const g = mode(pairs.map(p => p.gutter))[0];
      const w = mode(pairs.map(p => p.cardWidth))[0];
      const cols = w ? Math.round((f.w - 2 * m + g) / (w + g)) : 0;
      detected = { marginPx: m, gutterPx: g, cardWidthPx: w, cardsPerRow: cols, pairs: pairs.length };
    } else if (mobileSpec && mobileSpec.grid && mobileSpec.grid.detected) {
      const d = mobileSpec.grid.detected;
      detected = { marginPx: d.marginPx, gutterPx: d.gutterPx, cardWidthPx: d.cardWidthPx, cardsPerRow: d.cardsPerRow, pairs: d.pairSamples, inherited: true };
    }
    grid = { type: 'mobile', baseline: baseline, detected: detected };
    layout = detected
      ? { contentWidthPx: round2(f.w - detected.marginPx * 2), marginPx: detected.marginPx, gutterPx: detected.gutterPx, cardsPerRow: detected.cardsPerRow, note: '检测到 ' + detected.cardsPerRow + ' 列卡片 / ' + detected.marginPx + 'px 边距 / ' + detected.gutterPx + 'px 间距' + (detected.inherited ? '（沿用整稿检测）' : '') }
      : { contentWidthPx: round2(f.w - 32), marginPx: 16, note: '未检测到成对卡片，按 16dp 边距 / 8dp 间距规范建议' };
  } else {
    /* 桌面 / 平板：找居中的内容容器（如 mx-auto / Container） */
    const candidates = [];
    for (const it of nodes) {
      const n = it.n;
      if (it.depth > 8 || !['FRAME', 'INSTANCE', 'COMPONENT', 'SYMBOL'].includes(n.type) || n === fn) continue;
      if (!n.size || n.size.x < f.w * 0.45 || n.size.x > f.w * 0.96 || n.size.y < 80) continue;
      const r = mob.localRect(doc, n, fn);
      if (!r) continue;
      const centered = Math.abs(r.x - (f.w - r.x - r.w)) <= 10;
      if (centered && r.x > 0) candidates.push({ width: round2(r.w), x: round2(r.x), y: round2(r.y) });
    }
    const wMode = mode(candidates.map(c => c.width))[0];
    const margin = candidates.filter(c => c.width === wMode).length ? mode(candidates.filter(c => c.width === wMode).map(c => c.x))[0] : 0;
    const contentWidth = wMode || Math.round(f.w * 0.8);
    const columns = device === 'desktop' ? 12 : 8;
    const gutter = 24;
    const columnWidth = round2((contentWidth - (columns - 1) * gutter) / columns);
    grid = {
      type: device, baseline: { columns: columns, contentWidthPx: contentWidth, marginPx: margin, gutterPx: gutter, columnWidthPx: columnWidth },
      detected: wMode ? { contentWidthPx: wMode, marginPx: margin } : null
    };
    layout = { contentWidthPx: contentWidth, marginPx: margin, note: wMode ? '检测到居中内容容器宽 ' + wMode + 'px（左右边距 ' + margin + 'px）' : '未检测到稳定居中容器，按 ' + columns + ' 列栅格建议' };
  }

  /* ---------- 交互 / 触控热区 ---------- */
  const targetMin = device === 'mobile' ? 48 : (device === 'tablet' ? 44 : 32);
  let interactions = 0, targetFail = 0, targetPass = 0, minTarget = 0;
  const triggerCounts = {}, actionCounts = {}, transitionCounts = {};
  const touchFailures = [];
  const rects = proto.rects || {};
  for (const id of Object.keys(rects)) {
    const r = rects[id];
    if (!r || r.frame !== f.id) continue;
    interactions++;
    const list = (proto.interactions && proto.interactions[id]) || [];
    for (const it of list) {
      const tr = (it.event && it.event.trigger) || 'ON_CLICK';
      triggerCounts[tr] = (triggerCounts[tr] || 0) + 1;
      for (const a of (it.actions || [])) {
        const key = a.type === 'NODE' ? (a.nav || 'NODE') : a.type;
        actionCounts[key] = (actionCounts[key] || 0) + 1;
        if (a.transition && a.transition.type) transitionCounts[a.transition.type] = (transitionCounts[a.transition.type] || 0) + 1;
      }
    }
    const w = Number(r.w) || 0, h = Number(r.h) || 0;
    const m = Math.min(w, h);
    minTarget = minTarget ? Math.min(minTarget, m) : m;
    if (w >= targetMin && h >= targetMin) targetPass++;
    else {
      targetFail++;
      const n = doc.byId.get(id);
      touchFailures.push({
        nodeId: id, name: n && n.name || '', label: n ? mob.descendantText(n, doc, 3) : '',
        w: round2(w), h: round2(h), minSide: round2(m),
        suggestion: '扩到 ≥' + targetMin + '×' + targetMin + 'dp'
      });
    }
  }
  touchFailures.sort((a, b) => a.minSide - b.minSide);

  /* ---------- 页面级文字对比度 ---------- */
  function bgOf(textNode) {
    const anc = [];
    let p = parentMap.get(textNode), guard = 0;
    while (p && guard++ < 100) { anc.push(p); if (p === fn) break; p = parentMap.get(p); }
    anc.reverse();
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const a of anc) {
      const paints = (a.fillPaints || []).filter(x => x.visible !== false);
      if (!paints.length) continue;
      const c = mob.paintRgb(paints[paints.length - 1]);
      if (c && c.a > 0) bg = mob.blend(c, bg);
    }
    return bg;
  }
  let contrastChecked = 0, contrastFailAA = 0, contrastFail45 = 0;
  const contrastMap = new Map();
  for (const it of textNodes) {
    const n = it.n;
    const raw = String(core.textOf(n) || '').replace(/\s+/g, ' ').trim();
    const p = core.firstVisiblePaint(n.fillPaints);
    const fgBase = mob.paintRgb(p);
    if (!raw || !fgBase || fgBase.a <= 0) continue;
    const bg = bgOf(n);
    const alpha = fgBase.a * (n.opacity == null ? 1 : Number(n.opacity));
    const fg = mob.blend({ ...fgBase, a: alpha }, bg);
    const fs = Number(n.fontSize) || 14;
    const large = fs >= 24 || (fs >= 18.66 && fontBold(n));
    const required = large ? 3 : 4.5;
    const ratio = mob.contrastRatio(fg, bg);
    contrastChecked++;
    if (ratio < required) contrastFailAA++;
    if (ratio < 4.5) contrastFail45++;
    if (ratio < 4.5) {
      const fgHex = hex(fg), bgHex = hex(bg), declared = hex(fgBase);
      const key = fgHex + '|' + bgHex + '|' + declared + '|' + round2(alpha) + '|' + (large ? 'L' : 'N');
      const g = contrastMap.get(key) || {
        foreground: fgHex, declaredForeground: declared, background: bgHex, opacity: round2(alpha),
        ratio: round2(ratio), required: required, count: 0,
        suggestion: (mob.contrastRatio({ ...fgBase, a: 1 }, bg) >= 4.5 ? declared : mob.suggestColor(fgBase, bg, 4.5)),
        suggestionNote: mob.contrastRatio({ ...fgBase, a: 1 }, bg) >= 4.5 ? '保持色值，透明度调到 100%（当前 ' + Math.round(alpha * 100) + '%）' : '改为不透明建议色',
        examples: []
      };
      g.count++;
      if (g.examples.length < 2) g.examples.push({ text: raw.slice(0, 32), fontSize: fs });
      contrastMap.set(key, g);
    }
  }
  const contrastFailures = Array.from(contrastMap.values()).sort((a, b) => a.ratio - b.ratio);

  /* ---------- 设计语言讲述稿 ---------- */
  const bgLum = lum(frameBg);
  const theme = bgLum > 0.62 ? '浅色' : (bgLum < 0.26 ? '深色' : '中性 / 渐变');
  const keywords = [];
  keywords.push(theme);
  if (device === 'mobile') keywords.push('移动端', '4 列栅格');
  else if (device === 'desktop') keywords.push('桌面端', '居中内容容器');
  if (radiusMode) keywords.push(radiusMode >= 20 ? '大圆角 / 胶囊' : radiusMode >= 12 ? '圆角卡片' : '小圆角');
  else keywords.push('直角几何');
  if (shadowCount) keywords.push('柔和投影');
  if (components.length) keywords.push('组件化');
  if (accent) keywords.push('品牌强调色 ' + accent.c.hex);
  const radiusStory = radiusMode ? ('圆角以 ' + radiusMode + 'px 为主') : '以直角几何为主';
  const shadowStory = shadowCount ? ('使用 ' + shadowCount + ' 处阴影 / 模糊效果') : '不使用投影，以边框与留白分隔层级';
  const gridStory = device === 'mobile'
    ? ('采用 360dp 4 列栅格（边距 16dp / 间距 8dp）' + (grid.detected ? '；本页检测到 ' + grid.detected.cardsPerRow + ' 列卡片、' + grid.detected.marginPx + 'px 边距、' + grid.detected.gutterPx + 'px 间距' : ''))
    : ('内容容器宽 ' + layout.contentWidthPx + 'px' + (device === 'desktop' ? '，建议 12 列 / 24px 间距' : '，建议 8 列 / 24px 间距'));
  const typoStory = typography.length
    ? ('字体以 ' + (dominantFont || '—') + ' 为主（' + fontStyles.join(' / ') + '），字号 ' + minFontSize + '–' + maxFontSize + 'px，共 ' + typography.length + ' 套字号规格')
    : '本页没有文本节点';
  const compStory = components.length ? ('使用 ' + components.length + ' 种组件、' + components.reduce((s, c) => s + c.count, 0) + ' 个实例') : '本页未使用组件实例';
  const a11yStory = (interactions ? ('共 ' + interactions + ' 个交互节点，' + (targetFail ? '其中 ' + targetFail + ' 个小于 ' + targetMin + 'dp' : '全部满足 ' + targetMin + 'dp 热区要求')) : '没有原型交互节点')
    + '；' + contrastChecked + ' 个文本节点中 ' + contrastFail45 + ' 个低于 4.5:1';
  const narrative = f.name + ' 是' + theme + deviceLabel(device) + '页面，画板 ' + f.w + '×' + f.h + 'px（按 1px = 1dp 记录）。'
    + gridStory + '。' + (accent ? '品牌强调色候选为 ' + accent.c.hex + '，' : '') + '背景色为 ' + hex(frameBg) + '，正文主色为 ' + (textPrimary ? textPrimary.hex : '—') + '。'
    + typoStory + '；' + radiusStory + '，' + shadowStory + '。' + compStory + '。' + a11yStory + '。';
  const designLanguage = {
    theme: theme, device: device, keywords: keywords, accent: accent ? accent.c.hex : null,
    background: hex(frameBg), textPrimary: textPrimary ? textPrimary.hex : null,
    radiusMode: radiusMode, shadowCount: shadowCount, fontFamily: dominantFont || null,
    fontSizeRange: typography.length ? minFontSize + '–' + maxFontSize + 'px' : null,
    gridStory: gridStory, typoStory: typoStory, compStory: compStory, a11yStory: a11yStory,
    narrative: narrative
  };

  const content = {
    textNodes: textNodes.length,
    characters: textNodes.reduce((s, x) => s + String(core.textOf(x.n) || '').length, 0)
  };

  return {
    id: f.id, name: f.name || '', page: pg.name || '', kind: f.kind, width: f.w, height: f.h,
    device: device, deviceLabel: deviceLabel(device),
    density: densitySpec(f, device),
    grid: grid,
    layout: layout,
    typography: typography.slice(0, 24),
    fonts: { families: fontFamilies, styles: fontStyles, dominant: dominantFont || null, minSize: minFontSize, maxSize: maxFontSize },
    palette: {
      background: hex(frameBg), accent: accent ? accent.c.hex : null,
      textPrimary: textPrimary ? textPrimary.hex : null,
      surfaces: surfaces.map(c => c.hex),
      colors: colors.slice(0, 16).map(c => ({ hex: c.hex, count: c.count, kind: c.kind, alpha: round2(c.a) })),
      textColors: Array.from(textColorStats.values()).sort((a, b) => b.count - a.count).slice(0, 10).map(c => ({ hex: c.hex, count: c.count })),
      strokes: Array.from(strokeColorStats.values()).sort((a, b) => b.count - a.count).slice(0, 8).map(c => ({ hex: c.hex, count: c.count }))
    },
    radii: { mode: radiusMode, values: Array.from(new Map(radii.map(r => [r, radii.filter(x => x === r).length])).entries()).map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, 8) },
    shadows: { count: shadowCount, types: Array.from(shadowTypes.entries()).map(([type, count]) => ({ type, count })) },
    strokes: Array.from(strokeWeights.entries()).map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    components: components.slice(0, 24),
    interactions: {
      count: interactions, targetMinDp: targetMin, targetPass: targetPass, targetFail: targetFail,
      minTarget: minTarget ? round2(minTarget) : null,
      triggers: triggerCounts, actions: actionCounts, transitions: transitionCounts,
      failures: touchFailures.slice(0, 10)
    },
    contrast: {
      checked: contrastChecked, failAA: contrastFailAA, failBelow45: contrastFail45,
      failures: contrastFailures.slice(0, 8)
    },
    content: content,
    designLanguage: designLanguage
  };
}

/* ---------- 页面级 Markdown（拼进页面标准 / 导出） ---------- */
function pageSpecMarkdown(spec) {
  if (!spec) return '';
  const L = [];
  L.push('### 页面规范 · ' + spec.name);
  L.push('');
  L.push('> 以下为 Handoff 自动提取的页面级专业数据，可直接用于 UI 设计语言讲解与前端实现对齐。');
  L.push('');
  L.push('#### 1. 设备与 DPI');
  L.push('');
  L.push('| 项 | 值 |');
  L.push('| --- | --- |');
  L.push('| 设备类型 | ' + spec.deviceLabel + ' |');
  L.push('| 画板尺寸 | ' + spec.width + '×' + spec.height + 'px（按 1px = 1dp） |');
  L.push('| 基准宽度 | ' + spec.density.baseWidthDp + 'dp |');
  L.push('');
  L.push('| 目标密度 | DPI | 倍率 | 页面导出尺寸 |');
  L.push('| --- | --- | --- | --- |');
  for (const t of spec.density.targets) L.push('| ' + t.key + ' | ' + t.dpi + ' | ' + t.scale + 'x | ' + t.widthPx + '×' + t.heightPx + ' |');
  L.push('');
  L.push('> ' + spec.density.note);
  L.push('');
  L.push('#### 2. 栅格与布局');
  L.push('');
  if (spec.grid && spec.grid.baseline) {
    const b = spec.grid.baseline;
    if (spec.device === 'mobile') L.push('- 基准栅格：' + b.columns + ' 列 / 边距 ' + b.marginDp + 'dp / 间距 ' + b.gutterDp + 'dp / 内容宽 ' + b.contentDp + 'dp / 单列 ' + b.columnDp + 'dp / 跨 2 列卡片 ' + b.card2ColDp + 'dp');
    else L.push('- 基准栅格：' + b.columns + ' 列 / 内容宽 ' + b.contentWidthPx + 'px / 边距 ' + b.marginPx + 'px / 间距 ' + b.gutterPx + 'px / 单列 ' + b.columnWidthPx + 'px');
  }
  L.push('- 本页布局：' + spec.layout.note + '；内容宽 ' + spec.layout.contentWidthPx + 'px，边距 ' + spec.layout.marginPx + 'px');
  L.push('');
  L.push('#### 3. 字体排版');
  L.push('');
  if (spec.typography.length) {
    L.push('| 字族 / 字重 | 字号 (px / dp) | 行高 | 字距 | 行高比 | 节点数 | 示例 |');
    L.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const t of spec.typography) L.push('| ' + t.family + ' ' + t.style + ' | ' + t.fontSize + 'px / ' + t.fontSize + 'dp | ' + t.lineHeight + 'px | ' + t.letterSpacing + 'px | ' + t.lineHeightRatio + ' | ' + t.count + ' | ' + String(t.sample || '').replace(/\|/g, '\\|') + ' |');
  } else L.push('本页没有文本节点。');
  L.push('');
  L.push('#### 4. 色彩系统');
  L.push('');
  L.push('- 背景色：`' + spec.palette.background + '`；正文主色：`' + (spec.palette.textPrimary || '—') + '`；品牌强调色候选：`' + (spec.palette.accent || '—') + '`');
  if (spec.palette.colors.length) {
    L.push('');
    L.push('| 色值 | 类型 | 出现次数 |');
    L.push('| --- | --- | --- |');
    for (const c of spec.palette.colors.slice(0, 12)) L.push('| `' + c.hex + '` | ' + c.kind + ' | ' + c.count + ' |');
  }
  L.push('');
  L.push('#### 5. 组件与形态');
  L.push('');
  if (spec.components.length) {
    L.push('| 组件 | 尺寸 (px) | 实例数 |');
    L.push('| --- | --- | --- |');
    for (const c of spec.components.slice(0, 16)) L.push('| ' + c.name + ' | ' + c.width + '×' + c.height + ' | ' + c.count + ' |');
  } else L.push('本页未使用组件实例。');
  L.push('');
  L.push('- 圆角：' + (spec.radii.mode ? spec.radii.mode + 'px 为主' : '以直角为主') + '；阴影 / 模糊：' + spec.shadows.count + ' 处；描边：' + (spec.strokes.length ? spec.strokes.map(s => s.value + 'px×' + s.count).join('、') : '无'));
  L.push('');
  L.push('#### 6. 交互与可达性');
  L.push('');
  L.push('- 交互节点：' + spec.interactions.count + ' 个；触发器：' + (Object.keys(spec.interactions.triggers).length ? Object.entries(spec.interactions.triggers).map(([k, v]) => k + '×' + v).join('、') : '无'));
  L.push('- 动作：' + (Object.keys(spec.interactions.actions).length ? Object.entries(spec.interactions.actions).map(([k, v]) => k + '×' + v).join('、') : '无') + '；转场：' + (Object.keys(spec.interactions.transitions).length ? Object.entries(spec.interactions.transitions).map(([k, v]) => k + '×' + v).join('、') : '无'));
  L.push('- 触控热区（目标 ≥' + spec.interactions.targetMinDp + 'dp）：' + spec.interactions.targetPass + ' 个达标 / ' + spec.interactions.targetFail + ' 个不达标' + (spec.interactions.minTarget != null ? '；最小 ' + spec.interactions.minTarget + 'dp' : ''));
  if (spec.interactions.failures.length) {
    L.push('');
    L.push('| 画板 | 控件 | 文案 | 尺寸 | 建议 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const t of spec.interactions.failures) L.push('| ' + spec.name + ' | ' + (t.label || t.name || t.nodeId) + ' | ' + (t.label || '') + ' | ' + t.w + '×' + t.h + ' | ' + t.suggestion + ' |');
  }
  L.push('- 文字对比度：检查 ' + spec.contrast.checked + ' 个文本节点，WCAG AA 不达标 ' + spec.contrast.failAA + ' 个，低于 4.5:1 的 ' + spec.contrast.failBelow45 + ' 个');
  if (spec.contrast.failures.length) {
    L.push('');
    L.push('| 实际渲染色 | 声明色 / 透明度 | 背景色 | 对比度 | 涉及 | 建议 |');
    L.push('| --- | --- | --- | --- | --- | --- |');
    for (const c of spec.contrast.failures) L.push('| `' + c.foreground + '` | `' + c.declaredForeground + '` @' + Math.round((c.opacity == null ? 1 : c.opacity) * 100) + '% | `' + c.background + '` | ' + c.ratio + ':1 | ' + c.count + ' 处 | `' + c.suggestion + '`（' + c.suggestionNote + '） |');
  }
  L.push('');
  L.push('#### 7. 设计语言讲述稿（可直接复制）');
  L.push('');
  L.push('> ' + spec.designLanguage.narrative);
  L.push('');
  L.push('关键词：' + spec.designLanguage.keywords.join(' · '));
  L.push('');
  L.push('- 内容规模：' + spec.content.textNodes + ' 个文本节点 / ' + spec.content.characters + ' 字符');
  L.push('');
  return L.join('\n');
}

function pageSpecsMarkdown(specs) {
  if (!specs || !specs.length) return '';
  const L = [];
  L.push('# 页面规范与设计语言');
  L.push('');
  L.push('> 每个页面的设备 / DPI、栅格、排版、色彩、组件、交互与可达性数据。');
  L.push('');
  for (const s of specs) L.push(pageSpecMarkdown(s));
  return L.join('\n');
}

/* ============================================================
 * 全部页面综合解析
 * 把逐页 spec 汇总成一份「设计语言 / 系统一致性 / 可达性」总览
 * ============================================================ */
function addCount(map, key, n) {
  if (!key) return;
  const g = map.get(key) || { key: key, count: 0, pages: new Set() };
  g.count += (n == null ? 1 : n);
  map.set(key, g);
}
function topMap(map, n) {
  return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, n || 12);
}
function buildGlobalSpec(specs) {
  const list = (specs || []).filter(Boolean);
  if (!list.length) return { applicable: false, pageCount: 0 };
  const devices = { mobile: 0, tablet: 0, desktop: 0 };
  const themes = {};
  const widthMap = new Map();
  const accentMap = new Map();
  const bgMap = new Map();
  const fontMap = new Map();
  const keywordMap = new Map();
  const colorMap = new Map();
  const typoMap = new Map();
  const compMap = new Map();
  const triggerMap = new Map();
  const actionMap = new Map();
  const transitionMap = new Map();
  let interactions = 0, touchFail = 0, touchPass = 0, contrastChecked = 0, contrastFailAA = 0, contrastFail45 = 0;
  let fontMin = Infinity, fontMax = 0;
  const touchPages = [], contrastPages = [];
  const mobileDetected = [], desktopContent = new Map();
  for (const s of list) {
    devices[s.device] = (devices[s.device] || 0) + 1;
    const th = s.designLanguage && s.designLanguage.theme || '—';
    themes[th] = (themes[th] || 0) + 1;
    addCount(widthMap, s.width + '×' + s.height, 1);
    if (s.palette.accent) addCount(accentMap, s.palette.accent, 1);
    if (s.palette.background) addCount(bgMap, s.palette.background, 1);
    if (s.fonts && s.fonts.dominant) addCount(fontMap, s.fonts.dominant, 1);
    for (const k of ((s.designLanguage && s.designLanguage.keywords) || [])) addCount(keywordMap, k, 1);
    if (s.fonts) {
      if (s.fonts.minSize) fontMin = Math.min(fontMin, s.fonts.minSize);
      fontMax = Math.max(fontMax, s.fonts.maxSize || 0);
    }
    for (const c of (s.palette && s.palette.colors) || []) {
      const g = colorMap.get(c.hex) || { hex: c.hex, count: 0, kind: c.kind, pages: new Set() };
      g.count += c.count;
      g.pages.add(s.id);
      colorMap.set(c.hex, g);
    }
    for (const t of (s.typography || [])) {
      const key = t.family + '|' + t.style + '|' + t.fontSize + '|' + t.lineHeight;
      const g = typoMap.get(key) || { family: t.family, style: t.style, fontSize: t.fontSize, lineHeight: t.lineHeight, lineHeightRatio: t.lineHeightRatio, count: 0, pages: new Set() };
      g.count += t.count;
      g.pages.add(s.id);
      typoMap.set(key, g);
    }
    for (const c of (s.components || [])) {
      const g = compMap.get(c.name) || { name: c.name, width: c.width, height: c.height, count: 0, pages: new Set() };
      g.count += c.count;
      g.pages.add(s.id);
      compMap.set(c.name, g);
    }
    const it = s.interactions || {};
    interactions += it.count || 0;
    touchFail += it.targetFail || 0;
    touchPass += it.targetPass || 0;
    if (it.targetFail) touchPages.push({ id: s.id, name: s.name, count: it.targetFail });
    for (const [k, v] of Object.entries(it.triggers || {})) addCount(triggerMap, k, v);
    for (const [k, v] of Object.entries(it.actions || {})) addCount(actionMap, k, v);
    for (const [k, v] of Object.entries(it.transitions || {})) addCount(transitionMap, k, v);
    const cf = s.contrast || {};
    contrastChecked += cf.checked || 0;
    contrastFailAA += cf.failAA || 0;
    contrastFail45 += cf.failBelow45 || 0;
    if (cf.failBelow45) contrastPages.push({ id: s.id, name: s.name, count: cf.failBelow45 });
    if (s.device === 'mobile' && s.grid && s.grid.detected) mobileDetected.push({ margin: s.grid.detected.marginPx, gutter: s.grid.detected.gutterPx, columns: s.grid.detected.cardsPerRow });
    if (s.device !== 'mobile' && s.layout) addCount(desktopContent, s.layout.contentWidthPx + 'px', 1);
  }
  const themeMode = mode(Object.entries(themes).flatMap(([k, n]) => Array(n).fill(k)))[0] || '—';
  const topAccents = topMap(accentMap, 5);
  const topBg = topMap(bgMap, 5);
  const topFonts = topMap(fontMap, 5);
  const topKeywords = topMap(keywordMap, 14);
  const mobileMode = mobileDetected.length ? {
    margin: mode(mobileDetected.map(d => d.margin))[0],
    gutter: mode(mobileDetected.map(d => d.gutter))[0],
    columns: mode(mobileDetected.map(d => d.columns))[0],
    pages: mobileDetected.length
  } : null;
  const desktopWidths = topMap(desktopContent, 6);
  const gridStory = mobileMode
    ? ('移动端 ' + mobileMode.pages + ' 个页面检测到 ' + mobileMode.columns + ' 列卡片 / ' + mobileMode.margin + 'px 边距 / ' + mobileMode.gutter + 'px 间距；桌面端内容宽度：' + (desktopWidths.length ? desktopWidths.map(x => x.key + '×' + x.count).join('、') : '—'))
    : ('桌面 / 平板内容宽度：' + (desktopWidths.length ? desktopWidths.map(x => x.key + '×' + x.count).join('、') : '—'));
  const fontStory = '主字体：' + (topFonts.length ? topFonts.map(x => x.key + '（' + x.count + ' 页）').join('、') : '—') + '；全稿字号 ' + (isFinite(fontMin) ? fontMin : '—') + '–' + (fontMax || '—') + 'px；共 ' + typoMap.size + ' 套字号规格';
  const colorStory = '背景主色：' + (topBg.length ? topBg.slice(0, 3).map(x => x.key + '（' + x.count + ' 页）').join('、') : '—') + '；强调色候选：' + (topAccents.length ? topAccents.map(x => x.key + '（' + x.count + ' 页）').join('、') : '—');
  const a11yStory = '共 ' + interactions + ' 个交互节点，' + touchFail + ' 个小于 ' + (mobileMode ? 48 : 32) + 'dp；' + contrastChecked + ' 个文本节点中 ' + contrastFail45 + ' 个低于 4.5:1（WCAG AA 不达标 ' + contrastFailAA + ' 个）';
  const deviceStory = '移动端 ' + (devices.mobile || 0) + ' 页 / 桌面端 ' + (devices.desktop || 0) + ' 页' + (devices.tablet ? ' / 平板 ' + devices.tablet + ' 页' : '');
  const narrative = '全稿共 ' + list.length + ' 个页面（' + deviceStory + '），整体为' + themeMode + '视觉语言。'
    + gridStory + '。' + fontStory + '。' + colorStory + '。' + a11yStory + '。';
  const recommendations = [];
  if (touchFail) recommendations.push('触控热区：优先修复 ' + touchFail + ' 个不达标节点（' + touchPages.slice().sort((a, b) => b.count - a.count).slice(0, 5).map(p => p.name + ' ' + p.count + ' 个').join('、') + '），统一用透明 padding / 外层按钮容器扩到 ≥48×48dp。');
  if (contrastFail45) recommendations.push('文字对比度：优先处理 ' + contrastFail45 + ' 个低于 4.5:1 的文本节点（' + contrastPages.slice().sort((a, b) => b.count - a.count).slice(0, 5).map(p => p.name + ' ' + p.count + ' 个').join('、') + '），重点检查 50%–75% 透明度的浅色文字。');
  if (fontMin && fontMin < 11) recommendations.push('字号：存在 ' + fontMin + 'px 的小字号，移动端建议正文不低于 12–14sp，辅助信息不低于 11sp，并配合系统字体缩放。');
  if (topAccents.length > 2) recommendations.push('强调色：页面间候选强调色不完全一致（' + topAccents.map(x => x.key).join('、') + '），建议在设计规范中明确主色 / 次主色 / 语义色，不要让实现按页面各自取色。');
  if (desktopWidths.length > 1) recommendations.push('桌面布局：检测到多种内容宽度（' + desktopWidths.map(x => x.key).join('、') + '），建议统一内容容器宽度或明确断点规则。');
  if (!recommendations.length) recommendations.push('当前未发现跨页面的系统性问题，可按逐页规范与提示词推进实现。');

  return {
    applicable: true,
    generatedFrom: list[0].generatedFrom || list[0].page || '',
    pageCount: list.length,
    devices: devices,
    themes: themes,
    themeMode: themeMode,
    widths: topMap(widthMap, 8).map(x => ({ size: x.key, count: x.count })),
    grid: { mobileDetected: mobileMode, desktopContentWidths: desktopWidths.map(x => ({ width: x.key, pageCount: x.count })) },
    dpi: {
      standard: { mdpi: 160, hdpi: 240, xhdpi: 320, xxhdpi: 480, xxxhdpi: 640 },
      mobileBaseDp: 360,
      note: '移动端按 mdpi 1x → xxxhdpi 4x；桌面按 CSS px / @1x–@2x。'
    },
    typography: {
      family: topFonts.map(x => ({ family: x.key, pages: x.count })),
      styles: Array.from(new Set(list.flatMap(s => (s.fonts && s.fonts.styles) || []))),
      typeScale: Array.from(typoMap.values()).sort((a, b) => b.fontSize - a.fontSize || b.count - a.count).slice(0, 24).map(t => ({ family: t.family, style: t.style, fontSize: t.fontSize, lineHeight: t.lineHeight, lineHeightRatio: t.lineHeightRatio, count: t.count, pages: t.pages.size })),
      minSize: isFinite(fontMin) ? fontMin : null,
      maxSize: fontMax || null
    },
    palette: {
      backgrounds: topBg.map(x => ({ hex: x.key, pages: x.count })),
      accents: topAccents.map(x => ({ hex: x.key, pages: x.count })),
      colors: Array.from(colorMap.values()).sort((a, b) => b.count - a.count).slice(0, 24).map(c => ({ hex: c.hex, count: c.count, kind: c.kind, pages: c.pages.size }))
    },
    components: Array.from(compMap.values()).sort((a, b) => b.count - a.count).slice(0, 24).map(c => ({ name: c.name, width: c.width, height: c.height, count: c.count, pages: c.pages.size })),
    interactions: {
      total: interactions, touchPass: touchPass, touchFail: touchFail,
      triggers: topMap(triggerMap, 12).map(x => ({ key: x.key, count: x.count })),
      actions: topMap(actionMap, 12).map(x => ({ key: x.key, count: x.count })),
      transitions: topMap(transitionMap, 12).map(x => ({ key: x.key, count: x.count })),
      pagesWithTouchFail: touchPages.sort((a, b) => b.count - a.count)
    },
    contrast: { checked: contrastChecked, failAA: contrastFailAA, fail45: contrastFail45, pagesWithFail: contrastPages.sort((a, b) => b.count - a.count) },
    keywords: topKeywords.map(x => ({ keyword: x.key, pages: x.count })),
    designLanguage: {
      theme: themeMode, device: deviceStory, narrative: narrative,
      keywords: topKeywords.map(x => x.key),
      background: topBg.length ? topBg[0].key : null,
      accents: topAccents.map(x => x.key),
      fontFamilies: topFonts.map(x => x.key),
      gridStory: gridStory, fontStory: fontStory, colorStory: colorStory, a11yStory: a11yStory
    },
    pageSummaries: list.map(s => ({
      id: s.id, name: s.name, page: s.page, device: s.deviceLabel, width: s.width, height: s.height,
      theme: s.designLanguage && s.designLanguage.theme,
      accent: s.palette.accent, font: s.fonts && s.fonts.dominant,
      grid: s.layout && s.layout.note,
      interactions: s.interactions.count, touchFail: s.interactions.targetFail,
      contrastFail: s.contrast.failBelow45, contrastFailAA: s.contrast.failAA,
      keywords: (s.designLanguage && s.designLanguage.keywords) || []
    })),
    recommendations: recommendations
  };
}

function globalSpecMarkdown(g) {
  if (!g || !g.applicable) return '# 全部页面综合解析\n\n没有可汇总的页面规范。\n';
  const L = [];
  L.push('# 全部页面综合解析');
  L.push('');
  L.push('> 汇总全部页面的设备 / DPI、栅格、字体、色彩、组件、交互与可达性，用于统一设计语言与跨页验收。');
  L.push('');
  L.push('## 1. 全稿概览');
  L.push('');
  L.push('| 项 | 值 |');
  L.push('| --- | --- |');
  L.push('| 页面数 | ' + g.pageCount + ' |');
  L.push('| 设备分布 | 移动端 ' + (g.devices.mobile || 0) + ' / 桌面端 ' + (g.devices.desktop || 0) + (g.devices.tablet ? ' / 平板 ' + g.devices.tablet : '') + ' |');
  L.push('| 主题分布 | ' + Object.entries(g.themes).map(([k, v]) => k + ' ' + v + ' 页').join('、') + ' |');
  L.push('| 主要画板尺寸 | ' + g.widths.map(w => w.size + ' × ' + w.count).join('、') + ' |');
  L.push('| 交互节点 | ' + g.interactions.total + '（触控不达标 ' + g.interactions.touchFail + '） |');
  L.push('| 对比度 | 检查 ' + g.contrast.checked + ' 个文本节点，低于 4.5:1 的 ' + g.contrast.fail45 + ' 个 |');
  L.push('');
  L.push('## 2. 统一设计语言');
  L.push('');
  L.push('> ' + g.designLanguage.narrative);
  L.push('');
  L.push('关键词：' + (g.designLanguage.keywords.length ? g.designLanguage.keywords.join(' · ') : '—'));
  L.push('');
  L.push('| 维度 | 结论 |');
  L.push('| --- | --- |');
  L.push('| 主题 | ' + g.themeMode + ' |');
  L.push('| 设备 | ' + g.designLanguage.device + ' |');
  L.push('| 栅格 | ' + g.designLanguage.gridStory + ' |');
  L.push('| 字体 | ' + g.designLanguage.fontStory + ' |');
  L.push('| 色彩 | ' + g.designLanguage.colorStory + ' |');
  L.push('| 可达性 | ' + g.designLanguage.a11yStory + ' |');
  L.push('');
  L.push('## 3. DPI 与密度策略');
  L.push('');
  L.push('| 密度 | DPI | 倍率 |');
  L.push('| --- | --- | --- |');
  L.push('| mdpi | 160 | 1x |');
  L.push('| hdpi | 240 | 1.5x |');
  L.push('| xhdpi | 320 | 2x |');
  L.push('| xxhdpi | 480 | 3x |');
  L.push('| xxxhdpi | 640 | 4x |');
  L.push('');
  L.push('移动端基准宽 ' + g.dpi.mobileBaseDp + 'dp；' + g.dpi.note);
  L.push('');
  L.push('## 4. 栅格与布局');
  L.push('');
  if (g.grid.mobileDetected) L.push('- 移动端：' + g.grid.mobileDetected.pages + ' 个页面检测到 ' + g.grid.mobileDetected.columns + ' 列卡片 / 左右边距 ' + g.grid.mobileDetected.margin + 'px / 卡片间距 ' + g.grid.mobileDetected.gutter + 'px；基准 360dp · 4 列 · 16dp 边距 · 8dp 间距。');
  if (g.grid.desktopContentWidths.length) L.push('- 桌面端内容宽度：' + g.grid.desktopContentWidths.map(x => x.width + '（' + x.pageCount + ' 页）').join('、'));
  L.push('');
  L.push('## 5. 全稿字体系统');
  L.push('');
  L.push('| 字族 / 字重 | 字号 | 行高 | 行高比 | 节点数 | 覆盖页面 |');
  L.push('| --- | --- | --- | --- | --- | --- |');
  for (const t of g.typography.typeScale) L.push('| ' + t.family + ' ' + t.style + ' | ' + t.fontSize + 'px | ' + t.lineHeight + 'px | ' + t.lineHeightRatio + ' | ' + t.count + ' | ' + t.pages + ' |');
  L.push('');
  L.push('主字体：' + g.typography.family.map(f => f.family + '（' + f.pages + ' 页）').join('、') + '；字号范围 ' + g.typography.minSize + '–' + g.typography.maxSize + 'px。');
  L.push('');
  L.push('## 6. 全稿色彩系统');
  L.push('');
  L.push('- 背景主色：' + g.palette.backgrounds.map(c => '`' + c.hex + '`（' + c.pages + ' 页）').join('、'));
  L.push('- 强调色候选：' + g.palette.accents.map(c => '`' + c.hex + '`（' + c.pages + ' 页）').join('、'));
  L.push('');
  L.push('| 色值 | 类型 | 出现次数 | 覆盖页面 |');
  L.push('| --- | --- | --- | --- |');
  for (const c of g.palette.colors.slice(0, 18)) L.push('| `' + c.hex + '` | ' + c.kind + ' | ' + c.count + ' | ' + c.pages + ' |');
  L.push('');
  L.push('## 7. 全稿组件系统');
  L.push('');
  if (g.components.length) {
    L.push('| 组件 | 尺寸 (px) | 实例总数 | 覆盖页面 |');
    L.push('| --- | --- | --- | --- |');
    for (const c of g.components.slice(0, 18)) L.push('| ' + c.name + ' | ' + c.width + '×' + c.height + ' | ' + c.count + ' | ' + c.pages + ' |');
  } else L.push('全稿未使用组件实例。');
  L.push('');
  L.push('## 8. 交互与可达性');
  L.push('');
  L.push('- 触发器：' + (g.interactions.triggers.map(x => x.key + '×' + x.count).join('、') || '—'));
  L.push('- 动作：' + (g.interactions.actions.map(x => x.key + '×' + x.count).join('、') || '—'));
  L.push('- 转场：' + (g.interactions.transitions.map(x => x.key + '×' + x.count).join('、') || '—'));
  L.push('- 触控热区：' + g.interactions.touchPass + ' 个达标 / ' + g.interactions.touchFail + ' 个不达标' + (g.interactions.pagesWithTouchFail.length ? '（' + g.interactions.pagesWithTouchFail.slice(0, 8).map(p => p.name + ' ' + p.count).join('、') + '）' : ''));
  L.push('- 对比度：' + g.contrast.checked + ' 个文本节点，低于 4.5:1 的 ' + g.contrast.fail45 + ' 个' + (g.contrast.pagesWithFail.length ? '（' + g.contrast.pagesWithFail.slice(0, 8).map(p => p.name + ' ' + p.count).join('、') + '）' : ''));
  L.push('');
  L.push('## 9. 逐页摘要');
  L.push('');
  L.push('| 页面 | 设备 / 尺寸 | 主题 | 强调色 | 触控不达标 | 对比度 <4.5 | 关键词 |');
  L.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const p of g.pageSummaries) L.push('| ' + p.name + ' | ' + p.device + ' / ' + p.width + '×' + p.height + ' | ' + p.theme + ' | ' + (p.accent || '—') + ' | ' + p.touchFail + ' | ' + p.contrastFail + ' | ' + (p.keywords || []).join(' / ') + ' |');
  L.push('');
  L.push('## 10. 跨页面建议');
  L.push('');
  for (const r of g.recommendations) L.push('- ' + r);
  L.push('');
  return L.join('\n');
}

module.exports = { buildPageSpecs, buildSpec, pageSpecMarkdown, pageSpecsMarkdown, buildGlobalSpec, globalSpecMarkdown };
