import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { ErpModule } from "@prisma/client";

export async function GET() {
  const auth = await requireApiAuth("SETTINGS_RBAC", "canView");
  if ("error" in auth) return auth.error;

  const [roles, users, auditLogs, branches] = await Promise.all([
    prisma.role.findMany({
      include: { permissions: true, _count: { select: { users: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        isActive: true,
        lastLoginAt: true,
        roleId: true,
        branchId: true,
        role: { select: { id: true, code: true, name: true, scope: true } },
        branch: { select: { id: true, code: true, name: true } },
      },
      orderBy: { name: "asc" },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { branch: { select: { name: true } } },
    }),
    prisma.branch.findMany({ select: { id: true, code: true, name: true, type: true } }),
  ]);

  return NextResponse.json({ roles, users, auditLogs, branches });
}

const permUpdateSchema = z.object({
  type: z.literal("UPDATE_PERMISSION"),
  roleId: z.string(),
  module: z.nativeEnum(ErpModule),
  canView: z.boolean(),
  canCreate: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
  canApprove: z.boolean(),
  canExport: z.boolean(),
});

const createUserSchema = z.object({
  type: z.literal("CREATE_USER"),
  email: z.string().email(),
  name: z.string().min(2),
  phone: z.string().optional(),
  password: z.string().min(6),
  roleId: z.string(),
  branchId: z.string().nullable().optional(),
});

const toggleUserSchema = z.object({
  type: z.literal("TOGGLE_USER"),
  userId: z.string(),
  isActive: z.boolean(),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("SETTINGS_RBAC", "canEdit");
  if ("error" in auth) return auth.error;

  const body = await req.json();

  if (body.type === "UPDATE_PERMISSION") {
    const parsed = permUpdateSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

    const perm = await prisma.rolePermission.upsert({
      where: { roleId_module: { roleId: parsed.data.roleId, module: parsed.data.module } },
      update: {
        canView: parsed.data.canView,
        canCreate: parsed.data.canCreate,
        canEdit: parsed.data.canEdit,
        canDelete: parsed.data.canDelete,
        canApprove: parsed.data.canApprove,
        canExport: parsed.data.canExport,
      },
      create: {
        roleId: parsed.data.roleId,
        module: parsed.data.module,
        canView: parsed.data.canView,
        canCreate: parsed.data.canCreate,
        canEdit: parsed.data.canEdit,
        canDelete: parsed.data.canDelete,
        canApprove: parsed.data.canApprove,
        canExport: parsed.data.canExport,
      },
    });

    await writeAuditLog(prisma, {
      user: auth.user,
      module: "SETTINGS_RBAC",
      action: "UPDATE",
      entityType: "RolePermission",
      entityId: perm.id,
      summary: `Updated RBAC matrix for role ${parsed.data.roleId} on ${parsed.data.module}`,
    });

    return NextResponse.json({ permission: perm });
  }

  if (body.type === "CREATE_USER") {
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    const created = await prisma.user.create({
      data: {
        email: parsed.data.email.toLowerCase().trim(),
        name: parsed.data.name,
        phone: parsed.data.phone ?? null,
        passwordHash,
        roleId: parsed.data.roleId,
        branchId: parsed.data.branchId || null,
      },
      select: { id: true, email: true, name: true, roleId: true, branchId: true, isActive: true },
    });

    await writeAuditLog(prisma, {
      user: auth.user,
      module: "SETTINGS_RBAC",
      action: "CREATE",
      entityType: "User",
      entityId: created.id,
      summary: `Created ERP user ${created.email}`,
    });

    return NextResponse.json({ user: created }, { status: 201 });
  }

  if (body.type === "TOGGLE_USER") {
    const parsed = toggleUserSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

    const updated = await prisma.user.update({
      where: { id: parsed.data.userId },
      data: { isActive: parsed.data.isActive },
      select: { id: true, email: true, isActive: true },
    });

    await writeAuditLog(prisma, {
      user: auth.user,
      module: "SETTINGS_RBAC",
      action: "UPDATE",
      entityType: "User",
      entityId: updated.id,
      summary: `Set user ${updated.email} active=${updated.isActive}`,
    });

    return NextResponse.json({ user: updated });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}
