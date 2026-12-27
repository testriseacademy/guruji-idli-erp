import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import {
  fetchOdooPosOrdersJsonRpc,
  importOdooOrdersTransactional,
  parseOdooCsv,
} from "@/lib/odoo";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("POS_SALES", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const [configs, logs, syncedOrdersCount, branches] = await Promise.all([
    prisma.odooIntegrationConfig.findMany({
      include: { branch: { select: { id: true, name: true, code: true } } },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.odooSyncLog.findMany({
      where: scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {},
      include: {
        branch: { select: { name: true, code: true } },
        createdBy: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.salesOrder.count({
      where: {
        ...(scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {}),
        orderChannel: "ODOO_POS",
      },
    }),
    prisma.branch.findMany({
      where: {
        isActive: true,
        type: "OUTLET",
        ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}),
      },
      orderBy: { code: "asc" },
    }),
  ]);

  return NextResponse.json({
    configs: configs.map((c) => ({
      ...c,
      odooApiKey: c.odooApiKey ? `••••${c.odooApiKey.slice(-4)}` : "",
    })),
    logs,
    syncedOrdersCount,
    branches,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("POS_SALES", "canCreate");
  if ("error" in auth) return auth.error;

  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "SAVE_CONFIG") {
      const schema = z.object({
        branchId: z.string().optional().nullable(),
        odooUrl: z.string().url(),
        odooDb: z.string().min(1),
        odooUsername: z.string().min(1),
        odooApiKey: z.string().min(4),
        odooPosShopName: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const config = await prisma.odooIntegrationConfig.create({
        data: {
          branchId: parsed.data.branchId || null,
          odooUrl: parsed.data.odooUrl.trim(),
          odooDb: parsed.data.odooDb.trim(),
          odooUsername: parsed.data.odooUsername.trim(),
          odooApiKey: parsed.data.odooApiKey.trim(),
          odooPosShopName: parsed.data.odooPosShopName || null,
        },
      });

      return NextResponse.json(
        {
          config: {
            ...config,
            odooApiKey: `••••${config.odooApiKey.slice(-4)}`,
          },
        },
        { status: 201 }
      );
    }

    if (action === "IMPORT_CSV") {
      const schema = z.object({
        branchId: z.string(),
        csvText: z.string().min(10),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const rows = parseOdooCsv(parsed.data.csvText);
      const result = await importOdooOrdersTransactional({
        rows,
        defaultBranchId: parsed.data.branchId,
        sourceType: "CSV_IMPORT",
        user: auth.user,
      });

      return NextResponse.json(result, { status: 201 });
    }

    if (action === "SYNC_LIVE_ODOO") {
      const configId = String(body.configId ?? "");
      const config = configId
        ? await prisma.odooIntegrationConfig.findUnique({ where: { id: configId } })
        : await prisma.odooIntegrationConfig.findFirst({
            where: { isActive: true },
            orderBy: { updatedAt: "desc" },
          });

      if (!config) {
        return NextResponse.json(
          {
            error:
              "No Odoo server connection configured yet. Enter your Odoo URL, DB name, username, and API key first, or use CSV Import.",
          },
          { status: 400 }
        );
      }

      const defaultBranchId =
        config.branchId ||
        auth.user.branchId ||
        (await prisma.branch.findFirst({ where: { type: "OUTLET", isActive: true } }))?.id;
      if (!defaultBranchId) {
        return NextResponse.json({ error: "No target outlet branch found." }, { status: 400 });
      }

      const rows = await fetchOdooPosOrdersJsonRpc(config);
      if (rows.length === 0) {
        const log = await prisma.odooSyncLog.create({
          data: {
            branchId: defaultBranchId,
            sourceType: "API_SYNC",
            fetchedCount: 0,
            importedCount: 0,
            skippedDuplicateCount: 0,
            errorCount: 0,
            status: "SUCCESS",
            summary: "Connected to Odoo successfully; 0 new completed POS orders found since last sync.",
            createdById: auth.user.id,
          },
        });
        await prisma.odooIntegrationConfig.update({
          where: { id: config.id },
          data: { lastSyncedAt: new Date() },
        });
        return NextResponse.json({ log, importedCount: 0, skippedDuplicateCount: 0 });
      }

      const result = await importOdooOrdersTransactional({
        rows,
        defaultBranchId,
        sourceType: "API_SYNC",
        user: auth.user,
      });

      await prisma.odooIntegrationConfig.update({
        where: { id: config.id },
        data: { lastSyncedAt: new Date() },
      });

      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported Odoo integration action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Odoo sync failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
