"use client";

import React, { useCallback, useEffect, useState } from "react";
import { UserPlus, MessageSquare, Send, ShieldCheck, AlertCircle, Tag } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "customers" | "feedback" | "complaints" | "offers" | "campaigns";

export default function CrmPage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("customers");
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showCustModal, setShowCustModal] = useState(false);
  const [showFbModal, setShowFbModal] = useState(false);
  const [showCompModal, setShowCompModal] = useState(false);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [showCampModal, setShowCampModal] = useState(false);

  const [custForm, setCustForm] = useState({ name: "", phone: "", email: "", preferences: "", marketingConsent: false });
  const [fbForm, setFbForm] = useState({ customerId: "", branchId: "", rating: "5", comments: "" });
  const [compForm, setCompForm] = useState({ customerId: "", branchId: "", category: "FOOD_QUALITY", severity: "MEDIUM", description: "" });
  const [offerForm, setOfferForm] = useState({ code: "", title: "", description: "", discountType: "PERCENT", discountValue: "10", minOrderAmount: "200", validFrom: new Date().toISOString().slice(0, 10), validTo: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10) });
  const [campForm, setCampForm] = useState({ channel: "WHATSAPP", offerId: "", title: "", messageBody: "" });

  const load = useCallback(async () => {
    const res = await fetch("/api/crm");
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.branches?.length && !fbForm.branchId) {
        const bId = user.branchId || json.branches[0].id;
        setFbForm((f) => ({ ...f, branchId: bId }));
        setCompForm((f) => ({ ...f, branchId: bId }));
      }
    }
  }, [fbForm.branchId, user.branchId]);

  useEffect(() => {
    load();
  }, [load]);

  async function postAction(payload: Record<string, unknown>, close?: () => void) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/crm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "CRM error");
      return;
    }
    setMsg("CRM record updated cleanly.");
    close?.();
    load();
  }

  const consentedCount = (data?.customers ?? []).filter((c: any) => c.marketingConsent).length;
  const nonConsentedCount = (data?.customers ?? []).length - consentedCount;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Module 8 — Customer Relationship Management (CRM)"
        subtitle="Customer Profiles, Purchase History, Loyalty, Feedback, Complaints & Consent-Gated WhatsApp/SMS"
        actions={
          hasPermission(user, "CRM", "canCreate") && (
            <>
              <button type="button" onClick={() => setShowCustModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold">
                <UserPlus className="w-3.5 h-3.5" /><span>Add Customer</span>
              </button>
              <button type="button" onClick={() => setShowFbModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border bg-white text-slate-700 text-xs font-semibold">
                <MessageSquare className="w-3.5 h-3.5" /><span>Log Feedback</span>
              </button>
              <button type="button" onClick={() => setShowCompModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold">
                <AlertCircle className="w-3.5 h-3.5" /><span>Log Complaint</span>
              </button>
              <button type="button" onClick={() => setShowCampModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                <Send className="w-3.5 h-3.5" /><span>Send Promo Campaign</span>
              </button>
            </>
          )
        }
      />

      <AlertBanner
        title="Strict Promotional Consent Guard Active"
        message={`WhatsApp/SMS Gateway Adapter ready (credentials configured via external provider env). Currently ${consentedCount} customers opted in and ${nonConsentedCount} customers without consent will be strictly excluded from promotional campaigns.`}
        tone="info"
      />

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "customers", label: `Customers & Loyalty (${data?.customers?.length ?? 0})` },
          { key: "feedback", label: `Feedback (${data?.feedbacks?.length ?? 0})` },
          { key: "complaints", label: `Complaints (${data?.complaints?.length ?? 0})` },
          { key: "offers", label: `Special Offers (${data?.offers?.length ?? 0})` },
          { key: "campaigns", label: `Campaign Logs (${data?.campaigns?.length ?? 0})` },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key as Tab)} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {data && tab === "customers" && (
        <DataTable
          data={data.customers}
          searchPlaceholder="Search customer name, phone, code..."
          searchFilter={(r: any, q) => r.name.toLowerCase().includes(q) || r.phone.includes(q) || r.customerCode.toLowerCase().includes(q)}
          columns={[
            { key: "c", header: "Customer", render: (r: any) => <div><div className="font-bold">{r.name}</div><div className="text-xs text-slate-500">{r.customerCode} • {r.phone}</div></div> },
            { key: "pref", header: "Preferences", render: (r: any) => <span className="text-xs">{r.preferences || "—"}</span> },
            { key: "loy", header: "Loyalty & Spend", render: (r: any) => <div className="text-xs"><div className="font-bold text-orange-700">{r.loyaltyPoints} pts</div><div>{formatCurrency(r.totalSpent)} ({r.visitCount} visits)</div></div> },
            { key: "hist", header: "Recent Bills", render: (r: any) => <div className="text-[11px] text-slate-600">{(r.salesOrders || []).map((o: any) => `${o.invoiceNumber} (${formatCurrency(o.totalAmount)})`).join(", ") || "No orders yet"}</div> },
            {
              key: "con",
              header: "Promo Consent",
              render: (r: any) => (
                <button
                  type="button"
                  onClick={() => postAction({ action: "TOGGLE_CONSENT", customerId: r.id, marketingConsent: !r.marketingConsent })}
                  className="inline-flex items-center gap-1"
                  title="Click to toggle consent"
                >
                  <StatusBadge status={r.marketingConsent ? "CONSENTED" : "SKIPPED_NO_CONSENT"} />
                </button>
              ),
            },
          ]}
        />
      )}

      {data && tab === "feedback" && (
        <DataTable
          data={data.feedbacks}
          columns={[
            { key: "dt", header: "Date", render: (r: any) => formatDate(r.createdAt) },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "cust", header: "Customer", render: (r: any) => r.customer?.name || "Walk-in" },
            { key: "rt", header: "Rating", render: (r: any) => <span className="font-bold text-amber-600">{r.rating} / 5 ★</span> },
            { key: "cm", header: "Comments", render: (r: any) => r.comments },
          ]}
        />
      )}

      {data && tab === "complaints" && (
        <DataTable
          data={data.complaints}
          columns={[
            { key: "no", header: "Ticket", render: (r: any) => <div><div className="font-mono font-bold">{r.complaintNumber}</div><div className="text-xs text-slate-500">{r.branch.name}</div></div> },
            { key: "cat", header: "Category & Severity", render: (r: any) => <div className="flex gap-1"><StatusBadge status={r.category} /><StatusBadge status={r.severity} /></div> },
            { key: "desc", header: "Description", render: (r: any) => <div className="text-xs">{r.description}{r.resolutionNotes && <div className="text-emerald-700 mt-0.5">Resolution: {r.resolutionNotes}</div>}</div> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
            {
              key: "act",
              header: "Resolve",
              render: (r: any) =>
                r.status !== "RESOLVED" && r.status !== "CLOSED" ? (
                  <button
                    type="button"
                    onClick={() => {
                      const notes = window.prompt("Resolution notes:");
                      if (notes) postAction({ action: "RESOLVE_COMPLAINT", complaintId: r.id, status: "RESOLVED", resolutionNotes: notes });
                    }}
                    className="px-2 py-1 rounded bg-emerald-600 text-white text-xs font-semibold"
                  >
                    Mark Resolved
                  </button>
                ) : null,
            },
          ]}
        />
      )}

      {data && tab === "offers" && (
        <div className="space-y-3">
          {hasPermission(user, "CRM", "canCreate") && (
            <button type="button" onClick={() => setShowOfferModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
              <Tag className="w-3.5 h-3.5" /> Create Special Offer
            </button>
          )}
          <DataTable
            data={data.offers}
            columns={[
              { key: "code", header: "Promo Code", render: (r: any) => <span className="font-mono font-bold text-orange-700">{r.code}</span> },
              { key: "title", header: "Offer Title", render: (r: any) => <div><div className="font-semibold">{r.title}</div><div className="text-xs text-slate-500">{r.description}</div></div> },
              { key: "val", header: "Discount", render: (r: any) => `${Number(r.discountValue)} (${r.discountType})` },
              { key: "min", header: "Min Order", render: (r: any) => formatCurrency(r.minOrderAmount) },
              { key: "valDt", header: "Valid Till", render: (r: any) => formatDate(r.validTo) },
            ]}
          />
        </div>
      )}

      {data && tab === "campaigns" && (
        <DataTable
          data={data.campaigns}
          columns={[
            { key: "dt", header: "Sent At", render: (r: any) => formatDate(r.createdAt) },
            { key: "ch", header: "Channel", render: (r: any) => <StatusBadge status={r.channel} /> },
            { key: "title", header: "Campaign", render: (r: any) => <div><div className="font-semibold">{r.title}</div><div className="text-xs text-slate-500">{r.messageBody}</div></div> },
            { key: "stats", header: "Consent Enforcement", render: (r: any) => <div className="text-xs"><span className="text-emerald-700 font-bold">{r.consentedSentCount} Queued</span> • <span className="text-rose-700 font-bold">{r.skippedNoConsentCount} Blocked (No Consent)</span></div> },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {/* Customer Modal */}
      <Modal open={showCustModal} onClose={() => setShowCustModal(false)} title="Register Customer">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "CREATE_CUSTOMER", ...custForm }, () => setShowCustModal(false)); }}>
          <FormField label="Customer Full Name" required>
            <input required value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Mobile Phone" required>
              <input required value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Email (Optional)">
              <input value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Food Preferences" hint="e.g. Less spicy, extra sambar">
            <input value={custForm.preferences} onChange={(e) => setCustForm({ ...custForm, preferences: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 bg-orange-50 p-2.5 rounded-lg border border-orange-200">
            <input type="checkbox" checked={custForm.marketingConsent} onChange={(e) => setCustForm({ ...custForm, marketingConsent: e.target.checked })} />
            Customer explicitly gave WhatsApp / SMS promotional consent
          </label>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save Customer</button>
        </form>
      </Modal>

      {/* Feedback Modal */}
      <Modal open={showFbModal} onClose={() => setShowFbModal(false)} title="Record Customer Feedback">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "ADD_FEEDBACK", ...fbForm }, () => setShowFbModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch" required>
              <select required value={fbForm.branchId} onChange={(e) => setFbForm({ ...fbForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Customer">
              <select value={fbForm.customerId} onChange={(e) => setFbForm({ ...fbForm, customerId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Walk-in Guest</option>
                {(data?.customers ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Star Rating">
            <select value={fbForm.rating} onChange={(e) => setFbForm({ ...fbForm, rating: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} Stars</option>)}
            </select>
          </FormField>
          <FormField label="Feedback Comments" required>
            <textarea required value={fbForm.comments} onChange={(e) => setFbForm({ ...fbForm, comments: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save Feedback</button>
        </form>
      </Modal>

      {/* Complaint Modal */}
      <Modal open={showCompModal} onClose={() => setShowCompModal(false)} title="Log Customer Complaint">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "CREATE_COMPLAINT", ...compForm }, () => setShowCompModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Branch" required>
              <select required value={compForm.branchId} onChange={(e) => setCompForm({ ...compForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Category">
              <select value={compForm.category} onChange={(e) => setCompForm({ ...compForm, category: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["FOOD_QUALITY", "DELIVERY_DELAY", "BILLING", "HYGIENE", "STAFF", "OTHER"].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Severity Level">
            <select value={compForm.severity} onChange={(e) => setCompForm({ ...compForm, severity: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </FormField>
          <FormField label="Issue Description" required>
            <textarea required value={compForm.description} onChange={(e) => setCompForm({ ...compForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-rose-600 text-white font-semibold text-sm">Create Complaint Ticket</button>
        </form>
      </Modal>

      {/* Offer Modal */}
      <Modal open={showOfferModal} onClose={() => setShowOfferModal(false)} title="Create Special Offer">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "CREATE_OFFER", ...offerForm }, () => setShowOfferModal(false)); }}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Promo Code" required hint="e.g. IDLI20">
              <input required value={offerForm.code} onChange={(e) => setOfferForm({ ...offerForm, code: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Offer Title" required>
              <input required value={offerForm.title} onChange={(e) => setOfferForm({ ...offerForm, title: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Discount Value" required>
              <input required type="number" value={offerForm.discountValue} onChange={(e) => setOfferForm({ ...offerForm, discountValue: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Minimum Order Amount (₹)" required>
              <input required type="number" value={offerForm.minOrderAmount} onChange={(e) => setOfferForm({ ...offerForm, minOrderAmount: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Offer Description" required>
            <input required value={offerForm.description} onChange={(e) => setOfferForm({ ...offerForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Publish Offer</button>
        </form>
      </Modal>

      {/* Consent-Gated Campaign Modal */}
      <Modal open={showCampModal} onClose={() => setShowCampModal(false)} title="Dispatch Promotional Campaign (Consent-Enforced)">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "SEND_CAMPAIGN", ...campForm }, () => setShowCampModal(false)); }}>
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Will queue for <strong>{consentedCount}</strong> opted-in customers and automatically block <strong>{nonConsentedCount}</strong> without consent.</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Channel">
              <select value={campForm.channel} onChange={(e) => setCampForm({ ...campForm, channel: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="WHATSAPP">WhatsApp Business API</option>
                <option value="SMS">DLT SMS Gateway</option>
              </select>
            </FormField>
            <FormField label="Link Special Offer">
              <select value={campForm.offerId} onChange={(e) => setCampForm({ ...campForm, offerId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">Optional Offer...</option>
                {(data?.offers ?? []).map((o: any) => <option key={o.id} value={o.id}>{o.code} - {o.title}</option>)}
              </select>
            </FormField>
          </div>
          <FormField label="Campaign Title" required>
            <input required value={campForm.title} onChange={(e) => setCampForm({ ...campForm, title: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <FormField label="Promotional Message Text" required>
            <textarea required value={campForm.messageBody} onChange={(e) => setCampForm({ ...campForm, messageBody: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Queue Consent-Verified Campaign</button>
        </form>
      </Modal>
    </div>
  );
}
