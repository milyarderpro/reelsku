import { AsyncLocalStorage } from 'node:async_hooks';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import { facebookVideoUrls } from '../public/links.js';

const require = createRequire(import.meta.url);
const lookupSignal = new AsyncLocalStorage();
let resolveVideo;

function facebookMediaUrl(value) {
  const url = typeof value === 'string' && URL.parse(value);
  if (url?.protocol === 'https:' && !url.port && !url.username && !url.password &&
      url.hostname.endsWith('.fbcdn.net')) {
    return url;
  }
}

function videoHeight(video) {
  if (Number(video.height) > 0) return Number(video.height);
  const quality = String(video.quality ?? '').toLowerCase();
  const pixels = quality.match(/\b(\d{3,4})p\b/);
  if (pixels) return Number(pixels[1]);
  if (quality === 'hd') return 720;
  if (quality === 'sd') return 480;
  return 0;
}

function loadResolver() {
  if (resolveVideo) return resolveVideo;
  let shaonPath;
  try {
    shaonPath = require.resolve('shaon-videos-downloader');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new Error('Paket unduhan belum terpasang. Jalankan npm install dulu.');
  }

  // Setiap pencarian punya batas waktu dan sinyal pembatalannya sendiri.
  const axios = createRequire(shaonPath)('axios');
  axios.interceptors.request.use(config => {
    const signal = lookupSignal.getStore();
    if (signal) {
      config.timeout = 30_000;
      config.signal = signal;
    }
    return config;
  });
  resolveVideo = require(shaonPath).alldown;
  return resolveVideo;
}

function mediaLinks(result) {
  const videos = [result, ...(Array.isArray(result?.videos) ? result.videos : [])];
  const media = [];
  for (const video of videos) {
    const link = facebookMediaUrl(video?.url);
    if (link && (!video.ext || String(video.ext).toLowerCase() === 'mp4')) {
      media.push({ link, height: videoHeight(video) });
    }
  }
  const links = media.sort((a, b) => b.height - a.height).map(({ link }) => link.href);
  return [...new Set(links)];
}

async function findVideoLinks(urls, signal) {
  const alldown = loadResolver();
  for (const url of urls) {
    signal.throwIfAborted();
    const result = await lookupSignal.run(signal, () => alldown(url));
    signal.throwIfAborted();
    const links = mediaLinks(result);
    if (links.length) return links;
  }
  throw new Error('Video tidak ditemukan atau layanan unduhan sedang bermasalah. Pastikan videonya publik dan coba lagi.');
}

async function getVideoResponse(url, signal) {
  let current = facebookMediaUrl(url);
  for (let redirects = 0; current && redirects < 5; redirects++) {
    const options = { signal, redirect: 'manual' };
    const response = await fetch(current, options).catch(error => {
      if (signal.aborted || !(error instanceof TypeError) || !error.cause) throw error;
      return fetch(current, options);
    });
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();

    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) {
      throw new Error(`Tautan video tidak dapat diunduh (HTTP ${response.status}). Coba lagi.`);
    }
    current = facebookMediaUrl(URL.parse(location, current)?.href);
  }
  throw new Error('Tautan unduhan dari Facebook tidak dapat dibuka. Coba lagi.');
}

async function checkMp4(path) {
  const file = await open(path, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header);
    if (bytesRead !== header.length || header.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error('Layanan tidak mengirim file video MP4 yang bisa disimpan.');
    }
  } finally {
    await file.close();
  }
}

async function saveVideo(url, path, signal) {
  const partial = `${path}.part`;
  try {
    const response = await getVideoResponse(url, signal);
    await pipeline(response.body, createWriteStream(partial, { flags: 'wx' }), { signal });
    await checkMp4(partial);
    signal.throwIfAborted();
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
}

async function downloadVideo(input, path, signal) {
  const urls = facebookVideoUrls(input);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const links = await findVideoLinks(attempt === 0 ? urls : urls.toReversed(), signal);
    for (const link of links) {
      try {
        await saveVideo(link, path, AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]));
        return;
      } catch (error) {
        signal.throwIfAborted();
        if (error.code && error.name !== 'TimeoutError') throw error;
        lastError = error;
      }
    }
    // Setelah koneksi terputus, layanan bisa memberi alamat CDN yang berbeda.
    if (!(lastError instanceof TypeError) || !lastError.cause) break;
  }
  throw lastError;
}

function baseFileName(input) {
  let name = input.toWellFormed().trim().replace(/(?:\.(?:mp4|zip))+$/i, '');
  name = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').replace(/^[. ]+|[. ]+$/g, '');
  name = [...name].slice(0, 60).join('').trimEnd().replace(/\.+$/, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) return `_${name}`;
  if (name) return name;

  const timestamp = new Date().toLocaleString('sv-SE').replaceAll(':', '-').replace(' ', '-');
  return `facebook-${timestamp}`;
}

export function downloadError(error) {
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'Waktu unduhan habis. Coba lagi.';
  if (error instanceof TypeError) return 'Koneksi ke layanan unduhan gagal. Coba lagi.';
  return error.message;
}

async function writeArchive(files, path, signal) {
  const zip = new yazl.ZipFile();
  const cancellation = new AbortController();
  const zipSignal = AbortSignal.any([signal, cancellation.signal]);
  zip.on('error', error => zip.outputStream.destroy(error));
  for (const file of files) {
    zip.addReadStreamLazy(file.name, { compress: false }, callback => {
      callback(null, createReadStream(file.path, { signal: zipSignal }));
    });
  }
  zip.end();
  try {
    await pipeline(zip.outputStream, createWriteStream(path, { flags: 'wx' }), { signal });
  } finally {
    cancellation.abort();
  }
}

export async function prepareDownloads({ links, name, zip, directory, signal, onProgress }) {
  const base = baseFileName(name);
  const files = [];
  const failures = [];
  for (const [index, url] of links.entries()) {
    signal.throwIfAborted();
    const position = index + 1;
    const number = links.length === 1 ? '' : String(position).padStart(3, '0');
    const fileName = `${base}${number}.mp4`;
    const path = join(directory, fileName);
    onProgress?.(position, links.length);

    try {
      await downloadVideo(url, path, signal);
      files.push({ name: fileName, path });
    } catch (error) {
      signal.throwIfAborted();
      failures.push({ position, url, message: downloadError(error) });
    }
  }

  if (zip && files.length) {
    const name = `${base}.zip`;
    const path = join(directory, name);
    await writeArchive(files, path, signal);
    await Promise.all(files.map(file => rm(file.path)));
    return { files: [{ name, path }], failures };
  }
  return { files, failures };
}
