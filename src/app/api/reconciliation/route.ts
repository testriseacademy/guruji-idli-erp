import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { getAvailableStock } from "@/lib/inventory";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("RECONCILIATION", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const dateParam = req.nextUrl.searchParams.get("date") || new Date().toISOString().slice(0, 10);

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const branches = await prisma.branch.findMany({
    where: {
      isActive: true,
      type: "OUTLET",
      ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}),
    },
    orderBy: { code: "asc" },
  });

  const targetBranchId = scope.effectiveBranchId || branches[0]?.id;
  const targetDate = new Date(dateParam);
  const startOfDay = new Date(`${dateParam}T00:00:00.000Z`);
  const endOfDay = new Date(`${dateParam}T23:59:59.999Z`);

  const [history, products] = await Promise.all([
    prisma.dailyReconciliation.findMany({
      where: {
        ...(scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {}),
      },
      include: {
        branch: { select: { name: true, code: true } },
        product: { select: { name: true, sku: true, unit: true, costPrice: true } },
        submittedBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
      },
      orderBy: [{ reconciliationDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    }),
    prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
  ]);

  // Compute live daily draft snapshot for targetBranchId + dateParam
  const draftPreview = targetBranchId
    ? await Promise.all(
        products.map(async (prod) => {
          const movementsToday = await prisma.stockMovement.findMany({
            where: {
              branchId: targetBranchId,
              itemType: "FINISHED_PRODUCT",
              productId: prod.id,
              createdAt: { gte: startOfDay, lte: endOfDay },
            },
          });

          const goodsReceived = movementsToday
            .filter((m) => ["BRANCH_GRN_IN", "TRANSFER_IN", "PRODUCTION_FG_IN"].includes(m.movementType))
            .reduce((s, m) => s + Number(m.quantityChange), 0);

          const salesConsumption = movementsToday
            .filter((m) => m.movementType === "SALE_OUT")
            .reduce((s, m) => s + Math.abs(Number(m.quantityChange)), 0);

          const wastage = movementsToday
            .filter((m) => m.movementType === "WASTAGE_OUT")
            .reduce((s, m) => s + Math.abs(Number(m.quantityChange)), 0);

          const currentBatchStock = await prisma.inventoryBatch.aggregate({
            where: { branchId: targetBranchId, itemType: "FINISHED_PRODUCT", productId: prod.id, status: "ACTIVE" },
            _sum: { quantityOnHand: true },
          });

          const netMovementsToday = goodsReceived - salesConsumption - wastage;
          const systemCurrent = Number(currentBatchStock._sum.quantityOnHand ?? 0);
          const openingStock = Math.max(0, Number((systemCurrent - netMovementsToday).toFixed(3)));
          const expectedClosingStock = Number(
            (openingStock + goodsReceived - salesConsumption - wastage).toFixed(3)
          );

          return {
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            unit: prod.unit,
            costPrice: Number(prod.costPrice),
            openingStock,
            goodsReceived: Number(goodsReceived.toFixed(3)),
            salesConsumption: Number(salesConsumption.toFixed(3)),
            wastage: Number(wastage.toFixed(3)),
            expectedClosingStock,
            suggestedActual: systemCurrent,
          };
        })
      )
    : [];

  return NextResponse.json({
    date: targetDate.toISOString().slice(0, 10),
    targetBranchId,
    branches,
    draftPreview,
    history,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? "SUBMIT_RECONCILIATION");

  if (action === "APPROVE_RECONCILIATION") {
    const auth = await requireApiAuth("RECONCILIATION", "canApprove");
    if ("error" in auth) return auth.error;

    const updated = await prisma.dailyReconciliation.update({
      where: { id: String(body.id) },
      data: { status: "APPROVED", approvedById: auth.user.id },
    });
    await writeAuditLog(prisma, {
      user: auth.user,
      branchId: updated.branchId,
      module: "RECONCILIATION",
      action: "APPROVE",
      entityType: "DailyReconciliation",
      entityId: updated.id,
      summary: `Approved reconciliation record ${updated.id}`,
    });
    return NextResponse.json({ reconciliation: updated });
  }

  const auth = await requireApiAuth("RECONCILIATION", "canCreate");
  if ("error" in auth) return auth.error;

  const schema = z.object({
    branchId: z.string(),
    reconciliationDate: z.string(),
    entries: z
      .array(
        z.object({
          productId: z.string(),
          openingStock: z.coerce.number().min(0),
          goodsReceived: z.coerce.number().min(0),
          salesConsumption: z.coerce.number().min(0),
          wastage: z.coerce.number().min(0),
          actualPhysicalStock: z.coerce.number().min(0),
          notes: z.string().optional(),
        })
      )
      .min(1),
  });

  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const scope = resolveBranchScope(auth.user, parsed.data.branchId);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const reconDate = new Date(`${parsed.data.reconciliationDate}T00:00:00.000Z`);

  const records = await prisma.$transaction(async (tx) => {
    const created = [];
    for (const entry of parsed.data.entries) {
      const prod = await tx.product.findUniqueOrThrow({ where: { id: entry.productId } });
      // Core Formula: Opening + Received - Consumption - Wastage = Expected Closing
      const expectedClosingStock = Number(
        (entry.openingStock + entry.goodsReceived - entry.salesConsumption - entry.wastage).toFixed(3)
      );
      const varianceQty = Number((entry.actualPhysicalStock - expectedClosingStock).toFixed(3));
      const varianceValue = Number((varianceQty * Number(prod.costPrice)).toFixed(2));
      const status = Math.abs(varianceQty) > 0.5 ? "FLAGGED" : "SUBMITTED";

      const rec = await tx.dailyReconciliation.upsert({
        where: {
          branchId_reconciliationDate_productId: {
            branchId: parsed.data.branchId,
            reconciliationDate: reconDate,
            productId: entry.productId,
          },
        },
        update: {
          openingStock: entry.openingStock,
          goodsReceived: entry.goodsReceived,
          salesConsumption: entry.salesConsumption,
          wastage: entry.wastage,
          expectedClosingStock,
          actualPhysicalStock: entry.actualPhysicalStock,
          varianceQty,
          varianceValue,
          status,
          submittedById: auth.user.id,
          notes: entry.notes,
        },
        create: {
          branchId: parsed.data.branchId,
          reconciliationDate: reconDate,
          productId: entry.productId,
          openingStock: entry.openingStock,
          goodsReceived: entry.goodsReceived,
          salesConsumption: entry.salesConsumption,
          wastage: entry.wastage,
          expectedClosingStock,
          actualPhysicalStock: entry.actualPhysicalStock,
          varianceQty,
          varianceValue,
          status,
          submittedById: auth.user.id,
          notes: entry.notes,
        },
      });
      created.push(rec);
    }

    await writeAuditLog(tx, {
      user: auth.user,
      branchId: parsed.data.branchId,
      module: "RECONCILIATION",
      action: "CREATE",
      entityType: "DailyReconciliation",
      entityId: parsed.data.reconciliationDate,
      summary: `Submitted ${created.length} daily stock reconciliation entries for ${parsed.data.reconciliationDate}`,
    });

    return created;
  });

  // Return updated available stock sanity reference
  await getAvailableStock(prisma, {
    branchId: parsed.data.branchId,
    itemType: "FINISHED_PRODUCT",
    productId: parsed.data.entries[0].productId,
  });

  return NextResponse.json({ records }, { status: 201 });
}
