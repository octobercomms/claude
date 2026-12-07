# Xero: OMI is read-only, and here is why

**Status: frozen, 7 December 2026.** Not paused, not gated, not behind a flag.
Every write path from OMI into Xero refuses, and `tests/xero-read-only.test.js`
fails if one comes back.

The incident record below is from the brief Daniel's PA agent produced on
7 December 2026 after working through the live org. The code findings are this
session's, read off the shipped tree and verified line by line.

---

## What happened

Between 11 November and 2 December 2026 the accounts pre-coding job wrote
**236 fictional transactions totalling GBP 78,407.20** into the live Xero org
for October Communications Ltd.

Four identical runs of 59 records, each totalling exactly GBP 19,601.80, at
20:00 on four consecutive Wednesdays. Every record approved on creation,
posted straight to the ledger, stamped "Received through the Xero API from
October Marketing Intelligence" and "Approved by System Generated".

The damage landed on the profit and loss: expenses overstated by up to
GBP 78,407.20 in a year whose reported position is a GBP 16,518 loss.

### Six defects, each sufficient on its own

| # | Defect | Where it lives in the code |
|---|--------|----------------------------|
| 1 | Wrote `BankTransaction` records directly into a bank account | `services/accounts/precode.js` `createSpendTransaction()` |
| 2 | Wrote them approved, not draft | no `Status` field in the body; a `BankTransaction` has only AUTHORISED and DELETED |
| 3 | No idempotency on a weekly job | no `Idempotency-Key` header anywhere in `connectors/xero.js` |
| 4 | Duplicated payments the bank feed had already recorded | no query for an existing supplier/date/amount before writing |
| 5 | Took vendor strings as contact names | `Contact: { Name: contactName }`, which is how the org acquired a supplier called "I want my name" |
| 6 | One blanket tax rate for everything | `vat_treatment` applied per supplier with no jurisdiction test |

### The near miss worth understanding

Defect 6 is the only reason this is recoverable. Everything was coded Exempt
Expenses, which claims no input VAT, so nothing was wrongly reclaimed from
HMRC.

The code contains the worse version of it. `createSpendTransaction()` reads
`TaxType: taxType || 'INPUT2'`, and INPUT2 is 20% VAT on Expenses. The only
thing that kept that default unreached is the `vat_treatment IS NOT NULL`
clause in `getEligibleSuppliers()`. One supplier row saved without a VAT
treatment, through any other code path, and the quarter would have carried
roughly **GBP 15,680 of input VAT that no supplier ever charged**, on a return
that is still open for filing.

That is a one-column accident away, not a design margin.

---

## The hard rules

Breaking any one of these puts wrong numbers in front of HMRC or an
accountant.

1. **Never POST a `BankTransaction` to the live org.** Bank accounts are owned
   by the bank feed.
2. **Never create anything approved.** If OMI inferred it rather than observed
   it, a human approves it.
3. **Never run a scheduled write without an idempotency key**, derived from the
   source record, never from a timestamp or a run-time UUID.
4. **Check before you create.** A repeating job must be safe to run twice.
5. **Never guess a tax rate.** If it cannot be determined from the supplier's
   country and VAT status, leave the line for a human.
6. **Never create a contact from a raw vendor string.** Map to an existing Xero
   contact or stop.
7. **Reconciliation is Daniel's decision.** OMI may suggest. It never marks
   anything reconciled.
8. **One API connection, clearly named,** so every write is identifiable and
   reversible in bulk.

---

## Why the object was wrong, not just the settings

A `BankTransaction` has two states, AUTHORISED and DELETED. There is no draft.
Anything OMI creates as one is live in the ledger the instant it exists, which
is precisely what happened. No amount of care in the calling code changes that,
which is why the object is ruled out rather than gated.

### What is allowed instead, in order of preference

1. **Write nothing.** Surface the pre-coding as suggestions inside OMI and
   apply them by hand while reconciling. Zero blast radius, and it is the
   actual requirement: help deciding, not entries appearing.
2. **Draft bills.** If something must land in Xero, an `ACCPAY` Invoice with
   `Status: DRAFT` sits in Purchases awaiting approval, touches neither the
   ledger nor the VAT return, and deletes in bulk without consequence. This is
   the only safe write path.
3. **Bank Rules, by hand.** Xero already codes recurring bank lines natively,
   at the point of reconciliation where it belongs. The API has no endpoint to
   create them, which is a fair signal they are not meant to be automated from
   outside. OMI's job is to say which rules are worth making.

Reading is where the value was all along: pulling transactions, spotting
recurring spend, flagging duplicates and uncoded items, reporting.

---

## What was changed on 7 December 2026

| File | Change |
|------|--------|
| `src/connectors/xero.js` | `xeroPost()` and `xeroPut()` throw `XERO_WRITE_FROZEN`. These are the only two write primitives in the codebase, so every path above them dies at the chokepoint. `xeroGet()` untouched. |
| `src/services/scheduler.js` | The Wednesday 20:00 registration (`0 20 * * 3`) is **deleted**, not commented out. |
| `src/services/accounts/precode.js` | `createSpendTransaction()` refuses, with the six defects annotated in place above the body that committed them. |
| `src/services/accounts/reconcile.js` | `writeBackToXero()` refuses unconditionally. It was gated behind `WRITE_BACK_ENABLED` and the gate is gone, because a flag that is never set reads as caution and functions as camouflage. |
| `src/services/accounts/invoices.js` | `attachToXero()` refuses. Matching still records in `acct_invoice_matches`; only the push stops. |
| `src/routes/accounts.js` | `POST /precode/run` answers 410 with the reason, rather than 404. |
| `tests/xero-read-only.test.js` | New. Checks behaviour, source and schedule. Wired into `platform-checks.yml`. |

### Why the freeze sits at the HTTP verb

The call sites are the part that keeps getting added. A guard on
`createSpendTransaction` stops the job that is known to have done damage. A
guard on POST and PUT stops the next one, whatever it turns out to be, and it
is one place to read rather than six to remember.

### What the freeze does not fix

- **The 236 records themselves.** Deleting them is Daniel's and the PA agent's
  work in the Xero UI. The job is stopped first on purpose: deleting while the
  cron was still armed would have meant cleaning up 295 of them a week later.
- **The transfer convention.** Money moving from Wise to PayPal is a transfer
  between bank accounts, never an expense; the expense is recorded once, in
  PayPal, when PayPal pays the supplier. That convention held from July to
  October 2026 and broke in November. `reconcile.js` does not know it, and
  nothing in the queue model expresses it. Separate failure, still open.
- **The token's own permissions.** `connectors/xero.js` requests
  `accounting.banktransactions` and `accounting.attachments`, which are write
  scopes, alongside the read ones. The freeze is in OMI's code; the connection
  itself is still authorised to write. Narrowing that is a reconnect in Xero,
  not a code change, because the stored refresh token keeps the scopes it was
  granted. Worth doing: it makes the freeze true at the boundary rather than
  only in the calling code, and it would have turned the 236 writes into 236
  rejections. Until then, treat the scope list as a loaded gun with the safety
  on in software.
- **Tax treatment.** The reverse-charge test is the invoice, not the supplier
  name: Google Cloud EMEA bills from Dublin, shows its Irish VAT number and
  October's GB number, and charges 0%. That is Reverse Charge Expenses, not
  Exempt. Nothing in OMI makes this distinction today.

---

## Reference data, for whoever builds the read-only version

Organisation: October Communications Ltd, VAT registration GB 176633582.

### Tax rates in the org

| Rate | When it applies |
|------|-----------------|
| 20% (VAT on Expenses) | UK supplier charging UK VAT |
| 5% (VAT on Expenses) | Reduced rate, rare |
| Reverse Charge Expenses (20%) | Overseas supplier, no VAT charged, GB number on the invoice. Google Cloud EMEA, Dropbox International, Readly |
| Exempt Expenses | Genuinely exempt supplies only. **Not a default** |
| No VAT | Bank and payment processor fees |
| Zero Rated Expenses | Zero rated supplies |
| EC Acquisitions (20%) | **Do not use.** Pre-Brexit legacy |
| EC Acquisitions (Zero Rated) | **Do not use.** Pre-Brexit legacy |

### Account codes in use

| Code | Account | Used for |
|------|---------|----------|
| 485 | Subscriptions | Software subscriptions, Google Workspace |
| 463 | IT Software and Consumables | Tooling and consumables |
| 404 | Bank Fees | General bank charges |
| 404-01 | Stripe Fees | Stripe processing |
| 404-02 | Wise Fees | Wise processing |
| 404-03 | Paypal Fees | PayPal processing |
| 326 | Go Cardless fees - COS | GoCardless collection fees, in cost of sales |
| 475 | Sub-contractors | Contractor payments |
| 469 | Rent | Rent |

Processor fees are split by processor. A GoCardless fee does not go to 404.

### Bank accounts

Wise GBP, Wise USD and Wise EUR are the real operating accounts. Stripe,
PayPal and GoCardless accounts in Xero are pass-throughs mirroring the
processors.

---

## Guardrails for any future build

- **Dry run is the default.** Writes require an explicit flag; without it, log
  the payload and send nothing.
- **Develop against the Xero Demo Company**, never the live org.
- **Cap the volume.** Refuse any run that would create more than 10 records
  without a human confirming the count. A job that wants to write 59 has
  either found a real backlog or is broken, and the second is more likely.
- **Log every write** with the Xero record ID returned, so a run reverses by ID
  rather than by hunting the UI.
- **Tag every record with the run**, not just the integration. "OMI pre-coded:
  Zoom" said which system wrote it but not which of the four runs, which made
  the duplicates harder to separate than they needed to be.
- **Treat the schedule as dangerous.** This cron ran four times before anyone
  noticed. Any scheduled write reports to Daniel on every run, including the
  runs where it did nothing.
