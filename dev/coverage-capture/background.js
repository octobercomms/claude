// October Coverage Capture — the whole extension, apart from the reader it
// injects and the options page that holds the Corbel address.
//
// Press the toolbar button on an article and it opens Corbel's capture screen
// with what the page published about itself. Corbel shows the piece, you pick the
// client, you log it.
//
// WHY THIS EXISTS: Corbel can already log coverage from a pasted link, and on most
// of the design press that works. It fails on two things, and neither is a
// paywall. A Cloudflare rule or a WAF returns 403 to a datacentre IP, and a
// JS-rendered page returns a shell with no article in it. Both happen on free
// pieces as much as walled ones. A browser you are already using is not
// blocked and has already run the JavaScript, so the same data is sitting
// there in the tab.
//
// WHY IT HOLDS NO CREDENTIAL: the capture travels in the URL fragment, and Corbel
// posts it from the tab with the session cookie it already has. Fragments are
// never sent to a server, so the payload goes from the extension to the Corbel
// page and nowhere else. Nothing is stored in the extension but the Corbel
// address, there is no token to leak from a browser profile, and uninstalling
// it takes nothing with it.
//
// WHAT IT DOES NOT READ: the article text. reader.js deletes the body keys in
// the page before this file ever sees them. A coverage log records that a piece
// ran and what the publisher's own standfirst says it said; reading the piece
// is what the link is for.

importScripts('reader.js');

const DEFAULT_BASE = 'https://omi.octobercomms.com';

// Chrome drops a URL somewhere above 2MB and a huge one is slow to hand over,
// so an unusually large capture is refused with something a person can act on
// rather than silently truncated into a row with half its fields.
const MAX_FRAGMENT = 600000;

async function omiBase() {
  const { omiBase } = await chrome.storage.sync.get('omiBase');
  return String(omiBase || DEFAULT_BASE).replace(/\/+$/, '');
}

/** A capture screen URL for a payload, or null when the payload is too big. */
function captureUrl(base, payload) {
  // encodeURIComponent, not base64: a fragment takes it, it survives a copy
  // and paste of the URL, and it is readable in the address bar, which matters
  // the first time somebody wonders what the extension sent.
  const frag = encodeURIComponent(JSON.stringify(payload));
  if (frag.length > MAX_FRAGMENT) return null;
  return `${base}/coverage-capture#${frag}`;
}

/** A banner in the tab, for the cases where there is no Corbel screen to show. */
async function sayInTab(tabId, message) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [String(message)],
      func: (text) => {
        const el = document.createElement('div');
        el.textContent = text;
        el.setAttribute('role', 'status');
        el.style.cssText = [
          'position:fixed', 'z-index:2147483647', 'top:16px', 'right:16px',
          'max-width:360px', 'padding:12px 14px', 'border-radius:8px',
          'background:#1d1d1f', 'color:#fff', 'font:14px/1.45 system-ui,sans-serif',
          'box-shadow:0 8px 24px rgba(0,0,0,.28)',
        ].join(';');
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 6000);
      },
    });
  } catch (e) { /* a page that refuses injection gets no banner; nothing else breaks */ }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;

  // chrome:// pages, the Web Store and the new-tab page refuse injection, so
  // say why rather than appearing to do nothing.
  if (!/^https?:/i.test(tab.url || '')) {
    await sayInTab(tab.id, 'Open the article first — this reads the page you are on.');
    return;
  }

  let read;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: self.readCoverage,
    });
    read = result && result.result;
  } catch (e) {
    await sayInTab(tab.id, `Could not read this page: ${e.message}`);
    return;
  }

  if (!read || !read.url) {
    await sayInTab(tab.id, 'Nothing to capture on this page.');
    return;
  }

  const base = await omiBase();
  const url = captureUrl(base, read);
  if (!url) {
    // Worth saying rather than hiding: the operator can still paste the link
    // into Corbel, which is the same route minus the page's own data.
    await sayInTab(tab.id, 'This page carries too much data to hand over. Log it in Corbel from the link instead.');
    return;
  }

  await chrome.tabs.create({ url, index: tab.index + 1 });
});

// First install: open the options page, because the extension does nothing
// useful until it knows which Corbel to send to, and a button that silently goes
// to the wrong host is worse than one that asks.
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'install') return;
  const { omiBase: saved } = await chrome.storage.sync.get('omiBase');
  if (!saved) chrome.runtime.openOptionsPage();
});
