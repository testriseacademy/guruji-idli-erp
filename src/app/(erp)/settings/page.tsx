"use client";

import React, { useCallback, useEffect, useState } from "react";
import { UserPlus, Shield } from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { ALL_MODULES, hasPermission } from "@/lib/rbac";
import { formatDateTime } from "@/lib/utils";

type Tab = "matrix" | "users" | "audit";

export default function SettingsPage() {
  const user = useErpUser();
  const [tab, setTab] = useState<Tab>("matrix");
  const [data, setData] = useState<any>(null);
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [showUserModal, setShowUserModal] = useState(false);

  const [uForm, setUForm] = useState({ name: "", email: "", phone: "", password: "", roleId: "", branchId: "" });

  const load = useCallback(async () => {
    const res = await fetch("/api/settings/roles");
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.roles?.length && !selectedRoleId) {
        setSelectedRoleId(json.roles[0].id);
        setUForm((f) => ({ ...f, roleId: json.roles[0].id }));
      }
    }
  }, [selectedRoleId]);

  useEffect(() => {
    load();
  }, [load]);

  const selectedRole = data?.roles?.find((r: any) => r.id === selectedRoleId);
  const canEdit = hasPermission(user, "SETTINGS_RBAC", "canEdit");

  async function togglePerm(moduleKey: string, field: string, currentVal: boolean) {
    if (!canEdit || !selectedRole) return;
    const curPerm = selectedRole.permissions.find((p: any) => p.module === moduleKey) ?? {
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canApprove: false,
      canExport: false,
    };
    const payload = {
      type: "UPDATE_PERMISSION",
      roleId: selectedRole.id,
      module: moduleKey,
      canView: curPerm.canView,
      canCreate: curPerm.canCreate,
      canEdit: curPerm.canEdit,
      canDelete: curPerm.canDelete,
      canApprove: curPerm.canApprove,
      canExport: curPerm.canExport,
      [field]: !currentVal,
    };
    const res = await fetch("/api/settings/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setMsg(`Updated ${moduleKey} permission for ${selectedRole.name}.`);
      load();
    }
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const res = await fetch("/api/settings/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "CREATE_USER", ...uForm, branchId: uForm.branchId || null }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "User creation failed");
      return;
    }
    setMsg(`Created user ${json.user.email}.`);
    setShowUserModal(false);
    load();
  }

  async function toggleUserActive(userId: string, isActive: boolean) {
    const res = await fetch("/api/settings/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "TOGGLE_USER", userId, isActive: !isActive }),
    });
    if (res.ok) load();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security, RBAC Matrix & Audit Logs"
        subtitle="Configure all 11 Roles across View / Create / Edit / Delete / Approve / Export & Inspect Audit Trails"
        actions={
          canEdit && (
            <button type="button" onClick={() => setShowUserModal(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold">
              <UserPlus className="w-3.5 h-3.5" /><span>Create ERP User</span>
            </button>
          )
        }
      />

      {msg && <AlertBanner title="Updated" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      <div className="flex gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "matrix", label: "Role & Permission Matrix (11 Roles)" },
          { key: "users", label: `ERP Users (${data?.users?.length ?? 0})` },
          { key: "audit", label: `Audit Logs (${data?.auditLogs?.length ?? 0})` },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key as Tab)} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {data && tab === "matrix" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-3 space-y-1.5 shadow-sm">
            <div className="text-xs font-bold uppercase text-slate-500 px-2 py-1">Select Role</div>
            {data.roles.map((r: any) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRoleId(r.id)}
                className={`w-full text-left px-3 py-2.5 rounded-lg text-xs border transition ${
                  selectedRoleId === r.id ? "bg-orange-50 border-orange-400 text-orange-950" : "border-transparent hover:bg-slate-50"
                }`}
              >
                <div className="font-bold flex items-center justify-between">
                  <span>{r.name}</span>
                  <StatusBadge status={r.scope} />
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">{r.description}</div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 p-5 shadow-sm overflow-x-auto">
            {selectedRole && (
              <>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Shield className="w-4 h-4 text-orange-600" />
                      <span>{selectedRole.name}</span>
                    </h2>
                    <p className="text-xs text-slate-500">Scope: {selectedRole.scope} • Users assigned: {selectedRole._count.users}</p>
                  </div>
                </div>
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b text-slate-600 uppercase">
                    <tr>
                      <th className="px-3 py-2.5">Module</th>
                      {["View", "Create", "Edit", "Delete", "Approve", "Export"].map((h) => (
                        <th key={h} className="px-2 py-2.5 text-center">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {ALL_MODULES.map((m) => {
                      const p = selectedRole.permissions.find((x: any) => x.module === m.key) ?? {};
                      return (
                        <tr key={m.key}>
                          <td className="px-3 py-2.5 font-medium">{m.label}</td>
                          {["canView", "canCreate", "canEdit", "canDelete", "canApprove", "canExport"].map((field) => (
                            <td key={field} className="px-2 py-2.5 text-center">
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={Boolean(p[field])}
                                onChange={() => togglePerm(m.key, field, Boolean(p[field]))}
                                className="w-4 h-4 accent-orange-600"
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </div>
      )}

      {data && tab === "users" && (
        <DataTable
          data={data.users}
          searchPlaceholder="Search user name, email, role..."
          searchFilter={(r: any, q) => r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q) || r.role.name.toLowerCase().includes(q)}
          columns={[
            { key: "nm", header: "User", render: (r: any) => <div><div className="font-semibold">{r.name}</div><div className="text-xs text-slate-500">{r.email}</div></div> },
            { key: "rl", header: "Role", render: (r: any) => <div><div className="font-medium">{r.role.name}</div><StatusBadge status={r.role.scope} /></div> },
            { key: "br", header: "Assigned Branch", render: (r: any) => r.branch?.name || "All Branches" },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.isActive ? "ACTIVE" : "CANCELLED"} /> },
            {
              key: "act",
              header: "Toggle",
              render: (r: any) =>
                canEdit ? (
                  <button type="button" onClick={() => toggleUserActive(r.id, r.isActive)} className="px-2.5 py-1 rounded border text-xs font-semibold">
                    {r.isActive ? "Deactivate" : "Activate"}
                  </button>
                ) : null,
            },
          ]}
        />
      )}

      {data && tab === "audit" && (
        <DataTable
          data={data.auditLogs}
          searchPlaceholder="Search audit logs..."
          searchFilter={(r: any, q) => r.summary.toLowerCase().includes(q) || r.userEmail.toLowerCase().includes(q) || r.module.toLowerCase().includes(q)}
          columns={[
            { key: "dt", header: "Timestamp", render: (r: any) => <span className="text-xs">{formatDateTime(r.createdAt)}</span> },
            { key: "usr", header: "User & Role", render: (r: any) => <div className="text-xs"><div className="font-semibold">{r.userEmail}</div><div className="text-slate-500">{r.roleName}</div></div> },
            { key: "mod", header: "Module", render: (r: any) => <StatusBadge status={r.module} /> },
            { key: "act", header: "Action", render: (r: any) => <StatusBadge status={r.action} /> },
            { key: "sum", header: "Summary", render: (r: any) => <span className="text-xs">{r.summary}</span> },
          ]}
        />
      )}

      <Modal open={showUserModal} onClose={() => setShowUserModal(false)} title="Create ERP User Account">
        <form className="space-y-3" onSubmit={createUser}>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Full Name" required>
              <input required value={uForm.name} onChange={(e) => setUForm({ ...uForm, name: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Login Email" required>
              <input required type="email" value={uForm.email} onChange={(e) => setUForm({ ...uForm, email: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Password" required hint="Minimum 6 characters">
              <input required type="password" minLength={6} value={uForm.password} onChange={(e) => setUForm({ ...uForm, password: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Mobile Phone">
              <input value={uForm.phone} onChange={(e) => setUForm({ ...uForm, phone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Access Role" required>
              <select required value={uForm.roleId} onChange={(e) => setUForm({ ...uForm, roleId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.roles ?? []).map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </FormField>
            <FormField label="Assigned Branch">
              <select value={uForm.branchId} onChange={(e) => setUForm({ ...uForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">All Branches / HQ</option>
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Create User</button>
        </form>
      </Modal>
    </div>
  );
}
