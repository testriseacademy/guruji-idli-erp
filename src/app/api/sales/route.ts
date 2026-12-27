import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { creditStock, debitStockFefo } from "@/lib/inventory";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("POS_SALES", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const channelParam = req.nextUrl.searchParams.get("channel") ?? "";
  const search = (req.nextUrl.searchParams.get("search") ?? "").toLowerCase().trim();

  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  const [orders, products, customers, branches, taxConfigs, offers] = await Promise.all([
    prisma.salesOrder.findMany({
      where: {
        ...branchWhere,
        ...(channelParam ? { orderChannel: channelParam as never } : {}),
      },
      include: {
        branch: { select: { id: true, name: true, code: true, gstin: true, address: true } },
        customer: { select: { id: true, name: true, phone: true, loyaltyPoints: true } },
        cashier: { select: { name: true } },
        items: true,
        payments: true,
      },
      orderBy: { orderDate: "desc" },
      take: 100,
    }),
    prisma.product.findMany({
      where: { isActive: true, isSellablePos: true },
      orderBy: { name: "asc" },
    }),
    prisma.customer.findMany({ orderBy: { name: "asc" }, take: 200 }),
    prisma.branch.findMany({
      where: {
        isActive: true,
        type: "OUTLET",
        ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}),
      },
      orderBy: { code: "asc" },
    }),
    prisma.taxConfig.findMany({ where: { isActive: true }, orderBy: { isDefault: "desc" } }),
    prisma.specialOffer.findMany({
      where: { isActive: true, validTo: { gte: new Date() } },
    }),
  ]);

  // Attach branch stock to sellable products
  const targetBranch = scope.effectiveBranchId ?? branches[0]?.id;
  const stockMap = new Map<string, number>();
  if (targetBranch) {
    const batches = await prisma.inventoryBatch.findMany({
      where: { branchId: targetBranch, itemType: "FINISHED_PRODUCT", status: "ACTIVE", quantityOnHand: { gt: 0 } },
    });
    for (const b of batches) {
      if (b.productId) stockMap.set(b.productId, (stockMap.get(b.productId) ?? 0) + Number(b.quantityOnHand));
    }
  }

  const filteredOrders = search
    ? orders.filter(
        (o) =>
          o.invoiceNumber.toLowerCase().includes(search) ||
          (o.customer?.name.toLowerCase().includes(search) ?? false) ||
          (o.customer?.phone.includes(search) ?? false) ||
          o.branch.name.toLowerCase().includes(search)
      )
    : orders;

  return NextResponse.json({
    orders: filteredOrders,
    products: products.map((p) => ({
      ...p,
      sellingPrice: Number(p.sellingPrice),
      gstRate: Number(p.gstRate),
      branchStock: stockMap.get(p.id) ?? 0,
    })),
    customers,
    branches,
    taxConfigs,
    offers,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? "CREATE_ORDER");

  try {
    if (action === "REVERSE_ORDER") {
      const auth = await requireApiAuth("POS_SALES", "canApprove");
      if ("error" in auth) return auth.error;

      const orderId = String(body.orderId ?? "");
      const reason = String(body.reason ?? "Billing correction reversal");

      const reversed = await prisma.$transaction(async (tx) => {
        const order = await tx.salesOrder.findUniqueOrThrow({
          where: { id: orderId },
          include: { items: true },
        });
        if (order.status === "REVERSED") throw new Error("Order is already reversed.");

        const scope = resolveBranchScope(auth.user, order.branchId);
        if (scope.error) throw new Error(scope.error);

        // Non-destructive reversal: return stock & post negative ledger entry
        for (const item of order.items) {
          await creditStock(tx, {
            branchId: order.branchId,
            itemType: "FINISHED_PRODUCT",
            productId: item.productId,
            batchNo: `REV-${order.invoiceNumber}`,
            quantity: Number(item.quantity),
            unitCost: Number(item.unitPrice),
            movementType: "REVERSAL",
            referenceType: "SALES_REVERSAL",
            referenceId: order.invoiceNumber,
            notes: `Sales Reversal (${reason})`,
            createdById: auth.user.id,
          });
        }

        const updated = await tx.salesOrder.update({
          where: { id: order.id },
          data: { status: "REVERSED", notes: `${order.notes ?? ""} | Reversed: ${reason}` },
        });

        await tx.ledgerTransaction.create({
          data: {
            entryNumber: generateDocNumber("GI-REV"),
            branchId: order.branchId,
            entryType: "REVERSAL",
            category: "SALES_REVERSAL",
            amount: Number(order.totalAmount),
            taxComponent: Number(order.cgstAmount) + Number(order.sgstAmount) + Number(order.igstAmount),
            paymentMode: "CASH",
            referenceType: "SALES_ORDER",
            referenceId: order.id,
            description: `Reversal for Invoice ${order.invoiceNumber}: ${reason}`,
            createdById: auth.user.id,
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: order.branchId,
          module: "POS_SALES",
          action: "REVERSE",
          entityType: "SalesOrder",
          entityId: order.id,
          summary: `Reversed Invoice ${order.invoiceNumber} (₹${order.totalAmount})`,
        });

        return updated;
      });

      return NextResponse.json({ order: reversed });
    }

    const auth = await requireApiAuth("POS_SALES", "canCreate");
    if ("error" in auth) return auth.error;

    const schema = z.object({
      branchId: z.string(),
      customerId: z.string().optional().nullable(),
      orderChannel: z.enum([
        "COUNTER_DINE_IN",
        "COUNTER_TAKEAWAY",
        "ONLINE_SWIGGY",
        "ONLINE_ZOMATO",
        "ONLINE_DIRECT",
      ]),
      externalOrderRef: z.string().optional(),
      paymentMode: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER", "ONLINE_WALLET"]),
      paymentReference: z.string().optional(),
      discountAmount: z.coerce.number().min(0).default(0),
      redeemLoyaltyPoints: z.coerce.number().int().min(0).default(0),
      isInterState: z.boolean().default(false),
      notes: z.string().optional(),
      items: z
        .array(
          z.object({
            productId: z.string(),
            quantity: z.coerce.number().positive(),
          })
        )
        .min(1),
    });

    const parsed = schema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

    const scope = resolveBranchScope(auth.user, parsed.data.branchId);
    if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

    const order = await prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: parsed.data.branchId } });
      const invoiceNo = generateDocNumber(`GI-INV-${branch.code.replace(/[^A-Z0-9]/g, "")}`);

      let subtotal = 0;
      const lineItems: {
        productId: string;
        productName: string;
        quantity: number;
        unitPrice: number;
        gstRate: number;
        cgstAmount: number;
        sgstAmount: number;
        igstAmount: number;
        lineTotal: number;
      }[] = [];

      for (const item of parsed.data.items) {
        const prod = await tx.product.findUniqueOrThrow({ where: { id: item.productId } });
        const unitPrice = Number(prod.sellingPrice);
        const gstRate = Number(prod.gstRate);
        const lineBase = Number((item.quantity * unitPrice).toFixed(2));
        subtotal += lineBase;

        // Deduct branch stock atomically (counter cooked breakfast may allow negative if cooked on-the-fly, packaged batter enforces batch stock if available)
        await debitStockFefo(tx, {
          branchId: branch.id,
          itemType: "FINISHED_PRODUCT",
          productId: prod.id,
          quantity: item.quantity,
          movementType: "SALE_OUT",
          referenceType: "SALES_ORDER",
          referenceId: invoiceNo,
          notes: `POS Sale ${invoiceNo}`,
          createdById: auth.user.id,
          allowNegative: prod.category === "BREAKFAST_ITEM",
        });

        const taxAmt = Number(((lineBase * gstRate) / 100).toFixed(2));
        const cgst = parsed.data.isInterState ? 0 : Number((taxAmt / 2).toFixed(2));
        const sgst = parsed.data.isInterState ? 0 : Number((taxAmt / 2).toFixed(2));
        const igst = parsed.data.isInterState ? taxAmt : 0;

        lineItems.push({
          productId: prod.id,
          productName: prod.name,
          quantity: item.quantity,
          unitPrice,
          gstRate,
          cgstAmount: cgst,
          sgstAmount: sgst,
          igstAmount: igst,
          lineTotal: Number((lineBase + cgst + sgst + igst).toFixed(2)),
        });
      }

      const loyaltyDiscount = parsed.data.redeemLoyaltyPoints; // 1 point = ₹1
      const totalDiscount = Number((parsed.data.discountAmount + loyaltyDiscount).toFixed(2));
      const taxableAmount = Math.max(0, Number((subtotal - totalDiscount).toFixed(2)));
      const discountRatio = subtotal > 0 ? taxableAmount / subtotal : 1;

      const cgstAmount = Number(
        (lineItems.reduce((s, l) => s + l.cgstAmount, 0) * discountRatio).toFixed(2)
      );
      const sgstAmount = Number(
        (lineItems.reduce((s, l) => s + l.sgstAmount, 0) * discountRatio).toFixed(2)
      );
      const igstAmount = Number(
        (lineItems.reduce((s, l) => s + l.igstAmount, 0) * discountRatio).toFixed(2)
      );
      const totalAmount = Number((taxableAmount + cgstAmount + sgstAmount + igstAmount).toFixed(2));
      const earnedPoints = Math.floor(totalAmount / 50);

      if (parsed.data.customerId) {
        const cust = await tx.customer.findUniqueOrThrow({ where: { id: parsed.data.customerId } });
        if (parsed.data.redeemLoyaltyPoints > cust.loyaltyPoints) {
          throw new Error("Insufficient customer loyalty points to redeem.");
        }
        await tx.customer.update({
          where: { id: cust.id },
          data: {
            loyaltyPoints: cust.loyaltyPoints - parsed.data.redeemLoyaltyPoints + earnedPoints,
            totalSpent: { increment: totalAmount },
            visitCount: { increment: 1 },
          },
        });
      }

      const created = await tx.salesOrder.create({
        data: {
          invoiceNumber: invoiceNo,
          branchId: branch.id,
          customerId: parsed.data.customerId || null,
          cashierId: auth.user.id,
          orderChannel: parsed.data.orderChannel,
          externalOrderRef: parsed.data.externalOrderRef,
          subtotal,
          discountAmount: totalDiscount,
          taxableAmount,
          cgstAmount,
          sgstAmount,
          igstAmount,
          totalAmount,
          loyaltyPointsEarned: earnedPoints,
          loyaltyPointsRedeemed: parsed.data.redeemLoyaltyPoints,
          notes: parsed.data.notes,
          items: { create: lineItems },
        },
        include: { items: true, branch: true, customer: true },
      });

      await tx.payment.create({
        data: {
          paymentNumber: generateDocNumber("GI-PAY"),
          salesOrderId: created.id,
          branchId: branch.id,
          amount: totalAmount,
          paymentMode: parsed.data.paymentMode,
          referenceNo: parsed.data.paymentReference,
          receivedById: auth.user.id,
        },
      });

      await tx.ledgerTransaction.create({
        data: {
          entryNumber: generateDocNumber("GI-LED"),
          branchId: branch.id,
          entryType: "INCOME",
          category: "SALES",
          amount: totalAmount,
          taxComponent: Number((cgstAmount + sgstAmount + igstAmount).toFixed(2)),
          paymentMode: parsed.data.paymentMode,
          referenceType: "SALES_ORDER",
          referenceId: created.id,
          description: `POS Bill ${invoiceNo} (${parsed.data.orderChannel})`,
          createdById: auth.user.id,
        },
      });

      await writeAuditLog(tx, {
        user: auth.user,
        branchId: branch.id,
        module: "POS_SALES",
        action: "CREATE",
        entityType: "SalesOrder",
        entityId: created.id,
        summary: `Generated GST Invoice ${invoiceNo} for ₹${totalAmount} (${parsed.data.paymentMode})`,
      });

      return created;
    });

    return NextResponse.json({ order }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "POS transaction failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
