"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShoppingBag, Printer, RotateCcw, Plus, Minus, ReceiptIndianRupee, RefreshCw, Upload } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

export default function PosPage() {
  const user = useErpUser();
  const [data, setData] = useState<any>(null);
  const [branchId, setBranchId] = useState(user.branchId || "");
  const [customerId, setCustomerId] = useState("");
  const [orderChannel, setOrderChannel] = useState("COUNTER_DINE_IN");
  const [paymentMode, setPaymentMode] = useState("UPI");
  const [paymentRef, setPaymentRef] = useState("");
  const [discountAmount, setDiscountAmount] = useState("0");
  const [redeemPoints, setRedeemPoints] = useState("0");
  const [isInterState, setIsInterState] = useState(false);
  const [cart, setCart] = useState<{ product: any; quantity: number }[]>([]);
  const [activeInvoice, setActiveInvoice] = useState<any>(null);
  const [tab, setTab] = useState<"pos" | "odoo">("pos");
  const [odooData, setOdooData] = useState<any>(null);
  const [odooCsv, setOdooCsv] = useState("");
  const [attCsv, setAttCsv] = useState("");
  const [odooCfg, setOdooCfg] = useState({
    odooUrl: "",
    odooDb: "",
    odooUsername: "",
    odooApiKey: "",
    odooPosShopName: "",
  });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (branchId) params.set("branchId", branchId);
    const [salesRes, odooRes] = await Promise.all([
      fetch(`/api/sales?${params.toString()}`),
      fetch(`/api/integrations/adhik?${params.toString()}`),
    ]);
    if (salesRes.ok) {
      const json = await salesRes.json();
      setData(json);
      if (json.branches?.length && !branchId) {
        setBranchId(json.branches[0].id);
      }
    }
    if (odooRes.ok) {
      setOdooData(await odooRes.json());
    }
  }, [branchId]);

  useEffect(() => {
    load();
  }, [load]);

  function addToCart(product: any) {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [...prev, { product, quantity: 1 }];
    });
  }

  function updateQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((i) => (i.product.id === productId ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0)
    );
  }

  const subtotal = cart.reduce((s, i) => s + i.product.sellingPrice * i.quantity, 0);
  const discountTotal = Number(discountAmount || 0) + Number(redeemPoints || 0);
  const taxable = Math.max(0, subtotal - discountTotal);
  const ratio = subtotal > 0 ? taxable / subtotal : 1;
  const gstTotal = cart.reduce(
    (s, i) => s + ((i.product.sellingPrice * i.quantity * i.product.gstRate) / 100) * ratio,
    0
  );
  const grandTotal = taxable + gstTotal;

  async function checkout() {
    if (cart.length === 0) return;
    setMsg("");
    setErr("");
    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE_ORDER",
        branchId,
        customerId: customerId || null,
        orderChannel,
        paymentMode,
        paymentReference: paymentRef || undefined,
        discountAmount: Number(discountAmount || 0),
        redeemLoyaltyPoints: Number(redeemPoints || 0),
        isInterState,
        items: cart.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Billing failed");
      return;
    }
    setCart([]);
    setDiscountAmount("0");
    setRedeemPoints("0");
    setPaymentRef("");
    setActiveInvoice(json.order);
    setMsg(`Generated GST Invoice ${json.order.invoiceNumber} (${formatCurrency(json.order.totalAmount)}).`);
    load();
  }

  async function reverseOrder(orderId: string) {
    const reason = window.prompt("Enter reversal reason (non-destructive audit reversal):");
    if (!reason) return;
    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "REVERSE_ORDER", orderId, reason }),
    });
    if (res.ok) {
      setMsg("Invoice reversed cleanly; stock and finance ledger adjusted.");
      load();
    }
  }

  async function importOdooCsv() {
    setMsg("");
    setErr("");
    const res = await fetch("/api/integrations/adhik", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "IMPORT_CSV", branchId, csvText: odooCsv }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Adhik billing import failed");
      return;
    }
    setMsg(json.log?.summary || `Imported ${json.importedCount} Adhik bills.`);
    setOdooCsv("");
    load();
  }

  async function importAdhikAttendanceCsv() {
    setMsg("");
    setErr("");
    const res = await fetch("/api/integrations/adhik", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "IMPORT_ATTENDANCE_CSV", branchId, csvText: attCsv }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Adhik fingerprint import failed");
      return;
    }
    setMsg(json.log?.summary || `Imported ${json.importedCount} fingerprint punches.`);
    setAttCsv("");
    load();
  }

  async function saveOdooConfig(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/integrations/adhik", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "SAVE_CONFIG",
        branchId,
        adhikUrl: odooCfg.odooUrl,
        adhikDeviceId: odooCfg.odooDb,
        adhikUsername: odooCfg.odooUsername,
        adhikApiKey: odooCfg.odooApiKey,
        adhikMachineLabel: odooCfg.odooPosShopName,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Could not save Adhik connection");
      return;
    }
    setMsg("Adhik App machine connection saved (ready for live sync once approved).");
    load();
  }

  async function syncLiveOdoo() {
    setMsg("");
    setErr("");
    const res = await fetch("/api/integrations/adhik", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SYNC_LIVE", branchId }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "Live Adhik sync failed");
      return;
    }
    setMsg(json.log?.summary || "Adhik sync completed.");
    load();
  }

  function loadSampleAttCsv() {
    setAttCsv(
      [
        "employee_code,date,punch_in,punch_out,status",
        `GI-EMP-004,${new Date().toISOString().slice(0, 10)},07:02,16:05,PRESENT`,
        `GI-EMP-005,${new Date().toISOString().slice(0, 10)},06:55,15:50,PRESENT`,
      ].join("\n")
    );
  }

  function loadSampleOdooCsv() {
    setOdooCsv(
      [
        "order_ref,order_date,branch_code,sku,qty,unit_price,gst_rate,payment_mode,customer_phone",
        `Shop-FC-001,${new Date().toISOString().slice(0, 10)},BR-PUN-01,FP-PLATE-IDLI,4,50,5,UPI,9890011223`,
        `Shop-FC-001,${new Date().toISOString().slice(0, 10)},BR-PUN-01,FP-MEDU-VADA,2,65,5,UPI,9890011223`,
        `Shop-FC-002,${new Date().toISOString().slice(0, 10)},BR-PUN-01,FP-PACK-1KG,3,95,5,CASH,`,
      ].join("\n")
    );
  }

  const selectedCustomer = data?.customers?.find((c: any) => c.id === customerId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Counter, Online & Adhik Machine Billing (GST)"
        subtitle="Built-in Counter POS + Adhik Billing & Fingerprint Machine Sync (Live Ready & Past CSV Import)"
        actions={
          <select
            value={branchId}
            disabled={user.scope === "OWN_BRANCH"}
            onChange={(e) => setBranchId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm disabled:bg-slate-100"
          >
            {(data?.branches ?? []).map((b: any) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        }
      />

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setTab("pos")}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold ${
            tab === "pos" ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"
          }`}
        >
          Counter & Online POS Terminal
        </button>
        <button
          type="button"
          onClick={() => setTab("odoo")}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold ${
            tab === "odoo" ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"
          }`}
        >
          Adhik Machine Sync & Import ({odooData?.syncedOrdersCount ?? 0} Synced Bills)
        </button>
      </div>

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      {tab === "odoo" && (
        <div className="space-y-6">
          <AlertBanner
            title="Adhik App Integration Ready (Billing + Fingerprint Machines)"
            message="Ready to pull Live & Past data from Guruji Idli's Adhik Billing Machines and Fingerprint Presenty Machines once client approves API access. Until live API credentials are supplied, import past/daily CSV exports below — duplicates are automatically skipped and Stock, Attendance & Finance update cleanly."
            tone="info"
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">1. Adhik Billing Machine — Past / Daily CSV Import</h2>
                <button type="button" onClick={loadSampleOdooCsv} className="text-xs font-semibold text-orange-600 hover:underline">
                  Load Sample Billing CSV
                </button>
              </div>
              <input
                type="file"
                accept=".csv,.txt"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setOdooCsv(await f.text());
                }}
                className="text-xs block w-full"
              />
              <textarea
                rows={6}
                value={odooCsv}
                onChange={(e) => setOdooCsv(e.target.value)}
                placeholder="Paste Adhik Billing Machine CSV (order_ref,order_date,branch_code,sku,qty,unit_price,gst_rate,payment_mode,customer_phone)"
                className="w-full p-3 border rounded-lg text-xs font-mono"
              />
              <button
                type="button"
                disabled={!odooCsv.trim()}
                onClick={importOdooCsv}
                className="w-full py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                <span>Import Adhik Bills & Update Stock</span>
              </button>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">2. Adhik Live Machine API (Ready for Approval)</h2>
                <button
                  type="button"
                  onClick={syncLiveOdoo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sync Live Now</span>
                </button>
              </div>
              <form onSubmit={saveOdooConfig} className="space-y-2.5 text-xs">
                <FormField label="Adhik API Server URL" required>
                  <input required value={odooCfg.odooUrl} onChange={(e) => setOdooCfg({ ...odooCfg, odooUrl: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
                </FormField>
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Device / Branch ID" required>
                    <input required value={odooCfg.odooDb} onChange={(e) => setOdooCfg({ ...odooCfg, odooDb: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
                  </FormField>
                  <FormField label="Adhik Username / Email" required>
                    <input required value={odooCfg.odooUsername} onChange={(e) => setOdooCfg({ ...odooCfg, odooUsername: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
                  </FormField>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Adhik API Key / Token" required>
                    <input required type="password" value={odooCfg.odooApiKey} onChange={(e) => setOdooCfg({ ...odooCfg, odooApiKey: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
                  </FormField>
                  <FormField label="Machine Type / Label (Optional)">
                    <input value={odooCfg.odooPosShopName} onChange={(e) => setOdooCfg({ ...odooCfg, odooPosShopName: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
                  </FormField>
                </div>
                <button type="submit" className="w-full py-2 rounded-lg bg-slate-900 text-white font-semibold">
                  Save Adhik Connection
                </button>
              </form>
              {(odooData?.configs ?? []).length > 0 && (
                <div className="text-[11px] bg-slate-50 p-2.5 rounded-lg border">
                  Saved Connection: <strong>{odooData.configs[0].odooUrl}</strong> (Device: {odooData.configs[0].odooDb}, Key: {odooData.configs[0].odooApiKey})
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">3. Adhik Fingerprint Presenty Machine — Past / Daily Punch Import</h2>
              <button type="button" onClick={loadSampleAttCsv} className="text-xs font-semibold text-orange-600 hover:underline">
                Load Sample Punch CSV
              </button>
            </div>
            <input
              type="file"
              accept=".csv,.txt"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setAttCsv(await f.text());
              }}
              className="text-xs block w-full"
            />
            <textarea
              rows={4}
              value={attCsv}
              onChange={(e) => setAttCsv(e.target.value)}
              placeholder="employee_code,date,punch_in,punch_out,status"
              className="w-full p-3 border rounded-lg text-xs font-mono"
            />
            <button
              type="button"
              disabled={!attCsv.trim()}
              onClick={importAdhikAttendanceCsv}
              className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>Import Fingerprint Punches & Auto-Approve for Salary</span>
            </button>
          </div>

          <DataTable
            data={odooData?.logs ?? []}
            columns={[
              { key: "dt", header: "Synced At", render: (r: any) => formatDateTime(r.createdAt) },
              { key: "src", header: "Method", render: (r: any) => <StatusBadge status={r.sourceType} /> },
              { key: "cnt", header: "Orders", render: (r: any) => `Fetched ${r.fetchedCount} | Imported ${r.importedCount} | Skipped Dup ${r.skippedDuplicateCount}` },
              { key: "sum", header: "Summary", render: (r: any) => <span className="text-xs">{r.summary}</span> },
              { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
            ]}
          />
        </div>
      )}

      {/* POS Terminal Split */}
      {tab === "pos" && hasPermission(user, "POS_SALES", "canCreate") && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Menu Catalog */}
          <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-3">
              Guruji Idli Menu & Packaged Products
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {(data?.products ?? []).map((p: any) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addToCart(p)}
                  className="text-left p-3 rounded-xl border border-slate-200 hover:border-orange-400 hover:bg-orange-50/40 transition flex flex-col justify-between"
                >
                  <div>
                    <div className="text-[10px] font-bold uppercase text-orange-600">{p.category.replace(/_/g, " ")}</div>
                    <div className="font-semibold text-sm text-slate-900 mt-0.5">{p.name}</div>
                  </div>
                  <div className="mt-3 flex items-end justify-between">
                    <span className="text-sm font-bold text-slate-900">{formatCurrency(p.sellingPrice)}</span>
                    <span className="text-[11px] text-slate-500">Stock: {p.branchStock} {p.unit}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Billing Cart */}
          <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-orange-600" />
                  <span>Current Bill</span>
                </h2>
                <select value={orderChannel} onChange={(e) => setOrderChannel(e.target.value)} className="px-2 py-1 border rounded text-xs">
                  <option value="COUNTER_DINE_IN">Counter Dine-In</option>
                  <option value="COUNTER_TAKEAWAY">Counter Takeaway</option>
                  <option value="ONLINE_SWIGGY">Online - Swiggy</option>
                  <option value="ONLINE_ZOMATO">Online - Zomato</option>
                  <option value="ONLINE_DIRECT">Online - Direct</option>
                </select>
              </div>

              <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-xs">
                <option value="">Walk-in Customer (No Loyalty)</option>
                {(data?.customers ?? []).map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone}) — {c.loyaltyPoints} pts
                  </option>
                ))}
              </select>

              {cart.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">Tap menu items to add to bill</div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {cart.map((i) => (
                    <div key={i.product.id} className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-50">
                      <div className="min-w-0 pr-2">
                        <div className="font-semibold truncate">{i.product.name}</div>
                        <div className="text-slate-500">{formatCurrency(i.product.sellingPrice)} x {i.quantity}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => updateQty(i.product.id, -1)} className="p-1 rounded bg-white border"><Minus className="w-3 h-3" /></button>
                        <span className="font-bold w-5 text-center">{i.quantity}</span>
                        <button type="button" onClick={() => updateQty(i.product.id, 1)} className="p-1 rounded bg-white border"><Plus className="w-3 h-3" /></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-slate-500 block mb-0.5">Discount (₹)</label>
                  <input type="number" min="0" value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} className="w-full px-2.5 py-1.5 border rounded" />
                </div>
                <div>
                  <label className="text-slate-500 block mb-0.5">
                    Redeem Pts {selectedCustomer ? `(Max ${selectedCustomer.loyaltyPoints})` : ""}
                  </label>
                  <input type="number" min="0" disabled={!selectedCustomer} value={redeemPoints} onChange={(e) => setRedeemPoints(e.target.value)} className="w-full px-2.5 py-1.5 border rounded disabled:bg-slate-100" />
                </div>
                <div>
                  <label className="text-slate-500 block mb-0.5">Payment Mode</label>
                  <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="w-full px-2.5 py-1.5 border rounded">
                    {["UPI", "CASH", "CARD", "BANK_TRANSFER", "ONLINE_WALLET"].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-slate-500 block mb-0.5">UPI / Ref No</label>
                  <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} placeholder="Optional" className="w-full px-2.5 py-1.5 border rounded" />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={isInterState} onChange={(e) => setIsInterState(e.target.checked)} />
                Inter-state supply (Apply IGST instead of CGST + SGST)
              </label>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600"><span>Subtotal</span><span>{formatCurrency(subtotal)}</span></div>
              <div className="flex justify-between text-slate-600"><span>Taxable Amount</span><span>{formatCurrency(taxable)}</span></div>
              <div className="flex justify-between text-slate-600"><span>{isInterState ? "IGST" : "CGST + SGST"}</span><span>{formatCurrency(gstTotal)}</span></div>
              <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
                <span>Grand Total</span><span>{formatCurrency(grandTotal)}</span>
              </div>
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={checkout}
                className="w-full mt-2 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2"
              >
                <ReceiptIndianRupee className="w-4 h-4" />
                <span>Generate GST Bill & Accept Payment</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sales History Table */}
      <DataTable
        data={data?.orders ?? []}
        searchPlaceholder="Search invoice number, customer, branch..."
        searchFilter={(r: any, q) =>
          r.invoiceNumber.toLowerCase().includes(q) ||
          (r.customer?.name.toLowerCase().includes(q) ?? false) ||
          r.branch.name.toLowerCase().includes(q)
        }
        columns={[
          { key: "inv", header: "GST Invoice", render: (r: any) => <div><div className="font-mono font-bold">{r.invoiceNumber}</div><div className="text-[11px] text-slate-500">{formatDateTime(r.orderDate)}</div></div> },
          { key: "br", header: "Branch & Channel", render: (r: any) => <div><div className="font-medium">{r.branch.name}</div><div className="text-xs text-slate-500">{r.orderChannel.replace(/_/g, " ")}</div></div> },
          { key: "cust", header: "Customer", render: (r: any) => r.customer ? `${r.customer.name} (${r.customer.phone})` : "Walk-in" },
          { key: "tax", header: "Taxable / GST", render: (r: any) => <div className="text-xs"><div>{formatCurrency(r.taxableAmount)}</div><div className="text-slate-500">GST {formatCurrency(Number(r.cgstAmount) + Number(r.sgstAmount) + Number(r.igstAmount))}</div></div> },
          { key: "tot", header: "Total & Mode", render: (r: any) => <div><div className="font-bold">{formatCurrency(r.totalAmount)}</div><div className="text-[11px] text-slate-500">{r.payments?.[0]?.paymentMode || "—"}</div></div> },
          { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          {
            key: "act",
            header: "Actions",
            render: (r: any) => (
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setActiveInvoice(r)} className="p-1.5 rounded border hover:bg-slate-50" title="Print Invoice"><Printer className="w-3.5 h-3.5" /></button>
                {r.status === "COMPLETED" && hasPermission(user, "POS_SALES", "canApprove") && (
                  <button type="button" onClick={() => reverseOrder(r.id)} className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50" title="Reverse Invoice"><RotateCcw className="w-3.5 h-3.5" /></button>
                )}
              </div>
            ),
          },
        ]}
      />

      {/* Printable GST Tax Invoice Modal */}
      <Modal open={Boolean(activeInvoice)} onClose={() => setActiveInvoice(null)} title="Tax Invoice Preview">
        {activeInvoice && (
          <div className="space-y-4 text-xs">
            <div className="text-center border-b pb-3">
              <div className="text-base font-bold text-slate-900">GURUJI IDLI FOODS</div>
              <div>{activeInvoice.branch?.name} • {activeInvoice.branch?.address}</div>
              <div className="font-mono mt-1">GSTIN: {activeInvoice.branch?.gstin || "27AABCG1234F1Z5"}</div>
            </div>
            <div className="flex justify-between">
              <div><strong>Invoice:</strong> {activeInvoice.invoiceNumber}</div>
              <div><strong>Date:</strong> {formatDateTime(activeInvoice.orderDate)}</div>
            </div>
            <table className="w-full border-t border-b py-2">
              <thead>
                <tr className="text-left border-b"><th className="py-1">Item</th><th>Qty</th><th className="text-right">Amount</th></tr>
              </thead>
              <tbody>
                {(activeInvoice.items ?? []).map((it: any) => (
                  <tr key={it.id} className="border-b border-slate-100">
                    <td className="py-1">{it.productName}</td>
                    <td>{Number(it.quantity)}</td>
                    <td className="text-right">{formatCurrency(it.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="space-y-1 text-right">
              <div>Taxable: {formatCurrency(activeInvoice.taxableAmount)}</div>
              <div>CGST: {formatCurrency(activeInvoice.cgstAmount)} | SGST: {formatCurrency(activeInvoice.sgstAmount)} | IGST: {formatCurrency(activeInvoice.igstAmount)}</div>
              <div className="text-base font-bold">Total: {formatCurrency(activeInvoice.totalAmount)}</div>
            </div>
            <button type="button" onClick={() => window.print()} className="no-print w-full py-2 rounded-lg bg-slate-900 text-white font-semibold">Print GST Invoice</button>
          </div>
        )}
      </Modal>
    </div>
  );
}
