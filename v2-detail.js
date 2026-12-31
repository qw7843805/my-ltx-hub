/* v2 detail route: /movie/{CODE}
 * Renders the detail hero, resources, comments (same /api/comments as the original site)
 * and similar-movie recommendations. Also handles home ?q= searches and header search on detail.
 */
(function () {
  'use strict';

  var pathMatch = (location.pathname || '').match(/^\/movie\/([^\/]+)\/?$/i);
  if (!pathMatch) {
    var q0 = '';
    try { q0 = new URLSearchParams(location.search).get('q') || ''; } catch (e) {}
    if (q0) {
      var triesHome = 0;
      (function waitHome() {
        if (window.__v2ready && window.__v2items) {
          var qi = document.getElementById('v2q');
          if (qi) qi.value = q0;
          if (typeof window.v2search === 'function') window.v2search(q0);
          return;
        }
        if (++triesHome > 250) return;
        setTimeout(waitHome, 80);
      })();
    }
    return;
  }

  var routeCode = '';
  try { routeCode = decodeURIComponent(pathMatch[1]); } catch (e) { routeCode = pathMatch[1]; }
  routeCode = String(routeCode || '').toUpperCase();
  document.documentElement.setAttribute('data-route', 'detail');
  document.documentElement.setAttribute('data-detail-code', routeCode);

  // Fast path: code-index.json -> only the target chunk. The full catalog is
  // still loaded in the background by v2.js for the similar-movie section.
  var earlyItem = null;
  (function loadEarly() {
    try {
      fetch('/data/code-index.json?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
        return r.ok ? r.json() : null;
      }).then(function (idx) {
        if (!idx || !idx[routeCode]) return null;
        var u = String(idx[routeCode]);
        if (!/^https?:\/\//i.test(u)) u = '/' + u.replace(/^\.?\//, '');
        return fetch(u + (u.indexOf('?') < 0 ? '?' : '&') + 'v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
          return r.ok ? r.json() : null;
        }).then(function (cj) {
          var arr = (cj && cj.items) || [];
          for (var i = 0; i < arr.length; i++) {
            if (String(arr[i].code || '').toUpperCase() === routeCode) { earlyItem = arr[i]; break; }
          }
          return earlyItem;
        });
      }).catch(function () {});
    } catch (e) {}
  })();

  var oldSearch = window.v2search;
  window.v2search = function (v) {
    if (document.documentElement.getAttribute('data-route') === 'detail') {
      var q = String(v == null ? '' : v).trim();
    location.href = '/' + (q ? ('?q=' + encodeURIComponent(q)) : '');
      return;
    }
    if (typeof oldSearch === 'function') return oldSearch.apply(this, arguments);
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toast(msg) { if (window.toast) window.toast(msg); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmtSize(b) {
    b = num(b);
    if (b <= 0) return '';
    try { if (window.v2sizeStr) return window.v2sizeStr(b); } catch (e) {}
    return b >= 1073741824 ? (b / 1073741824).toFixed(2) + 'G' : (b / 1048576).toFixed(1) + 'M';
  }
  function fmtDateMs(ms) {
    var d = new Date(num(ms));
    if (!ms || isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDateTime(v) {
    if (!v) return '';
    var d = new Date(typeof v === 'number' ? v : String(v));
    if (isNaN(d.getTime())) return String(v);
    var now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function getClient() {
    var c = '';
    try { c = localStorage.getItem('ltx.client') || ''; } catch (e) {}
    if (!/^[a-f0-9]{32}$/i.test(c)) {
      var bytes = new Uint8Array(16);
      try {
        if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
        else for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
      } catch (e) {
        for (var j = 0; j < 16; j++) bytes[j] = Math.floor(Math.random() * 256);
      }
      c = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      try { localStorage.setItem('ltx.client', c); } catch (e2) {}
    }
    return c;
  }
  function api(url, opt) {
    opt = opt || {};
    var headers = opt.headers || {};
    headers.Accept = 'application/json';
    var body = opt.body;
    if (body && typeof body !== 'string') {
      body = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    var init = { method: opt.method || 'GET', headers: headers, credentials: 'same-origin', cache: 'no-store' };
    if (body !== undefined && body !== null) init.body = body;
    return fetch(url, init).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) {}
        if (!j || typeof j !== 'object') j = { ok: r.ok, reason: 'http_' + r.status };
        j._status = r.status;
        return j;
      });
    });
  }

  function allLinks(it) {
    var out = [];
    var arr = (it && it.links && it.links.length) ? it.links : ((it && it.link) ? [it.link] : []);
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (typeof v === 'string' && v.trim()) out.push(v.trim());
      else if (v && typeof v === 'object') {
        var u = v.url || v.link || v.magnet || v.ed2k || '';
        if (u && String(u).trim()) out.push(String(u).trim());
      }
    }
    return out;
  }
  function resourceList(it) {
    var out = [];
    if (it && Array.isArray(it.resources)) {
      it.resources.forEach(function (r) {
        if (!r) return;
        out.push({
          resourceId: r.id || '',
          url: r.link || '',
          name: r.name || ((it.code || '') + ' 资源'),
          size: num(r.size),
          type: r.type || it.linkType || '链接',
          pending: !!r.pending
        });
      });
    }
    if (!out.length) {
      var links = allLinks(it);
      for (var i = 0; i < links.length; i++) {
        var u = links[i], name = '', size = 0, type = '链接';
        if (u.indexOf('ed2k://') === 0) {
          var p = u.split('|');
          type = 'ed2k'; name = p[2] || ''; size = num(p[3]);
        } else if (u.indexOf('magnet:') === 0) {
          type = 'magnet';
          var m = u.match(/[?&]dn=([^&]+)/i);
          if (m) { try { name = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e2) { name = m[1]; } }
        } else {
          name = u.split('/').pop().split('?')[0];
        }
        out.push({ resourceId: i === 0 ? (it.linkId || '') : '', url: u, name: name || ((it.code || '') + ' 资源'), size: size, type: type });
      }
      if (!out.length && it && (it.hasLink || it.linkId || it.link)) {
        out.push({
          resourceId: it.linkId || '',
          url: it.link || '',
          name: it.linkName || ((it.code || '') + ' 资源'),
          size: num(it.size),
          type: it.linkType || '链接',
          pending: !!it.pending
        });
      }
    }
    return out;
  }
  function genreLabels(it) {
    var gm = (window.__v2man && window.__v2man.genres) || {};
    var out = [];
    (it.genres || []).forEach(function (g) {
      var v = gm[g];
      if (Array.isArray(v) && v.length) out.push(String(v[0]));
      else if (typeof v === 'string' && v) out.push(v);
    });
    return out;
  }
  function coverFor(it, w) {
    try { if (window.v2coverUrl) { var u = window.v2coverUrl(it, w); if (u) return u; } } catch (e) {}
    return (it && (it.cover || it.shot)) || '';
  }
  function titleOf(it) { return it.title_zh || it.title || it.code || ''; }
  function iconSvg(name, size, fill) {
    return '<svg data-v-225cf96a="" data-v-b9c3591b="" class="icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="' + (fill ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use data-v-225cf96a="" href="#i-' + name + '"></use></svg>';
  }
  // Pixel avatar: same hash/pattern as the original comment avatar component.
  function avatarSvg(uid) {
    var id = String(uid || 'x');
    var h = 2166136261;
    var arr = [];
    for (var r = 0; r < 3; r++) {
      var str = id + r;
      for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      arr.push(h);
    }
    var hue = arr[0] % 360;
    var bgHue = (hue + arr[2] % 40 - 20 + 360) % 360;
    var fg = 'oklch(0.72 0.14 ' + hue + ')';
    var bg = 'oklch(0.3 0.05 ' + bgHue + ')';
    var cells = [];
    for (var y = 0; y < 5; y++) {
      for (var x = 0; x < 3; x++) {
        if ((arr[1] >>> (y * 3 + x)) & 1) {
          cells.push([x, y]);
          if (x < 2) cells.push([4 - x, y]);
        }
      }
    }
    if (!cells.length) for (var yy = 0; yy < 5; yy++) cells.push([2, yy]);
    var out = '<svg data-v-78e6c012="" data-v-f295bf24="" class="avatar" width="32" height="32" viewBox="0 0 7 7" aria-hidden="true"><rect data-v-78e6c012="" width="7" height="7" fill="' + bg + '"></rect>';
    for (var ci = 0; ci < cells.length; ci++) {
      out += '<rect data-v-78e6c012="" x="' + (cells[ci][0] + 1) + '" y="' + (cells[ci][1] + 1) + '" width="1" height="1" fill="' + fg + '" shape-rendering="crispEdges"></rect>';
    }
    return out + '</svg>';
  }
  function fmtVotes(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  }
  function phParts(codeRaw) {
    var c = String(codeRaw || '');
    var d = c.lastIndexOf('-');
    return { prefix: d > 0 ? c.slice(0, d) : c, num: d > 0 ? c.slice(d + 1) : '' };
  }
  function fmtAgo(v) {
    var t = typeof v === 'number' ? v : Date.parse(String(v || ''));
    if (!t || isNaN(t)) return '';
    var d = Math.max(0, Date.now() - t);
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
    return Math.floor(d / 86400000) + ' 天前';
  }
  function addedMs(it) {
    var t = it && it.added_at;
    if (typeof t === 'number') return t;
    var p = Date.parse(String(t || ''));
    return isNaN(p) ? 0 : p;
  }
  // Same tiling math as the original ShotGallery (bx in index--Tv_3Jc3.js).
  function tilesFor(w, h) {
    w = Number(w); h = Number(h);
    if (!(w > 0 && h > 0)) return [];
    var S = 1200, top = 88, gap = 2, padX = 1.5, left = 1, minW = 3, bot = 2.5, A = 16 / 9;
    var n = w / S;
    var r = Math.round(top * n);
    var i = h - r;
    if (i < 100) return [];
    var half = w / 2;
    var slot = (w - 2 * n) / 2 / A + padX * n;
    var rows = Math.max(1, Math.round(i / slot));
    if (rows < 2 && i / w < 0.7) return [];
    var ch = i / rows;
    var l = left * n, u = minW * n, d = bot * n;
    var fw = half - l - u, fh = ch - d * 2;
    if (fw <= 20 || fh <= 20) return [];
    var tw = fw / w, ar = fw / fh;
    var out = [];
    for (var row = 0; row < rows; row++) {
      var y = (r + row * ch + d) / h;
      for (var col = 0; col < 2; col++) {
        var x = (col === 0 ? l : col * half + u) / w;
        out.push({ index: out.length, x: x, y: y, w: tw, ar: ar });
      }
    }
    return out;
  }
  function openLightbox(src, alt) {
    if (!src) return;
    var old = document.getElementById('v2dpLightbox'); if (old) old.remove();
    var ov = document.createElement('div');
    ov.id = 'v2dpLightbox';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.92);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:36px 16px;cursor:zoom-out';
    var img = document.createElement('img');
    img.src = src; img.alt = alt || '';
    img.style.cssText = 'max-width:min(1200px,100%);height:auto;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.6);display:block';
    ov.appendChild(img);
    ov.addEventListener('click', function () { ov.remove(); });
    document.body.appendChild(ov);
  }
  var galleryState = { shot: '', tiles: [], expanded: false };
  function renderGallery() {
    var host = document.getElementById('v2dpGallery');
    if (!host) return;
    var tiles = galleryState.tiles || [];
    if (!tiles.length) { host.innerHTML = '<div class="v2dp-empty">暂无预览截图。</div>'; return; }
    var shown = galleryState.expanded ? tiles : tiles.slice(0, 12);
    var html = '<div class="gal-grid">';
    for (var i = 0; i < shown.length; i++) {
      var t = shown[i];
      var full = !!t.full;
      html += '<button class="gal-tile" type="button" onclick="v2dpGalOpen(' + i + ')" aria-label="第 ' + (i + 1) + ' / ' + tiles.length + ' 张预览图">' +
        '<span class="gal-frame" style="aspect-ratio:' + (full ? (t.ar || 1.78) : t.ar) + ' / 1;">' +
        '<img src="' + esc(galleryState.shot) + '" alt="" decoding="async" referrerpolicy="no-referrer" style="' + (full ? 'width:100%;height:auto;' : ('width:' + (100 / t.w) + '%;height:auto;transform:translate3d(-' + (t.x * 100) + '%, -' + (t.y * 100) + '%, 0);')) + '"></span>' +
        '<span class="gal-badge" aria-hidden="true">' + (i + 1) + '</span>' +
        '<span class="gal-zoom" aria-hidden="true">' + iconSvg('zoomIn', 14) + '</span>' +
      '</button>';
    }
    html += '</div>';
    if (tiles.length > 12) {
      html += '<div class="gal-more-row"><button class="gal-more-btn" type="button" aria-expanded="' + (galleryState.expanded ? 'true' : 'false') + '" onclick="v2dpGalMore(this)">' + iconSvg('arrowDown', 13) + '<span>' + (galleryState.expanded ? '收起' : ('展开全部 ' + tiles.length + ' 张')) + '</span></button></div>';
    }
    host.innerHTML = html;
    host.setAttribute('data-v-d9ad5bdf', '');
    Array.prototype.forEach.call(host.querySelectorAll('*'), function (el) { el.setAttribute('data-v-d9ad5bdf', ''); });
    var cnt = document.getElementById('v2dpGalCount');
    if (cnt) cnt.textContent = String(tiles.length);
  }
  window.v2dpGalMore = function () {
    galleryState.expanded = !galleryState.expanded;
    renderGallery();
  };
  window.v2dpGalOpen = function (i) {
    openLightbox(galleryState.shot, '预览截图 ' + (i + 1));
  };
  function initGallery(it) {
    galleryState = { shot: it.shot || '', tiles: [], expanded: false };
    var host = document.getElementById('v2dpGallery');
    var cnt = document.getElementById('v2dpGalCount');
    if (!it.shot) {
      if (host) host.innerHTML = '<div class="v2dp-empty">暂无预览截图。</div>';
      if (cnt) cnt.textContent = '0';
      return;
    }
    if (host) host.innerHTML = '<div class="v2dp-loading">预览截图加载中…</div>';
    var im = new Image();
    im.onload = function () {
      var ts = tilesFor(im.naturalWidth, im.naturalHeight);
      if (!ts.length) ts = [{ index: 0, x: 0, y: 0, w: 1, ar: im.naturalWidth / (im.naturalHeight || 1), full: true }];
      galleryState.tiles = ts;
      renderGallery();
    };
    im.onerror = function () {
      if (host) host.innerHTML = '<div class="v2dp-empty">预览截图加载失败。</div>';
      if (cnt) cnt.textContent = '0';
    };
    im.referrerPolicy = 'no-referrer';
    im.src = it.shot;
  }
  function linkLine(it, u) {
    var label = u.indexOf('ed2k://') === 0 ? 'ED2K' : (u.indexOf('magnet:') === 0 ? '磁力' : '链接');
    return label;
  }

  function similarFor(target) {
    var all = window.__v2items || [];
    if (!all.length) return [];
    var t = {
      actors: Array.isArray(target.actors) ? target.actors.slice() : [],
      maker: target.maker || '',
      director: target.director || '',
      genres: Array.isArray(target.genres) ? target.genres.slice() : [],
      prefix: '', num: -1
    };
    var cm = String(target.code || '').match(/^([A-Z]+)[-_]?(\d+)/i);
    if (cm) { t.prefix = cm[1].toUpperCase(); t.num = parseInt(cm[2], 10); }
    var cand = [];
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (!c || c.code === target.code) continue;
      var score = 0;
      var ca = Array.isArray(c.actors) ? c.actors : [];
      for (var a = 0; a < t.actors.length; a++) if (ca.indexOf(t.actors[a]) >= 0) score += 5;
      if (t.maker && c.maker && c.maker === t.maker) score += 2;
      if (t.director && c.director && c.director === t.director) score += 1;
      var cg = Array.isArray(c.genres) ? c.genres : [];
      var sharedG = 0;
      for (var g = 0; g < t.genres.length; g++) if (cg.indexOf(t.genres[g]) >= 0) sharedG++;
      score += Math.min(sharedG, 6) * 1.2;
      var ccm = String(c.code || '').match(/^([A-Z]+)[-_]?(\d+)/i);
      if (ccm && t.prefix && ccm[1].toUpperCase() === t.prefix && t.num >= 0) {
        var diff = Math.abs(parseInt(ccm[2], 10) - t.num);
        if (diff > 0 && diff <= 5) score += 1.5;
        else if (diff > 5 && diff <= 30) score += 0.5;
      }
      if (score > 0) cand.push({ it: c, score: score });
    }
    cand.sort(function (x, y) {
      if (y.score !== x.score) return y.score - x.score;
      var rx = num(x.it.rawScore) || num(x.it.score), ry = num(y.it.rawScore) || num(y.it.score);
      if (ry !== rx) return ry - rx;
      return num(y.it.votes) - num(x.it.votes);
    });
    return cand.slice(0, 12).map(function (x) { return x.it; });
  }

  function simGridHtml(similar) {
    if (!similar || !similar.length) return '';
    return '<div class="v2dp-sim-grid">' + similar.map(function (c) {
      var cu = coverFor(c, 600) || c.cover || '';
      var ct = titleOf(c);
      return '<a class="v2dpsim" href="/movie/' + encodeURIComponent(c.code || '') + '"><div class="v2dpsim-thumb"><img loading="lazy" src="' + esc(cu) + '" alt="' + esc(c.code || '') + '"></div><div class="v2dpsim-body"><div class="v2dpsim-code">' + esc(c.code || '') + '</div><div class="v2dpsim-title" title="' + esc(ct) + '">' + esc(ct) + '</div></div></a>';
    }).join('') + '</div>';
  }

  var CSS = [
    'html[data-route="detail"] .ssr-layout{display:none}',
    'html[data-route="detail"] .ssr-head .v2sortgroup{display:none!important}',
    'html[data-route="detail"] .ssr-head{position:sticky;top:0;z-index:40}',
    '.v2dp{max-width:1180px;margin:0 auto;padding:22px 26px 72px;box-sizing:border-box;color:#e8e8ee}',
    '.v2dp-nav{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;font-size:13px;color:#8c90a0}',
    '.v2dp-nav a{color:#ff8fa5;text-decoration:none}',
    '.v2dp-nav a:hover{text-decoration:underline}',
    '.v2dp-hero{display:grid;grid-template-columns:minmax(250px,340px) minmax(0,1fr);gap:28px;align-items:start}',
    '.v2dp-cover{position:sticky;top:86px;background:#11131a;border:1px solid #272b36;border-radius:16px;overflow:hidden;aspect-ratio:0.72;box-shadow:0 18px 50px rgba(0,0,0,.35)}',
    '.v2dp-cover img{width:100%;height:100%;object-fit:cover;object-position:right center;display:block}',
    '.v2dp-code{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:#ff8fa5;letter-spacing:.08em;font-weight:600}',
    '.v2dp-title{font-size:27px;line-height:1.35;margin:8px 0 8px;font-weight:700;color:#f4f4f7;word-break:break-word}',
    '.v2dp-orig{font-size:13px;line-height:1.65;color:#8d93a2;margin-bottom:12px;word-break:break-word}',
    '.v2dp-chips{display:flex;flex-wrap:wrap;gap:7px;margin:12px 0 16px}',
    '.v2dp-chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:1;padding:7px 10px;border-radius:999px;background:#181b23;border:1px solid #2a2e39;color:#c9ccd6;text-decoration:none}',
    '.v2dp-chip:hover{border-color:#6c4a55;color:#ffd3dc}',
    '.v2dp-chip.score{color:#ffd479;border-color:#5a4926;background:#221d12}',
    '.v2dp-chip.warn{color:#ffbd80;border-color:#5a3d24;background:#261b12}',
    '.v2dp-actions{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0 18px}',
    '.v2dp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:38px;padding:0 16px;border-radius:10px;border:1px solid #343846;background:#1b1e27;color:#e8e8ee;font-size:13px;line-height:1;cursor:pointer;text-decoration:none;box-sizing:border-box}',
    '.v2dp-btn:hover{border-color:#ff7c93;color:#fff}',
    '.v2dp-btn.primary{background:linear-gradient(135deg,#ff5c7a,#e93b5c);border-color:#ff5c7a;color:#fff;font-weight:600}',
    '.v2dp-btn.primary:hover{filter:brightness(1.08)}',
    '.v2dp-btn:disabled{opacity:.55;cursor:not-allowed}',
    '.v2dp-btn.sm{min-height:30px;padding:0 10px;font-size:12px;border-radius:8px}',
    '.v2dp-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px 24px;margin:0;padding:15px 17px;background:#14161d;border:1px solid #252934;border-radius:14px}',
    '.v2dp-facts div{display:flex;gap:8px;font-size:13px;line-height:1.55;min-width:0}',
    '.v2dp-facts dt{flex:0 0 68px;margin:0;color:#7e8494}',
    '.v2dp-facts dd{margin:0;color:#dfe1e8;word-break:break-word;min-width:0}',
    '.v2dp-sec{margin-top:24px;background:#14161d;border:1px solid #252934;border-radius:16px;padding:20px 22px}',
    '.v2dp-sec-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap}',
    '.v2dp-sec-head h2{font-size:17px;margin:0;color:#f3f3f6;font-weight:700;display:flex;align-items:center;gap:7px}',
    '.v2dp-count{font-size:12px;color:#8e93a0;font-weight:400}',
    '.v2dp-res-list{display:flex;flex-direction:column;gap:8px}',
    '.v2dp-res{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:#181b23;border:1px solid #272b36;flex-wrap:wrap}',
    '.v2dp-res-tt{flex:0 0 auto;font-size:11px;font-weight:600;color:#ff9fb1;border:1px solid #5a3a44;border-radius:6px;padding:4px 7px;letter-spacing:.04em}',
    '.v2dp-res-name{flex:1;min-width:160px;font-size:12px;line-height:1.45;color:#cfd2dc;word-break:break-all}',
    '.v2dp-res-size{flex:0 0 auto;font-size:12px;color:#969baa}',
    '.v2dp-res-note{font-size:11px;color:#ffbd80}',
    '.v2dp-empty{font-size:13px;color:#8f94a3;line-height:1.7;padding:6px 0}',
    '.v2dp-subline{font-size:12px;color:#9aa0ae;margin-top:10px}',
    '.v2dp-subline a{color:#ff9fb1}',
    '.v2dp-sort{display:inline-flex;gap:4px;background:#101219;border:1px solid #262a34;border-radius:9px;padding:3px}',
    '.v2dp-sort button{background:none;border:0;color:#8f95a3;font-size:12px;padding:5px 12px;border-radius:7px;cursor:pointer}',
    '.v2dp-sort button.on{background:#2a1c22;color:#ff9fb1;font-weight:600}',
    '.v2dp-compose{margin:4px 0 14px}',
    '.v2dp-compose textarea{width:100%;min-height:92px;resize:vertical;box-sizing:border-box;background:#0f1117;border:1px solid #2b2f3b;border-radius:12px;color:#e8e8ee;padding:12px 14px;font-size:13px;line-height:1.65;outline:none;font-family:inherit}',
    '.v2dp-compose textarea:focus{border-color:#ff6e88;box-shadow:0 0 0 2px rgba(255,92,122,.12)}',
    '.v2dp-compose-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px;flex-wrap:wrap}',
    '.v2dp-hint{font-size:12px;color:#868c9a}',
    '.v2dp-msg{font-size:12px;line-height:1.5;margin-top:7px;min-height:16px}',
    '.v2dp-msg.err{color:#ff8a8a}',
    '.v2dp-msg.ok{color:#8fe0b0}',
    '.v2dp-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none}',
    '.v2dp-comment-list{display:flex;flex-direction:column;gap:12px;margin-top:14px}',
    '.v2dp-loading,.v2dp-c-error{font-size:13px;color:#8f94a3;padding:8px 0}',
    '.v2dp-c-error button{margin-left:8px;background:#1d2029;border:1px solid #343846;color:#dfe1e8;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:12px}',
    '.v2dp-comment{display:flex;gap:11px;padding:13px 14px;border-radius:12px;background:#181b23;border:1px solid #262a34}',
    '.v2dp-c-avatar{flex:0 0 38px;width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:#ffd3dc;background:linear-gradient(135deg,#42212b,#2a1c22);border:1px solid #5a3440;overflow:hidden}',
    '.v2dp-c-main{flex:1;min-width:0}',
    '.v2dp-c-head{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;margin-bottom:5px}',
    '.v2dp-c-head b{font-size:13px;color:#f0f0f4;font-weight:600}',
    '.v2dp-c-time{font-size:11px;color:#7d8392}',
    '.v2dp-c-body{font-size:13px;line-height:1.7;color:#d5d8e1;word-break:break-word;white-space:pre-wrap}',
    '.v2dp-c-actions{display:flex;align-items:center;gap:6px;margin-top:9px;flex-wrap:wrap}',
    '.v2dp-c-act{background:none;border:1px solid transparent;border-radius:7px;color:#8e94a3;font-size:12px;padding:4px 7px;cursor:pointer;line-height:1}',
    '.v2dp-c-act:hover{border-color:#363b49;color:#e3e5ec}',
    '.v2dp-c-act.on{color:#ff8fa5}',
    '.v2dp-c-act.danger:hover{color:#ff8a8a}',
    '.v2dp-c-act:disabled{opacity:.5;cursor:default}',
    '.v2dp-sim-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:14px}',
    '.v2dpsim{display:flex;flex-direction:column;background:#181b23;border:1px solid #272b36;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;transition:border-color .15s,transform .15s}',
    '.v2dpsim:hover{border-color:#ff6e88;transform:translateY(-1px)}',
    '.v2dpsim-thumb{width:100%;aspect-ratio:0.72;background:#0f1117;overflow:hidden}',
    '.v2dpsim-thumb img{width:100%;height:100%;object-fit:cover;object-position:right center;display:block}',
    '.v2dpsim-body{padding:9px 10px 10px}',
    '.v2dpsim-code{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#ff9fb1;letter-spacing:.03em;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.v2dpsim-title{font-size:12px;line-height:1.45;color:#d9dce5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.9em}',
    'html[data-theme="light"] .v2dp{color:#252832}',
    'html[data-theme="light"] .v2dp-cover,html[data-theme="light"] .v2dp-sec,html[data-theme="light"] .v2dp-facts{background:#fff;border-color:#e3e6ed}',
    'html[data-theme="light"] .v2dp-title{color:#1e212a}',
    'html[data-theme="light"] .v2dp-orig,html[data-theme="light"] .v2dp-nav,html[data-theme="light"] .v2dp-hint,html[data-theme="light"] .v2dp-empty{color:#6f7583}',
    'html[data-theme="light"] .v2dp-sec-head h2{color:#22252d}',
    'html[data-theme="light"] .v2dp-facts dt{color:#737987}',
    'html[data-theme="light"] .v2dp-facts dd{color:#2c303a}',
    'html[data-theme="light"] .v2dp-chip{background:#f4f5f8;border-color:#dfe2e9;color:#555b68}',
    'html[data-theme="light"] .v2dp-cover{box-shadow:0 12px 30px rgba(20,24,35,.12)}',
    'html[data-theme="light"] .v2dp-btn{background:#fff;border-color:#d9dce4;color:#333845}',
    'html[data-theme="light"] .v2dp-btn.primary{background:#ff5c7a;border-color:#ff5c7a;color:#fff}',
    'html[data-theme="light"] .v2dp-res,html[data-theme="light"] .v2dp-comment{background:#f7f8fa;border-color:#e3e6ed}',
    'html[data-theme="light"] .v2dp-c-body{color:#2d313b}',
    'html[data-theme="light"] .v2dp-c-head b{color:#1e212a}',
    'html[data-theme="light"] .v2dp-compose textarea{background:#fff;border-color:#d9dce4;color:#22252d}',
    'html[data-theme="light"] .v2dpsim{background:#f7f8fa;border-color:#e3e6ed}',
    'html[data-theme="light"] .v2dpsim-title{color:#2b2f3a}',
    'html[data-theme="light"] .v2dp-sort{background:#f2f3f6;border-color:#e0e3ea}',
    'html[data-theme="light"] .v2dp-sort button.on{background:#fff;color:#d93858}',
    '@media(max-width:820px){.v2dp{padding:16px 14px 54px}.v2dp-hero{grid-template-columns:1fr;gap:18px}.v2dp-cover{position:static;max-width:300px;margin:0 auto;width:100%}.v2dp-title{font-size:21px}.v2dp-facts{grid-template-columns:1fr}.v2dp-sec{padding:16px 14px}}'
  ].join('\n');
  if (!document.getElementById('v2dpCss')) {
    var stEl = document.createElement('style');
    stEl.id = 'v2dpCss';
    stEl.textContent = CSS;
    document.head.appendChild(stEl);
  }

  var root = null;
  var current = null;

  function renderMissing(message) {
    document.title = routeCode + ' 未找到 · Jasna-LTX 资源库';
    if (!root) {
      root = document.createElement('div');
      root.id = 'v2dpHost';
      (document.querySelector('.ssr-app') || document.body).appendChild(root);
    }
    root.innerHTML = '<section class="v2dp"><div class="v2dp-nav"><a href="/">← 返回资源库</a><span>' + esc(routeCode) + '</span></div>' +
      '<div class="v2dp-sec"><div class="v2dp-empty">' + esc(message || '没有找到这个作品，可能已下架或番号有误。') + '</div>' +
        '<div style="margin-top:14px"><a class="v2dp-btn" href="/">返回资源库</a></div></div></section>';
  }

  function factsHtml(it) {
    var rows = [];
    function add(k, v) { if (v === undefined || v === null || v === '') return; rows.push('<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>'); }
    add('番号', it.code);
    add('片商', it.maker);
    if (it.director) add('导演', it.director);
    add('发行日期', it.date);
    add('入库时间', fmtDateMs(it.added_at));
    if (num(it.votes)) add('评分', (num(it.score) ? num(it.score).toFixed(2) : '—') + '（' + num(it.votes).toLocaleString() + ' 人评分）');
    else if (num(it.score)) add('评分', num(it.score).toFixed(2));
    var res = resourceList(it);
    if (res.length) add('资源数量', res.length + ' 个' + (it.linkType ? '（' + (it.linkType === 'ed2k' ? 'ed2k' : (it.linkType === 'magnet' ? '磁力' : it.linkType)) + '）' : ''));
    if (num(it.size)) add('文件大小', fmtSize(it.size));
    if (it.pending) add('状态', '待确认');
    if (it.missing) add('状态', '资料缺失');
    return rows.join('');
  }

  function renderPageOld(it) {
    current = it;
    document.title = (it.code ? it.code + ' · ' : '') + (titleOf(it).slice(0, 48) || '详情') + ' - Jasna-LTX 资源库';
    var title = titleOf(it);
    var orig = (it.title && it.title_zh && it.title !== it.title_zh) ? it.title : '';
    var chips = [];
    if (num(it.score)) chips.push('<span class="v2dp-chip score">★ ' + num(it.score).toFixed(2) + '</span>');
    if (it.date) chips.push('<span class="v2dp-chip">' + esc(it.date) + '</span>');
    if (it.maker) chips.push('<span class="v2dp-chip">' + esc(it.maker) + '</span>');
    if (it.pending) chips.push('<span class="v2dp-chip warn">待确认</span>');
    var actors = Array.isArray(it.actors) ? it.actors : [];
    var gl = genreLabels(it);
    var actorsHtml = actors.map(function (a) { return '<a class="v2dp-chip" href="/v2?q=' + encodeURIComponent(a) + '" title="搜索演员">' + esc(a) + '</a>'; }).join('');
    var genresHtml = gl.map(function (g) { return '<span class="v2dp-chip">' + esc(g) + '</span>'; }).join('');
    var cover = coverFor(it, 900) || it.cover || it.shot || '';
    var fallback = it.cover || it.shot || '';
    var resList = resourceList(it);
    var resHtml = resList.length ? resList.map(function (r, i) {
      return '<div class="v2dp-res"><span class="v2dp-res-tt">' + esc(r.type) + '</span><span class="v2dp-res-name">' + esc(r.name) + (r.pending ? ' <span class="v2dp-res-note">待确认</span>' : '') + '</span>' + (r.size ? '<span class="v2dp-res-size">' + esc(fmtSize(r.size)) + '</span>' : '') + (r.url ? '<button type="button" class="v2dp-btn sm" data-ri="' + i + '">复制</button>' : '') + '</div>';
    }).join('') : '<div class="v2dp-empty">这个条目暂时没有可用资源链接。</div>';
    var sub = '';
    if (it.subtitle && /^https?:\/\//i.test(String(it.subtitle))) sub = '<div class="v2dp-subline">字幕：<a href="' + esc(it.subtitle) + '" target="_blank" rel="noopener">下载字幕</a></div>';
    var linksSmall = '';
    if (it.url && /^https?:\/\//i.test(String(it.url))) linksSmall += '<a class="v2dp-btn sm" href="' + esc(it.url) + '" target="_blank" rel="noopener">JavDB 页面</a>';
    var catalogReady = !!(window.__v2ready && window.__v2items && window.__v2items.length > 1);
    var similar = catalogReady ? similarFor(it) : [];
    var simHtml = similar.length ? simGridHtml(similar) : (catalogReady ? '<div class="v2dp-empty">暂无相似推荐。</div>' : '<div class="v2dp-loading" id="v2dpSimLoading">相似推荐加载中…</div>');

    var html = '<section class="v2dp" id="v2dpPage">' +
    '<div class="v2dp-nav"><a href="/">← 返回资源库</a><span>' + esc(routeCode) + '</span></div>' +
      '<div class="v2dp-hero">' +
        '<div class="v2dp-cover"><img id="v2dpCover" src="' + esc(cover) + '" alt="' + esc(it.code || '') + '"' + (fallback ? ' data-fb="' + esc(fallback) + '"' : '') + '></div>' +
        '<div class="v2dp-info">' +
          '<div class="v2dp-code">' + esc(it.code || '') + '</div>' +
          '<h1 class="v2dp-title">' + esc(title) + '</h1>' +
          (orig ? '<div class="v2dp-orig">' + esc(orig) + '</div>' : '') +
          '<div class="v2dp-chips">' + chips.join('') + '</div>' +
          '<div class="v2dp-actions">' +
            '<button type="button" class="v2dp-btn primary" id="v2dpAdd">＋ 添加到下载</button>' +
            '<button type="button" class="v2dp-btn" id="v2dpCopyLink">复制链接</button>' +
            '<button type="button" class="v2dp-btn" id="v2dpCopyCode">复制番号</button>' +
            linksSmall +
          '</div>' +
          '<dl class="v2dp-facts">' + factsHtml(it) + '</dl>' +
          (actors.length ? '<div style="margin-top:16px"><div style="font-size:12px;color:#7e8494;margin-bottom:7px">演员</div><div class="v2dp-chips" style="margin:0">' + actorsHtml + '</div></div>' : '') +
          (gl.length ? '<div style="margin-top:14px"><div style="font-size:12px;color:#7e8494;margin-bottom:7px">类别</div><div class="v2dp-chips" style="margin:0">' + genresHtml + '</div></div>' : '') +
        '</div>' +
      '</div>' +
      '<section class="v2dp-sec" id="v2dpResources"><div class="v2dp-sec-head"><h2>资源下载 <span class="v2dp-count">' + resList.length + '</span></h2></div><div class="v2dp-res-list">' + resHtml + '</div>' + sub + '</section>' +
      '<section class="v2dp-sec v2dp-comments" id="v2dpCommentsSec">' +
        '<div class="v2dp-sec-head"><h2>评论 <span class="v2dp-count" id="v2dpCommentCount">0</span></h2><div class="v2dp-sort" id="v2dpSort"><button type="button" data-sort="hot" class="on">最热</button><button type="button" data-sort="new">最新</button></div></div>' +
        '<div class="v2dp-compose">' +
          '<textarea id="v2dpCommentInput" maxlength="500" placeholder="友善交流，理性发言…（最多 500 字，禁止发布链接）" aria-label="发表评论"></textarea>' +
          '<input id="v2dpHp" class="v2dp-hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<div class="v2dp-compose-foot"><span class="v2dp-hint" id="v2dpCommentHint">0 / 500 · Ctrl + Enter 发送</span><button type="button" class="v2dp-btn primary" id="v2dpCommentSend">发表</button></div>' +
          '<div class="v2dp-msg" id="v2dpCommentMsg"></div>' +
        '</div>' +
        '<div class="v2dp-comment-list" id="v2dpCommentList"><div class="v2dp-loading">评论加载中…</div></div>' +
      '</section>' +
      '<section class="v2dp-sec" id="v2dpSimilarSec"><div class="v2dp-sec-head"><h2>相似影片 <span class="v2dp-count">' + (catalogReady ? similar.length : '…') + '</span></h2></div>' + simHtml + '</section>' +
      '</section>';

    if (!root) {
      root = document.createElement('div');
      root.id = 'v2dpHost';
      (document.querySelector('.ssr-app') || document.body).appendChild(root);
    }
    root.innerHTML = html;

    var coverImg = document.getElementById('v2dpCover');
    if (coverImg) {
      coverImg.addEventListener('error', function () {
        var fb = coverImg.getAttribute('data-fb');
        if (fb && coverImg.getAttribute('data-fb') !== 'used') {
          coverImg.setAttribute('data-fb', 'used');
          coverImg.src = fb;
        }
      });
    }
    var addBtn = document.getElementById('v2dpAdd');
    if (addBtn) addBtn.addEventListener('click', function (ev) {
      if (window.v2addByCode) window.v2addByCode(it.code, addBtn, ev);
      else if (window.toast) toast('下载功能还在加载中，请稍候');
    });
    var copyLinkBtn = document.getElementById('v2dpCopyLink');
    if (copyLinkBtn) copyLinkBtn.addEventListener('click', function () {
      var u = resList.length ? resList[0].url : '';
      if (!u) { toast('这个作品暂无链接'); return; }
      if (window.v2copyText) window.v2copyText(u).then(function () { toast('已复制 ' + it.code + ' 的链接'); });
      else toast('复制功能不可用');
    });
    var copyCodeBtn = document.getElementById('v2dpCopyCode');
    if (copyCodeBtn) copyCodeBtn.addEventListener('click', function () {
      if (window.v2copyText) window.v2copyText(it.code).then(function () { toast('已复制番号 ' + it.code); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('#v2dpResources button[data-ri]'), function (b) {
      b.addEventListener('click', function () {
        var r = resList[parseInt(b.getAttribute('data-ri'), 10)];
        if (!r || !r.url) return;
        if (window.v2copyText) window.v2copyText(r.url).then(function () { toast('已复制资源链接'); });
      });
    });
    initComments();
  }

  function refreshSimilarOld() {
    if (!current) return;
    var sec = document.getElementById('v2dpSimilarSec');
    if (!sec) return;
    var similar = similarFor(current);
    sec.innerHTML = '<div class="v2dp-sec-head"><h2>相似影片 <span class="v2dp-count">' + similar.length + '</span></h2></div>' + (similar.length ? simGridHtml(similar) : '<div class="v2dp-empty">暂无相似推荐。</div>');
  }
  function watchCatalog() {
    (function tick() {
      if (window.__v2ready && window.__v2items && window.__v2items.length > 1) { refreshSimilar(); return; }
      setTimeout(tick, 150);
    })();
  }

  window.v2dpActorSearch = function (btn) {
    var name = btn && btn.getAttribute('data-actor') || '';
    if (name) location.href = '/?q=' + encodeURIComponent(name);
  };
  window.v2dpActorPref = function (ev, btn, kind) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    var name = btn && btn.getAttribute('data-actor') || '';
    if (!name) return;
    if (kind === 'block') {
      if (window.v2requestBlockActor) window.v2requestBlockActor(name);
    } else {
      if (window.v2actorFavToggle) window.v2actorFavToggle(name);
    }
  };
  function simCardsHtml(similar) {
    if (!similar || !similar.length) return '';
    if (window.v2cardHtml) return similar.map(function (c) { return window.v2cardHtml(c); }).join('');
    return simGridHtml(similar);
  }
  function renderPage(it) {
    current = it;
    var code = String(it.code || routeCode || '');
    var title = titleOf(it);
    var orig = (it.title && it.title_zh && it.title !== it.title_zh) ? it.title : '';
    document.title = (code ? code + ' · ' : '') + (title.slice(0, 48) || '详情') + ' - Jasna-LTX 资源库';
    var cover = coverFor(it, 900) || it.cover || it.shot || '';
    var fallback = it.cover || it.shot || '';
    var actors = Array.isArray(it.actors) ? it.actors : [];
    var resList = resourceList(it);
    var score = num(it.score), votes = num(it.votes), raw = it.rawScore;
    var added = addedMs(it);
    var favs = [], actFavs = [], actBlocks = [], dismissed = [];
    try { favs = window.v2readFavs ? window.v2readFavs() : JSON.parse(localStorage.getItem('ltx.want') || '[]'); } catch (e) {}
    try { actFavs = window.v2readActorFavs ? window.v2readActorFavs() : JSON.parse(localStorage.getItem('v2.actorFavs') || '[]'); } catch (e) {}
    try { actBlocks = window.v2readBlockedActors ? window.v2readBlockedActors() : JSON.parse(localStorage.getItem('v2.actorBlocks') || '[]'); } catch (e) {}
    try { dismissed = window.v2readDismissed ? window.v2readDismissed() : JSON.parse(localStorage.getItem('ltx.dismiss') || '[]'); } catch (e) {}
    if (!Array.isArray(favs)) favs = [];
    if (!Array.isArray(actFavs)) actFavs = [];
    if (!Array.isArray(actBlocks)) actBlocks = [];
    if (!Array.isArray(dismissed)) dismissed = [];
    var favOn = favs.indexOf(code) >= 0;
    var ph = phParts(code);
    var scoreTip = '综合分结合人数、入库时间、状态、评论热度与片单收录（待确认降权）。';
    if (raw != null) scoreTip += 'javdb 原始 ' + (typeof raw === 'number' ? raw.toFixed(2) : raw) + ' 分（' + votes + ' 人）';
    var actorsHtml = actors.map(function (a) {
      var first = String(a || '').slice(0, 1);
      var normA = window.v2normActorName ? window.v2normActorName(a) : a;
      var isFav = actFavs.indexOf(normA) >= 0;
      var isBlock = actBlocks.indexOf(normA) >= 0;
      var blkLab = (isBlock ? '取消屏蔽 ' : '屏蔽 ') + a;
      var favLab = (isFav ? '取消收藏 ' : '收藏 ') + a;
      return '<span class="actor-chip' + (isFav ? ' fav' : '') + (isBlock ? ' blocked' : '') + '" data-v-b9c3591b="">' +
        '<button class="actor-chip-main" data-v-b9c3591b="" type="button" lang="ja" data-actor="' + esc(a) + '" onclick="v2dpActorSearch(this)">' +
          '<span data-v-d988f14f="" data-v-b9c3591b="" class="avatar" aria-hidden="true" style="width:22px;height:22px;font-size:10px;"><span data-v-d988f14f="" lang="ja">' + esc(first) + '</span></span>' +
          '<span data-v-b9c3591b="">' + esc(a) + '</span>' +
        '</button>' +
        '<button class="actor-chip-act block' + (isBlock ? ' on' : '') + '" data-v-b9c3591b="" type="button" aria-pressed="' + (isBlock ? 'true' : 'false') + '" title="' + esc(blkLab) + '" aria-label="' + esc(blkLab) + '" data-actor="' + esc(a) + '" onclick="v2dpActorPref(event,this,\'block\')">' + iconSvg('ban', 13) + '</button>' +
        '<button class="actor-chip-act fav' + (isFav ? ' on' : '') + '" data-v-b9c3591b="" type="button" aria-pressed="' + (isFav ? 'true' : 'false') + '" title="' + esc(favLab) + '" aria-label="' + esc(favLab) + '" data-actor="' + esc(a) + '" onclick="v2dpActorPref(event,this,\'fav\')">' + iconSvg('star', 13) + '</button>' +
      '</span>';
    }).join('');
    var resBtns = '';
    for (var ri = 0; ri < resList.length; ri++) {
      var rr = resList[ri];
      resBtns += '<button class="res-btn" data-v-b9c3591b="" type="button" data-ri="' + ri + '">' + iconSvg('download', 14) + '<span>复制 ' + esc(rr.type) + (rr.size ? ' · ' + esc(fmtSize(rr.size)) : '') + '</span></button>';
    }
    var actionRes = resList.length ? '<div class="resource-acts" data-v-b9c3591b="">' + resBtns + '</div>' : '<p class="resource-empty" data-v-b9c3591b="">暂无可用下载链接</p>';
    var subLink = '';
    if (it.subtitle && /^https?:\/\//i.test(String(it.subtitle))) subLink = '<a class="q-btn q-secondary" data-v-b9c3591b="" href="' + esc(it.subtitle) + '" target="_blank" rel="noopener noreferrer" download="">' + iconSvg('download', 14) + '<span data-v-b9c3591b="">下载字幕</span></a>';
    var javdbLink = '';
    if (it.url && /^https?:\/\//i.test(String(it.url))) javdbLink = '<a class="q-btn q-secondary" data-v-b9c3591b="" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + iconSvg('external', 14) + '<span data-v-b9c3591b="">JavDB 页面</span></a>';
    var metaFacts = '';
    if (actors.length) {
      metaFacts += '<div class="fact-item fact-actors" data-v-b9c3591b=""><dt data-v-b9c3591b="">' + iconSvg('users', 13) + '<span data-v-b9c3591b="">演员</span></dt><dd class="actor-chips" data-v-b9c3591b="">' + actorsHtml + '</dd></div>';
    }
    if (it.date) metaFacts += '<div class="fact-item" data-v-b9c3591b=""><dt data-v-b9c3591b="">' + iconSvg('calendar', 13) + '<span data-v-b9c3591b="">发行日期</span></dt><dd class="tabular" data-v-b9c3591b="">' + esc(it.date) + '</dd></div>';
    if (it.maker) metaFacts += '<div class="fact-item" data-v-b9c3591b=""><dt data-v-b9c3591b="">' + iconSvg('layers', 13) + '<span data-v-b9c3591b="">片商</span></dt><dd data-v-b9c3591b=""><button class="meta-link" data-v-b9c3591b="" type="button" lang="ja" title="筛选片商：' + esc(it.maker) + '" data-maker="' + esc(it.maker) + '" onclick="v2makerFilter(event,this)">' + esc(it.maker) + '</button></dd></div>';
    if (it.director) metaFacts += '<div class="fact-item" data-v-b9c3591b=""><dt data-v-b9c3591b="">' + iconSvg('user', 13) + '<span data-v-b9c3591b="">导演</span></dt><dd data-v-b9c3591b=""><button class="meta-link" data-v-b9c3591b="" type="button" lang="ja" title="搜索导演「' + esc(it.director) + '」" onclick="location.href=\'/?q=\'+encodeURIComponent(this.textContent)">' + esc(it.director) + '</button></dd></div>';
    var catalogReady = !!(window.__v2ready && window.__v2items && window.__v2items.length > 1);
    var similar = catalogReady ? similarFor(it) : [];
    var simHtml = catalogReady ? (similar.length ? simCardsHtml(similar) : '<div class="v2dp-empty">暂无相似推荐。</div>') : '<div class="v2dp-loading" id="v2dpSimLoading">相似推荐加载中…</div>';
    var addedIso = added ? new Date(added).toISOString() : '';
    var html = '<div class="layout subpage" data-v-8a2a0759="" id="v2dpPage"><div class="main" data-v-8a2a0759="">' +
      '<article class="detail-page" data-v-b9c3591b="">' +
      '<div class="detail-nav" data-v-b9c3591b=""><div class="nav-left" data-v-b9c3591b=""><button class="pill-btn back-btn" data-v-b9c3591b="" type="button" onclick="location.href=\'/\'">' + iconSvg('chevronLeft', 15) + '<span data-v-b9c3591b="">返回</span></button></div></div>' +
      '<section class="detail-hero" data-v-b9c3591b="">' +
        '<div class="hero-media" data-v-b9c3591b=""><div class="poster" data-v-b9c3591b="">' +
          '<div class="ph" data-v-b9c3591b="" aria-hidden="true"><span data-v-b9c3591b="">' + esc(ph.prefix) + '</span><b data-v-b9c3591b="">' + esc(ph.num) + '</b></div>' +
          '<button class="poster-btn" data-v-b9c3591b="" type="button" id="v2dpCoverBtn" aria-label="查看 ' + esc(code) + ' 封面">' +
            '<img id="v2dpCover" data-v-b9c3591b="" src="' + esc(cover) + '" alt="' + esc(title) + '" referrerpolicy="no-referrer" class="in"' + (fallback ? ' data-fb="' + esc(fallback) + '"' : '') + '>' +
            '<span class="zoom-cue" data-v-b9c3591b="" aria-hidden="true">' + iconSvg('zoomIn', 13) + '<span data-v-b9c3591b="">放大封面</span></span>' +
          '</button>' +
        '</div></div>' +
        '<div class="hero-info" data-v-b9c3591b="">' +
          '<header class="info-head" data-v-b9c3591b="">' +
            '<h1 class="detail-title" data-v-b9c3591b="" lang="ja">' + esc(title) + '</h1>' +
            (orig ? '<p class="orig-title" data-v-b9c3591b="" lang="ja">' + esc(orig) + '</p>' : '') +
            '<div class="signal-row" data-v-b9c3591b="">' +
              '<button class="code-pill" data-v-b9c3591b="" type="button" id="v2dpCopyCode" title="复制番号" aria-label="复制番号 ' + esc(code) + '"><span data-v-b9c3591b="">' + esc(code) + '</span>' + iconSvg('copy', 12) + '</button>' +
              (score ? '<span class="score-pill" data-v-b9c3591b="" title="' + esc(scoreTip) + '">' + iconSvg('star', 13, true) + '<b data-v-b9c3591b="">' + score.toFixed(2) + '</b>' + (votes ? '<small data-v-b9c3591b="">' + esc(fmtVotes(votes)) + '</small>' : '') + '</span>' : '') +
              '<button class="signal signal-btn" data-v-b9c3591b="" type="button" onclick="document.getElementById(\'detail-comments\').scrollIntoView({behavior:\'smooth\'})">' + iconSvg('message', 13) + '<span data-v-b9c3591b="" id="v2dpCmtSignal">0 条评论</span></button>' +
              (added ? '<span class="signal" data-v-b9c3591b="">' + iconSvg('clock', 13) + '<time data-v-a23912e4="" data-v-b9c3591b="" class="compact" datetime="' + esc(addedIso) + '">' + esc(fmtAgo(added)) + '</time></span>' : '') +
            '</div>' +
          '</header>' +
          '<div class="action-dock" data-v-b9c3591b="">' +
            actionRes +
            '<div class="quick-acts" data-v-b9c3591b="" id="v2dpQuickActs">' +
              '<button class="q-btn" data-v-b9c3591b="" type="button" id="v2dpFav" aria-pressed="' + (favOn ? 'true' : 'false') + '">' + iconSvg('heart', 14) + '<span data-v-b9c3591b="">' + (favOn ? '已收藏' : '加入收藏') + '</span></button>' +
              '<button class="q-btn" data-v-b9c3591b="" type="button" id="v2dpAdd">' + iconSvg('download', 14) + '<span data-v-b9c3591b="">添加到下载</span></button>' +
              '<button class="q-btn" data-v-b9c3591b="" type="button" onclick="location.href=\'/playlist\'" aria-haspopup="dialog">' + iconSvg('listPlus', 14) + '<span data-v-b9c3591b="">添加到片单</span></button>' +
              '<button class="q-btn" data-v-b9c3591b="" type="button" id="v2dpQuickShot">' + iconSvg('eye', 14) + '<span data-v-b9c3591b="">查看截图</span></button>' +
              '<button class="q-btn q-more-toggle" data-v-b9c3591b="" type="button" id="v2dpMoreToggle" aria-expanded="false" aria-label="更多操作">' + iconSvg('more', 15) + '</button>' +
              '<button class="q-btn q-secondary" data-v-b9c3591b="" type="button" id="v2dpQuickSimilar">' + iconSvg('compass', 14) + '<span data-v-b9c3591b="">相似影片</span></button>' +
              '<button class="q-btn q-secondary q-dismiss" data-v-b9c3591b="" type="button" id="v2dpDismiss" aria-pressed="' + (dismissed.indexOf(code) >= 0 ? 'true' : 'false') + '" title="' + (dismissed.indexOf(code) >= 0 ? '取消对 ' + esc(code) + ' 的不感兴趣标记' : '对 ' + esc(code) + ' 不感兴趣') + '" aria-label="' + (dismissed.indexOf(code) >= 0 ? '取消对 ' + esc(code) + ' 的不感兴趣标记' : '对 ' + esc(code) + ' 不感兴趣') + '">' + iconSvg('ban', 14) + '<span data-v-b9c3591b="">' + (dismissed.indexOf(code) >= 0 ? '已标记不感兴趣' : '不感兴趣') + '</span></button>' +
              subLink + javdbLink +
            '</div>' +
          '</div>' +
          '<div class="meta-zone" data-v-b9c3591b=""><dl class="fact-strip" data-v-b9c3591b="">' + metaFacts + '</dl></div>' +
        '</div>' +
      '</section>' +
      '<aside data-v-5154531c="" data-v-b9c3591b="" class="ad-slot ad-slot-top-native ad-slot-collapsed" aria-hidden="true" aria-label="Advertisement"></aside>' +
      '<section class="detail-section" data-v-b9c3591b="" id="v2dpGallerySec"><div class="sec-head" data-v-b9c3591b=""><h2 data-v-b9c3591b="">预览截图<span class="sec-count" data-v-b9c3591b="" id="v2dpGalCount">0</span></h2><div class="sec-acts" data-v-b9c3591b=""><button class="sec-btn" data-v-b9c3591b="" type="button" id="v2dpFullShot">' + iconSvg('layers', 14) + '<span data-v-b9c3591b="">完整长图</span></button></div></div>' +
        '<div data-v-d9ad5bdf="" data-v-b9c3591b="" class="shot-gallery" id="v2dpGallery"></div></section>' +
      '<section class="detail-section comments-sec" data-v-b9c3591b="" id="detail-comments"><div class="sec-head" data-v-b9c3591b=""><h2 data-v-b9c3591b="">评论<span class="sec-count" data-v-b9c3591b="" id="v2dpCommentCount">0</span></h2><button class="icon-add-btn" id="v2dpOpenCompose" type="button" aria-haspopup="dialog" title="发表新评论" aria-label="发表新评论">' + iconSvg('plus', 16) + '</button></div>' +
        '<div class="comments-panel is-inline no-compose" id="v2dpCommentsPanel">' +
          '<div class="bar" role="group" aria-label="评论排序" id="v2dpSort" style="display:none"><button type="button" data-sort="hot" aria-pressed="true">最热</button><button type="button" data-sort="new" aria-pressed="false">最新</button></div>' +
          '<p class="notice" role="status" aria-live="polite" id="v2dpCommentMsg"></p>' +
          '<ol class="list" id="v2dpCommentList"></ol>' +
          '<p class="note" id="v2dpCommentNote">评论加载中…</p>' +
        '</div>' +
        '<dialog class="dialog" id="v2dpComposeDialog" aria-labelledby="comment-compose-title"><div class="inner" data-v-03ae5cad=""><div class="top" data-v-03ae5cad=""><h2 id="comment-compose-title" data-v-03ae5cad="">发表新评论</h2><button class="close" id="v2dpComposeClose" type="button" aria-label="关闭" data-v-03ae5cad="">' + iconSvg('close', 16) + '</button></div>' +
          '<form class="compose" id="v2dpComposeForm" data-v-03ae5cad=""><textarea id="v2dpCommentInput" rows="4" placeholder="发表评论…" aria-label="发表评论…" aria-describedby="comment-compose-rules" maxlength="2000" data-v-03ae5cad=""></textarea><input id="v2dpHp" class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" data-v-03ae5cad=""><div class="row" data-v-03ae5cad=""><small id="comment-compose-rules" data-v-03ae5cad="">友善交流，禁止发链接<span class="hover-only" data-v-03ae5cad=""> · Ctrl + Enter 发表</span></small></div><p class="error" id="v2dpComposeErr" data-v-03ae5cad=""></p><div class="actions" data-v-03ae5cad=""><button class="btn ghost" id="v2dpComposeCancel" type="button" data-v-03ae5cad="">取消</button><button class="btn primary" id="v2dpCommentSend" type="submit" disabled data-v-03ae5cad="">发表</button></div></form>' +
        '</div></dialog>' +
      '</section>' +
      '<section class="detail-section" data-v-b9c3591b="" id="v2dpSimilarSec"><div class="sec-head" data-v-b9c3591b=""><h2 data-v-b9c3591b="">相似影片</h2><button class="sec-btn" data-v-b9c3591b="" type="button" id="v2dpSimilarAll">' + iconSvg('compass', 14) + '<span data-v-b9c3591b="">查看全部相似</span></button></div>' +
        '<div class="sim-grid" data-v-b9c3591b="" id="v2dpSimGrid">' + simHtml + '</div></section>' +
      '</article></div></div>';

    if (!root) {
      root = document.createElement('div');
      root.id = 'v2dpHost';
      (document.querySelector('.ssr-app') || document.body).appendChild(root);
    }
    root.innerHTML = html;
    Array.prototype.forEach.call(root.querySelectorAll('*'), function (el) {
      if (!el.hasAttribute('data-v-b9c3591b')) el.setAttribute('data-v-b9c3591b', '');
    });
    Array.prototype.forEach.call(root.querySelectorAll('#v2dpCommentsPanel, #v2dpCommentsPanel *'), function (el) {
      el.setAttribute('data-v-f295bf24', '');
    });
    Array.prototype.forEach.call(root.querySelectorAll('#v2dpComposeDialog, #v2dpComposeDialog *'), function (el) {
      el.setAttribute('data-v-03ae5cad', '');
    });
    var galHost = document.getElementById('v2dpGallery');
    if (galHost) galHost.setAttribute('data-v-d9ad5bdf', '');

    var coverImg = document.getElementById('v2dpCover');
    if (coverImg) {
      coverImg.addEventListener('error', function () {
        var fb = coverImg.getAttribute('data-fb');
        if (fb && coverImg.getAttribute('data-fb') !== 'used') {
          coverImg.setAttribute('data-fb', 'used');
          coverImg.src = fb;
        }
      });
    }
    var coverBtn = document.getElementById('v2dpCoverBtn');
    if (coverBtn) coverBtn.addEventListener('click', function () {
      openLightbox((coverImg && (coverImg.currentSrc || coverImg.src)) || cover, code + ' 封面');
    });
    var addBtn = document.getElementById('v2dpAdd');
    if (addBtn) addBtn.addEventListener('click', function (ev) {
      if (window.v2addByCode) window.v2addByCode(code, addBtn, ev);
      else if (window.toast) toast('下载功能还在加载中，请稍候');
    });
    var copyCodeBtn = document.getElementById('v2dpCopyCode');
    if (copyCodeBtn) copyCodeBtn.addEventListener('click', function () {
      if (window.v2copyText) window.v2copyText(code).then(function () { toast('已复制番号 ' + code); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('#v2dpPage .res-btn[data-ri]'), function (b) {
      b.addEventListener('click', function () {
        var r = resList[parseInt(b.getAttribute('data-ri'), 10)];
        if (!r) return;
        if (!window.v2claimOne) { toast('下载功能还在加载中，请稍候'); return; }
        if (b.disabled) return;
        var original = b.innerHTML;
        b.disabled = true;
        b.innerHTML = '领取中…';
        window.v2claimOne(it, r.resourceId || '').then(function (res) {
          b.disabled = false;
          b.innerHTML = original;
          if (!res.ok) { toast(res.error || '领取失败，请稍后重试'); return; }
          if (window.v2copyText) window.v2copyText(res.link).then(function () { toast('已复制资源链接'); });
        }).catch(function () {
          b.disabled = false;
          b.innerHTML = original;
          toast('网络异常，领取失败');
        });
      });
    });
    var favBtn = document.getElementById('v2dpFav');
    if (favBtn) favBtn.addEventListener('click', function () {
      var arr = [];
      try { arr = window.v2readFavs ? window.v2readFavs() : JSON.parse(localStorage.getItem('ltx.want') || '[]'); } catch (e) {}
      if (!Array.isArray(arr)) arr = [];
      var on = arr.indexOf(code) < 0;
      if (on) arr.push(code); else arr = arr.filter(function (x) { return x !== code; });
      try { if (window.v2writeFavs) window.v2writeFavs(arr); else localStorage.setItem('v2.favs', JSON.stringify(arr)); } catch (e2) {}
      favBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var sp = favBtn.querySelector('span'); if (sp) sp.textContent = on ? '已收藏' : '加入收藏';
      if (window.v2syncFav) window.v2syncFav();
      toast(on ? ('已收藏 ' + code) : ('已取消收藏 ' + code));
    });
    var simBtn = document.getElementById('v2dpQuickSimilar');
    if (simBtn) simBtn.addEventListener('click', function () {
      var sec = document.getElementById('v2dpSimilarSec'); if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    var allSim = document.getElementById('v2dpSimilarAll');
    if (allSim) allSim.addEventListener('click', function () {
      var sec = document.getElementById('v2dpSimilarSec'); if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    var shotBtn = document.getElementById('v2dpQuickShot');
    if (shotBtn) shotBtn.addEventListener('click', function () {
      var sec = document.getElementById('v2dpGallerySec');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (it.shot) openLightbox(it.shot, code + ' 截图');
    });
    var moreBtn = document.getElementById('v2dpMoreToggle');
    if (moreBtn) moreBtn.addEventListener('click', function () {
      var acts = document.getElementById('v2dpQuickActs');
      var on = acts && acts.classList.toggle('mob-more-open');
      moreBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    var dismissBtn = document.getElementById('v2dpDismiss');
    if (dismissBtn) dismissBtn.addEventListener('click', function () {
      var on = false;
      if (window.v2toggleDismissed) on = window.v2toggleDismissed(code);
      else {
        var arr = [];
        try { arr = JSON.parse(localStorage.getItem('ltx.dismiss') || '[]'); } catch (e) {}
        if (!Array.isArray(arr)) arr = [];
        on = arr.indexOf(code) < 0;
        if (on) arr.push(code); else arr = arr.filter(function (x) { return x !== code; });
        try { localStorage.setItem('ltx.dismiss', JSON.stringify(arr)); } catch (e2) {}
      }
      dismissBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      dismissBtn.classList.toggle('on', on);
      var lab = on ? '已标记不感兴趣' : '不感兴趣';
      var tip = on ? ('取消对 ' + code + ' 的不感兴趣标记') : ('对 ' + code + ' 不感兴趣');
      dismissBtn.title = tip;
      dismissBtn.setAttribute('aria-label', tip);
      var lbl = dismissBtn.querySelector('span');
      if (lbl) lbl.textContent = lab;
      toast(on ? ('已标记为不感兴趣（' + code + '）') : ('已取消不感兴趣（' + code + '）'));
    });
    var fullShotBtn = document.getElementById('v2dpFullShot');
    if (fullShotBtn) fullShotBtn.addEventListener('click', function () {
      if (it.shot) openLightbox(it.shot, code + ' 完整长图');
      else toast('暂无预览截图');
    });
    initGallery(it);
    initComments();
  }
  function refreshSimilar() {
    if (!current) return;
    var grid = document.getElementById('v2dpSimGrid');
    if (!grid) return;
    var similar = similarFor(current);
    grid.innerHTML = similar.length ? simCardsHtml(similar) : '<div class="v2dp-empty">暂无相似推荐。</div>';
    if (window.v2applyPrefs) { try { window.v2applyPrefs(); } catch (e) {} }
    if (window.v2syncFav) { try { window.v2syncFav(); } catch (e2) {} }
  }

  // ---- comments (original DOM structure, original /api/comments backend) ----
  var cState = { items: [], loading: true, error: '', sort: 'hot', posting: false, cooldown: 0, timer: null };
  var client = getClient();

  function cCount() {
    var el = document.getElementById('v2dpCommentCount');
    if (el) el.textContent = String(cState.items.length);
    var signal = document.getElementById('v2dpCmtSignal');
    if (signal) signal.textContent = String(cState.items.length) + ' 条评论';
    var topCount = document.getElementById('v2dpCmtCountHead');
    if (topCount) topCount.textContent = String(cState.items.length);
  }
  function cMsg(text) {
    var el = document.getElementById('v2dpCommentMsg');
    if (el) el.textContent = text || '';
  }
  function cErr(text) {
    var el = document.getElementById('v2dpComposeErr');
    if (el) el.textContent = text || '';
    var input = document.getElementById('v2dpCommentInput');
    if (input) input.setAttribute('aria-invalid', text ? 'true' : 'false');
  }
  function sortComments() {
    var arr = cState.items.slice();
    if (cState.sort === 'new') {
      arr.sort(function (a, b) { return num(b.id) - num(a.id); });
    } else {
      arr.sort(function (a, b) { return (num(b.likes) - num(a.likes)) || (num(b.id) - num(a.id)); });
    }
    return arr;
  }
  function commentHtml(c) {
    var mine = !!c.mine;
    var uid = c.uid || c.client || String(c.id || '');
    var name = String(c.authorName || '').trim();
    if (!name) name = mine ? '我' : ('访客 ' + String(uid).slice(0, 4).toUpperCase());
    var level = Number(c.authorLevel) || 0;
    var lvl = level > 0 ? '<span class="lv-pill compact" title="Lv.' + level + '"><b>Lv.' + level + '</b></span>' : '';
    var meTag = (mine && name !== '我') ? '<span class="me-tag">我</span>' : '';
    var t = typeof c.created_at === 'number' ? c.created_at : Date.parse(String(c.created_at || ''));
    var dt = !isNaN(t) ? new Date(t).toISOString() : '';
    var body = esc(c.body || '');
    var like;
    if (mine) {
      like = '<span class="like own" title="不能给自己点赞">' + iconSvg('thumbUp', 14) + '<span aria-hidden="true"></span><span class="sr-only">' + num(c.likes) + ' 赞</span></span>';
    } else {
      like = '<button class="like' + (c.liked ? ' on' : '') + '" type="button" data-act="like" data-id="' + esc(c.id) + '" aria-pressed="' + (c.liked ? 'true' : 'false') + '" aria-label="点赞（' + num(c.likes) + '）">' + iconSvg('thumbUp', 14) + '<span aria-hidden="true">' + (num(c.likes) || '') + '</span></button>';
    }
    return '<li class="' + (mine ? 'mine' : '') + '">' + avatarSvg(uid) +
      '<div class="main"><p class="who"><b>' + esc(name) + '</b>' + lvl + meTag +
      '<time class="" datetime="' + dt + '" title="' + esc(fmtDateTime(c.created_at)) + '">' + esc(fmtAgo(c.created_at)) + '</time></p>' +
      '<p class="body">' + body + '</p></div>' + like + '</li>';
  }
  function renderComments() {
    var box = document.getElementById('v2dpCommentList');
    var note = document.getElementById('v2dpCommentNote');
    var bar = document.getElementById('v2dpSort');
    if (!box) return;
    cCount();
    if (bar) bar.style.display = cState.items.length > 1 ? '' : 'none';
    if (cState.loading) { box.innerHTML = ''; if (note) note.textContent = '评论加载中…'; return; }
    if (cState.error) {
      box.innerHTML = '';
      if (note) note.innerHTML = esc(cState.error) + ' <button type="button" class="link" data-act="retry">重试</button>';
      return;
    }
    if (!cState.items.length) { box.innerHTML = ''; if (note) note.textContent = '暂无评论，来发表第一条吧。'; return; }
    if (note) note.textContent = '';
    box.innerHTML = sortComments().map(commentHtml).join('');
  }
  function syncSort() {
    var bar = document.getElementById('v2dpSort');
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll('button[data-sort]'), function (b) {
      var on = b.getAttribute('data-sort') === cState.sort;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function loadComments() {
    cState.loading = true; cState.error = '';
    renderComments();
    api('/api/comments?code=' + encodeURIComponent(routeCode) + '&client=' + encodeURIComponent(client)).then(function (res) {
      cState.loading = false;
      if (res && res.ok && res.data && Array.isArray(res.data.items)) {
        cState.items = res.data.items;
      } else {
        cState.items = [];
        cState.error = '评论加载失败' + (res && res.reason ? '（' + res.reason + '）' : '') + '，请稍后重试';
      }
      renderComments();
    }).catch(function () {
      cState.loading = false; cState.error = '网络异常，评论加载失败，请稍后重试'; renderComments();
    });
  }
  function openCompose() {
    var dlg = document.getElementById('v2dpComposeDialog');
    cErr('');
    if (dlg) {
      if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
      else dlg.setAttribute('open', '');
    }
    setTimeout(function () { try { var input = document.getElementById('v2dpCommentInput'); if (input) input.focus(); } catch (e) {} }, 30);
    updateCompose();
  }
  function closeCompose() {
    var dlg = document.getElementById('v2dpComposeDialog');
    if (!dlg) return;
    if (typeof dlg.close === 'function' && dlg.open) { try { dlg.close(); } catch (e) {} }
    else dlg.removeAttribute('open');
  }
  function updateCompose() {
    var input = document.getElementById('v2dpCommentInput');
    var send = document.getElementById('v2dpCommentSend');
    if (!input || !send) return;
    var n = input.value.length;
    var err = document.getElementById('v2dpComposeErr');
    if (err && /最多 500/.test(err.textContent || '')) cErr(n > 500 ? '评论最多 500 字' : '');
    if (n > 500) cErr('评论最多 500 字');
    if (cState.cooldown > 0) { send.disabled = true; send.textContent = cState.cooldown + ' 秒后重试'; }
    else { send.disabled = cState.posting || !input.value.trim() || n > 500; send.textContent = cState.posting ? '发表中…' : '发表'; }
  }
  function startCooldown(sec) {
    cState.cooldown = Math.max(1, Math.min(600, Math.ceil(num(sec) || 60)));
    if (cState.timer) clearInterval(cState.timer);
    cState.timer = setInterval(function () {
      cState.cooldown = Math.max(0, cState.cooldown - 1);
      if (cState.cooldown <= 0) { clearInterval(cState.timer); cState.timer = null; }
      updateCompose();
    }, 1000);
    updateCompose();
  }
  function postComment() {
    if (cState.posting || cState.cooldown > 0) return;
    var input = document.getElementById('v2dpCommentInput');
    var hp = document.getElementById('v2dpHp');
    if (!input) return;
    var text = String(input.value || '').replace(/\r\n/g, '\n').trim();
    if (!text) { cErr('评论内容不能为空'); input.focus(); return; }
    if (text.length > 500) { cErr('评论最多 500 字'); return; }
    if (/(https?:\/\/|www\.|magnet:|ed2k:|thunder:\/\/|115\.com)/i.test(text)) { cErr('评论里不能包含链接，分享资源请用「提交资源」'); return; }
    cState.posting = true; cErr(''); updateCompose();
    api('/api/comments', { method: 'POST', body: { code: routeCode, body: text, client: client, hp: hp ? hp.value : '' } }).then(function (res) {
      cState.posting = false;
      if (res && res.ok && res.data && res.data.item) {
        var item = res.data.item;
        if (typeof item.likes !== 'number') item.likes = Array.isArray(item.liked) ? item.liked.length : 0;
        item.mine = true; item.liked = false;
        cState.items.unshift(item);
        cState.sort = 'new'; syncSort();
        input.value = ''; updateCompose(); cErr('');
        renderComments();
        closeCompose();
        toast('评论已发表');
        var box = document.getElementById('v2dpCommentList');
        if (box) { try { box.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
      } else {
        var reason = res && res.reason;
        if (reason === 'cooldown') {
          startCooldown((res && (res.retryAfter || res.retry_after)) || 60);
          cErr('发表太频繁了，请稍后再试');
        } else if (reason === 'missing code or body') {
          cErr('评论内容不能为空');
        } else {
          cErr('发表失败：' + (reason || '请稍后再试'));
        }
        updateCompose();
      }
    }).catch(function () {
      cState.posting = false; updateCompose(); cErr('网络异常，发表失败，请稍后再试');
    });
  }
  function likeComment(id, btn) {
    var c = null;
    for (var i = 0; i < cState.items.length; i++) if (String(cState.items[i].id) === String(id)) { c = cState.items[i]; break; }
    if (!c || c.mine) return;
    var like = !c.liked;
    btn.disabled = true;
    api('/api/comments/like', { method: 'POST', body: { id: String(id), client: client, like: like } }).then(function (res) {
      if (res && res.ok && res.data) {
        c.likes = num(res.data.likes); c.liked = !!res.data.liked;
        renderComments();
      } else {
        if (res && res.reason === 'gone') toast('这条评论已被删除');
        else toast('点赞失败：' + ((res && res.reason) || '请稍后再试'));
        renderComments();
      }
    }).catch(function () { toast('网络异常，点赞失败'); renderComments(); });
  }
  function deleteComment(id) {
    if (!window.confirm('确定删除这条评论吗？')) return;
    api('/api/comments/delete', { method: 'POST', body: { id: String(id), client: client } }).then(function (res) {
      if (res && res.ok) {
        cState.items = cState.items.filter(function (x) { return String(x.id) !== String(id); });
        renderComments(); toast('已删除评论');
      } else {
        toast('删除失败：' + ((res && res.reason) || '请稍后再试'));
      }
    }).catch(function () { toast('网络异常，删除失败'); });
  }
  function initComments() {
    var input = document.getElementById('v2dpCommentInput');
    var send = document.getElementById('v2dpCommentSend');
    var list = document.getElementById('v2dpCommentList');
    var note = document.getElementById('v2dpCommentNote');
    var sort = document.getElementById('v2dpSort');
    var dlg = document.getElementById('v2dpComposeDialog');
    var form = document.getElementById('v2dpComposeForm');
    var openBtn = document.getElementById('v2dpOpenCompose');
    var closeBtn = document.getElementById('v2dpComposeClose');
    var cancelBtn = document.getElementById('v2dpComposeCancel');
    if (!input || !send || !list) return;
    if (openBtn) openBtn.addEventListener('click', openCompose);
    if (closeBtn) closeBtn.addEventListener('click', closeCompose);
    if (cancelBtn) cancelBtn.addEventListener('click', closeCompose);
    if (dlg) dlg.addEventListener('click', function (e) { if (e.target === dlg) closeCompose(); });
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); postComment(); });
    input.addEventListener('input', updateCompose);
    input.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.keyCode === 13)) { e.preventDefault(); postComment(); }
    });
    list.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-act]') : null;
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'like') { likeComment(b.getAttribute('data-id'), b); return; }
      if (act === 'delete') { deleteComment(b.getAttribute('data-id')); return; }
    });
    if (note) note.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-act="retry"]') : null;
      if (b) loadComments();
    });
    if (sort) sort.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-sort]') : null;
      if (!b) return;
      cState.sort = b.getAttribute('data-sort') === 'new' ? 'new' : 'hot';
      syncSort(); renderComments();
    });
    updateCompose();
    loadComments();
  }

  // ---- boot ----
  function mapsReady() {
    var p1 = (window.v2loadDmmMap ? window.v2loadDmmMap() : Promise.resolve()); 
    var p2 = (window.v2loadJbMap ? window.v2loadJbMap() : Promise.resolve());
    return Promise.all([p1, p2]).catch(function () {});
  }
  function bootWith(it) {
    window.__v2detailItem = it;
    mapsReady().then(function () { renderPage(it); watchCatalog(); }, function () { renderPage(it); watchCatalog(); });
  }
  function bootFromCatalog() {
    var it = window.v2findItem ? window.v2findItem(routeCode) : null;
    if (!it && window.__v2items) {
      for (var i = 0; i < window.__v2items.length; i++) {
        if (String(window.__v2items[i].code || '').toUpperCase() === routeCode) { it = window.__v2items[i]; break; }
      }
    }
    if (it) bootWith(it);
    else renderMissing('没有找到这个作品，可能已下架或番号有误。');
  }
  var waits = 0;
  (function waitData() {
    if (earlyItem) { bootWith(earlyItem); return; }
    if (window.__v2ready && window.__v2items) { bootFromCatalog(); return; }
    if (++waits > 300) { renderMissing('数据加载超时，请刷新重试。'); return; }
    setTimeout(waitData, 80);
  })();
})();
