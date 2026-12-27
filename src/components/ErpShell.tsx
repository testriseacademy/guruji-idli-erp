"use client";

import React, { createContext, useContext, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  ShoppingCart,
  Boxes,
  Factory,
  Truck,
  ReceiptIndianRupee,
  ClipboardCheck,
  Wallet,
  Users,
  HeartHandshake,
  ShieldAlert,
  Building2,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Bell,
  PlusCircle,
  ChevronDown,
  KeyRound,
} from "lucide-react";
import { ErpModuleKey, SessionUser, hasPermission } from "@/lib/rbac";
import { Modal, FormField } from "@/components/UiPrimitives";

const UserContext = createContext<SessionUser | null>(null);
export function useErpUser() {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error("useErpUser must be used inside ErpShell");
  return ctx;
}

const DAILY_ITEMS: { module: ErpModuleKey; title: string; href: string; icon: React.ReactNode }[] = [
  { module: "DASHBOARD", title: "Sales & Profit Home", href: "/dashboard", icon: <LayoutDashboard className="w-4 h-4" /> },
  { module: "POS_SALES", title: "Daily Sales & Adhik", href: "/pos", icon: <ReceiptIndianRupee className="w-4 h-4" /> },
  { module: "INVENTORY", title: "Stock & Batter Cap.", href: "/inventory", icon: <Boxes className="w-4 h-4" /> },
  { module: "PURCHASE", title: "Purchase & Suppliers", href: "/purchase", icon: <ShoppingCart className="w-4 h-4" /> },
  { module: "PRODUCTION", title: "Kitchen & Batter", href: "/production", icon: <Factory className="w-4 h-4" /> },
  { module: "BRANCH_KITCHEN", title: "Branch Orders", href: "/branch-kitchen", icon: <Truck className="w-4 h-4" /> },
  { module: "BRANCHES", title: "Our Branches", href: "/branches", icon: <Building2 className="w-4 h-4" /> },
  { module: "FINANCE", title: "Hisab, Cash & Profit", href: "/finance", icon: <Wallet className="w-4 h-4" /> },
  { module: "REPORTS", title: "Reports (Excel/PDF)", href: "/reports", icon: <BarChart3 className="w-4 h-4" /> },
];

const MORE_ITEMS: { module: ErpModuleKey; title: string; href: string; icon: React.ReactNode }[] = [
  { module: "RECONCILIATION", title: "Closing Stock Check", href: "/reconciliation", icon: <ClipboardCheck className="w-4 h-4" /> },
  { module: "HR", title: "Staff & Salary", href: "/hr", icon: <Users className="w-4 h-4" /> },
  { module: "CRM", title: "Customers & Offers", href: "/crm", icon: <HeartHandshake className="w-4 h-4" /> },
  { module: "QUALITY", title: "Hygiene & Temp", href: "/quality", icon: <ShieldAlert className="w-4 h-4" /> },
  { module: "SETTINGS_RBAC", title: "Staff Access (RBAC)", href: "/settings", icon: <Settings className="w-4 h-4" /> },
];

export default function ErpShell({
  user,
  alertsSummary,
  children,
}: {
  user: SessionUser;
  alertsSummary: { lowStockCount: number; expiringCount: number; pendingRequestsCount: number };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const visibleDaily = DAILY_ITEMS.filter((i) => hasPermission(user, i.module, "canView"));
  const visibleMore = MORE_ITEMS.filter((i) => hasPermission(user, i.module, "canView"));

  const inMoreSection = MORE_ITEMS.some(
    (m) => pathname === m.href || pathname.startsWith(m.href + "/")
  );
  const [showMore, setShowMore] = useState<boolean>(
    inMoreSection || user.roleCode === "EMPLOYEE" || visibleDaily.length <= 2
  );
  const [showPwModal, setShowPwModal] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwMsg("");
    setPwErr("");
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setPwErr("New password and confirm password do not match.");
      return;
    }
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setPwErr(json.error || "Could not change password.");
      return;
    }
    setPwMsg("Password updated! Use your new password on next login.");
    setPwForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const totalAlerts =
    alertsSummary.lowStockCount +
    alertsSummary.expiringCount +
    alertsSummary.pendingRequestsCount;

  const isEmployeeOnly = user.roleCode === "EMPLOYEE";
  const renderLink = (item: { module: ErpModuleKey; title: string; href: string; icon: React.ReactNode }) => {
    const active = pathname === item.href || pathname.startsWith(item.href + "/");
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={() => setSidebarOpen(false)}
        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
          active
            ? "bg-orange-600 text-white shadow-sm"
            : "text-slate-300 hover:bg-slate-800 hover:text-white"
        }`}
      >
        {item.icon}
        <span className="truncate">{item.title}</span>
      </Link>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 w-64">
      <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
        <Link href={isEmployeeOnly ? "/hr" : "/dashboard"} className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-orange-600 flex items-center justify-center font-bold text-white shadow">
            G
          </div>
          <div>
            <div className="text-sm font-bold text-white leading-tight">Guruji Idli</div>
            <div className="text-[11px] text-orange-300">
              {isEmployeeOnly ? "Staff Presenty Portal" : "Business Control"}
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
        {isEmployeeOnly ? (
          <div>
            <div className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-orange-300">
              Presenty Menu
            </div>
            <div className="space-y-0.5">
              {renderLink({
                module: "HR",
                title: "My Presenty (In / Out)",
                href: "/hr",
                icon: <Users className="w-4 h-4" />,
              })}
            </div>
          </div>
        ) : (
          <>
            {visibleDaily.length > 0 && (
              <div>
                <div className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-orange-300">
                  Main Menu
                </div>
                <div className="space-y-0.5">{visibleDaily.map(renderLink)}</div>
              </div>
            )}

            {visibleMore.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowMore((v) => !v)}
                  className="w-full px-3 mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400 hover:text-slate-200"
                >
                  <span>More Tools ({visibleMore.length})</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition ${showMore ? "rotate-180" : ""}`} />
                </button>
                {showMore && <div className="space-y-0.5">{visibleMore.map(renderLink)}</div>}
              </div>
            )}
          </>
        )}
      </div>

      <div className="p-3 border-t border-slate-800 bg-slate-950/60">
        <div className="px-2 py-1.5 mb-2">
          <div className="text-xs font-semibold text-white truncate">{user.name}</div>
          <div className="text-[11px] text-orange-300 truncate">{user.roleName}</div>
          <div className="text-[10px] text-slate-400 truncate mt-0.5">
            {user.branchName ? `Branch: ${user.branchName}` : "All Branches"}
          </div>
        </div>
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => {
              setPwMsg("");
              setPwErr("");
              setShowPwModal(true);
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Change Password</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white text-xs font-semibold transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <UserContext.Provider value={user}>
      <div className="min-h-screen flex bg-slate-50">
        <aside className="hidden lg:block shrink-0">{sidebarContent}</aside>

        {sidebarOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="relative z-10">{sidebarContent}</div>
            <div className="flex-1 bg-slate-900/60" onClick={() => setSidebarOpen(false)} />
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-1.5 rounded-lg border border-slate-200 text-slate-600"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-orange-50 text-orange-800 border border-orange-200 truncate">
                {user.branchName ? user.branchName : "All Guruji Idli Branches"}
              </span>
              <span className="hidden md:inline-block text-xs text-slate-500">
                Signed in: <strong className="text-slate-700">{user.name}</strong>
              </span>
            </div>

            {!isEmployeeOnly && (
              <div className="flex items-center gap-2">
                {hasPermission(user, "POS_SALES", "canCreate") && (
                  <Link
                    href="/pos"
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>New Bill / Adhik</span>
                  </Link>
                )}
                {hasPermission(user, "BRANCHES", "canCreate") && user.scope === "ALL" && (
                  <Link
                    href="/branches"
                    className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Branches</span>
                  </Link>
                )}

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setNotifOpen((v) => !v)}
                    className="relative p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
                  >
                    <Bell className="w-4 h-4" />
                    {totalAlerts > 0 && (
                      <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                        {totalAlerts > 9 ? "9+" : totalAlerts}
                      </span>
                    )}
                  </button>
                  {notifOpen && (
                    <div className="absolute right-0 mt-2 w-72 bg-white rounded-xl shadow-lg border border-slate-200 p-3 z-50 text-xs space-y-2">
                      <div className="font-bold text-slate-800 border-b border-slate-100 pb-1.5">
                        Alerts Summary
                      </div>
                      <Link
                        href="/purchase"
                        onClick={() => setNotifOpen(false)}
                        className="block p-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900"
                      >
                        Low Stock Materials: <strong>{alertsSummary.lowStockCount}</strong> items
                      </Link>
                      <Link
                        href="/inventory"
                        onClick={() => setNotifOpen(false)}
                        className="block p-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-900"
                      >
                        Expiring Soon: <strong>{alertsSummary.expiringCount}</strong> batches
                      </Link>
                      <Link
                        href="/branch-kitchen"
                        onClick={() => setNotifOpen(false)}
                        className="block p-2 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-900"
                      >
                        Pending Branch Orders: <strong>{alertsSummary.pendingRequestsCount}</strong>
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            )}
          </header>

          <main className="flex-1 p-3 sm:p-6 pb-24 lg:pb-6 max-w-[1500px] w-full mx-auto">{children}</main>
        </div>
      </div>

      {/* App-like Mobile Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.06)] safe-bottom no-print">
        {isEmployeeOnly ? (
          <div className="grid grid-cols-2 h-16">
            <Link
              href="/hr"
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                pathname.startsWith("/hr") ? "text-orange-600" : "text-slate-500"
              }`}
            >
              <Users className="w-5 h-5" />
              <span>My Presenty</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setPwMsg("");
                setPwErr("");
                setShowPwModal(true);
              }}
              className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-500"
            >
              <KeyRound className="w-5 h-5" />
              <span>Password</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-5 h-16">
            {[
              { module: "DASHBOARD" as ErpModuleKey, label: "Home", href: "/dashboard", icon: <LayoutDashboard className="w-5 h-5" /> },
              { module: "INVENTORY" as ErpModuleKey, label: "Stock", href: "/inventory", icon: <Boxes className="w-5 h-5" /> },
              { module: "PRODUCTION" as ErpModuleKey, label: "Kitchen", href: "/production", icon: <Factory className="w-5 h-5" /> },
              { module: "HR" as ErpModuleKey, label: "Presenty", href: "/hr", icon: <Users className="w-5 h-5" /> },
            ].map((item) => {
              const allowed = hasPermission(user, item.module, "canView");
              const active = pathname === item.href || pathname.startsWith(item.href + "/");
              return allowed ? (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                    active ? "text-orange-600" : "text-slate-500"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Link>
              ) : (
                <span key={item.href} className="flex flex-col items-center justify-center gap-0.5 text-[11px] text-slate-300">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
              );
            })}
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-600"
            >
              <Menu className="w-5 h-5" />
              <span>Menu</span>
            </button>
          </div>
        )}
      </nav>

      <Modal open={showPwModal} onClose={() => setShowPwModal(false)} title="Change Account Password" maxWidth="max-w-md">
        <form onSubmit={handleChangePassword} className="space-y-3">
          {pwMsg && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{pwMsg}</div>}
          {pwErr && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">{pwErr}</div>}
          <FormField label="Current Password" hint="For new staff, this is your mobile number" required>
            <input
              type="password"
              required
              value={pwForm.currentPassword}
              onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg text-sm"
            />
          </FormField>
          <FormField label="New Password" hint="Minimum 6 characters" required>
            <input
              type="password"
              required
              minLength={6}
              value={pwForm.newPassword}
              onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg text-sm"
            />
          </FormField>
          <FormField label="Confirm New Password" required>
            <input
              type="password"
              required
              minLength={6}
              value={pwForm.confirmPassword}
              onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg text-sm"
            />
          </FormField>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-orange-600 text-white font-semibold text-sm">
            Update Password
          </button>
        </form>
      </Modal>
    </UserContext.Provider>
  );
}
