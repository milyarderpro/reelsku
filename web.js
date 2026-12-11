import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { prepareDownloads } from './lib/downloads.js';
import { shortcutLink } from './public/links.js';

const origin = 'http://localhost';
const readyFiles = new Map();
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

async function removeDownload(id) {
  const entry = readyFiles.get(id);
  if (!entry) return;
  clearTimeout(entry.expiry);
  readyFiles.delete(id);
  await rm(entry.directory, { recursive: true, force: true });
}

function expireDownload(id) {
  removeDownload(id).catch(error => console.error('Gagal membersihkan file sementara.', error));
}

function expiryTimer(id) {
  return setTimeout(expireDownload, 10 * 60_000, id).unref();
}

async function readInput(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 256 * 1024) return null;
    chunks.push(chunk);
  }

  try {
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof input?.links === 'string' && typeof input.name === 'string') return input;
  } catch {
    return null;
  }
  return null;
}

async function prepareRequest(request, response, signal) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    return json(response, 415, { message: 'Gunakan form unduhan untuk memasukkan URL atau ID video.' });
  }
  const input = await readInput(request);
  const links = input?.links.split(/\r?\n/).map(link => link.trim()).filter(Boolean);
  if (!links?.length) return json(response, 400, { message: 'Masukkan setidaknya satu URL atau ID video Facebook.' });
  signal.throwIfAborted();

  const directory = await mkdtemp(join(tmpdir(), 'fbdownloader-'));
  let retained = false;
  try {
    const { files, failures } = await prepareDownloads({
      links, name: input.name, zip: links.length > 1, directory, signal,
    });
    signal.throwIfAborted();
    if (!files.length) {
      return json(response, 422, { message: 'Tidak ada video yang berhasil diunduh.', failures });
    }

    const id = randomUUID();
    readyFiles.set(id, { file: files[0], directory, expiry: expiryTimer(id) });
    retained = true;
    json(response, 200, {
      download: `/api/download/${id}`,
      name: files[0].name,
      count: links.length - failures.length,
      failures,
    });
  } finally {
    if (!retained) await rm(directory, { recursive: true, force: true });
  }
}

async function sendDownload(response, id, signal) {
  const entry = readyFiles.get(id);
  if (!entry) return json(response, 404, { message: 'Unduhan sudah kedaluwarsa. Siapkan ulang dari halaman utama.' });

  clearTimeout(entry.expiry);
  entry.expiry = expiryTimer(id);
  const { name, path } = entry.file;
  const { size } = await stat(path);
  const fallbackName = name.replace(/[^\x20-\x7E]/g, '_');
  const encodedName = encodeURIComponent(name).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16)}`);
  response.writeHead(200, {
    'Content-Type': name.endsWith('.zip') ? 'application/zip' : 'video/mp4',
    'Content-Length': size,
    'Content-Disposition': `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
    'Cache-Control': 'no-store',
  });
  await pipeline(createReadStream(path), response, { signal });
}

async function handle(request, response, signal) {
  const url = new URL(`${origin}${request.url}`);
  if (request.method === 'POST' && url.pathname === '/api/download') {
    return prepareRequest(request, response, signal);
  }
  if (request.method === 'GET' && url.pathname.startsWith('/api/download/')) {
    return sendDownload(response, url.pathname.slice('/api/download/'.length), signal);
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
  for (const id of readyFiles.keys()) expireDownload(id);
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`FB Downloader berjalan di http://localhost:${server.address().port}`);
});
