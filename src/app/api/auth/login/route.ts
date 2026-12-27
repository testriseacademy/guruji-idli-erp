import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { signSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";

const loginSchema = z.object({
  email: z.string().min(2), // Accepts Email OR Employee ID (e.g. GI-EMP-004)
  password: z.string().min(4),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid Email or Employee ID and password are required." },
        { status: 400 }
      );
    }

    const identifier = parsed.data.email.trim();
    let user = await prisma.user.findUnique({
      where: { email: identifier.toLowerCase() },
      include: {
        role: { include: { permissions: true } },
        branch: true,
      },
    });

    // If not found by email, check Employee ID (employeeCode, case-insensitive)
    if (!user) {
      const emp = await prisma.employee.findFirst({
        where: { employeeCode: { equals: identifier, mode: "insensitive" } },
        select: { userId: true },
      });
      if (emp?.userId) {
        user = await prisma.user.findUnique({
          where: { id: emp.userId },
          include: {
            role: { include: { permissions: true } },
            branch: true,
          },
        });
      }
    }

    if (!user || !user.isActive) {
      return NextResponse.json({ error: "Invalid Email / Employee ID or password." }, { status: 401 });
    }

    const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!valid) {
      return NextResponse.json({ error: "Invalid Email / Employee ID or password." }, { status: 401 });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        userId: user.id,
        userEmail: user.email,
        roleName: user.role.name,
        branchId: user.branchId,
        module: "AUTH",
        action: "LOGIN",
        entityType: "User",
        entityId: user.id,
        summary: `User ${user.name} (${user.role.name}) signed in.`,
      },
    });

    const token = await signSessionToken(user.id);
    const res = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        roleCode: user.role.code,
        roleName: user.role.name,
        scope: user.role.scope,
        branchId: user.branchId,
        branchName: user.branch?.name ?? null,
        branchType: user.branch?.type ?? null,
        permissions: user.role.permissions,
      },
    });

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
    return res;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
