"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Minus, Pencil, Trash2, ArrowLeftRight, ClipboardList } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, StatCard, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "capacity" | "batches" | "movements" | "wastage" | "transfers" | "verifications";

export default function InventoryPage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("capacity");
  const [branchId, setBranchId] = useState(user.branchId || "");
  const [itemType, setItemType] = useState("");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showAddStockModal, setShowAddStockModal] = useState(false);
  const [addMode, setAddMode] = useState<"existing" | "new">("existing");
  const [showDeductModal, setShowDeductModal] = useState(false);
  const [showEditMatModal, setShowEditMatModal] = useState(false);
  const [showWasteModal, setShowWasteModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);

  const [addExistingForm, setAddExistingForm] = useState({
    branchId: user.branchId || "",
    itemType: "RAW_MATERIAL",
    rawMaterialId: "",
    productId: "",
    quantity: "",
    unitCost: "",
    notes: "Manual stock addition",
  });
  const [deductForm, setDeductForm] = useState({
    branchId: user.branchId || "",
    itemType: "RAW_MATERIAL",
    rawMaterialId: "",
    productId: "",
    quantity: "",
    notes: "Manual stock mismatch correction",
  });
  const [editMatForm, setEditMatForm] = useState({
    id: "",
    name: "",
    category: "GRAINS",
    unit: "kg",
    minStockLevel: "30",
    reorderQty: "100",
    standardCost: "50",
    batterQtyPerKg: "",
  });
  const [newMatForm, setNewMatForm] = useState({
    name: "",
    category: "GRAINS",
    unit: "kg",
    minStockLevel: "30",
    reorderQty: "100",
    standardCost: "50",
    openingStock: "50",
    batterQtyPerKg: "",
    branchId: user.branchId || "",
  });

  const [wasteForm, setWasteForm] = useState({ branchId: user.branchId || "", itemType: "FINISHED_PRODUCT", rawMaterialId: "", productId: "", quantity: "", stage: "COUNTER", reason: "" });
  const [trfForm, setTrfForm] = useState({ fromBranchId: user.branchId || "", toBranchId: "", itemType: "FINISHED_PRODUCT", rawMaterialId: "", productId: "", quantity: "", notes: "" });
  const [audForm, setAudForm] = useState({ branchId: user.branchId || "", itemType: "FINISHED_PRODUCT", rawMaterialId: "", productId: "", physicalQty: "", reason: "Evening physical audit" });

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (branchId) params.set("branchId", branchId);
    if (itemType) params.set("itemType", itemType);
    const res = await fetch(`/api/inventory?${params.toString()}`);
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.branches?.length && !wasteForm.branchId) {
        const ck = json.branches.find((b: any) => b.type === "CENTRAL_KITCHEN") || json.branches[0];
        const def = user.branchId || ck.id;
        setWasteForm((f) => ({ ...f, branchId: def }));
        setTrfForm((f) => ({ ...f, fromBranchId: def }));
        setAudForm((f) => ({ ...f, branchId: def }));
        setAddExistingForm((f) => ({ ...f, branchId: def }));
        setDeductForm((f) => ({ ...f, branchId: def }));
        setNewMatForm((f) => ({ ...f, branchId: def }));
      }
    }
  }, [branchId, itemType, user.branchId, wasteForm.branchId]);

  useEffect(() => {
    load();
  }, [load]);

  async function postAction(payload: Record<string, unknown>, closeModal: () => void, customMsg?: string) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Action failed");
      return;
    }
    setMsg(customMsg || "Stock & Batter capacity updated cleanly.");
    closeModal();
    load();
  }

  function openEditMaterial(r: any) {
    setEditMatForm({
      id: r.id,
      name: r.name,
      category: r.category || "GRAINS",
      unit: r.unit,
      minStockLevel: String(r.minStockLevel ?? 30),
      reorderQty: String(r.reorderQty ?? 100),
      standardCost: String(r.standardCost ?? 0),
      batterQtyPerKg: r.batterQtyPerKg != null ? String(r.batterQtyPerKg) : "",
    });
    setShowEditMatModal(true);
  }

  async function deleteMaterial(r: any) {
    if (!window.confirm(`Remove "${r.name}" from Stock & Batter capacity?`)) return;
    await postAction({ action: "DELETE_MATERIAL", id: r.id }, () => {}, `Deleted "${r.name}".`);
  }

  const rmSummary = data?.rawMaterialSummary ?? [];
  const redCount = rmSummary.filter((m: any) => m.alertTone === "RED").length;
  const orangeCount = rmSummary.filter((m: any) => m.alertTone === "ORANGE").length;
  const canCreate = hasPermission(user, "INVENTORY", "canCreate");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock & Batter Capacity"
        subtitle="Track Current Stock, Max Batter (kg), Add/Edit/Delete Materials, + Add or - Minus Stock for adjustments"
        actions={
          canCreate && (
            <>
              <button
                type="button"
                onClick={() => {
                  setAddMode("existing");
                  setShowAddStockModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
              >
                <Plus className="w-4 h-4" />
                <span>+ Add Stock / Material</span>
              </button>
              <button
                type="button"
                onClick={() => setShowDeductModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>- Minus Stock</span>
              </button>
              <button type="button" onClick={() => setShowWasteModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">
                <Trash2 className="w-3.5 h-3.5" /><span>Wastage</span>
              </button>
              <button type="button" onClick={() => setShowTransferModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50">
                <ArrowLeftRight className="w-3.5 h-3.5" /><span>Transfer</span>
              </button>
              <button type="button" onClick={() => setShowAuditModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800">
                <ClipboardList className="w-3.5 h-3.5" /><span>Physical Audit</span>
              </button>
            </>
          )
        }
      />

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label="Max Batter Possible Today"
            value={`${data.overallMaxBatterKg} kg`}
            subtext={
              data.limitingMaterialName
                ? `Limited by: ${data.limitingMaterialName}`
                : "From current batter ingredients"
            }
            tone="green"
          />
          <StatCard label="Total Stock Value" value={formatCurrency(data.totalValuation)} tone="blue" />
          <StatCard label="Orange Alert (<= 30% Left)" value={orangeCount} subtext="Reorder soon" tone="orange" />
          <StatCard label="Red Critical (<= 20% Left)" value={redCount} subtext="Urgent purchase needed" tone="red" />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {[
            { key: "capacity", label: "Current Stock & Batter Capacity" },
            { key: "batches", label: "All Batches & Expiry" },
            { key: "movements", label: "Stock Movements" },
            { key: "wastage", label: "Wastage" },
            { key: "transfers", label: "Transfers" },
            { key: "verifications", label: "Physical Audits" },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as Tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <select
            value={branchId}
            disabled={user.scope !== "ALL"}
            onChange={(e) => setBranchId(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs disabled:bg-slate-100"
          >
            {user.scope === "ALL" && <option value="">All Branches</option>}
            {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {tab === "batches" && (
            <select value={itemType} onChange={(e) => setItemType(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs">
              <option value="">All Types</option>
              <option value="RAW_MATERIAL">Raw Materials</option>
              <option value="FINISHED_PRODUCT">Finished Products</option>
            </select>
          )}
        </div>
      </div>

      {/* Tab 1: Raw Material Current Stock + (Batter Capacity) + + Add / - Minus / Edit / Delete */}
      {data && tab === "capacity" && (
        <DataTable
          data={rmSummary}
          searchPlaceholder="Search material name or SKU..."
          searchFilter={(r: any, q) => r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q)}
          columns={[
            {
              key: "nm",
              header: "Material",
              render: (r: any) => (
                <div>
                  <div className="font-bold text-slate-900">{r.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {r.sku} • {r.category} • {formatCurrency(r.standardCost)} / {r.unit}
                  </div>
                </div>
              ),
            },
            {
              key: "cur",
              header: "Current Stock (Batter Capacity)",
              render: (r: any) => (
                <div>
                  <span
                    className={`font-bold text-sm ${
                      r.alertTone === "RED"
                        ? "text-rose-700"
                        : r.alertTone === "ORANGE"
                        ? "text-orange-600"
                        : "text-slate-900"
                    }`}
                  >
                    {r.currentStock} {r.unit}
                  </span>
                  {r.maxBatterKg !== null && (
                    <span className="ml-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      (Can make ~{r.maxBatterKg} kg batter)
                    </span>
                  )}
                </div>
              ),
            },
            {
              key: "pct",
              header: "Remaining % vs Full Stock",
              render: (r: any) => {
                const badgeCls =
                  r.alertTone === "RED"
                    ? "bg-rose-100 text-rose-800 border-rose-300"
                    : r.alertTone === "ORANGE"
                    ? "bg-orange-100 text-orange-800 border-orange-300"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200";
                return (
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${badgeCls}`}>
                      {r.stockPct}% {r.alertTone === "RED" ? "(CRITICAL <=20%)" : r.alertTone === "ORANGE" ? "(LOW <=30%)" : "OK"}
                    </span>
                    <span className="text-[11px] text-slate-500">Target: {r.reorderQty} {r.unit}</span>
                  </div>
                );
              },
            },
            {
              key: "act",
              header: "Quick Stock & Item Controls",
              render: (r: any) =>
                canCreate ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAddMode("existing");
                        setAddExistingForm((f) => ({
                          ...f,
                          itemType: "RAW_MATERIAL",
                          rawMaterialId: r.id,
                          unitCost: String(r.standardCost),
                          quantity: "",
                        }));
                        setShowAddStockModal(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      <Plus className="w-3 h-3" /><span>+ Add</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeductForm((f) => ({
                          ...f,
                          itemType: "RAW_MATERIAL",
                          rawMaterialId: r.id,
                          quantity: "",
                        }));
                        setShowDeductModal(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                    >
                      <Minus className="w-3 h-3" /><span>- Minus</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditMaterial(r)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                    >
                      <Pencil className="w-3 h-3" /><span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteMaterial(r)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
                    >
                      <Trash2 className="w-3 h-3" /><span>Del</span>
                    </button>
                  </div>
                ) : null,
            },
          ]}
        />
      )}

      {data && tab === "batches" && (
        <DataTable
          data={data.batches}
          searchPlaceholder="Search item, SKU, batch no, branch..."
          searchFilter={(r: any, q) =>
            r.itemName.toLowerCase().includes(q) ||
            r.batchNo.toLowerCase().includes(q) ||
            r.branch.name.toLowerCase().includes(q)
          }
          columns={[
            { key: "item", header: "Item", render: (r: any) => <div><div className="font-semibold">{r.itemName}</div><div className="text-[11px] text-slate-500">{r.sku} • {r.itemType}</div></div> },
            { key: "br", header: "Location", render: (r: any) => r.branch.name },
            { key: "batch", header: "Batch No", render: (r: any) => <span className="font-mono text-xs">{r.batchNo}</span> },
            { key: "qty", header: "Qty On Hand", render: (r: any) => <span className="font-bold">{r.quantityOnHand} {r.unit}</span> },
            { key: "val", header: "Valuation", render: (r: any) => formatCurrency(r.valuation) },
            {
              key: "exp",
              header: "Expiry",
              render: (r: any) => (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs">{formatDate(r.expiryDate)}</span>
                  {r.isExpired && <StatusBadge status="EXPIRED" />}
                  {r.isExpiringSoon && <StatusBadge status="WARNING" />}
                </div>
              ),
            },
          ]}
        />
      )}

      {data && tab === "movements" && (
        <DataTable
          data={data.movements}
          searchPlaceholder="Search reference or item..."
          searchFilter={(r: any, q) =>
            (r.referenceId || "").toLowerCase().includes(q) ||
            (r.rawMaterial?.name || r.product?.name || "").toLowerCase().includes(q)
          }
          columns={[
            { key: "dt", header: "Timestamp", render: (r: any) => <span className="text-xs">{formatDateTime(r.createdAt)}</span> },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "item", header: "Item", render: (r: any) => r.rawMaterial?.name ?? r.product?.name ?? "Item" },
            { key: "tp", header: "Movement", render: (r: any) => <StatusBadge status={r.movementType} /> },
            { key: "chg", header: "Change", render: (r: any) => <span className={`font-bold ${Number(r.quantityChange) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{Number(r.quantityChange) > 0 ? `+${Number(r.quantityChange)}` : Number(r.quantityChange)}</span> },
            { key: "bal", header: "Balance After", render: (r: any) => Number(r.balanceAfter) },
            { key: "ref", header: "Reference", render: (r: any) => <span className="font-mono text-xs">{r.referenceId}</span> },
          ]}
        />
      )}

      {data && tab === "wastage" && (
        <DataTable
          data={data.wastageRecords}
          columns={[
            { key: "dt", header: "Date", render: (r: any) => formatDateTime(r.recordedAt) },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "item", header: "Item", render: (r: any) => r.rawMaterial?.name ?? r.product?.name ?? "Item" },
            { key: "stg", header: "Stage", render: (r: any) => <StatusBadge status={r.stage} /> },
            { key: "qty", header: "Qty", render: (r: any) => `${Number(r.quantity)} ${r.unit}` },
            { key: "cost", header: "Est. Loss", render: (r: any) => <span className="font-bold text-rose-700">{formatCurrency(r.estimatedCost)}</span> },
            { key: "rsn", header: "Reason", render: (r: any) => r.reason },
          ]}
        />
      )}

      {data && tab === "transfers" && (
        <DataTable
          data={data.transfers}
          columns={[
            { key: "no", header: "Transfer No", render: (r: any) => <span className="font-bold">{r.transferNumber}</span> },
            { key: "route", header: "Route", render: (r: any) => `${r.fromBranch.name} -> ${r.toBranch.name}` },
            { key: "items", header: "Items", render: (r: any) => r.items.map((i: any) => `${i.itemName} (${Number(i.sentQty)})`).join(", ") },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
            { key: "dt", header: "Date", render: (r: any) => formatDate(r.transferDate) },
          ]}
        />
      )}

      {data && tab === "verifications" && (
        <DataTable
          data={data.verifications}
          columns={[
            { key: "no", header: "Audit No", render: (r: any) => <span className="font-bold">{r.verificationNumber}</span> },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "items", header: "Variance Details", render: (r: any) => r.items.map((i: any) => `${i.itemName}: Sys ${Number(i.systemQty)} vs Phys ${Number(i.physicalQty)} (Var ${Number(i.varianceQty)})`).join("; ") },
            { key: "by", header: "Verified By", render: (r: any) => r.verifiedBy.name },
            { key: "dt", header: "Date", render: (r: any) => formatDateTime(r.verifiedAt) },
          ]}
        />
      )}

      {/* + Add Stock / New Material Modal */}
      <Modal open={showAddStockModal} onClose={() => setShowAddStockModal(false)} title="+ Add Stock or Create New Material">
        <div className="flex gap-2 mb-4 border-b pb-3">
          <button type="button" onClick={() => setAddMode("existing")} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${addMode === "existing" ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-700"}`}>
            + Add Stock to Existing Item
          </button>
          <button type="button" onClick={() => setAddMode("new")} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${addMode === "new" ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-700"}`}>
            + Create New Material & Batter Qty
          </button>
        </div>

        {addMode === "existing" ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              postAction({ action: "ADD_MANUAL_STOCK", ...addExistingForm }, () => setShowAddStockModal(false));
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Branch / Kitchen" required>
                <select required value={addExistingForm.branchId} onChange={(e) => setAddExistingForm({ ...addExistingForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                  {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </FormField>
              <FormField label="Item Category" required>
                <select value={addExistingForm.itemType} onChange={(e) => setAddExistingForm({ ...addExistingForm, itemType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                  <option value="RAW_MATERIAL">Raw Material</option>
                  <option value="FINISHED_PRODUCT">Finished Product</option>
                </select>
              </FormField>
            </div>
            {addExistingForm.itemType === "RAW_MATERIAL" ? (
              <FormField label="Select Raw Material" required>
                <select required value={addExistingForm.rawMaterialId} onChange={(e) => {
                  const rm = data?.rawMaterials?.find((m: any) => m.id === e.target.value);
                  setAddExistingForm({ ...addExistingForm, rawMaterialId: e.target.value, unitCost: rm ? String(rm.standardCost) : "" });
                }} className="w-full px-3 py-2 border rounded-lg text-sm">
                  <option value="">Select Material...</option>
                  {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name} ({rm.unit})</option>)}
                </select>
              </FormField>
            ) : (
              <FormField label="Select Finished Product" required>
                <select required value={addExistingForm.productId} onChange={(e) => setAddExistingForm({ ...addExistingForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                  <option value="">Select Product...</option>
                  {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
                </select>
              </FormField>
            )}
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Quantity to Add" required>
                <input required type="number" step="0.01" value={addExistingForm.quantity} onChange={(e) => setAddExistingForm({ ...addExistingForm, quantity: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Unit Price (₹)">
                <input type="number" step="0.01" value={addExistingForm.unitCost} onChange={(e) => setAddExistingForm({ ...addExistingForm, unitCost: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
            </div>
            <FormField label="Reason / Notes">
              <input value={addExistingForm.notes} onChange={(e) => setAddExistingForm({ ...addExistingForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <button type="submit" className="w-full py-2.5 rounded-lg bg-emerald-600 text-white font-semibold text-sm">Add Stock Immediately</button>
          </form>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              postAction({ action: "CREATE_MATERIAL_WITH_STOCK", ...newMatForm }, () => setShowAddStockModal(false));
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Material Name" required hint="e.g. Sabudana / Jeera">
                <input required value={newMatForm.name} onChange={(e) => setNewMatForm({ ...newMatForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Unit of Measure" required hint="kg / litre / pcs">
                <input required value={newMatForm.unit} onChange={(e) => setNewMatForm({ ...newMatForm, unit: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Single Unit Price (₹)" required>
                <input required type="number" step="0.01" value={newMatForm.standardCost} onChange={(e) => setNewMatForm({ ...newMatForm, standardCost: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Opening Stock Quantity" required>
                <input required type="number" step="0.01" value={newMatForm.openingStock} onChange={(e) => setNewMatForm({ ...newMatForm, openingStock: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Full Stock Target (100%)" required>
                <input required type="number" step="0.01" value={newMatForm.reorderQty} onChange={(e) => setNewMatForm({ ...newMatForm, reorderQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Qty per 1 kg Batter (Optional)" hint="Auto-calculates batter kg">
                <input type="number" step="0.001" value={newMatForm.batterQtyPerKg} onChange={(e) => setNewMatForm({ ...newMatForm, batterQtyPerKg: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
            </div>
            <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Create Material & Add Opening Stock</button>
          </form>
        )}
      </Modal>

      {/* - Minus Stock Modal */}
      <Modal open={showDeductModal} onClose={() => setShowDeductModal(false)} title="- Minus Stock (Manual Stock Reduction / Mismatch)">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            postAction({ action: "DEDUCT_MANUAL_STOCK", ...deductForm }, () => setShowDeductModal(false), "Stock deducted & synced.");
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch / Kitchen" required>
              <select required value={deductForm.branchId} onChange={(e) => setDeductForm({ ...deductForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Item Category" required>
              <select value={deductForm.itemType} onChange={(e) => setDeductForm({ ...deductForm, itemType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="RAW_MATERIAL">Raw Material</option>
                <option value="FINISHED_PRODUCT">Finished Product</option>
              </select>
            </FormField>
          </div>
          {deductForm.itemType === "RAW_MATERIAL" ? (
            <FormField label="Select Raw Material" required>
              <select required value={deductForm.rawMaterialId} onChange={(e) => setDeductForm({ ...deductForm, rawMaterialId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Material...</option>
                {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name} ({rm.unit})</option>)}
              </select>
            </FormField>
          ) : (
            <FormField label="Select Finished Product" required>
              <select required value={deductForm.productId} onChange={(e) => setDeductForm({ ...deductForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Product...</option>
                {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
              </select>
            </FormField>
          )}
          <FormField label="Quantity to Minus / Subtract" required hint="Reduces current stock using FEFO">
            <input required type="number" step="0.01" value={deductForm.quantity} onChange={(e) => setDeductForm({ ...deductForm, quantity: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <FormField label="Reason for Minus / Deduction">
            <input value={deductForm.notes} onChange={(e) => setDeductForm({ ...deductForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-amber-600 text-white font-semibold text-sm">Confirm - Minus Stock</button>
        </form>
      </Modal>

      {/* Edit Material Modal */}
      <Modal open={showEditMatModal} onClose={() => setShowEditMatModal(false)} title="Edit Raw Material Details & Batter Qty">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            postAction(
              {
                action: "UPDATE_MATERIAL",
                id: editMatForm.id,
                name: editMatForm.name,
                category: editMatForm.category,
                unit: editMatForm.unit,
                minStockLevel: editMatForm.minStockLevel,
                reorderQty: editMatForm.reorderQty,
                standardCost: editMatForm.standardCost,
                batterQtyPerKg: editMatForm.batterQtyPerKg === "" ? null : Number(editMatForm.batterQtyPerKg),
              },
              () => setShowEditMatModal(false),
              `Updated "${editMatForm.name}".`
            );
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Material Name" required>
              <input required value={editMatForm.name} onChange={(e) => setEditMatForm({ ...editMatForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Category" required>
              <select value={editMatForm.category} onChange={(e) => setEditMatForm({ ...editMatForm, category: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["GRAINS", "PULSES", "SPICES", "OIL_GHEE", "VEGETABLES", "PACKAGING", "OTHER"].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </FormField>
            <FormField label="Unit" required>
              <input required value={editMatForm.unit} onChange={(e) => setEditMatForm({ ...editMatForm, unit: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Single Unit Price (₹)" required>
              <input required type="number" step="0.01" value={editMatForm.standardCost} onChange={(e) => setEditMatForm({ ...editMatForm, standardCost: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Full Stock Target (100%)" required>
              <input required type="number" step="0.01" value={editMatForm.reorderQty} onChange={(e) => setEditMatForm({ ...editMatForm, reorderQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Minimum Safe Level" required>
              <input required type="number" step="0.01" value={editMatForm.minStockLevel} onChange={(e) => setEditMatForm({ ...editMatForm, minStockLevel: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Qty Needed per 1 kg Batter (Optional)" hint="Enter 0 to remove from batter calculation">
            <input type="number" step="0.001" value={editMatForm.batterQtyPerKg} onChange={(e) => setEditMatForm({ ...editMatForm, batterQtyPerKg: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Save Material Changes</button>
        </form>
      </Modal>

      {/* Wastage Modal */}
      <Modal open={showWasteModal} onClose={() => setShowWasteModal(false)} title="Record Food / Material Wastage">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({ action: "RECORD_WASTAGE", ...wasteForm }, () => setShowWasteModal(false));
        }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch / Kitchen" required>
              <select required value={wasteForm.branchId} onChange={(e) => setWasteForm({ ...wasteForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Item Type" required>
              <select value={wasteForm.itemType} onChange={(e) => setWasteForm({ ...wasteForm, itemType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="FINISHED_PRODUCT">Finished Product</option>
                <option value="RAW_MATERIAL">Raw Material</option>
              </select>
            </FormField>
          </div>
          {wasteForm.itemType === "RAW_MATERIAL" ? (
            <FormField label="Raw Material" required>
              <select required value={wasteForm.rawMaterialId} onChange={(e) => setWasteForm({ ...wasteForm, rawMaterialId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Raw Material...</option>
                {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name} ({rm.unit})</option>)}
              </select>
            </FormField>
          ) : (
            <FormField label="Finished Product" required>
              <select required value={wasteForm.productId} onChange={(e) => setWasteForm({ ...wasteForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Finished Product...</option>
                {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
              </select>
            </FormField>
          )}
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Quantity Wasted" required>
              <input required type="number" step="0.01" value={wasteForm.quantity} onChange={(e) => setWasteForm({ ...wasteForm, quantity: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Wastage Stage" required>
              <select value={wasteForm.stage} onChange={(e) => setWasteForm({ ...wasteForm, stage: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["COUNTER", "STORAGE", "PRODUCTION", "TRANSIT", "EXPIRED"].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Reason for Wastage" required>
            <input required value={wasteForm.reason} onChange={(e) => setWasteForm({ ...wasteForm, reason: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-rose-600 text-white font-semibold text-sm">Deduct Stock & Log Wastage</button>
        </form>
      </Modal>

      {/* Transfer Modal */}
      <Modal open={showTransferModal} onClose={() => setShowTransferModal(false)} title="Inter-Branch / Central Kitchen Stock Transfer">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({
            action: "STOCK_TRANSFER",
            fromBranchId: trfForm.fromBranchId,
            toBranchId: trfForm.toBranchId,
            notes: trfForm.notes,
            items: [{ itemType: trfForm.itemType, rawMaterialId: trfForm.rawMaterialId || null, productId: trfForm.productId || null, quantity: trfForm.quantity }],
          }, () => setShowTransferModal(false));
        }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="From Location" required>
              <select required value={trfForm.fromBranchId} onChange={(e) => setTrfForm({ ...trfForm, fromBranchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">From Branch...</option>
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="To Location" required>
              <select required value={trfForm.toBranchId} onChange={(e) => setTrfForm({ ...trfForm, toBranchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">To Branch...</option>
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Item Type" required>
            <select value={trfForm.itemType} onChange={(e) => setTrfForm({ ...trfForm, itemType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              <option value="FINISHED_PRODUCT">Finished Product</option>
              <option value="RAW_MATERIAL">Raw Material</option>
            </select>
          </FormField>
          {trfForm.itemType === "RAW_MATERIAL" ? (
            <FormField label="Raw Material" required>
              <select required value={trfForm.rawMaterialId} onChange={(e) => setTrfForm({ ...trfForm, rawMaterialId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Raw Material...</option>
                {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name}</option>)}
              </select>
            </FormField>
          ) : (
            <FormField label="Finished Product" required>
              <select required value={trfForm.productId} onChange={(e) => setTrfForm({ ...trfForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Product...</option>
                {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </FormField>
          )}
          <FormField label="Quantity to Transfer" required>
            <input required type="number" step="0.01" value={trfForm.quantity} onChange={(e) => setTrfForm({ ...trfForm, quantity: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <FormField label="Transfer Notes">
            <input value={trfForm.notes} onChange={(e) => setTrfForm({ ...trfForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Execute Transfer</button>
        </form>
      </Modal>

      {/* Physical Verification Modal */}
      <Modal open={showAuditModal} onClose={() => setShowAuditModal(false)} title="Physical Stock Verification & Adjustment">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({
            action: "PHYSICAL_VERIFICATION",
            branchId: audForm.branchId,
            notes: audForm.reason,
            items: [{ itemType: audForm.itemType, rawMaterialId: audForm.rawMaterialId || null, productId: audForm.productId || null, physicalQty: audForm.physicalQty, reason: audForm.reason }],
          }, () => setShowAuditModal(false));
        }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch / Kitchen" required>
              <select required value={audForm.branchId} onChange={(e) => setAudForm({ ...audForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Item Type" required>
              <select value={audForm.itemType} onChange={(e) => setAudForm({ ...audForm, itemType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="FINISHED_PRODUCT">Finished Product</option>
                <option value="RAW_MATERIAL">Raw Material</option>
              </select>
            </FormField>
          </div>
          {audForm.itemType === "RAW_MATERIAL" ? (
            <FormField label="Raw Material" required>
              <select required value={audForm.rawMaterialId} onChange={(e) => setAudForm({ ...audForm, rawMaterialId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Raw Material...</option>
                {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name}</option>)}
              </select>
            </FormField>
          ) : (
            <FormField label="Finished Product" required>
              <select required value={audForm.productId} onChange={(e) => setAudForm({ ...audForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Finished Product...</option>
                {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </FormField>
          )}
          <FormField label="Counted Physical Quantity" required>
            <input required type="number" step="0.01" value={audForm.physicalQty} onChange={(e) => setAudForm({ ...audForm, physicalQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <FormField label="Audit Remarks">
            <input value={audForm.reason} onChange={(e) => setAudForm({ ...audForm, reason: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Post Physical Audit & Adjust System Stock</button>
        </form>
      </Modal>
    </div>
  );
}
