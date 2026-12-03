// Parse a pasted block of retainers.
//
// Setting a retainer one client at a time is right for a change and wrong for
// the first afternoon, when every client needs one. This turns that into a
// paste.
//
// The whole risk here is a number that is wrong rather than missing. A fee read
// as 2 instead of 2000, or a line quietly attached to the wrong client, is
// worse than a line that refuses to parse, because nothing downstream will
// ever question it. So:
//
//   nothing is guessed. An unmatched or ambiguous client name is an error on
//   that line, never a best effort;
//
//   a number that does not parse cleanly is an error, not a fallback to zero;
//
//   "£2,000" with comma-separated fields is the obvious trap, since the comma
//   is both the thousands separator and the delimiter. Tabs are preferred when
//   present (a spreadsheet paste), and a comma-delimited line that splits into
//   more fields than the format allows is refused with that reason rather than
//   silently taking "£2" and "000".
//
// Returns every line either way, so the screen can show what it understood
// before anything is written.

const CURRENCIES = ['GBP', 'USD', 'EUR'];
const SYMBOLS = { '£': 'GBP', $: 'USD', '€': 'EUR' };

/**
 * @param {string} text  the pasted block
 * @param {Array<{id: string, name: string}>} clients
 * @returns {{rows: Array, valid: number, errors: number}}
 */
export function parseRetainers(text, clients = []) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    // A header row from a spreadsheet, dropped rather than reported as a
    // broken line that needs fixing.
    .filter(l => !/^client\b/i.test(l));

  const rows = lines.map(line => parseLine(line, clients));
  return {
    rows,
    valid: rows.filter(r => !r.error).length,
    errors: rows.filter(r => r.error).length,
  };
}

function parseLine(line, clients) {
  const base = { line, client_id: null, client_name: null, hours: null, fee: null, currency: 'GBP' };

  // Tabs win when present: a spreadsheet paste is unambiguous, and a comma
  // inside a number is only a problem for the comma-delimited form.
  const hasTabs = /\t/.test(line);
  const parts = (hasTabs ? line.split('\t') : line.split(','))
    .map(p => p.trim())
    .filter((p, i, a) => !(p === '' && i === a.length - 1));

  if (parts.length < 2) {
    return { ...base, error: 'Needs at least a client and the hours a month.' };
  }
  if (!hasTabs && parts.length > 4) {
    // Almost always "£2,000" taken as two fields. Say so rather than reading
    // the first half as the fee.
    return {
      ...base,
      error: `Too many comma-separated fields (${parts.length}). A number with a thousands comma `
        + 'splits in two here — write 2000, or paste from a spreadsheet so the fields are tabs.',
    };
  }

  const [rawName, rawHours, ...rest] = parts;

  // ── the client ───────────────────────────────────────────────────────────
  const match = matchClient(rawName, clients);
  if (match.error) return { ...base, client_name: rawName, error: match.error };

  // ── hours ────────────────────────────────────────────────────────────────
  const hours = toNumber(rawHours);
  if (hours === null) {
    return { ...base, ...match, error: `"${rawHours}" is not a number of hours.` };
  }
  if (hours <= 0) {
    return { ...base, ...match, error: 'Hours a month has to be above zero.' };
  }

  // ── fee and currency, both optional and in either order ──────────────────
  let fee = null;
  let currency = null;
  for (const field of rest) {
    if (!field) continue;
    const code = field.toUpperCase();
    if (CURRENCIES.includes(code)) {
      if (currency && currency !== code) {
        return { ...base, ...match, hours, error: `Two different currencies on one line (${currency} and ${code}).` };
      }
      currency = code;
      continue;
    }
    const sym = SYMBOLS[field[0]];
    const n = toNumber(field);
    if (n === null) {
      return { ...base, ...match, hours, error: `"${field}" is not a fee or a currency.` };
    }
    if (fee !== null) {
      return { ...base, ...match, hours, error: 'Two numbers after the hours — which is the fee?' };
    }
    fee = n;
    // A symbol states the currency; an explicit code later still wins, and a
    // contradiction is caught above.
    if (sym && !currency) currency = sym;
  }

  return { ...base, ...match, hours, fee, currency: currency || 'GBP' };
}

/**
 * Exact first, then a unique partial. Ambiguity is an error, never a pick.
 */
function matchClient(raw, clients) {
  const name = String(raw || '').trim();
  if (!name) return { error: 'No client name.' };
  const norm = (s) => String(s).trim().toLowerCase();

  const exact = clients.filter(c => norm(c.name) === norm(name));
  if (exact.length === 1) return { client_id: exact[0].id, client_name: exact[0].name };
  if (exact.length > 1) {
    return { error: `More than one client is called "${name}".` };
  }

  const partial = clients.filter(c => norm(c.name).includes(norm(name)));
  if (partial.length === 1) return { client_id: partial[0].id, client_name: partial[0].name };
  if (partial.length > 1) {
    return { error: `"${name}" matches ${partial.length} clients: ${partial.map(c => c.name).join(', ')}.` };
  }
  return { error: `No client called "${name}".` };
}

/** `"£2000"`, `"2,000"` (tab form), `"10.5"` -> a number; anything else null. */
function toNumber(raw) {
  const s = String(raw || '').trim().replace(/[£$€\s]/g, '').replace(/,/g, '');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export const _internals = { matchClient, toNumber, parseLine };
