import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";

async function main() {
  const ck = await prisma.branch.findUniqueOrThrow({ where: { code: "CK-01" } });
  const superAdminRole = await prisma.role.findUniqueOrThrow({ where: { code: "SUPER_ADMIN" } });
  const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: "ADMIN" } });
  const empRole = await prisma.role.findUniqueOrThrow({ where: { code: "EMPLOYEE" } });

  await prisma.user.updateMany({
    where: { email: "owner@gurujiidli.in" },
    data: { name: "Mandar" },
  });
  await prisma.user.updateMany({
    where: { email: "admin@gurujiidli.in" },
    data: { name: "Sambhaji" },
  });

  const mandarHash = await bcrypt.hash("Mandar@123", 10);
  await prisma.user.upsert({
    where: { email: "mandar@gurujiidli.com" },
    update: { name: "Mandar", passwordHash: mandarHash, roleId: superAdminRole.id, branchId: null, isActive: true },
    create: {
      email: "mandar@gurujiidli.com",
      name: "Mandar",
      phone: "9822000001",
      passwordHash: mandarHash,
      roleId: superAdminRole.id,
      branchId: null,
      isActive: true,
    },
  });

  const sambhajiHash = await bcrypt.hash("Sambhaji@123", 10);
  await prisma.user.upsert({
    where: { email: "sambhaji@gurujiidli.com" },
    update: { name: "Sambhaji", passwordHash: sambhajiHash, roleId: adminRole.id, branchId: null, isActive: true },
    create: {
      email: "sambhaji@gurujiidli.com",
      name: "Sambhaji",
      phone: "9822000002",
      passwordHash: sambhajiHash,
      roleId: adminRole.id,
      branchId: null,
      isActive: true,
    },
  });

  const dhirajHash = await bcrypt.hash("Dhiraj@123", 10);
  const dhirajUser = await prisma.user.upsert({
    where: { email: "dhiraj@gurujiidli.com" },
    update: { name: "Dhiraj", passwordHash: dhirajHash, roleId: empRole.id, branchId: ck.id, isActive: true },
    create: {
      email: "dhiraj@gurujiidli.com",
      name: "Dhiraj",
      phone: "9822000015",
      passwordHash: dhirajHash,
      roleId: empRole.id,
      branchId: ck.id,
      isActive: true,
    },
  });

  const existingEmp = await prisma.employee.findUnique({ where: { userId: dhirajUser.id } });
  if (!existingEmp) {
    const codeExists = await prisma.employee.findUnique({ where: { employeeCode: "GI-EMP-005" } });
    const empCode = codeExists ? `GI-EMP-${String((await prisma.employee.count()) + 1).padStart(3, "0")}` : "GI-EMP-005";
    await prisma.employee.create({
      data: {
        employeeCode: empCode,
        userId: dhirajUser.id,
        branchId: ck.id,
        fullName: "Dhiraj",
        phone: "9822000015",
        email: "dhiraj@gurujiidli.com",
        department: "CENTRAL_KITCHEN",
        designation: "Kitchen Staff",
        salaryType: "MONTHLY",
        baseSalary: 18000,
        overtimeHourlyRate: 110,
      },
    });
  }

  console.log("Successfully synced logins: mandar@gurujiidli.com, sambhaji@gurujiidli.com, dhiraj@gurujiidli.com");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
