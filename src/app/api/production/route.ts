import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { creditStock, debitStockFefo } from "@/lib/inventory";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("PRODUCTION", "canView");
  if ("error" in auth) return auth.error;

  const search = (req.nextUrl.searchParams.get("search") ?? "").toLowerCase().trim();

  const [recipes, batches, products, rawMaterials, centralKitchen, openBranchRequests] =
    await Promise.all([
      prisma.recipe.findMany({
        where: { isActive: true },
        include: {
          product: true,
          ingredients: { include: { rawMaterial: true } },
        },
        orderBy: { name: "asc" },
      }),
      prisma.productionBatch.findMany({
        include: {
          branch: { select: { name: true, code: true } },
          recipe: { select: { name: true, code: true } },
          product: { select: { name: true, sku: true, unit: true } },
          supervisor: { select: { name: true } },
          materialUsages: { include: { rawMaterial: { select: { name: true, unit: true } } } },
          fermentationRecords: true,
        },
        orderBy: { productionDate: "desc" },
        take: 60,
      }),
      prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      prisma.rawMaterial.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
      prisma.branch.findFirst({ where: { type: "CENTRAL_KITCHEN" } }),
      prisma.branchStockRequest.findMany({
        where: { status: { in: ["APPROVED", "IN_PRODUCTION"] } },
        include: { branch: { select: { name: true } }, items: { include: { product: true } } },
      }),
    ]);

  // Attach CK stock availability to raw materials & finished products
  const ckStockMap = new Map<string, number>();
  if (centralKitchen) {
    const ckBatches = await prisma.inventoryBatch.findMany({
      where: { branchId: centralKitchen.id, status: "ACTIVE", quantityOnHand: { gt: 0 } },
    });
    for (const b of ckBatches) {
      const k = b.rawMaterialId || b.productId;
      if (k) ckStockMap.set(k, (ckStockMap.get(k) ?? 0) + Number(b.quantityOnHand));
    }
  }

  const enrichedRecipes = recipes.map((r) => {
    const estimatedBatchCost = r.ingredients.reduce(
      (sum, ing) => sum + Number(ing.quantityRequired) * Number(ing.rawMaterial.standardCost),
      0
    );
    return {
      ...r,
      standardYieldQty: Number(r.standardYieldQty),
      targetFermentationHours: Number(r.targetFermentationHours),
      estimatedBatchCost: Number(estimatedBatchCost.toFixed(2)),
      estimatedUnitCost: Number((estimatedBatchCost / Number(r.standardYieldQty || 1)).toFixed(2)),
      ingredients: r.ingredients.map((i) => ({
        ...i,
        quantityRequired: Number(i.quantityRequired),
        wastageTolerancePct: Number(i.wastageTolerancePct),
        availableCkStock: ckStockMap.get(i.rawMaterialId) ?? 0,
        standardCost: Number(i.rawMaterial.standardCost),
      })),
    };
  });

  const filteredBatches = search
    ? batches.filter(
        (b) =>
          b.batchNo.toLowerCase().includes(search) ||
          b.product.name.toLowerCase().includes(search) ||
          b.recipe.name.toLowerCase().includes(search)
      )
    : batches;

  return NextResponse.json({
    recipes: enrichedRecipes,
    batches: filteredBatches,
    products: products.map((p) => ({
      ...p,
      availableCkStock: ckStockMap.get(p.id) ?? 0,
    })),
    rawMaterials: rawMaterials.map((rm) => ({
      ...rm,
      availableCkStock: ckStockMap.get(rm.id) ?? 0,
    })),
    centralKitchen,
    openBranchRequests,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("PRODUCTION", "canCreate");
  if ("error" in auth) return auth.error;

  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "CREATE_RECIPE") {
      const schema = z.object({
        productId: z.string(),
        name: z.string().min(2),
        standardYieldQty: z.coerce.number().positive(),
        yieldUnit: z.string().min(1),
        targetPrepMinutes: z.coerce.number().int().positive().default(45),
        targetFermentationHours: z.coerce.number().min(0).default(0),
        instructions: z.string().optional(),
        ingredients: z.array(
          z.object({
            rawMaterialId: z.string(),
            quantityRequired: z.coerce.number().positive(),
            unit: z.string().min(1),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const recipe = await prisma.recipe.create({
        data: {
          code: generateDocNumber("REC"),
          productId: parsed.data.productId,
          name: parsed.data.name,
          standardYieldQty: parsed.data.standardYieldQty,
          yieldUnit: parsed.data.yieldUnit,
          targetPrepMinutes: parsed.data.targetPrepMinutes,
          targetFermentationHours: parsed.data.targetFermentationHours,
          instructions: parsed.data.instructions,
          ingredients: { create: parsed.data.ingredients },
        },
        include: { ingredients: { include: { rawMaterial: true } } },
      });

      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PRODUCTION",
        action: "CREATE",
        entityType: "Recipe",
        entityId: recipe.id,
        summary: `Created standardized recipe ${recipe.name} (${recipe.code})`,
      });
      return NextResponse.json({ recipe }, { status: 201 });
    }

    if (action === "UPDATE_RECIPE") {
      const schema = z.object({
        id: z.string(),
        productId: z.string(),
        name: z.string().min(2),
        standardYieldQty: z.coerce.number().positive(),
        yieldUnit: z.string().min(1),
        targetPrepMinutes: z.coerce.number().int().positive().default(45),
        targetFermentationHours: z.coerce.number().min(0).default(0),
        instructions: z.string().optional(),
        ingredients: z.array(
          z.object({
            rawMaterialId: z.string(),
            quantityRequired: z.coerce.number().positive(),
            unit: z.string().min(1),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const updated = await prisma.$transaction(async (tx) => {
        await tx.recipeIngredient.deleteMany({ where: { recipeId: parsed.data.id } });
        return tx.recipe.update({
          where: { id: parsed.data.id },
          data: {
            productId: parsed.data.productId,
            name: parsed.data.name,
            standardYieldQty: parsed.data.standardYieldQty,
            yieldUnit: parsed.data.yieldUnit,
            targetPrepMinutes: parsed.data.targetPrepMinutes,
            targetFermentationHours: parsed.data.targetFermentationHours,
            instructions: parsed.data.instructions || null,
            ingredients: { create: parsed.data.ingredients },
          },
          include: { ingredients: { include: { rawMaterial: true } } },
        });
      });

      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PRODUCTION",
        action: "UPDATE",
        entityType: "Recipe",
        entityId: updated.id,
        summary: `Updated recipe ${updated.name} (${updated.code})`,
      });
      return NextResponse.json({ recipe: updated });
    }

    if (action === "DELETE_RECIPE") {
      const id = String(body.id ?? "");
      if (!id) return NextResponse.json({ error: "Recipe id required" }, { status: 400 });
      const archived = await prisma.recipe.update({
        where: { id },
        data: { isActive: false },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PRODUCTION",
        action: "DELETE",
        entityType: "Recipe",
        entityId: archived.id,
        summary: `Removed recipe ${archived.name} (${archived.code})`,
      });
      return NextResponse.json({ deleted: true });
    }

    if (action === "CREATE_PRODUCTION_BATCH") {
      const schema = z.object({
        recipeId: z.string(),
        branchId: z.string().optional(),
        plannedQty: z.coerce.number().positive(),
        actualProducedQty: z.coerce.number().positive(),
        wastageQty: z.coerce.number().min(0).default(0),
        prepStartTime: z.string().optional(),
        prepEndTime: z.string().optional(),
        prepDurationMinutes: z.coerce.number().int().min(0).optional(),
        packagingStatus: z.enum(["PENDING", "IN_PROGRESS", "PACKED"]).default("PACKED"),
        packedQty: z.coerce.number().min(0).optional(),
        packagingNotes: z.string().optional(),
        qualityStatus: z.enum(["PASS", "CONDITIONAL_PASS", "FAIL"]).default("PASS"),
        branchRequestId: z.string().optional().nullable(),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const batch = await prisma.$transaction(async (tx) => {
        const ck =
          (parsed.data.branchId
            ? await tx.branch.findUnique({ where: { id: parsed.data.branchId } })
            : await tx.branch.findFirst({ where: { type: "CENTRAL_KITCHEN" } })) ?? null;
        if (!ck) throw new Error("Central Kitchen branch not configured.");

        const recipe = await tx.recipe.findUniqueOrThrow({
          where: { id: parsed.data.recipeId },
          include: { ingredients: { include: { rawMaterial: true } }, product: true },
        });

        const scaleFactor = parsed.data.plannedQty / Number(recipe.standardYieldQty);
        const batchNo = generateDocNumber("GI-PB");
        let totalRawMaterialCost = 0;
        const usages = [];

        for (const ing of recipe.ingredients) {
          const reqQty = Number((Number(ing.quantityRequired) * scaleFactor).toFixed(3));
          const { totalCost, usedBatches } = await debitStockFefo(tx, {
            branchId: ck.id,
            itemType: "RAW_MATERIAL",
            rawMaterialId: ing.rawMaterialId,
            quantity: reqQty,
            movementType: "PRODUCTION_RAW_OUT",
            referenceType: "PRODUCTION",
            referenceId: batchNo,
            notes: `Production Batch ${batchNo} (${recipe.name})`,
            createdById: auth.user.id,
          });
          totalRawMaterialCost += totalCost;
          usages.push({
            rawMaterialId: ing.rawMaterialId,
            batchNo: usedBatches[0]?.batchNo ?? null,
            plannedQty: reqQty,
            actualUsedQty: reqQty,
            unitCost: reqQty > 0 ? Number((totalCost / reqQty).toFixed(2)) : 0,
            lineCost: totalCost,
          });
        }

        const unitProductionCost =
          parsed.data.actualProducedQty > 0
            ? Number((totalRawMaterialCost / parsed.data.actualProducedQty).toFixed(2))
            : 0;

        const prepStart = parsed.data.prepStartTime ? new Date(parsed.data.prepStartTime) : new Date();
        const prepEnd = parsed.data.prepEndTime
          ? new Date(parsed.data.prepEndTime)
          : new Date(prepStart.getTime() + (parsed.data.prepDurationMinutes ?? recipe.targetPrepMinutes) * 60000);
        const durationMins =
          parsed.data.prepDurationMinutes ??
          Math.max(1, Math.round((prepEnd.getTime() - prepStart.getTime()) / 60000));

        const created = await tx.productionBatch.create({
          data: {
            batchNo,
            branchId: ck.id,
            recipeId: recipe.id,
            productId: recipe.productId,
            plannedQty: parsed.data.plannedQty,
            actualProducedQty: parsed.data.actualProducedQty,
            wastageQty: parsed.data.wastageQty,
            unit: recipe.yieldUnit,
            prepStartTime: prepStart,
            prepEndTime: prepEnd,
            prepDurationMinutes: durationMins,
            packagingStatus: parsed.data.packagingStatus,
            packedQty: parsed.data.packedQty ?? parsed.data.actualProducedQty,
            packagingNotes: parsed.data.packagingNotes,
            qualityStatus: parsed.data.qualityStatus,
            totalRawMaterialCost: Number(totalRawMaterialCost.toFixed(2)),
            unitProductionCost,
            branchRequestId: parsed.data.branchRequestId || null,
            supervisorId: auth.user.id,
            notes: parsed.data.notes,
            materialUsages: { create: usages },
          },
          include: { product: true, recipe: true, materialUsages: true },
        });

        // Credit Finished Product Inventory if QC did not FAIL
        if (parsed.data.qualityStatus !== "FAIL") {
          await creditStock(tx, {
            branchId: ck.id,
            itemType: "FINISHED_PRODUCT",
            productId: recipe.productId,
            batchNo,
            quantity: parsed.data.actualProducedQty,
            unitCost: unitProductionCost,
            manufacturedDate: new Date(),
            expiryDate: new Date(Date.now() + recipe.product.shelfLifeDays * 86400000),
            movementType: "PRODUCTION_FG_IN",
            referenceType: "PRODUCTION",
            referenceId: batchNo,
            notes: `Produced ${parsed.data.actualProducedQty} ${recipe.yieldUnit} of ${recipe.product.name}`,
            createdById: auth.user.id,
          });
        }

        if (parsed.data.wastageQty > 0) {
          await tx.wastageRecord.create({
            data: {
              branchId: ck.id,
              itemType: "FINISHED_PRODUCT",
              productId: recipe.productId,
              batchNo,
              quantity: parsed.data.wastageQty,
              unit: recipe.yieldUnit,
              estimatedCost: Number((parsed.data.wastageQty * unitProductionCost).toFixed(2)),
              stage: "PRODUCTION",
              reason: "Production process loss / QC sample",
              recordedById: auth.user.id,
            },
          });
        }

        if (parsed.data.branchRequestId) {
          await tx.branchStockRequest.update({
            where: { id: parsed.data.branchRequestId },
            data: {
              status: parsed.data.packagingStatus === "PACKED" ? "PACKED" : "IN_PRODUCTION",
            },
          });
        }

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: ck.id,
          module: "PRODUCTION",
          action: "CREATE",
          entityType: "ProductionBatch",
          entityId: created.id,
          summary: `Produced batch ${batchNo}: ${parsed.data.actualProducedQty} ${recipe.yieldUnit} of ${recipe.product.name} (Cost ₹${totalRawMaterialCost.toFixed(2)})`,
        });

        return created;
      });

      return NextResponse.json({ batch }, { status: 201 });
    }

    if (action === "LOG_FERMENTATION") {
      const schema = z.object({
        productionBatchId: z.string(),
        tankOrVesselNo: z.string().min(1),
        startTime: z.string(),
        endTime: z.string().optional(),
        ambientTempC: z.coerce.number(),
        batterTempC: z.coerce.number(),
        phStart: z.coerce.number().optional(),
        phEnd: z.coerce.number().optional(),
        riseRatio: z.string().default("2.0x"),
        aromaTextureStatus: z.enum(["OPTIMAL", "UNDER_FERMENTED", "OVER_FERMENTED"]).default("OPTIMAL"),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const rec = await prisma.fermentationRecord.create({
        data: {
          productionBatchId: parsed.data.productionBatchId,
          tankOrVesselNo: parsed.data.tankOrVesselNo,
          startTime: new Date(parsed.data.startTime),
          endTime: parsed.data.endTime ? new Date(parsed.data.endTime) : null,
          ambientTempC: parsed.data.ambientTempC,
          batterTempC: parsed.data.batterTempC,
          phStart: parsed.data.phStart ?? null,
          phEnd: parsed.data.phEnd ?? null,
          riseRatio: parsed.data.riseRatio,
          aromaTextureStatus: parsed.data.aromaTextureStatus,
          checkedById: auth.user.id,
          notes: parsed.data.notes,
        },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PRODUCTION",
        action: "CREATE",
        entityType: "FermentationRecord",
        entityId: rec.id,
        summary: `Logged fermentation for vessel ${rec.tankOrVesselNo} (${rec.aromaTextureStatus})`,
      });
      return NextResponse.json({ fermentationRecord: rec }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported production action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Production operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
