import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { generateDocNumber } from "@/lib/utils";

function toLocalYmd(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toLocalHm(d = new Date()): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("HR", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const search = (req.nextUrl.searchParams.get("search") ?? "").toLowerCase().trim();
  const todayStr = toLocalYmd();
  const rosterDate = req.nextUrl.searchParams.get("rosterDate") || todayStr;
  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const isSelfServiceEmployee = auth.user.roleCode === "EMPLOYEE";
  const selfEmp = await prisma.employee.findUnique({
    where: { userId: auth.user.id },
    include: { branch: { select: { id: true, name: true, code: true } } },
  });

  // Strictly return ONLY presenty-related data for Employee login
  if (isSelfServiceEmployee) {
    const attendance = selfEmp
      ? await prisma.attendanceRecord.findMany({
          where: { employeeId: selfEmp.id },
          include: {
            employee: { select: { fullName: true, employeeCode: true, department: true } },
            branch: { select: { name: true } },
            approvedBy: { select: { name: true } },
          },
          orderBy: { attendanceDate: "desc" },
          take: 120,
        })
      : [];

    return NextResponse.json({
      isSelfServiceEmployee: true,
      todayStr,
      rosterDate: todayStr,
      currentEmployee: selfEmp
        ? {
            id: selfEmp.id,
            employeeCode: selfEmp.employeeCode,
            fullName: selfEmp.fullName,
            designation: selfEmp.designation,
            department: selfEmp.department,
            branch: selfEmp.branch,
          }
        : null,
      attendance,
      pendingAttendance: [],
      employees: [],
      shifts: [],
      leaves: [],
      payrolls: [],
      branches: [],
    });
  }

  const branchWhere = scope.effectiveBranchId
    ? { branchId: scope.effectiveBranchId }
    : {};

  const empFilter = scope.effectiveBranchId
    ? { branchId: scope.effectiveBranchId }
    : {};

  const rosterDt = new Date(`${rosterDate}T00:00:00.000Z`);

  const [employees, attendance, rosterAttendance, pendingAttendance, shifts, leaves, payrolls, branches] = await Promise.all([
    prisma.employee.findMany({
      where: empFilter,
      include: { branch: { select: { id: true, name: true, code: true } } },
      orderBy: { employeeCode: "asc" },
    }),
    prisma.attendanceRecord.findMany({
      where: branchWhere,
      include: {
        employee: { select: { fullName: true, employeeCode: true, department: true } },
        branch: { select: { name: true } },
        approvedBy: { select: { name: true } },
      },
      orderBy: { attendanceDate: "desc" },
      take: 200,
    }),
    prisma.attendanceRecord.findMany({
      where: { ...branchWhere, attendanceDate: rosterDt },
      include: {
        employee: { select: { id: true, fullName: true, employeeCode: true } },
      },
    }),
    prisma.attendanceRecord.findMany({
      where: { ...branchWhere, approvalStatus: "PENDING" },
      include: {
        employee: { select: { fullName: true, employeeCode: true, department: true } },
        branch: { select: { name: true } },
      },
      orderBy: { attendanceDate: "desc" },
    }),
    prisma.shiftSchedule.findMany({
      where: branchWhere,
      include: {
        employee: { select: { fullName: true, employeeCode: true } },
        branch: { select: { name: true } },
      },
      orderBy: { shiftDate: "desc" },
      take: 100,
    }),
    prisma.leaveRequest.findMany({
      where: branchWhere,
      include: {
        employee: { select: { fullName: true, employeeCode: true } },
        branch: { select: { name: true } },
        approvedBy: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    prisma.payrollRecord.findMany({
      where: branchWhere,
      include: {
        employee: { select: { fullName: true, employeeCode: true, department: true } },
        branch: { select: { name: true } },
      },
      orderBy: [{ year: "desc" }, { month: "desc" }],
      take: 100,
    }),
    prisma.branch.findMany({
      where: { isActive: true, ...(scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {}) },
      orderBy: { code: "asc" },
    }),
  ]);

  const filteredEmployees = search
    ? employees.filter(
        (e) =>
          e.fullName.toLowerCase().includes(search) ||
          e.employeeCode.toLowerCase().includes(search) ||
          e.department.toLowerCase().includes(search)
      )
    : employees;

  return NextResponse.json({
    isSelfServiceEmployee: false,
    todayStr,
    rosterDate,
    employees: filteredEmployees,
    currentEmployee: selfEmp,
    attendance,
    rosterAttendance,
    pendingAttendance,
    shifts,
    leaves,
    payrolls,
    branches,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "APPROVE_ATTENDANCE" || action === "REJECT_ATTENDANCE") {
      const auth = await requireApiAuth("HR", "canApprove");
      if ("error" in auth) return auth.error;

      const attendanceId = String(body.attendanceId ?? "");
      if (!attendanceId) {
        return NextResponse.json({ error: "attendanceId is required" }, { status: 400 });
      }
      const existing = await prisma.attendanceRecord.findUniqueOrThrow({
        where: { id: attendanceId },
        include: { employee: true },
      });
      const scope = resolveBranchScope(auth.user, existing.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const approvalStatus = action === "APPROVE_ATTENDANCE" ? "APPROVED" : "REJECTED";
      const updated = await prisma.attendanceRecord.update({
        where: { id: attendanceId },
        data: {
          approvalStatus,
          ...(body.status && action === "APPROVE_ATTENDANCE" ? { status: String(body.status) } : {}),
          approvedById: auth.user.id,
          approvedAt: new Date(),
        },
      });

      await writeAuditLog(prisma, {
        user: auth.user,
        branchId: updated.branchId,
        module: "HR",
        action: "APPROVE",
        entityType: "AttendanceRecord",
        entityId: updated.id,
        summary: `${approvalStatus} past presenty request for ${existing.employee.fullName} (${existing.attendanceDate.toISOString().slice(0, 10)})`,
      });
      return NextResponse.json({ attendance: updated });
    }

    if (action === "APPROVE_LEAVE" || action === "REJECT_LEAVE") {
      const auth = await requireApiAuth("HR", "canApprove");
      if ("error" in auth) return auth.error;

      const updated = await prisma.leaveRequest.update({
        where: { id: String(body.leaveId) },
        data: {
          status: action === "APPROVE_LEAVE" ? "APPROVED" : "REJECTED",
          approvedById: auth.user.id,
        },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        branchId: updated.branchId,
        module: "HR",
        action: "APPROVE",
        entityType: "LeaveRequest",
        entityId: updated.id,
        summary: `${updated.status} leave request ${updated.id}`,
      });
      return NextResponse.json({ leave: updated });
    }

    if (action === "PAY_SALARY") {
      const auth = await requireApiAuth("HR", "canApprove");
      if ("error" in auth) return auth.error;

      const payrollId = String(body.payrollId ?? "");
      const paymentMode = (body.paymentMode || "BANK_TRANSFER") as "CASH" | "UPI" | "BANK_TRANSFER" | "CARD" | "CHEQUE";

      const paid = await prisma.$transaction(async (tx) => {
        const rec = await tx.payrollRecord.findUniqueOrThrow({
          where: { id: payrollId },
          include: { employee: true },
        });
        if (rec.paymentStatus === "PAID") throw new Error("Payroll already paid.");

        const updated = await tx.payrollRecord.update({
          where: { id: rec.id },
          data: {
            paymentStatus: "PAID",
            paymentMode,
            paidAt: new Date(),
            referenceNo: body.referenceNo || generateDocNumber("SAL"),
          },
        });

        await tx.expense.create({
          data: {
            expenseNumber: generateDocNumber("GI-SAL"),
            branchId: rec.branchId,
            category: "SALARY",
            description: `Salary ${rec.month}/${rec.year} - ${rec.employee.fullName} (${rec.employee.employeeCode})`,
            vendorName: rec.employee.fullName,
            amount: rec.netSalary,
            paymentMode,
            referenceNo: updated.referenceNo,
            recordedById: auth.user.id,
          },
        });

        await tx.ledgerTransaction.create({
          data: {
            entryNumber: generateDocNumber("GI-LED"),
            branchId: rec.branchId,
            entryType: "EXPENSE",
            category: "SALARY",
            amount: rec.netSalary,
            paymentMode,
            referenceType: "PAYROLL",
            referenceId: rec.id,
            description: `Payroll disbursement ${rec.payrollNumber}`,
            createdById: auth.user.id,
          },
        });

        return updated;
      });
      return NextResponse.json({ payroll: paid });
    }

    const auth = await requireApiAuth("HR", "canCreate");
    if ("error" in auth) return auth.error;

    if (action === "SELF_MARK_ATTENDANCE") {
      const emp = await prisma.employee.findUnique({ where: { userId: auth.user.id } });
      if (!emp) {
        return NextResponse.json({ error: "No linked employee profile found for your login." }, { status: 400 });
      }
      const todayStr = toLocalYmd();
      const dt = new Date(`${todayStr}T00:00:00.000Z`);
      const nowTime = toLocalHm();
      const isPunchOut = body.mode === "PUNCH_OUT" || body.checkOut === true;
      const requestedStatus = (body.status === "HALF_DAY" ? "HALF_DAY" : "PRESENT") as "PRESENT" | "HALF_DAY";

      const existingToday = await prisma.attendanceRecord.findUnique({
        where: { employeeId_attendanceDate: { employeeId: emp.id, attendanceDate: dt } },
      });

      if (isPunchOut) {
        if (!existingToday) {
          return NextResponse.json({ error: "Please Punch In first before Punch Out." }, { status: 400 });
        }
        const rec = await prisma.attendanceRecord.update({
          where: { id: existingToday.id },
          data: {
            checkOutTime: nowTime,
            overtimeHours: body.overtimeHours !== undefined ? Number(body.overtimeHours) : existingToday.overtimeHours,
            remarks: body.remarks || `Punched out at ${nowTime}`,
          },
        });
        return NextResponse.json({ attendance: rec }, { status: 201 });
      }

      const rec = await prisma.attendanceRecord.upsert({
        where: { employeeId_attendanceDate: { employeeId: emp.id, attendanceDate: dt } },
        update: {
          status: requestedStatus,
          checkInTime: existingToday?.checkInTime || nowTime,
          approvalStatus: "APPROVED",
          isBackdated: false,
          markedById: auth.user.id,
          remarks: body.remarks || `Punched in at ${existingToday?.checkInTime || nowTime}`,
        },
        create: {
          employeeId: emp.id,
          branchId: emp.branchId,
          attendanceDate: dt,
          status: requestedStatus,
          checkInTime: nowTime,
          overtimeHours: Number(body.overtimeHours || 0),
          approvalStatus: "APPROVED",
          isBackdated: false,
          markedById: auth.user.id,
          remarks: body.remarks || `Punched in at ${nowTime}`,
        },
      });
      return NextResponse.json({ attendance: rec }, { status: 201 });
    }

    if (action === "REQUEST_PAST_ATTENDANCE") {
      const emp = await prisma.employee.findUnique({ where: { userId: auth.user.id } });
      if (!emp) {
        return NextResponse.json({ error: "No linked employee profile found for your login." }, { status: 400 });
      }
      const schema = z.object({
        attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        status: z.enum(["PRESENT", "HALF_DAY"]).default("PRESENT"),
        checkInTime: z.string().optional().default("07:00"),
        checkOutTime: z.string().optional().default("16:00"),
        remarks: z.string().min(2, "Reason is required for past presenty request"),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const todayStr = toLocalYmd();
      if (parsed.data.attendanceDate >= todayStr) {
        return NextResponse.json(
          { error: "Past presenty request is only for previous dates. Use Punch In for today." },
          { status: 400 }
        );
      }

      const dt = new Date(`${parsed.data.attendanceDate}T00:00:00.000Z`);
      const existing = await prisma.attendanceRecord.findUnique({
        where: { employeeId_attendanceDate: { employeeId: emp.id, attendanceDate: dt } },
      });
      if (existing && existing.approvalStatus === "APPROVED" && (existing.status === "PRESENT" || existing.status === "HALF_DAY")) {
        return NextResponse.json(
          { error: `Presenty for ${parsed.data.attendanceDate} is already approved (${existing.status}).` },
          { status: 400 }
        );
      }

      const rec = await prisma.attendanceRecord.upsert({
        where: { employeeId_attendanceDate: { employeeId: emp.id, attendanceDate: dt } },
        update: {
          status: parsed.data.status,
          checkInTime: parsed.data.checkInTime || "07:00",
          checkOutTime: parsed.data.checkOutTime || "16:00",
          approvalStatus: "PENDING",
          isBackdated: true,
          markedById: auth.user.id,
          approvedById: null,
          approvedAt: null,
          remarks: parsed.data.remarks,
        },
        create: {
          employeeId: emp.id,
          branchId: emp.branchId,
          attendanceDate: dt,
          status: parsed.data.status,
          checkInTime: parsed.data.checkInTime || "07:00",
          checkOutTime: parsed.data.checkOutTime || "16:00",
          approvalStatus: "PENDING",
          isBackdated: true,
          markedById: auth.user.id,
          remarks: parsed.data.remarks,
        },
      });
      return NextResponse.json({ attendance: rec }, { status: 201 });
    }

    if (action === "CREATE_EMPLOYEE") {
      if (auth.user.roleCode === "EMPLOYEE") {
        return NextResponse.json({ error: "Permission denied" }, { status: 403 });
      }
      const schema = z.object({
        branchId: z.string(),
        fullName: z.string().min(2),
        phone: z.string().min(6),
        email: z.string().email().optional().or(z.literal("")),
        department: z.string().min(2),
        designation: z.string().min(2),
        salaryType: z.enum(["MONTHLY", "DAILY"]).default("MONTHLY"),
        baseSalary: z.coerce.number().positive(),
        overtimeHourlyRate: z.coerce.number().min(0).default(100),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const scope = resolveBranchScope(auth.user, parsed.data.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const empCount = await prisma.employee.count();
      const employeeCode = `GI-EMP-${String(empCount + 1).padStart(3, "0")}`;
      const cleanPhone = parsed.data.phone.trim();
      const loginEmail =
        parsed.data.email?.trim().toLowerCase() ||
        `${employeeCode.toLowerCase()}@staff.gurujiidli.in`;

      const employee = await prisma.$transaction(async (tx) => {
        let empRole = await tx.role.findUnique({ where: { code: "EMPLOYEE" } });
        if (!empRole) {
          empRole = await tx.role.create({
            data: {
              code: "EMPLOYEE",
              name: "Employee Self-Service",
              description: "Staff login strictly for daily Punch In/Out & Past Presenty.",
              scope: "OWN_BRANCH",
              permissions: {
                create: [{ module: "HR", canView: true, canCreate: true }],
              },
            },
          });
        }

        const existingUser = await tx.user.findUnique({ where: { email: loginEmail } });
        let linkedUserId: string | null = existingUser?.id ?? null;
        if (!existingUser) {
          const passwordHash = await bcrypt.hash(cleanPhone, 10);
          const createdUser = await tx.user.create({
            data: {
              email: loginEmail,
              name: parsed.data.fullName,
              phone: cleanPhone,
              passwordHash,
              roleId: empRole.id,
              branchId: parsed.data.branchId,
            },
          });
          linkedUserId = createdUser.id;
        }

        const created = await tx.employee.create({
          data: {
            employeeCode,
            userId: linkedUserId,
            branchId: parsed.data.branchId,
            fullName: parsed.data.fullName,
            phone: cleanPhone,
            email: parsed.data.email || null,
            department: parsed.data.department,
            designation: parsed.data.designation,
            salaryType: parsed.data.salaryType,
            baseSalary: parsed.data.baseSalary,
            overtimeHourlyRate: parsed.data.overtimeHourlyRate,
          },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          branchId: parsed.data.branchId,
          module: "HR",
          action: "CREATE",
          entityType: "Employee",
          entityId: created.id,
          summary: `Registered employee ${created.fullName} (${created.employeeCode}) with self-service login (ID: ${created.employeeCode}, Initial Pass: ${cleanPhone})`,
        });

        return created;
      });
      return NextResponse.json({ employee }, { status: 201 });
    }

    if (action === "MARK_ATTENDANCE") {
      if (auth.user.roleCode === "EMPLOYEE") {
        return NextResponse.json({ error: "Permission denied" }, { status: 403 });
      }
      const schema = z.object({
        employeeId: z.string(),
        attendanceDate: z.string(),
        status: z.enum(["PRESENT", "ABSENT", "HALF_DAY", "PAID_LEAVE", "UNPAID_LEAVE", "WEEK_OFF"]),
        checkInTime: z.string().optional(),
        checkOutTime: z.string().optional(),
        overtimeHours: z.coerce.number().min(0).default(0),
        performanceRating: z.coerce.number().int().min(1).max(5).optional(),
        remarks: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const emp = await prisma.employee.findUniqueOrThrow({ where: { id: parsed.data.employeeId } });
      const scope = resolveBranchScope(auth.user, emp.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const dt = new Date(`${parsed.data.attendanceDate}T00:00:00.000Z`);
      const rec = await prisma.attendanceRecord.upsert({
        where: { employeeId_attendanceDate: { employeeId: emp.id, attendanceDate: dt } },
        update: {
          status: parsed.data.status,
          checkInTime: parsed.data.checkInTime || "07:00",
          checkOutTime: parsed.data.checkOutTime || null,
          overtimeHours: parsed.data.overtimeHours,
          performanceRating: parsed.data.performanceRating ?? null,
          approvalStatus: "APPROVED",
          markedById: auth.user.id,
          approvedById: auth.user.id,
          approvedAt: new Date(),
          remarks: parsed.data.remarks || `Marked ${parsed.data.status} directly by ${auth.user.name}`,
        },
        create: {
          employeeId: emp.id,
          branchId: emp.branchId,
          attendanceDate: dt,
          status: parsed.data.status,
          checkInTime: parsed.data.checkInTime || "07:00",
          checkOutTime: parsed.data.checkOutTime || null,
          overtimeHours: parsed.data.overtimeHours,
          performanceRating: parsed.data.performanceRating ?? null,
          approvalStatus: "APPROVED",
          markedById: auth.user.id,
          approvedById: auth.user.id,
          approvedAt: new Date(),
          remarks: parsed.data.remarks || `Marked ${parsed.data.status} directly by ${auth.user.name}`,
        },
      });
      return NextResponse.json({ attendance: rec }, { status: 201 });
    }

    if (action === "SCHEDULE_SHIFT") {
      if (auth.user.roleCode === "EMPLOYEE") {
        return NextResponse.json({ error: "Permission denied" }, { status: 403 });
      }
      const schema = z.object({
        employeeId: z.string(),
        shiftDate: z.string(),
        shiftName: z.string().min(2),
        startTime: z.string().min(2),
        endTime: z.string().min(2),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const emp = await prisma.employee.findUniqueOrThrow({ where: { id: parsed.data.employeeId } });
      const shift = await prisma.shiftSchedule.create({
        data: {
          employeeId: emp.id,
          branchId: emp.branchId,
          shiftDate: new Date(`${parsed.data.shiftDate}T00:00:00.000Z`),
          shiftName: parsed.data.shiftName,
          startTime: parsed.data.startTime,
          endTime: parsed.data.endTime,
          notes: parsed.data.notes,
        },
      });
      return NextResponse.json({ shift }, { status: 201 });
    }

    if (action === "REQUEST_LEAVE") {
      const schema = z.object({
        employeeId: z.string().optional(),
        leaveType: z.enum(["PAID", "UNPAID"]),
        startDate: z.string(),
        endDate: z.string(),
        totalDays: z.coerce.number().positive(),
        reason: z.string().min(3),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      let targetEmpId = parsed.data.employeeId;
      if (auth.user.roleCode === "EMPLOYEE" || !targetEmpId) {
        const selfEmp = await prisma.employee.findUnique({ where: { userId: auth.user.id } });
        if (selfEmp) targetEmpId = selfEmp.id;
      }
      if (!targetEmpId) return NextResponse.json({ error: "Employee is required" }, { status: 400 });

      const emp = await prisma.employee.findUniqueOrThrow({ where: { id: targetEmpId } });
      const leave = await prisma.leaveRequest.create({
        data: {
          employeeId: emp.id,
          branchId: emp.branchId,
          leaveType: parsed.data.leaveType,
          startDate: new Date(`${parsed.data.startDate}T00:00:00.000Z`),
          endDate: new Date(`${parsed.data.endDate}T00:00:00.000Z`),
          totalDays: parsed.data.totalDays,
          reason: parsed.data.reason,
        },
      });
      return NextResponse.json({ leave }, { status: 201 });
    }

    if (action === "GENERATE_ALL_PAYROLL") {
      if (auth.user.roleCode === "EMPLOYEE") {
        return NextResponse.json({ error: "Permission denied" }, { status: 403 });
      }
      const month = Number(body.month || new Date().getMonth() + 1);
      const year = Number(body.year || new Date().getFullYear());
      const workingDays = Number(body.workingDays || 26);

      const scope = resolveBranchScope(auth.user, body.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const employees = await prisma.employee.findMany({
        where: {
          status: "ACTIVE",
          ...(scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {}),
        },
      });

      const monthStart = new Date(Date.UTC(year, month - 1, 1));
      const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59));
      const generated = [];

      for (const emp of employees) {
        const [attendanceRows, approvedPaidLeaves] = await Promise.all([
          prisma.attendanceRecord.findMany({
            where: {
              employeeId: emp.id,
              attendanceDate: { gte: monthStart, lte: monthEnd },
              approvalStatus: "APPROVED",
            },
          }),
          prisma.leaveRequest.findMany({
            where: {
              employeeId: emp.id,
              status: "APPROVED",
              leaveType: { in: ["PAID", "CASUAL", "SICK"] },
              startDate: { lte: monthEnd },
              endDate: { gte: monthStart },
            },
          }),
        ]);

        let presentDays = 0;
        let overtimeHours = 0;
        for (const a of attendanceRows) {
          if (a.status === "PRESENT" || a.status === "WEEK_OFF" || a.status === "PAID_LEAVE") presentDays += 1;
          else if (a.status === "HALF_DAY") presentDays += 0.5;
          overtimeHours += Number(a.overtimeHours);
        }

        const approvedPaidLeaveDays = approvedPaidLeaves.reduce((s, l) => s + Number(l.totalDays), 0);
        const payableDays = Math.min(workingDays, presentDays + approvedPaidLeaveDays);
        const dailyRate = emp.salaryType === "DAILY" ? Number(emp.baseSalary) : Number(emp.baseSalary) / workingDays;
        const baseEarned = Number((payableDays * dailyRate).toFixed(2));
        const overtimePay = Number((overtimeHours * Number(emp.overtimeHourlyRate)).toFixed(2));
        const netSalary = Number((baseEarned + overtimePay).toFixed(2));

        const rec = await prisma.payrollRecord.upsert({
          where: { employeeId_month_year: { employeeId: emp.id, month, year } },
          update: {
            workingDays,
            presentDays,
            approvedPaidLeaveDays,
            overtimeHours,
            baseEarned,
            overtimePay,
            netSalary,
          },
          create: {
            payrollNumber: generateDocNumber(`PAY-${year}${String(month).padStart(2, "0")}`),
            employeeId: emp.id,
            branchId: emp.branchId,
            month,
            year,
            workingDays,
            presentDays,
            approvedPaidLeaveDays,
            overtimeHours,
            baseEarned,
            overtimePay,
            allowances: 0,
            deductions: 0,
            netSalary,
            generatedById: auth.user.id,
          },
        });
        generated.push(rec);
      }

      return NextResponse.json({ payrolls: generated, count: generated.length }, { status: 201 });
    }

    if (action === "GENERATE_PAYROLL") {
      if (auth.user.roleCode === "EMPLOYEE") {
        return NextResponse.json({ error: "Permission denied" }, { status: 403 });
      }
      const schema = z.object({
        employeeId: z.string(),
        month: z.coerce.number().int().min(1).max(12),
        year: z.coerce.number().int().min(2020).max(2100),
        workingDays: z.coerce.number().int().min(1).max(31).default(26),
        allowances: z.coerce.number().min(0).default(0),
        deductions: z.coerce.number().min(0).default(0),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const emp = await prisma.employee.findUniqueOrThrow({ where: { id: parsed.data.employeeId } });
      const scope = resolveBranchScope(auth.user, emp.branchId);
      if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

      const monthStart = new Date(Date.UTC(parsed.data.year, parsed.data.month - 1, 1));
      const monthEnd = new Date(Date.UTC(parsed.data.year, parsed.data.month, 0, 23, 59, 59));

      const [attendanceRows, approvedLeaves] = await Promise.all([
        prisma.attendanceRecord.findMany({
          where: {
            employeeId: emp.id,
            attendanceDate: { gte: monthStart, lte: monthEnd },
            approvalStatus: "APPROVED",
          },
        }),
        prisma.leaveRequest.findMany({
          where: {
            employeeId: emp.id,
            status: "APPROVED",
            leaveType: { in: ["CASUAL", "SICK", "PAID"] },
            startDate: { lte: monthEnd },
            endDate: { gte: monthStart },
          },
        }),
      ]);

      let presentDays = 0;
      let overtimeHours = 0;
      for (const a of attendanceRows) {
        if (a.status === "PRESENT" || a.status === "WEEK_OFF" || a.status === "PAID_LEAVE") presentDays += 1;
        else if (a.status === "HALF_DAY") presentDays += 0.5;
        overtimeHours += Number(a.overtimeHours);
      }

      const approvedPaidLeaveDays = approvedLeaves.reduce(
        (sum, l) => sum + Number(l.totalDays),
        0
      );
      const payableDays = Math.min(
        parsed.data.workingDays,
        presentDays + approvedPaidLeaveDays
      );

      const dailyRate =
        emp.salaryType === "DAILY"
          ? Number(emp.baseSalary)
          : Number(emp.baseSalary) / parsed.data.workingDays;
      const baseEarned = Number((payableDays * dailyRate).toFixed(2));
      const overtimePay = Number((overtimeHours * Number(emp.overtimeHourlyRate)).toFixed(2));
      const netSalary = Math.max(
        0,
        Number((baseEarned + overtimePay + parsed.data.allowances - parsed.data.deductions).toFixed(2))
      );

      const payroll = await prisma.payrollRecord.upsert({
        where: {
          employeeId_month_year: {
            employeeId: emp.id,
            month: parsed.data.month,
            year: parsed.data.year,
          },
        },
        update: {
          workingDays: parsed.data.workingDays,
          presentDays,
          approvedPaidLeaveDays,
          overtimeHours,
          baseEarned,
          overtimePay,
          allowances: parsed.data.allowances,
          deductions: parsed.data.deductions,
          netSalary,
        },
        create: {
          payrollNumber: generateDocNumber(`PAY-${parsed.data.year}${String(parsed.data.month).padStart(2, "0")}`),
          employeeId: emp.id,
          branchId: emp.branchId,
          month: parsed.data.month,
          year: parsed.data.year,
          workingDays: parsed.data.workingDays,
          presentDays,
          approvedPaidLeaveDays,
          overtimeHours,
          baseEarned,
          overtimePay,
          allowances: parsed.data.allowances,
          deductions: parsed.data.deductions,
          netSalary,
          generatedById: auth.user.id,
        },
      });

      return NextResponse.json({ payroll }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported HR action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "HR operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
