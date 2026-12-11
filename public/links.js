export function parseFacebookLink(input) {
  const invalidLink = 'Masukkan ID video berupa angka atau URL Facebook yang diawali https://.';
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error(invalidLink);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error(invalidLink);
  }

  const host = url.hostname;
  if (host !== 'facebook.com' && !host.endsWith('.facebook.com') && host !== 'fb.watch') {
    throw new Error('Link harus berasal dari facebook.com atau fb.watch.');
  }
  url.hash = '';
  return url.href;
}

export function facebookVideoUrls(input) {
  const value = input.trim();
  if (!/^\d+$/.test(value)) return [parseFacebookLink(value)];

  return [
    `https://www.facebook.com/video.php?v=${value}`,
    `https://www.facebook.com/reel/${value}/`,
  ];
}

export function splitVideoInputs(input) {
  return input.split(/\r?\n/).map(link => link.trim()).filter(Boolean);
}

export function shortcutLink({ pathname, search }) {
  let input = pathname.slice(1);
  if (!/^(?:https?:|https?%3a|(?:[a-z\d-]+\.)*facebook\.com(?:\/|$)|fb\.watch(?:\/|$))/i.test(input)) {
    return null;
  }

  try {
    if (/^https?%3a/i.test(input)) input = decodeURIComponent(input);
    if (/^https?:/i.test(input)) {
      input = input.replace(/^(https?:)\/+/, '$1//');
    } else {
      input = `https://${input}`;
    }
    return parseFacebookLink(`${input}${search}`);
  } catch {
    return null;
  }
}
