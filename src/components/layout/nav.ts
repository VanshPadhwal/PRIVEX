import {
  LayoutDashboard, Network, Users, Database, FilePlus2, CheckSquare, Timer, ShieldAlert, ClipboardCheck, Siren, ScrollText, BarChart3, Settings, LifeBuoy, UserCircle2,
} from 'lucide-react';
import type { ComponentType } from 'react';

export interface NavItem { path: string; label: string; icon: ComponentType<{ className?: string }>; badgeKey?: 'pendingApprovals' | 'openRisks' | 'pendingReviews' | 'expiring' | 'emergencyReviews' }

export const mainNav: NavItem[] = [
  { path: '/', label: 'Overview', icon: LayoutDashboard },
  { path: '/access-explorer', label: 'Access Explorer', icon: Network },
  { path: '/people', label: 'People & Teams', icon: Users },
  { path: '/databases', label: 'Database Inventory', icon: Database },
  { path: '/access-requests', label: 'Access Requests', icon: FilePlus2 },
  { path: '/approvals', label: 'Approvals', icon: CheckSquare, badgeKey: 'pendingApprovals' },
  { path: '/temporary-access', label: 'Temporary Access', icon: Timer, badgeKey: 'expiring' },
  { path: '/risk-center', label: 'Risk Center', icon: ShieldAlert, badgeKey: 'openRisks' },
  { path: '/access-reviews', label: 'Access Reviews', icon: ClipboardCheck, badgeKey: 'pendingReviews' },
  { path: '/emergency-access', label: 'Emergency Access', icon: Siren, badgeKey: 'emergencyReviews' },
  { path: '/audit-trail', label: 'Audit Trail', icon: ScrollText },
  { path: '/reports', label: 'Reports', icon: BarChart3 },
];

export const bottomNav: NavItem[] = [
  { path: '/settings', label: 'Settings', icon: Settings },
  { path: '/help', label: 'Help & Documentation', icon: LifeBuoy },
  { path: '/profile', label: 'User Profile', icon: UserCircle2 },
];

export const allNav = [...mainNav, ...bottomNav];
