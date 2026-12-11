import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { prepareDownloads } from '../lib/downloads.js';
import { splitVideoInputs } from '../public/links.js';

function json(status, body, headers) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readInput(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body?.values({ preventCancel: true }) ?? []) {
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

async function removeTemporaryFiles(directory) {
  try {
    await rm(directory, { recursive: true, force: true });
  } catch (error) {
    console.error('Gagal membersihkan file sementara.', error);
  }
}

function fileBody(path, directory, signal) {
  const file = createReadStream(path, { signal });
  const fileClosed = new Promise(resolve => file.once('close', resolve));
  const reader = Readable.toWeb(file, { strategy: { highWaterMark: 1 } }).getReader();
  let cleanup;
  const cleanUp = () => cleanup ??= fileClosed.then(() => removeTemporaryFiles(directory));
  signal.addEventListener('abort', cleanUp, { once: true });
  file.once('close', () => signal.removeEventListener('abort', cleanUp));

  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          await cleanUp();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        await cleanUp();
        controller.error(error);
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } finally {
        await cleanUp();
      }
    },
  }, { highWaterMark: 0 });
}

function encodeSummary(total, failures) {
  const rows = [];
  let bytes = 0;
  for (const { position, message } of failures) {
    const row = { position, message };
    bytes += encodeURIComponent(JSON.stringify(row)).length + 3;
    if (bytes > 4096) break;
    rows.push(row);
  }
  return encodeURIComponent(JSON.stringify({ count: total - failures.length, failed: failures.length, rows }));
}

export async function handleDownload(request) {
  if (request.method !== 'POST') {
    return json(405, { message: 'Gunakan form unduhan untuk memasukkan URL atau ID video.' }, { Allow: 'POST' });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json(415, { message: 'Gunakan form unduhan untuk memasukkan URL atau ID video.' });
  }

  let directory;
  let streaming = false;
  const { signal } = request;
  try {
    const input = await readInput(request);
    const links = input ? splitVideoInputs(input.links) : [];
    if (!links.length) return json(400, { message: 'Masukkan setidaknya satu URL atau ID video Facebook.' });
    signal.throwIfAborted();

    directory = await mkdtemp(join(tmpdir(), 'fbdownloader-'));
    const { files, failures } = await prepareDownloads({
      links, name: input.name, zip: links.length > 1, directory, signal,
    });
    if (!files.length) return json(422, { message: 'Tidak ada video yang berhasil diunduh.', failures });

    const { name, path } = files[0];
    const { size } = await stat(path);
    signal.throwIfAborted();
    const fallbackName = name.replace(/[^\x20-\x7E]/g, '_');
    const encodedName = encodeURIComponent(name).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16)}`);
    const headers = new Headers({
      'Content-Type': name.endsWith('.zip') ? 'application/zip' : 'video/mp4',
      'Content-Length': String(size),
      'Content-Disposition': `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
      'Cache-Control': 'no-store',
      'X-Download-Summary': encodeSummary(links.length, failures),
    });
    const response = new Response(fileBody(path, directory, signal), { headers });
    streaming = true;
    return response;
  } catch (error) {
    signal.throwIfAborted();
    console.error(error);
    return json(500, { message: 'Terjadi masalah saat menyiapkan unduhan. Coba lagi.' });
  } finally {
    if (directory && !streaming) await removeTemporaryFiles(directory);
  }
}

export const config = { supportsResponseStreaming: true };
export default { fetch: handleDownload };
