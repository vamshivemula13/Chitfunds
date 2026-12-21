import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { buildTrialBalance, ensureTenantAccounts, postJournalEntry } from './accounting.ts';
import {
  generateId,
  generateOpaqueRefreshToken,
  getRazorpayConfig,
  hashPassword,
  maskIdentifier,
  sha256,
  signAccessToken,
  signGatewaySignature,
  signWebhookBody,
  verifyAccessToken,
  verifyGatewaySignature,
  verifyPassword,
  verifyWebhookBody,
} from './crypto.ts';
import {
  addAuditLog,
  createSeedComplianceItems,
  generateGroupSchedule,
  getDb,
  nextReceiptNumber,
  saveDb,
} from './db.ts';
import type { DatabaseState, RoleName, User } from './types.ts';
import { toPaise } from './types.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: {
        user: User;
        role: RoleName;
        activeTenantId: string;
        accessibleTenantIds: string[];
      };
      rawBody?: string;
    }
  }
}

export const apiRouter = Router();

// Simple in-memory sliding-window rate limiter for auth endpoints
const authHits = new Map<string, number[]>();
function rateLimitAuth(req: Request, res: Response, next: NextFunction) {
  const key = req.ip || 'local';
  const now = Date.now();
  const windowMs = 60_000;
  const list = (authHits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= 60) {
    return res.status(429).json({ success: false, message: 'Too many authentication attempts. Please wait a minute.' });
  }
  list.push(now);
  authHits.set(key, list);
  next();
}

function sanitizeUser(u: User) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    phone: u.phone,
    role: u.role,
    avatarUrl: u.avatarUrl || null,
    active: u.active,
    emailVerified: u.emailVerified,
    createdAt: u.createdAt,
  };
}

function getAccessibleTenants(db: DatabaseState, userId: string) {
  const memberships = db.tenantUsers.filter((tu) => tu.userId === userId && tu.active);
  return memberships
    .map((m) => db.tenants.find((t) => t.id === m.tenantId))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));
}

function issueTokens(db: DatabaseState, user: User, tenantId: string | null) {
  const accessToken = signAccessToken(
    { sub: user.id, email: user.email, role: user.role, tenantId },
    3600,
  );
  const rawRefresh = generateOpaqueRefreshToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  db.refreshTokens.push({
    id: generateId('rt'),
    userId: user.id,
    tokenHash: sha256(rawRefresh),
    expiresAt,
    revoked: false,
    createdAt: new Date().toISOString(),
  });
  return { accessToken, refreshToken: rawRefresh, expiresInSeconds: 3600 };
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
  const token = header.slice(7).trim();
  const payload = verifyAccessToken(token);
  if (!payload) {
    return res.status(401).json({ success: false, message: 'Invalid or expired access token.' });
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === payload.sub && u.active);
  if (!user) {
    return res.status(401).json({ success: false, message: 'User account not found or disabled.' });
  }

  // CRITICAL MULTI-TENANT SECURITY RULE:
  // Always derive tenant membership from server-side database records.
  // Never trust a client-supplied X-Tenant-Id or tenantId without verifying membership.
  const accessible = getAccessibleTenants(db, user.id);
  const accessibleIds = accessible.map((t) => t.id);

  let activeTenantId = payload.tenantId || '';
  if (!accessibleIds.includes(activeTenantId)) {
    activeTenantId = accessibleIds[0] || '';
  }

  // If header attempts to access another tenant explicitly, reject with 403
  const headerTenant = typeof req.headers['x-tenant-id'] === 'string' ? req.headers['x-tenant-id'].trim() : '';
  if (headerTenant && !accessibleIds.includes(headerTenant)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You do not belong to the requested organization.',
    });
  }
  if (headerTenant && accessibleIds.includes(headerTenant)) {
    activeTenantId = headerTenant;
  }

  req.auth = {
    user,
    role: user.role,
    activeTenantId,
    accessibleTenantIds: accessibleIds,
  };
  next();
}

function requireRole(role: RoleName) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (req.auth.role !== role) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: ${role} role required for this action.`,
      });
    }
    next();
  };
}

function csvEscape(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function sendCsv(res: Response, filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const body = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(body);
}

// ---------------------------------------------------------------------------
// HEALTH & SYSTEM
// ---------------------------------------------------------------------------
apiRouter.get('/health', (_req, res) => {
  const db = getDb();
  res.json({
    success: true,
    service: 'ChitConnect API v1',
    status: 'UP',
    tenantsCount: db.tenants.length,
    roles: ['ADMIN', 'CUSTOMER'],
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// AUTHENTICATION & MULTI-TENANT SESSION
// ---------------------------------------------------------------------------
const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

apiRouter.post('/auth/login', rateLimitAuth, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: 'Valid email and password are required.' });
  }
  const db = getDb();
  const user = db.users.find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
  if (!user || !user.active || !verifyPassword(parsed.data.password, user.passwordHash)) {
    return res.status(401).json({ success: false, message: 'Invalid email or password.' });
  }
  const tenants = getAccessibleTenants(db, user.id);
  const activeTenantId = tenants[0]?.id || null;
  const tokens = issueTokens(db, user, activeTenantId);
  if (activeTenantId) {
    addAuditLog(db, activeTenantId, user.id, user.fullName, user.role, 'USER_LOGIN', 'USER', user.id, 'Authenticated via password');
  }
  saveDb(db);
  return res.json({
    success: true,
    data: {
      ...tokens,
      user: sanitizeUser(user),
      activeTenantId,
      organizations: tenants,
    },
  });
});

const registerAdminSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(8).max(20),
  password: z.string().min(8).max(128),
  organizationName: z.string().min(3).max(140),
  city: z.string().min(2).max(80).default('Hyderabad'),
  district: z.string().min(2).max(80).default('Hyderabad'),
  foremanRegistrationNo: z.string().max(80).optional(),
});

apiRouter.post('/auth/register-admin', rateLimitAuth, (req, res) => {
  const parsed = registerAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid registration data.' });
  }
  const db = getDb();
  if (db.users.some((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase())) {
    return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
  }
  const now = new Date().toISOString();
  const userId = generateId('usr');
  const tenantId = generateId('ten');
  const code = parsed.data.organizationName
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 5) || 'CHIT';

  const user: User = {
    id: userId,
    email: parsed.data.email.toLowerCase(),
    fullName: parsed.data.fullName.trim(),
    phone: parsed.data.phone.trim(),
    passwordHash: hashPassword(parsed.data.password),
    role: 'ADMIN',
    active: true,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  };
  db.users.push(user);

  const tenant = {
    id: tenantId,
    code,
    name: parsed.data.organizationName.trim(),
    legalName: `${parsed.data.organizationName.trim()}`,
    city: parsed.data.city.trim(),
    district: parsed.data.district.trim(),
    state: 'Telangana',
    pincode: '500001',
    foremanName: user.fullName,
    foremanRegistrationNo: parsed.data.foremanRegistrationNo?.trim() || 'PENDING-REG',
    gstin: '',
    phone: user.phone,
    email: user.email,
    address: `${parsed.data.city.trim()}, Telangana`,
    bankName: '',
    bankAccountMasked: '',
    ifscCode: '',
    sandboxMode: true,
    operationsEnabled: false,
    createdAt: now,
    updatedAt: now,
  };
  db.tenants.push(tenant);
  db.tenantUsers.push({
    id: generateId('tu'),
    tenantId,
    userId,
    role: 'ADMIN',
    active: true,
    createdAt: now,
  });
  db.tenantSettings.push({
    tenantId,
    receiptPrefix: code.slice(0, 3),
    defaultCommissionPct: 5,
    defaultLateFeePaise: toPaise(150),
    graceDays: 5,
    notifySmsEnabled: true,
    notifyWhatsappEnabled: false,
    notifyEmailEnabled: true,
    complianceAcknowledged: false,
    updatedAt: now,
  });
  db.subscriptions.push({
    id: generateId('sub'),
    tenantId,
    planCode: 'STARTER',
    billingCycle: 'MONTHLY',
    status: 'TRIAL',
    currentPeriodStart: now.slice(0, 10),
    currentPeriodEnd: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
    amountPaise: 0,
    updatedAt: now,
  });
  db.complianceItems.push(...createSeedComplianceItems(tenantId));
  ensureTenantAccounts(db, tenantId);
  addAuditLog(db, tenantId, user.id, user.fullName, 'ADMIN', 'ORG_REGISTERED', 'TENANT', tenantId, `Created organization ${tenant.name}`);

  const tokens = issueTokens(db, user, tenantId);
  saveDb(db);
  return res.status(201).json({
    success: true,
    data: {
      ...tokens,
      user: sanitizeUser(user),
      activeTenantId: tenantId,
      organizations: [tenant],
    },
  });
});

const registerCustomerSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(8).max(20),
  password: z.string().min(8).max(128),
  tenantId: z.string().min(2),
  city: z.string().min(2).max(80).default('Hyderabad'),
  occupation: z.string().max(100).default('Subscriber'),
});

apiRouter.get('/public/organizations', (_req, res) => {
  const db = getDb();
  res.json({
    success: true,
    data: db.tenants.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      city: t.city,
      state: t.state,
    })),
  });
});

apiRouter.post('/auth/register-customer', rateLimitAuth, (req, res) => {
  const parsed = registerCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid registration data.' });
  }
  const db = getDb();
  const tenant = db.tenants.find((t) => t.id === parsed.data.tenantId);
  if (!tenant) {
    return res.status(404).json({ success: false, message: 'Selected organizer organization not found.' });
  }
  if (db.users.some((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase())) {
    return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
  }
  const now = new Date().toISOString();
  const userId = generateId('usr');
  const user: User = {
    id: userId,
    email: parsed.data.email.toLowerCase(),
    fullName: parsed.data.fullName.trim(),
    phone: parsed.data.phone.trim(),
    passwordHash: hashPassword(parsed.data.password),
    role: 'CUSTOMER',
    active: true,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  };
  db.users.push(user);
  db.tenantUsers.push({
    id: generateId('tu'),
    tenantId: tenant.id,
    userId,
    role: 'CUSTOMER',
    active: true,
    createdAt: now,
  });
  const count = db.customerProfiles.filter((c) => c.tenantId === tenant.id).length + 1;
  db.customerProfiles.push({
    id: generateId('cp'),
    userId,
    tenantId: tenant.id,
    customerCode: `${tenant.code}-C${String(count).padStart(3, '0')}`,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    occupation: parsed.data.occupation,
    monthlyIncomePaise: 0,
    address: `${parsed.data.city}, Telangana`,
    city: parsed.data.city,
    state: 'Telangana',
    pincode: '500001',
    panMasked: 'NOT-PROVIDED',
    aadhaarMasked: 'NOT-PROVIDED',
    kycStatus: 'PENDING',
    active: true,
    createdAt: now,
  });
  addAuditLog(db, tenant.id, user.id, user.fullName, 'CUSTOMER', 'CUSTOMER_REGISTERED', 'USER', user.id, 'Customer self-registration completed');
  const tokens = issueTokens(db, user, tenant.id);
  saveDb(db);
  return res.status(201).json({
    success: true,
    data: {
      ...tokens,
      user: sanitizeUser(user),
      activeTenantId: tenant.id,
      organizations: [tenant],
    },
  });
});

apiRouter.post('/auth/refresh', (req, res) => {
  const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
  if (!refreshToken) {
    return res.status(400).json({ success: false, message: 'Refresh token is required.' });
  }
  const db = getDb();
  const hash = sha256(refreshToken);
  const record = db.refreshTokens.find((r) => r.tokenHash === hash);
  if (!record || record.revoked || new Date(record.expiresAt).getTime() < Date.now()) {
    return res.status(401).json({ success: false, message: 'Refresh token is invalid or revoked.' });
  }
  const user = db.users.find((u) => u.id === record.userId && u.active);
  if (!user) {
    return res.status(401).json({ success: false, message: 'User not found.' });
  }
  // Rotate refresh token (revoke old immediately)
  record.revoked = true;
  const tenants = getAccessibleTenants(db, user.id);
  const activeTenantId = tenants[0]?.id || null;
  const tokens = issueTokens(db, user, activeTenantId);
  saveDb(db);
  return res.json({
    success: true,
    data: { ...tokens, user: sanitizeUser(user), activeTenantId, organizations: tenants },
  });
});

apiRouter.post('/auth/logout', requireAuth, (req, res) => {
  const db = getDb();
  const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
  if (refreshToken) {
    const hash = sha256(refreshToken);
    const rec = db.refreshTokens.find((r) => r.tokenHash === hash && r.userId === req.auth!.user.id);
    if (rec) rec.revoked = true;
  } else {
    for (const r of db.refreshTokens) {
      if (r.userId === req.auth!.user.id) r.revoked = true;
    }
  }
  saveDb(db);
  res.json({ success: true, message: 'Signed out and refresh token revoked.' });
});

apiRouter.post('/auth/forgot-password', rateLimitAuth, (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email) return res.status(400).json({ success: false, message: 'Email is required.' });
  const db = getDb();
  db.passwordResetTokens ||= [];
  const user = db.users.find((u) => u.email.toLowerCase() === email && u.active);
  let devResetToken: string | undefined;
  if (user) {
    const rawToken = generateOpaqueRefreshToken();
    db.passwordResetTokens.push({
      id: generateId('rst'),
      userId: user.id,
      tokenHash: sha256(rawToken),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      used: false,
      createdAt: new Date().toISOString(),
    });
    saveDb(db);
    if (process.env.NODE_ENV !== 'production') {
      devResetToken = rawToken;
    }
    console.log(`[ChitConnect Auth] Password reset requested for ${email}`);
  }
  res.json({
    success: true,
    message: 'If an account exists for this email, a password reset token has been generated.',
    data: devResetToken ? { resetToken: devResetToken } : undefined,
  });
});

apiRouter.post('/auth/reset-password', rateLimitAuth, (req, res) => {
  const schema = z.object({
    token: z.string().min(10),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: 'Valid reset token and new password (min 8 chars) are required.' });
  }
  const db = getDb();
  db.passwordResetTokens ||= [];
  const tokenHash = sha256(parsed.data.token.trim());
  const rec = db.passwordResetTokens.find(
    (r) => r.tokenHash === tokenHash && !r.used && new Date(r.expiresAt).getTime() > Date.now(),
  );
  if (!rec) {
    return res.status(400).json({ success: false, message: 'Reset token is invalid or has expired.' });
  }
  const user = db.users.find((u) => u.id === rec.userId && u.active);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User account not found.' });
  }
  user.passwordHash = hashPassword(parsed.data.newPassword);
  user.updatedAt = new Date().toISOString();
  rec.used = true;
  for (const rt of db.refreshTokens) {
    if (rt.userId === user.id) rt.revoked = true;
  }
  saveDb(db);
  res.json({ success: true, message: 'Password updated successfully. Please sign in.' });
});

apiRouter.post('/auth/change-password', requireAuth, (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: 'Current password and new password (min 8 chars) are required.' });
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth!.user.id);
  if (!user || !verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
    return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
  }
  user.passwordHash = hashPassword(parsed.data.newPassword);
  user.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ success: true, message: 'Password changed successfully.' });
});

apiRouter.get('/auth/me', requireAuth, (req, res) => {
  const db = getDb();
  const tenants = getAccessibleTenants(db, req.auth!.user.id);
  res.json({
    success: true,
    data: {
      user: sanitizeUser(req.auth!.user),
      activeTenantId: req.auth!.activeTenantId,
      organizations: tenants,
    },
  });
});

// ---------------------------------------------------------------------------
// ORGANIZATIONS & SWITCHING
// ---------------------------------------------------------------------------
apiRouter.get('/organizations', requireAuth, (req, res) => {
  const db = getDb();
  res.json({ success: true, data: getAccessibleTenants(db, req.auth!.user.id) });
});

apiRouter.post('/organizations/switch', requireAuth, (req, res) => {
  const targetId = typeof req.body?.tenantId === 'string' ? req.body.tenantId : '';
  if (!req.auth!.accessibleTenantIds.includes(targetId)) {
    return res.status(403).json({ success: false, message: 'Forbidden: No membership in target organization.' });
  }
  const db = getDb();
  const tenant = db.tenants.find((t) => t.id === targetId);
  const accessToken = signAccessToken({
    sub: req.auth!.user.id,
    email: req.auth!.user.email,
    role: req.auth!.role,
    tenantId: targetId,
  });
  res.json({ success: true, data: { activeTenantId: targetId, organization: tenant, accessToken } });
});

apiRouter.get('/organizations/current', requireAuth, (req, res) => {
  const db = getDb();
  const tenant = db.tenants.find((t) => t.id === req.auth!.activeTenantId);
  const settings = db.tenantSettings.find((s) => s.tenantId === req.auth!.activeTenantId);
  res.json({ success: true, data: { organization: tenant, settings } });
});

apiRouter.put('/organizations/current', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().min(3).max(140),
    legalName: z.string().min(3).max(160).optional(),
    foremanName: z.string().min(2).max(120),
    foremanRegistrationNo: z.string().max(80).optional(),
    gstin: z.string().max(25).optional(),
    phone: z.string().min(8).max(20),
    email: z.string().email(),
    address: z.string().min(5).max(300),
    city: z.string().min(2).max(80),
    district: z.string().min(2).max(80),
    pincode: z.string().min(5).max(12),
    bankName: z.string().max(100).optional(),
    ifscCode: z.string().max(20).optional(),
    receiptPrefix: z.string().min(2).max(6).optional(),
    defaultCommissionPct: z.number().min(0).max(10).optional(),
    defaultLateFeeRupees: z.number().min(0).max(10000).optional(),
    graceDays: z.number().int().min(0).max(30).optional(),
    notifySmsEnabled: z.boolean().optional(),
    notifyWhatsappEnabled: z.boolean().optional(),
    notifyEmailEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid organization data.' });
  }
  const db = getDb();
  const tenant = db.tenants.find((t) => t.id === req.auth!.activeTenantId);
  if (!tenant) return res.status(404).json({ success: false, message: 'Organization not found.' });
  tenant.name = parsed.data.name;
  tenant.legalName = parsed.data.legalName || parsed.data.name;
  tenant.foremanName = parsed.data.foremanName;
  tenant.foremanRegistrationNo = parsed.data.foremanRegistrationNo ?? tenant.foremanRegistrationNo;
  tenant.gstin = parsed.data.gstin ?? tenant.gstin;
  tenant.phone = parsed.data.phone;
  tenant.email = parsed.data.email;
  tenant.address = parsed.data.address;
  tenant.city = parsed.data.city;
  tenant.district = parsed.data.district;
  tenant.pincode = parsed.data.pincode;
  if (parsed.data.bankName !== undefined) tenant.bankName = parsed.data.bankName;
  if (parsed.data.ifscCode !== undefined) tenant.ifscCode = parsed.data.ifscCode;
  tenant.updatedAt = new Date().toISOString();

  const settings = db.tenantSettings.find((s) => s.tenantId === tenant.id);
  if (settings) {
    if (parsed.data.receiptPrefix) settings.receiptPrefix = parsed.data.receiptPrefix.toUpperCase();
    if (parsed.data.defaultCommissionPct !== undefined) settings.defaultCommissionPct = parsed.data.defaultCommissionPct;
    if (parsed.data.defaultLateFeeRupees !== undefined) settings.defaultLateFeePaise = toPaise(parsed.data.defaultLateFeeRupees);
    if (parsed.data.graceDays !== undefined) settings.graceDays = parsed.data.graceDays;
    if (parsed.data.notifySmsEnabled !== undefined) settings.notifySmsEnabled = parsed.data.notifySmsEnabled;
    if (parsed.data.notifyWhatsappEnabled !== undefined) settings.notifyWhatsappEnabled = parsed.data.notifyWhatsappEnabled;
    if (parsed.data.notifyEmailEnabled !== undefined) settings.notifyEmailEnabled = parsed.data.notifyEmailEnabled;
    settings.updatedAt = new Date().toISOString();
  }
  addAuditLog(db, tenant.id, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'ORG_UPDATED', 'TENANT', tenant.id, 'Updated organization profile and settings');
  saveDb(db);
  res.json({ success: true, data: { organization: tenant, settings } });
});

// ---------------------------------------------------------------------------
// DASHBOARDS (ADMIN & CUSTOMER)
// ---------------------------------------------------------------------------
apiRouter.get('/dashboard/admin', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const customers = db.customerProfiles.filter((c) => c.tenantId === tid && c.active);
  const groups = db.chitGroups.filter((g) => g.tenantId === tid);
  const activeGroups = groups.filter((g) => g.status === 'ACTIVE');
  const installments = db.memberInstallments.filter((i) => i.tenantId === tid);
  const payments = db.payments.filter((p) => p.tenantId === tid && p.status === 'VERIFIED');
  const draws = db.monthlyDraws.filter((d) => d.tenantId === tid);
  const payouts = db.payouts.filter((p) => p.tenantId === tid);
  const tb = buildTrialBalance(db, tid);

  const totalChitValuePaise = activeGroups.reduce((s, g) => s + g.chitValuePaise, 0);
  const totalCollectedPaise = payments.reduce((s, p) => s + p.amountPaise, 0);
  const pendingInsts = installments.filter((i) => i.status === 'DUE' || i.status === 'PARTIAL');
  const overdueInsts = installments.filter((i) => i.status === 'OVERDUE');
  const pendingAmountPaise = pendingInsts.reduce((s, i) => s + (i.netDuePaise - i.paidPaise), 0);
  const overdueAmountPaise = overdueInsts.reduce((s, i) => s + (i.netDuePaise - i.paidPaise), 0);
  const pendingPayouts = payouts.filter((p) => p.status === 'PENDING_APPROVAL' || p.status === 'APPROVED');

  // Build monthly collections chart series grouped by YYYY-MM
  const byMonth = new Map<string, { cashPaise: number; onlinePaise: number }>();
  for (const p of payments) {
    const key = p.paymentDate.slice(0, 7);
    const cur = byMonth.get(key) || { cashPaise: 0, onlinePaise: 0 };
    if (p.mode === 'CASH') cur.cashPaise += p.amountPaise;
    else cur.onlinePaise += p.amountPaise;
    byMonth.set(key, cur);
  }
  const collectionSeries = Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      cash: Math.round(v.cashPaise / 100),
      online: Math.round(v.onlinePaise / 100),
      total: Math.round((v.cashPaise + v.onlinePaise) / 100),
    }));

  const groupSeries = groups.map((g) => {
    const enrolled = db.chitMembers.filter((m) => m.groupId === g.id && m.status === 'ACTIVE').length;
    const collected = payments.filter((p) => p.groupId === g.id).reduce((s, p) => s + p.amountPaise, 0);
    return {
      groupCode: g.groupCode,
      name: g.name,
      enrolled,
      capacity: g.memberCount,
      collectedRupees: Math.round(collected / 100),
      chitValueRupees: Math.round(g.chitValuePaise / 100),
    };
  });

  res.json({
    success: true,
    data: {
      kpis: {
        totalCustomers: customers.length,
        activeChitGroups: activeGroups.length,
        totalChitValuePaise,
        totalCollectedPaise,
        pendingInstallmentsCount: pendingInsts.length,
        pendingAmountPaise,
        overdueInstallmentsCount: overdueInsts.length,
        overdueAmountPaise,
        pendingPayoutsCount: pendingPayouts.length,
        pendingPayoutAmountPaise: pendingPayouts.reduce((s, p) => s + p.netPayoutPaise, 0),
        winnersCount: draws.filter((d) => d.status === 'APPROVED').length,
        pendingKycCount: db.kycDocuments.filter((k) => k.tenantId === tid && k.status === 'PENDING').length,
        netProfitPaise: tb.pnl.netProfitPaise,
        balancedLedger: tb.balanced,
      },
      collectionSeries,
      groupSeries,
      recentPayments: payments
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 6)
        .map((p) => {
          const cust = db.customerProfiles.find((c) => c.id === p.customerId);
          const grp = db.chitGroups.find((g) => g.id === p.groupId);
          return { ...p, customerName: cust?.fullName || 'Member', groupCode: grp?.groupCode || '' };
        }),
      upcomingDraws: draws.slice(0, 5),
      pendingPayoutsList: pendingPayouts.map((p) => ({
        ...p,
        customerName: db.customerProfiles.find((c) => c.id === p.customerId)?.fullName || 'Member',
        groupCode: db.chitGroups.find((g) => g.id === p.groupId)?.groupCode || '',
      })),
    },
  });
});

apiRouter.get('/dashboard/customer', requireAuth, requireRole('CUSTOMER'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const uid = req.auth!.user.id;
  const memberships = db.chitMembers.filter((m) => m.tenantId === tid && m.userId === uid && m.status === 'ACTIVE');
  const groupIds = memberships.map((m) => m.groupId);
  const enrolledGroups = db.chitGroups.filter((g) => groupIds.includes(g.id)).map((g) => {
    const m = memberships.find((x) => x.groupId === g.id)!;
    return { ...g, ticketNumber: m.ticketNumber, hasWon: m.hasWon, wonMonth: m.wonMonth };
  });

  const myInstallments = db.memberInstallments.filter((i) => i.tenantId === tid && i.userId === uid);
  const paidInstallments = myInstallments.filter((i) => i.status === 'PAID');
  const pendingInstallments = myInstallments.filter((i) => i.status === 'DUE' || i.status === 'OVERDUE' || i.status === 'PARTIAL');
  const upcomingInstallments = myInstallments.filter((i) => i.status === 'UPCOMING').slice(0, 5);
  const myPayments = db.payments.filter((p) => p.tenantId === tid && p.userId === uid);
  const myReceipts = db.receipts.filter((r) => r.tenantId === tid && myPayments.some((p) => p.id === r.paymentId));
  const myPayouts = db.payouts.filter((p) => p.tenantId === tid && p.userId === uid);
  const groupDraws = db.monthlyDraws.filter((d) => d.tenantId === tid && groupIds.includes(d.groupId));

  const outstandingPaise = pendingInstallments.reduce((s, i) => s + (i.netDuePaise - i.paidPaise), 0);
  const totalPaidPaise = paidInstallments.reduce((s, i) => s + i.paidPaise, 0);

  const profile = db.customerProfiles.find((c) => c.tenantId === tid && c.userId === uid) || null;
  const availableGroups = db.chitGroups.filter(
    (g) => g.tenantId === tid && g.status === 'ACTIVE' && !groupIds.includes(g.id),
  );

  res.json({
    success: true,
    data: {
      profile,
      kpis: {
        enrolledGroupsCount: enrolledGroups.length,
        paidInstallmentsCount: paidInstallments.length,
        pendingInstallmentsCount: pendingInstallments.length,
        totalPaidPaise,
        outstandingPaise,
        winsCount: memberships.filter((m) => m.hasWon).length,
      },
      enrolledGroups,
      availableGroups,
      pendingInstallments: pendingInstallments.slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      upcomingInstallments,
      recentPayments: myPayments.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8),
      receiptsCount: myReceipts.length,
      draws: groupDraws,
      payouts: myPayouts,
    },
  });
});

// ---------------------------------------------------------------------------
// CUSTOMERS & KYC
// ---------------------------------------------------------------------------
apiRouter.get('/customers', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const kyc = typeof req.query.kycStatus === 'string' ? req.query.kycStatus : '';
  let list = db.customerProfiles.filter((c) => c.tenantId === tid);
  if (q) {
    list = list.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.phone.includes(q),
    );
  }
  if (kyc && ['PENDING', 'VERIFIED', 'REJECTED'].includes(kyc)) {
    list = list.filter((c) => c.kycStatus === kyc);
  }
  const enriched = list.map((c) => ({
    ...c,
    enrolledGroupsCount: db.chitMembers.filter((m) => m.customerId === c.id && m.status === 'ACTIVE').length,
    nominees: db.nominees.filter((n) => n.customerId === c.id),
    kycDocumentsCount: db.kycDocuments.filter((k) => k.customerId === c.id).length,
  }));
  res.json({ success: true, data: enriched });
});

apiRouter.post('/installments/assess-overdue', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const todayIso = new Date().toISOString().slice(0, 10);
  const settings = db.tenantSettings.find((s) => s.tenantId === tid);
  const graceDays = settings?.graceDays ?? 3;
  let updatedCount = 0;
  let totalLateFeesPaise = 0;

  for (const inst of db.memberInstallments) {
    if (inst.tenantId !== tid || inst.status === 'PAID' || inst.status === 'UPCOMING') continue;
    const dueMs = new Date(`${inst.dueDate}T00:00:00.000Z`).getTime() + graceDays * 86400_000;
    if (Date.now() > dueMs && inst.dueDate < todayIso) {
      const grp = db.chitGroups.find((g) => g.id === inst.groupId);
      const fee = grp?.lateFeePaise ?? settings?.defaultLateFeePaise ?? 0;
      let changed = false;
      if (inst.status !== 'OVERDUE') {
        inst.status = 'OVERDUE';
        changed = true;
      }
      if (inst.lateFeePaise === 0 && fee > 0) {
        inst.lateFeePaise = fee;
        inst.netDuePaise = inst.baseAmountPaise - inst.dividendPaise + inst.lateFeePaise;
        totalLateFeesPaise += fee;
        changed = true;
      }
      if (changed) updatedCount++;
    }
  }
  if (updatedCount > 0) {
    addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'OVERDUE_ASSESSED', 'INSTALLMENT', tid, `Marked ${updatedCount} overdue installments; added ₹${(totalLateFeesPaise / 100).toFixed(2)} late fees`);
    saveDb(db);
  }
  res.json({ success: true, data: { updatedCount, totalLateFeesPaise } });
});

apiRouter.post('/customers', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(120),
    email: z.string().email(),
    phone: z.string().min(8).max(20),
    occupation: z.string().max(100).default(''),
    monthlyIncomeRupees: z.number().min(0).default(0),
    address: z.string().min(4).max(300),
    city: z.string().min(2).max(80).default('Hyderabad'),
    pincode: z.string().min(5).max(12).default('500001'),
    panNumber: z.string().max(20).optional(),
    aadhaarNumber: z.string().max(20).optional(),
    nomineeName: z.string().max(120).optional(),
    nomineeRelationship: z.string().max(60).optional(),
    nomineePhone: z.string().max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid customer data.' });
  }
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const tenant = db.tenants.find((t) => t.id === tid)!;
  const now = new Date().toISOString();

  const sub = db.subscriptions.find((s) => s.tenantId === tid);
  const plan = sub ? db.subscriptionPlans.find((p) => p.code === sub.planCode) : null;
  const currentCustomerCount = db.customerProfiles.filter((c) => c.tenantId === tid).length;
  if (plan && currentCustomerCount >= plan.maxCustomers) {
    return res.status(403).json({
      success: false,
      message: `Customer quota reached (${currentCustomerCount}/${plan.maxCustomers}) for ${plan.name} plan. Upgrade your subscription to add more customers.`,
    });
  }
  // Reuse existing user identity if email already exists (multi-org customer support!)
  let user = db.users.find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
  if (!user) {
    user = {
      id: generateId('usr'),
      email: parsed.data.email.toLowerCase(),
      fullName: parsed.data.fullName.trim(),
      phone: parsed.data.phone.trim(),
      passwordHash: hashPassword('ChitCust@2026'),
      role: 'CUSTOMER',
      active: true,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    };
    db.users.push(user);
  }
  if (!db.tenantUsers.some((tu) => tu.tenantId === tid && tu.userId === user!.id)) {
    db.tenantUsers.push({
      id: generateId('tu'),
      tenantId: tid,
      userId: user.id,
      role: 'CUSTOMER',
      active: true,
      createdAt: now,
    });
  }
  if (db.customerProfiles.some((c) => c.tenantId === tid && c.userId === user!.id)) {
    return res.status(409).json({ success: false, message: 'Customer already exists in this organization.' });
  }
  const seq = db.customerProfiles.filter((c) => c.tenantId === tid).length + 1;
  const profile = {
    id: generateId('cp'),
    userId: user.id,
    tenantId: tid,
    customerCode: `${tenant.code}-C${String(seq).padStart(3, '0')}`,
    fullName: parsed.data.fullName.trim(),
    email: parsed.data.email.toLowerCase(),
    phone: parsed.data.phone.trim(),
    occupation: parsed.data.occupation,
    monthlyIncomePaise: toPaise(parsed.data.monthlyIncomeRupees),
    address: parsed.data.address,
    city: parsed.data.city,
    state: 'Telangana',
    pincode: parsed.data.pincode,
    panMasked: parsed.data.panNumber ? maskIdentifier(parsed.data.panNumber, 2) : 'NOT-PROVIDED',
    aadhaarMasked: parsed.data.aadhaarNumber ? maskIdentifier(parsed.data.aadhaarNumber, 4) : 'NOT-PROVIDED',
    kycStatus: 'PENDING' as const,
    active: true,
    createdAt: now,
  };
  db.customerProfiles.push(profile);
  if (parsed.data.nomineeName) {
    db.nominees.push({
      id: generateId('nom'),
      customerId: profile.id,
      name: parsed.data.nomineeName,
      relationship: parsed.data.nomineeRelationship || 'Family',
      phone: parsed.data.nomineePhone || profile.phone,
      sharePct: 100,
    });
  }
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'CUSTOMER_CREATED', 'CUSTOMER', profile.id, `Registered ${profile.fullName} (${profile.customerCode})`);
  saveDb(db);
  res.status(201).json({ success: true, data: profile });
});

apiRouter.get('/customers/:id', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const profile = db.customerProfiles.find((c) => c.id === req.params.id && c.tenantId === tid);
  if (!profile) return res.status(404).json({ success: false, message: 'Customer not found in this organization.' });
  if (req.auth!.role === 'CUSTOMER' && profile.userId !== req.auth!.user.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot access another customer profile.' });
  }
  res.json({
    success: true,
    data: {
      ...profile,
      nominees: db.nominees.filter((n) => n.customerId === profile.id),
      kycDocuments: db.kycDocuments
        .filter((k) => k.customerId === profile.id && k.tenantId === tid)
        .map(({ fileDataUrl, ...rest }) => ({ ...rest, hasFile: Boolean(fileDataUrl) })),
      enrollments: db.chitMembers
        .filter((m) => m.customerId === profile.id && m.tenantId === tid)
        .map((m) => ({
          ...m,
          group: db.chitGroups.find((g) => g.id === m.groupId),
        })),
      installments: db.memberInstallments.filter((i) => i.customerId === profile.id && i.tenantId === tid),
      payments: db.payments.filter((p) => p.customerId === profile.id && p.tenantId === tid),
    },
  });
});

apiRouter.put('/customers/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(120).optional(),
    phone: z.string().min(8).max(20).optional(),
    occupation: z.string().max(100).optional(),
    monthlyIncomeRupees: z.number().min(0).optional(),
    address: z.string().min(4).max(240).optional(),
    city: z.string().min(2).max(80).optional(),
    pincode: z.string().min(4).max(12).optional(),
    active: z.boolean().optional(),
    nomineeName: z.string().max(120).optional(),
    nomineeRelationship: z.string().max(60).optional(),
    nomineePhone: z.string().max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid customer update.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const profile = db.customerProfiles.find((c) => c.id === req.params.id && c.tenantId === tid);
  if (!profile) return res.status(404).json({ success: false, message: 'Customer not found in this organization.' });

  if (parsed.data.fullName !== undefined) profile.fullName = parsed.data.fullName.trim();
  if (parsed.data.phone !== undefined) profile.phone = parsed.data.phone.trim();
  if (parsed.data.occupation !== undefined) profile.occupation = parsed.data.occupation.trim();
  if (parsed.data.monthlyIncomeRupees !== undefined) profile.monthlyIncomePaise = toPaise(parsed.data.monthlyIncomeRupees);
  if (parsed.data.address !== undefined) profile.address = parsed.data.address.trim();
  if (parsed.data.city !== undefined) profile.city = parsed.data.city.trim();
  if (parsed.data.pincode !== undefined) profile.pincode = parsed.data.pincode.trim();
  if (parsed.data.active !== undefined) profile.active = parsed.data.active;

  if (parsed.data.nomineeName !== undefined && parsed.data.nomineeName.trim()) {
    const existingNom = db.nominees.find((n) => n.customerId === profile.id);
    if (existingNom) {
      existingNom.name = parsed.data.nomineeName.trim();
      if (parsed.data.nomineeRelationship) existingNom.relationship = parsed.data.nomineeRelationship.trim();
      if (parsed.data.nomineePhone) existingNom.phone = parsed.data.nomineePhone.trim();
    } else {
      db.nominees.push({
        id: generateId('nom'),
        customerId: profile.id,
        name: parsed.data.nomineeName.trim(),
        relationship: parsed.data.nomineeRelationship?.trim() || 'Family',
        phone: parsed.data.nomineePhone?.trim() || profile.phone,
        sharePct: 100,
      });
    }
  }
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'CUSTOMER_UPDATED', 'CUSTOMER', profile.id, `Updated ${profile.fullName}`);
  saveDb(db);
  res.json({ success: true, data: profile });
});

apiRouter.get('/profile', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const profile = db.customerProfiles.find((c) => c.tenantId === tid && c.userId === req.auth!.user.id) || null;
  const nominees = profile ? db.nominees.filter((n) => n.customerId === profile.id) : [];
  res.json({ success: true, data: { user: sanitizeUser(req.auth!.user), profile, nominees } });
});

apiRouter.put('/profile', requireAuth, (req, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(120).optional(),
    phone: z.string().min(8).max(20).optional(),
    occupation: z.string().max(100).optional(),
    address: z.string().min(4).max(240).optional(),
    city: z.string().min(2).max(80).optional(),
    pincode: z.string().min(4).max(12).optional(),
    nomineeName: z.string().max(120).optional(),
    nomineeRelationship: z.string().max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid profile update.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const user = db.users.find((u) => u.id === req.auth!.user.id);
  if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

  if (parsed.data.fullName !== undefined) user.fullName = parsed.data.fullName.trim();
  if (parsed.data.phone !== undefined) user.phone = parsed.data.phone.trim();
  user.updatedAt = new Date().toISOString();

  const profile = db.customerProfiles.find((c) => c.tenantId === tid && c.userId === user.id);
  if (profile) {
    if (parsed.data.fullName !== undefined) profile.fullName = parsed.data.fullName.trim();
    if (parsed.data.phone !== undefined) profile.phone = parsed.data.phone.trim();
    if (parsed.data.occupation !== undefined) profile.occupation = parsed.data.occupation.trim();
    if (parsed.data.address !== undefined) profile.address = parsed.data.address.trim();
    if (parsed.data.city !== undefined) profile.city = parsed.data.city.trim();
    if (parsed.data.pincode !== undefined) profile.pincode = parsed.data.pincode.trim();
    if (parsed.data.nomineeName !== undefined && parsed.data.nomineeName.trim()) {
      const existingNom = db.nominees.find((n) => n.customerId === profile.id);
      if (existingNom) {
        existingNom.name = parsed.data.nomineeName.trim();
        if (parsed.data.nomineeRelationship) existingNom.relationship = parsed.data.nomineeRelationship.trim();
      } else {
        db.nominees.push({
          id: generateId('nom'),
          customerId: profile.id,
          name: parsed.data.nomineeName.trim(),
          relationship: parsed.data.nomineeRelationship?.trim() || 'Family',
          phone: profile.phone,
          sharePct: 100,
        });
      }
    }
  }
  saveDb(db);
  res.json({ success: true, data: { user: sanitizeUser(user), profile } });
});

apiRouter.get('/kyc', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let docs = db.kycDocuments.filter((k) => k.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') {
    const myProfile = db.customerProfiles.find((c) => c.tenantId === tid && c.userId === req.auth!.user.id);
    docs = myProfile ? docs.filter((k) => k.customerId === myProfile.id) : [];
  }
  res.json({
    success: true,
    data: docs.map(({ fileDataUrl, ...d }) => ({
      ...d,
      hasFile: Boolean(fileDataUrl),
      customerName: db.customerProfiles.find((c) => c.id === d.customerId)?.fullName || 'Customer',
      customerCode: db.customerProfiles.find((c) => c.id === d.customerId)?.customerCode || '',
    })),
  });
});

apiRouter.post('/kyc', requireAuth, (req, res) => {
  const schema = z.object({
    customerId: z.string().optional(),
    docType: z.enum(['AADHAAR', 'PAN', 'ADDRESS_PROOF', 'BANK_PASSBOOK']),
    documentNumber: z.string().min(4).max(30),
    fileName: z.string().min(2).max(160),
    fileDataUrl: z.string().max(2_200_000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid KYC document payload.' });
  }
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let customer = req.auth!.role === 'CUSTOMER'
    ? db.customerProfiles.find((c) => c.tenantId === tid && c.userId === req.auth!.user.id)
    : db.customerProfiles.find((c) => c.tenantId === tid && c.id === parsed.data.customerId);
  if (!customer) {
    return res.status(404).json({ success: false, message: 'Customer profile not found.' });
  }
  let mimeType = parsed.data.fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
  let fileSizeBytes = 128000;
  let fileDataUrl: string | undefined;
  if (parsed.data.fileDataUrl) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(parsed.data.fileDataUrl);
    if (!match) {
      return res.status(400).json({ success: false, message: 'Unsupported KYC file format. Upload PNG, JPEG, WEBP, or PDF.' });
    }
    mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    fileSizeBytes = Math.floor((match[2].length * 3) / 4);
    fileDataUrl = parsed.data.fileDataUrl;
  }
  const doc = {
    id: generateId('kyc'),
    tenantId: tid,
    customerId: customer.id,
    docType: parsed.data.docType,
    documentNumberMasked: maskIdentifier(parsed.data.documentNumber, 4),
    fileName: parsed.data.fileName.replace(/[^A-Za-z0-9._-]/g, '_'),
    mimeType,
    fileSizeBytes,
    fileDataUrl,
    status: 'PENDING' as const,
    uploadedAt: new Date().toISOString(),
  };
  db.kycDocuments.unshift(doc);
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, req.auth!.role, 'KYC_UPLOADED', 'KYC', doc.id, `${doc.docType} uploaded for ${customer.fullName}`);
  saveDb(db);
  const { fileDataUrl: _omit, ...docSummary } = doc;
  res.status(201).json({ success: true, data: { ...docSummary, hasFile: Boolean(fileDataUrl) } });
});

apiRouter.get('/kyc/:id/file', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const doc = db.kycDocuments.find((k) => k.id === req.params.id && k.tenantId === tid);
  if (!doc) return res.status(404).json({ success: false, message: 'KYC document not found.' });
  if (req.auth!.role === 'CUSTOMER') {
    const myProfile = db.customerProfiles.find((c) => c.tenantId === tid && c.userId === req.auth!.user.id);
    if (!myProfile || doc.customerId !== myProfile.id) {
      return res.status(403).json({ success: false, message: 'Forbidden: Cannot access another customer KYC file.' });
    }
  }
  if (!doc.fileDataUrl) {
    return res.status(404).json({ success: false, message: 'No uploaded binary file stored for this seed record.' });
  }
  res.json({
    success: true,
    data: {
      id: doc.id,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileSizeBytes: doc.fileSizeBytes,
      fileDataUrl: doc.fileDataUrl,
    },
  });
});

apiRouter.patch('/kyc/:id/review', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    status: z.enum(['VERIFIED', 'REJECTED']),
    remarks: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Valid KYC decision required.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const doc = db.kycDocuments.find((k) => k.id === req.params.id && k.tenantId === tid);
  if (!doc) return res.status(404).json({ success: false, message: 'KYC document not found.' });
  doc.status = parsed.data.status;
  doc.verifiedBy = req.auth!.user.id;
  doc.verifiedAt = new Date().toISOString();
  doc.remarks = parsed.data.remarks || '';
  const customer = db.customerProfiles.find((c) => c.id === doc.customerId && c.tenantId === tid);
  if (customer) {
    const custDocs = db.kycDocuments.filter((k) => k.customerId === customer.id);
    if (custDocs.some((k) => k.status === 'VERIFIED')) customer.kycStatus = 'VERIFIED';
    else if (custDocs.every((k) => k.status === 'REJECTED')) customer.kycStatus = 'REJECTED';
  }
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'KYC_REVIEWED', 'KYC', doc.id, `KYC marked ${doc.status}`);
  saveDb(db);
  res.json({ success: true, data: doc });
});

// ---------------------------------------------------------------------------
// CHIT PRODUCTS, GROUPS & ENROLLMENT
// ---------------------------------------------------------------------------
apiRouter.get('/chit-products', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  res.json({ success: true, data: db.chitProducts.filter((p) => p.tenantId === req.auth!.activeTenantId) });
});

apiRouter.post('/chit-products', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().min(3).max(120),
    chitValueRupees: z.number().positive(),
    memberCount: z.number().int().min(2).max(100),
    durationMonths: z.number().int().min(2).max(100),
    monthlyInstallmentRupees: z.number().positive(),
    commissionPct: z.number().min(0).max(10).default(5),
    lateFeeRupees: z.number().min(0).default(150),
    description: z.string().max(400).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid product.' });
  const db = getDb();
  const prod = {
    id: generateId('prod'),
    tenantId: req.auth!.activeTenantId,
    name: parsed.data.name,
    chitValuePaise: toPaise(parsed.data.chitValueRupees),
    memberCount: parsed.data.memberCount,
    durationMonths: parsed.data.durationMonths,
    monthlyInstallmentPaise: toPaise(parsed.data.monthlyInstallmentRupees),
    commissionPct: parsed.data.commissionPct,
    lateFeePaise: toPaise(parsed.data.lateFeeRupees),
    description: parsed.data.description,
    active: true,
  };
  db.chitProducts.unshift(prod);
  saveDb(db);
  res.status(201).json({ success: true, data: prod });
});

apiRouter.patch('/chit-products/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    active: z.boolean().optional(),
    name: z.string().min(3).max(120).optional(),
    description: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Invalid product update.' });
  const db = getDb();
  const prod = db.chitProducts.find((p) => p.id === req.params.id && p.tenantId === req.auth!.activeTenantId);
  if (!prod) return res.status(404).json({ success: false, message: 'Chit product not found.' });
  if (parsed.data.active !== undefined) prod.active = parsed.data.active;
  if (parsed.data.name !== undefined) prod.name = parsed.data.name;
  if (parsed.data.description !== undefined) prod.description = parsed.data.description;
  saveDb(db);
  res.json({ success: true, data: prod });
});

apiRouter.get('/chit-groups', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let groups = db.chitGroups.filter((g) => g.tenantId === tid);
  const enriched = groups.map((g) => {
    const members = db.chitMembers.filter((m) => m.groupId === g.id && m.status === 'ACTIVE');
    const isEnrolled = members.some((m) => m.userId === req.auth!.user.id);
    const collectedPaise = db.payments
      .filter((p) => p.groupId === g.id && p.status === 'VERIFIED')
      .reduce((s, p) => s + p.amountPaise, 0);
    return {
      ...g,
      enrolledCount: members.length,
      collectedPaise,
      isEnrolled,
    };
  });
  res.json({ success: true, data: enriched });
});

apiRouter.post('/installments/assess-overdue', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const todayIso = new Date().toISOString().slice(0, 10);
  const settings = db.tenantSettings.find((s) => s.tenantId === tid);
  const graceDays = settings?.graceDays ?? 3;
  let updatedCount = 0;
  let totalLateFeesPaise = 0;

  for (const inst of db.memberInstallments) {
    if (inst.tenantId !== tid || inst.status === 'PAID' || inst.status === 'UPCOMING') continue;
    const dueMs = new Date(`${inst.dueDate}T00:00:00.000Z`).getTime() + graceDays * 86400_000;
    if (Date.now() > dueMs && inst.dueDate < todayIso) {
      const grp = db.chitGroups.find((g) => g.id === inst.groupId);
      const fee = grp?.lateFeePaise ?? settings?.defaultLateFeePaise ?? 0;
      let changed = false;
      if (inst.status !== 'OVERDUE') {
        inst.status = 'OVERDUE';
        changed = true;
      }
      if (inst.lateFeePaise === 0 && fee > 0) {
        inst.lateFeePaise = fee;
        inst.netDuePaise = inst.baseAmountPaise - inst.dividendPaise + inst.lateFeePaise;
        totalLateFeesPaise += fee;
        changed = true;
      }
      if (changed) updatedCount++;
    }
  }
  if (updatedCount > 0) {
    addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'OVERDUE_ASSESSED', 'INSTALLMENT', tid, `Marked ${updatedCount} overdue installments; added ₹${(totalLateFeesPaise / 100).toFixed(2)} late fees`);
    saveDb(db);
  }
  res.json({ success: true, data: { updatedCount, totalLateFeesPaise } });
});

apiRouter.post('/chit-groups', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().min(3).max(140),
    groupCode: z.string().min(3).max(30),
    psoNumber: z.string().max(60).optional(),
    chitValueRupees: z.number().positive(),
    memberCount: z.number().int().min(2).max(100),
    durationMonths: z.number().int().min(2).max(100),
    monthlyInstallmentRupees: z.number().positive(),
    commissionPct: z.number().min(0).max(10).default(5),
    lateFeeRupees: z.number().min(0).default(150),
    dividendEnabled: z.boolean().default(false),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    monthlyDueDay: z.number().int().min(1).max(28).default(5),
    agreementTerms: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid chit group.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const sub = db.subscriptions.find((s) => s.tenantId === tid);
  const plan = sub ? db.subscriptionPlans.find((p) => p.code === sub.planCode) : null;
  const activeGroupCount = db.chitGroups.filter((g) => g.tenantId === tid && g.status !== 'CLOSED').length;
  if (plan && activeGroupCount >= plan.maxGroups) {
    return res.status(403).json({
      success: false,
      message: `Group quota reached (${activeGroupCount}/${plan.maxGroups}) for ${plan.name} plan. Upgrade your subscription to launch more groups.`,
    });
  }
  const grp = {
    id: generateId('grp'),
    tenantId: tid,
    groupCode: parsed.data.groupCode.toUpperCase(),
    name: parsed.data.name,
    psoNumber: parsed.data.psoNumber || 'PENDING-PSO',
    commencementCertNo: 'PENDING-CC',
    chitValuePaise: toPaise(parsed.data.chitValueRupees),
    memberCount: parsed.data.memberCount,
    durationMonths: parsed.data.durationMonths,
    monthlyInstallmentPaise: toPaise(parsed.data.monthlyInstallmentRupees),
    commissionPct: parsed.data.commissionPct,
    lateFeePaise: toPaise(parsed.data.lateFeeRupees),
    dividendEnabled: parsed.data.dividendEnabled,
    drawMethod: 'FIXED_SEQUENCE' as const,
    startDate: parsed.data.startDate,
    monthlyDueDay: parsed.data.monthlyDueDay,
    currentMonth: 1,
    status: 'ACTIVE' as const,
    agreementTerms:
      parsed.data.agreementTerms ||
      'Fixed-sequence monthly chit group governed by Chit Funds Act, 1982 and approved Telangana scheme terms.',
    createdAt: new Date().toISOString(),
  };
  db.chitGroups.unshift(grp);
  generateGroupSchedule(db, grp, []);
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'GROUP_CREATED', 'CHIT_GROUP', grp.id, `Created group ${grp.groupCode} (${grp.name})`);
  saveDb(db);
  res.status(201).json({ success: true, data: grp });
});

apiRouter.patch('/chit-groups/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().min(3).max(140).optional(),
    psoNumber: z.string().max(60).optional(),
    commencementCertNo: z.string().max(60).optional(),
    status: z.enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'CLOSED']).optional(),
    drawMethod: z.enum(['FIXED_SEQUENCE', 'AUCTION_APPROVED']).optional(),
    dividendEnabled: z.boolean().optional(),
    lateFeeRupees: z.number().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid group update.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const grp = db.chitGroups.find((g) => g.id === req.params.id && g.tenantId === tid);
  if (!grp) return res.status(404).json({ success: false, message: 'Chit group not found.' });
  if (parsed.data.name !== undefined) grp.name = parsed.data.name;
  if (parsed.data.psoNumber !== undefined) grp.psoNumber = parsed.data.psoNumber;
  if (parsed.data.commencementCertNo !== undefined) grp.commencementCertNo = parsed.data.commencementCertNo;
  if (parsed.data.status !== undefined) grp.status = parsed.data.status;
  if (parsed.data.drawMethod !== undefined) grp.drawMethod = parsed.data.drawMethod;
  if (parsed.data.dividendEnabled !== undefined) grp.dividendEnabled = parsed.data.dividendEnabled;
  if (parsed.data.lateFeeRupees !== undefined) grp.lateFeePaise = toPaise(parsed.data.lateFeeRupees);
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'GROUP_UPDATED', 'CHIT_GROUP', grp.id, `Updated ${grp.groupCode} (status: ${grp.status})`);
  saveDb(db);
  res.json({ success: true, data: grp });
});

apiRouter.get('/chit-groups/:id', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const grp = db.chitGroups.find((g) => g.id === req.params.id && g.tenantId === tid);
  if (!grp) return res.status(404).json({ success: false, message: 'Chit group not found.' });
  const members = db.chitMembers
    .filter((m) => m.groupId === grp.id)
    .map((m) => ({
      ...m,
      customerName: db.customerProfiles.find((c) => c.id === m.customerId)?.fullName || 'Member',
      customerCode: db.customerProfiles.find((c) => c.id === m.customerId)?.customerCode || '',
    }))
    .sort((a, b) => a.ticketNumber - b.ticketNumber);

  // Enforce customer scoping: customers can only see own installments inside a group
  const isMember = members.some((m) => m.userId === req.auth!.user.id);
  const periods = db.installmentPeriods.filter((p) => p.groupId === grp.id).sort((a, b) => a.monthNumber - b.monthNumber);
  const installments = req.auth!.role === 'ADMIN'
    ? db.memberInstallments.filter((i) => i.groupId === grp.id)
    : isMember
      ? db.memberInstallments.filter((i) => i.groupId === grp.id && i.userId === req.auth!.user.id)
      : [];
  const draws = db.monthlyDraws.filter((d) => d.groupId === grp.id).sort((a, b) => a.monthNumber - b.monthNumber);

  res.json({
    success: true,
    data: {
      ...grp,
      members: req.auth!.role === 'ADMIN' ? members : members.filter((m) => m.userId === req.auth!.user.id),
      enrolledCount: members.filter((m) => m.status === 'ACTIVE').length,
      periods,
      installments,
      draws,
      isEnrolled: isMember,
    },
  });
});

apiRouter.post('/chit-groups/:id/enroll', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const grp = db.chitGroups.find((g) => g.id === req.params.id && g.tenantId === tid);
  if (!grp) return res.status(404).json({ success: false, message: 'Chit group not found.' });
  const existingMembers = db.chitMembers.filter((m) => m.groupId === grp.id && m.status === 'ACTIVE');
  if (existingMembers.length >= grp.memberCount) {
    return res.status(409).json({ success: false, message: 'Chit group is already at full capacity.' });
  }
  const customerId = req.auth!.role === 'CUSTOMER'
    ? db.customerProfiles.find((c) => c.tenantId === tid && c.userId === req.auth!.user.id)?.id
    : typeof req.body?.customerId === 'string'
      ? req.body.customerId
      : '';
  const customer = db.customerProfiles.find((c) => c.id === customerId && c.tenantId === tid);
  if (!customer) return res.status(404).json({ success: false, message: 'Customer not found in this organization.' });
  if (existingMembers.some((m) => m.customerId === customer.id)) {
    return res.status(409).json({ success: false, message: 'Customer is already enrolled in this chit group.' });
  }
  const usedTickets = new Set(existingMembers.map((m) => m.ticketNumber));
  let ticketNumber = 1;
  while (usedTickets.has(ticketNumber)) ticketNumber++;

  const member = {
    id: generateId('mem'),
    tenantId: tid,
    groupId: grp.id,
    customerId: customer.id,
    userId: customer.userId,
    ticketNumber,
    status: 'ACTIVE' as const,
    agreementAccepted: true,
    joinedAt: new Date().toISOString(),
    hasWon: false,
  };
  db.chitMembers.push(member);
  generateGroupSchedule(db, grp, [member]);
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, req.auth!.role, 'MEMBER_ENROLLED', 'CHIT_GROUP', grp.id, `Enrolled ${customer.fullName} with ticket #${ticketNumber}`);
  saveDb(db);
  res.status(201).json({ success: true, data: member });
});

// ---------------------------------------------------------------------------
// INSTALLMENTS, CASH COLLECTIONS & ONLINE PAYMENTS (RAZORPAY SANDBOX)
// ---------------------------------------------------------------------------
apiRouter.get('/installments', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const groupId = typeof req.query.groupId === 'string' ? req.query.groupId : '';
  let list = db.memberInstallments.filter((i) => i.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') {
    list = list.filter((i) => i.userId === req.auth!.user.id);
  }
  if (status && ['UPCOMING', 'DUE', 'PARTIAL', 'PAID', 'OVERDUE'].includes(status)) {
    list = list.filter((i) => i.status === status);
  }
  if (groupId) list = list.filter((i) => i.groupId === groupId);
  const enriched = list
    .slice()
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map((i) => ({
      ...i,
      groupCode: db.chitGroups.find((g) => g.id === i.groupId)?.groupCode || '',
      groupName: db.chitGroups.find((g) => g.id === i.groupId)?.name || '',
      customerName: db.customerProfiles.find((c) => c.id === i.customerId)?.fullName || 'Member',
    }));
  res.json({ success: true, data: enriched });
});

apiRouter.post('/installments/assess-overdue', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const todayIso = new Date().toISOString().slice(0, 10);
  const settings = db.tenantSettings.find((s) => s.tenantId === tid);
  const graceDays = settings?.graceDays ?? 3;
  let updatedCount = 0;
  let totalLateFeesPaise = 0;

  for (const inst of db.memberInstallments) {
    if (inst.tenantId !== tid || inst.status === 'PAID' || inst.status === 'UPCOMING') continue;
    const dueMs = new Date(`${inst.dueDate}T00:00:00.000Z`).getTime() + graceDays * 86400_000;
    if (Date.now() > dueMs && inst.dueDate < todayIso) {
      const grp = db.chitGroups.find((g) => g.id === inst.groupId);
      const fee = grp?.lateFeePaise ?? settings?.defaultLateFeePaise ?? 0;
      let changed = false;
      if (inst.status !== 'OVERDUE') {
        inst.status = 'OVERDUE';
        changed = true;
      }
      if (inst.lateFeePaise === 0 && fee > 0) {
        inst.lateFeePaise = fee;
        inst.netDuePaise = inst.baseAmountPaise - inst.dividendPaise + inst.lateFeePaise;
        totalLateFeesPaise += fee;
        changed = true;
      }
      if (changed) updatedCount++;
    }
  }
  if (updatedCount > 0) {
    addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'OVERDUE_ASSESSED', 'INSTALLMENT', tid, `Marked ${updatedCount} overdue installments; added ₹${(totalLateFeesPaise / 100).toFixed(2)} late fees`);
    saveDb(db);
  }
  res.json({ success: true, data: { updatedCount, totalLateFeesPaise } });
});

apiRouter.post('/collections/cash', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    installmentId: z.string().min(2),
    amountRupees: z.number().positive(),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    referenceNo: z.string().max(80).optional(),
    remarks: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid cash collection payload.' });

  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const inst = db.memberInstallments.find((i) => i.id === parsed.data.installmentId && i.tenantId === tid);
  if (!inst) return res.status(404).json({ success: false, message: 'Installment not found in this organization.' });
  if (inst.status === 'PAID') {
    return res.status(409).json({ success: false, message: 'Installment is already paid in full. Duplicate payment prevented.' });
  }
  const amountPaise = toPaise(parsed.data.amountRupees);
  const remainingPaise = inst.netDuePaise - inst.paidPaise;
  if (amountPaise > remainingPaise) {
    return res.status(400).json({ success: false, message: `Amount exceeds remaining balance of ₹${(remainingPaise / 100).toFixed(2)}.` });
  }
  const grp = db.chitGroups.find((g) => g.id === inst.groupId)!;
  const cust = db.customerProfiles.find((c) => c.id === inst.customerId)!;
  const payId = generateId('pay');
  const recId = generateId('rec');
  const refNo = parsed.data.referenceNo?.trim() || `CASH-${Date.now().toString().slice(-6)}`;

  const je = postJournalEntry(db, {
    tenantId: tid,
    entryDate: parsed.data.paymentDate,
    description: `Cash collection · ${grp.groupCode} Month ${inst.monthNumber} · ${cust.fullName}`,
    referenceType: 'PAYMENT',
    referenceId: payId,
    createdByUserId: req.auth!.user.id,
    lines: [
      { accountCode: '1000', debitPaise: amountPaise, creditPaise: 0, memo: 'Cash in Hand received' },
      { accountCode: '2000', debitPaise: 0, creditPaise: amountPaise, memo: `Subscriber liability ${grp.groupCode}` },
    ],
  });

  const payment = {
    id: payId,
    tenantId: tid,
    groupId: grp.id,
    installmentId: inst.id,
    memberId: inst.memberId,
    customerId: inst.customerId,
    userId: inst.userId,
    amountPaise,
    mode: 'CASH' as const,
    status: 'VERIFIED' as const,
    paymentDate: parsed.data.paymentDate,
    referenceNo: refNo,
    remarks: parsed.data.remarks || 'Recorded by organizer',
    recordedByUserId: req.auth!.user.id,
    receiptId: recId,
    journalEntryId: je.id,
    createdAt: new Date().toISOString(),
  };
  db.payments.unshift(payment);

  const receipt = {
    id: recId,
    tenantId: tid,
    receiptNumber: nextReceiptNumber(db, tid),
    paymentId: payId,
    groupId: grp.id,
    groupCode: grp.groupCode,
    groupName: grp.name,
    customerId: cust.id,
    customerName: cust.fullName,
    ticketNumber: inst.ticketNumber,
    monthNumber: inst.monthNumber,
    amountPaise,
    mode: 'CASH' as const,
    paymentDate: parsed.data.paymentDate,
    referenceNo: refNo,
    status: 'ISSUED' as const,
    issuedAt: new Date().toISOString(),
  };
  db.receipts.unshift(receipt);

  inst.paidPaise += amountPaise;
  inst.status = inst.paidPaise >= inst.netDuePaise ? 'PAID' : 'PARTIAL';
  if (inst.status === 'PAID') inst.paidAt = new Date().toISOString();

  db.notifications.unshift({
    id: generateId('ntf'),
    tenantId: tid,
    userId: inst.userId,
    channel: 'IN_APP',
    title: 'Cash Payment Receipt Issued',
    message: `Receipt ${receipt.receiptNumber} issued for Month ${inst.monthNumber} (${grp.groupCode}).`,
    read: false,
    createdAt: new Date().toISOString(),
  });
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'CASH_COLLECTED', 'PAYMENT', payId, `Collected ₹${(amountPaise / 100).toFixed(2)} for ${cust.fullName}`);
  saveDb(db);
  res.status(201).json({ success: true, data: { payment, receipt, journalEntry: je } });
});

// Create Razorpay Order (Live API when RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET are set; Sandbox fallback otherwise)
apiRouter.post('/payments/orders', requireAuth, async (req, res) => {
  const schema = z.object({
    installmentId: z.string().min(2),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Installment ID is required.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const inst = db.memberInstallments.find((i) => i.id === parsed.data.installmentId && i.tenantId === tid);
  if (!inst) return res.status(404).json({ success: false, message: 'Installment not found.' });
  if (req.auth!.role === 'CUSTOMER' && inst.userId !== req.auth!.user.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot pay another customer installment.' });
  }
  if (inst.status === 'PAID') {
    return res.status(409).json({ success: false, message: 'Installment is already paid.' });
  }
  const amountPaise = inst.netDuePaise - inst.paidPaise;
  const rzp = getRazorpayConfig();

  if (rzp.isLiveConfigured) {
    try {
      const authHeader = `Basic ${Buffer.from(`${rzp.keyId}:${rzp.keySecret}`).toString('base64')}`;
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: `${inst.id}_${Date.now()}`.slice(0, 40),
          notes: {
            tenantId: tid,
            installmentId: inst.id,
            userId: inst.userId,
          },
        }),
      });
      const rzpJson = (await rzpRes.json().catch(() => ({}))) as any;
      if (!rzpRes.ok || !rzpJson?.id) {
        return res.status(502).json({
          success: false,
          message: rzpJson?.error?.description || 'Failed to create Razorpay order.',
        });
      }
      const tx = {
        id: generateId('gtx'),
        tenantId: tid,
        installmentId: inst.id,
        userId: inst.userId,
        provider: 'RAZORPAY' as const,
        orderId: String(rzpJson.id),
        amountPaise,
        currency: 'INR' as const,
        status: 'CREATED' as const,
        signatureVerified: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      db.gatewayTransactions.unshift(tx);
      saveDb(db);
      return res.status(201).json({
        success: true,
        data: {
          mode: 'RAZORPAY_LIVE',
          keyId: rzp.keyId,
          order: tx,
          prefill: {
            name: req.auth!.user.fullName,
            email: req.auth!.user.email,
            contact: req.auth!.user.phone,
          },
        },
      });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        message: err?.message || 'Unable to reach Razorpay Orders API.',
      });
    }
  }

  const orderId = `order_sbx_${generateId('o')}`;
  const tx = {
    id: generateId('gtx'),
    tenantId: tid,
    installmentId: inst.id,
    userId: inst.userId,
    provider: 'RAZORPAY_SANDBOX' as const,
    orderId,
    amountPaise,
    currency: 'INR' as const,
    status: 'CREATED' as const,
    signatureVerified: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  db.gatewayTransactions.unshift(tx);
  saveDb(db);
  const sandboxPaymentId = `pay_sbx_${generateId('p')}`;
  res.status(201).json({
    success: true,
    data: {
      mode: 'RAZORPAY_SANDBOX',
      order: tx,
      sandboxCheckout: {
        provider: 'RAZORPAY_SANDBOX',
        suggestedPaymentId: sandboxPaymentId,
        validTestSignature: signGatewaySignature(orderId, sandboxPaymentId),
        note: 'Sandbox adapter active — no real funds are charged.',
      },
    },
  });
});

function settleGatewayOrder(
  db: DatabaseState,
  tx: DatabaseState['gatewayTransactions'][number],
  gatewayPaymentId: string,
  actorUserId: string,
  actorName: string,
  actorRole: RoleName,
) {
  const tid = tx.tenantId;
  const inst = db.memberInstallments.find((i) => i.id === tx.installmentId && i.tenantId === tid);
  if (!inst || inst.status === 'PAID') return null;

  const grp = db.chitGroups.find((g) => g.id === inst.groupId)!;
  const cust = db.customerProfiles.find((c) => c.id === inst.customerId)!;
  const payDate = new Date().toISOString().slice(0, 10);
  const payId = generateId('pay');
  const recId = generateId('rec');

  const je = postJournalEntry(db, {
    tenantId: tid,
    entryDate: payDate,
    description: `Online payment · ${grp.groupCode} Month ${inst.monthNumber} · ${cust.fullName}`,
    referenceType: 'PAYMENT',
    referenceId: payId,
    createdByUserId: actorUserId,
    lines: [
      { accountCode: '1010', debitPaise: tx.amountPaise, creditPaise: 0, memo: tx.provider === 'RAZORPAY' ? 'Razorpay settlement' : 'Razorpay sandbox escrow' },
      { accountCode: '2000', debitPaise: 0, creditPaise: tx.amountPaise, memo: `Ticket #${inst.ticketNumber}` },
    ],
  });

  const payment = {
    id: payId,
    tenantId: tid,
    groupId: grp.id,
    installmentId: inst.id,
    memberId: inst.memberId,
    customerId: inst.customerId,
    userId: inst.userId,
    amountPaise: tx.amountPaise,
    mode: 'ONLINE_UPI' as const,
    status: 'VERIFIED' as const,
    paymentDate: payDate,
    referenceNo: gatewayPaymentId,
    remarks: tx.provider === 'RAZORPAY' ? 'Verified Razorpay payment' : 'Verified online payment (sandbox)',
    recordedByUserId: actorUserId,
    receiptId: recId,
    gatewayOrderId: tx.orderId,
    gatewayPaymentId,
    journalEntryId: je.id,
    createdAt: new Date().toISOString(),
  };
  db.payments.unshift(payment);

  const receipt = {
    id: recId,
    tenantId: tid,
    receiptNumber: nextReceiptNumber(db, tid),
    paymentId: payId,
    groupId: grp.id,
    groupCode: grp.groupCode,
    groupName: grp.name,
    customerId: cust.id,
    customerName: cust.fullName,
    ticketNumber: inst.ticketNumber,
    monthNumber: inst.monthNumber,
    amountPaise: tx.amountPaise,
    mode: 'ONLINE_UPI' as const,
    paymentDate: payDate,
    referenceNo: gatewayPaymentId,
    status: 'ISSUED' as const,
    issuedAt: new Date().toISOString(),
  };
  db.receipts.unshift(receipt);

  tx.status = 'PAID';
  tx.gatewayPaymentId = gatewayPaymentId;
  tx.signatureVerified = true;
  tx.paymentId = payId;
  tx.updatedAt = new Date().toISOString();

  inst.paidPaise += tx.amountPaise;
  inst.status = inst.paidPaise >= inst.netDuePaise ? 'PAID' : 'PARTIAL';
  inst.paidAt = new Date().toISOString();

  addAuditLog(db, tid, actorUserId, actorName, actorRole, 'ONLINE_PAYMENT_VERIFIED', 'PAYMENT', payId, `Verified order ${tx.orderId} (${tx.provider})`);
  return { payment, receipt, transaction: tx };
}

apiRouter.post('/payments/verify', requireAuth, (req, res) => {
  const schema = z.object({
    orderId: z.string().min(4),
    gatewayPaymentId: z.string().min(4),
    signature: z.string().min(4),
    simulateFailure: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Payment verification fields required.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const tx = db.gatewayTransactions.find((t) => t.orderId === parsed.data.orderId && t.tenantId === tid);
  if (!tx) return res.status(404).json({ success: false, message: 'Payment order not found.' });
  if (req.auth!.role === 'CUSTOMER' && tx.userId !== req.auth!.user.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Order belongs to another user.' });
  }
  if (tx.status === 'PAID') {
    return res.status(409).json({ success: false, message: 'Order already verified and settled.' });
  }
  if (parsed.data.simulateFailure) {
    tx.status = 'FAILED';
    tx.updatedAt = new Date().toISOString();
    // Explicitly NO receipt generated for failed payment!
    const failedPay = {
      id: generateId('pay'),
      tenantId: tid,
      groupId: db.memberInstallments.find((i) => i.id === tx.installmentId)?.groupId || '',
      installmentId: tx.installmentId,
      memberId: db.memberInstallments.find((i) => i.id === tx.installmentId)?.memberId || '',
      customerId: db.memberInstallments.find((i) => i.id === tx.installmentId)?.customerId || '',
      userId: tx.userId,
      amountPaise: tx.amountPaise,
      mode: 'ONLINE_UPI' as const,
      status: 'FAILED' as const,
      paymentDate: new Date().toISOString().slice(0, 10),
      referenceNo: parsed.data.gatewayPaymentId,
      remarks: 'Simulated sandbox failure — no receipt issued',
      recordedByUserId: req.auth!.user.id,
      gatewayOrderId: tx.orderId,
      gatewayPaymentId: parsed.data.gatewayPaymentId,
      createdAt: new Date().toISOString(),
    };
    db.payments.unshift(failedPay);
    saveDb(db);
    return res.status(400).json({ success: false, message: 'Payment failed at gateway. No receipt was issued.', data: { payment: failedPay } });
  }

  if (!verifyGatewaySignature(tx.orderId, parsed.data.gatewayPaymentId, parsed.data.signature)) {
    return res.status(400).json({ success: false, message: 'Invalid payment signature. Verification rejected.' });
  }

  const settled = settleGatewayOrder(
    db,
    tx,
    parsed.data.gatewayPaymentId,
    req.auth!.user.id,
    req.auth!.user.fullName,
    req.auth!.role,
  );
  if (!settled) {
    return res.status(409).json({ success: false, message: 'Installment already paid.' });
  }
  saveDb(db);
  res.json({ success: true, data: settled });
});

// Idempotent Payment Webhook endpoint (supports both official Razorpay payload & test payload)
apiRouter.post('/payments/webhook', (req, res) => {
  const sig = typeof req.headers['x-razorpay-signature'] === 'string' ? req.headers['x-razorpay-signature'] : '';
  const rawBody = req.rawBody || JSON.stringify(req.body || {});
  if (!verifyWebhookBody(rawBody, sig)) {
    return res.status(401).json({ success: false, message: 'Invalid webhook signature rejected.' });
  }
  const eventId =
    (typeof req.headers['x-razorpay-event-id'] === 'string' && req.headers['x-razorpay-event-id']) ||
    (typeof req.body?.eventId === 'string' ? req.body.eventId : '');
  const paymentEntity = req.body?.payload?.payment?.entity;
  const orderId =
    (typeof paymentEntity?.order_id === 'string' && paymentEntity.order_id) ||
    (typeof req.body?.orderId === 'string' ? req.body.orderId : '');
  const eventType =
    (typeof req.body?.event === 'string' && req.body.event) ||
    (typeof req.body?.eventType === 'string' ? req.body.eventType : 'payment.captured');
  if (!eventId || !orderId) {
    return res.status(400).json({ success: false, message: 'eventId and orderId required.' });
  }
  const db = getDb();
  // Idempotency guard: prevent duplicate webhook processing
  if (db.webhookEvents.some((w) => w.eventId === eventId)) {
    return res.json({ success: true, idempotentDuplicate: true, message: 'Event already processed.' });
  }
  const tx = db.gatewayTransactions.find((t) => t.orderId === orderId);
  if (tx && tx.status === 'CREATED' && eventType === 'payment.captured') {
    const paymentId = typeof paymentEntity?.id === 'string' ? paymentEntity.id : `pay_wh_${generateId('p')}`;
    const user = db.users.find((u) => u.id === tx.userId);
    settleGatewayOrder(db, tx, paymentId, tx.userId, user?.fullName || 'Razorpay Webhook', 'CUSTOMER');
  }
  db.webhookEvents.unshift({
    id: generateId('whe'),
    eventId,
    provider: tx?.provider || 'RAZORPAY',
    eventType,
    orderId,
    signatureValid: true,
    processedAt: new Date().toISOString(),
    payloadSummary: `${eventType} for ${orderId}`,
  });
  saveDb(db);
  res.json({ success: true, idempotentDuplicate: false, message: 'Webhook processed and logged.' });
});

// Helper export for tests
export { signWebhookBody, signGatewaySignature };

apiRouter.post('/payments/:id/reverse', requireAuth, requireRole('ADMIN'), (req, res) => {
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim().length >= 5
    ? req.body.reason.trim()
    : '';
  if (!reason) {
    return res.status(400).json({ success: false, message: 'A reversal reason (min 5 characters) is required.' });
  }
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const orig = db.payments.find((p) => p.id === req.params.id && p.tenantId === tid);
  if (!orig) return res.status(404).json({ success: false, message: 'Payment not found.' });
  if (orig.status !== 'VERIFIED') {
    return res.status(409).json({ success: false, message: 'Only verified payments can be reversed.' });
  }
  orig.status = 'REVERSED';
  orig.reversalReason = reason;
  const receipt = db.receipts.find((r) => r.paymentId === orig.id);
  if (receipt) receipt.status = 'REVERSED';

  const inst = db.memberInstallments.find((i) => i.id === orig.installmentId);
  if (inst) {
    inst.paidPaise = Math.max(0, inst.paidPaise - orig.amountPaise);
    inst.status = inst.paidPaise === 0 ? (inst.dueDate < new Date().toISOString().slice(0, 10) ? 'OVERDUE' : 'DUE') : 'PARTIAL';
  }
  // Never hard-delete financial transactions — post an offsetting reversal journal entry
  const je = postJournalEntry(db, {
    tenantId: tid,
    entryDate: new Date().toISOString().slice(0, 10),
    description: `REVERSAL of ${orig.referenceNo}: ${reason}`,
    referenceType: 'REVERSAL',
    referenceId: orig.id,
    createdByUserId: req.auth!.user.id,
    lines: [
      { accountCode: '2000', debitPaise: orig.amountPaise, creditPaise: 0, memo: 'Reversal of subscriber credit' },
      { accountCode: orig.mode === 'CASH' ? '1000' : '1010', debitPaise: 0, creditPaise: orig.amountPaise, memo: 'Reversal asset offset' },
    ],
  });
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'PAYMENT_REVERSED', 'PAYMENT', orig.id, `Reversed ₹${(orig.amountPaise / 100).toFixed(2)}: ${reason}`);
  saveDb(db);
  res.json({ success: true, data: { payment: orig, reversalJournalEntry: je } });
});

apiRouter.get('/payments', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let list = db.payments.filter((p) => p.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') list = list.filter((p) => p.userId === req.auth!.user.id);
  const enriched = list.map((p) => ({
    ...p,
    customerName: db.customerProfiles.find((c) => c.id === p.customerId)?.fullName || 'Member',
    groupCode: db.chitGroups.find((g) => g.id === p.groupId)?.groupCode || '',
    receiptNumber: db.receipts.find((r) => r.paymentId === p.id)?.receiptNumber || null,
  }));
  res.json({ success: true, data: enriched });
});

apiRouter.post('/installments/assess-overdue', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const todayIso = new Date().toISOString().slice(0, 10);
  const settings = db.tenantSettings.find((s) => s.tenantId === tid);
  const graceDays = settings?.graceDays ?? 3;
  let updatedCount = 0;
  let totalLateFeesPaise = 0;

  for (const inst of db.memberInstallments) {
    if (inst.tenantId !== tid || inst.status === 'PAID' || inst.status === 'UPCOMING') continue;
    const dueMs = new Date(`${inst.dueDate}T00:00:00.000Z`).getTime() + graceDays * 86400_000;
    if (Date.now() > dueMs && inst.dueDate < todayIso) {
      const grp = db.chitGroups.find((g) => g.id === inst.groupId);
      const fee = grp?.lateFeePaise ?? settings?.defaultLateFeePaise ?? 0;
      let changed = false;
      if (inst.status !== 'OVERDUE') {
        inst.status = 'OVERDUE';
        changed = true;
      }
      if (inst.lateFeePaise === 0 && fee > 0) {
        inst.lateFeePaise = fee;
        inst.netDuePaise = inst.baseAmountPaise - inst.dividendPaise + inst.lateFeePaise;
        totalLateFeesPaise += fee;
        changed = true;
      }
      if (changed) updatedCount++;
    }
  }
  if (updatedCount > 0) {
    addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'OVERDUE_ASSESSED', 'INSTALLMENT', tid, `Marked ${updatedCount} overdue installments; added ₹${(totalLateFeesPaise / 100).toFixed(2)} late fees`);
    saveDb(db);
  }
  res.json({ success: true, data: { updatedCount, totalLateFeesPaise } });
});

apiRouter.get('/receipts', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let list = db.receipts.filter((r) => r.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') {
    const myPayIds = new Set(db.payments.filter((p) => p.userId === req.auth!.user.id).map((p) => p.id));
    list = list.filter((r) => myPayIds.has(r.paymentId));
  }
  res.json({ success: true, data: list });
});

apiRouter.get('/receipts/:id', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const receipt = db.receipts.find((r) => r.id === req.params.id && r.tenantId === tid);
  if (!receipt) return res.status(404).json({ success: false, message: 'Receipt not found.' });
  const payment = db.payments.find((p) => p.id === receipt.paymentId);
  if (req.auth!.role === 'CUSTOMER' && payment?.userId !== req.auth!.user.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Receipt belongs to another customer.' });
  }
  const org = db.tenants.find((t) => t.id === tid);
  res.json({ success: true, data: { receipt, organization: org } });
});

// ---------------------------------------------------------------------------
// MONTHLY DRAWS & PAYOUTS
// ---------------------------------------------------------------------------
apiRouter.get('/draws', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let draws = db.monthlyDraws.filter((d) => d.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') {
    const myGroupIds = new Set(db.chitMembers.filter((m) => m.tenantId === tid && m.userId === req.auth!.user.id).map((m) => m.groupId));
    draws = draws.filter((d) => myGroupIds.has(d.groupId));
  }
  res.json({
    success: true,
    data: draws.map((d) => ({
      ...d,
      groupCode: db.chitGroups.find((g) => g.id === d.groupId)?.groupCode || '',
      groupName: db.chitGroups.find((g) => g.id === d.groupId)?.name || '',
    })),
  });
});

apiRouter.post('/draws/run', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    groupId: z.string().min(2),
    monthNumber: z.number().int().min(1),
    drawDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    winnerMemberId: z.string().optional(),
    method: z.enum(['FIXED_SEQUENCE', 'AUCTION_APPROVED']).optional(),
    discountRupees: z.number().min(0).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid draw request.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const grp = db.chitGroups.find((g) => g.id === parsed.data.groupId && g.tenantId === tid);
  if (!grp) return res.status(404).json({ success: false, message: 'Chit group not found.' });
  if (db.monthlyDraws.some((d) => d.groupId === grp.id && d.monthNumber === parsed.data.monthNumber)) {
    return res.status(409).json({ success: false, message: `Draw already recorded for Month ${parsed.data.monthNumber}.` });
  }
  const eligible = db.chitMembers
    .filter((m) => m.groupId === grp.id && m.status === 'ACTIVE' && !m.hasWon)
    .sort((a, b) => a.ticketNumber - b.ticketNumber);
  if (eligible.length === 0) {
    return res.status(409).json({ success: false, message: 'No eligible members remaining for this draw.' });
  }
  const winner = parsed.data.winnerMemberId
    ? eligible.find((m) => m.id === parsed.data.winnerMemberId)
    : eligible[0]; // Fixed-sequence winner selection
  if (!winner) return res.status(404).json({ success: false, message: 'Selected winner is not eligible or has already won.' });

  const cust = db.customerProfiles.find((c) => c.id === winner.customerId)!;
  const drawMethod = parsed.data.method || grp.drawMethod;
  const commissionPaise = Math.round((grp.chitValuePaise * grp.commissionPct) / 100);
  const discountPaise = parsed.data.discountRupees ? toPaise(parsed.data.discountRupees) : 0;
  const maxAllowedDiscount = Math.round(grp.chitValuePaise * 0.4);
  if (discountPaise > maxAllowedDiscount) {
    return res.status(400).json({ success: false, message: 'Auction discount cannot exceed 40% of chit value.' });
  }
  const netPayoutPaise = grp.chitValuePaise - commissionPaise - discountPaise;

  const draw = {
    id: generateId('drw'),
    tenantId: tid,
    groupId: grp.id,
    monthNumber: parsed.data.monthNumber,
    drawDate: parsed.data.drawDate,
    method: drawMethod,
    status: 'APPROVED' as const,
    winnerMemberId: winner.id,
    winnerCustomerId: cust.id,
    winnerCustomerName: cust.fullName,
    winnerTicketNumber: winner.ticketNumber,
    grossPotPaise: grp.chitValuePaise,
    commissionPaise,
    discountPaise,
    netPayoutPaise,
    notes:
      parsed.data.notes ||
      (drawMethod === 'AUCTION_APPROVED'
        ? `Auction draw approved with ₹${(discountPaise / 100).toFixed(2)} bid discount.`
        : 'Fixed-sequence allotment executed by organizer.'),
    approvedByUserId: req.auth!.user.id,
    approvedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  db.monthlyDraws.unshift(draw);
  winner.hasWon = true;
  winner.wonMonth = parsed.data.monthNumber;
  grp.currentMonth = Math.min(grp.durationMonths, Math.max(grp.currentMonth, parsed.data.monthNumber + 1));

  // Distribute auction dividend across next month's unpaid installments when dividendEnabled is active
  let dividendPerMemberPaise = 0;
  if (grp.dividendEnabled && discountPaise > 0 && parsed.data.monthNumber < grp.durationMonths) {
    const nextMonth = parsed.data.monthNumber + 1;
    dividendPerMemberPaise = Math.floor(discountPaise / grp.memberCount);
    const period = db.installmentPeriods.find((p) => p.groupId === grp.id && p.monthNumber === nextMonth);
    if (period) {
      period.dividendPerMemberPaise = dividendPerMemberPaise;
      period.netPayablePaise = Math.max(0, period.installmentAmountPaise - dividendPerMemberPaise);
    }
    for (const mi of db.memberInstallments) {
      if (mi.groupId === grp.id && mi.monthNumber === nextMonth && mi.status !== 'PAID') {
        mi.dividendPaise = dividendPerMemberPaise;
        mi.netDuePaise = Math.max(0, mi.baseAmountPaise - dividendPerMemberPaise + mi.lateFeePaise);
      }
    }
  }

  const payout = {
    id: generateId('pyo'),
    tenantId: tid,
    drawId: draw.id,
    groupId: grp.id,
    memberId: winner.id,
    customerId: cust.id,
    userId: winner.userId,
    monthNumber: parsed.data.monthNumber,
    grossAmountPaise: grp.chitValuePaise,
    commissionDeductedPaise: commissionPaise,
    otherDeductionsPaise: 0,
    netPayoutPaise,
    status: 'PENDING_APPROVAL' as const,
    paymentChannel: 'NEFT' as const,
    createdAt: new Date().toISOString(),
  };
  db.payouts.unshift(payout);

  db.notifications.unshift({
    id: generateId('ntf'),
    tenantId: tid,
    userId: winner.userId,
    channel: 'IN_APP',
    title: `Draw Winner — ${grp.groupCode} Month ${draw.monthNumber}`,
    message: `Ticket #${winner.ticketNumber} was allotted Month ${draw.monthNumber}. Payout pending approval.`,
    read: false,
    createdAt: new Date().toISOString(),
  });
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'DRAW_APPROVED', 'DRAW', draw.id, `Month ${draw.monthNumber} winner: ${cust.fullName} (Ticket #${winner.ticketNumber})`);
  saveDb(db);
  res.status(201).json({ success: true, data: { draw, payout } });
});

apiRouter.get('/payouts', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let list = db.payouts.filter((p) => p.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') list = list.filter((p) => p.userId === req.auth!.user.id);
  res.json({
    success: true,
    data: list.map((p) => ({
      ...p,
      customerName: db.customerProfiles.find((c) => c.id === p.customerId)?.fullName || 'Member',
      groupCode: db.chitGroups.find((g) => g.id === p.groupId)?.groupCode || '',
      groupName: db.chitGroups.find((g) => g.id === p.groupId)?.name || '',
    })),
  });
});

apiRouter.post('/payouts/:id/approve', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const payout = db.payouts.find((p) => p.id === req.params.id && p.tenantId === tid);
  if (!payout) return res.status(404).json({ success: false, message: 'Payout not found.' });
  if (payout.status !== 'PENDING_APPROVAL') {
    return res.status(409).json({ success: false, message: 'Payout is not awaiting approval.' });
  }
  payout.status = 'APPROVED';
  payout.approvedByUserId = req.auth!.user.id;
  payout.approvedAt = new Date().toISOString();
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'PAYOUT_APPROVED', 'PAYOUT', payout.id, `Approved payout ₹${(payout.netPayoutPaise / 100).toFixed(2)}`);
  saveDb(db);
  res.json({ success: true, data: payout });
});

apiRouter.post('/payouts/:id/complete', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    transferReference: z.string().min(4).max(80),
    paymentChannel: z.enum(['NEFT', 'RTGS', 'IMPS', 'CHEQUE']).default('NEFT'),
    payoutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Transfer reference and valid date required.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const payout = db.payouts.find((p) => p.id === req.params.id && p.tenantId === tid);
  if (!payout) return res.status(404).json({ success: false, message: 'Payout not found.' });
  if (payout.status !== 'APPROVED') {
    return res.status(409).json({ success: false, message: 'Payout must be approved before marking completed.' });
  }
  const cust = db.customerProfiles.find((c) => c.id === payout.customerId)!;
  const grp = db.chitGroups.find((g) => g.id === payout.groupId)!;

  const je = postJournalEntry(db, {
    tenantId: tid,
    entryDate: parsed.data.payoutDate,
    description: `Chit Payout Month ${payout.monthNumber} · ${grp.groupCode} · ${cust.fullName}`,
    referenceType: 'PAYOUT',
    referenceId: payout.id,
    createdByUserId: req.auth!.user.id,
    lines: [
      { accountCode: '2000', debitPaise: payout.grossAmountPaise, creditPaise: 0, memo: 'Gross subscriber payout' },
      { accountCode: '4000', debitPaise: 0, creditPaise: payout.commissionDeductedPaise, memo: 'Foreman commission' },
      { accountCode: '1010', debitPaise: 0, creditPaise: payout.netPayoutPaise, memo: `${parsed.data.paymentChannel} ${parsed.data.transferReference}` },
    ],
  });

  payout.status = 'COMPLETED';
  payout.transferReference = parsed.data.transferReference;
  payout.paymentChannel = parsed.data.paymentChannel;
  payout.payoutDate = parsed.data.payoutDate;
  payout.completedAt = new Date().toISOString();
  payout.journalEntryId = je.id;

  db.notifications.unshift({
    id: generateId('ntf'),
    tenantId: tid,
    userId: payout.userId,
    channel: 'IN_APP',
    title: 'Payout Disbursed',
    message: `Net payout of ₹${(payout.netPayoutPaise / 100).toFixed(2)} processed via ${payout.paymentChannel} (${payout.transferReference}).`,
    read: false,
    createdAt: new Date().toISOString(),
  });
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'PAYOUT_COMPLETED', 'PAYOUT', payout.id, `Completed ${payout.transferReference}`);
  saveDb(db);
  res.json({ success: true, data: { payout, journalEntry: je } });
});

// ---------------------------------------------------------------------------
// ACCOUNTING & EXPENSES
// ---------------------------------------------------------------------------
apiRouter.get('/accounting/overview', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const trialBalance = buildTrialBalance(db, tid);
  const journalEntries = db.journalEntries.filter((j) => j.tenantId === tid);
  const expenses = db.expenses.filter((e) => e.tenantId === tid);
  const cashBook = journalEntries.filter((j) => j.lines.some((l) => l.accountCode === '1000'));
  const bankBook = journalEntries.filter((j) => j.lines.some((l) => l.accountCode === '1010'));
  res.json({
    success: true,
    data: {
      trialBalance,
      journalEntries,
      expenses,
      cashBookCount: cashBook.length,
      bankBookCount: bankBook.length,
    },
  });
});

apiRouter.post('/expenses', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    category: z.enum(['OFFICE_RENT', 'COMPLIANCE_FEE', 'LEGAL', 'SOFTWARE', 'UTILITIES', 'PRINTING', 'OTHER']),
    description: z.string().min(3).max(200),
    amountRupees: z.number().positive(),
    expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    paymentMode: z.enum(['CASH', 'BANK']),
    referenceNo: z.string().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid expense.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const expId = generateId('exp');
  const amountPaise = toPaise(parsed.data.amountRupees);
  const expAcc = parsed.data.category === 'COMPLIANCE_FEE' ? '5010' : parsed.data.category === 'LEGAL' ? '5020' : '5000';
  const je = postJournalEntry(db, {
    tenantId: tid,
    entryDate: parsed.data.expenseDate,
    description: `Expense (${parsed.data.category}): ${parsed.data.description}`,
    referenceType: 'EXPENSE',
    referenceId: expId,
    createdByUserId: req.auth!.user.id,
    lines: [
      { accountCode: expAcc, debitPaise: amountPaise, creditPaise: 0 },
      { accountCode: parsed.data.paymentMode === 'CASH' ? '1000' : '1010', debitPaise: 0, creditPaise: amountPaise },
    ],
  });
  const exp = {
    id: expId,
    tenantId: tid,
    category: parsed.data.category,
    description: parsed.data.description,
    amountPaise,
    expenseDate: parsed.data.expenseDate,
    paymentMode: parsed.data.paymentMode,
    referenceNo: parsed.data.referenceNo || `EXP-${Date.now().toString().slice(-6)}`,
    journalEntryId: je.id,
    createdByUserId: req.auth!.user.id,
    createdAt: new Date().toISOString(),
  };
  db.expenses.unshift(exp);
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'EXPENSE_RECORDED', 'EXPENSE', exp.id, `${exp.category} ₹${(amountPaise / 100).toFixed(2)}`);
  saveDb(db);
  res.status(201).json({ success: true, data: { expense: exp, journalEntry: je } });
});

// ---------------------------------------------------------------------------
// REPORTS & EXPORTS (CSV / Excel-compatible)
// ---------------------------------------------------------------------------
apiRouter.get('/reports/export/:type', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const type = req.params.type;
  if (type === 'collections') {
    const rows = db.payments
      .filter((p) => p.tenantId === tid)
      .map((p) => [
        p.paymentDate,
        db.receipts.find((r) => r.paymentId === p.id)?.receiptNumber || '-',
        db.chitGroups.find((g) => g.id === p.groupId)?.groupCode || '',
        db.customerProfiles.find((c) => c.id === p.customerId)?.fullName || '',
        p.mode,
        (p.amountPaise / 100).toFixed(2),
        p.status,
        p.referenceNo,
      ]);
    return sendCsv(res, 'chitconnect-collections.csv', ['Date', 'Receipt No', 'Group', 'Customer', 'Mode', 'Amount (INR)', 'Status', 'Reference'], rows);
  }
  if (type === 'dues') {
    const rows = db.memberInstallments
      .filter((i) => i.tenantId === tid && i.status !== 'PAID')
      .map((i) => [
        i.dueDate,
        db.chitGroups.find((g) => g.id === i.groupId)?.groupCode || '',
        i.monthNumber,
        i.ticketNumber,
        db.customerProfiles.find((c) => c.id === i.customerId)?.fullName || '',
        ((i.netDuePaise - i.paidPaise) / 100).toFixed(2),
        i.status,
      ]);
    return sendCsv(res, 'chitconnect-pending-dues.csv', ['Due Date', 'Group', 'Month', 'Ticket', 'Customer', 'Balance (INR)', 'Status'], rows);
  }
  if (type === 'ledger') {
    const rows = db.journalEntries
      .filter((j) => j.tenantId === tid)
      .flatMap((j) =>
        j.lines.map((l) => [
          j.entryNumber,
          j.entryDate,
          j.referenceType,
          l.accountCode,
          l.accountName,
          (l.debitPaise / 100).toFixed(2),
          (l.creditPaise / 100).toFixed(2),
          j.description,
        ]),
      );
    return sendCsv(res, 'chitconnect-journal-ledger.csv', ['Entry No', 'Date', 'Ref Type', 'Account Code', 'Account Name', 'Debit (INR)', 'Credit (INR)', 'Description'], rows);
  }
  if (type === 'profit-loss') {
    const tb = buildTrialBalance(db, tid);
    const incomeAndExpense = tb.rows.filter((r) => r.type === 'INCOME' || r.type === 'EXPENSE');
    const rows = incomeAndExpense.map((r) => [
      r.code,
      r.name,
      r.type,
      ((r.type === 'INCOME' ? r.creditPaise - r.debitPaise : r.debitPaise - r.creditPaise) / 100).toFixed(2),
    ]);
    return sendCsv(res, 'chitconnect-profit-loss.csv', ['Account Code', 'Account Name', 'Category', 'Net Amount (INR)'], rows);
  }
  if (type === 'balance-sheet') {
    const tb = buildTrialBalance(db, tid);
    const bsRows = tb.rows.filter((r) => r.type === 'ASSET' || r.type === 'LIABILITY' || r.type === 'EQUITY');
    const rows = bsRows.map((r) => [
      r.code,
      r.name,
      r.type,
      ((r.type === 'ASSET' ? r.debitPaise - r.creditPaise : r.creditPaise - r.debitPaise) / 100).toFixed(2),
    ]);
    return sendCsv(res, 'chitconnect-balance-sheet.csv', ['Account Code', 'Account Name', 'Statement Section', 'Closing Balance (INR)'], rows);
  }
  return res.status(404).json({ success: false, message: 'Unknown report export type.' });
});

// ---------------------------------------------------------------------------
// NOTIFICATIONS, SUBSCRIPTIONS, COMPLIANCE & AUDIT LOGS
// ---------------------------------------------------------------------------
apiRouter.get('/notifications', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const list = db.notifications.filter((n) => n.tenantId === tid && n.userId === req.auth!.user.id);
  res.json({ success: true, data: list });
});

apiRouter.post('/notifications/:id/read', requireAuth, (req, res) => {
  const db = getDb();
  const item = db.notifications.find((n) => n.id === req.params.id && n.userId === req.auth!.user.id);
  if (!item) return res.status(404).json({ success: false, message: 'Notification not found.' });
  item.read = true;
  saveDb(db);
  res.json({ success: true, data: item });
});

apiRouter.post('/notifications/reminders', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const overdue = db.memberInstallments.filter((i) => i.tenantId === tid && (i.status === 'OVERDUE' || i.status === 'DUE'));
  const notifiedUsers = new Set<string>();
  for (const inst of overdue) {
    if (notifiedUsers.has(inst.userId)) continue;
    notifiedUsers.add(inst.userId);
    db.notifications.unshift({
      id: generateId('ntf'),
      tenantId: tid,
      userId: inst.userId,
      channel: 'SMS_LOG',
      title: 'Payment Reminder',
      message: `Friendly reminder: Installment #${inst.monthNumber} due ₹${((inst.netDuePaise - inst.paidPaise) / 100).toFixed(2)}.`,
      read: false,
      createdAt: new Date().toISOString(),
    });
  }
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'REMINDERS_DISPATCHED', 'NOTIFICATION', tid, `Dispatched ${notifiedUsers.size} reminders via dev adapter`);
  saveDb(db);
  res.json({ success: true, data: { sentCount: notifiedUsers.size, adapter: 'DEV_LOGGING_ADAPTER' } });
});

apiRouter.get('/subscriptions', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const current = db.subscriptions.find((s) => s.tenantId === tid) || null;
  const usage = {
    activeGroups: db.chitGroups.filter((g) => g.tenantId === tid && g.status !== 'CLOSED').length,
    totalCustomers: db.customerProfiles.filter((c) => c.tenantId === tid).length,
  };
  res.json({ success: true, data: { plans: db.subscriptionPlans, current, usage } });
});

apiRouter.post('/subscriptions/change', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    planCode: z.enum(['STARTER', 'GROWTH', 'ENTERPRISE']),
    billingCycle: z.enum(['MONTHLY', 'ANNUAL']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Valid plan and billing cycle required.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const plan = db.subscriptionPlans.find((p) => p.code === parsed.data.planCode);
  if (!plan) return res.status(404).json({ success: false, message: 'Plan not found.' });
  let sub = db.subscriptions.find((s) => s.tenantId === tid);
  const amountPaise = parsed.data.billingCycle === 'ANNUAL' ? plan.annualPricePaise : plan.monthlyPricePaise;
  const now = new Date();
  const end = new Date(now.getTime() + (parsed.data.billingCycle === 'ANNUAL' ? 365 : 30) * 86400_000);
  if (!sub) {
    sub = {
      id: generateId('sub'),
      tenantId: tid,
      planCode: plan.code,
      billingCycle: parsed.data.billingCycle,
      status: 'ACTIVE',
      currentPeriodStart: now.toISOString().slice(0, 10),
      currentPeriodEnd: end.toISOString().slice(0, 10),
      amountPaise,
      updatedAt: now.toISOString(),
    };
    db.subscriptions.push(sub);
  } else {
    sub.planCode = plan.code;
    sub.billingCycle = parsed.data.billingCycle;
    sub.status = 'ACTIVE';
    sub.amountPaise = amountPaise;
    sub.currentPeriodStart = now.toISOString().slice(0, 10);
    sub.currentPeriodEnd = end.toISOString().slice(0, 10);
    sub.updatedAt = now.toISOString();
  }
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'SUBSCRIPTION_CHANGED', 'SUBSCRIPTION', sub.id, `Switched to ${plan.code} (${parsed.data.billingCycle})`);
  saveDb(db);
  res.json({ success: true, data: sub });
});

apiRouter.get('/compliance', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  res.json({ success: true, data: db.complianceItems.filter((c) => c.tenantId === tid) });
});

apiRouter.patch('/compliance/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    status: z.enum(['PENDING', 'SUBMITTED', 'VERIFIED']),
    documentRef: z.string().max(100).optional(),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Invalid compliance update.' });
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const item = db.complianceItems.find((c) => c.id === req.params.id && c.tenantId === tid);
  if (!item) return res.status(404).json({ success: false, message: 'Compliance item not found.' });
  item.status = parsed.data.status;
  if (parsed.data.documentRef !== undefined) item.documentRef = parsed.data.documentRef;
  if (parsed.data.notes !== undefined) item.notes = parsed.data.notes;
  item.updatedAt = new Date().toISOString();
  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'COMPLIANCE_UPDATED', 'COMPLIANCE', item.id, `${item.code} marked ${item.status}`);
  saveDb(db);
  res.json({ success: true, data: item });
});

apiRouter.get('/audit-logs', requireAuth, requireRole('ADMIN'), (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  const actionFilter = typeof req.query.action === 'string' ? req.query.action.toLowerCase() : '';
  let logs = db.auditLogs.filter((a) => a.tenantId === tid);
  if (actionFilter) {
    logs = logs.filter((a) => a.action.toLowerCase().includes(actionFilter) || a.details.toLowerCase().includes(actionFilter));
  }
  res.json({ success: true, data: logs.slice(0, 200) });
});

// ---------------------------------------------------------------------------
// CUSTOMER NEXT-MONTH FUND REQUESTS
// ---------------------------------------------------------------------------
apiRouter.get('/fund-requests', requireAuth, (req, res) => {
  const db = getDb();
  const tid = req.auth!.activeTenantId;
  let list = (db.fundRequests || []).filter((r) => r.tenantId === tid);
  if (req.auth!.role === 'CUSTOMER') {
    list = list.filter((r) => r.userId === req.auth!.user.id);
  }
  res.json({
    success: true,
    data: list.map((r) => {
      const cust = db.customerProfiles.find((c) => c.id === r.customerId);
      const grp = db.chitGroups.find((g) => g.id === r.groupId);
      const mem = db.chitMembers.find((m) => m.id === r.memberId);
      return {
        ...r,
        customerName: cust?.fullName || 'Customer',
        customerCode: cust?.customerCode || '',
        customerPhone: cust?.phone || '',
        groupCode: grp?.groupCode || '',
        groupName: grp?.name || '',
        chitValuePaise: grp?.chitValuePaise || 0,
        hasWon: Boolean(mem?.hasWon),
      };
    }),
  });
});

apiRouter.post('/fund-requests', requireAuth, requireRole('CUSTOMER'), (req, res) => {
  const schema = z.object({
    groupId: z.string().min(2),
    targetMonth: z.number().int().min(1).optional(),
    requestedAmountRupees: z.number().positive().optional(),
    reason: z.string().min(3).max(400),
    urgency: z.enum(['NORMAL', 'URGENT']).default('NORMAL'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0]?.message || 'Invalid fund request.' });
  }
  const db = getDb();
  db.fundRequests ||= [];
  const tid = req.auth!.activeTenantId;
  const grp = db.chitGroups.find((g) => g.id === parsed.data.groupId && g.tenantId === tid);
  if (!grp) return res.status(404).json({ success: false, message: 'Chit group not found.' });

  const member = db.chitMembers.find(
    (m) => m.groupId === grp.id && m.tenantId === tid && m.userId === req.auth!.user.id && m.status === 'ACTIVE',
  );
  if (!member) {
    return res.status(403).json({ success: false, message: 'You are not an active member of this chit group.' });
  }
  if (member.hasWon) {
    return res.status(409).json({ success: false, message: 'This ticket has already received a chit payout.' });
  }

  const targetMonth = parsed.data.targetMonth ?? Math.min(grp.durationMonths, grp.currentMonth + 1);
  if (db.fundRequests.some((r) => r.memberId === member.id && r.targetMonth === targetMonth && r.status === 'PENDING')) {
    return res.status(409).json({ success: false, message: `You already have a pending fund request for Month ${targetMonth}.` });
  }

  const requestedAmountPaise = parsed.data.requestedAmountRupees
    ? toPaise(parsed.data.requestedAmountRupees)
    : grp.chitValuePaise;
  const cust = db.customerProfiles.find((c) => c.id === member.customerId)!;

  const item = {
    id: generateId('freq'),
    tenantId: tid,
    groupId: grp.id,
    memberId: member.id,
    customerId: cust.id,
    userId: req.auth!.user.id,
    ticketNumber: member.ticketNumber,
    targetMonth,
    requestedAmountPaise,
    reason: parsed.data.reason.trim(),
    urgency: parsed.data.urgency,
    status: 'PENDING' as const,
    createdAt: new Date().toISOString(),
  };
  db.fundRequests.unshift(item);

  // Notify tenant admins
  const adminLinks = db.tenantUsers.filter((tu) => tu.tenantId === tid && tu.role === 'ADMIN' && tu.active);
  for (const al of adminLinks) {
    db.notifications.unshift({
      id: generateId('ntf'),
      tenantId: tid,
      userId: al.userId,
      channel: 'IN_APP',
      title: `Next-Month Fund Request — ${grp.groupCode}`,
      message: `${cust.fullName} (Ticket #${member.ticketNumber}) requested ₹${(requestedAmountPaise / 100).toLocaleString('en-IN')} for Month ${targetMonth}.`,
      read: false,
      createdAt: new Date().toISOString(),
    });
  }

  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'CUSTOMER', 'FUND_REQUEST_CREATED', 'FUND_REQUEST', item.id, `${cust.fullName} requested funds for ${grp.groupCode} Month ${targetMonth}`);
  saveDb(db);
  res.status(201).json({ success: true, data: item });
});

apiRouter.patch('/fund-requests/:id/review', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({
    status: z.enum(['APPROVED', 'REJECTED', 'FULFILLED']),
    adminRemarks: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Valid review status required.' });
  const db = getDb();
  db.fundRequests ||= [];
  const tid = req.auth!.activeTenantId;
  const item = db.fundRequests.find((r) => r.id === req.params.id && r.tenantId === tid);
  if (!item) return res.status(404).json({ success: false, message: 'Fund request not found.' });

  item.status = parsed.data.status;
  if (parsed.data.adminRemarks !== undefined) item.adminRemarks = parsed.data.adminRemarks.trim();
  item.reviewedByUserId = req.auth!.user.id;
  item.reviewedAt = new Date().toISOString();

  const grp = db.chitGroups.find((g) => g.id === item.groupId);
  db.notifications.unshift({
    id: generateId('ntf'),
    tenantId: tid,
    userId: item.userId,
    channel: 'IN_APP',
    title: `Fund Request ${item.status} — ${grp?.groupCode || ''}`,
    message: `Your Month ${item.targetMonth} fund request was marked ${item.status.toLowerCase()}.${item.adminRemarks ? ` Note: ${item.adminRemarks}` : ''}`,
    read: false,
    createdAt: new Date().toISOString(),
  });

  addAuditLog(db, tid, req.auth!.user.id, req.auth!.user.fullName, 'ADMIN', 'FUND_REQUEST_REVIEWED', 'FUND_REQUEST', item.id, `Marked ${item.status}`);
  saveDb(db);
  res.json({ success: true, data: item });
});
