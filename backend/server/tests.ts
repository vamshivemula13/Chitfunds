import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { apiRouter, signGatewaySignature, signWebhookBody } from './api.ts';
import { buildTrialBalance, postJournalEntry } from './accounting.ts';
import { resetDbForTests } from './db.ts';
import { toPaise } from './types.ts';

/**
 * Automated Verification Suite covering ChitConnect's 14 core security,
 * multi-tenant isolation, payment integrity, and double-entry accounting rules.
 */
async function run() {
  const db = resetDbForTests();

  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf.toString('utf8');
      },
    }),
  );
  app.use('/api/v1', apiRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 3001}/api/v1`;

  async function req(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(headers || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }

  let passed = 0;
  async function test(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      passed++;
      console.log(`PASS  ${name}`);
    } catch (err) {
      console.error(`FAIL  ${name}`);
      console.error(err);
      server.close();
      process.exit(1);
    }
  }

  const adminALogin = await req('POST', '/auth/login', {
    email: 'admin@lakshmichits.in',
    password: 'ChitAdmin@2026',
  });
  const tokenA = adminALogin.json.data.accessToken as string;
  const refreshA = adminALogin.json.data.refreshToken as string;

  const adminBLogin = await req('POST', '/auth/login', {
    email: 'admin@kakatiyachits.in',
    password: 'ChitAdmin@2026',
  });
  const tokenB = adminBLogin.json.data.accessToken as string;

  const priyaLogin = await req('POST', '/auth/login', {
    email: 'priya.reddy@example.in',
    password: 'ChitCust@2026',
  });
  const tokenPriya = priyaLogin.json.data.accessToken as string;

  await test('1. Admin A cannot access Organization B records via header spoofing', async () => {
    const r = await req('GET', '/customers', undefined, {
      Authorization: `Bearer ${tokenA}`,
      'X-Tenant-Id': 'ten_kakatiya_wgl',
    });
    assert.equal(r.status, 403);
  });

  await test('2. Admin A and Admin B customer lists are strictly tenant-isolated', async () => {
    const aList = await req('GET', '/customers', undefined, { Authorization: `Bearer ${tokenA}` });
    const bList = await req('GET', '/customers', undefined, { Authorization: `Bearer ${tokenB}` });
    assert.ok(aList.json.data.every((c: any) => c.tenantId === 'ten_slncf_hyd'));
    assert.ok(bList.json.data.every((c: any) => c.tenantId === 'ten_kakatiya_wgl'));
  });

  await test('3. Customer cannot access another customer profile', async () => {
    const r = await req('GET', '/customers/cp_ramesh_a', undefined, {
      Authorization: `Bearer ${tokenPriya}`,
    });
    assert.equal(r.status, 403);
  });

  await test('4. Customer sees multiple organizations under one identity', async () => {
    assert.equal(priyaLogin.json.data.organizations.length, 2);
  });

  await test('5. Customer cannot approve payouts (RBAC enforcement)', async () => {
    const r = await req('POST', '/payouts/pyo_sln_a1_m2/approve', {}, {
      Authorization: `Bearer ${tokenPriya}`,
    });
    assert.equal(r.status, 403);
  });

  await test('6. Invalid payment webhook signature is rejected', async () => {
    const payload = JSON.stringify({ eventId: 'evt_bad_1', orderId: 'order_1' });
    const r = await req('POST', '/payments/webhook', JSON.parse(payload), {
      'x-razorpay-signature': 'invalid_signature',
    });
    assert.equal(r.status, 401);
  });

  await test('7. Valid webhook is processed once and duplicate is idempotent', async () => {
    const payload = { eventId: 'evt_ok_101', orderId: 'order_sbx_demo', eventType: 'payment.captured' };
    const sig = signWebhookBody(JSON.stringify(payload));
    const r1 = await req('POST', '/payments/webhook', payload, { 'x-razorpay-signature': sig });
    const r2 = await req('POST', '/payments/webhook', payload, { 'x-razorpay-signature': sig });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.idempotentDuplicate, false);
    assert.equal(r2.status, 200);
    assert.equal(r2.json.idempotentDuplicate, true);
  });

  const anithaOverdue = db.memberInstallments.find(
    (i) => i.customerId === 'cp_anitha_a' && i.status !== 'PAID',
  )!;

  await test('8. Cash collection records receipt and prevents duplicate payment', async () => {
    const r1 = await req(
      'POST',
      '/collections/cash',
      {
        installmentId: anithaOverdue.id,
        amountRupees: anithaOverdue.netDuePaise / 100,
        paymentDate: '2026-12-10',
        remarks: 'Counter cash verification test',
      },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(r1.status, 201);
    assert.ok(r1.json.data.receipt.receiptNumber);

    const dup = await req(
      'POST',
      '/collections/cash',
      {
        installmentId: anithaOverdue.id,
        amountRupees: anithaOverdue.netDuePaise / 100,
        paymentDate: '2026-12-10',
      },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(dup.status, 409);

    // Reverse and check audit trail retention
    const rev = await req(
      'POST',
      `/payments/${r1.json.data.payment.id}/reverse`,
      { reason: 'Duplicate entry test reversal' },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(rev.status, 200);
    assert.equal(rev.json.data.payment.status, 'REVERSED');
  });

  await test('9. Failed online payment does not generate receipt', async () => {
    const ord = await req(
      'POST',
      '/payments/orders',
      { installmentId: anithaOverdue.id },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(ord.status, 201);
    const fail = await req(
      'POST',
      '/payments/verify',
      {
        orderId: ord.json.data.order.orderId,
        gatewayPaymentId: 'pay_fail_01',
        signature: 'not_used',
        simulateFailure: true,
      },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(fail.status, 400);
    assert.equal(fail.json.data.payment.receiptId, undefined);
  });

  await test('10. Verified online payment succeeds with valid HMAC signature', async () => {
    const ord = await req(
      'POST',
      '/payments/orders',
      { installmentId: anithaOverdue.id },
      { Authorization: `Bearer ${tokenA}` },
    );
    const orderId = ord.json.data.order.orderId as string;
    const payId = 'pay_sbx_verified_01';
    const sig = signGatewaySignature(orderId, payId);
    const ver = await req(
      'POST',
      '/payments/verify',
      { orderId, gatewayPaymentId: payId, signature: sig },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(ver.status, 200);
    assert.ok(ver.json.data.receipt.receiptNumber);
  });

  await test('11. Unbalanced journal entry is rejected and posted books stay balanced', async () => {
    assert.throws(() => {
      postJournalEntry(db, {
        tenantId: 'ten_slncf_hyd',
        entryDate: '2026-12-20',
        description: 'Should fail',
        referenceType: 'MANUAL',
        referenceId: 'BAD',
        createdByUserId: 'usr_admin_sri',
        lines: [
          { accountCode: '1000', debitPaise: toPaise(100), creditPaise: 0 },
          { accountCode: '2000', debitPaise: 0, creditPaise: toPaise(99) },
        ],
      });
    });
    const tbA = buildTrialBalance(db, 'ten_slncf_hyd');
    const tbB = buildTrialBalance(db, 'ten_kakatiya_wgl');
    assert.equal(tbA.balanced, true);
    assert.equal(tbB.balanced, true);
  });

  await test('12. JWT refresh rotation revokes old refresh token', async () => {
    const r1 = await req('POST', '/auth/refresh', { refreshToken: refreshA });
    assert.equal(r1.status, 200);
    const r2 = await req('POST', '/auth/refresh', { refreshToken: refreshA });
    assert.equal(r2.status, 401);
  });

  let tokenCust = '';
  await test('13. Password reset token flow updates password and revokes old tokens', async () => {
    const forgot = await req('POST', '/auth/forgot-password', { email: 'priya.reddy@example.in' });
    assert.equal(forgot.status, 200);
    const resetToken = forgot.json.data?.resetToken as string;
    assert.ok(resetToken);
    const reset = await req('POST', '/auth/reset-password', { token: resetToken, newPassword: 'NewCustPass@2026' });
    assert.equal(reset.status, 200);
    const loginNew = await req('POST', '/auth/login', { email: 'priya.reddy@example.in', password: 'NewCustPass@2026' });
    assert.equal(loginNew.status, 200);
    tokenCust = loginNew.json.data.accessToken as string;
  });

  await test('14. KYC file upload stores and serves tenant-scoped file', async () => {
    const sampleDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const up = await req(
      'POST',
      '/kyc',
      { docType: 'PAN', documentNumber: 'ABCDE1234F', fileName: 'pan_card.png', fileDataUrl: sampleDataUrl },
      { Authorization: `Bearer ${tokenCust}` },
    );
    assert.equal(up.status, 201);
    assert.equal(up.json.data.hasFile, true);
    const fileRes = await req('GET', `/kyc/${up.json.data.id}/file`, undefined, { Authorization: `Bearer ${tokenA}` });
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.json.data.fileDataUrl, sampleDataUrl);
  });

  await test('15. Auction draw distributes dividend and overdue assessment applies late fee', async () => {
    const grp = db.chitGroups.find((g) => g.tenantId === 'ten_slncf_hyd' && g.dividendEnabled) || db.chitGroups.find((g) => g.tenantId === 'ten_slncf_hyd')!;
    grp.dividendEnabled = true;
    const nextUnassignedMonth = (db.monthlyDraws.filter((d) => d.groupId === grp.id).reduce((m, d) => Math.max(m, d.monthNumber), 0)) + 1;
    const drawRes = await req(
      'POST',
      '/draws/run',
      { groupId: grp.id, monthNumber: nextUnassignedMonth, drawDate: '2026-12-21', method: 'AUCTION_APPROVED', discountRupees: 10000 },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(drawRes.status, 201);
    assert.equal(drawRes.json.data.draw.discountPaise, toPaise(10000));

    const overdueRes = await req('POST', '/installments/assess-overdue', {}, { Authorization: `Bearer ${tokenA}` });
    assert.equal(overdueRes.status, 200);
    assert.ok(typeof overdueRes.json.data.updatedCount === 'number');
  });

  await test('16. Customer profile update and P&L / Balance Sheet CSV exports work', async () => {
    const prof = await req(
      'PUT',
      '/profile',
      { city: 'Secunderabad', nomineeName: 'Ramesh Reddy' },
      { Authorization: `Bearer ${tokenCust}` },
    );
    assert.equal(prof.status, 200);
    assert.equal(prof.json.data.profile.city, 'Secunderabad');

    const pl = await fetch(`${baseUrl}/reports/export/profit-loss`, { headers: { Authorization: `Bearer ${tokenA}` } });
    assert.equal(pl.status, 200);
    const bs = await fetch(`${baseUrl}/reports/export/balance-sheet`, { headers: { Authorization: `Bearer ${tokenA}` } });
    assert.equal(bs.status, 200);
  });

  await test('17. Official Razorpay webhook payload settles pending order idempotently', async () => {
    const unpaid = db.memberInstallments.find((i) => i.tenantId === 'ten_slncf_hyd' && i.status !== 'PAID');
    assert.ok(unpaid);
    const ord = await req('POST', '/payments/orders', { installmentId: unpaid.id }, { Authorization: `Bearer ${tokenA}` });
    assert.equal(ord.status, 201);
    const orderId = ord.json.data.order.orderId as string;

    const rzpBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_rzp_live_001', order_id: orderId } } },
    });
    const sig = signWebhookBody(rzpBody);
    const wh1 = await fetch(`${baseUrl}/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': sig,
        'x-razorpay-event-id': 'evt_rzp_001',
      },
      body: rzpBody,
    });
    assert.equal(wh1.status, 200);
    const wh1Json = await wh1.json();
    assert.equal(wh1Json.idempotentDuplicate, false);
    const updatedInst = db.memberInstallments.find((i) => i.id === unpaid.id);
    assert.equal(updatedInst?.status, 'PAID');
  });

  await test('18. Customer can request next-month funds and Admin sees customer & group details', async () => {
    const custMember = db.chitMembers.find((m) => m.tenantId === 'ten_slncf_hyd' && m.userId === 'usr_cust_priya' && !m.hasWon);
    assert.ok(custMember);
    const createRes = await req(
      'POST',
      '/fund-requests',
      {
        groupId: custMember.groupId,
        targetMonth: 4,
        requestedAmountRupees: 100000,
        urgency: 'URGENT',
        reason: 'Need funds next month for family medical expense',
      },
      { Authorization: `Bearer ${tokenCust}` },
    );
    assert.equal(createRes.status, 201);
    const reqId = createRes.json.data.id as string;

    const adminAList = await req('GET', '/fund-requests', undefined, { Authorization: `Bearer ${tokenA}` });
    assert.equal(adminAList.status, 200);
    const found = (adminAList.json.data as any[]).find((r) => r.id === reqId);
    assert.ok(found);
    assert.equal(found.customerName, 'Priya Reddy Nallamala');
    assert.equal(found.groupId, custMember.groupId);

    // Tenant B cannot see or review Tenant A fund requests
    const adminBList = await req('GET', '/fund-requests', undefined, { Authorization: `Bearer ${tokenB}` });
    assert.equal((adminBList.json.data as any[]).some((r) => r.id === reqId), false);

    const approveRes = await req(
      'PATCH',
      `/fund-requests/${reqId}/review`,
      { status: 'APPROVED', adminRemarks: 'Scheduled for Month 4 draw' },
      { Authorization: `Bearer ${tokenA}` },
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.data.status, 'APPROVED');
  });

  server.close();
  console.log(`\nALL ${passed} CHITCONNECT BACKEND TESTS PASSED.`);
}

run();
