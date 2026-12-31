/* v2 expectation (期待) dialog: original-style local waitlist backed by localStorage ltx.expect */
(function () {
  var KEY = 'ltx.expect', MAX = 4000;
  var editing = null;
  function readExpect() {
    var arr = [];
    try { arr = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) {}
    if (!Array.isArray(arr)) arr = [];
    var out = [], seen = new Set();
    arr.forEach(function (x) { var n = norm(x); if (n && !seen.has(n)) { seen.add(n); out.push(n); } });
    return out;
  }
  function writeExpect(arr) {
    try { localStorage.setItem(KEY, JSON.stringify(arr)); } catch (e) {}
    syncBadge();
  }
  function norm(s) {
    var t = String(s == null ? '' : s).trim().replace(/[\u2010-\u2015\u2212\uFF0D]/g, '-').replace(/\u3000/g, ' ').toUpperCase();
    if (!t) return '';
    var m = /^([A-Z0-9]{2,8})[\s_]+(\d{2,6})$/.exec(t);
    if (m) t = m[1] + '-' + m[2];
    var r = /^([A-Z]{2,6})(\d{3,5})$/.exec(t);
    if (r) t = r[1] + '-' + r[2];
    if (!/^[0-9A-Z][0-9A-Z._-]{1,63}$/.test(t)) return '';
    if (!/\d.*\d/.test(t) || (!/[A-Z]/.test(t) && !/[-_.]/.test(t))) return '';
    return t;
  }
  function catalogMap() {
    var m = new Map(), its = window.__v2items;
    if (Array.isArray(its)) its.forEach(function (it) { if (it && it.code) m.set(String(it.code).toUpperCase(), it); });
    return m;
  }
  function coverFor(it) {
    try { if (window.v2coverUrl) return window.v2coverUrl(it, 120); } catch (e) {}
    return it.cover || it.shot || '';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
  }
  var toastTimer = 0;
  function toast(m) {
    if (window.toast) { window.toast(m); return; }
    var t = document.getElementById('v2toast');
    if (!t) { t = document.createElement('div'); t.id = 'v2toast'; t.className = 'v2toast'; document.body.appendChild(t); }
    t.textContent = m; t.style.display = 'block'; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.style.display = 'none'; }, 2600);
  }
  function overlay() { return document.getElementById('v2expWrap'); }
  function setErr(m) { var e = document.getElementById('v2expErr'); if (e) e.textContent = m || ''; }
  function syncBadge() {
    var btn = document.querySelector('.header .expect-btn');
    if (!btn) return;
    var arr = readExpect(), map = catalogMap(), arrived = 0;
    arr.forEach(function (c) { if (map.has(c)) arrived++; });
    var waiting = arr.length - arrived;
    var open = !!overlay();
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('on', open || arrived > 0);
    btn.setAttribute('aria-label', arrived > 0 ? ('期待（' + arrived + ' 部已入库）') : '期待');
    btn.title = arrived > 0 ? ('有 ' + arrived + ' 部期待的影片已入库') : (waiting > 0 ? ('期待列表（' + waiting + ' 部等待入库）') : '添加期待上架的番号');
    var b = btn.querySelector('b');
    if (arrived > 0) {
      if (!b) { b = document.createElement('b'); btn.appendChild(b); }
      b.textContent = arrived > 99 ? '99+' : String(arrived);
    } else if (b) { b.remove(); }
  }
  function render() {
    var ov = overlay(); if (!ov) return;
    var arr = readExpect(), map = catalogMap();
    var arrivedCodes = arr.filter(function (c) { return map.has(c); });
    var waitingCodes = arr.filter(function (c) { return !map.has(c); });
    var sum = document.getElementById('v2expSummary');
    if (sum) {
      if (arr.length) sum.innerHTML = '<span>已入库 ' + arrivedCodes.length + ' / 共 ' + arr.length + ' 部</span><span>共 ' + waitingCodes.length + ' 部等待入库</span>';
      else sum.innerHTML = '';
    }
    var clr = document.getElementById('v2expClearArrived');
    if (clr) { clr.disabled = arrivedCodes.length === 0; clr.style.opacity = arrivedCodes.length ? '' : '.45'; }
    var list = document.getElementById('v2expList'); if (!list) return;
    if (!arr.length) {
      list.innerHTML = '<div class="v2exp-empty"><b>还没有期待的番号</b><span>添加想等上架的番号，影片入库后会在这里和右上角图标显示提醒</span></div>';
      return;
    }
    var h = '';
    arr.forEach(function (code) {
      var it = map.get(code);
      var arrived = !!it;
      var title = arrived ? (it.title_zh || it.title || '') : '';
      var thumb = arrived ? coverFor(it) : '';
      if (editing === code) {
        h += '<div class="v2exp-item editing" data-code="' + esc(code) + '">' +
          '<div class="v2exp-info"><input class="v2exp-edit" type="text" maxlength="64" value="' + esc(code) + '" aria-label="修改期待番号" data-edit="' + esc(code) + '"><div class="v2exp-acts"><button type="button" class="v2exp-act primary" data-act="save">保存</button><button type="button" class="v2exp-act" data-act="cancel">取消</button></div></div></div>';
        return;
      }
      h += '<div class="v2exp-item" data-code="' + esc(code) + '">' +
        '<div class="v2exp-thumb">' + (thumb ? '<img loading="lazy" src="' + esc(thumb) + '" alt="' + esc(code) + '" onerror="this.style.display=\'none\'">' : '<span>' + esc(code) + '</span>') + '</div>' +
        '<div class="v2exp-info"><div class="v2exp-line"><b class="v2exp-code">' + esc(code) + '</b><span class="v2exp-status ' + (arrived ? 'arrived' : 'waiting') + '">' + (arrived ? '已入库' : '等待中') + '</span></div>' +
        (title ? '<div class="v2exp-title">' + esc(title) + '</div>' : '') + '</div>' +
        '<div class="v2exp-acts">' +
          (arrived ? '<button type="button" class="v2exp-act primary" data-act="view" title="查看影片详情">查看</button>' : '') +
          '<button type="button" class="v2exp-act" data-act="edit">编辑</button>' +
          '<button type="button" class="v2exp-act danger" data-act="remove">取消期待</button>' +
        '</div></div>';
    });
    list.innerHTML = h;
  }
  function addFromInput() {
    var inp = document.getElementById('v2expInput'); if (!inp) return;
    var raw = String(inp.value || '').trim();
    var tokens = raw ? raw.split(/[\s,，、;；]+/).filter(Boolean) : [];
    var arr = readExpect(), seen = new Set(arr.slice());
    var added = [], dup = [], invalid = [], capped = false;
    tokens.forEach(function (tok) {
      var c = norm(tok);
      if (!c) { invalid.push(tok); return; }
      if (seen.has(c)) { dup.push(c); return; }
      if (arr.length + added.length >= MAX) { capped = true; return; }
      seen.add(c); added.push(c);
    });
    if (!added.length) {
      if (!raw) { setErr('请输入有效的番号格式（如 SSIS-001）'); return; }
      if (capped) { setErr('最多添加 ' + MAX + ' 个期待番号'); return; }
      if (dup.length) { setErr(dup[0] + ' 已在期待列表中'); return; }
      setErr('请输入有效的番号格式（如 SSIS-001）'); return;
    }
    var next = arr.concat(added);
    writeExpect(next);
    inp.value = '';
    if (invalid.length) setErr('已添加有效番号，跳过 ' + invalid.length + ' 个无效格式');
    else if (dup.length) setErr(dup[0] + ' 已在期待列表中');
    else setErr('');
    editing = null;
    render();
    if (added.length === 1) toast('已加入期待：' + added[0]);
  }
  function saveEdit(oldCode, value) {
    var c = norm(value);
    if (!c) { setErr('请输入有效的番号格式（如 SSIS-001）'); return; }
    if (c === oldCode) { editing = null; setErr(''); render(); return; }
    var arr = readExpect();
    if (arr.indexOf(c) >= 0) { setErr(c + ' 已在期待列表中'); return; }
    arr = arr.map(function (x) { return x === oldCode ? c : x; });
    editing = null; setErr(''); writeExpect(arr); render();
  }
  function onListClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-act]') : null;
    if (!btn) return;
    var item = btn.closest('.v2exp-item'); if (!item) return;
    var code = item.getAttribute('data-code') || '';
    var act = btn.getAttribute('data-act');
    if (act === 'view') {
      try { window.location.href = '/movie/' + encodeURIComponent(code); } catch (e) {}
      return;
    }
    if (act === 'edit') { editing = code; setErr(''); render(); var e = document.querySelector('.v2exp-edit'); if (e) { e.focus(); if (e.select) e.select(); } return; }
    if (act === 'cancel') { editing = null; setErr(''); render(); return; }
    if (act === 'save') { var inp = item.querySelector('.v2exp-edit'); saveEdit(code, inp ? inp.value : ''); return; }
    if (act === 'remove') {
      var arr = readExpect().filter(function (x) { return x !== code; });
      writeExpect(arr); editing = null; setErr(''); render(); toast('已取消期待：' + code); return;
    }
  }
  function open(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (ev && ev.stopPropagation) ev.stopPropagation();
    if (overlay()) return;
    if (window.v2ensureListCss) window.v2ensureListCss();
    var ov = document.createElement('div');
    ov.className = 'v2lm-ov v2exp-ov'; ov.id = 'v2expWrap';
    ov.innerHTML = '<div class="v2lm-box v2exp-box" role="dialog" aria-modal="true" aria-labelledby="v2expTitle" tabindex="-1">' +
      '<div class="v2exp-head"><div><h2 id="v2expTitle">期待</h2><p class="v2exp-sub">添加想等上架的番号，影片入库后会在这里和右上角图标显示提醒</p></div><button type="button" class="v2exp-x" aria-label="关闭" title="关闭">×</button></div>' +
      '<div class="v2exp-add"><label for="v2expInput">添加期待番号</label><div class="v2exp-addrow"><input id="v2expInput" type="text" maxlength="2000" autocomplete="off" placeholder="输入番号，如 SSIS-001（支持空格/逗号批量）"><button type="button" class="v2exp-addbtn" id="v2expAdd">添加</button></div><div class="v2exp-err" id="v2expErr" role="alert"></div></div>' +
      '<div class="v2exp-sum" id="v2expSummary"></div>' +
      '<div class="v2exp-list" id="v2expList"></div>' +
      '<div class="v2exp-foot"><button type="button" class="v2exp-act" id="v2expClearArrived">清理已入库</button><button type="button" class="v2exp-act primary" id="v2expClose">关闭</button></div>' +
    '</div>';
    document.body.appendChild(ov);
    try {
      var bx = ov.querySelector('.v2exp-box');
      if (bx) { bx.style.width = 'min(620px,100%)'; bx.style.maxHeight = 'min(84vh,760px)'; bx.style.overflow = 'hidden'; bx.style.display = 'flex'; bx.style.flexDirection = 'column'; }
    } catch (e) {}
    ov.addEventListener('click', function (e) {
      if (e.target === ov) { close(); return; }
      if (e.target.closest && e.target.closest('.v2exp-x')) { close(); return; }
      if (e.target.closest && e.target.closest('#v2expClose')) { close(); return; }
      if (e.target.closest && e.target.closest('#v2expAdd')) { addFromInput(); return; }
      if (e.target.closest && e.target.closest('#v2expClearArrived')) {
        var arr = readExpect(), map = catalogMap(); var keep = arr.filter(function (c) { return !map.has(c); }); var n = arr.length - keep.length;
        if (!n) return;
        writeExpect(keep); editing = null; setErr(''); render(); toast('已清理 ' + n + ' 部已入库的期待影片'); return;
      }
      onListClick(e);
    });
    ov.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        if (e.target && e.target.id === 'v2expInput') { e.preventDefault(); addFromInput(); return; }
        if (e.target && e.target.classList && e.target.classList.contains('v2exp-edit')) {
          e.preventDefault(); var item = e.target.closest('.v2exp-item'); if (item) saveEdit(item.getAttribute('data-code') || '', e.target.value);
        }
      }
    });
    render();
    syncBadge();
    var inp = document.getElementById('v2expInput'); if (inp) { try { inp.focus(); } catch (e) {} }
  }
  function close() {
    var ov = overlay(); if (ov) ov.remove();
    editing = null; syncBadge();
  }
  window.v2openExpect = open;
  window.v2closeExpect = close;
  window.v2syncExpectBadge = syncBadge;
  window.v2expectCodes = readExpect;
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && overlay()) { e.preventDefault(); close(); } });
  if (!document.getElementById('v2exp-style')) {
    var st = document.createElement('style'); st.id = 'v2exp-style';
    st.textContent = [
      '.v2exp-box{width:min(620px,100%);max-height:min(84vh,760px);display:flex;flex-direction:column;overflow:hidden}',
      '.v2exp-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px}',
      '.v2exp-head h2{margin:0;font-size:18px;font-weight:700;color:var(--text,#e8e8ec)}',
      '.v2exp-sub{margin:5px 0 0;font-size:12px;line-height:1.55;color:var(--muted,#8c8f9a)}',
      '.v2exp-x{flex:none;width:32px;height:32px;border-radius:50%;border:1px solid var(--line,#2a2c34);background:transparent;color:var(--text,#e8e8ec);font-size:20px;line-height:1;cursor:pointer}',
      '.v2exp-x:hover{border-color:var(--accent,#ff5c7a);color:var(--accent,#ff5c7a)}',
      '.v2exp-add label{display:block;font-size:12px;color:var(--muted,#8c8f9a);margin-bottom:6px}',
      '.v2exp-addrow{display:flex;gap:8px}',
      '.v2exp-addrow input{flex:1;min-width:0;height:40px;box-sizing:border-box;border:1px solid var(--line,#2a2c34);border-radius:10px;background:var(--panel,#17181d);color:var(--text,#e8e8ec);padding:0 12px;font:13px/1.2 inherit;outline:0}',
      '.v2exp-addrow input:focus{border-color:var(--accent,#ff5c7a)}',
      '.v2exp-addbtn{flex:none;height:40px;padding:0 18px;border-radius:10px;border:1px solid var(--accent,#ff5c7a);background:var(--accent,#ff5c7a);color:#fff;font:600 13px/1 inherit;cursor:pointer}',
      '.v2exp-addbtn:hover{filter:brightness(1.06)}',
      '.v2exp-err{min-height:18px;margin-top:6px;font-size:12px;color:#ff7b8f}',
      '.v2exp-sum{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;margin:4px 0 8px;padding:9px 2px;border-bottom:1px solid var(--line,#2a2c34);font-size:12px;color:var(--muted,#8c8f9a)}',
      '.v2exp-list{overflow:auto;flex:1;min-height:80px;padding-right:2px}',
      '.v2exp-item{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--line,#2a2c34)}',
      '.v2exp-item:last-child{border-bottom:0}',
      '.v2exp-thumb{flex:none;width:42px;height:58px;border-radius:7px;overflow:hidden;background:var(--panel,#17181d);border:1px solid var(--line,#2a2c34);display:flex;align-items:center;justify-content:center;color:var(--muted,#8c8f9a);font-size:9px;font-weight:700;text-align:center;padding:2px;box-sizing:border-box}',
      '.v2exp-thumb img{width:100%;height:100%;object-fit:cover;display:block}',
      '.v2exp-info{flex:1;min-width:0}',
      '.v2exp-line{display:flex;align-items:center;gap:8px;min-width:0}',
      '.v2exp-code{font-size:13px;font-weight:700;color:var(--text,#e8e8ec);white-space:nowrap}',
      '.v2exp-status{flex:none;font-size:10px;line-height:1.5;padding:1px 7px;border-radius:999px;border:1px solid currentColor}',
      '.v2exp-status.arrived{color:#4ade80}',
      '.v2exp-status.waiting{color:#fbbf24}',
      '.v2exp-title{margin-top:3px;font-size:12px;color:var(--muted,#8c8f9a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.v2exp-acts{display:flex;flex:none;gap:5px;flex-wrap:wrap;justify-content:flex-end}',
      '.v2exp-act{height:30px;padding:0 9px;border:1px solid var(--line,#2a2c34);border-radius:8px;background:transparent;color:var(--text,#e8e8ec);font:12px/1 inherit;cursor:pointer;white-space:nowrap}',
      '.v2exp-act:hover{border-color:var(--accent,#ff5c7a);color:var(--accent,#ff5c7a)}',
      '.v2exp-act.primary{border-color:var(--accent,#ff5c7a);background:var(--accent,#ff5c7a);color:#fff}',
      '.v2exp-act.danger:hover{border-color:#ff7b8f;color:#ff7b8f}',
      '.v2exp-act:disabled{cursor:default}',
      '.v2exp-edit{width:100%;height:32px;box-sizing:border-box;border:1px solid var(--accent,#ff5c7a);border-radius:8px;background:var(--panel,#17181d);color:var(--text,#e8e8ec);padding:0 9px;font:12px/1 inherit;outline:0;margin-bottom:6px}',
      '.v2exp-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:36px 12px;color:var(--muted,#8c8f9a);text-align:center}',
      '.v2exp-empty b{color:var(--text,#e8e8ec);font-size:14px}',
      '.v2exp-empty span{font-size:12px;line-height:1.6;max-width:360px}',
      '.v2exp-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:12px;padding-top:10px;border-top:1px solid var(--line,#2a2c34)}',
      'html[data-theme="light"] .v2exp-addrow input,html[data-theme="light"] .v2exp-edit{background:#fff;color:#222}',
      '@media(max-width:620px){.v2exp-item{flex-wrap:wrap}.v2exp-acts{width:100%;justify-content:flex-start;margin-left:52px}}'
    ].join('\n');
    document.head.appendChild(st);
  }
  syncBadge();
  setInterval(syncBadge, 1500);
})();
