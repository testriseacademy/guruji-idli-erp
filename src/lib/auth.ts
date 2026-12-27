import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";
import {
  ErpModuleKey,
  PermissionAction,
  RoleScope,
  SessionUser,
  hasPermission,
} from "./rbac";

export const SESSION_COOKIE_NAME = "guruji_erp_session";

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("JWT_SECRET must be set to at least 16 characters in production.");
    }
    return new TextEncoder().encode("guruji-idli-dev-fallback-secret-change-in-env");
  }
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(userId: string): Promise<string> {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(getJwtSecret());
}

export async function verifySessionToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const userId = await verifySessionToken(token);
  if (!userId) return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      role: { include: { permissions: true } },
      branch: true,
    },
  });

  if (!user || !user.isActive) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roleId: user.role.id,
    roleCode: user.role.code,
    roleName: user.role.name,
    scope: user.role.scope as RoleScope,
    branchId: user.branchId,
    branchName: user.branch?.name ?? null,
    branchType: (user.branch?.type as "CENTRAL_KITCHEN" | "OUTLET" | undefined) ?? null,
    permissions: user.role.permissions.map((p) => ({
      module: p.module as ErpModuleKey,
      canView: p.canView,
      canCreate: p.canCreate,
      canEdit: p.canEdit,
      canDelete: p.canDelete,
      canApprove: p.canApprove,
      canExport: p.canExport,
    })),
  };
}

export async function requireApiAuth(
  module?: ErpModuleKey,
  action: PermissionAction = "canView"
): Promise<{ user: SessionUser } | { error: NextResponse }> {
  const user = await getSessionUser();
  if (!user) {
    return {
      error: NextResponse.json({ error: "Authentication required" }, { status: 401 }),
    };
  }
  if (module && !hasPermission(user, module, action)) {
    return {
      error: NextResponse.json(
        { error: `Permission denied for ${module} (${action})` },
        { status: 403 }
      ),
    };
  }
  return { user };
}
