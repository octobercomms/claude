// Time tracking routes.
//
// The permission split is deliberate and is the one thing here worth reading
// twice. Logging time is something anyone signed in does for themselves;
// retainer burn exposes every client's hours and fee, which is commercial
// information about October's own margins. So:
//
//   /api/time/timer, /entries, /log     any authenticated user, their own time
//   /api/time/burn, /retainers          requireAdmin
//
// A viewer reading burn would be reading what each client pays. That is not a
// hypothetical: viewers exist in this platform precisely so somebody can be
// given one client's screens without the rest of the business.

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/clientAccess');
const time = require('../services/timeTracking');

const router = express.Router();
router.use(authenticate);

const wrap = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined) res.json(out);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

/* ─── The timer ─────────────────────────────────────────────────────────── */

// What is running, so a reload does not lose a timer and a second tab cannot
// start a parallel one without noticing.
router.get('/timer', wrap(req => time.running(req.user.id)));

router.post('/timer/start', wrap(req => time.start(req.user.id, req.body || {})));

router.post('/timer/stop', wrap(req => time.stop(req.user.id, req.body || {})));

// One request for everything the quick timer panel opens with. Scoped to the
// caller in the service, not here, so no route can ask for someone else's.
router.get('/recent', wrap(req => time.recentForPanel(req.user.id)));

/* ─── Entries ───────────────────────────────────────────────────────────── */

// Time that has already happened.
router.post('/log', wrap(req => time.logManual(req.user.id, req.body || {})));

// A month of entries. An admin sees everyone's; anyone else sees their own,
// forced server-side rather than filtered in the browser.
router.get('/entries', wrap(req => time.entries({
  month: req.query.month,
  client_id: req.query.client_id,
  user_id: req.user.role === 'admin' ? (req.query.user_id || null) : req.user.id,
})));

// The caller goes in, so a non-admin can only correct or remove their own. Read
// scoping above was always right; these two were not until 1 Jan 2027.
router.patch('/entries/:id', wrap(req => time.updateEntry(req.params.id, req.body || {}, req.user)));

router.delete('/entries/:id', wrap(async (req, res) => {
  await time.deleteEntry(req.params.id, req.user);
  res.status(204).end();
}));

/* ─── Burn and retainers (admin) ────────────────────────────────────────── */

router.get('/burn', requireAdmin, wrap(req => time.burn({ month: req.query.month })));

router.get('/retainers/:clientId', requireAdmin, wrap(async req => ({
  history: await time.retainerHistory(req.params.clientId),
})));

router.put('/retainers/:clientId', requireAdmin,
  wrap(req => time.setRetainer(req.params.clientId, req.body || {})));

module.exports = router;
