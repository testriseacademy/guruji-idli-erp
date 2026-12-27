"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, FileText, Download } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable } from "@/components/UiPrimitives";
import { hasPermission } from "@/lib/rbac";

const REPORT_TYPES = [
  { key: "daily_sales", label: "1. Daily Sales Report (Track Daily Revenue)" },
  { key: "monthly_sales", label: "2. Monthly Sales Report (Compare Monthly Performance)" },
  { key: "inventory", label: "3. Inventory Report (Check Available Stock)" },
  { key: "purchase", label: "4. Purchase Report (Monitor Purchase)" },
  { key: "wastage", label: "5. Wastage Report (Identify Food Wastage)" },
  { key: "employee", label: "6. Employee Report (Track Attendance & Performance)" },
  { key: "profit_loss", label: "7. Profit & Loss Report (Measure Profitability)" },
  { key: "product_sales", label: "8. Product Sales Report (Best Selling Products)" },
  { key: "branch_sales_comparison", label: "9. Branch-Wise Sales Comparison" },
  { key: "branch_profit_comparison", label: "10. Branch-Wise Profit Comparison" },
  { key: "stock_reconciliation", label: "11. Stock Reconciliation Report" },
  { key: "supplier_outstanding", label: "12. Supplier Outstanding Report" },
  { key: "customer_feedback", label: "13. Customer Feedback Report" },
  { key: "production", label: "14. Production Report" },
  { key: "food_quality", label: "15. Food Quality Report" },
  { key: "cash_flow", label: "16. Cash Flow Report" },
  { key: "expense_summary", label: "17. Expense Summary Report" },
];

export default function ReportsPage() {
  const user = useErpUser();
  const [type, setType] = useState("daily_sales");
  const [branchId, setBranchId] = useState(user.branchId || "");
  const [from, setFrom] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [productId, setProductId] = useState("");
  const [category, setCategory] = useState("");
  const [report, setReport] = useState<any>(null);

  const buildQuery = useCallback(
    (format = "json") => {
      const p = new URLSearchParams({ type, format });
      if (branchId) p.set("branchId", branchId);
      if (from) p.set("from", from);
      if (to) p.set("to", to);
      if (productId) p.set("productId", productId);
      if (category) p.set("category", category);
      return p.toString();
    },
    [branchId, category, from, productId, to, type]
  );

  const load = useCallback(async () => {
    const res = await fetch(`/api/reports?${buildQuery("json")}`);
    if (res.ok) {
      setReport(await res.json());
    }
  }, [buildQuery]);

  useEffect(() => {
    load();
  }, [load]);

  const canExport = hasPermission(user, "REPORTS", "canExport");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Module 11 — Reporting & Business Analytics"
        subtitle="All 17 Operational & Financial Reports with Date, Branch, Product, Category Filters & Excel/CSV/PDF Export"
        actions={
          canExport && (
            <div className="flex flex-wrap gap-2">
              <a
                href={`/api/reports?${buildQuery("xlsx")}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </a>
              <a
                href={`/api/reports?${buildQuery("csv")}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </a>
              <a
                href={`/api/reports?${buildQuery("pdf")}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export PDF</span>
              </a>
            </div>
          )
        }
      />

      {/* Filters Toolbar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
        <div className="lg:col-span-2">
          <label className="block font-semibold text-slate-600 mb-1">Report Type (17 Reports)</label>
          <select value={type} onChange={(e) => setType(e.target.value)} className="w-full px-3 py-2 border rounded-lg bg-white">
            {REPORT_TYPES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">Branch</label>
          <select
            value={branchId}
            disabled={user.scope !== "ALL"}
            onChange={(e) => setBranchId(e.target.value)}
            className="w-full px-3 py-2 border rounded-lg bg-white disabled:bg-slate-100"
          >
            {user.scope === "ALL" && <option value="">All Branches</option>}
            {(report?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">From Date</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full px-3 py-2 border rounded-lg" />
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">To Date</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full px-3 py-2 border rounded-lg" />
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">Product / Category</label>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} className="w-full px-3 py-2 border rounded-lg bg-white">
            <option value="">All Products</option>
            {(report?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>

      {report && (
        <DataTable
          data={report.rows ?? []}
          pageSize={15}
          columns={(report.columns ?? []).map((col: any) => ({
            key: col.key,
            header: col.header,
            render: (row: any) => String(row[col.key] ?? "—"),
          }))}
          emptyMessage="No matching records found for selected report filters."
        />
      )}
    </div>
  );
}
