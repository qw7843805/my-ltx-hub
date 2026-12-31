// ==UserScript==
// @name         LTX 破解资源库 · 一键下载
// @namespace    ltx-115
// @version      2.7
// @description  在 Jasna-LTX 资源库将下载任务直接提交到 115 云下载、aria2、qBittorrent、BitComet、迅雷或 CloudDrive2（可在「下载设置」配置）
// @match        https://ltxlib.dpdns.org/*
// @match        https://ltx.ltxrl.de/*
// @match        https://*.ltxrl.de/*
// @match        https://msinc-ltx-hub.pages.dev/*
// @match        https://*.msinc-ltx-hub.pages.dev/*
// @match        https://ltx.libray.workers.dev/*
// @match        http://127.0.0.1/*
// @match        http://localhost/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      115.com
// @connect      localhost
// @connect      127.0.0.1
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  const API = 'https://clouddownload.115.com/web/';
  const TIMEOUT = 20000;
  const te = new TextEncoder();
  const td = new TextDecoder();

  if (!document.querySelector('meta[name="ltx-app"]')) return;
  document.documentElement.dataset.ltx115 = '5';

  const http = (opts, netMsg) => new Promise((resolve, reject) => {
    let expectedOrigin = '';
    try { expectedOrigin = new URL(opts.url).origin; } catch { }
    GM_xmlhttpRequest({
      timeout: TIMEOUT,
      redirect: 'error',
      ...opts,
      onload: r => {
        if (expectedOrigin && r.finalUrl) {
          try {
            if (new URL(r.finalUrl).origin !== expectedOrigin) {
              return reject(new Error('目标服务发生了跨源重定向，已拦截'));
            }
          } catch { return reject(new Error('目标服务返回了无效重定向地址')); }
        }
        resolve({ status: r.status, text: r.responseText ?? '', headers: r.responseHeaders ?? '' });
      },
      onerror: () => reject(new Error(netMsg)),
      ontimeout: () => reject(new Error('请求超时')),
    });
  });

  const MAX_SUBTITLE_BYTES = 10 * 1024 * 1024;
  const httpBytes = (url, netMsg) => new Promise((resolve, reject) => {
    let expectedOrigin = '';
    try { expectedOrigin = new URL(url).origin; } catch { }
    GM_xmlhttpRequest({
      method: 'GET',
      url,
      timeout: TIMEOUT,
      redirect: 'error',
      responseType: 'arraybuffer',
      onload: r => {
        if (expectedOrigin && r.finalUrl) {
          try {
            if (new URL(r.finalUrl).origin !== expectedOrigin) {
              return reject(new Error('字幕地址发生了跨源重定向，已拦截'));
            }
          } catch { return reject(new Error('字幕地址返回了无效重定向')); }
        }
        if (r.status !== 200) return reject(new Error(`字幕下载失败（HTTP ${r.status}）`));
        const buf = r.response instanceof ArrayBuffer ? new Uint8Array(r.response) : te.encode(r.responseText ?? '');
        if (!buf.length) return reject(new Error('字幕文件为空'));
        if (buf.length > MAX_SUBTITLE_BYTES) return reject(new Error('字幕文件过大'));
        const head = td.decode(buf.subarray(0, 256)).trimStart().toLowerCase();
        if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
          return reject(new Error('字幕地址返回了网页而非字幕文件'));
        }
        resolve(buf);
      },
      onerror: () => reject(new Error(netMsg)),
      ontimeout: () => reject(new Error('字幕下载超时')),
    });
  });

  const LINK = /^(?:ed2k:\/\/\|file\|[^|\r\n]+\|\d+\|[0-9a-f]{32}\|(?:h=[a-z2-7]{32}\|)?(?:s=[^\s|]+\|)?\/?|magnet:\?[^\s\u0000-\u001f\u007f]+)$/i;
  function checkLinks(urls) {
    if (!Array.isArray(urls) || !urls.length || urls.length > 500 || !urls.every(u => typeof u === 'string' && !/[\u0000-\u001f\u007f]/.test(u) && LINK.test(u))) {
      throw new Error('仅支持 ed2k 或磁力链接');
    }
    return urls;
  }

  const SUB_EXT_RE = /\.(?:srt|ass|ssa|vtt|sub)$/i;
  const isLoopback = host => host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
  function isPrivateHost(host) {
    const h = String(host ?? '').toLowerCase();
    if (isLoopback(h) || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
    if (/^169\.254\.\d+\.\d+$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)) return true;
    if (/^\[(?:fc|fd|fe[89ab])[0-9a-f:]*\]$/i.test(h)) return true;
    return false;
  }

  function checkSubtitle(sub) {
    if (!sub || typeof sub !== 'object') return null;
    const rawUrl = String(sub.url ?? '').trim();
    if (!rawUrl || /[\u0000-\u001f\u007f]/.test(rawUrl)) return null;
    let u;
    try { u = new URL(rawUrl); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || isPrivateHost(u.hostname)) return null;
    if (!SUB_EXT_RE.test(u.pathname)) return null;
    const rawName = String(sub.name ?? '').trim();
    const cleanName = rawName.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '_').replace(/^\.+/, '').slice(0, 200);
    if (!cleanName || cleanName === '.' || cleanName === '..' || !SUB_EXT_RE.test(cleanName)) return null;
    return { url: u.href, name: cleanName };
  }
  const ALLOWED = 'allowedHosts';
  function allowHost(u, name) {
    if (isLoopback(u.hostname)) return;
    const allowed = GM_getValue(ALLOWED, []);
    if (allowed.includes(u.origin) || (u.protocol === 'https:' && allowed.includes(u.host))) return;
    const ok = window.confirm(`确认将下载任务发送至 ${u.origin}（${name}）？\n\n仅当该服务由你控制时点击「确定」。`);
    if (!ok) throw new Error(`用户未授权连接 ${u.origin}`);
    GM_setValue(ALLOWED, [...allowed, u.origin]);
  }

  function checkUrl(url, name) {
    const raw = String(url ?? '').trim();
    if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) throw new Error(`${name} 地址格式无效`);
    let u;
    try { u = new URL(raw); } catch { throw new Error(`${name} 地址需以 http:// 或 https:// 开头`); }
    if (!/^https?:$/.test(u.protocol)) throw new Error(`${name} 地址需以 http:// 或 https:// 开头`);
    if (u.username || u.password || /[?#]/.test(raw)) throw new Error(`${name} 地址不能含账号密码、? 或 #`);
    allowHost(u, name);
    return (u.origin + u.pathname).replace(/\/+$/, '');
  }

  const safeVersion = v => {
    const s = String(v ?? '').trim();
    return /^v?\d[\w.+-]{0,30}$/.test(s) ? s : '';
  };
  const short = s => String(s ?? '').replace(/\s+/g, ' ').slice(0, 80);

  const DUP_MSG_RE = /无法重复|任务已存在|重复(?:下载|添加)|请勿重复|无需重复|already exists/i;
  const isDup115 = j => {
    const code = Number(j?.errcode ?? j?.errno ?? j?.code);
    if (code === 10008) return true;
    const msg = String(j?.error_msg || j?.error || j?.msg || '');
    return DUP_MSG_RE.test(msg);
  };

  const errMsg = j => {
    const code = j.errcode ?? j.errno ?? j.code;
    const msg = j.error_msg || j.error || j.msg || `错误码 ${code}`;
    return code === 911 ? `${msg}（请先登录 115.com，或前往 115 云下载手动添加一次任务完成验证）` : msg;
  };

  async function submit115(urls, target) {
    const form = new URLSearchParams({ ac: 'add_task_urls' });
    urls.forEach((u, i) => form.set(`url[${i}]`, u));
    if (target?.dir) form.set('wp_path_id', target.dir);
    const r = await http({
      method: 'POST',
      url: API,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: form.toString(),
    }, '网络异常，请检查 115.com 连通性');
    let j;
    try { j = JSON.parse(r.text); }
    catch { return { ok: false, stop: true, msg: `HTTP ${r.status}，可能未登录 115` }; }
    if (!j.state) {
      if (isDup115(j)) return { ok: true, existed: true, msg: errMsg(j) };
      return { ok: false, stop: (j.errcode ?? j.errno ?? j.code) === 911, msg: errMsg(j) };
    }
    const results = Array.isArray(j.result) ? j.result : [];
    const failed = results.filter(x => !x.state);
    const dup = failed.filter(isDup115);
    const realFailed = failed.filter(x => !isDup115(x));
    const addedOk = results.length - failed.length;
    if (!results.length || !realFailed.length) {
      if (dup.length && !addedOk) return { ok: true, existed: true, msg: errMsg(dup[0]) };
      if (dup.length) return { ok: true, msg: `成功 ${addedOk} 个，存量 ${dup.length} 个` };
      return { ok: true, msg: `${urls.length} 个链接` };
    }
    const ok = addedOk + dup.length;
    const parts = [`成功 ${addedOk} 个`];
    if (dup.length) parts.push(`存量 ${dup.length} 个`);
    parts.push(`失败 ${realFailed.length} 个：${errMsg(realFailed[0])}`);
    return { ok: ok > 0, msg: parts.join('，') };
  }

  async function add115(urls, target, subtitle) {
    const res = await submit115(urls, target);
    if (!res.ok || !subtitle) return res;
    try {
      const subRes = await submit115([subtitle.url], target);
      if (subRes.ok) {
        return { ...res, msg: `${res.msg} · ${subRes.existed ? '字幕已存在' : '已含字幕'}` };
      }
      return { ...res, msg: `${res.msg} · 字幕失败：${short(subRes.msg)}` };
    } catch (e) {
      return { ...res, msg: `${res.msg} · 字幕失败：${short(e.message)}` };
    }
  }

  async function aria2(target, method, params = []) {
    const url = checkUrl(target.rpc, 'aria2 RPC');
    const token = target.secret ? [`token:${target.secret}`] : [];
    const r = await http({
      method: 'POST',
      url,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ jsonrpc: '2.0', id: 'ltx', method, params: [...token, ...params] }),
    }, '无法连接 aria2：请检查 RPC 地址、运行状态及 --enable-rpc');
    let j;
    try { j = JSON.parse(r.text); } catch { throw new Error(`aria2 返回 HTTP ${r.status}，请检查 RPC 地址`); }
    if (j.error) throw new Error(j.error.message === 'Unauthorized' ? 'aria2 密钥错误' : `aria2 错误：${short(j.error.message)}`);
    return j.result;
  }

  async function addAria2(urls, target, subtitle) {
    const dir = cleanField(target.dir, '下载目录');
    const options = dir ? { dir } : {};
    let ok = 0, error = '';
    for (const u of urls) {
      try { await aria2(target, 'aria2.addUri', [[u], options]); ok++; }
      catch (e) { error = e.message; }
    }
    const res = ok === urls.length
      ? { ok: true, msg: `${ok} 个链接` }
      : { ok: ok > 0, msg: `成功 ${ok} 个，失败 ${urls.length - ok} 个：${error}` };
    if (!res.ok || !subtitle) return res;
    try {
      await aria2(target, 'aria2.addUri', [[subtitle.url], { ...options, out: subtitle.name }]);
      return { ...res, msg: `${res.msg} · 已含字幕` };
    } catch (e) {
      return { ...res, msg: `${res.msg} · 字幕失败：${short(e.message)}` };
    }
  }

  const qbitHeaders = base => ({ Referer: `${base}/`, Origin: base });
  const qbitNet = '无法连接 qBittorrent：请检查 Web UI 地址、运行状态及是否开启 Web UI';

  async function qbitLogin(target, base) {
    const r = await http({
      method: 'POST',
      url: `${base}/api/v2/auth/login`,
      headers: { ...qbitHeaders(base), 'Content-Type': 'application/x-www-form-urlencoded' },
      data: new URLSearchParams({ username: target.username ?? '', password: target.password ?? '' }).toString(),
    }, qbitNet);
    if (r.status === 403) throw new Error('qBittorrent 登录失败过多，IP 已被临时封禁');
    if (r.status !== 200 || r.text.trim() === 'Fails.') throw new Error('qBittorrent 用户名或密码错误');
  }

  async function qbit(target, opts) {
    const base = checkUrl(target.url, 'qBittorrent Web UI');
    const send = () => http({ ...opts, url: base + opts.path, headers: { ...qbitHeaders(base), ...opts.headers } }, qbitNet);
    const r = await send();
    if (r.status !== 403) return r;
    await qbitLogin(target, base);
    return send();
  }

  function randomBoundary() {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    return '----ltx' + Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
  }

  function cleanField(value, name) {
    if (value == null || value === '') return '';
    if (typeof value !== 'string' || /[\r\n\u0000]/.test(value)) {
      throw new Error(`${name} 包含无效控制字符`);
    }
    return value;
  }

  async function addQbit(urls, target) {
    const boundary = randomBoundary();
    const fields = {
      urls: urls.join('\n'),
      savepath: cleanField(target.dir, '保存目录'),
      category: cleanField(target.category, '分类'),
    };
    const data = Object.entries(fields).filter(([, v]) => v)
      .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') + `--${boundary}--\r\n`;
    const r = await qbit(target, {
      method: 'POST',
      path: '/api/v2/torrents/add',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      data,
    });
    if (r.status === 200 && r.text.trim() !== 'Fails.') return { ok: true, msg: `${urls.length} 个链接` };
    return { ok: false, msg: `qBittorrent 添加失败（HTTP ${r.status}）` };
  }

  // ---------- BitComet：WebUI API ----------
  // BitComet 的 Web 界面登录比较特殊：密码要先经过 PBKDF2 + AES-CBC 加密，
  // 再用换来的 device_token 调后面的接口。
  const bcNetMsg = '连不上 BitComet，检查 Web UI 地址、BitComet 是否在运行，以及选项里是否启用了 Web 界面';
  const bcEnc = new TextEncoder();
  function bcB64(u) {
    let s = '';
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }
  async function bcPbkdf2(password, salt) {
    const key = await crypto.subtle.importKey('raw', bcEnc.encode(password), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt, iterations: 10000, hash: 'SHA-1' }, key, 256));
  }
  async function bcAes(plain, password) {
    const n = crypto.getRandomValues(new Uint8Array(8));
    const a = crypto.getRandomValues(new Uint8Array(8));
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const k1 = await bcPbkdf2(password, n);
    const k2 = await bcPbkdf2(password, a);
    const ak = await crypto.subtle.importKey('raw', k1, 'AES-CBC', false, ['encrypt']);
    // WebCrypto 的 AES-CBC 会自动做 PKCS#7 填充，这里直接传明文即可（不要再手工填充）。
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: iv }, ak, bcEnc.encode(plain)));
    const raw = new Uint8Array(34 + ct.length);
    raw[0] = 3; raw[1] = 1;
    raw.set(n, 2); raw.set(a, 10); raw.set(iv, 18); raw.set(ct, 34);
    const hk = await crypto.subtle.importKey('raw', k2, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hk, raw));
    const out = new Uint8Array(raw.length + mac.length);
    out.set(raw); out.set(mac, raw.length);
    return bcB64(out);
  }
  async function bcPost(base, path, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = await http({ method: 'POST', url: base + path, headers: headers, data: JSON.stringify(body || {}) }, bcNetMsg);
    let j = {};
    try { j = JSON.parse(r.text); } catch {}
    return { status: r.status, json: j || {}, text: r.text };
  }
  async function bcToken(base, target) {
    let cid = GM_getValue('bcClientId', '');
    if (!cid) {
      cid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + String(Math.random()).slice(2);
      GM_setValue('bcClientId', cid);
    }
    const auth = await bcAes(JSON.stringify({ username: target.username || '', password: target.password || '' }), cid);
    const lr = await bcPost(base, '/api/webui/login', { client_id: cid, authentication: auth });
    if (lr.status !== 200 || lr.json.error_code !== 'OK' || !lr.json.invite_token) {
      throw new Error('BitComet 登录失败：' + short(lr.json.error_message || lr.json.error_code || ('HTTP ' + lr.status)));
    }
    const dr = await bcPost(base, '/api/device_token/get', { invite_token: lr.json.invite_token, device_id: cid, device_name: 'ltx-115 userscript', platform: 'webui' }, lr.json.invite_token);
    if (dr.status !== 200 || dr.json.error_code !== 'OK' || !dr.json.device_token) {
      throw new Error('BitComet 登录失败：' + short(dr.json.error_message || dr.json.error_code || ('HTTP ' + dr.status)));
    }
    return dr.json.device_token;
  }
  async function addBitcomet(urls, target) {
    const base = checkUrl(target.url, 'BitComet Web UI');
    const token = await bcToken(base, target);
    let dir = (target.dir || '').trim();
    if (!dir) {
      const cfg = await bcPost(base, '/api/config/new_task/get', { task_type: 'bt' }, token);
      const list = cfg.json.save_folders;
      if (Array.isArray(list) && list.length) dir = (list[0] && list[0].path) || '';
    }
    const rid = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + String(Math.random()).slice(2);
    const r = await bcPost(base, '/api_v2/task/torrent_links/add', { torrent_links: urls.join('\n'), save_folder: dir, start_later: false, request_id: rid }, token);
    const code = String(r.json.error_code || '').toUpperCase();
    if (r.status !== 200 || (code !== 'OK' && code !== 'PENDING') || !r.json.batch_id) {
      return { ok: false, msg: 'BitComet 添加失败：' + short(r.json.error_message || r.json.error_code || ('HTTP ' + r.status)) };
    }
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      const q = await bcPost(base, '/api_v2/task/batch_download/query', { batch_id: r.json.batch_id }, token);
      const res = q.json.batch_download_result;
      if (res) {
        const okN = res.succeed_count || 0, exN = res.existing_count || 0, badN = res.failed_count || 0;
        if (badN > 0) return { ok: false, msg: 'BitComet：成功 ' + okN + ' 个，失败 ' + badN + ' 个' };
        return { ok: true, msg: '成功 ' + okN + ' 个' + (exN ? '（' + exN + ' 个已存在）' : '') };
      }
      const qc = String(q.json.error_code || '').toUpperCase();
      if (qc !== 'OK' && qc !== 'PENDING') {
        return { ok: false, msg: 'BitComet 查询失败：' + short(q.json.error_message || q.json.error_code || ('HTTP ' + q.status)) };
      }
    }
    return { ok: true, msg: '已提交 ' + urls.length + ' 个链接（BitComet 处理中）' };
  }

  // ---------- 迅雷：本机 thunder:// 协议 ----------
  function thunderB64(s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function addThunder(urls) {
    let ok = 0;
    for (const u of urls) {
      const href = 'thunder://' + thunderB64('AA' + u + 'ZZ');
      const a = document.createElement('a');
      a.href = href;
      a.style.display = 'none';
      document.body.appendChild(a);
      try { a.click(); ok++; } catch (err) {
        try { a.remove(); } catch (e) {}
        return { ok: false, msg: '调用迅雷失败：' + (err && err.message ? err.message : '未知错误') };
      }
      setTimeout(function () { try { a.remove(); } catch (e) {} }, 1000);
    }
    return ok ? { ok: true, msg: '已交给迅雷（首次请允许打开迅雷）' } : { ok: false, msg: '没有可用的链接' };
  }

  const cd2Net = '无法连接 CloudDrive2：请检查服务地址、运行状态及跨域授权';
  const cd2Cache = new Map();
  const cd2EnsuredDirs = new Set();
  const CD2_WRITE_CHUNK = 512 * 1024;
  const CD2_NOT_FOUND_RE = /not found|no such|does not exist|不存在/i;
  const CD2_EXISTS_RE = /already exists|已存在/i;

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(bin);
  }

  function b64ToBytes(text) {
    const compact = String(text ?? '').replace(/\s+/g, '');
    if (!compact) return new Uint8Array(0);
    const chunks = compact.match(/[A-Za-z0-9+/]+={0,2}/g);
    if (!chunks || chunks.join('') !== compact) throw new Error('CloudDrive2 响应格式无效');
    const parts = chunks.map(c => {
      const bin = atob(c);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return u8;
    });
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  }

  function pbVarint(n, out) {
    let v = n >>> 0;
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
    out.push(v);
  }

  function pbVarint64(n, out) {
    let v = BigInt.asUintN(64, BigInt(n));
    while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
    out.push(Number(v));
  }

  function pbWriteFileReq(fileHandle, startPos, chunk, closeFile, uploadImmediately) {
    const head = [];
    if (fileHandle !== 0n) { pbVarint((1 << 3) | 0, head); pbVarint64(fileHandle, head); }
    if (startPos !== 0n) { pbVarint((2 << 3) | 0, head); pbVarint64(startPos, head); }
    if (chunk.length > 0) {
      pbVarint((3 << 3) | 0, head); pbVarint64(chunk.length, head);
      pbVarint((4 << 3) | 2, head); pbVarint(chunk.length, head);
    }
    const tail = [];
    if (closeFile) { pbVarint((5 << 3) | 0, tail); tail.push(1); }
    if (uploadImmediately) { pbVarint((6 << 3) | 0, tail); tail.push(1); }
    const out = new Uint8Array(head.length + chunk.length + tail.length);
    out.set(head, 0);
    out.set(chunk, head.length);
    out.set(tail, head.length + chunk.length);
    return out;
  }

  function pbCloseFileReq(fileHandle, uploadImmediately = false) {
    const out = [];
    if (fileHandle !== 0n) { pbVarint((1 << 3) | 0, out); pbVarint64(fileHandle, out); }
    if (uploadImmediately) { pbVarint((2 << 3) | 0, out); out.push(1); }
    return new Uint8Array(out);
  }

  function pbStrings(entries) {
    const out = [];
    for (const [field, value] of entries) {
      if (!value) continue;
      const b = te.encode(String(value));
      pbVarint((field << 3) | 2, out);
      pbVarint(b.length, out);
      for (let i = 0; i < b.length; i++) out.push(b[i]);
    }
    return new Uint8Array(out);
  }

  function pbReadVarint(buf, pos) {
    let val = 0n, shift = 0n;
    while (pos < buf.length && shift <= 63n) {
      const b = buf[pos++];
      val |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return [val, pos];
      shift += 7n;
    }
    throw new Error('CloudDrive2 响应解析失败');
  }

  function pbDecode(buf) {
    const fields = new Map();
    const push = (k, v) => { const a = fields.get(k); if (a) a.push(v); else fields.set(k, [v]); };
    let pos = 0;
    while (pos < buf.length) {
      const [tag, p1] = pbReadVarint(buf, pos);
      pos = p1;
      const field = Number(tag >> 3n);
      const wire = Number(tag & 7n);
      if (wire === 0) {
        const [v, p2] = pbReadVarint(buf, pos);
        pos = p2;
        push(field, v);
      } else if (wire === 1) {
        if (pos + 8 > buf.length) throw new Error('CloudDrive2 响应解析失败');
        pos += 8;
      } else if (wire === 2) {
        const [lenBig, p2] = pbReadVarint(buf, pos);
        const len = Number(lenBig);
        if (len < 0 || p2 + len > buf.length) throw new Error('CloudDrive2 响应解析失败');
        push(field, buf.subarray(p2, p2 + len));
        pos = p2 + len;
      } else if (wire === 5) {
        if (pos + 4 > buf.length) throw new Error('CloudDrive2 响应解析失败');
        pos += 4;
      } else {
        throw new Error('CloudDrive2 响应解析失败');
      }
    }
    return fields;
  }

  const pbBool = (m, f) => { const a = m.get(f); return Boolean(a?.length && a[a.length - 1] !== 0n); };
  const pbBigInt = (m, f) => { const a = m.get(f); return a?.length ? BigInt(a[a.length - 1]) : 0n; };
  const pbNum = (m, f) => { const a = m.get(f); return a?.length ? Number(a[a.length - 1]) : 0; };
  const pbBytes = (m, f) => { const a = m.get(f); const v = a?.[a.length - 1]; return v instanceof Uint8Array ? v : null; };
  const pbStr = (m, f) => { const b = pbBytes(m, f); return b ? td.decode(b) : ''; };

  function parseHeaders(raw) {
    const out = {};
    for (const line of String(raw ?? '').split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    return out;
  }

  function decodeGrpcMsg(s) {
    if (!s) return '';
    try { return decodeURIComponent(s); } catch { return s; }
  }

  function cd2Error(msg, stop = false) {
    const e = new Error(msg);
    if (stop) e.stop = true;
    return e;
  }

  function cd2GrpcMessage(code, detail) {
    const d = short(detail);
    if (code === 16) return 'CloudDrive2 认证失败，请检查 API 令牌或账号密码';
    if (code === 7) {
      if (/invalid user plan/i.test(detail)) return 'CloudDrive2 当前会员计划不支持该操作';
      return d ? `CloudDrive2 权限不足：${d}` : 'CloudDrive2 权限不足，请检查 API 令牌权限';
    }
    if (code === 5) return d ? `CloudDrive2 路径不存在：${d}` : 'CloudDrive2 路径不存在，请检查保存目录';
    if (code === 3) return d ? `CloudDrive2 参数无效：${d}` : 'CloudDrive2 参数无效';
    if (code === 4) return 'CloudDrive2 请求超时';
    if (code === 12) return 'CloudDrive2 版本过低或不支持该接口';
    if (code === 14) return 'CloudDrive2 服务暂不可用';
    return d ? `CloudDrive2 错误：${d}` : `CloudDrive2 gRPC 错误（${code}）`;
  }

  class Cd2GrpcError extends Error {
    constructor(code, detail) {
      super(cd2GrpcMessage(code, detail));
      this.grpcCode = code;
      this.detail = detail;
      this.stop = code === 16 || code === 7 || code === 5 || code === 12;
    }
  }

  async function grpcWebCall(base, method, bodyBytes = new Uint8Array(0), token = '') {
    const frame = new Uint8Array(5 + bodyBytes.length);
    new DataView(frame.buffer).setUint32(1, bodyBytes.length, false);
    frame.set(bodyBytes, 5);
    const headers = {
      'Content-Type': 'application/grpc-web-text',
      Accept: 'application/grpc-web-text',
      'X-Grpc-Web': '1',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const r = await http({
      method: 'POST',
      url: `${base}/clouddrive.CloudDriveFileSrv/${method}`,
      headers,
      data: bytesToB64(frame),
    }, cd2Net);
    if (r.status === 401) throw new Cd2GrpcError(16, '');
    if (r.status === 403) throw new Cd2GrpcError(7, '');
    if (r.status !== 200) throw new Error(`CloudDrive2 返回 HTTP ${r.status}，请检查服务地址`);
    const respHeaders = parseHeaders(r.headers);
    let grpcStatus = respHeaders['grpc-status'] !== undefined ? Number(respHeaders['grpc-status']) : undefined;
    let grpcMsg = decodeGrpcMsg(respHeaders['grpc-message'] ?? '');
    const ct = respHeaders['content-type'] ?? '';
    if (grpcStatus === undefined && ct && !/grpc-web/i.test(ct)) {
      throw new Error('CloudDrive2 返回非 gRPC 响应，请检查服务地址');
    }
    const raw = b64ToBytes(r.text);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    let dataPayload = null;
    let off = 0;
    while (off + 5 <= raw.length) {
      const flag = raw[off];
      const len = view.getUint32(off + 1, false);
      off += 5;
      if (off + len > raw.length) throw new Error('CloudDrive2 响应帧不完整');
      const payload = raw.subarray(off, off + len);
      off += len;
      if (flag & 0x80) {
        const trailers = parseHeaders(td.decode(payload));
        if (trailers['grpc-status'] !== undefined) grpcStatus = Number(trailers['grpc-status']);
        if (trailers['grpc-message']) grpcMsg = decodeGrpcMsg(trailers['grpc-message']);
      } else {
        if (flag & 0x01) throw new Error('不支持压缩的 gRPC-Web 响应');
        dataPayload = payload;
      }
    }
    if (grpcStatus !== undefined && grpcStatus !== 0) throw new Cd2GrpcError(grpcStatus, grpcMsg);
    if (grpcStatus === undefined && dataPayload === null) {
      throw new Error('CloudDrive2 响应异常，请检查服务地址或反向代理配置');
    }
    return dataPayload ?? new Uint8Array(0);
  }

  function cleanCd2Token(raw) {
    const cleaned = cleanField(raw, 'API 令牌').trim().replace(/^Bearer\s+/i, '');
    if (!cleaned) return '';
    if (/[\u0000-\u001f\u007f\s]/.test(cleaned)) throw cd2Error('API 令牌包含无效空白或控制字符', true);
    return cleaned;
  }

  function normalizeCd2Dir(raw, allowEmpty = false) {
    const cleaned = cleanField(raw, '保存目录').trim();
    if (!cleaned) {
      if (allowEmpty) return '';
      throw cd2Error('请先在下载设置填写 CloudDrive2 保存目录（如 /115/云下载）', true);
    }
    const collapsed = cleaned.replace(/\/{2,}/g, '/');
    const withSlash = collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
    const normalized = withSlash.length > 1 ? withSlash.replace(/\/+$/, '') || '/' : '/';
    if (normalized.split('/').some(seg => seg === '.' || seg === '..')) {
      throw cd2Error('CloudDrive2 保存目录不能包含 . 或 ..', true);
    }
    return normalized;
  }

  async function cd2Login(base, username, password, useCache = true) {
    const key = `${base}\0${username}`;
    const cached = useCache ? cd2Cache.get(key) : null;
    if (cached && cached.password === password && (!cached.expMs || Date.now() < cached.expMs - 60000)) {
      return cached.token;
    }
    const resp = pbDecode(await grpcWebCall(base, 'GetToken', pbStrings([[1, username], [2, password]])));
    const ok = pbBool(resp, 1);
    const errText = pbStr(resp, 2);
    const token = pbStr(resp, 3);
    if (!ok || !token) {
      cd2Cache.delete(key);
      throw cd2Error(errText ? `CloudDrive2 登录失败：${short(errText)}` : 'CloudDrive2 用户名或密码错误（启用 2FA 请改用 API 令牌）', true);
    }
    const expBytes = pbBytes(resp, 4);
    const expSecs = expBytes ? pbNum(pbDecode(expBytes), 1) : 0;
    cd2Cache.set(key, { password, token, expMs: expSecs > 0 ? expSecs * 1000 : 0 });
    return token;
  }

  async function cd2Auth(base, target, forceRefresh = false) {
    const apiToken = cleanCd2Token(target.token);
    if (apiToken) return { token: apiToken, mode: 'token' };
    const username = cleanField(target.username, '用户名').trim();
    const password = cleanField(target.password, '密码');
    if (!username || !password) throw cd2Error('请先填写 CloudDrive2 API 令牌，或填写用户名和密码', true);
    return { token: await cd2Login(base, username, password, !forceRefresh), mode: 'login' };
  }

  async function cd2Call(base, target, method, bodyBytes) {
    const auth = await cd2Auth(base, target, false);
    try {
      return await grpcWebCall(base, method, bodyBytes, auth.token);
    } catch (err) {
      if (err instanceof Cd2GrpcError && err.grpcCode === 16 && auth.mode === 'login') {
        const refreshed = await cd2Auth(base, target, true);
        return grpcWebCall(base, method, bodyBytes, refreshed.token);
      }
      throw err;
    }
  }

  async function cd2CallWithBearer(base, target, method, bodyBytes, bearer = '') {
    return bearer ? grpcWebCall(base, method, bodyBytes, bearer) : cd2Call(base, target, method, bodyBytes);
  }

  async function cd2FindFile(base, target, path, bearer = '') {
    try {
      const file = pbDecode(await cd2CallWithBearer(base, target, 'FindFileByPath', pbStrings([[2, path]]), bearer));
      const id = pbStr(file, 1);
      const fullPath = pbStr(file, 3);
      if (!id && !fullPath) return { exists: false };
      return {
        exists: true,
        file,
        isDir: pbBool(file, 30) || pbNum(file, 5) === 0,
        canOfflineDownload: pbBool(file, 66),
      };
    } catch (err) {
      if (err instanceof Cd2GrpcError && err.grpcCode === 5) return { exists: false };
      throw err;
    }
  }

  async function cd2CreateFolder(base, target, parentPath, folderName, bearer = '') {
    try {
      const resp = pbDecode(await cd2CallWithBearer(
        base, target, 'CreateFolder', pbStrings([[1, parentPath], [2, folderName]]), bearer,
      ));
      const folderBytes = pbBytes(resp, 1);
      const resBytes = pbBytes(resp, 2);
      const res = resBytes ? pbDecode(resBytes) : null;
      const ok = res ? pbBool(res, 1) : Boolean(folderBytes);
      const errText = res ? pbStr(res, 2) : '';
      if (!ok && !CD2_EXISTS_RE.test(errText)) {
        const full = parentPath === '/' ? `/${folderName}` : `${parentPath}/${folderName}`;
        throw cd2Error(errText ? `CloudDrive2 创建目录失败：${short(errText)}` : `CloudDrive2 创建目录失败：${full}`, true);
      }
      return folderBytes ? pbDecode(folderBytes) : null;
    } catch (err) {
      if (err instanceof Cd2GrpcError && err.grpcCode === 6) return null;
      if (err instanceof Cd2GrpcError && err.grpcCode === 7) {
        throw cd2Error('CloudDrive2 保存目录不存在且无权创建，请在 API 令牌开启「创建文件夹」权限', true);
      }
      throw err;
    }
  }

  async function ensureCd2Dir(base, target, dir, opts = {}) {
    const { bearer = '', canCreateFolder = true } = opts;
    const segments = dir.split('/').filter(Boolean);
    if (!segments.length) {
      const rootFile = await cd2FindFile(base, target, '/', bearer);
      return { created: false, file: rootFile.file ?? null };
    }
    const found = await cd2FindFile(base, target, dir, bearer);
    if (found.exists) {
      if (!found.isDir) throw cd2Error(`保存路径不是文件夹：${dir}`, true);
      return { created: false, file: found.file };
    }
    if (segments.length === 1) {
      throw cd2Error(`CloudDrive2 挂载目录不存在：${dir}`, true);
    }
    let existingDepth = 0;
    for (let i = segments.length - 1; i >= 1; i--) {
      const prefix = '/' + segments.slice(0, i).join('/');
      const parent = await cd2FindFile(base, target, prefix, bearer);
      if (parent.exists) {
        if (!parent.isDir) throw cd2Error(`保存路径的上级不是文件夹：${prefix}`, true);
        existingDepth = i;
        break;
      }
    }
    if (!existingDepth) {
      throw cd2Error(`CloudDrive2 挂载目录不存在：/${segments[0]}`, true);
    }
    if (!canCreateFolder) {
      throw cd2Error(`保存目录不存在，且 API 令牌未开启「创建文件夹」权限：${dir}`, true);
    }
    let lastFile = null;
    for (let j = existingDepth; j < segments.length; j++) {
      const parentPath = '/' + segments.slice(0, j).join('/');
      lastFile = await cd2CreateFolder(base, target, parentPath, segments[j], bearer);
    }
    return { created: true, file: lastFile };
  }

  async function uploadCd2Subtitle(base, target, dir, subtitle) {
    const filePath = dir === '/' ? `/${subtitle.name}` : `${dir}/${subtitle.name}`;
    try {
      const existing = await cd2FindFile(base, target, filePath);
      if (existing.exists) return { existed: true };
    } catch (err) {
      if (!(err instanceof Cd2GrpcError && err.grpcCode === 7)) throw err;
    }
    const bytes = await httpBytes(subtitle.url, '字幕下载网络异常');
    const cfResp = pbDecode(await cd2Call(base, target, 'CreateFile', pbStrings([[1, dir], [2, subtitle.name]])));
    const fileHandle = pbBigInt(cfResp, 1);
    let closed = false;
    try {
      for (let offset = 0; offset < bytes.length; offset += CD2_WRITE_CHUNK) {
        const end = Math.min(offset + CD2_WRITE_CHUNK, bytes.length);
        const chunk = bytes.subarray(offset, end);
        const isLast = end >= bytes.length;
        await cd2Call(base, target, 'WriteToFile', pbWriteFileReq(fileHandle, BigInt(offset), chunk, isLast, isLast));
        if (isLast) closed = true;
      }
    } finally {
      if (!closed) {
        try { await cd2Call(base, target, 'CloseFile', pbCloseFileReq(fileHandle, false)); } catch { }
      }
    }
    return { existed: false };
  }

  async function addCd2(urls, target, subtitle) {
    const base = checkUrl(target.url, 'CloudDrive2');
    const dir = normalizeCd2Dir(target.dir, false);
    const dirKey = `${base}\0${dir}`;
    let ensuredNow = false;
    if (!cd2EnsuredDirs.has(dirKey)) {
      try {
        await ensureCd2Dir(base, target, dir);
        cd2EnsuredDirs.add(dirKey);
        ensuredNow = true;
      } catch (err) {
        if (!(err instanceof Cd2GrpcError && err.grpcCode === 7)) throw err;
      }
    }

    const sendOffline = () => cd2Call(base, target, 'AddOfflineFiles', pbStrings([[1, urls.join('\n')], [2, dir]]));
    let resp;
    try {
      resp = pbDecode(await sendOffline());
    } catch (err) {
      if (err instanceof Cd2GrpcError && err.grpcCode === 5 && !ensuredNow) {
        cd2EnsuredDirs.delete(dirKey);
        try {
          await ensureCd2Dir(base, target, dir);
        } catch (e2) {
          const segments = dir.split('/').filter(Boolean);
          if (e2 instanceof Cd2GrpcError && e2.grpcCode === 7 && segments.length >= 2) {
            await cd2CreateFolder(base, target, '/' + segments.slice(0, -1).join('/'), segments[segments.length - 1]);
          } else {
            throw e2;
          }
        }
        cd2EnsuredDirs.add(dirKey);
        ensuredNow = true;
        resp = pbDecode(await sendOffline());
      } else {
        throw err;
      }
    }

    let ok = pbBool(resp, 1);
    let errText = pbStr(resp, 2);
    if (!ok && CD2_NOT_FOUND_RE.test(errText) && !ensuredNow) {
      cd2EnsuredDirs.delete(dirKey);
      try {
        await ensureCd2Dir(base, target, dir);
      } catch (e2) {
        const segments = dir.split('/').filter(Boolean);
        if (e2 instanceof Cd2GrpcError && e2.grpcCode === 7 && segments.length >= 2) {
          await cd2CreateFolder(base, target, '/' + segments.slice(0, -1).join('/'), segments[segments.length - 1]);
        } else {
          throw e2;
        }
      }
      cd2EnsuredDirs.add(dirKey);
      resp = pbDecode(await sendOffline());
      ok = pbBool(resp, 1);
      errText = pbStr(resp, 2);
    }

    let res;
    if (ok) res = { ok: true, msg: `${urls.length} 个链接` };
    else if (DUP_MSG_RE.test(errText)) res = { ok: true, existed: true, msg: short(errText) };
    else return { ok: false, msg: errText ? `CloudDrive2 离线失败：${short(errText)}` : 'CloudDrive2 添加离线下载失败' };

    if (!subtitle) return res;
    try {
      const subRes = await uploadCd2Subtitle(base, target, dir, subtitle);
      return { ...res, msg: `${res.msg} · ${subRes.existed ? '字幕已存在' : '已含字幕'}` };
    } catch (err) {
      const subMsg = err instanceof Cd2GrpcError && err.grpcCode === 7
        ? 'API 令牌缺少创建文件/写入权限'
        : short(err.message);
      return { ...res, msg: `${res.msg} · 字幕失败：${subMsg}` };
    }
  }

  async function testCd2(target) {
    const base = checkUrl(target.url, 'CloudDrive2');
    const sys = pbDecode(await grpcWebCall(base, 'GetSystemInfo'));
    if (!pbBool(sys, 1)) return { ok: false, msg: 'CloudDrive2 服务端尚未登录账号' };

    const apiToken = cleanCd2Token(target.token);
    let bearer = '';
    let canList = true;
    let canCreateFolder = true;
    let canCreateFile = true;
    let canWrite = true;
    let canRuntime = true;
    let tokenVerified = false;
    if (apiToken) {
      bearer = apiToken;
      try {
        const info = pbDecode(await grpcWebCall(base, 'GetApiTokenInfo', pbStrings([[1, apiToken]])));
        const permBytes = pbBytes(info, 3);
        if (pbStr(info, 1) || permBytes) {
          tokenVerified = true;
          if (permBytes) {
            const perms = pbDecode(permBytes);
            if (!pbBool(perms, 16)) return { ok: false, msg: 'API 令牌未开启「添加离线下载」权限' };
            canList = pbBool(perms, 1);
            canCreateFolder = pbBool(perms, 4);
            canCreateFile = pbBool(perms, 5);
            canWrite = pbBool(perms, 6);
            canRuntime = pbBool(perms, 22);
          }
        }
      } catch { /* session JWT or older server: verify via authorized call below */ }
    } else {
      const username = cleanField(target.username, '用户名').trim();
      const password = cleanField(target.password, '密码');
      if (!username || !password) return { ok: false, msg: '请填写 API 令牌，或填写用户名和密码' };
      bearer = await cd2Login(base, username, password, false);
      tokenVerified = true;
    }

    let version = '';
    if (canRuntime || !tokenVerified) {
      try {
        const rt = pbDecode(await grpcWebCall(base, 'GetRuntimeInfo', new Uint8Array(0), bearer));
        tokenVerified = true;
        version = safeVersion(pbStr(rt, 2));
      } catch (err) {
        if (err instanceof Cd2GrpcError && err.grpcCode === 16) return { ok: false, msg: 'CloudDrive2 令牌无效或已过期' };
        if (err instanceof Cd2GrpcError && err.grpcCode === 7) tokenVerified = true;
      }
    }

    const dir = normalizeCd2Dir(target.dir, true);
    if (!dir) return { ok: false, msg: '连接成功，但请先填写保存目录（如 /115/云下载）' };

    let dirCreated = false;
    if (canList || !tokenVerified) {
      try {
        const ensured = await ensureCd2Dir(base, target, dir, { bearer, canCreateFolder });
        tokenVerified = true;
        dirCreated = ensured.created;
        let file = ensured.file;
        if (!file || !pbBool(file, 66)) {
          const check = await cd2FindFile(base, target, dir, bearer);
          if (check.exists) file = check.file;
        }
        if (file && !pbBool(file, 66)) return { ok: false, msg: `该目录不支持离线下载：${dir}` };
        cd2EnsuredDirs.add(`${base}\0${dir}`);
      } catch (err) {
        if (err instanceof Cd2GrpcError && err.grpcCode === 16) return { ok: false, msg: 'CloudDrive2 令牌无效或已过期' };
        if (err instanceof Cd2GrpcError && err.grpcCode === 7) tokenVerified = true;
        else return { ok: false, msg: err.message };
      }
    }

    if (!tokenVerified) {
      try {
        await grpcWebCall(base, 'GetAccountStatus', new Uint8Array(0), bearer);
      } catch (err) {
        if (err instanceof Cd2GrpcError && err.grpcCode === 16) return { ok: false, msg: 'CloudDrive2 令牌无效或已过期' };
      }
    }

    const notes = [];
    if (dirCreated) notes.push('已自动创建保存目录');
    if (target.downloadSubtitle && (!canCreateFile || !canWrite)) {
      notes.push('API 令牌缺少创建文件/写入权限，无法自动保存字幕');
    }
    const baseMsg = version ? `CloudDrive2 ${version}` : 'CloudDrive2 已连接';
    return { ok: true, msg: notes.length ? `${baseMsg}（${notes.join('；')}）` : baseMsg };
  }

  const ADD = { 115: add115, aria2: addAria2, qbit: addQbit, bitcomet: addBitcomet, thunder: addThunder, cd2: addCd2 };

  async function test(target) {
    if (target.type === 'aria2') return { ok: true, msg: `aria2 ${safeVersion((await aria2(target, 'aria2.getVersion'))?.version) || '已连接'}` };
    if (target.type === 'qbit') {
      const r = await qbit(target, { method: 'GET', path: '/api/v2/app/version' });
      if (r.status === 200) return { ok: true, msg: `qBittorrent ${safeVersion(r.text) || '已连接'}` };
      return { ok: false, msg: `qBittorrent 返回 HTTP ${r.status}` };
    }
    if (target.type === 'cd2') return testCd2(target);
    if (target.type === 'bitcomet') {
      const base = checkUrl(target.url, 'BitComet Web UI');
      const token = await bcToken(base, target);
      const cfg = await bcPost(base, '/api/config/new_task/get', { task_type: 'bt' }, token);
      if (cfg.status === 200 && cfg.json.error_code === 'OK') return { ok: true, msg: 'BitComet ' + (safeVersion(cfg.json.version) || '已连接') };
      return { ok: false, msg: 'BitComet 返回 HTTP ' + cfg.status };
    }
    if (target.type === 'thunder') return { ok: true, msg: '迅雷由本机协议唤起，无需测试' };
    return { ok: false, msg: '该方式无需测试' };
  }

  function on(event, handle) {
    document.addEventListener(event, async e => {
      let req;
      try { req = JSON.parse(e.detail); } catch { return; }
      if (!req || typeof req !== 'object') return;
      let r;
      try { r = await handle(req); } catch (err) { r = { ok: false, msg: err.message, ...(err.stop ? { stop: true } : {}) }; }
      document.dispatchEvent(new CustomEvent('ltx115:result', { detail: JSON.stringify({ id: req.id, ...r }) }));
    });
  }

  on('ltx115:add', ({ urls, target, subtitle }) => {
    const add = Object.hasOwn(ADD, target?.type ?? 115) ? ADD[target?.type ?? 115] : null;
    return add ? add(checkLinks(urls), target ?? {}, checkSubtitle(subtitle)) : { ok: false, msg: '不支持的下载方式' };
  });
  on('ltx115:test', ({ target }) => test(target ?? {}));
})();
