/* 片单广场：展示本地「我的片单」，与首页「添加到片单」共用 localStorage['v2.lists'] */
(function () {
  var KEY = 'v2.lists';
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function uid() { return 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function readLists() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    var arr = raw && Array.isArray(raw.lists) ? raw.lists : (Array.isArray(raw) ? raw : []);
    var out = [];
    arr.forEach(function (l) {
      if (!l || !l.id || !l.name) return;
      var seen = {}, codes = [];
      (Array.isArray(l.codes) ? l.codes : []).forEach(function (c) { c = String(c || ''); if (c && !seen[c]) { seen[c] = 1; codes.push(c); } });
      out.push({ id: String(l.id), name: String(l.name).slice(0, 24), codes: codes, created: +l.created || Date.now(), updated: +l.updated || Date.now() });
    });
    return out;
  }
  function writeLists(lists) {
    try { localStorage.setItem(KEY, JSON.stringify({ version: 1, lists: lists, updated: Date.now() })); return true; } catch (e) { return false; }
  }
  function toast(m) {
    try {
      var t = document.querySelector('.pltoast');
      if (t) t.remove();
      t = document.createElement('div'); t.className = 'pltoast'; t.textContent = m; document.body.appendChild(t);
      setTimeout(function () { if (t.parentNode) t.remove(); }, 2400);
    } catch (e) {}
  }
  function ensureCss() {
    if (document.getElementById('v2plCss')) return;
    var st = document.createElement('style'); st.id = 'v2plCss';
    st.textContent = [
      '.v2pl-local{margin:0 0 18px;padding:14px 16px 12px;border:1px solid var(--line,#2a2c34);border-radius:16px;background:var(--panel,#17181d)}',
      '.v2pl-local-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}',
      '.v2pl-local-head h3{margin:0;font-size:15px;font-weight:700;color:var(--text,#e8e8ec);display:flex;align-items:center;gap:8px}',
      '.v2pl-local-head h3 span{font-size:10px;font-weight:600;padding:2px 6px;border-radius:5px;background:var(--accent-soft,#ff5c7a24);color:var(--accent,#ff5c7a)}',
      '.v2pl-local-note{font-size:11px;color:var(--muted,#8c8f9a)}',
      '.v2pl-local-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}',
      '.v2pl-lc{border:1px solid var(--line,#2a2c34);border-radius:12px;background:var(--card,#1c1d23);padding:10px 12px}',
      '.v2pl-lc-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.v2pl-lc-head h4{margin:0;font-size:13px;font-weight:700;color:var(--text,#e8e8ec);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.v2pl-del{border:0;background:transparent;color:var(--muted,#8c8f9a);font-size:11px;cursor:pointer;font-family:inherit;padding:2px 4px}',
      '.v2pl-del:hover{color:var(--danger,#ff7b7b)}',
      '.v2pl-lc-cnt{font-size:11px;color:var(--muted,#8c8f9a);margin:4px 0 8px}',
      '.v2pl-codes{display:flex;flex-wrap:wrap;gap:5px}',
      '.v2pl-codes a{font-size:11px;padding:3px 7px;border-radius:6px;border:1px solid var(--line,#2a2c34);color:var(--text-soft,#e8e8ecd1);text-decoration:none;background:var(--surface-subtle,#ffffff06)}',
      '.v2pl-codes a:hover{border-color:var(--accent,#ff5c7a);color:#fff}',
      '.v2pl-empty{font-size:12px;color:var(--muted,#8c8f9a);padding:4px 2px}',
      '.v2pl-ov{position:fixed;inset:0;z-index:9800;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.62);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);box-sizing:border-box}',
      '.v2pl-box{width:min(420px,100%);box-sizing:border-box;background:#17181d;border:1px solid #343746;border-radius:16px;padding:18px;color:#e8e8ec;box-shadow:0 24px 80px rgba(0,0,0,.6);font:14px/1.45 -apple-system,BlinkMacSystemFont,system-ui,"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif}',
      '.v2pl-box h3{margin:0 0 12px;font-size:16px;font-weight:700}',
      '.v2pl-box input{width:100%;height:38px;box-sizing:border-box;border-radius:10px;border:1px solid #343746;background:#111318;color:#e8e8ec;padding:0 12px;font:inherit;outline:none}',
      '.v2pl-box input:focus{border-color:#ff5c7a}',
      '.v2pl-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}',
      '.v2pl-actions button{height:36px;padding:0 14px;border-radius:9px;border:1px solid #3a3d4d;background:#1c1f29;color:#e6e7ed;font:600 13px/1 inherit;cursor:pointer;font-family:inherit}',
      '.v2pl-actions button.primary{background:#ff5c7a;border-color:#ff5c7a;color:#fff}',
      'html[data-theme="light"] .v2pl-box{background:#fff;color:#222;border-color:#dfe2e9}',
      'html[data-theme="light"] .v2pl-box h3{color:#111}',
      'html[data-theme="light"] .v2pl-box input{background:#fff;color:#222;border-color:#d9dce3}',
      'html[data-theme="light"] .v2pl-actions button{background:#f2f3f7;color:#222;border-color:#d9dce3}'
    ].join('');
    document.head.appendChild(st);
  }
  function closeNew() { var o = document.getElementById('v2plNewOv'); if (o) o.remove(); }
  function openNew() {
    ensureCss();
    if (document.getElementById('v2plNewOv')) return;
    var o = document.createElement('div'); o.className = 'v2pl-ov'; o.id = 'v2plNewOv';
    o.innerHTML = '<div class="v2pl-box" role="dialog" aria-modal="true" aria-label="新建片单"><h3>新建片单</h3><input id="v2plNewName" type="text" maxlength="24" placeholder="片单名称" aria-label="片单名称"><div class="v2pl-actions"><button type="button" id="v2plNewCancel">取消</button><button type="button" class="primary" id="v2plNewOk">新建</button></div></div>';
    document.body.appendChild(o);
    var inp = o.querySelector('#v2plNewName');
    function ok() {
      var nm = (inp.value || '').trim();
      if (!nm) { toast('请输入片单名称'); try { inp.focus(); } catch (e) {} return; }
      var lists = readLists(); var found = null;
      for (var i = 0; i < lists.length; i++) if (lists[i].name === nm) { found = lists[i]; break; }
      if (found) { toast('已存在同名片单'); closeNew(); return; }
      lists.unshift({ id: uid(), name: nm, codes: [], created: Date.now(), updated: Date.now() });
      writeLists(lists); closeNew(); render(); toast('已新建片单「' + nm + '」');
    }
    o.querySelector('#v2plNewCancel').addEventListener('click', closeNew);
    o.querySelector('#v2plNewOk').addEventListener('click', ok);
    o.addEventListener('click', function (e) { if (e.target === o) closeNew(); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ok(); } else if (e.key === 'Escape') { closeNew(); } });
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 20);
  }
  function render() {
    var stage = document.querySelector('.lists-stage'); if (!stage) return;
    ensureCss();
    var old = document.getElementById('v2plLocal'); if (old) old.remove();
    var lists = readLists();
    var wrap = document.createElement('section'); wrap.id = 'v2plLocal'; wrap.className = 'v2pl-local'; wrap.setAttribute('aria-label', '我的本地片单');
    var h = '<div class="v2pl-local-head"><h3>我的片单 <span>本地</span></h3><span class="v2pl-local-note">保存在本机浏览器 · ' + lists.length + ' 个</span></div>';
    if (!lists.length) h += '<div class="v2pl-empty">还没有本地片单。在首页作品卡片上点「添加到片单」，或点右上角「新建」。</div>';
    else {
      h += '<div class="v2pl-local-grid">';
      lists.forEach(function (l) {
        h += '<article class="v2pl-lc" data-id="' + esc(l.id) + '"><div class="v2pl-lc-head"><h4 title="' + esc(l.name) + '">' + esc(l.name) + '</h4><button type="button" class="v2pl-del" data-id="' + esc(l.id) + '">删除</button></div><div class="v2pl-lc-cnt">' + l.codes.length + ' 部作品</div><div class="v2pl-codes">';
        if (l.codes.length) l.codes.slice(0, 24).forEach(function (c) { h += '<a href="/?q=' + encodeURIComponent(c) + '" title="查看 ' + esc(c) + '">' + esc(c) + '</a>'; });
        else h += '<span class="v2pl-empty">空片单</span>';
        if (l.codes.length > 24) h += '<span class="v2pl-empty">+' + (l.codes.length - 24) + '</span>';
        h += '</div></article>';
      });
      h += '</div>';
    }
    wrap.innerHTML = h;
    stage.insertBefore(wrap, stage.firstChild);
    wrap.querySelectorAll('.v2pl-del').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.id; var lists2 = readLists(); var L = null;
        for (var i = 0; i < lists2.length; i++) if (lists2[i].id === id) { L = lists2[i]; break; }
        if (!L) return;
        if (window.confirm && !window.confirm('删除本地片单「' + L.name + '」？')) return;
        lists2 = lists2.filter(function (x) { return x.id !== id; }); writeLists(lists2); render(); toast('已删除片单');
      });
    });
  }
  window.v2plNewList = openNew;
  window.v2plRender = render;
  render();
  window.addEventListener('storage', function (e) { if (e.key === KEY) render(); });
  document.querySelectorAll('.lists-page .tabs button').forEach(function (b) { if ((b.textContent || '').indexOf('我的') >= 0) b.addEventListener('click', function () { var el = document.getElementById('v2plLocal'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); });
})();
