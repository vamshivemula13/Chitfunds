/**
 * ChitConnect API Client
 * Keeps access and refresh tokens strictly in JS module memory (never localStorage/sessionStorage).
 */

let accessToken: string | null = null;
let refreshToken: string | null = null;
let activeTenantId: string | null = null;

export function setApiSession(tokens: {
  accessToken: string | null;
  refreshToken?: string | null;
  activeTenantId?: string | null;
}) {
  accessToken = tokens.accessToken;
  if (tokens.refreshToken !== undefined) refreshToken = tokens.refreshToken;
  if (tokens.activeTenantId !== undefined) activeTenantId = tokens.activeTenantId;
}

export function clearApiSession() {
  accessToken = null;
  refreshToken = null;
  activeTenantId = null;
}

export function getRefreshToken() {
  return refreshToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (activeTenantId) {
    headers['X-Tenant-Id'] = activeTenantId;
  }

  const res = await fetch(`/api/v1${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const errJson = await res.json().catch(() => null);
      if (errJson?.message) msg = errJson.message;
    }
    throw new ApiError(msg, res.status);
  }

  if (contentType.includes('application/json')) {
    const json = await res.json();
    return json.data as T;
  }
  return (await res.text()) as unknown as T;
}

export async function downloadCsvReport(type: 'collections' | 'dues' | 'ledger' | 'profit-loss' | 'balance-sheet') {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (activeTenantId) headers['X-Tenant-Id'] = activeTenantId;
  const res = await fetch(`/api/v1/reports/export/${type}`, { headers });
  if (!res.ok) {
    throw new ApiError('Failed to export CSV report.', res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `chitconnect-${type}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
