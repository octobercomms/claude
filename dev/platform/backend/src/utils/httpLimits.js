// How much of a remote response OMI will pull into memory before parsing it.
//
// Every scraper here reads an externally controlled document into a string and
// hands it to cheerio. A timeout bounds how LONG a fetch takes; it does not
// bound how BIG it is, so without a size cap a single source can decide how
// much of the box's memory one poll uses. The platform box is a 4 GB Hetzner
// CX23 and ALL NINETEEN cheerio consumers in src/services/ fetch what they
// parse, every one of them from a source somebody else controls — arbitrary
// client and competitor sites, the design press, government portals. (The
// brief for this work said ten of nineteen; counted on 1 January 2027 it is
// nineteen.) So the bound belongs on the fetch rather than on any one parser's
// tolerance.
//
// axios applies maxContentLength to DECOMPRESSED bytes, and to a chunked
// response with no Content-Length, so it bounds memory rather than bandwidth
// and a lying Content-Length header does not get past it. Verified against
// axios 1.21.0: a 4 MiB body sent as 4 KiB of gzip (1024x) is still refused by
// a 1 MiB cap. That is the property worth having here, because the cheap
// attack on an HTML parser is a small download that expands.
//
// maxBodyLength bounds what we SEND, not what we receive. It is set alongside
// for the POST paths and is not what makes a response safe.

// ── Where the figure comes from ──────────────────────────────────────────────
// Measured on 1 January 2027: 25 fetches across all 13 configured opp_sources
// plus article pages on those hosts, uncompressed bytes.
//
//   all 13 configured source URLs      8,364 B – 1,628,207 B
//     smallest  architecturefoundation.org.uk/news.rss        8,364 B
//     largest   dezeen.com/feed/ (full-content RSS)        1,628,207 B
//   article/detail pages on those hosts
//     architectsjournal.co.uk news     104,990 B –   114,419 B  (4 pages)
//     architecturetoday.co.uk articles 1,676,779 B – 1,698,451 B (4 pages)
//   heaviest single fetch
//     architecturetoday.co.uk homepage                    2,044,150 B
//
// So real pages in this corpus top out just under 2 MiB, and Architecture Today
// serves 1.7 MiB for an ordinary article — not an outlier, its normal weight.
// 8 MiB is about 4x the heaviest page measured. Deliberately not tighter: a cap
// a legitimate page hits drops real opportunities silently, which costs more
// here than the memory does. It is also the figure rssIngest.js already uses,
// so the two feed paths do not disagree.
//
// If you retune this, measure more than twice and quote the range. Two earlier
// bounds in this repo were set from too few samples and both had to move.
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

// robots.txt is not a document, it is a few lines of directives. Google stops
// reading at 500 KiB and nothing here needs more than the first few hundred
// bytes, so it gets its own much tighter bound.
const MAX_ROBOTS_BYTES = 512 * 1024;

// Did this error come from the size cap rather than from the network?
//
// axios reports it as ERR_BAD_RESPONSE with no `err.response`, which matters
// twice over: a retry loop keyed on err.response.status sees `undefined` and
// retries an oversized page it will never fit, and `validateStatus: () => true`
// does NOT suppress it. ERR_BAD_RESPONSE also covers JSON parse failures, so
// the message is what discriminates. That string is axios's own wording and
// could change under an upgrade, which is why tests/response-size-cap.test.js
// pins it against the installed axios: a rename fails a test here instead of
// quietly turning every caller's size handling back into a generic error.
function isResponseTooLarge(err) {
  if (!err) return false;
  if (err.code !== 'ERR_BAD_RESPONSE') return false;
  return /maxContentLength size of \d+ exceeded/i.test(String(err.message || ''));
}

// One wording for the log line, so a skipped page reads the same whichever
// service skipped it.
function tooLargeReason(url, limitBytes = MAX_RESPONSE_BYTES) {
  const mib = (limitBytes / (1024 * 1024)).toFixed(limitBytes % (1024 * 1024) ? 1 : 0);
  return `response exceeded the ${mib} MiB size cap — skipped without parsing (${url})`;
}

module.exports = {
  MAX_RESPONSE_BYTES,
  MAX_ROBOTS_BYTES,
  isResponseTooLarge,
  tooLargeReason,
};
