// 找谱爬虫后端（Edge Function，纯 JS 语法、无第三方依赖）
// 路由：GET /api/health | /api/search?q= | /api/fetch?url= | /api/image?url=

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function json(data, status = 200, extra = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra },
  });
}

function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#x22;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&ldquo;/g, '"')
    .replace(/&rdquo;/g, '"')
    .replace(/&hellip;/g, '…')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch (err) { return m; }
    })
    .replace(/&#(\d+);/g, (m, d) => {
      try { return String.fromCodePoint(Number(d)); } catch (err) { return m; }
    })
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return decodeEntities(String(s == null ? '' : s).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function stripTagsKeepLines(s) {
  return decodeEntities(
    String(s == null ? '' : s)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );
}

function truncate(s, max) {
  const t = String(s == null ? '' : s);
  return t.length > max ? t.slice(0, max) + '\n…（内容过长已截断）' : t;
}

function safeMsg(err) {
  const m = String(err && err.message ? err.message : err);
  if (/abort|timeout/i.test(m)) return '请求超时';
  return m.slice(0, 100);
}

function hostOf(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.hostname.toLowerCase();
  } catch (err) {
    return '';
  }
}

function isJitasheHost(h) {
  return h === 'jitashe.org' || h.endsWith('.jitashe.org');
}

function isUgHost(h) {
  return h === 'ultimate-guitar.com' || h.endsWith('.ultimate-guitar.com');
}

async function fetchText(url, timeout = 9000, extraHeaders = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: ctl.signal,
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
        ...extraHeaders,
      },
    });
    const text = await res.text();
    return { status: res.status, finalUrl: res.url || url, text };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================
   吉他社（jitashe.org）
   ============================================================ */
async function jitasheSearch(q) {
  const url =
    'https://www.jitashe.org/search.php?searchsubmit=yes&srchtxt=' +
    encodeURIComponent(q) +
    '&srhlocality=' +
    encodeURIComponent('search::tab');
  const r = await fetchText(url, 9000);
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const html = r.text;
  const results = [];
  const seen = new Set();

  const blocks = html.split('<div class="tab-item">').slice(1);
  for (const block of blocks) {
    const a = block.match(/<a[^>]*class="title"[^>]*href="(\/tab\/(\d+)\/)"[^>]*>([\s\S]*?)<\/a>/)
      || block.match(/<a[^>]*href="(\/tab\/(\d+)\/)"[^>]*class="title"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const tabUrl = 'https://www.jitashe.org' + a[1];
    if (seen.has(tabUrl)) continue;
    seen.add(tabUrl);
    const title = stripTags(a[3]);
    const typeM = block.match(/(GTP谱|PDF谱|图片谱|和弦谱|文字谱|弹唱谱)/);
    const tags = [...block.matchAll(/<a[^>]*class="tag"[^>]*>([\s\S]*?)<\/a>/g)]
      .map((m) => stripTags(m[1]))
      .filter(Boolean)
      .slice(0, 3);
    results.push({
      source: 'jitashe',
      title: title || '未命名',
      artist: '',
      type: typeM ? typeM[1] : '',
      tags,
      url: tabUrl,
    });
    if (results.length >= 12) break;
  }

  if (!results.length) {
    // 结构兜底：直接找标题链接
    for (const m of html.matchAll(/<a[^>]*href="(\/tab\/(\d+)\/)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const tabUrl = 'https://www.jitashe.org' + m[1];
      if (seen.has(tabUrl)) continue;
      const title = stripTags(m[3]);
      if (!title) continue;
      seen.add(tabUrl);
      results.push({ source: 'jitashe', title, artist: '', type: '', tags: [], url: tabUrl });
      if (results.length >= 10) break;
    }
  }
  return results;
}

async function jitasheTab(id) {
  const url = 'https://www.jitashe.org/tab/' + id + '/';
  const r = await fetchText(url, 10000, { Referer: 'https://www.jitashe.org/' });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const html = r.text;
  const titleTag = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const title = decodeEntities(titleTag).replace(/\s*-\s*吉他社\s*$/, '').trim() || ('吉他社谱 #' + id);
  const descM = html.match(/<meta name="description" content="([^"]*)"/);
  const summary = descM ? decodeEntities(descM[1]) : '';

  // 图片谱：att.jitashe.org/data/attachment/forum/... 去掉 !tab_thumb 缩略后缀拿原图
  const images = [];
  const seen = new Set();
  for (const m of html.matchAll(/<img[^>]*?(?:data-src|src)="(https?:\/\/att\.jitashe\.org\/data\/attachment\/forum\/[^"]+)"/g)) {
    let u = decodeEntities(m[1]).trim();
    if (!u) continue;
    u = u.replace(/![^/?#]+$/, '');
    if (seen.has(u)) continue;
    seen.add(u);
    images.push(u);
    if (images.length >= 24) break;
  }
  if (images.length) {
    return { kind: 'images', source: 'jitashe', title, summary, images, sourceUrl: url };
  }

  // 文字谱：<pre> 里有六线谱
  const pres = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi)]
    .map((m) => stripTagsKeepLines(m[1]))
    .filter((t) => /[eEBGDAe]\s*\|/.test(t) || /[-h/\\p|]{6,}/.test(t));
  if (pres.length) {
    return { kind: 'text', source: 'jitashe', title, summary, text: truncate(pres.join('\n\n'), 60000), sourceUrl: url };
  }

  // GTP / PDF 等文件谱：返回元信息
  const files = [...new Set([...html.matchAll(/>([^<>]+\.(?:gp5|gp4|gp3|gpx|gtp|pdf))</gi)].map((m) => m[1].trim()))].slice(0, 6);
  return {
    kind: 'link',
    source: 'jitashe',
    title,
    summary,
    files,
    sourceUrl: url,
    note: '这份是 GTP / PDF 文件谱，谱面文件需要到吉他社原页面下载（可能要登录或积分）；也可以回搜索页换一份“图片谱”。',
  };
}

/* ============================================================
   Ultimate Guitar
   ============================================================ */
function extractJsStore(html) {
  const m = String(html).match(/class="js-store"[^>]*data-content="([^"]+)"/);
  if (!m) return null;
  try {
    return JSON.parse(decodeEntities(m[1]));
  } catch (err) {
    return null;
  }
}

async function ugSearch(q) {
  const url = 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(q);
  const r = await fetchText(url, 9000);
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const storeData = extractJsStore(r.text);
  if (!storeData) throw new Error('页面结构无法解析');
  const data = (storeData.store && storeData.store.page && storeData.store.page.data) || (storeData.page && storeData.page.data) || {};
  const rows = Array.isArray(data.results) ? data.results : [];
  const okTypes = new Set(['Chords', 'Tabs', 'Power', 'Bass Tabs', 'Ukulele Chords', 'Pro']);
  const out = [];
  for (const x of rows) {
    if (!x || !x.tab_url || !okTypes.has(x.type)) continue;
    out.push({
      source: 'ug',
      title: String(x.song_name || '').trim() || '未命名',
      artist: String(x.artist_name || '').trim(),
      type: String(x.type || ''),
      tags: [],
      url: String(x.tab_url),
    });
    if (out.length >= 10) break;
  }
  return out;
}

function findUgContent(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 7) return null;
  if (typeof obj.content === 'string' && obj.content.length > 30 && /\[(ch|tab|verse|intro|chorus|solo|bridge)/i.test(obj.content)) {
    return obj.content;
  }
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v && typeof v === 'object') {
      const r = findUgContent(v, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

function cleanUgContent(raw) {
  let t = String(raw);
  t = t.replace(/\[\/?ch\]/gi, '');
  t = t.replace(/\[\/?tab\]/gi, '\n');
  t = t.replace(/<br\s*\/?>/gi, '\n');
  t = decodeEntities(t);
  t = t.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

async function ugTab(url) {
  const r = await fetchText(url, 10000);
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const storeData = extractJsStore(r.text);
  if (!storeData) throw new Error('页面结构无法解析');
  const data = (storeData.store && storeData.store.page && storeData.store.page.data) || (storeData.page && storeData.page.data) || {};
  const tab = data.tab || {};
  const titleTag = (r.text.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const title = decodeEntities(String(tab.song_name || titleTag)).trim() || 'Ultimate Guitar 谱';
  const artist = decodeEntities(String(tab.artist_name || '')).trim();
  const meta = String(tab.typeLabel || tab.type || '');
  const content = findUgContent(data) || findUgContent(storeData);
  if (!content) {
    return {
      kind: 'link',
      source: 'ug',
      title,
      artist,
      summary: '',
      files: [],
      sourceUrl: url,
      note: '这份谱没有可直接读取的文本内容（可能是 Pro 付费谱），请打开原页面查看。',
    };
  }
  return { kind: 'text', source: 'ug', title, artist, meta, text: truncate(cleanUgContent(content), 60000), sourceUrl: url };
}

/* ============================================================
   综合处理
   ============================================================ */
async function handleSearch(q) {
  const settled = await Promise.all([
    jitasheSearch(q).then((r) => ({ source: 'jitashe', results: r })).catch((e) => ({ source: 'jitashe', error: safeMsg(e) })),
    ugSearch(q).then((r) => ({ source: 'ug', results: r })).catch((e) => ({ source: 'ug', error: safeMsg(e) })),
  ]);
  const results = [];
  const errors = [];
  for (const s of settled) {
    if (s.error) errors.push({ source: s.source, message: s.error });
    else results.push(...s.results);
  }
  return { ok: true, query: q, results, errors };
}

async function imageProxy(target) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(target, {
      signal: ctl.signal,
      headers: { 'User-Agent': UA, 'Referer': 'https://www.jitashe.org/', 'Accept': 'image/*,*/*;q=0.8' },
    });
    if (!res.ok) return json({ ok: false, error: 'upstream_' + res.status }, 502);
    const ct = res.headers.get('content-type') || '';
    if (!/^image\//i.test(ct)) return json({ ok: false, error: 'not_image' }, 502);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 12 * 1024 * 1024) return json({ ok: false, error: 'image_too_large' }, 413);
    return new Response(buf, {
      status: 200,
      headers: { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (err) {
    return json({ ok: false, error: 'upstream_fetch_failed' }, 502);
  } finally {
    clearTimeout(timer);
  }
}

export async function handler(request) {
  const method = String(request.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return json({ ok: false, error: 'method_not_allowed' }, 405, { Allow: 'GET' });
  }
  const u = new URL(request.url);
  const relative = u.pathname.replace(/^\/(?:functions\/v1\/)?app(?:-d[0-9a-f]{32})?(?=\/|$)/, '') || '/';

  try {
    if (relative === '/' || relative === '/api/health') {
      return json({ ok: true, service: 'fretlab-finder', time: new Date().toISOString() });
    }
    if (relative === '/api/search') {
      const q = (u.searchParams.get('q') || '').trim().slice(0, 60);
      if (!q) return json({ ok: false, error: 'missing_query' }, 400);
      return json(await handleSearch(q));
    }
    if (relative === '/api/fetch') {
      const target = (u.searchParams.get('url') || '').trim();
      if (!/^https?:\/\//i.test(target) || target.length > 500) return json({ ok: false, error: 'invalid_url' }, 400);
      const h = hostOf(target);
      if (!h) return json({ ok: false, error: 'invalid_url' }, 400);
      let data;
      if (isJitasheHost(h)) {
        const m = new URL(target).pathname.match(/\/tab\/(\d+)/);
        if (!m) return json({ ok: false, error: 'unsupported_page' }, 400);
        data = await jitasheTab(m[1]);
      } else if (isUgHost(h)) {
        data = await ugTab(target);
      } else {
        return json({ ok: false, error: 'unsupported_source' }, 400);
      }
      return json({ ok: true, ...data });
    }
    if (relative === '/api/image') {
      const target = (u.searchParams.get('url') || '').trim();
      if (!/^https:\/\/att\.jitashe\.org\/data\/attachment\/forum\//i.test(target)) {
        return json({ ok: false, error: 'invalid_image_url' }, 400);
      }
      return await imageProxy(target);
    }
    return json({ ok: false, error: 'not_found' }, 404);
  } catch (err) {
    return json({ ok: false, error: 'upstream_failed', message: safeMsg(err) }, 502);
  }
}
