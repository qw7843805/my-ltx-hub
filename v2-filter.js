/* v2 filter dialog — original-site structure/classes (filter dialog 3d1ee247, date panel 288f0c1b). */
(function () {
  'use strict';
  var CATS = [['c1', '主题'], ['c2', '角色'], ['c3', '服装'], ['c4', '体型'], ['c5', '行为'], ['c6', '玩法'], ['c7', '其他']];
  var TABS = [['genres', '分类', 'tag'], ['makers', '片商', 'layers'], ['date', '日期', 'calendar'], ['types', '资源', 'cloud']];
  var dlg = null, draft = null, tab = 'genres', q = '', collapsed = {}, calY = 0, calM = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name, size) {
    return '<svg class="icon" width="' + (size || 16) + '" height="' + (size || 16) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function items() { return Array.isArray(window.__v2items) ? window.__v2items : []; }
  function flt() {
    if (!window.__v2filter) window.__v2filter = { genres: [], maker: '', resType: '', sub: false, solo: false, downloaded: false, from: '', to: '' };
    return window.__v2filter;
  }
  function dlSet() {
    var s = new Set();
    try {
      var a = JSON.parse(localStorage.getItem('ltx.dlHistory') || '[]');
      if (Array.isArray(a)) a.forEach(function (r) { if (r && r.code && r.ok !== false && r.via !== 'copy') s.add(r.code); });
    } catch (e) {}
    return s;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fdate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return fdate(new Date()); }
  function parseDate(v) {
    var s = String(v || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    var p = s.split('-'), y = +p[0], m = +p[1], d = +p[2];
    var dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
    return s;
  }
  function addDays(s, n) {
    var p = parseDate(s); if (!p) return '';
    var a = p.split('-');
    var d = new Date(+a[0], +a[1] - 1, +a[2] + n);
    return fdate(d);
  }
  function hasFilter() {
    return !!(draft && (draft.genres.length || draft.maker || draft.resType || draft.sub || draft.solo || draft.downloaded || draft.from || draft.to));
  }
  function activePresets() {
    var t = today(), y = +t.slice(0, 4);
    return {
      '7': [addDays(t, -6), t],
      '30': [addDays(t, -29), t],
      '90': [addDays(t, -89), t],
      month: [y + '-' + t.slice(5, 7) + '-01', t],
      year: [y + '-01-01', t],
      last: [(y - 1) + '-01-01', (y - 1) + '-12-31']
    };
  }
  function emptyHtml() {
    return '<div class="es compact"><p class="es-title">无匹配结果</p></div>';
  }
  function genreData() {
    var labels = (window.__v2man && window.__v2man.genres) || {};
    var counts = {}, its = items(), i, j;
    if (its.length) {
      for (i = 0; i < its.length; i++) {
        var gs = its[i].genres || [];
        for (j = 0; j < gs.length; j++) counts[gs[j]] = (counts[gs[j]] || 0) + 1;
      }
    } else {
      var gc = (window.__v2man && window.__v2man.genreCounts) || {};
      Object.keys(gc).forEach(function (k) { counts[k] = gc[k]; });
    }
    return { labels: labels, counts: counts };
  }
  function labelOf(labels, code) {
    var a = labels[code];
    if (Array.isArray(a)) return a[0] || a[2] || a[1] || code;
    if (typeof a === 'string') return a;
    return code;
  }
  function makerData() {
    var mc = {}, its = items();
    for (var i = 0; i < its.length; i++) { var m = its[i].maker || ''; if (m) mc[m] = (mc[m] || 0) + 1; }
    return Object.keys(mc).map(function (k) { return [k, mc[k]]; }).sort(function (a, b) { return b[1] - a[1] || a[0].localeCompare(b[0], 'ja'); });
  }
  function typeData() {
    var tc = { ed2k: 0, magnet: 0 }, sub = 0, solo = 0, down = 0, its = items(), dl = dlSet();
    for (var i = 0; i < its.length; i++) {
      var it = its[i], lt = it.linkType || (String(it.link || '').indexOf('ed2k:') === 0 ? 'ed2k' : String(it.link || '').indexOf('magnet:') === 0 ? 'magnet' : '');
      if (tc[lt] != null) tc[lt]++;
      if (it.subtitle) sub++;
      if ((it.actors || []).length === 1) solo++;
      if (dl.has(it.code)) down++;
    }
    return { ed2k: tc.ed2k, magnet: tc.magnet, sub: sub, solo: solo, downloaded: down };
  }
  function countMatches() {
    var its = items();
    if (!its.length) {
      var mm = window.__v2man || {};
      return mm.total || document.querySelectorAll('.v2card').length;
    }
    var st = window.__v2state || {};
    var qq = String(st.q || '').trim().toLowerCase();
    var terms = qq ? qq.split(/\s+/) : [];
    var P = {}; try { P = window.v2readPrefs ? window.v2readPrefs() : {}; } catch (e) {}
    var favs = new Set(), dismissed = new Set();
    try { var a = window.v2readFavs ? window.v2readFavs() : JSON.parse(localStorage.getItem('ltx.want') || '[]'); if (Array.isArray(a)) favs = new Set(a); } catch (e) {}
    try { var c = window.v2readDismissed ? window.v2readDismissed() : JSON.parse(localStorage.getItem('ltx.dismiss') || '[]'); if (Array.isArray(c)) dismissed = new Set(c); } catch (e) {}
    var dl = dlSet();
    var hd = P.hideDownloaded ? dl : new Set();
    var since = 0;
    if (st.period && st.period !== 'all' && (window.__v2sort || 'score') !== 'hot') since = Date.now() - (st.period === 'day' ? 86400000 : st.period === 'week' ? 604800000 : 2592000000);
    var f = draft || flt();
    var fg = f.genres || [];
    var n = 0;
    for (var i = 0; i < its.length; i++) {
      var it = its[i];
      if (terms.length) {
        var s0 = [it.code, it.title, it.title_zh, (it.actors || []).join('、'), it.maker, (it.genres || []).join(' ')].join(' ').toLowerCase();
        var hit = true;
        for (var ti = 0; ti < terms.length; ti++) { if (terms[ti] && s0.indexOf(terms[ti]) < 0) { hit = false; break; } }
        if (!hit) continue;
      }
      if (st.status === 'ok' && it.pending) continue;
      if (st.status === 'pending' && !it.pending) continue;
      if (st.actor && (it.actors || []).join('、').indexOf(st.actor) < 0) continue;
      if (since && (+it.added_at || 0) < since) continue;
      if (st.view === 'fav' && !favs.has(it.code)) continue;
      if (dismissed.has(it.code)) continue;
      if (st.view !== 'fav' && P.hideFavorites && favs.has(it.code)) continue;
      if (st.view !== 'fav' && P.hideDownloaded && hd.has(it.code)) continue;
      if (st.subOnly && !it.subtitle) continue;
      if (fg.length) {
        var gt = it.genres || [], gok = true;
        for (var gi = 0; gi < fg.length; gi++) { if (gt.indexOf(fg[gi]) < 0) { gok = false; break; } }
        if (!gok) continue;
      }
      if (f.maker && (it.maker || '') !== f.maker) continue;
      var lt2 = it.linkType || (String(it.link || '').indexOf('ed2k:') === 0 ? 'ed2k' : String(it.link || '').indexOf('magnet:') === 0 ? 'magnet' : '');
      if (f.resType && lt2 !== f.resType) continue;
      if (f.sub && !it.subtitle) continue;
      if (f.solo && (it.actors || []).length !== 1) continue;
      if (f.downloaded && !dl.has(it.code)) continue;
      if (f.from || f.to) {
        var dt = String(it.date || '');
        if (!dt || (f.from && dt < f.from) || (f.to && dt > f.to)) continue;
      }
      n++;
    }
    return n;
  }

  function genresBody() {
    var G = genreData(), labels = G.labels, counts = G.counts, ql = q.trim().toLowerCase(), by = {};
    Object.keys(counts).forEach(function (code) {
      if (!counts[code]) return;
      var m = /^(c[1-7])=/.exec(code); if (!m) return;
      var arr = Array.isArray(labels[code]) ? labels[code] : [];
      var text = [code, labelOf(labels, code), arr.join(' ')].join(' ').toLowerCase();
      if (ql && text.indexOf(ql) < 0) return;
      (by[m[1]] = by[m[1]] || []).push({ code: code, label: labelOf(labels, code), count: counts[code] });
    });
    var h = '', any = false;
    for (var ci = 0; ci < CATS.length; ci++) {
      var key = CATS[ci][0], list = by[key];
      if (!list || !list.length) continue;
      any = true;
      list.sort(function (a, b) { return b.count - a.count || a.label.localeCompare(b.label, 'ja'); });
      var selected = 0, i;
      for (i = 0; i < list.length; i++) if (draft.genres.indexOf(list[i].code) >= 0) selected++;
      var open = ql ? true : !collapsed[key];
      h += '<section class="genre-group"><button class="group-head' + (ql ? ' static' : '') + '" type="button" data-group="' + key + '" aria-expanded="' + (open ? 'true' : 'false') + '">';
      h += '<span class="group-title">' + esc(CATS[ci][1]) + '</span>';
      if (selected) h += '<b class="group-sel">已选 ' + selected + '</b>';
      h += '<i class="group-total">' + list.length + '</i>';
      if (!ql) h += icon('chevronDown', 14) .replace('class="icon"', 'class="icon group-caret' + (open ? ' open' : '') + '"');
      h += '</button>';
      h += '<div class="genres"' + (open ? '' : ' style="display:none"') + '>';
      for (i = 0; i < list.length; i++) {
        var it = list[i], on = draft.genres.indexOf(it.code) >= 0;
        h += '<button class="g' + (on ? ' on' : '') + '" type="button" data-g="' + esc(it.code) + '" aria-pressed="' + (on ? 'true' : 'false') + '">';
        if (on) h += icon('check', 12);
        h += '<span>' + esc(it.label) + '</span><i>' + it.count + '</i></button>';
      }
      h += '</div></section>';
    }
    return any ? '<div class="genre-groups">' + h + '</div>' : emptyHtml();
  }
  function makersBody() {
    var list = makerData(), ql = q.trim().toLowerCase();
    if (ql) list = list.filter(function (x) { return x[0].toLowerCase().indexOf(ql) >= 0; });
    if (!list.length && ql) return emptyHtml();
    var h = '<div class="picks makers">';
    if (!ql) h += '<button class="d all-makers' + (draft.maker ? '' : ' on') + '" type="button" data-maker="" aria-pressed="' + (draft.maker ? 'false' : 'true') + '"><span>不限片商</span></button>';
    for (var i = 0; i < list.length; i++) {
      var name = list[i][0], on = draft.maker === name;
      h += '<button class="d' + (on ? ' on' : '') + '" type="button" data-maker="' + esc(name) + '" aria-pressed="' + (on ? 'true' : 'false') + '" title="' + esc(name) + '"><span lang="ja" title="' + esc(name) + '">' + esc(name) + '</span><i>' + list[i][1] + '</i></button>';
    }
    return h + '</div>';
  }
  function typesBody() {
    var T = typeData();
    var defs = [
      ['ed2k', 'ed2k', T.ed2k, ''],
      ['magnet', '磁力', T.magnet, ''],
      ['sub', '字幕', T.sub, '有中文字幕'],
      ['solo', '单体作品', T.solo, '仅看单个女优参演的作品'],
      ['downloaded', '已下载', T.downloaded, '仅看已下载的作品']
    ];
    var h = '<div class="picks">';
    for (var i = 0; i < defs.length; i++) {
      var k = defs[i][0], on = (k === 'ed2k' || k === 'magnet') ? draft.resType === k : !!draft[k];
      h += '<button class="d' + (on ? ' on' : '') + '" type="button" data-res="' + k + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + (defs[i][3] ? ' title="' + esc(defs[i][3]) + '"' : '') + '><span>' + esc(defs[i][1]) + '</span><i>' + defs[i][2] + '</i></button>';
    }
    return h + '</div>';
  }
  function dayRange(d, from, to) {
    var c = { single: false, start: false, end: false, inPair: false, inRange: false };
    if (from && to) {
      if (!(d >= from && d <= to)) return c;
      if (from === to) { if (d === from) { c.single = true; c.start = true; c.end = true; } return c; }
      if (d === from) { c.start = true; c.inPair = true; c.inRange = true; }
      else if (d === to) { c.end = true; c.inPair = true; c.inRange = true; }
      else c.inRange = true;
    } else if (from && d === from) { c.start = true; }
    else if (to && d === to) { c.end = true; }
    return c;
  }
  function dateBody() {
    var t = today(), pres = activePresets(), pr = [['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天'], ['month', '本月'], ['year', '今年'], ['last', '去年']];
    var f = draft.from || '', to = draft.to || '', h = '<div class="date-panel">';
    h += '<div class="presets">';
    for (var p = 0; p < pr.length; p++) {
      var r = pres[pr[p][0]], on = f === r[0] && to === r[1];
      h += '<button class="preset' + (on ? ' on' : '') + '" type="button" data-preset="' + pr[p][0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + pr[p][1] + '</button>';
    }
    h += '</div>';
    h += '<div class="range-bar">';
    h += '<label class="bound"><span class="bound-label">开始日期</span><input type="text" inputmode="numeric" maxlength="10" placeholder="YYYY-MM-DD" value="' + esc(f) + '" data-bound="from" aria-label="开始日期"></label>';
    h += '<span class="range-sep">~</span>';
    h += '<label class="bound"><span class="bound-label">结束日期</span><input type="text" inputmode="numeric" maxlength="10" placeholder="YYYY-MM-DD" value="' + esc(to) + '" data-bound="to" aria-label="结束日期"></label>';
    if (f || to) h += '<button class="clear-range" type="button" data-act="clear-range" title="清除日期" aria-label="清除日期">' + icon('close', 14) + '</button>';
    h += '</div>';
    h += '<div class="calendar"><div class="cal-head">';
    h += '<button class="nav-btn" type="button" data-nav="prev" aria-label="上个月" title="上个月">' + icon('chevronLeft', 16) + '</button>';
    h += '<div class="head-center"><button class="mode-btn" type="button" aria-label="' + calY + '年' + (calM + 1) + '月">' + calY + '年' + (calM + 1) + '月' + icon('chevronDown', 14) + '</button></div>';
    h += '<button class="nav-btn" type="button" data-nav="next" aria-label="下个月" title="下个月">' + icon('chevronRight', 16) + '</button></div>';
    var first = new Date(calY, calM, 1), offset = (first.getDay() + 6) % 7;
    var wd = ['一', '二', '三', '四', '五', '六', '日'];
    h += '<div class="weekdays">'; for (var w = 0; w < 7; w++) h += '<span>' + wd[w] + '</span>'; h += '</div><div class="day-grid">';
    for (var i = 0; i < 42; i++) {
      var d = new Date(calY, calM, 1 - offset + i), ds = fdate(d), rp = dayRange(ds, f, to), cls = 'day';
      if (d.getMonth() !== calM) cls += ' outside';
      if (ds === t) cls += ' today';
      if (rp.inRange) cls += ' in-range';
      if (rp.start) cls += ' start';
      if (rp.end) cls += ' end';
      if (rp.single) cls += ' single';
      if (rp.inPair) cls += ' in-pair';
      h += '<button class="' + cls + '" type="button" data-date="' + ds + '" aria-label="' + ds + '"><span>' + d.getDate() + '</span></button>';
    }
    h += '</div></div>';
    h += '<p class="date-hint">点选一天可作为起始日，再点另一天形成范围；双击同一天筛选单日</p>';
    return h + '</div>';
  }
  function bodyHtml() {
    if (tab === 'genres') return genresBody();
    if (tab === 'makers') return makersBody();
    if (tab === 'types') return typesBody();
    return dateBody();
  }
  function shellHtml() {
    var showSearch = tab === 'genres' || tab === 'makers';
    var placeholder = tab === 'makers' ? '搜片商' : '搜分类';
    var h = '<div class="inner"><div class="top"><h2 id="filter-title">筛选</h2><button class="close" type="button" aria-label="关闭" title="关闭">' + icon('close', 18) + '</button></div><div class="tabs" role="tablist">';
    for (var i = 0; i < TABS.length; i++) {
      var on = tab === TABS[i][0];
      h += '<button type="button" role="tab" data-tab="' + TABS[i][0] + '" aria-selected="' + (on ? 'true' : 'false') + '"' + (on ? ' class="on"' : '') + '>' + icon(TABS[i][2], 15) + '<span>' + TABS[i][1] + '</span></button>';
    }
    h += '</div>';
    if (showSearch) h += '<div class="search">' + icon('search', 16) + '<input type="search" data-filter-search value="' + esc(q) + '" placeholder="' + placeholder + '" aria-label="' + placeholder + '" autocomplete="off"></div>';
    h += '<div class="body" role="tabpanel">' + bodyHtml() + '</div>';
    h += '<div class="foot"><button class="btn" type="button" data-act="clear"' + (hasFilter() ? '' : ' disabled') + '>清除筛选</button><button class="btn primary" type="button" data-act="apply">显示 ' + countMatches() + ' 部</button></div></div>';
    return h;
  }
  function decorate(root) {
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) all[i].setAttribute('data-v-3d1ee247', '');
    var dp = root.querySelector('.date-panel');
    if (dp) {
      dp.setAttribute('data-v-288f0c1b', '');
      var dpa = dp.querySelectorAll('*'); for (var j = 0; j < dpa.length; j++) dpa[j].setAttribute('data-v-288f0c1b', '');
    }
    var es = root.querySelector('.es');
    if (es) {
      es.setAttribute('data-v-dc425762', '');
      var esa = es.querySelectorAll('*'); for (var k = 0; k < esa.length; k++) esa[k].setAttribute('data-v-dc425762', '');
    }
  }
  function render(preserve, focusSearch, caret) {
    var body = dlg.querySelector('.body'), st = body ? body.scrollTop : 0;
    dlg.innerHTML = shellHtml();
    decorate(dlg);
    if (preserve) { var b = dlg.querySelector('.body'); if (b) b.scrollTop = st; }
    if (focusSearch) {
      var inp = dlg.querySelector('[data-filter-search]');
      if (inp) { inp.focus(); if (caret != null) { try { inp.setSelectionRange(caret, caret); } catch (e) {} } }
    }
  }
  function openFilter(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (ev && ev.stopPropagation) ev.stopPropagation();
    var f = flt();
    draft = { genres: (f.genres || []).slice(), maker: f.maker || '', resType: f.resType || '', sub: !!f.sub, solo: !!f.solo, downloaded: !!f.downloaded, from: f.from || '', to: f.to || '' };
    tab = 'genres'; q = ''; collapsed = {};
    var now = new Date(); calY = now.getFullYear(); calM = now.getMonth();
    if (draft.from) { calY = +draft.from.slice(0, 4); calM = +draft.from.slice(5, 7) - 1; }
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.className = 'dialog v2filter-dialog';
      dlg.setAttribute('aria-labelledby', 'filter-title');
      dlg.setAttribute('data-v-8a2a0759', '');
      dlg.setAttribute('data-v-3d1ee247', '');
      bind();
      document.body.appendChild(dlg);
    }
    render(false);
    try { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); } catch (e) { dlg.setAttribute('open', ''); }
    setTimeout(function () {
      var inp = dlg.querySelector('[data-filter-search]');
      if (inp) inp.focus(); else { var b = dlg.querySelector('.tabs button'); if (b) b.focus(); }
    }, 40);
  }
  function closeFilter() {
    if (!dlg) return;
    try { if (dlg.open) dlg.close(); else dlg.removeAttribute('open'); } catch (e) { dlg.removeAttribute('open'); }
  }
  function applyDraft() {
    var f = flt();
    f.genres = draft.genres.slice(); f.maker = draft.maker; f.resType = draft.resType;
    f.sub = !!draft.sub; f.solo = !!draft.solo; f.downloaded = !!draft.downloaded;
    f.from = draft.from || ''; f.to = draft.to || '';
    if (window.__v2state) { window.__v2state.subOnly = !!f.sub; window.__v2state.page = 1; window.__v2state.limit = 60; }
    closeFilter();
    if (window.__v2apply) window.__v2apply();
  }
  function resetDraft() {
    draft.genres = []; draft.maker = ''; draft.resType = ''; draft.sub = false; draft.solo = false; draft.downloaded = false; draft.from = ''; draft.to = '';
    q = ''; collapsed = {};
    var now = new Date(); calY = now.getFullYear(); calM = now.getMonth();
  }
  function bind() {
    dlg.addEventListener('click', function (e) {
      var t = e.target;
      var tb = t.closest && t.closest('[data-tab]');
      if (tb) { tab = tb.getAttribute('data-tab'); q = ''; render(false); var inp = dlg.querySelector('[data-filter-search]'); if (inp) inp.focus(); return; }
      if (t.closest && t.closest('.close')) { closeFilter(); return; }
      if (t === dlg) { closeFilter(); return; }
      var gh = t.closest && t.closest('.group-head');
      if (gh && !gh.classList.contains('static')) { var gk = gh.getAttribute('data-group'); collapsed[gk] = !collapsed[gk]; render(true); return; }
      var g = t.closest && t.closest('.g');
      if (g) { var gc = g.getAttribute('data-g'), ix = draft.genres.indexOf(gc); if (ix >= 0) draft.genres.splice(ix, 1); else draft.genres.push(gc); render(true); return; }
      var mk = t.closest && t.closest('[data-maker]');
      if (mk) { var mv = mk.getAttribute('data-maker'); draft.maker = (mv && draft.maker === mv) ? '' : mv; render(true); return; }
      var rs = t.closest && t.closest('[data-res]');
      if (rs) {
        var rk = rs.getAttribute('data-res');
        if (rk === 'ed2k' || rk === 'magnet') draft.resType = draft.resType === rk ? '' : rk;
        else draft[rk] = !draft[rk];
        render(true); return;
      }
      var pre = t.closest && t.closest('[data-preset]');
      if (pre) { var pr = activePresets()[pre.getAttribute('data-preset')]; draft.from = pr[0]; draft.to = pr[1]; calY = +pr[0].slice(0, 4); calM = +pr[0].slice(5, 7) - 1; render(true); return; }
      var nav = t.closest && t.closest('[data-nav]');
      if (nav) { var dir = nav.getAttribute('data-nav') === 'prev' ? -1 : 1; calM += dir; if (calM < 0) { calM = 11; calY--; } if (calM > 11) { calM = 0; calY++; } render(true); return; }
      var day = t.closest && t.closest('.day');
      if (day) {
        var ds = day.getAttribute('data-date'), from = draft.from, to = draft.to;
        if (!from || (from && to)) { draft.from = ds; draft.to = ''; }
        else if (ds === from) { draft.to = ds; }
        else if (ds < from) { draft.to = from; draft.from = ds; }
        else { draft.to = ds; }
        render(true); return;
      }
      var act = t.closest && t.closest('[data-act]');
      if (act) {
        var a = act.getAttribute('data-act');
        if (a === 'apply') applyDraft();
        else if (a === 'clear') { resetDraft(); render(false); }
        else if (a === 'clear-range') { draft.from = ''; draft.to = ''; render(true); }
        return;
      }
    });
    dlg.addEventListener('input', function (e) {
      if (e.target && e.target.matches && e.target.matches('[data-filter-search]')) {
        q = e.target.value; var pos = e.target.selectionStart; render(true, true, pos == null ? q.length : pos);
      }
    });
    dlg.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('[data-bound]')) {
        var which = t.getAttribute('data-bound'), v = t.value.trim();
        if (!v) draft[which] = '';
        else { var pv = parseDate(v); if (pv) draft[which] = pv; }
        if (draft.from && draft.to && draft.from > draft.to) { var tmp = draft.from; draft.from = draft.to; draft.to = tmp; }
        if (draft.from) { calY = +draft.from.slice(0, 4); calM = +draft.from.slice(5, 7) - 1; }
        render(true);
      }
    });
    dlg.addEventListener('dblclick', function (e) {
      var day = e.target.closest && e.target.closest('.day');
      if (day) { var ds = day.getAttribute('data-date'); draft.from = ds; draft.to = ds; render(true); }
    });
  }
  window.v2openFilter = openFilter;
  window.v2filterHas = hasFilter;
})();
