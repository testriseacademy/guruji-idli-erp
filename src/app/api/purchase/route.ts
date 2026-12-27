import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { creditStock, debitStockFefo, getAvailableStock } from "@/lib/inventory";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("PURCHASE", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const search = (req.nextUrl.searchParams.get("search") ?? "").toLowerCase().trim();
  const statusFilter = req.nextUrl.searchParams.get("status") ?? "";

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  const [
    suppliers,
    rawMaterials,
    rmBatches,
    purchaseRequests,
    purchaseOrders,
    goodsReceipts,
    supplierPayments,
    purchaseReturns,
    branches,
  ] = await Promise.all([
    prisma.supplier.findMany({ orderBy: { name: "asc" } }),
    prisma.rawMaterial.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    prisma.inventoryBatch.findMany({
      where: { ...branchWhere, itemType: "RAW_MATERIAL", status: "ACTIVE", quantityOnHand: { gt: 0 } },
      select: { rawMaterialId: true, quantityOnHand: true, branchId: true },
    }),
    prisma.purchaseRequest.findMany({
      where: branchWhere,
      include: {
        branch: { select: { id: true, name: true, code: true } },
        requestedBy: { select: { name: true } },
        items: { include: { rawMaterial: { select: { name: true, sku: true, unit: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.purchaseOrder.findMany({
      where: {
        ...branchWhere,
        ...(statusFilter ? { status: statusFilter as never } : {}),
      },
      include: {
        supplier: { select: { id: true, name: true, code: true, stateCode: true } },
        branch: { select: { id: true, name: true, code: true, stateCode: true } },
        createdBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        items: { include: { rawMaterial: { select: { id: true, name: true, sku: true, unit: true, gstRate: true } } } },
        goodsReceipts: { select: { id: true, grnNumber: true, receivedAt: true, supplierInvoiceNo: true } },
      },
      orderBy: { orderDate: "desc" },
      take: 100,
    }),
    prisma.goodsReceipt.findMany({
      where: branchWhere,
      include: {
        purchaseOrder: { select: { poNumber: true, supplier: { select: { name: true } } } },
        branch: { select: { name: true } },
        receivedBy: { select: { name: true } },
        items: { include: { rawMaterial: { select: { name: true, unit: true } } } },
      },
      orderBy: { receivedAt: "desc" },
      take: 50,
    }),
    prisma.supplierPayment.findMany({
      include: {
        supplier: { select: { name: true, code: true } },
        purchaseOrder: { select: { poNumber: true } },
        recordedBy: { select: { name: true } },
      },
      orderBy: { paymentDate: "desc" },
      take: 50,
    }),
    prisma.purchaseReturn.findMany({
      where: branchWhere,
      include: {
        supplier: { select: { name: true } },
        rawMaterial: { select: { name: true, unit: true } },
        branch: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.branch.findMany({ where: { isActive: true }, orderBy: { code: "asc" } }),
  ]);

  const stockByRm = new Map<string, number>();
  for (const b of rmBatches) {
    if (!b.rawMaterialId) continue;
    stockByRm.set(b.rawMaterialId, (stockByRm.get(b.rawMaterialId) ?? 0) + Number(b.quantityOnHand));
  }

  const materialsWithStock = rawMaterials.map((rm) => {
    const currentStock = Number((stockByRm.get(rm.id) ?? 0).toFixed(3));
    const minLevel = Number(rm.minStockLevel);
    const reorderQty = Number(rm.reorderQty);
    const baseCap = Math.max(reorderQty, minLevel, 1);
    const stockPct = Math.round((currentStock / baseCap) * 100);
    const alertTone = stockPct <= 20 ? "RED" : stockPct <= 30 ? "ORANGE" : "GREEN";
    return {
      ...rm,
      minStockLevel: minLevel,
      reorderQty,
      standardCost: Number(rm.standardCost),
      gstRate: Number(rm.gstRate),
      currentStock,
      stockPct,
      alertTone,
      suggestedOrderQty: Math.max(0, Number((reorderQty - currentStock).toFixed(2))) || reorderQty,
      isLowStock: currentStock < minLevel || stockPct <= 30,
    };
  });

  const filteredPOs = search
    ? purchaseOrders.filter(
        (po) =>
          po.poNumber.toLowerCase().includes(search) ||
          po.supplier.name.toLowerCase().includes(search) ||
          po.branch.name.toLowerCase().includes(search)
      )
    : purchaseOrders;

  return NextResponse.json({
    suppliers: suppliers.map((s) => ({
      ...s,
      qualityRating: Number(s.qualityRating),
      outstandingBalance: Number(s.outstandingBalance),
    })),
    rawMaterials: materialsWithStock,
    lowStockMaterials: materialsWithStock.filter((m) => m.isLowStock),
    purchaseRequests,
    purchaseOrders: filteredPOs,
    goodsReceipts,
    supplierPayments,
    purchaseReturns,
    branches,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? "");

  if (action === "APPROVE_PO") {
    const auth = await requireApiAuth("PURCHASE", "canApprove");
    if ("error" in auth) return auth.error;

    const poId = String(body.poId ?? "");
    const po = await prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id: poId },
        data: { status: "APPROVED", approvedById: auth.user.id },
      });
      await writeAuditLog(tx, {
        user: auth.user,
        branchId: updated.branchId,
        module: "PURCHASE",
        action: "APPROVE",
        entityType: "PurchaseOrder",
        entityId: updated.id,
        summary: `Approved Purchase Order ${updated.poNumber}`,
      });
      return updated;
    });
    return NextResponse.json({ purchaseOrder: po });
  }

  const auth = await requireApiAuth("PURCHASE", "canCreate");
  if ("error" in auth) return auth.error;

  try {
    if (action === "CREATE_SUPPLIER") {
      const schema = z.object({
        name: z.string().min(2),
        contactPerson: z.string().min(2),
        phone: z.string().min(6),
        email: z.string().email().optional().or(z.literal("")),
        address: z.string().min(3),
        city: z.string().default("Pune"),
        stateCode: z.string().default("27"),
        gstin: z.string().optional(),
        paymentTermsDays: z.coerce.number().int().min(0).default(15),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const supplier = await prisma.supplier.create({
        data: {
          code: generateDocNumber("SUP"),
          name: parsed.data.name,
          contactPerson: parsed.data.contactPerson,
          phone: parsed.data.phone,
          email: parsed.data.email || null,
          address: parsed.data.address,
          city: parsed.data.city,
          stateCode: parsed.data.stateCode,
          gstin: parsed.data.gstin || null,
          paymentTermsDays: parsed.data.paymentTermsDays,
        },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PURCHASE",
        action: "CREATE",
        entityType: "Supplier",
        entityId: supplier.id,
        summary: `Registered supplier ${supplier.name} (${supplier.code})`,
      });
      return NextResponse.json({ supplier }, { status: 201 });
    }

    if (action === "CREATE_MATERIAL") {
      const schema = z.object({
        sku: z.string().min(2),
        name: z.string().min(2),
        category: z.string().min(2),
        unit: z.string().min(1),
        minStockLevel: z.coerce.number().min(0),
        reorderQty: z.coerce.number().positive(),
        standardCost: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(28).default(0),
        shelfLifeDays: z.coerce.number().int().positive().default(90),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const material = await prisma.rawMaterial.create({
        data: {
          ...parsed.data,
          sku: parsed.data.sku.toUpperCase().trim(),
        },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PURCHASE",
        action: "CREATE",
        entityType: "RawMaterial",
        entityId: material.id,
        summary: `Created raw material ${material.name} (${material.sku})`,
      });
      return NextResponse.json({ rawMaterial: material }, { status: 201 });
    }

    if (action === "UPDATE_MATERIAL") {
      const schema = z.object({
        id: z.string(),
        name: z.string().min(2).optional(),
        category: z.string().optional(),
        unit: z.string().min(1).optional(),
        minStockLevel: z.coerce.number().min(0).optional(),
        reorderQty: z.coerce.number().positive().optional(),
        standardCost: z.coerce.number().min(0).optional(),
        gstRate: z.coerce.number().min(0).max(28).optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const updated = await prisma.rawMaterial.update({
        where: { id: parsed.data.id },
        data: {
          name: parsed.data.name,
          category: parsed.data.category,
          unit: parsed.data.unit,
          minStockLevel: parsed.data.minStockLevel,
          reorderQty: parsed.data.reorderQty,
          standardCost: parsed.data.standardCost,
          gstRate: parsed.data.gstRate,
        },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "PURCHASE",
        action: "UPDATE",
        entityType: "RawMaterial",
        entityId: updated.id,
        summary: `Updated material ${updated.name}: Price ₹${updated.standardCost}, Target ${updated.reorderQty} ${updated.unit}`,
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
        module: "PURCHASE",
        action: "DELETE",
        entityType: "RawMaterial",
        entityId: archived.id,
        summary: `Removed raw material ${archived.name} (${archived.sku}) from active list`,
      });
      return NextResponse.json({ deleted: true });
    }

    if (action === "GENERATE_LOW_STOCK_PR") {
      const targetBranchId =
        body.branchId ||
        auth.user.branchId ||
        (await prisma.branch.findFirst({ where: { type: "CENTRAL_KITCHEN" } }))?.id;
      if (!targetBranchId) return NextResponse.json({ error: "Branch not found" }, { status: 400 });

      const scope = resolveBranchScope(auth.user, targetBranchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const result = await prisma.$transaction(async (tx) => {
        const materials = await tx.rawMaterial.findMany({ where: { isActive: true } });
        const lowItems: {
          rawMaterialId: string;
          currentStock: number;
          requestedQty: number;
          unit: string;
          estimatedRate: number;
        }[] = [];

        for (const rm of materials) {
          const cur = await getAvailableStock(tx, {
            branchId: targetBranchId,
            itemType: "RAW_MATERIAL",
            rawMaterialId: rm.id,
          });
          if (cur < Number(rm.minStockLevel)) {
            lowItems.push({
              rawMaterialId: rm.id,
              currentStock: cur,
              requestedQty: Number(rm.reorderQty),
              unit: rm.unit,
              estimatedRate: Number(rm.standardCost),
            });
          }
        }

        if (lowItems.length === 0) return null;

        const pr = await tx.purchaseRequest.create({
          data: {
            requestNumber: generateDocNumber("GI-PR"),
            branchId: targetBranchId,
            requestedById: auth.user.id,
            status: "OPEN",
            priority: "URGENT",
            autoGenerated: true,
            notes: "Auto-generated from Minimum Stock Level alert scan.",
            items: { create: lowItems },
          },
          include: { items: { include: { rawMaterial: true } } },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: targetBranchId,
          module: "PURCHASE",
          action: "CREATE",
          entityType: "PurchaseRequest",
          entityId: pr.id,
          summary: `Auto-generated Purchase Request ${pr.requestNumber} for ${lowItems.length} low-stock items.`,
        });
        return pr;
      });

      if (!result) {
        return NextResponse.json({ message: "All raw materials are currently above minimum stock levels.", purchaseRequest: null });
      }
      return NextResponse.json({ purchaseRequest: result }, { status: 201 });
    }

    if (action === "CREATE_PR") {
      const schema = z.object({
        branchId: z.string(),
        priority: z.string().default("NORMAL"),
        notes: z.string().optional(),
        items: z.array(
          z.object({
            rawMaterialId: z.string(),
            requestedQty: z.coerce.number().positive(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const pr = await prisma.$transaction(async (tx) => {
        const itemsData = [];
        for (const item of parsed.data.items) {
          const rm = await tx.rawMaterial.findUniqueOrThrow({ where: { id: item.rawMaterialId } });
          const cur = await getAvailableStock(tx, {
            branchId: parsed.data.branchId,
            itemType: "RAW_MATERIAL",
            rawMaterialId: rm.id,
          });
          itemsData.push({
            rawMaterialId: rm.id,
            currentStock: cur,
            requestedQty: item.requestedQty,
            unit: rm.unit,
            estimatedRate: rm.standardCost,
          });
        }
        const created = await tx.purchaseRequest.create({
          data: {
            requestNumber: generateDocNumber("GI-PR"),
            branchId: parsed.data.branchId,
            requestedById: auth.user.id,
            priority: parsed.data.priority,
            notes: parsed.data.notes,
            items: { create: itemsData },
          },
          include: { items: true },
        });
        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "PURCHASE",
          action: "CREATE",
          entityType: "PurchaseRequest",
          entityId: created.id,
          summary: `Created Purchase Request ${created.requestNumber}`,
        });
        return created;
      });
      return NextResponse.json({ purchaseRequest: pr }, { status: 201 });
    }

    if (action === "CREATE_PO") {
      const schema = z.object({
        supplierId: z.string(),
        branchId: z.string(),
        purchaseRequestId: z.string().optional().nullable(),
        expectedDeliveryDate: z.string().optional(),
        notes: z.string().optional(),
        autoApprove: z.boolean().optional(),
        items: z.array(
          z.object({
            rawMaterialId: z.string(),
            orderedQty: z.coerce.number().positive(),
            unitPrice: z.coerce.number().min(0),
            gstRate: z.coerce.number().min(0).max(28).optional(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const po = await prisma.$transaction(async (tx) => {
        const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: parsed.data.supplierId } });
        const branch = await tx.branch.findUniqueOrThrow({ where: { id: parsed.data.branchId } });
        const isInterState = supplier.stateCode !== branch.stateCode;

        let subtotal = 0;
        let cgstAmount = 0;
        let sgstAmount = 0;
        let igstAmount = 0;
        const poItems = [];

        for (const item of parsed.data.items) {
          const rm = await tx.rawMaterial.findUniqueOrThrow({ where: { id: item.rawMaterialId } });
          const gstRate = item.gstRate ?? Number(rm.gstRate);
          const lineBase = Number((item.orderedQty * item.unitPrice).toFixed(2));
          const taxAmt = Number(((lineBase * gstRate) / 100).toFixed(2));
          subtotal += lineBase;
          if (isInterState) {
            igstAmount += taxAmt;
          } else {
            cgstAmount += taxAmt / 2;
            sgstAmount += taxAmt / 2;
          }
          poItems.push({
            rawMaterialId: rm.id,
            orderedQty: item.orderedQty,
            unitPrice: item.unitPrice,
            gstRate,
            taxAmount: taxAmt,
            lineTotal: Number((lineBase + taxAmt).toFixed(2)),
          });
        }

        const totalAmount = Number((subtotal + cgstAmount + sgstAmount + igstAmount).toFixed(2));
        const canAutoApprove = parsed.data.autoApprove && (auth.user.roleCode === "SUPER_ADMIN" || auth.user.roleCode === "ADMIN" || auth.user.roleCode === "PURCHASE_MANAGER");

        const created = await tx.purchaseOrder.create({
          data: {
            poNumber: generateDocNumber("GI-PO"),
            supplierId: supplier.id,
            branchId: branch.id,
            purchaseRequestId: parsed.data.purchaseRequestId || null,
            createdById: auth.user.id,
            approvedById: canAutoApprove ? auth.user.id : null,
            expectedDeliveryDate: parsed.data.expectedDeliveryDate
              ? new Date(parsed.data.expectedDeliveryDate)
              : null,
            status: canAutoApprove ? "APPROVED" : "PENDING_APPROVAL",
            subtotal,
            cgstAmount: Number(cgstAmount.toFixed(2)),
            sgstAmount: Number(sgstAmount.toFixed(2)),
            igstAmount: Number(igstAmount.toFixed(2)),
            totalAmount,
            notes: parsed.data.notes,
            items: { create: poItems },
          },
          include: { items: true, supplier: true, branch: true },
        });

        if (parsed.data.purchaseRequestId) {
          await tx.purchaseRequest.update({
            where: { id: parsed.data.purchaseRequestId },
            data: { status: "ORDERED" },
          });
        }

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: branch.id,
          module: "PURCHASE",
          action: "CREATE",
          entityType: "PurchaseOrder",
          entityId: created.id,
          summary: `Created PO ${created.poNumber} for ${supplier.name} totaling ₹${totalAmount}`,
        });

        return created;
      });

      return NextResponse.json({ purchaseOrder: po }, { status: 201 });
    }

    if (action === "RECEIVE_GRN") {
      const schema = z.object({
        purchaseOrderId: z.string(),
        supplierInvoiceNo: z.string().min(1),
        supplierInvoiceDate: z.string().optional(),
        invoiceAttachmentUrl: z.string().optional().nullable(),
        qualityStatus: z.enum(["PASS", "CONDITIONAL_PASS", "FAIL"]).default("PASS"),
        qualityNotes: z.string().optional(),
        items: z.array(
          z.object({
            poItemId: z.string().optional(),
            rawMaterialId: z.string(),
            receivedQty: z.coerce.number().min(0),
            acceptedQty: z.coerce.number().min(0),
            rejectedQty: z.coerce.number().min(0).default(0),
            batchNo: z.string().optional(),
            expiryDate: z.string().optional(),
            qcNotes: z.string().optional(),
          })
        ).min(1),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const grn = await prisma.$transaction(async (tx) => {
        const po = await tx.purchaseOrder.findUniqueOrThrow({
          where: { id: parsed.data.purchaseOrderId },
          include: { items: true, supplier: true },
        });
        if (po.status === "CANCELLED") {
          throw new Error("Cannot receive goods for a cancelled Purchase Order.");
        }

        const scope = resolveBranchScope(auth.user, po.branchId);
        if (scope.error) throw new Error(scope.error);

        const grnNumber = generateDocNumber("GI-GRN");
        let totalReceivedAmount = 0;
        let totalTax = 0;
        const grnItemsToCreate = [];

        for (const item of parsed.data.items) {
          const poItem = item.poItemId
            ? po.items.find((i) => i.id === item.poItemId)
            : po.items.find((i) => i.rawMaterialId === item.rawMaterialId);
          const rm = await tx.rawMaterial.findUniqueOrThrow({ where: { id: item.rawMaterialId } });

          const unitPrice = poItem ? Number(poItem.unitPrice) : Number(rm.standardCost);
          const gstRate = poItem ? Number(poItem.gstRate) : Number(rm.gstRate);
          const acceptedBase = Number((item.acceptedQty * unitPrice).toFixed(2));
          const acceptedTax = Number(((acceptedBase * gstRate) / 100).toFixed(2));
          totalReceivedAmount += acceptedBase + acceptedTax;
          totalTax += acceptedTax;

          const batchNo = item.batchNo?.trim() || generateDocNumber("RMB");
          const expiryDate = item.expiryDate
            ? new Date(item.expiryDate)
            : new Date(Date.now() + rm.shelfLifeDays * 86400000);

          if (item.acceptedQty > 0) {
            await creditStock(tx, {
              branchId: po.branchId,
              itemType: "RAW_MATERIAL",
              rawMaterialId: rm.id,
              batchNo,
              quantity: item.acceptedQty,
              unitCost: unitPrice,
              expiryDate,
              movementType: "PURCHASE_IN",
              referenceType: "GRN",
              referenceId: grnNumber,
              notes: `GRN ${grnNumber} from ${po.supplier.name} (Inv: ${parsed.data.supplierInvoiceNo})`,
              createdById: auth.user.id,
            });
          }

          if (poItem) {
            await tx.purchaseOrderItem.update({
              where: { id: poItem.id },
              data: { receivedQty: { increment: item.acceptedQty } },
            });
          }

          grnItemsToCreate.push({
            poItemId: poItem?.id ?? null,
            rawMaterialId: rm.id,
            orderedQty: poItem ? Number(poItem.orderedQty) : item.receivedQty,
            receivedQty: item.receivedQty,
            acceptedQty: item.acceptedQty,
            rejectedQty: item.rejectedQty,
            unitPrice,
            batchNo,
            expiryDate,
            qcNotes: item.qcNotes,
          });
        }

        const createdGrn = await tx.goodsReceipt.create({
          data: {
            grnNumber,
            purchaseOrderId: po.id,
            branchId: po.branchId,
            receivedById: auth.user.id,
            supplierInvoiceNo: parsed.data.supplierInvoiceNo,
            supplierInvoiceDate: parsed.data.supplierInvoiceDate
              ? new Date(parsed.data.supplierInvoiceDate)
              : new Date(),
            invoiceAttachmentUrl: parsed.data.invoiceAttachmentUrl || null,
            qualityStatus: parsed.data.qualityStatus,
            qualityNotes: parsed.data.qualityNotes,
            totalReceivedAmount: Number(totalReceivedAmount.toFixed(2)),
            items: { create: grnItemsToCreate },
          },
          include: { items: true },
        });

        // Update PO completion status
        const refreshedItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
        const allReceived = refreshedItems.every((i) => Number(i.receivedQty) >= Number(i.orderedQty));
        const anyReceived = refreshedItems.some((i) => Number(i.receivedQty) > 0);
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            status: allReceived ? "RECEIVED" : anyReceived ? "PARTIALLY_RECEIVED" : po.status,
          },
        });

        // Update Supplier Outstanding Payable & Finance Ledger
        await tx.supplier.update({
          where: { id: po.supplierId },
          data: { outstandingBalance: { increment: Number(totalReceivedAmount.toFixed(2)) } },
        });

        await tx.expense.create({
          data: {
            expenseNumber: generateDocNumber("GI-EXP"),
            branchId: po.branchId,
            category: "PURCHASE",
            description: `Raw Material GRN ${grnNumber} (${po.supplier.name} Inv ${parsed.data.supplierInvoiceNo})`,
            vendorName: po.supplier.name,
            amount: Number(totalReceivedAmount.toFixed(2)),
            gstAmount: Number(totalTax.toFixed(2)),
            paymentMode: "BANK_TRANSFER",
            referenceNo: parsed.data.supplierInvoiceNo,
            attachmentUrl: parsed.data.invoiceAttachmentUrl || null,
            recordedById: auth.user.id,
          },
        });

        await tx.ledgerTransaction.create({
          data: {
            entryNumber: generateDocNumber("GI-LED"),
            branchId: po.branchId,
            entryType: "EXPENSE",
            category: "PURCHASE",
            amount: Number(totalReceivedAmount.toFixed(2)),
            taxComponent: Number(totalTax.toFixed(2)),
            paymentMode: "BANK_TRANSFER",
            referenceType: "GRN",
            referenceId: createdGrn.id,
            description: `GRN ${grnNumber} - ${po.supplier.name}`,
            createdById: auth.user.id,
          },
        });

        // Log Raw Material Quality Check automatically
        await tx.qualityCheck.create({
          data: {
            checkNumber: generateDocNumber("GI-QC"),
            branchId: po.branchId,
            checkType: "RAW_MATERIAL_QC",
            referenceType: "GRN",
            referenceId: createdGrn.id,
            supplierId: po.supplierId,
            checklistScore: parsed.data.qualityStatus === "PASS" ? 95 : parsed.data.qualityStatus === "CONDITIONAL_PASS" ? 75 : 40,
            status: parsed.data.qualityStatus,
            findings: parsed.data.qualityNotes || `GRN ${grnNumber} quality inspection completed.`,
            checkedById: auth.user.id,
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: po.branchId,
          module: "PURCHASE",
          action: "CREATE",
          entityType: "GoodsReceipt",
          entityId: createdGrn.id,
          summary: `Received GRN ${grnNumber} against PO ${po.poNumber} (₹${totalReceivedAmount.toFixed(2)})`,
        });

        return createdGrn;
      });

      return NextResponse.json({ goodsReceipt: grn }, { status: 201 });
    }

    if (action === "RECORD_SUPPLIER_PAYMENT") {
      const schema = z.object({
        supplierId: z.string(),
        purchaseOrderId: z.string().optional().nullable(),
        amount: z.coerce.number().positive(),
        paymentMode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE", "ONLINE_WALLET"]),
        referenceNo: z.string().optional(),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const payment = await prisma.$transaction(async (tx) => {
        const sup = await tx.supplier.findUniqueOrThrow({ where: { id: parsed.data.supplierId } });
        const created = await tx.supplierPayment.create({
          data: {
            paymentNumber: generateDocNumber("GI-SPAY"),
            supplierId: sup.id,
            purchaseOrderId: parsed.data.purchaseOrderId || null,
            amount: parsed.data.amount,
            paymentMode: parsed.data.paymentMode,
            referenceNo: parsed.data.referenceNo,
            notes: parsed.data.notes,
            recordedById: auth.user.id,
          },
        });

        await tx.supplier.update({
          where: { id: sup.id },
          data: {
            outstandingBalance: Math.max(0, Number(sup.outstandingBalance) - parsed.data.amount),
          },
        });

        if (parsed.data.purchaseOrderId) {
          await tx.purchaseOrder.update({
            where: { id: parsed.data.purchaseOrderId },
            data: { paidAmount: { increment: parsed.data.amount } },
          });
        }

        const branchId =
          auth.user.branchId ||
          (await tx.branch.findFirst({ where: { type: "CENTRAL_KITCHEN" } }))?.id;
        if (branchId) {
          await tx.ledgerTransaction.create({
            data: {
              entryNumber: generateDocNumber("GI-LED"),
              branchId,
              entryType: "PAYABLE_SETTLEMENT",
              category: "SUPPLIER_PAYMENT",
              amount: parsed.data.amount,
              paymentMode: parsed.data.paymentMode,
              referenceType: "SUPPLIER_PAYMENT",
              referenceId: created.id,
              description: `Paid ${sup.name} (${created.paymentNumber})`,
              createdById: auth.user.id,
            },
          });
        }

        await writeAuditLog(tx, {
          user: auth.user,
          module: "PURCHASE",
          action: "CREATE",
          entityType: "SupplierPayment",
          entityId: created.id,
          summary: `Recorded payment ${created.paymentNumber} of ₹${parsed.data.amount} to ${sup.name}`,
        });

        return created;
      });

      return NextResponse.json({ payment }, { status: 201 });
    }

    if (action === "CREATE_PURCHASE_RETURN") {
      const schema = z.object({
        supplierId: z.string(),
        branchId: z.string(),
        rawMaterialId: z.string(),
        purchaseOrderId: z.string().optional().nullable(),
        goodsReceiptId: z.string().optional().nullable(),
        batchNo: z.string().optional(),
        returnQty: z.coerce.number().positive(),
        unitPrice: z.coerce.number().min(0),
        reason: z.string().min(3),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const ret = await prisma.$transaction(async (tx) => {
        const rm = await tx.rawMaterial.findUniqueOrThrow({ where: { id: parsed.data.rawMaterialId } });
        const sup = await tx.supplier.findUniqueOrThrow({ where: { id: parsed.data.supplierId } });
        const returnNo = generateDocNumber("GI-PRET");
        const baseAmt = Number((parsed.data.returnQty * parsed.data.unitPrice).toFixed(2));
        const taxAmt = Number(((baseAmt * Number(rm.gstRate)) / 100).toFixed(2));
        const totalAmt = Number((baseAmt + taxAmt).toFixed(2));

        await debitStockFefo(tx, {
          branchId: parsed.data.branchId,
          itemType: "RAW_MATERIAL",
          rawMaterialId: rm.id,
          preferredBatchNo: parsed.data.batchNo,
          quantity: parsed.data.returnQty,
          movementType: "PURCHASE_RETURN_OUT",
          referenceType: "PURCHASE_RETURN",
          referenceId: returnNo,
          notes: `Purchase Return ${returnNo}: ${parsed.data.reason}`,
          createdById: auth.user.id,
        });

        const created = await tx.purchaseReturn.create({
          data: {
            returnNumber: returnNo,
            supplierId: sup.id,
            branchId: parsed.data.branchId,
            rawMaterialId: rm.id,
            purchaseOrderId: parsed.data.purchaseOrderId || null,
            goodsReceiptId: parsed.data.goodsReceiptId || null,
            batchNo: parsed.data.batchNo || null,
            returnQty: parsed.data.returnQty,
            unitPrice: parsed.data.unitPrice,
            taxAmount: taxAmt,
            totalAmount: totalAmt,
            reason: parsed.data.reason,
            debitNoteNo: generateDocNumber("DN"),
            createdById: auth.user.id,
          },
        });

        await tx.supplier.update({
          where: { id: sup.id },
          data: {
            outstandingBalance: Math.max(0, Number(sup.outstandingBalance) - totalAmt),
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "PURCHASE",
          action: "REVERSE",
          entityType: "PurchaseReturn",
          entityId: created.id,
          summary: `Returned ${parsed.data.returnQty} ${rm.unit} ${rm.name} to ${sup.name} (${returnNo})`,
        });

        return created;
      });

      return NextResponse.json({ purchaseReturn: ret }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported purchase action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Purchase operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
