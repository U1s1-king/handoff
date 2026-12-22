/* ============================================================
 * src/lib/playback.js —— 单文件原型播放 HTML
 * ------------------------------------------------------------
 * 把一份 .fig 的所有页面画板合并成一个可离线双击打开的 HTML：
 *   - 每个画板用近似渲染 HTML 内联（图片/截图转成 data URL）
 *   - 点击原型热区：跳转 / 叠加层 / 返回 / 关闭 / URL / 滚动到
 *   - 顶部可切换流程、返回、重播、直接选择任意画板
 * 只用一个文件，不需要服务器和 images 目录。
 * ============================================================ */
'use strict';

const core = require('./fig-core');
const render = require('./render');

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

function escHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function jsonScript(o) {
  return JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
function imageDataUrl(doc, hash) {
  try {
    const im = doc.images && doc.images.get(hash);
    if (!im || !im.buf) return '';
    const ext = String(im.ext || '.png').toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    return 'data:' + mime + ';base64,' + Buffer.from(im.buf).toString('base64');
  } catch (e) { return ''; }
}

/* 播放器脚本（内联）。避免使用模板字符串，防止和 HTML 模板冲突。 */
const PLAYER_JS = `
(function () {
  var DATA = JSON.parse(document.getElementById('hnData').textContent || '{}');
  var frames = DATA.frames || [];
  var frameMap = {};
  frames.forEach(function (f) { frameMap[f.id] = f; });
  var interactions = DATA.interactions || {};
  var starts = DATA.starts || [];
  var state = { frameId: '', overlays: [], stack: [], scale: 1, startId: '' };
  var viewport = document.getElementById('hnViewport');
  var device = document.getElementById('hnDevice');
  var overlayHost = document.getElementById('hnOverlayHost');
  var flowSel = document.getElementById('hnFlow');
  var frameSel = document.getElementById('hnFrameSel');
  var titleEl = document.getElementById('hnTitle');
  var backBtn = document.getElementById('hnBack');
  var restartBtn = document.getElementById('hnRestart');
  var hintEl = document.getElementById('hnHint');
  var resizeTimer = null;

  function hasActions(id) {
    var list = interactions[id] || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].actions && list[i].actions.length) return true;
    }
    return false;
  }
  function clickInteractions(id) {
    var list = interactions[id] || [];
    var out = [];
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].actions && list[i].actions.length && list[i].event && list[i].event.trigger === 'ON_CLICK') out.push(list[i]);
    }
    if (!out.length) {
      for (i = 0; i < list.length; i++) {
        if (list[i] && list[i].actions && list[i].actions.length) { out.push(list[i]); break; }
      }
    }
    return out;
  }
  function markHot(art, frameId) {
    var nodes = art.querySelectorAll('.fn[data-id]');
    for (var i = 0; i < nodes.length; i++) {
      var id = nodes[i].getAttribute('data-id');
      if (hasActions(id)) nodes[i].classList.add('hn-hot');
    }
    if (hasActions(frameId)) art.classList.add('hn-frame-hot');
  }
  function go(id) {
    if (!id || !frameMap[id]) return;
    if (id === state.frameId) {
      if (state.overlays.length) { state.overlays = []; render(false); }
      return;
    }
    state.stack.push({ frameId: state.frameId, overlays: state.overlays.slice() });
    state.frameId = id;
    state.overlays = [];
    render(true);
  }
  function goBack() {
    if (state.overlays.length) { state.overlays.pop(); render(false); return; }
    var prev = state.stack.pop();
    if (prev && frameMap[prev.frameId]) {
      state.frameId = prev.frameId;
      state.overlays = prev.overlays || [];
      render(false);
    }
  }
  function closeOverlay() {
    if (!state.overlays.length) return;
    state.overlays.pop();
    render(false);
  }
  function openOverlay(id) {
    if (!frameMap[id]) return;
    state.overlays.push(id);
    render(false);
  }
  function swapOverlay(id) {
    if (!frameMap[id]) return;
    if (state.overlays.length) state.overlays[state.overlays.length - 1] = id;
    else state.overlays.push(id);
    render(false);
  }
  function restart() {
    var fid = state.startId || (starts[0] && starts[0].id) || (frames[0] && frames[0].id);
    if (!fid) return;
    state.frameId = fid;
    state.overlays = [];
    state.stack = [];
    render(true);
  }
  function scrollToTarget(id, offset) {
    var base = document.getElementById('hnBase');
    var el = base.querySelector('.fn[data-id="' + String(id).replace(/"/g, '\\\\"') + '"]');
    if (!el) return;
    var f = frameMap[state.frameId];
    if (!f) return;
    try {
      var r = el.getBoundingClientRect();
      var root = base.querySelector('.hn-screen');
      var rr = root ? root.getBoundingClientRect() : { top: 0, left: 0 };
      var ox = offset && offset.x ? Number(offset.x) : 0;
      var oy = offset && offset.y ? Number(offset.y) : 0;
      device.scrollTop = Math.max(0, device.scrollTop + (r.top - rr.top) - oy * state.scale);
      device.scrollLeft = Math.max(0, device.scrollLeft + (r.left - rr.left) - ox * state.scale);
    } catch (e) { }
  }
  function execAction(a) {
    if (!a) return false;
    if (a.type === 'URL') {
      try {
        if (a.newTab === false) window.location.href = a.url;
        else window.open(a.url, '_blank');
      } catch (e) { }
      return false;
    }
    if (a.type === 'BACK') { goBack(); return false; }
    if (a.type === 'CLOSE') { closeOverlay(); return false; }
    if (a.type === 'NODE') {
      if (!a.target || !frameMap[a.target]) return false;
      if (a.nav === 'NAVIGATE') { go(a.target); return true; }
      if (a.nav === 'OVERLAY') { openOverlay(a.target); return false; }
      if (a.nav === 'SWAP') { swapOverlay(a.target); return false; }
      if (a.nav === 'SCROLL_TO') { scrollToTarget(a.target, a.offset || null); return false; }
    }
    return false;
  }
  function runActions(id) {
    var list = clickInteractions(id);
    for (var i = 0; i < list.length; i++) {
      var actions = list[i].actions || [];
      for (var j = 0; j < actions.length; j++) {
        if (execAction(actions[j])) return;
      }
    }
  }
  function renderOverlays(scale) {
    overlayHost.innerHTML = '';
    if (!state.overlays.length) return;
    var bd = document.createElement('div');
    bd.className = 'hn-backdrop';
    overlayHost.appendChild(bd);
    for (var i = 0; i < state.overlays.length; i++) {
      var f = frameMap[state.overlays[i]];
      if (!f) continue;
      var vw = viewport.clientWidth || window.innerWidth;
      var vh = viewport.clientHeight || (window.innerHeight - 70);
      var os = Math.max(0.1, Math.min(scale, (vw - 24) / Math.max(1, f.w), (vh - 24) / Math.max(1, f.h)));
      var box = document.createElement('div');
      box.className = 'hn-overlay-box';
      box.setAttribute('data-frame', f.id);
      box.style.width = Math.max(1, Math.round(f.w * os)) + 'px';
      box.style.height = Math.max(1, Math.round(f.h * os)) + 'px';
      var art = document.createElement('div');
      art.className = 'art';
      art.style.width = f.w + 'px';
      art.style.height = f.h + 'px';
      art.style.transform = 'scale(' + os + ')';
      art.innerHTML = f.html || '';
      markHot(art, f.id);
      box.appendChild(art);
      overlayHost.appendChild(box);
    }
  }
  function render(resetScroll) {
    var f = frameMap[state.frameId];
    if (!f) return;
    var vw = viewport.clientWidth || window.innerWidth;
    var vh = viewport.clientHeight || (window.innerHeight - 70);
    var scale = Math.max(0.08, Math.min(1, Math.max(160, vw - 32) / Math.max(1, f.w)));
    state.scale = scale;
    var screenW = Math.max(1, Math.round(f.w * scale));
    var screenH = Math.max(1, Math.round(f.h * scale));
    var visH = Math.min(screenH, Math.max(160, vh - 16));
    var prevScroll = device.scrollTop;
    device.style.width = screenW + 'px';
    device.style.height = visH + 'px';
    device.style.overflowY = screenH > visH ? 'auto' : 'hidden';
    var base = document.getElementById('hnBase');
    base.innerHTML = '';
    var screen = document.createElement('div');
    screen.className = 'hn-screen';
    screen.setAttribute('data-frame', f.id);
    screen.style.width = screenW + 'px';
    screen.style.height = screenH + 'px';
    var art = document.createElement('div');
    art.className = 'art';
    art.style.width = f.w + 'px';
    art.style.height = f.h + 'px';
    art.style.transform = 'scale(' + scale + ')';
    art.innerHTML = f.html || '';
    markHot(art, f.id);
    screen.appendChild(art);
    base.appendChild(screen);
    renderOverlays(scale);
    device.scrollTop = resetScroll ? 0 : prevScroll;
    updateChrome();
  }
  function updateChrome() {
    var f = frameMap[state.frameId];
    if (f) {
      titleEl.textContent = (f.page ? f.page + ' / ' : '') + (f.name || f.id) + '  ' + f.w + '×' + f.h;
      frameSel.value = f.id;
    }
    if (backBtn) backBtn.disabled = !(state.overlays.length || state.stack.length);
    if (flowSel && flowSel.parentNode) flowSel.parentNode.style.display = starts.length ? '' : 'none';
  }
  function opt(value, text) {
    var o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    return o;
  }
  function buildOptions() {
    if (flowSel) {
      flowSel.innerHTML = '';
      starts.forEach(function (s, i) {
        flowSel.appendChild(opt(String(i), s.flow || s.name || ('流程 ' + (i + 1))));
      });
    }
    if (frameSel) {
      frameSel.innerHTML = '';
      var groups = {};
      var order = [];
      frames.forEach(function (f) {
        var pg = f.page || '(未分组)';
        if (!groups[pg]) { groups[pg] = []; order.push(pg); }
        groups[pg].push(f);
      });
      order.forEach(function (pg) {
        var g = document.createElement('optgroup');
        g.label = pg;
        groups[pg].forEach(function (f) {
          g.appendChild(opt(f.id, (f.name || f.id) + '  ' + f.w + '×' + f.h));
        });
        frameSel.appendChild(g);
      });
    }
  }
  viewport.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('hn-backdrop')) { closeOverlay(); return; }
    if (!t || !t.closest) return;
    var art = t.closest('.art');
    if (!art) return;
    var box = art.closest('.hn-overlay-box') || art.closest('.hn-screen');
    var frameId = box ? box.getAttribute('data-frame') : state.frameId;
    var node = t.closest('.fn[data-id]');
    var hit = null;
    while (node) {
      var id = node.getAttribute('data-id');
      if (hasActions(id)) { hit = id; break; }
      node = node.parentElement ? node.parentElement.closest('.fn[data-id]') : null;
    }
    if (!hit && hasActions(frameId)) hit = frameId;
    if (!hit) return;
    e.preventDefault();
    runActions(hit);
  });
  if (frameSel) frameSel.addEventListener('change', function () { go(frameSel.value); });
  if (flowSel) flowSel.addEventListener('change', function () {
    var s = starts[parseInt(flowSel.value, 10)] || starts[0];
    if (!s) return;
    state.startId = s.id;
    state.frameId = s.id;
    state.overlays = [];
    state.stack = [];
    render(true);
  });
  if (backBtn) backBtn.addEventListener('click', goBack);
  if (restartBtn) restartBtn.addEventListener('click', restart);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Backspace' || e.key === 'ArrowLeft') { if (!/INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) { e.preventDefault(); goBack(); } }
    if (e.key === 'Escape') closeOverlay();
  });
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { render(false); }, 120);
  });
  buildOptions();
  if (DATA.inferred && hintEl) hintEl.textContent = '设计稿未配置原型交互，已按画板标题 / 按钮文案自动推断跳转 · 长页面可上下滚动 · ←/Backspace 返回';
  state.startId = starts[0] ? starts[0].id : (frames[0] ? frames[0].id : '');
  var hashId = '';
  try { hashId = decodeURIComponent((location.hash || '').replace(/^#/, '')); } catch (e) { hashId = ''; }
  state.frameId = (hashId && frameMap[hashId]) ? hashId : state.startId;
  if (flowSel) {
    var si = -1;
    for (var k = 0; k < starts.length; k++) if (starts[k].id === state.startId) { si = k; break; }
    if (si >= 0) flowSel.value = String(si);
  }
  render(true);
})();
`;

const PLAYER_CSS = `
  html,body{height:100%}
  body.hn-body{margin:0;background:#0f0f12;color:#e8e8ea;font:14px/1.45 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden}
  #hnApp{height:100vh;display:flex;flex-direction:column;min-height:0}
  #hnTop{flex:none;display:flex;align-items:center;gap:10px;padding:9px 14px;background:#141419;border-bottom:1px solid #ffffff14;position:relative;z-index:40;min-height:48px}
  #hnBrand{font-weight:700;font-size:14px;color:#fff;white-space:nowrap}
  #hnBrand span{color:#a78bfa}
  .hn-field{display:flex;align-items:center;gap:6px;min-width:0}
  .hn-field label{color:#8b8b96;font-size:11px;white-space:nowrap}
  #hnTop select{max-width:230px;background:#1b1b23;color:#e8e8ea;border:1px solid #ffffff1f;border-radius:8px;padding:5px 8px;font-size:12px;outline:none}
  #hnTitle{flex:1;min-width:120px;color:#c9c9d4;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #hnTop button{background:#1b1b23;color:#e8e8ea;border:1px solid #ffffff1f;border-radius:8px;padding:5px 10px;font-size:12px;cursor:pointer;white-space:nowrap}
  #hnTop button:hover{border-color:#8b5cf6}
  #hnTop button:disabled{opacity:.4;cursor:default}
  #hnViewport{position:relative;flex:1;min-height:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 28%,#1b1630,#0f0f12 68%)}
  #hnDevice{position:relative;background:#0f0f14;border-radius:18px;box-shadow:0 30px 90px #000,0 0 0 1px #ffffff14;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}
  #hnBase{position:relative}
  .hn-screen{position:relative;overflow:hidden;background:#0f0f14}
  .hn-screen > .art, .hn-overlay-box > .art{position:absolute;left:0;top:0;transform-origin:top left}
  #hnOverlayHost{position:absolute;inset:0;z-index:30;pointer-events:none}
  .hn-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.58);pointer-events:auto}
  .hn-overlay-box{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);overflow:hidden;border-radius:16px;background:#0f0f14;box-shadow:0 24px 80px #000;pointer-events:auto}
  .hn-img{display:block;width:100%;height:100%;object-fit:fill}
  body.hn-body .fn{pointer-events:auto}
  body.hn-body .fn.hn-hot{cursor:pointer}
  body.hn-body .fn.hn-hot:hover{outline:2px solid #6ea8ff!important;outline-offset:-2px;box-shadow:0 0 0 4px rgba(110,168,255,.26)!important;z-index:9999}
  body.hn-body .art.hn-frame-hot{cursor:pointer}
  #hnHint{flex:none;padding:6px 14px;background:#111116;border-top:1px solid #ffffff0f;color:#777;font-size:11px;text-align:center}
`;

function buildPlaybackPage(doc, analysis, opts) {
  opts = opts || {};
  const fileName = (analysis && analysis.info && analysis.info.fileName) || (doc && doc.fileName) || 'design';
  const proto = (analysis && analysis.prototype) || {};
  const all = [];
  for (const pg of (analysis && analysis.pages) || []) {
    const internal = /internal\s*only/i.test(pg.name || '');
    for (const f of (pg.frames || [])) all.push({ f: f, pg: pg, internal: internal });
  }
  const startIds = new Set((proto.starts || []).map(s => s.id));
  const targets = new Set();
  for (const list of Object.values(proto.interactions || {})) {
    for (const it of list) for (const a of it.actions || []) if (a.target) targets.add(a.target);
  }
  let include = all.filter(x => !x.internal || startIds.has(x.f.id) || targets.has(x.f.id));
  if (!include.length) include = all;
  const imgUrl = h => imageDataUrl(doc, h);
  const renderer = render.createRenderer(doc, { imgUrl: imgUrl });
  const frames = [];
  const frameIds = new Set();
  for (const x of include) {
    const f = x.f;
    const node = doc.byId.get(f.id);
    if (!node) continue;
    let html = '';
    if (f.kind === 'image' && f.image) {
      const u = imgUrl(f.image);
      if (u) html = '<img class="hn-img" draggable="false" src="' + escHtml(u) + '" alt="">';
    }
    if (!html) {
      try {
        const art = renderer.renderArtboard(node);
        html = art.html;
      } catch (e) { html = ''; }
    }
    frames.push({ id: f.id, name: f.name || '', page: x.pg.name || '', w: f.w, h: f.h, kind: f.kind || 'render', html: html });
    frameIds.add(f.id);
  }
  const starts = (proto.starts || []).filter(s => frameIds.has(s.id)).map(s => ({ id: s.id, name: s.name || '', flow: s.flow || s.name || '' }));
  if (!starts.length && frames.length) starts.push({ id: frames[0].id, name: frames[0].name || '', flow: frames[0].page || frames[0].name || '默认' });
  const data = {
    frames: frames,
    interactions: proto.interactions || {},
    overlay: proto.overlay || {},
    starts: starts,
    inferred: !!proto.inferred
  };
  const title = fileName + ' · 原型播放';
  return '<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + escHtml(title) + '</title>' +
    '<style>' + render.PAGE_CSS + PLAYER_CSS + '</style></head>' +
    '<body class="hn-body">' +
    '<div id="hnApp">' +
      '<div id="hnTop">' +
        '<div id="hnBrand">Handoff <span>· 原型播放</span></div>' +
        '<div class="hn-field"><label>流程</label><select id="hnFlow"></select></div>' +
        '<div id="hnTitle"></div>' +
        '<div class="hn-field"><label>画板</label><select id="hnFrameSel"></select></div>' +
        '<button id="hnBack" type="button">← 返回</button>' +
        '<button id="hnRestart" type="button">↻ 重播</button>' +
      '</div>' +
      '<div id="hnViewport"><div id="hnDevice"><div id="hnBase"></div></div><div id="hnOverlayHost"></div></div>' +
      '<div id="hnHint">点击原型热区切换页面 · 长页面可上下滚动 · ←/Backspace 返回 · Esc 关闭叠加层</div>' +
    '</div>' +
    '<script type="application/json" id="hnData">' + jsonScript(data) + '<\/script>' +
    '<script>' + PLAYER_JS + '<\/script>' +
    '</body></html>';
}

module.exports = { buildPlaybackPage };
