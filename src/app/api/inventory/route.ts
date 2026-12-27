import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { creditStock, debitStockFefo, getAvailableStock } from "@/lib/inventory";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("INVENTORY", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const itemTypeParam = req.nextUrl.searchParams.get("itemType");
  const search = (req.nextUrl.searchParams.get("search") ?? "").toLowerCase().trim();

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  const [batches, movements, wastageRecords, transfers, verifications, branches, rawMaterials, products, batterRecipe] =
    await Promise.all([
      prisma.inventoryBatch.findMany({
        where: {
          ...branchWhere,
          ...(itemTypeParam ? { itemType: itemTypeParam as never } : {}),
          quantityOnHand: { gt: 0 },
        },
        include: {
          branch: { select: { id: true, name: true, code: true, type: true } },
          rawMaterial: { select: { id: true, sku: true, name: true, unit: true, category: true, minStockLevel: true } },
          product: { select: { id: true, sku: true, name: true, unit: true, category: true, minStockLevel: true } },
        },
        orderBy: [{ expiryDate: "asc" }, { createdAt: "desc" }],
      }),
      prisma.stockMovement.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true, code: true } },
          rawMaterial: { select: { name: true, unit: true } },
          product: { select: { name: true, unit: true } },
          createdBy: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.wastageRecord.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true } },
          rawMaterial: { select: { name: true } },
          product: { select: { name: true } },
          recordedBy: { select: { name: true } },
        },
        orderBy: { recordedAt: "desc" },
        take: 50,
      }),
      prisma.stockTransfer.findMany({
        where: scope.effectiveBranchId
          ? { OR: [{ fromBranchId: scope.effectiveBranchId }, { toBranchId: scope.effectiveBranchId }] }
          : {},
        include: {
          fromBranch: { select: { id: true, name: true, code: true } },
          toBranch: { select: { id: true, name: true, code: true } },
          initiatedBy: { select: { name: true } },
          items: true,
        },
        orderBy: { transferDate: "desc" },
        take: 50,
      }),
      prisma.stockVerification.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true } },
          verifiedBy: { select: { name: true } },
          items: true,
        },
        orderBy: { verifiedAt: "desc" },
        take: 30,
      }),
      prisma.branch.findMany({ where: { isActive: true }, orderBy: { code: "asc" } }),
      prisma.rawMaterial.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      prisma.recipe.findFirst({
        where: { isActive: true, product: { category: "BATTER" } },
        include: { ingredients: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);

  const filteredBatches = batches.filter((b) => {
    if (!search) return true;
    const itemName = b.rawMaterial?.name ?? b.product?.name ?? "";
    const sku = b.rawMaterial?.sku ?? b.product?.sku ?? "";
    return (
      itemName.toLowerCase().includes(search) ||
      sku.toLowerCase().includes(search) ||
      b.batchNo.toLowerCase().includes(search) ||
      b.branch.name.toLowerCase().includes(search)
    );
  });

  const now = new Date();
  const soonThreshold = new Date(now.getTime() + 4 * 86400000);
  let totalValuation = 0;

  const formattedBatches = filteredBatches.map((b) => {
    const qty = Number(b.quantityOnHand);
    const cost = Number(b.unitCost);
    const value = Number((qty * cost).toFixed(2));
    totalValuation += value;
    const isExpired = b.expiryDate ? b.expiryDate < now : false;
    const isExpiringSoon = b.expiryDate ? !isExpired && b.expiryDate <= soonThreshold : false;
    const minLevel = Number(b.rawMaterial?.minStockLevel ?? b.product?.minStockLevel ?? 0);

    return {
      ...b,
      quantityOnHand: qty,
      unitCost: cost,
      valuation: value,
      itemName: b.rawMaterial?.name ?? b.product?.name ?? "Unknown",
      sku: b.rawMaterial?.sku ?? b.product?.sku ?? "",
      unit: b.rawMaterial?.unit ?? b.product?.unit ?? "",
      category: b.rawMaterial?.category ?? b.product?.category ?? "",
      minStockLevel: minLevel,
      isExpired,
      isExpiringSoon,
    };
  });

  // Compute aggregated Raw Material stock + 1kg Batter Capacity estimation
  const rmQtyMap = new Map<string, number>();
  for (const b of batches) {
    if (b.itemType === "RAW_MATERIAL" && b.rawMaterialId && b.status === "ACTIVE") {
      rmQtyMap.set(b.rawMaterialId, (rmQtyMap.get(b.rawMaterialId) ?? 0) + Number(b.quantityOnHand));
    }
  }
  const batterYield = batterRecipe ? Number(batterRecipe.standardYieldQty) || 100 : 100;
  const batterPerKgMap = new Map<string, number>();
  if (batterRecipe) {
    for (const ing of batterRecipe.ingredients) {
      batterPerKgMap.set(ing.rawMaterialId, Number(ing.quantityRequired) / batterYield);
    }
  }

  let overallMaxBatterKg: number | null = null;
  let limitingMaterialName: string | null = null;

  const rawMaterialSummary = rawMaterials.map((rm) => {
    const currentStock = Number((rmQtyMap.get(rm.id) ?? 0).toFixed(3));
    const reorderQty = Number(rm.reorderQty);
    const minStockLevel = Number(rm.minStockLevel);
    const baseCap = Math.max(reorderQty, minStockLevel, 1);
    const stockPct = Math.round((currentStock / baseCap) * 100);
    const alertTone = stockPct <= 20 ? "RED" : stockPct <= 30 ? "ORANGE" : "GREEN";
    const batterQtyPerKg = batterPerKgMap.get(rm.id) ?? null;
    const maxBatterKg =
      batterQtyPerKg && batterQtyPerKg > 0 ? Math.floor(currentStock / batterQtyPerKg) : null;

    if (maxBatterKg !== null && (overallMaxBatterKg === null || maxBatterKg < overallMaxBatterKg)) {
      overallMaxBatterKg = maxBatterKg;
      limitingMaterialName = rm.name;
    }

    return {
      id: rm.id,
      sku: rm.sku,
      name: rm.name,
      category: rm.category,
      unit: rm.unit,
      standardCost: Number(rm.standardCost),
      minStockLevel,
      reorderQty,
      currentStock,
      stockPct,
      alertTone,
      batterQtyPerKg,
      maxBatterKg,
    };
  });

  return NextResponse.json({
    batches: formattedBatches,
    rawMaterialSummary,
    overallMaxBatterKg: overallMaxBatterKg ?? 0,
    limitingMaterialName,
    batterRecipeName: batterRecipe?.name ?? null,
    totalValuation: Number(totalValuation.toFixed(2)),
    movements,
    wastageRecords,
    transfers,
    verifications,
    branches,
    rawMaterials,
    products,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("INVENTORY", "canCreate");
  if ("error" in auth) return auth.error;

  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "RECORD_WASTAGE") {
      const schema = z.object({
        branchId: z.string(),
        itemType: z.enum(["RAW_MATERIAL", "FINISHED_PRODUCT"]),
        rawMaterialId: z.string().optional().nullable(),
        productId: z.string().optional().nullable(),
        batchNo: z.string().optional(),
        quantity: z.coerce.number().positive(),
        stage: z.enum(["STORAGE", "PRODUCTION", "TRANSIT", "COUNTER", "EXPIRED"]),
        reason: z.string().min(3),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const wastage = await prisma.$transaction(async (tx) => {
        const wastId = generateDocNumber("GI-WST");
        const { totalCost, usedBatches } = await debitStockFefo(tx, {
          branchId: parsed.data.branchId,
          itemType: parsed.data.itemType,
          rawMaterialId: parsed.data.rawMaterialId,
          productId: parsed.data.productId,
          preferredBatchNo: parsed.data.batchNo,
          quantity: parsed.data.quantity,
          movementType: "WASTAGE_OUT",
          referenceType: "WASTAGE",
          referenceId: wastId,
          notes: `${parsed.data.stage}: ${parsed.data.reason}`,
          createdById: auth.user.id,
        });

        let unit = "kg";
        if (parsed.data.itemType === "RAW_MATERIAL" && parsed.data.rawMaterialId) {
          unit = (await tx.rawMaterial.findUniqueOrThrow({ where: { id: parsed.data.rawMaterialId } })).unit;
        } else if (parsed.data.productId) {
          unit = (await tx.product.findUniqueOrThrow({ where: { id: parsed.data.productId } })).unit;
        }

        const record = await tx.wastageRecord.create({
          data: {
            branchId: parsed.data.branchId,
            itemType: parsed.data.itemType,
            rawMaterialId: parsed.data.rawMaterialId || null,
            productId: parsed.data.productId || null,
            batchId: usedBatches[0]?.batchId ?? null,
            batchNo: usedBatches[0]?.batchNo ?? parsed.data.batchNo ?? null,
            quantity: parsed.data.quantity,
            unit,
            estimatedCost: totalCost,
            stage: parsed.data.stage,
            reason: parsed.data.reason,
            recordedById: auth.user.id,
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "INVENTORY",
          action: "CREATE",
          entityType: "WastageRecord",
          entityId: record.id,
          summary: `Recorded wastage of ${parsed.data.quantity} ${unit} (${parsed.data.stage}, ₹${totalCost})`,
        });

        return record;
      });

      return NextResponse.json({ wastage }, { status: 201 });
    }

    if (action === "STOCK_TRANSFER") {
      const schema = z.object({
        fromBranchId: z.string(),
        toBranchId: z.string(),
        notes: z.string().optional(),
        immediateReceive: z.boolean().default(true),
        items: z.array(
          z.object({
            itemType: z.enum(["RAW_MATERIAL", "FINISHED_PRODUCT"]),
            rawMaterialId: z.string().optional().nullable(),
            productId: z.string().optional().nullable(),
            quantity: z.coerce.number().positive(),
            batchNo: z.string().optional(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
      if (parsed.data.fromBranchId === parsed.data.toBranchId) {
        return NextResponse.json({ error: "Source and destination branch must differ" }, { status: 400 });
      }

      const scope = resolveBranchScope(auth.user, parsed.data.fromBranchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const transfer = await prisma.$transaction(async (tx) => {
        const transferNo = generateDocNumber("GI-TRF");
        const transferItems = [];

        for (const item of parsed.data.items) {
          const itemName =
            item.itemType === "RAW_MATERIAL" && item.rawMaterialId
              ? (await tx.rawMaterial.findUniqueOrThrow({ where: { id: item.rawMaterialId } })).name
              : item.productId
              ? (await tx.product.findUniqueOrThrow({ where: { id: item.productId } })).name
              : "Item";

          const { totalCost, usedBatches } = await debitStockFefo(tx, {
            branchId: parsed.data.fromBranchId,
            itemType: item.itemType,
            rawMaterialId: item.rawMaterialId,
            productId: item.productId,
            preferredBatchNo: item.batchNo,
            quantity: item.quantity,
            movementType: "TRANSFER_OUT",
            referenceType: "TRANSFER",
            referenceId: transferNo,
            notes: `Stock transfer ${transferNo}`,
            createdById: auth.user.id,
          });

          const avgCost = item.quantity > 0 ? Number((totalCost / item.quantity).toFixed(2)) : 0;
          const batchNo = usedBatches[0]?.batchNo || item.batchNo || generateDocNumber("TRF");

          if (parsed.data.immediateReceive) {
            await creditStock(tx, {
              branchId: parsed.data.toBranchId,
              itemType: item.itemType,
              rawMaterialId: item.rawMaterialId,
              productId: item.productId,
              batchNo,
              quantity: item.quantity,
              unitCost: avgCost,
              movementType: "TRANSFER_IN",
              referenceType: "TRANSFER",
              referenceId: transferNo,
              notes: `Received stock transfer ${transferNo}`,
              createdById: auth.user.id,
            });
          }

          transferItems.push({
            itemType: item.itemType,
            rawMaterialId: item.rawMaterialId || null,
            productId: item.productId || null,
            itemName,
            batchNo,
            sentQty: item.quantity,
            receivedQty: parsed.data.immediateReceive ? item.quantity : null,
            unitCost: avgCost,
          });
        }

        const created = await tx.stockTransfer.create({
          data: {
            transferNumber: transferNo,
            fromBranchId: parsed.data.fromBranchId,
            toBranchId: parsed.data.toBranchId,
            status: parsed.data.immediateReceive ? "RECEIVED" : "IN_TRANSIT",
            initiatedById: auth.user.id,
            receivedById: parsed.data.immediateReceive ? auth.user.id : null,
            receivedAt: parsed.data.immediateReceive ? new Date() : null,
            notes: parsed.data.notes,
            items: { create: transferItems },
          },
          include: { items: true },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.fromBranchId,
          module: "INVENTORY",
          action: "CREATE",
          entityType: "StockTransfer",
          entityId: created.id,
          summary: `Stock Transfer ${transferNo} (${created.status})`,
        });

        return created;
      });

      return NextResponse.json({ transfer }, { status: 201 });
    }

    if (action === "PHYSICAL_VERIFICATION") {
      const schema = z.object({
        branchId: z.string(),
        notes: z.string().optional(),
        items: z.array(
          z.object({
            itemType: z.enum(["RAW_MATERIAL", "FINISHED_PRODUCT"]),
            rawMaterialId: z.string().optional().nullable(),
            productId: z.string().optional().nullable(),
            physicalQty: z.coerce.number().min(0),
            reason: z.string().optional(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const verification = await prisma.$transaction(async (tx) => {
        const verNo = generateDocNumber("GI-AUD");
        const verItems = [];

        for (const item of parsed.data.items) {
          const systemQty = await getAvailableStock(tx, {
            branchId: parsed.data.branchId,
            itemType: item.itemType,
            rawMaterialId: item.rawMaterialId,
            productId: item.productId,
          });

          let itemName = "Item";
          let unitCost = 0;
          if (item.itemType === "RAW_MATERIAL" && item.rawMaterialId) {
            const rm = await tx.rawMaterial.findUniqueOrThrow({ where: { id: item.rawMaterialId } });
            itemName = rm.name;
            unitCost = Number(rm.standardCost);
          } else if (item.productId) {
            const prod = await tx.product.findUniqueOrThrow({ where: { id: item.productId } });
            itemName = prod.name;
            unitCost = Number(prod.costPrice);
          }

          const variance = Number((item.physicalQty - systemQty).toFixed(3));
          if (variance > 0) {
            await creditStock(tx, {
              branchId: parsed.data.branchId,
              itemType: item.itemType,
              rawMaterialId: item.rawMaterialId,
              productId: item.productId,
              batchNo: `ADJ-${verNo}`,
              quantity: variance,
              unitCost,
              movementType: "ADJUSTMENT_IN",
              referenceType: "VERIFICATION",
              referenceId: verNo,
              notes: `Physical verification surplus (${item.reason || "Audit"})`,
              createdById: auth.user.id,
            });
          } else if (variance < 0) {
            await debitStockFefo(tx, {
              branchId: parsed.data.branchId,
              itemType: item.itemType,
              rawMaterialId: item.rawMaterialId,
              productId: item.productId,
              quantity: Math.abs(variance),
              movementType: "ADJUSTMENT_OUT",
              referenceType: "VERIFICATION",
              referenceId: verNo,
              notes: `Physical verification shortage (${item.reason || "Audit"})`,
              createdById: auth.user.id,
            });
          }

          verItems.push({
            itemType: item.itemType,
            rawMaterialId: item.rawMaterialId || null,
            productId: item.productId || null,
            itemName,
            systemQty,
            physicalQty: item.physicalQty,
            varianceQty: variance,
            varianceCost: Number((variance * unitCost).toFixed(2)),
            adjustmentApplied: true,
            reason: item.reason || null,
          });
        }

        const created = await tx.stockVerification.create({
          data: {
            verificationNumber: verNo,
            branchId: parsed.data.branchId,
            verifiedById: auth.user.id,
            notes: parsed.data.notes,
            items: { create: verItems },
          },
          include: { items: true },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "INVENTORY",
          action: "CREATE",
          entityType: "StockVerification",
          entityId: created.id,
          summary: `Completed Physical Stock Verification ${verNo} (${verItems.length} items)`,
        });

        return created;
      });

      return NextResponse.json({ verification }, { status: 201 });
    }

    if (action === "ADD_MANUAL_STOCK") {
      const schema = z.object({
        branchId: z.string(),
        itemType: z.enum(["RAW_MATERIAL", "FINISHED_PRODUCT"]),
        rawMaterialId: z.string().optional().nullable(),
        productId: z.string().optional().nullable(),
        quantity: z.coerce.number().positive(),
        unitCost: z.coerce.number().min(0).optional(),
        batchNo: z.string().optional(),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const res = await prisma.$transaction(async (tx) => {
        let cost = parsed.data.unitCost;
        let shelfDays = 90;
        if (parsed.data.itemType === "RAW_MATERIAL" && parsed.data.rawMaterialId) {
          const rm = await tx.rawMaterial.findUniqueOrThrow({ where: { id: parsed.data.rawMaterialId } });
          cost = cost ?? Number(rm.standardCost);
          shelfDays = rm.shelfLifeDays;
        } else if (parsed.data.productId) {
          const prod = await tx.product.findUniqueOrThrow({ where: { id: parsed.data.productId } });
          cost = cost ?? Number(prod.costPrice);
          shelfDays = prod.shelfLifeDays;
        }
        const refNo = generateDocNumber("MAN-IN");
        const batchNo = parsed.data.batchNo?.trim() || refNo;
        const credited = await creditStock(tx, {
          branchId: parsed.data.branchId,
          itemType: parsed.data.itemType,
          rawMaterialId: parsed.data.rawMaterialId,
          productId: parsed.data.productId,
          batchNo,
          quantity: parsed.data.quantity,
          unitCost: cost ?? 0,
          expiryDate: new Date(Date.now() + shelfDays * 86400000),
          movementType: "ADJUSTMENT_IN",
          referenceType: "MANUAL_ADD",
          referenceId: refNo,
          notes: parsed.data.notes || "Manual stock entry",
          createdById: auth.user.id,
        });
        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "INVENTORY",
          action: "CREATE",
          entityType: "InventoryBatch",
          entityId: credited.batchId,
          summary: `Manually added ${parsed.data.quantity} stock (${batchNo})`,
        });
        return credited;
      });
      return NextResponse.json({ stock: res }, { status: 201 });
    }

    if (action === "CREATE_MATERIAL_WITH_STOCK") {
      const schema = z.object({
        name: z.string().min(2),
        category: z.string().default("GRAINS"),
        unit: z.string().min(1).default("kg"),
        minStockLevel: z.coerce.number().min(0).default(25),
        reorderQty: z.coerce.number().positive().default(100),
        standardCost: z.coerce.number().min(0).default(50),
        openingStock: z.coerce.number().min(0).default(0),
        batterQtyPerKg: z.coerce.number().min(0).optional(),
        branchId: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const created = await prisma.$transaction(async (tx) => {
        const sku = `RM-${parsed.data.name
          .replace(/[^A-Za-z0-9]/g, "")
          .slice(0, 5)
          .toUpperCase()}-${Math.floor(10 + Math.random() * 89)}`;
        const rm = await tx.rawMaterial.create({
          data: {
            sku,
            name: parsed.data.name,
            category: parsed.data.category,
            unit: parsed.data.unit,
            minStockLevel: parsed.data.minStockLevel,
            reorderQty: parsed.data.reorderQty,
            standardCost: parsed.data.standardCost,
          },
        });

        if (parsed.data.openingStock > 0) {
          const targetBranchId =
            parsed.data.branchId ||
            auth.user.branchId ||
            (await tx.branch.findFirst({ where: { type: "CENTRAL_KITCHEN" } }))?.id;
          if (targetBranchId) {
            await creditStock(tx, {
              branchId: targetBranchId,
              itemType: "RAW_MATERIAL",
              rawMaterialId: rm.id,
              batchNo: generateDocNumber("RM-NEW"),
              quantity: parsed.data.openingStock,
              unitCost: parsed.data.standardCost,
              expiryDate: new Date(Date.now() + 90 * 86400000),
              movementType: "ADJUSTMENT_IN",
              referenceType: "MANUAL_ADD",
              referenceId: sku,
              notes: "Opening stock on material creation",
              createdById: auth.user.id,
            });
          }
        }

        if (parsed.data.batterQtyPerKg && parsed.data.batterQtyPerKg > 0) {
          const batterRec = await tx.recipe.findFirst({
            where: { isActive: true, product: { category: "BATTER" } },
            orderBy: { createdAt: "asc" },
          });
          if (batterRec) {
            const yieldQty = Number(batterRec.standardYieldQty) || 100;
            await tx.recipeIngredient.create({
              data: {
                recipeId: batterRec.id,
                rawMaterialId: rm.id,
                quantityRequired: Number((parsed.data.batterQtyPerKg * yieldQty).toFixed(3)),
                unit: rm.unit,
              },
            });
          }
        }

        await writeAuditLog(tx, {
          user: auth.user,
          module: "INVENTORY",
          action: "CREATE",
          entityType: "RawMaterial",
          entityId: rm.id,
          summary: `Added new material ${rm.name} (${sku}) with opening stock ${parsed.data.openingStock}`,
        });
        return rm;
      });
      return NextResponse.json({ rawMaterial: created }, { status: 201 });
    }

    if (action === "DEDUCT_MANUAL_STOCK") {
      const schema = z.object({
        branchId: z.string(),
        itemType: z.enum(["RAW_MATERIAL", "FINISHED_PRODUCT"]),
        rawMaterialId: z.string().optional().nullable(),
        productId: z.string().optional().nullable(),
        quantity: z.coerce.number().positive(),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const refNo = generateDocNumber("MAN-OUT");
      const res = await prisma.$transaction(async (tx) => {
        const deducted = await debitStockFefo(tx, {
          branchId: parsed.data.branchId,
          itemType: parsed.data.itemType,
          rawMaterialId: parsed.data.rawMaterialId,
          productId: parsed.data.productId,
          quantity: parsed.data.quantity,
          movementType: "ADJUSTMENT_OUT",
          referenceType: "MANUAL_DEDUCT",
          referenceId: refNo,
          notes: parsed.data.notes || "Manual stock deduction / mismatch adjustment",
          createdById: auth.user.id,
        });
        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "INVENTORY",
          action: "UPDATE",
          entityType: "InventoryBatch",
          entityId: refNo,
          summary: `Manually deducted ${parsed.data.quantity} stock (${parsed.data.notes || refNo})`,
        });
        return deducted;
      });
      return NextResponse.json({ deducted: res }, { status: 201 });
    }

    if (action === "UPDATE_MATERIAL") {
      const schema = z.object({
        id: z.string(),
        name: z.string().min(2),
        category: z.string().default("GRAINS"),
        unit: z.string().min(1),
        minStockLevel: z.coerce.number().min(0),
        reorderQty: z.coerce.number().positive(),
        standardCost: z.coerce.number().min(0),
        batterQtyPerKg: z.coerce.number().min(0).optional().nullable(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const updated = await prisma.$transaction(async (tx) => {
        const rm = await tx.rawMaterial.update({
          where: { id: parsed.data.id },
          data: {
            name: parsed.data.name,
            category: parsed.data.category,
            unit: parsed.data.unit,
            minStockLevel: parsed.data.minStockLevel,
            reorderQty: parsed.data.reorderQty,
            standardCost: parsed.data.standardCost,
          },
        });

        if (parsed.data.batterQtyPerKg !== undefined && parsed.data.batterQtyPerKg !== null) {
          const batterRec = await tx.recipe.findFirst({
            where: { isActive: true, product: { category: "BATTER" } },
            orderBy: { createdAt: "asc" },
          });
          if (batterRec) {
            const yieldQty = Number(batterRec.standardYieldQty) || 100;
            if (parsed.data.batterQtyPerKg > 0) {
              await tx.recipeIngredient.upsert({
                where: { recipeId_rawMaterialId: { recipeId: batterRec.id, rawMaterialId: rm.id } },
                update: {
                  quantityRequired: Number((parsed.data.batterQtyPerKg * yieldQty).toFixed(3)),
                  unit: rm.unit,
                },
                create: {
                  recipeId: batterRec.id,
                  rawMaterialId: rm.id,
                  quantityRequired: Number((parsed.data.batterQtyPerKg * yieldQty).toFixed(3)),
                  unit: rm.unit,
                },
              });
            } else {
              await tx.recipeIngredient.deleteMany({
                where: { recipeId: batterRec.id, rawMaterialId: rm.id },
              });
            }
          }
        }
        return rm;
      });

      await writeAuditLog(prisma, {
        user: auth.user,
        module: "INVENTORY",
        action: "UPDATE",
        entityType: "RawMaterial",
        entityId: updated.id,
        summary: `Updated material ${updated.name}`,
      });
      return NextResponse.json({ rawMaterial: updated });
    }

    if (action === "DELETE_MATERIAL") {
      const id = String(body.id ?? "");
      if (!id) return NextResponse.json({ error: "Material id required" }, { status: 400 });
      const archived = await prisma.rawMaterial.update({
        where: { id },
        data: { isActive: false },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "INVENTORY",
        action: "DELETE",
        entityType: "RawMaterial",
        entityId: archived.id,
        summary: `Deleted/archived material ${archived.name}`,
      });
      return NextResponse.json({ deleted: true });
    }

    return NextResponse.json({ error: "Unsupported inventory action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Inventory operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
