import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { creditStock, debitStockFefo, getAvailableStock } from "@/lib/inventory";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("BRANCH_KITCHEN", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const scope = resolveBranchScope(auth.user, branchParam);
  // Central Kitchen managers & Delivery staff view all CK-bound requests/dispatches
  const isOutletRestricted =
    auth.user.scope === "OWN_BRANCH" && auth.user.branchType === "OUTLET";

  const requestWhere = isOutletRestricted
    ? { branchId: auth.user.branchId! }
    : scope.effectiveBranchId && auth.user.branchType !== "CENTRAL_KITCHEN"
    ? { branchId: scope.effectiveBranchId }
    : {};

  const dispatchWhere = isOutletRestricted ? { toBranchId: auth.user.branchId! } : {};

  const [requests, dispatches, receipts, branches, products, ck] = await Promise.all([
    prisma.branchStockRequest.findMany({
      where: requestWhere,
      include: {
        branch: { select: { id: true, name: true, code: true } },
        centralKitchen: { select: { id: true, name: true, code: true } },
        requestedBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        items: { include: { product: { select: { id: true, sku: true, name: true, unit: true, costPrice: true } } } },
        dispatchChallans: { select: { id: true, challanNumber: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 80,
    }),
    prisma.dispatchChallan.findMany({
      where: dispatchWhere,
      include: {
        request: { select: { requestNumber: true } },
        fromBranch: { select: { id: true, name: true, code: true } },
        toBranch: { select: { id: true, name: true, code: true } },
        dispatchedBy: { select: { name: true } },
        items: { include: { product: { select: { id: true, name: true, unit: true } } } },
        goodsReceipt: { include: { items: true, receivedBy: { select: { name: true } } } },
      },
      orderBy: { dispatchTime: "desc" },
      take: 60,
    }),
    prisma.branchGoodsReceipt.findMany({
      where: isOutletRestricted ? { branchId: auth.user.branchId! } : {},
      include: {
        challan: { select: { challanNumber: true, vehicleNumber: true } },
        branch: { select: { name: true } },
        receivedBy: { select: { name: true } },
        items: { include: { product: { select: { name: true, unit: true } } } },
      },
      orderBy: { receivedAt: "desc" },
      take: 50,
    }),
    prisma.branch.findMany({ where: { isActive: true }, orderBy: { code: "asc" } }),
    prisma.product.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    prisma.branch.findFirst({ where: { type: "CENTRAL_KITCHEN" } }),
  ]);

  // Attach CK stock and user's branch stock to products
  const ckBatches = ck
    ? await prisma.inventoryBatch.findMany({
        where: { branchId: ck.id, itemType: "FINISHED_PRODUCT", status: "ACTIVE", quantityOnHand: { gt: 0 } },
      })
    : [];
  const ckStock = new Map<string, number>();
  for (const b of ckBatches) {
    if (b.productId) ckStock.set(b.productId, (ckStock.get(b.productId) ?? 0) + Number(b.quantityOnHand));
  }

  return NextResponse.json({
    requests,
    dispatches,
    receipts,
    branches,
    centralKitchen: ck,
    products: products.map((p) => ({
      ...p,
      ckStock: ckStock.get(p.id) ?? 0,
    })),
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "CREATE_REQUEST") {
      const auth = await requireApiAuth("BRANCH_KITCHEN", "canCreate");
      if ("error" in auth) return auth.error;

      const schema = z.object({
        branchId: z.string(),
        neededByDate: z.string(),
        dailySalesNote: z.string().optional(),
        notes: z.string().optional(),
        items: z.array(
          z.object({
            productId: z.string(),
            requestedQty: z.coerce.number().positive(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const requestRecord = await prisma.$transaction(async (tx) => {
        const ck = await tx.branch.findFirstOrThrow({ where: { type: "CENTRAL_KITCHEN" } });
        const itemRows = [];

        for (const item of parsed.data.items) {
          const prod = await tx.product.findUniqueOrThrow({ where: { id: item.productId } });
          const curStock = await getAvailableStock(tx, {
            branchId: parsed.data.branchId,
            itemType: "FINISHED_PRODUCT",
            productId: prod.id,
          });
          itemRows.push({
            productId: prod.id,
            currentBranchStock: curStock,
            requestedQty: item.requestedQty,
            unit: prod.unit,
          });
        }

        const created = await tx.branchStockRequest.create({
          data: {
            requestNumber: generateDocNumber("GI-REQ"),
            branchId: parsed.data.branchId,
            centralKitchenId: ck.id,
            requestedById: auth.user.id,
            neededByDate: new Date(parsed.data.neededByDate),
            dailySalesNote: parsed.data.dailySalesNote,
            notes: parsed.data.notes,
            status: "PENDING",
            items: { create: itemRows },
          },
          include: { items: { include: { product: true } }, branch: true },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "BRANCH_KITCHEN",
          action: "CREATE",
          entityType: "BranchStockRequest",
          entityId: created.id,
          summary: `Branch ${created.branch.name} requested ${itemRows.length} items (${created.requestNumber})`,
        });

        return created;
      });

      return NextResponse.json({ request: requestRecord }, { status: 201 });
    }

    if (action === "APPROVE_REQUEST" || action === "REJECT_REQUEST") {
      const auth = await requireApiAuth("BRANCH_KITCHEN", "canApprove");
      if ("error" in auth) return auth.error;

      const requestId = String(body.requestId ?? "");
      const approve = action === "APPROVE_REQUEST";

      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.branchStockRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: { items: true },
        });

        if (approve) {
          const approvedMap = new Map<string, number>();
          if (Array.isArray(body.items)) {
            for (const i of body.items) {
              approvedMap.set(String(i.id), Number(i.approvedQty));
            }
          }
          for (const item of existing.items) {
            const qty = approvedMap.get(item.id) ?? Number(item.requestedQty);
            await tx.branchStockRequestItem.update({
              where: { id: item.id },
              data: { approvedQty: qty },
            });
          }
        }

        const reqUpdated = await tx.branchStockRequest.update({
          where: { id: requestId },
          data: {
            status: approve ? "APPROVED" : "REJECTED",
            approvedById: auth.user.id,
            notes: body.notes ? `${existing.notes ?? ""} | ${body.notes}` : existing.notes,
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: existing.branchId,
          module: "BRANCH_KITCHEN",
          action: "APPROVE",
          entityType: "BranchStockRequest",
          entityId: reqUpdated.id,
          summary: `${approve ? "Approved" : "Rejected"} Branch Request ${existing.requestNumber}`,
        });

        return reqUpdated;
      });

      return NextResponse.json({ request: updated });
    }

    if (action === "MARK_PACKED") {
      const auth = await requireApiAuth("BRANCH_KITCHEN", "canEdit");
      if ("error" in auth) return auth.error;

      const updated = await prisma.branchStockRequest.update({
        where: { id: String(body.requestId) },
        data: { status: "PACKED" },
      });
      return NextResponse.json({ request: updated });
    }

    if (action === "CREATE_DISPATCH") {
      const auth = await requireApiAuth("BRANCH_KITCHEN", "canCreate");
      if ("error" in auth) return auth.error;

      const schema = z.object({
        requestId: z.string().optional().nullable(),
        toBranchId: z.string(),
        vehicleNumber: z.string().min(3),
        driverName: z.string().min(2),
        driverPhone: z.string().min(6),
        notes: z.string().optional(),
        items: z.array(
          z.object({
            productId: z.string(),
            dispatchedQty: z.coerce.number().positive(),
            packedCondition: z.string().default("SEALED_CHILLED"),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const challan = await prisma.$transaction(async (tx) => {
        const ck = await tx.branch.findFirstOrThrow({ where: { type: "CENTRAL_KITCHEN" } });
        const challanNo = generateDocNumber("GI-DC");
        const challanItems = [];

        for (const item of parsed.data.items) {
          const prod = await tx.product.findUniqueOrThrow({ where: { id: item.productId } });
          const { totalCost, usedBatches } = await debitStockFefo(tx, {
            branchId: ck.id,
            itemType: "FINISHED_PRODUCT",
            productId: prod.id,
            quantity: item.dispatchedQty,
            movementType: "DISPATCH_OUT",
            referenceType: "DISPATCH",
            referenceId: challanNo,
            notes: `Dispatch ${challanNo} to outlet`,
            createdById: auth.user.id,
          });
          const unitCost =
            item.dispatchedQty > 0
              ? Number((totalCost / item.dispatchedQty).toFixed(2))
              : Number(prod.costPrice);

          challanItems.push({
            productId: prod.id,
            batchNo: usedBatches[0]?.batchNo || challanNo,
            dispatchedQty: item.dispatchedQty,
            unitCost,
            packedCondition: item.packedCondition,
          });

          if (parsed.data.requestId) {
            await tx.branchStockRequestItem.updateMany({
              where: { requestId: parsed.data.requestId, productId: prod.id },
              data: { dispatchedQty: { increment: item.dispatchedQty } },
            });
          }
        }

        const created = await tx.dispatchChallan.create({
          data: {
            challanNumber: challanNo,
            requestId: parsed.data.requestId || null,
            fromBranchId: ck.id,
            toBranchId: parsed.data.toBranchId,
            dispatchedById: auth.user.id,
            vehicleNumber: parsed.data.vehicleNumber,
            driverName: parsed.data.driverName,
            driverPhone: parsed.data.driverPhone,
            status: "DISPATCHED",
            notes: parsed.data.notes,
            items: { create: challanItems },
          },
          include: { items: true, toBranch: true },
        });

        if (parsed.data.requestId) {
          await tx.branchStockRequest.update({
            where: { id: parsed.data.requestId },
            data: { status: "DISPATCHED" },
          });
        }

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.toBranchId,
          module: "BRANCH_KITCHEN",
          action: "CREATE",
          entityType: "DispatchChallan",
          entityId: created.id,
          summary: `Dispatched ${challanNo} to ${created.toBranch.name} via ${created.vehicleNumber}`,
        });

        return created;
      });

      return NextResponse.json({ challan }, { status: 201 });
    }

    if (action === "RECEIVE_BRANCH_GRN") {
      const auth = await requireApiAuth("BRANCH_KITCHEN", "canCreate");
      if ("error" in auth) return auth.error;

      const schema = z.object({
        challanId: z.string(),
        notes: z.string().optional(),
        items: z.array(
          z.object({
            productId: z.string(),
            batchNo: z.string(),
            dispatchedQty: z.coerce.number().min(0),
            receivedGoodQty: z.coerce.number().min(0),
            damagedQty: z.coerce.number().min(0).default(0),
            missingQty: z.coerce.number().min(0).default(0),
            remarks: z.string().optional(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const receipt = await prisma.$transaction(async (tx) => {
        const challan = await tx.dispatchChallan.findUniqueOrThrow({
          where: { id: parsed.data.challanId },
          include: { items: true, goodsReceipt: true },
        });
        if (challan.goodsReceipt) {
          throw new Error("Goods Receipt already confirmed for this Dispatch Challan.");
        }

        const scope = resolveBranchScope(auth.user, challan.toBranchId);
        if (scope.error) throw new Error(scope.error);

        const receiptNo = generateDocNumber("GI-BGRN");
        let hasDiscrepancy = false;

        for (const item of parsed.data.items) {
          const challanItem = challan.items.find((ci) => ci.productId === item.productId);
          const prod = await tx.product.findUniqueOrThrow({ where: { id: item.productId } });
          const unitCost = challanItem ? Number(challanItem.unitCost) : Number(prod.costPrice);

          if (item.damagedQty > 0 || item.missingQty > 0) {
            hasDiscrepancy = true;
          }

          if (item.receivedGoodQty > 0) {
            await creditStock(tx, {
              branchId: challan.toBranchId,
              itemType: "FINISHED_PRODUCT",
              productId: prod.id,
              batchNo: item.batchNo,
              quantity: item.receivedGoodQty,
              unitCost,
              expiryDate: new Date(Date.now() + prod.shelfLifeDays * 86400000),
              movementType: "BRANCH_GRN_IN",
              referenceType: "BRANCH_GRN",
              referenceId: receiptNo,
              notes: `Branch GRN ${receiptNo} from ${challan.challanNumber}`,
              createdById: auth.user.id,
            });
          }

          if (item.damagedQty > 0) {
            await tx.wastageRecord.create({
              data: {
                branchId: challan.toBranchId,
                itemType: "FINISHED_PRODUCT",
                productId: prod.id,
                batchNo: item.batchNo,
                quantity: item.damagedQty,
                unit: prod.unit,
                estimatedCost: Number((item.damagedQty * unitCost).toFixed(2)),
                stage: "TRANSIT",
                reason: item.remarks || `Transit damage on ${challan.challanNumber}`,
                recordedById: auth.user.id,
              },
            });
          }

          if (challan.requestId) {
            await tx.branchStockRequestItem.updateMany({
              where: { requestId: challan.requestId, productId: prod.id },
              data: {
                receivedQty: { increment: item.receivedGoodQty },
                damagedQty: { increment: item.damagedQty },
                missingQty: { increment: item.missingQty },
              },
            });
          }
        }

        const created = await tx.branchGoodsReceipt.create({
          data: {
            receiptNumber: receiptNo,
            challanId: challan.id,
            branchId: challan.toBranchId,
            receivedById: auth.user.id,
            deliveryConfirmed: true,
            status: hasDiscrepancy ? "DISCREPANCY_REPORTED" : "RECEIVED",
            notes: parsed.data.notes,
            items: { create: parsed.data.items },
          },
          include: { items: true },
        });

        await tx.dispatchChallan.update({
          where: { id: challan.id },
          data: { status: hasDiscrepancy ? "DISCREPANCY" : "DELIVERED" },
        });

        if (challan.requestId) {
          await tx.branchStockRequest.update({
            where: { id: challan.requestId },
            data: { status: hasDiscrepancy ? "PARTIALLY_RECEIVED" : "DELIVERED" },
          });
        }

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: challan.toBranchId,
          module: "BRANCH_KITCHEN",
          action: "CREATE",
          entityType: "BranchGoodsReceipt",
          entityId: created.id,
          summary: `Branch confirmed receipt ${receiptNo} for Challan ${challan.challanNumber} (${created.status})`,
        });

        return created;
      });

      return NextResponse.json({ receipt }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported branch-kitchen action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Branch-Kitchen workflow failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
