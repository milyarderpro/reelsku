import { link, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { downloadError, prepareDownloads } from './lib/downloads.js';

const cancellation = new AbortController();
const cancel = () => cancellation.abort();

async function askForDownload(signal) {
  const prompt = createInterface({ input: stdin, output: stdout, crlfDelay: Infinity });
  const close = () => prompt.close();
  signal.addEventListener('abort', close, { once: true });
  prompt.on('SIGINT', cancel);
  const lines = prompt[Symbol.asyncIterator]();

  async function readLine(label) {
    prompt.setPrompt(label);
    prompt.prompt();
    const { value } = await lines.next();
    signal.throwIfAborted();
    return value?.trim();
  }

  try {
    console.log('Masukkan URL atau ID video Facebook, satu per baris. Tekan Enter di baris kosong untuk selesai.');
    const links = [];
    let url = await readLine('> ');
    while (url) {
      links.push(url);
      url = await readLine('> ');
    }
    if (!links.length) throw new Error('Masukkan setidaknya satu URL atau ID video Facebook.');

    const name = await readLine('Nama file (kosongkan untuk nama otomatis): ') ?? '';
    if (links.length === 1) return { links, name, zip: false };

    while (true) {
      const choice = await readLine('Apakah ingin disimpan sebagai ZIP? (y/n) ');
      if (choice === undefined) throw new Error('Masukkan y atau n untuk melanjutkan.');
      if (/^[yn]$/i.test(choice)) return { links, name, zip: /^y$/i.test(choice) };
      console.log('Masukkan y atau n.');
    }
  } finally {
    signal.removeEventListener('abort', close);
    prompt.close();
    await lines.return();
  }
}

async function publishFile({ path, name }, directory) {
  const extension = extname(name);
  const base = name.slice(0, -extension.length);
  for (let number = 1; ; number++) {
    const fileName = number === 1 ? name : `${base}-${number}${extension}`;
    const destination = join(directory, fileName);
    try {
      await link(path, destination);
      return destination;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

async function main(signal) {
  const [input, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('Jalankan npm run download untuk memasukkan beberapa URL atau ID.');
  const settings = input
    ? { links: [input], name: '', zip: false }
    : await askForDownload(signal);

  const outputDirectory = 'downloads';
  await mkdir(outputDirectory, { recursive: true });
  const directory = await mkdtemp(join(outputDirectory, '.fbdownloader-'));
  try {
    const { files, failures } = await prepareDownloads({
      ...settings,
      directory,
      signal,
      onProgress: (position, total) => console.log(`Mengunduh ${position} dari ${total}…`),
    });
    for (const { position, url, message } of failures) {
      console.error(`Gagal di baris ${position} (${url.toWellFormed()}): ${message}`);
    }
    for (const file of files) {
      signal.throwIfAborted();
      console.log(`Tersimpan di ${await publishFile(file, outputDirectory)}`);
    }
    if (failures.length) process.exitCode = 1;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

process.on('SIGINT', cancel);
try {
  await main(cancellation.signal);
} catch (error) {
  if (cancellation.signal.aborted) {
    console.error('Unduhan dibatalkan.');
    process.exitCode = 130;
  } else {
    console.error(`Gagal. ${downloadError(error)}`);
    process.exitCode = 1;
  }
} finally {
  process.off('SIGINT', cancel);
}
