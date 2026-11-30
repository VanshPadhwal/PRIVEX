import {
  LayoutDashboard, Network, Users, Database, FilePlus2, CheckSquare, Timer, ShieldAlert, ClipboardCheck, Siren, ScrollText, BarChart3, Settings, LifeBuoy, UserCircle2, PlugZap,
} from 'lucide-react';
import type { ComponentType } from 'react';

export interface NavItem {
  path: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badgeKey?: 'pendingApprovals' | 'openRisks' | 'pendingReviews' | 'expiring' | 'emergencyReviews';
  /** Sidebar section the item is listed under. */
  group?: 'Workspace' | 'Access' | 'Security';
}

export const mainNav: NavItem[] = [
  { path: '/', label: 'Overview', icon: LayoutDashboard, group: 'Workspace' },
  { path: '/access-explorer', label: 'Access Explorer', icon: Network, group: 'Workspace' },
  { path: '/people', label: 'People & Teams', icon: Users, group: 'Workspace' },
  { path: '/databases', label: 'Database Inventory', icon: Database, group: 'Workspace' },
  { path: '/access-requests', label: 'Access Requests', icon: FilePlus2, group: 'Access' },
  { path: '/approvals', label: 'Approvals', icon: CheckSquare, badgeKey: 'pendingApprovals', group: 'Access' },
  { path: '/temporary-access', label: 'Temporary Access', icon: Timer, badgeKey: 'expiring', group: 'Access' },
  { path: '/connectors', label: 'DB Connectors', icon: PlugZap, group: 'Access' },
  { path: '/risk-center', label: 'Risk Center', icon: ShieldAlert, badgeKey: 'openRisks', group: 'Security' },
  { path: '/access-reviews', label: 'Access Reviews', icon: ClipboardCheck, badgeKey: 'pendingReviews', group: 'Security' },
  { path: '/emergency-access', label: 'Emergency Access', icon: Siren, badgeKey: 'emergencyReviews', group: 'Security' },
  { path: '/audit-trail', label: 'Audit Trail', icon: ScrollText, group: 'Security' },
  { path: '/reports', label: 'Reports', icon: BarChart3, group: 'Security' },
];

export const bottomNav: NavItem[] = [
  { path: '/settings', label: 'Settings', icon: Settings },
  { path: '/help', label: 'Help & Documentation', icon: LifeBuoy },
  { path: '/profile', label: 'User Profile', icon: UserCircle2 },
];

export const allNav = [...mainNav, ...bottomNav];

/** Section label shown in the breadcrumb for each route. */
export function sectionOf(item: NavItem | undefined): string {
  if (!item) return 'Workspace';
  if (item.group) return item.group;
  return item.path === '/profile' ? 'Account' : 'System';
}
