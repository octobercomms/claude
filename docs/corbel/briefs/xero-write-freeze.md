# Xero: Corbel is read-only, and here is why

**Source:** the incident brief Daniel's PA agent produced on 7 December 2026
after working through the live Xero org, plus Daniel's decisions in
conversation the same day: stop development of the accounts section, and bring
back the per-row invoice attach without the bulk one. The code findings are
this session's, read off the shipped tree and verified line by line.

**Where an implementation plan or a roadmap item disagrees with this file, this file wins**
until Daniel says otherwise. That matters more here than in most
briefs: the thing being ruled out is a feature somebody will want again, and
the reasons it is ruled out are not obvious from the code that remains.

**Status: frozen, 7 December 2026.** Not paused, not gated, not behind a flag.
Every write path from Corbel into Xero refuses except a per-row invoice
attachment, and `tests/xero-read-only.test.js` fails if another comes back.

---

## What happened

Between 11 November and 2 December 2026 the accounts pre-coding job wrote
**236 fictional transactions totalling GBP 78,407.20** into the live Xero org
for October Communications Ltd.

Four identical runs of 59 records, each totalling exactly GBP 19,601.80, at
20:00 on four consecutive Wednesdays. Every record approved on creation,
posted straight to the ledger, stamped "Received through the Xero API from
Corbel" and "Approved by System Generated".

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
2. **Never create anything approved.** If Corbel inferred it rather than observed
   it, a human approves it.
3. **Never run a scheduled write without an idempotency key**, derived from the
   source record, never from a timestamp or a run-time UUID.
4. **Check before you create.** A repeating job must be safe to run twice.
5. **Never guess a tax rate.** If it cannot be determined from the supplier's
   country and VAT status, leave the line for a human.
6. **Never create a contact from a raw vendor string.** Map to an existing Xero
   contact or stop.
7. **Reconciliation is Daniel's decision.** Corbel may suggest. It never marks
   anything reconciled.
8. **One API connection, clearly named,** so every write is identifiable and
   reversible in bulk.

---

## Why the object was wrong, not just the settings

A `BankTransaction` has two states, AUTHORISED and DELETED. There is no draft.
Anything Corbel creates as one is live in the ledger the instant it exists, which
is precisely what happened. No amount of care in the calling code changes that,
which is why the object is ruled out rather than gated.

### What is allowed instead, in order of preference

1. **Write nothing.** Surface the pre-coding as suggestions inside Corbel and
   apply them by hand while reconciling. Zero blast radius, and it is the
   actual requirement: help deciding, not entries appearing.
2. **Draft bills.** If something must land in Xero, an `ACCPAY` Invoice with
   `Status: DRAFT` sits in Purchases awaiting approval, touches neither the
   ledger nor the VAT return, and deletes in bulk without consequence. This is
   the only safe write path.
3. **Bank Rules, by hand.** Xero already codes recurring bank lines natively,
   at the point of reconciliation where it belongs. The API has no endpoint to
   create them, which is a fair signal they are not meant to be automated from
   outside. Corbel's job is to say which rules are worth making.

Reading is where the value was all along: pulling transactions, spotting
recurring spend, flagging duplicates and uncoded items, reporting.

---

## What was changed on 7 December 2026

| File | Change |
|------|--------|
| `src/connectors/xero.js` | `xeroPost()` and `xeroPut()` throw `XERO_WRITE_FROZEN`. `xeroPutAttachment()` is the single narrow exception: one entity type, one GUID, one Attachments segment. `xeroGet()` untouched. |
| `src/services/scheduler.js` | The Wednesday 20:00 registration (`0 20 * * 3`) is **deleted**, not commented out. |
| `src/services/accounts/precode.js` | `createSpendTransaction()` refuses, with the six defects annotated in place above the body that committed them. |
| `src/services/accounts/reconcile.js` | `writeBackToXero()` refuses unconditionally. It was gated behind `WRITE_BACK_ENABLED` and the gate is gone, because a flag that is never set reads as caution and functions as camouflage. |
| `src/services/accounts/invoices.js` | `attachToXero()` is the one write that still works, per row only, and refuses a second attach of the same match. |
| `src/routes/accounts.js` | `POST /precode/run`, `POST /queue/write-back` and `POST /drive/attach-all` answer 410 with the reason, rather than 404. `POST /drive/attach/:matchId` works, and answers 409 when the file is already attached. |
| `src/services/accounts/emailScanner.js` | `attachAndFile()` refuses, being an export with no caller. |
| `AccountsPanels.jsx` | The bulk-attach and write-back controls are removed; the two per-row Attach buttons are back. `PrecodePanel` deleted. The two "Written to Xero" tiles dropped. Reconcile blurb rewritten. One line in `XeroPanel` stating the boundary. |
| `nav/sections.js`, `SettingsPage.jsx` | The Pre-coding row and panel registration are gone. The "Automation" group is now "Reconciling in Xero". |
| `tests/xero-read-only.test.js` | New. 74 checks: behaviour, source, schedule, the three frozen routes, the shape of the one allowed write, and that nothing in the frontend posts to a frozen route. Wired into `platform-checks.yml`. |

### The four buttons the first pass left behind

Two of these came back once the attachment question was settled; see the
section after this one. The point of recording them is the pattern, which is
that the freeze was written in the backend and left four controls on screen
that could only fail. A design review found them; they are worth recording because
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
retired `WRITE_BACK_ENABLED`. The two per-row buttons were then restored, and
"Attach all" was not.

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
panel, present tense: "Corbel reads from Xero and does not write to it." A banner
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
   decision. "Auto-coding" has to go whatever happens: it names something Corbel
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

### The one write Corbel still makes

**Decided by Daniel, 7 December 2026: per-row attach comes back. Bulk does
not.**

Attaching an invoice PDF to a bank transaction touches neither the ledger nor
the VAT return, and Xero's PUT replaces an attachment of the same filename
rather than adding a second, so a repeat is not destructive.

Checked against the eight rules rather than asserted. Seven do not reach it.
Rule 2 does, and it is exactly what separates the two controls that used to
exist:

- **Per-row Attach** is a person looking at a fuzzy match and clicking. The
  click is the approval rule 2 asks for, and the row shows which file is going
  onto which transaction.
- **"Attach all"** looped every row with `status = 'matched'` and pushed each
  one. An invoice the scanner matched wrongly would have been filed against
  someone else's transaction with nobody looking at any of them. It is gone
  from the route and the UI and does not come back.

#### How the exception is shaped so it cannot spread

`xeroPost()` and `xeroPut()` remain absolute refusals. The attachment goes
through a **separate primitive**, `xeroPutAttachment()`, because a hole in
`xeroPut()` would be a hole for every future PUT. Its whole licence is one
literal path check:

```
/^\/BankTransactions\/[0-9a-fA-F-]{36}\/Attachments\/[^/]+$/
```

One entity type, one GUID, one Attachments segment, no wildcards. A filename
containing a slash fails it, so the path cannot be walked out of.
`attachFile()` additionally rejects any entity type but `BankTransactions`:
Xero takes attachments on invoices and contacts too, and none of those have
been thought about.

Two more things follow from rule 2 rather than from the verb:

- **`emailScanner.attachAndFile()` stays frozen.** Not because an email
  invoice is worse than a Drive one, but because nothing calls it. No route,
  no cron: an export with no caller. Wiring it to a scan, or to anything that
  does not show the match, would rebuild "Attach all" under another name. If
  email invoices should be attachable, give them what the Drive ones have: a
  route triggered per row from a table that shows what matched what.
- **`attachToXero()` refuses a second attach** of the same match, with
  `XERO_ALREADY_ATTACHED`, which the route turns into a 409. That is hard rule
  4 applied to the one write that remains.

The guard suite is **74 checks**. Most of them are the shape of this
exception: every refused path tried by name, the allowed one proved to reach
the network, the single `axios.put` counted and located inside the primitive,
and the path regex pinned literally so that loosening a segment fails the
build. Four mutations were run and all four were caught: widening the regex to
any `/Attachments/` path (5 failures), un-freezing `xeroPut` (4), removing the
double-attach guard (2), and putting a bulk-attach button back in the UI (2).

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
- **Tag every record with the run**, not just the integration. "Corbel pre-coded:
  Zoom" said which system wrote it but not which of the four runs, which made
  the duplicates harder to separate than they needed to be.
- **Treat the schedule as dangerous.** This cron ran four times before anyone
  noticed. Any scheduled write reports to Daniel on every run, including the
  runs where it did nothing.
