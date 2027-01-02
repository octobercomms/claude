import React, { useEffect, useState } from 'react';
import { useScreen } from '../hooks/useScreen';
import ScreenHeading from '../components/ScreenHeading';
import { PageActionsProvider, PageActionsSlot, PageActions } from '../components/PageActions';
import { useParams, useNavigate, useSearchParams, Link, Navigate } from 'react-router-dom';
import { reportStatusLabel, reportStatusTone } from '../utils/reportStatus';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import { roWrite } from '../utils/readOnly';
import { useAuth } from '../context/AuthContext';
import AIDraftModal from '../components/AIDraftModal';
import ReportTemplateChat from '../components/ReportTemplateChat';
import ClarityConnectorCard from '../components/ClarityConnectorCard';
import { getCountryFlag, getLabelStyle } from '../utils/connectorLabels';
import SetupReadinessPanel from '../components/SetupReadinessPanel';
import WorkedExamplesPanel from '../components/WorkedExamplesPanel';
import SetupScansPanel from '../components/SetupScansPanel';
import ClientStrategyPanel from '../components/ClientStrategyPanel';
import MeasurePanel from '../components/MeasurePanel';
import StrategistBriefingPanel from '../components/StrategistBriefingPanel';
import SuiteTabs from '../components/SuiteTabs';
import ReportPreviewModal from '../components/ReportPreviewModal';
import ClientBrandPage from './ClientBrandPage';
import useDocumentTitle from '../hooks/useDocumentTitle';

const CONNECTOR_TYPES = [
  'ga4','google_search_console','google_ads','google_merchant_center',
  'meta_ads','instagram_insights','shopify','woocommerce','stripe',
  'klaviyo','brevo','shopify_email','amazon_seller',
  'zoho_inventory','cin7','october_forms','linkedin_organic',
];

const CONNECTOR_LABELS = {
  ga4: 'Google Analytics 4', google_search_console: 'Google Search Console',
  google_ads: 'Google Ads', google_merchant_center: 'Google Merchant Center',
  meta_ads: 'Meta Ads', instagram_insights: 'Instagram Insights',
  shopify: 'Shopify', woocommerce: 'WooCommerce', stripe: 'Stripe', klaviyo: 'Klaviyo',
  brevo: 'Brevo', shopify_email: 'Shopify Email',
  amazon_seller: 'Amazon Seller',
  zoho_inventory: 'Zoho Inventory', cin7: 'Cin7',
  october_forms: 'October Forms',
  linkedin_organic: 'LinkedIn (organic posts)',
};

const CONNECTOR_GROUPS = [
  { label: 'Google', types: ['ga4','google_search_console','google_ads','google_merchant_center'], oauth: 'google' },
  { label: 'Meta', types: ['meta_ads','instagram_insights'], oauth: 'meta' },
  { label: 'LinkedIn', types: ['linkedin_organic'], oauth: 'linkedin' },
  { label: 'E-commerce', types: ['shopify','woocommerce','stripe','amazon_seller'] },
  { label: 'Email Marketing', types: ['shopify_email','klaviyo','brevo'] },
  { label: 'Inventory', types: ['zoho_inventory','cin7'] },
  { label: 'Forms', types: ['october_forms'] },
];

const OAUTH_TYPES = ['ga4','google_search_console','google_ads','google_merchant_center','meta_ads','instagram_insights','zoho_inventory','linkedin_organic'];
const SHOPIFY_TYPES = ['shopify','shopify_email'];

export default function ClientDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { readOnly, user } = useAuth();
  const [client, setClient] = useState(null);
  useDocumentTitle(client?.name || 'Client');
  const [connectors, setConnectors] = useState([]);
  const [reports, setReports] = useState([]);
  const [previewType, setPreviewType] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  // Measure first, deliberately. You arrive at a client with a question about
  // their numbers, not with a wish to read an overview of the sections that
  // hold them. Setup and Connectors are last because once they are done they
  // are not touched again.
  const [tab, setTab] = useScreen('dashboard');
  const [templateChatType, setTemplateChatType] = useState(null);  // 'weekly' | 'monthly' | null
  const [templateSummary, setTemplateSummary] = useState({ weekly: null, monthly: null });

  useEffect(() => {
    if (!id || tab !== 'reports') return;
    Promise.all(['weekly', 'monthly'].map(rt =>
      api.get(`/clients/${id}/report-template/${rt}`).then(r => [rt, r.template]).catch(() => [rt, null])
    )).then(pairs => setTemplateSummary(Object.fromEntries(pairs)));
  }, [id, tab, templateChatType]);

  useEffect(() => {
    api.get(`/reports?client_id=${id}`).then(setReports).catch(() => {});
  }, [id]);

  async function handleGenerateReport(type) {
    try {
      await api.post('/reports/trigger', { client_id: id, report_type: type });
      toast(`${type === 'weekly' ? 'Weekly' : 'Monthly'} report generation started.`, 'success');
      setTimeout(() => { api.get(`/reports?client_id=${id}`).then(setReports).catch(() => {}); }, 4000);
    } catch (err) { toast(err.message, 'error'); }
  }
  async function handleDeleteReport(reportId) {
    if (!window.confirm('Delete this report? This cannot be undone.')) return;
    try {
      await api.delete(`/reports/${reportId}`);
      setReports(prev => prev.filter(r => r.id !== reportId));
    } catch (err) { toast(err.message, 'error'); }
  }
  const [credModal, setCredModal] = useState(null);
  const [credValues, setCredValues] = useState({});
  const [addAnotherModal, setAddAnotherModal] = useState(null);
  const [shopifyModal, setShopifyModal] = useState(null);
  const [connectGoogleModal, setConnectGoogleModal] = useState(null); // { types: [...] }

  useEffect(() => {
    Promise.all([
      api.get(`/clients/${id}`),
      api.get(`/connectors/client/${id}`),
    ]).then(([c, conn]) => {
      setClient(c);
      setConnectors(conn);
    }).finally(() => setLoading(false));
  }, [id]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.put(`/clients/${id}`, client);
      setClient(updated);
      toast('Saved');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  // Replaces the old "Parse with Claude" connector-suggestion flow.
  // Reads the client's domain, asks Claude (with web search) to draft an
  // "About this client" paragraph, then shows it in a modal for review.
  const [briefingDraft, setBriefingDraft] = useState(null);
  const [focusDraft, setFocusDraft] = useState(null);
  const [loadingBriefing, setLoadingBriefing] = useState(false);
  const [loadingFocus, setLoadingFocus] = useState(false);
  const [ksBusy, setKsBusy] = useState(false);
  const [ksResult, setKsResult] = useState(null);

  async function runKickstart() {
    setKsBusy(true); setKsResult(null);
    try {
      const r = await api.post(`/clients/${id}/kickstart`);
      setKsResult(r);
      // Pull the freshly-filled fields back into the page.
      try { setClient(await api.get(`/clients/${id}`)); } catch { /* keep going */ }
      const n = (r.filled || []).length;
      toast(n ? `Filled ${n} section${n === 1 ? '' : 's'} — review and edit.` : 'Nothing to fill — sections already set.', n ? 'success' : 'warning');
    } catch (err) { toast(err.message, 'error'); }
    finally { setKsBusy(false); }
  }

  async function handleCompleteBriefing() {
    if (!client?.domain) { toast('Set the client domain first — Claude needs something to research.', 'error'); return; }
    setLoadingBriefing(true);
    try {
      const { briefing } = await api.post(`/clients/${id}/complete-briefing`);
      setBriefingDraft(briefing || '');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoadingBriefing(false);
    }
  }
  async function handleAcceptBriefing(text) {
    try {
      const updated = await api.put(`/clients/${id}`, { ...client, briefing_field: text });
      setClient(updated);
      toast('About this client saved.', 'success');
      setBriefingDraft(null);
    } catch (err) { toast(err.message, 'error'); }
  }

  async function handleSuggestFocus() {
    setLoadingFocus(true);
    try {
      const { focus } = await api.post(`/clients/${id}/suggest-monthly-focus`);
      setFocusDraft(focus || '');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoadingFocus(false);
    }
  }
  async function handleAcceptFocus(text) {
    try {
      const updated = await api.put(`/clients/${id}`, { ...client, monthly_focus: text });
      setClient(updated);
      toast('Monthly focus saved.', 'success');
      setFocusDraft(null);
    } catch (err) { toast(err.message, 'error'); }
  }

  async function handleCheckConnector(connectorId) {
    try {
      const result = await api.post(`/connectors/${connectorId}/check`);
      setConnectors(prev => prev.map(c => c.id === connectorId ? { ...c, ...result } : c));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handleSaveCredentials(connectorId) {
    try {
      const result = await api.put(`/connectors/${connectorId}/credentials`, { credentials: credValues });
      setConnectors(prev => prev.map(c => c.id === connectorId ? { ...c, ...result } : c));
      setCredModal(null);
      setCredValues({});
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function addConnector(type, label = null) {
    try {
      const conn = await api.post(`/connectors/client/${id}`, { connector_type: type, store_label: label });
      setConnectors(prev => [...prev, conn]);
      if (OAUTH_TYPES.includes(type)) {
        if (conn.status !== 'active') openOAuth(type, id);
      } else if (SHOPIFY_TYPES.includes(type)) {
        setShopifyModal({ connectorId: conn.id });
      } else {
        setCredModal(conn);
        setCredValues({});
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // Create a Google connector on the durable auth path (service account, or
  // an MCC link for Ads). Returns the new connector plus its diagnose result
  // so the modal can surface the service-account email / live test.
  async function connectGoogleDurable(type, authMode) {
    const conn = await api.post(`/connectors/client/${id}`, { connector_type: type, auth_mode: authMode });
    setConnectors(prev => [...prev, conn]);
    let diagnose = null;
    try { diagnose = await api.get(`/connectors/${conn.id}/diagnose`); } catch {}
    return { conn, diagnose };
  }

  async function deleteConnector(connectorId) {
    if (!window.confirm('Remove this connector?')) return;
    await api.delete(`/connectors/${connectorId}`);
    setConnectors(prev => prev.filter(c => c.id !== connectorId));
  }

  async function revokeConnector(connectorId) {
    if (!window.confirm('Revoke this WordPress site? It rotates the site\'s secret and immediately cuts off managed AI generation and event pushes. The site keeps the plugin but can no longer use October\'s key. It would need to re-pair to reconnect.')) return;
    try {
      const updated = await api.post(`/connectors/${connectorId}/revoke`);
      setConnectors(prev => prev.map(c => c.id === connectorId ? { ...c, ...updated } : c));
    } catch (err) {
      toast(err.message || 'Revoke failed', 'error');
    }
  }

  async function resetConnector(connectorId) {
    if (!window.confirm('Reset credentials? This will disconnect the connector so you can reconnect fresh.')) return;
    try {
      const updated = await api.post(`/connectors/${connectorId}/reset`);
      setConnectors(prev => prev.map(c => c.id === connectorId ? { ...c, ...updated } : c));
      toast('Connector reset — reconnect to restore access.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function handleConfigSave(connectorId, updatedConnector) {
    setConnectors(prev => prev.map(c => c.id === connectorId ? { ...c, ...updatedConnector } : c));
  }

  function handleAddAnother(type) {
    setAddAnotherModal(type);
  }

  function openOAuth(type, clientId) {
    let provider;
    if (type.startsWith('google') || type === 'ga4') provider = 'google';
    else if (type === 'zoho_inventory') provider = 'zoho';
    else if (type === 'amazon_seller') provider = 'amazon';
    else if (type === 'linkedin_organic') provider = 'linkedin';
    else provider = 'meta';
    // Open the popup synchronously so the browser still treats it as
    // a user gesture (post-await opens get blocked). Then fetch the
    // signed OAuth URL via the authed API and navigate the popup to
    // it. We used to window.open the legacy /<provider>/start endpoint
    // directly, but that's a top-level navigation with no
    // Authorization header so the auth middleware 401s.
    const win = window.open('about:blank', 'oauth', 'width=600,height=700');
    if (!win) {
      toast('Popup blocked — allow popups for this site and try again.', 'error');
      return;
    }
    // The OAuth helper routes live at /auth/oauth/* (NOT /api/auth/*)
    // because the legacy provider redirect URIs are registered against
    // that path. Bypass the api.get() helper so we hit the right mount;
    // the session cookie (path=/) authenticates the request.
    fetch(`/auth/oauth/start-url?provider=${provider}&client_id=${clientId}`, {
      credentials: 'include',
    })
      .then(async r => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
        return r.json();
      })
      .then(r => { win.location.href = r.url; })
      .catch(err => { win.close(); toast(err.message, 'error'); });
    window.addEventListener('message', function handler(e) {
      if (e.data.type === 'oauth_success') {
        api.get(`/connectors/client/${id}`).then(setConnectors);
        window.removeEventListener('message', handler);
        win.close();
      }
      if (e.data.type === 'oauth_error') {
        toast(`OAuth error: ${e.data.error}`, 'error');
        window.removeEventListener('message', handler);
      }
    });
  }

  async function openShopifyOAuth(connectorId, shop, shopifyClientId, shopifyClientSecret) {
    if (shopifyClientId && shopifyClientSecret) {
      try {
        await api.put(`/connectors/${connectorId}/shopify-app`, {
          shopify_client_id: shopifyClientId,
          shopify_client_secret: shopifyClientSecret,
        });
      } catch (err) {
        toast(`Could not save app credentials: ${err.message}`, 'error');
        return;
      }
    }
    const shopDomain = shop.includes('.') ? shop : `${shop}.myshopify.com`;
    const url = `/auth/shopify/start?client_id=${id}&connector_id=${connectorId}&shop=${encodeURIComponent(shopDomain)}`;
    const win = window.open(url, 'shopify_oauth', 'width=600,height=700');
    window.addEventListener('message', function handler(e) {
      if (e.data.type === 'oauth_success') {
        api.get(`/connectors/client/${id}`).then(setConnectors);
        window.removeEventListener('message', handler);
        win?.close();
        toast('Shopify connected');
      }
      if (e.data.type === 'oauth_error') {
        toast(`Shopify error: ${e.data.error}`, 'error');
        window.removeEventListener('message', handler);
      }
    });
  }

  // The Dashboard is the agency's workspace — setup, connector configuration,
  // report templates and the strategy behind the work. A client login was kept
  // off it by hiding the nav item, which hides nothing: the route still
  // answered a typed URL. Now that opening a client lands here, that gap is
  // worth closing properly rather than relying on nobody guessing the address.
  // Writes were already blocked by roWrite; this stops the reading too.
  if (readOnly) {
    return <Navigate to={user?.client_id ? `/clients/${user.client_id}/data` : '/clients'} replace />;
  }

  if (loading) return <div style={{ color: 'var(--text-subtle)', padding: 'var(--s8)' }}>Loading…</div>;
  if (!client) return <div style={{ color: 'var(--negative)', padding: 'var(--s8)' }}>Client not found</div>;

  // Pick the suite scope from the active tab so each tab takes its
  // own section accent. Reports gets the Reports blue; everything else
  // (Brief / Brand / Connectors) is the Setup teal. Forms used to have a
  // branch here too, from when this page rendered Convert's Forms screen as
  // well; the screen now lives in one place.
  const scopeClass = tab === 'reports' ? 'suite-reports'
    : tab === 'measure' ? 'suite-sales'
    : 'suite-setup';
  const pageTitle = 'Dashboard';

  return (
    <PageActionsProvider>
    <div className={scopeClass}>
      <div className="kicker"><span className="pip" />{client.name && <span className="kicker-name">{client.name}</span>}</div>
      {/* This page draws its own hero rather than using PageShell, so it wires
          the two halves of the actions slot by hand. Anything a panel below
          wants on the title line — Strategist's Generate briefing, Setup's
          Brand kit link — portals into it. */}
      <header className="hero" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 'var(--s3)' }}>
        <div>
          <h1 className="display mt-2">{pageTitle}</h1>
          <ScreenHeading title={pageTitle} />
        </div>
        <div className="row" style={{ gap: 'var(--s2)', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* The client is the page, so the timer needs no picker here. */}
          {/* The quick timer used to sit here, on the Dashboard hero. It reached
              6 of 79 client screens; the top bar control reaches all of them,
              including "move the clock to this client", so this was a third
              control for one value. Deleted with TimerBar in the same change. */}
          <PageActionsSlot className="hero-actions" />
        </div>
      </header>

      {/* No Brand kit button here. It used to be the only door to the kit, so
          tests/routeDoors.test.mjs required it — but the kit now renders
          further down this same page, and a button that scrolls you to
          something already on screen reads as a second, different thing. The
          door the test wants is the panel below. */}

      {/* The strip is gone. Measure, Reports, Strategist and SOSTAC are rows
          in the section panel, reachable from each other and from anywhere
          else in the client without coming back here first. The URL keys did
          not change: the Monday email links straight to ?tab=strategy and
          every briefing already sent carries that link. */}

      {tab === 'measure' && <MeasurePanel clientId={id} />}

      {/* Strategy carries the plan and the briefing on it together. The
          Strategist used to sit in Data, two sections away from the SOSTAC,
          personas and SWOT it is reasoning about. */}
      {/* The checklist is its own tab now. Collapsing it on the Strategy page
          made that page shorter without making it clearer: it is a different
          job on a different rhythm, template setup you revisit quarterly
          against a briefing you read weekly, and hiding it was treating the
          symptom. */}
      {tab === 'plan' && <ClientStrategyPanel clientId={id} />}
      {tab === 'strategy' && !readOnly && <StrategistBriefingPanel clientId={id} />}

      {/* Setup. The SuiteOverview that used to sit here described where
          setup lived rather than being it, and its "Brand kit" node pointed at
          ?tab=brand, a tab with no render block at all — a dead link in a
          diagram whose whole job was wayfinding. Brand kit is its own route,
          /clients/:id/brand, and had no working link anywhere in the app.
          The readiness checklist stays: it is the only thing on this screen
          that told you anything you did not already know. */}


      {tab === 'details' && (
        <div className="card" style={{ marginBottom: 'var(--s4)', borderColor: 'var(--accent)' }}>
          <div className="row between center" style={{ gap: 'var(--s3)', flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0 }}>
              <div className="caption">Quick Start</div>
              <h3 className="h3 mt-1">Fill this client from data we already have</h3>
              <p className="body-sm text-muted mt-1" style={{ maxWidth: 620 }}>
                One click drafts the empty setup — About this client, the monthly focus, and competitors — from the domain and brief, and proposes starter keywords. Nothing you've already filled is touched; everything is a draft to edit.
              </p>
            </div>
            <button className="btn btn-primary" {...roWrite(readOnly, { onClick: runKickstart, disabled: ksBusy })}>
              {ksBusy ? 'Working… (~20s)' : '⚡ Quick Start'}
            </button>
          </div>

          {ksResult && (
            <div className="mt-4" style={{ borderTop: '1px solid var(--card-border)', paddingTop: 'var(--s3)' }}>
              {!!(ksResult.filled || []).length && (
                <div className="mb-2">
                  <div className="caption mb-2">Filled</div>
                  <div className="row wrap" style={{ gap: 'var(--s2)' }}>
                    {ksResult.filled.map((f, i) => (
                      <span key={i} className="chip" style={{ background: 'var(--positive-soft)', color: 'var(--positive)', fontWeight: 700 }}>✓ {f.section}{f.detail ? ` · ${f.detail}` : ''}</span>
                    ))}
                  </div>
                </div>
              )}
              {!!(ksResult.suggestions?.keywords || []).length && (
                <div className="mt-3">
                  <div className="caption mb-2">Starter keywords proposed — add the ones you want on the Owned → Keywords tab</div>
                  <div className="row wrap" style={{ gap: 'var(--s2)' }}>
                    {ksResult.suggestions.keywords.map((k, i) => <span key={i} className="chip chip-neutral">{k}</span>)}
                  </div>
                </div>
              )}
              {!!(ksResult.skipped || []).filter(s => s.reason !== 'already filled' && s.reason !== 'already set').length && (
                <div className="body-xs text-subtle mt-3">
                  Skipped: {ksResult.skipped.filter(s => s.reason !== 'already filled' && s.reason !== 'already set').map(s => `${s.section} (${s.reason})`).join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'details' && (
        <form onSubmit={handleSave} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s5)' }}>
          <div className="grid grid-3">
            <Field label="Client Name">
              <input className="input" value={client.name} onChange={e => setClient(p => ({ ...p, name: e.target.value }))} />
            </Field>
            <Field label="Slug">
              <input className="input" value={client.slug} onChange={e => setClient(p => ({ ...p, slug: e.target.value }))} />
            </Field>
            <Field label="Domain (for SEO data)">
              <input className="input" value={client.domain || ''} onChange={e => setClient(p => ({ ...p, domain: e.target.value }))} placeholder="example.com" />
            </Field>
            {/* Currency is a property of the client, not of whichever connector
                answered: six stores can report in one currency and the account
                lead knows which. Left blank it follows the stores, and shows
                unlabelled if they say nothing — never a guessed pound sign,
                which is the bug this whole thread started with. */}
            <Field label="Reporting currency">
              <select className="input" value={client.reporting_currency || ''}
                onChange={e => setClient(p => ({ ...p, reporting_currency: e.target.value || null }))}>
                <option value="">Follow the connected stores</option>
                {['GBP', 'USD', 'EUR', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'JPY'].map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Status">
            <button type="button" onClick={() => setClient(p => ({ ...p, active: !p.active }))}
              className={`card ${client.active ? 'success' : ''}`}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', width: '100%', textAlign: 'left', cursor: 'pointer', padding: 'var(--s3) var(--s4)' }}>
              <span style={{ width: 10, height: 10, borderRadius: 'var(--r-pill)', background: client.active ? 'var(--positive)' : 'var(--text-subtle)' }} />
              <span style={{ fontWeight: 600, fontSize: 'var(--fs-body)', color: client.active ? 'var(--positive)' : 'var(--text)' }}>
                {client.active ? '✓ Client is active' : 'Client is inactive'}
              </span>
              <span style={{ marginLeft: 'auto', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>
                {client.active ? 'Click to deactivate' : 'Click to activate'}
              </span>
            </button>
          </Field>
          <Field label="About this client">
            <p className="body-xs text-muted">One paragraph describing what the business sells, to whom, where they operate. Used by Claude to give the AI Data Analyst context and to set the tone of report copy. Set once — update only if the business changes.</p>
            <textarea
              className="input" style={{ minHeight: 110, resize: 'vertical' }}
              value={client.briefing_field || ''}
              onChange={e => setClient(p => ({ ...p, briefing_field: e.target.value }))}
              placeholder="e.g. Premium kitchenware brand selling enamel cookware in the UK, US and EU; D2C via Shopify and trade via separate B2B Shopify stores; also sells on Amazon UK/US/EU."
            />
          </Field>
          <div className="row wrap" style={{ gap: 'var(--s2)', alignItems: 'center' }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button>
            <button type="button" {...roWrite(readOnly, { onClick: handleCompleteBriefing, disabled: loadingBriefing || !client.domain })} className="btn btn-secondary">
              {loadingBriefing ? 'Researching…' : '✦ Complete with Claude'}
            </button>
            {!client.domain && <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Set the domain first to use Claude</span>}
          </div>
        </form>
      )}

      {/* Brand lives inside Setup, below the brief. */}
      {tab === 'details' && (
        <div style={{ marginTop: 'var(--s5)' }}>
          <ClientBrandPage />
        </div>
      )}

      {tab === 'details' && (
        <div style={{ marginTop: 'var(--s8)' }}>
          <SetupReadinessPanel clientId={id} />
          {/* Below readiness on purpose: the examples are drawn from the
              briefing and brand assets the checklist above is asking for, so
              running this first gives you four thin examples. */}
          <WorkedExamplesPanel clientId={id} />
          {/* The nine research scans, after the examples for the same reason
              the examples come after readiness: they read the brief and the
              domain the checklist above is asking for. Nothing is ticked and
              nothing runs on its own, because each one spends. */}
          <SetupScansPanel clientId={id} />
        </div>
      )}

      {tab === 'connectors' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
          {CONNECTOR_GROUPS.map(group => {
            const groupConnectors = connectors.filter(c => group.types.includes(c.connector_type));
            const unconnected = group.types.filter(t => !connectors.find(c => c.connector_type === t));
            return (
              <div key={group.label} className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--s4)' }}>
                  <h3 style={{ margin: 0, fontSize: 'var(--fs-body)', fontWeight: 700 }}>{group.label}</h3>
                  {group.oauth && unconnected.length > 0 && (
                    <button onClick={() => {
                      if (group.oauth === 'google') setConnectGoogleModal({ types: unconnected });
                      else addConnector(unconnected[0]);
                    }} className="btn btn-secondary btn-sm">
                      + Connect {group.label}
                    </button>
                  )}
                </div>
                {groupConnectors.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', marginBottom: unconnected.length ? 12 : 0 }}>
                    {groupConnectors.map(conn => (
                      <ConnectorRow
                        key={conn.id}
                        connector={conn}
                        clientId={id}
                        onCheck={handleCheckConnector}
                        onOpenOAuth={openOAuth}
                        onOpenShopifyOAuth={(connectorId) => setShopifyModal({ connectorId })}
                        onEditCredentials={(c) => { setCredModal(c); setCredValues({}); }}
                        onDelete={deleteConnector}
                        onReset={resetConnector}
                        onRevoke={revokeConnector}
                        onConfigSave={handleConfigSave}
                        onAddAnother={handleAddAnother}
                        onConnectorUpdated={(connectorId, patch) =>
                          setConnectors(prev => prev.map(c => c.id === connectorId ? { ...c, ...patch } : c))
                        }
                      />
                    ))}
                  </div>
                )}
                {unconnected.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
                    {unconnected.map(type => (
                      <div key={type} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 'var(--s2) var(--s3)', background: 'var(--surface-raised)', borderRadius: 'var(--r-sm)', border: '1px dashed #ddd' }}>
                        <span style={{ fontSize: 'var(--fs-body)', color: 'var(--text-subtle)' }}>{CONNECTOR_LABELS[type]}</span>
                        {!group.oauth && (
                          <button onClick={() => addConnector(type)} className="btn btn-secondary btn-sm">+ Add</button>
                        )}
                        {group.oauth === 'google' && (
                          <button onClick={() => setConnectGoogleModal({ types: [type] })} className="btn btn-secondary btn-sm">Connect</button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <ClarityConnectorCard clientId={id} />
        </div>
      )}


      {tab === 'reports' && (
        <>
        <form onSubmit={handleSave}>
          {/* Stacked and full width, not side by side. Two narrow columns
              squeezed the schedule fields while running the monthly template
              list to twenty numbered lines in a 300px column, with the page
              empty either side. Each card now divides its own width: settings
              left at a form's natural measure, the template list right, where
              its length is the point. See .report-setup in index.css.

              The equal-height trick the two columns needed goes with them, so
              the cards no longer need to be flex columns with marginTop:auto
              action rows. */}
          <div style={{ marginTop: 'var(--s6)', display: 'grid', gap: 'var(--s6)' }}>

            {/* ── Weekly setup ── */}
            <div className="card report-card report-card--weekly">
              {/* Actions on the title line, not in a row across the foot.
                  Daniel: *"moving the button at the top reduces the vertical
                  height needed"*. The footer row cost its own height plus the
                  --s5 above it on both cards, for controls that act on the
                  card as a whole and read perfectly well beside its name. */}
              <div className="report-card-head">
                <h2 className="h2" style={{ margin: 0 }}>Weekly</h2>
                {/* On Preview's line, and over the Template column, because
                    the head and the row below it share one set of tracks. */}
                <button type="button" onClick={() => setTemplateChatType('weekly')} className="btn btn-secondary btn-sm report-template-edit">✦ {templateSummary.weekly ? 'Edit with Claude' : 'Design with Claude'}</button>
                <div className="report-card-actions">
                  <button type="button" onClick={() => setPreviewType('weekly')} className="btn btn-secondary btn-sm">Preview</button>
                  <button type="button" {...roWrite(readOnly, { onClick: () => handleGenerateReport('weekly') })} className="btn btn-secondary btn-sm">Generate now</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                </div>
              </div>

              {/* Schedule · Template · Recipients, across the card. */}
              <div className="report-setup report-setup--weekly">
              <div>
              <div className="caption" style={{ marginBottom: 'var(--s3)' }}>Schedule</div>
                <Field label="Day">
                  <select className="input"
                    value={client.report_schedule?.weekly_day || 'monday'}
                    onChange={e => setClient(p => ({ ...p, report_schedule: { ...p.report_schedule, weekly_day: e.target.value } }))}>
                    {['monday','tuesday','wednesday','thursday','friday'].map(d => (
                      <option key={d} value={d}>{d.charAt(0).toUpperCase() + d.slice(1)}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Time">
                  <input type="time" className="input"
                    value={client.report_schedule?.weekly_time || '10:00'}
                    onChange={e => setClient(p => ({ ...p, report_schedule: { ...p.report_schedule, weekly_time: e.target.value } }))} />
                </Field>
              </div>

              <div>
              <div className="caption" style={{ marginBottom: 'var(--s3)' }}>Template</div>
              {(templateSummary.weekly?.sections || []).length ? (
                <ol className={`report-template-list${(templateSummary.weekly.sections.length > 8 ? ' report-template-list--long' : '')}`} style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', paddingLeft: 'var(--s5)' }}>
                  {templateSummary.weekly.sections.map(s => (
                    <li key={s.id} style={{ marginBottom: 'var(--s1)' }}><strong>{s.title}</strong> <span style={{ color: 'var(--text-subtle)', fontFamily: 'monospace', fontSize: 'var(--fs-caption)' }}>{s.type}</span></li>
                  ))}
                </ol>
              ) : <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontStyle: 'italic' }}>Not set up yet — using the auto-generated default.</div>}
              </div>

              <div>
              <Field label="Recipients (one per line)">
                <textarea className="input" style={{ minHeight: 150, fontFamily: 'monospace', fontSize: 'var(--fs-caption)' }}
                  value={(client.report_recipients?.weekly || []).join('\n')}
                  onChange={e => setClient(p => ({ ...p, report_recipients: { ...p.report_recipients, weekly: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) } }))} />
              </Field>
              </div>
              </div>

            </div>

            {/* ── Monthly setup ── */}
            <div className="card report-card report-card--monthly">
              <div className="report-card-head">
                <h2 className="h2" style={{ margin: 0 }}>Monthly</h2>
                {/* On Preview's line, and over the Template column, because
                    the head and the row below it share one set of tracks. */}
                <button type="button" onClick={() => setTemplateChatType('monthly')} className="btn btn-secondary btn-sm report-template-edit">✦ {templateSummary.monthly ? 'Edit with Claude' : 'Design with Claude'}</button>
                <div className="report-card-actions">
                  {/* "Save changes", not "Save monthly": both cards edit one
                      client record and the PUT sends all of it, so either
                      button saves whatever is unsaved on this screen. Naming
                      it per-section would be a lie. */}
                  <button type="button" onClick={() => setPreviewType('monthly')} className="btn btn-secondary btn-sm">Preview</button>
                  <button type="button" {...roWrite(readOnly, { onClick: () => handleGenerateReport('monthly') })} className="btn btn-secondary btn-sm">Generate now</button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                </div>
              </div>

              {/* Schedule · Template · Recipients, across the card. */}
              <div className="report-setup report-setup--monthly">
              <div>
              <div className="caption" style={{ marginBottom: 'var(--s3)' }}>Schedule</div>
              <Field label="Day of month">
                <input type="number" min="1" max="28" className="input" style={{ maxWidth: 140 }}
                  value={client.report_schedule?.monthly_day || 1}
                  onChange={e => setClient(p => ({ ...p, report_schedule: { ...p.report_schedule, monthly_day: parseInt(e.target.value) } }))} />
              </Field>
              </div>

              <div>
              <div className="caption" style={{ marginBottom: 'var(--s3)' }}>Template</div>
              {(templateSummary.monthly?.sections || []).length ? (
                <ol className={`report-template-list${(templateSummary.monthly.sections.length > 8 ? ' report-template-list--long' : '')}`} style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', paddingLeft: 'var(--s5)' }}>
                  {templateSummary.monthly.sections.map(s => (
                    <li key={s.id} style={{ marginBottom: 'var(--s1)' }}><strong>{s.title}</strong> <span style={{ color: 'var(--text-subtle)', fontFamily: 'monospace', fontSize: 'var(--fs-caption)' }}>{s.type}</span></li>
                  ))}
                </ol>
              ) : <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontStyle: 'italic' }}>Not set up yet — using the auto-generated default.</div>}
              </div>

              <div>
              <Field label="Recipients (one per line)">
                <textarea className="input" style={{ minHeight: 150, fontFamily: 'monospace', fontSize: 'var(--fs-caption)' }}
                  value={(client.report_recipients?.monthly || []).join('\n')}
                  onChange={e => setClient(p => ({ ...p, report_recipients: { ...p.report_recipients, monthly: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) } }))} />
              </Field>
              </div>
              </div>

              {/* Across the three columns, because it governs both schedules
                  rather than belonging to either. */}
              {/* Full width under the three columns rather than squeezed into
                  the schedule one. It is a paragraph you write, not a setting
                  you pick, and the only field on this screen with no weekly
                  counterpart. */}
              <div style={{ marginTop: 'var(--s5)' }}>
                {/* The button on the heading's line rather than below the box:
                    it drafts what goes IN the box, so it belongs with the
                    field's name, and under the textarea it read as the next
                    thing after the focus rather than a way to write one. */}
                <div className="report-focus-head">
                  <div className="caption" style={{ margin: 0 }}>This month's focus</div>
                  <button type="button" {...roWrite(readOnly, { onClick: handleSuggestFocus, disabled: loadingFocus })} className="btn btn-secondary btn-sm">
                    {loadingFocus ? 'Drafting…' : '✦ Suggest with Claude'}
                  </button>
                </div>
                <p className="body-xs text-muted" style={{ marginBottom: 'var(--s2)' }}>Sets the priority for the next report — drives Claude's executive summary and recommendations.</p>
                <textarea className="input" style={{ minHeight: 70, resize: 'vertical', width: '100%' }}
                  value={client.monthly_focus || ''}
                  onChange={e => setClient(p => ({ ...p, monthly_focus: e.target.value }))}
                  placeholder="e.g. Investigate the US Shopify refund spike; quantify the impact of the new B2B trade pricing on EU revenue." />
              </div>

            </div>

          </div>

          {/* Out of the Monthly card and under both, because it governs both.
              Inside that card it sat directly above "This month's focus",
              which really is monthly only, so a setting covering the weekly
              report as well read as a monthly one.

              It carries its own Save for the same reason the other two say
              "Save changes": every button on this screen submits one client
              record and the PUT sends all of it. Moving the checkbox away
              from the cards left it with no button beside it, which is how a
              setting gets ticked and lost. */}
          <div className="card" style={{ marginTop: 'var(--s5)', display: 'flex', gap: 'var(--s4)', alignItems: 'flex-start' }}>
            <label style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start', cursor: 'pointer', flex: 1 }}>
              <input
                type="checkbox"
                checked={!!client.review_before_send}
                onChange={e => setClient(p => ({ ...p, review_before_send: e.target.checked }))}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>Hold reports for review before sending</strong>
                <div className="body-sm text-muted" style={{ marginTop: 'var(--s1)' }}>
                  Applies to <strong>both the weekly and the monthly report</strong>. A generated
                  report waits instead of going out. You get an email, read it, add anything it is
                  missing, and send it yourself. Nothing reaches{' '}
                  {client.name || 'the client'} until you do.
                </div>
              </span>
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving} style={{ flex: 'none' }}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>

        </form>

        <div className="card" style={{ marginTop: 'var(--s6)' }}>
          <h2 className="h2" style={{ marginBottom: 'var(--s4)' }}>Recent reports</h2>
          {reports.length === 0 ? (
            <p style={{ fontSize: 'var(--fs-body)', color: 'var(--text-subtle)', margin: 'var(--s3) 0 0' }}>No reports generated yet — use Generate now in either box above, or wait for the schedule.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-body)', marginTop: 'var(--s3)' }}>
              <thead>
                <tr>
                  {['Type', 'Period start', 'Status', 'Generated', ''].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: 'var(--s1) var(--s3) var(--s2) 0', fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {reports.map(r => (
                  <React.Fragment key={r.id}>
                    <tr>
                      <td style={{ padding: 'var(--s2) var(--s3) var(--s2) 0', borderTop: '1px solid #f5f5f5', textTransform: 'capitalize' }}>{r.report_type}</td>
                      <td style={{ padding: 'var(--s2) var(--s3) var(--s2) 0', borderTop: '1px solid #f5f5f5' }}>{r.period_start ? new Date(r.period_start).toLocaleDateString('en-GB') : '—'}</td>
                      <td style={{ padding: 'var(--s2) var(--s3) var(--s2) 0', borderTop: '1px solid #f5f5f5' }}>
                        {/* reportStatusLabel, not the raw column. This printed
                            'generated' in the same green as 'sent', so a
                            report waiting to be read looked delivered. */}
                        <span className={`chip chip-${reportStatusTone(r.status)}`}>{reportStatusLabel(r.status)}</span>
                      </td>
                      <td style={{ padding: 'var(--s2) var(--s3) var(--s2) 0', borderTop: '1px solid #f5f5f5', color: 'var(--text-subtle)' }}>{r.generated_at ? new Date(r.generated_at).toLocaleDateString('en-GB') : '—'}</td>
                      <td style={{ padding: 'var(--s2) 0', borderTop: '1px solid #f5f5f5', textAlign: 'right' }}>
                        <div className="row center" style={{ gap: 'var(--s2)', justifyContent: 'flex-end' }}>
                          {['generated', 'sent', 'skipped_no_recipients'].includes(r.status) && (
                            <Link to={`/clients/${id}/reports/${r.id}`} className="btn btn-secondary btn-sm">
                              {r.status === 'generated' ? 'Review and send' : 'Open'}
                            </Link>
                          )}
                          <button type="button" onClick={() => handleDeleteReport(r.id)} className="btn btn-danger btn-sm">Delete</button>
                        </div>
                      </td>
                    </tr>
                    {r.status === 'failed' && r.error_log && (
                      <tr>
                        <td colSpan={5} style={{ padding: '0 var(--s3) var(--s2) 0', color: 'var(--negative)', fontSize: 'var(--fs-caption)', fontFamily: 'monospace', lineHeight: 1.5 }}>
                          ⚠ {r.error_log}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>

        </>
      )}

      {briefingDraft !== null && (
        <AIDraftModal
          title="About this client — Claude's draft"
          hint="Claude has researched the client's domain and drafted this paragraph. Edit it before saving."
          draft={briefingDraft}
          onAccept={handleAcceptBriefing}
          onClose={() => setBriefingDraft(null)}
        />
      )}
      {focusDraft !== null && (
        <AIDraftModal
          title="This month's focus — Claude's suggestion"
          hint="Drafted from the previous focus, the AI Data Analyst's open investigations, and the latest connector status. Edit to suit, then accept."
          draft={focusDraft}
          onAccept={handleAcceptFocus}
          onClose={() => setFocusDraft(null)}
        />
      )}

      {templateChatType && (
        <ReportTemplateChat
          clientId={id}
          clientName={client?.name || ''}
          reportType={templateChatType}
          onClose={() => setTemplateChatType(null)}
          onSaved={() => setTemplateChatType(null)}
        />
      )}

      {previewType && (
        <ReportPreviewModal
          clientId={id}
          clientName={client?.name || ''}
          reportType={previewType}
          onSwitchType={t => setPreviewType(t)}
          onClose={() => setPreviewType(null)}
        />
      )}

      {credModal && (
        <CredentialModal
          connector={credModal}
          values={credValues}
          onChange={setCredValues}
          onSave={() => handleSaveCredentials(credModal.id)}
          onClose={() => { setCredModal(null); setCredValues({}); }}
        />
      )}

      {addAnotherModal && (
        <AddAnotherModal
          type={addAnotherModal}
          typeName={CONNECTOR_LABELS[addAnotherModal] || addAnotherModal}
          onConfirm={(label) => { addConnector(addAnotherModal, label); setAddAnotherModal(null); }}
          onClose={() => setAddAnotherModal(null)}
        />
      )}

      {shopifyModal && (
        <ShopifyModal
          onConfirm={({ shop, clientId, clientSecret }) => {
            openShopifyOAuth(shopifyModal.connectorId, shop, clientId, clientSecret);
            setShopifyModal(null);
          }}
          onClose={() => setShopifyModal(null)}
        />
      )}

      {connectGoogleModal && (
        <ConnectGoogleModal
          types={connectGoogleModal.types}
          onOAuth={(type) => { addConnector(type); setConnectGoogleModal(null); }}
          onDurable={connectGoogleDurable}
          onClose={() => setConnectGoogleModal(null)}
        />
      )}

    </div>
    </PageActionsProvider>
  );
}

const ACCOUNT_LABEL = {
  ga4: 'Property', google_search_console: 'Site', google_ads: 'Customer ID',
  google_merchant_center: 'Merchant ID', meta_ads: 'Ad Account', instagram_insights: 'Instagram',
  zoho_inventory: 'Organisation',
  linkedin_organic: 'LinkedIn account',
};

const MANUAL_ENTRY_TYPES = ['google_ads', 'google_merchant_center', 'zoho_inventory'];
const MANUAL_PLACEHOLDER = {
  google_ads: 'e.g. 123-456-7890',
  google_merchant_center: 'e.g. 12345678',
  zoho_inventory: 'Organisation ID — find it in your Zoho Inventory URL',
};

// 2-letter country codes must match as standalone words — substring matching
// produced false positives like "NO" inside "ANOTHER" → Norway flag.
// Longer keywords (e.g. NORWAY, AUSTRALIA) keep substring matching since they
// can't collide with other words.
// getCountryFlag / getLabelStyle now live in utils/connectorLabels (shared with
// the multi-site Clarity card) — imported at the top of this file.

// Per-client Brevo scoping — select a contact list, and optionally record
// an automation ID/name (Brevo's API can't enumerate automations).
function BrevoConfig({ connector, onConfigSave }) {
  const toast = useToast();
  const cfg = connector.config || {};
  const [lists, setLists] = React.useState(null);
  const [listsError, setListsError] = React.useState(null);
  const [listId, setListId] = React.useState(cfg.list_id ? String(cfg.list_id) : '');
  const [automation, setAutomation] = React.useState(cfg.automation || '');
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => {
    api.get(`/connectors/${connector.id}/accounts`)
      .then(data => {
        if (data && data.fetchError) { setListsError(data.fetchError); setLists([]); }
        else setLists(Array.isArray(data) ? data : []);
      })
      .catch(err => { setListsError(err.message || 'Failed to load lists'); setLists([]); });
  }, [connector.id]);

  async function save() {
    setSaving(true);
    setSaved(false);
    try {
      const selected = (lists || []).find(l => String(l.value) === String(listId));
      const config = {
        ...(connector.config || {}),
        list_id: listId || null,
        list_name: selected ? selected.label : null,
        automation: automation.trim() || null,
      };
      const updated = await api.put(`/connectors/${connector.id}/config`, config);
      onConfigSave(connector.id, updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ marginTop: 'var(--s3)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s3)' }}>
      <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>List</span>
      {lists === null ? (
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Loading…</span>
      ) : (
        <select value={listId} onChange={e => setListId(e.target.value)} className="select" style={{ width: 'auto' }}>
          <option value="">All lists</option>
          {lists.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
      )}
      <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Automation</span>
      <input value={automation} onChange={e => setAutomation(e.target.value)}
        placeholder="All automations (optional ID/name)"
        className="input" style={{ width: 220 }} />
      <button type="button" onClick={save} disabled={saving} className="btn btn-secondary btn-sm">{saving ? 'Saving…' : 'Save'}</button>
      {saved && <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--positive)', fontWeight: 600 }}>✓ Saved</span>}
      {listsError && <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--negative)' }}>Lists: {listsError}</span>}
    </div>
  );
}

// Per-client October Forms scoping — pick which form on the WP install
// belongs to this client. The API key authenticates against the whole
// site; this picker just records the form_id (stored in connector.config.value).
function OctoberFormsConfig({ connector, onConfigSave }) {
  const toast = useToast();
  const cfg = connector.config || {};
  const [forms, setForms] = React.useState(null);
  const [formsError, setFormsError] = React.useState(null);
  const [formId, setFormId] = React.useState(cfg.value ? String(cfg.value) : '');
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => {
    // Fetch credentials from backend, then list forms directly from the browser
    // (server IP is blocked by the WordPress host, so we bypass the proxy).
    api.get(`/october-forms/connectors/${connector.id}/credentials`)
      .then(creds => {
        const base = creds.site_url.trim().replace(/\/$/, '');
        const url = `${base}/wp-json/ocf/v1/api/forms?api_key=${encodeURIComponent(creds.api_key)}`;
        return fetch(url, { headers: { Accept: 'application/json' } });
      })
      .then(res => {
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        return res.json();
      })
      .then(data => {
        const list = Array.isArray(data) ? data : (data?.forms || data?.data || []);
        setForms(list.map(f => ({ value: String(f.id), label: f.title || `Form ${f.id}`, status: f.status })));
      })
      .catch(err => { setFormsError(err.message || 'Failed to load forms'); setForms([]); });
  }, [connector.id]);

  async function save() {
    setSaving(true);
    setSaved(false);
    try {
      const selected = (forms || []).find(f => String(f.value) === String(formId));
      const config = {
        ...(connector.config || {}),
        value: formId || null,
        label: selected ? selected.label : null,
      };
      const updated = await api.put(`/connectors/${connector.id}/config`, config);
      onConfigSave(connector.id, updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ marginTop: 'var(--s3)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s3)' }}>
      <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Form</span>
      {forms === null ? (
        <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Loading…</span>
      ) : (
        <select value={formId} onChange={e => setFormId(e.target.value)}
          className="select" style={{ width: 'auto', minWidth: 240 }}>
          <option value="">— Select a form —</option>
          {forms.map(f => <option key={f.value} value={f.value}>{f.label}{f.status && f.status !== 'publish' ? ` (${f.status})` : ''}</option>)}
        </select>
      )}
      <button type="button" onClick={save} disabled={saving || !formId} className="btn btn-secondary btn-sm">{saving ? 'Saving…' : 'Save'}</button>
      {saved && <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--positive)', fontWeight: 600 }}>✓ Saved</span>}
      {formsError && <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--negative)' }}>Forms: {formsError}</span>}
    </div>
  );
}

function ConnectorRow({ connector, clientId, onCheck, onOpenOAuth, onOpenShopifyOAuth, onEditCredentials, onDelete, onReset, onRevoke, onConfigSave, onAddAnother, onConnectorUpdated }) {
  // Two handlers below called toast() without ever obtaining it, so a failed
  // connector config save threw ReferenceError out of its own catch block and
  // the AM saw nothing at all. Found by turning no-undef on.
  const toast = useToast();
  const isOAuth = OAUTH_TYPES.includes(connector.connector_type);
  const isShopify = SHOPIFY_TYPES.includes(connector.connector_type);
  const isActive = connector.status === 'active';
  const [editingLabel, setEditingLabel] = React.useState(false);
  const [labelInput, setLabelInput] = React.useState(connector.store_label || '');
  const [accounts, setAccounts] = React.useState(null); // null = not loaded yet
  const [accountsError, setAccountsError] = React.useState(null);
  const [loadingAccounts, setLoadingAccounts] = React.useState(false);
  const [selectedValue, setSelectedValue] = React.useState(connector.config?.value || '');
  const [manualValue, setManualValue] = React.useState(connector.config?.value || '');
  const [diagnosing, setDiagnosing] = React.useState(false);
  const [diagnoseResult, setDiagnoseResult] = React.useState(null);
  const statusColor = { active: 'var(--positive)', error: 'var(--negative)', expired: 'var(--warning)', disconnected: 'var(--text-subtle)' };

  async function handleDiagnose() {
    setDiagnosing(true);
    setDiagnoseResult(null);
    try {
      const result = await api.get(`/connectors/${connector.id}/diagnose`);
      setDiagnoseResult(result);
      // The diagnose endpoint also writes the latest status to the DB.
      // Push it up so the badge next to the connector title (which reads
      // from the parent's connectors array) reflects the fresh state
      // without requiring a page reload.
      if (result?.status && onConnectorUpdated) {
        onConnectorUpdated(connector.id, {
          status: result.status,
          last_checked: result.last_checked,
          error_message: result.check?.status === 'error' ? result.check.detail : null,
        });
      }
    } catch (err) {
      setDiagnoseResult({ error: err.message });
    } finally {
      setDiagnosing(false);
    }
  }

  React.useEffect(() => {
    if (isOAuth && isActive) {
      setLoadingAccounts(true);
      setAccountsError(null);
      api.get(`/connectors/${connector.id}/accounts`)
        .then(data => {
          if (data && data.fetchError) { setAccountsError(data.fetchError); setAccounts([]); }
          else setAccounts(data);
        })
        .catch(err => { setAccountsError(err.message || 'Failed to load accounts'); setAccounts([]); })
        .finally(() => setLoadingAccounts(false));
    }
  }, [connector.id, isOAuth, isActive]);

  async function handleAccountSelect(e) {
    const value = e.target.value;
    const option = (accounts || []).find(a => a.value === value);
    setSelectedValue(value);
    if (value) {
      const config = { value, label: option?.label || value };
      try {
        const updated = await api.put(`/connectors/${connector.id}/config`, config);
        onConfigSave(connector.id, updated);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  }

  async function handleManualSave() {
    const value = manualValue.trim();
    if (!value) return;
    const config = { value, label: value };
    try {
      const updated = await api.put(`/connectors/${connector.id}/config`, config);
      onConfigSave(connector.id, updated);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // Whole-row colour follows the connector status — green if active,
  // red on error, amber when the auth token has expired. Makes the
  // Connectors tab readable at a glance instead of forcing the AM to
  // squint at the little status word next to each row.
  const statusClass =
    connector.status === 'active' ? 'success' :
    connector.status === 'error' ? 'danger' :
    connector.status === 'expired' ? 'warning' : '';

  return (
    <div className={`card ${statusClass}`} style={{ padding: 'var(--s3) var(--s4)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--s2)', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, fontSize: 'var(--fs-body)' }}>{CONNECTOR_LABELS[connector.connector_type] || connector.connector_type}</span>
          {connector.auth_mode && connector.auth_mode !== 'oauth' && (
            <span title="Durable auth — never expires" style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--text-muted)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', padding: 'var(--s1) var(--s2)' }}>
              {connector.auth_mode === 'mcc_link' ? 'MCC link' : 'Service acct'}
            </span>
          )}
          {editingLabel ? (
            <span style={{ display: 'flex', gap: 'var(--s1)', alignItems: 'center' }}>
              <input
                autoFocus
                value={labelInput}
                onChange={e => setLabelInput(e.target.value)}
                onKeyDown={async e => {
                  if (e.key === 'Enter') {
                    const updated = await api.put(`/connectors/${connector.id}/config`, { ...(connector.config || {}), label: labelInput });
                    onConfigSave(connector.id, updated);
                    setEditingLabel(false);
                  } else if (e.key === 'Escape') { setEditingLabel(false); }
                }}
                className="input" style={{ width: 120 }}
              />
              <button onClick={async () => {
                const updated = await api.put(`/connectors/${connector.id}/config`, { ...(connector.config || {}), label: labelInput });
                onConfigSave(connector.id, updated);
                setEditingLabel(false);
              }} className="btn btn-secondary btn-sm" style={{ padding: 'var(--s1) var(--s2)' }}>✓</button>
              <button onClick={() => setEditingLabel(false)} className="btn btn-secondary btn-sm" style={{ padding: 'var(--s1) var(--s2)' }}>✕</button>
            </span>
          ) : (
            <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--s1)' }}>
              {connector.store_label
                ? <span style={getLabelStyle(connector.store_label)}>{getCountryFlag(connector.store_label)} {connector.store_label}</span>
                : <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)', cursor: 'pointer' }} onClick={() => setEditingLabel(true)}>+ add label</span>
              }
              {connector.store_label && <button onClick={() => { setLabelInput(connector.store_label); setEditingLabel(true); }} className="btn-icon btn-icon-sm" title="Edit label">✎</button>}
            </span>
          )}
          <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: isActive ? 'var(--positive)' : (statusColor[connector.status] || 'var(--text-subtle)') }}>
            {isActive ? '✓ Connected' : connector.status}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
          {isActive && <button onClick={() => onCheck(connector.id)} className="btn btn-secondary btn-sm">Check</button>}
          {connector.status !== 'disconnected' && (
            <button onClick={handleDiagnose} disabled={diagnosing} className="btn btn-secondary btn-sm">
              {diagnosing ? 'Diagnosing…' : 'Diagnose'}
            </button>
          )}
          {isActive && (
            <button onClick={() => onAddAnother(connector.connector_type)} className="btn btn-secondary btn-sm">+ Add another</button>
          )}
          {isOAuth ? (
            <button onClick={() => onOpenOAuth(connector.connector_type, clientId)} className="btn btn-secondary btn-sm">
              {isActive ? 'Reauth' : 'Connect'}
            </button>
          ) : isShopify ? (
            <button onClick={() => onOpenShopifyOAuth(connector.id)} className="btn btn-secondary btn-sm">
              {isActive ? 'Reconnect' : 'Connect'}
            </button>
          ) : (
            <button onClick={() => onEditCredentials(connector)} className="btn btn-secondary btn-sm">
              {isActive ? 'Update' : 'Connect'}
            </button>
          )}
          {(isActive || connector.status === 'error') && <button onClick={() => onReset(connector.id)} className="btn btn-sm" style={{ background: 'var(--warning)', color: '#fff', borderColor: 'var(--warning)' }}>Reset</button>}
          {connector.connector_type === 'wordpress_plugin' && connector.status !== 'revoked' && (
            <button onClick={() => onRevoke(connector.id)} className="btn btn-danger btn-sm" title="Rotate the site's secret and cut off managed generation immediately">Revoke site</button>
          )}
          <button onClick={() => onDelete(connector.id)} className="btn btn-danger btn-sm">Remove</button>
        </div>
      </div>
      {diagnoseResult && (
        <div style={{ marginTop: 'var(--s3)', background: 'var(--surface-sunken)', borderRadius: 'var(--r-sm)', padding: 'var(--s3) var(--s3)', fontSize: 'var(--fs-caption)', fontFamily: 'monospace' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--s2)' }}>
            <strong style={{ fontSize: 'var(--fs-caption)', fontFamily: 'sans-serif', textTransform: 'uppercase', letterSpacing: 0.5 }}>Diagnosis</strong>
            <button onClick={() => setDiagnoseResult(null)} className="btn-icon btn-icon-sm" aria-label="Close">×</button>
          </div>
          {/* Credentials stored */}
          {diagnoseResult.credentials && (
            <div style={{ color: diagnoseResult.credentials === 'none stored' ? 'var(--negative)' : 'var(--text-muted)', marginBottom: 'var(--s1)' }}>
              Credentials: {diagnoseResult.credentials === 'none stored' ? '✗ none stored — use Connect/Update to save credentials' : `✓ stored (${diagnoseResult.credentials})`}
            </div>
          )}
          {/* Generic check result (non-Google connectors) */}
          {diagnoseResult.check && (
            <div style={{ color: diagnoseResult.check.status === 'ok' ? 'var(--positive)' : 'var(--negative)', marginBottom: 'var(--s1)' }}>
              {diagnoseResult.check.status === 'ok' ? '✓' : '✗'} {diagnoseResult.check.detail}
            </div>
          )}
          {/* Google token info */}
          {diagnoseResult.token_info && (
            <div style={{ marginBottom: 'var(--s1)' }}>
              <div style={{ color: diagnoseResult.token_info.error ? 'var(--negative)' : 'var(--positive)' }}>
                {diagnoseResult.token_info.error
                  ? `✗ Token error: ${JSON.stringify(diagnoseResult.token_info.error)}`
                  : `✓ Account: ${diagnoseResult.token_info.email || 'unknown'} (expires ${diagnoseResult.token_info.expires_in})`}
              </div>
              {diagnoseResult.token_info.note && (
                <div style={{ color: diagnoseResult.token_info.note_kind === 'error' ? 'var(--negative)' : 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s1)' }}>
                  {diagnoseResult.token_info.note}
                </div>
              )}
            </div>
          )}
          {/* Live API test (GA4, Google Ads, …) */}
          {diagnoseResult.live_test && (
            <div style={{ color: diagnoseResult.live_test.status === 'ok' ? 'var(--positive)' : 'var(--negative)' }}>
              Live test: {diagnoseResult.live_test.status === 'ok'
                ? `✓ ${diagnoseResult.live_test.detail}`
                : `✗ ${diagnoseResult.live_test.http_status ? `HTTP ${diagnoseResult.live_test.http_status} — ` : ''}${typeof diagnoseResult.live_test.error === 'string' ? diagnoseResult.live_test.error : JSON.stringify(diagnoseResult.live_test.error)}`}
              {diagnoseResult.live_test.login_customer_id && (
                <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s1)' }}>via login-customer-id {diagnoseResult.live_test.login_customer_id}</div>
              )}
              {diagnoseResult.live_test.accounts_visible?.length > 0 && (
                <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s1)' }}>Accounts visible: {diagnoseResult.live_test.accounts_visible.join(', ')}</div>
              )}
              {diagnoseResult.live_test.note && (
                <div style={{ color: 'var(--text-subtle)', fontSize: 'var(--fs-caption)', marginTop: 'var(--s1)', fontFamily: 'sans-serif', lineHeight: 1.4 }}>{diagnoseResult.live_test.note}</div>
              )}
            </div>
          )}
          {/* Access report — scopes / permissions and what it can't see */}
          {diagnoseResult.access && (
            <div style={{ marginTop: 'var(--s2)', paddingTop: 'var(--s2)', borderTop: '1px solid #e3e3e3' }}>
              {diagnoseResult.access.error ? (
                <div style={{ color: 'var(--negative)' }}>Access check failed: {diagnoseResult.access.error}</div>
              ) : (
                <>
                  {diagnoseResult.access.account && (
                    <div style={{ color: 'var(--text-muted)' }}>Account: {diagnoseResult.access.account}</div>
                  )}
                  {diagnoseResult.access.granted?.length > 0 && (
                    <div style={{ color: 'var(--positive)' }}>✓ Can access: {diagnoseResult.access.granted.join(', ')}</div>
                  )}
                  {diagnoseResult.access.missing?.length > 0 && (
                    <div style={{ color: 'var(--negative)', marginTop: 'var(--s1)' }}>✗ Cannot access: {diagnoseResult.access.missing.join(', ')}</div>
                  )}
                  {(diagnoseResult.access.limitations || []).map((l, i) => (
                    <div key={i} style={{ color: 'var(--warning)', marginTop: 'var(--s1)', fontFamily: 'sans-serif', lineHeight: 1.4 }}>⚠ {l}</div>
                  ))}
                </>
              )}
            </div>
          )}
          {/* Config summary */}
          {diagnoseResult.config && Object.keys(diagnoseResult.config).length > 0 && (
            <div style={{ color: 'var(--text-subtle)', marginTop: 'var(--s1)' }}>
              Config: {JSON.stringify(diagnoseResult.config)}
            </div>
          )}
          {diagnoseResult.error && <div style={{ color: 'var(--negative)' }}>Error: {diagnoseResult.error}</div>}
        </div>
      )}
      {connector.connector_type === 'brevo' && isActive && (
        <BrevoConfig connector={connector} onConfigSave={onConfigSave} />
      )}
      {connector.connector_type === 'october_forms' && (isActive || connector.status === 'error') && (
        <OctoberFormsConfig connector={connector} onConfigSave={onConfigSave} />
      )}
      {isOAuth && isActive && (
        <div style={{ marginTop: 'var(--s3)', display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
          <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, whiteSpace: 'nowrap' }}>
            {ACCOUNT_LABEL[connector.connector_type] || 'Account'}
          </span>
          {loadingAccounts ? (
            <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-subtle)' }}>Loading…</span>
          ) : accounts && accounts.length === 0 && MANUAL_ENTRY_TYPES.includes(connector.connector_type) ? (
            <div style={{ display: 'flex', gap: 'var(--s2)', flex: 1 }}>
              <input
                className="input" style={{ flex: 1, padding: 'var(--s2) var(--s3)' }}
                value={manualValue}
                onChange={e => setManualValue(e.target.value)}
                placeholder={MANUAL_PLACEHOLDER[connector.connector_type] || 'Enter ID'}
                onKeyDown={e => e.key === 'Enter' && handleManualSave()}
              />
              <button onClick={handleManualSave} className="btn btn-secondary btn-sm">Save</button>
            </div>
          ) : accountsError ? (
            <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--negative)' }} title={accountsError}>Error loading accounts — {accountsError.length > 80 ? accountsError.slice(0, 80) + '…' : accountsError}</span>
          ) : accounts && accounts.length === 0 ? (
            <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--negative)' }}>No accounts found — check OAuth permissions.</span>
          ) : accounts ? (
            <select className="input" style={{ flex: 1, padding: 'var(--s2) var(--s3)' }} value={selectedValue} onChange={handleAccountSelect}>
              <option value="">— Select —</option>
              {accounts.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          ) : null}
        </div>
      )}
    </div>
  );
}

function CredentialModal({ connector, values, onChange, onSave, onClose }) {
  const fields = getCredentialFields(connector.connector_type);
  const isShopify = connector.connector_type === 'shopify' || connector.connector_type === 'shopify_email';
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3 style={{ margin: '0 0 var(--s4)', fontSize: 'var(--fs-body)' }}>{CONNECTOR_LABELS[connector.connector_type]} Credentials</h3>
        {connector.store_label && <p style={{ margin: '0 0 var(--s4)', color: 'var(--text-subtle)', fontSize: 'var(--fs-body)' }}>{connector.store_label}</p>}
        {isShopify && (
          <p style={{ margin: '-8px 0 16px', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', background: 'var(--surface-sunken)', padding: 'var(--s3) var(--s3)', borderRadius: 'var(--r-sm)', lineHeight: 1.5 }}>
            Get the access token from your store admin: <strong>Settings → Apps → Develop apps → Create app → Configure scopes → Install → copy Admin API access token</strong> (starts with shpat_)
          </p>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
          {/* `hint` renders. A field definition carrying guidance the form
              quietly dropped would be worse than none, because whoever wrote
              it would believe the user had been told. */}
          {fields.map(f => (
            <Field key={f.key} label={f.label}>
              <input
                type={f.secret ? 'password' : 'text'}
                className="input"
                value={values[f.key] || ''}
                onChange={e => onChange(prev => ({ ...prev, [f.key]: e.target.value }))}
                placeholder={f.placeholder || ''}
              />
              {f.hint && (
                <div className="body-xs text-subtle" style={{ marginTop: 'var(--s1)', lineHeight: 1.45 }}>{f.hint}</div>
              )}
            </Field>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s5)' }}>
          <button onClick={onSave} className="btn btn-primary">Save & Verify</button>
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function AddAnotherModal({ type, typeName, onConfirm, onClose }) {
  const [label, setLabel] = useState('');
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3 style={{ margin: '0 0 var(--s2)', fontSize: 'var(--fs-body)' }}>Add another {typeName}</h3>
        <p style={{ margin: '0 0 var(--s4)', fontSize: 'var(--fs-body)', color: 'var(--text-muted)' }}>
          Give this account a short label to tell it apart (e.g. "B2C", "B2B", "UK site").
        </p>
        <Field label="Label">
          <input
            autoFocus
            className="input"
            value={label}
            onChange={e => setLabel(e.target.value)}
            placeholder="e.g. B2C, B2B, UK site"
            onKeyDown={e => e.key === 'Enter' && label.trim() && onConfirm(label.trim())}
          />
        </Field>
        <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s5)' }}>
          <button onClick={() => onConfirm(label.trim() || null)} className="btn btn-primary">Add</button>
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function ShopifyModal({ onConfirm, onClose }) {
  const [shop, setShop] = useState('');
  const [useOwnApp, setUseOwnApp] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const canConfirm = shop.trim() && (!useOwnApp || (clientId.trim() && clientSecret.trim()));
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3 style={{ margin: '0 0 var(--s2)', fontSize: 'var(--fs-body)' }}>Connect Shopify Store</h3>
        <p style={{ margin: '0 0 var(--s4)', fontSize: 'var(--fs-body)', color: 'var(--text-muted)' }}>
          Enter the store domain. You'll approve access in a Shopify popup.
        </p>
        <Field label="Store Domain">
          <input
            autoFocus className="input" value={shop}
            onChange={e => setShop(e.target.value)}
            placeholder="goldfinger.myshopify.com"
          />
        </Field>
        <div style={{ margin: 'var(--s4) 0 0' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', cursor: 'pointer', fontSize: 'var(--fs-body)', color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={useOwnApp} onChange={e => setUseOwnApp(e.target.checked)} />
            This client has their own Shopify app (different API Key)
          </label>
        </div>
        {useOwnApp && (
          <div style={{ marginTop: 'var(--s3)', padding: 'var(--s3) var(--s4)', background: 'var(--surface-raised)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
            <p style={{ margin: '0 0 var(--s1)', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Create an app in <strong>Shopify Partners → Apps</strong> for this client's store. Paste the credentials below — they're encrypted and stored per-connector.
            </p>
            <Field label="API Key (Client ID)">
              <input className="input" value={clientId} onChange={e => setClientId(e.target.value)} placeholder="a1b2c3d4e5f6…" />
            </Field>
            <Field label="API Secret (Client Secret)">
              <input type="password" className="input" value={clientSecret} onChange={e => setClientSecret(e.target.value)} placeholder="shpss_…" />
            </Field>
          </div>
        )}
        <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s4)' }}>
          <button
            onClick={() => canConfirm && onConfirm({ shop: shop.trim(), clientId: useOwnApp ? clientId.trim() : null, clientSecret: useOwnApp ? clientSecret.trim() : null })}
            className="btn btn-primary" disabled={!canConfirm}
          >
            Connect with Shopify
          </button>
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
      <label style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</label>
      {children}
    </div>
  );
}

// Two-mode connect flow for the Google connectors: the durable path
// (service account, or an MCC link for Ads) alongside the existing one-click
// OAuth. Durable connections never expire, which is the whole point of the
// dual-auth work — OAuth tokens get revoked when staff/passwords change.
const GOOGLE_DURABLE = {
  ga4: { mode: 'service_account', label: 'Use a service account', grant: 'Add the service-account email below as a Viewer on the client’s GA4 property.' },
  google_search_console: { mode: 'service_account', label: 'Use a service account', grant: 'Add the service-account email below as a user with Restricted access on the client’s Search Console property.' },
  google_merchant_center: { mode: 'service_account', label: 'Use a service account', grant: 'Add the service-account email below as a user on the client’s Merchant Center account (Settings → Users).' },
  google_ads: { mode: 'mcc_link', label: 'Link my MCC account', grant: 'Accept the manager (MCC) link request in the client’s Google Ads account. The platform reaches the account through the configured MCC — no per-client sign-in.' },
};

function ConnectGoogleModal({ types, onOAuth, onDurable, onClose }) {
  const [type, setType] = useState(types[0]);
  const [choice, setChoice] = useState('durable'); // 'durable' (recommended) | 'oauth'
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // { conn, diagnose }
  const [copied, setCopied] = useState(false);
  const durable = GOOGLE_DURABLE[type] || GOOGLE_DURABLE.ga4;

  async function confirm() {
    if (choice === 'oauth') { onOAuth(type); return; }
    setBusy(true);
    try {
      setDone(await onDurable(type, durable.mode));
    } catch (err) {
      setDone({ conn: null, diagnose: { live_test: { status: 'error', error: err.message } } });
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const email = done.diagnose?.service_account_email;
    const live = done.diagnose?.live_test;
    const accLabel = ACCOUNT_LABEL[type] || 'account';
    const liveColour = live?.status === 'ok' ? 'var(--success, #15803d)' : 'var(--warning, #b45309)';
    return (
      <div className="modal-backdrop">
        <div className="modal">
          <h3 style={{ margin: '0 0 var(--s2)', fontSize: 'var(--fs-body)' }}>{CONNECTOR_LABELS[type]} — next step</h3>
          <p style={{ margin: '0 0 var(--s4)', fontSize: 'var(--fs-body)', color: 'var(--text-muted)', lineHeight: 1.5 }}>{durable.grant}</p>
          {type !== 'google_ads' && email && (
            <Field label="Service-account email">
              <div style={{ display: 'flex', gap: 'var(--s2)' }}>
                <input className="input" readOnly value={email} onFocus={e => e.target.select()} />
                <button className="btn btn-secondary btn-sm" onClick={() => { try { navigator.clipboard.writeText(email); setCopied(true); } catch { /* clipboard unavailable */ } }}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </Field>
          )}
          {type === 'google_ads' && (
            <p style={{ margin: '0 0 var(--s3)', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
              Manager account (MCC): <strong>{done.diagnose?.mcc_id || 'set GOOGLE_ADS_MCC_ID in Settings'}</strong>
            </p>
          )}
          {live && (
            <p style={{ margin: 'var(--s3) 0 0', fontSize: 'var(--fs-caption)', color: liveColour, lineHeight: 1.5 }}>
              Live check: {live.status === 'ok' ? live.detail : (live.error || 'pending access')}
              {live.note ? ` — ${live.note}` : ''}
            </p>
          )}
          <p style={{ margin: 'var(--s3) 0 0', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>
            Then choose the {accLabel} for this connector in the row below and run Diagnose to confirm.
          </p>
          <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s5)' }}>
            <button onClick={onClose} className="btn btn-primary">Done</button>
          </div>
        </div>
      </div>
    );
  }

  const radio = (value, title, sub) => (
    <label style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start', cursor: 'pointer', padding: 'var(--s3) var(--s3)', border: 'var(--border-w) solid var(--card-border)', borderRadius: 'var(--r-sm)', background: choice === value ? 'var(--surface-raised)' : 'transparent' }}>
      <input type="radio" name="authmode" checked={choice === value} onChange={() => setChoice(value)} style={{ marginTop: 'var(--s1)' }} />
      <span>
        <span style={{ display: 'block', fontSize: 'var(--fs-body)', fontWeight: 600 }}>{title}</span>
        <span style={{ display: 'block', fontSize: 'var(--fs-caption)', color: 'var(--text-muted)' }}>{sub}</span>
      </span>
    </label>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3 style={{ margin: '0 0 var(--s2)', fontSize: 'var(--fs-body)' }}>Connect {types.length > 1 ? 'Google' : CONNECTOR_LABELS[type]}</h3>
        <p style={{ margin: '0 0 var(--s4)', fontSize: 'var(--fs-body)', color: 'var(--text-muted)', lineHeight: 1.5 }}>
          Choose how this connector authenticates. The durable path never expires; OAuth is one click but breaks when staff leave or passwords change.
        </p>
        {types.length > 1 && (
          <div style={{ marginBottom: 'var(--s4)' }}>
            <Field label="Connector">
              <select className="input" value={type} onChange={e => { setType(e.target.value); }}>
                {types.map(t => <option key={t} value={t}>{CONNECTOR_LABELS[t]}</option>)}
              </select>
            </Field>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
          {radio('durable', `${durable.label} (recommended)`, 'Never expires. The client grants the platform access once.')}
          {radio('oauth', 'Sign in with Google', 'One click for the client, but the grant can be revoked.')}
        </div>
        <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s5)' }}>
          <button onClick={confirm} className="btn btn-primary" disabled={busy}>
            {busy ? 'Connecting…' : (choice === 'oauth' ? 'Sign in with Google' : 'Continue')}
          </button>
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function getCredentialFields(type) {
  const fieldMap = {
    shopify: [
      { key: 'shop_domain', label: 'Shop Domain', placeholder: 'mystore.myshopify.com' },
      { key: 'access_token', label: 'Access Token', secret: true },
    ],
    shopify_email: [
      { key: 'shop_domain', label: 'Shop Domain', placeholder: 'mystore.myshopify.com' },
      { key: 'access_token', label: 'Access Token', secret: true },
    ],
    woocommerce: [
      { key: 'store_url', label: 'Store URL', placeholder: 'https://mystore.com' },
      { key: 'consumer_key', label: 'Consumer Key' },
      { key: 'consumer_secret', label: 'Consumer Secret', secret: true },
    ],
    // One field, and the hint names the two permissions rather than leaving
    // it to be discovered by a 403. A restricted key is the right key here:
    // this connector only reads, and a read key cannot move money.
    stripe: [
      { key: 'secret_key', label: 'Restricted API key', secret: true, placeholder: 'rk_live_…',
        hint: 'Stripe dashboard → Developers → API keys → Create restricted key, with read access to Charges and Customers. A full sk_live_ key works too but grants far more than this needs.' },
    ],
    klaviyo: [{ key: 'api_key', label: 'API Key', secret: true }],
    brevo: [{ key: 'api_key', label: 'API Key', secret: true }],
    amazon_seller: [
      { key: 'refresh_token', label: 'Refresh Token', secret: true, placeholder: 'Atzr|...' },
      { key: 'marketplace', label: 'Marketplace', placeholder: 'uk / us / de / fr / us' },
      { key: 'seller_id', label: 'Seller ID (optional)', placeholder: 'A1B2C3...' },
    ],
    cin7: [
      { key: 'account_id', label: 'Account ID', placeholder: 'Your Cin7 account ID' },
      { key: 'api_key', label: 'Application Key', secret: true, placeholder: 'Cin7 application key' },
    ],
    october_forms: [
      { key: 'site_url', label: 'WordPress Site URL', placeholder: 'https://yoursite.com' },
      { key: 'api_key', label: 'OCF API Key', secret: true, placeholder: 'October Forms API key' },
    ],
  };
  return fieldMap[type] || [{ key: 'api_key', label: 'API Key', secret: true }];
}

