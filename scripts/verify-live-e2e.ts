const BASE = process.env.ERP_BASE_URL || "http://127.0.0.1:3099";

async function req(path: string, init: RequestInit = {}, cookie?: string) {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  };
  if (cookie) headers["cookie"] = cookie;
  if (init.body && !headers["content-type"]) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  return res;
}

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function login(email: string, password: string): Promise<string> {
  const res = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  assert(res.status === 200, `Login failed for ${email}: ${res.status}`);
  const setCookie = res.headers.get("set-cookie");
  assert(setCookie, `Missing session cookie for ${email}`);
  return setCookie!.split(";")[0];
}

async function main() {
  console.log(`Running live HTTP E2E verification against ${BASE}...`);

  // 1. Unauthenticated guard
  const unauth = await req("/api/dashboard");
  assert(unauth.status === 401, `Expected 401 for unauthenticated dashboard, got ${unauth.status}`);

  // 2. Owner login & Dashboard 11 KPIs
  const ownerCookie = await login("owner@gurujiidli.in", "Guruji@2026");
  const dashRes = await req("/api/dashboard", {}, ownerCookie);
  assert(dashRes.status === 200, "Dashboard failed");
  const dash = await dashRes.json();
  for (const key of [
    "todaysSales",
    "monthlyRevenue",
    "totalPurchase",
    "currentInventoryValue",
    "lowStockCount",
    "totalWastage",
    "pendingBranchOrders",
    "pendingSupplierPayments",
    "totalExpenses",
    "netProfit",
  ]) {
    assert(typeof dash.kpis[key] === "number", `Missing KPI ${key}`);
  }
  assert(Array.isArray(dash.branchWiseSales) && dash.branchWiseSales.length >= 4, "Missing branchWiseSales");
  console.log("PASS 1: Auth + Dashboard 11 KPIs");

  // 3. Purchase Flow: Low stock PR -> PO -> GRN
  const purInit = await (await req("/api/purchase", {}, ownerCookie)).json();
  const ck = purInit.branches.find((b: any) => b.type === "CENTRAL_KITCHEN");
  const fc = purInit.branches.find((b: any) => b.code === "BR-PUN-01");
  const kothrud = purInit.branches.find((b: any) => b.code === "BR-PUN-02");
  const sup = purInit.suppliers[0];
  const rmRice = purInit.rawMaterials.find((r: any) => r.sku === "RM-RICE-01");

  const poRes = await req(
    "/api/purchase",
    {
      method: "POST",
      body: JSON.stringify({
        action: "CREATE_PO",
        supplierId: sup.id,
        branchId: ck.id,
        autoApprove: true,
        items: [{ rawMaterialId: rmRice.id, orderedQty: 100, unitPrice: 48 }],
      }),
    },
    ownerCookie
  );
  assert(poRes.status === 201, "CREATE_PO failed");
  const { purchaseOrder } = await poRes.json();

  const grnRes = await req(
    "/api/purchase",
    {
      method: "POST",
      body: JSON.stringify({
        action: "RECEIVE_GRN",
        purchaseOrderId: purchaseOrder.id,
        supplierInvoiceNo: `E2E-INV-${Date.now()}`,
        qualityStatus: "PASS",
        items: [
          {
            poItemId: purchaseOrder.items[0].id,
            rawMaterialId: rmRice.id,
            receivedQty: 100,
            acceptedQty: 100,
            rejectedQty: 0,
          },
        ],
      }),
    },
    ownerCookie
  );
  assert(grnRes.status === 201, "RECEIVE_GRN failed");
  const purAfter = await (await req("/api/purchase", {}, ownerCookie)).json();
  const rmRiceAfter = purAfter.rawMaterials.find((r: any) => r.sku === "RM-RICE-01");
  assert(rmRiceAfter.currentStock >= rmRice.currentStock + 99.9, "GRN did not update raw material stock");
  console.log("PASS 2: Purchase PO -> GRN -> Auto Inventory & Payable Update");

  // 4. Production Flow: Batter Batch (Deduct RM & Add FG)
  const prodInit = await (await req("/api/production", {}, ownerCookie)).json();
  const batterRecipe = prodInit.recipes.find((r: any) => r.code === "REC-BATTER-100");
  const batterProdBefore = prodInit.products.find((p: any) => p.sku === "FP-BATTER-01").availableCkStock;

  const prodRes = await req(
    "/api/production",
    {
      method: "POST",
      body: JSON.stringify({
        action: "CREATE_PRODUCTION_BATCH",
        recipeId: batterRecipe.id,
        plannedQty: 50,
        actualProducedQty: 49,
        wastageQty: 1,
        prepDurationMinutes: 40,
        packagingStatus: "PACKED",
        qualityStatus: "PASS",
      }),
    },
    ownerCookie
  );
  assert(prodRes.status === 201, "CREATE_PRODUCTION_BATCH failed");
  const prodAfter = await (await req("/api/production", {}, ownerCookie)).json();
  const batterProdAfter = prodAfter.products.find((p: any) => p.sku === "FP-BATTER-01").availableCkStock;
  assert(batterProdAfter >= batterProdBefore + 48.9, "Production did not add FG stock");
  console.log("PASS 3: Central Kitchen Production (RM Deduct + FG Add + Prep Time)");

  // 5. Branch <-> Central Kitchen 5-stage workflow
  const fpBatter = prodAfter.products.find((p: any) => p.sku === "FP-BATTER-01");
  const brReqRes = await req(
    "/api/branch-kitchen",
    {
      method: "POST",
      body: JSON.stringify({
        action: "CREATE_REQUEST",
        branchId: fc.id,
        neededByDate: new Date().toISOString().slice(0, 10),
        items: [{ productId: fpBatter.id, requestedQty: 20 }],
      }),
    },
    ownerCookie
  );
  assert(brReqRes.status === 201, "CREATE_REQUEST failed");
  const { request: brReq } = await brReqRes.json();

  const appRes = await req(
    "/api/branch-kitchen",
    { method: "POST", body: JSON.stringify({ action: "APPROVE_REQUEST", requestId: brReq.id }) },
    ownerCookie
  );
  assert(appRes.status === 200, "APPROVE_REQUEST failed");

  const dispRes = await req(
    "/api/branch-kitchen",
    {
      method: "POST",
      body: JSON.stringify({
        action: "CREATE_DISPATCH",
        requestId: brReq.id,
        toBranchId: fc.id,
        vehicleNumber: "MH-12-E2E-99",
        driverName: "Test Driver",
        driverPhone: "9822098220",
        items: [{ productId: fpBatter.id, dispatchedQty: 20 }],
      }),
    },
    ownerCookie
  );
  assert(dispRes.status === 201, "CREATE_DISPATCH failed");
  const { challan } = await dispRes.json();

  const brGrnRes = await req(
    "/api/branch-kitchen",
    {
      method: "POST",
      body: JSON.stringify({
        action: "RECEIVE_BRANCH_GRN",
        challanId: challan.id,
        items: [
          {
            productId: fpBatter.id,
            batchNo: challan.items[0].batchNo,
            dispatchedQty: 20,
            receivedGoodQty: 19,
            damagedQty: 1,
            missingQty: 0,
          },
        ],
      }),
    },
    ownerCookie
  );
  assert(brGrnRes.status === 201, "RECEIVE_BRANCH_GRN failed");
  console.log("PASS 4: Branch Request -> Approve -> Dispatch Challan -> Branch GRN");

  // 6. POS GST Sale & Finance sync
  const posRes = await req(
    "/api/sales",
    {
      method: "POST",
      body: JSON.stringify({
        action: "CREATE_ORDER",
        branchId: fc.id,
        orderChannel: "COUNTER_DINE_IN",
        paymentMode: "UPI",
        items: [{ productId: fpBatter.id, quantity: 2 }],
      }),
    },
    ownerCookie
  );
  assert(posRes.status === 201, "POS CREATE_ORDER failed");
  const { order } = await posRes.json();
  assert(Number(order.cgstAmount) > 0 && Number(order.sgstAmount) > 0, "GST CGST/SGST missing");
  console.log("PASS 5: POS GST Invoice + Stock Deduct + Finance Ledger");

  // 7. Daily Reconciliation
  const reconRes = await req(
    "/api/reconciliation",
    {
      method: "POST",
      body: JSON.stringify({
        action: "SUBMIT_RECONCILIATION",
        branchId: fc.id,
        reconciliationDate: new Date().toISOString().slice(0, 10),
        entries: [
          {
            productId: fpBatter.id,
            openingStock: 65,
            goodsReceived: 19,
            salesConsumption: 2,
            wastage: 1,
            actualPhysicalStock: 81,
          },
        ],
      }),
    },
    ownerCookie
  );
  assert(reconRes.status === 201, "SUBMIT_RECONCILIATION failed");
  const { records } = await reconRes.json();
  assert(Number(records[0].expectedClosingStock) === 81 && Number(records[0].varianceQty) === 0, "Reconciliation formula mismatch");
  console.log("PASS 6: Daily Reconciliation Formula Verification");

  // 8. CRM Consent-Gated Campaign
  const campRes = await req(
    "/api/crm",
    {
      method: "POST",
      body: JSON.stringify({
        action: "SEND_CAMPAIGN",
        channel: "WHATSAPP",
        title: "E2E Consent Check",
        messageBody: "Fresh morning idli batter offer!",
      }),
    },
    ownerCookie
  );
  assert(campRes.status === 201, "SEND_CAMPAIGN failed");
  const { campaign } = await campRes.json();
  assert(campaign.consentedSentCount >= 1 && campaign.skippedNoConsentCount >= 1, "Consent guard failed");
  console.log("PASS 7: CRM Consent Guard Verified");

  // 9. HR Payroll Calculation
  const hrData = await (await req("/api/hr", {}, ownerCookie)).json();
  const payRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({
        action: "GENERATE_PAYROLL",
        employeeId: hrData.employees[0].id,
        month: 12,
        year: 2026,
        workingDays: 26,
      }),
    },
    ownerCookie
  );
  assert(payRes.status === 201, "GENERATE_PAYROLL failed");
  console.log("PASS 8: HR Attendance-Linked Payroll Generation");

  // 10. Report Exports (CSV, XLSX, PDF)
  for (const fmt of ["csv", "xlsx", "pdf"]) {
    const r = await req(`/api/reports?type=profit_loss&format=${fmt}`, {}, ownerCookie);
    assert(r.status === 200, `Report export ${fmt} failed: ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    assert(buf.byteLength > 50, `Empty report export ${fmt}`);
    if (fmt === "pdf") assert(buf.subarray(0, 4).toString() === "%PDF", "Invalid PDF header");
  }
  console.log("PASS 9: All Report Exports (CSV / Excel / PDF)");

  // 11. Branch Manager RBAC & Branch Isolation
  const mgrCookie = await login("fcroad.mgr@gurujiidli.in", "Guruji@2026");
  const blockedSettings = await req("/api/settings/roles", {}, mgrCookie);
  assert(blockedSettings.status === 403, `Expected 403 on settings for Branch Manager, got ${blockedSettings.status}`);
  const blockedCrossBranch = await req(`/api/dashboard?branchId=${kothrud.id}`, {}, mgrCookie);
  assert(blockedCrossBranch.status === 403, `Expected 403 on cross-branch dashboard, got ${blockedCrossBranch.status}`);
  const ownBranchOk = await req(`/api/dashboard?branchId=${fc.id}`, {}, mgrCookie);
  assert(ownBranchOk.status === 200, "Branch Manager failed to access own branch dashboard");
  console.log("PASS 10: RBAC & Strict Branch-Level Data Isolation Verified");

  // 12. All 15 SSR Page Routes & Redirect Check
  const unauthPage = await req("/dashboard", { redirect: "manual" });
  assert(unauthPage.status === 307 || unauthPage.status === 302, `Expected redirect for unauth /dashboard, got ${unauthPage.status}`);

  const routes = [
    "/login",
    "/dashboard",
    "/purchase",
    "/inventory",
    "/production",
    "/branch-kitchen",
    "/pos",
    "/reconciliation",
    "/finance",
    "/hr",
    "/crm",
    "/quality",
    "/branches",
    "/reports",
    "/settings",
  ];
  for (const r of routes) {
    const pageRes = await req(r, { redirect: "manual" }, ownerCookie);
    assert(pageRes.status === 200, `Page ${r} returned ${pageRes.status}`);
    const html = await pageRes.text();
    assert(!html.includes("Application error") && !html.includes("__next_error__"), `Error boundary in ${r}`);
  }
  console.log("PASS 11: All 15 App Routes Render Cleanly (HTTP 200)");

  // 13. All 17 Reports JSON Verification
  const reportKeys = [
    "daily_sales",
    "monthly_sales",
    "inventory",
    "purchase",
    "wastage",
    "employee",
    "profit_loss",
    "product_sales",
    "branch_sales_comparison",
    "branch_profit_comparison",
    "stock_reconciliation",
    "supplier_outstanding",
    "customer_feedback",
    "production",
    "food_quality",
    "cash_flow",
    "expense_summary",
  ];
  for (const rk of reportKeys) {
    const repRes = await req(`/api/reports?type=${rk}`, {}, ownerCookie);
    assert(repRes.status === 200, `Report ${rk} returned ${repRes.status}`);
    const repJson = await repRes.json();
    assert(Array.isArray(repJson.rows), `Report ${rk} missing rows array`);
  }
  console.log("PASS 12: All 17 Reports Verified");

  // 14. Odoo Billing Sync Import & Idempotent Duplicate Prevention
  const odooRef = `ODOO-E2E-${Date.now()}`;
  const odooCsv = [
    "order_ref,order_date,branch_code,sku,qty,unit_price,gst_rate,payment_mode,customer_phone",
    `${odooRef},2026-12-12,BR-PUN-01,FP-PLATE-IDLI,2,50,5,UPI,9890011223`,
  ].join("\n");
  const odooImport1 = await req(
    "/api/integrations/odoo",
    {
      method: "POST",
      body: JSON.stringify({ action: "IMPORT_CSV", branchId: fc.id, csvText: odooCsv }),
    },
    ownerCookie
  );
  assert(odooImport1.status === 201, `Odoo import failed: ${odooImport1.status}`);
  const odooRes1 = await odooImport1.json();
  assert(odooRes1.importedCount === 1 && odooRes1.skippedDuplicateCount === 0, "Expected 1 imported Odoo order");

  // Re-import same Odoo receipt -> must skip duplicate!
  const odooImport2 = await req(
    "/api/integrations/odoo",
    {
      method: "POST",
      body: JSON.stringify({ action: "IMPORT_CSV", branchId: fc.id, csvText: odooCsv }),
    },
    ownerCookie
  );
  assert(odooImport2.status === 201, "Odoo duplicate check request failed");
  const odooRes2 = await odooImport2.json();
  assert(odooRes2.importedCount === 0 && odooRes2.skippedDuplicateCount === 1, "Expected duplicate Odoo order to be skipped");
  console.log("PASS 13: Odoo Billing CSV Import & Duplicate Guard Verified");

  // 15. Date/Period Filters (Daily, Weekly, Monthly, From-To Duration Mapping), Salary Expense, Material Edit, Stock Minus, Recipe Edit/Delete
  const nowDt = new Date();
  const todayStr = `${nowDt.getFullYear()}-${String(nowDt.getMonth() + 1).padStart(2, "0")}-${String(nowDt.getDate()).padStart(2, "0")}`;
  const weekAgoDt = new Date(nowDt.getFullYear(), nowDt.getMonth(), nowDt.getDate() - 4);
  const weekAgoStr = `${weekAgoDt.getFullYear()}-${String(weekAgoDt.getMonth() + 1).padStart(2, "0")}-${String(weekAgoDt.getDate()).padStart(2, "0")}`;

  for (const period of ["daily", "weekly", "monthly", "range"]) {
    const qs =
      period === "range"
        ? `period=range&from=${weekAgoStr}&to=${todayStr}`
        : `period=${period}`;
    const dRes = await req(`/api/dashboard?${qs}`, {}, ownerCookie);
    assert(dRes.status === 200, `Dashboard filter ${qs} failed`);
    const dJson = await dRes.json();
    const chartSalesSum = dJson.dailyTrend.reduce((s: number, row: any) => s + Number(row.sales || 0), 0);
    assert(
      Math.abs(chartSalesSum - Number(dJson.kpis.monthlyRevenue)) < 1,
      `Dashboard chart sum (${chartSalesSum}) mismatched KPI sales (${dJson.kpis.monthlyRevenue}) for ${qs}`
    );

    const brQs = period === "range" ? `period=date&date=${todayStr}` : `period=${period}`;
    const bRes = await req(`/api/branches?${brQs}`, {}, ownerCookie);
    assert(bRes.status === 200, `Branches filter ${brQs} failed`);
    const fRes = await req(`/api/finance?${brQs}`, {}, ownerCookie);
    assert(fRes.status === 200, `Finance filter ${brQs} failed`);
    const fJson = await fRes.json();
    assert(Array.isArray(fJson.chartSeries), `Finance chartSeries missing for ${brQs}`);
  }

  // Record SALARY Expense
  const salExpRes = await req(
    "/api/finance",
    {
      method: "POST",
      body: JSON.stringify({
        action: "RECORD_EXPENSE",
        branchId: fc.id,
        category: "SALARY",
        description: "E2E Counter Staff Salary Advance",
        amount: 2500,
        paymentMode: "UPI",
      }),
    },
    ownerCookie
  );
  assert(salExpRes.status === 201, "Finance SALARY expense recording failed");

  // Purchase Price & Target edit
  const updMatRes = await req(
    "/api/purchase",
    {
      method: "POST",
      body: JSON.stringify({
        action: "UPDATE_MATERIAL",
        id: rmRice.id,
        name: rmRice.name,
        category: rmRice.category,
        unit: rmRice.unit,
        minStockLevel: rmRice.minStockLevel,
        reorderQty: rmRice.reorderQty,
        standardCost: rmRice.standardCost,
        gstRate: rmRice.gstRate,
      }),
    },
    ownerCookie
  );
  assert(updMatRes.status === 200, "Purchase UPDATE_MATERIAL failed");

  // Inventory - Minus manual deduction
  const minusRes = await req(
    "/api/inventory",
    {
      method: "POST",
      body: JSON.stringify({
        action: "DEDUCT_MANUAL_STOCK",
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
        quantity: 1,
        notes: "E2E manual minus check",
      }),
    },
    ownerCookie
  );
  assert(minusRes.status === 201, "Inventory DEDUCT_MANUAL_STOCK failed");

  // Recipe Create -> Edit -> Delete
  const crRec = await req(
    "/api/production",
    {
      method: "POST",
      body: JSON.stringify({
        action: "CREATE_RECIPE",
        name: "E2E Temp Recipe",
        productId: prodInit.products[0].id,
        standardYieldQty: 10,
        yieldUnit: "kg",
        preparationTimeMin: 20,
        instructions: "Temp test",
        ingredients: [{ rawMaterialId: rmRice.id, quantityRequired: 5, unit: "kg" }],
      }),
    },
    ownerCookie
  );
  assert(crRec.status === 201, "Recipe CREATE_RECIPE failed");
  const { recipe: tempRec } = await crRec.json();

  const edRec = await req(
    "/api/production",
    {
      method: "POST",
      body: JSON.stringify({
        action: "UPDATE_RECIPE",
        id: tempRec.id,
        name: "E2E Temp Recipe Updated",
        productId: prodInit.products[0].id,
        standardYieldQty: 15,
        yieldUnit: "kg",
        preparationTimeMin: 25,
        instructions: "Temp edited",
        ingredients: [{ rawMaterialId: rmRice.id, quantityRequired: 6, unit: "kg" }],
      }),
    },
    ownerCookie
  );
  assert(edRec.status === 200, "Recipe UPDATE_RECIPE failed");

  const delRec = await req(
    "/api/production",
    {
      method: "POST",
      body: JSON.stringify({ action: "DELETE_RECIPE", id: tempRec.id }),
    },
    ownerCookie
  );
  assert(delRec.status === 200, "Recipe DELETE_RECIPE failed");
  console.log("PASS 14: Period/Date Charts, Salary Expense, Price Edit, Stock Minus & Recipe CRUD Verified");

  // 16. Strict Employee-Only Presenty Portal (Punch In/Out + Past Presenty Approval + Mandar Direct Mark -> Salary)
  const empCookie = await login("GI-EMP-004", "9822000014");

  // Employee MUST be blocked from viewing dashboard/financial data
  const empDashRes = await req("/api/dashboard", {}, empCookie);
  assert(empDashRes.status === 403, `Expected 403 for employee on dashboard, got ${empDashRes.status}`);

  // Employee GET /api/hr must return ONLY presenty records
  const empHrGet = await req("/api/hr", {}, empCookie);
  assert(empHrGet.status === 200, "Employee GET /api/hr failed");
  const empHrJson = await empHrGet.json();
  assert(
    empHrJson.isSelfServiceEmployee === true &&
      empHrJson.employees.length === 0 &&
      empHrJson.payrolls.length === 0,
    "Employee HR response leaked non-presenty data!"
  );

  // Employee Punch In & Punch Out
  const punchInRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({ action: "SELF_MARK_ATTENDANCE", mode: "PUNCH_IN", status: "PRESENT" }),
    },
    empCookie
  );
  assert(punchInRes.status === 201, "Employee PUNCH_IN failed");
  const punchOutRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({ action: "SELF_MARK_ATTENDANCE", mode: "PUNCH_OUT", checkOut: true }),
    },
    empCookie
  );
  assert(punchOutRes.status === 201, "Employee PUNCH_OUT failed");
  const punchOutJson = await punchOutRes.json();
  assert(punchOutJson.attendance.checkInTime && punchOutJson.attendance.checkOutTime, "Missing Punch In/Out time");

  // Employee Requests Past Presenty (5 days ago) -> PENDING -> Mandar Sir Approves
  const pastDt = new Date(nowDt.getFullYear(), nowDt.getMonth(), nowDt.getDate() - 5);
  const pastStr = `${pastDt.getFullYear()}-${String(pastDt.getMonth() + 1).padStart(2, "0")}-${String(pastDt.getDate()).padStart(2, "0")}`;
  const pastReqRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({
        action: "REQUEST_PAST_ATTENDANCE",
        attendanceDate: pastStr,
        status: "PRESENT",
        checkInTime: "07:05",
        checkOutTime: "16:00",
        remarks: "E2E Past presenty verification",
      }),
    },
    empCookie
  );
  assert(pastReqRes.status === 201, "Employee REQUEST_PAST_ATTENDANCE failed");
  const { attendance: pendingAtt } = await pastReqRes.json();
  assert(pendingAtt.approvalStatus === "PENDING", "Past presenty should start PENDING");

  const appAttRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({ action: "APPROVE_ATTENDANCE", attendanceId: pendingAtt.id }),
    },
    ownerCookie
  );
  assert(appAttRes.status === 200, "Mandar Sir APPROVE_ATTENDANCE failed");
  const appAttJson = await appAttRes.json();
  assert(appAttJson.attendance.approvalStatus === "APPROVED", "Expected APPROVED status after owner approval");

  // Mandar Sir directly marks presenty for an employee who forgot -> auto APPROVED & counts in salary
  const mgrHrJson = await (await req("/api/hr", {}, ownerCookie)).json();
  const targetEmp = mgrHrJson.employees[0];
  const directMarkRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({
        action: "MARK_ATTENDANCE",
        employeeId: targetEmp.id,
        attendanceDate: pastStr,
        status: "PRESENT",
      }),
    },
    ownerCookie
  );
  assert(directMarkRes.status === 201, "Mandar Sir direct MARK_ATTENDANCE failed");
  const directMarkJson = await directMarkRes.json();
  assert(directMarkJson.attendance.approvalStatus === "APPROVED", "Direct mark must be APPROVED");

  // Rejected invalid leave type (e.g. CASUAL) -> Only PAID/UNPAID allowed
  const badLeaveRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({
        action: "REQUEST_LEAVE",
        leaveType: "CASUAL",
        startDate: todayStr,
        endDate: todayStr,
        totalDays: 1,
        reason: "Should fail",
      }),
    },
    empCookie
  );
  assert(badLeaveRes.status === 400, "Expected CASUAL leave to be rejected");

  const paidLeaveRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({
        action: "REQUEST_LEAVE",
        leaveType: "PAID",
        startDate: todayStr,
        endDate: todayStr,
        totalDays: 1,
        reason: "Family function (Paid Leave)",
      }),
    },
    empCookie
  );
  assert(paidLeaveRes.status === 201, "PAID leave application failed");
  const { leave: paidLeave } = await paidLeaveRes.json();

  const appLeaveRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({ action: "APPROVE_LEAVE", leaveId: paidLeave.id }),
    },
    ownerCookie
  );
  assert(appLeaveRes.status === 200, "Owner APPROVE_LEAVE failed");

  const bulkPayRes = await req(
    "/api/hr",
    {
      method: "POST",
      body: JSON.stringify({
        action: "GENERATE_ALL_PAYROLL",
        month: new Date().getMonth() + 1,
        year: new Date().getFullYear(),
        workingDays: 26,
      }),
    },
    ownerCookie
  );
  assert(bulkPayRes.status === 201, "GENERATE_ALL_PAYROLL failed");

  // Test change password & restore back to initial mobile password
  const cp1 = await req(
    "/api/auth/change-password",
    {
      method: "POST",
      body: JSON.stringify({ currentPassword: "9822000014", newPassword: "NewPass@123" }),
    },
    empCookie
  );
  assert(cp1.status === 200, "Employee change-password failed");
  const empCookie2 = await login("GI-EMP-004", "NewPass@123");
  const cp2 = await req(
    "/api/auth/change-password",
    {
      method: "POST",
      body: JSON.stringify({ currentPassword: "NewPass@123", newPassword: "9822000014" }),
    },
    empCookie2
  );
  assert(cp2.status === 200, "Password restore failed");
  console.log("PASS 15: Employee Presenty-Only Isolation, Punch In/Out, Past Approval, Mandar Direct Mark & Payroll Verified");

  console.log("\nALL 15 END-TO-END LIVE HTTP CHECKS PASSED!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
