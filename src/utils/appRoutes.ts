import type { AdminSubTab, CustomerTab } from '../types/store';

export const NAVIGATE_EVENT = 'scanpay:navigate';

export function normalizePathname(pathname: string): string {
  const clean = pathname.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return clean || '/';
}

export function isAdminPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return normalized === '/admin' || normalized.startsWith('/admin/');
}

export function parseCustomerTabFromPath(pathname: string): CustomerTab {
  const normalized = normalizePathname(pathname);
  if (normalized === '/cart') return 'cart';
  if (normalized === '/catalog') return 'catalog';
  if (normalized === '/receipts') return 'receipts';
  return 'scanner';
}

export function customerTabToPath(tab: CustomerTab): string {
  if (tab === 'cart') return '/cart';
  if (tab === 'catalog') return '/catalog';
  if (tab === 'receipts') return '/receipts';
  return '/';
}

export function parseAdminSubTabFromPath(pathname: string): AdminSubTab {
  const normalized = normalizePathname(pathname);
  if (normalized === '/admin/ai-studio') return 'aiStudio';
  if (normalized === '/admin/promos') return 'promos';
  if (normalized === '/admin/orders') return 'orders';
  if (normalized === '/admin/roles') return 'roles';
  if (normalized === '/admin/audit') return 'audit';
  return 'products';
}

export function adminSubTabToPath(subTab: AdminSubTab): string {
  if (subTab === 'aiStudio') return '/admin/ai-studio';
  if (subTab === 'promos') return '/admin/promos';
  if (subTab === 'orders') return '/admin/orders';
  if (subTab === 'roles') return '/admin/roles';
  if (subTab === 'audit') return '/admin/audit';
  return '/admin';
}

export function navigateToPath(targetPath: string, replace = false): void {
  if (typeof window === 'undefined') return;
  const normalizedTarget = normalizePathname(targetPath);
  const current = normalizePathname(window.location.pathname);
  if (normalizedTarget !== current) {
    if (replace) {
      window.history.replaceState(null, '', normalizedTarget);
    } else {
      window.history.pushState(null, '', normalizedTarget);
    }
  }
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: normalizedTarget }));
}
