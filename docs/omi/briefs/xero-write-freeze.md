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
| `routes/accounts.js` | `POST /queue/write-back`, `POST /drive/attach/:matchId` and `POST /drive/attach-all` also answer 410. |
| `AccountsPanels.jsx` | The four controls that could only fail are removed. `PrecodePanel` deleted. The two "Written to Xero" tiles dropped. Reconcile blurb rewritten. One line in `XeroPanel` stating the boundary. |
| `nav/sections.js`, `SettingsPage.jsx` | The Pre-coding row and panel registration are gone. The "Automation" group is now "Reconciling in Xero". |
| `tests/xero-read-only.test.js` | New. 52 checks: behaviour, source, schedule, the four frozen routes, and that nothing in the frontend posts to one. Wired into `platform-checks.yml`. |

### The four buttons the first pass left behind

The freeze was written in the backend and left four controls on screen that
could only fail. A design review found them; they are worth recording because
the worst of them was a defect the freeze itself introduced.

**`POST /queue/write-back` answered 200.** `writeBackToXero()` returns
`{ written: 0, message }` rather than throwing, and the route wrapped that in
`res.json()`. So "Write back to Xero", the `btn-primary` on the tab the
operator lands on, reported success and did nothing. That is worse than a
button that errors. The route now answers 410 and the button is gone;
Auto-confirm takes the accent, which is correct, because a confirmed coding in
`acct_confirmations` is what the extension reads back beside the bank line.

**"Attach all to Xero", and two per-row "Attach" buttons.** All three posted
through `attachToXero()`. Removed rather than disabled: a disabled primary
button is a permanent advertisement for a capability, and the same argument
retired `WRITE_BACK_ENABLED`.

**`PrecodePanel` rendered the incident as a scoreboard.** `getPrecodeStats()`
counts `status = 'written'` in `acct_precode_log`, and `precodeSupplier()`
wrote such a row for every one of the 236. With the job stopped the panel
showed Status "Has written transactions", Written 236, Total amount 78,407.20
in bold tiles, with nothing saying those were the fictional records. No
retitling fixes that, so the panel is deleted. Its data has two better homes
already shipped: Supplier brain is the same rows with more columns and an
editor, and the Chrome extension puts the same suggestion beside each bank
line on `go.xero.com`.

The same went for two "Written to Xero" stat tiles, on Overview and Reconcile.
Both sat next to a live "Confirmed" tile, counting something that can no
longer increase. A KPI frozen at a number reads as a live number.

**No freeze notice on the Accounts screen.** One line in the Xero connection
panel, present tense: "OMI reads from Xero and does not write to it." A banner
explaining the incident would address the one person who commissioned the fix,
every working day, and would follow the module into any second deployment as an
advertisement for something that went wrong.

### Recommended by the same review, deliberately not built

Development of the accounts section is stopped, so these are recorded rather
than done. In order of value.

1. **Flag the suppliers worth a Bank Rule.** A chip on any supplier with a
   weekly, monthly, quarterly or annual `expected_cadence` and
   `confidence_counter >= 10`, sorted to the top of Supplier brain. This is
   option 3 above made actionable, it is about a day's work, and it retires the
   coding work permanently instead of assisting it every week. The best idea to
   come out of the incident.
2. **A coding-status filter on Supplier brain**, beside the existing VAT
   filter: All / Needs a code / Needs a VAT treatment / Still learning /
   Confident. Backed by columns that already exist, on an endpoint that already
   takes query params. The deleted panel showed the suppliers needing no
   attention; the operator's question is the inverse.
3. **One vocabulary for confidence.** The extension says New / Learning /
   Confident / Settled at 0, 3, 5, 10. Supplier brain says "Settled (10+
   confirmations)", "Learning (<3)" and "Auto-coding". The deleted panel said
   "5+ confirmed codings" and "5x". Three vocabularies for one column. The
   extension's should win, because it is the one read at the moment of the
   decision. "Auto-coding" has to go whatever happens: it names something OMI
   no longer does.
4. **The 236 belong in the audit trail, not nowhere.**
   `GET /accounts/precode/log` already returns them with their Xero transaction
   IDs, which is exactly what deleting them in the Xero UI needs. Two sentences
   and a CSV export inside `AuditPanel`, collapsed, following the pattern
   `ExtensionPanel` already uses for revoked tokens.
5. **`getEligibleSuppliers()` never checked `auto_code`.** A supplier the
   operator had deliberately ticked off was still eligible for pre-coding.
   `rules.js:170` honours the flag correctly, so the checkbox worked for
   suggestions and never worked for writes. Moot now that pre-coding is frozen,
   and a live defect again the moment anything reads that function for a write.
   Its label, "Auto-code transactions", should read "Suggest this coding
   automatically".

Also measured and worth keeping as a general rule: `rowSizeClass` in
`utils/statValue.js` sizes a whole stat row from its longest value, and
`.ds-stat__value--xs` is 19px against a 40px default. The deleted panel's
Status tile held "Last run found nothing eligible", 31 characters, which
dropped all six figures in that row to 19px. **StatStrip value slots take
numbers, not sentences.**

### One open question, which is Daniel's

Should invoice attachment come back as the brief's "only safe write path"?

Attaching a PDF touches neither the ledger nor the VAT return, and filing a
document against a transaction a human has already reconciled is not inferring
a ledger entry. It was frozen because `attachFile()` goes through `xeroPut()`,
which is the chokepoint, rather than because it was judged on its own merits.

Checked against the eight rules rather than asserted: rules 1, 3, 4, 5, 6, 7
and 8 do not reach it. Rule 2 does, and it splits the two controls. The
per-row Attach was a human looking at a fuzzy match and clicking, which is the
approval rule 2 asks for. **"Attach all" was not**: it looped every
`status = 'matched'` row and pushed each one, so an invoice matched wrongly by
the scanner would have been filed against someone else's transaction without
anyone seeing it. If attachment returns, it returns per row with the match
visible, and not in bulk.

It stays frozen until that is decided. The Attach controls are out of the UI
either way, because a button that always fails is worse than a missing
feature.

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
