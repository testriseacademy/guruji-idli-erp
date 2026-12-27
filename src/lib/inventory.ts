import { Prisma, InventoryItemType, MovementType } from "@prisma/client";

/**
 * Computes current total quantity on hand for a given branch + rawMaterial or product.
 */
export async function getAvailableStock(
  tx: Prisma.TransactionClient,
  params: {
    branchId: string;
    itemType: InventoryItemType;
    rawMaterialId?: string | null;
    productId?: string | null;
  }
): Promise<number> {
  const agg = await tx.inventoryBatch.aggregate({
    where: {
      branchId: params.branchId,
      itemType: params.itemType,
      status: "ACTIVE",
      rawMaterialId: params.itemType === "RAW_MATERIAL" ? params.rawMaterialId ?? undefined : undefined,
      productId: params.itemType === "FINISHED_PRODUCT" ? params.productId ?? undefined : undefined,
      quantityOnHand: { gt: 0 },
    },
    _sum: { quantityOnHand: true },
  });
  return Number(agg._sum.quantityOnHand ?? 0);
}

/**
 * Adds stock into InventoryBatch (by branch + batchNo) and appends immutable StockMovement.
 */
export async function creditStock(
  tx: Prisma.TransactionClient,
  params: {
    branchId: string;
    itemType: InventoryItemType;
    rawMaterialId?: string | null;
    productId?: string | null;
    batchNo: string;
    quantity: number;
    unitCost: number;
    manufacturedDate?: Date | null;
    expiryDate?: Date | null;
    movementType: MovementType;
    referenceType: string;
    referenceId: string;
    notes?: string;
    createdById: string;
  }
) {
  if (params.quantity <= 0) {
    throw new Error("Credit quantity must be greater than 0");
  }

  const existingBatch = await tx.inventoryBatch.findFirst({
    where: {
      branchId: params.branchId,
      itemType: params.itemType,
      batchNo: params.batchNo,
      rawMaterialId: params.itemType === "RAW_MATERIAL" ? params.rawMaterialId ?? null : null,
      productId: params.itemType === "FINISHED_PRODUCT" ? params.productId ?? null : null,
    },
  });

  let batchId: string;
  if (existingBatch) {
    const updated = await tx.inventoryBatch.update({
      where: { id: existingBatch.id },
      data: {
        quantityOnHand: { increment: params.quantity },
        unitCost: params.unitCost,
        status: "ACTIVE",
        expiryDate: params.expiryDate ?? existingBatch.expiryDate,
      },
    });
    batchId = updated.id;
  } else {
    const created = await tx.inventoryBatch.create({
      data: {
        branchId: params.branchId,
        itemType: params.itemType,
        rawMaterialId: params.itemType === "RAW_MATERIAL" ? params.rawMaterialId ?? null : null,
        productId: params.itemType === "FINISHED_PRODUCT" ? params.productId ?? null : null,
        batchNo: params.batchNo,
        quantityOnHand: params.quantity,
        unitCost: params.unitCost,
        manufacturedDate: params.manufacturedDate ?? new Date(),
        expiryDate: params.expiryDate ?? null,
        status: "ACTIVE",
      },
    });
    batchId = created.id;
  }

  const balanceAfter = await getAvailableStock(tx, {
    branchId: params.branchId,
    itemType: params.itemType,
    rawMaterialId: params.rawMaterialId,
    productId: params.productId,
  });

  await tx.stockMovement.create({
    data: {
      branchId: params.branchId,
      itemType: params.itemType,
      rawMaterialId: params.itemType === "RAW_MATERIAL" ? params.rawMaterialId ?? null : null,
      productId: params.itemType === "FINISHED_PRODUCT" ? params.productId ?? null : null,
      batchId,
      batchNo: params.batchNo,
      movementType: params.movementType,
      quantityChange: params.quantity,
      unitCost: params.unitCost,
      balanceAfter,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      notes: params.notes,
      createdById: params.createdById,
    },
  });

  return { batchId, balanceAfter };
}

/**
 * Deducts stock using FEFO/FIFO (earliest expiryDate first, then earliest createdAt).
 * Returns weighted cost of deducted batches so production/COGS accounting stays exact.
 */
export async function debitStockFefo(
  tx: Prisma.TransactionClient,
  params: {
    branchId: string;
    itemType: InventoryItemType;
    rawMaterialId?: string | null;
    productId?: string | null;
    preferredBatchNo?: string | null;
    quantity: number;
    movementType: MovementType;
    referenceType: string;
    referenceId: string;
    notes?: string;
    createdById: string;
    allowNegative?: boolean;
  }
): Promise<{ totalCost: number; usedBatches: { batchId: string; batchNo: string; qty: number; unitCost: number }[] }> {
  if (params.quantity <= 0) {
    throw new Error("Debit quantity must be greater than 0");
  }

  const batches = await tx.inventoryBatch.findMany({
    where: {
      branchId: params.branchId,
      itemType: params.itemType,
      status: "ACTIVE",
      rawMaterialId: params.itemType === "RAW_MATERIAL" ? params.rawMaterialId ?? undefined : undefined,
      productId: params.itemType === "FINISHED_PRODUCT" ? params.productId ?? undefined : undefined,
      quantityOnHand: { gt: 0 },
      ...(params.preferredBatchNo ? { batchNo: params.preferredBatchNo } : {}),
    },
    orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
  });

  let remaining = params.quantity;
  let totalCost = 0;
  const usedBatches: { batchId: string; batchNo: string; qty: number; unitCost: number }[] = [];

  for (const batch of batches) {
    if (remaining <= 0) break;
    const avail = Number(batch.quantityOnHand);
    if (avail <= 0) continue;

    const take = Math.min(avail, remaining);
    const newQty = Number((avail - take).toFixed(3));
    const unitCost = Number(batch.unitCost);

    await tx.inventoryBatch.update({
      where: { id: batch.id },
      data: {
        quantityOnHand: newQty,
        status: newQty <= 0 ? "DEPLETED" : "ACTIVE",
      },
    });

    totalCost += take * unitCost;
    remaining = Number((remaining - take).toFixed(3));
    usedBatches.push({ batchId: batch.id, batchNo: batch.batchNo, qty: take, unitCost });
  }

  if (remaining > 0.0001) {
    if (!params.allowNegative) {
      throw new Error(
        `Insufficient stock in branch for ${params.itemType} (${params.rawMaterialId || params.productId}). Short by ${remaining.toFixed(3)}.`
      );
    }
    // Fallback negative/untracked adjustment entry only if explicitly permitted
    const fallbackCost =
      params.itemType === "RAW_MATERIAL" && params.rawMaterialId
        ? Number((await tx.rawMaterial.findUnique({ where: { id: params.rawMaterialId } }))?.standardCost ?? 0)
        : params.productId
        ? Number((await tx.product.findUnique({ where: { id: params.productId } }))?.costPrice ?? 0)
        : 0;
    totalCost += remaining * fallbackCost;
  }

  const balanceAfter = await getAvailableStock(tx, {
    branchId: params.branchId,
    itemType: params.itemType,
    rawMaterialId: params.rawMaterialId,
    productId: params.productId,
  });

  await tx.stockMovement.create({
    data: {
      branchId: params.branchId,
      itemType: params.itemType,
      rawMaterialId: params.itemType === "RAW_MATERIAL" ? params.rawMaterialId ?? null : null,
      productId: params.itemType === "FINISHED_PRODUCT" ? params.productId ?? null : null,
      batchId: usedBatches[0]?.batchId ?? null,
      batchNo: usedBatches.map((b) => b.batchNo).join(", ") || params.preferredBatchNo || null,
      movementType: params.movementType,
      quantityChange: -params.quantity,
      unitCost: params.quantity > 0 ? Number((totalCost / params.quantity).toFixed(2)) : 0,
      balanceAfter,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      notes: params.notes,
      createdById: params.createdById,
    },
  });

  return { totalCost: Number(totalCost.toFixed(2)), usedBatches };
}
