"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, RotateCcw, Wallet } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from "recharts";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, StatCard, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "expenses" | "ledger" | "gst" | "payables";

export default function FinancePage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("expenses");
  const [branchId, setBranchId] = useState(user.branchId || "");
  const [period, setPeriod] = useState<"daily" | "weekly" | "monthly" | "date">("monthly");
  const [specificDate, setSpecificDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showExpModal, setShowExpModal] = useState(false);
  const [showTaxModal, setShowTaxModal] = useState(false);

  const [expForm, setExpForm] = useState({
    branchId: user.branchId || "",
    category: "ELECTRICITY",
    description: "",
    vendorName: "",
    amount: "",
    gstAmount: "0",
    paymentMode: "UPI",
    referenceNo: "",
  });

  const [taxForm, setTaxForm] = useState({
    name: "",
    cgstRate: "2.5",
    sgstRate: "2.5",
    igstRate: "0",
    isInterState: false,
    caVerified: false,
    notes: "",
  });

  const load = useCallback(async () => {
    const params = new URLSearchParams({ period });
    if (branchId) params.set("branchId", branchId);
    if (period === "date" && specificDate) params.set("date", specificDate);
    const res = await fetch(`/api/finance?${params.toString()}`);
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.branches?.length && !expForm.branchId) {
        setExpForm((f) => ({ ...f, branchId: json.branches[0].id }));
      }
    }
  }, [branchId, expForm.branchId, period, specificDate]);

  useEffect(() => {
    load();
  }, [load]);

  async function postAction(payload: Record<string, unknown>, close?: () => void) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/finance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Finance error");
      return;
    }
    setMsg("Financial transaction recorded.");
    close?.();
    load();
  }

  const periodLabel =
    period === "daily"
      ? "Today"
      : period === "weekly"
      ? "Last 7 Days"
      : period === "monthly"
      ? "This Month"
      : `Date: ${formatDate(specificDate)}`;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hisab, Cash & Profit (Finance & GST)"
        subtitle="Sales Income, Salary/Electricity/Water/Rent Expenses, Cash Flow & Specific-Date P&L Chart"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={branchId}
              disabled={user.scope !== "ALL"}
              onChange={(e) => setBranchId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm disabled:bg-slate-100"
            >
              {user.scope === "ALL" && <option value="">All Branches</option>}
              {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-semibold">
              {(["daily", "weekly", "monthly", "date"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-2.5 py-1 rounded-md capitalize transition ${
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
                className="px-2.5 py-1.5 rounded-lg border border-orange-300 bg-white text-xs sm:text-sm"
              />
            )}
            {hasPermission(user, "FINANCE", "canCreate") && (
              <button type="button" onClick={() => setShowExpModal(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700">
                <Plus className="w-3.5 h-3.5" /><span>Record Expense / Salary</span>
              </button>
            )}
          </div>
        }
      />

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <StatCard label={`Sales (${periodLabel})`} value={formatCurrency(data.summary.totalSalesRevenue)} tone="green" />
            <StatCard label={`Expenses (${periodLabel})`} value={formatCurrency(data.summary.totalExpenses)} tone="red" />
            <StatCard label={`Net Profit (${periodLabel})`} value={formatCurrency(data.summary.netProfit)} tone={data.summary.netProfit >= 0 ? "green" : "red"} />
            <StatCard label="Net Cash Flow" value={formatCurrency(data.summary.netCashFlow)} subtext={`In ${formatCurrency(data.summary.cashInflow)} | Out ${formatCurrency(data.summary.cashOutflow)}`} tone="blue" />
            <StatCard label="Outstanding Payables" value={formatCurrency(data.summary.outstandingPayables)} tone="orange" />
          </div>

          {/* Finance Income vs Expense Chart for Selected Date / Period */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 mb-3">
              Income vs Expense Chart ({periodLabel})
            </h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.chartSeries ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => formatCurrency(Number(v ?? 0))} />
                  <Legend />
                  <Bar dataKey="income" name="Income (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expense" name="Expenses (₹)" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 mb-3 flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-orange-600" /> Today&apos;s Cash & Digital Summary
              </h3>
              <div className="grid grid-cols-5 gap-2 text-center text-xs">
                {Object.entries(data.dailyCashSummary).map(([mode, amt]) => (
                  <div key={mode} className="p-2 rounded-lg bg-slate-50 border">
                    <div className="text-[10px] font-semibold text-slate-500">{mode.replace(/_/g, " ")}</div>
                    <div className="font-bold text-slate-900 mt-1">{formatCurrency(amt as number)}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 mb-3">
                GST Tax Summary (Sales Output vs Purchase Input)
              </h3>
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div className="p-2 rounded-lg bg-orange-50 border border-orange-200">
                  <div className="text-[10px] text-orange-700 font-semibold">Output CGST</div>
                  <div className="font-bold mt-1">{formatCurrency(data.summary.outputCgst)}</div>
                </div>
                <div className="p-2 rounded-lg bg-orange-50 border border-orange-200">
                  <div className="text-[10px] text-orange-700 font-semibold">Output SGST</div>
                  <div className="font-bold mt-1">{formatCurrency(data.summary.outputSgst)}</div>
                </div>
                <div className="p-2 rounded-lg bg-orange-50 border border-orange-200">
                  <div className="text-[10px] text-orange-700 font-semibold">Output IGST</div>
                  <div className="font-bold mt-1">{formatCurrency(data.summary.outputIgst)}</div>
                </div>
                <div className="p-2 rounded-lg bg-sky-50 border border-sky-200">
                  <div className="text-[10px] text-sky-700 font-semibold">Input GST (PO)</div>
                  <div className="font-bold mt-1">{formatCurrency(data.summary.inputGst)}</div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "expenses", label: "Expenses (Salary / Rent / Electricity / Water)" },
          { key: "ledger", label: "Cash Flow & Financial Ledger" },
          { key: "payables", label: "Outstanding Payables" },
          { key: "gst", label: "Configurable GST Slabs" },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key as Tab)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
              tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {data && tab === "expenses" && (
        <DataTable
          data={data.expenses}
          searchPlaceholder="Search expenses, vendor, category..."
          searchFilter={(r: any, q) =>
            r.description.toLowerCase().includes(q) ||
            r.category.toLowerCase().includes(q) ||
            r.expenseNumber.toLowerCase().includes(q)
          }
          columns={[
            { key: "no", header: "Expense No", render: (r: any) => <div><div className="font-mono font-bold">{r.expenseNumber}</div><div className="text-[11px] text-slate-500">{formatDate(r.expenseDate)}</div></div> },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "cat", header: "Category", render: (r: any) => <StatusBadge status={r.category} /> },
            { key: "desc", header: "Description", render: (r: any) => r.description },
            { key: "mode", header: "Mode", render: (r: any) => r.paymentMode },
            { key: "amt", header: "Amount", render: (r: any) => <span className="font-bold">{formatCurrency(r.amount)}</span> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
            {
              key: "rev",
              header: "Reversal",
              render: (r: any) =>
                r.status !== "REVERSED" && hasPermission(user, "FINANCE", "canApprove") ? (
                  <button type="button" onClick={() => postAction({ action: "REVERSE_EXPENSE", expenseId: r.id })} className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50" title="Reverse Expense"><RotateCcw className="w-3.5 h-3.5" /></button>
                ) : null,
            },
          ]}
        />
      )}

      {data && tab === "ledger" && (
        <DataTable
          data={data.ledgerEntries}
          searchPlaceholder="Search ledger description, entry no..."
          searchFilter={(r: any, q) => r.description.toLowerCase().includes(q) || r.entryNumber.toLowerCase().includes(q)}
          columns={[
            { key: "no", header: "Entry No", render: (r: any) => <div><div className="font-mono font-bold">{r.entryNumber}</div><div className="text-[11px] text-slate-500">{formatDate(r.transactionDate)}</div></div> },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "tp", header: "Type", render: (r: any) => <StatusBadge status={r.entryType} /> },
            { key: "cat", header: "Category", render: (r: any) => r.category },
            { key: "desc", header: "Particulars", render: (r: any) => r.description },
            { key: "amt", header: "Amount", render: (r: any) => <span className={`font-bold ${r.entryType === "INCOME" ? "text-emerald-700" : "text-slate-900"}`}>{formatCurrency(r.amount)}</span> },
          ]}
        />
      )}

      {data && tab === "payables" && (
        <DataTable
          data={data.outstandingSuppliers}
          columns={[
            { key: "code", header: "Supplier Code", render: (r: any) => <span className="font-mono font-bold">{r.code}</span> },
            { key: "name", header: "Supplier Name", render: (r: any) => r.name },
            { key: "ph", header: "Contact", render: (r: any) => `${r.contactPerson} • ${r.phone}` },
            { key: "bal", header: "Outstanding Balance", render: (r: any) => <span className="font-bold text-rose-700">{formatCurrency(r.outstandingBalance)}</span> },
          ]}
        />
      )}

      {data && tab === "gst" && (
        <div className="space-y-3">
          {hasPermission(user, "FINANCE", "canEdit") && (
            <button type="button" onClick={() => setShowTaxModal(true)} className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
              + Add Configurable GST Slab
            </button>
          )}
          <DataTable
            data={data.taxConfigs}
            columns={[
              { key: "n", header: "Tax Slab Name", render: (r: any) => <span className="font-semibold">{r.name}</span> },
              { key: "c", header: "CGST %", render: (r: any) => `${Number(r.cgstRate)}%` },
              { key: "s", header: "SGST %", render: (r: any) => `${Number(r.sgstRate)}%` },
              { key: "i", header: "IGST %", render: (r: any) => `${Number(r.igstRate)}%` },
              { key: "ca", header: "CA Verification", render: (r: any) => <StatusBadge status={r.caVerified ? "APPROVED" : "PENDING"} /> },
              { key: "nt", header: "Notes", render: (r: any) => r.notes || "—" },
            ]}
          />
        </div>
      )}

      {/* Labeled Record Expense Modal (including SALARY!) */}
      <Modal open={showExpModal} onClose={() => setShowExpModal(false)} title="Record Business Expense / Employee Salary">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({ action: "RECORD_EXPENSE", ...expForm }, () => setShowExpModal(false));
        }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch / Kitchen" required>
              <select required disabled={user.scope === "OWN_BRANCH"} value={expForm.branchId} onChange={(e) => setExpForm({ ...expForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm disabled:bg-slate-100">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Expense Category" required>
              <select value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="SALARY">EMPLOYEE SALARY</option>
                <option value="ELECTRICITY">ELECTRICITY BILL</option>
                <option value="WATER">WATER BILL</option>
                <option value="RENT">SHOP / KITCHEN RENT</option>
                <option value="PURCHASE">RAW MATERIAL PURCHASE</option>
                <option value="MAINTENANCE">EQUIPMENT / MAINTENANCE</option>
                <option value="TRANSPORT">DELIVERY / TRANSPORT</option>
                <option value="MARKETING">MARKETING</option>
                <option value="MISCELLANEOUS">OTHER / MISCELLANEOUS</option>
              </select>
            </FormField>
            <FormField label="Amount (₹)" required>
              <input required type="number" step="0.01" placeholder="e.g. 15000" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Payment Mode" required>
              <select value={expForm.paymentMode} onChange={(e) => setExpForm({ ...expForm, paymentMode: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["UPI", "BANK_TRANSFER", "CASH", "CARD", "CHEQUE"].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Expense Description / Staff Name" required>
            <input required placeholder="e.g. Dec Salary for Counter Staff or Electricity Bill" value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <FormField label="Reference / UPI Transaction ID" hint="Optional">
            <input placeholder="e.g. UPI Ref / Bill No" value={expForm.referenceNo} onChange={(e) => setExpForm({ ...expForm, referenceNo: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save Expense</button>
        </form>
      </Modal>

      <Modal open={showTaxModal} onClose={() => setShowTaxModal(false)} title="Configure GST Tax Rate">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({ action: "SAVE_TAX_CONFIG", ...taxForm }, () => setShowTaxModal(false));
        }}>
          <FormField label="Tax Rule Name" required>
            <input required placeholder="e.g. Packaged Batter 5%" value={taxForm.name} onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="CGST (%)"><input type="number" step="0.1" value={taxForm.cgstRate} onChange={(e) => setTaxForm({ ...taxForm, cgstRate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" /></FormField>
            <FormField label="SGST (%)"><input type="number" step="0.1" value={taxForm.sgstRate} onChange={(e) => setTaxForm({ ...taxForm, sgstRate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" /></FormField>
            <FormField label="IGST (%)"><input type="number" step="0.1" value={taxForm.igstRate} onChange={(e) => setTaxForm({ ...taxForm, igstRate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" /></FormField>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={taxForm.caVerified} onChange={(e) => setTaxForm({ ...taxForm, caVerified: e.target.checked })} />
            Confirmed & verified by Chartered Accountant (CA)
          </label>
          <FormField label="Notes" hint="Optional">
            <input placeholder="Notes" value={taxForm.notes} onChange={(e) => setTaxForm({ ...taxForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Save Tax Configuration</button>
        </form>
      </Modal>
    </div>
  );
}
