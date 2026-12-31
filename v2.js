/* v2 preview: lazily load the full catalog from the shared chunk store. */
(function () {
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function sizeStr(b) {
    b = Number(b) || 0;
    if (b <= 0) return '';
    if (b >= 1073741824) return (b / 1073741824).toFixed(1) + 'G';
    if (b >= 1048576) return (b / 1048576).toFixed(0) + 'M';
    return (b / 1024).toFixed(0) + 'K';
  }
  function iconSvg(name, size, fill) {
    return '<svg data-v-225cf96a="" data-v-3de91808="" class="icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="' + (fill ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use data-v-225cf96a="" href="#i-' + name + '"></use></svg>';
  }
  function clockSvg() {
    return '<svg data-v-225cf96a="" data-v-a23912e4="" class="icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use data-v-225cf96a="" href="#i-clock"></use></svg>';
  }
  function fmtVotes(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  }
  function itemHasLink(it) {
    return !!(it && (it.hasLink || it.linkId || (Array.isArray(it.resources) && it.resources.length) || String(it.link || '').trim()));
  }
  window.v2hasLink = itemHasLink;
  function cardHtml(it) {
    var cover = it.cover || '';
    var title = it.title_zh || it.title || it.code || '';
    var actors = (it.actors || []).map(String).filter(Boolean);
    var actorsTxt = actors.join('、');
    var codeRaw = String(it.code || '');
    var code = esc(codeRaw);
    var dash = codeRaw.lastIndexOf('-');
    var prefix = dash > 0 ? codeRaw.slice(0, dash) : codeRaw;
    var num = dash > 0 ? codeRaw.slice(dash + 1) : '';
    var detailHref = '/movie/' + encodeURIComponent(codeRaw);
    var score = typeof it.score === 'number' ? it.score.toFixed(2) : esc(it.score || '');
    var votes = Number(it.votes) || 0;
    var raw = it.rawScore;
    var rawTxt = (typeof raw === 'number') ? raw.toFixed(2) : (raw != null ? String(raw) : score);
    var commentsN = Array.isArray(it.comments) ? it.comments.length : (Number(it.comments) || 0);
    var lists = it.lists || 0;
    var listsN = Array.isArray(lists) ? lists.length : (Number(lists) || 0);
    var scoreTip = '综合分结合人数、入库时间、状态、评论热度与片单收录（待确认降权）。javdb 原始 ' + rawTxt + ' 分（' + votes + ' 人）';
    if (commentsN) scoreTip += '；' + commentsN + ' 人评论';
    if (listsN) scoreTip += '；' + listsN + ' 人加入片单';
    var scoreHtml = '<span data-v-3de91808="" class="score" title="' + esc(scoreTip) + '">' + iconSvg('star', 11, true) + '<span data-v-3de91808="" class="sr-only">评分</span>' + esc(score) + '<small data-v-3de91808="">' + esc(fmtVotes(votes)) + (votes ? '<span data-v-3de91808="" class="sr-only"> (' + votes + ' 人评价)</span>' : '') + '</small></span>';
    var tags = '';
    var actFavs = {}, actBlocks = {};
    try { (window.v2readActorFavs ? window.v2readActorFavs() : []).forEach(function (n) { actFavs[n] = 1; }); } catch (e) {}
    try { (window.v2readBlockedActors ? window.v2readBlockedActors() : []).forEach(function (n) { actBlocks[n] = 1; }); } catch (e) {}
    for (var ai = 0; ai < actors.length; ai++) {
      var a = esc(actors[ai]);
      var rawAct = actors[ai];
      var normAct = window.v2normActorName ? window.v2normActorName(rawAct) : rawAct;
      var isFav = !!actFavs[normAct], isBlk = !!actBlocks[normAct];
      var tagCls = 'tag' + (isFav ? ' fav' : '') + (isBlk ? ' blocked' : '');
      var blkLab = (isBlk ? '取消屏蔽 ' : '屏蔽 ') + a;
      var favLab = (isFav ? '取消收藏 ' : '收藏 ') + a;
      tags += '<span data-v-3de91808="" class="' + tagCls + '" data-tag="' + a + '"><button data-v-3de91808="" class="tag-name" lang="ja" type="button" title="' + a + '" data-actor="' + a + '" onclick="filterActor(this);return false">' + a + '</button><button data-v-3de91808="" class="tag-block" type="button" aria-pressed="' + (isBlk ? 'true' : 'false') + '" title="' + blkLab + '" aria-label="' + blkLab + '" onclick="v2tagBlock(event,this)">' + iconSvg('ban', 12) + '</button><button data-v-3de91808="" class="tag-fav" type="button" aria-pressed="' + (isFav ? 'true' : 'false') + '" title="' + favLab + '" aria-label="' + favLab + '" onclick="v2tagFav(event,this)">' + iconSvg('star', 12) + '</button></span>';
    }
    var cmt = commentsN ? '<button data-v-3de91808="" class="cmt" type="button" title="' + commentsN + ' 条评论" aria-label="' + commentsN + ' 条评论" onclick="location.href=\'' + detailHref + '\'">' + iconSvg('message', 12) + '<span data-v-3de91808="">' + commentsN + '</span></button>' : '';
    var added = Number(it.added_at) || 0;
    var addedIso = added ? new Date(added).toISOString() : '';
    var timeHtml = added ? '<time data-v-a23912e4="" data-v-3de91808="" class="compact added" data-ts="' + added + '" datetime="' + esc(addedIso) + '" data-tip="入库时间">' + clockSvg() + '<span data-v-a23912e4="" class="v2added" data-ts="' + added + '" aria-hidden="true"></span><span data-v-a23912e4="" class="sr-only v2added-sr"></span></time>' : '';
    var detailLink = it.url ? '<a data-v-3de91808="" class="detail" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" title="打开 javdb 详情" aria-label="在 javdb 打开 ' + code + '">' + iconSvg('external', 13) + '</a>' : '';
    var subtitle = it.subtitle ? '<a data-v-3de91808="" class="subtitle" href="' + esc(it.subtitle) + '" target="_blank" rel="noopener noreferrer" download="" title="下载中文字幕（subtitlecat，多为机翻）" aria-label="下载 ' + code + ' 中文字幕" onclick="event.stopPropagation()">字</a>' : '';
    var metaTitle = [it.date || '', it.maker || ''].filter(Boolean).join(' · ');
    var metaHtml = '<span data-v-3de91808="" class="meta-wrap"><span data-v-3de91808="" class="meta" title="' + esc(metaTitle) + '">';
    if (it.date) metaHtml += '<span data-v-3de91808="" class="date">' + esc(it.date) + '</span>';
    if (it.date && it.maker) metaHtml += '<span data-v-3de91808="" class="sep" aria-hidden="true">·</span>';
    if (it.maker) metaHtml += '<button data-v-3de91808="" class="maker" lang="ja" type="button" title="筛选片商：' + esc(it.maker) + '" aria-label="筛选片商：' + esc(it.maker) + '" onclick="v2makerFilter(event,this)">' + esc(it.maker) + '</button>';
    metaHtml += '</span></span>';
    var subRow = '<div data-v-3de91808="" class="sub">' + metaHtml + subtitle + '</div>';
    var tools = '<div data-v-3de91808="" class="tools">' +
      '<button data-v-3de91808="" class="tool want" type="button" aria-pressed="false" title="加入收藏" aria-label="加入收藏: ' + code + '" onclick="v2fav(event,this)">' + iconSvg('heart', 15) + '</button>' +
      '<button data-v-3de91808="" class="tool eye" type="button" title="查看截图" aria-label="查看 ' + code + ' 截图" onclick="v2openShots(event,this)">' + iconSvg('eye', 15) + '</button>' +
      '<button data-v-3de91808="" class="tool list-pick" type="button" aria-haspopup="dialog" title="添加到片单" aria-label="添加到片单: ' + code + '" onclick="v2cardListPick(event,this)">' + iconSvg('listPlus', 15) + '</button>' +
      '<button data-v-3de91808="" class="tool similar-btn" type="button" aria-haspopup="dialog" title="相似影片" aria-label="查看 ' + code + ' 的相似影片" onclick="v2cardSimilar(event,this)">' + iconSvg('compass', 15) + '</button>' +
      '<button data-v-3de91808="" class="tool dismiss-btn" type="button" title="不感兴趣" aria-label="对 ' + code + ' 不感兴趣" onclick="v2cardDismiss(event,this)">' + iconSvg('ban', 15) + '</button>' +
      '</div>';
    var link = it.link || '';
    var hasLink = itemHasLink(it);
    var lt = it.linkType || (link.indexOf('ed2k:') === 0 ? 'ed2k' : link.indexOf('magnet:') === 0 ? 'magnet' : '');
    var sz = sizeStr(it.size);
    var search = [it.code, it.title, it.title_zh, actorsTxt, it.maker, (it.genres || []).join(' ')].join(' ').toLowerCase();
    var act;
    if (hasLink) {
      var label = '复制 ' + lt + (sz ? ' · ' + sz : '');
      act = '<button class="v2btn cbtn" type="button" onclick="copyLink(this,event)">✎ ' + esc(label) + '</button>' +
        '<button class="v2btn abtn" type="button" onclick="addDl(this,event)">＋ 添加到下载</button>';
    } else {
      act = '<span class="ssr-act-ph">暂无链接</span>';
    }
    return '<article data-v-3de91808="" data-v-8a2a0759="" class="card clickable ssr-card v2card" data-code="' + code + '" data-pending="' + (it.pending ? 1 : 0) +
      '" data-added="' + added + '" data-search="' + esc(search) + '" data-haslink="' + (hasLink ? 1 : 0) +
      '" data-lt="' + esc(lt) + '" data-title="' + esc(title) + '" data-orig="' + esc(it.title || '') + '" data-zh="' + esc(it.title_zh || title) + '" data-actors="' + esc(actorsTxt) + '" data-cover="' + esc(cover) + '" data-shot="' + esc(it.shot || '') +
      '" data-score="' + (Number(it.score) || 0) + '" data-votes="' + (Number(it.votes) || 0) + '" data-date="' + esc(it.date || '') +
      '" data-size="' + (Number(it.size) || 0) + '" data-comments="' + commentsN + '" data-sub="' + (it.subtitle ? 1 : 0) + '">' +
      '<div data-v-3de91808="" class="cover"><div data-v-3de91808="" class="ph" aria-hidden="true"><span data-v-3de91808="">' + esc(prefix) + '</span><b data-v-3de91808="">' + esc(num) + '</b></div>' +
      '<a data-v-3de91808="" class="cover-btn v2cover" href="' + detailHref + '" aria-label="查看 ' + code + ' 详情"><img data-v-3de91808="" loading="lazy" decoding="async" src="' + esc(cover) + '" alt="' + esc(code) + '" referrerpolicy="no-referrer" class="in"></a>' +
      '<button data-v-3de91808="" class="code" type="button" title="复制番号" aria-label="复制番号 ' + code + '" onclick="v2copyCode(this,event)"><span data-v-3de91808="">' + code + '</span>' + iconSvg('copy', 11) + '</button>' +
      tools + scoreHtml + '</div>' +
      '<button class="v2selbox" type="button" aria-label="选择 ' + code + '" onclick="v2selToggle(event,this.closest(\'.v2card\'))"></button>' +
      '<div data-v-3de91808="" class="body"><h3 data-v-3de91808="" class="title" lang="ja" title="' + esc(title) + '"><a data-v-3de91808="" class="title-btn v2titlelink" href="' + detailHref + '" aria-label="查看 ' + code + ' 详情">' + esc(title) + '</a></h3>' +
      '<div data-v-3de91808="" class="who"><div data-v-3de91808="" class="tags">' + tags + '</div>' + cmt + timeHtml + detailLink + '</div>' + subRow +
      '<div class="ssr-acts">' + act + '</div></div></article>';
  }
  window.v2cardHtml = cardHtml;
  (async function () {
    try {
      if (location.protocol === 'file:') return;
      if (/^\/movie\//i.test(location.pathname)) {
        // Detail route renders from code-index + one chunk; let it render first,
        // then load the full catalog for similar recommendations.
        var waitedMs = 0;
        while (!window.__v2detailItem && waitedMs < 5000) {
          await new Promise(function (r) { setTimeout(r, 100); });
          waitedMs += 100;
        }
      }
      var r = await fetch('/data/movies-manifest.json?v=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error('manifest ' + r.status);
      var man = await r.json();
      var arr = [];
      var chunkLists = await Promise.all(man.chunks.map(function (ch, ci) {
        var cu = ch.u || '';
        if (!/^https?:\/\//i.test(cu)) cu = '/' + String(cu).replace(/^\.?\//, '');
        return fetch(cu + (cu.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(man.updated_at || Date.now()), { cache: 'no-store' }).then(function (cr) {
          if (!cr.ok) throw new Error('chunk ' + ci + ' ' + cr.status);
          return cr.json();
        }).then(function (cj) { return (cj && cj.items) ? cj.items : []; });
      }));
      for (var ci = 0; ci < chunkLists.length; ci++) arr = arr.concat(chunkLists[ci]);
      try {
        var trm = JSON.parse(localStorage.getItem('v2.trans') || '{}');
        for (var tmi = 0; tmi < arr.length; tmi++) {
          var tmv = trm[arr[tmi].code];
          if (tmv) arr[tmi].title_zh = tmv;
        }
      } catch (e) {}
      window.__v2items = arr; window.__v2man = man; window.__v2ready = true;
      var grid = document.getElementById('grid');
      if (!grid) return;
      var shown = document.getElementById('shown');
      if (shown) shown.textContent = arr.length;
      if (window.__v2state) window.__v2state.total = arr.length;
      try {
        var okCnt = 0; var actorCnt = {};
        for (var ci2 = 0; ci2 < arr.length; ci2++) {
          var it2 = arr[ci2]; if (!it2.pending) okCnt++;
          var acs = it2.actors || [];
          for (var ai2 = 0; ai2 < acs.length; ai2++) actorCnt[acs[ai2]] = (actorCnt[acs[ai2]] || 0) + 1;
        }
        var segs = document.querySelectorAll('.ssr-seg');
        if (segs[0]) segs[0].textContent = '全部 ' + arr.length;
        if (segs[1]) segs[1].textContent = '已确认 ' + okCnt;
        if (segs[2]) segs[2].textContent = '待确认 ' + (arr.length - okCnt);
        var allCnt = document.querySelector('.ssr-actor-row.sep .ssr-actor-cnt');
        if (allCnt) allCnt.textContent = arr.length;
        document.querySelectorAll('.ssr-actor-row[data-actor]').forEach(function (row) {
          var cc = row.querySelector('.ssr-actor-cnt');
          if (cc) cc.textContent = actorCnt[row.dataset.actor] || 0;
        });
      } catch (e) {}
      if (window.__v2apply) window.__v2apply();
      else { grid.innerHTML = arr.map(cardHtml).join(''); if (window.v2syncFav) window.v2syncFav(); if (window.v2syncWant) window.v2syncWant(); if (window.v2applyPrefs) window.v2applyPrefs(); }
    } catch (e) {
      var note = document.querySelector('.v2note');
      if (!note) {
        note = document.createElement('div');
        note.className = 'v2note';
        var g0 = document.getElementById('grid');
        if (g0 && g0.parentNode) g0.parentNode.appendChild(note);
      }
      if (note) note.textContent = '加载全部数据失败：' + e.message + '（刷新重试）';
    }
  })();
  function readFavList() {
    if (window.v2readFavs) return window.v2readFavs();
    try { var a = JSON.parse(localStorage.getItem('ltx.want') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeFavList(a) {
    if (window.v2writeFavs) window.v2writeFavs(a);
    else { try { localStorage.setItem('ltx.want', JSON.stringify(a)); } catch (e) {} }
  }
  function syncWantBadge(f) {
    var w = document.querySelector('.header .want');
    if (!w) return;
    var b = w.querySelector('b');
    if (f.size) {
      if (!b) { b = document.createElement('b'); w.appendChild(b); }
      b.textContent = f.size > 99 ? '99+' : String(f.size);
    } else if (b) { b.remove(); }
  }
  window.v2syncFav = function () {
    var f = new Set(readFavList());
    document.querySelectorAll('.v2card').forEach(function (c) {
      var b = c.querySelector('.tool.want');
      if (!b) return;
      var on = f.has(c.dataset.code);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? '取消收藏' : '加入收藏';
      b.setAttribute('aria-label', (on ? '取消收藏: ' : '加入收藏: ') + c.dataset.code);
    });
    syncWantBadge(f);
  };
  window.v2fav = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn.closest('.v2card');
    if (!card) return;
    var f = new Set(readFavList());
    if (f.has(card.dataset.code)) f.delete(card.dataset.code); else f.add(card.dataset.code);
    writeFavList(Array.from(f));
    window.v2syncFav();
    if (window.__v2apply) window.__v2apply();
  };
  window.v2syncWant = function () { if (window.v2syncExpectBadge) window.v2syncExpectBadge(); };
  window.v2want = function (ev, a) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (window.v2openExpect) window.v2openExpect(ev);
  };
})();

/* original card controls: copy code, screenshots, actor tag actions, maker filter */
(function () {
  window.v2copyCode = function (btn, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    var code = card ? (card.dataset.code || '') : '';
    if (!code) return;
    function done() {
      if (!btn) return;
      btn.classList.add('done');
      setTimeout(function () { btn.classList.remove('done'); }, 1200);
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, function () { window.prompt('复制番号：', code); });
      else window.prompt('复制番号：', code);
    } catch (e) { window.prompt('复制番号：', code); }
    if (window.toast) window.toast('已复制番号 ' + code);
  };
  window.v2openShots = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    if (!card) return;
    var shot = card.getAttribute('data-shot') || '';
    if (!shot) {
      location.href = '/movie/' + encodeURIComponent(card.dataset.code || '');
      return;
    }
    var old = document.getElementById('v2shotView'); if (old) old.remove();
    var ov = document.createElement('div');
    ov.id = 'v2shotView';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.9);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:36px 16px;cursor:zoom-out';
    var img = document.createElement('img');
    img.src = shot;
    img.alt = (card.dataset.code || '') + ' 截图';
    img.style.cssText = 'max-width:min(1000px,100%);height:auto;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.6);display:block';
    ov.appendChild(img);
    ov.addEventListener('click', function () { ov.remove(); });
    document.body.appendChild(ov);
  };
  window.v2cardDismiss = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    if (!card) return;
    var code = card.dataset.code || '';
    if (!code) return;
    if (window.v2requestDismiss) { window.v2requestDismiss(code); return; }
    var arr = [];
    try { arr = window.v2readDismissed ? window.v2readDismissed() : JSON.parse(localStorage.getItem('ltx.dismiss') || '[]'); } catch (e) {}
    if (!Array.isArray(arr)) arr = [];
    var i = arr.indexOf(code);
    var on = i < 0;
    if (on) arr.push(code); else arr.splice(i, 1);
    try { if (window.v2writeDismissed) window.v2writeDismissed(arr); else localStorage.setItem('ltx.dismiss', JSON.stringify(arr)); } catch (e) {}
    if (on && card.closest && card.closest('#v2simModal')) card.remove();
    if (window.__v2apply) window.__v2apply();
    if (window.toast) window.toast(on ? ('已标记不感兴趣：' + code) : ('已取消不感兴趣：' + code));
  };
  window.v2cardSimilar = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    var code = card ? (card.dataset.code || '') : '';
    if (!code) return;
    var items = window.__v2items || [];
    var self = null;
    for (var i = 0; i < items.length; i++) { if (items[i].code === code) { self = items[i]; break; } }
    if (!self) { if (window.toast) window.toast('暂无相似推荐'); return; }
    var selfActors = {}, selfGenres = {}, selfMaker = String(self.maker || '');
    (self.actors || []).forEach(function (a) { if (a) selfActors[String(a)] = 1; });
    (self.genres || []).forEach(function (g) { var k = typeof g === 'string' ? g : (g && (g.name || g.id || g.label)) || ''; if (k) selfGenres[String(k)] = 1; });
    var scored = [];
    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      if (!it || it.code === code) continue;
      var sc = 0;
      (it.actors || []).forEach(function (a) { if (a && selfActors[String(a)]) sc += 10; });
      (it.genres || []).forEach(function (g) { var k = typeof g === 'string' ? g : (g && (g.name || g.id || g.label)) || ''; if (k && selfGenres[String(k)]) sc += 1.5; });
      if (selfMaker && String(it.maker || '') === selfMaker) sc += 1.5;
      if (sc > 0) scored.push({ it: it, sc: sc });
    }
    scored.sort(function (a, b) {
      return (b.sc - a.sc) || ((Number(b.it.score) || 0) - (Number(a.it.score) || 0)) || ((Number(b.it.votes) || 0) - (Number(a.it.votes) || 0));
    });
    var list = scored.slice(0, 12).map(function (x) { return x.it; });
    var old = document.getElementById('v2simModal'); if (old) old.remove();
    var ov = document.createElement('div');
    ov.id = 'v2simModal';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99997;background:rgba(0,0,0,.72);display:flex;align-items:flex-start;justify-content:center;padding:40px 20px;overflow:auto';
    var box = document.createElement('div');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '相似影片');
    box.style.cssText = 'width:min(1180px,100%);background:#101116;border:1px solid #2a2c34;border-radius:16px;padding:18px 20px 24px;box-shadow:0 30px 80px rgba(0,0,0,.6)';
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;color:#fff;font-size:16px';
    var title = document.createElement('b'); title.textContent = '相似影片 · ' + code;
    var close = document.createElement('button');
    close.type = 'button'; close.className = 'v2sim-x'; close.setAttribute('aria-label', '关闭');
    close.textContent = '×';
    close.style.cssText = 'width:32px;height:32px;border-radius:50%;border:1px solid #2a2c34;background:#17181d;color:#d5d5dc;font-size:18px;cursor:pointer';
    head.appendChild(title); head.appendChild(close); box.appendChild(head);
    var grid = document.createElement('div');
    grid.className = 'sim-grid';
    grid.setAttribute('data-v-b9c3591b', '');
    grid.innerHTML = list.length && window.v2cardHtml ? list.map(window.v2cardHtml).join('') : '<div class="v2sim-empty">暂无相似推荐</div>';
    box.appendChild(grid); ov.appendChild(box); document.body.appendChild(ov);
    if (window.v2syncFav) window.v2syncFav();
    if (window.v2applyPrefs) window.v2applyPrefs();
    ov.addEventListener('click', function (e) {
      if (e.target === ov || e.target === close || (close.contains && close.contains(e.target))) ov.remove();
    });
  };
  window.v2cardListPick = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    var code = card ? card.dataset.code : '';
    if (code && window.v2openListPick) window.v2openListPick([code], btn);
  };
  window.v2tagFav = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var tag = btn && btn.closest ? btn.closest('.tag') : null; if (!tag) return;
    var raw = tag.getAttribute('data-tag') || '';
    if (raw && window.v2actorFavToggle) { window.v2actorFavToggle(raw); return; }
    var on = tag.classList.toggle('fav');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    var nm = tag.querySelector('.tag-name'); if (window.toast) window.toast((on ? '已收藏女优：' : '已取消收藏女优：') + (nm ? nm.textContent : ''));
  };
  window.v2tagBlock = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var tag = btn && btn.closest ? btn.closest('.tag') : null; if (!tag) return;
    var raw = tag.getAttribute('data-tag') || '';
    if (raw && window.v2requestBlockActor) { window.v2requestBlockActor(raw); return; }
    var on = tag.classList.toggle('blocked');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    var nm = tag.querySelector('.tag-name'); if (window.toast) window.toast((on ? '已标记屏蔽女优：' : '已取消屏蔽女优：') + (nm ? nm.textContent : ''));
  };
  window.v2makerFilter = function (ev, btn) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var m = btn ? String(btn.textContent || '').trim() : '';
    var q = document.getElementById('v2q'); if (q) q.value = m;
    if (window.v2search) window.v2search(m);
    try { window.scrollTo(0, 0); } catch (e) {}
  };
  document.addEventListener('click', function (e) {
    if (document.documentElement.getAttribute('data-v2select') === '1') return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('a,button')) return;
    var card = t.closest('.v2card'); if (!card) return;
    var code = card.dataset.code || ''; if (code) location.href = '/movie/' + encodeURIComponent(code);
  });
})();

/* v2 top chrome: mirror the hydrated original header icon nav; links go to the full app. */
(function () {
  var css = [
    '.v2topnav{display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:nowrap}',
    '.v2tn{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px;border-radius:999px;border:1px solid #262832;background:#14161b;color:#d5d5dc;font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap;box-sizing:border-box}',
    '.v2tn:hover{border-color:#3a3d4a;color:#fff}',
    '.v2tn.on{border-color:#ff5c7a;color:#ff5c7a;background:rgba(255,92,122,.12)}',
    'button.v2tn{font-family:inherit;cursor:pointer}',
    '.v2card{position:relative}',
    '.v2heart{position:absolute;top:8px;right:8px;z-index:3;display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid rgba(255,255,255,.16);border-radius:50%;background:rgba(0,0,0,.58);color:#fff;font-size:16px;line-height:1;cursor:pointer}',
    '.v2heart:hover{border-color:#ff5c7a;color:#ff8da2}',
    '.v2heart.on{color:#ff5c7a;border-color:#ff5c7a}',
    '.v2tn svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}',
    '.v2tn.v2tn-round{width:38px;padding:0;justify-content:center}',
    '.v2tn.v2tn-pink{color:#ff6b86;border-color:#5a2a35}',
    '.v2tn.v2tn-static{cursor:default}',
    '.v2tn b{font-weight:400;opacity:.75;margin-left:-2px}',
    '.v2side-filter{width:100%;height:100%;box-sizing:border-box;border:0;outline:0;background:transparent;color:inherit;font:inherit;padding:0 12px}',
    '.v2side-filter::placeholder{color:#777}',
    '.attr-wrap{position:relative}',
    '.v2sort-native{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px;border:0;background:transparent}',
    '.v2sort-native:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '@media(max-width:1180px){.v2tn span{display:none}.v2tn{padding:0 10px}.v2tn.v2tn-static span{display:none}}'
  ].join('\n');
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
  var head = document.querySelector('.header, .ssr-head');
  if (head && !head.classList.contains('header')) {
    head.querySelectorAll('.ssr-nav-pill').forEach(function (x) { x.remove(); });
    var nav = document.createElement('div');
    nav.className = 'v2topnav';
    var S = function (inner) { return '<svg viewBox="0 0 24 24">' + inner + '</svg>'; };
    var heart = S('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21.2l7.8-7.8 1.1-1.1a5.5 5.5 0 0 0 0-7.7z"/>');
    var bell = S('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>');
    var list = S('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>');
    var plus = S('<path d="M12 5v14M5 12h14"/>');
    var mega = S('<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>');
    var gear = S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>');
    var globe = S('<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>');
    var user = S('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>');
    nav.innerHTML =
      '<button class="v2tn" type="button" data-view="fav" onclick="v2view(this)" title="我的收藏">' + heart + '<span>收藏</span></button>' +
      '<button class="v2tn" type="button" onclick="v2openExpect(event)" title="添加期待上架的番号" aria-haspopup="dialog">' + bell + '<span>期待</span></button>' +
      '<a class="v2tn" href="/playlist" title="片单广场">' + list + '<span>片单</span></a>' +
      '<button class="v2tn" type="button" title="提交资源" onclick="v2openSubmit(event)">' + plus + '<span>提交</span></button>' +
      '<button class="v2tn v2tn-round v2tn-pink" type="button" title="更新日志" onclick="v2openChangelog(event)">' + mega + '</button>' +
      '<button class="v2tn v2tn-round" type="button" title="外观与偏好" onclick="v2openPrefs(event)">' + gear + '</button>' +
      '<span class="v2tn v2tn-static" title="语言">' + globe + '<span>简体中文</span><b>▾</b></span>' +
      '<button class="v2tn v2tn-round" type="button" title="个人中心" onclick="v2openAccount(event)">' + user + '</button>';
    head.appendChild(nav);
  }
  var side = document.querySelector('.ssr-side-input');
  if (side && !side.querySelector('input')) {
    var inp = document.createElement('input');
    inp.type = 'search';
    inp.className = 'v2side-filter';
    inp.placeholder = '搜女优';
    inp.setAttribute('aria-label', '筛选女优');
    inp.addEventListener('input', function () {
      if (window.v2filterActorRows) { window.v2filterActorRows(); return; }
      var q = inp.value.trim().toLowerCase();
      document.querySelectorAll('.ssr-actor-item').forEach(function (a) {
        var n = (a.dataset.actor || a.textContent || '').toLowerCase();
        a.style.display = (!q || n.indexOf(q) >= 0) ? '' : 'none';
      });
    });
    side.appendChild(inp);
    side.removeAttribute('aria-hidden');
  }
  window.v2toggleSide = function () {
    var collapsed = document.documentElement.classList.toggle('side-collapsed');
    document.querySelectorAll('.header .side-toggle, .header .menu-btn').forEach(function (b) {
      b.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      if (b.classList.contains('side-toggle')) {
        b.setAttribute('aria-label', collapsed ? '展开女优栏' : '收起女优栏');
        b.setAttribute('title', collapsed ? '展开女优栏' : '收起女优栏');
      }
    });
  };
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target || {};
    var tag = (t.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return;
    var q = document.getElementById('v2q');
    if (q) { e.preventDefault(); q.focus(); if (q.select) q.select(); }
  });
})();

/* v2 prefs overlay: opens the captured original settings panel in a same-origin iframe */
(function () {
  window.v2openPrefs = function (ev) {
    if (ev) ev.preventDefault();
    var old = document.getElementById('v2prefsFrame');
    if (old) { old.remove(); return; }
    var f = document.createElement('iframe');
    f.id = 'v2prefsFrame';
    f.src = '/v2prefs.html?embed=1&v=9';
    f.title = '外观与偏好';
    f.style.cssText = 'position:fixed;top:84px;right:0;width:320px;height:calc(100vh - 84px);border:0;background:#0f1013;z-index:9000';
    var ov = document.createElement('div');
    ov.id = 'v2prefsWrap';
    ov.style.cssText = 'position:fixed;inset:0;z-index:9000;background:transparent';
    ov.appendChild(f);
    document.body.appendChild(ov);
    var close = function () { ov.remove(); window.removeEventListener('message', window.__v2prefsHandler); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    function updatePrefsDlStatus() {
      try {
        var doc = f.contentDocument;
        if (!doc) return;
        var rows = doc.querySelectorAll('button.row');
        var row = null;
        for (var i = 0; i < rows.length; i++) {
          if ((rows[i].textContent || '').replace(/\s+/g, ' ').trim().indexOf('下载设置') === 0) { row = rows[i]; break; }
        }
        if (!row) return;
        var span = row.querySelector('small.script span');
        if (!span) return;
        var d = window.v2readDownload ? window.v2readDownload() : null;
        var names = { mark: '标记为已下载', '115': '115 云下载', aria2: 'aria2', qbit: 'qBittorrent', bitcomet: 'BitComet', thunder: '迅雷', cd2: 'CloudDrive2' };
        span.textContent = (d && d.chosen) ? ('已设置：' + (names[d.method] || d.method)) : '未设置下载方式';
      } catch (err) {}
    }
    f.addEventListener('load', function () {
      try {
        var doc = f.contentDocument;
        if (!doc) return;
        updatePrefsDlStatus();
        doc.addEventListener('click', function (e) {
          var btn = e.target && e.target.closest ? e.target.closest('button.row') : null;
          if (!btn) return;
          var t = (btn.textContent || '').replace(/\s+/g, ' ').trim();
          var handled = false;
          if (t.indexOf('下载设置') === 0) { handled = true; close(); if (window.v2openDl) window.v2openDl(); }
          else if (t.indexOf('更新日志') === 0) { handled = true; close(); if (window.v2openChangelog) window.v2openChangelog(); }
          else if (t.indexOf('提交资源') === 0) { handled = true; close(); if (window.v2openSubmit) window.v2openSubmit(); }
          else if (t.indexOf('个人中心') === 0) { handled = true; close(); if (window.v2openAccount) window.v2openAccount(); }
    else if (t.indexOf('片单') === 0) { handled = true; close(); location.href = '/playlist'; }
    else if (t.indexOf('期待') === 0) { handled = true; close(); var wb = document.querySelector('.header .expect-btn, .v2tn[aria-haspopup="dialog"]'); if (wb) wb.click(); }
          else if (t.indexOf('简体中文') === 0) { handled = true; close(); if (window.toast) toast('当前界面仅提供简体中文'); }
          if (handled) { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
        }, true);
      } catch (err) {}
    });
    window.__v2prefsHandler = function (e) {
      if (e.data === 'v2prefs-close') close();
    };
    window.addEventListener('message', window.__v2prefsHandler);
  };
})();

/* v2 preferences: original ltx.prefs / ltx.theme storage with legacy v2.prefs migration and clone-only fields */
(function () {
  var DEF = { theme: 'dark', cover: 'portrait', layout: 'waterfall', dmmCover: false, pureCover: false, origTitle: false, autoTranslate: true, addedTime: true, detailLinks: true, subtitleBadge: true, hideDownloaded: false, hideFavorites: false, unfavAfterDownload: false, shortEd2k: true };
  var PREF_KEY = 'ltx.prefs', THEME_KEY = 'ltx.theme';
  var ORIG_DEF = { cleanNames: true, removeWantedOnDownload: false, askResourceOnDownload: true, downloadSubtitle: false, originalTitle: false, showAdded: true, showDetail: true, showSubtitle: true, hideDownloaded: false, hideWanted: false, dmmCover: false, cleanCover: false, browseMode: 'waterfall', coverMode: 'portrait' };
  try {
    var stx = document.createElement('style'); stx.id = 'v2prefs-style';
    stx.textContent = '.v2extra{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:4px 0 2px;font-size:11px;color:#8f8f99}.v2added{font-size:11px;color:#8f8f99}.v2dlink{font-size:11px}.v2dlink a{color:#9aa0ad;text-decoration:none}.v2dlink a:hover{color:#ff5c7a}.v2sub{position:absolute;top:34px;left:8px;z-index:4;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;background:rgba(255,92,122,.92);color:#fff;font-size:12px;font-weight:700;text-decoration:none}';
    document.head.appendChild(stx);
  } catch (e) {}
  window.v2readPrefs = function () {
    var P = {}; for (var k in DEF) P[k] = DEF[k];
    var legacy = null;
    try { legacy = JSON.parse(localStorage.getItem('v2.prefs') || 'null'); } catch (e) {}
    if (legacy && (typeof legacy !== 'object' || Array.isArray(legacy))) legacy = null;
    if (legacy) { for (var k2 in legacy) if (k2 in P) P[k2] = legacy[k2]; }
    var orig = null;
    try { orig = JSON.parse(localStorage.getItem(PREF_KEY) || 'null'); } catch (e) {}
    if (orig && (typeof orig !== 'object' || Array.isArray(orig))) orig = null;
    if (!orig && legacy) {
      // one-time migration from the legacy clone prefs key into original ltx.prefs
      orig = {};
      for (var od in ORIG_DEF) orig[od] = ORIG_DEF[od];
      if (typeof legacy.shortEd2k === 'boolean') orig.cleanNames = legacy.shortEd2k;
      if (typeof legacy.unfavAfterDownload === 'boolean') orig.removeWantedOnDownload = legacy.unfavAfterDownload;
      if (typeof legacy.origTitle === 'boolean') orig.originalTitle = legacy.origTitle;
      if (typeof legacy.addedTime === 'boolean') orig.showAdded = legacy.addedTime;
      if (typeof legacy.detailLinks === 'boolean') orig.showDetail = legacy.detailLinks;
      if (typeof legacy.subtitleBadge === 'boolean') orig.showSubtitle = legacy.subtitleBadge;
      if (typeof legacy.hideDownloaded === 'boolean') orig.hideDownloaded = legacy.hideDownloaded;
      if (typeof legacy.hideFavorites === 'boolean') orig.hideWanted = legacy.hideFavorites;
      if (typeof legacy.dmmCover === 'boolean') orig.dmmCover = legacy.dmmCover;
      if (typeof legacy.pureCover === 'boolean') orig.cleanCover = legacy.pureCover;
      if (legacy.layout === 'paged' || legacy.layout === 'pagination') orig.browseMode = 'pagination';
      if (legacy.cover === 'landscape') orig.coverMode = 'landscape';
      try { localStorage.setItem(PREF_KEY, JSON.stringify(orig)); } catch (e) {}
    }
    if (orig) {
      if (typeof orig.cleanNames === 'boolean') P.shortEd2k = orig.cleanNames;
      if (typeof orig.removeWantedOnDownload === 'boolean') P.unfavAfterDownload = orig.removeWantedOnDownload;
      if (typeof orig.originalTitle === 'boolean') P.origTitle = orig.originalTitle;
      if (typeof orig.showAdded === 'boolean') P.addedTime = orig.showAdded;
      if (typeof orig.showDetail === 'boolean') P.detailLinks = orig.showDetail;
      if (typeof orig.showSubtitle === 'boolean') P.subtitleBadge = orig.showSubtitle;
      if (typeof orig.hideDownloaded === 'boolean') P.hideDownloaded = orig.hideDownloaded;
      if (typeof orig.hideWanted === 'boolean') P.hideFavorites = orig.hideWanted;
      if (typeof orig.dmmCover === 'boolean') P.dmmCover = orig.dmmCover;
      if (typeof orig.cleanCover === 'boolean') P.pureCover = orig.cleanCover;
      if (orig.browseMode === 'pagination' || orig.browseMode === 'waterfall') P.layout = orig.browseMode === 'pagination' ? 'paged' : 'waterfall';
      if (orig.coverMode === 'landscape' || orig.coverMode === 'portrait') P.cover = orig.coverMode;
    }
    var th = null; try { th = localStorage.getItem(THEME_KEY); } catch (e) {}
    if (th !== 'dark' && th !== 'light' && th !== 'system') {
      th = (legacy && (legacy.theme === 'dark' || legacy.theme === 'light' || legacy.theme === 'system')) ? legacy.theme : null;
      if (th) { try { localStorage.setItem(THEME_KEY, th); } catch (e) {} }
    }
    if (th) P.theme = th;
    if (window.v2syncListPickUI) window.v2syncListPickUI();
    return P;
  };
  window.v2loadDmmMap = function () {
    if (window.__v2dmmMap) return Promise.resolve(window.__v2dmmMap);
    if (window.__v2dmmPromise) return window.__v2dmmPromise;
    if (window.__v2dmmFailed) return Promise.resolve(null);
    window.__v2dmmPromise = fetch('/data/dmm-cover-map.json?v=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('dmm map ' + r.status); return r.json(); })
      .then(function (j) { window.__v2dmmMap = j.map || j; return window.__v2dmmMap; })
      .catch(function () { window.__v2dmmPromise = null; window.__v2dmmFailed = true; return null; });
    return window.__v2dmmPromise;
  };
  window.v2loadJbMap = function () {
    if (window.__v2jbMap) return Promise.resolve(window.__v2jbMap);
    if (window.__v2jbPromise) return window.__v2jbPromise;
    if (window.__v2jbFailed) return Promise.resolve(null);
    window.__v2jbPromise = fetch('/data/jb-cover-map.json?v=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('jb map ' + r.status); return r.json(); })
      .then(function (j) { window.__v2jbMap = j.map || j; return window.__v2jbMap; })
      .catch(function () { window.__v2jbPromise = null; window.__v2jbFailed = true; return null; });
    return window.__v2jbPromise;
  };
  function dmmCoverUrl(dmm) {
    if (!dmm) return '';
    if (dmm[0] === 'url') return dmm[1];
    if (dmm[0] === 'pics') return 'https://pics.dmm.co.jp/digital/video/' + dmm[2] + '/' + dmm[2] + 'pl.jpg';
    return 'https://awsimgsrc.dmm.co.jp/pics_dig/' + dmm[1] + '/' + dmm[2] + '/' + dmm[2] + 'pl.jpg';
  }
  function jbCoverTarget(jb, P) {
    if (!jb) return '';
    if (typeof jb === 'object') {
      var land = P && P.cover === 'landscape';
      return (land ? (jb.l || jb.p) : (jb.p || jb.l)) || '';
    }
    return /^https?:\/\//i.test(jb) ? jb : ('https://www.javbus.com' + jb);
  }
  window.v2coverUrl = function (it, w) {
    if (!it) return '';
    var P = window.v2readPrefs ? window.v2readPrefs() : {};
    if (P.dmmCover) {
      var dm = window.__v2dmmMap && window.__v2dmmMap[it.code];
      if (dm) return dmmCoverUrl(dm);
      var jb = window.__v2jbMap && window.__v2jbMap[it.code];
      if (jb) {
        var jbt = jbCoverTarget(jb, P);
        if (jbt) return '/api/img?w=' + (w || 900) + '&u=' + encodeURIComponent(jbt);
      }
    }
    return it.cover || it.shot || '';
  };
  window.v2applyPrefs = function () {
    var P = window.v2readPrefs();
    var needDmm = P.dmmCover && !window.__v2dmmMap && !window.__v2dmmFailed;
    var needJb = P.dmmCover && !window.__v2jbMap && !window.__v2jbFailed;
    if (needDmm || needJb) {
      Promise.all([window.v2loadDmmMap(), window.v2loadJbMap()]).then(function (r) { if (r[0] || r[1]) window.v2applyPrefs(); });
    }
    try {
      var th = P.theme === 'system' ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : P.theme;
      document.documentElement.setAttribute('data-theme', th === 'light' ? 'light' : 'dark');
      document.documentElement.setAttribute('data-cover', P.cover === 'landscape' ? 'landscape' : 'portrait');
      document.documentElement.setAttribute('data-pure', P.pureCover ? '1' : '0');
    } catch (e) {}
    var cards = document.querySelectorAll('.v2card');
    var now = Date.now();
    var addedOn = !!P.addedTime, linksOn = !!P.detailLinks, subOn = !!P.subtitleBadge;
    var as = document.querySelectorAll('.v2card time.added');
    for (var ai = 0; ai < as.length; ai++) {
      var te = as[ai];
      var ae = te.querySelector('.v2added') || te;
      if (!addedOn) { te.style.display = 'none'; continue; }
      te.style.display = '';
      var ts = +ae.getAttribute('data-ts') || +te.getAttribute('data-ts') || 0, short = '', full = '';
      if (ts) {
        var sec = Math.max(0, (now - ts) / 1000);
        if (sec < 3600) { var n1 = Math.max(1, Math.round(sec / 60)); short = n1 + 'm'; full = n1 + ' 分钟前入库'; }
        else if (sec < 86400) { var n2 = Math.round(sec / 3600); short = n2 + 'h'; full = n2 + ' 小时前入库'; }
        else if (sec < 2592000) { var n3 = Math.round(sec / 86400); short = n3 + 'd'; full = n3 + ' 天前入库'; }
        else { var dt = new Date(ts); short = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); full = short + ' 入库'; }
      }
      if (ae.textContent !== short) ae.textContent = short;
      var sr = te.querySelector('.v2added-sr'); if (sr) sr.textContent = full;
      if (full) te.setAttribute('data-tip', full);
    }
    var dl = document.querySelectorAll('.v2card .detail'); for (var di = 0; di < dl.length; di++) dl[di].style.display = linksOn ? '' : 'none';
    var sb = document.querySelectorAll('.v2card .subtitle'); for (var si = 0; si < sb.length; si++) sb[si].style.display = subOn ? '' : 'none';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i]; c.classList.toggle('landscape', P.cover === 'landscape'); var h = c.querySelector('.title');
      if (h) { var t = (P.origTitle ? c.dataset.orig : c.dataset.zh) || c.dataset.title || ''; var ha = h.querySelector('a.v2titlelink') || h; if (ha.textContent !== t) ha.textContent = t; }
      var im = c.querySelector('.cover img');
      if (im) {
        if (!im.getAttribute('data-jdb')) im.setAttribute('data-jdb', im.getAttribute('src') || '');
        var baseSrc = im.getAttribute('data-jdb') || '';
        var dmm = (P.dmmCover && window.__v2dmmMap) ? window.__v2dmmMap[c.dataset.code] : null;
        var jb = (P.dmmCover && !dmm && window.__v2jbMap) ? window.__v2jbMap[c.dataset.code] : null;
        if (dmm) {
          var du = dmmCoverUrl(dmm);
          if (c.dataset.cover !== du) c.dataset.cover = du;
          if (im.getAttribute('src') !== du) {
            im.onerror = function () { this.onerror = null; var fb = this.getAttribute('data-jdb') || ''; var card = this.closest ? this.closest('.v2card') : null; if (card) card.dataset.cover = fb; this.src = fb; };
            im.setAttribute('src', du);
          }
        } else if (jb) {
          var jbt = jbCoverTarget(jb, P);
          if (jbt) {
            var ju = '/api/img?w=900&u=' + encodeURIComponent(jbt);
            if (c.dataset.cover !== ju) c.dataset.cover = ju;
            if (im.getAttribute('src') !== ju) {
              im.onerror = function () { this.onerror = null; var fb = this.getAttribute('data-jdb') || ''; var card = this.closest ? this.closest('.v2card') : null; if (card) card.dataset.cover = fb; this.src = fb; };
              im.setAttribute('src', ju);
            }
          }
        } else {
          if (c.dataset.cover !== baseSrc) c.dataset.cover = baseSrc;
          if (im.getAttribute('src') !== baseSrc) im.setAttribute('src', baseSrc);
          im.onerror = null;
        }
      }
    }
    return P;
  };
  window.addEventListener('message', function (e) {
    if (!e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'v2prefs') { window.v2applyPrefs(); if (window.__v2apply) window.__v2apply(); }
    else if (e.data.type === 'v2prefs-nav') { /* handled inside the prefs iframe; never reload the page */ }
  });
  window.addEventListener('storage', function (e) {
    if (!e || (e.key !== 'ltx.prefs' && e.key !== 'ltx.theme' && e.key !== 'v2.prefs')) return;
    try { window.v2applyPrefs(); if (window.__v2apply) window.__v2apply(); } catch (err) {}
  });
  try {
    if (window.matchMedia) {
      var v2mq = window.matchMedia('(prefers-color-scheme: light)');
      var v2mqHandler = function () { if (window.v2readPrefs().theme === 'system') window.v2applyPrefs(); };
      if (v2mq.addEventListener) v2mq.addEventListener('change', v2mqHandler); else if (v2mq.addListener) v2mq.addListener(v2mqHandler);
    }
  } catch (e) {}
  if (document.querySelector('.v2card')) window.v2applyPrefs();
})();

/* v2 home chrome: original hydrated sort group in the header + compact filter/multi content toolbar. */
(function () {
  var css = [
    '.v2sortgroup{display:flex;align-items:center;gap:4px;margin-left:6px;flex-wrap:nowrap}',
    '.v2qs{height:38px;padding:0 11px;border-radius:10px;border:1px solid transparent;background:transparent;color:#a9a9b5;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap;font-family:inherit}',
    '.v2qs:hover{color:#fff;background:#1c1d24}',
    '.v2qs.on{color:#ff6b86;border-color:#5a2a35;background:rgba(255,92,122,.10)}',
    '.v2quick{display:flex;align-items:center;gap:6px;margin-left:auto;flex-wrap:wrap}',
    '.v2qq{height:36px;padding:0 13px;border-radius:999px;border:1px solid #262832;background:#14161b;color:#d5d5dc;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;font-family:inherit}',
    '.v2qq:hover{border-color:#3a3d4a;color:#fff}',
    '.v2qq.on{border-color:#ff5c7a;color:#ff5c7a;background:rgba(255,92,122,.12)}',
    '.v2quick .tool{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 11px;border-radius:10px;border:1px solid transparent;background:transparent;color:#c9c9d2;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;font-family:inherit}',
    '.v2quick .tool:hover{background:#1c1d24;color:#fff}',
    '.v2quick .tool.on,.v2quick .tool[aria-pressed="true"]{color:#ff6b86;background:rgba(255,92,122,.10);border-color:#5a2a35}',
    '.v2quick .tool .icon{flex:0 0 auto}',
    '@media(max-width:1180px){.v2sortgroup .v2qs{padding:0 8px}.v2sortgroup .v2sort select{max-width:92px}}',
    '@media(max-width:760px){.v2quick{margin-left:0;width:100%}.v2sortgroup{display:none}}'
  ].join('\n');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var head = document.querySelector('.header, .ssr-head'); if (!head) return;
  var isOrigHeader = head.classList.contains('header') && !!head.querySelector('.sort-pill');
  var wrap = head.querySelector('.v2sort'); var sel = document.getElementById('v2sort') || (wrap && wrap.querySelector('select'));
  var SORTS = {
    score: ['综合评分', '优先展示近 24 小时入库高分 · 多维度算法评分排序'],
    hot: ['热门', '基于社区近期互动热度排序'],
    rank: ['推荐', '根据收藏与浏览偏好个性化推荐'],
    random: ['随机', '随机打乱当前作品顺序'],
    date: ['日期', '按发行日期从新到旧排序'],
    added: ['入库', '按入库时间从新到旧排序'],
    size: ['大小', '按资源大小从大到小排序'],
    code: ['番号', '按番号排序'],
    comments: ['评论', '按评论热度排序']
  };
  var QUICKS = [['score', '评分', '综合评分'], ['hot', '热门', '热门'], ['rank', '推荐', '个性化推荐'], ['random', '随机', '随机排序']];
  if (sel) {
    sel.setAttribute('onchange', 'v2sortCards(this.value)');
    var optDefs = [['', '排序'], ['date', '日期'], ['added', '入库'], ['size', '大小'], ['code', '番号'], ['comments', '评论']];
    sel.innerHTML = '';
    for (var oi = 0; oi < optDefs.length; oi++) {
      var o = document.createElement('option');
      o.value = optDefs[oi][0]; o.textContent = optDefs[oi][1]; sel.appendChild(o);
      if (!o.value) o.disabled = true;
    }
  }
  if (!isOrigHeader) {
    var sortGroup = document.createElement('div'); sortGroup.className = 'v2sortgroup';
    var qs = '';
    for (var qi = 0; qi < QUICKS.length; qi++) qs += '<button type="button" class="v2qs" data-q="' + QUICKS[qi][0] + '" onclick="v2quick(this)" title="' + QUICKS[qi][2] + '">' + QUICKS[qi][1] + '</button>';
    sortGroup.innerHTML = qs;
    if (wrap && wrap.parentNode) { wrap.parentNode.insertBefore(sortGroup, wrap); sortGroup.appendChild(wrap); }
    else head.appendChild(sortGroup);
  }
  var q = document.createElement('div'); q.className = 'v2quick';
  q.innerHTML =
    '<button type="button" class="tool filter-btn" data-q="filter" onclick="v2openFilter(event)" aria-haspopup="dialog" title="按分类、片商、资源、字幕筛选"><svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-filter"></use></svg><span>筛选</span></button>' +
    '<button type="button" class="tool select-btn" data-q="multi" onclick="v2selMode(this)" aria-pressed="false" title="多选作品进行批量操作（按住 Shift 可连选）"><svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-checkSquare"></use></svg><span>多选</span></button>' +
    '<button type="button" class="tool translate-btn" data-q="translate" onclick="v2translatePage(this)" title="把当前看到的作品标题翻译成中文（Google，缓存在本机）"><svg class="icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-globe"></use></svg><span>翻译</span></button>';
  var toolbar = document.querySelector('.ssr-toolbar');
  if (toolbar) toolbar.appendChild(q);
  function syncSortUI(mode) {
    mode = mode || window.__v2sort || 'score';
    if (mode === 'recommend') mode = 'rank';
    var isQuick = mode === 'score' || mode === 'hot' || mode === 'rank' || mode === 'random';
    if (sel) sel.value = isQuick ? '' : mode;
    var quickAria = { score: '综合评分', hot: '热门', rank: '个性化推荐', random: '随机排序' };
    document.querySelectorAll('.header .sort .opt, .v2qs').forEach(function (b) {
      var on = b.dataset.q === mode;
      b.classList.toggle('on', on);
      if (b.classList.contains('opt') && quickAria[b.dataset.q]) {
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.setAttribute('aria-label', quickAria[b.dataset.q] + (on ? '（已启用）' : ''));
        b.setAttribute('title', quickAria[b.dataset.q]);
      }
    });
    var sb = SORTS[mode] || SORTS.score;
    var hd = document.querySelector('.ssr-score-head span:last-child'); if (hd) hd.textContent = sb[0];
    var dd = document.querySelector('.ssr-score-desc'); if (dd) dd.textContent = sb[1];
  }
  window.v2syncSortUI = syncSortUI;
  window.v2quick = function (btn) {
    var k = btn && btn.dataset ? btn.dataset.q : '';
    if (k === 'filter') { var fi = document.querySelector('.v2side-filter'); if (fi) { fi.focus(); fi.scrollIntoView({ block: 'center' }); } if (window.toast) toast('在左侧「筛选女优…」或上方搜索框查找作品'); return; }
    if (k === 'multi') { if (window.v2selMode) window.v2selMode(btn); return; }
    if (k === 'score' || k === 'hot' || k === 'rank' || k === 'random') window.v2sortCards(k);
  };
  window.v2update = function (btn) {
    if (!btn || btn.dataset.busy === '1') return;
    var old = btn.textContent, t0 = Date.now();
    btn.dataset.busy = '1'; btn.disabled = true; btn.classList.add('on'); btn.textContent = '更新中…';
    function reset() { btn.disabled = false; btn.classList.remove('on'); btn.textContent = old; delete btn.dataset.busy; }
    fetch('/api/sync', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '触发失败');
      if (window.toast) toast('已触发更新，约 3~8 分钟后完成，页面会自动刷新', 6000);
      var timer = setInterval(function () {
        if (Date.now() - t0 > 600000) { clearInterval(timer); reset(); if (window.toast) toast('更新仍在进行中，完成后请刷新页面', 5000); return; }
        fetch('/data/movies-manifest.json?t=' + Date.now()).then(function (r) { return r.json(); }).then(function (s) {
          if (s && s.updated_at && new Date(s.updated_at).getTime() > t0) { clearInterval(timer); location.reload(); }
        }).catch(function () {});
      }, 8000);
    }).catch(function (e) {
      if (window.toast) toast('更新失败：' + ((e && e.message) || e), 6000);
      reset();
    });
  };
  window.v2sortCards = function (mode) {
    mode = mode || 'score';
    if (mode === 'recommend') mode = 'rank';
    window.__v2sort = mode;
    if (window.v2syncSortUI) window.v2syncSortUI(mode);
    if (!window.__v2items || !window.__v2items.length) {
      var grid = document.getElementById('grid'); if (!grid) return;
      var cards = Array.prototype.slice.call(grid.querySelectorAll('.v2card')); if (cards.length < 2) return;
      if (!window.__v2orig || window.__v2orig.length !== cards.length) {
        window.__v2orig = cards.slice(); window.__v2rank = new Map();
        for (var i = 0; i < cards.length; i++) window.__v2rank.set(cards[i], i);
      }
      var num = function (c, k) { return parseFloat(c.dataset[k]) || 0; };
      if (mode === 'rank') cards.sort(function (a, b) { return window.__v2rank.get(a) - window.__v2rank.get(b); });
      else if (mode === 'score') cards.sort(function (a, b) { return num(b, 'score') - num(a, 'score') || num(b, 'votes') - num(a, 'votes'); });
      else if (mode === 'hot') cards.sort(function (a, b) { return num(b, 'votes') - num(a, 'votes') || num(b, 'score') - num(a, 'score'); });
      else if (mode === 'date') cards.sort(function (a, b) { return (b.dataset.date || '').localeCompare(a.dataset.date || ''); });
      else if (mode === 'added') cards.sort(function (a, b) { return num(b, 'added') - num(a, 'added'); });
      else if (mode === 'size') cards.sort(function (a, b) { return num(b, 'size') - num(a, 'size'); });
      else if (mode === 'code') cards.sort(function (a, b) { return (a.dataset.code || '').localeCompare(b.dataset.code || ''); });
      else if (mode === 'comments') cards.sort(function (a, b) { return num(b, 'comments') - num(a, 'comments') || num(b, 'score') - num(a, 'score'); });
      else if (mode === 'random') { for (var i2 = cards.length - 1; i2 > 0; i2--) { var j = Math.floor(Math.random() * (i2 + 1)); var t = cards[i2]; cards[i2] = cards[j]; cards[j] = t; } }
      var frag = document.createDocumentFragment();
      cards.forEach(function (c) { frag.appendChild(c); });
      grid.appendChild(frag);
      if (window.__v2state) window.__v2state.page = 1;
      if (window.__v2apply) window.__v2apply();
      if (window.toast && (mode === 'score' || mode === 'hot' || mode === 'random')) toast(({ score: '评分', hot: '热门', random: '随机' }[mode] || '排序') + '：已重新排序');
      return;
    }
    if (mode === 'random') {
      var codes = window.__v2items.map(function (it) { return it.code; });
      for (var ri = codes.length - 1; ri > 0; ri--) { var rj = Math.floor(Math.random() * (ri + 1)); var rt = codes[ri]; codes[ri] = codes[rj]; codes[rj] = rt; }
      window.__v2rand = {};
      for (var rk = 0; rk < codes.length; rk++) window.__v2rand[codes[rk]] = rk;
    }
    if (window.__v2state) { window.__v2state.page = 1; window.__v2state.limit = 60; }
    if (window.__v2apply) window.__v2apply();
    if (window.toast && (mode === 'score' || mode === 'hot' || mode === 'random')) toast(({ score: '评分', hot: '热门', random: '随机' }[mode] || '排序') + '：已重新排序');
  };
  var CHANGELOG = [
    {ver:'2026-12-27', items:[
      ['新特性','筛选「资源」页签新增「单体作品」，可一键只看单个女优参演的作品'],
      ['新特性','搜索未收录的番号时，空结果页可直接一键加入「期待」并随时查看'],
      ['新特性','贡献值新增公开片单、优质评论、连续签到与完善账号加分项，提升账号等级途径更丰富'],
      ['新特性','下载设置新增「同时下载字幕到同级目录」，使用 115、aria2 或 CloudDrive2 下载带中文字幕的作品时会自动保存字幕到同一目录（需升级 Tampermonkey 脚本至最新版）'],
      ['重构优化','屏蔽女优现在仅隐藏其单体作品，多人合演作品不再被隐藏'],
      ['重构优化','期待列表数量较多时，检查作品上架状态更稳定顺畅'],
      ['修复问题','修复从影片详情页返回列表时会重新加载或短暂闪烁的问题，现在可直接保留原浏览位置'],
      ['修复问题','修复收藏女优较多时展开列表容易卡顿的问题']
    ]},
    {ver:'2026-12-23', items:[
      ['新特性','筛选新增「日期」分页，支持快捷区间、日历点选单日或日期范围以及按月按年快速跳转'],
      ['新特性','下载设置新增「标记」选项并置于首位，设为默认后点击下载仅在本地标记为已下载'],
      ['新特性','个人中心新增「账号等级」与贡献值统计，可通过提交资源、资源反馈与每日签到累积升级']
    ]},
    {ver:'2026-12-22', items:[
      ['新特性','新增「期待」功能，可添加想等上架的番号，入库后会显示数字提醒并支持跨设备同步'],
      ['新特性','左侧点「收藏」可一键查看全部收藏女优的作品，右侧按钮单独控制展开或收起'],
      ['新特性','收藏页支持按添加顺序排序，默认优先展示最近收藏的作品'],
      ['新特性','主列表与详情页相似区新增「不感兴趣」，设置里可随时清空记录'],
      ['新特性','存在多个资源的影片点下载前会弹窗供选择，也可勾选不再提醒'],
      ['重构优化','全站「想看」统一更名为「收藏」，与左侧收藏女优保持一致'],
      ['重构优化','隐藏已下载与隐藏收藏设置现在在片单内同样生效，女优页点筛选会保留当前女优条件'],
      ['修复问题','修复移动端短提示框会把番号换行断开的问题'],
      ['修复问题','修复移动端打开筛选弹窗时自动弹出键盘遮挡选项的问题']
    ]}
  ];
  (function () {
    var s = document.createElement('style');
    s.textContent = '.v2chg-overlay{position:fixed;inset:0;z-index:9600;background:rgba(0,0,0,.68);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px}' +
      '.v2chg-box{width:min(468px,100%);max-height:86vh;overflow:auto;background:#1a1c22;border:1px solid #2c2f38;border-radius:16px;color:#ececf0;padding:18px 20px 20px;box-shadow:0 24px 80px rgba(0,0,0,.62);font-family:inherit}' +
      '.v2chg-head{display:flex;align-items:center;gap:9px;margin-bottom:16px}' +
      '.v2chg-head h2{font-size:16px;margin:0;font-weight:700;color:#f2f2f5;flex:1}' +
      '.v2chg-ic{color:#ff6b86;display:inline-flex}' +
      '.v2chg-x{width:30px;height:30px;border-radius:50%;border:1px solid #3b3e49;background:transparent;color:#b9bcc7;font-size:20px;line-height:1;cursor:pointer}' +
      '.v2chg-x:hover{color:#fff;border-color:#777}' +
      '.v2chg-rel{margin:0 0 20px}' +
      '.v2chg-rel h3{display:flex;align-items:center;gap:8px;font-size:13px;margin:0 0 9px;color:#e5e5ea}' +
      '.v2chg-rel h3 .v2chg-new{font-size:10px;padding:2px 6px;border-radius:999px;background:#5b2330;color:#ff8096;font-weight:600}' +
      '.v2chg-rel ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}' +
      '.v2chg-rel li{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;line-height:1.65;color:#cfd0d8}' +
      '.v2chg-pill{flex:none;font-size:10.5px;line-height:1.8;padding:0 7px;border-radius:6px;margin-top:1px;font-weight:600}' +
      '.v2chg-pill.feat{background:#3a2230;color:#ff8ca0}' +
      '.v2chg-pill.opt{background:#1e2d3b;color:#77b9ef}' +
      '.v2chg-pill.fix{background:#16332b;color:#6cd2ae}' +
      '.v2chg-foot{font-size:11px;color:#7d808b;text-align:center;padding-top:2px}' +
      '.v2chg-upd{margin-left:8px;background:none;border:0;color:#ff6b86;font:inherit;cursor:pointer;padding:0}' +
      'html[data-theme="light"] .v2chg-box{background:#fff;color:#222;border-color:#e3e5ea}' +
      'html[data-theme="light"] .v2chg-head h2{color:#1a1a1e}' +
      'html[data-theme="light"] .v2chg-rel h3{color:#222}' +
      'html[data-theme="light"] .v2chg-rel li{color:#444}' +
      'html[data-theme="light"] .v2chg-x{color:#555;border-color:#d5d8df}';
    document.head.appendChild(s);
    window.v2openChangelog = function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      var old = document.getElementById('v2chgWrap');
      if (old) { old.remove(); return; }
      var wrap = document.createElement('div');
      wrap.id = 'v2chgWrap'; wrap.className = 'v2chg-overlay';
      wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '更新日志');
      var h = '<div class="v2chg-box"><div class="v2chg-head"><span class="v2chg-ic"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg></span><h2>更新日志</h2><button class="v2chg-x" type="button" aria-label="关闭">×</button></div>';
      CHANGELOG.forEach(function (r, i) {
        h += '<section class="v2chg-rel"><h3>' + r.ver + (i === 0 ? ' <span class="v2chg-new">最新</span>' : '') + '</h3><ul>';
        r.items.forEach(function (it) {
          var cl = it[0] === '新特性' ? 'feat' : (it[0] === '重构优化' ? 'opt' : 'fix');
          h += '<li><span class="v2chg-pill ' + cl + '">' + it[0] + '</span><span>' + it[1] + '</span></li>';
        });
        h += '</ul></section>';
      });
      h += '<div class="v2chg-foot">更新日志同步自原站公开版本；共 ' + CHANGELOG.reduce(function (n, r) { return n + r.items.length; }, 0) + ' 条 · 3 个版本<button type="button" class="v2chg-upd" onclick="v2update(this)" title="触发源站同步更新">检查更新</button></div></div>';
      wrap.innerHTML = h;
      function close() { wrap.remove(); window.removeEventListener('keydown', onkey); }
      function onkey(e) { if (e.key === 'Escape') close(); }
      wrap.addEventListener('click', function (e) { if (e.target === wrap || (e.target.closest && e.target.closest('.v2chg-x'))) close(); });
      window.addEventListener('keydown', onkey);
      document.body.appendChild(wrap);
    };
  })();
  (function () {
    var s = document.createElement('style');
    s.textContent = '.v2acct{width:min(380px,100%)!important;padding-top:20px}' +
      '.v2acct-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:15px}' +
      '.v2acct-h h2{font-size:16px;margin:0;font-weight:700;color:#f2f2f5}' +
      '.v2acct-tabs{display:flex;gap:4px;background:#14161b;border-radius:999px;padding:4px;margin-bottom:16px}' +
      '.v2acct-tab{flex:1;border:0;background:transparent;color:#aeb1bb;padding:8px 0;border-radius:999px;font-size:13px;cursor:pointer}' +
      '.v2acct-tab.on{background:#2b2e37;color:#fff;font-weight:600}' +
      '.v2acct-pane{display:flex;flex-direction:column;gap:10px}' +
      '.v2acct-f{display:flex;flex-direction:column;gap:5px;font-size:12px;color:#b6b9c3}' +
      '.v2acct-f input{height:40px;border-radius:10px;border:1px solid #343742;background:#111319;color:#e8e8ed;padding:0 12px;font-family:inherit;font-size:13px;outline:none}' +
      '.v2acct-f input:focus{border-color:#4b7dff}' +
      '.v2acct-lbl{display:flex;justify-content:space-between;align-items:center}' +
      '.v2acct-lbl span{color:#6d95ff;font-size:11.5px}' +
      '.v2acct-hint{font-size:11.5px;color:#868995;margin:0}' +
      '.v2acct-btn{height:40px;border-radius:10px;border:0;background:#3f6fff;color:#fff;font-weight:700;font-size:13px;cursor:pointer;margin-top:5px}' +
      '.v2acct-btn:hover{background:#5683ff}' +
      '.v2acct-btn:disabled{opacity:.55;cursor:default}' +
      '.v2acct-btn.sec{background:#2b2e37;color:#e8e8ed}' +
      '.v2acct-msg{min-height:16px;font-size:12px;line-height:1.5;color:#ff7a7a}' +
      '.v2acct-msg.ok{color:#65d69a}' +
      '.v2acct-link{border:0;background:none;padding:0;color:#6d95ff;font:inherit;cursor:pointer}' +
      '.v2acct-user{display:flex;align-items:center;gap:10px;background:#14161b;border:1px solid #2b2e37;border-radius:10px;padding:12px}' +
      '.v2acct-avatar{width:36px;height:36px;border-radius:50%;background:#3f6fff;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px;flex:0 0 36px}' +
      '.v2acct-email{font-size:13px;font-weight:600;color:#f2f2f5;word-break:break-all}' +
      '.v2acct-sub{font-size:11.5px;color:#8c8f99;margin-top:3px}' +
      '.v2acct-rec{background:#171c2a;border:1px dashed #4b6ad4;border-radius:10px;padding:10px 12px;margin-top:10px;font-family:ui-monospace,Consolas,monospace;font-size:12.5px;line-height:1.55;color:#c7d6ff;word-break:break-all}' +
      '.v2acct-row{display:flex;gap:8px;margin-top:12px}' +
      '.v2acct-row .v2acct-btn{flex:1;margin-top:0}' +
      '.v2acct-foot{font-size:11px;line-height:1.6;color:#858894;border-top:1px solid #2b2e37;margin-top:16px;padding-top:12px}' +
      '.v2acct-foot a{color:#7b9dff}' +
      'html[data-theme="light"] .v2acct-h h2{color:#1a1a1e}' +
      'html[data-theme="light"] .v2acct-tabs{background:#eef0f4}' +
      'html[data-theme="light"] .v2acct-tab.on{background:#fff;color:#111;box-shadow:0 1px 3px rgba(0,0,0,.12)}' +
      'html[data-theme="light"] .v2acct-f input{background:#fff;border-color:#d8dbe3;color:#222}' +
      'html[data-theme="light"] .v2acct-user{background:#f5f6f9;border-color:#e1e3e9}' +
      'html[data-theme="light"] .v2acct-email{color:#1a1a1e}' +
      'html[data-theme="light"] .v2acct-btn.sec{background:#e9ebf1;color:#222}' +
      'html[data-theme="light"] .v2acct-foot{border-color:#e1e3e9;color:#777}';
    document.head.appendChild(s);
    var panes = {
      login: '<label class="v2acct-f">邮箱<input name="email" type="email" autocomplete="email" placeholder="name@example.com"></label>' +
        '<label class="v2acct-f"><span class="v2acct-lbl">密码<button type="button" class="v2acct-link" onclick="v2acctTab(null,\'recovery\')">忘记密码?</button></span><input name="password" type="password" autocomplete="current-password" placeholder="输入密码"></label>' +
        '<div class="v2acct-msg"></div>' +
        '<button class="v2acct-btn" type="button" onclick="v2acctSubmit(event)">登录</button>',
      register: '<label class="v2acct-f">邮箱<input name="email" type="email" autocomplete="email" placeholder="name@example.com"></label>' +
        '<label class="v2acct-f">密码<input name="password" type="password" autocomplete="new-password" placeholder="设置 8 位以上密码"></label>' +
        '<label class="v2acct-f">确认密码<input name="password2" type="password" autocomplete="new-password" placeholder="再次输入密码"></label>' +
        '<div class="v2acct-msg"></div>' +
        '<button class="v2acct-btn" type="button" onclick="v2acctSubmit(event)">注册</button>',
      recovery: '<label class="v2acct-f"><input name="recovery" autocomplete="off" placeholder="xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xx"></label>' +
        '<p class="v2acct-hint">使用恢复码，自动合并本机或云端数据</p>' +
        '<div class="v2acct-msg"></div>' +
        '<button class="v2acct-btn" type="button" onclick="v2acctSubmit(event)">使用</button>'
    };
    window.v2acctTab = function (btn, k) {
      document.querySelectorAll('.v2acct-tab').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === k); });
      document.querySelectorAll('.v2acct-pane').forEach(function (p) { p.style.display = p.dataset.tab === k ? '' : 'none'; });
      document.querySelectorAll('.v2acct-msg').forEach(function (m) { m.textContent = ''; m.className = 'v2acct-msg'; });
    };
    window.v2acctSubmit = async function (e) {
      if (e) e.preventDefault();
      var active = document.querySelector('.v2acct-tab.on');
      var k = active ? active.dataset.tab : 'login';
      var pane = document.querySelector('.v2acct-pane[data-tab="' + k + '"]');
      if (!pane) return;
      var msg = pane.querySelector('.v2acct-msg');
      var btn = pane.querySelector('.v2acct-btn');
      function fail(t) { if (msg) { msg.textContent = t; msg.className = 'v2acct-msg'; } if (btn) btn.disabled = false; }
      if (msg) { msg.textContent = ''; msg.className = 'v2acct-msg'; }
      if (btn) btn.disabled = true;
      var body = {};
      if (k === 'login') {
        body.email = (pane.querySelector('input[name="email"]').value || '').trim();
        body.password = pane.querySelector('input[name="password"]').value || '';
        if (!body.email || !body.password) { fail('请输入邮箱和密码'); return; }
      } else if (k === 'register') {
        body.email = (pane.querySelector('input[name="email"]').value || '').trim();
        body.password = pane.querySelector('input[name="password"]').value || '';
        var p2 = pane.querySelector('input[name="password2"]').value || '';
        if (!body.email || !body.password) { fail('请输入邮箱和密码'); return; }
        if (body.password.length < 8) { fail('密码至少需要 8 位'); return; }
        if (body.password !== p2) { fail('两次输入的密码不一致'); return; }
      } else {
        body.recovery = (pane.querySelector('input[name="recovery"]').value || '').trim();
        if (!body.recovery) { fail('请输入恢复码'); return; }
      }
      var action = k === 'recovery' ? 'recover' : k;
      try {
        var r = await fetch('/api/auth/' + action, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        var j = await r.json().catch(function () { return {}; });
        if (!j.ok) { fail(j.reason || ('操作失败 (' + r.status + ')')); return; }
        window.v2authUser = (j.data && j.data.user) || null;
        var recovery = k === 'register' ? (j.data && j.data.recovery) : '';
        window.v2acctRenderUser(recovery, k === 'register' ? '注册成功，请立即保存下面的恢复码（只显示一次）。' : (k === 'recovery' ? '恢复码验证成功。' : '登录成功。'));
      } catch (err) { fail('网络错误：' + (err && err.message ? err.message : '请稍后重试')); }
    };
    function escHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }
    window.v2acctRenderUser = function (recovery, message) {
      var wrap = document.getElementById('v2acctWrap');
      if (!wrap) return;
      var u = window.v2authUser || {};
      var initial = (u.email || '?').slice(0, 1).toUpperCase();
      var h = '<div class="v2chg-box v2acct"><div class="v2acct-h"><h2>个人中心</h2><button class="v2chg-x v2acct-x" type="button" aria-label="关闭">×</button></div>' +
        '<div class="v2acct-user"><div class="v2acct-avatar">' + escHtml(initial) + '</div><div><div class="v2acct-email">' + escHtml(u.email || '') + '</div><div class="v2acct-sub">已登录 · 账号由本站 Cloudflare 提供</div></div></div>' +
        (message ? '<p class="v2acct-hint" style="margin-top:10px">' + escHtml(message) + '</p>' : '') +
        (recovery ? '<div class="v2acct-rec">恢复码：' + escHtml(recovery) + '</div><p class="v2acct-hint">请立即保存；忘记密码时用恢复码登录（只显示这一次）。</p>' : '') +
        '<div class="v2acct-row"><button class="v2acct-btn sec" type="button" onclick="v2acctLogout()">退出登录</button><button class="v2acct-btn" type="button" onclick="document.getElementById(\'v2acctWrap\').remove()">关闭</button></div>' +
        '<div class="v2acct-foot">账号数据存于本站自己的 Cloudflare KV，密码以 PBKDF2 哈希保存，不保存明文。</div></div>';
      wrap.innerHTML = h;
    };
    window.v2acctLogout = async function () {
      try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) {}
      window.v2authUser = null;
      var w = document.getElementById('v2acctWrap'); if (w) w.remove();
      window.v2openAccount();
      if (window.toast) toast('已退出登录');
    };
    window.v2authMe = async function () {
      try {
        var r = await fetch('/api/auth/me', { credentials: 'same-origin' });
        var j = await r.json();
        window.v2authUser = j && j.ok && j.data ? j.data.user : null;
      } catch (e) {}
      return window.v2authUser;
    };
    window.v2openAccount = function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      var old = document.getElementById('v2acctWrap');
      if (old) { old.remove(); return; }
      var oldc = document.getElementById('v2chgWrap'); if (oldc) oldc.remove();
      var wrap = document.createElement('div');
      wrap.id = 'v2acctWrap'; wrap.className = 'v2chg-overlay';
      wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '个人中心');
      var h = '<div class="v2chg-box v2acct"><div class="v2acct-h"><h2>个人中心</h2><button class="v2chg-x v2acct-x" type="button" aria-label="关闭">×</button></div>' +
        '<div class="v2acct-tabs"><button class="v2acct-tab on" type="button" data-tab="login" onclick="v2acctTab(this,\'login\')">登录</button>' +
        '<button class="v2acct-tab" type="button" data-tab="register" onclick="v2acctTab(this,\'register\')">注册</button>' +
        '<button class="v2acct-tab" type="button" data-tab="recovery" onclick="v2acctTab(this,\'recovery\')">恢复码</button></div>';
      Object.keys(panes).forEach(function (k) {
        h += '<div class="v2acct-pane" data-tab="' + k + '"' + (k === 'login' ? '' : ' style="display:none"') + '>' + panes[k] + '</div>';
      });
      h += '<div class="v2acct-foot">账号由本站自己的 Cloudflare Pages Functions + KV 提供；密码只保存 PBKDF2 哈希，不保存明文。注册后会生成一个只显示一次的恢复码。</div></div>';
      wrap.innerHTML = h;
      function close() { wrap.remove(); window.removeEventListener('keydown', onkey); }
      function onkey(e) { if (e.key === 'Escape') close(); }
      wrap.addEventListener('click', function (e) { if (e.target === wrap || (e.target.closest && e.target.closest('.v2acct-x'))) close(); });
      window.addEventListener('keydown', onkey);
      document.body.appendChild(wrap);
      if (window.v2authUser) window.v2acctRenderUser('', '');
    };
    setTimeout(function () { if (window.v2authMe) window.v2authMe(); }, 1000);
  })();
/* v2 download core + settings dialog — restored from original site (mark / 115 / aria2 / qBittorrent / CloudDrive2) */
(function () {
  var DOWNLOAD_KEY = 'ltx.download';
  var DL_DEF = {
    method: '115', chosen: false, dir115: '',
    aria2: { rpc: 'http://localhost:6800/jsonrpc', secret: '', dir: '' },
    qbit: { url: 'http://localhost:8080', username: 'admin', password: '', dir: '', category: '' },
    bitcomet: { url: 'http://127.0.0.1:8080', username: 'admin', password: '', dir: '' },
    thunder: {},
    cd2: { url: 'http://localhost:19798', token: '', username: '', password: '', dir: '' },
    askResourceOnDownload: true, downloadSubtitle: false
  };
  var METHODS = [['mark', '标记（仅本地记录）'], ['115', '115 云下载'], ['aria2', 'aria2'], ['qbit', 'qBittorrent'], ['bitcomet', 'BitComet'], ['thunder', '迅雷'], ['cd2', 'CloudDrive2']];
  function es(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function readDownload() {
    var e = {};
    try { e = JSON.parse(localStorage.getItem(DOWNLOAD_KEY) || '{}') || {}; } catch (x) {}
    if (!e || typeof e !== 'object' || Array.isArray(e)) e = {};
    var m = String(e.method || DL_DEF.method);
    if (!METHODS.some(function (x) { return x[0] === m; })) m = DL_DEF.method;
    return {
      method: m,
      chosen: typeof e.chosen === 'boolean' ? e.chosen : ('method' in e),
      dir115: typeof e.dir115 === 'string' ? e.dir115 : '',
      aria2: Object.assign({}, DL_DEF.aria2, (e.aria2 && typeof e.aria2 === 'object') ? e.aria2 : {}),
      qbit: Object.assign({}, DL_DEF.qbit, (e.qbit && typeof e.qbit === 'object') ? e.qbit : {}),
      bitcomet: Object.assign({}, DL_DEF.bitcomet, (e.bitcomet && typeof e.bitcomet === 'object') ? e.bitcomet : {}),
      thunder: Object.assign({}, DL_DEF.thunder, (e.thunder && typeof e.thunder === 'object') ? e.thunder : {}),
      cd2: Object.assign({}, DL_DEF.cd2, (e.cd2 && typeof e.cd2 === 'object') ? e.cd2 : {}),
      askResourceOnDownload: typeof e.askResourceOnDownload === 'boolean' ? e.askResourceOnDownload : DL_DEF.askResourceOnDownload,
      downloadSubtitle: typeof e.downloadSubtitle === 'boolean' ? e.downloadSubtitle : DL_DEF.downloadSubtitle
    };
  }
  window.v2readDownload = readDownload;
  function itemHasLink(it) {
    return window.v2hasLink ? window.v2hasLink(it) : !!(it && (it.hasLink || it.linkId || (Array.isArray(it.resources) && it.resources.length) || String(it.link || '').trim()));
  }
  function claimError(data, status) {
    if (status === 429 || (data && data.reason) === 'dailyQuotaExceeded') return '今日下载额度已用完';
    if (data && data.error) return String(data.error);
    return status ? '领取失败（HTTP ' + status + '）' : '网络异常，请稍后重试';
  }
  function claimItems(reqItems) {
    var queue = (reqItems || []).filter(Boolean);
    return new Promise(function (resolve) {
      if (!queue.length) { resolve({ ok: false, status: 0, rows: [], error: '没有可领取的作品' }); return; }
      var rows = [], i = 0, status = 0, error = '', quota = null;
      function step() {
        var chunk = queue.slice(i, i + 200);
        if (!chunk.length) {
          resolve({ ok: rows.length > 0, status: status, rows: rows, error: error || (rows.length ? '' : '没有可用链接'), quota: quota });
          return;
        }
        fetch('/api/legacy/resources/claim', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: chunk })
        }).then(function (r) {
          status = r.status;
          return r.text().then(function (t) {
            var j = {};
            try { j = JSON.parse(t) || {}; } catch (e) { j = {}; }
            return { status: r.status, data: j };
          });
        }).then(function (x) {
          var j = x.data || {};
          if (Array.isArray(j.results)) {
            for (var k = 0; k < j.results.length; k++) if (j.results[k] && j.results[k].link) rows.push(j.results[k]);
          }
          if (j.quota) quota = j.quota;
          if (x.status >= 400 || j.error || j.reason) {
            if (!error) error = claimError(j, x.status);
          }
          i += chunk.length;
          if (x.status >= 400) {
            resolve({ ok: rows.length > 0, status: x.status, rows: rows, error: error, quota: quota });
            return;
          }
          step();
        }).catch(function () {
          resolve({ ok: rows.length > 0, status: status, rows: rows, error: error || '领取失败，请稍后重试', quota: quota });
        });
      }
      step();
    });
  }
  window.v2claimItems = claimItems;
  function claimOne(it, rid) {
    var code = String((it && it.code) || '').toUpperCase();
    var wantRid = rid == null ? '' : String(rid);
    if (!code) return Promise.resolve({ ok: false, error: '没有找到该作品' });
    var req = { code: code };
    if (wantRid) req.resourceId = wantRid;
    return claimItems([req]).then(function (res) {
      var all = res.rows || [], row = null;
      for (var i = 0; i < all.length; i++) {
        var x = all[i];
        if (!x || !x.link || String(x.code || '').toUpperCase() !== code) continue;
        if (wantRid) { if (String(x.resourceId == null ? '' : x.resourceId) === wantRid) { row = x; break; } }
        else { row = x; break; }
      }
      if (!row) return { ok: false, code: code, error: res.error || '没有可用链接', status: res.status };
      return { ok: true, code: code, link: row.link, resourceId: row.resourceId == null ? '' : row.resourceId, result: res };
    });
  }
  window.v2claimOne = claimOne;
  function resourceRows(it) {
    var out = [];
    if (it && Array.isArray(it.resources)) {
      it.resources.forEach(function (r) {
        if (!r) return;
        out.push({ resourceId: r.id == null ? '' : String(r.id), name: r.name || ((it.code || '') + ' 资源'), size: Number(r.size) || 0, type: r.type || '链接', pending: !!r.pending });
      });
    }
    return out;
  }
  function primaryRow(it) {
    return { resourceId: '', name: (it && it.linkName) || ((it && it.code || '') + ' 主资源'), size: Number(it && it.size) || 0, type: (it && it.linkType) || '链接' };
  }
  function addPreflight(s) {
    var version = userscriptVersion();
    if (s.method === 'mark' || (s.method === '115' && version === 0)) return '';
    if (version === 0) return '未检测到油猴脚本，请先在下载设置里安装/更新';
    if (s.method === 'cd2' && version < 5) return 'CloudDrive2 需要更新到最新版油猴脚本';
    return '';
  }
  function targetFor(method, s) {
    if (method === 'mark') return { type: 'mark' };
    if (method === '115') return { type: '115', dir: String(s.dir115 || '').trim() };
    if (method === 'aria2') return { type: 'aria2', rpc: s.aria2.rpc, secret: s.aria2.secret, dir: s.aria2.dir };
    if (method === 'qbit') return { type: 'qbit', url: s.qbit.url, username: s.qbit.username, password: s.qbit.password, dir: s.qbit.dir, category: s.qbit.category };
    if (method === 'bitcomet') return { type: 'bitcomet', url: s.bitcomet.url, username: s.bitcomet.username, password: s.bitcomet.password, dir: s.bitcomet.dir };
    if (method === 'thunder') return { type: 'thunder' };
    if (method === 'cd2') return { type: 'cd2', url: s.cd2.url, token: s.cd2.token, username: s.cd2.username, password: s.cd2.password, dir: s.cd2.dir };
    return { type: '115', dir: '' };
  }
  window.v2dlTarget = targetFor;
  function userscriptVersion() { return parseInt(document.documentElement.dataset.ltx115 || '0', 10) || 0; }
  function scriptState() {
    var v = userscriptVersion();
    if (v >= 5) return ['已启用油猴脚本（最新）', true];
    if (v === 4) return ['已安装旧版油猴脚本 v4，建议更新（CloudDrive2 / 测试连接需要新版）', false];
    if (v > 0) return ['已安装旧版油猴脚本 v' + v + '，请更新', false];
    return ['未检测到油猴脚本', false];
  }
  window.v2sendUserRequest = function (eventName, payload, timeout) {
    return new Promise(function (resolve) {
      var id = 'req' + Date.now() + Math.random().toString(36).slice(2, 7);
      var done = false;
      function finish(res) {
        if (done) return; done = true;
        try { document.removeEventListener('ltx115:result', onRes); } catch (e) {}
        resolve(res || { ok: false, msg: '脚本未返回结果' });
      }
      function onRes(e) {
        try { var d = JSON.parse(e.detail); if (d && d.id === id) finish(d); } catch (x) {}
      }
      document.addEventListener('ltx115:result', onRes);
      try {
        var data = Object.assign({ id: id }, payload || {});
        document.dispatchEvent(new CustomEvent(eventName, { detail: JSON.stringify(data) }));
      } catch (e) { finish({ ok: false, msg: (e && e.message) || '发送失败' }); return; }
      setTimeout(function () { finish({ ok: false, msg: '脚本没有响应（是否已安装/启用油猴脚本？）' }); }, timeout || 32000);
    });
  };
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).catch(function () { fallbackCopy(t); });
    fallbackCopy(t); return Promise.resolve();
  }
  function fallbackCopy(t) {
    var ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
  }
  window.v2copyText = copyText;
  window.v2userscriptVersion = userscriptVersion;
  window.v2findItem = function (code) {
    var arr = window.__v2items || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].code === code) return arr[i];
    return null;
  };
  function historyAdd(it, via, ok, msg) {
    try {
      var a = [];
      try { a = JSON.parse(localStorage.getItem('ltx.dlHistory') || '[]') || []; } catch (e) {}
      if (!Array.isArray(a)) a = [];
      var old = null;
      for (var i = 0; i < a.length; i++) if (a[i] && a[i].code === it.code) { old = a[i]; break; }
      if (old) a = a.filter(function (x) { return x !== old; });
      var now = Date.now();
      a.unshift({
        code: it.code, at: now, ok: !!ok, via: via, msg: msg || '',
        n: old ? ((old.n || 0) + 1) : 1, first: old ? (old.first || old.at || now) : now,
        title: it.title_zh || it.title || it.code || '', link: it.link || '', cover: it.cover || ''
      });
      localStorage.setItem('ltx.dlHistory', JSON.stringify(a.slice(0, 500)));
    } catch (e) {}
  }
  window.v2historyAdd = historyAdd;
  function removeFavs(items) {
    try {
      var P = window.v2readPrefs ? window.v2readPrefs() : {};
      if (!P.unfavAfterDownload) return;
      var fa = new Set(window.v2readFavs ? window.v2readFavs() : JSON.parse(localStorage.getItem('ltx.want') || '[]'));
      items.forEach(function (it) { fa.delete(it.code); });
      if (window.v2writeFavs) window.v2writeFavs(Array.from(fa)); else localStorage.setItem('v2.favs', JSON.stringify(Array.from(fa)));
      if (window.v2syncFav) window.v2syncFav();
    } catch (e) {}
  }
  function subtitleFor(it, s, method) {
    if (!s.downloadSubtitle || ['115', 'aria2', 'cd2'].indexOf(method) < 0) return null;
    var u = String(it.subtitle || '').trim();
    if (!/^https?:/i.test(u) || !/\.srt(?:\?|#|$)/i.test(u)) return null;
    return { url: u, name: (it.code || 'video') + '.srt' };
  }
  function markItems(items) {
    items = (items || []).filter(Boolean);
    if (!items.length) return 0;
    items.forEach(function (it) { historyAdd(it, 'mark', true, ''); });
    removeFavs(items);
    if (window.__v2apply) window.__v2apply();
    return items.length;
  }
  window.v2markItems = markItems;
  function pickResource(it, cb) {
    var old = document.getElementById('v2pickWrap'); if (old) old.remove();
    var list = resourceRows(it);
    if (!list.length) { if (window.toast) toast('这个作品暂无其他可用资源'); return; }
    var rows = list.map(function (r, i) {
      var size = r.size ? (window.v2sizeStr ? window.v2sizeStr(r.size) : (r.size >= 1073741824 ? (r.size / 1073741824).toFixed(1) + 'G' : Math.round(r.size / 1048576) + 'M')) : '';
      return '<button class="v2pick-item" type="button" data-idx="' + i + '"><span class="v2pick-name">' + es(r.name) + '</span>' + (size ? '<span class="v2pick-size">' + es(size) + '</span>' : '') + '</button>';
    }).join('');
    var wrap = document.createElement('div');
    wrap.id = 'v2pickWrap'; wrap.className = 'v2dl-overlay';
    wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '选择资源');
    wrap.innerHTML = '<div class="v2dl-box" style="width:min(520px,100%)"><div class="v2dl-h"><h2>选择资源 <span class="v2dt-code">' + es(it.code || '') + '</span></h2><button class="v2dl-x" type="button" aria-label="关闭">×</button></div><p class="v2dl-note">该作品有多个资源，选择一个版本添加到下载。</p><div class="v2pick-list">' + rows + '</div></div>';
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap || (e.target.closest && e.target.closest('.v2dl-x'))) { wrap.remove(); return; }
      var b = e.target.closest && e.target.closest('.v2pick-item');
      if (b) { var idx = Number(b.dataset.idx) || 0; wrap.remove(); cb(list[idx]); }
    });
    document.body.appendChild(wrap);
  }
  function doAddItem(it, link, btn) {
    var s = readDownload();
    var method = s.method || '115';
    if (!s.chosen) {
      if (window.v2openDlGuide) window.v2openDlGuide();
      else if (window.toast) toast('未设置下载方式，请先在下载设置里选择一种方式并设为默认');
      return;
    }
    if (method === 'mark') {
      markItems([it]);
      if (window.toast) toast('已标记 ' + it.code + ' 为已下载');
      return;
    }
    var version = userscriptVersion();
    if (version === 0) {
      if (method === '115') {
        copyText(link);
        try { window.open('https://115.com/?tab=offline&mode=wangpan', '_blank', 'noopener'); } catch (e) {}
        if (window.toast) toast('未检测到油猴脚本，已复制链接并打开 115 云下载');
        return;
      }
      if (window.toast) toast('未检测到油猴脚本，请先在下载设置里安装/更新');
      return;
    }
    if (method === 'cd2' && version < 5) {
      if (window.toast) toast('CloudDrive2 需要更新到最新版油猴脚本');
      return;
    }
    if (btn && btn.dataset.busy === '1') return;
    var old = btn ? btn.textContent : '';
    if (btn) { btn.dataset.busy = '1'; btn.disabled = true; btn.textContent = '添加中…'; }
    window.v2sendUserRequest('ltx115:add', { urls: [link], target: targetFor(method, s), subtitle: subtitleFor(it, s, method) }, 32000).then(function (res) {
      if (btn) { btn.disabled = false; delete btn.dataset.busy; }
      if (res && res.ok) {
        historyAdd(it, method, true, res.msg || '');
        if (btn) { btn.textContent = '✓ 已添加'; btn.classList.add('abtn'); }
        if (window.toast) toast(it.code + ' 已添加' + (res.msg ? ('（' + res.msg + '）') : ''));
        removeFavs([it]);
        if (window.__v2apply && (window.v2readPrefs && window.v2readPrefs().hideDownloaded)) window.__v2apply();
      } else {
        var msg = (res && res.msg) || '未知错误';
        historyAdd(it, method, false, msg);
        if (btn) btn.textContent = old || '＋ 添加到下载';
        if (window.toast) toast(it.code + ' 添加失败：' + msg);
      }
    });
  }
  function doAddRow(it, row, btn) {
    var s = readDownload();
    if (!s.chosen) {
      if (window.v2openDlGuide) window.v2openDlGuide();
      else if (window.toast) toast('未设置下载方式，请先在下载设置里选择一种方式并设为默认');
      return;
    }
    if (s.method === 'mark') {
      markItems([it]);
      if (window.toast) toast('已标记 ' + it.code + ' 为已下载');
      return;
    }
    if (!itemHasLink(it)) { if (window.toast) toast('这个作品暂无链接'); return; }
    var pre = addPreflight(s);
    if (pre) { if (window.toast) toast(pre); return; }
    if (btn && btn.dataset.busy === '1') return;
    var old = btn ? btn.textContent : '';
    if (btn) { btn.dataset.busy = '1'; btn.disabled = true; btn.textContent = '领取中…'; }
    claimOne(it, row ? row.resourceId : '').then(function (res) {
      if (btn) { btn.disabled = false; delete btn.dataset.busy; btn.textContent = old || '＋ 添加到下载'; }
      if (!res.ok) { if (window.toast) toast(res.error || '领取失败，请稍后重试'); return; }
      doAddItem(it, res.link, btn);
    });
  }
  function requestAdd(it, btn) {
    if (!it) { if (window.toast) toast('没有找到该作品'); return; }
    if (!itemHasLink(it)) { if (window.toast) toast('这个作品暂无链接'); return; }
    var s = readDownload();
    if (!s.chosen) {
      if (window.v2openDlGuide) window.v2openDlGuide();
      else if (window.toast) toast('未设置下载方式，请先在下载设置里选择一种方式并设为默认');
      return;
    }
    if (s.method === 'mark') {
      markItems([it]);
      if (window.toast) toast('已标记 ' + it.code + ' 为已下载');
      return;
    }
    var pre = addPreflight(s);
    if (pre) { if (window.toast) toast(pre); return; }
    var rows = resourceRows(it);
    if (rows.length > 1 && s.askResourceOnDownload) {
      pickResource(it, function (row) { doAddRow(it, row, btn); });
    } else {
      doAddRow(it, null, btn);
    }
  }
  window.addDl = function (btn, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    if (!card) return;
    var it = window.v2findItem ? window.v2findItem(card.dataset.code) : null;
    if (!it) { if (window.toast) toast('数据加载中，请稍候'); return; }
    requestAdd(it, btn);
  };
  window.copyLink = function (btn, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var card = btn && btn.closest ? btn.closest('.v2card') : null;
    if (!card) return;
    var code = card.dataset.code || '';
    var it = window.v2findItem ? window.v2findItem(code) : null;
    if (!it) { if (window.toast) toast('数据加载中，请稍候'); return; }
    if (!itemHasLink(it)) { if (window.toast) toast('这个作品暂无链接'); return; }
    if (btn.dataset.busy === '1') return;
    var old = btn.textContent;
    btn.dataset.busy = '1'; btn.disabled = true; btn.textContent = '领取中…';
    claimOne(it, '').then(function (res) {
      btn.disabled = false; delete btn.dataset.busy; btn.textContent = old;
      if (!res.ok) { if (window.toast) toast(res.error || '领取失败，请稍后重试'); return; }
      var link = res.link;
      try {
        var __p = window.v2readPrefs ? window.v2readPrefs() : {};
        if (__p.shortEd2k && (it.linkType || card.dataset.lt) === 'ed2k' && link.indexOf('ed2k://|file|') === 0) {
          var __a = link.split('|'); var __nm = __a[2] || ''; var __m = __nm.match(/\.[A-Za-z0-9]{2,5}$/); __a[2] = code + (__m ? __m[0] : ''); link = __a.join('|');
        }
      } catch (e) {}
      copyText(link).then(function () {
        if (window.toast) toast('已复制 ' + code + ' 的' + (it.linkType || card.dataset.lt || '') + '链接');
      });
    });
  };
  window.v2batchAdd = function (items) {
    items = (items || []).filter(Boolean);
    var usable = items.filter(itemHasLink);
    if (!usable.length) { if (window.toast) toast('所选作品暂无可用链接'); return; }
    var s = readDownload();
    if (!s.chosen) { window.v2openDlGuide(); return; }
    var method = s.method || '115';
    if (method === 'mark') { var mc = markItems(usable); if (window.toast) toast('已标记 ' + mc + ' 部为已下载'); return; }
    var pre = addPreflight(s);
    if (pre) { if (window.toast) toast(pre); return; }
    var version = userscriptVersion();
    if (window.toast) toast('正在领取 ' + usable.length + ' 部资源…');
    claimItems(usable.map(function (it) { return { code: it.code }; })).then(function (res) {
      var byCode = {};
      (res.rows || []).forEach(function (row) {
        if (row && row.link) byCode[String(row.code || '').toUpperCase()] = row;
      });
      var got = usable.filter(function (it) { return byCode[String(it.code || '').toUpperCase()]; });
      if (!got.length) { if (window.toast) toast(res.error || '没有可用链接'); return; }
      var missingN = usable.length - got.length;
      var partial = missingN ? ('；' + (missingN + ' 部未领取' + (res.error ? '：' + res.error : ''))) : '';
      var urls = got.map(function (it) { return byCode[String(it.code || '').toUpperCase()].link; });
      if (version === 0) {
        if (method === '115') {
          copyText(urls.join('\n'));
          try { window.open('https://115.com/?tab=offline&mode=wangpan', '_blank', 'noopener'); } catch (e) {}
          if (window.toast) toast('未检测到油猴脚本，已复制 ' + urls.length + ' 个链接并打开 115 云下载' + partial);
          return;
        }
        if (window.toast) toast('未检测到油猴脚本，请先在下载设置里安装/更新');
        return;
      }
      if (window.toast) toast('正在添加 ' + got.length + ' 部到下载…');
      window.v2sendUserRequest('ltx115:add', { urls: urls, target: targetFor(method, s), subtitle: null }, 32000).then(function (r) {
        if (r && r.ok) {
          got.forEach(function (it) { historyAdd(it, method, true, r.msg || ''); });
          removeFavs(got);
          if (window.toast) toast('已添加 ' + got.length + ' 部' + (r.msg ? ('（' + r.msg + '）') : '') + partial);
          if (window.__v2apply && (window.v2readPrefs && window.v2readPrefs().hideDownloaded)) window.__v2apply();
        } else {
          var msg = (r && r.msg) || '未知错误';
          got.forEach(function (it) { historyAdd(it, method, false, msg); });
          if (window.toast) toast('批量添加失败：' + msg + partial);
        }
      });
    });
  };

  window.v2openDlGuide = function () {
    window.__v2dlGuide = true;
    window.v2openDl();
  };
  window.v2addByCode = function (code, btn, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var it = window.v2findItem ? window.v2findItem(code) : null;
    if (!it) { if (window.toast) toast(window.__v2ready ? '没有找到该作品' : '数据加载中，请稍候'); return; }
    requestAdd(it, btn);
  };

  // Styles (kept from previous dialog, extended with restored options / selection UI is separate).
  var s = document.createElement('style');
  s.id = 'v2dlCss';
  s.textContent =
    '.v2dl-overlay{position:fixed;inset:0;z-index:9800;background:rgba(4,5,9,.74);display:flex;align-items:center;justify-content:center;padding:20px}' +
    '.v2dl-box{width:min(560px,100%);max-height:92vh;overflow:auto;background:#181a21;border:1px solid #2b2e39;border-radius:18px;padding:22px;box-shadow:0 30px 80px rgba(0,0,0,.6);color:#e8e8ee;box-sizing:border-box}' +
    '.v2dl-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}' +
    '.v2dl-h h2{font-size:16px;margin:0;font-weight:700;color:#f2f2f5}' +
    '.v2dl-x{border:1px solid #30333d;background:#1d2028;color:#c1c3cc;border-radius:50%;width:30px;height:30px;font-size:18px;line-height:1;cursor:pointer}' +
    '.v2dl-note{font-size:12px;line-height:1.65;color:#979aa8;margin:6px 0 10px}' +
    '.v2dl-note code{color:#c1c6d4;font-family:ui-monospace,Consolas,monospace;font-size:11px}' +
    '.v2dl-status{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:12px;color:#cdd0da;background:#11131a;border:1px solid #2a2d37;border-radius:10px;padding:9px 11px;margin-bottom:10px}' +
    '.v2dl-status b{font-weight:600;color:#8fe0b0}' +
    '.v2dl-status b.off{color:#ff8a8a}' +
    '.v2dl-guide{display:flex;flex-direction:column;gap:3px;font-size:12px;color:#ffd9a0;background:#2a2114;border:1px solid #5a4420;border-radius:10px;padding:10px 12px;margin-bottom:10px;line-height:1.55}' +
    '.v2dl-guide b{font-size:13px;color:#ffc46b}' +
    '.v2dl-link{color:#7ea4ff;border:0;background:none;padding:0;font:inherit;font-size:12px;cursor:pointer;text-decoration:none}' +
    '.v2dl-link:hover{text-decoration:underline}' +
    '.v2dl-f{display:flex;flex-direction:column;gap:5px;font-size:12px;color:#b6b9c3;margin-top:10px}' +
    '.v2dl-f input,.v2dl-f select{height:38px;border-radius:9px;border:1px solid #343742;background:#111319;color:#e8e8ed;padding:0 10px;font-family:inherit;font-size:13px;outline:none;box-sizing:border-box;width:100%}' +
    '.v2dl-f input:focus,.v2dl-f select:focus{border-color:#4b7dff}' +
    '.v2dl-hint{font-size:11px;color:#7f8392;line-height:1.5}' +
    '.v2dl-row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
    '@media(max-width:560px){.v2dl-row2{grid-template-columns:1fr}}' +
    '.v2dl-group{display:none}.v2dl-group.on{display:block}' +
    '.v2dl-checks{display:flex;flex-direction:column;gap:8px;margin-top:12px}' +
    '.v2dl-checks label{display:flex;align-items:center;gap:8px;font-size:12px;color:#cdd0da;cursor:pointer}' +
    '.v2dl-checks input{width:15px;height:15px;accent-color:#ff5c7a}' +
    '.v2dl-checks small{color:#7e8290;font-size:11px}' +
    '.v2dl-testrow{display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap}' +
    '.v2dl-testmsg{font-size:12px;color:#9aa0b0}' +
    '.v2dl-testmsg.ok{color:#8fe0b0}.v2dl-testmsg.err{color:#ff8a8a}' +
    '.v2dl-actions{display:flex;align-items:center;gap:8px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap}' +
    '.v2dl-btn{height:38px;border-radius:9px;border:1px solid #383c49;background:#242731;color:#e7e8ed;padding:0 16px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}' +
    '.v2dl-btn:hover{border-color:#5a5f70}' +
    '.v2dl-btn.primary{background:#3f6fff;border-color:#3f6fff;color:#fff;font-weight:700}' +
    '.v2dl-btn.primary:hover{background:#5580ff}' +
    '.v2dl-spacer{flex:1}' +
    '.v2dl-hist{display:flex;flex-direction:column;gap:6px}' +
    '.v2dl-hi{display:flex;align-items:center;gap:10px;padding:8px 9px;background:#11131a;border:1px solid #252833;border-radius:9px}' +
    '.v2dl-hi img{width:34px;height:46px;object-fit:cover;border-radius:5px;background:#20232c;flex:0 0 34px}' +
    '.v2dl-hi .t{min-width:0;flex:1}' +
    '.v2dl-hi .code{font-size:12px;font-weight:700;color:#e8e8ee}' +
    '.v2dl-hi .sub{font-size:11px;color:#8b8e9c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}' +
    '.v2dl-badge{font-size:10px;padding:2px 6px;border-radius:999px;white-space:nowrap}' +
    '.v2dl-badge.ok{background:#143524;color:#6fe0a1}' +
    '.v2dl-badge.fail{background:#3a1c20;color:#ff8b93}' +
    '.v2dl-empty{font-size:12px;color:#8b8e9c;padding:16px 0;text-align:center}' +
    '.v2sub-ta{width:100%;min-height:180px;background:#111319;border:1px solid #343742;border-radius:10px;color:#e8e8ee;padding:10px;font:inherit;font-size:13px;line-height:1.6;resize:vertical;box-sizing:border-box;outline:none}' +
    '.v2sub-ta:focus{border-color:#4b7dff}' +
    '.v2sub-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:#8b8e9c;margin-top:6px}' +
    '.v2sub-msg{color:#ff8a8a;text-align:right}' +
    '.v2sub-msg.ok{color:#8fe0b0}' +
    '.v2pick-list{display:flex;flex-direction:column;gap:7px;max-height:50vh;overflow:auto}' +
    '.v2pick-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 12px;border-radius:9px;border:1px solid #343742;background:#111319;color:#e8e8ee;font:inherit;font-size:12px;text-align:left;cursor:pointer}' +
    '.v2pick-item:hover{border-color:#ff5c7a;background:#1d1720}' +
    '.v2pick-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.v2pick-size{color:#8b8e9c;white-space:nowrap}' +
    'html[data-theme="light"] .v2dl-box{background:#fff;border-color:#e2e5ec;color:#222}' +
    'html[data-theme="light"] .v2dl-h h2{color:#1a1a1e}' +
    'html[data-theme="light"] .v2dl-x{background:#f2f3f7;border-color:#d8dbe3;color:#555}' +
    'html[data-theme="light"] .v2dl-status{background:#f5f6f9;border-color:#e1e3e9;color:#444}' +
    'html[data-theme="light"] .v2dl-f input,html[data-theme="light"] .v2dl-f select{background:#fff;border-color:#d8dbe3;color:#222}' +
    'html[data-theme="light"] .v2dl-btn{background:#eef0f4;border-color:#d9dce3;color:#222}' +
    'html[data-theme="light"] .v2dl-hi{background:#f7f8fa;border-color:#e5e7ed}' +
    'html[data-theme="light"] .v2dl-checks label{color:#444}' +
    'html[data-theme="light"] .v2dl-hi .code{color:#1a1a1e}' +
    'html[data-theme="light"] .v2dl-note{color:#666}' +
    'html[data-theme="light"] .v2dl-note code{color:#444}' +
    'html[data-theme="light"] .v2sub-ta{background:#fff;border-color:#d8dbe3;color:#222}' +
    'html[data-theme="light"] .v2pick-item{background:#fff;border-color:#d9dce3;color:#222}';
  document.head.appendChild(s);

  function val(id) { var e = document.getElementById(id); return e ? String(e.value || '').trim() : ''; }
  function chk(id) { var e = document.getElementById(id); return !!(e && e.checked); }
  function bindClose() {
    if (window.__v2dlKey) window.removeEventListener('keydown', window.__v2dlKey);
    var fn = function (e) { if (e.key === 'Escape') window.v2dlClose(); };
    window.__v2dlKey = fn;
    window.addEventListener('keydown', fn);
  }
  window.v2dlClose = function () {
    ['v2dlWrap', 'v2dlHistWrap', 'v2pickWrap'].forEach(function (id) { var e = document.getElementById(id); if (e) e.remove(); });
    if (window.__v2dlKey) { window.removeEventListener('keydown', window.__v2dlKey); window.__v2dlKey = null; }
  };
  window.v2openDl = function (ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (document.getElementById('v2dlWrap')) { window.v2dlClose(); return; }
    var guideMode = !!window.__v2dlGuide;
    window.__v2dlGuide = false;
    window.v2dlClose();
    var oc = document.getElementById('v2chgWrap'); if (oc) oc.remove();
    var oa = document.getElementById('v2acctWrap'); if (oa) oa.remove();
    var d = readDownload();
    var st = scriptState();
    var opts = METHODS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === d.method ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('');
    var h = '<div class="v2dl-box"><div class="v2dl-h"><h2>下载设置</h2><button class="v2dl-x" type="button" aria-label="关闭" onclick="v2dlClose()">×</button></div>' +
      (guideMode ? '<div class="v2dl-guide" id="v2dlGuide"><b>请先设置下载方式</b><span>选择一种下载方式，勾选下方「设为默认下载方式」并保存；之后点「添加到下载」就会直接使用它。</span></div>' : '') +
      '<div class="v2dl-status">油猴脚本：<b class="' + (st[1] ? '' : 'off') + '">' + st[0] + '</b><span class="v2dl-spacer"></span>' +
      '<a class="v2dl-link" href="/ltx-115.user.js" download="ltx-115.user.js">下载脚本</a>' +
      '<button class="v2dl-link" type="button" onclick="v2dlCopyScript()">复制脚本代码</button>' +
      '<button class="v2dl-link" type="button" onclick="v2openDlHistory(event)">下载记录 →</button></div>' +
      '<p class="v2dl-note">受浏览器跨域限制，需由油猴脚本本地转发，链接不经过第三方。登录 115.com 后刷新本页，上方显示「已启用油猴脚本」即配置成功；首次发送若弹出跨域授权，请选「总是允许」。</p>' +
      '<label class="v2dl-f">下载方式<select id="v2dlMethod" onchange="v2dlMethodChange()">' + opts + '</select></label>' +
      '<div class="v2dl-group" data-m="mark"><p class="v2dl-note">仅在本地标记为已下载，不发起下载任务；双击「已添加」可取消标记。</p></div>' +
      '<div class="v2dl-group" data-m="115"><label class="v2dl-f">保存目录 ID（选填）<input id="v2dlDir115" placeholder="打开 115 文件夹，填地址栏 cid= 后的数字" value="' + es(d.dir115) + '"><span class="v2dl-hint">通过当前浏览器已登录的 115 账号离线下载（支持 ed2k / 磁力）</span></label></div>' +
      '<div class="v2dl-group" data-m="aria2">' +
        '<label class="v2dl-f">RPC 地址<input id="v2dlAriaRpc" value="' + es(d.aria2.rpc) + '"></label>' +
        '<div class="v2dl-row2"><label class="v2dl-f">RPC 密钥（选填）<input id="v2dlAriaSecret" value="' + es(d.aria2.secret) + '"></label><label class="v2dl-f">保存目录（选填）<input id="v2dlAriaDir" placeholder="例如 D:\\Downloads" value="' + es(d.aria2.dir) + '"></label></div>' +
        '<p class="v2dl-note">通过 aria2 下载 bt 任务，需开启 RPC（--enable-rpc）。</p></div>' +
      '<div class="v2dl-group" data-m="qbit">' +
        '<label class="v2dl-f">Web UI 地址<input id="v2dlQbitUrl" value="' + es(d.qbit.url) + '"></label>' +
        '<div class="v2dl-row2"><label class="v2dl-f">用户名<input id="v2dlQbitUser" value="' + es(d.qbit.username) + '"></label><label class="v2dl-f">密码<input id="v2dlQbitPass" type="password" value="' + es(d.qbit.password) + '"></label></div>' +
        '<div class="v2dl-row2"><label class="v2dl-f">保存目录（选填）<input id="v2dlQbitDir" placeholder="留空使用默认目录" value="' + es(d.qbit.dir) + '"></label><label class="v2dl-f">分类（选填）<input id="v2dlQbitCat" placeholder="可选" value="' + es(d.qbit.category) + '"></label></div>' +
        '<p class="v2dl-note">通过 qBittorrent 下载 bt 任务，需在设置里打开 Web UI。</p></div>' +
      '<div class="v2dl-group" data-m="bitcomet">' +
        '<label class="v2dl-f">Web UI 地址<input id="v2dlBcUrl" value="' + es(d.bitcomet.url) + '"></label>' +
        '<div class="v2dl-row2"><label class="v2dl-f">用户名<input id="v2dlBcUser" value="' + es(d.bitcomet.username) + '"></label><label class="v2dl-f">密码<input id="v2dlBcPass" type="password" value="' + es(d.bitcomet.password) + '"></label></div>' +
        '<label class="v2dl-f">保存目录（选填）<input id="v2dlBcDir" placeholder="留空则使用 BitComet 的默认下载目录" value="' + es(d.bitcomet.dir) + '"></label>' +
        '<p class="v2dl-note">在 BitComet 选项里开启 Web 界面（远程控制），默认地址 http://127.0.0.1:8080；需要油猴脚本转发。</p></div>' +
      '<div class="v2dl-group" data-m="thunder"><p class="v2dl-note">点击「添加到下载」后由本机迅雷接管，需要电脑已安装迅雷；首次会询问是否打开迅雷。支持 ed2k 和磁力链接。</p></div>' +
      '<div class="v2dl-group" data-m="cd2">' +
        '<label class="v2dl-f">服务地址<input id="v2dlCd2Url" value="' + es(d.cd2.url) + '"></label>' +
        '<label class="v2dl-f">保存目录<input id="v2dlCd2Dir" placeholder="云盘完整路径，如 /115/云下载（目录不存在将自动创建）" value="' + es(d.cd2.dir) + '"><span class="v2dl-hint">云盘完整路径，如 /115/云下载（目录不存在将自动创建）</span></label>' +
        '<label class="v2dl-f">API 令牌（推荐，选填）<input id="v2dlCd2Token" type="password" value="' + es(d.cd2.token) + '"><span class="v2dl-hint">需含离线下载权限（自动建目录/下字幕还需目录与文件写入权限）；留空则用账号密码。</span></label>' +
        '<div class="v2dl-row2"><label class="v2dl-f">用户名（未填令牌时）<input id="v2dlCd2User" value="' + es(d.cd2.username) + '"></label><label class="v2dl-f">密码（未填令牌时）<input id="v2dlCd2Pass" type="password" value="' + es(d.cd2.password) + '"></label></div>' +
        '<p class="v2dl-note">通过 CloudDrive2 离线下载到已挂载云盘（需要最新版油猴脚本）。</p></div>' +
      '<div class="v2dl-checks">' +
        '<label><input type="checkbox" id="v2dlSetDefault"' + (d.chosen ? ' checked' : '') + '> 设为默认下载方式 <small>' + (d.chosen ? '已设为默认，点「添加到下载」直接使用此方式' : '当前未设置默认方式，点「添加到下载」会先打开本设置') + '</small></label>' +
        '<label><input type="checkbox" id="v2dlAskResource"' + (d.askResourceOnDownload ? ' checked' : '') + '> 多资源下载前弹出选择 <small>影片有多个资源时，点击「添加到下载」先弹窗选择版本</small></label>' +
        '<label><input type="checkbox" id="v2dlDlSub"' + (d.downloadSubtitle ? ' checked' : '') + '> 同时下载字幕到同级目录 <small>支持 115 / aria2 / CloudDrive2</small></label>' +
      '</div>' +
      '<div class="v2dl-testrow"><button class="v2dl-btn" type="button" onclick="v2dlTest()">测试连接</button><span id="v2dlTestMsg" class="v2dl-testmsg"></span></div>' +
      '<p class="v2dl-note">配置仅保存在本地浏览器。下载由个人 115 或自建客户端执行，本站不存储、不传输任何文件；请遵守当地法规，风险自负。</p>' +
      '<div class="v2dl-actions"><button class="v2dl-btn" type="button" onclick="v2dlClose()">取消</button><button class="v2dl-btn primary" type="button" onclick="v2dlSave()">保存设置</button></div></div>';
    var wrap = document.createElement('div');
    wrap.id = 'v2dlWrap'; wrap.className = 'v2dl-overlay';
    wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '下载设置');
    wrap.innerHTML = h;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) window.v2dlClose(); });
    document.body.appendChild(wrap);
    window.v2dlMethodChange();
    bindClose();
  };
  window.v2dlMethodChange = function () {
    var el = document.getElementById('v2dlMethod'); if (!el) return;
    document.querySelectorAll('.v2dl-group').forEach(function (g) { g.classList.toggle('on', g.dataset.m === el.value); });
    var tm = document.getElementById('v2dlTestMsg'); if (tm) { tm.textContent = ''; tm.className = 'v2dl-testmsg'; }
  };
  function formSettings() {
    var d = readDownload();
    var method = val('v2dlMethod') || '115';
    if (document.getElementById('v2dlDir115')) d.dir115 = val('v2dlDir115');
    if (document.getElementById('v2dlAriaRpc')) d.aria2 = { rpc: val('v2dlAriaRpc'), secret: val('v2dlAriaSecret'), dir: val('v2dlAriaDir') };
    if (document.getElementById('v2dlQbitUrl')) d.qbit = { url: val('v2dlQbitUrl'), username: val('v2dlQbitUser'), password: val('v2dlQbitPass'), dir: val('v2dlQbitDir'), category: val('v2dlQbitCat') };
    if (document.getElementById('v2dlBcUrl')) d.bitcomet = { url: val('v2dlBcUrl'), username: val('v2dlBcUser'), password: val('v2dlBcPass'), dir: val('v2dlBcDir') };
    if (document.getElementById('v2dlCd2Url')) d.cd2 = { url: val('v2dlCd2Url'), dir: val('v2dlCd2Dir'), token: val('v2dlCd2Token'), username: val('v2dlCd2User'), password: val('v2dlCd2Pass') };
    if (document.getElementById('v2dlAskResource')) d.askResourceOnDownload = chk('v2dlAskResource');
    if (document.getElementById('v2dlDlSub')) d.downloadSubtitle = chk('v2dlDlSub');
    d.method = method; d.chosen = chk('v2dlSetDefault');
    return d;
  }
  window.v2dlSave = function () {
    try {
      var d = formSettings();
      localStorage.setItem(DOWNLOAD_KEY, JSON.stringify(d));
      if (window.toast) toast(d.chosen ? '下载设置已保存，已设为默认下载方式' : '下载设置已保存（未设为默认，点「添加到下载」前仍需设置默认方式）');
      window.v2dlClose();
    } catch (e) { if (window.toast) toast('保存失败：' + (e && e.message)); }
  };
  window.v2dlTest = function () {
    var msg = document.getElementById('v2dlTestMsg'); if (!msg) return;
    function show(t, ok) { msg.textContent = t; msg.className = 'v2dl-testmsg ' + (ok ? 'ok' : 'err'); }
    var d = formSettings();
    if (d.method === 'mark') { show('仅标记为已下载，无需测试连接', true); return; }
    if (d.method === 'thunder') { show('迅雷由本机协议唤起，无需测试连接', true); return; }
    var v = userscriptVersion();
    if (v === 0) { show('未检测到油猴脚本，请先安装并刷新页面', false); return; }
    if (d.method === 'cd2' && v < 5) { show('CloudDrive2 需要最新版油猴脚本（当前 v' + v + '）', false); return; }
    if (v < 4) { show('测试连接需要新版油猴脚本（当前 v' + v + '）', false); return; }
    show('连接中…', true);
    window.v2sendUserRequest('ltx115:test', { target: targetFor(d.method, d) }, 15000).then(function (res) {
      if (res && res.ok) show('已连接：' + (res.msg || '成功'), true);
      else show('连接失败：' + ((res && res.msg) || '未知错误'), false);
    });
  };
  window.v2dlCopyScript = function () {
    fetch('/ltx-115.user.js', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (t) {
      copyText(t).then(function () { if (window.toast) toast('已复制油猴脚本代码（' + t.length + ' 字符）'); });
    }).catch(function (e) { if (window.toast) toast('复制失败：' + (e && e.message)); });
  };
  window.v2openDlHistory = function (ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (document.getElementById('v2dlHistWrap')) { window.v2dlClose(); return; }
    window.v2dlClose();
    var oc = document.getElementById('v2chgWrap'); if (oc) oc.remove();
    var oa = document.getElementById('v2acctWrap'); if (oa) oa.remove();
    var arr = [];
    try { arr = JSON.parse(localStorage.getItem('ltx.dlHistory') || '[]') || []; } catch (e) {}
    if (!Array.isArray(arr)) arr = [];
    var viaName = { '115': '115', aria2: 'aria2', qbit: 'qBittorrent', bitcomet: 'BitComet', thunder: '迅雷', mark: '标记', cd2: 'CloudDrive2', copy: '复制链接' };
    var rows = '';
    arr.slice(0, 200).forEach(function (x) {
      var date = ''; try { date = new Date(x.at).toLocaleString('zh-CN', { hour12: false }); } catch (e) {}
      rows += '<div class="v2dl-hi">' + (x.cover ? '<img loading="lazy" src="' + es(x.cover) + '" alt="">' : '') +
        '<div class="t"><div class="code">' + es(x.code || x.title || '') + '</div><div class="sub">' + es(x.title || '') + '</div></div>' +
        '<div class="sub" style="text-align:right;white-space:nowrap">' + es(viaName[x.via] || x.via || '') + '<br>' + es(date) + '</div>' +
        '<span class="v2dl-badge ' + (x.ok ? 'ok' : 'fail') + '">' + (x.ok ? '成功' : '失败') + '</span></div>';
    });
    if (!rows) rows = '<div class="v2dl-empty">还没有下载记录。在卡片上点「添加到下载」后会出现在这里。</div>';
    var h = '<div class="v2dl-box"><div class="v2dl-h"><h2>下载记录 <span style="font-size:11px;color:#8b8e9c;font-weight:400">共 ' + arr.length + ' 条</span></h2><button class="v2dl-x" type="button" aria-label="关闭" onclick="v2dlClose()">×</button></div>' +
      '<p class="v2dl-note">记录保存在本机 <code>ltx.dlHistory</code>，最多保留 500 条；成功与失败都会记录。</p>' +
      '<div class="v2dl-hist">' + rows + '</div>' +
      '<div class="v2dl-actions"><button class="v2dl-link" type="button" onclick="v2dlClose();v2openDl(event)">← 下载设置</button><span class="v2dl-spacer"></span>' +
      (arr.length ? '<button class="v2dl-btn" type="button" onclick="v2dlClearHist()">清空记录</button>' : '') +
      '<button class="v2dl-btn primary" type="button" onclick="v2dlClose()">关闭</button></div></div>';
    var wrap = document.createElement('div');
    wrap.id = 'v2dlHistWrap'; wrap.className = 'v2dl-overlay';
    wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '下载记录');
    wrap.innerHTML = h;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) window.v2dlClose(); });
    bindClose();
    document.body.appendChild(wrap);
  };
  window.v2dlClearHist = function () {
    if (!confirm('确定清空本机下载记录？')) return;
    localStorage.removeItem('ltx.dlHistory');
    window.v2dlClose();
    window.v2openDlHistory();
  };
  window.v2sizeStr = function (b) {
    b = Number(b) || 0; if (b <= 0) return '';
    if (b >= 1073741824) return (b / 1073741824).toFixed(1) + 'G';
    if (b >= 1048576) return (b / 1048576).toFixed(0) + 'M';
    return (b / 1024).toFixed(0) + 'K';
  };
})();

/* v2 multi-select mode — restored from original site: checkbox on card, Shift range, bulk bar */
(function () {
  var S = window.__v2selState = { on: false, codes: new Set(), anchor: null };
  var css = [
    '.v2selbox{display:none;position:absolute;left:8px;top:8px;z-index:7;width:26px;height:26px;border-radius:8px;border:2px solid rgba(255,255,255,.72);background:rgba(0,0,0,.58);cursor:pointer;padding:0;align-items:center;justify-content:center}',
    'html[data-v2select="1"] .v2selbox{display:inline-flex}',
    '.v2selbox:after{content:"";width:11px;height:6px;border-left:2px solid #fff;border-bottom:2px solid #fff;transform:rotate(-45deg) translate(1px,-2px);opacity:0}',
    '.v2card.sel .v2selbox{background:#ff5c7a;border-color:#ff5c7a}',
    '.v2card.sel .v2selbox:after{opacity:1}',
    '.v2card.sel{outline:2px solid #ff5c7a;outline-offset:-2px;border-radius:10px}',
    'html[data-v2select="1"] .v2cover{cursor:pointer}',
    '.v2sel-bar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9500;display:none;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;max-width:min(1120px,calc(100vw - 24px));padding:10px 14px;border-radius:16px;border:1px solid #343746;background:rgba(20,22,29,.97);box-shadow:0 18px 50px rgba(0,0,0,.55);backdrop-filter:blur(10px);box-sizing:border-box}',
    'html[data-v2select="1"] .v2sel-bar{display:flex}',
    '.v2sel-count{font-size:13px;color:#e6e7ec;white-space:nowrap}',
    '.v2sel-count b{color:#ff8095}',
    '.v2sbtn{height:34px;padding:0 12px;border-radius:9px;border:1px solid #363948;background:#1c1f29;color:#e4e5eb;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;white-space:nowrap}',
    '.v2sbtn:hover{border-color:#4b4f62;color:#fff}',
    '.v2sbtn.primary{background:#ff5c7a;border-color:#ff5c7a;color:#fff}',
    '.v2sbtn:disabled{opacity:.42;cursor:default}',
    '.v2sbtn.done{margin-left:6px}',
    '@media(max-width:760px){.v2sel-bar{bottom:10px;padding:8px;gap:6px;border-radius:12px}.v2sbtn{height:32px;padding:0 9px;font-size:11px}}',
    'html[data-theme="light"] .v2sel-bar{background:rgba(255,255,255,.98);border-color:#dfe2e9;box-shadow:0 18px 40px rgba(0,0,0,.18)}',
    'html[data-theme="light"] .v2sel-count{color:#222}',
    'html[data-theme="light"] .v2sbtn{background:#f2f3f7;border-color:#d9dce3;color:#222}'
  ].join('');
  var st = document.createElement('style'); st.id = 'v2selCss'; st.textContent = css; document.head.appendChild(st);

  function ensureBar() {
    if (document.getElementById('v2selBar')) return;
    var bar = document.createElement('div');
    bar.id = 'v2selBar'; bar.className = 'v2sel-bar';
    bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', '多选');
    bar.innerHTML = '<span class="v2sel-count">已选 <b id="v2selCount">0</b> 部</span>' +
      '<button class="v2sbtn" type="button" data-act="pageAll" onclick="v2selPage(true)">全选本页</button>' +
      '<button class="v2sbtn" type="button" data-act="pageNone" onclick="v2selPage(false)">取消本页</button>' +
      '<button class="v2sbtn" type="button" data-act="clear" onclick="v2selClear()">清空</button>' +
      '<button class="v2sbtn primary" type="button" data-act="download" onclick="v2selDownload()">下载</button>' +
      '<button class="v2sbtn" type="button" data-act="copy" onclick="v2selCopy()">复制链接</button>' +
      '<button class="v2sbtn" type="button" data-act="mark" onclick="v2selMark()">设为已下载</button>' +
      '<button class="v2sbtn" type="button" data-act="want" id="v2selWantBtn" onclick="v2selWantToggle()">加入收藏</button>' +
      '<button class="v2sbtn" type="button" data-act="list" onclick="v2selListPick()">加入片单</button>' +
      '<button class="v2sbtn done" type="button" data-act="exit" onclick="v2selExit()">退出多选</button>';
    document.body.appendChild(bar);
  }
  function selectedItems() {
    var codes = S.codes; var out = [];
    (window.__v2items || []).forEach(function (it) { if (codes.has(it.code)) out.push(it); });
    return out;
  }
  window.v2selSelectedItems = selectedItems;
  function favSet() {
    try { return new Set(window.v2readFavs ? window.v2readFavs() : JSON.parse(localStorage.getItem('ltx.want') || '[]')); } catch (e) { return new Set(); }
  }
  function sync() {
    var on = S.on;
    document.documentElement.setAttribute('data-v2select', on ? '1' : '0');
    document.querySelectorAll('.v2card').forEach(function (c) {
      var code = c.dataset.code; var yes = S.codes.has(code);
      c.classList.toggle('sel', yes && on);
      var b = c.querySelector('.v2selbox');
      if (b) b.setAttribute('aria-label', (yes ? '取消选择 ' : '选择 ') + code);
    });
    var btn = document.querySelector('.v2quick .tool[data-q="multi"], .v2qq[data-q="multi"]');
    if (btn) {
      var lbl = btn.querySelector('span');
      if (lbl) lbl.textContent = on ? '退出多选' : '多选'; else btn.textContent = on ? '退出多选' : '多选';
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = '多选作品进行批量操作（按住 Shift 可连选）';
    }
    var bar = document.getElementById('v2selBar'); if (!bar) return;
    var n = S.codes.size;
    var cnt = document.getElementById('v2selCount'); if (cnt) cnt.textContent = String(n);
    var items = selectedItems();
    var withLinks = items.filter(itemHasLink);
    var favs = favSet();
    var allFav = n > 0 && items.every(function (it) { return favs.has(it.code); });
    var want = document.getElementById('v2selWantBtn');
    if (want) { want.textContent = allFav ? '移出收藏' : '加入收藏'; want.disabled = n === 0; }
    Array.prototype.forEach.call(bar.querySelectorAll('button[data-act]'), function (b) {
      var a = b.dataset.act;
      if (a === 'download' || a === 'copy') b.disabled = withLinks.length === 0;
      else if (a === 'mark') b.disabled = n === 0;
      else if (a === 'list') b.disabled = n === 0;
      else if (a === 'clear') b.disabled = n === 0;
      else if (a === 'pageAll' || a === 'pageNone') b.disabled = !document.querySelector('.v2card');
    });
  }
  window.v2selSync = sync;
  window.v2selMode = function (btn) {
    S.on = !S.on;
    if (!S.on) { S.codes.clear(); S.anchor = null; }
    ensureBar(); sync();
  };
  window.v2selExit = function () {
    S.on = false; S.codes.clear(); S.anchor = null; sync();
  };
  window.v2selToggle = function (ev, card) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    if (!S.on || !card) return;
    var code = card.dataset.code; if (!code) return;
    var cards = Array.prototype.slice.call(document.querySelectorAll('.v2card'));
    var idx = cards.indexOf(card);
    var makeSel = !S.codes.has(code);
    if (ev && ev.shiftKey && S.anchor != null && S.anchor !== code && idx >= 0) {
      var ai = -1;
      for (var j = 0; j < cards.length; j++) if (cards[j].dataset.code === S.anchor) { ai = j; break; }
      if (ai >= 0) {
        var lo = Math.min(ai, idx), hi = Math.max(ai, idx);
        for (var i = lo; i <= hi; i++) {
          if (makeSel) S.codes.add(cards[i].dataset.code); else S.codes.delete(cards[i].dataset.code);
        }
        S.anchor = code; sync(); return;
      }
    }
    if (makeSel) S.codes.add(code); else S.codes.delete(code);
    S.anchor = code;
    sync();
  };
  window.v2selPage = function (all) {
    document.querySelectorAll('.v2card').forEach(function (c) {
      if (all) S.codes.add(c.dataset.code); else S.codes.delete(c.dataset.code);
    });
    S.anchor = null; sync();
  };
  window.v2selClear = function () { S.codes.clear(); S.anchor = null; sync(); };
  window.v2selCopy = function () {
    var items = selectedItems().filter(itemHasLink);
    if (!items.length) { if (window.toast) toast('所选作品暂无可用链接'); return; }
    if (!window.v2claimItems) { if (window.toast) toast('下载功能还在加载中，请稍候'); return; }
    if (window.toast) toast('正在领取 ' + items.length + ' 个链接…');
    window.v2claimItems(items.map(function (it) { return { code: it.code }; })).then(function (res) {
      var urls = (res.rows || []).map(function (row) { return row && row.link; }).filter(Boolean);
      if (!urls.length) { if (window.toast) toast(res.error || '所选作品暂无可用链接'); return; }
      var partial = (res.error && urls.length < items.length) ? ('（' + urls.length + ' 个，' + res.error + '）') : '';
      window.v2copyText(urls.join('\n')).then(function () { if (window.toast) toast('已复制 ' + urls.length + ' 个链接' + partial); });
    });
  };
  window.v2selDownload = function () {
    var items = selectedItems().filter(itemHasLink);
    if (!items.length) { if (window.toast) toast('所选作品暂无可用链接'); return; }
    window.v2batchAdd(items);
  };
  window.v2selMark = function () {
    var items = selectedItems();
    if (!items.length) return;
    var n = window.v2markItems(items);
    if (window.toast) toast('已标记 ' + n + ' 部为已下载');
    sync();
  };
  window.v2selWantToggle = function () {
    var items = selectedItems();
    if (!items.length) return;
    var favs = new Set();
    try { var a = window.v2readFavs ? window.v2readFavs() : JSON.parse(localStorage.getItem('ltx.want') || '[]'); if (Array.isArray(a)) favs = new Set(a); } catch (e) {}
    var allFav = items.every(function (it) { return favs.has(it.code); });
    if (allFav) { items.forEach(function (it) { favs.delete(it.code); }); if (window.toast) toast('已将 ' + items.length + ' 部移出收藏'); }
    else { items.forEach(function (it) { favs.add(it.code); }); if (window.toast) toast('已将 ' + items.length + ' 部加入收藏'); }
    if (window.v2writeFavs) window.v2writeFavs(Array.from(favs)); else localStorage.setItem('v2.favs', JSON.stringify(Array.from(favs)));
    if (window.v2syncFav) window.v2syncFav();
    if (window.__v2apply) window.__v2apply();
    sync();
  };
  document.addEventListener('click', function (e) {
    if (document.documentElement.getAttribute('data-v2select') !== '1') return;
    var a = e.target && e.target.closest ? e.target.closest('.v2cover') : null;
    if (!a) return;
    var card = a.closest('.v2card'); if (!card) return;
    e.preventDefault(); e.stopPropagation();
    window.v2selToggle(e, card);
  }, true);
  window.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !S.on) return;
    if (document.querySelector('.v2dl-overlay, .v2chg-overlay, #v2dtWrap, #v2prefsFrame')) return;
    window.v2selExit();
  });
})();

  (function () {
    function esc(v) {
      return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
      });
    }
    function sizeStr(b) {
      b = Number(b) || 0;
      if (b <= 0) return '';
      if (b >= 1073741824) return (b / 1073741824).toFixed(1) + 'G';
      if (b >= 1048576) return (b / 1048576).toFixed(0) + 'M';
      return (b / 1024).toFixed(0) + 'K';
    }
    var style = document.createElement('style');
    style.id = 'v2dtCss';
    style.textContent =
      '.v2dt-box{width:min(880px,100%)}' +
      '.v2dt-grid{display:flex;gap:18px}' +
      '.v2dt-img{flex:0 0 300px;max-width:300px}' +
      '.v2dt-img img{width:100%;display:block;border-radius:10px;background:#0d0f14;max-height:560px;object-fit:contain}' +
      '.v2dt-info{flex:1;min-width:0}' +
      '.v2dt-title{font-size:16px;font-weight:700;line-height:1.5;color:#f0f0f4}' +
      '.v2dt-sub{font-size:12px;color:#8c8f9c;line-height:1.55;margin-top:5px}' +
      '.v2dt-actors{font-size:13px;color:#c8cbd4;margin-top:8px}' +
      '.v2dt-tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}' +
      '.v2dt-tag{font-size:11px;background:#242836;color:#aab4d0;border-radius:999px;padding:2px 8px}' +
      '.v2dt-rows{margin-top:10px;font-size:12px;line-height:1.9;color:#c2c5cf}' +
      '.v2dt-rows .k{display:inline-block;width:42px;color:#7f8494}' +
      '.v2dt-code{font-size:12px;font-weight:500;color:#8f93a3;margin-left:6px}' +
      '.v2dt-links{margin-top:8px;font-size:12px}' +
      '.v2dt-link{color:#7ea4ff;text-decoration:none}.v2dt-link:hover{text-decoration:underline}' +
      '@media(max-width:640px){.v2dt-grid{display:block}.v2dt-img{max-width:none;width:auto;margin-bottom:12px}.v2dt-img img{max-height:340px}}' +
      'html[data-theme="light"] .v2dt-title{color:#1a1a1e}' +
      'html[data-theme="light"] .v2dt-actors{color:#333}' +
      'html[data-theme="light"] .v2dt-rows{color:#333}' +
      'html[data-theme="light"] .v2dt-tag{background:#eef0f5;color:#4a5570}';
    document.head.appendChild(style);
    window.v2detailClose = function () {
      var w = document.getElementById('v2dtWrap'); if (w) w.remove();
      if (window.__v2dtKey) { window.removeEventListener('keydown', window.__v2dtKey); window.__v2dtKey = null; }
    };
    window.v2detailCardAction = function (kind) {
      var code = window.__v2detailCode; if (!code) return;
      var cards = document.querySelectorAll('.v2card'), c = null;
      for (var i = 0; i < cards.length; i++) if (cards[i].dataset.code === code) { c = cards[i]; break; }
      if (!c) return;
      var b = c.querySelector(kind === 'copy' ? '.cbtn' : '.abtn');
      if (b) b.click();
      window.v2detailClose();
    };
    window.v2openDetail = function (ev, code) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      window.v2detailClose();
      var items = window.__v2items || [], it = null;
      for (var i = 0; i < items.length; i++) if (items[i].code === code) { it = items[i]; break; }
      if (!it) { if (window.toast) toast('没有找到该作品'); return; }
      window.__v2detailCode = code;
      var gmap = (window.__v2man && window.__v2man.genres) || {};
      var gs = (it.genres || []).map(function (g) { var a = gmap[g]; return Array.isArray(a) ? a[0] : (typeof a === 'string' ? a : g); }).filter(function (g) { return g && !/^c\d+=/.test(g); });
      var tags = gs.map(function (g) { return '<span class="v2dt-tag">' + esc(g) + '</span>'; }).join('');
      var actors = (it.actors || []).join('、');
      var img = window.v2coverUrl ? window.v2coverUrl(it, 900) : (it.cover || it.shot || '');
      var sz = sizeStr(it.size);
      var rows = '';
      if (it.maker) rows += '<div><span class="k">片商</span>' + esc(it.maker) + '</div>';
      if (it.director) rows += '<div><span class="k">导演</span>' + esc(it.director) + '</div>';
      if (it.date) rows += '<div><span class="k">发行</span>' + esc(it.date) + '</div>';
      if (it.linkType || it.link) rows += '<div><span class="k">资源</span>' + esc(it.linkType || '链接') + (sz ? ' · ' + sz : '') + '</div>';
      rows += '<div><span class="k">字幕</span>' + (it.subtitle ? '有（<a target="_blank" rel="noopener" href="' + esc(it.subtitle) + '">下载 .srt</a>）' : '暂无') + '</div>';
      rows += '<div><span class="k">评分</span>★ ' + (typeof it.score === 'number' ? it.score.toFixed(2) : esc(it.score)) + '（' + (it.votes || 0) + ' 人评分）</div>';
      if (it.comments != null || it.lists != null || it.people != null) rows += '<div><span class="k">互动</span>' + (it.comments != null ? '评论 ' + it.comments : '') + (it.lists != null ? ' · 片单 ' + it.lists : '') + (it.people != null ? ' · 想看 ' + it.people : '') + '</div>';
      var links = it.url ? '<a class="v2dt-link" target="_blank" rel="noopener" href="' + esc(it.url) + '">JavDB 原页 ↗</a>' : '';
      var acts = '';
      if (itemHasLink(it)) {
        acts += '<button class="v2dl-btn primary" type="button" onclick="v2detailCardAction(\'copy\')">复制 ' + esc(it.linkType || '链接') + '</button>' +
          '<button class="v2dl-btn" type="button" onclick="v2detailCardAction(\'add\')">＋ 添加到下载</button>';
      }
      var h = '<div class="v2dl-box v2dt-box"><div class="v2dl-h"><h2>作品详情 <span class="v2dt-code">' + esc(it.code || '') + '</span></h2><button class="v2dl-x" type="button" aria-label="关闭" onclick="v2detailClose()">×</button></div>' +
        '<div class="v2dt-grid"><div class="v2dt-img">' + (img ? '<img loading="lazy" src="' + esc(img) + '" alt="">' : '') + '</div>' +
        '<div class="v2dt-info"><div class="v2dt-title">' + esc(it.title_zh || it.title || it.code || '') + '</div>' +
        (it.title && it.title !== (it.title_zh || it.title) ? '<div class="v2dt-sub">' + esc(it.title) + '</div>' : '') +
        (actors ? '<div class="v2dt-actors">' + esc(actors) + '</div>' : '') +
        (tags ? '<div class="v2dt-tags">' + tags + '</div>' : '') +
        '<div class="v2dt-rows">' + rows + '</div>' +
        '<div class="v2dt-links">' + links + '</div>' +
        '<div class="v2dl-actions">' + acts + '<button class="v2dl-btn" type="button" onclick="v2detailClose()">关闭</button></div>' +
        '</div></div></div>';
      var wrap = document.createElement('div');
      wrap.id = 'v2dtWrap'; wrap.className = 'v2dl-overlay';
      wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '作品详情');
      wrap.innerHTML = h;
      wrap.addEventListener('click', function (e) { if (e.target === wrap) window.v2detailClose(); });
      window.__v2dtKey = function (e) { if (e.key === 'Escape') window.v2detailClose(); };
      window.addEventListener('keydown', window.__v2dtKey);
      document.body.appendChild(wrap);
    };
  })();
  (function () {
    function subExtract(line) {
      line = String(line || '').trim();
      if (!line) return null;
      var s = '';
      if (/^magnet:/i.test(line)) {
        var m = line.match(/[?&]dn=([^&]+)/i);
        if (!m) return null;
        try { s = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { s = m[1]; }
      } else if (/^ed2k:/i.test(line)) {
        var parts = line.split('|');
        if (parts.length < 3) return null;
        try { s = decodeURIComponent(parts[2]); } catch (e) { s = parts[2]; }
      } else {
        return null;
      }
      var mm = s.match(/([A-Za-z0-9]{2,10})[-_ ]?(\d{2,5})/);
      if (!mm) return null;
      return { code: (mm[1] + '-' + mm[2]).toUpperCase(), link: line };
    }
    function subUpdateCount() {
      var ta = document.getElementById('v2subTa'), c = document.getElementById('v2subCnt');
      if (ta && c) c.textContent = ta.value.split(/\r?\n/).filter(function (x) { return x.trim(); }).length + ' 行';
    }
    function subClose() {
      var w = document.getElementById('v2subWrap'); if (w) w.remove();
      if (window.__v2subKey) { window.removeEventListener('keydown', window.__v2subKey); window.__v2subKey = null; }
    }
    window.v2subCount = subUpdateCount;
    window.v2subClose = subClose;
    window.v2openSubmit = function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      var old = document.getElementById('v2subWrap'); if (old) old.remove();
      var h = '<div class="v2dl-box" style="width:min(600px,100%)">' +
        '<div class="v2dl-h"><h2>提交资源</h2><button class="v2dl-x" type="button" aria-label="关闭" onclick="v2subClose()">×</button></div>' +
        '<p class="v2dl-note">提交后由管理员审核，通过了才会出现在资源库里。<br>一行一个 ed2k 或磁力链接，番号从文件名里识别，认不出的行会在结果里列出。</p>' +
        '<textarea id="v2subTa" class="v2sub-ta" placeholder="一行一个 ed2k 或磁力链接，番号从文件名里识别，认不出的行会在结果里列出"></textarea>' +
        '<div class="v2sub-row"><span id="v2subCnt">0 行</span><span class="v2sub-msg" id="v2subMsg"></span></div>' +
        '<div class="v2dl-actions"><button class="v2dl-btn" type="button" onclick="v2subClose()">取消</button><button class="v2dl-btn primary" type="button" id="v2subBtn" onclick="v2subSend()">提交</button></div>' +
        '</div>';
      var wrap = document.createElement('div');
      wrap.id = 'v2subWrap'; wrap.className = 'v2dl-overlay';
      wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', '提交资源');
      wrap.innerHTML = h;
      wrap.addEventListener('click', function (e) { if (e.target === wrap) subClose(); });
      window.__v2subKey = function (e) { if (e.key === 'Escape') subClose(); };
      window.addEventListener('keydown', window.__v2subKey);
      document.body.appendChild(wrap);
      var ta = document.getElementById('v2subTa');
      ta.addEventListener('input', subUpdateCount);
      ta.focus();
    };
    window.v2subSend = function () {
      var ta = document.getElementById('v2subTa'), msg = document.getElementById('v2subMsg'), btn = document.getElementById('v2subBtn');
      if (!ta || !msg || !btn || btn.disabled) return;
      var lines = ta.value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
      var items = [], bad = 0;
      for (var i = 0; i < lines.length; i++) { var it = subExtract(lines[i]); if (it) items.push(it); else bad++; }
      msg.className = 'v2sub-msg';
      if (!lines.length) { msg.textContent = '还没有内容'; return; }
      if (bad) { msg.textContent = '认不出链接或番号 ' + bad + ' 行，请检查后再提交'; return; }
      if (items.length > 50) { msg.textContent = '一次最多提交 50 行'; return; }
      btn.disabled = true; btn.textContent = '提交中…';
      fetch('/api/submissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: items, client: 'v2' }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j && j.ok) {
            var n = (j.data && j.data.ids && j.data.ids.length) || items.length;
            msg.className = 'v2sub-msg ok'; msg.textContent = '已提交 ' + n + ' 个链接，等待管理员审核';
            ta.value = ''; subUpdateCount();
            if (window.toast) toast('已提交 ' + n + ' 个链接，等待管理员审核');
            setTimeout(subClose, 1200);
          } else {
            msg.textContent = '提交失败：' + ((j && (j.error || j.reason || j.message)) || '未知错误');
            btn.disabled = false; btn.textContent = '提交';
          }
        })
        .catch(function () { msg.textContent = '请求失败，请稍后再试'; btn.disabled = false; btn.textContent = '提交'; });
    };
  })();
})();

/* v2 翻译：参考用户提供的 translateText 参数（Google translate-pa gtx），自动翻译当前页标题并缓存 */
(function () {
  var CACHE_KEY = 'v2.trans';
  var API = 'https://translate-pa.googleapis.com/v1/translate?params.client=gtx&dataTypes=TRANSLATION&key=AIzaSyDLEeFI5OtFBwYBIoK_jj5m32rZK5CkCXA&query.sourceLanguage=ja&query.targetLanguage=zh-CN&query.text=';
  var cache = {};
  try { var c0 = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); if (c0 && typeof c0 === 'object') cache = c0; } catch (e) {}
  var inflight = {};
  var writeTimer = 0;
  var autoActive = 0;
  function hasCJK(s) { return /[\u4e00-\u9fff]/.test(s || ''); }
  function needTrans(it) {
    if (!it || !it.title) return false;
    var zh = it.title_zh || '';
    if (zh && zh !== it.title && hasCJK(zh)) return false;
    return true;
  }
  function persistNow() { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) {} }
  function scheduleWrite() { if (writeTimer) return; writeTimer = setTimeout(function () { writeTimer = 0; persistNow(); }, 400); }
  window.v2readTransCache = function () { return cache; };
  window.v2translateText = function (text) {
    return fetch(API + encodeURIComponent(text), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
      return r.json();
    }).then(function (j) { return (j && j.translation) || ''; });
  };
  function setItemTitle(it, zh) {
    it.title_zh = zh;
    var sel = '.v2card[data-code="' + String(it.code || '').replace(/["\\]/g, '\\$&') + '"]';
    var c = document.querySelector(sel);
    if (!c) return;
    c.dataset.zh = zh;
    c.dataset.title = zh;
    try {
      c.dataset.search = [it.code, it.title, it.title_zh, (it.actors || []).join('、'), it.maker, (it.genres || []).join(' ')].join(' ').toLowerCase();
    } catch (e) {}
    var P = window.v2readPrefs ? window.v2readPrefs() : {};
    var h = c.querySelector('.title .v2titlelink') || c.querySelector('.title');
    if (h) { var t = P.origTitle ? (it.title || c.dataset.title || '') : zh; if (h.textContent !== t) h.textContent = t; }
    var im = c.querySelector('.cover img');
    if (im) im.alt = (it.code || '') + ' ' + zh;
  }
  function collect(cards) {
    var byCode = {};
    (window.__v2items || []).forEach(function (it) { byCode[it.code] = it; });
    var list = [];
    cards.forEach(function (c) {
      var it = byCode[c.dataset.code]; if (!it) return;
      if (cache[it.code]) { setItemTitle(it, cache[it.code]); return; }
      if (needTrans(it) && !inflight[it.code]) list.push(it);
    });
    return list;
  }
  function runBatch(list, onProgress, onDone) {
    var total = list.length;
    if (!total) { if (onDone) onDone(0, 0); return; }
    var done = 0, fail = 0, idx = 0;
    list.forEach(function (it) { inflight[it.code] = 1; });
    function finish(it, zh, ok) {
      if (ok && zh) { cache[it.code] = zh; setItemTitle(it, zh); done++; scheduleWrite(); }
      else { fail++; }
      delete inflight[it.code];
      if (onProgress) onProgress(done + fail, total);
      if (done + fail >= total) { persistNow(); if (onDone) onDone(done, fail); }
    }
    function worker() {
      if (idx >= total) return;
      var it = list[idx++];
      window.v2translateText(it.title).then(function (zh) {
        finish(it, zh, !!zh);
      }).catch(function () { finish(it, '', false); }).then(function () { return worker(); });
    }
    for (var w = 0; w < Math.min(6, total); w++) worker();
  }
  function setToolText(btn, text) { var s = btn.querySelector('span'); if (s) s.textContent = text; else btn.textContent = text; }
  function setAutoButton(busy) {
    var btn = document.querySelector('.v2qq[data-q="translate"], .v2quick .tool[data-q="translate"]');
    if (!btn || btn.dataset.busy === '1') return;
    setToolText(btn, busy ? '翻译中' : '翻译');
    btn.classList.toggle('on', !!busy);
  }
  window.v2autoTranslate = function () {
    if (!window.__v2items || !window.__v2items.length) return;
    var P = window.v2readPrefs ? window.v2readPrefs() : {};
    if (P.autoTranslate === false) return;
    var cards = Array.prototype.slice.call(document.querySelectorAll('.v2card'));
    var list = collect(cards);
    if (!list.length) return;
    autoActive++;
    setAutoButton(true);
    runBatch(list, null, function () {
      autoActive = Math.max(0, autoActive - 1);
      if (autoActive === 0) setAutoButton(false);
    });
  };
  window.v2translatePage = function (btn) {
    if (!btn || btn.dataset.busy === '1') return;
    if (!window.__v2items || !window.__v2items.length) {
      if (window.toast) toast('数据还在加载中，请稍等几秒再点翻译');
      return;
    }
    var cards = Array.prototype.slice.call(document.querySelectorAll('.v2card'));
    var vis = cards.filter(function (c) {
      if (!c.offsetParent) return false;
      var r = c.getBoundingClientRect();
      return r.bottom > 80 && r.top < (window.innerHeight || 900) + 160;
    });
    if (!vis.length) vis = cards.filter(function (c) { return c.offsetParent; }).slice(0, 30);
    vis = vis.slice(0, 60);
    var list = collect(vis);
    if (!list.length) {
      if (window.toast) toast(Object.keys(inflight).length ? '正在翻译中…' : '当前屏幕的标题已是中文或已翻译过');
      return;
    }
    btn.dataset.busy = '1'; btn.disabled = true; btn.classList.add('on'); setToolText(btn, '翻译中 0/' + list.length);
    runBatch(list, function (n, t) { if (btn.isConnected) setToolText(btn, '翻译中 ' + n + '/' + t); }, function (done, fail) {
      btn.disabled = false; delete btn.dataset.busy; btn.classList.remove('on'); setToolText(btn, '翻译');
      if (autoActive === 0) btn.classList.remove('on');
      if (window.toast) toast('已翻译 ' + done + ' 条' + (fail ? ('，失败 ' + fail + ' 条') : '') + '（已缓存）');
    });
  };
})();

/* 本地片单：加入片单 / 我的片单（浏览器 localStorage，片单广场联动） */
(function () {
  var KEY = 'v2.lists';
  var pickCodes = [];
  var pickTrigger = null;
  var ov = null;
  var css = [
    '.v2lm-ov{position:fixed;inset:0;z-index:9800;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.62);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);box-sizing:border-box}',
    '.v2lm-box{width:min(460px,100%);max-height:min(80vh,640px);overflow:auto;background:#17181d;border:1px solid #343746;border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,.6);padding:18px 18px 14px;color:#e8e8ec;box-sizing:border-box;font:14px/1.45 -apple-system,BlinkMacSystemFont,system-ui,"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif}',
    '.v2lm-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px}',
    '.v2lm-head h3{margin:0;font-size:16px;line-height:1.3;font-weight:700;color:#f2f2f5}',
    '.v2lm-close{width:30px;height:30px;border-radius:50%;border:1px solid #343746;background:#1c1f29;color:#c9cbd4;font-size:18px;line-height:1;cursor:pointer;font-family:inherit}',
    '.v2lm-close:hover{color:#fff;border-color:#4b4f62}',
    '.v2lm-sub{font-size:12px;color:#8f93a3;margin:4px 0 12px}',
    '.v2lm-empty{font-size:13px;color:#9a9daa;padding:8px 2px 4px}',
    '.v2lm-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:10px 12px;margin:6px 0;border-radius:12px;border:1px solid #2e3140;background:#1c1f29;color:#e6e7ed;cursor:pointer;font:inherit}',
    '.v2lm-item:hover{border-color:#4b4f62}',
    '.v2lm-item.on{border-color:#ff5c7a;background:rgba(255,92,122,.12)}',
    '.v2lm-item.part{border-color:#7a5a35;background:rgba(255,176,92,.08)}',
    '.v2lm-item .box{width:18px;height:18px;border-radius:5px;border:1px solid #4a4e60;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;font-size:12px;line-height:1;color:#fff;box-sizing:border-box}',
    '.v2lm-item.on .box{background:#ff5c7a;border-color:#ff5c7a}',
    '.v2lm-item.part .box{color:#ffb05c;border-color:#ffb05c}',
    '.v2lm-item .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.v2lm-item .cnt{font-size:11px;color:#8f93a3;white-space:nowrap}',
    '.v2lm-new{display:flex;gap:8px;margin-top:14px}',
    '.v2lm-new input{flex:1;min-width:0;height:38px;border-radius:10px;border:1px solid #343746;background:#111318;color:#e8e8ec;padding:0 12px;font:inherit;outline:none;box-sizing:border-box}',
    '.v2lm-new input:focus{border-color:#ff5c7a}',
    '.v2lm-new button,.v2lm-done{height:38px;padding:0 14px;border-radius:10px;border:1px solid #ff5c7a;background:#ff5c7a;color:#fff;font:600 13px/1 inherit;cursor:pointer;font-family:inherit}',
    '.v2lm-new button:hover,.v2lm-done:hover{filter:brightness(1.06)}',
    '.v2lm-foot{display:flex;justify-content:flex-end;margin-top:10px}',
    '.v2lm-done{background:#1c1f29;border-color:#3a3d4d;color:#e6e7ed}',
    '.v2card .list-pick.on{color:#ff6b86}',
    'html[data-theme="light"] .v2lm-box{background:#fff;color:#222;border-color:#dfe2e9}',
    'html[data-theme="light"] .v2lm-head h3{color:#111}',
    'html[data-theme="light"] .v2lm-close{background:#f2f3f7;color:#333;border-color:#d9dce3}',
    'html[data-theme="light"] .v2lm-item{background:#f5f6f9;border-color:#dfe2e9;color:#222}',
    'html[data-theme="light"] .v2lm-item .cnt,html[data-theme="light"] .v2lm-sub{color:#6b7080}',
    'html[data-theme="light"] .v2lm-new input{background:#fff;color:#222;border-color:#d9dce3}',
    'html[data-theme="light"] .v2lm-done{background:#f2f3f7;color:#222;border-color:#d9dce3}',
    '@media(max-width:640px){.v2lm-ov{padding:12px}}'
  ].join('');
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function uid() { return 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function ensureCss() { if (document.getElementById('v2lmCss')) return; var st = document.createElement('style'); st.id = 'v2lmCss'; st.textContent = css; document.head.appendChild(st); }
  window.v2ensureListCss = ensureCss;
  function readLists() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    var arr = raw && Array.isArray(raw.lists) ? raw.lists : (Array.isArray(raw) ? raw : []);
    var out = [];
    arr.forEach(function (l) {
      if (!l || !l.id || !l.name) return;
      var seen = {};
      var codes = [];
      (Array.isArray(l.codes) ? l.codes : []).forEach(function (c) { c = String(c || ''); if (c && !seen[c]) { seen[c] = 1; codes.push(c); } });
      out.push({ id: String(l.id), name: String(l.name).slice(0, 24), codes: codes, created: +l.created || Date.now(), updated: +l.updated || Date.now() });
    });
    return out;
  }
  function writeLists(lists) {
    try { localStorage.setItem(KEY, JSON.stringify({ version: 1, lists: lists, updated: Date.now() })); return true; } catch (e) { return false; }
  }
  function ensureDefaultList() {
    var lists = readLists();
    if (!lists.length) { lists = [{ id: uid(), name: '我的片单', codes: [], created: Date.now(), updated: Date.now() }]; writeLists(lists); }
    return lists;
  }
  function syncUI() {
    var lists = readLists();
    var map = {};
    lists.forEach(function (l) { l.codes.forEach(function (c) { map[c] = (map[c] || 0) + 1; }); });
    document.querySelectorAll('.v2card').forEach(function (c) {
      var b = c.querySelector('.list-pick'); if (!b) return;
      var n = map[c.dataset.code] || 0;
      b.classList.toggle('on', n > 0);
      b.setAttribute('aria-pressed', n > 0 ? 'true' : 'false');
      b.title = n > 0 ? ('已在 ' + n + ' 个片单中') : '添加到片单';
    });
  }
  function close() {
    if (!ov) return;
    var o = ov; ov = null;
    try { o.remove(); } catch (e) {}
    document.removeEventListener('keydown', onKey, true);
    if (pickTrigger && pickTrigger.focus) { try { pickTrigger.focus(); } catch (e) {} }
    pickTrigger = null;
  }
  function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }
  function toggleList(id) {
    var lists = readLists(); var L = null;
    for (var i = 0; i < lists.length; i++) if (lists[i].id === id) { L = lists[i]; break; }
    if (!L) return;
    var all = pickCodes.length > 0;
    for (var j = 0; j < pickCodes.length; j++) if (L.codes.indexOf(pickCodes[j]) < 0) { all = false; break; }
    var nm = L.name;
    if (all) L.codes = L.codes.filter(function (c) { return pickCodes.indexOf(c) < 0; });
    else pickCodes.forEach(function (c) { if (L.codes.indexOf(c) < 0) L.codes.push(c); });
    L.updated = Date.now(); writeLists(lists); renderModal(); syncUI();
    if (window.toast) toast((all ? '已从片单「' : '已加入片单「') + nm + '」' + (all ? '移除' : ''));
  }
  function createList(name) {
    var lists = readLists(); var found = null;
    for (var i = 0; i < lists.length; i++) if (lists[i].name === name) { found = lists[i]; break; }
    var isNew = false;
    if (!found) { found = { id: uid(), name: name, codes: [], created: Date.now(), updated: Date.now() }; lists.unshift(found); isNew = true; }
    var added = 0;
    pickCodes.forEach(function (c) { if (found.codes.indexOf(c) < 0) { found.codes.push(c); added++; } });
    found.updated = Date.now(); writeLists(lists); renderModal(); syncUI();
    if (window.toast) toast(isNew ? ('已新建片单「' + name + '」并加入 ' + added + ' 部') : (added ? ('已加入片单「' + name + '」 ' + added + ' 部') : ('已在片单「' + name + '」中')));
  }
  function renderModal() {
    if (!ov) return;
    var lists = readLists();
    var box = ov.querySelector('.v2lm-box');
    var sub = pickCodes.length > 1 ? ('已选 ' + pickCodes.length + ' 部作品') : ('将 ' + pickCodes[0] + ' 加入片单');
    var h = '<div class="v2lm-head"><h3>加入片单</h3><button type="button" class="v2lm-close" aria-label="关闭">×</button></div><div class="v2lm-sub">' + esc(sub) + ' · 片单保存在本机浏览器</div>';
    if (!lists.length) h += '<div class="v2lm-empty">还没有片单，在下方新建一个吧。</div>';
    lists.forEach(function (l) {
      var have = 0; pickCodes.forEach(function (c) { if (l.codes.indexOf(c) >= 0) have++; });
      var all = have === pickCodes.length && pickCodes.length > 0;
      var part = have > 0 && !all;
      h += '<button type="button" class="v2lm-item' + (all ? ' on' : (part ? ' part' : '')) + '" data-id="' + esc(l.id) + '"><span class="box">' + (all ? '✓' : (part ? '–' : '')) + '</span><span class="nm">' + esc(l.name) + '</span><span class="cnt">' + l.codes.length + ' 部' + (part ? (' · 已含 ' + have) : '') + '</span></button>';
    });
    h += '<div class="v2lm-new"><input id="v2lmName" type="text" maxlength="24" placeholder="新片单名称" aria-label="新片单名称"><button type="button" id="v2lmCreate">新建并加入</button></div><div class="v2lm-foot"><button type="button" class="v2lm-done">完成</button></div>';
    box.innerHTML = h;
    box.querySelector('.v2lm-close').addEventListener('click', close);
    box.querySelector('.v2lm-done').addEventListener('click', close);
    box.querySelectorAll('.v2lm-item').forEach(function (item) { item.addEventListener('click', function () { toggleList(item.dataset.id); }); });
    var inp = box.querySelector('#v2lmName'); var create = box.querySelector('#v2lmCreate');
    function doCreate() { var nm = (inp.value || '').trim(); if (!nm) { if (window.toast) toast('请输入片单名称'); try { inp.focus(); } catch (e) {} return; } createList(nm); }
    create.addEventListener('click', doCreate);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doCreate(); } });
    try { inp.focus(); } catch (e) {}
  }
  window.v2openListPick = function (codes, trigger) {
    pickCodes = (codes || []).filter(Boolean).map(String).filter(function (v, i, a) { return a.indexOf(v) === i; });
    if (!pickCodes.length) { if (window.toast) toast('请先选择作品'); return; }
    ensureDefaultList();
    pickTrigger = trigger || document.activeElement;
    ensureCss();
    if (ov) { renderModal(); return; }
    var o = document.createElement('div'); o.className = 'v2lm-ov'; o.id = 'v2listModal';
    var box = document.createElement('div'); box.className = 'v2lm-box'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '加入片单'); box.tabIndex = -1;
    o.appendChild(box); document.body.appendChild(o); ov = o;
    o.addEventListener('click', function (e) { if (e.target === o) close(); });
    document.addEventListener('keydown', onKey, true);
    renderModal();
  };
  window.v2readLists = readLists;
  window.v2syncListPickUI = syncUI;
  window.v2selListPick = function () {
    var items = window.v2selSelectedItems ? window.v2selSelectedItems() : [];
    if (!items.length) { if (window.toast) toast('请先选择作品'); return; }
    window.v2openListPick(items.map(function (it) { return it.code; }));
  };
  syncUI();
})();
