import { prisma } from "./prisma";
import { SessionUser } from "./rbac";
import { Prisma } from "@prisma/client";

export async function writeAuditLog(
  tx: Prisma.TransactionClient | typeof prisma,
  params: {
    user: Pick<SessionUser, "id" | "email" | "roleName" | "branchId">;
    branchId?: string | null;
    module: string;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    metadata?: Record<string, unknown>;
  }
) {
  await tx.auditLog.create({
    data: {
      userId: params.user.id,
      userEmail: params.user.email,
      roleName: params.user.roleName,
      branchId: params.branchId ?? params.user.branchId ?? null,
      module: params.module,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary: params.summary,
      metadata: params.metadata ? (params.metadata as Prisma.InputJsonValue) : undefined,
    },
  });
}
