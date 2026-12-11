import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { handleDownload } from './api/download.js';
import { shortcutLink } from './public/links.js';

const origin = 'http://localhost';
const shutdown = new AbortController();
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/links.js', ['links.js', 'text/javascript; charset=utf-8']],
]);

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function handle(request, response, signal) {
  const url = new URL(`${origin}${request.url}`);
  if (url.pathname === '/api/download') {
    const options = { method: request.method, headers: request.headers, signal };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      options.body = Readable.toWeb(request, { strategy: { highWaterMark: 1 } });
      options.duplex = 'half';
    }
    const result = await handleDownload(new Request(url, options));
    response.writeHead(result.status, Object.fromEntries(result.headers));
    if (result.body && request.method !== 'HEAD') {
      return pipeline(result.body, response, { signal });
    }
    return response.end();
  }

  const asset = assets.get(url.pathname) ?? (shortcutLink(url) && assets.get('/'));
  if ((request.method === 'GET' || request.method === 'HEAD') && asset) {
    const [file, type] = asset;
    const contents = await readFile(new URL(`./public/${file}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': type, 'Content-Length': contents.length });
    return response.end(request.method === 'HEAD' ? undefined : contents);
  }
  if (request.method === 'GET' && url.pathname === '/favicon.ico') {
    response.writeHead(204);
    return response.end();
  }
  json(response, 404, { message: 'Halaman tidak ditemukan.' });
}

const server = createServer((request, response) => {
  const disconnect = new AbortController();
  response.once('close', () => disconnect.abort());
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const signal = AbortSignal.any([disconnect.signal, shutdown.signal]);
  handle(request, response, signal).catch(error => {
    if (signal.aborted) return response.destroy();
    console.error(error);
    if (response.headersSent) return response.destroy();
    json(response, 500, { message: 'Terjadi masalah saat menyiapkan unduhan. Coba lagi.' });
  });
});

function stop() {
  shutdown.abort();
  server.close();
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`FB Downloader berjalan di http://localhost:${server.address().port}`);
});
