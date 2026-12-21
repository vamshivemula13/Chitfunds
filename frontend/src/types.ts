export type RoleName = 'ADMIN' | 'CUSTOMER';

export interface UserSummary {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: RoleName;
  avatarUrl: string | null;
  active: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface Organization {
  id: string;
  code: string;
  name: string;
  legalName: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  foremanName: string;
  foremanRegistrationNo: string;
  gstin: string;
  phone: string;
  email: string;
  address: string;
  bankName: string;
  bankAccountMasked: string;
  ifscCode: string;
  sandboxMode: boolean;
  operationsEnabled: boolean;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: UserSummary;
  activeTenantId: string;
  organizations: Organization[];
}

export function formatINR(paise: number): string {
  const rupees = (paise || 0) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function formatCompactINR(paise: number): string {
  const rupees = (paise || 0) / 100;
  if (rupees >= 10000000) return `₹${(rupees / 10000000).toFixed(2)} Cr`;
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(2)} L`;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(rupees);
}

export function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const MODE_LABELS: Record<string, string> = {
  CASH: 'Cash',
  ONLINE_UPI: 'Online UPI',
  ONLINE_CARD: 'Online Card',
  ONLINE_NETBANKING: 'Net Banking',
};
