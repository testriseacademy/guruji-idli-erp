import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("FINANCE", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const periodParam = (req.nextUrl.searchParams.get("period") ?? "monthly").toLowerCase();
  const dateParam = req.nextUrl.searchParams.get("date");
  const fromParam = req.nextUrl.searchParams.get("from");
  const toParam = req.nextUrl.searchParams.get("to");
  const categoryParam = req.nextUrl.searchParams.get("category") ?? "";

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const now = new Date();
  let startDate = fromParam ? new Date(fromParam) : new Date(now.getFullYear(), now.getMonth(), 1);
  let endDate = toParam
    ? new Date(`${toParam}T23:59:59.999Z`)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (periodParam === "date" && dateParam) {
    startDate = new Date(`${dateParam}T00:00:00`);
    endDate = new Date(`${dateParam}T23:59:59.999`);
  } else if (periodParam === "daily") {
    startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (periodParam === "weekly") {
    startDate = new Date(now.getTime() - 6 * 86400000);
    startDate.setHours(0, 0, 0, 0);
  }

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  const [
    salesOrders,
    expenses,
    ledgerEntries,
    taxConfigs,
    suppliers,
    branches,
    paymentsToday,
    purchaseOrders,
  ] = await Promise.all([
    prisma.salesOrder.findMany({
      where: { ...branchWhere, status: "COMPLETED", orderDate: { gte: startDate, lte: endDate } },
      select: {
        branchId: true,
        subtotal: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        totalAmount: true,
        orderDate: true,
      },
    }),
    prisma.expense.findMany({
      where: {
        ...branchWhere,
        ...(categoryParam ? { category: categoryParam } : {}),
        expenseDate: { gte: startDate, lte: endDate },
      },
      include: {
        branch: { select: { name: true, code: true } },
        recordedBy: { select: { name: true } },
      },
      orderBy: { expenseDate: "desc" },
    }),
    prisma.ledgerTransaction.findMany({
      where: { ...branchWhere, transactionDate: { gte: startDate, lte: endDate } },
      include: {
        branch: { select: { name: true, code: true } },
        createdBy: { select: { name: true } },
      },
      orderBy: { transactionDate: "desc" },
      take: 150,
    }),
    prisma.taxConfig.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.supplier.findMany({
      where: { outstandingBalance: { gt: 0 } },
      orderBy: { outstandingBalance: "desc" },
    }),
    prisma.branch.findMany({
      where: { isActive: true, ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}) },
      orderBy: { code: "asc" },
    }),
    prisma.payment.findMany({
      where: {
        ...branchWhere,
        paidAt: { gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()) },
      },
      select: { paymentMode: true, amount: true },
    }),
    prisma.purchaseOrder.findMany({
      where: { ...branchWhere, status: { not: "CANCELLED" }, orderDate: { gte: startDate, lte: endDate } },
      select: { cgstAmount: true, sgstAmount: true, igstAmount: true, totalAmount: true },
    }),
  ]);

  const totalSalesRevenue = salesOrders.reduce((s, o) => s + Number(o.totalAmount), 0);
  const outputCgst = salesOrders.reduce((s, o) => s + Number(o.cgstAmount), 0);
  const outputSgst = salesOrders.reduce((s, o) => s + Number(o.sgstAmount), 0);
  const outputIgst = salesOrders.reduce((s, o) => s + Number(o.igstAmount), 0);
  const inputGst = purchaseOrders.reduce(
    (s, p) => s + Number(p.cgstAmount) + Number(p.sgstAmount) + Number(p.igstAmount),
    0
  );

  const activeExpenses = expenses.filter((e) => e.status !== "REVERSED");
  const expenseByCategory: Record<string, number> = {};
  for (const e of activeExpenses) {
    expenseByCategory[e.category] = (expenseByCategory[e.category] ?? 0) + Number(e.amount);
  }
  const totalExpenses = activeExpenses.reduce((s, e) => s + Number(e.amount), 0);
  const netProfit = Number((totalSalesRevenue - totalExpenses).toFixed(2));

  const dailyCashSummary: Record<string, number> = {
    CASH: 0,
    UPI: 0,
    CARD: 0,
    BANK_TRANSFER: 0,
    ONLINE_WALLET: 0,
  };
  for (const p of paymentsToday) {
    dailyCashSummary[p.paymentMode] = (dailyCashSummary[p.paymentMode] ?? 0) + Number(p.amount);
  }

  // Cashflow totals
  const cashInflow = ledgerEntries
    .filter((l) => l.entryType === "INCOME")
    .reduce((s, l) => s + Number(l.amount), 0);
  const cashOutflow = ledgerEntries
    .filter((l) => ["EXPENSE", "PAYABLE_SETTLEMENT"].includes(l.entryType))
    .reduce((s, l) => s + Number(l.amount), 0);

  // Chart series (Income vs Expense by slot for single date, or by day for range)
  const chartMap = new Map<string, { label: string; income: number; expense: number }>();
  if (periodParam === "daily" || (periodParam === "date" && dateParam)) {
    const slots = ["06-10 AM", "10-02 PM", "02-06 PM", "06-11 PM"];
    for (const s of slots) chartMap.set(s, { label: s, income: 0, expense: 0 });
    for (const o of salesOrders) {
      const hr = o.orderDate.getHours();
      const slot = hr < 10 ? "06-10 AM" : hr < 14 ? "10-02 PM" : hr < 18 ? "02-06 PM" : "06-11 PM";
      chartMap.get(slot)!.income += Number(o.totalAmount);
    }
    for (const e of activeExpenses) {
      const hr = e.expenseDate.getHours();
      const slot = hr < 10 ? "06-10 AM" : hr < 14 ? "10-02 PM" : hr < 18 ? "02-06 PM" : "06-11 PM";
      chartMap.get(slot)!.expense += Number(e.amount);
    }
  } else {
    const dayMs = 86400000;
    const totalDays = Math.min(31, Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / dayMs)));
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(startDate.getTime() + i * dayMs);
      if (d > endDate) break;
      const key = d.toISOString().slice(0, 10);
      chartMap.set(key, {
        label: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        income: 0,
        expense: 0,
      });
    }
    for (const o of salesOrders) {
      const key = o.orderDate.toISOString().slice(0, 10);
      const item = chartMap.get(key);
      if (item) item.income += Number(o.totalAmount);
    }
    for (const e of activeExpenses) {
      const key = e.expenseDate.toISOString().slice(0, 10);
      const item = chartMap.get(key);
      if (item) item.expense += Number(e.amount);
    }
  }

  return NextResponse.json({
    summary: {
      totalSalesRevenue: Number(totalSalesRevenue.toFixed(2)),
      totalExpenses: Number(totalExpenses.toFixed(2)),
      netProfit,
      cashInflow: Number(cashInflow.toFixed(2)),
      cashOutflow: Number(cashOutflow.toFixed(2)),
      netCashFlow: Number((cashInflow - cashOutflow).toFixed(2)),
      outputCgst: Number(outputCgst.toFixed(2)),
      outputSgst: Number(outputSgst.toFixed(2)),
      outputIgst: Number(outputIgst.toFixed(2)),
      inputGst: Number(inputGst.toFixed(2)),
      outstandingPayables: suppliers.reduce((s, sup) => s + Number(sup.outstandingBalance), 0),
    },
    chartSeries: Array.from(chartMap.values()),
    expenseByCategory,
    dailyCashSummary,
    expenses,
    ledgerEntries,
    taxConfigs,
    outstandingSuppliers: suppliers,
    branches,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? "RECORD_EXPENSE");

  try {
    if (action === "RECORD_EXPENSE") {
      const auth = await requireApiAuth("FINANCE", "canCreate");
      if ("error" in auth) return auth.error;

      const schema = z.object({
        branchId: z.string(),
        category: z.enum([
          "ELECTRICITY",
          "WATER",
          "RENT",
          "PURCHASE",
          "SALARY",
          "MAINTENANCE",
          "MARKETING",
          "TRANSPORT",
          "MISCELLANEOUS",
        ]),
        description: z.string().min(3),
        vendorName: z.string().optional(),
        amount: z.coerce.number().positive(),
        gstAmount: z.coerce.number().min(0).default(0),
        paymentMode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE", "ONLINE_WALLET"]),
        referenceNo: z.string().optional(),
        expenseDate: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const expense = await prisma.$transaction(async (tx) => {
        const expNo = generateDocNumber("GI-EXP");
        const expDate = parsed.data.expenseDate ? new Date(parsed.data.expenseDate) : new Date();

        const created = await tx.expense.create({
          data: {
            expenseNumber: expNo,
            branchId: parsed.data.branchId,
            category: parsed.data.category,
            description: parsed.data.description,
            vendorName: parsed.data.vendorName || null,
            amount: parsed.data.amount,
            gstAmount: parsed.data.gstAmount,
            paymentMode: parsed.data.paymentMode,
            referenceNo: parsed.data.referenceNo || null,
            expenseDate: expDate,
            recordedById: auth.user.id,
          },
        });

        await tx.ledgerTransaction.create({
          data: {
            entryNumber: generateDocNumber("GI-LED"),
            branchId: parsed.data.branchId,
            transactionDate: expDate,
            entryType: "EXPENSE",
            category: parsed.data.category,
            amount: parsed.data.amount,
            taxComponent: parsed.data.gstAmount,
            paymentMode: parsed.data.paymentMode,
            referenceType: "EXPENSE",
            referenceId: created.id,
            description: `${parsed.data.category}: ${parsed.data.description}`,
            createdById: auth.user.id,
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "FINANCE",
          action: "CREATE",
          entityType: "Expense",
          entityId: created.id,
          summary: `Recorded ${parsed.data.category} expense ${expNo} of ₹${parsed.data.amount}`,
        });

        return created;
      });

      return NextResponse.json({ expense }, { status: 201 });
    }

    if (action === "REVERSE_EXPENSE") {
      const auth = await requireApiAuth("FINANCE", "canApprove");
      if ("error" in auth) return auth.error;

      const expenseId = String(body.expenseId ?? "");
      const reversed = await prisma.$transaction(async (tx) => {
        const existing = await tx.expense.findUniqueOrThrow({ where: { id: expenseId } });
        if (existing.status === "REVERSED") throw new Error("Expense already reversed");

        const updated = await tx.expense.update({
          where: { id: existing.id },
          data: { status: "REVERSED" },
        });
        await tx.ledgerTransaction.create({
          data: {
            entryNumber: generateDocNumber("GI-REV"),
            branchId: existing.branchId,
            entryType: "REVERSAL",
            category: existing.category,
            amount: Number(existing.amount),
            paymentMode: existing.paymentMode,
            referenceType: "EXPENSE_REVERSAL",
            referenceId: existing.id,
            description: `Reversal for Expense ${existing.expenseNumber}`,
            createdById: auth.user.id,
          },
        });
        await writeAuditLog(tx, {
          user: auth.user,
          branchId: existing.branchId,
          module: "FINANCE",
          action: "REVERSE",
          entityType: "Expense",
          entityId: existing.id,
          summary: `Reversed expense ${existing.expenseNumber}`,
        });
        return updated;
      });

      return NextResponse.json({ expense: reversed });
    }

    if (action === "SAVE_TAX_CONFIG") {
      const auth = await requireApiAuth("FINANCE", "canEdit");
      if ("error" in auth) return auth.error;

      const schema = z.object({
        name: z.string().min(3),
        cgstRate: z.coerce.number().min(0).max(28),
        sgstRate: z.coerce.number().min(0).max(28),
        igstRate: z.coerce.number().min(0).max(28),
        isInterState: z.boolean().default(false),
        caVerified: z.boolean().default(false),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const totalRate = parsed.data.isInterState
        ? parsed.data.igstRate
        : parsed.data.cgstRate + parsed.data.sgstRate;

      const tax = await prisma.taxConfig.create({
        data: {
          name: parsed.data.name,
          cgstRate: parsed.data.cgstRate,
          sgstRate: parsed.data.sgstRate,
          igstRate: parsed.data.igstRate,
          totalRate,
          isInterState: parsed.data.isInterState,
          caVerified: parsed.data.caVerified,
          notes: parsed.data.notes,
        },
      });
      return NextResponse.json({ taxConfig: tax }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported finance action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Finance operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
