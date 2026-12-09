import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { PageSkeleton } from './motion';

/**
 * Route table with code-split pages. Each page loads on first visit (showing a skeleton shaped
 * like the page) and can be preloaded when the user hovers or focuses its navigation link.
 */
type Loader = () => Promise<{ default: ComponentType }>;
interface RouteDef { path: string; load: Loader; skeleton: 'dashboard' | 'table' | 'detail'; Page: LazyExoticComponent<ComponentType> }

const def = (path: string, load: Loader, skeleton: RouteDef['skeleton'] = 'table'): RouteDef => ({ path, load, skeleton, Page: lazy(load) });
const pick = <K extends string>(key: K) => (mod: Record<K, ComponentType>) => ({ default: mod[key] });

export const ROUTES: RouteDef[] = [
  def('/', () => import('./pages/Dashboard/Dashboard').then(pick('Dashboard')), 'dashboard'),
  def('/access-explorer', () => import('./pages/AccessExplorer/AccessExplorer').then(pick('AccessExplorer')), 'detail'),
  def('/people', () => import('./pages/People/People').then(pick('People'))),
  def('/databases', () => import('./pages/Databases/Databases').then(pick('Databases'))),
  def('/databases/catalogue', () => import('./pages/Databases/Databases').then(pick('Catalogue'))),
  def('/access-requests', () => import('./pages/Requests/Requests').then(pick('Requests'))),
  def('/approvals', () => import('./pages/Approvals/Approvals').then(pick('Approvals')), 'detail'),
  def('/temporary-access', () => import('./pages/TemporaryAccess/TemporaryAccess').then(pick('TemporaryAccess'))),
  def('/connectors', () => import('./pages/Connectors/Connectors').then(pick('Connectors'))),
  def('/risk-center', () => import('./pages/RiskCenter/RiskCenter').then(pick('RiskCenter'))),
  def('/access-reviews', () => import('./pages/AccessReviews/AccessReviews').then(pick('AccessReviews')), 'detail'),
  def('/emergency-access', () => import('./pages/EmergencyAccess/EmergencyAccess').then(pick('EmergencyAccessPage'))),
  def('/audit-trail', () => import('./pages/AuditTrail/AuditTrail').then(pick('AuditTrail'))),
  def('/reports', () => import('./pages/Reports/Reports').then(pick('Reports')), 'detail'),
  def('/settings', () => import('./pages/Settings/Settings').then(pick('SettingsPage')), 'detail'),
  def('/settings/organisation', () => import('./pages/Settings/Settings').then(pick('OrganisationPage')), 'detail'),
  def('/settings/accounts', () => import('./pages/Settings/Settings').then(pick('AccountsPage')), 'detail'),
  def('/settings/destinations', () => import('./pages/Settings/Settings').then(pick('DestinationsPage')), 'detail'),
  def('/settings/policies', () => import('./pages/Settings/Settings').then(pick('PoliciesPage')), 'detail'),
  def('/help', () => import('./pages/Help/Help').then(pick('Help')), 'detail'),
  def('/profile', () => import('./pages/Profile/Profile').then(pick('Profile')), 'detail'),
];

const preloaded = new Set<string>();
/** Start downloading a route's code ahead of navigation (hover / focus on its link). */
export function preloadRoute(path: string) {
  if (preloaded.has(path)) return;
  const r = ROUTES.find((x) => x.path === path);
  if (!r) return;
  preloaded.add(path);
  r.load().catch(() => preloaded.delete(path));
}

export function RoutePage({ route }: { route: RouteDef }) {
  const { Page } = route;
  return (
    <Suspense fallback={<PageSkeleton variant={route.skeleton} />}>
      <Page />
    </Suspense>
  );
}
