// The HeyGen card on Settings → Usage went red with HeyGen's own notice:
// "GET /v2/user/remaining_quota has been retired. Use GET /v3/users/me
// instead." The old endpoint answered with one credit integer. The new one
// answers with whichever of three balances the account actually has, and the
// schema marks wallet / subscription / usage_based, and each credit pool,
// `object | null` — so reading `data.wallet.remaining_balance` without a guard
// throws on a subscription account and shows a broken card instead of a figure.
//
// This pins the extraction against the response body documented at
// https://developers.heygen.com/reference/get-current-user, including the part
// that matters for the label: a wallet balance is money in wallet.currency,
// not credits, and the card formats those two differently.
//
//   node tests/heygen-balance.test.js

const assert = require('assert');
const { balanceFromUser } = require('../src/services/heygen');

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

// The documented example body, verbatim from the reference page.
const DOC_EXAMPLE = {
  data: {
    username: 'user_abc123',
    email: 'user@example.com',
    first_name: 'Jane',
    last_name: 'Doe',
    billing_type: 'wallet',
    wallet: {
      currency: 'usd',
      remaining_balance: 125.5,
      auto_reload: { enabled: true, threshold_usd: 10, amount_usd: 50, refill_to_usd: 60 },
    },
    subscription: {
      plan: 'team',
      credits: {
        premium_credits: { remaining: 500, resets_at: '2024-05-01T00:00:00Z' },
        add_on_credits: { remaining: 500, resets_at: '2024-05-01T00:00:00Z' },
      },
    },
    usage_based: {
      spending_current_usd: 42.5,
      spending_cap_usd: 100,
      included_credits: 4444,
      remaining_credits: 4426.9,
    },
  },
};

check('the documented example reads as a wallet balance in its own currency', () => {
  const b = balanceFromUser(DOC_EXAMPLE);
  assert.strictEqual(b.kind, 'wallet');
  assert.strictEqual(b.value, 125.5, 'the decimal must survive — this is not an integer field');
  assert.strictEqual(b.currency, 'USD');
  assert.ok(!/credit/i.test(b.unit_label), `a money balance must not be labelled credits: ${b.unit_label}`);
});

check('a subscription account sums the premium and add-on pools', () => {
  const b = balanceFromUser({
    data: {
      billing_type: 'subscription',
      wallet: null,
      usage_based: null,
      subscription: {
        plan: 'creator',
        credits: {
          premium_credits: { remaining: 500, resets_at: '2024-05-01T00:00:00Z' },
          add_on_credits: { remaining: 120, resets_at: '2024-05-01T00:00:00Z' },
        },
      },
    },
  });
  assert.strictEqual(b.kind, 'subscription');
  assert.strictEqual(b.value, 620);
  assert.strictEqual(b.unit_label, 'credits remaining');
});

check('one null credit pool does not take the other down with it', () => {
  // add_on_credits is `CreditPool | null`. An account on the free plan has the
  // premium pool and no add-ons; reading .remaining off null would throw and
  // the card would read "no balance figure" while 50 credits sat there.
  const b = balanceFromUser({
    data: {
      billing_type: 'subscription',
      subscription: { plan: 'free', credits: { premium_credits: { remaining: 50 }, add_on_credits: null } },
    },
  });
  assert.strictEqual(b.value, 50);
});

check('a usage-based account reports its remaining credits', () => {
  const b = balanceFromUser({
    data: {
      billing_type: 'usage_based',
      wallet: null,
      subscription: null,
      usage_based: { spending_current_usd: 42.5, spending_cap_usd: 100, included_credits: 4444, remaining_credits: 4426.9 },
    },
  });
  assert.strictEqual(b.kind, 'usage_based');
  assert.strictEqual(b.value, 4426.9);
});

check('a zero balance is a figure, not a missing one', () => {
  // The bug this guards: `||` instead of a null check turns an empty wallet
  // into "no balance figure", which is exactly when the figure matters most.
  const b = balanceFromUser({ data: { billing_type: 'wallet', wallet: { currency: 'usd', remaining_balance: 0 } } });
  assert.strictEqual(b.value, 0);
  assert.strictEqual(b.kind, 'wallet');
});

check('no balance block at all returns null rather than throwing', () => {
  assert.strictEqual(balanceFromUser({ data: { billing_type: 'wallet', wallet: null, subscription: null, usage_based: null } }), null);
  assert.strictEqual(balanceFromUser({ data: {} }), null);
  assert.strictEqual(balanceFromUser({}), null);
  assert.strictEqual(balanceFromUser(null), null);
});

check('an unwrapped body works too, in case the envelope is dropped', () => {
  const b = balanceFromUser({ billing_type: 'wallet', wallet: { currency: 'eur', remaining_balance: 12.25 } });
  assert.strictEqual(b.value, 12.25);
  assert.strictEqual(b.currency, 'EUR', 'the currency on the account is the one reported, not a hardcoded USD');
});

check('the retired v2 field is not read any more', () => {
  // A stale cached body, or a proxy answering the old shape, must not be
  // reported as a current balance.
  assert.strictEqual(balanceFromUser({ data: { remaining_quota: 900 } }), null);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
