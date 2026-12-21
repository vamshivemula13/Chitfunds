import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  Plus,
  Download,
  Search,
  Send,
  RotateCcw,
  Check,
  X,
  Trophy,
  Banknote,
} from 'lucide-react';
import { apiRequest, downloadCsvReport } from '../lib/api.ts';
import { formatCompactINR, formatDate, formatDateTime, formatINR, MODE_LABELS } from '../types.ts';
import type { Organization } from '../types.ts';
import {
  EmptyState,
  LoadingRows,
  Modal,
  PrintableReceiptModal,
  SectionHeader,
  StatusText,
} from './UiPrimitives.tsx';

export type AdminSection =
  | 'overview'
  | 'customers'
  | 'kyc'
  | 'groups'
  | 'installments'
  | 'payments'
  | 'draws'
  | 'payouts'
  | 'fund_requests'
  | 'accounting'
  | 'reports'
  | 'compliance'
  | 'subscription'
  | 'settings'
  | 'audit';

export function AdminWorkspace({
  section,
  activeOrg,
  onOrgUpdated,
  onNavigate,
  onToast,
}: {
  section: AdminSection;
  activeOrg: Organization | null;
  onOrgUpdated: (org: Organization) => void;
  onNavigate: (s: AdminSection) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState<any>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [kycDocs, setKycDocs] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [installments, setInstallments] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [draws, setDraws] = useState<any[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [accounting, setAccounting] = useState<any>(null);
  const [compliance, setCompliance] = useState<any[]>([]);
  const [subscription, setSubscription] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [orgSettings, setOrgSettings] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [fundRequests, setFundRequests] = useState<any[]>([]);
  const [pendingRegistrations, setPendingRegistrations] = useState<any[]>([]);

  // Filters
  const [customerQuery, setCustomerQuery] = useState('');
  const [instFilter, setInstFilter] = useState('ALL');
  const [auditFilter, setAuditFilter] = useState('');
  const [acctTab, setAcctTab] = useState<'trial' | 'journals' | 'expenses'>('trial');
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'ANNUAL'>('ANNUAL');

  // Modals
  const [selectedReceipt, setSelectedReceipt] = useState<any>(null);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [editCustomer, setEditCustomer] = useState<any>(null);
  const [editCustForm, setEditCustForm] = useState({
    fullName: '',
    phone: '',
    occupation: '',
    monthlyIncomeRupees: '0',
    address: '',
    city: '',
    pincode: '',
    active: true,
    nomineeName: '',
    nomineeRelationship: 'Family',
  });
  const [previewKyc, setPreviewKyc] = useState<any>(null);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [editGroup, setEditGroup] = useState<any>(null);
  const [editGroupForm, setEditGroupForm] = useState({
    name: '',
    psoNumber: '',
    status: 'ACTIVE',
    drawMethod: 'FIXED_SEQUENCE',
    dividendEnabled: false,
    lateFeeRupees: '150',
  });
  const [productsOpen, setProductsOpen] = useState(false);
  const [productForm, setProductForm] = useState({
    name: '',
    chitValueRupees: '100000',
    memberCount: '20',
    durationMonths: '20',
    monthlyInstallmentRupees: '5000',
    commissionPct: '5',
    lateFeeRupees: '150',
    description: '',
  });
  const [enrollGroup, setEnrollGroup] = useState<any>(null);
  const [cashInst, setCashInst] = useState<any>(null);
  const [reversePay, setReversePay] = useState<any>(null);
  const [drawOpen, setDrawOpen] = useState(false);
  const [completePayout, setCompletePayout] = useState<any>(null);
  const [newExpenseOpen, setNewExpenseOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });

  // Forms
  const [custForm, setCustForm] = useState({
    fullName: '',
    email: '',
    phone: '+91 ',
    occupation: '',
    monthlyIncomeRupees: '50000',
    address: '',
    city: 'Hyderabad',
    pincode: '500038',
    panNumber: '',
    aadhaarNumber: '',
    nomineeName: '',
    nomineeRelationship: 'Spouse',
  });
  const [groupForm, setGroupForm] = useState({
    name: '',
    groupCode: '',
    psoNumber: '',
    chitValueRupees: '100000',
    memberCount: '20',
    durationMonths: '20',
    monthlyInstallmentRupees: '5000',
    commissionPct: '5',
    lateFeeRupees: '150',
    dividendEnabled: false,
    startDate: new Date().toISOString().slice(0, 10),
    monthlyDueDay: '5',
  });
  const [enrollCustomerId, setEnrollCustomerId] = useState('');
  const [cashAmount, setCashAmount] = useState('');
  const [cashDate, setCashDate] = useState(new Date().toISOString().slice(0, 10));
  const [cashRef, setCashRef] = useState('');
  const [cashRemarks, setCashRemarks] = useState('');
  const [reverseReason, setReverseReason] = useState('');
  const [drawForm, setDrawForm] = useState({ groupId: '', monthNumber: '1', drawDate: new Date().toISOString().slice(0, 10), method: 'FIXED_SEQUENCE', discountRupees: '0', notes: '' });
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutChannel, setPayoutChannel] = useState<'NEFT' | 'RTGS' | 'IMPS' | 'CHEQUE'>('NEFT');
  const [payoutDate, setPayoutDate] = useState(new Date().toISOString().slice(0, 10));
  const [expenseForm, setExpenseForm] = useState({
    category: 'OFFICE_RENT',
    description: '',
    amountRupees: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    paymentMode: 'BANK',
  });
  const [orgForm, setOrgForm] = useState<any>({});

  async function refreshAll() {
    setLoading(true);
    try {
      const [dash, custs, kycs, grps, insts, pays, recs, drws, pyos, acct, cmp, sub, aud, orgData, prods, freqs, regs] =
        await Promise.all([
          apiRequest('/dashboard/admin'),
          apiRequest<any[]>('/customers'),
          apiRequest<any[]>('/kyc'),
          apiRequest<any[]>('/chit-groups'),
          apiRequest<any[]>('/installments'),
          apiRequest<any[]>('/payments'),
          apiRequest<any[]>('/receipts'),
          apiRequest<any[]>('/draws'),
          apiRequest<any[]>('/payouts'),
          apiRequest('/accounting/overview'),
          apiRequest<any[]>('/compliance'),
          apiRequest('/subscriptions'),
          apiRequest<any[]>('/audit-logs'),
          apiRequest('/organizations/current'),
          apiRequest<any[]>('/chit-products'),
          apiRequest<any[]>('/fund-requests'),
          apiRequest<any[]>('/customers/registrations'),
        ]);
      setDashboard(dash);
      setCustomers(custs);
      setKycDocs(kycs);
      setGroups(grps);
      setInstallments(insts);
      setPayments(pays);
      setReceipts(recs);
      setDraws(drws);
      setPayouts(pyos);
      setAccounting(acct);
      setCompliance(cmp);
      setSubscription(sub);
      setAuditLogs(aud);
      setOrgSettings(orgData);
      setProducts(prods);
      setFundRequests(freqs);
      setPendingRegistrations(regs);
      if (orgData?.organization) {
        setOrgForm({
          name: orgData.organization.name,
          legalName: orgData.organization.legalName,
          foremanName: orgData.organization.foremanName,
          foremanRegistrationNo: orgData.organization.foremanRegistrationNo,
          gstin: orgData.organization.gstin,
          phone: orgData.organization.phone,
          email: orgData.organization.email,
          address: orgData.organization.address,
          city: orgData.organization.city,
          district: orgData.organization.district,
          pincode: orgData.organization.pincode,
          bankName: orgData.organization.bankName,
          ifscCode: orgData.organization.ifscCode,
          receiptPrefix: orgData.settings?.receiptPrefix || 'CC',
          defaultCommissionPct: String(orgData.settings?.defaultCommissionPct ?? 5),
        });
      }
      if (grps.length > 0 && !drawForm.groupId) {
        setDrawForm((prev) => ({ ...prev, groupId: grps[0].id, monthNumber: String(grps[0].currentMonth) }));
      }
    } catch (err: any) {
      onToast('error', err.message || 'Unable to load workspace data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll();
  }, [activeOrg?.id]);

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/customers', {
        method: 'POST',
        body: JSON.stringify({
          ...custForm,
          monthlyIncomeRupees: Number(custForm.monthlyIncomeRupees) || 0,
        }),
      });
      onToast('success', `Registered ${custForm.fullName}.`);
      setNewCustomerOpen(false);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleReviewKyc(id: string, status: 'VERIFIED' | 'REJECTED') {
    try {
      await apiRequest(`/kyc/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onToast('success', `KYC document marked ${status.toLowerCase()}.`);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/chit-groups', {
        method: 'POST',
        body: JSON.stringify({
          ...groupForm,
          chitValueRupees: Number(groupForm.chitValueRupees),
          memberCount: Number(groupForm.memberCount),
          durationMonths: Number(groupForm.durationMonths),
          monthlyInstallmentRupees: Number(groupForm.monthlyInstallmentRupees),
          commissionPct: Number(groupForm.commissionPct),
          lateFeeRupees: Number(groupForm.lateFeeRupees),
          monthlyDueDay: Number(groupForm.monthlyDueDay),
        }),
      });
      onToast('success', `Created chit group ${groupForm.groupCode}.`);
      setNewGroupOpen(false);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleEnrollCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!enrollGroup || !enrollCustomerId) return;
    try {
      await apiRequest(`/chit-groups/${enrollGroup.id}/enroll`, {
        method: 'POST',
        body: JSON.stringify({ customerId: enrollCustomerId }),
      });
      onToast('success', 'Customer enrolled and installment schedule generated.');
      setEnrollGroup(null);
      setEnrollCustomerId('');
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleCashCollection(e: React.FormEvent) {
    e.preventDefault();
    if (!cashInst) return;
    try {
      const res = await apiRequest('/collections/cash', {
        method: 'POST',
        body: JSON.stringify({
          installmentId: cashInst.id,
          amountRupees: Number(cashAmount),
          paymentDate: cashDate,
          referenceNo: cashRef || undefined,
          remarks: cashRemarks || undefined,
        }),
      });
      onToast('success', `Receipt ${res.receipt.receiptNumber} generated.`);
      setCashInst(null);
      setCashRef('');
      setCashRemarks('');
      await refreshAll();
      setSelectedReceipt(res.receipt);
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleReversePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!reversePay) return;
    try {
      await apiRequest(`/payments/${reversePay.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason }),
      });
      onToast('success', 'Payment reversed with offsetting double-entry journal.');
      setReversePay(null);
      setReverseReason('');
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleRunDraw(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest('/draws/run', {
        method: 'POST',
        body: JSON.stringify({
          groupId: drawForm.groupId,
          monthNumber: Number(drawForm.monthNumber),
          drawDate: drawForm.drawDate,
          method: drawForm.method,
          discountRupees: Number(drawForm.discountRupees) || 0,
          notes: drawForm.notes,
        }),
      });
      onToast('success', `Draw completed. Winner: ${res.draw.winnerCustomerName} (Ticket #${res.draw.winnerTicketNumber}).`);
      setDrawOpen(false);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function openEditCustomer(c: any) {
    try {
      const detail = await apiRequest(`/customers/${c.id}`);
      setEditCustomer(detail);
      setEditCustForm({
        fullName: detail.fullName || '',
        phone: detail.phone || '',
        occupation: detail.occupation || '',
        monthlyIncomeRupees: String((detail.monthlyIncomePaise || 0) / 100),
        address: detail.address || '',
        city: detail.city || '',
        pincode: detail.pincode || '',
        active: Boolean(detail.active),
        nomineeName: detail.nominees?.[0]?.name || '',
        nomineeRelationship: detail.nominees?.[0]?.relationship || 'Family',
      });
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleUpdateCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!editCustomer) return;
    try {
      await apiRequest(`/customers/${editCustomer.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...editCustForm,
          monthlyIncomeRupees: Number(editCustForm.monthlyIncomeRupees) || 0,
        }),
      });
      onToast('success', `Updated ${editCustForm.fullName}.`);
      setEditCustomer(null);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handlePreviewKyc(id: string) {
    try {
      const file = await apiRequest(`/kyc/${id}/file`);
      setPreviewKyc(file);
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleUpdateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!editGroup) return;
    try {
      await apiRequest(`/chit-groups/${editGroup.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...editGroupForm,
          lateFeeRupees: Number(editGroupForm.lateFeeRupees) || 0,
        }),
      });
      onToast('success', `Updated ${editGroup.groupCode}.`);
      setEditGroup(null);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/chit-products', {
        method: 'POST',
        body: JSON.stringify({
          ...productForm,
          chitValueRupees: Number(productForm.chitValueRupees),
          memberCount: Number(productForm.memberCount),
          durationMonths: Number(productForm.durationMonths),
          monthlyInstallmentRupees: Number(productForm.monthlyInstallmentRupees),
          commissionPct: Number(productForm.commissionPct),
          lateFeeRupees: Number(productForm.lateFeeRupees),
        }),
      });
      onToast('success', `Created chit product ${productForm.name}.`);
      setProductForm({ ...productForm, name: '', description: '' });
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleToggleProduct(p: any) {
    try {
      await apiRequest(`/chit-products/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !p.active }),
      });
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleAssessOverdue() {
    try {
      const res = await apiRequest<{ updatedCount: number; totalLateFeesPaise: number }>('/installments/assess-overdue', {
        method: 'POST',
      });
      onToast('success', `Assessed ${res.updatedCount} overdue installments (late fees: ${formatINR(res.totalLateFeesPaise)}).`);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleReviewFundRequest(id: string, status: 'APPROVED' | 'REJECTED' | 'FULFILLED') {
    try {
      await apiRequest(`/fund-requests/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onToast('success', `Fund request marked ${status.toLowerCase()}.`);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleReviewRegistration(id: string, status: 'APPROVED' | 'REJECTED') {
    try {
      await apiRequest(`/customers/${id}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onToast('success', `Customer registration ${status.toLowerCase()}.`);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(pwdForm),
      });
      onToast('success', 'Password changed successfully.');
      setPwdOpen(false);
      setPwdForm({ currentPassword: '', newPassword: '' });
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleApprovePayout(id: string) {
    try {
      await apiRequest(`/payouts/${id}/approve`, { method: 'POST' });
      onToast('success', 'Payout approved and ready for bank transfer.');
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleCompletePayout(e: React.FormEvent) {
    e.preventDefault();
    if (!completePayout) return;
    try {
      await apiRequest(`/payouts/${completePayout.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          transferReference: payoutRef,
          paymentChannel: payoutChannel,
          payoutDate,
        }),
      });
      onToast('success', 'Payout marked completed and double-entry posted.');
      setCompletePayout(null);
      setPayoutRef('');
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          ...expenseForm,
          amountRupees: Number(expenseForm.amountRupees),
        }),
      });
      onToast('success', 'Expense recorded and posted to general ledger.');
      setNewExpenseOpen(false);
      setExpenseForm({ ...expenseForm, description: '', amountRupees: '' });
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleSaveOrg(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest('/organizations/current', {
        method: 'PUT',
        body: JSON.stringify({
          ...orgForm,
          defaultCommissionPct: Number(orgForm.defaultCommissionPct),
        }),
      });
      onOrgUpdated(res.organization);
      onToast('success', 'Organization profile and settings updated.');
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleSendReminders() {
    try {
      const res = await apiRequest('/notifications/reminders', { method: 'POST' });
      onToast('info', `Queued ${res.sentCount} reminders via ${res.adapter}.`);
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleChangePlan(planCode: 'STARTER' | 'GROWTH' | 'ENTERPRISE') {
    try {
      await apiRequest('/subscriptions/change', {
        method: 'POST',
        body: JSON.stringify({ planCode, billingCycle }),
      });
      onToast('success', `Subscription updated to ${planCode} (${billingCycle.toLowerCase()}).`);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleUpdateCompliance(id: string, status: 'PENDING' | 'SUBMITTED' | 'VERIFIED') {
    try {
      await apiRequest(`/compliance/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onToast('success', `Compliance status set to ${status.toLowerCase()}.`);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  async function handleCsv(type: 'collections' | 'dues' | 'ledger' | 'profit-loss' | 'balance-sheet') {
    try {
      await downloadCsvReport(type);
      onToast('success', `Exported ${type} CSV report.`);
    } catch (err: any) {
      onToast('error', err.message);
    }
  }

  if (loading) {
    return (
      <div>
        <SectionHeader title="Loading organization workspace" description="Fetching isolated tenant records." />
        <LoadingRows rows={6} />
      </div>
    );
  }

  const filteredCustomers = customers.filter((c) => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      c.fullName.toLowerCase().includes(q) ||
      c.customerCode.toLowerCase().includes(q) ||
      c.phone.includes(q) ||
      c.email.toLowerCase().includes(q)
    );
  });

  const filteredInstallments = installments.filter((i) =>
    instFilter === 'ALL' ? true : i.status === instFilter,
  );

  const filteredAudit = auditLogs.filter((a) => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      a.action.toLowerCase().includes(q) ||
      a.details.toLowerCase().includes(q) ||
      a.actorName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* 1. OVERVIEW */}
      {section === 'overview' && (
        <>
          <SectionHeader
            title="Organizer Dashboard"
            description={`${activeOrg?.name} · ${activeOrg?.city}, ${activeOrg?.state} · Foreman Reg: ${activeOrg?.foremanRegistrationNo}`}
            actions={
              <>
                <button
                  type="button"
                  onClick={handleSendReminders}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send Reminders
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('installments')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  Record Cash Collection
                </button>
              </>
            }
          />

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Active Chit Value', value: formatCompactINR(dashboard?.kpis.totalChitValuePaise ?? 0), sub: `${dashboard?.kpis.activeChitGroups ?? 0} active groups` },
              { label: 'Total Collected', value: formatCompactINR(dashboard?.kpis.totalCollectedPaise ?? 0), sub: dashboard?.kpis.balancedLedger ? 'Trial balance matched' : 'Check ledger' },
              { label: 'Pending & Overdue', value: formatCompactINR((dashboard?.kpis.pendingAmountPaise ?? 0) + (dashboard?.kpis.overdueAmountPaise ?? 0)), sub: `${dashboard?.kpis.overdueInstallmentsCount ?? 0} overdue dues` },
              { label: 'Customers & Payouts', value: String(dashboard?.kpis.totalCustomers ?? 0), sub: `${dashboard?.kpis.pendingPayoutsCount ?? 0} payouts awaiting` },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500">{kpi.label}</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1.5">{kpi.value}</p>
                <p className="text-xs text-slate-500 mt-1">{kpi.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 font-display">Monthly Collections (Cash vs Online)</h2>
                  <p className="text-xs text-slate-500">INR values aggregated from verified payment entries</p>
                </div>
              </div>
              <div className="h-64 w-full">
                {dashboard?.collectionSeries?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dashboard.collectionSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v / 1000}k`} />
                      <Tooltip formatter={(val: any) => [`₹${Number(val).toLocaleString('en-IN')}`, '']} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="online" name="Online UPI" fill="#0f4c5c" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="cash" name="Cash Counter" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    Record your first collection to view trend analytics.
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 font-display">Recent Verified Payments</h2>
                <button type="button" onClick={() => onNavigate('payments')} className="text-xs text-brand-800 hover:underline">
                  View all
                </button>
              </div>
              <div className="divide-y divide-slate-100 flex-1">
                {(dashboard?.recentPayments || []).slice(0, 6).map((p: any) => (
                  <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{p.customerName}</p>
                      <p className="text-xs text-slate-500 font-mono">
                        {p.groupCode} · {MODE_LABELS[p.mode] || p.mode}
                      </p>
                    </div>
                    <span className="text-sm font-mono tabular-nums font-medium text-slate-900 shrink-0">
                      {formatINR(p.amountPaise)}
                    </span>
                  </div>
                ))}
                {(dashboard?.recentPayments || []).length === 0 && (
                  <p className="p-6 text-xs text-slate-500">No payments recorded yet in this organization.</p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-5 py-3.5 text-xs text-amber-900">
            Regulatory readiness notice: Sandbox mode is active for {activeOrg?.name}. Live collection settlement
            remains disabled until organizer registration, Prior Sanction Order, and bank security requirements under
            the Chit Funds Act, 1982 and Telangana Rules are verified by qualified legal counsel.
          </div>
        </>
      )}

      {/* 2. CUSTOMERS */}
      {section === 'customers' && (
        <>
          <SectionHeader
            title="Customers"
            description="Manage subscribers scoped strictly to this organization."
            actions={
              <button
                type="button"
                onClick={() => setNewCustomerOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Customer
              </button>
            }
          />
          {pendingRegistrations.length > 0 && (
            <div className="bg-white border border-amber-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-amber-900 font-display">
                    Pending &amp; Rejected Account Registrations ({pendingRegistrations.length})
                  </h3>
                  <p className="text-xs text-amber-800">
                    Inspect uploaded photograph and Aadhaar (front &amp; back) or PAN before approving access.
                  </p>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {pendingRegistrations.map((reg) => (
                  <div key={reg.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      {reg.photoDataUrl ? (
                        <img
                          src={reg.photoDataUrl}
                          alt={reg.fullName}
                          className="w-12 h-12 rounded-md object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-md bg-slate-100 border border-slate-200 shrink-0" />
                      )}
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{reg.fullName}</p>
                          <StatusText status={reg.approvalStatus} />
                        </div>
                        <p className="text-xs font-mono text-slate-600 mt-0.5">
                          {reg.phone} · {reg.city} · PAN: {reg.panMasked} · Aadhaar: {reg.aadhaarMasked}
                        </p>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {(reg.kycDocuments || []).map((doc: any) => (
                            <button
                              key={doc.id}
                              type="button"
                              onClick={() => doc.hasFile && handlePreviewKyc(doc.id)}
                              className="px-2 py-0.5 text-[11px] font-medium text-brand-800 bg-brand-50 border border-brand-800/20 rounded hover:bg-brand-100"
                            >
                              View {doc.docType.replace('_', ' ')}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {reg.approvalStatus === 'PENDING' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleReviewRegistration(reg.id, 'APPROVED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
                          >
                            <Check className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewRegistration(reg.id, 'REJECTED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50"
                          >
                            <X className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleReviewRegistration(reg.id, 'APPROVED')}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                        >
                          Re-Approve
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={customerQuery}
              onChange={(e) => setCustomerQuery(e.target.value)}
              placeholder="Search name, code, phone, email..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-md"
            />
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Code</th>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-left px-4 py-3 font-medium">Contact</th>
                  <th className="text-left px-4 py-3 font-medium">PAN / Aadhaar</th>
                  <th className="text-right px-4 py-3 font-medium">Groups</th>
                  <th className="text-left px-4 py-3 font-medium">KYC</th>
                  <th className="text-right px-4 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{c.customerCode}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{c.fullName}</p>
                      <p className="text-xs text-slate-500">{c.occupation || c.city}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-mono text-slate-700">{c.phone}</p>
                      <p className="text-slate-500">{c.email}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {c.panMasked} · {c.aadhaarMasked}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{c.enrolledGroupsCount}</td>
                    <td className="px-4 py-3"><StatusText status={c.kycStatus} /></td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEditCustomer(c)}
                        className="text-xs font-medium text-brand-800 hover:underline"
                      >
                        View / Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 3. KYC */}
      {section === 'kyc' && (
        <>
          <SectionHeader title="Customer KYC Management" description="Review masked identity proofs uploaded by subscribers." />
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-left px-4 py-3 font-medium">Type</th>
                  <th className="text-left px-4 py-3 font-medium">Masked Number</th>
                  <th className="text-left px-4 py-3 font-medium">File</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {kycDocs.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{d.customerName}</p>
                      <p className="text-xs font-mono text-slate-500">{d.customerCode}</p>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{d.docType}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{d.documentNumberMasked}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {d.fileName}
                      {d.hasFile && (
                        <button
                          type="button"
                          onClick={() => handlePreviewKyc(d.id)}
                          className="ml-2 text-brand-800 hover:underline font-medium"
                        >
                          View
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3"><StatusText status={d.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {d.status === 'PENDING' ? (
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleReviewKyc(d.id, 'VERIFIED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-50"
                          >
                            <Check className="w-3 h-3" /> Verify
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewKyc(d.id, 'REJECTED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50"
                          >
                            <X className="w-3 h-3" /> Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Reviewed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 4. CHIT GROUPS */}
      {section === 'groups' && (
        <>
          <SectionHeader
            title="Chit Groups"
            description="Configure monthly chit schemes, enroll subscribers, and auto-generate installment schedules."
            actions={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setProductsOpen(true)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Chit Products ({products.length})
                </button>
                <button
                  type="button"
                  onClick={() => setNewGroupOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Chit Group
                </button>
              </div>
            }
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {groups.map((g) => (
              <div key={g.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-slate-500">
                      {g.groupCode} · PSO: {g.psoNumber}
                    </p>
                    <h3 className="text-base font-semibold text-slate-900 font-display mt-0.5">{g.name}</h3>
                  </div>
                  <StatusText status={g.status} />
                </div>
                <div className="grid grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
                  <div>
                    <p className="text-slate-500">Chit Value</p>
                    <p className="font-mono tabular-nums font-medium mt-0.5">{formatCompactINR(g.chitValuePaise)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Installment</p>
                    <p className="font-mono tabular-nums font-medium mt-0.5">{formatINR(g.monthlyInstallmentPaise)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Seats</p>
                    <p className="font-mono tabular-nums font-medium mt-0.5">{g.enrolledCount}/{g.memberCount}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Month</p>
                    <p className="font-mono tabular-nums font-medium mt-0.5">{g.currentMonth}/{g.durationMonths}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2 text-xs">
                  <span className="text-slate-500">
                    Collected: <strong className="font-mono tabular-nums text-slate-800">{formatINR(g.collectedPaise)}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditGroup(g);
                        setEditGroupForm({
                          name: g.name,
                          psoNumber: g.psoNumber || '',
                          status: g.status,
                          drawMethod: g.drawMethod || 'FIXED_SEQUENCE',
                          dividendEnabled: Boolean(g.dividendEnabled),
                          lateFeeRupees: String((g.lateFeePaise || 0) / 100),
                        });
                      }}
                      className="px-3 py-1.5 font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEnrollGroup(g); setEnrollCustomerId(customers[0]?.id || ''); }}
                      className="px-3 py-1.5 font-medium text-brand-800 border border-brand-800/30 rounded-md hover:bg-brand-50"
                    >
                      Enroll Member
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* 5. INSTALLMENTS & CASH COLLECTION */}
      {section === 'installments' && (
        <>
          <SectionHeader
            title="Installments & Cash Collection"
            description="Track scheduled, overdue, and settled installments. Cash collections auto-post receipts and double-entry journals."
            actions={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleAssessOverdue}
                  className="px-3.5 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100"
                >
                  Assess Overdue &amp; Late Fees
                </button>
                <button
                  type="button"
                  onClick={() => handleCsv('dues')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Pending Dues CSV
                </button>
              </div>
            }
          />
          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit">
            {['ALL', 'OVERDUE', 'DUE', 'PARTIAL', 'PAID', 'UPCOMING'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setInstFilter(s)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  instFilter === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-left px-4 py-3 font-medium">Group / Month</th>
                  <th className="text-left px-4 py-3 font-medium">Due Date</th>
                  <th className="text-right px-4 py-3 font-medium">Net Due</th>
                  <th className="text-right px-4 py-3 font-medium">Paid</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInstallments.slice(0, 60).map((i) => (
                  <tr key={i.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">{i.customerName}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {i.groupCode} · M{i.monthNumber} · #{i.ticketNumber}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDate(i.dueDate)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(i.netDuePaise)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{formatINR(i.paidPaise)}</td>
                    <td className="px-4 py-3"><StatusText status={i.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {i.status !== 'PAID' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCashInst(i);
                            setCashAmount(((i.netDuePaise - i.paidPaise) / 100).toFixed(2));
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                        >
                          Collect Cash
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Paid</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 6. PAYMENTS & RECEIPTS */}
      {section === 'payments' && (
        <>
          <SectionHeader
            title="Payments & Receipts"
            description="Verified cash and online collections. Incorrect entries are reversed with audit trails — never deleted."
            actions={
              <button
                type="button"
                onClick={() => handleCsv('collections')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" />
                Export Collections CSV
              </button>
            }
          />
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Receipt</th>
                  <th className="text-left px-4 py-3 font-medium">Customer</th>
                  <th className="text-left px-4 py-3 font-medium">Mode</th>
                  <th className="text-right px-4 py-3 font-medium">Amount</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => {
                  const rec = receipts.find((r) => r.paymentId === p.id);
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDate(p.paymentDate)}</td>
                      <td className="px-4 py-3 font-mono text-xs">{p.receiptNumber || '—'}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{p.customerName}</p>
                        <p className="text-xs font-mono text-slate-500">{p.groupCode}</p>
                      </td>
                      <td className="px-4 py-3 text-xs">{MODE_LABELS[p.mode] || p.mode}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatINR(p.amountPaise)}</td>
                      <td className="px-4 py-3"><StatusText status={p.status} /></td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {rec && (
                          <button
                            type="button"
                            onClick={() => setSelectedReceipt(rec)}
                            className="text-xs font-medium text-brand-800 hover:underline"
                          >
                            Receipt
                          </button>
                        )}
                        {p.status === 'VERIFIED' && (
                          <button
                            type="button"
                            onClick={() => { setReversePay(p); setReverseReason(''); }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline"
                          >
                            <RotateCcw className="w-3 h-3" /> Reverse
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 7. DRAWS */}
      {section === 'draws' && (
        <>
          <SectionHeader
            title="Monthly Draws & Winners"
            description="Execute fixed-sequence monthly winner selection and automatically stage net payouts after foreman commission."
            actions={
              <button
                type="button"
                onClick={() => setDrawOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
              >
                <Trophy className="w-3.5 h-3.5" />
                Run Monthly Draw
              </button>
            }
          />
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Group</th>
                  <th className="text-left px-4 py-3 font-medium">Month</th>
                  <th className="text-left px-4 py-3 font-medium">Draw Date</th>
                  <th className="text-left px-4 py-3 font-medium">Winner</th>
                  <th className="text-right px-4 py-3 font-medium">Commission</th>
                  <th className="text-right px-4 py-3 font-medium">Net Payout</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {draws.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3 font-mono text-xs">{d.groupCode}</td>
                    <td className="px-4 py-3 font-mono text-xs">M{d.monthNumber}</td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDate(d.drawDate)}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {d.winnerCustomerName} <span className="font-mono text-xs text-slate-500">(#{d.winnerTicketNumber})</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{formatINR(d.commissionPaise)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatINR(d.netPayoutPaise)}</td>
                    <td className="px-4 py-3"><StatusText status={d.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 8. PAYOUTS */}
      {section === 'payouts' && (
        <>
          <SectionHeader title="Payout Management" description="Two-step payout approval and bank disbursement with automatic double-entry commission posting." />
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Winner</th>
                  <th className="text-left px-4 py-3 font-medium">Group / Month</th>
                  <th className="text-right px-4 py-3 font-medium">Gross</th>
                  <th className="text-right px-4 py-3 font-medium">Commission</th>
                  <th className="text-right px-4 py-3 font-medium">Net Payout</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">{p.customerName}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{p.groupCode} · M{p.monthNumber}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(p.grossAmountPaise)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{formatINR(p.commissionDeductedPaise)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatINR(p.netPayoutPaise)}</td>
                    <td className="px-4 py-3"><StatusText status={p.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {p.status === 'PENDING_APPROVAL' && (
                        <button
                          type="button"
                          onClick={() => handleApprovePayout(p.id)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                        >
                          Approve
                        </button>
                      )}
                      {p.status === 'APPROVED' && (
                        <button
                          type="button"
                          onClick={() => setCompletePayout(p)}
                          className="px-3 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-200 rounded-md hover:bg-emerald-50"
                        >
                          Mark Paid
                        </button>
                      )}
                      {p.status === 'COMPLETED' && (
                        <span className="font-mono text-xs text-slate-500">{p.transferReference}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* 8B. NEXT-MONTH FUND REQUESTS */}
      {section === 'fund_requests' && (
        <>
          <SectionHeader
            title="Customer Next-Month Fund Requests"
            description="Review subscribers requesting next-month chit funds across your groups."
          />
          {fundRequests.length === 0 ? (
            <EmptyState
              title="No fund requests yet"
              description="When customers request next-month funds from their enrolled chit groups, their details appear here."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Customer</th>
                    <th className="text-left px-4 py-3 font-medium">Chit Group &amp; Ticket</th>
                    <th className="text-left px-4 py-3 font-medium">Target Month</th>
                    <th className="text-right px-4 py-3 font-medium">Requested Amount</th>
                    <th className="text-left px-4 py-3 font-medium">Reason &amp; Urgency</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                    <th className="text-right px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fundRequests.map((fr) => (
                    <tr key={fr.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{fr.customerName}</p>
                        <p className="text-xs font-mono text-slate-500">
                          {fr.customerCode} · {fr.customerPhone}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs font-medium text-slate-900">
                          {fr.groupCode} · Ticket #{fr.ticketNumber}
                        </p>
                        <p className="text-xs text-slate-500">{fr.groupName}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">Month {fr.targetMonth}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                        {formatINR(fr.requestedAmountPaise)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 max-w-xs">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold mr-1.5 ${
                            fr.urgency === 'URGENT' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {fr.urgency}
                        </span>
                        {fr.reason}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText status={fr.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {fr.status === 'PENDING' && (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleReviewFundRequest(fr.id, 'APPROVED')}
                              className="px-2.5 py-1 text-xs font-medium text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-50"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReviewFundRequest(fr.id, 'REJECTED')}
                              className="px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                        {fr.status === 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => handleReviewFundRequest(fr.id, 'FULFILLED')}
                            className="px-2.5 py-1 text-xs font-medium text-brand-800 border border-brand-800/30 rounded hover:bg-brand-50"
                          >
                            Mark Fulfilled
                          </button>
                        )}
                        {(fr.status === 'REJECTED' || fr.status === 'FULFILLED') && (
                          <span className="text-xs text-slate-400">Closed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* 9. ACCOUNTING & EXPENSES */}
      {section === 'accounting' && (
        <>
          <SectionHeader
            title="Double-Entry Accounting"
            description="Every financial event posts balanced debit and credit lines (Total Debit = Total Credit)."
            actions={
              <>
                <button
                  type="button"
                  onClick={() => handleCsv('ledger')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Ledger CSV
                </button>
                <button
                  type="button"
                  onClick={() => setNewExpenseOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Record Expense
                </button>
              </>
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Total Debits</p>
              <p className="text-xl font-semibold font-mono tabular-nums mt-1">
                {formatINR(accounting?.trialBalance?.totalDebitPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Total Credits</p>
              <p className="text-xl font-semibold font-mono tabular-nums mt-1">
                {formatINR(accounting?.trialBalance?.totalCreditPaise ?? 0)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Net Operating Profit</p>
              <p className="text-xl font-semibold font-mono tabular-nums mt-1">
                {formatINR(accounting?.trialBalance?.pnl?.netProfitPaise ?? 0)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit">
            {[
              { id: 'trial', label: 'Trial Balance' },
              { id: 'journals', label: 'Journal Entries' },
              { id: 'expenses', label: 'Expenses' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setAcctTab(t.id as any)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
                  acctTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {acctTab === 'trial' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Code</th>
                    <th className="text-left px-4 py-3 font-medium">Account</th>
                    <th className="text-left px-4 py-3 font-medium">Type</th>
                    <th className="text-right px-4 py-3 font-medium">Debit</th>
                    <th className="text-right px-4 py-3 font-medium">Credit</th>
                    <th className="text-right px-4 py-3 font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(accounting?.trialBalance?.rows || []).map((r: any) => (
                    <tr key={r.accountId}>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{r.code}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{r.name}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{r.type}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.debitPaise)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(r.creditPaise)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium">{formatINR(r.balancePaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {acctTab === 'journals' && (
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
              {(accounting?.journalEntries || []).slice(0, 30).map((j: any) => (
                <div key={j.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono font-semibold text-slate-900">
                      {j.entryNumber} · {formatDate(j.entryDate)} · {j.referenceType}
                    </span>
                    <span className="font-mono tabular-nums text-emerald-700">
                      Dr/Cr {formatINR(j.totalDebitPaise)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700">{j.description}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs font-mono text-slate-500">
                    {j.lines.map((l: any) => (
                      <div key={l.id} className="flex justify-between">
                        <span>{l.accountCode} {l.accountName}</span>
                        <span className="tabular-nums">
                          {l.debitPaise > 0 ? `Dr ${formatINR(l.debitPaise)}` : `Cr ${formatINR(l.creditPaise)}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {acctTab === 'expenses' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Date</th>
                    <th className="text-left px-4 py-3 font-medium">Category</th>
                    <th className="text-left px-4 py-3 font-medium">Description</th>
                    <th className="text-left px-4 py-3 font-medium">Mode</th>
                    <th className="text-right px-4 py-3 font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(accounting?.expenses || []).map((e: any) => (
                    <tr key={e.id}>
                      <td className="px-4 py-3 font-mono text-xs">{formatDate(e.expenseDate)}</td>
                      <td className="px-4 py-3 text-xs">{e.category.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-3 text-slate-900">{e.description}</td>
                      <td className="px-4 py-3 text-xs">{e.paymentMode}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatINR(e.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* 10. REPORTS */}
      {section === 'reports' && (
        <>
          <SectionHeader
            title="Reports & Financial Exports"
            description="Download live CSV/Excel-compatible statements generated from isolated tenant records."
          />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { type: 'collections' as const, title: 'Monthly Collections Report', desc: 'All cash and verified online receipts with dates and references.' },
              { type: 'dues' as const, title: 'Pending & Overdue Dues', desc: 'Actionable member installment balances by chit group and ticket.' },
              { type: 'ledger' as const, title: 'General Journal Ledger', desc: 'Complete double-entry debit and credit audit export for accounting review.' },
              { type: 'profit-loss' as const, title: 'Profit & Loss Statement', desc: 'Commission income vs operating expenses from posted ledger accounts.' },
              { type: 'balance-sheet' as const, title: 'Balance Sheet Summary', desc: 'Closing asset, liability, and equity balances across tenant books.' },
            ].map((r) => (
              <div key={r.type} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 font-display">{r.title}</h3>
                  <p className="text-xs text-slate-500 mt-1">{r.desc}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCsv(r.type)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
              </div>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">Chit Group Utilization</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dashboard?.groupSeries || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="groupCode" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v / 1000}k`} />
                  <Tooltip formatter={(val: any) => [`₹${Number(val).toLocaleString('en-IN')}`, '']} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="chitValueRupees" name="Target Chit Value" fill="#cbd5e1" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="collectedRupees" name="Collected So Far" fill="#0f4c5c" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}

      {/* 11. COMPLIANCE */}
      {section === 'compliance' && (
        <>
          <SectionHeader
            title="Compliance & Regulatory Workflow"
            description="Track Chit Funds Act, 1982 and Telangana Chit Fund Rules documentation prior to live collection."
          />
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
            {compliance.map((c) => (
              <div key={c.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-mono text-slate-500">
                    {c.code} · {c.authority}
                  </p>
                  <h3 className="text-sm font-semibold text-slate-900 mt-0.5">{c.title}</h3>
                  <p className="text-xs text-slate-500 mt-1">{c.notes}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <StatusText status={c.status} />
                  <select
                    value={c.status}
                    onChange={(e) => handleUpdateCompliance(c.id, e.target.value as any)}
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                  >
                    <option value="PENDING">Pending</option>
                    <option value="SUBMITTED">Submitted</option>
                    <option value="VERIFIED">Verified</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* 12. SUBSCRIPTION */}
      {section === 'subscription' && (
        <>
          <SectionHeader
            title="SaaS Subscription"
            description={`Current plan: ${subscription?.current?.planCode || 'STARTER'} (${subscription?.current?.billingCycle || 'MONTHLY'}) · Usage: ${subscription?.usage?.activeGroups ?? 0} groups, ${subscription?.usage?.totalCustomers ?? 0} customers`}
          />
          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg w-fit">
            {(['MONTHLY', 'ANNUAL'] as const).map((cycle) => (
              <button
                key={cycle}
                type="button"
                onClick={() => setBillingCycle(cycle)}
                className={`px-4 py-1.5 text-xs font-medium rounded-md ${
                  billingCycle === cycle ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {cycle === 'MONTHLY' ? 'Monthly Billing' : 'Annual Billing (Save ~16%)'}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(subscription?.plans || []).map((plan: any) => {
              const isCurrent = subscription?.current?.planCode === plan.code;
              const price = billingCycle === 'ANNUAL' ? plan.annualPricePaise : plan.monthlyPricePaise;
              return (
                <div
                  key={plan.id}
                  className={`bg-white border rounded-lg p-6 flex flex-col justify-between gap-5 ${
                    isCurrent ? 'border-brand-800' : 'border-slate-200'
                  }`}
                >
                  <div>
                    <h3 className="text-lg font-semibold text-slate-900 font-display">{plan.name}</h3>
                    <p className="text-xs text-slate-500 mt-1">{plan.targetAudience}</p>
                    <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-4">
                      {formatINR(price)}
                      <span className="text-xs font-sans font-normal text-slate-500">
                        /{billingCycle === 'ANNUAL' ? 'year' : 'month'}
                      </span>
                    </p>
                    <ul className="mt-4 space-y-2 text-xs text-slate-600">
                      {plan.features.map((f: string) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-brand-800 mt-0.5 shrink-0" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    disabled={isCurrent}
                    onClick={() => handleChangePlan(plan.code)}
                    className={`w-full py-2 text-xs font-medium rounded-md ${
                      isCurrent
                        ? 'bg-slate-100 text-slate-500 cursor-default'
                        : 'bg-brand-800 text-white hover:bg-brand-900'
                    }`}
                  >
                    {isCurrent ? 'Current Plan' : `Switch to ${plan.name}`}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* 13. SETTINGS */}
      {section === 'settings' && (
        <>
          <SectionHeader
            title="Organization Profile & Settings"
            description="Update foreman registration details, receipt prefix, and bank metadata."
            actions={
              <button
                type="button"
                onClick={() => setPwdOpen(true)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Change Admin Password
              </button>
            }
          />
          <form onSubmit={handleSaveOrg} className="bg-white border border-slate-200 rounded-lg p-6 max-w-2xl space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Organization Name</label>
                <input value={orgForm.name || ''} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Foreman Name</label>
                <input value={orgForm.foremanName || ''} onChange={(e) => setOrgForm({ ...orgForm, foremanName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Foreman Registration No.</label>
                <input value={orgForm.foremanRegistrationNo || ''} onChange={(e) => setOrgForm({ ...orgForm, foremanRegistrationNo: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
                <input value={orgForm.gstin || ''} onChange={(e) => setOrgForm({ ...orgForm, gstin: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Receipt Prefix</label>
                <input value={orgForm.receiptPrefix || ''} onChange={(e) => setOrgForm({ ...orgForm, receiptPrefix: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Default Commission %</label>
                <input type="number" step="0.5" min="0" max="10" value={orgForm.defaultCommissionPct || '5'} onChange={(e) => setOrgForm({ ...orgForm, defaultCommissionPct: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Registered Office Address</label>
              <input value={orgForm.address || ''} onChange={(e) => setOrgForm({ ...orgForm, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
            </div>
            <div className="pt-2">
              <button type="submit" className="px-5 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900">
                Save Organization Settings
              </button>
            </div>
          </form>
        </>
      )}

      {/* 14. AUDIT LOGS */}
      {section === 'audit' && (
        <>
          <SectionHeader title="Audit Logs" description="Immutable security and financial activity log scoped to this organization." />
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              placeholder="Filter action, actor, or details..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-md"
            />
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Timestamp</th>
                  <th className="text-left px-4 py-3 font-medium">Actor</th>
                  <th className="text-left px-4 py-3 font-medium">Action</th>
                  <th className="text-left px-4 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAudit.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums whitespace-nowrap">{formatDateTime(a.createdAt)}</td>
                    <td className="px-4 py-2.5 text-xs">
                      <span className="font-medium text-slate-900">{a.actorName}</span> · <span className="text-slate-500">{a.actorRole}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-brand-800 whitespace-nowrap">{a.action}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{a.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ---------------- MODALS ---------------- */}
      <Modal open={newCustomerOpen} title="Register Customer" onClose={() => setNewCustomerOpen(false)}>
        <form onSubmit={handleCreateCustomer} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required placeholder="Full Name" value={custForm.fullName} onChange={(e) => setCustForm({ ...custForm, fullName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required type="email" placeholder="Email" value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required placeholder="Phone" value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input placeholder="Occupation" value={custForm.occupation} onChange={(e) => setCustForm({ ...custForm, occupation: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input placeholder="PAN (Stored Masked)" value={custForm.panNumber} onChange={(e) => setCustForm({ ...custForm, panNumber: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input placeholder="Aadhaar (Stored Masked)" value={custForm.aadhaarNumber} onChange={(e) => setCustForm({ ...custForm, aadhaarNumber: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          </div>
          <input required placeholder="Address" value={custForm.address} onChange={(e) => setCustForm({ ...custForm, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <input placeholder="Nominee Name" value={custForm.nomineeName} onChange={(e) => setCustForm({ ...custForm, nomineeName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input placeholder="Relationship" value={custForm.nomineeRelationship} onChange={(e) => setCustForm({ ...custForm, nomineeRelationship: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewCustomerOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Register</button>
          </div>
        </form>
      </Modal>

      <Modal open={newGroupOpen} title="Create Chit Group" onClose={() => setNewGroupOpen(false)}>
        <form onSubmit={handleCreateGroup} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Group Name" value={groupForm.name} onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })} className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required placeholder="Group Code (e.g., SLN-2026-C3)" value={groupForm.groupCode} onChange={(e) => setGroupForm({ ...groupForm, groupCode: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input placeholder="PSO Number" value={groupForm.psoNumber} onChange={(e) => setGroupForm({ ...groupForm, psoNumber: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="number" placeholder="Chit Value (INR)" value={groupForm.chitValueRupees} onChange={(e) => setGroupForm({ ...groupForm, chitValueRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="number" placeholder="Monthly Installment" value={groupForm.monthlyInstallmentRupees} onChange={(e) => setGroupForm({ ...groupForm, monthlyInstallmentRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="number" placeholder="Members" value={groupForm.memberCount} onChange={(e) => setGroupForm({ ...groupForm, memberCount: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="number" placeholder="Duration (Months)" value={groupForm.durationMonths} onChange={(e) => setGroupForm({ ...groupForm, durationMonths: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="date" value={groupForm.startDate} onChange={(e) => setGroupForm({ ...groupForm, startDate: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="number" min="1" max="28" placeholder="Due Day" value={groupForm.monthlyDueDay} onChange={(e) => setGroupForm({ ...groupForm, monthlyDueDay: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
            <input type="checkbox" checked={groupForm.dividendEnabled} onChange={(e) => setGroupForm({ ...groupForm, dividendEnabled: e.target.checked })} />
            Enable monthly dividend distribution adjustment
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewGroupOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Create Group</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(enrollGroup)} title={`Enroll Customer — ${enrollGroup?.groupCode || ''}`} onClose={() => setEnrollGroup(null)}>
        <form onSubmit={handleEnrollCustomer} className="space-y-4">
          <select required value={enrollCustomerId} onChange={(e) => setEnrollCustomerId(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.fullName} ({c.customerCode})</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEnrollGroup(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Assign Ticket & Generate Schedule</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(cashInst)} title="Record Cash Collection" subtitle={cashInst ? `${cashInst.customerName} · ${cashInst.groupCode} Month ${cashInst.monthNumber}` : ''} onClose={() => setCashInst(null)}>
        <form onSubmit={handleCashCollection} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Amount (INR)</label>
            <input required type="number" step="0.01" value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Date</label>
              <input required type="date" value={cashDate} onChange={(e) => setCashDate(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Slip / Ref No.</label>
              <input value={cashRef} onChange={(e) => setCashRef(e.target.value)} placeholder="Auto if blank" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
            <input value={cashRemarks} onChange={(e) => setCashRemarks(e.target.value)} placeholder="Collected at office counter" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCashInst(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Post Payment & Issue Receipt</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(reversePay)} title="Reverse Payment" subtitle="Creates an offsetting reversal journal entry; preserves audit history." onClose={() => setReversePay(null)}>
        <form onSubmit={handleReversePayment} className="space-y-4">
          <p className="text-xs text-slate-600">
            Reversing <strong className="font-mono">{reversePay?.receiptNumber}</strong> ({formatINR(reversePay?.amountPaise ?? 0)}).
          </p>
          <input required minLength={5} placeholder="Mandatory reversal reason" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReversePay(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800">Confirm Reversal</button>
          </div>
        </form>
      </Modal>

      <Modal open={drawOpen} title="Run Monthly Draw / Auction" onClose={() => setDrawOpen(false)}>
        <form onSubmit={handleRunDraw} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Chit Group</label>
            <select required value={drawForm.groupId} onChange={(e) => setDrawForm({ ...drawForm, groupId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.groupCode} — {g.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Draw Method</label>
              <select value={drawForm.method} onChange={(e) => setDrawForm({ ...drawForm, method: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
                <option value="FIXED_SEQUENCE">Fixed Sequence</option>
                <option value="AUCTION_APPROVED">Auction Bid</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bid Discount (INR)</label>
              <input type="number" min="0" step="100" value={drawForm.discountRupees} onChange={(e) => setDrawForm({ ...drawForm, discountRupees: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Month Number</label>
              <input required type="number" min="1" value={drawForm.monthNumber} onChange={(e) => setDrawForm({ ...drawForm, monthNumber: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Draw Date</label>
              <input required type="date" value={drawForm.drawDate} onChange={(e) => setDrawForm({ ...drawForm, drawDate: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            </div>
          </div>
          <input placeholder="Draw notes / minutes reference" value={drawForm.notes} onChange={(e) => setDrawForm({ ...drawForm, notes: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDrawOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Select Winner &amp; Stage Payout</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(completePayout)} title="Complete Bank Payout" onClose={() => setCompletePayout(null)}>
        <form onSubmit={handleCompletePayout} className="space-y-3">
          <p className="text-xs text-slate-600">
            Net disbursement: <strong className="font-mono">{formatINR(completePayout?.netPayoutPaise ?? 0)}</strong>
          </p>
          <input required placeholder="UTR / Transfer Reference" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <select value={payoutChannel} onChange={(e) => setPayoutChannel(e.target.value as any)} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
              <option value="NEFT">NEFT</option>
              <option value="RTGS">RTGS</option>
              <option value="IMPS">IMPS</option>
              <option value="CHEQUE">Cheque</option>
            </select>
            <input required type="date" value={payoutDate} onChange={(e) => setPayoutDate(e.target.value)} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCompletePayout(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Complete & Post Ledger</button>
          </div>
        </form>
      </Modal>

      <Modal open={newExpenseOpen} title="Record Operating Expense" onClose={() => setNewExpenseOpen(false)}>
        <form onSubmit={handleAddExpense} className="space-y-3">
          <select value={expenseForm.category} onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
            <option value="OFFICE_RENT">Office Rent</option>
            <option value="COMPLIANCE_FEE">Compliance Fee</option>
            <option value="LEGAL">Legal & Audit</option>
            <option value="SOFTWARE">Software</option>
            <option value="UTILITIES">Utilities</option>
            <option value="PRINTING">Printing</option>
            <option value="OTHER">Other</option>
          </select>
          <input required placeholder="Description" value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="grid grid-cols-3 gap-3">
            <input required type="number" step="0.01" placeholder="INR" value={expenseForm.amountRupees} onChange={(e) => setExpenseForm({ ...expenseForm, amountRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required type="date" value={expenseForm.expenseDate} onChange={(e) => setExpenseForm({ ...expenseForm, expenseDate: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <select value={expenseForm.paymentMode} onChange={(e) => setExpenseForm({ ...expenseForm, paymentMode: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
              <option value="BANK">Bank</option>
              <option value="CASH">Cash</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewExpenseOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Post Expense</button>
          </div>
        </form>
      </Modal>

      <PrintableReceiptModal receipt={selectedReceipt} organization={activeOrg} onClose={() => setSelectedReceipt(null)} />

      {/* Customer Detail & Edit Modal */}
      <Modal open={Boolean(editCustomer)} title={`Customer · ${editCustomer?.customerCode || ''}`} onClose={() => setEditCustomer(null)}>
        <form onSubmit={handleUpdateCustomer} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required placeholder="Full Name" value={editCustForm.fullName} onChange={(e) => setEditCustForm({ ...editCustForm, fullName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required placeholder="Phone" value={editCustForm.phone} onChange={(e) => setEditCustForm({ ...editCustForm, phone: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input placeholder="Occupation" value={editCustForm.occupation} onChange={(e) => setEditCustForm({ ...editCustForm, occupation: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input type="number" placeholder="Monthly Income (INR)" value={editCustForm.monthlyIncomeRupees} onChange={(e) => setEditCustForm({ ...editCustForm, monthlyIncomeRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            <input required placeholder="City" value={editCustForm.city} onChange={(e) => setEditCustForm({ ...editCustForm, city: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required placeholder="Pincode" value={editCustForm.pincode} onChange={(e) => setEditCustForm({ ...editCustForm, pincode: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          </div>
          <input required placeholder="Address" value={editCustForm.address} onChange={(e) => setEditCustForm({ ...editCustForm, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input placeholder="Nominee Name" value={editCustForm.nomineeName} onChange={(e) => setEditCustForm({ ...editCustForm, nomineeName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input placeholder="Relationship" value={editCustForm.nomineeRelationship} onChange={(e) => setEditCustForm({ ...editCustForm, nomineeRelationship: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={editCustForm.active} onChange={(e) => setEditCustForm({ ...editCustForm, active: e.target.checked })} />
            Active customer account
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditCustomer(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Save Changes</button>
          </div>
        </form>
      </Modal>

      {/* Edit Chit Group Modal */}
      <Modal open={Boolean(editGroup)} title={`Edit Group · ${editGroup?.groupCode || ''}`} onClose={() => setEditGroup(null)}>
        <form onSubmit={handleUpdateGroup} className="space-y-3">
          <input required placeholder="Group Name" value={editGroupForm.name} onChange={(e) => setEditGroupForm({ ...editGroupForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <input placeholder="PSO Number" value={editGroupForm.psoNumber} onChange={(e) => setEditGroupForm({ ...editGroupForm, psoNumber: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <select value={editGroupForm.status} onChange={(e) => setEditGroupForm({ ...editGroupForm, status: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="COMPLETED">Completed</option>
              <option value="CLOSED">Closed</option>
            </select>
            <select value={editGroupForm.drawMethod} onChange={(e) => setEditGroupForm({ ...editGroupForm, drawMethod: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white">
              <option value="FIXED_SEQUENCE">Fixed Sequence</option>
              <option value="AUCTION_APPROVED">Auction Bid</option>
            </select>
            <input type="number" min="0" placeholder="Late Fee (INR)" value={editGroupForm.lateFeeRupees} onChange={(e) => setEditGroupForm({ ...editGroupForm, lateFeeRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={editGroupForm.dividendEnabled} onChange={(e) => setEditGroupForm({ ...editGroupForm, dividendEnabled: e.target.checked })} />
            Enable dividend distribution on auction discount
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditGroup(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Save Group</button>
          </div>
        </form>
      </Modal>

      {/* Chit Products Modal */}
      <Modal open={productsOpen} title="Chit Product Templates" onClose={() => setProductsOpen(false)}>
        <div className="space-y-4">
          <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-md">
            {products.map((p) => (
              <div key={p.id} className="px-3 py-2 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-slate-900">{p.name}</p>
                  <p className="text-slate-500 font-mono">{formatCompactINR(p.chitValuePaise)} · {p.memberCount}m · {formatINR(p.monthlyInstallmentPaise)}/mo</p>
                </div>
                <button type="button" onClick={() => handleToggleProduct(p)} className={`px-2 py-1 rounded border text-[11px] ${p.active ? 'border-emerald-200 text-emerald-700 bg-emerald-50' : 'border-slate-200 text-slate-500'}`}>
                  {p.active ? 'Active' : 'Inactive'}
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={handleCreateProduct} className="space-y-2.5 pt-2 border-t border-slate-200">
            <p className="text-xs font-semibold text-slate-700">Add New Product Template</p>
            <input required placeholder="Product Name (e.g., Gold 5L 25M)" value={productForm.name} onChange={(e) => setProductForm({ ...productForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <div className="grid grid-cols-2 gap-2">
              <input required type="number" placeholder="Chit Value (INR)" value={productForm.chitValueRupees} onChange={(e) => setProductForm({ ...productForm, chitValueRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              <input required type="number" placeholder="Monthly (INR)" value={productForm.monthlyInstallmentRupees} onChange={(e) => setProductForm({ ...productForm, monthlyInstallmentRupees: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              <input required type="number" placeholder="Members" value={productForm.memberCount} onChange={(e) => setProductForm({ ...productForm, memberCount: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
              <input required type="number" placeholder="Months" value={productForm.durationMonths} onChange={(e) => setProductForm({ ...productForm, durationMonths: e.target.value })} className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Create Product</button>
            </div>
          </form>
        </div>
      </Modal>

      {/* KYC File Preview Modal */}
      <Modal open={Boolean(previewKyc)} title={previewKyc?.fileName || 'KYC Document'} onClose={() => setPreviewKyc(null)}>
        {previewKyc?.mimeType?.startsWith('image/') ? (
          <img src={previewKyc.fileDataUrl} alt={previewKyc.fileName} className="max-h-96 mx-auto rounded border border-slate-200" />
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">Document ready ({previewKyc?.mimeType}).</p>
            <a href={previewKyc?.fileDataUrl} download={previewKyc?.fileName} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">
              <Download className="w-3.5 h-3.5" /> Download File
            </a>
          </div>
        )}
      </Modal>

      {/* Change Admin Password Modal */}
      <Modal open={pwdOpen} title="Change Admin Password" onClose={() => setPwdOpen(false)}>
        <form onSubmit={handleChangePassword} className="space-y-3">
          <input type="password" required placeholder="Current Password" value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <input type="password" required minLength={8} placeholder="New Password (min 8 chars)" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPwdOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md">Update Password</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
