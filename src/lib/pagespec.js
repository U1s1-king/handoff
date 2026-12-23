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

module.exports = { buildPageSpecs, buildSpec, pageSpecMarkdown, pageSpecsMarkdown };
