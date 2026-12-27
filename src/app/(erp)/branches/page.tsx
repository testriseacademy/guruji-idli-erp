"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Building2 } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, StatCard, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

export default function BranchesPage() {
  const user = useErpUser();
  const [branches, setBranches] = useState<any[]>([]);
  const [period, setPeriod] = useState<"daily" | "weekly" | "monthly" | "date">("monthly");
  const [specificDate, setSpecificDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [showModal, setShowModal] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [form, setForm] = useState({
    name: "",
    type: "OUTLET",
    city: "Pune",
    address: "",
    phone: "",
    managerName: "",
  });

  const load = useCallback(async () => {
    const params = new URLSearchParams({ period });
    if (period === "date" && specificDate) params.set("date", specificDate);
    const res = await fetch(`/api/branches?${params.toString()}`);
    if (res.ok) {
      const json = await res.json();
      setBranches(json.branches ?? []);
    }
  }, [period, specificDate]);

  useEffect(() => {
    load();
  }, [load]);

  async function createBranch(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/branches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Could not add branch");
      return;
    }
    setMsg(`Added new branch "${json.branch.name}" (${json.branch.code})!`);
    setForm({ name: "", type: "OUTLET", city: "Pune", address: "", phone: "", managerName: "" });
    setShowModal(false);
    load();
  }

  const outlets = branches.filter((b) => b.type === "OUTLET");
  const periodLabel =
    period === "daily"
      ? "Today"
      : period === "weekly"
      ? "Last 7 Days"
      : period === "monthly"
      ? "This Month"
      : `Date: ${formatDate(specificDate)}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Our Branches & Outlets"
        subtitle="Compare Daily, Weekly, Monthly or Specific-Date sales/profit & add new branches anytime"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5 text-xs font-semibold">
              {(["daily", "weekly", "monthly", "date"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 rounded-lg capitalize transition ${
                    period === p ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {p === "date" ? "Pick Date" : p}
                </button>
              ))}
            </div>
            {period === "date" && (
              <input
                type="date"
                value={specificDate}
                onChange={(e) => setSpecificDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-orange-300 bg-white text-xs sm:text-sm"
              />
            )}
            {user.scope === "ALL" && hasPermission(user, "BRANCHES", "canCreate") && (
              <button
                type="button"
                onClick={() => setShowModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                <span>Add New Branch</span>
              </button>
            )}
          </div>
        }
      />

      {msg && <AlertBanner title="Done" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {branches.map((b) => (
          <StatCard
            key={b.id}
            label={b.type === "CENTRAL_KITCHEN" ? "Central Kitchen" : `Shop Sales (${periodLabel})`}
            value={b.type === "CENTRAL_KITCHEN" ? formatCurrency(b.stockValue) : formatCurrency(b.monthlySales)}
            subtext={`${b.name} • ${b.monthlyOrders} bills`}
            tone={b.type === "CENTRAL_KITCHEN" ? "blue" : "orange"}
          />
        ))}
      </div>

      {outlets.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-orange-600" />
            <span>Shop-Wise Sales vs Profit ({periodLabel})</span>
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={outlets}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => formatCurrency(Number(v ?? 0))} />
                <Legend />
                <Bar dataKey="monthlySales" name="Sales (₹)" fill="#ea580c" radius={[4, 4, 0, 0]} />
                <Bar dataKey="estimatedProfit" name="Est. Profit (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <DataTable
        data={branches}
        searchPlaceholder="Search branch name or city..."
        searchFilter={(r: any, q) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q) || r.city.toLowerCase().includes(q)}
        columns={[
          { key: "nm", header: "Branch Name", render: (r: any) => <div><div className="font-bold text-slate-900">{r.name}</div><div className="text-xs text-slate-500">{r.code} • {r.address}, {r.city}</div></div> },
          { key: "tp", header: "Type", render: (r: any) => <StatusBadge status={r.type} /> },
          { key: "mgr", header: "Manager", render: (r: any) => <div><div>{r.managerName || "—"}</div><div className="text-xs text-slate-500">{r.phone}</div></div> },
          { key: "stk", header: "Stock Value", render: (r: any) => formatCurrency(r.stockValue) },
          { key: "sls", header: `Sales (${periodLabel})`, render: (r: any) => <span className="font-bold text-slate-900">{formatCurrency(r.monthlySales)}</span> },
          {
            key: "prf",
            header: "Net Profit",
            render: (r: any) =>
              r.type === "CENTRAL_KITCHEN" ? (
                <span className="text-xs font-medium text-slate-500">
                  Kitchen Op. Cost: {formatCurrency(r.monthlyExpenses)}
                </span>
              ) : (
                <span className={`font-bold ${r.estimatedProfit >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                  {formatCurrency(r.estimatedProfit)}
                </span>
              ),
          },
        ]}
      />

      <Modal open={showModal} onClose={() => setShowModal(false)} title="Add New Branch in 10 Seconds">
        <form className="space-y-3" onSubmit={createBranch}>
          <FormField label="Branch / Shop Name" required>
            <input required placeholder="e.g. Karve Nagar Kothrud" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2.5 border rounded-lg text-sm" />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch Type">
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="w-full px-3 py-2.5 border rounded-lg text-sm">
                <option value="OUTLET">Shop / Outlet</option>
                <option value="CENTRAL_KITCHEN">Central Kitchen</option>
              </select>
            </FormField>
            <FormField label="City" required>
              <input required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="w-full px-3 py-2.5 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Manager Name" hint="Optional">
              <input placeholder="Manager name" value={form.managerName} onChange={(e) => setForm({ ...form, managerName: e.target.value })} className="w-full px-3 py-2.5 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Contact Phone" hint="Optional">
              <input placeholder="Phone number" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3 py-2.5 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Shop Address" hint="Optional">
            <input placeholder="Shop address / landmark" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2.5 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-semibold text-sm">
            Save & Create Branch
          </button>
        </form>
      </Modal>
    </div>
  );
}
