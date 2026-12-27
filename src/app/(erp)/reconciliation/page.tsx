"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, CheckCircle2 } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, AlertBanner } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

export default function ReconciliationPage() {
  const user = useErpUser();
  const [branchId, setBranchId] = useState(user.branchId || "");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<any>(null);
  const [physicalCounts, setPhysicalCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams({ date });
    if (branchId) params.set("branchId", branchId);
    const res = await fetch(`/api/reconciliation?${params.toString()}`);
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (!branchId && json.targetBranchId) setBranchId(json.targetBranchId);
      const initCounts: Record<string, string> = {};
      for (const row of json.draftPreview ?? []) {
        initCounts[row.productId] = String(row.suggestedActual);
      }
      setPhysicalCounts(initCounts);
    }
  }, [branchId, date]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitReconciliation() {
    if (!data?.draftPreview?.length) return;
    setMsg("");
    setErr("");
    const entries = data.draftPreview.map((row: any) => ({
      productId: row.productId,
      openingStock: row.openingStock,
      goodsReceived: row.goodsReceived,
      salesConsumption: row.salesConsumption,
      wastage: row.wastage,
      actualPhysicalStock: Number(physicalCounts[row.productId] ?? row.suggestedActual),
      notes: notes[row.productId] || "",
    }));

    const res = await fetch("/api/reconciliation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "SUBMIT_RECONCILIATION",
        branchId: branchId || data.targetBranchId,
        reconciliationDate: date,
        entries,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Submission failed");
      return;
    }
    setMsg(`Daily Stock Reconciliation submitted for ${date}.`);
    load();
  }

  async function approveRecord(id: string) {
    const res = await fetch("/api/reconciliation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "APPROVE_RECONCILIATION", id }),
    });
    if (res.ok) {
      setMsg("Reconciliation record approved.");
      load();
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Module 5 — Branch Stock & Sales Reconciliation"
        subtitle="Formula: Opening Stock + Goods Received - Sales Consumption - Wastage = Expected Closing vs Physical Stock"
        actions={
          <div className="flex flex-wrap gap-2">
            <select
              value={branchId}
              disabled={user.scope === "OWN_BRANCH"}
              onChange={(e) => setBranchId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm disabled:bg-slate-100"
            >
              {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm" />
          </div>
        }
      />

      {msg && <AlertBanner title="Saved" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      {/* Live Daily Sheet */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-orange-50/40">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Daily Stock Reconciliation Sheet ({date})</h2>
            <p className="text-xs text-slate-500">Enter actual closing physical stock count to automatically detect shrinkage/variance.</p>
          </div>
          {hasPermission(user, "RECONCILIATION", "canCreate") && (
            <button
              type="button"
              onClick={submitReconciliation}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Submit Daily Reconciliation</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 font-semibold uppercase">
              <tr>
                <th className="px-4 py-3">Product</th>
                <th className="px-3 py-3">Opening</th>
                <th className="px-3 py-3 text-emerald-700">+ Received</th>
                <th className="px-3 py-3 text-sky-700">- Sold</th>
                <th className="px-3 py-3 text-rose-700">- Waste</th>
                <th className="px-3 py-3 font-bold">= Expected</th>
                <th className="px-3 py-3">Actual Physical</th>
                <th className="px-3 py-3">Variance</th>
                <th className="px-3 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.draftPreview ?? []).map((row: any) => {
                const actual = Number(physicalCounts[row.productId] ?? row.suggestedActual);
                const variance = Number((actual - row.expectedClosingStock).toFixed(3));
                return (
                  <tr key={row.productId}>
                    <td className="px-4 py-3 font-semibold">{row.productName} <span className="text-slate-400">({row.unit})</span></td>
                    <td className="px-3 py-3">{row.openingStock}</td>
                    <td className="px-3 py-3 text-emerald-700">+{row.goodsReceived}</td>
                    <td className="px-3 py-3 text-sky-700">-{row.salesConsumption}</td>
                    <td className="px-3 py-3 text-rose-700">-{row.wastage}</td>
                    <td className="px-3 py-3 font-bold">{row.expectedClosingStock}</td>
                    <td className="px-3 py-3">
                      <input
                        type="number"
                        step="0.01"
                        value={physicalCounts[row.productId] ?? ""}
                        onChange={(e) => setPhysicalCounts({ ...physicalCounts, [row.productId]: e.target.value })}
                        className="w-24 px-2 py-1 border rounded font-semibold"
                      />
                    </td>
                    <td className={`px-3 py-3 font-bold ${Math.abs(variance) > 0.5 ? "text-rose-700" : "text-emerald-700"}`}>
                      {variance > 0 ? `+${variance}` : variance} ({formatCurrency(variance * row.costPrice)})
                    </td>
                    <td className="px-3 py-3">
                      <input
                        placeholder="Remarks..."
                        value={notes[row.productId] ?? ""}
                        onChange={(e) => setNotes({ ...notes, [row.productId]: e.target.value })}
                        className="w-36 px-2 py-1 border rounded"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Historical Reconciliation Log */}
      <DataTable
        data={data?.history ?? []}
        searchPlaceholder="Search history by branch or product..."
        searchFilter={(r: any, q) =>
          r.branch.name.toLowerCase().includes(q) || r.product.name.toLowerCase().includes(q)
        }
        columns={[
          { key: "dt", header: "Date", render: (r: any) => formatDate(r.reconciliationDate) },
          { key: "br", header: "Branch", render: (r: any) => r.branch.name },
          { key: "pr", header: "Product", render: (r: any) => r.product.name },
          { key: "exp", header: "Expected", render: (r: any) => `${Number(r.expectedClosingStock)} ${r.product.unit}` },
          { key: "act", header: "Actual", render: (r: any) => `${Number(r.actualPhysicalStock)} ${r.product.unit}` },
          { key: "var", header: "Variance", render: (r: any) => <span className={`font-bold ${Math.abs(Number(r.varianceQty)) > 0.5 ? "text-rose-700" : "text-emerald-700"}`}>{Number(r.varianceQty)} ({formatCurrency(r.varianceValue)})</span> },
          { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          {
            key: "ap",
            header: "Action",
            render: (r: any) =>
              r.status !== "APPROVED" && hasPermission(user, "RECONCILIATION", "canApprove") ? (
                <button type="button" onClick={() => approveRecord(r.id)} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">
                  <CheckCircle2 className="w-3 h-3" /> Approve
                </button>
              ) : (
                <span className="text-xs text-slate-500">{r.approvedBy?.name || "—"}</span>
              ),
          },
        ]}
      />
    </div>
  );
}
