"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, Thermometer, Sparkles, Wrench } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "checks" | "temperature" | "cleaning" | "equipment";

export default function QualityPage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("checks");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showQcModal, setShowQcModal] = useState(false);
  const [showTempModal, setShowTempModal] = useState(false);
  const [showCleanModal, setShowCleanModal] = useState(false);
  const [showEqModal, setShowEqModal] = useState(false);

  const [qcForm, setQcForm] = useState({ branchId: user.branchId || "", checkType: "FOOD_HYGIENE", supplierId: "", batchNo: "", checklistScore: "95", status: "PASS", findings: "" });
  const [tempForm, setTempForm] = useState({ branchId: user.branchId || "", equipmentName: "Walk-In Batter Cold Room #1", targetMinC: "2", targetMaxC: "5", recordedTempC: "3.8" });
  const [cleanForm, setCleanForm] = useState({ branchId: user.branchId || "", areaName: "", frequency: "DAILY", scheduledDate: new Date().toISOString().slice(0, 10), assignedEmployeeName: "" });
  const [eqForm, setEqForm] = useState({ branchId: user.branchId || "", equipmentName: "", maintenanceType: "PREVENTIVE", nextServiceDue: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10), cost: "1500", status: "OK", vendorName: "" });

  const load = useCallback(async () => {
    const res = await fetch("/api/quality");
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.branches?.length && !qcForm.branchId) {
        const bId = user.branchId || json.branches[0].id;
        setQcForm((f) => ({ ...f, branchId: bId }));
        setTempForm((f) => ({ ...f, branchId: bId }));
        setCleanForm((f) => ({ ...f, branchId: bId }));
        setEqForm((f) => ({ ...f, branchId: bId }));
      }
    }
  }, [qcForm.branchId, user.branchId]);

  useEffect(() => {
    load();
  }, [load]);

  async function postAction(payload: Record<string, unknown>, close?: () => void) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/quality", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Quality log failed");
      return;
    }
    setMsg("Food safety & quality record saved.");
    close?.();
    load();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Module 9 — Quality & Food Safety Management"
        subtitle="Raw Material QC, Hygiene Checklists, Storage Temperature Logs, Cleaning Schedule & Equipment Maintenance"
        actions={
          hasPermission(user, "QUALITY", "canCreate") && (
            <>
              <button type="button" onClick={() => setShowQcModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" /><span>Quality Inspection</span>
              </button>
              <button type="button" onClick={() => setShowTempModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border bg-white text-slate-700 text-xs font-semibold">
                <Thermometer className="w-3.5 h-3.5" /><span>Log Storage Temp</span>
              </button>
              <button type="button" onClick={() => setShowCleanModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border bg-white text-slate-700 text-xs font-semibold">
                <Sparkles className="w-3.5 h-3.5" /><span>Add Cleaning Task</span>
              </button>
              <button type="button" onClick={() => setShowEqModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                <Wrench className="w-3.5 h-3.5" /><span>Equipment Service</span>
              </button>
            </>
          )
        }
      />

      {msg && <AlertBanner title="Saved" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "checks", label: `Inspection Checklists (${data?.checks?.length ?? 0})` },
          { key: "temperature", label: `Storage Temperatures (${data?.tempLogs?.length ?? 0})` },
          { key: "cleaning", label: `Cleaning Schedule (${data?.cleaningSchedules?.length ?? 0})` },
          { key: "equipment", label: `Equipment Maintenance (${data?.equipment?.length ?? 0})` },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key as Tab)} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {data && tab === "checks" && (
        <DataTable
          data={data.checks}
          searchPlaceholder="Search QC check, findings, branch..."
          searchFilter={(r: any, q) => r.findings.toLowerCase().includes(q) || r.checkType.toLowerCase().includes(q) || r.branch.name.toLowerCase().includes(q)}
          columns={[
            { key: "no", header: "Check No", render: (r: any) => <div><div className="font-mono font-bold">{r.checkNumber}</div><div className="text-[11px] text-slate-500">{formatDateTime(r.checkedAt)}</div></div> },
            { key: "br", header: "Branch & Type", render: (r: any) => <div><div className="font-semibold">{r.branch.name}</div><div className="text-xs text-slate-500">{r.checkType.replace(/_/g, " ")}</div></div> },
            { key: "sc", header: "Score", render: (r: any) => <span className="font-bold">{r.checklistScore} / 100</span> },
            { key: "fn", header: "Findings", render: (r: any) => r.findings },
            { key: "by", header: "Inspector", render: (r: any) => r.checkedBy.name },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {data && tab === "temperature" && (
        <DataTable
          data={data.tempLogs}
          columns={[
            { key: "dt", header: "Logged At", render: (r: any) => formatDateTime(r.recordedAt) },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "eq", header: "Storage Unit / Fridge", render: (r: any) => r.equipmentName },
            { key: "rng", header: "Target Range", render: (r: any) => `${Number(r.targetMinC)}°C – ${Number(r.targetMaxC)}°C` },
            { key: "rec", header: "Recorded Temp", render: (r: any) => <span className="font-bold">{Number(r.recordedTempC)}°C</span> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {data && tab === "cleaning" && (
        <DataTable
          data={data.cleaningSchedules}
          columns={[
            { key: "dt", header: "Scheduled", render: (r: any) => formatDate(r.scheduledDate) },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "ar", header: "Area", render: (r: any) => <div><div className="font-semibold">{r.areaName}</div><div className="text-xs text-slate-500">{r.frequency}</div></div> },
            { key: "as", header: "Assigned Staff", render: (r: any) => r.assignedEmployeeName },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
            {
              key: "act",
              header: "Complete",
              render: (r: any) =>
                r.status !== "COMPLETED" ? (
                  <button type="button" onClick={() => postAction({ action: "COMPLETE_CLEANING", id: r.id })} className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">Mark Done</button>
                ) : (
                  <span className="text-xs text-emerald-700">Verified</span>
                ),
            },
          ]}
        />
      )}

      {data && tab === "equipment" && (
        <DataTable
          data={data.equipment}
          columns={[
            { key: "cd", header: "Code", render: (r: any) => <span className="font-mono font-bold">{r.equipmentCode}</span> },
            { key: "nm", header: "Equipment", render: (r: any) => <div><div className="font-semibold">{r.equipmentName}</div><div className="text-xs text-slate-500">{r.branch.name} • {r.maintenanceType}</div></div> },
            { key: "due", header: "Next Service", render: (r: any) => formatDate(r.nextServiceDue) },
            { key: "cost", header: "Service Cost", render: (r: any) => formatCurrency(r.cost) },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {/* QC Modal */}
      <Modal open={showQcModal} onClose={() => setShowQcModal(false)} title="Log Quality Inspection Checklist">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "LOG_QUALITY_CHECK", ...qcForm }, () => setShowQcModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch / Kitchen" required>
              <select required value={qcForm.branchId} onChange={(e) => setQcForm({ ...qcForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Inspection Type" required>
              <select value={qcForm.checkType} onChange={(e) => setQcForm({ ...qcForm, checkType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["FOOD_HYGIENE", "RAW_MATERIAL_QC", "FERMENTATION_QC", "SUPPLIER_QC", "PACKAGING_QC", "FINAL_INSPECTION"].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </FormField>
            <FormField label="Checklist Score (0-100)" required>
              <input required type="number" min="0" max="100" value={qcForm.checklistScore} onChange={(e) => setQcForm({ ...qcForm, checklistScore: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Result Status" required>
              <select value={qcForm.status} onChange={(e) => setQcForm({ ...qcForm, status: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="PASS">PASS</option>
                <option value="CONDITIONAL_PASS">CONDITIONAL PASS</option>
                <option value="FAIL">FAIL</option>
              </select>
            </FormField>
          </div>
          <FormField label="Inspection Findings & Hygiene Observations" required>
            <textarea required value={qcForm.findings} onChange={(e) => setQcForm({ ...qcForm, findings: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save QC Record</button>
        </form>
      </Modal>

      {/* Temp Modal */}
      <Modal open={showTempModal} onClose={() => setShowTempModal(false)} title="Log Cold Storage / Chiller Temperature">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "LOG_TEMPERATURE", ...tempForm }, () => setShowTempModal(false)); }}>
          <FormField label="Branch / Kitchen" required>
            <select required value={tempForm.branchId} onChange={(e) => setTempForm({ ...tempForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </FormField>
          <FormField label="Fridge / Cold Room Name" required>
            <input required value={tempForm.equipmentName} onChange={(e) => setTempForm({ ...tempForm, equipmentName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Min Target (°C)" required>
              <input required type="number" step="0.1" value={tempForm.targetMinC} onChange={(e) => setTempForm({ ...tempForm, targetMinC: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Max Target (°C)" required>
              <input required type="number" step="0.1" value={tempForm.targetMaxC} onChange={(e) => setTempForm({ ...tempForm, targetMaxC: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Actual Temp (°C)" required>
              <input required type="number" step="0.1" value={tempForm.recordedTempC} onChange={(e) => setTempForm({ ...tempForm, recordedTempC: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Record Temperature</button>
        </form>
      </Modal>

      {/* Cleaning Modal */}
      <Modal open={showCleanModal} onClose={() => setShowCleanModal(false)} title="Schedule Cleaning & Sanitization">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "ADD_CLEANING_TASK", ...cleanForm }, () => setShowCleanModal(false)); }}>
          <FormField label="Branch / Kitchen" required>
            <select required value={cleanForm.branchId} onChange={(e) => setCleanForm({ ...cleanForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </FormField>
          <FormField label="Area Name" required hint="e.g. Steamer & Chutney Counter">
            <input required value={cleanForm.areaName} onChange={(e) => setCleanForm({ ...cleanForm, areaName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Cleaning Frequency" required>
              <select value={cleanForm.frequency} onChange={(e) => setCleanForm({ ...cleanForm, frequency: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["DAILY", "WEEKLY", "DEEP_CLEAN"].map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </FormField>
            <FormField label="Scheduled Date" required>
              <input required type="date" value={cleanForm.scheduledDate} onChange={(e) => setCleanForm({ ...cleanForm, scheduledDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Assigned Employee Name" required>
            <input required value={cleanForm.assignedEmployeeName} onChange={(e) => setCleanForm({ ...cleanForm, assignedEmployeeName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Add Cleaning Task</button>
        </form>
      </Modal>

      {/* Equipment Modal */}
      <Modal open={showEqModal} onClose={() => setShowEqModal(false)} title="Log Kitchen Equipment Maintenance">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "ADD_EQUIPMENT", ...eqForm }, () => setShowEqModal(false)); }}>
          <FormField label="Branch / Kitchen" required>
            <select required value={eqForm.branchId} onChange={(e) => setEqForm({ ...eqForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </FormField>
          <FormField label="Equipment Name" required>
            <input required value={eqForm.equipmentName} onChange={(e) => setEqForm({ ...eqForm, equipmentName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Maintenance Type" required>
              <select value={eqForm.maintenanceType} onChange={(e) => setEqForm({ ...eqForm, maintenanceType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["PREVENTIVE", "BREAKDOWN", "CALIBRATION"].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </FormField>
            <FormField label="Next Service Due Date" required>
              <input required type="date" value={eqForm.nextServiceDue} onChange={(e) => setEqForm({ ...eqForm, nextServiceDue: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Maintenance Cost (₹)">
              <input type="number" value={eqForm.cost} onChange={(e) => setEqForm({ ...eqForm, cost: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Service Vendor Name">
              <input value={eqForm.vendorName} onChange={(e) => setEqForm({ ...eqForm, vendorName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Save Equipment Record</button>
        </form>
      </Modal>
    </div>
  );
}
