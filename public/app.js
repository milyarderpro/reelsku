import { shortcutLink, splitVideoInputs } from './links.js';

const form = document.querySelector('#download-form');
const linksField = document.querySelector('#links');
const nameField = document.querySelector('#file-name');
const button = form.querySelector('button');
const result = document.querySelector('#result');
const status = document.querySelector('#status');
const failures = document.querySelector('#failures');
const download = document.querySelector('#download-link');
let downloadUrl;

function showFailures(items, count = items.length) {
  failures.hidden = !count;
  for (const { position, url, message } of items) {
    const row = document.createElement('li');
    row.textContent = `Baris ${position} (${url}) — ${message}`;
    failures.append(row);
  }
  if (count > items.length) {
    const row = document.createElement('li');
    row.textContent = `${count - items.length} baris lain gagal diunduh.`;
    failures.append(row);
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (button.disabled) return;
  const links = linksField.value.trim();
  if (!links) {
    linksField.value = '';
    linksField.reportValidity();
    return;
  }

  button.disabled = true;
  button.textContent = 'Menyiapkan…';
  result.hidden = false;
  result.removeAttribute('data-state');
  status.textContent = 'Menyiapkan unduhan…';
  failures.replaceChildren();
  failures.hidden = true;
  download.hidden = true;
  if (downloadUrl) {
    URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
  }

  try {
    const response = await fetch('/api/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ links, name: nameField.value }),
    });
    const type = response.headers.get('Content-Type')?.split(';')[0];
    if (!response.ok) {
      const data = type === 'application/json' ? await response.json() : null;
      showFailures(data?.failures ?? []);
      result.dataset.state = 'error';
      status.textContent = data?.message ?? `Server unduhan mengembalikan HTTP ${response.status}.`;
      return;
    }
    if (type !== 'application/zip' && type !== 'video/mp4') {
      throw new Error('Format unduhan tidak dikenali.');
    }

    const archive = type === 'application/zip';
    const encodedName = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const name = encodedName ? decodeURIComponent(encodedName) : archive ? 'facebook.zip' : 'facebook.mp4';
    const inputs = splitVideoInputs(links);
    const encodedSummary = response.headers.get('X-Download-Summary');
    const summary = encodedSummary ? JSON.parse(decodeURIComponent(encodedSummary)) : { count: inputs.length, failed: 0, rows: [] };
    const details = summary.rows.map(row => ({ ...row, url: inputs[row.position - 1] }));
    showFailures(details, summary.failed);

    status.textContent = archive ? 'Menerima file ZIP…' : 'Menerima file MP4…';
    downloadUrl = URL.createObjectURL(await response.blob());
    status.textContent = archive ? `${summary.count} video siap dalam satu ZIP.` : 'Video siap diunduh.';
    download.href = downloadUrl;
    download.download = name;
    download.textContent = `Unduh ${name}`;
    download.hidden = false;
    download.click();
  } catch {
    result.dataset.state = 'error';
    status.textContent = 'Unduhan belum bisa disiapkan. Coba lagi.';
  } finally {
    button.disabled = false;
    button.textContent = 'Unduh';
  }
});

const shortcut = shortcutLink(location);
if (shortcut) {
  linksField.value = shortcut;
  form.requestSubmit();
}
