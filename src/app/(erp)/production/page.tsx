"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Factory, Plus, Clock, Thermometer, Pencil, Trash2 } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "batches" | "recipes" | "fermentation";

export default function ProductionPage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("batches");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showProdModal, setShowProdModal] = useState(false);
  const [showRecipeModal, setShowRecipeModal] = useState(false);
  const [editingRecipeId, setEditingRecipeId] = useState<string | null>(null);
  const [showFermModal, setShowFermModal] = useState(false);

  const [prodForm, setProdForm] = useState({
    recipeId: "",
    plannedQty: "100",
    actualProducedQty: "98",
    wastageQty: "2",
    prepDurationMinutes: "60",
    packagingStatus: "PACKED",
    packedQty: "98",
    qualityStatus: "PASS",
    branchRequestId: "",
    notes: "",
  });

  const [recipeForm, setRecipeForm] = useState({
    productId: "",
    name: "",
    standardYieldQty: "100",
    yieldUnit: "kg",
    targetPrepMinutes: "45",
    targetFermentationHours: "8",
    instructions: "",
    ingredients: [{ rawMaterialId: "", quantityRequired: "10", unit: "kg" }],
  });

  const [fermForm, setFermForm] = useState({
    productionBatchId: "",
    tankOrVesselNo: "SS-TANK-01",
    startTime: new Date().toISOString().slice(0, 16),
    ambientTempC: "29.0",
    batterTempC: "30.0",
    phStart: "6.1",
    phEnd: "4.5",
    riseRatio: "2.1x",
    aromaTextureStatus: "OPTIMAL",
    notes: "",
  });

  const load = useCallback(async () => {
    const res = await fetch("/api/production");
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.recipes?.length && !prodForm.recipeId) {
        setProdForm((f) => ({
          ...f,
          recipeId: json.recipes[0].id,
          plannedQty: String(json.recipes[0].standardYieldQty),
          actualProducedQty: String(json.recipes[0].standardYieldQty),
          packedQty: String(json.recipes[0].standardYieldQty),
          prepDurationMinutes: String(json.recipes[0].targetPrepMinutes),
        }));
      }
    }
  }, [prodForm.recipeId]);

  useEffect(() => {
    load();
  }, [load]);

  const selectedRecipe = data?.recipes?.find((r: any) => r.id === prodForm.recipeId);
  const scaleFactor = selectedRecipe
    ? Number(prodForm.plannedQty || 0) / Number(selectedRecipe.standardYieldQty || 1)
    : 1;

  async function apiPost(payload: Record<string, unknown>, close?: () => void) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/production", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Production error");
      return;
    }
    setMsg("Production & Recipe changes saved cleanly.");
    close?.();
    load();
  }

  function openNewRecipe() {
    setEditingRecipeId(null);
    setRecipeForm({
      productId: data?.products?.[0]?.id || "",
      name: "",
      standardYieldQty: "100",
      yieldUnit: "kg",
      targetPrepMinutes: "45",
      targetFermentationHours: "8",
      instructions: "",
      ingredients: [{ rawMaterialId: "", quantityRequired: "10", unit: "kg" }],
    });
    setShowRecipeModal(true);
  }

  function openEditRecipe(r: any) {
    setEditingRecipeId(r.id);
    setRecipeForm({
      productId: r.productId,
      name: r.name,
      standardYieldQty: String(r.standardYieldQty),
      yieldUnit: r.yieldUnit,
      targetPrepMinutes: String(r.targetPrepMinutes),
      targetFermentationHours: String(r.targetFermentationHours),
      instructions: r.instructions || "",
      ingredients: (r.ingredients ?? []).map((i: any) => ({
        rawMaterialId: i.rawMaterialId,
        quantityRequired: String(i.quantityRequired),
        unit: i.unit,
      })),
    });
    setShowRecipeModal(true);
  }

  async function deleteRecipe(r: any) {
    if (!window.confirm(`Remove recipe "${r.name}"?`)) return;
    await apiPost({ action: "DELETE_RECIPE", id: r.id });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Kitchen & Batter Production"
        subtitle="Standardized Recipes (Add/Edit/Delete), Ingredient Cost Calculator, Prep Time & Fermentation"
        actions={
          hasPermission(user, "PRODUCTION", "canCreate") && (
            <>
              <button type="button" onClick={() => setShowProdModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700">
                <Factory className="w-3.5 h-3.5" /><span>New Production Batch</span>
              </button>
              <button type="button" onClick={() => setShowFermModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50">
                <Thermometer className="w-3.5 h-3.5" /><span>Log Fermentation</span>
              </button>
              <button type="button" onClick={openNewRecipe} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800">
                <Plus className="w-3.5 h-3.5" /><span>New Recipe</span>
              </button>
            </>
          )
        }
      />

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "batches", label: `Production Batches (${data?.batches?.length ?? 0})` },
          { key: "recipes", label: `Standardized Recipes (${data?.recipes?.length ?? 0})` },
          { key: "fermentation", label: "Batter Fermentation Logs" },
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

      {data && tab === "batches" && (
        <DataTable
          data={data.batches}
          searchPlaceholder="Search batch no or product..."
          searchFilter={(r: any, q) =>
            r.batchNo.toLowerCase().includes(q) || r.product.name.toLowerCase().includes(q)
          }
          columns={[
            { key: "b", header: "Batch No", render: (r: any) => <div><div className="font-mono font-bold text-slate-900">{r.batchNo}</div><div className="text-[11px] text-slate-500">{formatDateTime(r.productionDate)}</div></div> },
            { key: "p", header: "Product & Recipe", render: (r: any) => <div><div className="font-semibold">{r.product.name}</div><div className="text-xs text-slate-500">{r.recipe.name}</div></div> },
            { key: "q", header: "Yield & Waste", render: (r: any) => <div><span className="font-bold text-emerald-700">{Number(r.actualProducedQty)} {r.unit}</span> <span className="text-xs text-slate-500">(Plan {Number(r.plannedQty)}, Waste {Number(r.wastageQty)})</span></div> },
            { key: "prep", header: "Prep Time & Packing", render: (r: any) => <div className="text-xs"><div className="inline-flex items-center gap-1"><Clock className="w-3 h-3 text-slate-400" /> {r.prepDurationMinutes ?? 0} mins</div><div className="text-slate-500">Pack: {r.packagingStatus} ({Number(r.packedQty)} {r.unit})</div></div> },
            { key: "cost", header: "Costing", render: (r: any) => <div><div className="font-bold">{formatCurrency(r.totalRawMaterialCost)}</div><div className="text-[11px] text-slate-500">{formatCurrency(r.unitProductionCost)} / {r.unit}</div></div> },
            { key: "qc", header: "QC Status", render: (r: any) => <StatusBadge status={r.qualityStatus} /> },
          ]}
        />
      )}

      {data && tab === "recipes" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {data.recipes.map((r: any) => (
            <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-orange-600 font-bold">{r.code}</div>
                  <h3 className="text-base font-bold text-slate-900">{r.name}</h3>
                  <p className="text-xs text-slate-500">
                    Standard Yield: <strong>{r.standardYieldQty} {r.yieldUnit}</strong> • Prep: {r.targetPrepMinutes} mins • Ferment: {r.targetFermentationHours} hrs
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <div className="text-sm font-bold text-slate-900">{formatCurrency(r.estimatedUnitCost)} / {r.yieldUnit}</div>
                  {hasPermission(user, "PRODUCTION", "canCreate") && (
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => openEditRecipe(r)} className="inline-flex items-center gap-1 px-2 py-1 rounded border text-xs font-semibold hover:bg-slate-50">
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button type="button" onClick={() => deleteRecipe(r)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50">
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="border-t border-slate-100 pt-2 space-y-1 text-xs">
                {r.ingredients.map((ing: any) => (
                  <div key={ing.id} className="flex items-center justify-between">
                    <span className="text-slate-700">{ing.rawMaterial.name}</span>
                    <span className="font-medium">
                      {ing.quantityRequired} {ing.unit} <span className={ing.availableCkStock < ing.quantityRequired ? "text-rose-600" : "text-emerald-600"}>(CK Stock: {ing.availableCkStock})</span>
                    </span>
                  </div>
                ))}
              </div>
              {r.instructions && <p className="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-lg">{r.instructions}</p>}
            </div>
          ))}
        </div>
      )}

      {data && tab === "fermentation" && (
        <DataTable
          data={data.batches.flatMap((b: any) =>
            (b.fermentationRecords || []).map((f: any) => ({ ...f, batchNo: b.batchNo, productName: b.product.name }))
          )}
          columns={[
            { key: "b", header: "Production Batch", render: (r: any) => <div><div className="font-mono font-bold">{r.batchNo}</div><div className="text-xs text-slate-500">{r.productName}</div></div> },
            { key: "v", header: "Tank / Vessel", render: (r: any) => r.tankOrVesselNo },
            { key: "t", header: "Temps (Amb / Batter)", render: (r: any) => `${Number(r.ambientTempC)}°C / ${Number(r.batterTempC)}°C` },
            { key: "ph", header: "pH (Start -> End)", render: (r: any) => `${r.phStart ?? "-"} -> ${r.phEnd ?? "-"}` },
            { key: "rise", header: "Rise Ratio", render: (r: any) => <span className="font-bold">{r.riseRatio}</span> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.aromaTextureStatus} /> },
          ]}
        />
      )}

      {/* Production Batch Modal */}
      <Modal open={showProdModal} onClose={() => setShowProdModal(false)} title="Record Central Kitchen Production Batch" maxWidth="max-w-3xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            apiPost({ action: "CREATE_PRODUCTION_BATCH", ...prodForm }, () => setShowProdModal(false));
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Select Recipe" required>
              <select
                required
                value={prodForm.recipeId}
                onChange={(e) => {
                  const rec = data?.recipes?.find((r: any) => r.id === e.target.value);
                  setProdForm({
                    ...prodForm,
                    recipeId: e.target.value,
                    plannedQty: rec ? String(rec.standardYieldQty) : prodForm.plannedQty,
                    actualProducedQty: rec ? String(rec.standardYieldQty) : prodForm.actualProducedQty,
                    packedQty: rec ? String(rec.standardYieldQty) : prodForm.packedQty,
                    prepDurationMinutes: rec ? String(rec.targetPrepMinutes) : prodForm.prepDurationMinutes,
                  });
                }}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              >
                {(data?.recipes ?? []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </FormField>
            <FormField label="Link Branch Order" hint="Optional">
              <select value={prodForm.branchRequestId} onChange={(e) => setProdForm({ ...prodForm, branchRequestId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">General Central Kitchen Production</option>
                {(data?.openBranchRequests ?? []).map((req: any) => <option key={req.id} value={req.id}>{req.requestNumber} ({req.branch.name})</option>)}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <FormField label="Planned Qty" required>
              <input required type="number" step="0.01" value={prodForm.plannedQty} onChange={(e) => setProdForm({ ...prodForm, plannedQty: e.target.value, actualProducedQty: e.target.value, packedQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Actual Produced Qty" required>
              <input required type="number" step="0.01" value={prodForm.actualProducedQty} onChange={(e) => setProdForm({ ...prodForm, actualProducedQty: e.target.value, packedQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Prep Time (Minutes)" required>
              <input required type="number" value={prodForm.prepDurationMinutes} onChange={(e) => setProdForm({ ...prodForm, prepDurationMinutes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Wastage Qty">
              <input type="number" step="0.01" value={prodForm.wastageQty} onChange={(e) => setProdForm({ ...prodForm, wastageQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>

          {/* Live Ingredient Calculator + Purchase Cost -> 1 kg Production Cost */}
          {selectedRecipe && (() => {
            const totalEstPurchaseCost = selectedRecipe.ingredients.reduce(
              (s: number, ing: any) =>
                s + ing.quantityRequired * scaleFactor * (ing.standardCost ?? 0),
              0
            );
            const produced = Number(prodForm.actualProducedQty || prodForm.plannedQty || 1);
            const perUnitCost = produced > 0 ? totalEstPurchaseCost / produced : 0;
            return (
              <div className="p-3.5 rounded-lg bg-orange-50/70 border border-orange-200 text-xs space-y-2">
                <div className="font-bold text-orange-900">
                  Ingredient Quantity & Purchase Cost (Scaled {scaleFactor.toFixed(2)}x for {prodForm.plannedQty} {selectedRecipe.yieldUnit})
                </div>
                {selectedRecipe.ingredients.map((ing: any) => {
                  const req = Number((ing.quantityRequired * scaleFactor).toFixed(3));
                  const ok = ing.availableCkStock >= req;
                  const lineCost = req * (ing.standardCost ?? 0);
                  return (
                    <div key={ing.id} className="flex justify-between gap-2">
                      <span>
                        {ing.rawMaterial.name} <span className="text-slate-500">(@ {formatCurrency(ing.standardCost)}/{ing.unit})</span>
                      </span>
                      <span className={ok ? "text-emerald-800 font-semibold" : "text-rose-700 font-bold"}>
                        {req} {ing.unit} • {formatCurrency(lineCost)} (Stock: {ing.availableCkStock})
                      </span>
                    </div>
                  );
                })}
                <div className="border-t border-orange-200 pt-2 flex flex-wrap items-center justify-between gap-2 font-bold text-slate-900">
                  <span>Total Purchase Cost: {formatCurrency(totalEstPurchaseCost)}</span>
                  <span className="text-orange-800">
                    1 {selectedRecipe.yieldUnit} Production Cost: {formatCurrency(perUnitCost)} / {selectedRecipe.yieldUnit}
                  </span>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-3 gap-3">
            <FormField label="Packaging Status">
              <select value={prodForm.packagingStatus} onChange={(e) => setProdForm({ ...prodForm, packagingStatus: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="PACKED">PACKED</option>
                <option value="IN_PROGRESS">PACKING IN PROGRESS</option>
                <option value="PENDING">PENDING PACKING</option>
              </select>
            </FormField>
            <FormField label="Food Quality Status">
              <select value={prodForm.qualityStatus} onChange={(e) => setProdForm({ ...prodForm, qualityStatus: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="PASS">QC PASS</option>
                <option value="CONDITIONAL_PASS">CONDITIONAL PASS</option>
                <option value="FAIL">QC FAIL</option>
              </select>
            </FormField>
            <FormField label="Batch Notes" hint="Optional">
              <input placeholder="Notes" value={prodForm.notes} onChange={(e) => setProdForm({ ...prodForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">
            Execute Production (Deduct RM & Add Finished Goods)
          </button>
        </form>
      </Modal>

      {/* Labeled Create / Edit Recipe Modal */}
      <Modal open={showRecipeModal} onClose={() => setShowRecipeModal(false)} title={editingRecipeId ? "Edit Standardized Recipe" : "Create Standardized Recipe"} maxWidth="max-w-2xl">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            apiPost(
              editingRecipeId
                ? { action: "UPDATE_RECIPE", id: editingRecipeId, ...recipeForm }
                : { action: "CREATE_RECIPE", ...recipeForm },
              () => setShowRecipeModal(false)
            );
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Finished Product" required>
              <select required value={recipeForm.productId} onChange={(e) => setRecipeForm({ ...recipeForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Select Product...</option>
                {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
              </select>
            </FormField>
            <FormField label="Recipe Name" required>
              <input required placeholder="e.g. Classic Idli Batter 100kg" value={recipeForm.name} onChange={(e) => setRecipeForm({ ...recipeForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Standard Yield Quantity" hint="How much this recipe produces" required>
              <input required type="number" step="0.01" value={recipeForm.standardYieldQty} onChange={(e) => setRecipeForm({ ...recipeForm, standardYieldQty: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Yield Unit" hint="kg / litre / pack" required>
              <input required value={recipeForm.yieldUnit} onChange={(e) => setRecipeForm({ ...recipeForm, yieldUnit: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Target Prep Time (Minutes)" required>
              <input required type="number" value={recipeForm.targetPrepMinutes} onChange={(e) => setRecipeForm({ ...recipeForm, targetPrepMinutes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Target Fermentation (Hours)">
              <input type="number" step="0.5" value={recipeForm.targetFermentationHours} onChange={(e) => setRecipeForm({ ...recipeForm, targetFermentationHours: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <div className="space-y-2 border-t pt-2">
            <div className="text-xs font-bold text-slate-700">Recipe Ingredients (for Standard Yield above)</div>
            {recipeForm.ingredients.map((ing, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-5">
                  <FormField label={idx === 0 ? "Ingredient" : ""}>
                    <select required value={ing.rawMaterialId} onChange={(e) => {
                      const rm = data?.rawMaterials?.find((m: any) => m.id === e.target.value);
                      const n = [...recipeForm.ingredients];
                      n[idx] = { ...n[idx], rawMaterialId: e.target.value, unit: rm?.unit || n[idx].unit };
                      setRecipeForm({ ...recipeForm, ingredients: n });
                    }} className="w-full px-2 py-2 border rounded-lg text-sm">
                      <option value="">Raw Material...</option>
                      {(data?.rawMaterials ?? []).map((rm: any) => <option key={rm.id} value={rm.id}>{rm.name}</option>)}
                    </select>
                  </FormField>
                </div>
                <div className="col-span-3">
                  <FormField label={idx === 0 ? "Quantity" : ""}>
                    <input required type="number" step="0.001" value={ing.quantityRequired} onChange={(e) => { const n = [...recipeForm.ingredients]; n[idx].quantityRequired = e.target.value; setRecipeForm({ ...recipeForm, ingredients: n }); }} className="w-full px-2 py-2 border rounded-lg text-sm" />
                  </FormField>
                </div>
                <div className="col-span-3">
                  <FormField label={idx === 0 ? "Unit" : ""}>
                    <input required value={ing.unit} onChange={(e) => { const n = [...recipeForm.ingredients]; n[idx].unit = e.target.value; setRecipeForm({ ...recipeForm, ingredients: n }); }} className="w-full px-2 py-2 border rounded-lg text-sm" />
                  </FormField>
                </div>
                <div className="col-span-1">
                  {recipeForm.ingredients.length > 1 && (
                    <button type="button" onClick={() => setRecipeForm({ ...recipeForm, ingredients: recipeForm.ingredients.filter((_, i) => i !== idx) })} className="p-2 text-rose-600 hover:bg-rose-50 rounded"><Trash2 className="w-4 h-4" /></button>
                  )}
                </div>
              </div>
            ))}
            <button type="button" onClick={() => setRecipeForm({ ...recipeForm, ingredients: [...recipeForm.ingredients, { rawMaterialId: "", quantityRequired: "5", unit: "kg" }] })} className="text-xs font-semibold text-orange-600">+ Add Another Ingredient</button>
          </div>
          <FormField label="Preparation SOP / Instructions" hint="Optional">
            <textarea placeholder="Step-by-step instructions" value={recipeForm.instructions} onChange={(e) => setRecipeForm({ ...recipeForm, instructions: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">
            {editingRecipeId ? "Save Recipe Changes" : "Save Standardized Recipe"}
          </button>
        </form>
      </Modal>

      {/* Labeled Fermentation Modal */}
      <Modal open={showFermModal} onClose={() => setShowFermModal(false)} title="Log Batter Fermentation Record">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          apiPost({ action: "LOG_FERMENTATION", ...fermForm }, () => setShowFermModal(false));
        }}>
          <FormField label="Production Batch" required>
            <select required value={fermForm.productionBatchId} onChange={(e) => setFermForm({ ...fermForm, productionBatchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              <option value="">Select Production Batch...</option>
              {(data?.batches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.batchNo} — {b.product.name}</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Tank / Vessel Number" required>
              <input required value={fermForm.tankOrVesselNo} onChange={(e) => setFermForm({ ...fermForm, tankOrVesselNo: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Fermentation Start Time" required>
              <input required type="datetime-local" value={fermForm.startTime} onChange={(e) => setFermForm({ ...fermForm, startTime: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Room / Ambient Temp (°C)" required>
              <input required type="number" step="0.1" value={fermForm.ambientTempC} onChange={(e) => setFermForm({ ...fermForm, ambientTempC: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Batter Temp (°C)" required>
              <input required type="number" step="0.1" value={fermForm.batterTempC} onChange={(e) => setFermForm({ ...fermForm, batterTempC: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Rise Ratio" hint="e.g. 2.1x">
              <input value={fermForm.riseRatio} onChange={(e) => setFermForm({ ...fermForm, riseRatio: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Aroma & Texture Status">
              <select value={fermForm.aromaTextureStatus} onChange={(e) => setFermForm({ ...fermForm, aromaTextureStatus: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="OPTIMAL">OPTIMAL</option>
                <option value="UNDER_FERMENTED">UNDER FERMENTED</option>
                <option value="OVER_FERMENTED">OVER FERMENTED</option>
              </select>
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save Fermentation Log</button>
        </form>
      </Modal>
    </div>
  );
}
