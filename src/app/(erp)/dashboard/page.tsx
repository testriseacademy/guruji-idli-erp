"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  IndianRupee,
  TrendingUp,
  Receipt,
  PieChart,
  PlusCircle,
  Building2,
  FileSpreadsheet,
  RefreshCw,
  AlertTriangle,
  Truck,
  ChevronDown,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, StatCard, AlertBanner } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

interface DashboardData {
  kpis: {
    todaysSales: number;
    todaysOrderCount: number;
    monthlyRevenue: number;
    totalPurchase: number;
    currentInventoryValue: number;
    lowStockCount: number;
    totalWastage: number;
    pendingBranchOrders: number;
    pendingSupplierPayments: number;
    totalExpenses: number;
    netProfit: number;
  };
  branchWiseSales: {
    branchId: string;
    code: string;
    name: string;
    type: string;
    sales: number;
    orders: number;
    expenses: number;
  }[];
  dailyTrend: { date: string; sales: number; expenses: number }[];
  lowStockAlerts: {
    id: string;
    type: string;
    name: string;
    sku: string;
    currentStock: number;
    minStockLevel: number;
    unit: string;
  }[];
  expiringSoon: {
    batchNo: string;
    itemName: string;
    branchName: string;
    quantity: number;
    unit: string;
    expiryDate: string;
  }[];
  branches: { id: string; code: string; name: string; type: string }[];
}

function toYmd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function DashboardPage() {
  const user = useErpUser();
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [branchId, setBranchId] = useState(user.branchId || "");
  const [period, setPeriod] = useState<"daily" | "weekly" | "monthly" | "range">("weekly");
  const [fromDate, setFromDate] = useState(() => {
    const now = new Date();
    return toYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
  });
  const [toDate, setToDate] = useState(() => toYmd(new Date()));
  const [loading, setLoading] = useState(true);
  const [prMessage, setPrMessage] = useState("");
  const [showDetailed, setShowDetailed] = useState(true);

  useEffect(() => {
    if (user.roleCode === "EMPLOYEE") {
      router.replace("/hr");
    }
  }, [router, user.roleCode]);

  const load = useCallback(async () => {
    if (user.roleCode === "EMPLOYEE") return;
    setLoading(true);
    const params = new URLSearchParams({ period });
    if (branchId) params.set("branchId", branchId);
    if (period === "range" && fromDate && toDate) {
      params.set("from", fromDate);
      params.set("to", toDate);
    }
    const res = await fetch(`/api/dashboard?${params.toString()}`);
    if (res.ok) {
      setData(await res.json());
    }
    setLoading(false);
  }, [branchId, period, fromDate, toDate, user.roleCode]);

  useEffect(() => {
    load();
  }, [load]);

  function selectQuickPeriod(p: "daily" | "weekly" | "monthly" | "range") {
    const now = new Date();
    const todayStr = toYmd(now);
    if (p === "daily") {
      setFromDate(todayStr);
      setToDate(todayStr);
    } else if (p === "weekly") {
      setFromDate(toYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)));
      setToDate(todayStr);
    } else if (p === "monthly") {
      setFromDate(toYmd(new Date(now.getFullYear(), now.getMonth(), 1)));
      setToDate(todayStr);
    }
    setPeriod(p);
  }

  async function handleAutoPr() {
    setPrMessage("");
    const res = await fetch("/api/purchase", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "GENERATE_LOW_STOCK_PR" }),
    });
    const d = await res.json();
    if (res.ok) {
      setPrMessage(
        d.purchaseRequest
          ? `Order request ${d.purchaseRequest.requestNumber} created for low stock items.`
          : d.message || "All stock levels are healthy."
      );
      load();
    }
  }

  const outletCards = (data?.branchWiseSales ?? []).filter((b) => b.type === "OUTLET");
  const periodLabel =
    period === "daily"
      ? "Today"
      : period === "weekly"
      ? "Last 7 Days"
      : period === "monthly"
      ? "This Month"
      : `${formatDate(fromDate)} to ${formatDate(toDate)}`;

  if (user.roleCode === "EMPLOYEE") {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500">
        Opening My Presenty Portal...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Namaskar, ${user.name.replace(" (Owner)", "")}`}
        subtitle="Simple view of Sales, Branch Performance, Stock & Profit"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={branchId}
              disabled={user.scope !== "ALL"}
              onChange={(e) => setBranchId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm disabled:bg-slate-100"
            >
              {user.scope === "ALL" && <option value="">All Branches</option>}
              {(data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-semibold">
              {(["daily", "weekly", "monthly", "range"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => selectQuickPeriod(p)}
                  className={`px-2.5 py-1 rounded-md capitalize transition ${
                    period === p ? "bg-orange-600 text-white" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {p === "range" ? "From - To" : p}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bg-white border border-orange-300 rounded-lg px-2 py-1 text-xs">
              <span className="font-semibold text-slate-600">From</span>
              <input
                type="date"
                aria-label="From Date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPeriod("range");
                }}
                className="px-1.5 py-0.5 border border-slate-200 rounded text-xs"
              />
              <span className="font-semibold text-slate-600">To</span>
              <input
                type="date"
                aria-label="To Date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPeriod("range");
                }}
                className="px-1.5 py-0.5 border border-slate-200 rounded text-xs"
              />
            </div>

            <button
              type="button"
              onClick={load}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {prMessage && <AlertBanner title="Update" message={prMessage} tone="info" />}

      {!data ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500">
          Loading Guruji Idli sales & profit...
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label="Today's Sales"
              value={formatCurrency(data.kpis.todaysSales)}
              subtext={`${data.kpis.todaysOrderCount} bills today`}
              tone="orange"
              icon={<IndianRupee className="w-5 h-5 text-orange-600" />}
            />
            <StatCard
              label={`Sales (${periodLabel})`}
              value={formatCurrency(data.kpis.monthlyRevenue)}
              subtext="Counter + Online + Adhik"
              tone="blue"
              icon={<TrendingUp className="w-5 h-5 text-sky-600" />}
            />
            <StatCard
              label={`Spend (${periodLabel})`}
              value={formatCurrency(data.kpis.totalPurchase + data.kpis.totalExpenses)}
              subtext={`Expenses: ${formatCurrency(data.kpis.totalExpenses)} • RM: ${formatCurrency(data.kpis.totalPurchase)}`}
              icon={<Receipt className="w-5 h-5 text-slate-500" />}
            />
            <StatCard
              label={`Net Profit (${periodLabel})`}
              value={formatCurrency(data.kpis.netProfit)}
              subtext={`Inventory Value: ${formatCurrency(data.kpis.currentInventoryValue)}`}
              tone={data.kpis.netProfit >= 0 ? "green" : "red"}
              icon={<PieChart className="w-5 h-5 text-emerald-600" />}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {hasPermission(user, "POS_SALES", "canCreate") && (
              <Link
                href="/pos"
                className="flex items-center justify-center gap-2 p-3.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold shadow-sm transition"
              >
                <PlusCircle className="w-4 h-4" />
                <span>New Bill / Adhik Sync</span>
              </Link>
            )}
            {hasPermission(user, "BRANCHES", "canView") && (
              <Link
                href="/branches"
                className="flex items-center justify-center gap-2 p-3.5 rounded-xl bg-white border border-slate-200 hover:border-orange-400 text-slate-800 text-sm font-semibold shadow-sm transition"
              >
                <Building2 className="w-4 h-4 text-orange-600" />
                <span>Branches (+ Add New)</span>
              </Link>
            )}
            {hasPermission(user, "BRANCH_KITCHEN", "canView") && (
              <Link
                href="/branch-kitchen"
                className="flex items-center justify-center gap-2 p-3.5 rounded-xl bg-white border border-slate-200 hover:border-orange-400 text-slate-800 text-sm font-semibold shadow-sm transition"
              >
                <Truck className="w-4 h-4 text-orange-600" />
                <span>Branch Orders ({data.kpis.pendingBranchOrders})</span>
              </Link>
            )}
            {hasPermission(user, "REPORTS", "canView") && (
              <Link
                href="/reports"
                className="flex items-center justify-center gap-2 p-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold shadow-sm transition"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Download Reports</span>
              </Link>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Branch-Wise Sales ({periodLabel})</h2>
                <p className="text-xs text-slate-500">Performance of each Guruji Idli shop</p>
              </div>
              <Link href="/branches" className="text-xs font-semibold text-orange-600 hover:underline">
                Manage Branches →
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {outletCards.map((b) => (
                <div key={b.branchId} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                  <div className="text-xs font-semibold text-slate-500">{b.code}</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">{b.name}</div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <span className="text-xl font-bold text-orange-700">{formatCurrency(b.sales)}</span>
                    <span className="text-xs text-slate-500">{b.orders} bills</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-500">Low Stock Items</div>
                <div className="text-lg font-bold text-rose-700 mt-0.5">
                  {data.kpis.lowStockCount} items need order
                </div>
              </div>
              {hasPermission(user, "PURCHASE", "canCreate") && data.kpis.lowStockCount > 0 && (
                <button
                  type="button"
                  onClick={handleAutoPr}
                  className="px-3 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
                >
                  Order Now
                </button>
              )}
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">Pending Vendor Payments</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">
                {formatCurrency(data.kpis.pendingSupplierPayments)}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">Food & Material Wastage</div>
              <div className="text-lg font-bold text-rose-700 mt-0.5">
                {formatCurrency(data.kpis.totalWastage)}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowDetailed((v) => !v)}
              className="w-full px-5 py-3.5 flex items-center justify-between text-sm font-bold text-slate-800 bg-slate-50 hover:bg-slate-100 transition"
            >
              <span>Sales & Expense Charts ({periodLabel}), Low Stock & Expiry</span>
              <ChevronDown className={`w-4 h-4 transition ${showDetailed ? "rotate-180" : ""}`} />
            </button>

            {showDetailed && (
              <div className="p-5 space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div>
                    <h3 className="text-xs font-bold uppercase text-slate-500 mb-3">
                      Sales vs Expenses ({periodLabel})
                    </h3>
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={data.dailyTrend}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip formatter={(v) => formatCurrency(Number(v ?? 0))} />
                          <Legend />
                          <Area type="monotone" dataKey="sales" name="Sales (₹)" stroke="#ea580c" fill="#fed7aa" strokeWidth={2} />
                          <Area type="monotone" dataKey="expenses" name="Expenses (₹)" stroke="#0284c7" fill="#bae6fd" strokeWidth={2} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-bold uppercase text-slate-500 mb-3">
                      Shop Comparison ({periodLabel})
                    </h3>
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={outletCards}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip formatter={(v) => formatCurrency(Number(v ?? 0))} />
                          <Legend />
                          <Bar dataKey="sales" name="Sales (₹)" fill="#ea580c" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="expenses" name="Expenses (₹)" fill="#64748b" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="border rounded-xl p-4">
                    <div className="text-xs font-bold text-slate-800 mb-2 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      <span>Items Running Low</span>
                    </div>
                    {data.lowStockAlerts.length === 0 ? (
                      <p className="text-xs text-emerald-700">All items well stocked.</p>
                    ) : (
                      <div className="space-y-1.5 text-xs">
                        {data.lowStockAlerts.map((item) => (
                          <div key={item.id} className="flex justify-between p-2 rounded bg-rose-50/50">
                            <span className="font-medium">{item.name}</span>
                            <span className="font-bold text-rose-700">
                              {item.currentStock} / {item.minStockLevel} {item.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border rounded-xl p-4">
                    <div className="text-xs font-bold text-slate-800 mb-2">Expiring Within 4 Days</div>
                    {data.expiringSoon.length === 0 ? (
                      <p className="text-xs text-slate-500">No items expiring soon.</p>
                    ) : (
                      <div className="space-y-1.5 text-xs">
                        {data.expiringSoon.map((b, idx) => (
                          <div key={idx} className="flex justify-between p-2 rounded bg-amber-50/60">
                            <span>{b.itemName} ({b.branchName})</span>
                            <span className="font-semibold text-rose-700">
                              {b.quantity} {b.unit} • {formatDate(b.expiryDate)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
