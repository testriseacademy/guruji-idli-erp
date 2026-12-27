import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";

function parseLocalDayStart(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function parseLocalDayEnd(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
}

function toLocalDateKey(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("DASHBOARD", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const periodParam = (req.nextUrl.searchParams.get("period") ?? "weekly").toLowerCase();
  const dateParam = req.nextUrl.searchParams.get("date");
  const fromParam = req.nextUrl.searchParams.get("from");
  const toParam = req.nextUrl.searchParams.get("to");

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) {
    return NextResponse.json({ error: scope.error }, { status: 403 });
  }

  const branchFilter = scope.effectiveBranchId
    ? { branchId: scope.effectiveBranchId }
    : {};

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  let rangeStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
  let rangeEnd = endOfToday;

  if ((periodParam === "range" || (fromParam && toParam)) && fromParam && toParam) {
    const d1 = parseLocalDayStart(fromParam);
    const d2 = parseLocalDayEnd(toParam);
    if (d1.getTime() <= d2.getTime()) {
      rangeStart = d1;
      rangeEnd = d2;
    } else {
      rangeStart = parseLocalDayStart(toParam);
      rangeEnd = parseLocalDayEnd(fromParam);
    }
  } else if (periodParam === "date" && dateParam) {
    rangeStart = parseLocalDayStart(dateParam);
    rangeEnd = parseLocalDayEnd(dateParam);
  } else if (periodParam === "daily") {
    rangeStart = startOfToday;
    rangeEnd = endOfToday;
  } else if (periodParam === "monthly") {
    rangeStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    rangeEnd = endOfToday;
  }

  const startOfMonth = rangeStart;
  const endOfRange = rangeEnd;

  const [
    todaySalesAgg,
    monthlySalesAgg,
    monthlyPurchaseAgg,
    monthlyExpenseAgg,
    wastageAgg,
    pendingBranchOrders,
    supplierPayablesAgg,
    activeBatches,
    rawMaterials,
    products,
    branches,
    recentSales,
    recentExpenses,
    recentPurchases,
  ] = await Promise.all([
    prisma.salesOrder.aggregate({
      where: { ...branchFilter, status: "COMPLETED", orderDate: { gte: startOfToday } },
      _sum: { totalAmount: true },
      _count: true,
    }),
    prisma.salesOrder.aggregate({
      where: { ...branchFilter, status: "COMPLETED", orderDate: { gte: startOfMonth, lte: endOfRange } },
      _sum: { totalAmount: true },
    }),
    prisma.purchaseOrder.aggregate({
      where: { ...branchFilter, status: { not: "CANCELLED" }, orderDate: { gte: startOfMonth, lte: endOfRange } },
      _sum: { totalAmount: true },
    }),
    prisma.expense.aggregate({
      where: { ...branchFilter, status: { not: "REVERSED" }, expenseDate: { gte: startOfMonth, lte: endOfRange } },
      _sum: { amount: true },
    }),
    prisma.wastageRecord.aggregate({
      where: { ...branchFilter, recordedAt: { gte: startOfMonth, lte: endOfRange } },
      _sum: { estimatedCost: true, quantity: true },
    }),
    prisma.branchStockRequest.count({
      where: {
        ...(scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {}),
        status: { in: ["PENDING", "APPROVED", "IN_PRODUCTION", "PACKED"] },
      },
    }),
    prisma.supplier.aggregate({
      where: { isActive: true },
      _sum: { outstandingBalance: true },
    }),
    prisma.inventoryBatch.findMany({
      where: { ...branchFilter, status: "ACTIVE", quantityOnHand: { gt: 0 } },
      include: {
        branch: { select: { id: true, name: true, code: true, type: true } },
        rawMaterial: { select: { id: true, name: true, unit: true, minStockLevel: true } },
        product: { select: { id: true, name: true, unit: true, minStockLevel: true } },
      },
    }),
    prisma.rawMaterial.findMany({ where: { isActive: true } }),
    prisma.product.findMany({ where: { isActive: true } }),
    prisma.branch.findMany({
      where: {
        isActive: true,
        ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}),
      },
      orderBy: { code: "asc" },
    }),
    prisma.salesOrder.findMany({
      where: {
        ...branchFilter,
        status: "COMPLETED",
        orderDate: { gte: startOfMonth, lte: endOfRange },
      },
      select: { branchId: true, totalAmount: true, orderDate: true },
    }),
    prisma.expense.findMany({
      where: {
        ...branchFilter,
        status: { not: "REVERSED" },
        expenseDate: { gte: startOfMonth, lte: endOfRange },
      },
      select: { branchId: true, amount: true, expenseDate: true },
    }),
    prisma.purchaseOrder.findMany({
      where: { ...branchFilter },
      orderBy: { orderDate: "desc" },
      take: 5,
      include: { supplier: { select: { name: true } }, branch: { select: { name: true } } },
    }),
  ]);

  let currentInventoryValue = 0;
  const rmStockTotals = new Map<string, number>();
  const fgStockTotals = new Map<string, number>();
  const expiringSoon: {
    batchNo: string;
    itemName: string;
    branchName: string;
    quantity: number;
    unit: string;
    expiryDate: Date;
  }[] = [];
  const threeDaysFromNow = new Date(now.getTime() + 4 * 86400000);

  for (const b of activeBatches) {
    const qty = Number(b.quantityOnHand);
    const cost = Number(b.unitCost);
    currentInventoryValue += qty * cost;

    if (b.itemType === "RAW_MATERIAL" && b.rawMaterialId) {
      rmStockTotals.set(b.rawMaterialId, (rmStockTotals.get(b.rawMaterialId) ?? 0) + qty);
    }
    if (b.itemType === "FINISHED_PRODUCT" && b.productId) {
      fgStockTotals.set(b.productId, (fgStockTotals.get(b.productId) ?? 0) + qty);
    }
    if (b.expiryDate && b.expiryDate <= threeDaysFromNow) {
      expiringSoon.push({
        batchNo: b.batchNo,
        itemName: b.rawMaterial?.name ?? b.product?.name ?? "Item",
        branchName: b.branch.name,
        quantity: qty,
        unit: b.rawMaterial?.unit ?? b.product?.unit ?? "",
        expiryDate: b.expiryDate,
      });
    }
  }

  const lowStockAlerts: {
    id: string;
    type: "RAW_MATERIAL" | "FINISHED_PRODUCT";
    name: string;
    sku: string;
    currentStock: number;
    minStockLevel: number;
    unit: string;
  }[] = [];

  for (const rm of rawMaterials) {
    const cur = rmStockTotals.get(rm.id) ?? 0;
    const min = Number(rm.minStockLevel);
    if (cur < min) {
      lowStockAlerts.push({
        id: rm.id,
        type: "RAW_MATERIAL",
        name: rm.name,
        sku: rm.sku,
        currentStock: cur,
        minStockLevel: min,
        unit: rm.unit,
      });
    }
  }

  if (!scope.effectiveBranchId || auth.user.branchType === "CENTRAL_KITCHEN") {
    for (const prod of products) {
      const cur = fgStockTotals.get(prod.id) ?? 0;
      const min = Number(prod.minStockLevel);
      if (cur < min) {
        lowStockAlerts.push({
          id: prod.id,
          type: "FINISHED_PRODUCT",
          name: prod.name,
          sku: prod.sku,
          currentStock: cur,
          minStockLevel: min,
          unit: prod.unit,
        });
      }
    }
  }

  // Branch-wise sales breakdown (for Outlets)
  const branchSalesData = await Promise.all(
    branches.map(async (br) => {
      const s = await prisma.salesOrder.aggregate({
        where: { branchId: br.id, status: "COMPLETED", orderDate: { gte: startOfMonth, lte: endOfRange } },
        _sum: { totalAmount: true },
        _count: true,
      });
      const e = await prisma.expense.aggregate({
        where: { branchId: br.id, status: { not: "REVERSED" }, expenseDate: { gte: startOfMonth, lte: endOfRange } },
        _sum: { amount: true },
      });
      return {
        branchId: br.id,
        code: br.code,
        name: br.name,
        type: br.type,
        sales: Number(s._sum.totalAmount ?? 0),
        orders: s._count,
        expenses: Number(e._sum.amount ?? 0),
      };
    })
  );

  // Dynamic trend chart for selected duration (single-day time slots OR exact calendar day series)
  const trendMap = new Map<string, { date: string; sales: number; expenses: number }>();
  const isSingleDay = toLocalDateKey(startOfMonth) === toLocalDateKey(endOfRange);
  if (isSingleDay) {
    const slots = ["06-10 AM", "10-02 PM", "02-06 PM", "06-11 PM"];
    for (const s of slots) trendMap.set(s, { date: s, sales: 0, expenses: 0 });
    for (const s of recentSales) {
      const hr = s.orderDate.getHours();
      const slot = hr < 10 ? "06-10 AM" : hr < 14 ? "10-02 PM" : hr < 18 ? "02-06 PM" : "06-11 PM";
      trendMap.get(slot)!.sales += Number(s.totalAmount);
    }
    for (const ex of recentExpenses) {
      const hr = ex.expenseDate.getHours();
      const slot = hr < 10 ? "06-10 AM" : hr < 14 ? "10-02 PM" : hr < 18 ? "02-06 PM" : "06-11 PM";
      trendMap.get(slot)!.expenses += Number(ex.amount);
    }
  } else {
    const cursor = new Date(startOfMonth.getFullYear(), startOfMonth.getMonth(), startOfMonth.getDate());
    let safety = 0;
    while (cursor <= endOfRange && safety < 92) {
      const key = toLocalDateKey(cursor);
      trendMap.set(key, {
        date: cursor.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        sales: 0,
        expenses: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
      safety++;
    }
    for (const s of recentSales) {
      const key = toLocalDateKey(s.orderDate);
      const entry = trendMap.get(key);
      if (entry) entry.sales += Number(s.totalAmount);
    }
    for (const ex of recentExpenses) {
      const key = toLocalDateKey(ex.expenseDate);
      const entry = trendMap.get(key);
      if (entry) entry.expenses += Number(ex.amount);
    }
  }

  const monthlyRevenue = Number(monthlySalesAgg._sum.totalAmount ?? 0);
  const totalPurchase = Number(monthlyPurchaseAgg._sum.totalAmount ?? 0);
  const totalExpenses = Number(monthlyExpenseAgg._sum.amount ?? 0);
  const totalWastage = Number(wastageAgg._sum.estimatedCost ?? 0);
  const netProfit = Number((monthlyRevenue - totalPurchase - totalExpenses - totalWastage).toFixed(2));

  return NextResponse.json({
    kpis: {
      todaysSales: Number(todaySalesAgg._sum.totalAmount ?? 0),
      todaysOrderCount: todaySalesAgg._count,
      monthlyRevenue,
      totalPurchase,
      currentInventoryValue: Number(currentInventoryValue.toFixed(2)),
      lowStockCount: lowStockAlerts.length,
      totalWastage,
      pendingBranchOrders,
      pendingSupplierPayments:
        auth.user.scope === "ALL" || auth.user.roleCode === "PURCHASE_MANAGER"
          ? Number(supplierPayablesAgg._sum.outstandingBalance ?? 0)
          : 0,
      totalExpenses,
      netProfit,
    },
    branchWiseSales: branchSalesData,
    dailyTrend: Array.from(trendMap.values()),
    periodRange: {
      from: toLocalDateKey(startOfMonth),
      to: toLocalDateKey(endOfRange),
    },
    lowStockAlerts,
    expiringSoon,
    recentPurchases: recentPurchases.map((p) => ({
      id: p.id,
      poNumber: p.poNumber,
      supplier: p.supplier.name,
      branch: p.branch.name,
      totalAmount: Number(p.totalAmount),
      status: p.status,
      orderDate: p.orderDate,
    })),
    branches: branches.map((b) => ({ id: b.id, code: b.code, name: b.name, type: b.type })),
  });
}
