import React, { useEffect, useState } from 'react';
import { CreditCard, Download, FileUp, Trophy, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatDate, formatINR, MODE_LABELS } from '../types.ts';
import type { Organization } from '../types.ts';
import {
  EmptyState,
  LoadingRows,
  Modal,
  PrintableReceiptModal,
  SectionHeader,
  StatusText,
} from './UiPrimitives.tsx';

export type CustomerSection =
  | 'overview'
  | 'groups'
  | 'installments'
  | 'payments'
  | 'draws'
  | 'payouts'
  | 'kyc'
  | 'notifications';

export function CustomerWorkspace({
  section,
  activeOrg,
  onNavigate,
  onToast,
}: {
  section: CustomerSection;
  activeOrg: Organization | null;
  onNavigate: (s: CustomerSection) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState<any>(null);
  const [groups, setGroups] = useState<any[]>([]);
  const [installments, setInstallments] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [draws, setDraws] = useState<any[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [kycDocs, setKycDocs] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [fundRequests, setFundRequests] = useState<any[]>([]);
  const [selectedReceipt, setSelectedReceipt] = useState<any>(null);
  const [fundReqGroup, setFundReqGroup] = useState<any>(null);
  const [fundReqForm, setFundReqForm] = useState({
    targetMonth: '1',
    requestedAmountRupees: '',
    urgency: 'NORMAL' as 'NORMAL' | 'URGENT',
    reason: '',
  });

  // Payment checkout sandbox modal
  const [checkoutInst, setCheckoutInst] = useState<any>(null);
  const [orderInfo, setOrderInfo] = useState<any>(null);
  const [payingBusy, setPayingBusy] = useState(false);

  // KYC upload form
  const [kycModalOpen, setKycModalOpen] = useState(false);
  const [kycType, setKycType] = useState('AADHAAR');
  const [kycNumber, setKycNumber] = useState('');
  const [kycFileName, setKycFileName] = useState('');
  const [kycFileDataUrl, setKycFileDataUrl] = useState<string | undefined>(undefined);
  const [previewKyc, setPreviewKyc] = useState<any>(null);

  // Profile & password modals
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    phone: '',
    occupation: '',
    address: '',
    city: '',
    pincode: '',
    nomineeName: '',
    nomineeRelationship: '',
  });
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });

  async function refreshAll() {
    setLoading(true);
    try {
      const [dash, grps, insts, pays, recs, drws, pyos, kycs, ntfs, freqs] = await Promise.all([
        apiRequest('/dashboard/customer'),
        apiRequest<any[]>('/chit-groups'),
        apiRequest<any[]>('/installments'),
        apiRequest<any[]>('/payments'),
        apiRequest<any[]>('/receipts'),
        apiRequest<any[]>('/draws'),
        apiRequest<any[]>('/payouts'),
        apiRequest<any[]>('/kyc'),
        apiRequest<any[]>('/notifications'),
        apiRequest<any[]>('/fund-requests'),
      ]);
      setDashboard(dash);
      setGroups(grps);
      setInstallments(insts);
      setPayments(pays);
      setReceipts(recs);
      setDraws(drws);
      setPayouts(pyos);
      setKycDocs(kycs);
      setNotifications(ntfs);
      setFundRequests(freqs);
      if (dash?.profile) {
        setProfileForm({
          fullName: dash.profile.fullName || '',
          phone: dash.profile.phone || '',
          occupation: dash.profile.occupation || '',
          address: dash.profile.address || '',
          city: dash.profile.city || '',
          pincode: dash.profile.pincode || '',
          nomineeName: dash.nominees?.[0]?.name || '',
          nomineeRelationship: dash.nominees?.[0]?.relationship || 'Family',
        });
      }
    } catch (err: any) {
      onToast('error', err.message || 'Unable to load customer data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshAll();
  }, [activeOrg?.id]);

  async function openOnlineCheckout(inst: any) {
    setCheckoutInst(inst);
    setOrderInfo(null);
    setPayingBusy(true);
    try {
      const res = await apiRequest('/payments/orders', {
        method: 'POST',
        body: JSON.stringify({ installmentId: inst.id }),
      });
      if (res.mode === 'RAZORPAY_LIVE') {
        const RazorpayCtor = (window as any).Razorpay;
        if (!RazorpayCtor) {
          onToast('error', 'Razorpay Checkout script failed to load.');
          setCheckoutInst(null);
          return;
        }
        setCheckoutInst(null);
        const rzp = new RazorpayCtor({
          key: res.keyId,
          amount: res.order.amountPaise,
          currency: 'INR',
          name: activeOrg?.name || 'ChitConnect',
          description: `${inst.groupCode} · Month ${inst.monthNumber} · Ticket #${inst.ticketNumber}`,
          order_id: res.order.orderId,
          prefill: res.prefill,
          theme: { color: '#0f4c5c' },
          handler: async (rzpRes: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              const verified = await apiRequest('/payments/verify', {
                method: 'POST',
                body: JSON.stringify({
                  orderId: rzpRes.razorpay_order_id,
                  gatewayPaymentId: rzpRes.razorpay_payment_id,
                  signature: rzpRes.razorpay_signature,
                }),
              });
              onToast('success', `Payment verified. Receipt ${verified.receipt.receiptNumber} generated.`);
              await refreshAll();
              setSelectedReceipt(verified.receipt);
            } catch (err: any) {
              onToast('error', err.message || 'Payment verification failed.');
            }
          },
          modal: {
            ondismiss: () => setPayingBusy(false),
          },
        });
        rzp.open();
        return;
      }
      setOrderInfo(res);
    } catch (err: any) {
      onToast('error', err.message || 'Unable to initialize payment order.');
      setCheckoutInst(null);
    } finally {
      setPayingBusy(false);
    }
  }

  async function completeSandboxPayment(simulateFailure: boolean) {
    if (!orderInfo) return;
    setPayingBusy(true);
    try {
      const res = await apiRequest('/payments/verify', {
        method: 'POST',
        body: JSON.stringify({
          orderId: orderInfo.order.orderId,
          gatewayPaymentId: orderInfo.sandboxCheckout.suggestedPaymentId,
          signature: orderInfo.sandboxCheckout.validTestSignature,
          simulateFailure,
        }),
      });
      onToast('success', `Payment verified. Receipt ${res.receipt.receiptNumber} issued.`);
      setCheckoutInst(null);
      setOrderInfo(null);
      await refreshAll();
      setSelectedReceipt(res.receipt);
    } catch (err: any) {
      onToast('error', err.message || 'Payment verification failed.');
      setCheckoutInst(null);
      setOrderInfo(null);
      await refreshAll();
    } finally {
      setPayingBusy(false);
    }
  }

  async function handleJoinGroup(groupId: string) {
    try {
      await apiRequest(`/chit-groups/${groupId}/enroll`, { method: 'POST' });
      onToast('success', 'Enrolled in chit group and installment schedule generated.');
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message || 'Unable to join chit group.');
    }
  }

  function handleKycFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) {
      onToast('error', 'KYC file must be 1.5 MB or smaller.');
      return;
    }
    setKycFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setKycFileDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleKycUpload(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/kyc', {
        method: 'POST',
        body: JSON.stringify({
          docType: kycType,
          documentNumber: kycNumber,
          fileName: kycFileName || `${kycType.toLowerCase()}_upload.pdf`,
          fileDataUrl: kycFileDataUrl,
        }),
      });
      onToast('success', 'KYC document submitted for organizer verification.');
      setKycModalOpen(false);
      setKycNumber('');
      setKycFileName('');
      setKycFileDataUrl(undefined);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message || 'Failed to upload KYC document.');
    }
  }

  async function handlePreviewKyc(id: string) {
    try {
      const file = await apiRequest(`/kyc/${id}/file`);
      setPreviewKyc(file);
    } catch (err: any) {
      onToast('error', err.message || 'Unable to load KYC document preview.');
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/profile', {
        method: 'PUT',
        body: JSON.stringify(profileForm),
      });
      onToast('success', 'Profile and nominee updated.');
      setProfileOpen(false);
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message || 'Unable to update profile.');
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
      onToast('error', err.message || 'Unable to change password.');
    }
  }

  async function handleSubmitFundRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!fundReqGroup) return;
    try {
      await apiRequest('/fund-requests', {
        method: 'POST',
        body: JSON.stringify({
          groupId: fundReqGroup.id,
          targetMonth: Number(fundReqForm.targetMonth),
          requestedAmountRupees: Number(fundReqForm.requestedAmountRupees) || undefined,
          urgency: fundReqForm.urgency,
          reason: fundReqForm.reason,
        }),
      });
      onToast('success', `Next-month fund request submitted for ${fundReqGroup.groupCode}.`);
      setFundReqGroup(null);
      setFundReqForm({ targetMonth: '1', requestedAmountRupees: '', urgency: 'NORMAL', reason: '' });
      await refreshAll();
    } catch (err: any) {
      onToast('error', err.message || 'Unable to submit fund request.');
    }
  }

  async function handleMarkRead(id: string) {
    try {
      await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
      await refreshAll();
    } catch {
      // ignore
    }
  }

  if (loading) {
    return (
      <div>
        <SectionHeader title="Loading workspace" description="Fetching your enrolled chit groups and records." />
        <LoadingRows rows={6} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {section === 'overview' && (
        <>
          <SectionHeader
            title="Subscriber Dashboard"
            description={`Viewing your account with ${activeOrg?.name || 'selected organizer'}`}
            actions={
              <button
                type="button"
                onClick={() => onNavigate('installments')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Pay Pending Dues
              </button>
            }
          />

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Enrolled Groups', value: String(dashboard?.kpis.enrolledGroupsCount ?? 0) },
              { label: 'Total Paid', value: formatINR(dashboard?.kpis.totalPaidPaise ?? 0) },
              { label: 'Outstanding Dues', value: formatINR(dashboard?.kpis.outstandingPaise ?? 0) },
              { label: 'Draw Wins', value: String(dashboard?.kpis.winsCount ?? 0) },
            ].map((m) => (
              <div key={m.label} className="bg-white border border-slate-200 rounded-lg p-5">
                <p className="text-xs text-slate-500">{m.label}</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1.5">{m.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 font-display">Pending & Overdue Installments</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('installments')}
                  className="text-xs text-brand-800 hover:underline"
                >
                  View all
                </button>
              </div>
              {dashboard?.pendingInstallments?.length === 0 ? (
                <p className="p-6 text-xs text-slate-500">All current installments are settled.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {dashboard.pendingInstallments.slice(0, 5).map((inst: any) => (
                    <div key={inst.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900">
                          Month {inst.monthNumber} · Ticket #{inst.ticketNumber}
                        </p>
                        <p className="text-xs text-slate-500 font-mono">
                          Due {formatDate(inst.dueDate)} · <StatusText status={inst.status} />
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-sm font-mono tabular-nums font-medium text-slate-900">
                          {formatINR(inst.netDuePaise - inst.paidPaise)}
                        </span>
                        <button
                          type="button"
                          onClick={() => openOnlineCheckout(inst)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                        >
                          Pay
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 font-display">Recent Receipts</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('payments')}
                  className="text-xs text-brand-800 hover:underline"
                >
                  All payments
                </button>
              </div>
              {receipts.length === 0 ? (
                <p className="p-6 text-xs text-slate-500">No payment receipts issued yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {receipts.slice(0, 5).map((r: any) => (
                    <div key={r.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-mono font-medium text-slate-900">{r.receiptNumber}</p>
                        <p className="text-xs text-slate-500">
                          {r.groupCode} · Month {r.monthNumber} · {formatDate(r.paymentDate)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedReceipt(r)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-brand-800 hover:underline shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {formatINR(r.amountPaise)}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {fundRequests.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900 font-display">My Next-Month Fund Requests</h3>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Group / Ticket</th>
                    <th className="text-left px-4 py-2.5 font-medium">Target Month</th>
                    <th className="text-right px-4 py-2.5 font-medium">Amount</th>
                    <th className="text-left px-4 py-2.5 font-medium">Urgency</th>
                    <th className="text-left px-4 py-2.5 font-medium">Status</th>
                    <th className="text-left px-4 py-2.5 font-medium">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fundRequests.map((fr) => (
                    <tr key={fr.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{fr.groupCode} · #{fr.ticketNumber}</td>
                      <td className="px-4 py-3 font-mono text-xs">Month {fr.targetMonth}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(fr.requestedAmountPaise)}</td>
                      <td className="px-4 py-3 text-xs">{fr.urgency}</td>
                      <td className="px-4 py-3"><StatusText status={fr.status} /></td>
                      <td className="px-4 py-3 text-xs text-slate-600">{fr.adminRemarks || fr.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === 'groups' && (
        <>
          <SectionHeader
            title="Chit Groups"
            description="Review your enrolled series and request enrollment in open groups offered by this organizer."
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {groups.map((g) => (
              <div key={g.id} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-slate-500">{g.groupCode}</span>
                    <StatusText status={g.isEnrolled ? 'ACTIVE' : g.status} />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 font-display mt-1">{g.name}</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    PSO: {g.psoNumber} · {g.drawMethod === 'FIXED_SEQUENCE' ? 'Fixed Sequence' : 'Auction'}
                  </p>
                  <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-slate-100 text-xs">
                    <div>
                      <p className="text-slate-500">Chit Value</p>
                      <p className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">{formatINR(g.chitValuePaise)}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Monthly</p>
                      <p className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">{formatINR(g.monthlyInstallmentPaise)}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Seats Filled</p>
                      <p className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                        {g.enrolledCount}/{g.memberCount}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs text-slate-500">
                    Duration {g.durationMonths} months · Due day {g.monthlyDueDay}
                  </span>
                  {g.isEnrolled ? (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setFundReqGroup(g);
                          setFundReqForm({
                            targetMonth: String(Math.min(g.durationMonths, g.currentMonth + 1)),
                            requestedAmountRupees: String(g.chitValuePaise / 100),
                            urgency: 'NORMAL',
                            reason: '',
                          });
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-brand-800 border border-brand-800/30 rounded-md hover:bg-brand-50"
                      >
                        Request Next Month Funds
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('installments')}
                        className="text-xs font-medium text-brand-800 hover:underline"
                      >
                        View schedule
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={g.enrolledCount >= g.memberCount}
                      onClick={() => handleJoinGroup(g.id)}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900 disabled:opacity-50"
                    >
                      {g.enrolledCount >= g.memberCount ? 'Full' : 'Join Group'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {fundRequests.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900 font-display">My Next-Month Fund Requests</h3>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Group / Ticket</th>
                    <th className="text-left px-4 py-2.5 font-medium">Target Month</th>
                    <th className="text-right px-4 py-2.5 font-medium">Amount</th>
                    <th className="text-left px-4 py-2.5 font-medium">Urgency</th>
                    <th className="text-left px-4 py-2.5 font-medium">Status</th>
                    <th className="text-left px-4 py-2.5 font-medium">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fundRequests.map((fr) => (
                    <tr key={fr.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{fr.groupCode} · #{fr.ticketNumber}</td>
                      <td className="px-4 py-3 font-mono text-xs">Month {fr.targetMonth}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(fr.requestedAmountPaise)}</td>
                      <td className="px-4 py-3 text-xs">{fr.urgency}</td>
                      <td className="px-4 py-3"><StatusText status={fr.status} /></td>
                      <td className="px-4 py-3 text-xs text-slate-600">{fr.adminRemarks || fr.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === 'installments' && (
        <>
          <SectionHeader
            title="Installment Schedule"
            description="Pay pending or overdue monthly dues securely through the sandbox checkout."
          />
          {installments.length === 0 ? (
            <EmptyState
              title="No installments scheduled"
              description="Join an active chit group to generate your monthly installment schedule."
              action={
                <button
                  type="button"
                  onClick={() => onNavigate('groups')}
                  className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md"
                >
                  Browse Groups
                </button>
              }
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Group</th>
                    <th className="text-left px-4 py-3 font-medium">Month / Ticket</th>
                    <th className="text-left px-4 py-3 font-medium">Due Date</th>
                    <th className="text-right px-4 py-3 font-medium">Net Due</th>
                    <th className="text-right px-4 py-3 font-medium">Paid</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                    <th className="text-right px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {installments.map((inst) => (
                    <tr key={inst.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs text-slate-900">{inst.groupCode}</p>
                        <p className="text-xs text-slate-500 truncate max-w-[180px]">{inst.groupName}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700">
                        M{inst.monthNumber} · #{inst.ticketNumber}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700">
                        {formatDate(inst.dueDate)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(inst.netDuePaise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {formatINR(inst.paidPaise)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText status={inst.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {inst.status !== 'PAID' ? (
                          <button
                            type="button"
                            onClick={() => openOnlineCheckout(inst)}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                          >
                            Pay Online
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Settled</span>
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

      {section === 'payments' && (
        <>
          <SectionHeader
            title="Payment History & Receipts"
            description="Complete log of your verified cash and online payments. Failed attempts never generate receipts."
          />
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Date</th>
                  <th className="text-left px-4 py-3 font-medium">Receipt</th>
                  <th className="text-left px-4 py-3 font-medium">Group</th>
                  <th className="text-left px-4 py-3 font-medium">Mode</th>
                  <th className="text-right px-4 py-3 font-medium">Amount</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Receipt PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => {
                  const rec = receipts.find((r) => r.paymentId === p.id);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDate(p.paymentDate)}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-900">{p.receiptNumber || '—'}</td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-700">{p.groupCode}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{MODE_LABELS[p.mode] || p.mode}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">{formatINR(p.amountPaise)}</td>
                      <td className="px-4 py-3"><StatusText status={p.status} /></td>
                      <td className="px-4 py-3 text-right">
                        {rec ? (
                          <button
                            type="button"
                            onClick={() => setSelectedReceipt(rec)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand-800 hover:underline"
                          >
                            <Download className="w-3.5 h-3.5" />
                            View
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">None</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {fundRequests.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900 font-display">My Next-Month Fund Requests</h3>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Group / Ticket</th>
                    <th className="text-left px-4 py-2.5 font-medium">Target Month</th>
                    <th className="text-right px-4 py-2.5 font-medium">Amount</th>
                    <th className="text-left px-4 py-2.5 font-medium">Urgency</th>
                    <th className="text-left px-4 py-2.5 font-medium">Status</th>
                    <th className="text-left px-4 py-2.5 font-medium">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fundRequests.map((fr) => (
                    <tr key={fr.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{fr.groupCode} · #{fr.ticketNumber}</td>
                      <td className="px-4 py-3 font-mono text-xs">Month {fr.targetMonth}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(fr.requestedAmountPaise)}</td>
                      <td className="px-4 py-3 text-xs">{fr.urgency}</td>
                      <td className="px-4 py-3"><StatusText status={fr.status} /></td>
                      <td className="px-4 py-3 text-xs text-slate-600">{fr.adminRemarks || fr.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === 'draws' && (
        <>
          <SectionHeader title="Monthly Draw Results" description="Published fixed-sequence draw outcomes for your enrolled chit groups." />
          {draws.length === 0 ? (
            <EmptyState title="No draw results published" description="Completed monthly draws for your enrolled groups will appear here." />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Group</th>
                    <th className="text-left px-4 py-3 font-medium">Month</th>
                    <th className="text-left px-4 py-3 font-medium">Draw Date</th>
                    <th className="text-left px-4 py-3 font-medium">Winner</th>
                    <th className="text-right px-4 py-3 font-medium">Gross Pot</th>
                    <th className="text-right px-4 py-3 font-medium">Net Payout</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {draws.map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-900">{d.groupCode}</td>
                      <td className="px-4 py-3 font-mono text-xs">Month {d.monthNumber}</td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDate(d.drawDate)}</td>
                      <td className="px-4 py-3 text-sm text-slate-900">
                        <span className="inline-flex items-center gap-1.5">
                          <Trophy className="w-3.5 h-3.5 text-amber-600" />
                          {d.winnerCustomerName} (#{d.winnerTicketNumber})
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(d.grossPotPaise)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatINR(d.netPayoutPaise)}</td>
                      <td className="px-4 py-3"><StatusText status={d.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === 'payouts' && (
        <>
          <SectionHeader title="Payout Status" description="Track approval and bank disbursement status for allotted chit wins." />
          {payouts.length === 0 ? (
            <EmptyState title="No payouts yet" description="Once you are allotted a monthly draw win, your payout timeline appears here." />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Group</th>
                    <th className="text-left px-4 py-3 font-medium">Month</th>
                    <th className="text-right px-4 py-3 font-medium">Gross Value</th>
                    <th className="text-right px-4 py-3 font-medium">Commission</th>
                    <th className="text-right px-4 py-3 font-medium">Net Payout</th>
                    <th className="text-left px-4 py-3 font-medium">Reference</th>
                    <th className="text-left px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payouts.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-mono text-xs">{p.groupCode}</td>
                      <td className="px-4 py-3 font-mono text-xs">M{p.monthNumber}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(p.grossAmountPaise)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">{formatINR(p.commissionDeductedPaise)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">{formatINR(p.netPayoutPaise)}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{p.transferReference || 'Pending'}</td>
                      <td className="px-4 py-3"><StatusText status={p.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === 'kyc' && (
        <>
          <SectionHeader
            title="Profile & KYC Documents"
            description="Upload masked identity and address documents for organizer verification."
            actions={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Edit Profile
                </button>
                <button
                  type="button"
                  onClick={() => setPwdOpen(true)}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
                >
                  Change Password
                </button>
                <button
                  type="button"
                  onClick={() => setKycModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  Upload Document
                </button>
              </div>
            }
          />
          <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-xs text-slate-500">Customer Code</p>
              <p className="font-mono font-medium text-slate-900 mt-0.5">{dashboard?.profile?.customerCode || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Masked PAN / Aadhaar</p>
              <p className="font-mono text-slate-900 mt-0.5">
                {dashboard?.profile?.panMasked || '—'} · {dashboard?.profile?.aadhaarMasked || '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">KYC Status</p>
              <div className="mt-0.5">
                <StatusText status={dashboard?.profile?.kycStatus || 'PENDING'} />
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium">Document Type</th>
                  <th className="text-left px-4 py-3 font-medium">Masked Reference</th>
                  <th className="text-left px-4 py-3 font-medium">File</th>
                  <th className="text-left px-4 py-3 font-medium">Uploaded</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {kycDocs.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3 text-xs font-medium text-slate-900">{d.docType}</td>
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
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{formatDate(d.uploadedAt)}</td>
                    <td className="px-4 py-3"><StatusText status={d.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {fundRequests.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900 font-display">My Next-Month Fund Requests</h3>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium">Group / Ticket</th>
                    <th className="text-left px-4 py-2.5 font-medium">Target Month</th>
                    <th className="text-right px-4 py-2.5 font-medium">Amount</th>
                    <th className="text-left px-4 py-2.5 font-medium">Urgency</th>
                    <th className="text-left px-4 py-2.5 font-medium">Status</th>
                    <th className="text-left px-4 py-2.5 font-medium">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fundRequests.map((fr) => (
                    <tr key={fr.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{fr.groupCode} · #{fr.ticketNumber}</td>
                      <td className="px-4 py-3 font-mono text-xs">Month {fr.targetMonth}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(fr.requestedAmountPaise)}</td>
                      <td className="px-4 py-3 text-xs">{fr.urgency}</td>
                      <td className="px-4 py-3"><StatusText status={fr.status} /></td>
                      <td className="px-4 py-3 text-xs text-slate-600">{fr.adminRemarks || fr.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {section === 'notifications' && (
        <>
          <SectionHeader title="Notifications" description="Payment reminders, receipt alerts, and draw announcements." />
          {notifications.length === 0 ? (
            <EmptyState title="No notifications" description="Payment alerts and draw announcements will appear here." />
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
              {notifications.map((n) => (
                <div key={n.id} className="px-5 py-4 flex items-start justify-between gap-4">
                  <div>
                    <p className={`text-sm font-medium ${n.read ? 'text-slate-600' : 'text-slate-900'}`}>{n.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{n.message}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-1">{formatDate(n.createdAt)}</p>
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(n.id)}
                      className="text-xs font-medium text-brand-800 hover:underline shrink-0"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Razorpay Sandbox Checkout Modal */}
      <Modal
        open={Boolean(checkoutInst)}
        title="Online Payment Checkout (Sandbox)"
        subtitle="Server-verified HMAC signature flow — no real bank charge occurs."
        onClose={() => { setCheckoutInst(null); setOrderInfo(null); }}
      >
        {payingBusy && !orderInfo ? (
          <LoadingRows rows={3} />
        ) : (
          orderInfo && (
            <div className="space-y-5">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">Order Reference</span>
                  <span className="font-mono text-xs text-slate-900">{orderInfo.order.orderId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Installment</span>
                  <span className="text-slate-900">
                    {checkoutInst?.groupCode} · Month {checkoutInst?.monthNumber}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200">
                  <span className="font-medium text-slate-700">Amount Payable</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatINR(orderInfo.order.amountPaise)}
                  </span>
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Test both outcomes: verifying a valid signature posts a balanced double-entry receipt; simulating a
                failure confirms no receipt is generated.
              </p>
              <div className="flex flex-col sm:flex-row gap-2 justify-end">
                <button
                  type="button"
                  disabled={payingBusy}
                  onClick={() => completeSandboxPayment(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-50"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Simulate Failed Payment
                </button>
                <button
                  type="button"
                  disabled={payingBusy}
                  onClick={() => completeSandboxPayment(false)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Verify & Complete Payment
                </button>
              </div>
            </div>
          )
        )}
      </Modal>

      {/* KYC Upload Modal */}
      <Modal open={kycModalOpen} title="Upload KYC Document" onClose={() => setKycModalOpen(false)}>
        <form onSubmit={handleKycUpload} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Document Type</label>
            <select
              value={kycType}
              onChange={(e) => setKycType(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="AADHAAR">Aadhaar Card (Masked)</option>
              <option value="PAN">PAN Card</option>
              <option value="ADDRESS_PROOF">Address Proof</option>
              <option value="BANK_PASSBOOK">Bank Passbook</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Document Number (Stored Masked)</label>
            <input
              type="text"
              required
              value={kycNumber}
              onChange={(e) => setKycNumber(e.target.value)}
              placeholder="e.g., 1234 5678 9012"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Upload File (PNG, JPEG, WEBP, PDF · max 1.5 MB)</label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={handleKycFilePick}
              className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">File Name</label>
            <input
              type="text"
              required
              value={kycFileName}
              onChange={(e) => setKycFileName(e.target.value)}
              placeholder="aadhaar_masked.pdf"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setKycModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900">
              Submit for Review
            </button>
          </div>
        </form>
      </Modal>

      <PrintableReceiptModal receipt={selectedReceipt} organization={activeOrg} onClose={() => setSelectedReceipt(null)} />

      {/* KYC Preview Modal */}
      <Modal open={Boolean(previewKyc)} title={previewKyc?.fileName || 'KYC Document'} onClose={() => setPreviewKyc(null)}>
        {previewKyc?.mimeType?.startsWith('image/') ? (
          <img src={previewKyc.fileDataUrl} alt={previewKyc.fileName} className="max-h-96 mx-auto rounded border border-slate-200" />
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">Document ready ({previewKyc?.mimeType}).</p>
            <a
              href={previewKyc?.fileDataUrl}
              download={previewKyc?.fileName}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
            >
              <Download className="w-3.5 h-3.5" />
              Download File
            </a>
          </div>
        )}
      </Modal>

      {/* Edit Profile Modal */}
      <Modal open={profileOpen} title="Edit Profile & Nominee" onClose={() => setProfileOpen(false)}>
        <form onSubmit={handleSaveProfile} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required placeholder="Full Name" value={profileForm.fullName} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required placeholder="Phone" value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input placeholder="Occupation" value={profileForm.occupation} onChange={(e) => setProfileForm({ ...profileForm, occupation: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input required placeholder="City" value={profileForm.city} onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
          </div>
          <input required placeholder="Address" value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input placeholder="Nominee Name" value={profileForm.nomineeName} onChange={(e) => setProfileForm({ ...profileForm, nomineeName: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
            <input placeholder="Relationship" value={profileForm.nomineeRelationship} onChange={(e) => setProfileForm({ ...profileForm, nomineeRelationship: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-md" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setProfileOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900">Save Profile</button>
          </div>
        </form>
      </Modal>

      {/* Change Password Modal */}
      <Modal open={pwdOpen} title="Change Password" onClose={() => setPwdOpen(false)}>
        <form onSubmit={handleChangePassword} className="space-y-3">
          <input type="password" required placeholder="Current Password" value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <input type="password" required minLength={8} placeholder="New Password (min 8 chars)" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPwdOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900">Update Password</button>
          </div>
        </form>
      </Modal>

      {/* Request Next-Month Funds Modal */}
      <Modal
        open={Boolean(fundReqGroup)}
        title={`Request Next-Month Funds · ${fundReqGroup?.groupCode || ''}`}
        subtitle="Notify the organizer that you need the chit payout next month."
        onClose={() => setFundReqGroup(null)}
      >
        <form onSubmit={handleSubmitFundRequest} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Month</label>
              <input
                type="number"
                required
                min="1"
                max={fundReqGroup?.durationMonths || 60}
                value={fundReqForm.targetMonth}
                onChange={(e) => setFundReqForm({ ...fundReqForm, targetMonth: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount Needed (INR)</label>
              <input
                type="number"
                required
                min="1000"
                value={fundReqForm.requestedAmountRupees}
                onChange={(e) => setFundReqForm({ ...fundReqForm, requestedAmountRupees: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
            <select
              value={fundReqForm.urgency}
              onChange={(e) => setFundReqForm({ ...fundReqForm, urgency: e.target.value as 'NORMAL' | 'URGENT' })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="NORMAL">Normal</option>
              <option value="URGENT">Urgent</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Reason / Purpose</label>
            <textarea
              required
              minLength={3}
              rows={3}
              placeholder="e.g., Medical or business requirement next month"
              value={fundReqForm.reason}
              onChange={(e) => setFundReqForm({ ...fundReqForm, reason: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setFundReqGroup(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900">Submit Request</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
