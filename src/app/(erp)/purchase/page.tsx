"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, AlertTriangle, FileUp, CheckCircle2, CreditCard, RotateCcw, ShoppingCart, Trash2, Pencil, Save } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "cart" | "pos" | "grns" | "alerts" | "suppliers" | "returns";

export default function PurchasePage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("cart");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  // Quick Order Cart & Inline Price/Target Editing
  const [orderQtyMap, setOrderQtyMap] = useState<Record<string, string>>({});
  const [priceMap, setPriceMap] = useState<Record<string, string>>({});
  const [targetMap, setTargetMap] = useState<Record<string, string>>({});
  const [cart, setCart] = useState<{ rawMaterial: any; orderedQty: number; unitPrice: number }[]>([]);
  const [cartSupplierId, setCartSupplierId] = useState("");
  const [cartBranchId, setCartBranchId] = useState("");

  // Modals
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [showMaterialModal, setShowMaterialModal] = useState(false);
  const [editingMatId, setEditingMatId] = useState<string | null>(null);
  const [showPoModal, setShowPoModal] = useState(false);
  const [showGrnModal, setShowGrnModal] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);

  // Forms
  const [supForm, setSupForm] = useState({ name: "", contactPerson: "", phone: "", email: "", address: "", gstin: "", paymentTermsDays: "15" });
  const [matForm, setMatForm] = useState({ sku: "", name: "", category: "GRAINS", unit: "kg", minStockLevel: "50", reorderQty: "100", standardCost: "50", gstRate: "0", shelfLifeDays: "90" });
  const [poForm, setPoForm] = useState({
    supplierId: "",
    branchId: "",
    purchaseRequestId: "",
    notes: "",
    autoApprove: true,
    items: [{ rawMaterialId: "", orderedQty: "100", unitPrice: "48" }],
  });
  const [grnForm, setGrnForm] = useState({
    purchaseOrderId: "",
    supplierInvoiceNo: "",
    invoiceAttachmentUrl: "",
    qualityStatus: "PASS",
    qualityNotes: "Quality & weight verified at Central Kitchen dock",
    items: [] as { poItemId: string; rawMaterialId: string; name: string; unit: string; orderedQty: number; receivedQty: string; acceptedQty: string; rejectedQty: string; batchNo: string }[],
  });
  const [payForm, setPayForm] = useState({ supplierId: "", purchaseOrderId: "", amount: "", paymentMode: "BANK_TRANSFER", referenceNo: "", notes: "" });
  const [retForm, setRetForm] = useState({ supplierId: "", branchId: "", rawMaterialId: "", returnQty: "", unitPrice: "", reason: "" });

  const load = useCallback(async () => {
    const res = await fetch("/api/purchase");
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.branches?.length && !cartBranchId) {
        const ck = json.branches.find((b: any) => b.type === "CENTRAL_KITCHEN") || json.branches[0];
        setPoForm((f) => ({ ...f, branchId: ck.id }));
        setRetForm((f) => ({ ...f, branchId: ck.id }));
        setCartBranchId(ck.id);
      }
      if (json.suppliers?.length && !cartSupplierId) {
        setCartSupplierId(json.suppliers[0].id);
      }
      const qDefaults: Record<string, string> = {};
      const pDefaults: Record<string, string> = {};
      const tDefaults: Record<string, string> = {};
      for (const m of json.rawMaterials ?? []) {
        qDefaults[m.id] = String(m.suggestedOrderQty || m.reorderQty);
        pDefaults[m.id] = String(m.standardCost);
        tDefaults[m.id] = String(m.reorderQty);
      }
      setOrderQtyMap((prev) => ({ ...qDefaults, ...prev }));
      setPriceMap(pDefaults);
      setTargetMap(tDefaults);
    }
  }, [cartBranchId, cartSupplierId]);

  useEffect(() => {
    load();
  }, [load]);

  async function apiPost(payload: Record<string, unknown>, onSuccess?: () => void, customMsg?: string) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/purchase", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Action failed");
      return;
    }
    setMsg(customMsg || "Purchase transaction saved & synchronized with Inventory & Finance.");
    onSuccess?.();
    load();
  }

  function addToOrderCart(rm: any) {
    const qty = Number(orderQtyMap[rm.id] ?? rm.reorderQty);
    const unitPrice = Number(priceMap[rm.id] ?? rm.standardCost);
    if (!Number.isFinite(qty) || qty <= 0) return;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.rawMaterial.id === rm.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], orderedQty: qty, unitPrice };
        return copy;
      }
      return [...prev, { rawMaterial: rm, orderedQty: qty, unitPrice }];
    });
  }

  async function saveInlinePriceTarget(rm: any) {
    const newPrice = Number(priceMap[rm.id] ?? rm.standardCost);
    const newTarget = Number(targetMap[rm.id] ?? rm.reorderQty);
    if (!Number.isFinite(newPrice) || newPrice < 0 || !Number.isFinite(newTarget) || newTarget <= 0) {
      setErr("Enter valid unit price (>= 0) and target stock (> 0).");
      return;
    }
    await apiPost(
      {
        action: "UPDATE_MATERIAL",
        id: rm.id,
        name: rm.name,
        category: rm.category,
        unit: rm.unit,
        minStockLevel: rm.minStockLevel,
        reorderQty: newTarget,
        standardCost: newPrice,
        gstRate: rm.gstRate,
      },
      undefined,
      `Saved ${rm.name}: Unit Price ₹${newPrice}/${rm.unit} & Target ${newTarget} ${rm.unit}.`
    );
  }

  function openNewMaterialModal() {
    setEditingMatId(null);
    setMatForm({ sku: "", name: "", category: "GRAINS", unit: "kg", minStockLevel: "50", reorderQty: "100", standardCost: "50", gstRate: "0", shelfLifeDays: "90" });
    setShowMaterialModal(true);
  }

  function openEditMaterialModal(rm: any) {
    setEditingMatId(rm.id);
    setMatForm({
      sku: rm.sku,
      name: rm.name,
      category: rm.category || "GRAINS",
      unit: rm.unit,
      minStockLevel: String(rm.minStockLevel),
      reorderQty: String(rm.reorderQty),
      standardCost: String(rm.standardCost),
      gstRate: String(rm.gstRate ?? 0),
      shelfLifeDays: String(rm.shelfLifeDays ?? 90),
    });
    setShowMaterialModal(true);
  }

  async function deleteMaterial(rm: any) {
    if (!window.confirm(`Delete material "${rm.name}" from Purchase & Stock lists?`)) return;
    await apiPost(
      { action: "DELETE_MATERIAL", id: rm.id },
      undefined,
      `Removed "${rm.name}" from active materials.`
    );
  }

  async function placeCartPo() {
    if (cart.length === 0 || !cartSupplierId || !cartBranchId) return;
    await apiPost(
      {
        action: "CREATE_PO",
        supplierId: cartSupplierId,
        branchId: cartBranchId,
        autoApprove: true,
        notes: "Ordered via Quick Purchase Cart",
        items: cart.map((c) => ({
          rawMaterialId: c.rawMaterial.id,
          orderedQty: c.orderedQty,
          unitPrice: c.unitPrice,
        })),
      },
      () => {
        setCart([]);
        setTab("pos");
      }
    );
  }

  function openPoFromPr(pr: any) {
    setPoForm({
      supplierId: data?.suppliers?.[0]?.id || "",
      branchId: pr.branchId,
      purchaseRequestId: pr.id,
      notes: `Generated from ${pr.requestNumber}`,
      autoApprove: true,
      items: pr.items.map((i: any) => ({
        rawMaterialId: i.rawMaterialId,
        orderedQty: String(i.requestedQty),
        unitPrice: String(i.estimatedRate),
      })),
    });
    setShowPoModal(true);
  }

  function openGrnForPo(po: any) {
    setGrnForm({
      purchaseOrderId: po.id,
      supplierInvoiceNo: "",
      invoiceAttachmentUrl: "",
      qualityStatus: "PASS",
      qualityNotes: "Quality & quantity verified",
      items: po.items.map((i: any) => {
        const rem = Math.max(0, Number(i.orderedQty) - Number(i.receivedQty));
        return {
          poItemId: i.id,
          rawMaterialId: i.rawMaterialId,
          name: i.rawMaterial.name,
          unit: i.rawMaterial.unit,
          orderedQty: Number(i.orderedQty),
          receivedQty: String(rem),
          acceptedQty: String(rem),
          rejectedQty: "0",
          batchNo: "",
        };
      }),
    });
    setShowGrnModal(true);
  }

  async function handleInvoiceUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body: fd });
    const json = await res.json();
    if (res.ok) {
      setGrnForm((f) => ({ ...f, invoiceAttachmentUrl: json.url }));
      setMsg(`Uploaded invoice file: ${json.fileName}`);
    } else {
      setErr(json.error || "Upload failed");
    }
  }

  const cartSubtotal = cart.reduce((s, i) => s + i.orderedQty * i.unitPrice, 0);
  const cartGst = cart.reduce((s, i) => s + (i.orderedQty * i.unitPrice * (i.rawMaterial.gstRate ?? 0)) / 100, 0);
  const cartGrandTotal = cartSubtotal + cartGst;
  const canEdit = hasPermission(user, "PURCHASE", "canCreate");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchase & Suppliers"
        subtitle="Edit Single Unit Price (₹) & Target Stock directly to DB, check <=30% Orange / <=20% Red alerts, and Order"
        actions={
          canEdit && (
            <>
              <button type="button" onClick={openNewMaterialModal} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                <Plus className="w-3.5 h-3.5" /><span>Add New Material</span>
              </button>
              <button type="button" onClick={() => setShowSupplierModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold">
                <Plus className="w-3.5 h-3.5" /><span>Add Supplier</span>
              </button>
              <button type="button" onClick={() => setShowPayModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold">
                <CreditCard className="w-3.5 h-3.5" /><span>Pay Supplier</span>
              </button>
              <button type="button" onClick={() => setShowReturnModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold">
                <RotateCcw className="w-3.5 h-3.5" /><span>Purchase Return</span>
              </button>
            </>
          )
        }
      />

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { key: "cart", label: `Stock, Unit Price & Order Cart (${cart.length})` },
          { key: "pos", label: `Purchase Orders (${data?.purchaseOrders?.length ?? 0})` },
          { key: "grns", label: `Goods Receipts (${data?.goodsReceipts?.length ?? 0})` },
          { key: "alerts", label: `Low Stock & PRs (${data?.lowStockMaterials?.length ?? 0})` },
          { key: "suppliers", label: `Suppliers & Payments (${data?.suppliers?.length ?? 0})` },
          { key: "returns", label: `Returns (${data?.purchaseReturns?.length ?? 0})` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key as Tab)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!data ? (
        <div className="p-8 text-center text-slate-400 bg-white rounded-xl border">Loading procurement data...</div>
      ) : (
        <>
          {/* TAB 1: Current Stock + Editable Unit Price + Editable Target + Order Qty + Add to Cart */}
          {tab === "cart" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8">
                <DataTable
                  data={data.rawMaterials}
                  pageSize={12}
                  searchPlaceholder="Search material name or SKU..."
                  searchFilter={(r: any, q) => r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q)}
                  columns={[
                    {
                      key: "nm",
                      header: "Material",
                      render: (r: any) => (
                        <div>
                          <div className="font-bold text-slate-900">{r.name}</div>
                          <div className="text-[11px] text-slate-500">{r.sku} • Unit: {r.unit}</div>
                        </div>
                      ),
                    },
                    {
                      key: "cur",
                      header: "Current Stock",
                      render: (r: any) => {
                        const cls =
                          r.alertTone === "RED"
                            ? "bg-rose-100 text-rose-800 border-rose-300"
                            : r.alertTone === "ORANGE"
                            ? "bg-orange-100 text-orange-800 border-orange-300"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200";
                        return (
                          <div className="space-y-1">
                            <div
                              className={`font-bold ${
                                r.alertTone === "RED"
                                  ? "text-rose-700"
                                  : r.alertTone === "ORANGE"
                                  ? "text-orange-600"
                                  : "text-slate-900"
                              }`}
                            >
                              {r.currentStock} {r.unit}
                            </div>
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${cls}`}>
                              {r.stockPct}% {r.alertTone === "RED" ? "RED <=20%" : r.alertTone === "ORANGE" ? "ORANGE <=30%" : "OK"}
                            </span>
                          </div>
                        );
                      },
                    },
                    {
                      key: "priceTarget",
                      header: "Single Unit Price & Target",
                      render: (r: any) => (
                        <div className="space-y-1 min-w-[165px]">
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] font-semibold text-slate-500 w-10">₹/{r.unit}:</span>
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              aria-label={`Single unit price for ${r.name}`}
                              value={priceMap[r.id] ?? String(r.standardCost)}
                              onChange={(e) => setPriceMap({ ...priceMap, [r.id]: e.target.value })}
                              disabled={!canEdit}
                              className="w-16 px-1.5 py-0.5 border rounded text-xs font-semibold"
                            />
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] font-semibold text-slate-500 w-10">Target:</span>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              aria-label={`Target stock for ${r.name}`}
                              value={targetMap[r.id] ?? String(r.reorderQty)}
                              onChange={(e) => setTargetMap({ ...targetMap, [r.id]: e.target.value })}
                              disabled={!canEdit}
                              className="w-16 px-1.5 py-0.5 border rounded text-xs font-semibold"
                            />
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => saveInlinePriceTarget(r)}
                                title="Save Unit Price & Target to Database"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-semibold hover:bg-slate-700"
                              >
                                <Save className="w-2.5 h-2.5" /><span>Save</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: "qty",
                      header: "Order Qty & Est.",
                      render: (r: any) => {
                        const qty = Number(orderQtyMap[r.id] ?? r.reorderQty) || 0;
                        const unitPrice = Number(priceMap[r.id] ?? r.standardCost) || 0;
                        return (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="1"
                                step="1"
                                aria-label={`Order quantity for ${r.name}`}
                                value={orderQtyMap[r.id] ?? String(r.reorderQty)}
                                onChange={(e) => setOrderQtyMap({ ...orderQtyMap, [r.id]: e.target.value })}
                                className="w-16 px-1.5 py-1 border rounded text-xs font-semibold"
                              />
                              <span className="text-[11px] text-slate-500">{r.unit}</span>
                            </div>
                            <div className="text-xs font-bold text-slate-900">Est: {formatCurrency(qty * unitPrice)}</div>
                          </div>
                        );
                      },
                    },
                    {
                      key: "add",
                      header: "Actions",
                      render: (r: any) => (
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => addToOrderCart(r)}
                            className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold"
                          >
                            <ShoppingCart className="w-3 h-3" /><span>Add Cart</span>
                          </button>
                          {canEdit && (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => openEditMaterialModal(r)}
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                              >
                                <Pencil className="w-2.5 h-2.5" /><span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteMaterial(r)}
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold hover:bg-rose-100"
                              >
                                <Trash2 className="w-2.5 h-2.5" /><span>Del</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ),
                    },
                  ]}
                />
              </div>

              {/* Sticky Order Cart & Estimated Costing Panel */}
              <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 shadow-sm h-fit space-y-4">
                <div className="flex items-center justify-between border-b pb-2.5">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ShoppingCart className="w-4 h-4 text-orange-600" />
                    <span>Purchase Order Cart</span>
                  </h2>
                  <span className="text-xs font-semibold text-orange-700">{cart.length} items</span>
                </div>

                <div className="space-y-2 text-xs">
                  <FormField label="Select Supplier" required>
                    <select value={cartSupplierId} onChange={(e) => setCartSupplierId(e.target.value)} className="w-full px-3 py-2 border rounded-lg">
                      {(data.suppliers ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </FormField>
                  <FormField label="Receive Goods At" required>
                    <select value={cartBranchId} onChange={(e) => setCartBranchId(e.target.value)} className="w-full px-3 py-2 border rounded-lg">
                      {(data.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </FormField>
                </div>

                {cart.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400 border border-dashed rounded-lg">
                    Click &quot;Add Cart&quot; on any material on the left to calculate cost and place order.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {cart.map((c) => (
                      <div key={c.rawMaterial.id} className="p-2.5 rounded-lg bg-slate-50 border flex items-center justify-between text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{c.rawMaterial.name}</div>
                          <div className="text-slate-500">
                            {c.orderedQty} {c.rawMaterial.unit} x {formatCurrency(c.unitPrice)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold">{formatCurrency(c.orderedQty * c.unitPrice)}</span>
                          <button
                            type="button"
                            onClick={() => setCart((p) => p.filter((x) => x.rawMaterial.id !== c.rawMaterial.id))}
                            className="text-rose-600 hover:text-rose-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="border-t pt-3 space-y-1 text-xs">
                  <div className="flex justify-between text-slate-600"><span>Estimated Material Cost</span><span>{formatCurrency(cartSubtotal)}</span></div>
                  <div className="flex justify-between text-slate-600"><span>Estimated GST</span><span>{formatCurrency(cartGst)}</span></div>
                  <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
                    <span>Total Estimated Cost</span><span>{formatCurrency(cartGrandTotal)}</span>
                  </div>
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={placeCartPo}
                    className="w-full mt-2 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white font-semibold text-sm"
                  >
                    Place Purchase Order
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "alerts" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-bold text-slate-900">Materials Below 30% / Minimum Level</h2>
                  <button type="button" onClick={() => apiPost({ action: "GENERATE_LOW_STOCK_PR" })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 text-white text-xs font-semibold">
                    <AlertTriangle className="w-3 h-3" /> Auto-Create PR
                  </button>
                </div>
                {data.lowStockMaterials.length === 0 ? (
                  <p className="text-xs text-emerald-700 bg-emerald-50 p-3 rounded-lg">All raw materials are above 30% & minimum levels.</p>
                ) : (
                  <div className="space-y-2.5">
                    {data.lowStockMaterials.map((m: any) => (
                      <div key={m.id} className={`p-3 rounded-lg border flex items-center justify-between text-xs ${m.alertTone === "RED" ? "border-rose-300 bg-rose-50/60" : "border-orange-300 bg-orange-50/60"}`}>
                        <div>
                          <div className="font-bold text-slate-900">{m.name}</div>
                          <div className="text-slate-500">
                            {m.sku} • Target: {m.reorderQty} {m.unit} ({m.stockPct}% left)
                          </div>
                        </div>
                        <div className="text-right">
                          <div className={`font-bold ${m.alertTone === "RED" ? "text-rose-700" : "text-orange-700"}`}>
                            {m.currentStock} {m.unit}
                          </div>
                          <StatusBadge status={m.alertTone === "RED" ? "CRITICAL" : "WARNING"} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <h2 className="text-sm font-bold text-slate-900 mb-3">Purchase Requests (PR)</h2>
                <div className="space-y-3 max-h-[420px] overflow-y-auto">
                  {data.purchaseRequests.map((pr: any) => (
                    <div key={pr.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-bold text-slate-900">{pr.requestNumber}</span>
                          {pr.autoGenerated && <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">AUTO-ALERT</span>}
                        </div>
                        <StatusBadge status={pr.status} />
                      </div>
                      <div className="text-slate-500">{pr.branch.name} • By {pr.requestedBy.name} • {formatDate(pr.createdAt)}</div>
                      <div className="space-y-1">
                        {pr.items.map((i: any) => (
                          <div key={i.id} className="flex justify-between text-slate-700">
                            <span>{i.rawMaterial.name}</span>
                            <span className="font-medium">Req: {Number(i.requestedQty)} {i.unit}</span>
                          </div>
                        ))}
                      </div>
                      {pr.status === "OPEN" && canEdit && (
                        <button type="button" onClick={() => openPoFromPr(pr)} className="px-2.5 py-1 rounded bg-orange-600 text-white font-semibold hover:bg-orange-700">
                          Convert to Purchase Order
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === "pos" && (
            <div className="space-y-3">
              {canEdit && (
                <button type="button" onClick={() => setShowPoModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold">
                  <Plus className="w-3.5 h-3.5" /><span>Custom Purchase Order</span>
                </button>
              )}
              <DataTable
                data={data.purchaseOrders}
                searchPlaceholder="Search PO number, supplier, branch..."
                searchFilter={(r: any, q) =>
                  r.poNumber.toLowerCase().includes(q) ||
                  r.supplier.name.toLowerCase().includes(q) ||
                  r.branch.name.toLowerCase().includes(q)
                }
                columns={[
                  { key: "po", header: "PO Number", render: (r: any) => <div className="font-bold text-slate-900">{r.poNumber}<div className="text-[11px] font-normal text-slate-500">{formatDate(r.orderDate)}</div></div> },
                  { key: "sup", header: "Supplier & Branch", render: (r: any) => <div><div className="font-medium">{r.supplier.name}</div><div className="text-xs text-slate-500">{r.branch.name}</div></div> },
                  { key: "items", header: "Items", render: (r: any) => <div className="text-xs space-y-0.5">{r.items.map((i: any) => <div key={i.id}>{i.rawMaterial.name}: {Number(i.receivedQty)}/{Number(i.orderedQty)} {i.rawMaterial.unit}</div>)}</div> },
                  { key: "tot", header: "Amount & GST", render: (r: any) => <div><div className="font-bold">{formatCurrency(r.totalAmount)}</div><div className="text-[11px] text-slate-500">Paid: {formatCurrency(r.paidAmount)}</div></div> },
                  { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
                  {
                    key: "act",
                    header: "Actions",
                    render: (r: any) => (
                      <div className="flex flex-wrap gap-1.5">
                        {r.status === "PENDING_APPROVAL" && hasPermission(user, "PURCHASE", "canApprove") && (
                          <button type="button" onClick={() => apiPost({ action: "APPROVE_PO", poId: r.id })} className="px-2 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">Approve</button>
                        )}
                        {["APPROVED", "PARTIALLY_RECEIVED"].includes(r.status) && canEdit && (
                          <button type="button" onClick={() => openGrnForPo(r)} className="px-2 py-1 rounded bg-orange-600 text-white text-xs font-semibold">Receive GRN</button>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {tab === "grns" && (
            <DataTable
              data={data.goodsReceipts}
              searchPlaceholder="Search GRN or invoice no..."
              searchFilter={(r: any, q) => r.grnNumber.toLowerCase().includes(q) || r.supplierInvoiceNo.toLowerCase().includes(q)}
              columns={[
                { key: "grn", header: "GRN Number", render: (r: any) => <div className="font-bold">{r.grnNumber}<div className="text-[11px] font-normal text-slate-500">{formatDate(r.receivedAt)}</div></div> },
                { key: "po", header: "PO & Supplier", render: (r: any) => <div><div>{r.purchaseOrder.poNumber}</div><div className="text-xs text-slate-500">{r.purchaseOrder.supplier.name}</div></div> },
                { key: "inv", header: "Supplier Invoice", render: (r: any) => <div><div>{r.supplierInvoiceNo}</div>{r.invoiceAttachmentUrl && <a href={r.invoiceAttachmentUrl} target="_blank" className="text-xs text-orange-600 underline">View Invoice</a>}</div> },
                { key: "qc", header: "QC Status", render: (r: any) => <StatusBadge status={r.qualityStatus} /> },
                { key: "amt", header: "Accepted Value", render: (r: any) => <span className="font-bold">{formatCurrency(r.totalReceivedAmount)}</span> },
              ]}
            />
          )}

          {tab === "suppliers" && (
            <div className="space-y-6">
              <DataTable
                data={data.suppliers}
                searchPlaceholder="Search supplier..."
                searchFilter={(r: any, q) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)}
                columns={[
                  { key: "code", header: "Code", render: (r: any) => <span className="font-mono text-xs font-bold">{r.code}</span> },
                  { key: "name", header: "Supplier", render: (r: any) => <div><div className="font-semibold">{r.name}</div><div className="text-xs text-slate-500">{r.contactPerson} • {r.phone}</div></div> },
                  { key: "gst", header: "GSTIN", render: (r: any) => <span className="text-xs">{r.gstin || "Unregistered"}</span> },
                  { key: "qc", header: "Rating", render: (r: any) => <span className="font-semibold">{r.qualityRating} / 5</span> },
                  { key: "bal", header: "Outstanding Payable", render: (r: any) => <span className={`font-bold ${r.outstandingBalance > 0 ? "text-rose-700" : "text-emerald-700"}`}>{formatCurrency(r.outstandingBalance)}</span> },
                ]}
              />

              <DataTable
                data={data.supplierPayments}
                columns={[
                  { key: "pay", header: "Payment No", render: (r: any) => <span className="font-bold">{r.paymentNumber}</span> },
                  { key: "sup", header: "Supplier", render: (r: any) => r.supplier.name },
                  { key: "mode", header: "Mode", render: (r: any) => <StatusBadge status={r.paymentMode} /> },
                  { key: "ref", header: "Ref", render: (r: any) => r.referenceNo || "—" },
                  { key: "amt", header: "Amount", render: (r: any) => <span className="font-bold text-emerald-700">{formatCurrency(r.amount)}</span> },
                  { key: "dt", header: "Date", render: (r: any) => formatDate(r.paymentDate) },
                ]}
              />
            </div>
          )}

          {tab === "returns" && (
            <DataTable
              data={data.purchaseReturns}
              columns={[
                { key: "ret", header: "Return / Debit Note", render: (r: any) => <div><div className="font-bold">{r.returnNumber}</div><div className="text-xs text-slate-500">DN: {r.debitNoteNo}</div></div> },
                { key: "sup", header: "Supplier", render: (r: any) => r.supplier.name },
                { key: "rm", header: "Material", render: (r: any) => `${r.rawMaterial.name} (${Number(r.returnQty)} ${r.rawMaterial.unit})` },
                { key: "tot", header: "Credit Value", render: (r: any) => formatCurrency(r.totalAmount) },
                { key: "reason", header: "Reason", render: (r: any) => r.reason },
              ]}
            />
          )}
        </>
      )}

      {/* Supplier Modal */}
      <Modal open={showSupplierModal} onClose={() => setShowSupplierModal(false)} title="Register New Supplier">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); apiPost({ action: "CREATE_SUPPLIER", ...supForm }, () => setShowSupplierModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Supplier Company Name" required>
              <input required value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Contact Person" required>
              <input required value={supForm.contactPerson} onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Phone Number" required>
              <input required value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Email (Optional)">
              <input value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="GSTIN (Optional)">
              <input value={supForm.gstin} onChange={(e) => setSupForm({ ...supForm, gstin: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Credit Payment Terms (Days)">
              <input type="number" value={supForm.paymentTermsDays} onChange={(e) => setSupForm({ ...supForm, paymentTermsDays: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Supplier Address" required>
            <input required value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save Supplier</button>
        </form>
      </Modal>

      {/* Add / Edit Material Modal */}
      <Modal open={showMaterialModal} onClose={() => setShowMaterialModal(false)} title={editingMatId ? "Edit Raw Material Price & Target" : "Add Raw Material Master"}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (editingMatId) {
              apiPost(
                { action: "UPDATE_MATERIAL", id: editingMatId, ...matForm },
                () => setShowMaterialModal(false),
                `Updated "${matForm.name}" in Database.`
              );
            } else {
              apiPost(
                { action: "CREATE_MATERIAL", ...matForm },
                () => setShowMaterialModal(false),
                `Added "${matForm.name}" to Purchase & Stock.`
              );
            }
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            {!editingMatId && (
              <FormField label="Material Code (SKU)" required hint="e.g. RM-RAVA-01">
                <input required value={matForm.sku} onChange={(e) => setMatForm({ ...matForm, sku: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
            )}
            <FormField label="Material Name" required>
              <input required value={matForm.name} onChange={(e) => setMatForm({ ...matForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Category" required>
              <select value={matForm.category} onChange={(e) => setMatForm({ ...matForm, category: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["GRAINS", "PULSES", "SPICES", "OIL_GHEE", "VEGETABLES", "PACKAGING", "OTHER"].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </FormField>
            <FormField label="Unit of Measure" required hint="kg / litre / pcs">
              <input required value={matForm.unit} onChange={(e) => setMatForm({ ...matForm, unit: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Single Unit Price (₹)" required hint="Rate per 1 unit">
              <input required type="number" step="0.01" value={matForm.standardCost} onChange={(e) => setMatForm({ ...matForm, standardCost: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Full Target Stock" required hint="Used for 30% Orange / 20% Red alerts">
              <input required type="number" step="0.01" value={matForm.reorderQty} onChange={(e) => setMatForm({ ...matForm, reorderQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Minimum Safe Level" required>
              <input required type="number" step="0.01" value={matForm.minStockLevel} onChange={(e) => setMatForm({ ...matForm, minStockLevel: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="GST Tax Rate (%)">
              <input type="number" step="0.01" value={matForm.gstRate} onChange={(e) => setMatForm({ ...matForm, gstRate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2 rounded-lg bg-orange-600 text-white font-semibold text-sm">
            {editingMatId ? "Save Material Changes" : "Create Raw Material"}
          </button>
        </form>
      </Modal>

      {/* PO Modal */}
      <Modal open={showPoModal} onClose={() => setShowPoModal(false)} title="Create Purchase Order (PO)">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); apiPost({ action: "CREATE_PO", ...poForm }, () => setShowPoModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Select Supplier" required>
              <select required value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Supplier...</option>
                {(data?.suppliers ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </FormField>
            <FormField label="Delivery Location" required>
              <select required value={poForm.branchId} onChange={(e) => setPoForm({ ...poForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
          </div>
          <div className="space-y-2">
            {poForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-2">
                <FormField label={idx === 0 ? "Material" : undefined} required>
                  <select required value={item.rawMaterialId} onChange={(e) => {
                    const rm = data?.rawMaterials?.find((m: any) => m.id === e.target.value);
                    const next = [...poForm.items];
                    next[idx] = { ...next[idx], rawMaterialId: e.target.value, unitPrice: rm ? String(rm.standardCost) : next[idx].unitPrice };
                    setPoForm({ ...poForm, items: next });
                  }} className="w-full px-2.5 py-2 border rounded-lg text-sm">
                    <option value="">Select Material...</option>
                    {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name} ({rm.unit})</option>)}
                  </select>
                </FormField>
                <FormField label={idx === 0 ? "Order Qty" : undefined} required>
                  <input required type="number" step="0.01" value={item.orderedQty} onChange={(e) => { const next = [...poForm.items]; next[idx].orderedQty = e.target.value; setPoForm({ ...poForm, items: next }); }} className="w-full px-2.5 py-2 border rounded-lg text-sm" />
                </FormField>
                <FormField label={idx === 0 ? "Unit Price (₹)" : undefined} required>
                  <input required type="number" step="0.01" value={item.unitPrice} onChange={(e) => { const next = [...poForm.items]; next[idx].unitPrice = e.target.value; setPoForm({ ...poForm, items: next }); }} className="w-full px-2.5 py-2 border rounded-lg text-sm" />
                </FormField>
              </div>
            ))}
            <button type="button" onClick={() => setPoForm({ ...poForm, items: [...poForm.items, { rawMaterialId: "", orderedQty: "50", unitPrice: "50" }] })} className="text-xs font-semibold text-orange-600">+ Add Line Item</button>
          </div>
          <FormField label="Order Notes">
            <input value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={poForm.autoApprove} onChange={(e) => setPoForm({ ...poForm, autoApprove: e.target.checked })} />
            Approve immediately
          </label>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Create Purchase Order</button>
        </form>
      </Modal>

      {/* GRN Modal */}
      <Modal open={showGrnModal} onClose={() => setShowGrnModal(false)} title="Receive Goods & Verify Quality / Quantity (GRN)" maxWidth="max-w-3xl">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); apiPost({ action: "RECEIVE_GRN", ...grnForm }, () => setShowGrnModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Supplier Invoice Number" required>
              <input required value={grnForm.supplierInvoiceNo} onChange={(e) => setGrnForm({ ...grnForm, supplierInvoiceNo: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Incoming Quality Check Status">
              <select value={grnForm.qualityStatus} onChange={(e) => setGrnForm({ ...grnForm, qualityStatus: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="PASS">Quality PASS</option>
                <option value="CONDITIONAL_PASS">CONDITIONAL PASS</option>
                <option value="FAIL">Quality FAIL</option>
              </select>
            </FormField>
          </div>
          <div className="flex items-center gap-3 p-3 border border-dashed rounded-lg bg-slate-50 text-xs">
            <FileUp className="w-4 h-4 text-orange-600" />
            <span className="font-medium">Upload Supplier Invoice (PDF/Image):</span>
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={handleInvoiceUpload} className="text-xs" />
            {grnForm.invoiceAttachmentUrl && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
          </div>
          <div className="space-y-2">
            {grnForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-5 gap-2 items-end text-xs p-2 border rounded-lg">
                <div className="col-span-2 font-semibold pb-1.5">{item.name} ({item.orderedQty} {item.unit} ordered)</div>
                <FormField label={idx === 0 ? "Received Qty" : undefined}>
                  <input type="number" step="0.01" value={item.receivedQty} onChange={(e) => { const n = [...grnForm.items]; n[idx].receivedQty = e.target.value; setGrnForm({ ...grnForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
                <FormField label={idx === 0 ? "Accepted Qty" : undefined}>
                  <input type="number" step="0.01" value={item.acceptedQty} onChange={(e) => { const n = [...grnForm.items]; n[idx].acceptedQty = e.target.value; setGrnForm({ ...grnForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
                <FormField label={idx === 0 ? "Batch No (Optional)" : undefined}>
                  <input value={item.batchNo} onChange={(e) => { const n = [...grnForm.items]; n[idx].batchNo = e.target.value; setGrnForm({ ...grnForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
              </div>
            ))}
          </div>
          <FormField label="Quality Inspection Notes">
            <input value={grnForm.qualityNotes} onChange={(e) => setGrnForm({ ...grnForm, qualityNotes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-emerald-600 text-white font-semibold text-sm">Confirm GRN & Update Raw Material Inventory</button>
        </form>
      </Modal>

      {/* Supplier Payment Modal */}
      <Modal open={showPayModal} onClose={() => setShowPayModal(false)} title="Record Supplier Payment">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); apiPost({ action: "RECORD_SUPPLIER_PAYMENT", ...payForm }, () => setShowPayModal(false)); }}>
          <FormField label="Select Supplier" required>
            <select required value={payForm.supplierId} onChange={(e) => setPayForm({ ...payForm, supplierId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              <option value="">Select Supplier...</option>
              {(data?.suppliers ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name} (Due: {formatCurrency(s.outstandingBalance)})</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Payment Amount (₹)" required>
              <input required type="number" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Payment Mode">
              <select value={payForm.paymentMode} onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["BANK_TRANSFER", "UPI", "CASH", "CHEQUE", "CARD"].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="UTR / Cheque / UPI Reference No">
            <input value={payForm.referenceNo} onChange={(e) => setPayForm({ ...payForm, referenceNo: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Record Payment</button>
        </form>
      </Modal>

      {/* Purchase Return Modal */}
      <Modal open={showReturnModal} onClose={() => setShowReturnModal(false)} title="Record Purchase Return & Debit Note">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); apiPost({ action: "CREATE_PURCHASE_RETURN", ...retForm }, () => setShowReturnModal(false)); }}>
          <FormField label="Select Supplier" required>
            <select required value={retForm.supplierId} onChange={(e) => setRetForm({ ...retForm, supplierId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              <option value="">Select Supplier...</option>
              {(data?.suppliers ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Return From Location" required>
              <select required value={retForm.branchId} onChange={(e) => setRetForm({ ...retForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Raw Material" required>
              <select required value={retForm.rawMaterialId} onChange={(e) => setRetForm({ ...retForm, rawMaterialId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Raw Material...</option>
                {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name}</option>)}
              </select>
            </FormField>
            <FormField label="Return Quantity" required>
              <input required type="number" step="0.01" value={retForm.returnQty} onChange={(e) => setRetForm({ ...retForm, returnQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Unit Price (₹)" required>
              <input required type="number" step="0.01" value={retForm.unitPrice} onChange={(e) => setRetForm({ ...retForm, unitPrice: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Return Reason" required hint="e.g. Damaged / Moisture / Spoiled">
            <input required value={retForm.reason} onChange={(e) => setRetForm({ ...retForm, reason: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-rose-600 text-white font-semibold text-sm">Issue Return & Deduct Stock</button>
        </form>
      </Modal>
    </div>
  );
}
