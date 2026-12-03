// Injected into the tab on click. Reads what the publisher published about
// the piece and returns it. Runs nowhere until the button is pressed: the
// extension asks for activeTab rather than a host permission, so it has no
// standing access to any site.
//
// WHAT THIS DELIBERATELY DOES NOT READ: the article text. Some publishers put
// `articleBody` in their JSON-LD, or the full text in a Next.js payload, while
// showing a wall on screen. A coverage log records that a piece ran, who wrote
// it and what the publisher's own standfirst says it said; reading the piece is
// what the link is for. So the body keys are deleted here, in the page, before
// anything is sent anywhere. The server drops them too, and the database has
// no column for them, but this is the first of the three and the only one that
// keeps the text inside the tab.
//
// It is not a parser. Which field wins, which @type counts as an article, how
// a co-byline reads: all of that lives in the backend, once, so the extension
// and the server-side fetch cannot drift apart. This returns raw blocks and a
// flat meta map.
//
// Everything it needs is declared inside the function, with nothing closed
// over, because chrome.scripting.executeScript({func}) serialises the function
// source and sends it to the tab: a reference to anything outside this body
// would be undefined by the time it runs there.

function readCoverage() {
  // Keys that carry the piece itself rather than a description of it.
  var BODY_KEYS = ['articleBody', 'text', 'articleText', 'body', 'content', 'transcript'];

  // Node types worth sending. Everything else on a page's @graph is site
  // furniture (BreadcrumbList, SearchAction, ItemList) and some of it is very
  // large, which matters because this travels in a URL fragment.
  var KEEP_TYPES = [
    'newsarticle', 'reportagenewsarticle', 'analysisnewsarticle',
    'backgroundnewsarticle', 'opinionnewsarticle', 'reviewnewsarticle',
    'article', 'blogposting', 'report', 'organization', 'person', 'webpage',
  ];

  function typesOf(node) {
    var t = node && node['@type'];
    if (!t) return [];
    return (Array.isArray(t) ? t : [t]).map(function (x) { return String(x || '').toLowerCase(); });
  }

  function keep(node) {
    var types = typesOf(node);
    if (!types.length) return true; // untyped: cheap, and may hold the fields
    for (var i = 0; i < types.length; i++) {
      if (KEEP_TYPES.indexOf(types[i]) !== -1) return true;
    }
    return false;
  }

  // Delete the body keys at every depth. Depth is capped because a crafted or
  // merely enormous graph should not be able to hang the tab.
  function strip(value, depth) {
    if (depth > 8 || !value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      return value.map(function (v) { return strip(v, depth + 1); });
    }
    var out = {};
    Object.keys(value).forEach(function (k) {
      if (BODY_KEYS.indexOf(k) !== -1) return;
      out[k] = strip(value[k], depth + 1);
    });
    return out;
  }

  function flatten(node, into) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(function (n) { flatten(n, into); });
      return;
    }
    var graph = node['@graph'];
    if (Array.isArray(graph)) {
      graph.forEach(function (n) { flatten(n, into); });
      // The wrapper itself carries @context only; its children are the nodes.
      return;
    }
    into.push(node);
  }

  var nodes = [];
  var scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (var i = 0; i < scripts.length; i++) {
    var raw = (scripts[i].textContent || '')
      .replace(/^\s*(?:\/\/|\/\*)?\s*<!\[CDATA\[/, '')
      .replace(/\]\]>\s*(?:\*\/|\/\/)?\s*$/, '')
      .trim();
    if (!raw) continue;
    try {
      flatten(JSON.parse(raw), nodes);
    } catch (e) { /* a broken block is one publisher's bug, not a failure */ }
  }

  var jsonLd = nodes.filter(keep).map(function (n) { return strip(n, 0); });

  // Every meta tag as name/property to content, plus the document title under
  // a key no meta tag can use. The backend decides which answers which field.
  var meta = {};
  var tags = document.querySelectorAll('meta[content]');
  for (var j = 0; j < tags.length; j++) {
    var el = tags[j];
    var key = el.getAttribute('property') || el.getAttribute('name') || el.getAttribute('itemprop');
    if (!key) continue;
    key = key.trim().toLowerCase();
    if (meta[key] === undefined) meta[key] = el.getAttribute('content');
  }
  if (document.title) meta['<title>'] = document.title;

  // The canonical link, so a capture from a syndicated or AMP copy still
  // records the address the client should be sent to.
  var canonical = document.querySelector('link[rel="canonical"]');

  return {
    url: (canonical && canonical.href) || location.href,
    tabUrl: location.href,
    jsonLd: jsonLd,
    meta: meta,
  };
}

// The service worker imports this file and hands the function to
// executeScript. Assigning it here keeps that explicit rather than relying on
// a bare declaration landing on the worker's global scope.
self.readCoverage = readCoverage;
