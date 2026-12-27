import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { resolveBranchScope } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { generateDocNumber } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth("CRM", "canView");
  if ("error" in auth) return auth.error;

  const branchParam = req.nextUrl.searchParams.get("branchId");
  const search = (req.nextUrl.searchParams.get("search") ?? "").toLowerCase().trim();
  const scope = resolveBranchScope(auth.user, branchParam);
  if (scope.error) return NextResponse.json({ error: scope.error }, { status: 403 });

  const branchWhere = scope.effectiveBranchId ? { branchId: scope.effectiveBranchId } : {};

  const [customers, feedbacks, complaints, offers, campaigns, branches] = await Promise.all([
    prisma.customer.findMany({
      include: {
        homeBranch: { select: { name: true } },
        salesOrders: {
          orderBy: { orderDate: "desc" },
          take: 5,
          select: { invoiceNumber: true, totalAmount: true, orderDate: true },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.customerFeedback.findMany({
      where: branchWhere,
      include: {
        customer: { select: { name: true, phone: true } },
        branch: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    prisma.complaint.findMany({
      where: branchWhere,
      include: {
        customer: { select: { name: true, phone: true } },
        branch: { select: { name: true } },
        assignedTo: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    prisma.specialOffer.findMany({
      include: { branch: { select: { name: true } } },
      orderBy: { validTo: "desc" },
    }),
    prisma.promotionalCampaignLog.findMany({
      include: {
        offer: { select: { code: true, title: true } },
        sentBy: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.branch.findMany({
      where: { isActive: true, type: "OUTLET" },
      orderBy: { code: "asc" },
    }),
  ]);

  const filteredCustomers = search
    ? customers.filter(
        (c) =>
          c.name.toLowerCase().includes(search) ||
          c.phone.includes(search) ||
          c.customerCode.toLowerCase().includes(search)
      )
    : customers;

  return NextResponse.json({
    customers: filteredCustomers,
    feedbacks,
    complaints,
    offers,
    campaigns,
    branches,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth("CRM", "canCreate");
  if ("error" in auth) return auth.error;

  const body = await req.json();
  const action = String(body.action ?? "");

  try {
    if (action === "CREATE_CUSTOMER") {
      const schema = z.object({
        name: z.string().min(2),
        phone: z.string().min(8),
        email: z.string().email().optional().or(z.literal("")),
        homeBranchId: z.string().optional().nullable(),
        preferences: z.string().optional(),
        marketingConsent: z.boolean().default(false),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const count = await prisma.customer.count();
      const customer = await prisma.customer.create({
        data: {
          customerCode: `CUST-${String(count + 1).padStart(4, "0")}`,
          name: parsed.data.name,
          phone: parsed.data.phone.trim(),
          email: parsed.data.email || null,
          homeBranchId: parsed.data.homeBranchId || auth.user.branchId || null,
          preferences: parsed.data.preferences || null,
          marketingConsent: parsed.data.marketingConsent,
          consentUpdatedAt: parsed.data.marketingConsent ? new Date() : null,
        },
      });
      return NextResponse.json({ customer }, { status: 201 });
    }

    if (action === "TOGGLE_CONSENT") {
      const customerId = String(body.customerId ?? "");
      const consent = Boolean(body.marketingConsent);
      const updated = await prisma.customer.update({
        where: { id: customerId },
        data: { marketingConsent: consent, consentUpdatedAt: new Date() },
      });
      await writeAuditLog(prisma, {
        user: auth.user,
        module: "CRM",
        action: "UPDATE",
        entityType: "Customer",
        entityId: updated.id,
        summary: `Updated marketingConsent=${consent} for ${updated.name}`,
      });
      return NextResponse.json({ customer: updated });
    }

    if (action === "ADD_FEEDBACK") {
      const schema = z.object({
        customerId: z.string().optional().nullable(),
        branchId: z.string(),
        rating: z.coerce.number().int().min(1).max(5),
        foodQualityRating: z.coerce.number().int().min(1).max(5).optional(),
        serviceRating: z.coerce.number().int().min(1).max(5).optional(),
        comments: z.string().min(2),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const feedback = await prisma.customerFeedback.create({
        data: {
          customerId: parsed.data.customerId || null,
          branchId: parsed.data.branchId,
          rating: parsed.data.rating,
          foodQualityRating: parsed.data.foodQualityRating ?? parsed.data.rating,
          serviceRating: parsed.data.serviceRating ?? parsed.data.rating,
          comments: parsed.data.comments,
        },
      });
      return NextResponse.json({ feedback }, { status: 201 });
    }

    if (action === "CREATE_COMPLAINT") {
      const schema = z.object({
        customerId: z.string().optional().nullable(),
        branchId: z.string(),
        category: z.string().min(2),
        severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
        description: z.string().min(4),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const complaint = await prisma.complaint.create({
        data: {
          complaintNumber: generateDocNumber("GI-CMP"),
          customerId: parsed.data.customerId || null,
          branchId: parsed.data.branchId,
          category: parsed.data.category,
          severity: parsed.data.severity,
          description: parsed.data.description,
          assignedToId: auth.user.id,
        },
      });
      return NextResponse.json({ complaint }, { status: 201 });
    }

    if (action === "RESOLVE_COMPLAINT") {
      const complaintId = String(body.complaintId ?? "");
      const status = String(body.status ?? "RESOLVED");
      const updated = await prisma.complaint.update({
        where: { id: complaintId },
        data: {
          status,
          resolutionNotes: String(body.resolutionNotes ?? ""),
          resolvedAt: status === "RESOLVED" || status === "CLOSED" ? new Date() : null,
        },
      });
      return NextResponse.json({ complaint: updated });
    }

    if (action === "CREATE_OFFER") {
      const schema = z.object({
        code: z.string().min(3),
        title: z.string().min(3),
        description: z.string().min(3),
        discountType: z.enum(["PERCENT", "FLAT", "LOYALTY_BONUS"]).default("PERCENT"),
        discountValue: z.coerce.number().positive(),
        minOrderAmount: z.coerce.number().min(0).default(0),
        validFrom: z.string(),
        validTo: z.string(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      const offer = await prisma.specialOffer.create({
        data: {
          code: parsed.data.code.toUpperCase().trim(),
          title: parsed.data.title,
          description: parsed.data.description,
          discountType: parsed.data.discountType,
          discountValue: parsed.data.discountValue,
          minOrderAmount: parsed.data.minOrderAmount,
          validFrom: new Date(parsed.data.validFrom),
          validTo: new Date(parsed.data.validTo),
        },
      });
      return NextResponse.json({ offer }, { status: 201 });
    }

    if (action === "SEND_CAMPAIGN") {
      const schema = z.object({
        offerId: z.string().optional().nullable(),
        channel: z.enum(["WHATSAPP", "SMS"]),
        title: z.string().min(3),
        messageBody: z.string().min(5),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

      // STRICT CONSENT ENFORCEMENT: Never send promotional messages without marketingConsent = true
      const allCustomers = await prisma.customer.findMany();
      const consented = allCustomers.filter((c) => c.marketingConsent === true);
      const nonConsented = allCustomers.filter((c) => c.marketingConsent === false);

      const campaign = await prisma.$transaction(async (tx) => {
        const created = await tx.promotionalCampaignLog.create({
          data: {
            offerId: parsed.data.offerId || null,
            channel: parsed.data.channel,
            title: parsed.data.title,
            messageBody: parsed.data.messageBody,
            targetCount: allCustomers.length,
            consentedSentCount: consented.length,
            skippedNoConsentCount: nonConsented.length,
            status: "QUEUED",
            sentById: auth.user.id,
            recipients: {
              create: [
                ...consented.map((c) => ({
                  customerId: c.id,
                  phone: c.phone,
                  deliveryStatus: "QUEUED",
                  reason: "Consent verified; queued for WhatsApp/SMS gateway",
                })),
                ...nonConsented.map((c) => ({
                  customerId: c.id,
                  phone: c.phone,
                  deliveryStatus: "SKIPPED_NO_CONSENT",
                  reason: "Blocked: customer marketingConsent is false",
                })),
              ],
            },
          },
          include: { recipients: true },
        });

        await writeAuditLog(tx, {
          user: auth.user,
          module: "CRM",
          action: "CREATE",
          entityType: "PromotionalCampaignLog",
          entityId: created.id,
          summary: `Queued ${parsed.data.channel} campaign "${parsed.data.title}": ${consented.length} consented, ${nonConsented.length} blocked (no consent)`,
        });
        return created;
      });

      return NextResponse.json({ campaign }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported CRM action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "CRM operation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
