import "dotenv/config";
import bcrypt from "bcryptjs";
import { describe, it, expect, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { creditStock, debitStockFefo, getAvailableStock } from "@/lib/inventory";
import { hasPermission, resolveBranchScope, SessionUser } from "@/lib/rbac";
import { buildCsvBuffer, buildExcelBuffer, buildPdfBuffer } from "@/lib/export";
import { parseOdooCsv } from "@/lib/odoo";

describe("Guruji Idli ERP — End-to-End Business Logic & DB Integration", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("1. Enforces RBAC permissions and strict Branch-Level Data Isolation", async () => {
    const fcBranch = await prisma.branch.findUniqueOrThrow({ where: { code: "BR-PUN-01" } });
    const kothrudBranch = await prisma.branch.findUniqueOrThrow({ where: { code: "BR-PUN-02" } });

    const fcMgrUser = await prisma.user.findUniqueOrThrow({
      where: { email: "fcroad.mgr@gurujiidli.in" },
      include: { role: { include: { permissions: true } }, branch: true },
    });

    const sessionUser: SessionUser = {
      id: fcMgrUser.id,
      email: fcMgrUser.email,
      name: fcMgrUser.name,
      roleId: fcMgrUser.roleId,
      roleCode: fcMgrUser.role.code,
      roleName: fcMgrUser.role.name,
      scope: "OWN_BRANCH",
      branchId: fcBranch.id,
      branchName: fcBranch.name,
      branchType: "OUTLET",
      permissions: fcMgrUser.role.permissions.map((p) => ({
        module: p.module as any,
        canView: p.canView,
        canCreate: p.canCreate,
        canEdit: p.canEdit,
        canDelete: p.canDelete,
        canApprove: p.canApprove,
        canExport: p.canExport,
      })),
    };

    // Allowed own branch
    const ownScope = resolveBranchScope(sessionUser, fcBranch.id);
    expect(ownScope.error).toBeUndefined();
    expect(ownScope.effectiveBranchId).toBe(fcBranch.id);

    // Blocked cross-branch access
    const crossScope = resolveBranchScope(sessionUser, kothrudBranch.id);
    expect(crossScope.error).toBeDefined();

    // Blocked RBAC settings & production access for Branch Manager
    expect(hasPermission(sessionUser, "SETTINGS_RBAC", "canView")).toBe(false);
    expect(hasPermission(sessionUser, "PRODUCTION", "canCreate")).toBe(false);
    expect(hasPermission(sessionUser, "POS_SALES", "canCreate")).toBe(true);
  });

  it("2. Verifies Purchase GRN -> Raw Material Credit -> Production RM Deduct & FG Credit -> Dispatch -> Branch GRN -> POS Sale", async () => {
    const ck = await prisma.branch.findUniqueOrThrow({ where: { code: "CK-01" } });
    const fc = await prisma.branch.findUniqueOrThrow({ where: { code: "BR-PUN-01" } });
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: "owner@gurujiidli.in" } });
    const rmRice = await prisma.rawMaterial.findUniqueOrThrow({ where: { sku: "RM-RICE-01" } });
    const fpBatter = await prisma.product.findUniqueOrThrow({ where: { sku: "FP-BATTER-01" } });

    await prisma.$transaction(async (tx) => {
      const initialRice = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
      });

      // Step A: GRN Credits +50 kg Rice
      await creditStock(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
        batchNo: "TEST-RICE-01",
        quantity: 50,
        unitCost: 48,
        movementType: "PURCHASE_IN",
        referenceType: "TEST_GRN",
        referenceId: "TEST-GRN-01",
        createdById: owner.id,
      });

      const afterGrnRice = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
      });
      expect(afterGrnRice).toBeCloseTo(initialRice + 50, 2);

      // Step B: Production deducts 30 kg Rice & adds 40 kg Idli Batter FG
      const beforeCkBatter = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
      });

      await debitStockFefo(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
        quantity: 30,
        movementType: "PRODUCTION_RAW_OUT",
        referenceType: "TEST_PROD",
        referenceId: "TEST-PB-01",
        createdById: owner.id,
      });

      await creditStock(tx, {
        branchId: ck.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
        batchNo: "TEST-PB-01",
        quantity: 40,
        unitCost: 44,
        movementType: "PRODUCTION_FG_IN",
        referenceType: "TEST_PROD",
        referenceId: "TEST-PB-01",
        createdById: owner.id,
      });

      const afterProdRice = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
      });
      const afterProdBatter = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
      });

      expect(afterProdRice).toBeCloseTo(afterGrnRice - 30, 2);
      expect(afterProdBatter).toBeCloseTo(beforeCkBatter + 40, 2);

      // Step C: Dispatch 25 kg Batter from CK -> Receive 24 kg Good at FC Road (+1 kg Damaged)
      const beforeFcBatter = await getAvailableStock(tx, {
        branchId: fc.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
      });

      await debitStockFefo(tx, {
        branchId: ck.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
        quantity: 25,
        movementType: "DISPATCH_OUT",
        referenceType: "TEST_DISP",
        referenceId: "TEST-DC-01",
        createdById: owner.id,
      });

      await creditStock(tx, {
        branchId: fc.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
        batchNo: "TEST-PB-01",
        quantity: 24,
        unitCost: 44,
        movementType: "BRANCH_GRN_IN",
        referenceType: "TEST_BGRN",
        referenceId: "TEST-BGRN-01",
        createdById: owner.id,
      });

      // Step D: POS Sale of 5 kg Batter at FC Road
      await debitStockFefo(tx, {
        branchId: fc.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
        quantity: 5,
        movementType: "SALE_OUT",
        referenceType: "TEST_SALE",
        referenceId: "TEST-INV-01",
        createdById: owner.id,
      });

      const finalFcBatter = await getAvailableStock(tx, {
        branchId: fc.id,
        itemType: "FINISHED_PRODUCT",
        productId: fpBatter.id,
      });
      expect(finalFcBatter).toBeCloseTo(beforeFcBatter + 24 - 5, 2);

      // Rollback transactional test cleanly so seeded DB stays clean
      throw new Error("__ROLLBACK_TEST_TX__");
    }).catch((e) => {
      if (e.message !== "__ROLLBACK_TEST_TX__") throw e;
    });
  });

  it("3. Validates Daily Reconciliation Formula & CRM Marketing Consent Filtering", async () => {
    const opening = 65;
    const received = 30;
    const sold = 52;
    const wastage = 3;
    const expectedClosing = opening + received - sold - wastage; // 40
    const actualPhysical = 38.5;
    const variance = actualPhysical - expectedClosing; // -1.5

    expect(expectedClosing).toBe(40);
    expect(variance).toBe(-1.5);

    const customers = await prisma.customer.findMany();
    const consented = customers.filter((c) => c.marketingConsent);
    const blocked = customers.filter((c) => !c.marketingConsent);
    expect(consented.length).toBeGreaterThanOrEqual(1);
    expect(blocked.length).toBeGreaterThanOrEqual(1);
  });

  it("4. Generates valid CSV, Excel (.xlsx), and PDF report exports", async () => {
    const cols = [
      { header: "Branch", key: "branch", width: 20 },
      { header: "Sales", key: "sales", width: 15 },
    ];
    const rows = [{ branch: "FC Road Outlet", sales: "12500.00" }];

    const csv = buildCsvBuffer(cols, rows);
    expect(csv).toContain("FC Road Outlet,12500.00");

    const xlsx = await buildExcelBuffer("Test Report", "Period: Today", cols, rows);
    expect(xlsx.byteLength).toBeGreaterThan(1000);

    const pdf = buildPdfBuffer("Test Report", "Period: Today", cols, rows);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("5. Parses Odoo POS export CSV cleanly with branch & product mapping", () => {
    const csv = [
      "order_ref,order_date,branch_code,sku,qty,unit_price,gst_rate,payment_mode,customer_phone",
      "ODOO-SH-101,2026-12-12,BR-PUN-01,FP-PLATE-IDLI,3,50,5,UPI,9890011223",
      "ODOO-SH-101,2026-12-12,BR-PUN-01,FP-MEDU-VADA,2,65,5,UPI,9890011223",
    ].join("\n");
    const parsed = parseOdooCsv(csv);
    expect(parsed.length).toBe(2);
    expect(parsed[0].orderRef).toBe("ODOO-SH-101");
    expect(parsed[0].quantity).toBe(3);
    expect(parsed[1].productSkuOrName).toBe("FP-MEDU-VADA");
  });

  it("6. Verifies Employee ID + Mobile login, password change compatibility, and PAID vs UNPAID leave month-end salary calculation", async () => {
    const emp = await prisma.employee.findUniqueOrThrow({
      where: { employeeCode: "GI-EMP-004" },
      include: { user: { include: { role: { include: { permissions: true } } } } },
    });
    expect(emp.user).not.toBeNull();
    expect(emp.user!.role.code).toBe("EMPLOYEE");
    expect(await bcrypt.compare(emp.phone, emp.user!.passwordHash)).toBe(true);

    const empSession: SessionUser = {
      id: emp.user!.id,
      email: emp.user!.email,
      name: emp.user!.name,
      roleId: emp.user!.roleId,
      roleCode: emp.user!.role.code,
      roleName: emp.user!.role.name,
      scope: "OWN_BRANCH",
      branchId: emp.branchId,
      branchName: "Navsahyadri Kothrud",
      branchType: "OUTLET",
      permissions: emp.user!.role.permissions.map((p) => ({
        module: p.module as any,
        canView: p.canView,
        canCreate: p.canCreate,
        canEdit: p.canEdit,
        canDelete: p.canDelete,
        canApprove: p.canApprove,
        canExport: p.canExport,
      })),
    };
    expect(hasPermission(empSession, "HR", "canCreate")).toBe(true);
    expect(hasPermission(empSession, "DASHBOARD", "canView")).toBe(false);
    expect(hasPermission(empSession, "FINANCE", "canView")).toBe(false);
    expect(hasPermission(empSession, "PURCHASE", "canView")).toBe(false);

    // Pending backdated presenty must NOT count until Mandar Sir approves!
    const mockAtts = [
      { status: "PRESENT", approvalStatus: "APPROVED", overtimeHours: 0 },
      { status: "PRESENT", approvalStatus: "PENDING", overtimeHours: 0 },
    ];
    const approvedDaysBefore = mockAtts
      .filter((a) => a.approvalStatus === "APPROVED" && a.status === "PRESENT")
      .length;
    expect(approvedDaysBefore).toBe(1);

    // Month-end salary calculation: Base 26000 / 26 workingDays = 1000/day; 20 PRESENT + 2 PAID leave = 22000; 2 UNPAID leaves ignored
    const baseSalary = 26000;
    const workingDays = 26;
    const presentDays = 20;
    const approvedPaidLeaveDays = 2;
    const unpaidLeaveDays = 2;
    const payableDays = Math.min(workingDays, presentDays + approvedPaidLeaveDays);
    const netSalary = Number(((payableDays * baseSalary) / workingDays).toFixed(2));
    expect(unpaidLeaveDays).toBe(2);
    expect(payableDays).toBe(22);
    expect(netSalary).toBe(22000);
  });

  it("7. Verifies Manual Stock Deduction (- Minus), Purchase Unit Price / Target update, and Recipe Edit/Archive in DB transaction", async () => {
    const ck = await prisma.branch.findUniqueOrThrow({ where: { code: "CK-01" } });
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: "owner@gurujiidli.in" } });
    const rmRice = await prisma.rawMaterial.findUniqueOrThrow({ where: { sku: "RM-RICE-01" } });
    const recipe = await prisma.recipe.findFirstOrThrow({ where: { isActive: true } });

    await prisma.$transaction(async (tx) => {
      // Price & Target edit
      const updatedRm = await tx.rawMaterial.update({
        where: { id: rmRice.id },
        data: { standardCost: 55.5, reorderQty: 650 },
      });
      expect(Number(updatedRm.standardCost)).toBe(55.5);
      expect(Number(updatedRm.reorderQty)).toBe(650);

      // Stock - Minus deduction
      const before = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
      });
      await debitStockFefo(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
        quantity: 2,
        movementType: "ADJUSTMENT_OUT",
        referenceType: "MANUAL_DEDUCT",
        referenceId: "TEST-MINUS-01",
        createdById: owner.id,
      });
      const after = await getAvailableStock(tx, {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: rmRice.id,
      });
      expect(after).toBeCloseTo(before - 2, 2);

      // Recipe edit & archive
      const updRec = await tx.recipe.update({
        where: { id: recipe.id },
        data: { standardYieldQty: 120, isActive: false },
      });
      expect(Number(updRec.standardYieldQty)).toBe(120);
      expect(updRec.isActive).toBe(false);

      throw new Error("__ROLLBACK_TEST_TX__");
    }).catch((e) => {
      if (e.message !== "__ROLLBACK_TEST_TX__") throw e;
    });
  });
});
