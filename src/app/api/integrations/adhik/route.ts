import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { importOdooOrdersTransactional, parseOdooCsv } from "@/lib/odoo";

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

function parseAttendanceCsv(csvText: string) {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error("CSV must include a header row and at least 1 attendance row.");
  }

  const header = lines[0].toLowerCase().split(",").map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const codeIdx = idx("employee_code") >= 0 ? idx("employee_code") : idx("emp_code");
  const dateIdx = idx("date");
  const inIdx = idx("punch_in") >= 0 ? idx("punch_in") : idx("check_in");
  const outIdx = idx("punch_out") >= 0 ? idx("punch_out") : idx("check_out");
  const statusIdx = idx("status");

  if (codeIdx < 0 || dateIdx < 0) {
    throw new Error("CSV header must include employee_code and date columns.");
  }

  const rows: {
    employeeCode: string;
    date: string;
    punchIn: string | null;
    punchOut: string | null;
    status: string;
  }[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim());
    const employeeCode = cols[codeIdx];
    const date = cols[dateIdx];
    if (!employeeCode || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const rawStatus = (statusIdx >= 0 ? cols[statusIdx] : "PRESENT").toUpperCase();
    const status = ["PRESENT", "HALF_DAY", "ABSENT", "PAID_LEAVE", "UNPAID_LEAVE", "WEEK_OFF"].includes(rawStatus)
      ? rawStatus
      : "PRESENT";
    rows.push({
      employeeCode,
      date,
      punchIn: inIdx >= 0 && cols[inIdx] ? cols[inIdx] : null,
      punchOut: outIdx >= 0 && cols[outIdx] ? cols[outIdx] : null,
      status,
    });
  }

  if (rows.length === 0) {
    throw new Error("No valid attendance rows found (expected date format YYYY-MM-DD).");
  }
  return rows;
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
        adhikUrl: z.string().url(),
        adhikDeviceId: z.string().min(1),
        adhikUsername: z.string().min(1),
        adhikApiKey: z.string().min(4),
        adhikMachineLabel: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const config = await prisma.odooIntegrationConfig.create({
        data: {
          branchId: parsed.data.branchId || null,
          odooUrl: parsed.data.adhikUrl.trim(),
          odooDb: parsed.data.adhikDeviceId.trim(),
          odooUsername: parsed.data.adhikUsername.trim(),
          odooApiKey: parsed.data.adhikApiKey.trim(),
          odooPosShopName: parsed.data.adhikMachineLabel || "Adhik Billing & Biometric Machine",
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
      const csvText = String(body.csvText ?? "");
      if (!csvText.trim()) {
        return NextResponse.json({ error: "Please paste or upload Adhik Billing CSV." }, { status: 400 });
      }
      const rows = parseOdooCsv(csvText);
      const result = await importOdooOrdersTransactional({
        rows,
        sourceType: "CSV_IMPORT",
        defaultBranchId: body.branchId || auth.user.branchId || null,
        user: auth.user,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (action === "IMPORT_ATTENDANCE_CSV") {
      const csvText = String(body.csvText ?? "");
      if (!csvText.trim()) {
        return NextResponse.json({ error: "Please paste or upload Adhik Fingerprint Attendance CSV." }, { status: 400 });
      }
      const rows = parseAttendanceCsv(csvText);
      let importedCount = 0;
      let skippedCount = 0;

      for (const r of rows) {
        const emp = await prisma.employee.findFirst({
          where: { employeeCode: { equals: r.employeeCode, mode: "insensitive" } },
        });
        if (!emp) {
          skippedCount++;
          continue;
        }
        const dt = new Date(`${r.date}T00:00:00.000Z`);
        await prisma.attendanceRecord.upsert({
          where: { employeeId_attendanceDate: { employeeId: emp.id, attendanceDate: dt } },
          update: {
            status: r.status,
            checkInTime: r.punchIn ?? undefined,
            checkOutTime: r.punchOut ?? undefined,
            approvalStatus: "APPROVED",
            remarks: "Synced from Adhik Fingerprint Machine",
          },
          create: {
            employeeId: emp.id,
            branchId: emp.branchId,
            attendanceDate: dt,
            status: r.status,
            checkInTime: r.punchIn,
            checkOutTime: r.punchOut,
            approvalStatus: "APPROVED",
            markedById: auth.user.id,
            approvedById: auth.user.id,
            approvedAt: new Date(),
            remarks: "Synced from Adhik Fingerprint Machine",
          },
        });
        importedCount++;
      }

      const summary = `Adhik Fingerprint sync: Imported ${importedCount} punches, skipped ${skippedCount} unknown IDs.`;
      const log = await prisma.odooSyncLog.create({
        data: {
          branchId: body.branchId || auth.user.branchId || null,
          sourceType: "ADHIK_BIOMETRIC_CSV",
          status: skippedCount > 0 && importedCount === 0 ? "FAILED" : "SUCCESS",
          fetchedCount: rows.length,
          importedCount,
          skippedDuplicateCount: skippedCount,
          summary,
          createdById: auth.user.id,
        },
      });

      return NextResponse.json({ log, importedCount, skippedCount }, { status: 201 });
    }

    if (action === "SYNC_LIVE") {
      return NextResponse.json(
        {
          error:
            "Adhik App live API credentials pending client approval. Once Adhik shares API URL & Key (or Webhook), save them here to activate auto-sync. Until then, use Past/Daily CSV Import.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ error: "Unsupported Adhik integration action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Adhik sync failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
