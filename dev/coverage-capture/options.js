// The one setting: which Corbel to hand a capture to. Kept in sync storage so a
// second machine signed into the same Chrome profile needs no setup.

const DEFAULT_BASE = 'https://omi.octobercomms.com';
const input = document.getElementById('base');
const status = document.getElementById('saved');

function normalise(raw) {
  const v = String(raw || '').trim().replace(/\/+$/, '');
  if (!v) return DEFAULT_BASE;
  // A bare host typed without a scheme is the common slip, and http would send
  // a session cookie over the wire in clear, so it is upgraded rather than
  // accepted as typed.
  if (!/^https?:\/\//i.test(v)) return `https://${v}`;
  return v.replace(/^http:\/\//i, 'https://');
}

chrome.storage.sync.get('omiBase').then(({ omiBase }) => {
  input.value = omiBase || DEFAULT_BASE;
});

document.getElementById('save').addEventListener('click', async () => {
  const value = normalise(input.value);
  input.value = value;
  try {
    new URL(value);
  } catch (e) {
    status.textContent = 'That is not an address Corbel can be reached at.';
    return;
  }
  await chrome.storage.sync.set({ omiBase: value });
  status.textContent = `Saved. Captures will open at ${value}.`;
});
