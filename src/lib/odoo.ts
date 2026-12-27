import { PaymentMode } from "@prisma/client";
import { prisma } from "./prisma";
import { debitStockFefo } from "./inventory";
import { writeAuditLog } from "./audit";
import { SessionUser } from "./rbac";
import { generateDocNumber } from "./utils";

export interface OdooImportRow {
  orderRef: string;
  orderDate?: string;
  branchCode?: string;
  productSkuOrName: string;
  quantity: number;
  unitPrice?: number;
  gstRate?: number;
  paymentMode?: string;
  customerPhone?: string;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseOdooCsv(csvText: string): OdooImportRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least one Odoo order line.");
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, "_"));
  const colIdx = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const idxOrder = colIdx(["order_ref", "pos_reference", "receipt", "invoice", "order"]);
  const idxDate = colIdx(["date", "order_date"]);
  const idxBranch = colIdx(["branch", "shop", "outlet", "session"]);
  const idxProd = colIdx(["sku", "product", "item"]);
  const idxQty = colIdx(["qty", "quantity"]);
  const idxPrice = colIdx(["price", "unit_price", "rate"]);
  const idxGst = colIdx(["gst", "tax"]);
  const idxMode = colIdx(["payment", "mode", "method"]);
  const idxPhone = colIdx(["phone", "mobile", "customer"]);

  if (idxOrder < 0 || idxProd < 0 || idxQty < 0) {
    throw new Error(
      "CSV must include columns for order_ref (or receipt/order), product/sku, and qty/quantity."
    );
  }

  const rows: OdooImportRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const orderRef = cols[idxOrder]?.trim();
    const productSkuOrName = cols[idxProd]?.trim();
    const qty = Number(cols[idxQty]);
    if (!orderRef || !productSkuOrName || !Number.isFinite(qty) || qty <= 0) continue;

    rows.push({
      orderRef,
      orderDate: idxDate >= 0 ? cols[idxDate] : undefined,
      branchCode: idxBranch >= 0 ? cols[idxBranch] : undefined,
      productSkuOrName,
      quantity: qty,
      unitPrice: idxPrice >= 0 && cols[idxPrice] ? Number(cols[idxPrice]) : undefined,
      gstRate: idxGst >= 0 && cols[idxGst] ? Number(cols[idxGst]) : undefined,
      paymentMode: idxMode >= 0 ? cols[idxMode] : undefined,
      customerPhone: idxPhone >= 0 ? cols[idxPhone] : undefined,
    });
  }

  if (rows.length === 0) {
    throw new Error("No valid Odoo order lines parsed from CSV.");
  }
  return rows;
}

function normalizePaymentMode(raw?: string): PaymentMode {
  const s = (raw || "").toUpperCase();
  if (s.includes("UPI") || s.includes("GPAY") || s.includes("PHONEPE")) return "UPI";
  if (s.includes("CARD") || s.includes("VISA") || s.includes("POS")) return "CARD";
  if (s.includes("BANK") || s.includes("NEFT") || s.includes("IMPS")) return "BANK_TRANSFER";
  if (s.includes("SWIGGY") || s.includes("ZOMATO") || s.includes("WALLET")) return "ONLINE_WALLET";
  return "CASH";
}

export async function importOdooOrdersTransactional(params: {
  rows: OdooImportRow[];
  defaultBranchId: string;
  sourceType: "CSV_IMPORT" | "API_SYNC";
  user: SessionUser;
}) {
  const grouped = new Map<string, OdooImportRow[]>();
  for (const r of params.rows) {
    const list = grouped.get(r.orderRef) ?? [];
    list.push(r);
    grouped.set(r.orderRef, list);
  }

  const allBranches = await prisma.branch.findMany({ where: { isActive: true } });
  const allProducts = await prisma.product.findMany({ where: { isActive: true } });

  let importedCount = 0;
  let skippedDuplicateCount = 0;
  let errorCount = 0;
  const errors: string[] = [];

  for (const [orderRef, items] of grouped.entries()) {
    const extRef = `ODOO:${orderRef}`;
    const existing = await prisma.salesOrder.findFirst({
      where: { externalOrderRef: extRef },
      select: { id: true },
    });
    if (existing) {
      skippedDuplicateCount++;
      continue;
    }

    try {
      await prisma.$transaction(async (tx) => {
        const first = items[0];
        const matchedBranch =
          (first.branchCode
            ? allBranches.find(
                (b) =>
                  b.code.toLowerCase() === first.branchCode!.toLowerCase() ||
                  b.name.toLowerCase().includes(first.branchCode!.toLowerCase())
              )
            : null) ?? allBranches.find((b) => b.id === params.defaultBranchId);

        if (!matchedBranch) {
          throw new Error(`No matching branch found for Odoo ref ${orderRef}`);
        }

        const orderDate =
          first.orderDate && !Number.isNaN(new Date(first.orderDate).getTime())
            ? new Date(first.orderDate)
            : new Date();
        const payMode = normalizePaymentMode(first.paymentMode);

        let customerId: string | null = null;
        if (first.customerPhone) {
          const cust = await tx.customer.findUnique({
            where: { phone: first.customerPhone.trim() },
          });
          customerId = cust?.id ?? null;
        }

        let subtotal = 0;
        let cgstAmount = 0;
        let sgstAmount = 0;
        const orderLines = [];

        for (const row of items) {
          const key = row.productSkuOrName.toLowerCase();
          const prod = allProducts.find(
            (p) =>
              p.sku.toLowerCase() === key ||
              p.name.toLowerCase() === key ||
              p.name.toLowerCase().includes(key)
          );
          if (!prod) {
            throw new Error(`Product "${row.productSkuOrName}" not mapped in ERP Product Master`);
          }

          const unitPrice = row.unitPrice ?? Number(prod.sellingPrice);
          const gstRate = row.gstRate ?? Number(prod.gstRate);
          const lineBase = Number((row.quantity * unitPrice).toFixed(2));
          const taxAmt = Number(((lineBase * gstRate) / 100).toFixed(2));
          const cgst = Number((taxAmt / 2).toFixed(2));
          const sgst = Number((taxAmt / 2).toFixed(2));

          subtotal += lineBase;
          cgstAmount += cgst;
          sgstAmount += sgst;

          await debitStockFefo(tx, {
            branchId: matchedBranch.id,
            itemType: "FINISHED_PRODUCT",
            productId: prod.id,
            quantity: row.quantity,
            movementType: "SALE_OUT",
            referenceType: "ODOO_ORDER",
            referenceId: extRef,
            notes: `Synced from Odoo POS (${orderRef})`,
            createdById: params.user.id,
            allowNegative: true,
          });

          orderLines.push({
            productId: prod.id,
            productName: prod.name,
            quantity: row.quantity,
            unitPrice,
            gstRate,
            cgstAmount: cgst,
            sgstAmount: sgst,
            igstAmount: 0,
            lineTotal: Number((lineBase + cgst + sgst).toFixed(2)),
          });
        }

        const totalAmount = Number((subtotal + cgstAmount + sgstAmount).toFixed(2));
        const earnedPoints = Math.floor(totalAmount / 50);

        if (customerId) {
          await tx.customer.update({
            where: { id: customerId },
            data: {
              loyaltyPoints: { increment: earnedPoints },
              totalSpent: { increment: totalAmount },
              visitCount: { increment: 1 },
            },
          });
        }

        const invNo = `ODOO-${orderRef.replace(/[^A-Za-z0-9-]/g, "-")}`;
        const order = await tx.salesOrder.create({
          data: {
            invoiceNumber: invNo,
            branchId: matchedBranch.id,
            customerId,
            cashierId: params.user.id,
            orderChannel: "ODOO_POS",
            externalOrderRef: extRef,
            orderDate,
            subtotal: Number(subtotal.toFixed(2)),
            taxableAmount: Number(subtotal.toFixed(2)),
            cgstAmount: Number(cgstAmount.toFixed(2)),
            sgstAmount: Number(sgstAmount.toFixed(2)),
            totalAmount,
            loyaltyPointsEarned: earnedPoints,
            notes: `Imported from Odoo (${params.sourceType})`,
            items: { create: orderLines },
          },
        });

        await tx.payment.create({
          data: {
            paymentNumber: generateDocNumber("ODOO-PAY"),
            salesOrderId: order.id,
            branchId: matchedBranch.id,
            amount: totalAmount,
            paymentMode: payMode,
            referenceNo: orderRef,
            paidAt: orderDate,
            receivedById: params.user.id,
          },
        });

        await tx.ledgerTransaction.create({
          data: {
            entryNumber: generateDocNumber("GI-LED"),
            branchId: matchedBranch.id,
            transactionDate: orderDate,
            entryType: "INCOME",
            category: "SALES_ODOO",
            amount: totalAmount,
            taxComponent: Number((cgstAmount + sgstAmount).toFixed(2)),
            paymentMode: payMode,
            referenceType: "ODOO_ORDER",
            referenceId: order.id,
            description: `Odoo POS Bill ${orderRef}`,
            createdById: params.user.id,
          },
        });
      });
      importedCount++;
    } catch (e) {
      errorCount++;
      errors.push(`${orderRef}: ${e instanceof Error ? e.message : "Failed"}`);
    }
  }

  const status = errorCount > 0 && importedCount === 0 ? "FAILED" : errorCount > 0 ? "PARTIAL" : "SUCCESS";
  const summary = `Fetched ${grouped.size} Odoo orders -> Imported: ${importedCount}, Skipped Duplicates: ${skippedDuplicateCount}, Errors: ${errorCount}${
    errors.length ? ` (${errors.slice(0, 3).join("; ")})` : ""
  }`;

  const log = await prisma.odooSyncLog.create({
    data: {
      branchId: params.defaultBranchId,
      sourceType: params.sourceType,
      fetchedCount: grouped.size,
      importedCount,
      skippedDuplicateCount,
      errorCount,
      status,
      summary,
      createdById: params.user.id,
    },
  });

  await writeAuditLog(prisma, {
    user: params.user,
    branchId: params.defaultBranchId,
    module: "POS_SALES",
    action: "IMPORT",
    entityType: "OdooSyncLog",
    entityId: log.id,
    summary,
  });

  return { log, importedCount, skippedDuplicateCount, errorCount, errors };
}

async function odooJsonRpc(url: string, service: string, method: string, args: unknown[]) {
  const endpoint = `${url.replace(/\/+$/, "")}/jsonrpc`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "call",
      params: { service, method, args },
      id: Date.now(),
    }),
  });
  if (!res.ok) {
    throw new Error(`Odoo HTTP error ${res.status}`);
  }
  const data = await res.json();
  if (data.error) {
    throw new Error(data.error?.data?.message || data.error?.message || "Odoo RPC error");
  }
  return data.result;
}

export async function fetchOdooPosOrdersJsonRpc(config: {
  odooUrl: string;
  odooDb: string;
  odooUsername: string;
  odooApiKey: string;
  odooPosShopName?: string | null;
  lastSyncedAt?: Date | null;
}): Promise<OdooImportRow[]> {
  const uid = await odooJsonRpc(config.odooUrl, "common", "authenticate", [
    config.odooDb,
    config.odooUsername,
    config.odooApiKey,
    {},
  ]);
  if (!uid) {
    throw new Error("Odoo authentication failed. Verify DB name, username, and API key.");
  }

  const domain: unknown[] = [["state", "in", ["paid", "done", "invoiced"]]];
  if (config.lastSyncedAt) {
    domain.push(["date_order", ">=", config.lastSyncedAt.toISOString().slice(0, 19).replace("T", " ")]);
  }

  const orders = (await odooJsonRpc(config.odooUrl, "object", "execute_kw", [
    config.odooDb,
    uid,
    config.odooApiKey,
    "pos.order",
    "search_read",
    [domain],
    {
      fields: ["id", "pos_reference", "name", "date_order", "lines", "amount_total", "config_id"],
      limit: 100,
    },
  ])) as {
    id: number;
    pos_reference?: string;
    name: string;
    date_order: string;
    lines: number[];
    config_id?: [number, string];
  }[];

  if (!orders.length) return [];

  const lineIds = orders.flatMap((o) => o.lines || []);
  const lines = lineIds.length
    ? ((await odooJsonRpc(config.odooUrl, "object", "execute_kw", [
        config.odooDb,
        uid,
        config.odooApiKey,
        "pos.order.line",
        "read",
        [lineIds],
        { fields: ["order_id", "full_product_name", "product_id", "qty", "price_unit"] },
      ])) as {
        id: number;
        order_id: [number, string];
        full_product_name?: string;
        product_id?: [number, string];
        qty: number;
        price_unit: number;
      }[])
    : [];

  const orderMap = new Map(orders.map((o) => [o.id, o]));
  const rows: OdooImportRow[] = [];
  for (const l of lines) {
    const parent = orderMap.get(l.order_id[0]);
    if (!parent) continue;
    rows.push({
      orderRef: parent.pos_reference || parent.name,
      orderDate: parent.date_order,
      branchCode: config.odooPosShopName || (parent.config_id ? parent.config_id[1] : undefined),
      productSkuOrName: l.full_product_name || l.product_id?.[1] || "Unknown",
      quantity: Number(l.qty || 1),
      unitPrice: Number(l.price_unit || 0),
    });
  }
  return rows;
}
