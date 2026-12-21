import React, { useEffect, useState } from 'react';
import { ArrowRight, Building2, UserCheck, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AuthSession } from '../types.ts';

type AuthMode = 'login' | 'register_admin' | 'register_customer' | 'forgot' | 'reset';

interface PublicOrg {
  id: string;
  code: string;
  name: string;
  city: string;
  state: string;
}

export function AuthScreen({
  onAuthenticated,
  onToast,
}: {
  onAuthenticated: (session: AuthSession) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicOrgs, setPublicOrgs] = useState<PublicOrg[]>([]);

  // Shared form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('+91 ');
  const [city, setCity] = useState('Hyderabad');

  // Admin specific
  const [organizationName, setOrganizationName] = useState('');
  const [district, setDistrict] = useState('Hyderabad');
  const [foremanRegNo, setForemanRegNo] = useState('');

  // Customer specific
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [occupation, setOccupation] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    apiRequest<PublicOrg[]>('/public/organizations')
      .then((orgs) => {
        setPublicOrgs(orgs);
        if (orgs.length > 0 && !selectedTenantId) setSelectedTenantId(orgs[0].id);
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const session = await apiRequest<AuthSession>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthenticated(session);
        onToast('success', `Welcome back, ${session.user.fullName}.`);
      } else if (mode === 'register_admin') {
        const session = await apiRequest<AuthSession>('/auth/register-admin', {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            email,
            phone,
            password,
            organizationName,
            city,
            district,
            foremanRegistrationNo: foremanRegNo || undefined,
          }),
        });
        onAuthenticated(session);
        onToast('success', `Workspace created for ${organizationName}.`);
      } else if (mode === 'register_customer') {
        const session = await apiRequest<AuthSession>('/auth/register-customer', {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            email,
            phone,
            password,
            tenantId: selectedTenantId,
            city,
            occupation: occupation || 'Subscriber',
          }),
        });
        onAuthenticated(session);
        onToast('success', 'Customer account created.');
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ resetToken?: string }>('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        if (res?.resetToken) {
          setResetToken(res.resetToken);
          onToast('info', 'Reset token generated (auto-filled for dev mode). Enter your new password.');
        } else {
          onToast('info', 'If an account exists, reset instructions were generated.');
        }
        setMode('reset');
      } else if (mode === 'reset') {
        await apiRequest('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, newPassword }),
        });
        onToast('success', 'Password updated. Please sign in with your new password.');
        setPassword('');
        setNewPassword('');
        setResetToken('');
        setMode('login');
      }
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  async function quickDemoSignIn(demoEmail: string, demoPassword: string) {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError(null);
    setBusy(true);
    try {
      const session = await apiRequest<AuthSession>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: demoEmail, password: demoPassword }),
      });
      onAuthenticated(session);
      onToast('success', `Signed in as ${session.user.fullName}.`);
    } catch (err: any) {
      setError(err.message || 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white">
      {/* Left Institutional Visual Column */}
      <div className="relative hidden lg:flex lg:col-span-5 bg-slate-900 overflow-hidden flex-col justify-between p-10">
        <img
          src="/src/assets/images/auth_telangana_office_1797844313634.jpg"
          alt="Modern chit fund advisory office in Hyderabad, Telangana"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-80"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-900/45 to-slate-900/50" />

        <div className="relative z-10">
          <span className="text-xl font-semibold tracking-tight text-white font-display">
            ChitConnect
          </span>
        </div>

        <div className="relative z-10 space-y-5 max-w-md">
          <h1 className="text-3xl font-semibold text-white font-display leading-tight">
            Structured chit fund operations for independent organizers in Telangana.
          </h1>
          <p className="text-sm text-slate-200 leading-relaxed">
            Isolated multi-tenant workspaces, verified cash and online collections, fixed-sequence monthly draws,
            payout approvals, and balanced double-entry accounting under one roof.
          </p>
          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-white/15 text-xs text-slate-200">
            <div>
              <p className="font-mono text-white font-medium">2 Business Roles</p>
              <p className="text-slate-300 mt-0.5">Admin and Customer</p>
            </div>
            <div>
              <p className="font-mono text-white font-medium">DECIMAL(19,2)</p>
              <p className="text-slate-300 mt-0.5">Exact double-entry books</p>
            </div>
          </div>
          <p className="text-[11px] text-slate-300/90 leading-relaxed pt-1">
            Sandbox environment active. Live collection requires verified registration under the Chit Funds Act, 1982
            and applicable Telangana rules.
          </p>
        </div>
      </div>

      {/* Right Auth Workspace Column */}
      <div className="lg:col-span-7 flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-20 bg-slate-50">
        <div className="w-full max-w-md mx-auto">
          <div className="lg:hidden mb-8">
            <span className="text-xl font-semibold tracking-tight text-slate-900 font-display">
              ChitConnect
            </span>
          </div>

          <div className="mb-6">
            <h2 className="text-2xl font-semibold text-slate-900 font-display tracking-tight">
              {mode === 'login' && 'Sign in to your workspace'}
              {mode === 'register_admin' && 'Register an organizer workspace'}
              {mode === 'register_customer' && 'Create a subscriber account'}
              {mode === 'forgot' && 'Reset your password'}
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {mode === 'login' && 'Access your isolated organizer ledger or subscriber portal.'}
              {mode === 'register_admin' && 'Launch a dedicated multi-tenant workspace as an Admin organizer.'}
              {mode === 'register_customer' && 'Enroll in chit groups offered by a registered organizer.'}
              {mode === 'forgot' && 'Enter your email to receive reset instructions via the dev adapter.'}
            </p>
          </div>

          {/* Interactive segmented mode tabs */}
          {mode !== 'forgot' && (
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg mb-6">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(null); }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register_admin'); setError(null); }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register_admin' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Organizer
              </button>
              <button
                type="button"
                onClick={() => { setMode('register_customer'); setError(null); }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register_customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Customer
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            {error && (
              <div className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
                {error}
              </div>
            )}

            {(mode === 'register_admin' || mode === 'register_customer') && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter full name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                />
              </div>
            )}

            {mode === 'register_admin' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Organization Name</label>
                  <input
                    type="text"
                    required
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="e.g., Deccan Heritage Chit Funds"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">District</label>
                    <input
                      type="text"
                      required
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Foreman Registration No. (Optional)
                  </label>
                  <input
                    type="text"
                    value={foremanRegNo}
                    onChange={(e) => setForemanRegNo(e.target.value)}
                    placeholder="TG-HYD-CF-2026-..."
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                  />
                </div>
              </>
            )}

            {mode === 'register_customer' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Select Organizer</label>
                  <select
                    required
                    value={selectedTenantId}
                    onChange={(e) => setSelectedTenantId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                  >
                    {publicOrgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name} ({org.city})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Occupation</label>
                    <input
                      type="text"
                      value={occupation}
                      onChange={(e) => setOccupation(e.target.value)}
                      placeholder="e.g., Business"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                    />
                  </div>
                </div>
              </>
            )}

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.in"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                />
              </div>
            )}

            {(mode === 'register_admin' || mode === 'register_customer') && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                />
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reset Token</label>
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset token"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">New Password (min 8 chars)</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                  />
                </div>
              </>
            )}

            {mode !== 'forgot' && mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">Password</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('forgot')}
                      className="text-xs text-brand-800 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-700/20 focus:border-brand-700"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900 disabled:opacity-60 transition-colors"
            >
              {busy
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'forgot'
                    ? 'Generate Reset Token'
                    : mode === 'reset'
                      ? 'Update Password'
                      : 'Create Account'}
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>

            {(mode === 'forgot' || mode === 'reset') && (
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full text-xs text-slate-600 hover:text-slate-900 pt-1"
              >
                Back to sign in
              </button>
            )}
          </form>

          {/* Sandbox Demo Workspaces for immediate evaluation of tenant isolation */}
          {mode === 'login' && (
            <div className="mt-6 space-y-2.5">
              <p className="text-xs font-medium text-slate-500">
                Explore seeded sandbox workspaces (multi-tenant isolation check)
              </p>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => quickDemoSignIn('admin@lakshmichits.in', 'ChitAdmin@2026')}
                  className="flex items-center justify-between px-3.5 py-2.5 bg-white border border-slate-200 rounded-md hover:border-brand-700 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Building2 className="w-4 h-4 text-brand-800 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        Admin A · Sri Lakshmi Narasimha Chits
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">Hyderabad · admin@lakshmichits.in</p>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-brand-800 shrink-0 ml-2">Open</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => quickDemoSignIn('admin@kakatiyachits.in', 'ChitAdmin@2026')}
                  className="flex items-center justify-between px-3.5 py-2.5 bg-white border border-slate-200 rounded-md hover:border-brand-700 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        Admin B · Kakatiya Heritage Chits
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">Warangal (isolated) · admin@kakatiyachits.in</p>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-slate-700 shrink-0 ml-2">Open</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => quickDemoSignIn('priya.reddy@example.in', 'ChitCust@2026')}
                  className="flex items-center justify-between px-3.5 py-2.5 bg-white border border-slate-200 rounded-md hover:border-brand-700 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        Customer · Priya Reddy Nallamala
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">Multi-org member · priya.reddy@example.in</p>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-700 shrink-0 ml-2">Open</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
