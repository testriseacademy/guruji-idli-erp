import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("QUALITY", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  const [checks, tempLogs, cleaningSchedules, equipment, fermentationRecords, branches, suppliers] =
    await Promise.all([
      prisma.qualityCheck.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true } },
          supplier: { select: { name: true } },
          rawMaterial: { select: { name: true } },
          product: { select: { name: true } },
          checkedBy: { select: { name: true } },
        },
        orderBy: { checkedAt: "desc" },
        take: 80,
      }),
      prisma.storageTemperatureLog.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true } },
          recordedBy: { select: { name: true } },
        },
        orderBy: { recordedAt: "desc" },
        take: 60,
      }),
      prisma.cleaningSchedule.findMany({
        where: branchWhere,
        include: {
          branch: { select: { name: true } },
          verifiedBy: { select: { name: true } },
        },
        orderBy: { scheduledDate: "desc" },
        take: 60,
      }),
      prisma.equipmentMaintenance.findMany({
        where: branchWhere,
        include: { branch: { select: { name: true } } },
        orderBy: { nextServiceDue: "asc" },
      }),
      prisma.fermentationRecord.findMany({
        include: {
          productionBatch: { select: { batchNo: true, product: { select: { name: true } } } },
          checkedBy: { select: { name: true } },
        },
        orderBy: { startTime: "desc" },
        take: 40,
      }),
      prisma.branch.findMany({
        where: { isActive: true, ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}) },
        orderBy: { code: "asc" },
      }),
      prisma.supplier.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    ]);

  return NextResponse.json({
    checks,
    tempLogs,
    cleaningSchedules,
    equipment,
    fermentationRecords,
    branches,
    suppliers,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("QUALITY", "canCreate");
  if ("error" in auth) return auth.error;

  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "LOG_QUALITY_CHECK") {
      const schema = z.object({
        branchId: z.string(),
        checkType: z.enum([
          "RAW_MATERIAL_QC",
          "FOOD_HYGIENE",
          "FERMENTATION_QC",
          "SUPPLIER_QC",
          "PACKAGING_QC",
          "FINAL_INSPECTION",
        ]),
        supplierId: z.string().optional().nullable(),
        batchNo: z.string().optional(),
        checklistScore: z.coerce.number().int().min(0).max(100),
        status: z.enum(["PASS", "CONDITIONAL_PASS", "FAIL"]),
        findings: z.string().min(3),
        correctiveAction: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const check = await prisma.qualityCheck.create({
        data: {
          checkNumber: generateDocNumber("GI-QC"),
          branchId: parsed.data.branchId,
          checkType: parsed.data.checkType,
          supplierId: parsed.data.supplierId || null,
          batchNo: parsed.data.batchNo || null,
          checklistScore: parsed.data.checklistScore,
          status: parsed.data.status,
          findings: parsed.data.findings,
          correctiveAction: parsed.data.correctiveAction || null,
          checkedById: auth.user.id,
        },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        branchId: parsed.data.branchId,
        module: "QUALITY",
        action: "CREATE",
        entityType: "QualityCheck",
        entityId: check.id,
        summary: `Logged ${parsed.data.checkType} (${parsed.data.status}, Score ${parsed.data.checklistScore})`,
      });
      return NextResponse.json({ check }, { status: 201 });
    }

    if (action === "LOG_TEMPERATURE") {
      const schema = z.object({
        branchId: z.string(),
        equipmentName: z.string().min(2),
        targetMinC: z.coerce.number(),
        targetMaxC: z.coerce.number(),
        recordedTempC: z.coerce.number(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const { targetMinC, targetMaxC, recordedTempC } = parsed.data;
      const status =
        recordedTempC >= targetMinC && recordedTempC <= targetMaxC
          ? "NORMAL"
          : Math.abs(recordedTempC - targetMaxC) <= 2
          ? "WARNING"
          : "BREACH";

      const log = await prisma.storageTemperatureLog.create({
        data: {
          branchId: parsed.data.branchId,
          equipmentName: parsed.data.equipmentName,
          targetMinC,
          targetMaxC,
          recordedTempC,
          status,
          recordedById: auth.user.id,
        },
      });
      return NextResponse.json({ tempLog: log }, { status: 201 });
    }

    if (action === "ADD_CLEANING_TASK") {
      const schema = z.object({
        branchId: z.string(),
        areaName: z.string().min(2),
        frequency: z.enum(["DAILY", "WEEKLY", "DEEP_CLEAN"]),
        scheduledDate: z.string(),
        assignedEmployeeName: z.string().min(2),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const task = await prisma.cleaningSchedule.create({
        data: {
          branchId: parsed.data.branchId,
          areaName: parsed.data.areaName,
          frequency: parsed.data.frequency,
          scheduledDate: new Date(`${parsed.data.scheduledDate}T00:00:00.000Z`),
          assignedEmployeeName: parsed.data.assignedEmployeeName,
          notes: parsed.data.notes,
        },
      });
      return NextResponse.json({ cleaningSchedule: task }, { status: 201 });
    }

    if (action === "COMPLETE_CLEANING") {
      const updated = await prisma.cleaningSchedule.update({
        where: { id: String(body.id) },
        data: { status: "COMPLETED", completedAt: new Date(), verifiedById: auth.user.id },
      });
      return NextResponse.json({ cleaningSchedule: updated });
    }

    if (action === "ADD_EQUIPMENT") {
      const schema = z.object({
        branchId: z.string(),
        equipmentName: z.string().min(2),
        maintenanceType: z.enum(["PREVENTIVE", "BREAKDOWN", "CALIBRATION"]),
        nextServiceDue: z.string(),
        cost: z.coerce.number().min(0).default(0),
        status: z.enum(["OK", "DUE_SOON", "UNDER_MAINTENANCE"]).default("OK"),
        vendorName: z.string().optional(),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const eq = await prisma.equipmentMaintenance.create({
        data: {
          branchId: parsed.data.branchId,
          equipmentCode: generateDocNumber("EQ"),
          equipmentName: parsed.data.equipmentName,
          maintenanceType: parsed.data.maintenanceType,
          lastServiceDate: new Date(),
          nextServiceDue: new Date(parsed.data.nextServiceDue),
          cost: parsed.data.cost,
          status: parsed.data.status,
          vendorName: parsed.data.vendorName,
          notes: parsed.data.notes,
        },
      });
      return NextResponse.json({ equipment: eq }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported quality action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Quality operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
