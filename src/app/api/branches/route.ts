import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { resolveBranchScope } from "@/lib/rbac";

const branchCreateSchema = z.object({
  code: z.string().optional().default(""),
  name: z.string().min(2),
  type: z.enum(["CENTRAL_KITCHEN", "OUTLET"]).default("OUTLET"),
  address: z.string().optional().default(""),
  city: z.string().min(2).default("Pune"),
  state: z.string().min(2).default("Maharashtra"),
  stateCode: z.string().min(2).max(4).default("27"),
  gstin: z.string().optional().nullable(),
  phone: z.string().optional().default("—"),
  email: z.string().email().optional().nullable().or(z.literal("")),
  managerName: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("BRANCHES", "canView");
  if ("error" in auth) return auth.error;

  const scope = resolveBranchScope(auth.user);
  const where = scope.effectiveBranchId ? { id: scope.effectiveBranchId } : {};

  const branches = await prisma.branch.findMany({
    where,
    orderBy: [{ type: "asc" }, { code: "asc" }],
  });

  const now = new Date();
  const period = (req.nextUrl.searchParams.get("period") ?? "monthly").toLowerCase();
  const dateParam = req.nextUrl.searchParams.get("date");

  let periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
  let periodEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (period === "date" && dateParam) {
    periodStart = new Date(`${dateParam}T00:00:00`);
    periodEnd = new Date(`${dateParam}T23:59:59.999`);
  } else if (period === "daily") {
    periodStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (period === "weekly") {
    periodStart = new Date(now.getTime() - 6 * 86400000);
    periodStart.setHours(0, 0, 0, 0);
  }
  const search = req.nextUrl.searchParams.get("search")?.toLowerCase() ?? "";

  const enriched = await Promise.all(
    branches
      .filter(
        (b) =>
          !search ||
          b.name.toLowerCase().includes(search) ||
          b.code.toLowerCase().includes(search) ||
          b.city.toLowerCase().includes(search)
      )
      .map(async (b) => {
        const [salesAgg, expAgg, invBatches, empCount] = await Promise.all([
          prisma.salesOrder.aggregate({
            where: { branchId: b.id, status: "COMPLETED", orderDate: { gte: periodStart, lte: periodEnd } },
            _sum: { totalAmount: true },
            _count: true,
          }),
          prisma.expense.aggregate({
            where: { branchId: b.id, status: { not: "REVERSED" }, expenseDate: { gte: periodStart, lte: periodEnd } },
            _sum: { amount: true },
          }),
          prisma.inventoryBatch.findMany({
            where: { branchId: b.id, status: "ACTIVE", quantityOnHand: { gt: 0 } },
            select: { quantityOnHand: true, unitCost: true },
          }),
          prisma.employee.count({ where: { branchId: b.id, status: "ACTIVE" } }),
        ]);

        const stockValue = invBatches.reduce(
          (acc, item) => acc + Number(item.quantityOnHand) * Number(item.unitCost),
          0
        );
        const monthlySales = Number(salesAgg._sum.totalAmount ?? 0);
        const monthlyExpenses = Number(expAgg._sum.amount ?? 0);

        return {
          ...b,
          monthlySales,
          monthlyOrders: salesAgg._count,
          monthlyExpenses,
          estimatedProfit: Number((monthlySales - monthlyExpenses).toFixed(2)),
          stockValue: Number(stockValue.toFixed(2)),
          activeEmployees: empCount,
        };
      })
  );

  return NextResponse.json({ branches: enriched });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("BRANCHES", "canCreate");
  if ("error" in auth) return auth.error;
  if (auth.user.scope !== "ALL") {
    return NextResponse.json(
      { error: "Only centralized Admin/Owner roles can create new branches." },
      { status: 403 }
    );
  }

  const body = await req.json();
  const parsed = branchCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const autoCode =
    parsed.data.code.trim() ||
    `BR-${parsed.data.name
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 4)
      .toUpperCase()}-${Math.floor(10 + Math.random() * 90)}`;

  const branch = await prisma.$transaction(async (tx) => {
    const created = await tx.branch.create({
      data: {
        ...parsed.data,
        code: autoCode.toUpperCase(),
        address: parsed.data.address.trim() || parsed.data.city,
        phone: parsed.data.phone.trim() || "—",
        email: parsed.data.email || null,
      },
    });
    await writeAuditLog(tx, {
      user: auth.user,
      branchId: created.id,
      module: "BRANCHES",
      action: "CREATE",
      entityType: "Branch",
      entityId: created.id,
      summary: `Created ${created.type} branch ${created.name} (${created.code})`,
    });
    return created;
  });

  return NextResponse.json({ branch }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiAuth("BRANCHES", "canEdit");
  if ("error" in auth) return auth.error;
  if (auth.user.scope !== "ALL") {
    return NextResponse.json({ error: "Centralized admin access required." }, { status: 403 });
  }

  const body = await req.json();
  const id = String(body.id ?? "");
  if (!id) return NextResponse.json({ error: "Branch id required" }, { status: 400 });

  const updated = await prisma.branch.update({
    where: { id },
    data: {
      name: body.name ?? undefined,
      address: body.address ?? undefined,
      phone: body.phone ?? undefined,
      gstin: body.gstin ?? undefined,
      managerName: body.managerName ?? undefined,
      isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
    },
  });

  await writeAuditLog(prisma, {
    user: auth.user,
    branchId: updated.id,
    module: "BRANCHES",
    action: "UPDATE",
    entityType: "Branch",
    entityId: updated.id,
    summary: `Updated branch ${updated.name}`,
  });

  return NextResponse.json({ branch: updated });
}
