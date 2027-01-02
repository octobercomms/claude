import React, { Suspense } from 'react';
import { hasFeature } from './utils/features';
// Not React.lazy directly. Every one of these is a separate chunk whose
// filename changes on each deploy, and a tab open across a deploy asks for
// the old name and gets a 404 — six of those in the error digest for
// 31 October alone, each a blank error screen on a page that works after a
// refresh. lazyChunk retries once, then reloads the page to pick up the new
// index.html, and will not do it twice for the same chunk.
import { lazyChunk } from './utils/lazyChunk';
import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { PromptProvider } from './context/PromptContext';
import { FeatureCostProvider } from './components/FeatureCost';
// Three pages load with the app itself, because they are how someone arrives:
// the signed-out marketing page, the login form, and the public player behind a
// share link. Everything else is a separate chunk.
//
// The split is for the share link's sake. WatchPage sat in the main bundle with
// the whole admin app, so a client clicking a video link downloaded 2.7MB of
// JavaScript (718KB gzipped) covering every Corbel screen, and parsed it, before
// the <video> element existed. None of that code runs on that page.
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import WatchPage from './pages/WatchPage';

const Layout = lazyChunk('Layout', () => import('./components/Layout'));
const ClientsPage = lazyChunk('ClientsPage', () => import('./pages/ClientsPage'));
const ClientDetailPage = lazyChunk('ClientDetailPage', () => import('./pages/ClientDetailPage'));
const ReportReviewPage = lazyChunk('ReportReviewPage', () => import('./pages/ReportReviewPage'));
const RankingsPage = lazyChunk('RankingsPage', () => import('./pages/RankingsPage'));
// Where the browser extension lands with a capture. Behind the login like
// every other screen: the capture arrives in the fragment, the POST goes out
// with the session cookie, so the extension itself holds no credential.
const CoverageCapturePage = lazyChunk('CoverageCapturePage', () => import('./pages/CoverageCapturePage'));
const ClientSEOPage = lazyChunk('ClientSEOPage', () => import('./pages/ClientSEOPage'));
const ClientConvertPage = lazyChunk('ClientConvertPage', () => import('./pages/ClientConvertPage'));
const ClientAdsPage = lazyChunk('ClientAdsPage', () => import('./pages/ClientAdsPage'));
const ClientSalesTrafficPage = lazyChunk('ClientSalesTrafficPage', () => import('./pages/ClientSalesTrafficPage'));
const ClientSocialPage = lazyChunk('ClientSocialPage', () => import('./pages/ClientSocialPage'));
const ApprovePage = lazyChunk('ApprovePage', () => import('./pages/ApprovePage'));
const SetPasswordPage = lazyChunk('SetPasswordPage', () => import('./pages/SetPasswordPage'));
const GuidePage = lazyChunk('GuidePage', () => import('./pages/GuidePage'));
// Temporary: the checker calibration bench. Goes when the thresholds are set.
const SnapshotStudioPage = lazyChunk('SnapshotStudioPage', () => import('./pages/SnapshotStudioPage'));
const TenderWorkspacePage = lazyChunk('TenderWorkspacePage', () => import('./pages/TenderWorkspacePage'));
const SettingsPage = lazyChunk('SettingsPage', () => import('./pages/SettingsPage'));
const TimePage = lazyChunk('TimePage', () => import('./pages/TimePage'));
const OpenCallsPage = lazyChunk('OpenCallsPage', () => import('./pages/OpenCallsPage'));
const ClientPRPage = lazyChunk('ClientPRPage', () => import('./pages/ClientPRPage'));
const JournalistProfilePage = lazyChunk('JournalistProfilePage', () => import('./pages/JournalistProfilePage'));
const OutletProfilePage = lazyChunk('OutletProfilePage', () => import('./pages/OutletProfilePage'));
const PublicCoveragePage = lazyChunk('PublicCoveragePage', () => import('./pages/PublicCoveragePage'));
const PressReviewPage = lazyChunk('PressReviewPage', () => import('./pages/PressReviewPage'));
const ProposalPublicPage = lazyChunk('ProposalPublicPage', () => import('./pages/ProposalPublicPage'));
const BookingManagePage = lazyChunk('BookingManagePage', () => import('./pages/BookingManagePage'));
const ProposalEditorPage = lazyChunk('ProposalEditorPage', () => import('./pages/ProposalEditorPage'));
const ProposalSamplePage = lazyChunk('ProposalSamplePage', () => import('./pages/ProposalSamplePage'));
const ClientVideoTab = lazyChunk('ClientVideoTab', () => import('./pages/ClientVideoTab'));
const DesignSystemPage = lazyChunk('DesignSystemPage', () => import('./pages/DesignSystemPage'));
const NotFoundPage = lazyChunk('NotFoundPage', () => import('./pages/NotFoundPage'));

function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--s10)', color: 'var(--text-muted)' }}>Loading…</div>;
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

// Renders its children only while the tenant has the feature, and sends them
// to the client list otherwise. Waits for `loading` so a reload of a gated URL
// does not bounce before /me has answered, which would look like a bug to
// anyone who does have the feature.
function FeatureGate({ feature, children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  return hasFeature(user, feature) ? children : <Navigate to="/clients" replace />;
}

// The public front door: the marketing page when signed out, the client list
// when signed in.
function HomeRoute() {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return null;
  return isAuthenticated ? <Navigate to="/clients" replace /> : <HomePage />;
}

// A bare /clients/:id has no screen of its own: it is the Dashboard. One URL
// per screen, so there is never a second address for the same thing.
function ClientHome() {
  const { id } = useParams();
  return <Navigate to={`/clients/${id}/dashboard`} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        {/* One fetch of what each AI feature costs, shared by every button
            that spends. Inside ToastProvider so a failure can be silent. */}
        <PromptProvider>
        <FeatureCostProvider>
      <BrowserRouter>
        {/* One boundary for every lazy page. The fallback is deliberately
            plain: it shows for the length of one chunk fetch, and anything
            with layout in it flashes a shape that is about to be replaced. */}
        <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--s10)', color: 'var(--text-muted)' }}>Loading…</div>}>
        <Routes>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/approve/:token" element={<ApprovePage />} />
          <Route path="/coverage/:token" element={<PublicCoveragePage />} />
          <Route path="/press-release/:token" element={<PressReviewPage />} />
          {/* /share is the Loom-parity public link; /watch kept as an alias. */}
          <Route path="/share/:token" element={<WatchPage />} />
          <Route path="/watch/:token" element={<WatchPage />} />
          <Route path="/p/:token" element={<ProposalPublicPage />} />
          <Route path="/b/:token" element={<BookingManagePage />} />
          <Route path="/set-password/:token" element={<SetPasswordPage />} />
          <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
            {/* The agency landing is the client list. /dashboard is kept as a redirect
                for bookmarks and old links; the Dashboard name is being reused for
                the per-client section. */}
            <Route path="clients" element={<ClientsPage />} />

            {/* Every screen is a path segment. The eight sections below each
                take an optional :screen, which nav/sections.js validates; an
                unknown one falls back to that section's default rather than
                rendering a blank page.

                Nothing that used to redirect survives. This is an internal
                tool with one user and nothing external links into it — the
                only outward-facing URLs are the /coverage and /watch token
                pages below, which are unchanged. Carrying 21 legacy aliases
                and 11 redirect routes to protect bookmarks nobody holds was
                keeping two URL schemes alive at once. */}
            <Route path="clients/:id" element={<ClientHome />} />
            <Route path="clients/:id/dashboard/:screen?" element={<ClientDetailPage />} />
            {/* A report has an address of its own because the review email
                links to it, and because it is a document you refresh, come
                back to and leave half-edited. */}
            <Route path="clients/:id/reports/:reportId" element={<ReportReviewPage />} />
            <Route path="clients/:id/ads/:screen?" element={<ClientAdsPage />} />
            <Route path="clients/:id/pr/:screen?" element={<ClientPRPage />} />
            <Route path="clients/:id/social/:screen?" element={<ClientSocialPage />} />
            <Route path="clients/:id/seo/:screen?" element={<ClientSEOPage />} />
            {/* Convert holds seven screens: Optimise, Forms, and the five
                under Outreach. They are rows in Convert's panel rather than a
                section of their own — a top-level Email section shipped on
                1 November with no entry in the nav rail, so its five screens
                had a route, a panel and no door for a few hours. */}
            <Route path="clients/:id/convert/:screen?" element={<ClientConvertPage />} />
            <Route path="clients/:id/produce/:screen?" element={<ClientVideoTab />} />
            <Route path="settings/:screen?" element={<SettingsPage />} />
            {/* Database and Biz dev are their own sections now, not groups
                inside Settings. Same component: SettingsPage reads which
                section it is in from the path, so the screens it already
                rendered keep working at their new addresses. */}
            <Route path="database/:screen?" element={<SettingsPage />} />
            <Route path="biz-dev/:screen?" element={<SettingsPage />} />
            <Route path="open-calls/:screen?" element={<OpenCallsPage />} />
            <Route path="time/:screen?" element={<TimePage />} />
            {/* Accounts is off for every tenant (backend/src/features.js), so
                this sends anyone who still has the URL back to their clients
                rather than rendering a Settings shell against an API that
                404s. Gated here and not in the route table above because the
                table lives inside App(), which cannot read the AuthProvider it
                is itself rendering. */}
            <Route path="accounts/:screen?" element={
              <FeatureGate feature="accounts"><SettingsPage /></FeatureGate>
            } />

            {/* Client screens outside the panel. `data` is the read-only
                numbers page a client login lands on.

                There is no standalone `brand` route any more. The brand kit
                renders inside Setup (ClientDetailPage, tab 'details'), and the
                separate route was a second copy of the same component reached
                by a button sitting a few hundred pixels above the real one.
                Two doors to one thing read as two different things. */}
            <Route path="clients/:id/data" element={<ClientSalesTrafficPage />} />

            <Route path="media/journalist/:id" element={<JournalistProfilePage />} />
            <Route path="media/outlet/:id" element={<OutletProfilePage />} />
            <Route path="rankings" element={<RankingsPage />} />
            <Route path="coverage-capture" element={<CoverageCapturePage />} />
            <Route path="tenders/:id" element={<TenderWorkspacePage />} />
            <Route path="leads/:id" element={<SnapshotStudioPage />} />
            {/* A whole proposal with dummy content, rendered through the real
                component, for designing and printing against. Static segment,
                so it never collides with a proposal id. */}
            <Route path="proposals/sample" element={<ProposalSamplePage />} />
            <Route path="proposals/:id" element={<ProposalEditorPage />} />
            <Route path="guide" element={<GuidePage />} />
            <Route path="design" element={<DesignSystemPage />} />
            {/* Database tools was a top-level page reached from a kebab on
                whichever list you were standing on. Its seven screens are the
                Cleanup group in the Database panel now, so they are rows with
                paths of their own rather than one route holding its screen in
                useState seeded from ?tab=. */}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
        </FeatureCostProvider>
        </PromptProvider>
      </ToastProvider>
    </AuthProvider>
  );
}
