import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  ShieldCheck,
  Layers,
  CalendarClock,
  Receipt,
  Trophy,
  Landmark,
  Banknote,
  BookOpen,
  BarChart3,
  Scale,
  CreditCard,
  Settings,
  ScrollText,
  Bell,
  LogOut,
  Menu,
  X,
  Building2,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AdminWorkspace } from './components/AdminViews.tsx';
import type { AdminSection } from './components/AdminViews.tsx';
import { CustomerWorkspace } from './components/CustomerViews.tsx';
import type { CustomerSection } from './components/CustomerViews.tsx';
import { ToastStack } from './components/UiPrimitives.tsx';
import type { ToastMessage } from './components/UiPrimitives.tsx';
import { apiRequest, clearApiSession, getRefreshToken, setApiSession } from './lib/api.ts';
import type { AuthSession, Organization } from './types.ts';

const ADMIN_NAV: Array<{ id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'kyc', label: 'KYC Review', icon: ShieldCheck },
  { id: 'groups', label: 'Chit Groups', icon: Layers },
  { id: 'installments', label: 'Installments', icon: CalendarClock },
  { id: 'payments', label: 'Payments', icon: Receipt },
  { id: 'draws', label: 'Monthly Draws', icon: Trophy },
  { id: 'payouts', label: 'Payouts', icon: Landmark },
  { id: 'fund_requests', label: 'Fund Requests', icon: Banknote },
  { id: 'accounting', label: 'Accounting', icon: BookOpen },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'compliance', label: 'Compliance', icon: Scale },
  { id: 'subscription', label: 'Subscription', icon: CreditCard },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'audit', label: 'Audit Logs', icon: ScrollText },
];

const CUSTOMER_NAV: Array<{ id: CustomerSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'groups', label: 'Chit Groups', icon: Layers },
  { id: 'installments', label: 'Installments', icon: CalendarClock },
  { id: 'payments', label: 'Payments & Receipts', icon: Receipt },
  { id: 'draws', label: 'Draw Results', icon: Trophy },
  { id: 'payouts', label: 'Payout Status', icon: Landmark },
  { id: 'kyc', label: 'Profile & KYC', icon: ShieldCheck },
  { id: 'notifications', label: 'Notifications', icon: Bell },
];

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [adminSection, setAdminSection] = useState<AdminSection>('overview');
  const [customerSection, setCustomerSection] = useState<CustomerSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  function pushToast(kind: 'success' | 'error' | 'info', text: string) {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }

  function handleAuthenticated(nextSession: AuthSession) {
    setApiSession({
      accessToken: nextSession.accessToken,
      refreshToken: nextSession.refreshToken,
      activeTenantId: nextSession.activeTenantId,
    });
    setSession(nextSession);
    setAdminSection('overview');
    setCustomerSection('overview');
  }

  async function handleLogout() {
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: getRefreshToken() }),
      });
    } catch {
      // Proceed to clear local session memory
    }
    clearApiSession();
    setSession(null);
    pushToast('info', 'Signed out securely.');
  }

  async function handleSwitchOrg(tenantId: string) {
    if (!session || tenantId === session.activeTenantId) return;
    try {
      const res = await apiRequest<{ activeTenantId: string; organization: Organization; accessToken: string }>(
        '/organizations/switch',
        {
          method: 'POST',
          body: JSON.stringify({ tenantId }),
        },
      );
      setApiSession({ accessToken: res.accessToken, activeTenantId: res.activeTenantId });
      setSession({ ...session, activeTenantId: res.activeTenantId, accessToken: res.accessToken });
      pushToast('success', `Switched workspace to ${res.organization.name}.`);
    } catch (err: any) {
      pushToast('error', err.message || 'Unable to switch organization.');
    }
  }

  if (!session) {
    return (
      <>
        <AuthScreen onAuthenticated={handleAuthenticated} onToast={pushToast} />
        <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const activeOrg = session.organizations.find((o) => o.id === session.activeTenantId) || session.organizations[0] || null;
  const isAdmin = session.user.role === 'ADMIN';
  const navItems = isAdmin ? ADMIN_NAV : CUSTOMER_NAV;
  const activeSection = isAdmin ? adminSection : customerSection;
  const activeLabel = navItems.find((n) => n.id === activeSection)?.label || 'Dashboard';

  function selectNav(id: string) {
    if (isAdmin) setAdminSection(id as AdminSection);
    else setCustomerSection(id as CustomerSection);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen no-print">
        <div className="h-16 px-5 flex items-center border-b border-slate-200">
          <span className="text-lg font-semibold tracking-tight text-slate-900 font-display whitespace-nowrap">
            ChitConnect
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectNav(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-brand-50 text-brand-900 font-medium'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand-800' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {session.user.avatarUrl ? (
              <img
                src={session.user.avatarUrl}
                alt={session.user.fullName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                {session.user.fullName.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-900 truncate">{session.user.fullName}</p>
              <p className="text-[11px] text-slate-500">{isAdmin ? 'Admin · Organizer' : 'Customer'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:bg-slate-50 hover:text-slate-900"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-semibold text-slate-900 font-display">ChitConnect</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectNav(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md ${
                      active ? 'bg-brand-50 text-brand-900 font-medium' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span>{activeOrg?.name || 'Workspace'}</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-medium text-slate-900">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {session.organizations.length > 1 && (
              <div className="flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-slate-400 hidden sm:block" />
                <select
                  value={session.activeTenantId}
                  onChange={(e) => handleSwitchOrg(e.target.value)}
                  className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-800 max-w-[200px]"
                  aria-label="Switch organization workspace"
                >
                  {session.organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name} ({org.city})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-8 max-w-[1400px] w-full mx-auto">
          {isAdmin ? (
            <AdminWorkspace
              section={adminSection}
              activeOrg={activeOrg}
              onOrgUpdated={(updated) => {
                setSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        organizations: prev.organizations.map((o) =>
                          o.id === updated.id ? updated : o,
                        ),
                      }
                    : prev,
                );
              }}
              onNavigate={setAdminSection}
              onToast={pushToast}
            />
          ) : (
            <CustomerWorkspace
              section={customerSection}
              activeOrg={activeOrg}
              onNavigate={setCustomerSection}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
