export type RoleScope = "ALL" | "OWN_BRANCH" | "CENTRAL_KITCHEN";

export type PermissionAction =
  | "canView"
  | "canCreate"
  | "canEdit"
  | "canDelete"
  | "canApprove"
  | "canExport";

export type ErpModuleKey =
  | "DASHBOARD"
  | "PURCHASE"
  | "INVENTORY"
  | "PRODUCTION"
  | "BRANCH_KITCHEN"
  | "POS_SALES"
  | "RECONCILIATION"
  | "FINANCE"
  | "HR"
  | "CRM"
  | "QUALITY"
  | "BRANCHES"
  | "REPORTS"
  | "SETTINGS_RBAC";

export const ALL_MODULES: { key: ErpModuleKey; label: string; href: string }[] = [
  { key: "DASHBOARD", label: "Dashboard", href: "/dashboard" },
  { key: "PURCHASE", label: "Purchase Management", href: "/purchase" },
  { key: "INVENTORY", label: "Inventory Management", href: "/inventory" },
  { key: "PRODUCTION", label: "Production & Kitchen", href: "/production" },
  { key: "BRANCH_KITCHEN", label: "Branch <-> CK Orders", href: "/branch-kitchen" },
  { key: "POS_SALES", label: "POS & Billing", href: "/pos" },
  { key: "RECONCILIATION", label: "Daily Reconciliation", href: "/reconciliation" },
  { key: "FINANCE", label: "Finance & GST", href: "/finance" },
  { key: "HR", label: "Employees & HR", href: "/hr" },
  { key: "CRM", label: "CRM & Loyalty", href: "/crm" },
  { key: "QUALITY", label: "Quality & Hygiene", href: "/quality" },
  { key: "BRANCHES", label: "Multi-Branch", href: "/branches" },
  { key: "REPORTS", label: "Reports & Analytics", href: "/reports" },
  { key: "SETTINGS_RBAC", label: "RBAC & Settings", href: "/settings" },
];

export interface SessionPermission {
  module: ErpModuleKey;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canExport: boolean;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  roleId: string;
  roleCode: string;
  roleName: string;
  scope: RoleScope;
  branchId: string | null;
  branchName: string | null;
  branchType: "CENTRAL_KITCHEN" | "OUTLET" | null;
  permissions: SessionPermission[];
}

export function hasPermission(
  user: SessionUser,
  module: ErpModuleKey,
  action: PermissionAction = "canView"
): boolean {
  if (user.roleCode === "SUPER_ADMIN") return true;
  const perm = user.permissions.find((p) => p.module === module);
  if (!perm) return false;
  return Boolean(perm[action]);
}

export function resolveBranchScope(
  user: SessionUser,
  requestedBranchId?: string | null
): { allowedBranchIds: string[] | null; effectiveBranchId: string | null; error?: string } {
  if (user.scope === "ALL") {
    return {
      allowedBranchIds: null,
      effectiveBranchId: requestedBranchId || null,
    };
  }
  if (!user.branchId) {
    return {
      allowedBranchIds: [],
      effectiveBranchId: null,
      error: "User account is missing an assigned branch for branch-isolated access.",
    };
  }
  if (requestedBranchId && requestedBranchId !== user.branchId) {
    return {
      allowedBranchIds: [user.branchId],
      effectiveBranchId: user.branchId,
      error: "Access denied: you can only view or modify records for your assigned branch.",
    };
  }
  return {
    allowedBranchIds: [user.branchId],
    effectiveBranchId: user.branchId,
  };
}
