import { shortcutLink } from './links.js';

const form = document.querySelector('#download-form');
const linksField = document.querySelector('#links');
const nameField = document.querySelector('#file-name');
const button = form.querySelector('button');
const result = document.querySelector('#result');
const status = document.querySelector('#status');
const failures = document.querySelector('#failures');
const download = document.querySelector('#download-link');

function showFailures(items) {
  failures.hidden = !items.length;
  for (const { position, url, message } of items) {
    const row = document.createElement('li');
    row.textContent = `Baris ${position} (${url}) — ${message}`;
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

  try {
    const response = await fetch('/api/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ links, name: nameField.value }),
    });
    const data = await response.json();
    showFailures(data.failures ?? []);
    if (!response.ok) {
      result.dataset.state = 'error';
      status.textContent = data.message;
      return;
    }

    const archive = data.name.endsWith('.zip');
    status.textContent = archive ? `${data.count} video siap dalam satu ZIP.` : 'Video siap diunduh.';
    download.href = data.download;
    download.download = data.name;
    download.textContent = `Unduh ${data.name}`;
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
