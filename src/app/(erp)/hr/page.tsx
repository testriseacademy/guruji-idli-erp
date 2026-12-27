"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  UserPlus,
  CalendarCheck,
  Banknote,
  Clock,
  LogIn,
  LogOut,
  Calculator,
  CheckCircle2,
  History,
  Check,
  X,
} from "lucide-react";
import { useErpUser } from "@/components/ErpShell";
import { PageHeader, DataTable, StatusBadge, Modal, AlertBanner, FormField } from "@/components/UiPrimitives";
import { formatCurrency, formatDate } from "@/lib/utils";
import { hasPermission } from "@/lib/rbac";

type Tab = "attendance" | "employees" | "leaves" | "payroll" | "shifts";

function getLocalYesterday(todayStr?: string): string {
  const base = todayStr ? new Date(`${todayStr}T12:00:00`) : new Date();
  base.setDate(base.getDate() - 1);
  return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`;
}

export default function HrPage() {
  const user = useErpUser();
  const isSelfService = user.roleCode === "EMPLOYEE";
  const [tab, setTab] = useState<Tab>("attendance");
  const [rosterDate, setRosterDate] = useState(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  });
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [showEmpModal, setShowEmpModal] = useState(false);
  const [showAttModal, setShowAttModal] = useState(false);
  const [showPastModal, setShowPastModal] = useState(false);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);

  const [empForm, setEmpForm] = useState({ branchId: user.branchId || "", fullName: "", phone: "", email: "", department: "KITCHEN", designation: "", salaryType: "MONTHLY", baseSalary: "22000", overtimeHourlyRate: "120" });
  const [attForm, setAttForm] = useState({ employeeId: "", attendanceDate: rosterDate, status: "PRESENT", checkInTime: "07:00", checkOutTime: "16:00", overtimeHours: "0", performanceRating: "5" });
  const [pastForm, setPastForm] = useState({
    attendanceDate: getLocalYesterday(),
    status: "PRESENT",
    checkInTime: "07:00",
    checkOutTime: "16:00",
    remarks: "",
  });
  const [shiftForm, setShiftForm] = useState({ employeeId: "", shiftDate: rosterDate, shiftName: "MORNING_PREP", startTime: "05:30", endTime: "14:00" });
  const [leaveForm, setLeaveForm] = useState({ employeeId: "", leaveType: "PAID", startDate: rosterDate, endDate: rosterDate, totalDays: "1", reason: "" });
  const [payForm, setPayForm] = useState({ employeeId: "", month: String(new Date().getMonth() + 1), year: String(new Date().getFullYear()), workingDays: "26", allowances: "0", deductions: "0" });
  const [bulkMonth, setBulkMonth] = useState(String(new Date().getMonth() + 1));
  const [bulkYear, setBulkYear] = useState(String(new Date().getFullYear()));
  const [bulkDays, setBulkDays] = useState("26");

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (!isSelfService && rosterDate) qs.set("rosterDate", rosterDate);
    const res = await fetch(`/api/hr?${qs.toString()}`);
    if (res.ok) {
      const json = await res.json();
      setData(json);
      if (json.todayStr) {
        setPastForm((p) => ({
          ...p,
          attendanceDate: p.attendanceDate >= json.todayStr ? getLocalYesterday(json.todayStr) : p.attendanceDate,
        }));
      }
      if (json.branches?.length && !empForm.branchId) {
        setEmpForm((f) => ({ ...f, branchId: json.branches[0].id }));
      }
      if (json.employees?.length && !attForm.employeeId) {
        const eid = json.employees[0].id;
        setAttForm((f) => ({ ...f, employeeId: eid }));
        setShiftForm((f) => ({ ...f, employeeId: eid }));
        setLeaveForm((f) => ({ ...f, employeeId: eid }));
        setPayForm((f) => ({ ...f, employeeId: eid }));
      }
    }
  }, [attForm.employeeId, empForm.branchId, isSelfService, rosterDate]);

  useEffect(() => {
    load();
  }, [load]);

  async function postAction(
    payload: Record<string, unknown>,
    close?: () => void,
    onJson?: (json: any) => string
  ) {
    setMsg("");
    setErr("");
    const res = await fetch("/api/hr", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(typeof json.error === "string" ? json.error : "HR operation failed");
      return;
    }
    setMsg(onJson ? onJson(json) : "Saved cleanly.");
    close?.();
    load();
  }

  const curEmp = data?.currentEmployee;
  const todayStr = data?.todayStr || rosterDate;
  const todayAtt = curEmp
    ? (data?.attendance ?? []).find(
        (a: any) =>
          a.employeeId === curEmp.id &&
          String(a.attendanceDate).slice(0, 10) === todayStr
      )
    : null;
  const canManageHr = !isSelfService && hasPermission(user, "HR", "canCreate");
  const canApproveHr = !isSelfService && hasPermission(user, "HR", "canApprove");
  const pendingAttendance = data?.pendingAttendance ?? [];

  // STRICT EMPLOYEE-ONLY PRESENTY PORTAL (Nothing else shown)
  if (isSelfService) {
    return (
      <div className="space-y-5 max-w-4xl mx-auto">
        <PageHeader
          title="My Presenty (Punch In / Punch Out)"
          subtitle="Mark today's Punch In & Punch Out, or request past presenty for Mandar Sir's approval"
        />

        {msg && <AlertBanner title="Success" message={msg} tone="info" />}
        {err && <AlertBanner title="Notice" message={err} tone="error" />}

        {curEmp && (
          <div className="bg-white border-2 border-orange-200 rounded-2xl p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded bg-slate-900 text-white font-mono text-xs font-bold">
                    {curEmp.employeeCode}
                  </span>
                  <h2 className="text-xl font-bold text-slate-900">{curEmp.fullName}</h2>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {curEmp.designation} • {curEmp.branch?.name} • Today: <strong>{todayStr}</strong>
                </p>
              </div>

              {todayAtt ? (
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-full">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>
                    {todayAtt.status} • In: {todayAtt.checkInTime || "—"}
                    {todayAtt.checkOutTime ? ` • Out: ${todayAtt.checkOutTime}` : " (Working Now)"}
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-full">
                  Not Punched In Today
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() =>
                  postAction(
                    { action: "SELF_MARK_ATTENDANCE", mode: "PUNCH_IN", status: "PRESENT" },
                    undefined,
                    (j) => `Punch In marked PRESENT at ${j.attendance?.checkInTime || "now"}!`
                  )
                }
                className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-sm"
              >
                <LogIn className="w-4 h-4" /><span>Punch In (Present)</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  postAction(
                    { action: "SELF_MARK_ATTENDANCE", mode: "PUNCH_IN", status: "HALF_DAY" },
                    undefined,
                    (j) => `Punch In marked HALF DAY at ${j.attendance?.checkInTime || "now"}!`
                  )
                }
                className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm shadow-sm"
              >
                <LogIn className="w-4 h-4" /><span>Punch In (Half Day)</span>
              </button>

              <button
                type="button"
                disabled={!todayAtt}
                onClick={() =>
                  postAction(
                    { action: "SELF_MARK_ATTENDANCE", mode: "PUNCH_OUT", checkOut: true },
                    undefined,
                    (j) => `Punch Out marked at ${j.attendance?.checkOutTime || "now"}!`
                  )
                }
                className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-bold text-sm shadow-sm"
              >
                <LogOut className="w-4 h-4" /><span>Punch Out</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPastModal(true)}
                className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl border-2 border-orange-500 bg-orange-50 hover:bg-orange-100 text-orange-800 font-bold text-sm"
              >
                <History className="w-4 h-4" /><span>Mark Past Presenty</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-bold text-slate-900">My Presenty History</h3>
          <DataTable
            data={data?.attendance ?? []}
            emptyMessage="No presenty records yet."
            columns={[
              { key: "dt", header: "Date", render: (r: any) => <span className="font-semibold">{formatDate(r.attendanceDate)}</span> },
              { key: "st", header: "Presenty", render: (r: any) => <StatusBadge status={r.status} /> },
              { key: "in", header: "Punch In", render: (r: any) => <span className="font-mono text-xs">{r.checkInTime || "—"}</span> },
              { key: "out", header: "Punch Out", render: (r: any) => <span className="font-mono text-xs">{r.checkOutTime || "—"}</span> },
              {
                key: "app",
                header: "Mandar Sir Approval",
                render: (r: any) => (
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={r.approvalStatus || "APPROVED"} />
                    {r.isBackdated && <span className="text-[10px] font-semibold text-orange-700 bg-orange-50 px-1.5 py-0.5 rounded">Past Request</span>}
                  </div>
                ),
              },
              { key: "rmk", header: "Notes", render: (r: any) => <span className="text-xs text-slate-600">{r.remarks || "—"}</span> },
            ]}
          />
        </div>

        {/* Past Presenty Request Modal */}
        <Modal open={showPastModal} onClose={() => setShowPastModal(false)} title="Mark Past Presenty (Sent to Mandar Sir for Approval)">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              postAction(
                { action: "REQUEST_PAST_ATTENDANCE", ...pastForm },
                () => setShowPastModal(false),
                () => `Past presenty request for ${pastForm.attendanceDate} sent to Mandar Sir for approval.`
              );
            }}
          >
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Select the previous date you worked. Once <strong>Mandar Sir approves</strong>, it will count in your salary.
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Past Date" required>
                <input
                  required
                  type="date"
                  max={getLocalYesterday(todayStr)}
                  value={pastForm.attendanceDate}
                  onChange={(e) => setPastForm({ ...pastForm, attendanceDate: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                />
              </FormField>
              <FormField label="Presenty Type" required>
                <select
                  value={pastForm.status}
                  onChange={(e) => setPastForm({ ...pastForm, status: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                >
                  <option value="PRESENT">Full Day (Present)</option>
                  <option value="HALF_DAY">Half Day</option>
                </select>
              </FormField>
              <FormField label="In Time">
                <input type="time" value={pastForm.checkInTime} onChange={(e) => setPastForm({ ...pastForm, checkInTime: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
              <FormField label="Out Time">
                <input type="time" value={pastForm.checkOutTime} onChange={(e) => setPastForm({ ...pastForm, checkOutTime: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </FormField>
            </div>
            <FormField label="Reason (Why punch was missed)" required>
              <input
                required
                placeholder="e.g. Phone off / Forgot to punch in morning rush"
                value={pastForm.remarks}
                onChange={(e) => setPastForm({ ...pastForm, remarks: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm"
              />
            </FormField>
            <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">
              Submit Past Presenty to Mandar Sir
            </button>
          </form>
        </Modal>
      </div>
    );
  }

  // MANAGER / MANDAR SIR (OWNER) HR & SALARY VIEW
  const rosterMap = new Map<string, any>();
  for (const r of data?.rosterAttendance ?? []) {
    rosterMap.set(r.employeeId, r);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff, Presenty & Salary Management"
        subtitle="Approve Past Presenty Requests, Mark Absent/Unpunched Staff Present Directly, & Auto-Calculate Salary"
        actions={
          canManageHr && (
            <>
              <button type="button" onClick={() => setShowAttModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-semibold">
                <CalendarCheck className="w-3.5 h-3.5" /><span>Mark Attendance</span>
              </button>
              <button type="button" onClick={() => setShowPayModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold">
                <Banknote className="w-3.5 h-3.5" /><span>Calculate Payroll</span>
              </button>
              <button type="button" onClick={() => setShowShiftModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border bg-white text-slate-700 text-xs font-semibold">
                <Clock className="w-3.5 h-3.5" /><span>Schedule Shift</span>
              </button>
              <button type="button" onClick={() => setShowEmpModal(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                <UserPlus className="w-3.5 h-3.5" /><span>Register Employee</span>
              </button>
            </>
          )
        }
      />

      {msg && <AlertBanner title="Success" message={msg} tone="info" />}
      {err && <AlertBanner title="Error" message={err} tone="error" />}

      {/* Pending Past Presenty Approval Banner for Mandar Sir */}
      {canApproveHr && pendingAttendance.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-amber-900">
              Pending Past Presenty Requests for Approval ({pendingAttendance.length})
            </h2>
            <span className="text-xs text-amber-800">Counts in salary immediately once approved</span>
          </div>
          <div className="space-y-2">
            {pendingAttendance.map((pa: any) => (
              <div key={pa.id} className="bg-white rounded-lg border border-amber-200 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    {pa.employee?.fullName} ({pa.employee?.employeeCode}) • {pa.branch?.name}
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    Date: <strong>{formatDate(pa.attendanceDate)}</strong> • Requested: <strong>{pa.status}</strong> ({pa.checkInTime || "—"} to {pa.checkOutTime || "—"}) • Reason: {pa.remarks || "—"}
                  </div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      postAction(
                        { action: "APPROVE_ATTENDANCE", attendanceId: pa.id },
                        undefined,
                        () => `Approved presenty for ${pa.employee?.fullName} (${formatDate(pa.attendanceDate)}). Added to salary!`
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    <Check className="w-3.5 h-3.5" /><span>Approve</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      postAction(
                        { action: "REJECT_ATTENDANCE", attendanceId: pa.id },
                        undefined,
                        () => `Rejected past presenty request for ${pa.employee?.fullName}.`
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                  >
                    <X className="w-3.5 h-3.5" /><span>Reject</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "attendance", label: `Presenty Roster & Approvals${pendingAttendance.length ? ` (${pendingAttendance.length})` : ""}` },
          { key: "employees", label: `Employees (${data?.employees?.length ?? 0})` },
          { key: "payroll", label: "Month-End Salary" },
          { key: "leaves", label: "Paid / Unpaid Leaves" },
          { key: "shifts", label: "Shift Schedule" },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key as Tab)} className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${tab === t.key ? "bg-orange-600 text-white" : "bg-white border border-slate-200 text-slate-600"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Attendance Roster + History */}
      {data && tab === "attendance" && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Daily Staff Presenty Roster — Mark Direct If Staff Forgot
                </h2>
                <p className="text-xs text-slate-500">
                  Even if an employee did not punch in, Mandar Sir can click Present / Half Day here directly — it auto-counts in Month-End Salary!
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-600">Select Date:</span>
                <input
                  type="date"
                  value={rosterDate}
                  onChange={(e) => setRosterDate(e.target.value)}
                  className="px-2.5 py-1.5 border border-orange-300 rounded-lg text-xs font-semibold"
                />
              </div>
            </div>

            <DataTable
              data={data.employees}
              pageSize={15}
              searchPlaceholder="Search staff member..."
              searchFilter={(e: any, q) => e.fullName.toLowerCase().includes(q) || e.employeeCode.toLowerCase().includes(q)}
              columns={[
                { key: "emp", header: "Staff Member", render: (e: any) => <div><div className="font-bold text-slate-900">{e.fullName}</div><div className="text-[11px] text-slate-500 font-mono">{e.employeeCode} • {e.branch.name}</div></div> },
                {
                  key: "cur",
                  header: `Status on ${formatDate(rosterDate)}`,
                  render: (e: any) => {
                    const rec = rosterMap.get(e.id);
                    if (!rec) return <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">Not Marked Yet</span>;
                    return (
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={rec.status} />
                        <StatusBadge status={rec.approvalStatus || "APPROVED"} />
                      </div>
                    );
                  },
                },
                {
                  key: "tm",
                  header: "In / Out",
                  render: (e: any) => {
                    const rec = rosterMap.get(e.id);
                    return <span className="text-xs font-mono">{rec ? `${rec.checkInTime || "—"} - ${rec.checkOutTime || "—"}` : "—"}</span>;
                  },
                },
                {
                  key: "act",
                  header: "Mandar Sir Quick Mark (Salary Counted)",
                  render: (e: any) =>
                    canManageHr ? (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            postAction(
                              { action: "MARK_ATTENDANCE", employeeId: e.id, attendanceDate: rosterDate, status: "PRESENT" },
                              undefined,
                              () => `Marked ${e.fullName} PRESENT for ${rosterDate} (Added to Salary).`
                            )
                          }
                          className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          Present
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            postAction(
                              { action: "MARK_ATTENDANCE", employeeId: e.id, attendanceDate: rosterDate, status: "HALF_DAY" },
                              undefined,
                              () => `Marked ${e.fullName} HALF DAY for ${rosterDate}.`
                            )
                          }
                          className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold"
                        >
                          Half Day
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            postAction(
                              { action: "MARK_ATTENDANCE", employeeId: e.id, attendanceDate: rosterDate, status: "ABSENT" },
                              undefined,
                              () => `Marked ${e.fullName} ABSENT for ${rosterDate}.`
                            )
                          }
                          className="px-2.5 py-1 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
                        >
                          Absent
                        </button>
                      </div>
                    ) : null,
                },
              ]}
            />
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">Complete Presenty & Past Request Log</h3>
            <DataTable
              data={data.attendance}
              columns={[
                { key: "dt", header: "Date", render: (r: any) => formatDate(r.attendanceDate) },
                { key: "emp", header: "Employee", render: (r: any) => `${r.employee.fullName} (${r.employee.employeeCode})` },
                { key: "br", header: "Branch", render: (r: any) => r.branch.name },
                { key: "st", header: "Presenty Status", render: (r: any) => <StatusBadge status={r.status} /> },
                { key: "tm", header: "In / Out", render: (r: any) => `${r.checkInTime || "—"} - ${r.checkOutTime || "—"}` },
                { key: "ot", header: "OT", render: (r: any) => `${Number(r.overtimeHours)}h` },
                {
                  key: "app",
                  header: "Approval",
                  render: (r: any) =>
                    r.approvalStatus === "PENDING" && canApproveHr ? (
                      <div className="flex gap-1">
                        <button type="button" onClick={() => postAction({ action: "APPROVE_ATTENDANCE", attendanceId: r.id })} className="px-2 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">Approve</button>
                        <button type="button" onClick={() => postAction({ action: "REJECT_ATTENDANCE", attendanceId: r.id })} className="px-2 py-1 rounded bg-rose-600 text-white text-xs font-semibold">Reject</button>
                      </div>
                    ) : (
                      <StatusBadge status={r.approvalStatus || "APPROVED"} />
                    ),
                },
              ]}
            />
          </div>
        </div>
      )}

      {data && tab === "employees" && (
        <DataTable
          data={data.employees}
          searchPlaceholder="Search employee name, ID, department..."
          searchFilter={(r: any, q) => r.fullName.toLowerCase().includes(q) || r.employeeCode.toLowerCase().includes(q) || r.department.toLowerCase().includes(q)}
          columns={[
            { key: "id", header: "Login ID", render: (r: any) => <span className="font-mono font-bold text-slate-900">{r.employeeCode}</span> },
            { key: "name", header: "Name & Mobile (Initial Password)", render: (r: any) => <div><div className="font-semibold">{r.fullName}</div><div className="text-xs text-slate-500">Mobile: {r.phone}</div></div> },
            { key: "dept", header: "Dept & Role", render: (r: any) => <div><div>{r.department}</div><div className="text-xs text-slate-500">{r.designation}</div></div> },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "sal", header: "Base Salary", render: (r: any) => `${formatCurrency(r.baseSalary)} (${r.salaryType})` },
            { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {data && tab === "shifts" && (
        <DataTable
          data={data.shifts}
          columns={[
            { key: "dt", header: "Date", render: (r: any) => formatDate(r.shiftDate) },
            { key: "emp", header: "Employee", render: (r: any) => r.employee.fullName },
            { key: "br", header: "Branch", render: (r: any) => r.branch.name },
            { key: "sh", header: "Shift", render: (r: any) => <StatusBadge status={r.shiftName} /> },
            { key: "tm", header: "Timing", render: (r: any) => `${r.startTime} - ${r.endTime}` },
          ]}
        />
      )}

      {data && tab === "leaves" && (
        <div className="space-y-3">
          {hasPermission(user, "HR", "canCreate") && (
            <button type="button" onClick={() => setShowLeaveModal(true)} className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">+ Apply Leave (Paid / Unpaid)</button>
          )}
          <DataTable
            data={data.leaves}
            columns={[
              { key: "emp", header: "Employee", render: (r: any) => `${r.employee.fullName} (${r.employee.employeeCode})` },
              { key: "tp", header: "Leave Type", render: (r: any) => <StatusBadge status={r.leaveType} /> },
              { key: "dt", header: "Dates", render: (r: any) => `${formatDate(r.startDate)} to ${formatDate(r.endDate)} (${Number(r.totalDays)}d)` },
              { key: "rsn", header: "Reason", render: (r: any) => r.reason },
              { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.status} /> },
              {
                key: "act",
                header: "Approval",
                render: (r: any) =>
                  r.status === "PENDING" && canApproveHr ? (
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => postAction({ action: "APPROVE_LEAVE", leaveId: r.id })} className="px-2 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">Approve</button>
                      <button type="button" onClick={() => postAction({ action: "REJECT_LEAVE", leaveId: r.id })} className="px-2 py-1 rounded bg-rose-600 text-white text-xs font-semibold">Reject</button>
                    </div>
                  ) : (
                    r.approvedBy?.name || "—"
                  ),
              },
            ]}
          />
        </div>
      )}

      {data && tab === "payroll" && (
        <div className="space-y-4">
          {canManageHr && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end justify-between gap-3 shadow-sm">
              <div>
                <h3 className="text-sm font-bold text-slate-900">One-Click Month-End Salary Calculation</h3>
                <p className="text-xs text-slate-500">
                  Counts all Approved Punch Ins + Approved Past Presenty + Mandar Sir Direct Marks + Approved PAID Leaves. UNPAID leaves automatically reduce payable days.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <FormField label="Month">
                  <input type="number" min="1" max="12" value={bulkMonth} onChange={(e) => setBulkMonth(e.target.value)} className="w-16 px-2.5 py-1.5 border rounded-lg text-xs" />
                </FormField>
                <FormField label="Year">
                  <input type="number" value={bulkYear} onChange={(e) => setBulkYear(e.target.value)} className="w-20 px-2.5 py-1.5 border rounded-lg text-xs" />
                </FormField>
                <FormField label="Working Days">
                  <input type="number" min="1" max="31" value={bulkDays} onChange={(e) => setBulkDays(e.target.value)} className="w-20 px-2.5 py-1.5 border rounded-lg text-xs" />
                </FormField>
                <button
                  type="button"
                  onClick={() =>
                    postAction(
                      { action: "GENERATE_ALL_PAYROLL", month: Number(bulkMonth), year: Number(bulkYear), workingDays: Number(bulkDays) },
                      undefined,
                      (json) => `Calculated month-end salary for ${json.count ?? 0} employees (${bulkMonth}/${bulkYear}).`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <Calculator className="w-3.5 h-3.5" /><span>Calculate All Staff Salary</span>
                </button>
              </div>
            </div>
          )}

          <DataTable
            data={data.payrolls}
            columns={[
              { key: "no", header: "Payroll No", render: (r: any) => <span className="font-mono font-bold">{r.payrollNumber}</span> },
              { key: "emp", header: "Employee", render: (r: any) => <div><div className="font-semibold">{r.employee.fullName}</div><div className="text-xs text-slate-500">{r.month}/{r.year} • {r.branch.name}</div></div> },
              { key: "days", header: "Approved Present + Paid Leave", render: (r: any) => `${Number(r.presentDays)}d + ${Number(r.approvedPaidLeaveDays)}d Paid / ${r.workingDays}d` },
              { key: "ot", header: "OT Pay", render: (r: any) => `${Number(r.overtimeHours)}h (${formatCurrency(r.overtimePay)})` },
              { key: "net", header: "Net Month-End Salary", render: (r: any) => <span className="font-bold text-slate-900">{formatCurrency(r.netSalary)}</span> },
              { key: "st", header: "Status", render: (r: any) => <StatusBadge status={r.paymentStatus} /> },
              {
                key: "pay",
                header: "Disburse",
                render: (r: any) =>
                  r.paymentStatus === "PENDING" && canApproveHr ? (
                    <button type="button" onClick={() => postAction({ action: "PAY_SALARY", payrollId: r.id, paymentMode: "BANK_TRANSFER" })} className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">Pay Salary</button>
                  ) : (
                    <span className="text-xs text-slate-500">{r.referenceNo || r.paymentStatus}</span>
                  ),
              },
            ]}
          />
        </div>
      )}

      {/* Employee Modal */}
      <Modal open={showEmpModal} onClose={() => setShowEmpModal(false)} title="Register New Employee (Auto Login Created)">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const phone = empForm.phone;
            postAction(
              { action: "CREATE_EMPLOYEE", ...empForm },
              () => setShowEmpModal(false),
              (json) => `Employee Created! Login ID: ${json.employee?.employeeCode} | Initial Password (Mobile): ${phone}`
            );
          }}
        >
          <div className="p-2.5 rounded-lg bg-orange-50 border border-orange-200 text-xs text-orange-900">
            Employee login will be created automatically: <strong>Login ID = Generated Employee ID (GI-EMP-xxx)</strong> and <strong>Initial Password = Mobile Number</strong> (Strictly Presenty Portal).
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Employee Full Name" required>
              <input required value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Mobile Number" required hint="Used as initial password">
              <input required value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Assigned Branch" required>
              <select required value={empForm.branchId} onChange={(e) => setEmpForm({ ...empForm, branchId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(data?.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FormField>
            <FormField label="Department" required>
              <select value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["KITCHEN", "PRODUCTION", "SALES_COUNTER", "DISPATCH", "ACCOUNTS", "QUALITY", "ADMIN"].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </FormField>
            <FormField label="Designation / Role" required hint="e.g. Cook / Counter Staff">
              <input required value={empForm.designation} onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Monthly Base Salary (₹)" required>
              <input required type="number" value={empForm.baseSalary} onChange={(e) => setEmpForm({ ...empForm, baseSalary: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Generate Employee ID, Login & Save</button>
        </form>
      </Modal>

      {/* Manager Mark Attendance Modal */}
      <Modal open={showAttModal} onClose={() => setShowAttModal(false)} title="Mark Employee Presenty Directly (Counts in Salary)">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "MARK_ATTENDANCE", ...attForm }, () => setShowAttModal(false)); }}>
          <FormField label="Select Employee" required>
            <select required value={attForm.employeeId} onChange={(e) => setAttForm({ ...attForm, employeeId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.employees ?? []).map((emp: any) => <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Attendance Date" required>
              <input required type="date" value={attForm.attendanceDate} onChange={(e) => setAttForm({ ...attForm, attendanceDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Presenty Status" required>
              <select value={attForm.status} onChange={(e) => setAttForm({ ...attForm, status: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["PRESENT", "HALF_DAY", "ABSENT", "PAID_LEAVE", "UNPAID_LEAVE", "WEEK_OFF"].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </FormField>
            <FormField label="Overtime Hours">
              <input type="number" step="0.5" value={attForm.overtimeHours} onChange={(e) => setAttForm({ ...attForm, overtimeHours: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Performance Rating (1-5)">
              <input type="number" min="1" max="5" value={attForm.performanceRating} onChange={(e) => setAttForm({ ...attForm, performanceRating: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Save Approved Presenty</button>
        </form>
      </Modal>

      {/* Shift Modal */}
      <Modal open={showShiftModal} onClose={() => setShowShiftModal(false)} title="Schedule Employee Shift">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "SCHEDULE_SHIFT", ...shiftForm }, () => setShowShiftModal(false)); }}>
          <FormField label="Select Employee" required>
            <select required value={shiftForm.employeeId} onChange={(e) => setShiftForm({ ...shiftForm, employeeId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.employees ?? []).map((emp: any) => <option key={emp.id} value={emp.id}>{emp.fullName}</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Shift Date" required>
              <input required type="date" value={shiftForm.shiftDate} onChange={(e) => setShiftForm({ ...shiftForm, shiftDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Shift Name" required>
              <select value={shiftForm.shiftName} onChange={(e) => setShiftForm({ ...shiftForm, shiftName: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                {["MORNING_PREP", "DAY_COUNTER", "EVENING_COUNTER", "NIGHT_FERMENTATION"].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </FormField>
            <FormField label="Start Time" required>
              <input required value={shiftForm.startTime} onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="End Time" required>
              <input required value={shiftForm.endTime} onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm">Assign Shift</button>
        </form>
      </Modal>

      {/* Leave Modal — Only PAID and UNPAID leave types */}
      <Modal open={showLeaveModal} onClose={() => setShowLeaveModal(false)} title="Apply Leave (Paid / Unpaid)">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "REQUEST_LEAVE", ...leaveForm }, () => setShowLeaveModal(false)); }}>
          <FormField label="Select Employee" required>
            <select required value={leaveForm.employeeId} onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.employees ?? []).map((emp: any) => <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Leave Type" required hint="Paid adds to salary days; Unpaid deducts">
              <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="PAID">Paid Leave (Salary Paid)</option>
                <option value="UNPAID">Unpaid Leave (No Pay)</option>
              </select>
            </FormField>
            <FormField label="Total Leave Days" required>
              <input required type="number" step="0.5" value={leaveForm.totalDays} onChange={(e) => setLeaveForm({ ...leaveForm, totalDays: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="From Date" required>
              <input required type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="To Date" required>
              <input required type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <FormField label="Reason for Leave" required>
            <input required value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">Submit Leave Request</button>
        </form>
      </Modal>

      {/* Single Employee Payroll Calculation Modal */}
      <Modal open={showPayModal} onClose={() => setShowPayModal(false)} title="Calculate Employee Month-End Salary">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); postAction({ action: "GENERATE_PAYROLL", ...payForm }, () => setShowPayModal(false)); }}>
          <FormField label="Select Employee" required>
            <select required value={payForm.employeeId} onChange={(e) => setPayForm({ ...payForm, employeeId: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
              {(data?.employees ?? []).map((emp: any) => <option key={emp.id} value={emp.id}>{emp.fullName} ({formatCurrency(emp.baseSalary)})</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Month (1-12)" required>
              <input required type="number" min="1" max="12" value={payForm.month} onChange={(e) => setPayForm({ ...payForm, month: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Year" required>
              <input required type="number" value={payForm.year} onChange={(e) => setPayForm({ ...payForm, year: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Working Days" required>
              <input required type="number" value={payForm.workingDays} onChange={(e) => setPayForm({ ...payForm, workingDays: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Bonus / Allowances (₹)">
              <input type="number" value={payForm.allowances} onChange={(e) => setPayForm({ ...payForm, allowances: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
            <FormField label="Advance / Deductions (₹)">
              <input type="number" value={payForm.deductions} onChange={(e) => setPayForm({ ...payForm, deductions: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </FormField>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-emerald-600 text-white font-semibold text-sm">Calculate Salary from Presenty & Approved Leaves</button>
        </form>
      </Modal>
    </div>
  );
}
