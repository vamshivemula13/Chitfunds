import fs from 'fs';
import path from 'path';
import { ensureTenantAccounts, postJournalEntry } from './accounting.ts';
import { generateId, hashPassword } from './crypto.ts';
import type {
  ChitGroup,
  ChitMember,
  DatabaseState,
  InstallmentPeriod,
  MemberInstallment,
  SubscriptionPlan,
} from './types.ts';
import { toPaise } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'database');
const DB_FILE = path.join(DATA_DIR, 'chitconnect-db.json');

const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'plan_starter',
    code: 'STARTER',
    name: 'Starter',
    targetAudience: 'For independent organizers launching digital chit books',
    monthlyPricePaise: toPaise(1499),
    annualPricePaise: toPaise(14990),
    maxGroups: 5,
    maxCustomers: 150,
    features: [
      'Up to 5 active chit groups',
      'Up to 150 enrolled customers',
      'Cash collection and PDF receipt books',
      'Installment scheduling and overdue tracking',
      'Double-entry journal foundation',
    ],
  },
  {
    id: 'plan_growth',
    code: 'GROWTH',
    name: 'Growth',
    targetAudience: 'For expanding Telangana chit fund firms',
    monthlyPricePaise: toPaise(3999),
    annualPricePaise: toPaise(39990),
    maxGroups: 25,
    maxCustomers: 1000,
    features: [
      'Up to 25 active chit groups',
      'Up to 1,000 enrolled customers',
      'Razorpay online payments and webhooks',
      'Automated SMS / WhatsApp reminder logs',
      'Draw management, payouts and compliance tracker',
    ],
  },
  {
    id: 'plan_enterprise',
    code: 'ENTERPRISE',
    name: 'Enterprise',
    targetAudience: 'For multi-branch registered foreman companies',
    monthlyPricePaise: toPaise(9999),
    annualPricePaise: toPaise(99990),
    maxGroups: 200,
    maxCustomers: 15000,
    features: [
      'Up to 200 active chit groups',
      'Up to 15,000 enrolled customers',
      'Priority audit log exports and retention',
      'Dedicated regulatory compliance workspace',
      'Custom accounting chart & financial exports',
    ],
  },
];

export function generateGroupSchedule(
  db: DatabaseState,
  group: ChitGroup,
  members: ChitMember[],
): void {
  const start = new Date(`${group.startDate}T00:00:00.000Z`);
  for (let m = 1; m <= group.durationMonths; m++) {
    const dueDate = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + (m - 1), group.monthlyDueDay));
    const dueDateIso = dueDate.toISOString().slice(0, 10);
    const dividendPerMemberPaise =
      group.dividendEnabled && m > 1 ? Math.round(group.monthlyInstallmentPaise * 0.04) : 0;
    const netPayablePaise = group.monthlyInstallmentPaise - dividendPerMemberPaise;

    let period = db.installmentPeriods.find(
      (p) => p.groupId === group.id && p.monthNumber === m,
    );
    if (!period) {
      period = {
        id: generateId('per'),
        tenantId: group.tenantId,
        groupId: group.id,
        monthNumber: m,
        dueDate: dueDateIso,
        installmentAmountPaise: group.monthlyInstallmentPaise,
        dividendPerMemberPaise,
        netPayablePaise,
      };
      db.installmentPeriods.push(period);
    }

    for (const member of members) {
      if (member.status !== 'ACTIVE') continue;
      const exists = db.memberInstallments.some(
        (mi) => mi.periodId === period!.id && mi.memberId === member.id,
      );
      if (exists) continue;
      const todayIso = new Date().toISOString().slice(0, 10);
      const status: MemberInstallment['status'] =
        dueDateIso < todayIso ? 'OVERDUE' : m === group.currentMonth ? 'DUE' : 'UPCOMING';
      db.memberInstallments.push({
        id: generateId('inst'),
        tenantId: group.tenantId,
        groupId: group.id,
        periodId: period.id,
        memberId: member.id,
        customerId: member.customerId,
        userId: member.userId,
        ticketNumber: member.ticketNumber,
        monthNumber: m,
        dueDate: dueDateIso,
        baseAmountPaise: group.monthlyInstallmentPaise,
        dividendPaise: dividendPerMemberPaise,
        lateFeePaise: 0,
        netDuePaise: netPayablePaise,
        paidPaise: 0,
        status,
      });
    }
  }
}

export function createSeedComplianceItems(tenantId: string) {
  const now = new Date().toISOString();
  return [
    {
      id: generateId('cmp'),
      tenantId,
      code: 'ACT_1982_REG',
      title: 'Foreman / Organizer Registration Certificate',
      authority: 'Chit Registrar, Government of Telangana',
      status: 'SUBMITTED' as const,
      documentRef: 'TG-REG-2026-0194',
      notes: 'Pending final physical verification before enabling live payment settlement.',
      updatedAt: now,
    },
    {
      id: generateId('cmp'),
      tenantId,
      code: 'PRIOR_SANCTION',
      title: 'Prior Sanction Order (PSO) per Chit Series',
      authority: 'Assistant Registrar of Chits',
      status: 'VERIFIED' as const,
      documentRef: 'PSO/HYD/2026/0042',
      notes: 'Verified for active sandbox demonstration groups.',
      updatedAt: now,
    },
    {
      id: generateId('cmp'),
      tenantId,
      code: 'SECURITY_DEPOSIT',
      title: 'Bank Fixed Deposit Security Compliance (Section 20)',
      authority: 'Approved Scheduled Bank',
      status: 'PENDING' as const,
      documentRef: '',
      notes: 'Upload FD receipt copy after legal review.',
      updatedAt: now,
    },
    {
      id: generateId('cmp'),
      tenantId,
      code: 'KYC_AML_POLICY',
      title: 'Subscriber KYC & Agreement Retention Workflow',
      authority: 'Internal Legal Counsel',
      status: 'VERIFIED' as const,
      documentRef: 'SOP-KYC-V1',
      notes: 'Masked PAN/Aadhaar storage and access-controlled document review enabled.',
      updatedAt: now,
    },
  ];
}

function buildInitialSeedState(): DatabaseState {
  const now = new Date().toISOString();

  // Demo seed credentials (hashed immediately via scrypt; never stored in plaintext)
  const adminPasswordHash = hashPassword('ChitAdmin@2026');
  const customerPasswordHash = hashPassword('ChitCust@2026');

  const tenantAId = 'ten_slncf_hyd';
  const tenantBId = 'ten_kakatiya_wgl';

  const adminAId = 'usr_admin_sri';
  const adminBId = 'usr_admin_kak';

  const custPriyaId = 'usr_cust_priya';
  const custRameshId = 'usr_cust_ramesh';
  const custSrinivasId = 'usr_cust_srinivas';
  const custAnithaId = 'usr_cust_anitha';
  const custMaheshId = 'usr_cust_mahesh';
  const custKavithaId = 'usr_cust_kavitha';
  const custVenkatId = 'usr_cust_venkat';

  const db: DatabaseState = {
    schemaVersion: 1,
    users: [
      {
        id: adminAId,
        email: 'admin@lakshmichits.in',
        fullName: 'Venkatesh Rao Vemula',
        phone: '+91 98480 11223',
        passwordHash: adminPasswordHash,
        role: 'ADMIN',
        avatarUrl: '/src/assets/images/avatar_admin_sri_1797844311716.jpg',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminBId,
        email: 'admin@kakatiyachits.in',
        fullName: 'Padmavathi Reddy K.',
        phone: '+91 98490 55442',
        passwordHash: adminPasswordHash,
        role: 'ADMIN',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custPriyaId,
        email: 'priya.reddy@example.in',
        fullName: 'Priya Reddy Nallamala',
        phone: '+91 90001 23456',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        avatarUrl: '/src/assets/images/avatar_customer_priya_1797844309960.jpg',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custRameshId,
        email: 'ramesh.goud@example.in',
        fullName: 'Ramesh Goud T.',
        phone: '+91 90002 34567',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custSrinivasId,
        email: 'srinivas.k@example.in',
        fullName: 'Srinivas Kulkarni',
        phone: '+91 90003 45678',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custAnithaId,
        email: 'anitha.d@example.in',
        fullName: 'Anitha Deshpande',
        phone: '+91 90004 56789',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custMaheshId,
        email: 'mahesh.p@example.in',
        fullName: 'Maheshwar Paturi',
        phone: '+91 90005 67890',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custKavithaId,
        email: 'kavitha.m@example.in',
        fullName: 'Kavitha Muppala',
        phone: '+91 90006 78901',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: custVenkatId,
        email: 'venkat.b@example.in',
        fullName: 'Venkatachalam B.',
        phone: '+91 90007 89012',
        passwordHash: customerPasswordHash,
        role: 'CUSTOMER',
        active: true,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    refreshTokens: [],
    tenants: [
      {
        id: tenantAId,
        code: 'SLNCF',
        name: 'Sri Lakshmi Narasimha Chit Funds',
        legalName: 'Sri Lakshmi Narasimha Chit Funds Pvt Ltd',
        city: 'Hyderabad',
        district: 'Hyderabad',
        state: 'Telangana',
        pincode: '500038',
        foremanName: 'Venkatesh Rao Vemula',
        foremanRegistrationNo: 'TG-HYD-CF-2021-0842',
        gstin: '36AABCS1429B1Z5',
        phone: '+91 40 2374 8810',
        email: 'office@lakshmichits.in',
        address: 'Plot 42, SR Nagar Main Road, Hyderabad, Telangana 500038',
        bankName: 'Union Bank of India',
        bankAccountMasked: '********4412',
        ifscCode: 'UBIN0534118',
        sandboxMode: true,
        operationsEnabled: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: tenantBId,
        code: 'KHCF',
        name: 'Kakatiya Heritage Chits',
        legalName: 'Kakatiya Heritage Chits Pvt Ltd',
        city: 'Warangal',
        district: 'Hanamkonda',
        state: 'Telangana',
        pincode: '506001',
        foremanName: 'Padmavathi Reddy K.',
        foremanRegistrationNo: 'TG-WGL-CF-2022-0319',
        gstin: '36AABCK9812D1Z2',
        phone: '+91 870 245 7710',
        email: 'office@kakatiyachits.in',
        address: 'Door 2-4-118, Nakkalagutta, Hanamkonda, Telangana 506001',
        bankName: 'State Bank of India',
        bankAccountMasked: '********7834',
        ifscCode: 'SBIN0020145',
        sandboxMode: true,
        operationsEnabled: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    tenantUsers: [
      { id: generateId('tu'), tenantId: tenantAId, userId: adminAId, role: 'ADMIN', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantBId, userId: adminBId, role: 'ADMIN', active: true, createdAt: now },
      // Priya participates in BOTH organizations without duplicating user identity
      { id: generateId('tu'), tenantId: tenantAId, userId: custPriyaId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantBId, userId: custPriyaId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantAId, userId: custRameshId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantAId, userId: custSrinivasId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantAId, userId: custAnithaId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantAId, userId: custMaheshId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantBId, userId: custKavithaId, role: 'CUSTOMER', active: true, createdAt: now },
      { id: generateId('tu'), tenantId: tenantBId, userId: custVenkatId, role: 'CUSTOMER', active: true, createdAt: now },
    ],
    tenantSettings: [
      {
        tenantId: tenantAId,
        receiptPrefix: 'SLN',
        defaultCommissionPct: 5,
        defaultLateFeePaise: toPaise(150),
        graceDays: 5,
        notifySmsEnabled: true,
        notifyWhatsappEnabled: true,
        notifyEmailEnabled: true,
        complianceAcknowledged: true,
        updatedAt: now,
      },
      {
        tenantId: tenantBId,
        receiptPrefix: 'KHC',
        defaultCommissionPct: 5,
        defaultLateFeePaise: toPaise(100),
        graceDays: 5,
        notifySmsEnabled: true,
        notifyWhatsappEnabled: false,
        notifyEmailEnabled: true,
        complianceAcknowledged: true,
        updatedAt: now,
      },
    ],
    customerProfiles: [
      {
        id: 'cp_priya_a',
        userId: custPriyaId,
        tenantId: tenantAId,
        customerCode: 'SLN-C001',
        fullName: 'Priya Reddy Nallamala',
        email: 'priya.reddy@example.in',
        phone: '+91 90001 23456',
        occupation: 'Senior Software Analyst',
        monthlyIncomePaise: toPaise(145000),
        address: 'Flat 304, Madhapur Heights, Hyderabad',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500081',
        panMasked: 'ABCPR****F',
        aadhaarMasked: '********4821',
        kycStatus: 'VERIFIED',
        active: true,
        createdAt: now,
      },
      {
        id: 'cp_ramesh_a',
        userId: custRameshId,
        tenantId: tenantAId,
        customerCode: 'SLN-C002',
        fullName: 'Ramesh Goud T.',
        email: 'ramesh.goud@example.in',
        phone: '+91 90002 34567',
        occupation: 'Hardware Retail Proprietor',
        monthlyIncomePaise: toPaise(110000),
        address: 'Shop 12, Kukatpally Main Road',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500072',
        panMasked: 'BGHPR****K',
        aadhaarMasked: '********7732',
        kycStatus: 'VERIFIED',
        active: true,
        createdAt: now,
      },
      {
        id: 'cp_srinivas_a',
        userId: custSrinivasId,
        tenantId: tenantAId,
        customerCode: 'SLN-C003',
        fullName: 'Srinivas Kulkarni',
        email: 'srinivas.k@example.in',
        phone: '+91 90003 45678',
        occupation: 'Chartered Consultant',
        monthlyIncomePaise: toPaise(180000),
        address: '8-3-945, Ameerpet, Hyderabad',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500016',
        panMasked: 'CDKPQ****M',
        aadhaarMasked: '********9104',
        kycStatus: 'VERIFIED',
        active: true,
        createdAt: now,
      },
      {
        id: 'cp_anitha_a',
        userId: custAnithaId,
        tenantId: tenantAId,
        customerCode: 'SLN-C004',
        fullName: 'Anitha Deshpande',
        email: 'anitha.d@example.in',
        phone: '+91 90004 56789',
        occupation: 'Dental Surgeon',
        monthlyIncomePaise: toPaise(160000),
        address: 'Road No 10, Banjara Hills',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500034',
        panMasked: 'DFHPA****L',
        aadhaarMasked: '********2289',
        kycStatus: 'PENDING',
        active: true,
        createdAt: now,
      },
      {
        id: 'cp_mahesh_a',
        userId: custMaheshId,
        tenantId: tenantAId,
        customerCode: 'SLN-C005',
        fullName: 'Maheshwar Paturi',
        email: 'mahesh.p@example.in',
        phone: '+91 90005 67890',
        occupation: 'Logistics Fleet Owner',
        monthlyIncomePaise: toPaise(135000),
        address: 'Plot 19, Miyapur Colony',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500049',
        panMasked: 'EJMPK****R',
        aadhaarMasked: '********6615',
        kycStatus: 'VERIFIED',
        active: true,
        createdAt: now,
      },
      // Tenant B customers (strictly isolated from Admin A)
      {
        id: 'cp_priya_b',
        userId: custPriyaId,
        tenantId: tenantBId,
        customerCode: 'KHC-C001',
        fullName: 'Priya Reddy Nallamala',
        email: 'priya.reddy@example.in',
        phone: '+91 90001 23456',
        occupation: 'Senior Software Analyst',
        monthlyIncomePaise: toPaise(145000),
        address: 'Flat 304, Madhapur Heights, Hyderabad',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500081',
        panMasked: 'ABCPR****F',
        aadhaarMasked: '********4821',
        kycStatus: 'VERIFIED',
        active: true,
        createdAt: now,
      },
      {
        id: 'cp_kavitha_b',
        userId: custKavithaId,
        tenantId: tenantBId,
        customerCode: 'KHC-C002',
        fullName: 'Kavitha Muppala',
        email: 'kavitha.m@example.in',
        phone: '+91 90006 78901',
        occupation: 'Textile Merchant',
        monthlyIncomePaise: toPaise(95000),
        address: 'Station Road, Hanamkonda',
        city: 'Warangal',
        state: 'Telangana',
        pincode: '506001',
        panMasked: 'GHYPK****T',
        aadhaarMasked: '********5540',
        kycStatus: 'VERIFIED',
        active: true,
        createdAt: now,
      },
      {
        id: 'cp_venkat_b',
        userId: custVenkatId,
        tenantId: tenantBId,
        customerCode: 'KHC-C003',
        fullName: 'Venkatachalam B.',
        email: 'venkat.b@example.in',
        phone: '+91 90007 89012',
        occupation: 'Pharmacy Director',
        monthlyIncomePaise: toPaise(125000),
        address: 'Kazipet Main Road, Warangal',
        city: 'Warangal',
        state: 'Telangana',
        pincode: '506003',
        panMasked: 'JKLMN****P',
        aadhaarMasked: '********3308',
        kycStatus: 'PENDING',
        active: true,
        createdAt: now,
      },
    ],
    nominees: [
      { id: generateId('nom'), customerId: 'cp_priya_a', name: 'Karthik Reddy Nallamala', relationship: 'Spouse', phone: '+91 90001 99887', sharePct: 100 },
      { id: generateId('nom'), customerId: 'cp_ramesh_a', name: 'Lakshmi Goud', relationship: 'Spouse', phone: '+91 90002 88776', sharePct: 100 },
      { id: generateId('nom'), customerId: 'cp_srinivas_a', name: 'Meera Kulkarni', relationship: 'Mother', phone: '+91 90003 77665', sharePct: 100 },
      { id: generateId('nom'), customerId: 'cp_kavitha_b', name: 'Sudhakar Muppala', relationship: 'Spouse', phone: '+91 90006 11220', sharePct: 100 },
    ],
    kycDocuments: [
      {
        id: generateId('kyc'),
        tenantId: tenantAId,
        customerId: 'cp_priya_a',
        docType: 'PAN',
        documentNumberMasked: 'ABCPR****F',
        fileName: 'priya_pan_verified.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: 184220,
        status: 'VERIFIED',
        verifiedBy: adminAId,
        verifiedAt: now,
        uploadedAt: now,
      },
      {
        id: generateId('kyc'),
        tenantId: tenantAId,
        customerId: 'cp_priya_a',
        docType: 'AADHAAR',
        documentNumberMasked: '********4821',
        fileName: 'priya_aadhaar_masked.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: 242110,
        status: 'VERIFIED',
        verifiedBy: adminAId,
        verifiedAt: now,
        uploadedAt: now,
      },
      {
        id: generateId('kyc'),
        tenantId: tenantAId,
        customerId: 'cp_anitha_a',
        docType: 'AADHAAR',
        documentNumberMasked: '********2289',
        fileName: 'anitha_aadhaar_pending.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: 198340,
        status: 'PENDING',
        remarks: 'Awaiting organizer physical check',
        uploadedAt: now,
      },
      {
        id: generateId('kyc'),
        tenantId: tenantBId,
        customerId: 'cp_venkat_b',
        docType: 'PAN',
        documentNumberMasked: 'JKLMN****P',
        fileName: 'venkat_pan_copy.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: 145100,
        status: 'PENDING',
        uploadedAt: now,
      },
    ],
    chitProducts: [
      {
        id: 'prod_1l_a',
        tenantId: tenantAId,
        name: 'Standard 1 Lakh Monthly Chit',
        chitValuePaise: toPaise(100000),
        memberCount: 20,
        durationMonths: 20,
        monthlyInstallmentPaise: toPaise(5000),
        commissionPct: 5,
        lateFeePaise: toPaise(150),
        description: 'Classic ₹1,00,000 fixed-sequence monthly scheme suitable for salaried subscribers.',
        active: true,
      },
      {
        id: 'prod_2l_a',
        tenantId: tenantAId,
        name: 'Growth 2 Lakh Business Chit',
        chitValuePaise: toPaise(200000),
        memberCount: 20,
        durationMonths: 20,
        monthlyInstallmentPaise: toPaise(10000),
        commissionPct: 5,
        lateFeePaise: toPaise(250),
        description: 'Designed for small business owners requiring predictable liquidity.',
        active: true,
      },
      {
        id: 'prod_50k_b',
        tenantId: tenantBId,
        name: 'Warangal Savings 50K Series',
        chitValuePaise: toPaise(50000),
        memberCount: 10,
        durationMonths: 10,
        monthlyInstallmentPaise: toPaise(5000),
        commissionPct: 5,
        lateFeePaise: toPaise(100),
        description: 'Short-tenure 10-month community chit group.',
        active: true,
      },
    ],
    chitGroups: [
      {
        id: 'grp_sln_2026a',
        tenantId: tenantAId,
        productId: 'prod_1l_a',
        groupCode: 'SLN-2026-A1',
        name: 'SR Nagar 1L Monthly Series A1',
        psoNumber: 'PSO/HYD/2026/0042',
        commencementCertNo: 'CC/HYD/2026/011',
        chitValuePaise: toPaise(100000),
        memberCount: 5,
        durationMonths: 5,
        monthlyInstallmentPaise: toPaise(20000),
        commissionPct: 5,
        lateFeePaise: toPaise(150),
        dividendEnabled: true,
        drawMethod: 'FIXED_SEQUENCE',
        startDate: '2026-09-05',
        monthlyDueDay: 5,
        currentMonth: 4,
        status: 'ACTIVE',
        agreementTerms:
          'Governed by the Chit Funds Act, 1982 and Telangana Chit Fund Rules. Fixed-sequence monthly allotment with 5% foreman commission deducted prior to payout.',
        createdAt: now,
      },
      {
        id: 'grp_sln_2026b',
        tenantId: tenantAId,
        productId: 'prod_2l_a',
        groupCode: 'SLN-2026-B2',
        name: 'Madhapur 2L Business Series B2',
        psoNumber: 'PSO/HYD/2026/0089',
        commencementCertNo: 'CC/HYD/2026/028',
        chitValuePaise: toPaise(200000),
        memberCount: 10,
        durationMonths: 10,
        monthlyInstallmentPaise: toPaise(20000),
        commissionPct: 5,
        lateFeePaise: toPaise(250),
        dividendEnabled: false,
        drawMethod: 'FIXED_SEQUENCE',
        startDate: '2026-11-10',
        monthlyDueDay: 10,
        currentMonth: 2,
        status: 'ACTIVE',
        agreementTerms:
          'Fixed monthly installment with zero auction discount; foreman commission is 5% of gross chit value.',
        createdAt: now,
      },
      {
        id: 'grp_khc_2026a',
        tenantId: tenantBId,
        productId: 'prod_50k_b',
        groupCode: 'KHC-2026-W1',
        name: 'Hanamkonda 50K Heritage Series',
        psoNumber: 'PSO/WGL/2026/0014',
        commencementCertNo: 'CC/WGL/2026/007',
        chitValuePaise: toPaise(50000),
        memberCount: 10,
        durationMonths: 10,
        monthlyInstallmentPaise: toPaise(5000),
        commissionPct: 5,
        lateFeePaise: toPaise(100),
        dividendEnabled: false,
        drawMethod: 'FIXED_SEQUENCE',
        startDate: '2026-10-08',
        monthlyDueDay: 8,
        currentMonth: 3,
        status: 'ACTIVE',
        agreementTerms: 'Registered under Warangal jurisdiction; fixed-sequence draw every 8th of the month.',
        createdAt: now,
      },
    ],
    chitMembers: [
      { id: 'mem_a1_1', tenantId: tenantAId, groupId: 'grp_sln_2026a', customerId: 'cp_priya_a', userId: custPriyaId, ticketNumber: 1, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: true, wonMonth: 1 },
      { id: 'mem_a1_2', tenantId: tenantAId, groupId: 'grp_sln_2026a', customerId: 'cp_ramesh_a', userId: custRameshId, ticketNumber: 2, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: true, wonMonth: 2 },
      { id: 'mem_a1_3', tenantId: tenantAId, groupId: 'grp_sln_2026a', customerId: 'cp_srinivas_a', userId: custSrinivasId, ticketNumber: 3, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },
      { id: 'mem_a1_4', tenantId: tenantAId, groupId: 'grp_sln_2026a', customerId: 'cp_anitha_a', userId: custAnithaId, ticketNumber: 4, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },
      { id: 'mem_a1_5', tenantId: tenantAId, groupId: 'grp_sln_2026a', customerId: 'cp_mahesh_a', userId: custMaheshId, ticketNumber: 5, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },

      { id: 'mem_b2_1', tenantId: tenantAId, groupId: 'grp_sln_2026b', customerId: 'cp_priya_a', userId: custPriyaId, ticketNumber: 1, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },
      { id: 'mem_b2_2', tenantId: tenantAId, groupId: 'grp_sln_2026b', customerId: 'cp_srinivas_a', userId: custSrinivasId, ticketNumber: 2, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },
      { id: 'mem_b2_3', tenantId: tenantAId, groupId: 'grp_sln_2026b', customerId: 'cp_mahesh_a', userId: custMaheshId, ticketNumber: 3, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },

      // Tenant B members
      { id: 'mem_w1_1', tenantId: tenantBId, groupId: 'grp_khc_2026a', customerId: 'cp_priya_b', userId: custPriyaId, ticketNumber: 1, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },
      { id: 'mem_w1_2', tenantId: tenantBId, groupId: 'grp_khc_2026a', customerId: 'cp_kavitha_b', userId: custKavithaId, ticketNumber: 2, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: true, wonMonth: 1 },
      { id: 'mem_w1_3', tenantId: tenantBId, groupId: 'grp_khc_2026a', customerId: 'cp_venkat_b', userId: custVenkatId, ticketNumber: 3, status: 'ACTIVE', agreementAccepted: true, joinedAt: now, hasWon: false },
    ],
    installmentPeriods: [],
    memberInstallments: [],
    payments: [],
    gatewayTransactions: [],
    webhookEvents: [],
    receipts: [],
    monthlyDraws: [],
    payouts: [],
    accounts: [],
    journalEntries: [],
    expenses: [],
    subscriptionPlans: SUBSCRIPTION_PLANS,
    subscriptions: [
      {
        id: 'sub_a',
        tenantId: tenantAId,
        planCode: 'GROWTH',
        billingCycle: 'ANNUAL',
        status: 'ACTIVE',
        currentPeriodStart: '2026-04-01',
        currentPeriodEnd: '2027-03-31',
        amountPaise: toPaise(39990),
        updatedAt: now,
      },
      {
        id: 'sub_b',
        tenantId: tenantBId,
        planCode: 'STARTER',
        billingCycle: 'MONTHLY',
        status: 'ACTIVE',
        currentPeriodStart: '2026-12-01',
        currentPeriodEnd: '2026-12-31',
        amountPaise: toPaise(1499),
        updatedAt: now,
      },
    ],
    notifications: [
      {
        id: generateId('ntf'),
        tenantId: tenantAId,
        userId: custPriyaId,
        channel: 'IN_APP',
        title: 'Installment #4 Ready',
        message: 'Your Month 4 installment for SR Nagar 1L Monthly Series A1 is open for payment.',
        read: false,
        createdAt: now,
      },
      {
        id: generateId('ntf'),
        tenantId: tenantAId,
        userId: adminAId,
        channel: 'IN_APP',
        title: 'KYC Verification Pending',
        message: 'Anitha Deshpande uploaded Aadhaar proof awaiting organizer review.',
        read: false,
        createdAt: now,
      },
      {
        id: generateId('ntf'),
        tenantId: tenantBId,
        userId: adminBId,
        channel: 'IN_APP',
        title: 'Warangal Draw Reminder',
        message: 'Month 3 draw for Hanamkonda 50K Heritage Series is scheduled.',
        read: false,
        createdAt: now,
      },
    ],
    complianceItems: [
      ...createSeedComplianceItems(tenantAId),
      ...createSeedComplianceItems(tenantBId),
    ],
    auditLogs: [
      {
        id: generateId('aud'),
        tenantId: tenantAId,
        actorUserId: adminAId,
        actorName: 'Venkatesh Rao Vemula',
        actorRole: 'ADMIN',
        action: 'TENANT_INITIALIZED',
        entityType: 'TENANT',
        entityId: tenantAId,
        details: 'Initialized isolated workspace for Sri Lakshmi Narasimha Chit Funds.',
        createdAt: now,
      },
      {
        id: generateId('aud'),
        tenantId: tenantBId,
        actorUserId: adminBId,
        actorName: 'Padmavathi Reddy K.',
        actorRole: 'ADMIN',
        action: 'TENANT_INITIALIZED',
        entityType: 'TENANT',
        entityId: tenantBId,
        details: 'Initialized isolated workspace for Kakatiya Heritage Chits.',
        createdAt: now,
      },
    ],
  };

  // Bootstrap double-entry charts of accounts
  ensureTenantAccounts(db, tenantAId);
  ensureTenantAccounts(db, tenantBId);

  // Generate schedules for all groups
  for (const grp of db.chitGroups) {
    const members = db.chitMembers.filter((m) => m.groupId === grp.id);
    generateGroupSchedule(db, grp, members);
  }

  // Record realistic paid installments for Months 1-2 (and partial Month 3) in Tenant A
  let receiptSeqA = 1;
  const seedPaid = (groupId: string, maxMonth: number, skipCustomerId?: string) => {
    const insts = db.memberInstallments.filter(
      (i) => i.groupId === groupId && i.monthNumber <= maxMonth && i.customerId !== skipCustomerId,
    );
    for (const inst of insts) {
      const grp = db.chitGroups.find((g) => g.id === inst.groupId)!;
      const cust = db.customerProfiles.find((c) => c.id === inst.customerId)!;
      const isOnline = inst.ticketNumber % 2 === 1;
      const payId = generateId('pay');
      const recId = generateId('rec');
      const payDate = inst.dueDate;
      const refNo = isOnline ? `RZP_SEED_${inst.monthNumber}${inst.ticketNumber}` : `CSH_${inst.monthNumber}${inst.ticketNumber}`;
      const je = postJournalEntry(db, {
        tenantId: grp.tenantId,
        entryDate: payDate,
        description: `Installment #${inst.monthNumber} · ${grp.groupCode} · ${cust.fullName}`,
        referenceType: 'PAYMENT',
        referenceId: payId,
        createdByUserId: grp.tenantId === tenantAId ? adminAId : adminBId,
        lines: [
          {
            accountCode: isOnline ? '1010' : '1000',
            debitPaise: inst.netDuePaise,
            creditPaise: 0,
            memo: isOnline ? 'Online settlement' : 'Cash receipt',
          },
          {
            accountCode: '2000',
            debitPaise: 0,
            creditPaise: inst.netDuePaise,
            memo: `Ticket #${inst.ticketNumber} liability pool`,
          },
        ],
      });
      const payment = {
        id: payId,
        tenantId: grp.tenantId,
        groupId: grp.id,
        installmentId: inst.id,
        memberId: inst.memberId,
        customerId: inst.customerId,
        userId: inst.userId,
        amountPaise: inst.netDuePaise,
        mode: isOnline ? ('ONLINE_UPI' as const) : ('CASH' as const),
        status: 'VERIFIED' as const,
        paymentDate: payDate,
        referenceNo: refNo,
        remarks: isOnline ? 'Verified online UPI collection' : 'Collected at office counter',
        recordedByUserId: grp.tenantId === tenantAId ? adminAId : adminBId,
        receiptId: recId,
        journalEntryId: je.id,
        createdAt: new Date(`${payDate}T09:30:00.000Z`).toISOString(),
      };
      db.payments.push(payment);
      const prefix = grp.tenantId === tenantAId ? 'SLN' : 'KHC';
      db.receipts.push({
        id: recId,
        tenantId: grp.tenantId,
        receiptNumber: `${prefix}-2026-${String(receiptSeqA++).padStart(5, '0')}`,
        paymentId: payId,
        groupId: grp.id,
        groupCode: grp.groupCode,
        groupName: grp.name,
        customerId: cust.id,
        customerName: cust.fullName,
        ticketNumber: inst.ticketNumber,
        monthNumber: inst.monthNumber,
        amountPaise: inst.netDuePaise,
        mode: payment.mode,
        paymentDate: payDate,
        referenceNo: refNo,
        status: 'ISSUED',
        issuedAt: payment.createdAt,
      });
      inst.paidPaise = inst.netDuePaise;
      inst.status = 'PAID';
      inst.paidAt = payment.createdAt;
    }
  };

  seedPaid('grp_sln_2026a', 2);
  seedPaid('grp_sln_2026a', 3, 'cp_anitha_a'); // Leave Anitha overdue in Month 3 for tracking!
  seedPaid('grp_sln_2026b', 1);
  seedPaid('grp_khc_2026a', 2, 'cp_venkat_b');

  // Seed completed draws & payouts in Tenant A
  const draw1Id = 'drw_sln_a1_m1';
  const payout1Id = 'pyo_sln_a1_m1';
  const jePayout1 = postJournalEntry(db, {
    tenantId: tenantAId,
    entryDate: '2026-09-12',
    description: 'Chit Payout Month 1 · SLN-2026-A1 · Priya Reddy Nallamala',
    referenceType: 'PAYOUT',
    referenceId: payout1Id,
    createdByUserId: adminAId,
    lines: [
      { accountCode: '2000', debitPaise: toPaise(100000), creditPaise: 0, memo: 'Gross chit pool payout' },
      { accountCode: '4000', debitPaise: 0, creditPaise: toPaise(5000), memo: 'Foreman commission (5%)' },
      { accountCode: '1010', debitPaise: 0, creditPaise: toPaise(95000), memo: 'NEFT net disbursement' },
    ],
  });
  db.monthlyDraws.push({
    id: draw1Id,
    tenantId: tenantAId,
    groupId: 'grp_sln_2026a',
    monthNumber: 1,
    drawDate: '2026-09-10',
    method: 'FIXED_SEQUENCE',
    status: 'APPROVED',
    winnerMemberId: 'mem_a1_1',
    winnerCustomerId: 'cp_priya_a',
    winnerCustomerName: 'Priya Reddy Nallamala',
    winnerTicketNumber: 1,
    grossPotPaise: toPaise(100000),
    commissionPaise: toPaise(5000),
    discountPaise: 0,
    netPayoutPaise: toPaise(95000),
    notes: 'Month 1 fixed-sequence allotment approved by foreman.',
    approvedByUserId: adminAId,
    approvedAt: '2026-09-10T12:00:00.000Z',
    createdAt: '2026-09-10T10:00:00.000Z',
  });
  db.payouts.push({
    id: payout1Id,
    tenantId: tenantAId,
    drawId: draw1Id,
    groupId: 'grp_sln_2026a',
    memberId: 'mem_a1_1',
    customerId: 'cp_priya_a',
    userId: custPriyaId,
    monthNumber: 1,
    grossAmountPaise: toPaise(100000),
    commissionDeductedPaise: toPaise(5000),
    otherDeductionsPaise: 0,
    netPayoutPaise: toPaise(95000),
    status: 'COMPLETED',
    payoutDate: '2026-09-12',
    transferReference: 'NEFT-UBIN2609128831',
    paymentChannel: 'NEFT',
    documentName: 'priya_m1_payout_voucher.pdf',
    approvedByUserId: adminAId,
    approvedAt: '2026-09-11T09:00:00.000Z',
    completedAt: '2026-09-12T14:20:00.000Z',
    journalEntryId: jePayout1.id,
    createdAt: '2026-09-10T12:10:00.000Z',
  });

  const draw2Id = 'drw_sln_a1_m2';
  db.monthlyDraws.push({
    id: draw2Id,
    tenantId: tenantAId,
    groupId: 'grp_sln_2026a',
    monthNumber: 2,
    drawDate: '2026-10-10',
    method: 'FIXED_SEQUENCE',
    status: 'APPROVED',
    winnerMemberId: 'mem_a1_2',
    winnerCustomerId: 'cp_ramesh_a',
    winnerCustomerName: 'Ramesh Goud T.',
    winnerTicketNumber: 2,
    grossPotPaise: toPaise(100000),
    commissionPaise: toPaise(5000),
    discountPaise: 0,
    netPayoutPaise: toPaise(95000),
    notes: 'Month 2 fixed-sequence allotment approved.',
    approvedByUserId: adminAId,
    approvedAt: '2026-10-10T12:00:00.000Z',
    createdAt: '2026-10-10T10:00:00.000Z',
  });
  db.payouts.push({
    id: 'pyo_sln_a1_m2',
    tenantId: tenantAId,
    drawId: draw2Id,
    groupId: 'grp_sln_2026a',
    memberId: 'mem_a1_2',
    customerId: 'cp_ramesh_a',
    userId: custRameshId,
    monthNumber: 2,
    grossAmountPaise: toPaise(100000),
    commissionDeductedPaise: toPaise(5000),
    otherDeductionsPaise: 0,
    netPayoutPaise: toPaise(95000),
    status: 'PENDING_APPROVAL',
    paymentChannel: 'RTGS',
    createdAt: '2026-10-10T12:10:00.000Z',
  });

  // Seed sample expense in Tenant A
  const expId = generateId('exp');
  const jeExp = postJournalEntry(db, {
    tenantId: tenantAId,
    entryDate: '2026-11-01',
    description: 'Office rent · SR Nagar branch (November 2026)',
    referenceType: 'EXPENSE',
    referenceId: expId,
    createdByUserId: adminAId,
    lines: [
      { accountCode: '5000', debitPaise: toPaise(18000), creditPaise: 0, memo: 'Monthly office rent' },
      { accountCode: '1010', debitPaise: 0, creditPaise: toPaise(18000), memo: 'Bank transfer' },
    ],
  });
  db.expenses.push({
    id: expId,
    tenantId: tenantAId,
    category: 'OFFICE_RENT',
    description: 'SR Nagar branch office rent (November 2026)',
    amountPaise: toPaise(18000),
    expenseDate: '2026-11-01',
    paymentMode: 'BANK',
    referenceNo: 'NEFT-RENT-NOV26',
    journalEntryId: jeExp.id,
    createdByUserId: adminAId,
    createdAt: now,
  });

  // Seed opening capital for balance sheet sanity
  postJournalEntry(db, {
    tenantId: tenantAId,
    entryDate: '2026-09-01',
    description: 'Initial organizer working capital deposit',
    referenceType: 'MANUAL',
    referenceId: 'OPENING-A',
    createdByUserId: adminAId,
    lines: [
      { accountCode: '1010', debitPaise: toPaise(250000), creditPaise: 0 },
      { accountCode: '3000', debitPaise: 0, creditPaise: toPaise(250000) },
    ],
  });

  postJournalEntry(db, {
    tenantId: tenantBId,
    entryDate: '2026-10-01',
    description: 'Initial organizer working capital deposit',
    referenceType: 'MANUAL',
    referenceId: 'OPENING-B',
    createdByUserId: adminBId,
    lines: [
      { accountCode: '1010', debitPaise: toPaise(120000), creditPaise: 0 },
      { accountCode: '3000', debitPaise: 0, creditPaise: toPaise(120000) },
    ],
  });

  return db;
}

let cachedDb: DatabaseState | null = null;

export function getDb(): DatabaseState {
  if (cachedDb) return cachedDb;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      cachedDb = JSON.parse(raw) as DatabaseState;
      return cachedDb;
    } catch {
      // Corrupt file backup fallback
      fs.renameSync(DB_FILE, `${DB_FILE}.bak.${Date.now()}`);
    }
  }
  cachedDb = buildInitialSeedState();
  saveDb(cachedDb);
  return cachedDb;
}

export function saveDb(db: DatabaseState): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
  cachedDb = db;
}

export function resetDbForTests(): DatabaseState {
  cachedDb = buildInitialSeedState();
  return cachedDb;
}

export function addAuditLog(
  db: DatabaseState,
  tenantId: string,
  actorUserId: string,
  actorName: string,
  actorRole: 'ADMIN' | 'CUSTOMER',
  action: string,
  entityType: string,
  entityId: string,
  details: string,
): void {
  db.auditLogs.unshift({
    id: generateId('aud'),
    tenantId,
    actorUserId,
    actorName,
    actorRole,
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString(),
  });
}

export function nextReceiptNumber(db: DatabaseState, tenantId: string): string {
  const settings = db.tenantSettings.find((s) => s.tenantId === tenantId);
  const prefix = settings?.receiptPrefix || 'CC';
  const count = db.receipts.filter((r) => r.tenantId === tenantId).length + 1;
  return `${prefix}-2026-${String(count).padStart(5, '0')}`;
}
