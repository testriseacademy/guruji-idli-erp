import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import {
  ReportColumn,
  buildCsvBuffer,
  buildExcelBuffer,
  buildPdfBuffer,
} from "@/lib/export";

export async function GET(req: NextRequest) {
  const format = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
  const auth = await requireApiAuth(
    "REPORTS",
    format === "json" ? "canView" : "canExport"
  );
  if ("error" in auth) return auth.error;

  const type = req.nextUrl.searchParams.get("type") ?? "daily_sales";
  const branchParam = req.nextUrl.searchParams.get("branchId");
  const fromParam = req.nextUrl.searchParams.get("from");
  const toParam = req.nextUrl.searchParams.get("to");
  const productIdParam = req.nextUrl.searchParams.get("productId") ?? "";
  const categoryParam = req.nextUrl.searchParams.get("category") ?? "";

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const now = new Date();
  const startDate = fromParam
    ? new Date(`${fromParam}T00:00:00.000Z`)
    : new Date(now.getFullYear(), now.getMonth(), 1);
  const endDate = toParam
    ? new Date(`${toParam}T23:59:59.999Z`)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  let title = "ERP Report";
  let columns: ReportColumn[] = [];
  let rows: Record<string, unknown>[] = [];
  const subtitle = `Period: ${startDate.toISOString().slice(0, 10)} to ${endDate.toISOString().slice(0, 10)}${
    scope.effectiveBranchId ? " | Filtered Branch" : " | All Branches"
  }`;

  switch (type) {
    case "daily_sales": {
      title = "Daily Sales Report";
      columns = [
        { header: "Date", key: "date", width: 16 },
        { header: "Branch", key: "branch", width: 24 },
        { header: "Channel", key: "channel", width: 20 },
        { header: "Invoice No", key: "invoiceNumber", width: 22 },
        { header: "Taxable (₹)", key: "taxable", width: 14 },
        { header: "GST (₹)", key: "gst", width: 12 },
        { header: "Total (₹)", key: "total", width: 14 },
      ];
      const orders = await prisma.salesOrder.findMany({
        where: { ...branchWhere, status: "COMPLETED", orderDate: { gte: startDate, lte: endDate } },
        include: { branch: { select: { name: true } } },
        orderBy: { orderDate: "desc" },
      });
      rows = orders.map((o) => ({
        date: o.orderDate.toISOString().slice(0, 10),
        branch: o.branch.name,
        channel: o.orderChannel,
        invoiceNumber: o.invoiceNumber,
        taxable: Number(o.taxableAmount).toFixed(2),
        gst: (Number(o.cgstAmount) + Number(o.sgstAmount) + Number(o.igstAmount)).toFixed(2),
        total: Number(o.totalAmount).toFixed(2),
      }));
      break;
    }

    case "monthly_sales": {
      title = "Monthly Sales Report";
      columns = [
        { header: "Month", key: "month", width: 14 },
        { header: "Branch", key: "branch", width: 26 },
        { header: "Orders", key: "orders", width: 12 },
        { header: "Taxable Revenue (₹)", key: "taxable", width: 20 },
        { header: "GST Collected (₹)", key: "gst", width: 18 },
        { header: "Gross Revenue (₹)", key: "total", width: 18 },
      ];
      const orders = await prisma.salesOrder.findMany({
        where: { ...branchWhere, status: "COMPLETED" },
        include: { branch: { select: { name: true } } },
      });
      const map = new Map<string, { month: string; branch: string; orders: number; taxable: number; gst: number; total: number }>();
      for (const o of orders) {
        const m = o.orderDate.toISOString().slice(0, 7);
        const key = `${m}|${o.branch.name}`;
        const cur = map.get(key) ?? { month: m, branch: o.branch.name, orders: 0, taxable: 0, gst: 0, total: 0 };
        cur.orders += 1;
        cur.taxable += Number(o.taxableAmount);
        cur.gst += Number(o.cgstAmount) + Number(o.sgstAmount) + Number(o.igstAmount);
        cur.total += Number(o.totalAmount);
        map.set(key, cur);
      }
      rows = Array.from(map.values()).map((r) => ({
        ...r,
        taxable: r.taxable.toFixed(2),
        gst: r.gst.toFixed(2),
        total: r.total.toFixed(2),
      }));
      break;
    }

    case "inventory": {
      title = "Inventory Valuation & Stock Report";
      columns = [
        { header: "Branch", key: "branch", width: 24 },
        { header: "Type", key: "itemType", width: 18 },
        { header: "Item Name", key: "itemName", width: 28 },
        { header: "Batch No", key: "batchNo", width: 20 },
        { header: "Qty On Hand", key: "qty", width: 14 },
        { header: "Unit", key: "unit", width: 10 },
        { header: "Value (₹)", key: "value", width: 14 },
        { header: "Expiry Date", key: "expiry", width: 14 },
      ];
      const batches = await prisma.inventoryBatch.findMany({
        where: { ...branchWhere, status: "ACTIVE", quantityOnHand: { gt: 0 } },
        include: {
          branch: { select: { name: true } },
          rawMaterial: { select: { name: true, unit: true, category: true } },
          product: { select: { name: true, unit: true, category: true } },
        },
        orderBy: { expiryDate: "asc" },
      });
      rows = batches
        .filter((b) => {
          if (productIdParam && b.productId !== productIdParam) return false;
          const cat = b.rawMaterial?.category ?? b.product?.category ?? "";
          if (categoryParam && cat !== categoryParam) return false;
          return true;
        })
        .map((b) => ({
          branch: b.branch.name,
          itemType: b.itemType,
          itemName: b.rawMaterial?.name ?? b.product?.name ?? "",
          batchNo: b.batchNo,
          qty: Number(b.quantityOnHand).toFixed(2),
          unit: b.rawMaterial?.unit ?? b.product?.unit ?? "",
          value: (Number(b.quantityOnHand) * Number(b.unitCost)).toFixed(2),
          expiry: b.expiryDate ? b.expiryDate.toISOString().slice(0, 10) : "N/A",
        }));
      break;
    }

    case "purchase": {
      title = "Purchase Procurement Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "PO Number", key: "poNumber", width: 22 },
        { header: "Supplier", key: "supplier", width: 26 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Status", key: "status", width: 18 },
        { header: "Total (₹)", key: "total", width: 14 },
        { header: "Paid (₹)", key: "paid", width: 14 },
      ];
      const pos = await prisma.purchaseOrder.findMany({
        where: { ...branchWhere, orderDate: { gte: startDate, lte: endDate } },
        include: { supplier: { select: { name: true } }, branch: { select: { name: true } } },
        orderBy: { orderDate: "desc" },
      });
      rows = pos.map((p) => ({
        date: p.orderDate.toISOString().slice(0, 10),
        poNumber: p.poNumber,
        supplier: p.supplier.name,
        branch: p.branch.name,
        status: p.status,
        total: Number(p.totalAmount).toFixed(2),
        paid: Number(p.paidAmount).toFixed(2),
      }));
      break;
    }

    case "wastage": {
      title = "Food & Material Wastage Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Branch", key: "branch", width: 24 },
        { header: "Item", key: "item", width: 26 },
        { header: "Stage", key: "stage", width: 16 },
        { header: "Qty", key: "qty", width: 12 },
        { header: "Est. Loss (₹)", key: "cost", width: 14 },
        { header: "Reason", key: "reason", width: 32 },
      ];
      const waste = await prisma.wastageRecord.findMany({
        where: { ...branchWhere, recordedAt: { gte: startDate, lte: endDate } },
        include: {
          branch: { select: { name: true } },
          rawMaterial: { select: { name: true } },
          product: { select: { name: true } },
        },
        orderBy: { recordedAt: "desc" },
      });
      rows = waste.map((w) => ({
        date: w.recordedAt.toISOString().slice(0, 10),
        branch: w.branch.name,
        item: w.rawMaterial?.name ?? w.product?.name ?? "Item",
        stage: w.stage,
        qty: `${Number(w.quantity)} ${w.unit}`,
        cost: Number(w.estimatedCost).toFixed(2),
        reason: w.reason,
      }));
      break;
    }

    case "employee": {
      title = "Employee Attendance & Performance Report";
      columns = [
        { header: "Emp Code", key: "code", width: 14 },
        { header: "Employee Name", key: "name", width: 24 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Department", key: "dept", width: 16 },
        { header: "Present Days", key: "present", width: 14 },
        { header: "Overtime Hrs", key: "ot", width: 14 },
        { header: "Avg Rating", key: "rating", width: 12 },
      ];
      const employees = await prisma.employee.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true } },
          attendanceRecords: { where: { attendanceDate: { gte: startDate, lte: endDate } } },
        },
      });
      rows = employees.map((e) => {
        const present = e.attendanceRecords.filter((a) => a.status === "PRESENT" || a.status === "HALF_DAY").length;
        const ot = e.attendanceRecords.reduce((s, a) => s + Number(a.overtimeHours), 0);
        const rated = e.attendanceRecords.filter((a) => a.performanceRating != null);
        const avg = rated.length
          ? (rated.reduce((s, a) => s + (a.performanceRating ?? 0), 0) / rated.length).toFixed(1)
          : "N/A";
        return {
          code: e.employeeCode,
          name: e.fullName,
          branch: e.branch.name,
          dept: e.department,
          present,
          ot: ot.toFixed(1),
          rating: avg,
        };
      });
      break;
    }

    case "profit_loss": {
      title = "Profit & Loss Statement";
      columns = [
        { header: "Head / Category", key: "category", width: 32 },
        { header: "Type", key: "type", width: 16 },
        { header: "Amount (₹)", key: "amount", width: 18 },
      ];
      const [salesAgg, expList, wasteAgg] = await Promise.all([
        prisma.salesOrder.aggregate({
          where: { ...branchWhere, status: "COMPLETED", orderDate: { gte: startDate, lte: endDate } },
          _sum: { taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, totalAmount: true },
        }),
        prisma.expense.findMany({
          where: { ...branchWhere, status: { not: "REVERSED" }, expenseDate: { gte: startDate, lte: endDate } },
        }),
        prisma.wastageRecord.aggregate({
          where: { ...branchWhere, recordedAt: { gte: startDate, lte: endDate } },
          _sum: { estimatedCost: true },
        }),
      ]);
      const revenue = Number(salesAgg._sum.totalAmount ?? 0);
      const expGroups = new Map<string, number>();
      for (const e of expList) {
        expGroups.set(e.category, (expGroups.get(e.category) ?? 0) + Number(e.amount));
      }
      const totalExp = expList.reduce((s, e) => s + Number(e.amount), 0);
      const wasteCost = Number(wasteAgg._sum.estimatedCost ?? 0);
      rows = [
        { category: "Gross Sales Revenue (Incl. GST)", type: "INCOME", amount: revenue.toFixed(2) },
        ...Array.from(expGroups.entries()).map(([cat, amt]) => ({
          category: `Expense: ${cat}`,
          type: "EXPENSE",
          amount: amt.toFixed(2),
        })),
        { category: "Inventory & Production Wastage", type: "EXPENSE", amount: wasteCost.toFixed(2) },
        {
          category: "Net Profit / (Loss)",
          type: "NET",
          amount: (revenue - totalExp - wasteCost).toFixed(2),
        },
      ];
      break;
    }

    case "product_sales": {
      title = "Product Sales Report (Best Selling Products)";
      columns = [
        { header: "Product Name", key: "productName", width: 30 },
        { header: "Category", key: "category", width: 18 },
        { header: "Qty Sold", key: "qty", width: 14 },
        { header: "Unit", key: "unit", width: 10 },
        { header: "Revenue (₹)", key: "revenue", width: 16 },
      ];
      const items = await prisma.salesOrderItem.findMany({
        where: {
          salesOrder: { ...branchWhere, status: "COMPLETED", orderDate: { gte: startDate, lte: endDate } },
          ...(productIdParam ? { productId: productIdParam } : {}),
        },
        include: { product: { select: { category: true, unit: true } } },
      });
      const pMap = new Map<string, { productName: string; category: string; qty: number; unit: string; revenue: number }>();
      for (const i of items) {
        if (categoryParam && i.product.category !== categoryParam) continue;
        const cur = pMap.get(i.productId) ?? {
          productName: i.productName,
          category: i.product.category,
          qty: 0,
          unit: i.product.unit,
          revenue: 0,
        };
        cur.qty += Number(i.quantity);
        cur.revenue += Number(i.lineTotal);
        pMap.set(i.productId, cur);
      }
      rows = Array.from(pMap.values())
        .sort((a, b) => b.revenue - a.revenue)
        .map((r) => ({ ...r, qty: r.qty.toFixed(2), revenue: r.revenue.toFixed(2) }));
      break;
    }

    case "branch_sales_comparison":
    case "branch_profit_comparison": {
      title = type === "branch_sales_comparison" ? "Branch-Wise Sales Comparison" : "Branch-Wise Profit Comparison";
      columns = [
        { header: "Code", key: "code", width: 14 },
        { header: "Branch Name", key: "name", width: 26 },
        { header: "Orders", key: "orders", width: 12 },
        { header: "Sales (₹)", key: "sales", width: 16 },
        { header: "Expenses (₹)", key: "expenses", width: 16 },
        { header: "Net Profit (₹)", key: "profit", width: 16 },
      ];
      const branches = await prisma.branch.findMany({
        where: scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {},
        orderBy: { code: "asc" },
      });
      rows = await Promise.all(
        branches.map(async (b) => {
          const [s, e] = await Promise.all([
            prisma.salesOrder.aggregate({
              where: { branchId: b.id, status: "COMPLETED", orderDate: { gte: startDate, lte: endDate } },
              _sum: { totalAmount: true },
              _count: true,
            }),
            prisma.expense.aggregate({
              where: { branchId: b.id, status: { not: "REVERSED" }, expenseDate: { gte: startDate, lte: endDate } },
              _sum: { amount: true },
            }),
          ]);
          const sales = Number(s._sum.totalAmount ?? 0);
          const expenses = Number(e._sum.amount ?? 0);
          return {
            code: b.code,
            name: b.name,
            orders: s._count,
            sales: sales.toFixed(2),
            expenses: expenses.toFixed(2),
            profit: (sales - expenses).toFixed(2),
          };
        })
      );
      break;
    }

    case "stock_reconciliation": {
      title = "Branch Stock & Sales Reconciliation Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Product", key: "product", width: 24 },
        { header: "Opening", key: "opening", width: 12 },
        { header: "Received", key: "received", width: 12 },
        { header: "Sold", key: "sold", width: 12 },
        { header: "Waste", key: "waste", width: 10 },
        { header: "Expected", key: "expected", width: 12 },
        { header: "Actual", key: "actual", width: 12 },
        { header: "Variance", key: "variance", width: 12 },
      ];
      const recons = await prisma.dailyReconciliation.findMany({
        where: branchWhere,
        include: { branch: { select: { name: true } }, product: { select: { name: true } } },
        orderBy: { reconciliationDate: "desc" },
      });
      rows = recons.map((r) => ({
        date: r.reconciliationDate.toISOString().slice(0, 10),
        branch: r.branch.name,
        product: r.product.name,
        opening: Number(r.openingStock).toFixed(2),
        received: Number(r.goodsReceived).toFixed(2),
        sold: Number(r.salesConsumption).toFixed(2),
        waste: Number(r.wastage).toFixed(2),
        expected: Number(r.expectedClosingStock).toFixed(2),
        actual: Number(r.actualPhysicalStock).toFixed(2),
        variance: Number(r.varianceQty).toFixed(2),
      }));
      break;
    }

    case "supplier_outstanding": {
      title = "Supplier Outstanding Payables Report";
      columns = [
        { header: "Code", key: "code", width: 14 },
        { header: "Supplier Name", key: "name", width: 28 },
        { header: "Contact Person", key: "contact", width: 20 },
        { header: "Phone", key: "phone", width: 18 },
        { header: "Terms (Days)", key: "terms", width: 14 },
        { header: "Outstanding (₹)", key: "balance", width: 18 },
      ];
      const sups = await prisma.supplier.findMany({ orderBy: { outstandingBalance: "desc" } });
      rows = sups.map((s) => ({
        code: s.code,
        name: s.name,
        contact: s.contactPerson,
        phone: s.phone,
        terms: s.paymentTermsDays,
        balance: Number(s.outstandingBalance).toFixed(2),
      }));
      break;
    }

    case "customer_feedback": {
      title = "Customer Feedback & Satisfaction Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Customer", key: "customer", width: 22 },
        { header: "Overall Rating", key: "rating", width: 14 },
        { header: "Comments", key: "comments", width: 40 },
      ];
      const fbs = await prisma.customerFeedback.findMany({
        where: branchWhere,
        include: { branch: { select: { name: true } }, customer: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      });
      rows = fbs.map((f) => ({
        date: f.createdAt.toISOString().slice(0, 10),
        branch: f.branch.name,
        customer: f.customer?.name ?? "Walk-in Guest",
        rating: `${f.rating} / 5`,
        comments: f.comments,
      }));
      break;
    }

    case "production": {
      title = "Central Kitchen Production Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Batch No", key: "batchNo", width: 22 },
        { header: "Product", key: "product", width: 24 },
        { header: "Planned", key: "planned", width: 12 },
        { header: "Produced", key: "produced", width: 12 },
        { header: "Prep Mins", key: "prepMins", width: 12 },
        { header: "QC Status", key: "qc", width: 14 },
        { header: "Batch Cost (₹)", key: "cost", width: 16 },
      ];
      const batches = await prisma.productionBatch.findMany({
        where: { productionDate: { gte: startDate, lte: endDate } },
        include: { product: { select: { name: true, unit: true } } },
        orderBy: { productionDate: "desc" },
      });
      rows = batches.map((b) => ({
        date: b.productionDate.toISOString().slice(0, 10),
        batchNo: b.batchNo,
        product: b.product.name,
        planned: `${Number(b.plannedQty)} ${b.unit}`,
        produced: `${Number(b.actualProducedQty)} ${b.unit}`,
        prepMins: b.prepDurationMinutes ?? "-",
        qc: b.qualityStatus,
        cost: Number(b.totalRawMaterialCost).toFixed(2),
      }));
      break;
    }

    case "food_quality": {
      title = "Food Quality & Safety Inspection Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Check No", key: "checkNo", width: 20 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Type", key: "type", width: 20 },
        { header: "Score", key: "score", width: 10 },
        { header: "Status", key: "status", width: 14 },
        { header: "Findings", key: "findings", width: 34 },
      ];
      const checks = await prisma.qualityCheck.findMany({
        where: { ...branchWhere, checkedAt: { gte: startDate, lte: endDate } },
        include: { branch: { select: { name: true } } },
        orderBy: { checkedAt: "desc" },
      });
      rows = checks.map((c) => ({
        date: c.checkedAt.toISOString().slice(0, 10),
        checkNo: c.checkNumber,
        branch: c.branch.name,
        type: c.checkType,
        score: c.checklistScore,
        status: c.status,
        findings: c.findings,
      }));
      break;
    }

    case "cash_flow": {
      title = "Cash Flow Ledger Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Entry No", key: "entryNo", width: 20 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Type", key: "type", width: 18 },
        { header: "Category", key: "category", width: 18 },
        { header: "Mode", key: "mode", width: 16 },
        { header: "Amount (₹)", key: "amount", width: 14 },
      ];
      const ledger = await prisma.ledgerTransaction.findMany({
        where: { ...branchWhere, transactionDate: { gte: startDate, lte: endDate } },
        include: { branch: { select: { name: true } } },
        orderBy: { transactionDate: "desc" },
      });
      rows = ledger.map((l) => ({
        date: l.transactionDate.toISOString().slice(0, 10),
        entryNo: l.entryNumber,
        branch: l.branch.name,
        type: l.entryType,
        category: l.category,
        mode: l.paymentMode,
        amount: Number(l.amount).toFixed(2),
      }));
      break;
    }

    case "expense_summary":
    default: {
      title = "Expense Summary Report";
      columns = [
        { header: "Date", key: "date", width: 14 },
        { header: "Expense No", key: "expNo", width: 20 },
        { header: "Branch", key: "branch", width: 22 },
        { header: "Category", key: "category", width: 16 },
        { header: "Mode", key: "mode", width: 14 },
        { header: "Amount (₹)", key: "amount", width: 14 },
        { header: "Description", key: "description", width: 32 },
      ];
      const exps = await prisma.expense.findMany({
        where: {
          ...branchWhere,
          status: { not: "REVERSED" },
          ...(categoryParam ? { category: categoryParam } : {}),
          expenseDate: { gte: startDate, lte: endDate },
        },
        include: { branch: { select: { name: true } } },
        orderBy: { expenseDate: "desc" },
      });
      rows = exps.map((e) => ({
        date: e.expenseDate.toISOString().slice(0, 10),
        expNo: e.expenseNumber,
        branch: e.branch.name,
        category: e.category,
        mode: e.paymentMode,
        amount: Number(e.amount).toFixed(2),
        description: e.description,
      }));
      break;
    }
  }

  if (format === "csv") {
    await writeAuditLog(prisma, {
      user: auth.user,
      module: "REPORTS",
      action: "EXPORT",
      entityType: "Report",
      entityId: type,
      summary: `Exported ${title} as CSV`,
    });
    const csv = buildCsvBuffer(columns, rows);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="guruji-idli-${type}.csv"`,
      },
    });
  }

  if (format === "xlsx") {
    await writeAuditLog(prisma, {
      user: auth.user,
      module: "REPORTS",
      action: "EXPORT",
      entityType: "Report",
      entityId: type,
      summary: `Exported ${title} as Excel (.xlsx)`,
    });
    const buf = await buildExcelBuffer(title, subtitle, columns, rows);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="guruji-idli-${type}.xlsx"`,
      },
    });
  }

  if (format === "pdf") {
    await writeAuditLog(prisma, {
      user: auth.user,
      module: "REPORTS",
      action: "EXPORT",
      entityType: "Report",
      entityId: type,
      summary: `Exported ${title} as PDF`,
    });
    const buf = buildPdfBuffer(title, subtitle, columns, rows);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="guruji-idli-${type}.pdf"`,
      },
    });
  }

  const [branches, products] = await Promise.all([
    prisma.branch.findMany({
      where: scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {},
      select: { id: true, name: true, code: true },
      orderBy: { code: "asc" },
    }),
    prisma.product.findMany({ select: { id: true, name: true, category: true }, orderBy: { name: "asc" } }),
  ]);

  return NextResponse.json({ title, subtitle, columns, rows, branches, products });
}
