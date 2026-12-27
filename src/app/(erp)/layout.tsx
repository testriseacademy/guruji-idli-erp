import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import ErpShell from "@/components/ErpShell";

export const dynamic = "force-dynamic";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }

  // Compute live operational alerts summary for top bar bell
  const branchFilter = user.scope === "ALL" || !user.branchId ? {} : { branchId: user.branchId };
  const soon = new Date(Date.now() + 4 * 86400000);

  const [rawMaterials, rmBatches, expiringCount, pendingRequestsCount] = await Promise.all([
    prisma.rawMaterial.findMany({ where: { isActive: true }, select: { id: true, minStockLevel: true } }),
    prisma.inventoryBatch.findMany({
      where: { itemType: "RAW_MATERIAL", status: "ACTIVE", quantityOnHand: { gt: 0 } },
      select: { rawMaterialId: true, quantityOnHand: true },
    }),
    prisma.inventoryBatch.count({
      where: { ...branchFilter, status: "ACTIVE", quantityOnHand: { gt: 0 }, expiryDate: { lte: soon } },
    }),
    prisma.branchStockRequest.count({
      where: {
        ...(user.scope === "OWN_BRANCH" && user.branchId ? { branchId: user.branchId } : {}),
        status: { in: ["PENDING", "APPROVED", "IN_PRODUCTION", "PACKED"] },
      },
    }),
  ]);

  const totals = new Map<string, number>();
  for (const b of rmBatches) {
    if (b.rawMaterialId) {
      totals.set(b.rawMaterialId, (totals.get(b.rawMaterialId) ?? 0) + Number(b.quantityOnHand));
    }
  }
  const lowStockCount = rawMaterials.filter(
    (rm) => (totals.get(rm.id) ?? 0) < Number(rm.minStockLevel)
  ).length;

  return (
    <ErpShell
      user={user}
      alertsSummary={{ lowStockCount, expiringCount, pendingRequestsCount }}
    >
      {children}
    </ErpShell>
  );
}
