// 本地开发服务器：静态文件 + 直接调用 functions/handler.ts（同源 /functions/v1/app）
// 用法：node dev/serve.mjs   （默认 http://127.0.0.1:4173/）
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler } from '../functions/handler.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 4173);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.sf2': 'application/octet-stream',
  '.pdf': 'application/pdf',
};

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
    if (u.pathname.startsWith('/functions/v1/app')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const hasBody = chunks.length > 0 && req.method !== 'GET' && req.method !== 'HEAD';
      const request = new Request(u.href, {
        method: req.method,
        headers: { 'content-type': req.headers['content-type'] || '' },
        body: hasBody ? Buffer.concat(chunks) : undefined,
      });
      const response = await handler(request);
      const headers = Object.fromEntries(response.headers.entries());
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('forbidden');
      return;
    }
    const data = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (err) {
    if (req.url.startsWith('/functions/')) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'dev_proxy_failed', message: String(err && err.message ? err.message : err).slice(0, 160) }));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`FretLab dev server: http://127.0.0.1:${PORT}/`);
});
