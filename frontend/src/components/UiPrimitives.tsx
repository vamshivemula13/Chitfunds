import React from 'react';
import { X, Printer, CheckCircle2, AlertCircle, Info } from 'lucide-react';
import { formatDate, formatINR, MODE_LABELS } from '../types.ts';
import type { Organization } from '../types.ts';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full no-print">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border bg-white shadow-sm text-sm ${
            t.kind === 'error'
              ? 'border-red-200 text-red-900'
              : t.kind === 'success'
                ? 'border-emerald-200 text-emerald-900'
                : 'border-slate-200 text-slate-900'
          }`}
        >
          {t.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 mt-0.5 text-red-600 shrink-0" />
          ) : t.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" />
          ) : (
            <Info className="w-4 h-4 mt-0.5 text-slate-600 shrink-0" />
          )}
          <span className="flex-1 leading-snug">{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-slate-400 hover:text-slate-700 p-0.5"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto">
      <div
        className={`w-full ${maxWidth} bg-white border border-slate-200 rounded-lg shadow-lg my-auto`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 no-print">
          <div>
            <h3 className="text-base font-semibold text-slate-900 font-display">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded-md hover:bg-slate-100"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function StatusText({ status }: { status: string }) {
  const tone =
    status === 'PAID' ||
    status === 'VERIFIED' ||
    status === 'COMPLETED' ||
    status === 'APPROVED' ||
    status === 'ACTIVE' ||
    status === 'ISSUED'
      ? 'text-emerald-700'
      : status === 'OVERDUE' ||
          status === 'FAILED' ||
          status === 'REJECTED' ||
          status === 'REVERSED' ||
          status === 'CANCELLED'
        ? 'text-red-700'
        : status === 'DUE' ||
            status === 'PARTIAL' ||
            status === 'PENDING' ||
            status === 'PENDING_APPROVAL' ||
            status === 'SUBMITTED'
          ? 'text-amber-700'
          : 'text-slate-500';
  const label = status.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
  return <span className={`text-xs font-medium whitespace-nowrap ${tone}`}>{label}</span>;
}

export function SectionHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200 mb-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 font-display">{title}</h1>
        {description && <p className="text-sm text-slate-500 mt-1 max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center bg-white border border-slate-200 rounded-lg">
      <p className="text-sm font-medium text-slate-900">{title}</p>
      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 bg-slate-100 rounded-md animate-pulse" />
      ))}
    </div>
  );
}

export function PrintableReceiptModal({
  receipt,
  organization,
  onClose,
}: {
  receipt: any | null;
  organization: Organization | null;
  onClose: () => void;
}) {
  if (!receipt) return null;
  return (
    <Modal open={true} title="Official Payment Receipt" subtitle={receipt.receiptNumber} onClose={onClose} maxWidth="max-w-xl">
      <div className="print-area bg-white border border-slate-200 rounded-md p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 font-display">
              {organization?.name || 'ChitConnect Organizer'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{organization?.address}</p>
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              Reg: {organization?.foremanRegistrationNo || 'Pending'} · GSTIN: {organization?.gstin || '—'}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-500">Receipt No.</p>
            <p className="text-sm font-mono font-semibold text-slate-900">{receipt.receiptNumber}</p>
            <div className="mt-1">
              <StatusText status={receipt.status} />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-y-3 gap-x-6 text-sm">
          <div>
            <p className="text-xs text-slate-500">Subscriber</p>
            <p className="font-medium text-slate-900">{receipt.customerName}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Chit Group</p>
            <p className="font-medium text-slate-900">
              {receipt.groupCode} · {receipt.groupName}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Ticket / Installment</p>
            <p className="font-mono tabular-nums text-slate-900">
              Ticket #{receipt.ticketNumber} · Month {receipt.monthNumber}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Payment Date</p>
            <p className="font-mono tabular-nums text-slate-900">{formatDate(receipt.paymentDate)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Payment Mode</p>
            <p className="text-slate-900">{MODE_LABELS[receipt.mode] || receipt.mode}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Reference Number</p>
            <p className="font-mono text-xs text-slate-900 break-all">{receipt.referenceNo}</p>
          </div>
        </div>

        <div className="border-t border-b border-slate-200 py-4 flex items-center justify-between">
          <span className="text-sm font-medium text-slate-700">Total Amount Received</span>
          <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
            {formatINR(receipt.amountPaise)}
          </span>
        </div>

        <p className="text-xs text-slate-500 leading-relaxed">
          Computer-generated sandbox receipt issued under double-entry posting. Live settlement requires verified
          registration under the Chit Funds Act, 1982 and applicable Telangana Rules.
        </p>
      </div>

      <div className="flex items-center justify-end gap-2 mt-5 no-print">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
        >
          Close
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-800 rounded-md hover:bg-brand-900"
        >
          <Printer className="w-3.5 h-3.5" />
          Print / Save PDF
        </button>
      </div>
    </Modal>
  );
}
