"use client";

import React, { useMemo, useState } from "react";
import { Search, ChevronLeft, ChevronRight, X, AlertTriangle } from "lucide-react";

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  icon,
  tone = "default",
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  tone?: "default" | "orange" | "green" | "red" | "blue";
}) {
  const toneClasses: Record<string, string> = {
    default: "bg-white border-slate-200",
    orange: "bg-gradient-to-br from-orange-50 to-white border-orange-200",
    green: "bg-gradient-to-br from-emerald-50 to-white border-emerald-200",
    red: "bg-gradient-to-br from-rose-50 to-white border-rose-200",
    blue: "bg-gradient-to-br from-sky-50 to-white border-sky-200",
  };
  return (
    <div className={`rounded-xl border p-4 shadow-sm ${toneClasses[tone]}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
        {icon && <div className="text-slate-400">{icon}</div>}
      </div>
      <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900">{value}</div>
      {subtext && <div className="mt-1 text-xs text-slate-500">{subtext}</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = (status || "").toUpperCase();
  let cls = "bg-slate-100 text-slate-700 border-slate-200";
  if (
    [
      "PASS",
      "APPROVED",
      "RECEIVED",
      "DELIVERED",
      "COMPLETED",
      "PAID",
      "ACTIVE",
      "OPTIMAL",
      "NORMAL",
      "OK",
      "RESOLVED",
      "CONSENTED",
      "QUEUED",
    ].includes(s)
  ) {
    cls = "bg-emerald-50 text-emerald-700 border-emerald-200";
  } else if (
    [
      "PENDING",
      "PENDING_APPROVAL",
      "IN_PRODUCTION",
      "IN_TRANSIT",
      "DISPATCHED",
      "PARTIALLY_RECEIVED",
      "PACKED",
      "CONDITIONAL_PASS",
      "WARNING",
      "DUE_SOON",
      "OPEN",
      "SUBMITTED",
      "IN_PROGRESS",
    ].includes(s)
  ) {
    cls = "bg-amber-50 text-amber-800 border-amber-200";
  } else if (
    [
      "FAIL",
      "REJECTED",
      "CANCELLED",
      "REVERSED",
      "BREACH",
      "EXPIRED",
      "FLAGGED",
      "HIGH",
      "CRITICAL",
      "ABSENT",
      "UNDER_MAINTENANCE",
      "DISCREPANCY",
      "DISCREPANCY_REPORTED",
      "SKIPPED_NO_CONSENT",
    ].includes(s)
  ) {
    cls = "bg-rose-50 text-rose-700 border-rose-200";
  }

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${cls}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function AlertBanner({
  title,
  message,
  tone = "warning",
}: {
  title: string;
  message: string;
  tone?: "warning" | "error" | "info";
}) {
  const cls =
    tone === "error"
      ? "bg-rose-50 border-rose-200 text-rose-800"
      : tone === "info"
      ? "bg-sky-50 border-sky-200 text-sky-900"
      : "bg-amber-50 border-amber-200 text-amber-900";
  return (
    <div className={`rounded-xl border px-4 py-3 flex items-start gap-3 text-sm ${cls}`}>
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        <span className="font-semibold">{title}: </span>
        <span>{message}</span>
      </div>
    </div>
  );
}

export interface ColumnDef<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  className?: string;
}

export function DataTable<T>({
  data,
  columns,
  searchPlaceholder = "Search...",
  searchFilter,
  pageSize = 10,
  emptyMessage = "No records found.",
  extraFilters,
}: {
  data: T[];
  columns: ColumnDef<T>[];
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  pageSize?: number;
  emptyMessage?: string;
  extraFilters?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    if (!query.trim() || !searchFilter) return data;
    const q = query.toLowerCase().trim();
    return data.filter((r) => searchFilter(r, q));
  }, [data, query, searchFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {(searchFilter || extraFilters) && (
        <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
          {searchFilter && (
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder={searchPlaceholder}
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
          )}
          {extraFilters && <div className="flex flex-wrap items-center gap-2">{extraFilters}</div>}
        </div>
      )}

      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full text-left text-xs sm:text-sm min-w-[520px]">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`px-4 py-3 whitespace-nowrap ${c.className ?? ""}`}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {slice.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-400 text-sm">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              slice.map((row, idx) => (
                <tr key={idx} className="hover:bg-orange-50/30 transition">
                  {columns.map((c) => (
                    <td key={c.key} className={`px-4 py-3 align-top ${c.className ?? ""}`}>
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > pageSize && (
        <div className="px-4 py-2.5 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 bg-slate-50/50">
          <span>
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of{" "}
            {filtered.length} records
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="p-1.5 rounded border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-medium">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              className="p-1.5 rounded border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FormField({
  label,
  hint,
  required,
  children,
}: {
  label?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      {label && (
        <label className="block text-xs font-semibold text-slate-700">
          {label}
          {required && <span className="text-rose-600 ml-0.5">*</span>}
          {hint && <span className="ml-1.5 font-normal text-[11px] text-slate-400">({hint})</span>}
        </label>
      )}
      {children}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto">
      <div className={`bg-white rounded-t-2xl sm:rounded-2xl shadow-xl border border-slate-200 w-full ${maxWidth} sm:my-8 safe-bottom`}>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white rounded-t-2xl z-10">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 pr-2">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 min-w-[36px] min-h-[36px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5 max-h-[82vh] sm:max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
