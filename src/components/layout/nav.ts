import {
  LayoutDashboard, Network, Users, Database, FilePlus2, CheckSquare, ShieldAlert, ClipboardCheck, Siren, ScrollText, BarChart3, Settings, LifeBuoy, UserCircle2, PlugZap,
  FolderTree, Gavel, UserCog, Building2, Globe2, type LucideIcon,
} from 'lucide-react';

/** What the signed-in person may see. Presentation hints only: the server enforces every rule. */
export interface NavAccess {
  can: (permission: string) => boolean;
  /** Owns at least one database (data owners see their databases' connections). */
  ownsDatabases: boolean;
}

export const NAV_SECTIONS = ['Overview', 'Access Management', 'Infrastructure', 'Security', 'Audit & Reports', 'Administration'] as const;
export type NavSection = (typeof NAV_SECTIONS)[number];

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** One line shown in the command palette. */
  description: string;
  badgeKey?: 'pendingApprovals' | 'openRisks' | 'pendingReviews' | 'expiring' | 'emergencyReviews';
  section?: NavSection;
  /** Other routes that belong to this entry (they highlight it and set the breadcrumb). */
  also?: string[];
  /** Match only this exact path (not its sub-routes). */
  exact?: boolean;
  /** Hidden when it returns false. Omitted: visible to every member. */
  visible?: (a: NavAccess) => boolean;
}

const anyOf = (...perms: string[]) => (a: NavAccess) => perms.some((p) => a.can(p));

export const mainNav: NavItem[] = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard, section: 'Overview', exact: true, description: 'Governance overview: databases, grants, approvals and findings' },

  { path: '/access-requests', label: 'Access Requests', icon: FilePlus2, section: 'Access Management', description: 'Request database access and follow your requests' },
  { path: '/approvals', label: 'Approvals', icon: CheckSquare, badgeKey: 'pendingApprovals', section: 'Access Management', description: 'Decide on access requests and extensions' },
  { path: '/access-explorer', label: 'Active Grants', icon: Network, badgeKey: 'expiring', section: 'Access Management', also: ['/temporary-access'], description: 'Who has which access, why, and temporary grants with expiry' },
  { path: '/access-reviews', label: 'Access Reviews', icon: ClipboardCheck, badgeKey: 'pendingReviews', section: 'Access Management', description: 'Certify or revoke access in review campaigns' },
  { path: '/emergency-access', label: 'Emergency Access', icon: Siren, badgeKey: 'emergencyReviews', section: 'Access Management', description: 'Time-boxed break-glass access and its reviews' },

  {
    path: '/connectors', label: 'Database Connections', icon: PlugZap, section: 'Infrastructure', description: 'Connect databases, discover permissions and apply approved changes',
    visible: (a) => a.ownsDatabases || anyOf('connectors.manage', 'connectors.execute', 'org.read_all')(a),
  },
  { path: '/databases', label: 'Database Inventory', icon: Database, section: 'Infrastructure', exact: true, description: 'Governed databases, owners, sensitivity and engines' },
  { path: '/databases/catalogue', label: 'Schemas & Tables', icon: FolderTree, section: 'Infrastructure', description: 'Browse every schema and table across governed databases' },

  { path: '/risk-center', label: 'Risk Monitoring', icon: ShieldAlert, badgeKey: 'openRisks', section: 'Security', description: 'Security findings, severity and remediation' },
  { path: '/settings/policies', label: 'Policies', icon: Gavel, section: 'Security', description: 'Access, sign-in and approval policy; risk detection thresholds' },

  { path: '/audit-trail', label: 'Audit Logs', icon: ScrollText, section: 'Audit & Reports', description: 'Tamper-evident record of every governance action' },
  { path: '/reports', label: 'Reports', icon: BarChart3, section: 'Audit & Reports', description: 'Access, exposure, review and risk reports' },

  { path: '/people', label: 'People & Teams', icon: Users, section: 'Administration', description: 'Directory, departments, groups, database roles and joiner/mover/leaver' },
  { path: '/settings/accounts', label: 'Users & Roles', icon: UserCog, section: 'Administration', description: 'Sign-in accounts, invitations, PRIVEX roles and custom roles', visible: anyOf('members.manage') },
  { path: '/settings/organisation', label: 'Organisation', icon: Building2, section: 'Administration', description: 'Workspace details, plan limits and deletion' },
  { path: '/settings/destinations', label: 'Connector Destinations', icon: Globe2, section: 'Administration', description: 'Approve which database hosts PRIVEX may connect to', visible: anyOf('connectors.manage', 'org.manage') },
];

export const bottomNav: NavItem[] = [
  { path: '/settings', label: 'Settings', icon: Settings, exact: true, description: 'Appearance, password, two-factor authentication and sessions' },
  { path: '/help', label: 'Help', icon: LifeBuoy, description: 'Concepts, guided scenarios and answers' },
  { path: '/profile', label: 'My Profile', icon: UserCircle2, description: 'Your access, requests and account' },
];

export const allNav = [...mainNav, ...bottomNav];

export const isVisible = (n: NavItem, a: NavAccess) => !n.visible || n.visible(a);

const matches = (path: string, pathname: string, exact?: boolean) =>
  path === '/' || exact ? pathname === path || pathname === `${path}/` : pathname === path || pathname.startsWith(`${path}/`);

/** Is this navigation entry the current page? */
export function isNavActive(n: NavItem, pathname: string): boolean {
  return matches(n.path, pathname, n.exact) || (n.also ?? []).some((p) => matches(p, pathname));
}

/** The navigation entry for a path (most specific first). */
export function navFor(pathname: string): NavItem | undefined {
  return [...allNav].sort((a, b) => b.path.length - a.path.length).find((n) => isNavActive(n, pathname));
}

/** Section label shown in the breadcrumb for each route. */
export function sectionOf(item: NavItem | undefined): string {
  if (!item) return 'Overview';
  if (item.section) return item.section;
  return item.path === '/help' ? 'Support' : 'Account';
}
