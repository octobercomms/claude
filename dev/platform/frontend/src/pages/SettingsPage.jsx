import React, { useState, useEffect } from 'react';
import ScreenHeading from '../components/ScreenHeading';
import { Link, useLocation } from 'react-router-dom';
import { useScreen } from '../hooks/useScreen';
import { sectionForPath, slugForTab, SECTIONS as SECTIONS_NAV } from '../nav/sections';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import useDocumentTitle from '../hooks/useDocumentTitle';
import ImportWizard from '../components/ImportWizard';
import AddContactModal from '../components/AddContactModal';
import EditContactModal from '../components/EditContactModal';
import ManageUsersPage from './ManageUsersPage';
import LeadsPage from './LeadsPage';
import ProposalsPage from './ProposalsPage';
import ProofLibraryPage from './ProofLibraryPage';
import BookingSettingsPage from './BookingSettingsPage';
import SecurityPanel from '../components/SecurityPanel';
import TypeScalePanel from '../components/TypeScalePanel';
import StrategyTemplatesPanel from '../components/StrategyTemplatesPanel';
import TendersPanel from '../components/TendersPanel';
import AiModelsPanel from '../components/AiModelsPanel';
import IntegrationsPage from './IntegrationsPage';
import { roWrite } from '../utils/readOnly';
import InboxesPanel from '../components/InboxesPanel';
import { useAuth } from '../context/AuthContext';
import { DashboardPanel, ReconcilePanel, RulesPanel, InvoicesPanel, DeadlinesPanel, VatPanel, DigestsPanel, DrivePanel, XeroPanel, ReportsPanel, FxPanel, SuppliersPanel, AuditPanel, ExtensionPanel } from '../components/accounts/AccountsPanels';

// The catalogue these render lives in settings/catalogue.js, so the search
// palette can find a credential by name.

// Two-level navigation (mirrors Corbel's suite pages): three top-level sections,
// each with sub-tabs. Connection sub-tabs that show provider keys map to one or
// more of the CATEGORIES above; the rest render a dedicated panel.
import ReportsPage from './ReportsPage';
import CheckerBenchPage from './CheckerBenchPage';
import { KEY_GROUPS, CATEGORIES, SUBTAB_CATS } from '../settings/catalogue';
import { hasFeature } from '../utils/features';
import RecordTools from '../components/database/RecordTools';
import DatabaseToolsPage from './ContactCleanupPage';
import StatStrip from '../components/shells/StatStrip';
import DangerConfirm from '../components/ui/DangerConfirm';
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { usePrompt } from '../context/PromptContext';

// The page's own list of settings screen keys, per section.
//
// Keys only. These rows used to carry a `label` as well, and nothing rendered
// it: the section panel is built from nav/sections.js, and the drift test
// below compares keys. Two label tables, one of them invisible, is a trap —
// renaming a screen here looks like it worked and changes nothing on screen.
// nav/sections.js holds the labels; this holds the keys it must agree with.
const SECTIONS = [
  // Costs is its own section above Connections, and the row is Usage: what the
  // month has cost is not a connection. AI is split into the models Corbel sends
  // text to and the services that generate something. "Other" is gone, its
  // four unrelated groups re-filed. See nav/sections.js for the reasoning.
  { key: 'costs', subs: [
    { k: 'costs' },
    // Which model runs each feature, beside what each feature has spent.
    // Keyed `models`, not `ai`: the AI credential category is keyed `ai`,
    // and sharing the key is what put the keys on this screen as well.
    { k: 'models' },
  ] },
  { key: 'connections', subs: [
    { k: 'ai' },
    { k: 'gen' },
    { k: 'email' },
    { k: 'ads' },
    { k: 'commerce' },
    { k: 'seo' },
    { k: 'outreach' },
    { k: 'scraping' },
    { k: 'integrations' },
  ] },
  { key: 'database', subs: [
    { k: 'health' },
    { k: 'contacts' },
    { k: 'publications' },
    { k: 'tags' },
    { k: 'tasks' },
    // Cleanup. Seven screens that were a page of their own behind a kebab;
    // they are rows in this section now, so the path carries which one.
    { k: 'duplicates' },
    { k: 'coverage' },
    { k: 'tidy' },
    { k: 'ooo' },
    { k: 'replies' },
    { k: 'pubdupes' },
    { k: 'maintenance' },
  ] },
  { key: 'tools', subs: [
    { k: 'reports' },
    { k: 'strategy' },
    { k: 'praddon' },
    { k: 'checker' },
  ] },
  { key: 'bizdev', subs: [
    { k: 'leads' },
    { k: 'proposals' },
    { k: 'proof' },
    { k: 'booking' },
    { k: 'tenders' },
  ] },
  { key: 'account', subs: [
    { k: 'users' },
    { k: 'security' },
    // The alert email: who the platform tells when a connector fails. It was
    // in "Other", filed next to a report footer.
    { k: 'alerts' },
  ] },
  { key: 'appearance', subs: [
    { k: 'typescale' },
  ] },
  { key: 'accounts', subs: [
    { k: 'overview' },
    { k: 'reconcile' },
    { k: 'rules' },
    { k: 'invoices' },
    { k: 'deadlines' },
    { k: 'vat' },
    { k: 'digests' },
    { k: 'drive' },
    { k: 'suppliers' },
    { k: 'extension' },
    { k: 'xero' },
  ] },
];
const ALL_SUBS = SECTIONS.flatMap(s => s.subs.map(x => x.k));

// The Cleanup group's screens, named rather than derived: the panel's rows,
// this list and the page's own branches have to agree, and routeTargets reads
// this to prove it.
const CLEANUP_SCREENS = ['duplicates', 'coverage', 'tidy', 'ooo', 'replies', 'pubdupes', 'maintenance'];

// Built from sections.js, not written out: four screens point at Maintenance,
// and a renamed row would otherwise leave four dead links — the class this
// repo shipped six of in one commit.
const MAINTENANCE_PATH = `${SECTIONS_NAV.database.base()}/${slugForTab(SECTIONS_NAV.database, 'maintenance')}`;

export default function SettingsPage() {
  const { readOnly, user } = useAuth();
  const [values, setValues] = useState({});
  const [revealed, setRevealed] = useState(false);
  const [visibleKeys, setVisibleKeys] = useState({});
  const [savingSection, setSavingSection] = useState(null);
  const [sectionResult, setSectionResult] = useState(null);
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [testMsg, setTestMsg] = useState('');
  const [testingMoz, setTestingMoz] = useState(false);
  const [mozTestMsg, setMozTestMsg] = useState(null);
  const [testingDfs, setTestingDfs] = useState(false);
  const [dfsTestMsg, setDfsTestMsg] = useState(null);
  const [testingFs, setTestingFs] = useState(false);
  const [fsTestMsg, setFsTestMsg] = useState(null);
  const [testingHg, setTestingHg] = useState(false);
  const [hgTestMsg, setHgTestMsg] = useState(null);
  const [testingPsi, setTestingPsi] = useState(false);
  const [psiTestMsg, setPsiTestMsg] = useState(null);
  // The screen is the path. This page has now been through three ways of
  // holding it: component state plus history.replaceState (which React Router
  // never saw, so a panel row did nothing), then ?tab=, now /settings/<slug>.
  // ALL_SUBS stays as the page's own list of keys; nav/sections.js mirrors it
  // and a test compares the two.
  // Not the literal 'settings' any more. This component serves three
  // sections — Settings, Database and Biz dev — which are three paths over
  // one page, so the section has to come from the path. Hardcoding it sent
  // /database/journalists to the Settings default and looked like the row
  // did nothing.
  const location = useLocation();
  const sectionKey = sectionForPath(location.pathname)?.key || 'settings';
  // The tab title is the section, for the same reason the section itself is:
  // three paths share this component. Hardcoded 'Settings' here outlived the
  // fix two comments above, so /biz-dev read "Settings — <product>" in the
  // browser tab and in anyone's bookmarks and history.
  useDocumentTitle(sectionForPath(location.pathname)?.title || 'Settings');
  const [tab, switchTab] = useScreen(sectionKey);

  // initialValues captures what came back from GET /platform-keys so the
  // save handler can tell "this field was already empty" from "this field
  // was just cleared by the AM" and only post the latter as a delete.
  const [initialValues, setInitialValues] = useState({});

  useEffect(() => {
    api.get('/settings/platform-keys').then(data => {
      setValues(data);
      setInitialValues(data);
    });
  }, []);

  async function toggleReveal(key) {
    if (!revealed) {
      const data = await api.get('/settings/platform-keys/values');
      setValues(data);
      setRevealed(true);
    }
    setVisibleKeys(prev => ({ ...prev, [key]: !prev[key] }));
  }

  function handleChange(key, val) {
    setValues(prev => ({ ...prev, [key]: val }));
  }

  async function handleSaveSection(group) {
    setSavingSection(group.title);
    setSectionResult(null);
    try {
      const body = {};
      let changed = 0;
      for (const k of group.keys) {
        const cur = (values[k.key] == null ? '' : values[k.key]);
        const init = (initialValues[k.key] == null ? '' : initialValues[k.key]);
        if (cur === init) continue;        // untouched
        if (cur === '••••••••') continue;  // still masked; nothing to send
        // Send the new value (or '' meaning "clear it"); backend handles both.
        body[k.key] = cur;
        changed++;
      }
      if (changed === 0) {
        setSectionResult({ title: group.title, ok: false, message: 'No changes to save' });
        return;
      }
      const saved = await api.post('/settings/platform-keys', body);
      // The server only stores keys on its allowlist. A field present here but
      // missing there used to save silently and persist nothing; now it says so
      // instead of showing "Saved" over a value that never left the browser.
      if (saved?.ignored?.length) {
        setSectionResult({
          title: group.title,
          ok: false,
          message: `Not saved: ${saved.ignored.join(', ')}. The server does not accept ${saved.ignored.length === 1 ? 'this key' : 'these keys'} yet.`,
        });
        return;
      }
      // A tenant's own key needs to know which tenant, and the request had no
      // organisation on it. Same class of bug as `ignored` above: it would
      // otherwise report Saved over a value that went nowhere.
      if (saved?.noTenant?.length) {
        setSectionResult({
          title: group.title,
          ok: false,
          message: `Not saved: ${saved.noTenant.join(', ')}. ${saved.noTenant.length === 1 ? 'This key belongs' : 'These keys belong'} to an organisation and the request had none.`,
        });
        return;
      }
      const fresh = await api.get('/settings/platform-keys');
      setValues(fresh);
      setInitialValues(fresh);
      setVisibleKeys({});
      setSectionResult({ title: group.title, ok: true, message: 'Saved' });
      setTimeout(() => setSectionResult(r => (r && r.title === group.title ? null : r)), 4000);
    } catch (err) {
      setSectionResult({ title: group.title, ok: false, message: err.message });
    } finally {
      setSavingSection(null);
    }
  }

  async function handleTestEmail(e) {
    e.preventDefault();
    setSendingTest(true);
    setTestMsg('');
    try {
      await api.post('/settings/test-email', { to: testEmail });
      setTestMsg('Test email sent successfully.');
    } catch (err) {
      setTestMsg(`Error: ${err.message}`);
    } finally {
      setSendingTest(false);
    }
  }

  async function handleTestMoz() {
    setTestingMoz(true);
    setMozTestMsg(null);
    try {
      const result = await api.post('/settings/test-moz', { token: values.MOZ_API_TOKEN });
      setMozTestMsg(result);
    } catch (err) {
      setMozTestMsg({ ok: false, error: err.message });
    } finally {
      setTestingMoz(false);
    }
  }

  async function handleTestDataForSEO() {
    setTestingDfs(true);
    setDfsTestMsg(null);
    try {
      const result = await api.post('/settings/test-dataforseo', {
        login: values.DATAFORSEO_LOGIN,
        password: values.DATAFORSEO_PASSWORD,
      });
      setDfsTestMsg(result);
    } catch (err) {
      setDfsTestMsg({ ok: false, message: err.message });
    } finally {
      setTestingDfs(false);
    }
  }

  async function handleTestFlareSolverr() {
    setTestingFs(true);
    setFsTestMsg(null);
    try {
      // Real end-to-end solve can take 10–20s while the browser spins up.
      const result = await api.post('/settings/test-flaresolverr', {
        url: values.FLARESOLVERR_URL,
      });
      setFsTestMsg(result);
    } catch (err) {
      setFsTestMsg({ ok: false, message: err.message });
    } finally {
      setTestingFs(false);
    }
  }

  async function handleTestHeyGen() {
    setTestingHg(true);
    setHgTestMsg(null);
    try {
      setHgTestMsg(await api.post('/settings/test-heygen', {}));
    } catch (err) {
      setHgTestMsg({ ok: false, message: err.message });
    } finally {
      setTestingHg(false);
    }
  }

  async function handleTestPageSpeed() {
    setTestingPsi(true);
    setPsiTestMsg(null);
    try {
      // Save the key first — the endpoint reads it from the DB. Real PSI call
      // against a sample URL can take ~10s.
      setPsiTestMsg(await api.post('/settings/test-pagespeed', {}));
    } catch (err) {
      setPsiTestMsg({ ok: false, message: err.message });
    } finally {
      setTestingPsi(false);
    }
  }

  // The title is the section's, not the literal word "Settings". This one
  // component serves three sections over three paths, so every Database and
  // Biz dev screen said "Settings" above its own name: Publications read
  // "Settings / Publications" a year after Publications stopped being a
  // setting. ScreenHeading already derives the screen from the path; the
  // heading above it was the only line still hardcoded.
  const sectionTitle = sectionForPath(location.pathname)?.title || 'Settings';

  return (
    <div>
      <div className="kicker"><span className="pip" />Admin</div>
      <header className="hero">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
          gap: 'var(--s3)', flexWrap: 'wrap' }}>
          <div>
            <h1 className="display">{sectionTitle}</h1>
            <ScreenHeading title={sectionTitle} />
          </div>
        </div>
      </header>

      {/* The section strip and the sub-tab bentos are gone: all 26 settings
          are rows in the section panel, grouped the same way SECTIONS groups
          them here. SECTIONS stays as the source of the tab keys and the
          legacy-alias handling; nav/sections.js mirrors its shape, and
          tests/sectionPanel.test.mjs checks the two have not drifted. */}

      {tab === 'integrations' && <IntegrationsPage />}
      {CLEANUP_SCREENS.includes(tab) && (
        <DatabaseToolsPage screen={tab} onScreen={switchTab} />
      )}

      {tab === 'health' && <MediaHealthPanel />}
      {tab === 'contacts' && <ContactsLibrary />}
      {tab === 'tasks' && <JournalistTasks />}
      {tab === 'publications' && <PublicationsPanel />}
      {tab === 'tags' && <TagsManager />}
      {tab === 'users' && <ManageUsersPage />}
      {tab === 'leads' && <LeadsPage />}
      {tab === 'proposals' && <ProposalsPage />}
      {tab === 'proof' && <ProofLibraryPage />}
      {tab === 'booking' && <BookingSettingsPage />}
      {tab === 'tenders' && <TendersPanel />}
      {tab === 'security' && <SecurityPanel />}
      {tab === 'typescale' && <TypeScalePanel />}
      {tab === 'strategy' && <StrategyTemplatesPanel />}
      {tab === 'costs' && (<>
      <CostsPanel />
      <DailySpendChart />
      <SpendControlsPanel />
      <TaskBudgetsPanel />
      <KeywordSpendPanel />
      <PromptCachePanel />
      <CostLogPanel />
      </>)}
      {tab === 'praddon' && <PrAddonPanel />}
      {/* Reports and the checker bench live here rather than in the nav rail:
          both are agency admin touched rarely, and the top rail is four items.
          /reports and /lab/checker redirect in. */}
      {tab === 'reports' && <ReportsPage />}
      {tab === 'checker' && <CheckerBenchPage />}

      {tab === 'models' && <AiModelsPanel />}

      {tab === 'overview' && <DashboardPanel />}
      {tab === 'reconcile' && <ReconcilePanel />}
      {tab === 'rules' && <RulesPanel />}
      {tab === 'invoices' && <InvoicesPanel />}
      {tab === 'deadlines' && <DeadlinesPanel />}
      {tab === 'vat' && <VatPanel />}
      {tab === 'fx' && <FxPanel />}
      {tab === 'fin_reports' && <ReportsPanel />}
      {tab === 'audit' && <AuditPanel />}
      {tab === 'digests' && <DigestsPanel />}
      {tab === 'drive' && <DrivePanel />}
      {tab === 'suppliers' && <SuppliersPanel />}
      {tab === 'extension' && <ExtensionPanel />}
      {tab === 'xero' && <XeroPanel />}

      {SUBTAB_CATS[tab] && (<>
      {/* Provider keys for this section — one or more categories. */}
      <form onSubmit={e => e.preventDefault()} autoComplete="off">
        {/* Dummy fields to prevent browser autofill from hitting real inputs */}
        <input type="text" name="username" style={{ display: 'none' }} autoComplete="username" readOnly />
        <input type="password" name="password" style={{ display: 'none' }} autoComplete="current-password" readOnly />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 'var(--s4)', alignItems: 'start' }}>
          {/* A category or group carrying `feature` drops out while that feature
              is off for this tenant, so a switched-off section leaves no API
              keys behind on the Settings page. */}
          {CATEGORIES.filter(cat => SUBTAB_CATS[tab].includes(cat.title))
                     .filter(cat => !cat.feature || hasFeature(user, cat.feature)).map(cat => {
            const groupsInCat = KEY_GROUPS.filter(g => g.category === cat.title)
                                          .filter(g => !g.feature || hasFeature(user, g.feature));
            const configuredCount = groupsInCat.filter(g => g.keys.some(k => values[k.key] === '••••••••')).length;

            // No accordion, and no card around the category. A sub-tab
            // already shows one category, usually one, so the accordion only
            // ever had one thing to hide and hid it behind a click on
            // arrival. Accordions off, each connection in its own box: the
            // category is now a heading over a stack of boxes, one per
            // connection, which is the thing you came to find.
            return (
              <div key={cat.title}>
                <div className="row between center" style={{ marginBottom: 'var(--s3)' }}>
                  <div>
                    <div className="h3">{cat.title}</div>
                    {cat.description && <div className="body-sm text-muted">{cat.description}</div>}
                  </div>
                  <span className={`chip ${configuredCount === groupsInCat.length ? 'chip-success' : 'chip-accent'}`}>{configuredCount} / {groupsInCat.length}</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
                    {groupsInCat.map(group => {
                      // "Set" = every required key (those without "optional" in the
                      // label) is stored. Turns the section green, like a connected
                      // connector, so configured providers are obvious at a glance.
                      const reqKeys = group.keys.filter(k => !/optional/i.test(k.label));
                      const groupSet = reqKeys.length > 0 && reqKeys.every(k => values[k.key] === '••••••••');
                      return (
                      /* One box per connection.
                         This was a rule between groups inside one card for
                         the category, which read as a single long form: the
                         boundary between "Hunter" and "Serper" was a hairline
                         you had to look for. The category card is gone, so
                         this is one level of chrome, not four, and the thing
                         in the box is the thing you came for. */
                      <div key={group.title} className="card">
                        <div className="row between center" style={{ marginBottom: 'var(--s2)' }}>
                          <div className="h3" style={{ margin: 0 }}>{group.title}</div>
                          {groupSet && <span className="chip chip-success" style={{ fontSize: 'var(--fs-caption)', flex: '0 0 auto' }}>✓ Set</span>}
                        </div>
                        {group.hint && <p className="body-sm text-muted">{group.hint}</p>}
                        {group.note && (
                          <div className="callout callout-warning"><strong>Developer app required.</strong> {group.note}</div>
                        )}
                        {group.scopes && <ScopesBlock scopes={group.scopes} />}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)', marginTop: group.hint || group.note ? 12 : 0 }}>
                          {group.keys.map(({ key, label, placeholder, type, note }) => {
                            // Each row turns green on its own once stored, so a
                            // group with one field deliberately left blank still
                            // shows clearly which keys ARE set (the whole cell only
                            // goes green when every required key is filled).
                            const fieldSet = values[key] === '••••••••';
                            return (
                            <div key={key} className="field">
                              <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)' }}>
                                {label}
                                {fieldSet && <span className="chip chip-success" style={{ fontSize: 'var(--fs-caption)', flex: '0 0 auto' }}>✓ set</span>}
                              </label>
                              <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
                                {type === 'textarea' ? (
                                  <textarea
                                    className="input" rows={4} style={{ flex: 1, fontFamily: 'var(--font-mono, monospace)', fontSize: 'var(--fs-caption)' }}
                                    value={values[key] === '••••••••' ? '' : (values[key] || '')}
                                    placeholder={values[key] === '••••••••' ? 'Already set — enter new value to change' : placeholder}
                                    onChange={e => handleChange(key, e.target.value)}
                                    autoComplete="off"
                                  />
                                ) : (
                                  <input
                                    type={visibleKeys[key] ? 'text' : type}
                                    className="input" style={{ flex: 1 }}
                                    value={values[key] === '••••••••' ? '' : (values[key] || '')}
                                    placeholder={values[key] === '••••••••' ? 'Already set — enter new value to change' : placeholder}
                                    onChange={e => handleChange(key, e.target.value)}
                                    autoComplete="new-password"
                                  />
                                )}
                                {type === 'password' && (
                                  <button
                                    type="button"
                                    onClick={() => toggleReveal(key)}
                                    className="btn btn-secondary btn-sm"
                                    title={visibleKeys[key] ? 'Hide' : 'Show'}
                                  >
                                    {visibleKeys[key] ? '🙈' : '👁️'}
                                  </button>
                                )}
                              </div>
                              <span className="body-xs text-subtle"><code>{key}</code></span>
                              {note && <p className="body-xs text-muted" style={{ marginTop: 'var(--s2)', lineHeight: 1.5, whiteSpace: 'pre-line' }}>{note}</p>}
                            </div>
                            );
                          })}
                        </div>
                        {group.test === 'moz' && (
                          <div style={{ marginTop: 'var(--s3)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
                              <button type="button" onClick={handleTestMoz} disabled={testingMoz}
                                className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                                {testingMoz ? 'Testing…' : 'Test connection'}
                              </button>
                              {mozTestMsg && (
                                <span style={{ fontSize: 'var(--fs-caption)', color: mozTestMsg.ok ? 'var(--positive)' : 'var(--negative)' }}>
                                  {mozTestMsg.ok ? `✓ Authenticated — moz.com reads DA ${mozTestMsg.domain_authority}` : `✗ ${mozTestMsg.error}`}
                                </span>
                              )}
                            </div>
                            {/* Said plainly, because the free allowance is 50
                                a month and a test that quietly spends one is
                                a test you run three times before noticing. */}
                            {mozTestMsg?.note && (
                              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)' }}>
                                {mozTestMsg.note}
                              </div>
                            )}
                          </div>
                        )}
                        {group.test === 'dataforseo' && (
                          <div style={{ marginTop: 'var(--s3)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
                              <button type="button" onClick={handleTestDataForSEO} disabled={testingDfs}
                                className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                                {testingDfs ? 'Testing…' : 'Test connection'}
                              </button>
                              {dfsTestMsg && (
                                <span style={{ fontSize: 'var(--fs-caption)', color: dfsTestMsg.ok ? 'var(--positive)' : 'var(--negative)' }}>
                                  {dfsTestMsg.ok ? '✓ ' : '✗ '}{dfsTestMsg.message}
                                </span>
                              )}
                            </div>
                            {dfsTestMsg && dfsTestMsg.sent && (
                              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)', lineHeight: 1.5 }}>
                                Sent login <code>{dfsTestMsg.sent.login}</code>, password {dfsTestMsg.sent.passwordLength} chars ({dfsTestMsg.sent.passwordPreview}){dfsTestMsg.code != null ? `. DataForSEO code ${dfsTestMsg.code}` : ''}.
                              </div>
                            )}
                          </div>
                        )}
                        {group.test === 'flaresolverr' && (
                          <div style={{ marginTop: 'var(--s3)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
                              <button type="button" onClick={handleTestFlareSolverr} disabled={testingFs}
                                className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                                {testingFs ? 'Testing… (can take ~15s)' : 'Test connection'}
                              </button>
                              {fsTestMsg && (
                                <span style={{ fontSize: 'var(--fs-caption)', color: fsTestMsg.ok ? 'var(--positive)' : 'var(--negative)' }}>
                                  {fsTestMsg.ok ? '✓ ' : '✗ '}{fsTestMsg.message}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)', lineHeight: 1.5 }}>
                              Pings the service and solves a sample page end-to-end. Save the URL first if you've just changed it.
                            </div>
                          </div>
                        )}
                        {group.test === 'pagespeed' && (
                          <div style={{ marginTop: 'var(--s3)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
                              <button type="button" onClick={handleTestPageSpeed} disabled={testingPsi}
                                className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                                {testingPsi ? 'Testing… (~10s)' : 'Test connection'}
                              </button>
                              {psiTestMsg && (
                                <span style={{ fontSize: 'var(--fs-caption)', color: psiTestMsg.ok ? 'var(--positive)' : 'var(--negative)' }}>
                                  {psiTestMsg.ok ? '✓ ' : '✗ '}{psiTestMsg.message}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)', lineHeight: 1.5 }}>
                              Save the key first, then this runs a real PageSpeed check against a sample URL.
                            </div>
                          </div>
                        )}
                        {group.test === 'heygen' && (
                          <div style={{ marginTop: 'var(--s3)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
                              <button type="button" onClick={handleTestHeyGen} disabled={testingHg}
                                className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                                {testingHg ? 'Testing… (up to ~20s)' : 'Test connection'}
                              </button>
                              {hgTestMsg && (
                                <span style={{ fontSize: 'var(--fs-caption)', color: hgTestMsg.ok ? 'var(--positive)' : 'var(--negative)' }}>
                                  {hgTestMsg.ok ? '✓ ' : '✗ '}{hgTestMsg.message}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)', lineHeight: 1.5 }}>
                              Pings HeyGen with the saved key. Save the key first if you've just changed it. Tells you if it's the key (✗ rejected) or the connection (✗ didn't respond).
                            </div>
                          </div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', marginTop: 'var(--s4)' }}>
                          <button type="button" onClick={() => handleSaveSection(group)} disabled={savingSection === group.title}
                            className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                            {savingSection === group.title ? 'Saving…' : 'Save'}
                          </button>
                          {sectionResult && sectionResult.title === group.title && (
                            <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: sectionResult.ok ? 'var(--positive)' : 'var(--negative)' }}>
                              {sectionResult.ok ? '✓ Saved' : `✗ ${sectionResult.message}`}
                            </span>
                          )}
                        </div>
                      </div>
                      );
                    })}

                    {cat.hasTestEmail && (
                      <div style={{ borderTop: "2px solid var(--accent-soft)", paddingTop: 'var(--s4)' }}>
                        <div className="h3 mb-2">Send Test Email</div>
                        <p className="body-sm text-muted">Verify your email provider after saving credentials above.</p>
                        <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s3)', flexWrap: 'wrap' }}>
                          <input
                            type="email" placeholder="Send test email to…"
                            value={testEmail} onChange={e => setTestEmail(e.target.value)}
                            className="input" style={{ flex: '1 1 200px' }}
                          />
                          <button type="button" {...roWrite(readOnly, { onClick: handleTestEmail, disabled: sendingTest })} className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)' }}>
                            {sendingTest ? 'Sending…' : 'Send Test'}
                          </button>
                        </div>
                        {testMsg && <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--fs-caption)', color: testMsg.startsWith('Error') ? 'var(--negative)' : 'var(--positive)' }}>{testMsg}</div>}
                      </div>
                    )}
                    {/* Not a key/value group: a list with its own add, test and
                        per-mailbox switches. Lives here because it is the
                        Outreach plumbing an operator comes to this page for. */}
                    {cat.title === 'Outreach' && <InboxesPanel />}
                </div>
              </div>
            );
          })}
        </div>
      </form>
      </>)}
    </div>
  );
}

function ScopesBlock({ scopes }) {
  const [copied, setCopied] = useState(false);
  const csv = scopes.values.join(',');
  async function copy() {
    try {
      await navigator.clipboard.writeText(csv);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  }
  return (
    <div className="card" style={{ marginTop: 'var(--s3)', padding: "var(--s3) var(--s3)", background: "var(--surface-raised)" }}>
      <div className="row between" style={{ gap: 'var(--s3)', marginBottom: 'var(--s2)', alignItems: "flex-start" }}>
        <div>
          <div className="caption">{scopes.label}</div>
          {scopes.help && <div className="body-xs text-muted mt-2">{scopes.help}</div>}
        </div>
        <button type="button" onClick={copy} className="btn btn-secondary btn-sm">
          {copied ? '✓ Copied' : 'Copy all'}
        </button>
      </div>
      <code className="card" style={{ display: "block", fontSize: 'var(--fs-caption)', fontFamily: "monospace", padding: "var(--s2) var(--s2)", wordBreak: "break-all" }}>{csv}</code>
      <div className="row wrap mt-3" style={{ gap: 'var(--s1)' }}>
        {scopes.values.map(s => (
          <span key={s} className="chip chip-outline" style={{ fontFamily: "monospace", fontSize: 'var(--fs-caption)' }}>{s}</span>
        ))}
      </div>
    </div>
  );
}

// Publications — the shared outlet list behind press coverage. The
// duplicate-detection / merge flow now lives in the Cleanup Centre (same place
// as the Contacts equivalent), so this panel is the live list + inline rename
// + per-row delete only.
function PublicationsPanel() {
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState(null);
  const [outlets, setOutlets] = useState(null);
  const [outletSearch, setOutletSearch] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [openOutlet, setOpenOutlet] = useState(null);
  const [rssBusy, setRssBusy] = useState(null); // outlet id being resolved, or 'sweep'
  // A pending bulk delete: { ids, noun, detail }. Held in state rather than
  // run from a confirm() so the count has to be typed before anything goes.
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Auto-discover one publication's RSS feed.
  async function findRss(o) {
    setRssBusy(o.id);
    try {
      const r = await api.post(`/pr/outlets/${o.id}/find-rss`, {});
      setOutlets((list) => list.map((x) => (x.id === o.id ? { ...x, rss_status: r.rss_status, rss_url: r.rss_url || null } : x)));
    } catch (e) { setErr(e.message); }
    finally { setRssBusy(null); }
  }
  // Load the list, and reload it when the search term changes.
  //
  // This was deleted on 1 November as collateral: it sat directly under the
  // "Find websites + feeds" sweep handler, that button moved to Database
  // tools, and the effect went out with the handler. Nothing replaced it, so
  // `outlets` stayed null and the screen showed "Loading…" for ever — the
  // whole Publications list, gone, on a change about where a button lives.
  //
  // Server-side ILIKE rather than filtering in the browser: the unfiltered
  // list is the top 2,000 by coverage, so a zero-coverage outlet (Vogue.nl
  // and friends) is not in it and can only be found by asking the server.
  // Debounced so a search does not hit the API on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      const path = outletSearch.trim() ? `/pr/outlets?q=${encodeURIComponent(outletSearch.trim())}` : '/pr/outlets';
      api.get(path).then((r) => { setOutlets(r.items || []); setSelected(new Set()); }).catch((e) => setErr(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [outletSearch]);

  async function setTier(id, tier) {
    setOutlets((list) => list.map((o) => (o.id === id ? { ...o, tier } : o)));
    try { await api.patch(`/pr/outlets/${id}`, { tier }); } catch (e) { setErr(e.message); }
  }

  async function deleteOutlet(o) {
    const tail = o.coverage || o.contacts
      ? `${o.coverage || 0} coverage entr${o.coverage === 1 ? 'y' : 'ies'} and ${o.contacts || 0} journalist${o.contacts === 1 ? '' : 's'} will be detached (kept, but their Publication field becomes blank).`
      : 'No coverage or journalists attached.';
    if (!confirm(`Delete "${o.name}"?\n\n${tail}\n\nCannot be undone.`)) return;
    try {
      await api.delete(`/pr/outlets/${o.id}`);
      setOutlets((list) => list.filter((x) => x.id !== o.id));
      setSelected((s) => { const n = new Set(s); n.delete(o.id); return n; });
    } catch (e) { setErr(e.message); }
  }

  const TIERS = [['', '—'], ['1', 'T1 · premium'], ['2', 'T2 · broad'], ['3', 'T3 · blog']];
  const visibleOutlets = (outlets || []).filter((o) => !outletSearch.trim() || (o.name || '').toLowerCase().includes(outletSearch.trim().toLowerCase()));
  const totalCount = outlets ? outlets.length : 0;
  const shownCount = Math.min(visibleOutlets.length, 500);

  function toggleRow(id) {
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  function toggleAllVisible() {
    setSelected((s) => {
      const ids = visibleOutlets.slice(0, 500).map((o) => o.id);
      const allSelected = ids.every((id) => s.has(id));
      const n = new Set(s);
      if (allSelected) ids.forEach((id) => n.delete(id));
      else ids.forEach((id) => n.add(id));
      return n;
    });
  }

  // What a set of publications takes with it, in the operator's own terms.
  function attachmentNote(rows) {
    const t = rows.reduce((acc, o) => ({
      coverage: acc.coverage + (o?.coverage || 0),
      contacts: acc.contacts + (o?.contacts || 0),
    }), { coverage: 0, contacts: 0 });
    return `${t.coverage.toLocaleString()} coverage ${t.coverage === 1 ? 'entry' : 'entries'} and ${t.contacts.toLocaleString()} journalist${t.contacts === 1 ? '' : 's'} are detached, not deleted: they are kept, and their Publication field becomes blank.`;
  }

  function askDeleteSelected() {
    if (!selected.size) return;
    const rows = Array.from(selected).map((id) => (outlets || []).find((x) => x.id === id)).filter(Boolean);
    setPendingDelete({ ids: Array.from(selected), noun: 'publication', detail: attachmentNote(rows) });
  }

  function askDeleteAllMatching() {
    if (!visibleOutlets.length) return;
    // Only the rows the list actually drew. The old button read "Delete all
    // 2000 matching" while the list showed 500, so one click deleted 1,500
    // publications nobody had looked at.
    const rows = visibleOutlets.slice(0, 500);
    setPendingDelete({
      ids: rows.map((o) => o.id),
      noun: 'publication',
      detail: `${attachmentNote(rows)}${visibleOutlets.length > rows.length ? ` This deletes the ${rows.length} shown; ${(visibleOutlets.length - rows.length).toLocaleString()} more match and are left alone. Narrow the search to reach them.` : ''}`,
    });
  }

  async function runPendingDelete() {
    if (!pendingDelete) return;
    const ids = pendingDelete.ids;
    setDeleting(true);
    try {
      await api.post('/pr/outlets/bulk-delete', { ids });
      const gone = new Set(ids);
      setOutlets((list) => list.filter((x) => !gone.has(x.id)));
      setSelected(new Set());
      setPendingDelete(null);
    } catch (e) { setErr(e.message); }
    finally { setDeleting(false); }
  }

  function exportOutletsCsv() {
    if (!outlets || !outlets.length) return;
    const header = ['Publication', 'Tier', 'Coverage', 'Contacts', 'Region', 'Domain'];
    const rows = outlets.map((o) => [o.name || '', o.tier || '', o.coverage || 0, o.contacts || 0, o.region || '', o.domain || '']);
    const csv = [header, ...rows].map((r) => r.map((v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'publications.csv'; a.click();
    URL.revokeObjectURL(url);
  }

  const allVisibleSelected = visibleOutlets.length > 0 && visibleOutlets.slice(0, 500).every((o) => selected.has(o.id));

  return (
    <>
    <Card style={{ marginBottom: 'var(--s4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--s3)', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 280px', minWidth: 0 }}>
          <CardTitle>Publications</CardTitle>
          <p className="body-sm text-muted">
            The outlets behind your coverage, shared across all clients. Set a <strong>tier</strong> — T1 premium
            titles, T2 broad, T3 blogs/microbloggers — to prioritise targeting and reporting. (Tier is the
            publication's; a journalist inherits it.)
          </p>
        </div>
        <RecordTools primary={
          <button onClick={() => setAdding(true)} className="btn btn-primary btn-sm">+ Add publication</button>
        }>
          <button onClick={exportOutletsCsv} disabled={!outlets?.length} className="btn btn-secondary btn-sm"
            title={outlets?.length ? `${outlets.length.toLocaleString()} publication${outlets.length === 1 ? '' : 's'}, as a spreadsheet.` : 'Nothing to export yet.'}>
            ↓ Export CSV
          </button>
        </RecordTools>
      </div>
      {/* Find websites + feeds moved to Database tools › Maintenance on
          1 November. "i think i have to select publications or not?" was the
          question it kept raising, and the answer — it runs over everything,
          ignoring your selection — is the definition of a whole-database job
          sitting on a list screen. */}
      <p className="body-xs text-subtle" style={{ margin: 'var(--s3) 0 0', maxWidth: 640, lineHeight: 1.5 }}>
        Websites and feeds fill in on their own overnight.{' '}
        <Link to={MAINTENANCE_PATH}>Run a batch now</Link>, along with the rest of the
        database jobs.
      </p>
      <input className="input" placeholder="Search publications…" value={outletSearch} onChange={(e) => setOutletSearch(e.target.value)} style={{ maxWidth: 320, margin: 'var(--s3) 0' }} />

      {outlets && (
        <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', flexWrap: 'wrap', margin: 'var(--s2) 0 var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
          <span>{selected.size} selected · Showing {shownCount.toLocaleString()} of {totalCount.toLocaleString()} matching</span>
          <div style={{ flex: 1 }} />
          {selected.size > 0 && (
            <button onClick={askDeleteSelected} className="btn btn-sm btn-danger">
              Delete selected ({selected.size})
            </button>
          )}
          {visibleOutlets.length > 0 && (
            <button onClick={askDeleteAllMatching} className="btn btn-sm btn-danger">
              Delete all {shownCount.toLocaleString()} shown
            </button>
          )}
        </div>
      )}

      {/* A full-width table, and the record in a modal.
          It was a 300px picker rail with the profile squeezed into the
          remaining third, which is the shape for a short list you scan. This
          is 2,000 publications with six facts each, and the facts were the
          thing you could not see: tier, coverage, journalists, region and
          whether a feed had been found all competed for one narrow line.
          Journalists, the sibling screen, is already a table that opens a
          modal. */}
      {!outlets ? <p className="body-sm text-muted">Loading…</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} aria-label="Select all visible" />
                </th>
                <th>Publication</th>
                <th>Tier</th>
                <th className="num">Coverage</th>
                <th className="num">Journalists</th>
                <th>Region</th>
                <th>Feed</th>
                <th style={{ width: 40 }}></th>
              </tr>
            </thead>
            <tbody>
              {!visibleOutlets.length && (
                <tr><td colSpan={8} style={{ color: 'var(--text-subtle)', padding: 'var(--s5)' }}>
                  No publications{outletSearch ? ' match that search' : ' yet'}.
                </td></tr>
              )}
              {visibleOutlets.slice(0, 500).map((o) => (
                <tr key={o.id}>
                  <td>
                    <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggleRow(o.id)} aria-label={`Select ${o.name}`} />
                  </td>
                  <td className="strong">
                    <button
                      type="button"
                      onClick={() => setOpenOutlet(o)}
                      className="btn-link"
                      style={{ font: 'inherit', textAlign: 'left' }}
                    >
                      {o.name}
                    </button>
                    {o.domain && <div className="body-xs text-subtle">{o.domain}</div>}
                  </td>
                  <td>
                    <select className="input" value={o.tier || ''} onChange={(e) => setTier(o.id, e.target.value)} style={{ padding: '2px 6px', fontSize: 'var(--fs-caption)' }}>
                      {TIERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                    </select>
                  </td>
                  <td className="num">{(o.coverage || 0).toLocaleString()}</td>
                  <td className="num">{(o.contacts || 0).toLocaleString()}</td>
                  <td className="body-xs text-subtle">{o.region || '—'}</td>
                  <td>
                    {rssBusy === o.id ? <span className="body-xs text-subtle">…</span>
                      : o.rss_status === 'found' && o.rss_url
                        ? <a href={o.rss_url} target="_blank" rel="noopener noreferrer" title={`Feed: ${o.rss_url}`} className="btn-link" style={{ fontSize: 'var(--fs-caption)' }}>feed</a>
                        : o.rss_status === 'none'
                          ? <button onClick={() => findRss(o)} title="No feed found — click to try again" className="btn-icon btn-icon-sm">—</button>
                          : <button onClick={() => findRss(o)} title="Find this publication's RSS feed" className="btn-icon btn-icon-sm">＋</button>}
                  </td>
                  <td>
                    <button onClick={() => deleteOutlet(o)} title="Delete publication" aria-label="Delete" className="btn-icon danger">×</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {adding && (
        <AddOutletModal
          onClose={() => setAdding(false)}
          onCreated={(o) => {
            // Straight to the top of the list rather than a refetch: the list
            // is ordered by coverage, and a new publication has none, so a
            // refetch would file it below 2,000 others and read as a failure.
            setOutlets((list) => [o, ...(list || [])]);
            setAdding(false);
            setOpenOutlet({ id: o.id });
          }}
          onExisting={(o) => { setAdding(false); setOpenOutlet({ id: o.id }); }}
        />
      )}

      {openOutlet && (
        <OutletEditModal
          key={openOutlet.id}
          outletId={openOutlet.id}
          onClose={() => setOpenOutlet(null)}
          onSaved={(patched) => {
            setOutlets((list) => list.map((x) => (x.id === patched.id ? { ...x, ...patched } : x)));
          }}
          onDeleted={(id) => {
            setOutlets((list) => list.filter((x) => x.id !== id));
            setSelected((sel) => { const n = new Set(sel); n.delete(id); return n; });
            setOpenOutlet(null);
          }}
        />
      )}

      {pendingDelete && (
        <DangerConfirm
          count={pendingDelete.ids.length}
          noun={pendingDelete.noun}
          detail={pendingDelete.detail}
          busy={deleting}
          onConfirm={runPendingDelete}
          onClose={() => setPendingDelete(null)}
        />
      )}

      {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s2)' }}>{err}</div>}
    </Card>
    </>
  );
}

// Add a publication by hand.
//
// Until 1 November a publication could only arrive by being named in coverage
// or by a CSV import, so a title you wanted to pitch but had never covered
// could not be put in the database at all.
//
// Name is the only required field, because the rest fills itself in: the
// nightly feed job finds the website and the RSS feed, and ✨ Generate writes
// the About line from coverage once there is any. A form that demanded six
// fields would get a name and five blanks.
//
// A clashing name or domain comes back 409 with the row it clashed with, and
// this offers to open it. Every dedup tool on the Database tools page exists
// because near-identical publications got in; a create form that waved them
// through would be feeding it.
function AddOutletModal({ onClose, onCreated, onExisting }) {
  const [form, setForm] = useState({ name: '', url: '', tier: '', region: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const [clash, setClash] = useState(null);
  const update = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setErr(null); setClash(null); };

  async function save() {
    if (!form.name.trim() || saving) return;
    setSaving(true); setErr(null); setClash(null);
    try {
      const created = await api.post('/pr/outlets', form);
      onCreated(created);
    } catch (e) {
      // api.js throws with the body attached where there is one, so the 409's
      // existing row survives the trip. Without it this would say "already in
      // the database" and leave you to go and find it.
      const existing = e?.body?.existing || e?.existing;
      if (existing) { setClash(existing); setErr(null); }
      else setErr(e.message);
    } finally { setSaving(false); }
  }

  const onSubmit = (e) => { e.preventDefault(); save(); };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={onSubmit} className="modal" style={{ padding: 'var(--s6)' }}>
        <div className="modal-head">
          <h2 style={{ fontSize: 'var(--fs-title)', fontWeight: 700, margin: 0 }}>Add a publication</h2>
          <button type="button" onClick={onClose} className="modal-close">×</button>
        </div>

        {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)', padding: '0 0 var(--s2)' }}>{err}</div>}
        {clash && (
          <div style={{ padding: 'var(--s3)', background: 'var(--warning-soft)', borderRadius: 'var(--r-sm)',
            marginBottom: 'var(--s3)', display: 'flex', gap: 'var(--s3)', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="body-sm" style={{ flex: 1, minWidth: 200 }}>
              <strong>{clash.name}</strong> is already in the database{clash.domain ? ` (${clash.domain})` : ''}.
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onExisting(clash)}>
              Open it
            </button>
          </div>
        )}

        <div className="grid">
          <MField label="Name" full>
            <input className="input" autoFocus value={form.name} onChange={(e) => update('name', e.target.value)}
              placeholder="Dezeen" />
          </MField>
          <MField label="Website" full>
            <input className="input" value={form.url} onChange={(e) => update('url', e.target.value)}
              placeholder="dezeen.com" />
          </MField>
          <MField label="Tier">
            <select className="input" value={form.tier} onChange={(e) => update('tier', e.target.value)}>
              <option value="">Not set</option>
              <option value="T1">T1 — premium</option>
              <option value="T2">T2 — broad</option>
              <option value="T3">T3 — blogs / microbloggers</option>
            </select>
          </MField>
          <MField label="Region">
            <input className="input" value={form.region} onChange={(e) => update('region', e.target.value)}
              placeholder="UK" />
          </MField>
          <MField label="Notes" full>
            <textarea className="input" rows={2} value={form.notes} onChange={(e) => update('notes', e.target.value)}
              placeholder="Why this one matters, who you know there." />
          </MField>
        </div>

        <p className="body-xs text-subtle" style={{ margin: 'var(--s3) 0 0' }}>
          The feed and the About line fill in on their own. Only the name is needed now.
        </p>

        <div className="row end" style={{ marginTop: 'var(--s4)' }}>
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={!form.name.trim() || saving} className="btn btn-primary">
            {saving ? 'Adding…' : 'Add publication'}
          </button>
        </div>
      </form>
    </div>
  );
}

// Full-profile publication modal. Same shape as EditContactModal so the AM
// gets the same interaction model whether they click a contact or a
// publication. Fetches everything fresh from /pr/outlets/:id (summary,
// journalists, coverage history) rather than relying on the row data.
function OutletEditModal({ outletId, onClose, onSaved, onDeleted }) {
  const { readOnly } = useAuth();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const [gen, setGen] = useState(false);

  useEffect(() => {
    api.get(`/pr/outlets/${outletId}`).then((d) => {
      setData(d);
      setForm({
        name: d.name || '', summary: d.summary || '', tier: d.tier || '',
        region: d.region || '', notes: d.notes || '', domain: d.domain || '',
      });
    }).catch((e) => setErr(e.message));
  }, [outletId]);

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!data || !form) {
    const loading = err ? <p style={{ color: 'var(--negative)' }}>{err}</p> : <p style={{ color: 'var(--text-subtle)' }}>Loading…</p>;
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div onClick={(e) => e.stopPropagation()} className="modal" style={{ padding: 'var(--s6)' }}>
          {loading}
        </div>
      </div>
    );
  }

  const update = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  async function save() {
    setSaving(true);
    try {
      await api.patch(`/pr/outlets/${outletId}`, form);
      onSaved({ id: outletId, name: form.name, tier: form.tier });
      onClose();
    } catch (e) { setErr(e.message); }
    finally { setSaving(false); }
  }
  async function generate() {
    setGen(true);
    try {
      const r = await api.post(`/pr/outlets/${outletId}/summary`, {});
      update('summary', r.summary || '');
    } catch (e) { setErr(e.message); }
    finally { setGen(false); }
  }
  async function deleteOutlet() {
    const covered = (data.coverage || []).length;
    const journos = (data.journalists || []).length;
    const tail = (covered || journos)
      ? `${covered} coverage entr${covered === 1 ? 'y' : 'ies'} and ${journos} journalist${journos === 1 ? '' : 's'} will be detached (kept; their Publication becomes blank).`
      : 'No coverage or journalists attached.';
    if (!confirm(`Delete "${data.name}"?\n\n${tail}\n\nCannot be undone.`)) return;
    try {
      await api.delete(`/pr/outlets/${outletId}`);
      onDeleted(outletId);
    } catch (e) { setErr(e.message); }
  }

  const published = (data.coverage || []).filter((r) => r.status === 'published' || r.status === 'download').length;

  const onSubmit = (e) => { e.preventDefault(); save(); };
  const content = (
    <>
        <div className="modal-head">
          <h2 style={{ fontSize: 'var(--fs-title)', fontWeight: 700, margin: 0 }}>{data.name || 'Publication'}</h2>
          <button type="button" onClick={onClose} className="modal-close">×</button>
        </div>

        {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)', padding: '0 0 var(--s2)' }}>{err}</div>}

        <div className="grid">
          <MSection title="Publication">
            <MField label="Name">
              <input className="input" value={form.name} onChange={(e) => update('name', e.target.value)} />
            </MField>
            <MField label={<>About <button type="button" className="btn btn-secondary btn-sm" style={{ float: 'right' }} {...roWrite(readOnly, { onClick: generate, disabled: gen })}>{gen ? '…' : '✨ Generate'}</button></>}>
              <textarea className="input" rows={3} value={form.summary} onChange={(e) => update('summary', e.target.value)} placeholder="Who they are — Claude can draft this from your coverage." />
            </MField>
            <MField label="Tier">
              <select className="input" value={form.tier} onChange={(e) => update('tier', e.target.value)}>
                <option value="">—</option>
                <option value="1">T1 · premium</option>
                <option value="2">T2 · broad</option>
                <option value="3">T3 · blog</option>
              </select>
            </MField>
            <MField label="Region"><input className="input" value={form.region} onChange={(e) => update('region', e.target.value)} placeholder="UK" /></MField>
            <MField label="Domain"><input className="input" value={form.domain} onChange={(e) => update('domain', e.target.value)} /></MField>
            <MField label="Notes" full>
              <textarea className="input" rows={2} value={form.notes} onChange={(e) => update('notes', e.target.value)} />
            </MField>
          </MSection>

          <MSection title="Activity">
            <div style={{ display: 'flex', gap: 'var(--s5)', marginBottom: 'var(--s4)' }}>
              <div><div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>Published</div><div style={{ fontSize: 'var(--fs-section)', fontWeight: 800 }}>{published}</div></div>
              <div><div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>Tracked</div><div style={{ fontSize: 'var(--fs-section)', fontWeight: 800 }}>{(data.coverage || []).length}</div></div>
              <div><div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>Journalists</div><div style={{ fontSize: 'var(--fs-section)', fontWeight: 800 }}>{(data.journalists || []).length}</div></div>
            </div>
            {(data.journalists || []).length > 0 && (
              <>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 'var(--s1)' }}>Journalists here</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s2)', marginBottom: 'var(--s3)' }}>
                  {(data.journalists || []).slice(0, 20).map((j) => (
                    <Link key={j.id} to={`/media/journalist/${j.id}`} onClick={onClose}
                      className="chip" style={{ textDecoration: 'none', fontSize: 'var(--fs-caption)' }}>{j.name}</Link>
                  ))}
                </div>
              </>
            )}
            {(data.coverage || []).length > 0 && (
              <>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 'var(--s1)' }}>Recent coverage</div>
                <div style={{ maxHeight: 220, overflowY: 'auto', fontSize: 'var(--fs-caption)' }}>
                  {(data.coverage || []).slice(0, 12).map((r, i) => (
                    <div key={i} style={{ padding: 'var(--s1) 0', borderBottom: '1px solid var(--card-border)' }}>
                      <span style={{ fontWeight: 600 }}>{r.client || '—'}</span>
                      <span style={{ color: 'var(--text-muted)' }}> · {r.journalist || '—'} · </span>
                      <span style={{ color: 'var(--text-subtle)' }}>{r.status}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </MSection>
        </div>

        <div className="row end" style={{ gap: 'var(--s2)' }}>
          <button type="button" onClick={deleteOutlet}
            className="btn btn-sm btn-danger"
            title="Hard-delete this publication. Coverage and journalists pointing at it stay (their Publication becomes blank).">
            Delete publication
          </button>
          <div style={{ flex: 1 }} />
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving…' : 'Save'}</button>
        </div>
    </>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={onSubmit} className="modal modal-wide">{content}</form>
    </div>
  );
}

// Local Section/Field for the outlet modal — same DOM shape as the contacts
// modal but private to PublicationsPanel to avoid clashing with the page's
// existing top-level `Field` (which is a one-arg form-field component used
// by Costs/Keyword panels).
function MSection({ title, children }) { return <div className="modal-section"><h3 className="caption">{title}</h3><div className="grid">{children}</div></div>; }
function MField({ label, children, full }) { return <label className="field" style={full ? { gridColumn: '1/-1' } : undefined}><span className="field-label">{label}</span>{children}</label>; }

// PR Gmail add-on — surfaces the API base URL + shared key to paste into the
// Google Apps Script add-on's config, with a Regenerate (rotate) button.
// What prompt caching is doing, per feature.
//
// Anthropic's console estimates a saving; this says where it is, from Corbel's
// own cost log, which already stores every call's usage payload including the
// cache fields. Three states, because each needs the opposite fix:
//
//   working   writing and reading back. Leave it.
//   wasting   writing and never reading it. WORSE than not caching: a 25%
//             premium on every call that nobody collects. Usually a prompt
//             that varies per call, or calls spaced wider than the 5-minute
//             window.
//   uncached  no caching at all. The opportunity, if the prefix is stable
//             and over the 1,024-token minimum.
function PromptCachePanel() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    setData(null); setErr(null);
    api.get(`/settings/usage/cache?days=${days}`).then(setData).catch(e => setErr(e.message));
  }, [days]);

  const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0));
  const usd = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`;
  const TONE = {
    working: { label: 'Working', cls: 'chip-success' },
    wasting: { label: 'Wasting', style: { background: 'var(--negative-soft)', color: 'var(--negative)' } },
    uncached: { label: 'Not cached', style: { background: 'var(--warning-soft)', color: 'var(--warning)' } },
    quiet: { label: 'Too quiet to say', style: { background: '#eee', color: 'var(--text-subtle)' } },
  };

  return (
    <Card style={{ marginBottom: 'var(--s4)' }}>
      <div className="row between center" style={{ flexWrap: 'wrap', gap: 'var(--s2)' }}>
        <div>
          <CardTitle>Prompt caching</CardTitle>
          <p className="body-sm text-muted" style={{ maxWidth: 680, lineHeight: 1.5 }}>
            Repeated input can be cached and re-sent at a tenth of the price. Writing to the
            cache costs a quarter more than not caching, so a feature that writes and never
            reads is paying a premium nobody collects. Measured from Corbel&apos;s own cost log.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 'var(--s2)' }}>
          {[7, 30, 90].map(d => (
            <button key={d} type="button" onClick={() => setDays(d)}
              className={`tab ${days === d ? 'active' : ''}`}>{d}d</button>
          ))}
        </div>
      </div>

      {err && <div className="body-sm" style={{ color: 'var(--negative)' }}>{err}</div>}
      {!data && !err && <p className="body-sm text-muted">Loading…</p>}

      {data && (data.totals.calls === 0 ? (
        <p className="body-sm text-subtle" style={{ marginTop: 'var(--s3)' }}>
          No Claude calls logged in the last {data.window_days} days.
        </p>
      ) : (<>
        <div style={{ marginTop: 'var(--s4)' }}>
          <StatStrip items={[
            { label: 'of input served from cache', value: `${data.totals.hit_rate}%`,
              accent: true, sub: `${tok(data.totals.read_tokens)} tokens` },
            { label: 'net saved by caching', value: usd(data.totals.saved_usd),
              sub: data.totals.saved_usd < 0 ? 'the writes cost more than the reads saved' : 'reads, less the write premium' },
            { label: 'spent on Claude', value: usd(data.totals.spent_usd), sub: `${data.totals.calls.toLocaleString()} calls` },
            { label: 'sent uncached', value: tok(data.totals.plain_tokens), sub: 'input tokens with no caching at all' },
          ]} />
        </div>

        <div style={{ overflowX: 'auto', marginTop: 'var(--s4)' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Feature</th><th></th><th className="num">Calls</th>
                <th className="num">From cache</th><th className="num">Written</th>
                <th className="num">Uncached</th><th className="num">Hit</th>
                <th className="num">Saved</th><th className="num">Spent</th>
              </tr>
            </thead>
            <tbody>
              {data.features.map(f => {
                const t = TONE[f.state] || TONE.quiet;
                return (
                  <tr key={f.feature}>
                    <td className="strong">{f.feature}</td>
                    <td><span className={`chip ${t.cls || ''}`} style={t.style}>{t.label}</span></td>
                    <td className="num">{f.calls.toLocaleString()}</td>
                    <td className="num">{tok(f.read_tokens)}</td>
                    <td className="num">{tok(f.write_tokens)}</td>
                    <td className="num">{tok(f.plain_tokens)}</td>
                    <td className="num">{f.hit_rate}%</td>
                    <td className="num" style={{ color: f.saved_usd < 0 ? 'var(--negative)' : undefined }}>{usd(f.saved_usd)}</td>
                    <td className="num">{usd(f.spent_usd)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>))}
    </Card>
  );
}

function PrAddonPanel() {
  // What the copy button did, said out loud. A refused clipboard write used
  // to fall through to window.prompt, which is inert in an embedded view, so
  // the key vanished with no message.
  const [copyNote, setCopyNote] = useState('');
  const toast = useToast();
  const { readOnly } = useAuth();
  const [key, setKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const base = `${window.location.origin}/api/pr-addon`;

  useEffect(() => { api.get('/settings/pr-addon-key').then((r) => setKey(r.key || '')).catch(() => setKey('')); }, []);

  async function regenerate() {
    if (key && !window.confirm('Regenerate the key? The current key stops working immediately and the add-on must be updated.')) return;
    setBusy(true);
    try { const r = await api.post('/settings/pr-addon-key/regenerate', {}); setKey(r.key); setReveal(true); }
    catch (e) { toast(e.message, 'error'); }
    finally { setBusy(false); }
  }
  // No window.prompt fallback: in an embedded view it shows nothing and
  // returns null, so a refused clipboard write lost the value silently.
  const copy = async (v) => {
    try { await navigator.clipboard.writeText(v); setCopyNote('Copied.'); }
    catch { setCopyNote(`Copy failed. Select this and copy it yourself: ${v}`); }
  };
  const masked = key ? '•'.repeat(Math.min(40, key.length)) : '';

  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--s3)' }}>
        <div>
          <h2 className="caption">PR · Gmail add-on</h2>
          <p className="body-sm text-muted">Connect the Corbel for Gmail add-on so you can look up journalists, log threads, and capture contacts from your inbox. Paste these two values into the add-on's setup.</p>
        </div>
        <button {...roWrite(readOnly, { onClick: regenerate, disabled: busy })} className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)' }}>{busy ? 'Generating…' : (key ? 'Regenerate' : 'Generate key')}</button>
      </div>
      {copyNote && (
        <div className="callout" style={{ marginBottom: 'var(--s3)', wordBreak: 'break-all' }}>{copyNote}</div>
      )}
      <div className="field" style={{ marginBottom: 'var(--s3)' }}>
        <label className="field-label">API base URL</label>
        <div style={{ display: 'flex', gap: 'var(--s2)' }}>
          <input className="input" readOnly value={base} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 'var(--fs-caption)' }} />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => copy(base)}>Copy</button>
        </div>
      </div>
      <div className="field">
        <label className="field-label">API key (X-OMI-Key)</label>
        {key ? (
          <div style={{ display: 'flex', gap: 'var(--s2)' }}>
            <input className="input" readOnly value={reveal ? key : masked} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 'var(--fs-caption)' }} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReveal((r) => !r)}>{reveal ? 'Hide' : 'Reveal'}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => copy(key)}>Copy</button>
          </div>
        ) : key === '' ? (
          <p className="body-sm text-muted">No key yet — generate one to connect the add-on.</p>
        ) : (
          <p className="body-sm text-muted">Loading…</p>
        )}
      </div>
    </div>
  );
}

function CostsPanel() {
  const [rows, setRows] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState(null);
  const [gbpPerUsd, setGbpPerUsd] = useState(null);

  async function load() {
    try { setRows(await api.get('/settings/usage')); }
    catch (e) { setErr(e.message); }
  }
  useEffect(() => { load(); }, []);
  // Display-only GBP conversion for the USD totals. Falls back to a static
  // approx if the live-rate endpoint isn't available (e.g. backend not yet
  // deployed), so the £ figure always shows.
  useEffect(() => { api.get('/settings/fx-rate').then(d => setGbpPerUsd(d.rate || 0.79)).catch(() => setGbpPerUsd(0.79)); }, []);

  async function refresh() {
    setRefreshing(true);
    setErr(null);
    try {
      const { snapshots } = await api.post('/settings/usage/refresh', {});
      setRows(snapshots);
    } catch (e) { setErr(e.message); }
    finally { setRefreshing(false); }
  }

  // Total spent this month — sums every provider's spend (real cost_this_period
  // for Anthropic-style providers, snapshot-diff for balance-only ones). Same
  // computation as the dashboard banner so the two read the same.
  const totalThisMonth = rows
    ? rows.reduce((acc, r) => {
        const s = r.snapshot;
        if (!s) return acc;
        if (s.cost_this_period != null && (s.currency || 'USD') === 'USD') return acc + Number(s.cost_this_period);
        if (r.spend_this_month && (s.currency || 'USD') === 'USD') return acc + Number(r.spend_this_month);
        return acc;
      }, 0)
    : 0;

  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--s3)', gap: 'var(--s3)', flexWrap: 'wrap' }}>
        <div>
          <h2 className="caption">Costs &amp; usage</h2>
          <p className="body-sm text-muted">Latest balance / usage reading from each pay-per-use provider. Auto-refreshes every night at 02:00.</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s4)' }}>
          {totalThisMonth > 0 && (
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>Total spent this month</div>
              <div style={{ fontSize: 'var(--fs-title)', fontWeight: 800 }}>
                ${totalThisMonth.toFixed(2)}
                {gbpPerUsd ? <span style={{ fontSize: 'var(--fs-body)', fontWeight: 600, color: 'var(--text-subtle)', marginLeft: 'var(--s2)' }}>≈ £{(totalThisMonth * gbpPerUsd).toFixed(2)}</span> : null}
              </div>
            </div>
          )}
          <button onClick={refresh} disabled={refreshing} className="btn btn-primary" style={{ padding: 'var(--s2) var(--s4)' }}>
            {refreshing ? 'Polling…' : 'Refresh now'}
          </button>
        </div>
      </div>
      {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)', marginBottom: 'var(--s2)' }}>{err}</div>}
      {!rows && <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', padding: 'var(--s3)' }}>Loading…</div>}
      {rows && (() => {
        const configured = r => !r.snapshot || r.snapshot.status !== 'no_credentials';
        const live = rows.filter(r => !r.manual && configured(r));
        const manual = rows.filter(r => r.manual && configured(r));
        return (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--s3)' }}>
              {live.map(r => <ProviderCard key={r.name} entry={r} />)}
            </div>
            {manual.length > 0 && (
              <div style={{ marginTop: 'var(--s5)', paddingTop: 'var(--s4)', borderTop: 'var(--border-w) solid var(--card-border)' }}>
                <div className="caption" style={{ marginBottom: 'var(--s1)' }}>No balance API — estimated from a manual checkpoint</div>
                <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>
                  These providers don’t expose a balance to read. Enter your current dashboard balance in each provider’s settings above and Corbel ticks it down by what it generates. It’s an estimate — exact only if Corbel is the only thing using that key.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 'var(--s3)' }}>
                  {manual.map(r => <ProviderCard key={r.name} entry={r} />)}
                </div>
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}

// Keyword spend estimator — totals every billable (active) keyword across
// the app and projects the recurring DataForSEO cost the scheduler will
// incur (rank checks every 4 days at depth 50 + weekly AI Overview). Gives
// the AM a self-sizing recommended daily spending cap to set on the
// DataForSEO dashboard as a runaway-cost backstop.
// Cadence options. Any whole number of days is accepted by the API; these are
// the ones worth a click.
const RANK_CADENCES = [
  { days: 1,  label: 'Daily' },
  { days: 4,  label: 'Every 4 days' },
  { days: 15, label: 'Twice a month' },
  { days: 30, label: 'Monthly' },
  { days: 0,  label: 'Paused' },
];

function KeywordSpendPanel() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(null);

  const load = React.useCallback(() => {
    api.get('/settings/dataforseo-estimate').then(setData).catch(e => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  // Save, then reload from the server rather than recomputing locally, so the
  // cost figures always come from one source of truth.
  async function setCadence(clientId, days) {
    setSaving(clientId);
    try {
      await api.put(`/settings/clients/${clientId}/rank-cadence`, { rank_check_days: days });
      await new Promise((r) => setTimeout(r, 0));
      load();
    } catch (e) { setErr(e.message); }
    finally { setSaving(null); }
  }

  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <div style={{ marginBottom: 'var(--s3)' }}>
        <h2 className="caption">DataForSEO keyword spend</h2>
        <p className="body-sm text-muted">
          Projected from every active keyword the scheduler checks, at each client's own cadence. Set a client to
          daily when you are working on them and monthly when you are not — the cost below follows.
        </p>
      </div>
      {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)', marginBottom: 'var(--s2)' }}>{err}</div>}
      {!data && !err && <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', padding: 'var(--s3)' }}>Loading…</div>}
      {data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 'var(--s3)' }}>
            <div className="card" style={{ padding: 'var(--s3)' }}>
              <div className="caption mb-2">Active keywords</div>
              <div style={{ fontSize: 'var(--fs-section)', fontWeight: 700 }}>{data.active_keywords.toLocaleString()}</div>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>across {data.active_clients} active client{data.active_clients === 1 ? '' : 's'}</div>
            </div>
            <div className="card" style={{ padding: 'var(--s3)' }}>
              <div className="caption mb-2">Est. spend / month</div>
              <div style={{ fontSize: 'var(--fs-section)', fontWeight: 700 }}>{fmtCurrency(data.est_monthly_gbp, 'GBP')}</div>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>≈ {fmtCurrency(data.est_monthly_usd, 'USD')} · rank {fmtCurrency(data.rank.monthly_usd, 'USD')} + AIO {fmtCurrency(data.aio.monthly_usd, 'USD')}</div>
            </div>
            <div className="card success" style={{ padding: 'var(--s3)' }}>
              <div className="caption mb-2">Suggested daily cap</div>
              <div style={{ fontSize: 'var(--fs-section)', fontWeight: 700 }}>{fmtCurrency(data.recommended_daily_cap_usd, 'USD')}<span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontWeight: 400, marginLeft: 'var(--s1)' }}>/ day</span></div>
              <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>3× peak run-day ({fmtCurrency(data.peak_day_usd, 'USD')})</div>
            </div>
          </div>
          <div className="callout" style={{ marginTop: 'var(--s3)', fontSize: 'var(--fs-caption)', lineHeight: 1.6 }}>
            <strong>Set the backstop:</strong> DataForSEO dashboard → <em>API Settings → Spending limits</em> → set the
            <strong> General Daily Limit</strong> to <strong>{fmtCurrency(data.recommended_daily_cap_usd, 'USD')}</strong>.
            Spend is spiky, and more so now cadences differ: clients set to the same frequency on the same day fall due
            together, so most days cost nothing and one day carries a whole sweep. The cap is sized against every client
            falling due at once — high enough never to block a legitimate sweep, low enough to stop a runaway loop.
            It does not need changing when you change a cadence. Over-limit calls return
            <code> 40203</code> until the 00:00 UTC reset. This is a backstop, not a throttle; it doesn&apos;t change normal spend.
          </div>

          {/* Per-client cadence. The cost of each choice sits next to the
              choice, which is the only place the decision is actually made. */}
          {Array.isArray(data.clients) && data.clients.length > 0 && (
            <div style={{ marginTop: 'var(--s4)' }}>
              <div className="caption mb-2">Check frequency per client</div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-body)' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)' }}>
                      <th style={{ padding: '6px 10px 6px 0' }}>Client</th>
                      <th style={{ padding: '6px 10px 6px 0' }}>Keywords</th>
                      <th style={{ padding: '6px 10px 6px 0' }}>Checked</th>
                      <th style={{ padding: '6px 0', textAlign: 'right' }}>Cost / month</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.clients.map((c) => (
                      <tr key={c.id} style={{ borderTop: 'var(--border-w) solid var(--card-border)' }}>
                        <td style={{ padding: '8px 10px 8px 0', fontWeight: 600 }}>{c.name}</td>
                        <td style={{ padding: '8px 10px 8px 0', color: 'var(--text-muted)' }}>{c.keywords.toLocaleString()}</td>
                        <td style={{ padding: '8px 10px 8px 0' }}>
                          <select
                            className="input"
                            value={RANK_CADENCES.some(o => o.days === c.rank_check_days) ? c.rank_check_days : 'custom'}
                            disabled={saving === c.id}
                            onChange={(e) => setCadence(c.id, Number(e.target.value))}
                            style={{ padding: '4px 8px', fontSize: 'var(--fs-caption)' }}
                          >
                            {RANK_CADENCES.map(o => <option key={o.days} value={o.days}>{o.label}</option>)}
                            {!RANK_CADENCES.some(o => o.days === c.rank_check_days) && (
                              <option value="custom" disabled>Every {c.rank_check_days} days</option>
                            )}
                          </select>
                        </td>
                        <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 600, color: c.paused ? 'var(--text-subtle)' : 'var(--text)' }}>
                          {c.paused ? '—' : fmtCurrency(c.monthly_usd, 'USD')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="body-xs text-subtle" style={{ marginTop: 'var(--s2)' }}>
                AI Overview checks never run more often than weekly, however active the client, because an
                AI Overview does not change day to day. Paused stops both.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ProviderCard({ entry }) {
  const s = entry.snapshot;
  const [showDiag, setShowDiag] = useState(false);
  let body, statusColour = 'var(--text-subtle)';
  if (!s) {
    body = <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>No data yet — click Refresh.</div>;
  } else if (s.status === 'no_credentials') {
    body = <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Not configured</div>;
  } else if (s.status === 'error') {
    body = <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--negative)' }}>{s.error_message || 'Error'}</div>;
    statusColour = 'var(--negative)';
  } else {
    body = (
      <div>
        {s.cost_this_period != null && (
          <div style={{ fontSize: 'var(--fs-section)', fontWeight: 700, color: 'var(--text)' }}>
            {fmtCurrency(s.cost_this_period, s.currency)}
            <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontWeight: 400, marginLeft: 'var(--s1)' }}>this month</span>
          </div>
        )}
        {s.cost_this_period == null && s.balance_remaining != null && (
          <>
            {entry.spend_this_month > 0 ? (
              // Spend is the headline — the panel exists to answer "how much
              // does this app cost me per month". Balance is the footnote.
              <>
                <div style={{ fontSize: 'var(--fs-section)', fontWeight: 700, color: 'var(--text)' }}>
                  {fmtCurrency(entry.spend_this_month, s.currency)}
                  <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontWeight: 400, marginLeft: 'var(--s1)' }}>this month</span>
                </div>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>
                  {fmtCurrency(s.balance_remaining, s.currency)} remaining in pool
                </div>
              </>
            ) : (
              // No diff yet (one snapshot in the window) — show the balance
              // as the headline so the card isn't empty. Once a second
              // snapshot lands, spend swaps in.
              <div style={{ fontSize: 'var(--fs-section)', fontWeight: 700, color: 'var(--text)' }}>
                {fmtCurrency(s.balance_remaining, s.currency)}
                <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontWeight: 400, marginLeft: 'var(--s1)' }}>remaining</span>
              </div>
            )}
          </>
        )}
        {s.units_used != null && (
          <div style={{ fontSize: 'var(--fs-body)', color: 'var(--text)', marginTop: 'var(--s1)' }}>
            {s.units_used.toLocaleString()}{s.units_limit ? ` / ${s.units_limit.toLocaleString()}` : ''}{' '}
            <span style={{ color: 'var(--text-subtle)' }}>{s.unit_label || ''}</span>
          </div>
        )}
        {(s.cost_this_period == null && s.balance_remaining == null && s.units_used == null) && (
          <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontStyle: 'italic' }}>
            {s.raw?.note || 'Configured — no balance API.'}
          </div>
        )}
        <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', marginTop: 'var(--s2)' }}>
          {s.snapshot_at ? `Updated ${new Date(s.snapshot_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
        </div>
      </div>
    );
    statusColour = 'var(--positive)';
  }
  const statusClass =
    !s ? '' :
    s.status === 'error' ? 'danger' :
    s.status === 'no_credentials' ? 'warning' :
    'success';
  // Diagnostic — exposes the parsed breakdowns the Anthropic poll captures
  // (_by_cost_type / _by_workspace / _top_5_amounts / _workspaces_seen) so
  // a wrong total can be debugged inline without a DB query.
  const diag = s?.raw;
  const hasDiag = diag && (diag._by_model || diag._by_workspace || diag._top_5_amounts);
  return (
    <div className={`card ${statusClass}`} style={{ padding: 'var(--s3)' }}>
      <div className="caption mb-2" style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)' }}>
        <span>{entry.label}</span>
        {hasDiag && (
          <button type="button" onClick={() => setShowDiag((v) => !v)}
            title="Show raw breakdown from the API response"
            className="btn-link" style={{ marginLeft: 'auto' }}>
            {showDiag ? '× close' : 'diagnose'}
          </button>
        )}
      </div>
      {body}
      {showDiag && hasDiag && (
        <div style={{ marginTop: 'var(--s3)', padding: 'var(--s2)', background: 'var(--surface-raised)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
          <div style={{ fontWeight: 700, marginBottom: 'var(--s1)' }}>Workspaces seen ({(diag._workspaces_seen || []).length})</div>
          <div style={{ fontFamily: 'monospace', fontSize: 'var(--fs-caption)', wordBreak: 'break-all', marginBottom: 'var(--s2)' }}>{(diag._workspaces_seen || []).join(', ') || '(none)'}</div>
          {diag._by_cost_type && Object.keys(diag._by_cost_type).length > 0 && (
            <>
              <div style={{ fontWeight: 700, marginBottom: 'var(--s1)' }}>By cost type</div>
              <pre style={{ fontFamily: 'monospace', fontSize: 'var(--fs-caption)', margin: 0, marginBottom: 'var(--s2)', whiteSpace: 'pre-wrap' }}>{JSON.stringify(diag._by_cost_type, null, 2)}</pre>
            </>
          )}
          {diag._by_model && Object.keys(diag._by_model).length > 0 && (
            <>
              <div style={{ fontWeight: 700, marginBottom: 'var(--s1)' }}>By model</div>
              <pre style={{ fontFamily: 'monospace', fontSize: 'var(--fs-caption)', margin: 0, marginBottom: 'var(--s2)', whiteSpace: 'pre-wrap' }}>{JSON.stringify(diag._by_model, null, 2)}</pre>
            </>
          )}
          {diag._by_workspace && Object.keys(diag._by_workspace).length > 0 && (
            <>
              <div style={{ fontWeight: 700, marginBottom: 'var(--s1)' }}>By workspace</div>
              <pre style={{ fontFamily: 'monospace', fontSize: 'var(--fs-caption)', margin: 0, marginBottom: 'var(--s2)', whiteSpace: 'pre-wrap' }}>{JSON.stringify(diag._by_workspace, null, 2)}</pre>
            </>
          )}
          {diag._top_5_amounts && diag._top_5_amounts.length > 0 && (
            <>
              <div style={{ fontWeight: 700, marginBottom: 'var(--s1)' }}>Top 5 individual amounts</div>
              <pre style={{ fontFamily: 'monospace', fontSize: 'var(--fs-caption)', margin: 0, marginBottom: 'var(--s2)', whiteSpace: 'pre-wrap' }}>{JSON.stringify(diag._top_5_amounts, null, 2)}</pre>
            </>
          )}
          <div style={{ fontWeight: 700, marginBottom: 'var(--s1)' }}>Counters</div>
          <div style={{ fontSize: 'var(--fs-caption)', fontFamily: 'monospace' }}>
            unique_lines={diag._aggregated_unique_lines} · buckets={diag._aggregated_buckets} · pages={diag._aggregated_pages}
          </div>
          {diag._bucket_samples && (
            <details style={{ marginTop: 'var(--s2)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700 }}>First 2 buckets verbatim</summary>
              <pre style={{ fontFamily: 'monospace', fontSize: 'var(--fs-caption)', margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(diag._bucket_samples, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function fmtCurrency(value, currency) {
  if (value == null) return '—';
  const c = currency || 'USD';
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: c, maximumFractionDigits: 2 }).format(value); }
  catch { return `${c} ${value.toFixed(2)}`; }
}

function Card({ children }) {
  return <div className="card">{children}</div>;
}
function CardTitle({ children }) {
  return <h2 className="caption">{children}</h2>;
}
function Field({ label, children }) {
  return (
    <div className="field">
      <label className="field-label">{label}</label>
      {children}
    </div>
  );
}
function InfoRow({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: 'var(--s2) 0', borderBottom: '1px solid #f0f0f0', fontSize: 'var(--fs-body)' }}>
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <code style={{ color: 'var(--text)' }}>{value}</code>
    </div>
  );
}

// Workspace-wide contact library. The same contact (one row here) can be
// attached to many clients via outreach_contact_clients; this view shows
// every contact with the count + names of the clients they're attached to.
// Database → Assistant — a chat where you dump websites, contacts, or notes and
// Claude researches them and proposes database changes to approve. It never
// writes on its own; every proposal is reviewed before it's applied.
// Database → Tasks — the account exec's action queue for the journalist list:
// find new journalists, archive the ones who've gone quiet, and stay in touch
// with the key ones. Moved out of the Journalists list so that tab stays clean.
function JournalistTasks() {
  const { readOnly } = useAuth();
  const toast = useToast();
  const [clients, setClients] = useState([]);
  const [err, setErr] = useState(null);
  // Discovery
  const [suggestions, setSuggestions] = useState([]);
  const [scoutClientId, setScoutClientId] = useState('');
  const [scoutBusy, setScoutBusy] = useState(false);
  const [selSugg, setSelSugg] = useState(() => new Set());
  // Archive review
  const [archiveReview, setArchiveReview] = useState([]);
  // Stay in touch
  const [nudges, setNudges] = useState([]);
  const [nudgeDraft, setNudgeDraft] = useState(null);
  const [nudgeBusy, setNudgeBusy] = useState(false);
  // Maintenance — dedupe, moves, deliverability
  const [dupes, setDupes] = useState([]);
  const [moves, setMoves] = useState([]);
  const [attention, setAttention] = useState({ bounced: [], guessed: [] });

  useEffect(() => {
    api.get('/clients').then(setClients).catch(() => {});
    loadSuggestions();
    loadArchiveReview();
    loadNudges();
    loadDupes();
    loadMoves();
    loadAttention();
  }, []);

  function loadDupes() { api.get('/pr/dedup/journalists/scan').then((r) => setDupes(r.clusters || [])).catch(() => {}); }
  function loadMoves() { api.get('/pr/contact-moves').then((r) => setMoves(r.items || [])).catch(() => {}); }
  function loadAttention() { api.get('/pr/needs-attention').then((r) => setAttention({ bounced: r.bounced || [], guessed: r.guessed || [] })).catch(() => {}); }
  async function mergeDupe(cluster, canonicalId) {
    const memberIds = cluster.members.map((m) => m.id).filter((id) => id !== canonicalId);
    try {
      await api.post('/pr/dedup/journalists/merge', { canonical_id: canonicalId, member_ids: memberIds });
      setDupes((p) => p.filter((c) => c.cluster_key !== cluster.cluster_key));
      toast(`Merged ${memberIds.length + 1} into one.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function dismissDupe(cluster) {
    try {
      await api.post('/pr/dedup/journalists/dismiss', { member_ids: cluster.members.map((m) => m.id) });
      setDupes((p) => p.filter((c) => c.cluster_key !== cluster.cluster_key));
    } catch (e) { toast(e.message, 'error'); }
  }
  async function resolveMove(id, action) {
    try { await api.post(`/pr/contact-moves/${id}/${action}`, {}); setMoves((p) => p.filter((m) => m.id !== id)); if (action === 'apply') toast('Outlet updated.', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  }

  function loadSuggestions() { api.get('/pr/journalist-suggestions').then((r) => setSuggestions(r.items || [])).catch(() => {}); }
  async function runScout() {
    if (!scoutClientId) { toast('Pick a client to scout for.', 'error'); return; }
    setScoutBusy(true);
    try {
      const r = await api.post(`/pr/clients/${scoutClientId}/scout-journalists`, {});
      toast(r.added ? `Found ${r.found}, added ${r.added} new to review.` : `Scanned the web — nothing new to add right now (checked ${r.found}).`, r.added ? 'success' : 'info');
      loadSuggestions();
    } catch (e) { toast(e.message, 'error'); }
    finally { setScoutBusy(false); }
  }
  async function approveSuggestion(sid) {
    try {
      await api.post(`/pr/journalist-suggestions/${sid}/approve`, {});
      setSuggestions((p) => p.filter((s) => s.id !== sid));
      setSelSugg((p) => { const n = new Set(p); n.delete(sid); return n; });
      toast('Added to the journalist list.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function dismissSuggestion(sid) {
    try {
      await api.post(`/pr/journalist-suggestions/${sid}/dismiss`, {});
      setSuggestions((p) => p.filter((s) => s.id !== sid));
      setSelSugg((p) => { const n = new Set(p); n.delete(sid); return n; });
    } catch (e) { toast(e.message, 'error'); }
  }
  async function bulkSuggestions(action, all = false) {
    // Group by client (cross-client queue) so each hits its client's endpoint.
    const pick = all ? new Set(suggestions.map((s) => s.id)) : selSugg;
    const byClient = {};
    for (const s of suggestions) if (pick.has(s.id)) (byClient[s.client_id] ||= []).push(s.id);
    try {
      let done = 0;
      for (const [cid, ids] of Object.entries(byClient)) {
        const r = await api.post(`/pr/clients/${cid}/journalist-suggestions/bulk`, { action, ids });
        done += r.done || 0;
      }
      setSuggestions((p) => p.filter((s) => !pick.has(s.id)));
      setSelSugg(new Set());
      toast(`${action === 'approve' ? 'Added' : 'Dismissed'} ${done}.`, 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  function toggleSugg(sid) {
    setSelSugg((p) => { const n = new Set(p); n.has(sid) ? n.delete(sid) : n.add(sid); return n; });
  }
  function toggleAllSugg() {
    setSelSugg((p) => p.size === suggestions.length ? new Set() : new Set(suggestions.map((s) => s.id)));
  }

  function loadArchiveReview() { api.get('/pr/archive-review').then((r) => setArchiveReview(r.items || [])).catch(() => {}); }
  async function resolveArchive(cid, action) {
    try { await api.post(`/pr/contacts/${cid}/${action}`, {}); setArchiveReview((list) => list.filter((c) => c.id !== cid)); }
    catch (e) { setErr(e.message); }
  }

  function loadNudges() { api.get('/pr/engagement').then((r) => setNudges(r.items || [])).catch(() => {}); }
  async function openNudge(n) {
    setNudgeDraft({ id: n.id, name: n.name, loading: true });
    try {
      const d = await api.post(`/pr/engagement/${n.id}/draft`, {});
      if (d.error) { setErr(d.error); setNudgeDraft(null); return; }
      setNudgeDraft({ id: n.id, name: n.name, to: d.to || '', subject: d.subject || '', body: d.body || '' });
    } catch (e) { setErr(e.message); setNudgeDraft(null); }
  }
  async function sendNudge() {
    if (!nudgeDraft) return;
    setNudgeBusy(true);
    try {
      const r = await api.post(`/pr/engagement/${nudgeDraft.id}/send`, { subject: nudgeDraft.subject, body: nudgeDraft.body });
      if (r.error) { setErr(r.error); return; }
      setNudges((list) => list.filter((n) => n.id !== nudgeDraft.id));
      setNudgeDraft(null);
    } catch (e) { setErr(e.message); }
    finally { setNudgeBusy(false); }
  }
  async function dismissNudge(id) {
    try { await api.post(`/pr/engagement/${id}/dismiss`, {}); setNudges((list) => list.filter((n) => n.id !== id)); if (nudgeDraft && nudgeDraft.id === id) setNudgeDraft(null); }
    catch (e) { setErr(e.message); }
  }

  return (
    <div className="stack stack-lg">
      {err && <div style={{ padding: 'var(--s2)', background: 'var(--negative-soft)', color: 'var(--negative)', fontSize: 'var(--fs-caption)', borderRadius: 'var(--r-sm)' }}>{err}</div>}

      {/* Semantic matching and the digest moved to Database tools › Maintenance
          on 1 November, with every other job that acts on the whole database.
          The line stays, because the Monday digest is the reason this screen
          does not have to be checked, and that is worth knowing from here. */}
      <div className="card" style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', background: 'var(--surface-raised, #fafafa)' }}>
        <div className="body-sm text-muted" style={{ flex: 1, minWidth: 220 }}>
          📬 Every Monday you get a digest of everything below — new journalists, gone-quiet, duplicates, moves, bad emails — so you never have to remember to check.
        </div>
        <Link to={MAINTENANCE_PATH} className="btn btn-secondary btn-sm">Send it now, and other jobs</Link>
      </div>

      {/* Find new journalists */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--s3)', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 240, flex: 1 }}>
            <div className="h3 mb-2">🔭 Find new journalists</div>
            <div className="body-sm text-muted" style={{ marginBottom: 'var(--s2)' }}>
              Two ways in: <strong>scout the web</strong> for journalists who cover a client’s beats, or <strong>mine your RSS feeds</strong> for new bylines already appearing at outlets you track. Nothing’s added until you approve it, and whatever either one finds is reviewed here.
            </div>
            <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
              <select className="input" style={{ maxWidth: 260 }} value={scoutClientId} onChange={(e) => setScoutClientId(e.target.value)}>
                <option value="">Choose a client…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button className="btn btn-primary btn-sm" {...roWrite(readOnly, { onClick: runScout, disabled: scoutBusy || !scoutClientId })}>
                {scoutBusy ? 'Scanning…' : '✦ Find new journalists'}
              </button>
              <Link to={MAINTENANCE_PATH} className="btn btn-secondary btn-sm"
                title="Classify new bylines from every publication's RSS feed into review suggestions, and flag journalists who've gone quiet. Runs nightly on its own.">
                🛰 Mine feeds now
              </Link>
            </div>
          </div>
        </div>
        {suggestions.length > 0 && (
          <div style={{ marginTop: 'var(--s4)' }}>
            <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginBottom: 'var(--s2)' }}>
              <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--text-muted)' }}>{suggestions.length} to review{selSugg.size ? ` · ${selSugg.size} selected` : ''}</span>
              <button className="btn btn-primary btn-sm" {...roWrite(readOnly, { onClick: () => bulkSuggestions('approve', true) })}>Add all {suggestions.length}</button>
              {selSugg.size > 0 && <>
                <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => bulkSuggestions('approve') })}>Add selected</button>
                <button className="btn btn-secondary btn-sm" onClick={() => bulkSuggestions('dismiss')}>Dismiss selected</button>
              </>}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%' }}>
                <thead><tr><th style={{ width: 28 }}><input type="checkbox" checked={selSugg.size === suggestions.length} onChange={toggleAllSugg} /></th><th>Journalist</th><th>Client</th><th>Outlet</th><th>Beat</th><th>Why</th><th style={{ width: 120 }}></th></tr></thead>
                <tbody>
                  {suggestions.map((s) => (
                    <tr key={s.id}>
                      <td><input type="checkbox" checked={selSugg.has(s.id)} onChange={() => toggleSugg(s.id)} /></td>
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {s.name}
                          {s.source === 'rss' && <span className="chip" style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)' }} title="Discovered from this outlet's RSS feed">🛰 via feed</span>}
                        </div>
                        {s.email
                          ? <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>{s.email}</div>
                          : s.guessed_email
                            ? <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--danger, #c62828)', fontWeight: 600 }} title="Guessed from this outlet's email pattern — NOT confirmed">{s.guessed_email} <span style={{ fontWeight: 400 }}>· guess</span></div>
                            : <span className="chip" style={{ fontSize: 'var(--fs-caption)' }}>no email</span>}
                      </td>
                      <td style={{ fontSize: 'var(--fs-caption)' }}>{s.client_name}</td>
                      <td>{s.outlet || '—'}</td>
                      <td style={{ fontSize: 'var(--fs-caption)' }}>{s.beat || '—'}</td>
                      <td style={{ fontSize: 'var(--fs-caption)' }}>
                        {s.why || '—'}
                        {s.source_url && <> · <a href={s.source_url} target="_blank" rel="noopener noreferrer">source ↗</a></>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => approveSuggestion(s.id) })}>Add</button>
                        <button className="btn btn-secondary btn-sm" style={{ marginLeft: 'var(--s1)' }} onClick={() => dismissSuggestion(s.id)} title="Dismiss">✕</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Inactive → archive */}
      <div className="card">
        <div className="h3 mb-2">📉 Inactive journalists {archiveReview.length ? `· ${archiveReview.length}` : ''}</div>
        {archiveReview.length === 0 ? (
          <p className="body-sm text-muted" style={{ margin: 0 }}>Nothing to review — the overnight sweep hasn’t flagged anyone as gone quiet.</p>
        ) : (
          <>
            <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>No coverage in 12 months and no recent byline found online. People move on — archive the ones who've left (reversible), keep the rest.</p>
            <div style={{ maxHeight: 320, overflow: 'auto' }}>
              {archiveReview.slice(0, 100).map((c) => (
                <div key={c.id} style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', justifyContent: 'space-between', padding: 'var(--s2) 0', borderTop: '1px solid var(--card-border, #eee)' }}>
                  <div style={{ fontSize: 'var(--fs-body)' }}><strong>{c.name || '—'}</strong>{c.outlet ? ` · ${c.outlet}` : ''}</div>
                  <div style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => resolveArchive(c.id, 'archive')}>Archive</button>{' '}
                    <button className="btn btn-secondary btn-sm" onClick={() => resolveArchive(c.id, 'unarchive')}>Keep</button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Stay in touch */}
      <div className="card">
        <div className="h3 mb-2">💬 Stay in touch {nudges.length ? `· ${nudges.length}` : ''}</div>
        {nudges.length === 0 ? (
          <p className="body-sm text-muted" style={{ margin: 0 }}>No fresh articles from your key journalists to react to right now.</p>
        ) : (
          <>
            <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>Read it, then send a genuine note. Claude drafts one specific to the article — you approve and send. (Tier-1 / strong-relationship journalists only.)</p>
            <div style={{ maxHeight: 360, overflow: 'auto' }}>
              {nudges.slice(0, 50).map((n) => (
                <div key={n.id} style={{ padding: 'var(--s2) 0', borderTop: '1px solid var(--card-border, #eee)' }}>
                  <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <div style={{ fontSize: 'var(--fs-body)', flex: 1, minWidth: 200 }}>
                      <strong>{n.name || '—'}</strong>{n.outlet ? ` · ${n.outlet}` : ''}<br />
                      <a href={n.article_url} target="_blank" rel="noreferrer">{(n.article_title || n.article_url).slice(0, 90)}</a>
                      {n.article_date ? <span className="text-muted"> · {n.article_date}</span> : null}
                    </div>
                    <div style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn btn-secondary btn-sm" onClick={() => openNudge(n)}>Draft note</button>{' '}
                      <button className="btn btn-secondary btn-sm" onClick={() => dismissNudge(n.id)}>Dismiss</button>
                    </div>
                  </div>
                  {nudgeDraft && nudgeDraft.id === n.id && (
                    <div style={{ marginTop: 'var(--s2)', paddingLeft: 'var(--s1)' }}>
                      {nudgeDraft.loading ? <p className="body-sm text-muted">Drafting…</p> : (
                        <>
                          {!nudgeDraft.to && <div className="body-sm" style={{ color: 'var(--negative)', marginBottom: 'var(--s2)' }}>No real email on file — can't send.</div>}
                          <input className="input" style={{ marginBottom: 'var(--s2)' }} value={nudgeDraft.subject} onChange={(e) => setNudgeDraft((d) => ({ ...d, subject: e.target.value }))} placeholder="Subject" />
                          <textarea className="input" rows={5} style={{ marginBottom: 'var(--s2)' }} value={nudgeDraft.body} onChange={(e) => setNudgeDraft((d) => ({ ...d, body: e.target.value }))} />
                          <div style={{ display: 'flex', gap: 'var(--s2)' }}>
                            <button className="btn btn-primary btn-sm" {...roWrite(readOnly, { onClick: sendNudge, disabled: nudgeBusy || !nudgeDraft.to || !nudgeDraft.subject || !nudgeDraft.body })}>{nudgeBusy ? 'Sending…' : 'Send'}</button>
                            <button className="btn btn-secondary btn-sm" onClick={() => setNudgeDraft(null)}>Cancel</button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Possible outlet moves */}
      {moves.length > 0 && (
        <div className="card">
          <div className="h3 mb-2">🔀 Possible outlet moves · {moves.length}</div>
          <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>Spotted in the feeds: a journalist you know is now bylined at a different outlet. Apply to move them, or dismiss if it's a namesake.</p>
          <div style={{ maxHeight: 320, overflow: 'auto' }}>
            {moves.map((m) => (
              <div key={m.id} style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', justifyContent: 'space-between', padding: 'var(--s2) 0', borderTop: '1px solid var(--card-border, #eee)' }}>
                <div style={{ fontSize: 'var(--fs-body)' }}>
                  <strong>{m.name || '—'}</strong> · {m.from_outlet || '—'} <span className="text-muted">→</span> <strong>{m.to_outlet || '—'}</strong>
                  {m.article_url && <> · <a href={m.article_url} target="_blank" rel="noreferrer">{(m.article_title || 'byline').slice(0, 60)} ↗</a></>}
                </div>
                <div style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => resolveMove(m.id, 'apply') })}>Apply move</button>{' '}
                  <button className="btn btn-secondary btn-sm" onClick={() => resolveMove(m.id, 'dismiss')}>Dismiss</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Duplicate journalists */}
      {dupes.length > 0 && (
        <div className="card">
          <div className="h3 mb-2">👥 Duplicate journalists · {dupes.length}</div>
          <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>Likely the same person imported twice. Merge keeps all coverage and client links on one record; the suggested keeper has the most history.</p>
          <div style={{ maxHeight: 380, overflow: 'auto' }}>
            {dupes.map((c) => (
              <div key={c.cluster_key} style={{ padding: 'var(--s2) 0', borderTop: '1px solid var(--card-border, #eee)' }}>
                <div className="body-sm text-muted" style={{ marginBottom: 'var(--s1)' }}>{c.method === 'exact_email' ? 'Same email' : c.method === 'name_and_outlet' ? 'Same name & outlet' : 'Same name & domain'}</div>
                {c.members.map((m) => (
                  <div key={m.id} style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', justifyContent: 'space-between', padding: 'var(--s1) 0' }}>
                    <div style={{ fontSize: 'var(--fs-body)' }}>
                      {m.id === c.suggested && <span className="chip" style={{ fontSize: 'var(--fs-caption)', marginRight: 'var(--s2)' }}>keep</span>}
                      <strong>{m.name}</strong>{m.email ? ` · ${m.email}` : ''}{m.outlet ? ` · ${m.outlet}` : ''}
                      <span className="text-muted" style={{ fontSize: 'var(--fs-caption)' }}> · {m.coverage} coverage · {m.clients} client{m.clients === 1 ? '' : 's'}</span>
                    </div>
                    <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => mergeDupe(c, m.id) })} title="Merge the others into this record">Keep this</button>
                  </div>
                ))}
                <div style={{ marginTop: 'var(--s1)' }}>
                  <button className="btn btn-secondary btn-sm" {...roWrite(readOnly, { onClick: () => mergeDupe(c, c.suggested) })}>Merge (keep suggested)</button>{' '}
                  <button className="btn btn-secondary btn-sm" onClick={() => dismissDupe(c)}>Not duplicates</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Deliverability attention */}
      {(attention.bounced.length > 0 || attention.guessed.length > 0) && (
        <div className="card">
          <div className="h3 mb-2">✉️ Email attention {attention.bounced.length + attention.guessed.length ? `· ${attention.bounced.length + attention.guessed.length}` : ''}</div>
          {attention.bounced.length > 0 && (
            <>
              <div className="body-sm" style={{ fontWeight: 600, marginBottom: 'var(--s1)' }}>Bounced — kept out of sends until fixed ({attention.bounced.length})</div>
              <div style={{ maxHeight: 200, overflow: 'auto', marginBottom: 'var(--s3)' }}>
                {attention.bounced.slice(0, 100).map((c) => (
                  <div key={c.id} style={{ fontSize: 'var(--fs-body)', padding: 'var(--s1) 0', borderTop: '1px solid var(--card-border, #eee)' }}>
                    <strong>{c.name || '—'}</strong>{c.outlet ? ` · ${c.outlet}` : ''} · <span style={{ color: 'var(--danger, #c62828)' }}>{c.email}</span>
                    {c.bounce_reason && <span className="text-muted" style={{ fontSize: 'var(--fs-caption)' }}> · {String(c.bounce_reason).slice(0, 50)}</span>}
                  </div>
                ))}
              </div>
            </>
          )}
          {attention.guessed.length > 0 && (
            <>
              <div className="body-sm" style={{ fontWeight: 600, marginBottom: 'var(--s1)' }}>Unconfirmed (guessed) addresses ({attention.guessed.length})</div>
              <p className="body-sm text-muted" style={{ marginTop: 0, marginBottom: 'var(--s2)' }}>Guessed from the outlet's pattern — worth confirming before a big send.</p>
              <div style={{ maxHeight: 200, overflow: 'auto' }}>
                {attention.guessed.slice(0, 100).map((c) => (
                  <div key={c.id} style={{ fontSize: 'var(--fs-body)', padding: 'var(--s1) 0', borderTop: '1px solid var(--card-border, #eee)' }}>
                    <strong>{c.name || '—'}</strong>{c.outlet ? ` · ${c.outlet}` : ''} · <span style={{ color: 'var(--danger, #c62828)' }}>{c.email}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}


// Media database health — what is actually in the press database. Read-only
// and free (plain aggregates, no AI), so it can be opened as often as you like.
//
// It exists because the enrichment programme was being planned against guessed
// volumes, which produces guessed costs. Every figure quoted before this screen
// came from a cost model rather than a count.
function MediaHealthPanel() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);

  const load = React.useCallback(() => {
    setErr(null);
    api.get('/settings/media-health').then(setD).catch(e => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const n = (v) => (v == null ? '—' : Number(v).toLocaleString());
  const usd = (v) => (v == null ? '—' : `$${Number(v).toFixed(2)}`);
  const pct = (part, whole) => (!whole ? '—' : `${Math.round((part / whole) * 100)}%`);

  const Stat = ({ label, value, sub }) => (
    <div style={{ minWidth: 150 }}>
      <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>{label}</div>
      <div style={{ fontSize: 'var(--fs-section)', fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      {sub && <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>{sub}</div>}
    </div>
  );
  const Row = ({ children }) => (
    <div style={{ display: 'flex', gap: 'var(--s5)', flexWrap: 'wrap', marginTop: 'var(--s3)' }}>{children}</div>
  );
  const Bar = ({ label, part, whole }) => (
    <div style={{ marginTop: 'var(--s2)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-caption)' }}>
        <span style={{ color: 'var(--text-muted)' }}>{label}</span>
        <span style={{ color: 'var(--text-subtle)' }}>{n(part)} · {pct(part, whole)}</span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden', marginTop: 4 }}>
        <div style={{ width: `${whole ? Math.min(100, (part / whole) * 100) : 0}%`, height: '100%', background: 'var(--accent)' }} />
      </div>
    </div>
  );

  if (err) return (
    <div className="card"><h2 className="caption">Media database health</h2>
      <div className="callout callout-danger" style={{ marginTop: 'var(--s3)' }}>⚠️ {err}{' '}
        <button className="btn btn-link btn-sm" onClick={load} style={{ padding: 0 }}>Retry</button></div>
    </div>
  );
  if (!d) return <div className="card"><h2 className="caption">Media database health</h2><p className="body-sm text-muted">Reading the database…</p></div>;

  const sc = d.scale, fe = d.feeds, en = d.engagement, fl = d.fields, su = d.suppression, pj = d.projection;

  return (
    <>
      <div className="card" style={{ marginBottom: 'var(--s4)' }}>
        <h2 className="caption">Media database health</h2>
        <p className="body-sm text-muted">
          What is actually in the press database, counted rather than estimated. Free to run and read-only.
        </p>
        {d.partial && (
          <div className="callout callout-warning" style={{ marginTop: 'var(--s3)', fontSize: 'var(--fs-body)' }}>
            Some sections could not be read. The numbers shown are still accurate; the missing ones are blank.
          </div>
        )}
        {sc && (
          <Row>
            <Stat label="Journalists" value={n(sc.contacts)} sub={`${n(sc.with_email)} with an email`} />
            <Stat label="Publications" value={n(sc.outlets?.total)} sub={`${n(sc.outlets?.with_feed)} with a feed`} />
            <Stat label="Linked to a publication" value={n(sc.contacts - sc.no_outlet)} sub={`${n(sc.no_outlet)} not linked`} />
          </Row>
        )}
      </div>

      {fe && (
        <div className="card" style={{ marginBottom: 'var(--s4)' }}>
          <h2 className="caption">Feed coverage</h2>
          <p className="body-sm text-muted">
            A journalist whose byline we already see in a feed stays current for nothing: activity, beat,
            market and format all come out of real article titles. One with no feed needs paid search.
            This ratio is what the enrichment actually costs.
          </p>
          <Bar label="At a publication with a working feed" part={fe.at_outlet_with_feed} whole={fe.contacts} />
          <Bar label="Byline seen at least once" part={fe.byline_seen} whole={fe.contacts} />
          <Bar label="Byline seen in the last 6 months" part={fe.byline_recent} whole={fe.contacts} />
          <div style={{ marginTop: 'var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
            {n(fe.articles?.articles)} articles ingested, {n(fe.articles?.attributed)} matched to a journalist.
          </div>
        </div>
      )}

      {en && (
        <div className="card" style={{ marginBottom: 'var(--s4)' }}>
          <h2 className="caption">What your sends already told you</h2>
          <p className="body-sm text-muted">
            The richest signal you own, gathered free over years of sending. Replies and coverage are
            ground truth. Opens are softer, because Apple fires them without anyone reading.
          </p>
          <Row>
            <Stat label="Ever sent to" value={n(en.ever_sent)} />
            <Stat label="Ever opened" value={n(en.ever_opened)} sub={pct(en.ever_opened, en.ever_sent) + ' of those sent'} />
            <Stat label="Ever replied" value={n(en.ever_replied)} sub="ground truth" />
            <Stat label="Never sent to" value={n(en.never_sent)} sub="no signal either way" />
          </Row>
          <div style={{ marginTop: 'var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
            {n(en.coverage?.entries)} coverage entries across {n(en.coverage?.outlets)} publications,
            {' '}{n(en.coverage?.with_country)} with a country recorded.
          </div>
        </div>
      )}

      {fl && (
        <div className="card" style={{ marginBottom: 'var(--s4)' }}>
          <h2 className="caption">Field coverage</h2>
          <p className="body-sm text-muted">Where the gaps actually are, rather than where we assume they are.</p>
          <Bar label="Email"              part={fl.email}         whole={fl.contacts} />
          <Bar label="Publication linked" part={fl.outlet_linked} whole={fl.contacts} />
          <Bar label="Tagged"             part={fl.tagged}        whole={fl.contacts} />
          <Bar label="Location"           part={fl.location}      whole={fl.contacts} />
          <Bar label="Contact type"       part={fl.contact_type}  whole={fl.contacts} />
          <Bar label="Beats (learned from real bylines)" part={fl.auto_topics} whole={fl.contacts} />
        </div>
      )}

      {su && (
        <div className="card" style={{ marginBottom: 'var(--s4)' }}>
          <h2 className="caption">Off limits</h2>
          <p className="body-sm text-muted">
            These do not add up to a total: one journalist can be several of these at once.
          </p>
          <Row>
            <Stat label="Unsubscribed" value={n(su.unsubscribed)} sub="per client" />
            <Stat label="Do not contact" value={n(su.do_not_contact)} sub="global" />
            <Stat label="Bounced" value={n(su.bounced)} />
            <Stat label="Excluded" value={n(su.excluded)} sub="per client, by you" />
          </Row>
        </div>
      )}

      {pj && (
        <div className="card">
          <h2 className="caption">What enriching this would cost</h2>
          <p className="body-sm text-muted">
            Worked from the counts above. The per-item prices are <strong>estimates</strong> until a real
            pass has run; once one has, read the true figure from the cost log and these get replaced.
          </p>
          <div style={{ marginTop: 'var(--s3)', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-body)' }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)' }}>
                <th style={{ padding: '4px 0' }}>Job</th><th>Volume</th><th>Each</th><th>Total</th>
              </tr></thead>
              <tbody>
                <tr><td style={{ padding: '4px 0' }}>Publication pass</td><td>{n(pj.counts.outlets)}</td><td>{usd(pj.unit_costs.outlet_pass_usd)}</td><td>{usd(pj.cost.outlets_usd)}</td></tr>
                <tr><td style={{ padding: '4px 0' }}>Journalists at a known publication</td><td>{n(pj.counts.anchored)}</td><td>{usd(pj.unit_costs.desk_check_usd)}</td><td>{usd(pj.cost.anchored_usd)}</td></tr>
                <tr><td style={{ padding: '4px 0' }}>Unattached (freelancers, unresolved)</td><td>{n(pj.counts.unanchored)}</td><td>{usd(pj.unit_costs.freelancer_usd)}</td><td>{usd(pj.cost.unanchored_usd)}</td></tr>
                <tr style={{ fontWeight: 800, borderTop: 'var(--border-w) solid var(--card-border)' }}>
                  <td style={{ padding: '6px 0' }}>Full sweep</td><td /><td /><td>{usd(pj.cost.total_usd)}</td></tr>
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 'var(--s3)', display: 'flex', gap: 'var(--s5)', flexWrap: 'wrap' }}>
            {[30, 50, 100].map(b => (
              <Stat key={b} label={`At $${b}/month`} value={pj.months_at[b] == null ? '—' : `${pj.months_at[b]} mo`} />
            ))}
          </div>
          <p className="body-xs text-subtle" style={{ marginTop: 'var(--s3)' }}>
            Set the monthly figure under <strong>Connections → Spend → Task budgets</strong>, on
            "Media database research". Nothing spends until you put a number in.
          </p>
        </div>
      )}
    </>
  );
}

function ContactsLibrary() {
  const { readOnly } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [clients, setClients] = useState([]);
  const [tags, setTags] = useState([]);
  const [search, setSearch] = useState('');
  const [activeTags, setActiveTags] = useState(() => new Set());
  const [selected, setSelected] = useState(() => new Set());
  const [err, setErr] = useState(null);
  const [info, setInfo] = useState(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [openContact, setOpenContact] = useState(null);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [bulkTagsOpen, setBulkTagsOpen] = useState(false);
  const [bulkTagInput, setBulkTagInput] = useState('');
  const [tagSearch, setTagSearch] = useState('');
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [bulkTagsToAdd, setBulkTagsToAdd] = useState(() => new Set());
  // Sort, on the server for the same reason search is: the library holds
  // 21,000 contacts and the list draws a 200-row page, so sorting in the
  // browser orders the page you are looking at and calls it the library.
  const [sort, setSort] = useState({ key: 'created_at', dir: 'desc' });
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deletingContacts, setDeletingContacts] = useState(false);

  // Filter state lives in the URL params we send to the server — with
  // 21k+ contacts in the library the old client-side filter was lying
  // (it only filtered the first 1000 returned). Now the server applies
  // search + tags and returns both the page (capped at 1000) and the
  // unbounded match count so the "delete all matching" button is
  // honest about how much it's about to wipe.
  const [total, setTotal] = useState(0);

  const PAGE = 200;
  function buildFilterParams() {
    const p = new URLSearchParams();
    p.set('include_totals', '1');
    p.set('include_count', '1');
    p.set('limit', String(PAGE));
    if (search.trim()) p.set('search', search.trim());
    // This library is the shared journalist/press list only. Leads live
    // per-client in Owned → Email, never in this workspace-wide view.
    p.set('kind', 'media');
    if (activeTags.size) p.set('tags_all', Array.from(activeTags).join(','));
    p.set('sort', sort.key);
    p.set('dir', sort.dir);
    return p;
  }

  // Click a column: first click sorts it, clicking the same one again flips
  // it. Name, publication, country and beat start ascending because A-first
  // is what you mean by "sort by name"; the counts and the date start
  // descending, because most and newest are what you are looking for.
  const ASC_FIRST = new Set(['name', 'email', 'outlet', 'country', 'beat']);
  function sortBy(key) {
    setSort((s) => (s.key === key
      ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
      : { key, dir: ASC_FIRST.has(key) ? 'asc' : 'desc' }));
  }
  const SortTh = ({ col, children, align = 'left' }) => (
    <th style={{ textAlign: align }}>
      <button
        type="button"
        className="th-sort"
        onClick={() => sortBy(col)}
        aria-label={`Sort by ${String(children)}`}
      >
        {children}
        <span className="th-sort__pip" aria-hidden="true">
          {sort.key === col ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
        </span>
      </button>
    </th>
  );
  const [loadingMore, setLoadingMore] = useState(false);
  async function loadMore() {
    setLoadingMore(true);
    try {
      const p = buildFilterParams();
      p.delete('include_count');
      p.set('offset', String((rows || []).length));
      const res = await api.get(`/outreach/contacts/library?${p.toString()}`);
      setRows((prev) => [...(prev || []), ...(res.rows || [])]);
    } catch (e) { setErr(e.message); }
    finally { setLoadingMore(false); }
  }

  // Filter parts sent to the server for the by-filter delete — same
  // shape as the list endpoint expects.
  function filterBody() {
    const o = { kind: ['media'] };
    if (search.trim()) o.search = search.trim();
    if (activeTags.size) o.tags_all = Array.from(activeTags);
    return o;
  }

  useEffect(() => {
    Promise.all([
      api.get('/clients'),
      api.get('/outreach/tags'),
    ]).then(([cs, ts]) => {
      setClients(cs);
      setTags(ts);
    }).catch(e => setErr(e.message));
  }, []);

  // Refetch the list when filter changes, debounced.
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await api.get(`/outreach/contacts/library?${buildFilterParams().toString()}`);
        setRows(res.rows || []);
        setTotal(res.total ?? (res.rows?.length || 0));
        setSelected(new Set());
      } catch (e) { setErr(e.message); }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, activeTags, sort]);

  async function reload() {
    try {
      const res = await api.get(`/outreach/contacts/library?${buildFilterParams().toString()}`);
      setRows(res.rows || []);
      setTotal(res.total ?? (res.rows?.length || 0));
      setSelected(new Set());
      // Tags may have changed (bulk-tag adds new ones) — refresh chips too.
      api.get('/outreach/tags').then(setTags).catch(() => {});
    } catch (e) { setErr(e.message); }
  }

  async function exportCsv() {
    // Stream the export via the existing api.raw helper so the Bearer
    // token rides along; convert to a Blob and trigger a download.
    // Server-side endpoint walks every match (no 1000-row cap) so the
    // CSV reflects the filtered total, not just what's on screen.
    try {
      const qs = buildFilterParams();
      qs.delete('include_totals'); qs.delete('include_count');
      const res = await api.raw(`/outreach/contacts/library/export.csv?${qs.toString()}`);
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `contacts-library-${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a); URL.revokeObjectURL(url);
    } catch (e) { setErr(e.message); }
  }

  // Both library deletes go through the typed dialog, for the same reason
  // Publications does. This one had a confirm() and then, above 100 rows, a
  // prompt() asking for the word DELETE. Two problems with that: a fixed word
  // becomes muscle memory within a week, and prompt() is blocked outright in
  // some embedded views, where it returns null and the delete silently does
  // nothing. The count is typed instead, and it is the count the server is
  // told to expect.
  function askDeleteAllMatching() {
    if (!total) return;
    const filterDesc = (search.trim() ? `matching "${search.trim()}"` : '') +
      (activeTags.size ? ` tagged ${Array.from(activeTags).join(' + ')}` : '') ||
      'in the entire library';
    setPendingDelete({
      mode: 'filter',
      count: total,
      detail: `Every journalist ${filterDesc.trim()}, not only the ${filtered.length.toLocaleString()} on screen. They are removed from every client they were attached to, and their send history goes with them.`,
    });
  }

  function askDeleteSelectedContacts() {
    if (!selected.size) return;
    setPendingDelete({
      mode: 'ids',
      count: selected.size,
      ids: Array.from(selected),
      detail: 'They are removed from the library and from every client they were attached to, and their send history goes with them.',
    });
  }

  async function runPendingDelete() {
    if (!pendingDelete) return;
    setDeletingContacts(true);
    try {
      if (pendingDelete.mode === 'filter') {
        const res = await api.post('/outreach/contacts/library/delete-by-filter', {
          ...filterBody(),
          expected_count: pendingDelete.count,
        });
        setInfo(`Deleted ${res.deleted.toLocaleString()} journalist${res.deleted === 1 ? '' : 's'}.`);
      } else {
        await api.post('/outreach/contacts/bulk-delete', { ids: pendingDelete.ids });
      }
      setPendingDelete(null);
      await reload();
    } catch (e) { setErr(e.message); }
    finally { setDeletingContacts(false); }
  }

  function toggleTag(t) {
    setActiveTags(prev => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t); else next.add(t);
      return next;
    });
  }

  function toggleRow(id) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (!filtered) return;
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map(r => r.id)));
  }

  async function attachTo(clientId) {
    if (!selected.size) return;
    try {
      await api.post(`/outreach/clients/${clientId}/contacts/attach`, { contact_ids: Array.from(selected) });
      setAttachOpen(false);
      await reload();
    } catch (e) {
      setErr(e.message);
    }
  }



  async function destroyOne(contactId) {
    if (!confirm('Delete this journalist from the library entirely? This removes them from every client they were attached to.')) return;
    try {
      await api.delete(`/outreach/contacts/${contactId}`);
      await reload();
    } catch (e) {
      setErr(e.message);
    }
  }
  // Manually opt a journalist out (do-not-contact, workspace-wide) — the AM's
  // belt-and-braces for someone who unsubscribed a way Corbel can't detect.
  async function optOutOne(r) {
    if (!confirm(`Mark ${r.name || r.email || 'this journalist'} do-not-contact? They won't be emailed for ANY client, any queued sends are cancelled, and they're kept out of future audiences. You can undo this.`)) return;
    try { await api.post(`/outreach/contacts/${r.id}/do-not-contact`, {}); await reload(); }
    catch (e) { setErr(e.message); }
  }
  async function allowOne(r) {
    try { await api.post(`/outreach/contacts/${r.id}/allow`, {}); await reload(); }
    catch (e) { setErr(e.message); }
  }

  function addBulkTag(t) {
    const norm = String(t || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    if (!norm) return;
    setBulkTagsToAdd(prev => new Set([...prev, norm]));
    setBulkTagInput('');
  }

  async function applyBulkTags() {
    if (!selected.size || !bulkTagsToAdd.size) return;
    try {
      await api.post('/outreach/contacts/bulk-tags', {
        ids: Array.from(selected),
        add: Array.from(bulkTagsToAdd),
      });
      setBulkTagsOpen(false);
      setBulkTagsToAdd(new Set());
      await reload();
      setInfo(`Tagged ${selected.size} journalist${selected.size === 1 ? '' : 's'}.`);
    } catch (e) { setErr(e.message); }
  }

  const clientNameById = Object.fromEntries(clients.map(c => [c.id, c.name]));
  // Server already applied search + tags filters; just use the rows we got.
  const filtered = rows;

  return (
    <div>
      <ImportWizard
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityLabel="journalist"
        allowClients
        onImported={async () => {
          await reload();
        }}
      />
      {addOpen && (
        <AddContactModal
          entityLabel="journalist"
          defaultKind="media"
          onClose={() => setAddOpen(false)}
          onCreated={async (contact) => {
            setAddOpen(false);
            await reload();
            // Hand straight over to the full record. The add form holds only
            // what identifies someone; country, tags, LinkedIn and client
            // attachments are all on the edit modal, and this is the moment
            // the operator has that detail to hand.
            setOpenContact(contact);
          }}
        />
      )}
      {openContact && (
        <EditContactModal
          contact={openContact}
          entityLabel="journalist"
          onClose={() => setOpenContact(null)}
          onSaved={async () => { await reload(); }}
        />
      )}
      <ContactTidyModal
        open={tidyOpen}
        onClose={() => setTidyOpen(false)}
        filterBody={filterBody()}
        totalInFilter={total}
        onApplied={async () => { await reload(); }}
      />
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--s3)', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            <CardTitle>Journalists</CardTitle>
            <p className="body-sm text-muted">
              One workspace-wide list of journalists. Each journalist can be attached to as many clients
              as you like — a journalist who unsubscribes from one client's emails stays subscribed
              to the others.
            </p>
          </div>
          <RecordTools primary={
            <button {...roWrite(readOnly, { onClick: () => setAddOpen(true) })} className="btn btn-primary btn-sm">
              + Add journalist
            </button>
          }>
            <button onClick={() => setImportOpen(true)} className="btn btn-secondary btn-sm"
              title="A column header row and one journalist per line. Existing people are matched on email, so re-importing an updated file corrects them rather than duplicating them.">
              Import CSV
            </button>
            <button onClick={exportCsv} disabled={!total} className="btn btn-secondary btn-sm"
              title={total ? `${total.toLocaleString()} journalist${total === 1 ? '' : 's'} match the filters above, and those are what the file holds.` : 'Nothing matches the filters above, so there is nothing to export.'}>
              ↓ Export CSV
            </button>
          </RecordTools>
        </div>


        <div style={{ marginTop: 'var(--s4)' }}>
          <input
            placeholder="Search by name, email or outlet…"
            value={search} onChange={e => setSearch(e.target.value)}
            className="input" style={{ width: '100%' }}
          />
          {!!tags.length && (() => {
            // Filter by the tag-search input (substring, case-insensitive)
            // then collapse to a short default unless expanded. Manage all
            // tags from the Tags tab — this strip is just for filtering.
            const q = tagSearch.trim().toLowerCase();
            const filtered = q ? tags.filter(t => t.tag.toLowerCase().includes(q)) : tags;
            const COLLAPSED = 24;
            const showAll = tagsExpanded || filtered.length <= COLLAPSED;
            const visible = showAll ? filtered : filtered.slice(0, COLLAPSED);
            const hiddenCount = filtered.length - visible.length;
            return (
              <div style={{ marginTop: 'var(--s3)' }}>
                <input
                  placeholder={`Filter ${tags.length} tag${tags.length === 1 ? '' : 's'}…`}
                  value={tagSearch}
                  onChange={e => setTagSearch(e.target.value)}
                  className="input" style={{ padding: 'var(--s1) var(--s2)', fontSize: 'var(--fs-caption)', maxWidth: 280, marginBottom: 'var(--s2)' }}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s1)', width: '100%' }}>
                  {visible.map(t => {
                    const on = activeTags.has(t.tag);
                    return (
                      <span key={t.tag} className="chip" onClick={() => toggleTag(t.tag)}
                        style={{ cursor: 'pointer', border: '1px solid #111', color: on ? '#fff' : '#111', background: on ? '#111' : 'transparent' }}>
                        {t.tag} <span style={{ opacity: 0.6 }}>· {t.count}</span>
                      </span>
                    );
                  })}
                  {hiddenCount > 0 && (
                    <button onClick={() => setTagsExpanded(true)} className="chip chip-outline" style={{ fontWeight: 700, color: 'var(--text)',
                     }}>
                      + {hiddenCount} more
                    </button>
                  )}
                  {tagsExpanded && filtered.length > COLLAPSED && (
                    <button onClick={() => setTagsExpanded(false)} className="chip chip-outline" style={{ fontWeight: 700, color: 'var(--text-muted)',
                     }}>
                      show less
                    </button>
                  )}
                  {!filtered.length && (
                    <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', alignSelf: 'center' }}>No tags match "{tagSearch}"</span>
                  )}
                </div>
              </div>
            );
          })()}
        </div>

        {err && <div style={{ marginTop: 'var(--s3)', padding: 'var(--s2)', background: 'var(--negative-soft)', borderRadius: 'var(--r-sm)', color: 'var(--negative)', fontSize: 'var(--fs-caption)' }}>{err}</div>}
        {info && <div style={{ marginTop: 'var(--s3)', padding: 'var(--s2)', background: 'var(--positive-soft)', borderRadius: 'var(--r-sm)', color: 'var(--positive)', fontSize: 'var(--fs-caption)' }}>{info}</div>}

        {!filtered && <div style={{ marginTop: 'var(--s4)', color: 'var(--text-subtle)' }}>Loading…</div>}
        {filtered && !filtered.length && (
          <div style={{ marginTop: 'var(--s4)', color: 'var(--text-subtle)', fontSize: 'var(--fs-body)' }}>
            {search.trim() || activeTags.size
              ? 'No journalists match this filter.'
              : `No journalists yet. Use ↑ Import CSV above, or add them from a client's Earned → Pitch — they'll show up here automatically.`}
          </div>
        )}

        {filtered && !!filtered.length && (
          <div style={{ marginTop: 'var(--s4)', overflowX: 'auto' }}>
            <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', marginBottom: 'var(--s2)', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
                {selected.size} selected
                {total > filtered.length
                  ? <> · Showing <strong>{filtered.length.toLocaleString()}</strong> of <strong>{total.toLocaleString()}</strong> matching</>
                  : <> of <strong>{filtered.length.toLocaleString()}</strong></>}
              </span>
              <div style={{ flex: 1 }} />
              <button onClick={() => setBulkTagsOpen(o => !o)} disabled={!selected.size} className="btn btn-secondary btn-sm">
                + Add tags
              </button>
              <button onClick={() => setAttachOpen(o => !o)} disabled={!selected.size} className="btn btn-primary">
                Add to client…
              </button>
              <button onClick={askDeleteSelectedContacts} disabled={!selected.size} className="btn btn-danger btn-sm">
                Delete selected
              </button>
              {total > 0 && (
                <button onClick={askDeleteAllMatching} className="btn btn-danger btn-sm"
                  title={total > filtered.length ? `Delete all ${total.toLocaleString()} matching, not just the ${filtered.length.toLocaleString()} on screen` : ''}>
                  Delete all {total.toLocaleString()} matching
                </button>
              )}
            </div>

            {bulkTagsOpen && (
              <div style={{ marginBottom: 'var(--s3)', padding: 'var(--s3)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-md)', background: 'var(--surface-raised)' }}>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', marginBottom: 'var(--s2)' }}>
                  Add tags to the {selected.size} selected journalist{selected.size === 1 ? '' : 's'}:
                </div>
                <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap', marginBottom: 'var(--s2)' }}>
                  {Array.from(bulkTagsToAdd).map(t => (
                    <span key={t} className="chip chip-accent" onClick={() => setBulkTagsToAdd(prev => { const n = new Set(prev); n.delete(t); return n; })}>{t} ×</span>
                  ))}
                  <input
                    value={bulkTagInput}
                    onChange={e => setBulkTagInput(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addBulkTag(bulkTagInput); } }}
                    placeholder="type a tag and press Enter"
                    className="input" style={{ flex: '1 1 200px', minWidth: 160 }}
                  />
                </div>
                {!!tags.length && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s1)', marginBottom: 'var(--s2)' }}>
                    {tags.slice(0, 16).filter(t => !bulkTagsToAdd.has(t.tag)).map(t => (
                      <button key={t.tag} onClick={() => addBulkTag(t.tag)} className="chip chip-outline">
                        {t.tag} <span style={{ opacity: 0.5 }}>· {t.count}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 'var(--s2)' }}>
                  <button onClick={applyBulkTags} disabled={!bulkTagsToAdd.size} className="btn btn-primary">
                    Apply to {selected.size}
                  </button>
                  <button onClick={() => { setBulkTagsOpen(false); setBulkTagsToAdd(new Set()); }} className="btn btn-secondary btn-sm">
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {attachOpen && (
              <div style={{ marginBottom: 'var(--s3)', padding: 'var(--s3)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-md)', background: 'var(--surface-raised)' }}>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', marginBottom: 'var(--s2)' }}>Attach the {selected.size} selected journalist{selected.size === 1 ? '' : 's'} to:</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s2)' }}>
                  {clients.map(c => (
                    <button key={c.id} onClick={() => attachTo(c.id)} className="btn btn-secondary btn-sm">
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <table className="contacts-list-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ width: 28 }}>
                    <input type="checkbox" checked={selected.size === filtered.length && filtered.length > 0} onChange={toggleAll} />
                  </th>
                  <SortTh col="name">Name</SortTh>
                  <SortTh col="email">Email</SortTh>
                  <SortTh col="outlet">Publication</SortTh>
                  <SortTh col="country">Country</SortTh>
                  <SortTh col="beat">Beat</SortTh>
                  {/* Tags and Attached-to are arrays. Sorting a list of
                      tags alphabetically sorts by whichever happens to be
                      first, which is not a sort anybody asked for. */}
                  <th style={{ textAlign: 'left' }}>Tags</th>
                  <th style={{ textAlign: 'left' }}>Attached to</th>
                  <SortTh col="total_replied">Engagement</SortTh>
                  <th style={{ textAlign: 'right' }}></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(r => {
                  const totalsTip = r.total_sent != null
                    ? `Sent ${r.total_sent} · Opened ${r.total_opened || 0} · Clicked ${r.total_clicked || 0} · Replied ${r.total_replied || 0}` +
                      (r.last_sent_at ? ` · Last sent ${new Date(r.last_sent_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : '')
                    : '';
                  return (
                    <tr key={r.id} style={{ cursor: 'pointer' }}>
                      <td  onClick={e => e.stopPropagation()}>
                        <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleRow(r.id)} />
                      </td>
                      <td  onClick={() => setOpenContact(r)} title={totalsTip}>
                        <span style={{ color: 'var(--text)', fontWeight: 500 }}>{r.name || '(unnamed)'}</span>
                      </td>
                      <td  onClick={() => setOpenContact(r)}>
                        <span style={{ color: 'var(--text-muted)' }}>{r.email || '—'}</span>
                      </td>
                      <td  onClick={() => setOpenContact(r)}>{r.company || r.outlet_name || '—'}</td>
                      {/* Country, with where it came from in the tooltip. Derived
                          values are shown in muted type so an operator can tell a
                          hand-typed country from one inferred off an email TLD. */}
                      <td  onClick={() => setOpenContact(r)}
                        title={r.country ? `from ${r.country_source || 'unknown source'}` : 'no country resolved'}>
                        <span style={{ fontSize: 'var(--fs-caption)',
                          color: r.country_source === 'manual' ? 'var(--text)' : 'var(--text-subtle)' }}>
                          {r.country || '—'}
                        </span>
                      </td>
                      <td  onClick={() => setOpenContact(r)}>
                        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                          {Array.isArray(r.beats) && r.beats.length ? r.beats.join(', ') : '—'}
                        </span>
                      </td>
                      <td  onClick={() => setOpenContact(r)}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s1)' }}>
                          {(r.tags || []).map(t => (
                            <span key={t} style={{ cursor: 'default', padding: 'var(--s1) var(--s2)', fontSize: 'var(--fs-caption)', color: '#111', border: '1px solid #d1d5db', borderRadius: 'var(--r-lg)', background: 'transparent' }}>{t}</span>
                          ))}
                        </div>
                      </td>
                      <td  onClick={() => setOpenContact(r)}>
                        <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
                          {(r.client_ids || []).length
                            ? (r.client_ids || []).map(cid => clientNameById[cid] || '…').join(', ')
                            : <span style={{ color: 'var(--text-subtle)' }}>library only</span>}
                        </div>
                      </td>
                      <td  onClick={() => setOpenContact(r)} title={totalsTip}>
                        <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {r.total_sent ? `${r.total_sent} sent · ${r.total_opened || 0} opened` : <span style={{ color: 'var(--text-subtle)' }}>—</span>}
                        </div>
                      </td>
                      <td  onClick={e => e.stopPropagation()} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {r.status === 'do_not_contact'
                          ? <span title="Opted out of all email" style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
                              opted out · <button onClick={() => allowOne(r)} title="Allow contact again"
                                className="btn-link">allow</button>
                            </span>
                          : <button onClick={() => optOutOne(r)} title="Mark do-not-contact (unsubscribe from everything)"
                              className="btn-link">unsubscribe</button>}
                        <button onClick={() => destroyOne(r.id)} title="Delete from library"
                          className="btn-icon danger" style={{ marginLeft: 'var(--s2)' }}>
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length < total && (
              <div style={{ textAlign: 'center', marginTop: 'var(--s4)' }}>
                <button onClick={loadMore} disabled={loadingMore} className="btn btn-secondary btn-sm">
                  {loadingMore ? 'Loading…' : `Load more (${(total - filtered.length).toLocaleString()} more)`}
                </button>
              </div>
            )}
          </div>
        )}
      </Card>

      {pendingDelete && (
        <DangerConfirm
          count={pendingDelete.count}
          noun="journalist"
          detail={pendingDelete.detail}
          busy={deletingContacts}
          onConfirm={runPendingDelete}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

// Tag manager — lists every tag in the workspace with its contact count,
// and lets the AM rename or delete tags one at a time. Use this to clean
// up the long tail of imported-but-unwanted tags. Operations are scoped
// to the caller's visibility on the backend.
function TagsManager() {
  const ask = usePrompt();
  const { readOnly } = useAuth();
  const [tags, setTags] = useState(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('count'); // 'count' | 'name'
  const [err, setErr] = useState(null);
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    try {
      const t = await api.get('/outreach/tags');
      setTags(t);
    } catch (e) { setErr(e.message); }
  }
  useEffect(() => { reload(); }, []);

  async function renameTag(tag) {
    const next = await ask({ title: `Rename "${tag}"`,
      detail: 'This changes the tag on every journalist it is used on.',
      label: 'New name', defaultValue: tag, required: true, confirmLabel: 'Rename everywhere' });
    if (!next || next.trim().toLowerCase() === tag) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/outreach/tags/rename', { from: tag, to: next });
      setInfo(`Renamed "${tag}" → "${r.to}" on ${r.updated.toLocaleString()} journalist${r.updated === 1 ? '' : 's'}.`);
      await reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function deleteTag(tag, count) {
    if (!confirm(`Remove the tag "${tag}" from ${count.toLocaleString()} journalist${count === 1 ? '' : 's'}? The journalists themselves stay; only the tag is stripped.`)) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/outreach/tags/delete', { tag });
      setInfo(`Removed "${tag}" from ${r.updated.toLocaleString()} journalist${r.updated === 1 ? '' : 's'}.`);
      await reload();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  if (!tags) return <div style={{ color: 'var(--text-subtle)', padding: 'var(--s5)' }}>Loading…</div>;

  const q = search.trim().toLowerCase();
  let filtered = q ? tags.filter(t => t.tag.toLowerCase().includes(q)) : tags;
  if (sort === 'name') filtered = [...filtered].sort((a, b) => a.tag.localeCompare(b.tag));
  else filtered = [...filtered].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return (
    <div>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--s3)' }}>
          <div>
            <CardTitle>Tags</CardTitle>
            <p className="body-sm text-muted">
              Every tag in the workspace. Rename merges journalists already on the new name; delete strips
              the tag from every journalist (the journalists themselves stay). Use this to clean up junk from
              old CSV imports.
            </p>
          </div>
          {/* Tidy with Claude moved to Database tools › Maintenance on
              1 November. It read as a control on this list; it rewrites tags
              across every journalist, and the plan it returns is the part you
              have to sit and read. */}
          <Link to={MAINTENANCE_PATH} className="btn btn-secondary btn-sm">✦ Tidy with Claude</Link>
        </div>

        <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', marginTop: 'var(--s3)', flexWrap: 'wrap' }}>
          <input
            placeholder={`Search ${tags.length} tag${tags.length === 1 ? '' : 's'}…`}
            value={search} onChange={e => setSearch(e.target.value)}
            className="input" style={{ flex: '1 1 240px' }}
          />
          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
            Sort:
            <span className="switch">
              <span className={`switch-label ${sort === 'count' ? 'on' : ''}`} onClick={() => setSort('count')}>by count</span>
              <button type="button" className={`switch-track ${sort === 'name' ? 'on' : ''}`} onClick={() => setSort(sort === 'count' ? 'name' : 'count')} aria-label="Toggle sort order"><span className="switch-knob" /></button>
              <span className={`switch-label ${sort === 'name' ? 'on' : ''}`} onClick={() => setSort('name')}>A → Z</span>
            </span>
          </div>
        </div>

        {err && <div style={{ marginTop: 'var(--s3)', padding: 'var(--s2)', background: 'var(--negative-soft)', borderRadius: 'var(--r-sm)', color: 'var(--negative)', fontSize: 'var(--fs-caption)' }}>{err}</div>}
        {info && <div style={{ marginTop: 'var(--s3)', padding: 'var(--s2)', background: 'var(--positive-soft)', borderRadius: 'var(--r-sm)', color: 'var(--positive)', fontSize: 'var(--fs-caption)' }}>{info}</div>}

        {!filtered.length ? (
          <div style={{ marginTop: 'var(--s4)', color: 'var(--text-subtle)', fontSize: 'var(--fs-body)' }}>
            {q ? `No tags match "${search}".` : 'No tags yet.'}
          </div>
        ) : (
          <div style={{ marginTop: 'var(--s4)', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th >Tag</th>
                  <th style={{ width: 120, textAlign: 'right'  }}>Journalists</th>
                  <th style={{ width: 200, textAlign: 'right'  }}></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(t => (
                  <tr key={t.tag}>
                    <td >
                      <span className="chip chip-outline" style={{ cursor: 'default', padding: 'var(--s1) var(--s2)'  }}>{t.tag}</span>
                    </td>
                    <td style={{ textAlign: 'right', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums'  }}>
                      {t.count.toLocaleString()}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap'  }}>
                      <button onClick={() => renameTag(t.tag)} disabled={busy} className="btn btn-secondary btn-sm">
                        Rename
                      </button>
                      <button onClick={() => deleteTag(t.tag, t.count)} disabled={busy}
                        className="btn btn-danger btn-sm" style={{ marginLeft: 'var(--s2)'  }}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

// Claude-driven contact data cleanup. Takes the current Contacts
// library filter, sends matching contacts to Claude in batches, then
// lets the AM tick which per-field fixes to apply. Each accepted fix
// writes an audit row so the change history is visible later from
// the contact's Edit modal.
function ContactTidyModal({ open, onClose, filterBody, totalInFilter, onApplied }) {
  const { readOnly } = useAuth();
  const [phase, setPhase] = useState('idle'); // idle | analysing | review | applying | done
  const [result, setResult] = useState(null); // { suggestions, analysed, capped }
  const [selected, setSelected] = useState(new Set());
  const [err, setErr] = useState(null);
  const [appliedCount, setAppliedCount] = useState(0);
  const [progress, setProgress] = useState({ processed: 0, total: 0, found: 0 });
  const pollRef = React.useRef(null);

  useEffect(() => {
    if (!open) {
      setPhase('idle'); setResult(null); setSelected(new Set());
      setErr(null); setAppliedCount(0);
      setProgress({ processed: 0, total: 0, found: 0 });
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    }
  }, [open]);

  // Kick off a background run, then poll every 2s until done. The run
  // updates processed + suggestions incrementally so we can show a live
  // progress bar even on a 17k-contact sweep. Closing the modal cancels
  // polling but the run continues server-side; re-opening picks back up.
  async function runAnalyse() {
    setPhase('analysing'); setErr(null);
    setProgress({ processed: 0, total: 0, found: 0 });
    try {
      const r = await api.post('/outreach/contacts/analyze-tidy', { ...filterBody });
      const runId = r.runId;
      setProgress((p) => ({ ...p, total: r.total || 0 }));
      // First poll happens immediately so the bar pops out of zero
      // quickly on tiny runs.
      const tick = async () => {
        try {
          const run = await api.get(`/outreach/contacts/analyze-tidy/runs/${runId}`);
          setProgress({
            processed: run.processed || 0,
            total: run.total || 0,
            found: (run.suggestions || []).length,
          });
          if (run.status === 'done') {
            if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
            const finalResult = {
              suggestions: run.suggestions || [],
              analysed: run.total || 0,
              capped: false,
            };
            setResult(finalResult);
            setSelected(new Set((finalResult.suggestions || []).map((_, i) => i)));
            setPhase('review');
          } else if (run.status === 'failed') {
            if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
            setErr(run.error || 'Run failed');
            setPhase('idle');
          }
        } catch (e) { /* transient — keep polling */ }
      };
      await tick();
      pollRef.current = setInterval(tick, 2000);
    } catch (e) { setErr(e.message); setPhase('idle'); }
  }

  async function apply() {
    if (!result || !selected.size) return;
    const accepted = result.suggestions.filter((_, i) => selected.has(i));
    setPhase('applying'); setErr(null);
    try {
      const r = await api.post('/outreach/contacts/apply-tidy', { suggestions: accepted });
      setAppliedCount(r.applied || 0);
      setPhase('done');
      onApplied?.();
    } catch (e) { setErr(e.message); setPhase('review'); }
  }

  if (!open) return null;

  // Group suggestions by contact so the AM can see "this row needs 3 fixes"
  // rather than 3 unrelated lines.
  const grouped = result ? groupByContact(result.suggestions) : [];

  return (
    <div style={tidyStyles.overlay} onClick={onClose}>
      <div style={tidyStyles.modal} onClick={e => e.stopPropagation()}>
        <div style={tidyStyles.header}>
          <div>
            <div style={tidyStyles.eyebrow}>Tidy with Claude</div>
            <h2 style={{ margin: 0, fontSize: 'var(--fs-title)', fontWeight: 700 }}>Journalist data cleanup</h2>
          </div>
          <button onClick={onClose} className="btn-icon">×</button>
        </div>

        {err && <div style={tidyStyles.err}>{err}</div>}

        {phase === 'idle' && (
          <div>
            <p style={tidyStyles.hint}>
              Claude will look at the journalists matching your current filter and propose fixes:
              capitalisation, missing company derived from email domain, lowercase emails, URL
              schemes, name splits, and similar. You review each suggestion before anything
              changes — every applied change writes an audit row so you can see what happened
              later.
            </p>
            <div style={tidyStyles.summary}>
              <div><strong>{(totalInFilter || 0).toLocaleString()}</strong> journalists will be analysed</div>
              <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s1)' }}>
                Runs in the background — you can close this modal and come back. Roughly ~$1 per 500 journalists in Claude API spend.
              </div>
            </div>
            <div style={tidyStyles.footer}>
              <button onClick={onClose} className="btn btn-secondary">Cancel</button>
              <div style={{ flex: 1 }} />
              <button {...roWrite(readOnly, { onClick: runAnalyse })} className="btn btn-primary">Start analysis</button>
            </div>
          </div>
        )}

        {phase === 'analysing' && (
          <div style={{ padding: 'var(--s7)', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: 'var(--fs-body)', marginBottom: 'var(--s3)' }}>
              Claude is reading the journalists in batches of 40 — {progress.processed.toLocaleString()} of {(progress.total || totalInFilter || 0).toLocaleString()} done.
            </div>
            <div style={{ background: 'var(--surface-raised)', borderRadius: 'var(--r-pill)', height: 8, overflow: 'hidden', margin: 'var(--s2) auto var(--s3)', maxWidth: 420 }}>
              <div style={{
                background: 'var(--accent)',
                height: '100%',
                width: progress.total ? `${Math.min(100, (progress.processed / progress.total) * 100)}%` : '4%',
                transition: 'width 400ms ease',
              }} />
            </div>
            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
              {progress.found.toLocaleString()} suggestion{progress.found === 1 ? '' : 's'} found so far · You can close this modal — the run continues in the background.
            </div>
          </div>
        )}

        {phase === 'review' && result && (
          <div>
            <div style={tidyStyles.summary}>
              <div>Analysed <strong>{result.analysed.toLocaleString()}</strong> journalist{result.analysed === 1 ? '' : 's'} — Claude proposes <strong>{result.suggestions.length}</strong> change{result.suggestions.length === 1 ? '' : 's'} across <strong>{grouped.length}</strong> record{grouped.length === 1 ? '' : 's'}.</div>
              {result.capped && (
                <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s1)' }}>
                  Hit the 500-journalist cap — re-run with a narrower filter to cover the rest.
                </div>
              )}
            </div>
            {!result.suggestions.length ? (
              <div style={{ padding: 'var(--s5)', color: 'var(--text-subtle)', fontSize: 'var(--fs-body)', textAlign: 'center' }}>
                Nothing to clean up — the records in this filter look healthy.
              </div>
            ) : (
              <div style={{ maxHeight: 460, overflowY: 'auto', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-md)', padding: 0 }}>
                {grouped.map(g => (
                  <div key={g.id} style={{ padding: 'var(--s3) var(--s3)', borderBottom: '1px solid #f1f1f1' }}>
                    <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text)', fontWeight: 700, marginBottom: 'var(--s2)' }}>
                      {g.label}
                    </div>
                    {g.suggestions.map(({ idx, s }) => {
                      const ticked = selected.has(idx);
                      return (
                        <label key={idx} style={{ display: 'flex', gap: 'var(--s2)', padding: 'var(--s1) 0', cursor: 'pointer', fontSize: 'var(--fs-caption)' }}>
                          <input type="checkbox" checked={ticked} onChange={() => {
                            setSelected(prev => {
                              const n = new Set(prev);
                              if (n.has(idx)) n.delete(idx); else n.add(idx);
                              return n;
                            });
                          }} style={{ marginTop: 'var(--s1)' }} />
                          <div style={{ flex: 1 }}>
                            <div>
                              <code style={tidyStyles.fieldChip}>{s.field}</code>{' '}
                              <span style={{ color: 'var(--text-subtle)' }}>{s.before ? `"${s.before}"` : <em>empty</em>}</span>
                              {' → '}
                              <span style={{ color: 'var(--positive)', fontWeight: 700 }}>"{s.new_value}"</span>
                            </div>
                            {s.why && <div style={{ color: 'var(--text-subtle)', fontStyle: 'italic', fontSize: 'var(--fs-caption)' }}>{s.why}</div>}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
            <div style={tidyStyles.footer}>
              {!!result.suggestions.length && (
                <>
                  <button onClick={() => setSelected(new Set(result.suggestions.map((_, i) => i)))} className="btn btn-secondary">Tick all</button>
                  <button onClick={() => setSelected(new Set())} className="btn btn-secondary">Untick all</button>
                </>
              )}
              <div style={{ flex: 1 }} />
              <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>{selected.size} of {result.suggestions.length} ticked</span>
              <button onClick={apply} disabled={!selected.size}
                className="btn btn-primary">
                Apply {selected.size} change{selected.size === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        )}

        {phase === 'applying' && (
          <div style={{ padding: 'var(--s7)', textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--fs-body)' }}>Applying…</div>
        )}

        {phase === 'done' && (
          <div>
            <div style={{ padding: 'var(--s4)', background: 'var(--positive-soft)', border: '1px solid #b6dcc1', borderRadius: 'var(--r-md)', color: 'var(--positive)', fontSize: 'var(--fs-body)' }}>
              ✓ Applied {appliedCount.toLocaleString()} field change{appliedCount === 1 ? '' : 's'}. The journalist audit history records what changed, by whom, and why.
            </div>
            <div style={tidyStyles.footer}>
              <div style={{ flex: 1 }} />
              <button onClick={onClose} className="btn btn-primary">Done</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Build a per-contact view of a flat suggestions list. Preserves the
// original index so checkbox state stays in sync with the source array.
function groupByContact(suggestions) {
  const byId = new Map();
  suggestions.forEach((s, idx) => {
    if (!byId.has(s.id)) byId.set(s.id, { id: s.id, label: contactLabel(s), suggestions: [] });
    byId.get(s.id).suggestions.push({ idx, s });
  });
  return Array.from(byId.values());
}
function contactLabel(s) {
  // Use whichever identifying field appears first in the bundle's
  // metadata so the AM can recognise the row at a glance.
  return s.contact_email || s.contact_name || `Journalist ${s.id.slice(0, 8)}…`;
}

const tidyStyles = {
  // Overlay was rgba(0,0,0,0.5) + modal on var(--accent-soft) (yellow tint).
  // The yellow modal sat on a half-opaque black scrim against a light page,
  // and from a distance the body copy looked greyed-out and unreadable.
  // Solid white modal + a darker, blurred scrim gives proper contrast.
  overlay: { position: 'fixed', inset: 0, background: 'rgba(20,20,24,0.72)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'var(--s9) var(--s5)', zIndex: 1100, overflowY: 'auto' },
  modal: { background: '#fff', color: 'var(--text)', borderRadius: 'var(--r-md)', width: '100%', maxWidth: 760, padding: 'var(--s6)', boxShadow: '0 20px 60px rgba(0,0,0,0.4)', border: '1px solid var(--card-border)' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--s4)' },
  eyebrow: { fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1, fontWeight: 700, marginBottom: 'var(--s1)' },
  closeBtn: { background: 'none', border: 'none', fontSize: 'var(--fs-section)', cursor: 'pointer', color: 'var(--text-subtle)', lineHeight: 1, padding: 'var(--s1)' },
  hint: { fontSize: 'var(--fs-body)', color: 'var(--text-muted)', lineHeight: 1.5, margin: 0 },
  summary: { background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-md)', padding: 'var(--s4)', fontSize: 'var(--fs-body)', marginTop: 'var(--s3)' },
  footer: { display: 'flex', alignItems: 'center', gap: 'var(--s2)', marginTop: 'var(--s4)', paddingTop: 'var(--s3)', borderTop: '1px solid #eee' },
  btn: { background: 'var(--accent)', color: 'var(--text)', border: 'none', borderRadius: 'var(--r-pill)', padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-body)', fontWeight: 700, cursor: 'pointer' },
  ghostBtn: { background: 'var(--accent-soft)', color: 'var(--text)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-pill)', padding: 'var(--s2) var(--s4)', fontSize: 'var(--fs-caption)', fontWeight: 600, cursor: 'pointer' },
  err: { padding: 'var(--s3)', background: 'var(--negative-soft)', border: '1px solid #f5c6cb', color: 'var(--negative)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-caption)', marginBottom: 'var(--s3)' },
  fieldChip: { background: 'var(--warning-soft)', padding: 'var(--s1) var(--s2)', borderRadius: 'var(--r-sm)', fontSize: 'var(--fs-caption)', fontFamily: 'inherit', fontWeight: 700, color: 'var(--warning)' },
};

// Human-readable summary of a single tag-tidy operation. Rendered
// alongside the checkbox in the plan panel.
// Spend controls — a monthly hard cap that pauses AI when hit, plus the daily
// alert threshold. Shows live month-to-date so a cap can be set safely (a cap
// below the current MTD would pause AI immediately).
function SpendControlsPanel() {
  const [data, setData] = useState(null);
  const [cap, setCap] = useState('');
  const [daily, setDaily] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = React.useCallback(() => {
    setLoading(true); setLoadErr(null);
    api.get('/settings/usage/spend-controls').then((d) => {
      setData(d);
      setCap(d.monthly_cap_usd != null ? String(d.monthly_cap_usd) : '');
      setDaily(d.daily_alert_usd != null ? String(d.daily_alert_usd) : '');
    }).catch((e) => {
      // Don't leave the panel stuck on "Loading…": show the error and still
      // render the controls (with empty defaults) so a cap can be set anyway.
      setLoadErr(e.message || 'Could not load current spend.');
      setData((prev) => prev || {});
    }).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  const mtd = data?.month_to_date_usd ?? null;
  const capNum = parseFloat(cap);
  const capBelowMtd = Number.isFinite(capNum) && capNum > 0 && mtd != null && capNum <= mtd;

  async function save() {
    setSaving(true); setMsg(null);
    try {
      const r = await api.put('/settings/usage/spend-controls', {
        monthly_cap_usd: cap === '' ? 0 : capNum,
        daily_alert_usd: daily === '' ? 25 : parseFloat(daily),
      });
      setData((d) => ({ ...d, monthly_cap_usd: r.monthly_cap_usd, month_to_date_usd: r.month_to_date_usd }));
      setMsg(r.monthly_cap_usd ? `Saved. AI pauses at $${Number(r.monthly_cap_usd).toFixed(2)}/month.` : 'Saved. No monthly hard cap (alerts only).');
    } catch (e) { setMsg(`Error: ${e.message}`); }
    finally { setSaving(false); }
  }

  const fmt = (n) => `$${Number(n || 0).toFixed(2)}`;
  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <h2 className="caption">Spend controls</h2>
      <p className="body-sm text-muted">Cap AI spend and get warned before it runs away. The cap pauses all AI features in Corbel once month-to-date spend reaches it; it resets on the 1st.</p>
      {loading && !data ? <p className="body-sm text-muted">Loading…</p> : (
        <>
          {loadErr && (
            <div className="callout callout-danger" style={{ margin: 'var(--s3) 0', fontSize: 'var(--fs-body)' }}>
              ⚠️ Couldn’t read this month’s spend ({loadErr}). You can still set a cap below — it’ll take effect straight away. <button className="btn btn-link btn-sm" onClick={load} style={{ padding: 0 }}>Retry</button>
            </div>
          )}
          <div style={{ margin: 'var(--s3) 0 var(--s4)' }}>
            <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>This month so far</span>
            <div style={{ fontSize: 'var(--fs-section)', fontWeight: 800 }}>{mtd == null ? '—' : fmt(mtd)}</div>
          </div>
          <div style={{ display: 'flex', gap: 'var(--s5)', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
              <div style={{ marginBottom: 'var(--s1)' }}>Monthly hard cap ($) — blank / 0 = off</div>
              <input className="input" type="number" min="0" step="10" value={cap} onChange={(e) => setCap(e.target.value)} placeholder="e.g. 100" style={{ width: 140 }} />
            </label>
            <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
              <div style={{ marginBottom: 'var(--s1)' }}>Daily alert email over ($)</div>
              <input className="input" type="number" min="0" step="5" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="25" style={{ width: 140 }} />
            </label>
            <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
          {capBelowMtd && (
            <div className="callout callout-danger" style={{ marginTop: 'var(--s3)', fontSize: 'var(--fs-body)' }}>
              ⚠️ You've already spent {fmt(mtd)} this month, which is at or above this cap. Saving it will <strong>pause all AI in Corbel until the 1st</strong>. Set a higher number for this month if you don't want that.
            </div>
          )}
          {msg && <p className="body-sm" style={{ marginTop: 'var(--s3)', color: msg.startsWith('Error') ? 'var(--negative)' : 'var(--text-muted)' }}>{msg}</p>}
          <p className="body-xs text-subtle" style={{ marginTop: 'var(--s3)' }}>Per-feature model choice (a bigger lever than the cap) lives in <strong>Settings → AI models</strong>.</p>
        </>
      )}
    </div>
  );
}

// Per-task budgets. The hard cap above is one number for all of Corbel, which
// means a runaway background job takes chat, reports and press pitches down
// with it. These are per-task allowances: a task that reaches its budget
// stops on its own and nothing else is affected. Spend resets on the 1st, so
// a long background sweep picks up again each month without being re-armed.
function TaskBudgetsPanel() {
  const [tasks, setTasks] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [savingTask, setSavingTask] = useState(null);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const load = React.useCallback(() => {
    api.get('/settings/usage/task-budgets')
      .then((d) => {
        setTasks(d.tasks || []);
        setDrafts(Object.fromEntries((d.tasks || []).map(t =>
          [t.task, t.monthly_cap_usd != null ? String(t.monthly_cap_usd) : ''])));
        if (d.error) setErr(d.error);
      })
      .catch((e) => { setTasks([]); setErr(e.message); });
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(task, body) {
    setSavingTask(task); setMsg(null);
    try {
      const r = await api.put(`/settings/usage/task-budgets/${task}`, body);
      setTasks(r.tasks || []);
      setMsg('Saved.');
    } catch (e) { setMsg(`Error: ${e.message}`); }
    finally { setSavingTask(null); }
  }

  const fmt = (n) => `$${Number(n || 0).toFixed(2)}`;

  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <h2 className="caption">Task budgets</h2>
      <p className="body-sm text-muted">
        A monthly allowance per task. When a task reaches its budget it stops and
        everything else in Corbel keeps running. Budgets reset on the 1st, so a long
        background job carries on next month from where it stopped. Blank = no
        budget, the task runs freely under the overall cap above.
      </p>
      {err && (
        <div className="callout callout-danger" style={{ margin: 'var(--s3) 0', fontSize: 'var(--fs-body)' }}>
          ⚠️ {err} <button className="btn btn-link btn-sm" onClick={load} style={{ padding: 0 }}>Retry</button>
        </div>
      )}
      {tasks === null ? <p className="body-sm text-muted">Loading…</p> : !tasks.length ? (
        <p className="body-sm text-muted">No tasks configured.</p>
      ) : (
        <div style={{ marginTop: 'var(--s3)' }}>
          {tasks.map((t) => {
            const pct = t.monthly_cap_usd ? Math.min(100, (t.spent_usd / t.monthly_cap_usd) * 100) : 0;
            const barColor = !t.enabled ? 'var(--text-subtle)'
              : pct >= 100 ? 'var(--negative)' : pct >= 75 ? 'var(--warning)' : 'var(--positive)';
            return (
              <div key={t.task} style={{ padding: 'var(--s3) 0', borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', gap: 'var(--s4)', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                  <div style={{ flex: '1 1 320px', minWidth: 260 }}>
                    <div style={{ fontWeight: 700 }}>
                      {t.label}
                      {t.blocked && (
                        <span className="body-xs" style={{ marginLeft: 'var(--s2)', color: 'var(--negative)' }}>
                          {t.enabled ? 'stopped — budget used' : 'paused'}
                        </span>
                      )}
                    </div>
                    {t.note && <p className="body-xs text-subtle" style={{ margin: 'var(--s1) 0 0' }}>{t.note}</p>}
                    <div className="body-sm text-muted" style={{ marginTop: 'var(--s2)' }}>
                      {fmt(t.spent_usd)} this month
                      {t.monthly_cap_usd != null && <> of {fmt(t.monthly_cap_usd)}, {fmt(t.remaining_usd)} left</>}
                    </div>
                    {t.monthly_cap_usd != null && (
                      <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', marginTop: 'var(--s2)', overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: barColor }} />
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end' }}>
                    <label style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
                      <div style={{ marginBottom: 'var(--s1)' }}>Budget ($/month)</div>
                      <input
                        className="input" type="number" min="0" step="5"
                        value={drafts[t.task] ?? ''}
                        onChange={(e) => setDrafts((d) => ({ ...d, [t.task]: e.target.value }))}
                        placeholder="none" style={{ width: 120 }}
                      />
                    </label>
                    <button
                      className="btn btn-secondary" disabled={savingTask === t.task}
                      onClick={() => save(t.task, { monthly_cap_usd: drafts[t.task] === '' ? 0 : parseFloat(drafts[t.task]) })}
                    >{savingTask === t.task ? 'Saving…' : 'Save'}</button>
                    <button
                      className="btn btn-link" disabled={savingTask === t.task}
                      onClick={() => save(t.task, { enabled: !t.enabled })}
                    >{t.enabled ? 'Pause' : 'Resume'}</button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {msg && <p className="body-sm" style={{ marginTop: 'var(--s3)', color: msg.startsWith('Error') ? 'var(--negative)' : 'var(--text-muted)' }}>{msg}</p>}
    </div>
  );
}

const MONTH_COLOURS = [
  'var(--text-primary)',
  'var(--accent)',
  'var(--positive)',
  'var(--warning)',
  'var(--negative)',
  'var(--text-subtle)',
];

const PROVIDER_COLOURS = {
  anthropic: '#D97706',
  dataforseo: '#2563EB',
  openai: '#10B981',
  hunter: '#8B5CF6',
  apify: '#EC4899',
  serper: '#F59E0B',
  heygen: '#06B6D4',
  fal: '#EF4444',
  replicate: '#6366F1',
  ideogram: '#14B8A6',
  adobe: '#DC2626',
  arcads: '#7C3AED',
  pangram: '#059669',
};

const PROVIDER_LABELS = {
  anthropic: 'Anthropic',
  dataforseo: 'DataForSEO',
  openai: 'OpenAI',
  hunter: 'Hunter',
  apify: 'Apify',
  serper: 'Serper',
  heygen: 'HeyGen',
  fal: 'Fal',
  replicate: 'Replicate',
  ideogram: 'Ideogram',
  adobe: 'Adobe',
  arcads: 'Arcads',
  pangram: 'Pangram',
};

function linearTrend(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i; sy += points[i]; sxx += i * i; sxy += i * points[i];
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

function DailySpendChart() {
  const [data, setData] = useState(null);
  const [view, setView] = useState('month');

  useEffect(() => {
    api.get('/settings/usage/cost-log?days=90').then(setData).catch(() => {});
  }, []);

  if (!data?.daily?.length) return null;

  const byMonth = {};
  for (const row of data.daily) {
    const d = new Date(row.day);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!byMonth[key]) byMonth[key] = {};
    byMonth[key][d.getDate()] = (byMonth[key][d.getDate()] || 0) + row.cost_usd;
  }

  const monthKeys = Object.keys(byMonth).sort();
  if (!monthKeys.length) return null;

  const now = new Date();
  const thisMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const maxDay = Math.max(...monthKeys.map(k => Math.max(...Object.keys(byMonth[k]).map(Number))));
  const chartData = [];
  for (let d = 1; d <= maxDay; d++) {
    const point = { day: d };
    for (const mk of monthKeys) {
      if (byMonth[mk][d] != null) point[mk] = Math.round(byMonth[mk][d] * 100) / 100;
    }
    chartData.push(point);
  }

  const rawValues = data.daily.map(r => r.cost_usd);
  const trend = linearTrend(rawValues);

  const monthLabel = (key) => {
    const [y, m] = key.split('-');
    return new Date(Number(y), Number(m) - 1).toLocaleString('en-GB', { month: 'short', year: '2-digit' });
  };

  const monthTotal = (mk) => {
    return Object.values(byMonth[mk]).reduce((s, v) => s + v, 0);
  };

  const allValues = chartData.flatMap(pt => monthKeys.map(mk => pt[mk]).filter(v => v != null));
  const avg = allValues.length ? allValues.reduce((s, v) => s + v, 0) / allValues.length : 0;
  const sorted = [...allValues].sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)] || 1;
  const ceiling = Math.max(Math.ceil(p90 / 5) * 5, 5);
  const outliers = allValues.filter(v => v > ceiling).length;

  const providerRows = data.daily_by_provider || [];
  const providers = [...new Set(providerRows.map(r => r.provider))].sort((a, b) => {
    const totalA = providerRows.filter(r => r.provider === a).reduce((s, r) => s + r.cost_usd, 0);
    const totalB = providerRows.filter(r => r.provider === b).reduce((s, r) => s + r.cost_usd, 0);
    return totalB - totalA;
  });

  const providerChartData = [];
  if (providers.length) {
    const byDay = {};
    for (const row of providerRows) {
      const d = new Date(row.day);
      const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (mk !== thisMonthKey) continue;
      const dayNum = d.getDate();
      if (!byDay[dayNum]) byDay[dayNum] = { day: dayNum };
      byDay[dayNum][row.provider] = Math.round((byDay[dayNum][row.provider] || 0) + row.cost_usd * 100) / 100;
    }
    const maxProvDay = Math.max(...Object.keys(byDay).map(Number), 0);
    for (let d = 1; d <= maxProvDay; d++) {
      providerChartData.push(byDay[d] || { day: d });
    }
  }

  const providerTotal = (p) => providerRows
    .filter(r => {
      const d = new Date(r.day);
      const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return mk === thisMonthKey && r.provider === p;
    })
    .reduce((s, r) => s + r.cost_usd, 0);

  const providerCeiling = (() => {
    if (!providerChartData.length) return 5;
    const totals = providerChartData.map(pt => providers.reduce((s, p) => s + (pt[p] || 0), 0));
    const sp = [...totals].sort((a, b) => a - b);
    const p = sp[Math.floor(sp.length * 0.9)] || 1;
    return Math.max(Math.ceil(p / 5) * 5, 5);
  })();

  const toggleStyle = (active) => ({
    padding: '2px 10px',
    fontSize: 'var(--fs-caption)',
    fontWeight: 600,
    border: '1px solid var(--border)',
    background: active ? 'var(--text-primary)' : 'transparent',
    color: active ? 'var(--bg-primary)' : 'var(--text-secondary)',
    cursor: 'pointer',
    borderRadius: 0,
  });

  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--s1)' }}>
        <h2 className="caption">Daily spend</h2>
        <div style={{ display: 'flex' }}>
          <button style={{ ...toggleStyle(view === 'month'), borderRadius: '4px 0 0 4px' }} onClick={() => setView('month')}>By month</button>
          <button style={{ ...toggleStyle(view === 'provider'), borderRadius: '0 4px 4px 0', borderLeft: 'none' }} onClick={() => setView('provider')}>By provider</button>
        </div>
      </div>

      {view === 'month' && (
        <>
          <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>
            Each line is a calendar month, overlaid on day of month. Dashed line is the {rawValues.length}-day average (${avg.toFixed(2)}/day).
            {trend && trend.slope > 0.01 && <span style={{ color: 'var(--warning)' }}> Trending up.</span>}
            {trend && trend.slope < -0.01 && <span style={{ color: 'var(--positive)' }}> Trending down.</span>}
            {outliers > 0 && <span> Y-axis capped at ${ceiling}; {outliers} day{outliers > 1 ? 's' : ''} above (hover for real value).</span>}
          </p>
          <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap', marginBottom: 'var(--s2)' }}>
            {monthKeys.map((mk, i) => {
              const total = monthTotal(mk);
              return (
                <span key={mk} style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: MONTH_COLOURS[i % MONTH_COLOURS.length], marginRight: 'var(--s1)', verticalAlign: 'middle' }} />
                  {monthLabel(mk)} ${total.toFixed(2)}
                </span>
              );
            })}
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={chartData} margin={{ top: 4, right: 12, left: -10, bottom: 4 }}>
              <XAxis dataKey="day" tick={{ fontSize: 'var(--fs-caption)' }} tickFormatter={d => d} />
              <YAxis tick={{ fontSize: 'var(--fs-caption)' }} tickFormatter={v => `$${v}`} domain={[0, ceiling]} allowDataOverflow />
              <Tooltip
                formatter={(v, name) => [`$${Number(v).toFixed(2)}`, monthLabel(name)]}
                labelFormatter={d => `Day ${d}`}
              />
              <ReferenceLine y={avg} stroke="var(--text-subtle)" strokeDasharray="4 4" strokeWidth={1} />
              {monthKeys.map((mk, i) => (
                <Line
                  key={mk}
                  type="monotone"
                  dataKey={mk}
                  stroke={MONTH_COLOURS[i % MONTH_COLOURS.length]}
                  strokeWidth={mk === monthKeys[monthKeys.length - 1] ? 2 : 1.5}
                  strokeOpacity={mk === monthKeys[monthKeys.length - 1] ? 1 : 0.5}
                  dot={{ r: mk === monthKeys[monthKeys.length - 1] ? 2.5 : 1.5 }}
                  connectNulls={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </>
      )}

      {view === 'provider' && (
        <>
          <p className="body-sm text-muted" style={{ marginBottom: 'var(--s3)' }}>
            Stacked daily spend by provider for {monthLabel(thisMonthKey)}. Hover a bar for the breakdown.
          </p>
          <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap', marginBottom: 'var(--s2)' }}>
            {providers.map(p => {
              const total = providerTotal(p);
              if (total < 0.01) return null;
              return (
                <span key={p} style={{ fontSize: 'var(--fs-caption)', fontWeight: 600 }}>
                  <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: PROVIDER_COLOURS[p] || 'var(--text-subtle)', marginRight: 'var(--s1)', verticalAlign: 'middle' }} />
                  {PROVIDER_LABELS[p] || p} ${total.toFixed(2)}
                </span>
              );
            })}
          </div>
          {providerChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={providerChartData} margin={{ top: 4, right: 12, left: -10, bottom: 4 }}>
                <XAxis dataKey="day" tick={{ fontSize: 'var(--fs-caption)' }} tickFormatter={d => d} />
                <YAxis tick={{ fontSize: 'var(--fs-caption)' }} tickFormatter={v => `$${v}`} domain={[0, providerCeiling]} allowDataOverflow />
                <Tooltip
                  formatter={(v, name) => [`$${Number(v).toFixed(2)}`, PROVIDER_LABELS[name] || name]}
                  labelFormatter={d => `Day ${d}`}
                />
                {providers.map(p => (
                  <Bar key={p} dataKey={p} stackId="spend" fill={PROVIDER_COLOURS[p] || 'var(--text-subtle)'} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="body-sm text-muted">No provider data for this month yet.</p>
          )}
        </>
      )}
    </div>
  );
}

// Cost log — surfaces WHICH features are spending the credits.
// Reads /settings/usage/cost-log which aggregates api_cost_events: every
// paid API call records a row (provider, feature, $) so the AM can see
// "report_narrative cost $14 this week, ai_data_analyst_chat $8" rather
// than just a single combined total. Helps spot a runaway loop or a
// feature that's quietly eating spend.
function CostLogPanel() {
  const [data, setData] = useState(null);
  const [days, setDays] = useState(30);
  const [err, setErr] = useState(null);

  useEffect(() => {
    setData(null);
    api.get(`/settings/usage/cost-log?days=${days}`).then(setData).catch((e) => setErr(e.message));
  }, [days]);

  const fmt = (n) => `$${Number(n || 0).toFixed(2)}`;
  const totalUsd = data ? data.by_feature.reduce((s, r) => s + (r.cost_usd || 0), 0) : 0;
  const dailyAvg = data && data.daily.length ? totalUsd / Math.min(days, data.daily.length) : 0;
  const burnFlag = dailyAvg > 15 ? 'red' : dailyAvg > 5 ? 'amber' : 'green';
  const flagColor = burnFlag === 'red' ? 'var(--negative)' : burnFlag === 'amber' ? 'var(--warning)' : 'var(--positive)';

  return (
    <div className="card" style={{ marginBottom: 'var(--s4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--s3)', flexWrap: 'wrap', marginBottom: 'var(--s3)' }}>
        <div>
          <h2 className="caption">Cost log · where credits are going</h2>
          <p className="body-sm text-muted">Per-call API spend grouped by feature. Captures Claude (chat, report narratives, contact tidy, briefings) and grows as more providers are instrumented.</p>
        </div>
        <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {err && <div style={{ color: 'var(--negative)', fontSize: 'var(--fs-caption)' }}>{err}</div>}
      {!data ? <p className="body-sm text-muted">Loading…</p> : (
        <>
          <div style={{ display: 'flex', gap: 'var(--s6)', flexWrap: 'wrap', marginBottom: 'var(--s4)' }}>
            <div><div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>Total · last {days} days</div><div style={{ fontSize: 'var(--fs-section)', fontWeight: 800 }}>{fmt(totalUsd)}</div></div>
            <div><div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: 1 }}>Daily average</div><div style={{ fontSize: 'var(--fs-section)', fontWeight: 800, color: flagColor }}>{fmt(dailyAvg)}<span style={{ fontSize: 'var(--fs-caption)', marginLeft: 'var(--s2)', color: flagColor }}>● {burnFlag}</span></div></div>
          </div>

          <h3 className="h3 mb-2">By feature</h3>
          {data.by_feature.length === 0 ? (
            <p className="body-sm text-muted">No cost events recorded yet in this window. Once features run (a report, a chat, a tidy sweep), they'll show up here with their spend.</p>
          ) : (
            <table className="table" style={{ marginBottom: 'var(--s4)' }}>
              <thead><tr><th>Provider</th><th>Feature</th><th style={{ textAlign: 'right' }}>Calls</th><th style={{ textAlign: 'right' }}>Spend</th></tr></thead>
              <tbody>
                {data.by_feature.map((r) => (
                  <tr key={`${r.provider}:${r.feature}`}>
                    <td style={{ color: 'var(--text-muted)' }}>{r.provider}</td>
                    <td style={{ fontWeight: 600 }}>{r.feature}</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>{Number(r.calls).toLocaleString()}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(r.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {data.recent.length > 0 && (
            <>
              <h3 className="h3 mb-2">Most recent calls</h3>
              <table className="table">
                <thead><tr><th>When</th><th>Feature</th><th>Model</th><th style={{ textAlign: 'right' }}>Tokens (in / out)</th><th style={{ textAlign: 'right' }}>Spend</th></tr></thead>
                <tbody>
                  {data.recent.slice(0, 30).map((r) => (
                    <tr key={r.id}>
                      <td style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-caption)' }}>{new Date(r.ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                      <td style={{ fontWeight: 600 }}>{r.feature}</td>
                      <td style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-caption)' }}>{r.meta?.model || r.provider}</td>
                      <td style={{ textAlign: 'right', color: 'var(--text-muted)', fontSize: 'var(--fs-caption)' }}>{Number(r.meta?.input_tokens || 0).toLocaleString()} / {Number(r.meta?.output_tokens || 0).toLocaleString()}</td>
                      <td style={{ textAlign: 'right' }}>{fmt(r.cost_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </div>
  );
}
