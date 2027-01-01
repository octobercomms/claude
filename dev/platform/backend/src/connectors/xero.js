// Xero connector — October's own books.
//
// Unlike the client-facing connectors (Stripe, Shopify, etc.) this one serves
// the Accounts module, not a client record. It connects to a single Xero
// organisation via OAuth2, pulls unreconciled bank statement lines, and
// optionally writes coded transactions back.
//
// Token lifecycle: Xero rotates the refresh token on every refresh. The newest
// token is always stored; using a stale one kills the session permanently.

const axios = require('axios');
const db = require('../db');
const { encrypt, decrypt } = require('../utils/encryption');

const API = 'https://api.xero.com/api.xro/2.0';
const TOKEN_URL = 'https://identity.xero.com/connect/token';
const CONNECTIONS_URL = 'https://api.xero.com/connections';
const AUTHORIZE_URL = 'https://login.xero.com/identity/connect/authorize';

const SCOPES = [
  'offline_access',
  'accounting.settings.read',
  'accounting.contacts.read',
  'accounting.reports.trialbalance.read',
  'accounting.reports.profitandloss.read',
  'accounting.reports.balancesheet.read',
  'accounting.banktransactions',
  'accounting.attachments',
].join(' ');

// Token refresh buffer: refresh 5 minutes before expiry.
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

async function getConnection() {
  const { rows } = await db.query('SELECT * FROM xero_connections LIMIT 1');
  if (!rows.length) return null;
  return rows[0];
}

async function getValidToken() {
  const conn = await getConnection();
  if (!conn) throw new Error('No Xero connection. Visit Settings > Accounts > Xero to connect.');

  const now = new Date();
  const expiresAt = new Date(conn.expires_at);

  if (now.getTime() < expiresAt.getTime() - REFRESH_BUFFER_MS) {
    return { accessToken: decrypt(conn.access_token), tenantId: conn.tenant_id };
  }

  console.log('[Xero] Access token expired (was %s), refreshing...', expiresAt.toISOString());
  try {
    const token = await refreshToken(conn);
    console.log('[Xero] Token refreshed successfully');
    return token;
  } catch (err) {
    console.error('[Xero] Token refresh failed:', err.message);
    if (err.response) {
      console.error('[Xero] Xero responded %d: %s', err.response.status, JSON.stringify(err.response.data));
    }
    throw new Error(`Xero token refresh failed: ${err.message}. Reconnect via Settings > Accounts > Xero.`);
  }
}

async function refreshToken(conn) {
  const clientId = process.env.XERO_CLIENT_ID;
  const clientSecret = process.env.XERO_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('XERO_CLIENT_ID and XERO_CLIENT_SECRET must be set');
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const currentRefresh = decrypt(conn.refresh_token);
  if (!currentRefresh) {
    throw new Error('Could not decrypt stored refresh token. The encryption key may have changed since the connection was made.');
  }

  const res = await axios.post(
    TOKEN_URL,
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: currentRefresh,
    }).toString(),
    {
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: XERO_TIMEOUT_MS,
    }
  );

  const { access_token, refresh_token, expires_in } = res.data;
  if (!access_token || !refresh_token) {
    throw new Error('Xero returned empty tokens in refresh response');
  }

  await db.query(
    `UPDATE xero_connections
     SET access_token = $1, refresh_token = $2,
         expires_at = now() + ($3 || ' seconds')::interval,
         updated_at = now()
     WHERE tenant_id = $4`,
    [
      JSON.stringify(encrypt(access_token)),
      JSON.stringify(encrypt(refresh_token)),
      String(expires_in),
      conn.tenant_id,
    ]
  );

  return { accessToken: access_token, tenantId: conn.tenant_id };
}

async function testConnection() {
  const conn = await getConnection();
  if (!conn) return { ok: false, error: 'No Xero connection stored' };

  const now = new Date();
  const expiresAt = new Date(conn.expires_at);
  const expired = now.getTime() >= expiresAt.getTime();
  const status = {
    tenantName: conn.tenant_name,
    tenantId: conn.tenant_id,
    expiresAt: conn.expires_at,
    expired,
    hasClientId: !!process.env.XERO_CLIENT_ID,
    hasClientSecret: !!process.env.XERO_CLIENT_SECRET,
  };

  try {
    const decryptedRefresh = decrypt(conn.refresh_token);
    status.refreshTokenDecrypts = !!decryptedRefresh;
  } catch (err) {
    status.refreshTokenDecrypts = false;
    status.decryptError = err.message;
  }

  if (!expired) {
    try {
      const decryptedAccess = decrypt(conn.access_token);
      status.accessTokenDecrypts = !!decryptedAccess;
    } catch (err) {
      status.accessTokenDecrypts = false;
      status.decryptError = err.message;
    }
  }

  if (expired && status.refreshTokenDecrypts && status.hasClientId && status.hasClientSecret) {
    try {
      await getValidToken();
      status.refreshed = true;
      const updated = await getConnection();
      status.newExpiresAt = updated.expires_at;
    } catch (err) {
      status.refreshed = false;
      status.refreshError = err.message;
    }
  }

  status.ok = !expired || status.refreshed === true;
  return status;
}

function headers(accessToken, tenantId) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'xero-tenant-id': tenantId,
    Accept: 'application/json',
  };
}

const XERO_TIMEOUT_MS = 30_000;

// Rate-limit aware request. Xero allows 60 calls/minute on most endpoints.
// On 429, wait and retry once.
async function xeroGet(path, token, params = {}) {
  const { accessToken, tenantId } = token;
  try {
    const res = await axios.get(`${API}${path}`, {
      headers: headers(accessToken, tenantId),
      params,
      timeout: XERO_TIMEOUT_MS,
    });
    return res.data;
  } catch (err) {
    if (err.response && err.response.status === 429) {
      const retryAfter = parseInt(err.response.headers['retry-after'] || '5', 10);
      await new Promise(r => setTimeout(r, retryAfter * 1000));
      const res = await axios.get(`${API}${path}`, {
        headers: headers(accessToken, tenantId),
        params,
        timeout: XERO_TIMEOUT_MS,
      });
      return res.data;
    }
    throw err;
  }
}

// Corbel DOES NOT WRITE TO XERO. These two functions are the only write
// primitives in the codebase, and they both refuse.
//
// Between 11 November and 2 December 2026 the pre-coding job wrote 236
// fictional Spend Money transactions totalling GBP 78,407.20 into the live
// org for October Communications Ltd. Four identical runs of 59 records, at
// 20:00 on four consecutive Wednesdays, each one approved on creation and
// posted straight to the ledger. See docs/corbel/briefs/xero-write-freeze.md.
//
// The refusal lives here rather than only at the call sites because the call
// sites are the part that keeps getting added. A guard on
// createSpendTransaction stops the job that is known to have done damage; a
// guard on the HTTP verb stops the next one, whatever it turns out to be.
//
// Do not "temporarily" return this to life to get a job working. The route
// back is the brief: suggestions inside Corbel, or an ACCPAY Invoice with
// Status DRAFT, which touches neither the ledger nor the VAT return. A
// BankTransaction has only AUTHORISED and DELETED, so there is no draft of
// it to write, which is why the object is ruled out and not merely gated.
const WRITE_FREEZE = [
  'Corbel is read-only against Xero.',
  'A write was attempted at %s. Nothing was sent.',
  'Reason: the pre-coding job wrote 236 fictional transactions into the live org',
  'between 11 Nov and 2 Dec 2026. See docs/corbel/briefs/xero-write-freeze.md for',
  'what is allowed instead (suggest in Corbel, or a DRAFT ACCPAY Invoice).',
].join(' ');

function writeFrozen(path) {
  const err = new Error(WRITE_FREEZE.replace('%s', path));
  err.code = 'XERO_WRITE_FROZEN';
  return err;
}

async function xeroPost(path, token, body) { // eslint-disable-line no-unused-vars
  throw writeFrozen(`POST ${path}`);
}

async function xeroPut(path, token, body, contentType = 'application/json') { // eslint-disable-line no-unused-vars
  throw writeFrozen(`PUT ${path}`);
}

// The one exception, decided by Daniel on 7 December 2026, and deliberately
// shaped so that it cannot become a general write path.
//
// Attaching a PDF to a bank transaction touches neither the ledger nor the
// VAT return. Of the eight hard rules in the brief, seven do not reach it.
// Rule 2 does, and it is what splits the two controls that used to exist:
// per-row Attach is a human looking at a fuzzy match and clicking, which is
// the approval rule 2 asks for. "Attach all" looped every matched row and
// pushed each one, so an invoice the scanner matched wrongly would have been
// filed against someone else's transaction with nobody looking. That one
// stays gone, at the route and in the UI.
//
// This is a separate primitive rather than a hole in xeroPut, because a hole
// in xeroPut is a hole for every future PUT. xeroPost and xeroPut remain
// absolute refusals. This function is the only write in the codebase that
// works, and the path check below is the whole of its licence: one entity
// type, one GUID, one Attachments segment. A caller that wants anything else
// gets the same refusal as before.
const ATTACHMENT_PATH = /^\/BankTransactions\/[0-9a-fA-F-]{36}\/Attachments\/[^/]+$/;

async function xeroPutAttachment(path, token, body, contentType) {
  if (!ATTACHMENT_PATH.test(path)) {
    const err = writeFrozen(`PUT ${path}`);
    err.message += ' This primitive attaches a file to one bank transaction'
      + ' and reaches nothing else.';
    throw err;
  }
  const { accessToken, tenantId } = token;
  const hdrs = { ...headers(accessToken, tenantId), 'Content-Type': contentType || 'application/octet-stream' };
  const res = await axios.put(`${API}${path}`, body, { headers: hdrs, timeout: XERO_TIMEOUT_MS });
  return res.data;
}

// --- Public API ---

async function getBankAccounts(token) {
  const data = await xeroGet('/Accounts', token, {
    where: 'Type=="BANK"',
  });
  return (data.Accounts || []).map(a => ({
    accountId: a.AccountID,
    name: a.Name,
    code: a.Code,
    currency: a.CurrencyCode,
    type: a.BankAccountType,
  }));
}

async function getBankStatementLines(token, bankAccountId, opts = {}) {
  const whereClauses = [
    'Status=="AUTHORISED"',
    `BankAccount.AccountID==guid("${bankAccountId}")`,
  ];
  if (opts.since) {
    whereClauses.push(`Date >= DateTime(${formatXeroDate(opts.since)})`);
  }

  const data = await xeroGet(
    `/BankTransactions`,
    token,
    {
      where: whereClauses.join(' AND '),
      page: opts.page || 1,
      order: 'Date DESC',
    }
  );

  return (data.BankTransactions || [])
    .filter(tx => tx.IsReconciled !== true)
    .map(tx => ({
      lineRef: tx.BankTransactionID,
      date: parseXeroDate(tx.Date),
      amount: tx.Total,
      currency: tx.CurrencyCode,
      description: tx.Contact ? tx.Contact.Name : (tx.Reference || ''),
      payee: tx.Contact ? tx.Contact.Name : '',
      reference: tx.Reference || '',
      bankAccountId: bankAccountId,
      type: tx.Type,
      lineItems: tx.LineItems || [],
      raw: tx,
    }));
}

// Diagnostic variant: returns raw counts and a sample without filtering.
async function getBankStatementLinesRaw(token, bankAccountId, opts = {}) {
  const whereClauses = [
    'Status=="AUTHORISED"',
    `BankAccount.AccountID==guid("${bankAccountId}")`,
  ];

  const data = await xeroGet(
    `/BankTransactions`,
    token,
    {
      where: whereClauses.join(' AND '),
      page: opts.page || 1,
      order: 'Date DESC',
    }
  );

  const all = data.BankTransactions || [];
  const reconciled = all.filter(tx => tx.IsReconciled === true).length;
  const unreconciled = all.filter(tx => tx.IsReconciled !== true).length;

  const result = { total: all.length, reconciled, unreconciled };

  // Include a sample of up to 3 unreconciled, or 3 reconciled if none unreconciled
  const samples = all.filter(tx => tx.IsReconciled !== true).slice(0, 3);
  if (!samples.length && all.length) {
    const recSamples = all.slice(0, 3);
    result.sample = recSamples.map(tx => ({
      id: tx.BankTransactionID,
      isReconciled: tx.IsReconciled,
      status: tx.Status,
      date: parseXeroDate(tx.Date),
      total: tx.Total,
      type: tx.Type,
      contact: tx.Contact ? tx.Contact.Name : null,
    }));
    result.sampleType = 'reconciled (no unreconciled found)';
  } else if (samples.length) {
    result.sample = samples.map(tx => ({
      id: tx.BankTransactionID,
      isReconciled: tx.IsReconciled,
      status: tx.Status,
      date: parseXeroDate(tx.Date),
      total: tx.Total,
      type: tx.Type,
      contact: tx.Contact ? tx.Contact.Name : null,
    }));
    result.sampleType = 'unreconciled';
  }

  return result;
}

// Fetch all bank transactions across all accounts with full coding data.
// Used by the supplier brain bootstrap to derive account codes, tax rates
// and cadence from real history. Paginates automatically (100 per page).
async function getAllBankTransactions(token, opts = {}) {
  const results = [];
  let page = 1;
  let hasMore = true;

  const whereClauses = ['Status=="AUTHORISED"'];
  if (opts.since) {
    whereClauses.push(`Date >= DateTime(${formatXeroDate(opts.since)})`);
  }

  while (hasMore) {
    const data = await xeroGet('/BankTransactions', token, {
      where: whereClauses.join(' AND '),
      page,
      order: 'Date DESC',
    });

    const txns = data.BankTransactions || [];
    for (const tx of txns) {
      if (!tx.Contact) continue;
      const lineItems = (tx.LineItems || []).map(li => ({
        accountCode: li.AccountCode,
        taxType: li.TaxType,
        description: li.Description,
        amount: li.LineAmount,
      }));
      results.push({
        transactionId: tx.BankTransactionID,
        date: parseXeroDate(tx.Date),
        amount: tx.Total,
        currency: tx.CurrencyCode,
        type: tx.Type,
        isReconciled: tx.IsReconciled,
        contactId: tx.Contact.ContactID,
        contactName: tx.Contact.Name,
        bankAccountId: tx.BankAccount?.AccountID || null,
        reference: tx.Reference || '',
        lineItems,
      });
    }

    if (txns.length < 100) hasMore = false;
    else page++;
  }

  return results;
}

async function getChartOfAccounts(token) {
  const data = await xeroGet('/Accounts', token);
  return (data.Accounts || []).map(a => ({
    code: a.Code,
    name: a.Name,
    type: a.Type,
    taxType: a.TaxType,
    status: a.Status,
    class: a.Class,
  }));
}

async function getTaxRates(token) {
  const data = await xeroGet('/TaxRates', token);
  return (data.TaxRates || []).map(r => ({
    name: r.Name,
    taxType: r.TaxType,
    effectiveRate: r.EffectiveRate,
    status: r.Status,
  }));
}

async function getContacts(token, opts = {}) {
  const params = {};
  if (opts.page) params.page = opts.page;
  if (opts.modifiedSince) params['If-Modified-Since'] = opts.modifiedSince;
  const data = await xeroGet('/Contacts', token, params);
  return (data.Contacts || []).map(c => ({
    contactId: c.ContactID,
    name: c.Name,
    isSupplier: c.IsSupplier,
    isCustomer: c.IsCustomer,
  }));
}

// Write a coded transaction back to Xero (reconciliation write-back).
// This creates the line items on an existing bank transaction so it can
// be reconciled with one click in Xero.
async function createBankTransactionLineItems(token, bankTransactionId, lineItems) {
  const body = {
    BankTransactions: [{
      BankTransactionID: bankTransactionId,
      LineItems: lineItems.map(li => ({
        AccountCode: li.accountCode,
        TaxType: li.taxRate || 'NONE',
        Description: li.description || '',
        LineAmount: li.amount,
      })),
    }],
  };
  return xeroPost('/BankTransactions', token, body);
}

// Attach a file (e.g. an invoice PDF) to a Xero bank transaction.
//
// BankTransactions only. Xero will take an attachment on invoices, contacts
// and more, and none of those have been thought about here. Naming the one
// supported entity is cheaper than discovering later which others leaked in.
//
// PUT rather than POST is also what makes this safe to repeat: Xero replaces
// an attachment of the same filename rather than adding a second one.
async function attachFile(token, entityType, entityId, filename, buffer, contentType) {
  if ('BankTransactions' !== entityType) {
    const err = new Error(
      `Corbel attaches files to bank transactions only, not to ${entityType}. `
      + 'See docs/corbel/briefs/xero-write-freeze.md.'
    );
    err.code = 'XERO_WRITE_FROZEN';
    throw err;
  }
  const path = `/${entityType}/${entityId}/Attachments/${encodeURIComponent(filename)}`;
  return xeroPutAttachment(path, token, buffer, contentType || 'application/octet-stream');
}

// Get the trial balance report for year-end pack.
async function getTrialBalance(token, date) {
  const params = {};
  if (date) params.date = date;
  return xeroGet('/Reports/TrialBalance', token, params);
}

// Get the P&L report.
async function getProfitAndLoss(token, fromDate, toDate) {
  return xeroGet('/Reports/ProfitAndLoss', token, {
    fromDate,
    toDate,
  });
}

// Get the balance sheet.
async function getBalanceSheet(token, date) {
  const params = {};
  if (date) params.date = date;
  return xeroGet('/Reports/BalanceSheet', token, params);
}

// Connection status for the UI.
async function getConnectionStatus() {
  const conn = await getConnection();
  if (!conn) return { connected: false };
  return {
    connected: true,
    tenantName: conn.tenant_name,
    expiresAt: conn.expires_at,
    updatedAt: conn.updated_at,
  };
}

function parseXeroDate(raw) {
  if (!raw) return null;
  const m = String(raw).match(/\/Date\((\d+)([+-]\d{4})?\)\//);
  if (m) return new Date(parseInt(m[1], 10)).toISOString();
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function formatXeroDate(d) {
  const dt = new Date(d);
  return `${dt.getFullYear()},${dt.getMonth() + 1},${dt.getDate()}`;
}

module.exports = {
  SCOPES,
  AUTHORIZE_URL,
  TOKEN_URL,
  CONNECTIONS_URL,
  getConnection,
  getValidToken,
  getBankAccounts,
  getBankStatementLines,
  getBankStatementLinesRaw,
  getAllBankTransactions,
  getChartOfAccounts,
  getTaxRates,
  getContacts,
  createBankTransactionLineItems,
  attachFile,
  getTrialBalance,
  getProfitAndLoss,
  getBalanceSheet,
  getConnectionStatus,
  parseXeroDate,
  testConnection,
  xeroPost,
  xeroPut,
  xeroPutAttachment,
};
