"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Truck, CheckCircle2, PackageCheck, ArrowRight } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatDate, formatDateTime } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "requests" | "dispatches" | "receipts";

export default function BranchKitchenPage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("requests");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showReqModal, setShowReqModal] = useState(false);
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [showReceiveModal, setShowReceiveModal] = useState(false);

  const [reqForm, setReqForm] = useState({
    branchId: user.branchId || "",
    neededByDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    dailySalesNote: "",
    items: [{ productId: "", requestedQty: "50" }],
  });

  const [dispForm, setDispForm] = useState({
    requestId: "",
    toBranchId: "",
    vehicleNumber: "MH-12-TR-4489",
    driverName: "Mahesh Kale",
    driverPhone: "+91 98220 00012",
    notes: "Sealed chilled food crates",
    items: [] as { productId: string; productName: string; unit: string; dispatchedQty: string; packedCondition: string }[],
  });

  const [recvForm, setRecvForm] = useState({
    challanId: "",
    challanNumber: "",
    notes: "",
    items: [] as { productId: string; productName: string; batchNo: string; dispatchedQty: number; receivedGoodQty: string; damagedQty: string; missingQty: string; remarks: string }[],
  });

  const load = useCallback(async () => {
    const res = await fetch("/api/branch-kitchen");
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.branches?.length && !reqForm.branchId) {
        const outlet = json.branches.find((b: any) => b.type === "OUTLET");
        if (outlet) setReqForm((f) => ({ ...f, branchId: outlet.id }));
      }
    }
  }, [reqForm.branchId]);

  useEffect(() => {
    load();
  }, [load]);

  async function postAction(payload: Record<string, unknown>, close?: () => void) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/branch-kitchen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Action failed");
      return;
    }
    setMsg("Branch-to-Central-Kitchen step completed & inventory synced.");
    close?.();
    load();
  }

  function openDispatchFromRequest(reqRow: any) {
    setDispForm({
      requestId: reqRow.id,
      toBranchId: reqRow.branchId,
      vehicleNumber: "MH-12-TR-4489",
      driverName: "Mahesh Kale",
      driverPhone: "+91 98220 00012",
      notes: `Fulfilling ${reqRow.requestNumber}`,
      items: reqRow.items.map((i: any) => ({
        productId: i.productId,
        productName: i.product.name,
        unit: i.product.unit,
        dispatchedQty: String(i.approvedQty ?? i.requestedQty),
        packedCondition: "SEALED_CHILLED",
      })),
    });
    setShowDispatchModal(true);
  }

  function openReceiveForChallan(challan: any) {
    setRecvForm({
      challanId: challan.id,
      challanNumber: challan.challanNumber,
      notes: "",
      items: challan.items.map((i: any) => ({
        productId: i.productId,
        productName: i.product.name,
        batchNo: i.batchNo,
        dispatchedQty: Number(i.dispatchedQty),
        receivedGoodQty: String(i.dispatchedQty),
        damagedQty: "0",
        missingQty: "0",
        remarks: "",
      })),
    });
    setShowReceiveModal(true);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Module 4 — Branch to Central Kitchen Operations"
        subtitle="End-to-end 5-Stage Coordination: Outlet Request -> CK Approval -> Production & Packing -> Dispatch Challan -> Branch GRN"
        actions={
          hasPermission(user, "BRANCH_KITCHEN", "canCreate") && (
            <button type="button" onClick={() => setShowReqModal(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700">
              <Plus className="w-3.5 h-3.5" /><span>New Branch Stock Request</span>
            </button>
          )
        }
      />

      {/* 5-Stage Flowchart Banner matching handwritten Module 4 */}
      <div className="bg-white rounded-xl border border-orange-200 p-4 shadow-sm overflow-x-auto">
        <div className="flex items-center gap-2 min-w-[760px] text-xs">
          {[
            { n: "1", title: "Branch Outlet", sub: "Daily sales & stock request" },
            { n: "2", title: "Central Kitchen Order", sub: "Receive, verify & approve" },
            { n: "3", title: "Production & Packaging", sub: "Prepare, pack & seal" },
            { n: "4", title: "Dispatch & Delivery", sub: "Challan, vehicle & transit" },
            { n: "5", title: "Branch Goods Receive", sub: "Verify good/damaged & stock up" },
          ].map((s, i) => (
            <React.Fragment key={s.n}>
              <div className="flex-1 p-2.5 rounded-lg bg-orange-50/70 border border-orange-200">
                <div className="font-bold text-orange-800">{s.n}. {s.title}</div>
                <div className="text-[11px] text-slate-600">{s.sub}</div>
              </div>
              {i < 4 && <ArrowRight className="w-4 h-4 text-orange-400 shrink-0" />}
            </React.Fragment>
          ))}
        </div>
      </div>

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="flex gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "requests", label: `Branch Stock Requests (${data?.requests?.length ?? 0})` },
          { key: "dispatches", label: `Dispatch Challans (${data?.dispatches?.length ?? 0})` },
          { key: "receipts", label: `Branch Goods Receipts (${data?.receipts?.length ?? 0})` },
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

      {data && tab === "requests" && (
        <DataTable
          data={data.requests}
          searchPlaceholder="Search request no or branch..."
          searchFilter={(r: any, q) =>
            r.requestNumber.toLowerCase().includes(q) || r.branch.name.toLowerCase().includes(q)
          }
          columns={[
            { key: "no", header: "Request No", render: (r: any) => <div><div className="font-bold">{r.requestNumber}</div><div className="text-[11px] text-slate-500">Needed: {formatDate(r.neededByDate)}</div></div> },
            { key: "br", header: "Branch Outlet", render: (r: any) => <div><div className="font-semibold">{r.branch.name}</div><div className="text-xs text-slate-500">{r.dailySalesNote || "Standard replenishment"}</div></div> },
            { key: "items", header: "Items Requested", render: (r: any) => <div className="text-xs space-y-0.5">{r.items.map((i: any) => <div key={i.id}>{i.product.name}: <strong>{Number(i.requestedQty)}</strong> {i.unit} (Branch Stock: {Number(i.currentBranchStock)})</div>)}</div> },
            { key: "st", header: "Stage Status", render: (r: any) => <StatusBadge status={r.status} /> },
            {
              key: "act",
              header: "Workflow Actions",
              render: (r: any) => (
                <div className="flex flex-wrap gap-1.5">
                  {r.status === "PENDING" && hasPermission(user, "BRANCH_KITCHEN", "canApprove") && (
                    <>
                      <button type="button" onClick={() => postAction({ action: "APPROVE_REQUEST", requestId: r.id })} className="px-2 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">Approve</button>
                      <button type="button" onClick={() => postAction({ action: "REJECT_REQUEST", requestId: r.id })} className="px-2 py-1 rounded bg-rose-600 text-white text-xs font-semibold">Reject</button>
                    </>
                  )}
                  {r.status === "APPROVED" && hasPermission(user, "BRANCH_KITCHEN", "canEdit") && (
                    <button type="button" onClick={() => postAction({ action: "MARK_PACKED", requestId: r.id })} className="px-2 py-1 rounded bg-sky-600 text-white text-xs font-semibold">Mark Packed</button>
                  )}
                  {["APPROVED", "IN_PRODUCTION", "PACKED"].includes(r.status) && hasPermission(user, "BRANCH_KITCHEN", "canCreate") && (
                    <button type="button" onClick={() => openDispatchFromRequest(r)} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-orange-600 text-white text-xs font-semibold">
                      <Truck className="w-3 h-3" /> Dispatch
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {data && tab === "dispatches" && (
        <DataTable
          data={data.dispatches}
          searchPlaceholder="Search challan, vehicle, branch..."
          searchFilter={(r: any, q) =>
            r.challanNumber.toLowerCase().includes(q) ||
            r.vehicleNumber.toLowerCase().includes(q) ||
            r.toBranch.name.toLowerCase().includes(q)
          }
          columns={[
            { key: "ch", header: "Challan No", render: (r: any) => <div><div className="font-bold">{r.challanNumber}</div><div className="text-[11px] text-slate-500">{formatDateTime(r.dispatchTime)}</div></div> },
            { key: "route", header: "Route & Vehicle", render: (r: any) => <div><div className="font-semibold">{r.fromBranch.code} -&gt; {r.toBranch.name}</div><div className="text-xs text-slate-500">{r.vehicleNumber} • {r.driverName}</div></div> },
            { key: "items", header: "Dispatched Qty", render: (r: any) => <div className="text-xs space-y-0.5">{r.items.map((i: any) => <div key={i.id}>{i.product.name}: {Number(i.dispatchedQty)} {i.product.unit} ({i.batchNo})</div>)}</div> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
            {
              key: "act",
              header: "Branch Receive",
              render: (r: any) =>
                !r.goodsReceipt && hasPermission(user, "BRANCH_KITCHEN", "canCreate") ? (
                  <button type="button" onClick={() => openReceiveForChallan(r)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">
                    <PackageCheck className="w-3.5 h-3.5" /> Confirm Receipt
                  </button>
                ) : (
                  <span className="text-xs text-emerald-700 font-semibold inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Received</span>
                ),
            },
          ]}
        />
      )}

      {data && tab === "receipts" && (
        <DataTable
          data={data.receipts}
          columns={[
            { key: "no", header: "Branch GRN No", render: (r: any) => <div><div className="font-bold">{r.receiptNumber}</div><div className="text-[11px] text-slate-500">{formatDateTime(r.receivedAt)}</div></div> },
            { key: "ch", header: "Challan & Branch", render: (r: any) => <div><div>{r.challan.challanNumber} ({r.challan.vehicleNumber})</div><div className="text-xs text-slate-500">{r.branch.name}</div></div> },
            { key: "items", header: "Verified Quantities", render: (r: any) => <div className="text-xs space-y-0.5">{r.items.map((i: any) => <div key={i.id}>{i.product.name}: Good {Number(i.receivedGoodQty)}, Dmg {Number(i.damagedQty)}, Miss {Number(i.missingQty)}</div>)}</div> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {/* Request Modal */}
      <Modal open={showReqModal} onClose={() => setShowReqModal(false)} title="Submit Branch Stock Request to Central Kitchen">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({ action: "CREATE_REQUEST", ...reqForm }, () => setShowReqModal(false));
        }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Requesting Outlet Branch" required>
              <select required disabled={user.scope === "OWN_BRANCH"} value={reqForm.branchId} onChange={(e) => setReqForm({ ...reqForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm disabled:bg-slate-100">
                {(data?.branches ?? []).filter((b: any) => b.type === "OUTLET").map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Needed By Date" required>
              <input required type="date" value={reqForm.neededByDate} onChange={(e) => setReqForm({ ...reqForm, neededByDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Daily Sales & Current Stock Note">
            <input value={reqForm.dailySalesNote} onChange={(e) => setReqForm({ ...reqForm, dailySalesNote: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <div className="space-y-2">
            {reqForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-2 gap-2">
                <FormField label={idx === 0 ? "Product" : undefined} required>
                  <select required value={item.productId} onChange={(e) => { const n = [...reqForm.items]; n[idx].productId = e.target.value; setReqForm({ ...reqForm, items: n }); }} className="w-full px-2.5 py-2 border rounded-lg text-sm">
                    <option value="">Select Product...</option>
                    {(data?.products ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.unit} • CK: {p.ckStock})</option>)}
                  </select>
                </FormField>
                <FormField label={idx === 0 ? "Requested Quantity" : undefined} required>
                  <input required type="number" step="0.01" value={item.requestedQty} onChange={(e) => { const n = [...reqForm.items]; n[idx].requestedQty = e.target.value; setReqForm({ ...reqForm, items: n }); }} className="w-full px-2.5 py-2 border rounded-lg text-sm" />
                </FormField>
              </div>
            ))}
            <button type="button" onClick={() => setReqForm({ ...reqForm, items: [...reqForm.items, { productId: "", requestedQty: "20" }] })} className="text-xs font-semibold text-orange-600">+ Add Product</button>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Send Order to Central Kitchen</button>
        </form>
      </Modal>

      {/* Dispatch Modal */}
      <Modal open={showDispatchModal} onClose={() => setShowDispatchModal(false)} title="Generate Dispatch Challan & Deduct Central Kitchen Stock" maxWidth="max-w-3xl">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({ action: "CREATE_DISPATCH", ...dispForm }, () => setShowDispatchModal(false));
        }}>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Vehicle Number" required>
              <input required value={dispForm.vehicleNumber} onChange={(e) => setDispForm({ ...dispForm, vehicleNumber: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Driver Name" required>
              <input required value={dispForm.driverName} onChange={(e) => setDispForm({ ...dispForm, driverName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Driver Mobile" required>
              <input required value={dispForm.driverPhone} onChange={(e) => setDispForm({ ...dispForm, driverPhone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <div className="space-y-2">
            {dispForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-2 items-end text-xs p-2 border rounded-lg">
                <div className="font-semibold pb-1.5">{item.productName} ({item.unit})</div>
                <FormField label={idx === 0 ? "Dispatched Qty" : undefined} required>
                  <input required type="number" step="0.01" value={item.dispatchedQty} onChange={(e) => { const n = [...dispForm.items]; n[idx].dispatchedQty = e.target.value; setDispForm({ ...dispForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
                <FormField label={idx === 0 ? "Packing Condition" : undefined}>
                  <input value={item.packedCondition} onChange={(e) => { const n = [...dispForm.items]; n[idx].packedCondition = e.target.value; setDispForm({ ...dispForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
              </div>
            ))}
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Dispatch Vehicle & Deduct CK Stock</button>
        </form>
      </Modal>

      {/* Branch Goods Receipt Modal */}
      <Modal open={showReceiveModal} onClose={() => setShowReceiveModal(false)} title={`Confirm Branch Goods Receipt (${recvForm.challanNumber})`} maxWidth="max-w-3xl">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          postAction({ action: "RECEIVE_BRANCH_GRN", ...recvForm }, () => setShowReceiveModal(false));
        }}>
          <div className="space-y-2">
            {recvForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-5 gap-2 items-end text-xs p-2 border rounded-lg">
                <div className="col-span-2 font-semibold pb-1.5">{item.productName} (Sent: {item.dispatchedQty})</div>
                <FormField label={idx === 0 ? "Good Qty" : undefined} required>
                  <input required type="number" step="0.01" value={item.receivedGoodQty} onChange={(e) => { const n = [...recvForm.items]; n[idx].receivedGoodQty = e.target.value; setRecvForm({ ...recvForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
                <FormField label={idx === 0 ? "Damaged Qty" : undefined}>
                  <input type="number" step="0.01" value={item.damagedQty} onChange={(e) => { const n = [...recvForm.items]; n[idx].damagedQty = e.target.value; setRecvForm({ ...recvForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
                <FormField label={idx === 0 ? "Missing Qty" : undefined}>
                  <input type="number" step="0.01" value={item.missingQty} onChange={(e) => { const n = [...recvForm.items]; n[idx].missingQty = e.target.value; setRecvForm({ ...recvForm, items: n }); }} className="w-full px-2 py-1.5 border rounded" />
                </FormField>
              </div>
            ))}
          </div>
          <FormField label="Delivery Confirmation Notes">
            <input value={recvForm.notes} onChange={(e) => setRecvForm({ ...recvForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-emerald-600 text-white font-semibold text-sm">Confirm Delivery & Credit Branch Inventory</button>
        </form>
      </Modal>
    </div>
  );
}
