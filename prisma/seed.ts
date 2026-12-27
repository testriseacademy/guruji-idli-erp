import "dotenv/config";
import { PrismaClient, ErpModule, RoleScope, BranchType, OrderChannel, PaymentMode } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

type PermDef = Partial<
  Record<
    ErpModule,
    { v?: boolean; c?: boolean; e?: boolean; d?: boolean; a?: boolean; x?: boolean }
  >
>;

const FULL_ACCESS = { v: true, c: true, e: true, d: true, a: true, x: true };
const MANAGE_NO_DEL = { v: true, c: true, e: true, d: false, a: true, x: true };
const CREATE_VIEW = { v: true, c: true, e: true, d: false, a: false, x: false };
const VIEW_EXPORT = { v: true, c: false, e: false, d: false, a: false, x: true };
const VIEW_ONLY = { v: true, c: false, e: false, d: false, a: false, x: false };

const ROLE_DEFINITIONS: {
  code: string;
  name: string;
  description: string;
  scope: RoleScope;
  perms: PermDef;
}[] = [
  {
    code: "SUPER_ADMIN",
    name: "Super Admin / Owner",
    description: "Unrestricted control over all branches, Central Kitchen, finance, and RBAC.",
    scope: "ALL",
    perms: Object.fromEntries(Object.values(ErpModule).map((m) => [m, FULL_ACCESS])) as PermDef,
  },
  {
    code: "ADMIN",
    name: "Admin",
    description: "Operations administrator with centralized access across branches.",
    scope: "ALL",
    perms: Object.fromEntries(
      Object.values(ErpModule).map((m) => [
        m,
        m === "SETTINGS_RBAC" ? { v: true, c: true, e: true, d: false, a: false, x: true } : MANAGE_NO_DEL,
      ])
    ) as PermDef,
  },
  {
    code: "BRANCH_MANAGER",
    name: "Branch Manager",
    description: "Full operational access isolated strictly to assigned branch outlet.",
    scope: "OWN_BRANCH",
    perms: {
      DASHBOARD: VIEW_EXPORT,
      PURCHASE: { v: true, c: true },
      INVENTORY: CREATE_VIEW,
      BRANCH_KITCHEN: { v: true, c: true, e: true, a: true },
      POS_SALES: { v: true, c: true, e: true, x: true },
      RECONCILIATION: MANAGE_NO_DEL,
      FINANCE: { v: true, c: true, x: true },
      HR: { v: true, c: true, e: true, a: true },
      CRM: { v: true, c: true, e: true, x: true },
      QUALITY: CREATE_VIEW,
      BRANCHES: VIEW_ONLY,
      REPORTS: VIEW_EXPORT,
    },
  },
  {
    code: "PURCHASE_MANAGER",
    name: "Purchase Manager",
    description: "Manages suppliers, raw material procurement, PR/PO, GRN & purchase returns.",
    scope: "ALL",
    perms: {
      DASHBOARD: VIEW_ONLY,
      PURCHASE: MANAGE_NO_DEL,
      INVENTORY: VIEW_ONLY,
      FINANCE: VIEW_ONLY,
      QUALITY: { v: true, c: true },
      BRANCHES: VIEW_ONLY,
      REPORTS: VIEW_EXPORT,
    },
  },
  {
    code: "CENTRAL_KITCHEN_MANAGER",
    name: "Central Kitchen Manager",
    description: "Runs recipes, batch production, fermentation, packaging & branch dispatches.",
    scope: "CENTRAL_KITCHEN",
    perms: {
      DASHBOARD: VIEW_EXPORT,
      PURCHASE: { v: true, c: true },
      INVENTORY: MANAGE_NO_DEL,
      PRODUCTION: MANAGE_NO_DEL,
      BRANCH_KITCHEN: MANAGE_NO_DEL,
      HR: VIEW_ONLY,
      QUALITY: MANAGE_NO_DEL,
      BRANCHES: VIEW_ONLY,
      REPORTS: VIEW_EXPORT,
    },
  },
  {
    code: "PRODUCTION_STAFF",
    name: "Production Staff",
    description: "Executes production batches, prep time tracking, fermentation & hygiene logs.",
    scope: "CENTRAL_KITCHEN",
    perms: {
      DASHBOARD: VIEW_ONLY,
      INVENTORY: VIEW_ONLY,
      PRODUCTION: CREATE_VIEW,
      BRANCH_KITCHEN: VIEW_ONLY,
      QUALITY: { v: true, c: true },
      REPORTS: VIEW_ONLY,
    },
  },
  {
    code: "INVENTORY_MANAGER",
    name: "Inventory Manager",
    description: "Monitors batches, expiry, transfers, wastage & physical stock audits.",
    scope: "ALL",
    perms: {
      DASHBOARD: VIEW_EXPORT,
      PURCHASE: { v: true, c: true },
      INVENTORY: MANAGE_NO_DEL,
      PRODUCTION: VIEW_ONLY,
      BRANCH_KITCHEN: CREATE_VIEW,
      RECONCILIATION: VIEW_EXPORT,
      QUALITY: { v: true, c: true },
      BRANCHES: VIEW_ONLY,
      REPORTS: VIEW_EXPORT,
    },
  },
  {
    code: "ACCOUNTANT",
    name: "Accountant",
    description: "Manages GST accounting, expenses, supplier payables, payroll & P&L.",
    scope: "ALL",
    perms: {
      DASHBOARD: VIEW_EXPORT,
      PURCHASE: MANAGE_NO_DEL,
      INVENTORY: VIEW_EXPORT,
      PRODUCTION: VIEW_ONLY,
      POS_SALES: VIEW_EXPORT,
      RECONCILIATION: VIEW_EXPORT,
      FINANCE: MANAGE_NO_DEL,
      HR: { v: true, a: true, x: true },
      BRANCHES: VIEW_ONLY,
      REPORTS: VIEW_EXPORT,
      SETTINGS_RBAC: VIEW_ONLY,
    },
  },
  {
    code: "HR_MANAGER",
    name: "HR Manager",
    description: "Manages employee profiles, shifts, attendance, leave approvals & payroll.",
    scope: "ALL",
    perms: {
      DASHBOARD: VIEW_ONLY,
      FINANCE: VIEW_ONLY,
      HR: MANAGE_NO_DEL,
      BRANCHES: VIEW_ONLY,
      REPORTS: VIEW_EXPORT,
    },
  },
  {
    code: "BILLING_STAFF",
    name: "Billing Staff",
    description: "Handles counter & online POS billing, GST receipts & customer loyalty.",
    scope: "OWN_BRANCH",
    perms: {
      DASHBOARD: VIEW_ONLY,
      INVENTORY: VIEW_ONLY,
      POS_SALES: { v: true, c: true, x: true },
      RECONCILIATION: VIEW_ONLY,
      CRM: CREATE_VIEW,
      REPORTS: VIEW_ONLY,
    },
  },
  {
    code: "DELIVERY_STAFF",
    name: "Delivery / Dispatch Staff",
    description: "Manages Central Kitchen dispatch challans, transit & delivery confirmation.",
    scope: "ALL",
    perms: {
      DASHBOARD: VIEW_ONLY,
      INVENTORY: VIEW_ONLY,
      BRANCH_KITCHEN: CREATE_VIEW,
      QUALITY: VIEW_ONLY,
      REPORTS: VIEW_ONLY,
    },
  },
  {
    code: "EMPLOYEE",
    name: "Employee Self-Service",
    description: "Staff login using Employee ID & mobile number strictly for daily Punch In/Out & Past Presenty.",
    scope: "OWN_BRANCH",
    perms: {
      HR: { v: true, c: true },
    },
  },
];

async function main() {
  const existingUser = await prisma.user.findFirst();
  if (existingUser) {
    console.log("Database already seeded. Skipping duplicate seed.");
    return;
  }

  console.log("Seeding Guruji Idli ERP (1k weekday / 4k weekend profitable business data)...");
  const passwordHash = await bcrypt.hash("Guruji@2026", 10);

  // 1. Branches (Central Kitchen + 3 Pune Outlets)
  const ck = await prisma.branch.create({
    data: {
      code: "CK-01",
      name: "Guruji Idli Central Kitchen",
      type: BranchType.CENTRAL_KITCHEN,
      address: "Plot 14, Wakad Food Processing Park",
      city: "Pune",
      state: "Maharashtra",
      stateCode: "27",
      gstin: "27AABCG1234F1Z5",
      phone: "+91 98220 10001",
      email: "ck@gurujiidli.in",
      managerName: "Ramesh Kulkarni",
    },
  });

  const fcRoad = await prisma.branch.create({
    data: {
      code: "BR-PUN-01",
      name: "FC Road",
      type: BranchType.OUTLET,
      address: "Shop 3, Goodluck Chowk, FC Road",
      city: "Pune",
      state: "Maharashtra",
      stateCode: "27",
      gstin: "27AABCG1234F1Z5",
      phone: "+91 98220 10002",
      email: "fcroad@gurujiidli.in",
      managerName: "Snehal Deshmukh",
    },
  });

  const navsahyadri = await prisma.branch.create({
    data: {
      code: "BR-PUN-02",
      name: "Navsahyadri Kothrud",
      type: BranchType.OUTLET,
      address: "Navsahyadri Society Corner, Kothrud",
      city: "Pune",
      state: "Maharashtra",
      stateCode: "27",
      gstin: "27AABCG1234F1Z5",
      phone: "+91 98220 10003",
      email: "navsahyadri@gurujiidli.in",
      managerName: "Vikram Joshi",
    },
  });

  const bhelkenagar = await prisma.branch.create({
    data: {
      code: "BR-PUN-03",
      name: "Bhelkenagar Kothrud",
      type: BranchType.OUTLET,
      address: "Bhelke Nagar Main Road, Kothrud",
      city: "Pune",
      state: "Maharashtra",
      stateCode: "27",
      gstin: "27AABCG1234F1Z5",
      phone: "+91 98220 10004",
      email: "bhelkenagar@gurujiidli.in",
      managerName: "Prasad Patil",
    },
  });

  // 2. Roles & Permissions
  const roleMap = new Map<string, string>();
  for (const r of ROLE_DEFINITIONS) {
    const role = await prisma.role.create({
      data: { code: r.code, name: r.name, description: r.description, scope: r.scope },
    });
    roleMap.set(r.code, role.id);

    for (const mod of Object.values(ErpModule)) {
      const p = r.perms[mod] ?? {};
      await prisma.rolePermission.create({
        data: {
          roleId: role.id,
          module: mod,
          canView: Boolean(p.v),
          canCreate: Boolean(p.c),
          canEdit: Boolean(p.e),
          canDelete: Boolean(p.d),
          canApprove: Boolean(p.a),
          canExport: Boolean(p.x),
        },
      });
    }
  }

  // 3. Users (all 11 roles)
  const usersData = [
    { email: "mandar@gurujiidli.com", name: "Mandar", roleCode: "SUPER_ADMIN", branchId: null, phone: "9822000001" },
    { email: "sambhaji@gurujiidli.com", name: "Sambhaji", roleCode: "ADMIN", branchId: null, phone: "9822000002" },
    { email: "owner@gurujiidli.in", name: "Mandar", roleCode: "SUPER_ADMIN", branchId: null, phone: "9822000001" },
    { email: "admin@gurujiidli.in", name: "Sambhaji", roleCode: "ADMIN", branchId: null, phone: "9822000002" },
    { email: "fcroad.mgr@gurujiidli.in", name: "Snehal Deshmukh", roleCode: "BRANCH_MANAGER", branchId: fcRoad.id, phone: "9822000003" },
    { email: "kothrud.mgr@gurujiidli.in", name: "Vikram Joshi", roleCode: "BRANCH_MANAGER", branchId: navsahyadri.id, phone: "9822000004" },
    { email: "bhelkenagar.mgr@gurujiidli.in", name: "Prasad Patil", roleCode: "BRANCH_MANAGER", branchId: bhelkenagar.id, phone: "9822000013" },
    { email: "purchase@gurujiidli.in", name: "Suresh Pawar", roleCode: "PURCHASE_MANAGER", branchId: ck.id, phone: "9822000005" },
    { email: "ck.mgr@gurujiidli.in", name: "Ramesh Kulkarni", roleCode: "CENTRAL_KITCHEN_MANAGER", branchId: ck.id, phone: "9822000006" },
    { email: "prod@gurujiidli.in", name: "Ganesh Shinde", roleCode: "PRODUCTION_STAFF", branchId: ck.id, phone: "9822000007" },
    { email: "inventory@gurujiidli.in", name: "Kavita Bhosale", roleCode: "INVENTORY_MANAGER", branchId: null, phone: "9822000008" },
    { email: "accounts@gurujiidli.in", name: "CA Rohit Gokhale", roleCode: "ACCOUNTANT", branchId: null, phone: "9822000009" },
    { email: "hr@gurujiidli.in", name: "Priya Patwardhan", roleCode: "HR_MANAGER", branchId: null, phone: "9822000010" },
    { email: "billing.fc@gurujiidli.in", name: "Amit Jadhav", roleCode: "BILLING_STAFF", branchId: fcRoad.id, phone: "9822000011" },
    { email: "dispatch@gurujiidli.in", name: "Mahesh Kale", roleCode: "DELIVERY_STAFF", branchId: ck.id, phone: "9822000012" },
  ];

  const userMap = new Map<string, string>();
  for (const u of usersData) {
    const created = await prisma.user.create({
      data: {
        email: u.email,
        name: u.name,
        phone: u.phone,
        passwordHash,
        roleId: roleMap.get(u.roleCode)!,
        branchId: u.branchId,
      },
    });
    userMap.set(u.email, created.id);
  }
  const ownerId = userMap.get("owner@gurujiidli.in")!;
  const ckMgrId = userMap.get("ck.mgr@gurujiidli.in")!;
  const fcMgrId = userMap.get("fcroad.mgr@gurujiidli.in")!;
  const acctId = userMap.get("accounts@gurujiidli.in")!;
  const purchaseMgrId = userMap.get("purchase@gurujiidli.in")!;
  const cashierId = userMap.get("billing.fc@gurujiidli.in")!;

  // 4. Tax Configs
  await prisma.taxConfig.createMany({
    data: [
      {
        name: "Restaurant Dine-In & Takeaway 5% (CGST 2.5% + SGST 2.5%)",
        cgstRate: 2.5,
        sgstRate: 2.5,
        igstRate: 0,
        totalRate: 5,
        isInterState: false,
        isDefault: true,
        caVerified: false,
        notes: "Pending CA confirmation: Restaurant service 5% GST without ITC.",
      },
      {
        name: "Packaged Idli Batter Intra-State 5% (CGST 2.5% + SGST 2.5%)",
        cgstRate: 2.5,
        sgstRate: 2.5,
        igstRate: 0,
        totalRate: 5,
        isInterState: false,
        isDefault: false,
        caVerified: false,
        notes: "Pending CA verification for HSN 2106 retail batter packs.",
      },
      {
        name: "Inter-State Supply 5% IGST",
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 5,
        totalRate: 5,
        isInterState: true,
        isDefault: false,
        caVerified: false,
        notes: "Applicable when supplier/buyer state code differs from 27.",
      },
    ],
  });

  // 5. Suppliers (realistic balances matching high-volume profitable operations)
  const supAgro = await prisma.supplier.create({
    data: {
      code: "SUP-001",
      name: "Sahyadri Agro Grains Pvt. Ltd.",
      contactPerson: "Nitin Sawant",
      phone: "+91 98230 55101",
      email: "orders@sahyadriagro.in",
      address: "Gultekdi Market Yard, Plot 42",
      city: "Pune",
      stateCode: "27",
      gstin: "27AAACS4421K1Z8",
      paymentTermsDays: 15,
      qualityRating: 4.8,
      outstandingBalance: 36000,
    },
  });

  const supPulses = await prisma.supplier.create({
    data: {
      code: "SUP-002",
      name: "Deccan Pulses & Spices",
      contactPerson: "Harish Agarwal",
      phone: "+91 98230 55102",
      email: "billing@deccanpulses.in",
      address: "APMC Market Phase 2, Shop 19",
      city: "Pune",
      stateCode: "27",
      gstin: "27AABCD8891M1Z2",
      paymentTermsDays: 10,
      qualityRating: 4.7,
      outstandingBalance: 18500,
    },
  });

  await prisma.supplier.create({
    data: {
      code: "SUP-003",
      name: "Konkan Coconut & Oil Mills",
      contactPerson: "Sandeep Naik",
      phone: "+91 98230 55103",
      email: "sales@konkanmills.in",
      address: "MIDC Talegaon, Unit 7",
      city: "Pune",
      stateCode: "27",
      gstin: "27AABCK1122N1Z4",
      paymentTermsDays: 7,
      qualityRating: 4.9,
      outstandingBalance: 0,
    },
  });

  // 6. Raw Materials (realistic high-volume inventory)
  const rmRice = await prisma.rawMaterial.create({
    data: { sku: "RM-RICE-01", name: "Idli Rice (Parboiled Sona)", category: "GRAINS", unit: "kg", minStockLevel: 500, reorderQty: 1500, standardCost: 48, gstRate: 0, shelfLifeDays: 180 },
  });
  const rmDal = await prisma.rawMaterial.create({
    data: { sku: "RM-DAL-01", name: "Urad Dal (Whole Gota)", category: "PULSES", unit: "kg", minStockLevel: 180, reorderQty: 500, standardCost: 132, gstRate: 0, shelfLifeDays: 180 },
  });
  const rmPoha = await prisma.rawMaterial.create({
    data: { sku: "RM-POHA-01", name: "Thick Poha (Avalakki)", category: "GRAINS", unit: "kg", minStockLevel: 60, reorderQty: 150, standardCost: 54, gstRate: 0, shelfLifeDays: 90 },
  });
  const rmMethi = await prisma.rawMaterial.create({
    data: { sku: "RM-METHI-01", name: "Fenugreek Seeds (Methi)", category: "SPICES", unit: "kg", minStockLevel: 15, reorderQty: 40, standardCost: 110, gstRate: 5, shelfLifeDays: 365 },
  });
  const rmSalt = await prisma.rawMaterial.create({
    data: { sku: "RM-SALT-01", name: "Crystal Cooking Salt", category: "SPICES", unit: "kg", minStockLevel: 40, reorderQty: 100, standardCost: 22, gstRate: 0, shelfLifeDays: 730 },
  });
  const rmCoco = await prisma.rawMaterial.create({
    data: { sku: "RM-COCO-01", name: "Fresh Grated Coconut", category: "VEGETABLES", unit: "kg", minStockLevel: 65, reorderQty: 150, standardCost: 95, gstRate: 0, shelfLifeDays: 4 },
  });
  const rmToor = await prisma.rawMaterial.create({
    data: { sku: "RM-TOOR-01", name: "Toor Dal (Sambar Grade)", category: "PULSES", unit: "kg", minStockLevel: 100, reorderQty: 250, standardCost: 145, gstRate: 0, shelfLifeDays: 180 },
  });
  const rmOil = await prisma.rawMaterial.create({
    data: { sku: "RM-OIL-01", name: "Cold-Pressed Groundnut Oil", category: "OIL_GHEE", unit: "litre", minStockLevel: 60, reorderQty: 150, standardCost: 168, gstRate: 5, shelfLifeDays: 180 },
  });
  const rmChana = await prisma.rawMaterial.create({
    data: { sku: "RM-CHANA-01", name: "Roasted Chana Dal (Dalia)", category: "PULSES", unit: "kg", minStockLevel: 40, reorderQty: 100, standardCost: 118, gstRate: 0, shelfLifeDays: 120 },
  });
  const rmPouch = await prisma.rawMaterial.create({
    data: { sku: "RM-PACK-01", name: "1kg Food-Grade Batter Pouch", category: "PACKAGING", unit: "pcs", minStockLevel: 500, reorderQty: 2000, standardCost: 4.5, gstRate: 18, shelfLifeDays: 730 },
  });

  const now = new Date();
  const addDays = (d: number) => new Date(now.getTime() + d * 86400000);
  const rmBatches: { rm: typeof rmRice; batchNo: string; qty: number; expDays: number }[] = [
    { rm: rmRice, batchNo: "RM-RC-261201", qty: 1650, expDays: 120 },
    { rm: rmDal, batchNo: "RM-DL-261201", qty: 540, expDays: 110 },
    { rm: rmPoha, batchNo: "RM-PH-261201", qty: 42, expDays: 45 }, // 42/150 = 28% -> Orange (<=30%)
    { rm: rmMethi, batchNo: "RM-MT-261201", qty: 38, expDays: 200 },
    { rm: rmSalt, batchNo: "RM-SL-261201", qty: 110, expDays: 365 },
    { rm: rmCoco, batchNo: "RM-CC-261211", qty: 28, expDays: 2 }, // 28/150 = 18.7% -> Red (<=20%) + expiring soon
    { rm: rmToor, batchNo: "RM-TD-261201", qty: 240, expDays: 140 },
    { rm: rmOil, batchNo: "RM-OL-261201", qty: 145, expDays: 150 },
    { rm: rmChana, batchNo: "RM-CH-261201", qty: 95, expDays: 95 },
    { rm: rmPouch, batchNo: "RM-PK-261201", qty: 2200, expDays: 700 },
  ];

  for (const b of rmBatches) {
    const batch = await prisma.inventoryBatch.create({
      data: {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: b.rm.id,
        batchNo: b.batchNo,
        quantityOnHand: b.qty,
        unitCost: b.rm.standardCost,
        manufacturedDate: addDays(-5),
        expiryDate: addDays(b.expDays),
        status: "ACTIVE",
      },
    });
    await prisma.stockMovement.create({
      data: {
        branchId: ck.id,
        itemType: "RAW_MATERIAL",
        rawMaterialId: b.rm.id,
        batchId: batch.id,
        batchNo: b.batchNo,
        movementType: "PURCHASE_IN",
        quantityChange: b.qty,
        unitCost: b.rm.standardCost,
        balanceAfter: b.qty,
        referenceType: "OPENING_SEED",
        referenceId: "SEED-RM",
        notes: "Initial Central Kitchen raw material batch",
        createdById: purchaseMgrId,
      },
    });
  }

  // 7. Finished Products (1 Plate Steamed Idli = 3 Idlis @ ₹50)
  const fpBatter = await prisma.product.create({
    data: { sku: "FP-BATTER-01", name: "Guruji Idli Batter (Bulk)", category: "BATTER", unit: "kg", packSize: 1, sellingPrice: 90, costPrice: 40, gstRate: 5, hsnCode: "2106", minStockLevel: 150, shelfLifeDays: 3, isCentralKitchenProduced: true, isSellablePos: true },
  });
  const fpChutney = await prisma.product.create({
    data: { sku: "FP-CHUTNEY-01", name: "Fresh Coconut Chutney", category: "CHUTNEY_SAMBAR", unit: "kg", packSize: 1, sellingPrice: 140, costPrice: 62, gstRate: 5, hsnCode: "2103", minStockLevel: 40, shelfLifeDays: 2, isCentralKitchenProduced: true, isSellablePos: true },
  });
  const fpSambar = await prisma.product.create({
    data: { sku: "FP-SAMBAR-01", name: "Udupi Hotel Sambar", category: "CHUTNEY_SAMBAR", unit: "litre", packSize: 1, sellingPrice: 110, costPrice: 48, gstRate: 5, hsnCode: "2104", minStockLevel: 50, shelfLifeDays: 2, isCentralKitchenProduced: true, isSellablePos: true },
  });
  const fpPlateIdli = await prisma.product.create({
    data: { sku: "FP-PLATE-IDLI", name: "Steamed Guruji Idli (3 Pcs)", category: "BREAKFAST_ITEM", unit: "plate", packSize: 1, sellingPrice: 50, costPrice: 16, gstRate: 5, hsnCode: "9963", minStockLevel: 60, shelfLifeDays: 1, isCentralKitchenProduced: false, isSellablePos: true },
  });
  const fpGheePodi = await prisma.product.create({
    data: { sku: "FP-GHEE-PODI", name: "Ghee Podi Button Idli", category: "BREAKFAST_ITEM", unit: "plate", packSize: 1, sellingPrice: 85, costPrice: 26, gstRate: 5, hsnCode: "9963", minStockLevel: 40, shelfLifeDays: 1, isCentralKitchenProduced: false, isSellablePos: true },
  });
  const fpVada = await prisma.product.create({
    data: { sku: "FP-MEDU-VADA", name: "Crispy Medu Vada (2 Pcs)", category: "BREAKFAST_ITEM", unit: "plate", packSize: 1, sellingPrice: 65, costPrice: 20, gstRate: 5, hsnCode: "9963", minStockLevel: 40, shelfLifeDays: 1, isCentralKitchenProduced: false, isSellablePos: true },
  });
  const fpRetail1Kg = await prisma.product.create({
    data: { sku: "FP-PACK-1KG", name: "Guruji Fresh Batter 1kg Pouch", category: "PACKAGED_RETAIL", unit: "pack", packSize: 1, sellingPrice: 95, costPrice: 44, gstRate: 5, hsnCode: "2106", minStockLevel: 60, shelfLifeDays: 4, isCentralKitchenProduced: true, isSellablePos: true },
  });

  const fgSeed: { branchId: string; prod: typeof fpBatter; batchNo: string; qty: number }[] = [
    { branchId: ck.id, prod: fpBatter, batchNo: "GI-PB-261212-01", qty: 580 },
    { branchId: ck.id, prod: fpChutney, batchNo: "GI-PB-261212-02", qty: 140 },
    { branchId: ck.id, prod: fpSambar, batchNo: "GI-PB-261212-03", qty: 210 },
    { branchId: ck.id, prod: fpRetail1Kg, batchNo: "GI-PB-261212-04", qty: 260 },

    { branchId: fcRoad.id, prod: fpBatter, batchNo: "GI-PB-261212-01", qty: 165 },
    { branchId: fcRoad.id, prod: fpChutney, batchNo: "GI-PB-261212-02", qty: 45 },
    { branchId: fcRoad.id, prod: fpSambar, batchNo: "GI-PB-261212-03", qty: 65 },
    { branchId: fcRoad.id, prod: fpPlateIdli, batchNo: "OUTLET-FC-IDLI", qty: 450 },
    { branchId: fcRoad.id, prod: fpGheePodi, batchNo: "OUTLET-FC-PODI", qty: 180 },
    { branchId: fcRoad.id, prod: fpVada, batchNo: "OUTLET-FC-VADA", qty: 220 },
    { branchId: fcRoad.id, prod: fpRetail1Kg, batchNo: "GI-PB-261212-04", qty: 85 },

    { branchId: navsahyadri.id, prod: fpBatter, batchNo: "GI-PB-261212-01", qty: 125 },
    { branchId: navsahyadri.id, prod: fpChutney, batchNo: "GI-PB-261212-02", qty: 35 },
    { branchId: navsahyadri.id, prod: fpSambar, batchNo: "GI-PB-261212-03", qty: 50 },
    { branchId: navsahyadri.id, prod: fpPlateIdli, batchNo: "OUTLET-NV-IDLI", qty: 340 },
    { branchId: navsahyadri.id, prod: fpGheePodi, batchNo: "OUTLET-NV-PODI", qty: 140 },
    { branchId: navsahyadri.id, prod: fpVada, batchNo: "OUTLET-NV-VADA", qty: 165 },
    { branchId: navsahyadri.id, prod: fpRetail1Kg, batchNo: "GI-PB-261212-04", qty: 65 },

    { branchId: bhelkenagar.id, prod: fpBatter, batchNo: "GI-PB-261212-01", qty: 95 },
    { branchId: bhelkenagar.id, prod: fpChutney, batchNo: "GI-PB-261212-02", qty: 28 },
    { branchId: bhelkenagar.id, prod: fpSambar, batchNo: "GI-PB-261212-03", qty: 42 },
    { branchId: bhelkenagar.id, prod: fpPlateIdli, batchNo: "OUTLET-BH-IDLI", qty: 280 },
    { branchId: bhelkenagar.id, prod: fpGheePodi, batchNo: "OUTLET-BH-PODI", qty: 110 },
    { branchId: bhelkenagar.id, prod: fpVada, batchNo: "OUTLET-BH-VADA", qty: 130 },
    { branchId: bhelkenagar.id, prod: fpRetail1Kg, batchNo: "GI-PB-261212-04", qty: 52 },
  ];

  for (const fg of fgSeed) {
    await prisma.inventoryBatch.create({
      data: {
        branchId: fg.branchId,
        itemType: "FINISHED_PRODUCT",
        productId: fg.prod.id,
        batchNo: fg.batchNo,
        quantityOnHand: fg.qty,
        unitCost: fg.prod.costPrice,
        manufacturedDate: now,
        expiryDate: addDays(fg.prod.shelfLifeDays),
        status: "ACTIVE",
      },
    });
  }

  // 8. Standardized Recipes
  const recBatter = await prisma.recipe.create({
    data: {
      code: "REC-BATTER-100",
      productId: fpBatter.id,
      name: "Signature Guruji Idli Batter (100 kg Batch)",
      standardYieldQty: 100,
      yieldUnit: "kg",
      targetPrepMinutes: 60,
      targetFermentationHours: 8.5,
      instructions: "Soak Rice & Dal separately 4 hrs -> Wet grind Urad fluffy -> Mix Rice coarse -> Ferment 8.5 hrs at 28-30°C -> Chill to 4°C.",
      ingredients: {
        create: [
          { rawMaterialId: rmRice.id, quantityRequired: 55, unit: "kg", wastageTolerancePct: 2 },
          { rawMaterialId: rmDal.id, quantityRequired: 18, unit: "kg", wastageTolerancePct: 2 },
          { rawMaterialId: rmPoha.id, quantityRequired: 5, unit: "kg", wastageTolerancePct: 1 },
          { rawMaterialId: rmMethi.id, quantityRequired: 1.2, unit: "kg", wastageTolerancePct: 1 },
          { rawMaterialId: rmSalt.id, quantityRequired: 1.8, unit: "kg", wastageTolerancePct: 1 },
        ],
      },
    },
  });

  await prisma.recipe.create({
    data: {
      code: "REC-CHUTNEY-25",
      productId: fpChutney.id,
      name: "Classic White Coconut Chutney (25 kg Batch)",
      standardYieldQty: 25,
      yieldUnit: "kg",
      targetPrepMinutes: 30,
      targetFermentationHours: 0,
      instructions: "Grind fresh coconut + roasted chana dal + salt -> Temper with groundnut oil & curry leaves -> Chill immediately.",
      ingredients: {
        create: [
          { rawMaterialId: rmCoco.id, quantityRequired: 15, unit: "kg", wastageTolerancePct: 3 },
          { rawMaterialId: rmChana.id, quantityRequired: 4, unit: "kg", wastageTolerancePct: 2 },
          { rawMaterialId: rmSalt.id, quantityRequired: 0.6, unit: "kg", wastageTolerancePct: 1 },
          { rawMaterialId: rmOil.id, quantityRequired: 1, unit: "litre", wastageTolerancePct: 2 },
        ],
      },
    },
  });

  await prisma.recipe.create({
    data: {
      code: "REC-SAMBAR-40",
      productId: fpSambar.id,
      name: "Udupi Hotel Sambar (40 L Batch)",
      standardYieldQty: 40,
      yieldUnit: "litre",
      targetPrepMinutes: 45,
      targetFermentationHours: 0,
      instructions: "Pressure cook toor dal -> Simmer tamarind + sambar masala -> Temper in groundnut oil.",
      ingredients: {
        create: [
          { rawMaterialId: rmToor.id, quantityRequired: 10, unit: "kg", wastageTolerancePct: 2 },
          { rawMaterialId: rmOil.id, quantityRequired: 1.5, unit: "litre", wastageTolerancePct: 2 },
          { rawMaterialId: rmSalt.id, quantityRequired: 0.8, unit: "kg", wastageTolerancePct: 1 },
        ],
      },
    },
  });

  await prisma.recipe.create({
    data: {
      code: "REC-PACK-50",
      productId: fpRetail1Kg.id,
      name: "Retail 1kg Batter Pouches (50 Packs)",
      standardYieldQty: 50,
      yieldUnit: "pack",
      targetPrepMinutes: 25,
      targetFermentationHours: 8,
      instructions: "Fill chilled fermented batter into sterilized 1kg pouches and heat-seal.",
      ingredients: {
        create: [
          { rawMaterialId: rmRice.id, quantityRequired: 27.5, unit: "kg", wastageTolerancePct: 2 },
          { rawMaterialId: rmDal.id, quantityRequired: 9, unit: "kg", wastageTolerancePct: 2 },
          { rawMaterialId: rmPoha.id, quantityRequired: 2.5, unit: "kg", wastageTolerancePct: 1 },
          { rawMaterialId: rmPouch.id, quantityRequired: 50, unit: "pcs", wastageTolerancePct: 2 },
        ],
      },
    },
  });

  // 9. Purchase Orders & GRNs (proportional to 1k weekday / 4k weekend idli volume)
  const po1 = await prisma.purchaseOrder.create({
    data: {
      poNumber: "GI-PO-20261205-001",
      supplierId: supAgro.id,
      branchId: ck.id,
      createdById: purchaseMgrId,
      approvedById: ownerId,
      orderDate: addDays(-7),
      expectedDeliveryDate: addDays(-6),
      status: "RECEIVED",
      subtotal: 108000,
      totalAmount: 108000,
      paidAmount: 72000,
      notes: "Bulk Rice & Poha procurement for weekend + weekday production",
      items: {
        create: [
          { rawMaterialId: rmRice.id, orderedQty: 2000, receivedQty: 2000, unitPrice: 48, gstRate: 0, taxAmount: 0, lineTotal: 96000 },
          { rawMaterialId: rmPoha.id, orderedQty: 220, receivedQty: 220, unitPrice: 54.55, gstRate: 0, taxAmount: 0, lineTotal: 12000 },
        ],
      },
    },
  });

  await prisma.purchaseOrder.create({
    data: {
      poNumber: "GI-PO-20261209-002",
      supplierId: supPulses.id,
      branchId: ck.id,
      createdById: purchaseMgrId,
      approvedById: ownerId,
      orderDate: addDays(-3),
      expectedDeliveryDate: addDays(-2),
      status: "RECEIVED",
      subtotal: 98900,
      totalAmount: 98900,
      paidAmount: 80400,
      notes: "Urad Dal & Toor Dal weekly supply",
      items: {
        create: [
          { rawMaterialId: rmDal.id, orderedQty: 500, receivedQty: 500, unitPrice: 132, gstRate: 0, taxAmount: 0, lineTotal: 66000 },
          { rawMaterialId: rmToor.id, orderedQty: 227, receivedQty: 227, unitPrice: 144.93, gstRate: 0, taxAmount: 0, lineTotal: 32900 },
        ],
      },
    },
  });

  await prisma.goodsReceipt.create({
    data: {
      grnNumber: "GI-GRN-20261206-001",
      purchaseOrderId: po1.id,
      branchId: ck.id,
      receivedById: purchaseMgrId,
      supplierInvoiceNo: "SAG/26-27/1184",
      supplierInvoiceDate: addDays(-6),
      qualityStatus: "PASS",
      qualityNotes: "Moisture <12%, clean Parboiled Sona grains verified.",
      totalReceivedAmount: 108000,
      receivedAt: addDays(-6),
    },
  });

  // 10. Production Batches (Weekend 400kg+ batter & Weekday 180kg batter)
  const prodBatch = await prisma.productionBatch.create({
    data: {
      batchNo: "GI-PB-261212-01",
      branchId: ck.id,
      recipeId: recBatter.id,
      productId: fpBatter.id,
      plannedQty: 500,
      actualProducedQty: 492,
      wastageQty: 8,
      unit: "kg",
      productionDate: now,
      prepStartTime: new Date(now.getTime() - 120 * 60000),
      prepEndTime: new Date(now.getTime() - 55 * 60000),
      prepDurationMinutes: 65,
      packagingStatus: "PACKED",
      packedQty: 492,
      packagingNotes: "Weekend 4,000 idli rush batch packed in chilled SS cans",
      qualityStatus: "PASS",
      totalRawMaterialCost: 19680,
      unitProductionCost: 40.0,
      supervisorId: ckMgrId,
      notes: "Saturday high-volume batch for FC Road, Navsahyadri Kothrud & Bhelkenagar Kothrud",
    },
  });

  await prisma.fermentationRecord.create({
    data: {
      productionBatchId: prodBatch.id,
      tankOrVesselNo: "SS-TANK-02",
      startTime: addDays(-1),
      endTime: now,
      ambientTempC: 29.5,
      batterTempC: 30.1,
      phStart: 6.1,
      phEnd: 4.5,
      riseRatio: "2.1x",
      aromaTextureStatus: "OPTIMAL",
      checkedById: ckMgrId,
      notes: "Optimal weekend fermentation volume & airy texture.",
    },
  });

  // 11. Branch Stock Requests & Dispatch Workflow
  await prisma.branchStockRequest.create({
    data: {
      requestNumber: "GI-REQ-261212-FC01",
      branchId: fcRoad.id,
      centralKitchenId: ck.id,
      requestedById: fcMgrId,
      neededByDate: addDays(1),
      dailySalesNote: "Sunday 4,000 idli rush preparation — FC Road needs extra batter & chutney.",
      status: "PENDING",
      items: {
        create: [
          { productId: fpBatter.id, currentBranchStock: 165, requestedQty: 220, unit: "kg" },
          { productId: fpChutney.id, currentBranchStock: 45, requestedQty: 60, unit: "kg" },
          { productId: fpSambar.id, currentBranchStock: 65, requestedQty: 80, unit: "litre" },
        ],
      },
    },
  });

  const reqDispatched = await prisma.branchStockRequest.create({
    data: {
      requestNumber: "GI-REQ-261211-NV01",
      branchId: navsahyadri.id,
      centralKitchenId: ck.id,
      requestedById: userMap.get("kothrud.mgr@gurujiidli.in")!,
      approvedById: ckMgrId,
      neededByDate: now,
      status: "DISPATCHED",
      items: {
        create: [
          { productId: fpBatter.id, currentBranchStock: 45, requestedQty: 140, approvedQty: 140, dispatchedQty: 140, unit: "kg" },
          { productId: fpSambar.id, currentBranchStock: 18, requestedQty: 55, approvedQty: 55, dispatchedQty: 55, unit: "litre" },
        ],
      },
    },
  });

  await prisma.dispatchChallan.create({
    data: {
      challanNumber: "GI-DC-261211-001",
      requestId: reqDispatched.id,
      fromBranchId: ck.id,
      toBranchId: navsahyadri.id,
      dispatchedById: userMap.get("dispatch@gurujiidli.in")!,
      vehicleNumber: "MH-12-TR-4489",
      driverName: "Mahesh Kale",
      driverPhone: "+91 98220 00012",
      dispatchTime: addDays(-1),
      expectedArrival: now,
      status: "DISPATCHED",
      notes: "Insulated ice-lined crates sealed at 4°C",
      items: {
        create: [
          { productId: fpBatter.id, batchNo: "GI-PB-261212-01", dispatchedQty: 140, unitCost: 40, packedCondition: "SEALED_CHILLED" },
          { productId: fpSambar.id, batchNo: "GI-PB-261212-03", dispatchedQty: 55, unitCost: 48, packedCondition: "HOT_THERMOS" },
        ],
      },
    },
  });

  // 12. CRM Customers
  const cust1 = await prisma.customer.create({
    data: {
      customerCode: "CUST-0001",
      name: "Aditi Kulkarni",
      phone: "9890011223",
      email: "aditi.k@example.com",
      homeBranchId: fcRoad.id,
      loyaltyPoints: 420,
      totalSpent: 8450,
      visitCount: 28,
      preferences: "Extra podi & less spicy chutney",
      marketingConsent: true,
      consentUpdatedAt: now,
    },
  });

  const cust2 = await prisma.customer.create({
    data: {
      customerCode: "CUST-0002",
      name: "Siddharth Verma",
      phone: "9890044556",
      email: "sid.verma@example.com",
      homeBranchId: bhelkenagar.id,
      loyaltyPoints: 185,
      totalSpent: 4280,
      visitCount: 15,
      preferences: "Bulk 1kg Batter weekend buyer",
      marketingConsent: false,
    },
  });

  await prisma.specialOffer.create({
    data: {
      code: "GURUJI10",
      title: "Weekend Family Idli Combo 10% Off",
      description: "10% discount on orders above ₹300 across Pune outlets.",
      discountType: "PERCENT",
      discountValue: 10,
      minOrderAmount: 300,
      validFrom: addDays(-10),
      validTo: addDays(30),
    },
  });

  // 13. HIGHLY PROFITABLE REAL-WORLD SALES:
  // Weekdays = ~1,000 Idlis/day (~334 plates Steamed Idli + Vada + Ghee Podi + 1kg Batter)
  // Weekends (Sat/Sun) = ~4,000 Idlis/day (~1,334 plates Steamed Idli + Vada + Ghee Podi + 1kg Batter)
  // Across 11 days of current month (Dec 2 .. Dec 12 = 3 Weekend Days + 8 Weekdays)
  const monthStartDay = new Date(now.getFullYear(), now.getMonth(), 1);
  const daysInMtd = Math.max(7, now.getDate());
  let invSeq = 1001;

  const outletWeights = [
    { branch: fcRoad, share: 0.42 },
    { branch: navsahyadri, share: 0.33 },
    { branch: bhelkenagar, share: 0.25 },
  ];

  const channels: OrderChannel[] = ["COUNTER_DINE_IN", "COUNTER_TAKEAWAY", "ODOO_POS", "ONLINE_SWIGGY", "ONLINE_ZOMATO"];
  const modes: PaymentMode[] = ["UPI", "CASH", "UPI", "ONLINE_WALLET", "CARD"];

  for (let dayOffset = 0; dayOffset < daysInMtd; dayOffset++) {
    const dt = new Date(monthStartDay.getTime() + dayOffset * 86400000);
    const isToday = dayOffset === daysInMtd - 1;
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;

    // Exact target: 1,000 idlis on weekday (~334 plates), 4,000 idlis on weekend (~1,334 plates)
    const totalIdliPlatesDay = isWeekend ? 1334 : 334;
    const totalGheePodiDay = isWeekend ? 260 : 75;
    const totalVadaDay = isWeekend ? 320 : 95;
    const totalBatterPacksDay = isWeekend ? 140 : 40;

    for (let bIdx = 0; bIdx < outletWeights.length; bIdx++) {
      const { branch, share } = outletWeights[bIdx];
      const idliPlates = Math.round(totalIdliPlatesDay * share);
      const podiPlates = Math.round(totalGheePodiDay * share);
      const vadaPlates = Math.round(totalVadaDay * share);
      const batterPacks = Math.round(totalBatterPacksDay * share);

      // Split branch day across 2 shift orders (Morning Counter + Evening/Odoo/Online)
      const splits = [
        {
          factor: 0.6,
          channel: channels[bIdx % 3],
          mode: modes[bIdx % 2],
          custId: bIdx === 0 ? cust1.id : null,
          hourOffset: 0,
        },
        {
          factor: 0.4,
          channel: channels[(bIdx + 2) % channels.length],
          mode: modes[(bIdx + 2) % modes.length],
          custId: bIdx === 2 ? cust2.id : null,
          hourOffset: 6,
        },
      ];

      for (const sp of splits) {
        const orderDt = isToday
          ? new Date(now.getTime() - (sp.hourOffset === 0 ? 45 : 15) * 60000)
          : new Date(dt.getTime() + (9 + sp.hourOffset) * 3600000);
        const qIdli = Math.max(1, Math.round(idliPlates * sp.factor));
        const qPodi = Math.max(1, Math.round(podiPlates * sp.factor));
        const qVada = Math.max(1, Math.round(vadaPlates * sp.factor));
        const qPack = Math.max(1, Math.round(batterPacks * sp.factor));

        const lines = [
          { prod: fpPlateIdli, qty: qIdli },
          { prod: fpGheePodi, qty: qPodi },
          { prod: fpVada, qty: qVada },
          { prod: fpRetail1Kg, qty: qPack },
        ];

        let sub = 0;
        let cgst = 0;
        let sgst = 0;
        const orderItems = lines.map((l) => {
          const base = Number((Number(l.prod.sellingPrice) * l.qty).toFixed(2));
          const c = Number((base * 0.025).toFixed(2));
          const s = Number((base * 0.025).toFixed(2));
          sub += base;
          cgst += c;
          sgst += s;
          return {
            productId: l.prod.id,
            productName: l.prod.name,
            quantity: l.qty,
            unitPrice: l.prod.sellingPrice,
            gstRate: 5,
            cgstAmount: c,
            sgstAmount: s,
            lineTotal: Number((base + c + s).toFixed(2)),
          };
        });

        const total = Number((sub + cgst + sgst).toFixed(2));
        const invNo =
          sp.channel === "ODOO_POS"
            ? `ODOO-${branch.code.slice(-2)}-${invSeq}`
            : `GI-INV-${invSeq}`;
        const extRef = sp.channel === "ODOO_POS" ? `ODOO:SHOP-${invSeq}` : null;
        invSeq++;

        const order = await prisma.salesOrder.create({
          data: {
            invoiceNumber: invNo,
            branchId: branch.id,
            customerId: sp.custId,
            cashierId,
            orderChannel: sp.channel,
            externalOrderRef: extRef,
            orderDate: orderDt,
            subtotal: sub,
            taxableAmount: sub,
            cgstAmount: cgst,
            sgstAmount: sgst,
            totalAmount: total,
            loyaltyPointsEarned: Math.floor(total / 50),
            items: { create: orderItems },
          },
        });

        await prisma.payment.create({
          data: {
            paymentNumber: `GI-PAY-${invSeq}`,
            salesOrderId: order.id,
            branchId: branch.id,
            amount: total,
            paymentMode: sp.mode,
            paidAt: orderDt,
            receivedById: cashierId,
          },
        });

        await prisma.ledgerTransaction.create({
          data: {
            entryNumber: `GI-LED-S-${invSeq}`,
            branchId: branch.id,
            transactionDate: orderDt,
            entryType: "INCOME",
            category: sp.channel === "ODOO_POS" ? "SALES_ODOO" : "SALES",
            amount: total,
            taxComponent: Number((cgst + sgst).toFixed(2)),
            paymentMode: sp.mode,
            referenceType: "SALES_ORDER",
            referenceId: order.id,
            description: `Sales ${invNo} (${isWeekend ? "Weekend 4k Idli Rush" : "Weekday 1k Idli"})`,
            createdById: ownerId,
          },
        });
      }
    }
  }

  // 14. Realistic Operating Expenses (Rent, Electricity, Water, Salaries — keeping business strongly profitable!)
  const expensesSeed = [
    { branchId: fcRoad.id, cat: "RENT", desc: "FC Road Shop Monthly Rent", amt: 45000, mode: "BANK_TRANSFER" as const },
    { branchId: navsahyadri.id, cat: "RENT", desc: "Navsahyadri Kothrud Monthly Rent", amt: 32000, mode: "BANK_TRANSFER" as const },
    { branchId: bhelkenagar.id, cat: "RENT", desc: "Bhelkenagar Kothrud Monthly Rent", amt: 26000, mode: "BANK_TRANSFER" as const },
    { branchId: ck.id, cat: "RENT", desc: "Central Kitchen Industrial Shed Rent", amt: 28000, mode: "BANK_TRANSFER" as const },
    { branchId: ck.id, cat: "ELECTRICITY", desc: "Central Kitchen 3-Phase Wet Grinder & Chiller Power", amt: 18400, mode: "UPI" as const },
    { branchId: ck.id, cat: "WATER", desc: "RO Purified Water Supply Tankers", amt: 4200, mode: "UPI" as const },
    { branchId: fcRoad.id, cat: "ELECTRICITY", desc: "FC Road Outlet Electricity & Gas", amt: 9800, mode: "UPI" as const },
    { branchId: navsahyadri.id, cat: "ELECTRICITY", desc: "Navsahyadri Outlet Electricity & Gas", amt: 7600, mode: "UPI" as const },
    { branchId: bhelkenagar.id, cat: "ELECTRICITY", desc: "Bhelkenagar Outlet Electricity & Gas", amt: 6400, mode: "UPI" as const },
    { branchId: ck.id, cat: "TRANSPORT", desc: "Daily Morning Delivery Van Diesel & Maintenance", amt: 14500, mode: "UPI" as const },
  ];

  for (let i = 0; i < expensesSeed.length; i++) {
    const ex = expensesSeed[i];
    const exp = await prisma.expense.create({
      data: {
        expenseNumber: `GI-EXP-2612-${String(10 + i)}`,
        branchId: ex.branchId,
        category: ex.cat,
        description: ex.desc,
        amount: ex.amt,
        paymentMode: ex.mode,
        expenseDate: monthStartDay,
        recordedById: acctId,
      },
    });
    await prisma.ledgerTransaction.create({
      data: {
        entryNumber: `GI-LED-E-${String(10 + i)}`,
        branchId: ex.branchId,
        transactionDate: monthStartDay,
        entryType: "EXPENSE",
        category: ex.cat,
        amount: ex.amt,
        paymentMode: ex.mode,
        referenceType: "EXPENSE",
        referenceId: exp.id,
        description: ex.desc,
        createdById: acctId,
      },
    });
  }

  // 15. Employees & Attendance
  const emp1 = await prisma.employee.create({
    data: { employeeCode: "GI-EMP-001", userId: ckMgrId, branchId: ck.id, fullName: "Ramesh Kulkarni", phone: "9822000006", email: "ck.mgr@gurujiidli.in", department: "PRODUCTION", designation: "Central Kitchen Manager", salaryType: "MONTHLY", baseSalary: 42000, overtimeHourlyRate: 250 },
  });
  const emp2 = await prisma.employee.create({
    data: { employeeCode: "GI-EMP-002", userId: userMap.get("prod@gurujiidli.in")!, branchId: ck.id, fullName: "Ganesh Shinde", phone: "9822000007", email: "prod@gurujiidli.in", department: "KITCHEN", designation: "Senior Batter Operator", salaryType: "MONTHLY", baseSalary: 24000, overtimeHourlyRate: 150 },
  });
  const emp3 = await prisma.employee.create({
    data: { employeeCode: "GI-EMP-003", userId: fcMgrId, branchId: fcRoad.id, fullName: "Snehal Deshmukh", phone: "9822000003", email: "fcroad.mgr@gurujiidli.in", department: "SALES_COUNTER", designation: "Branch Manager", salaryType: "MONTHLY", baseSalary: 36000, overtimeHourlyRate: 200 },
  });

  // Self-Service Demo Employee (Login ID: GI-EMP-004 | Initial Password: Mobile Number 9822000014)
  const emp4User = await prisma.user.create({
    data: {
      email: "gi-emp-004@staff.gurujiidli.in",
      name: "Kiran More",
      phone: "9822000014",
      passwordHash: await bcrypt.hash("9822000014", 10),
      roleId: roleMap.get("EMPLOYEE")!,
      branchId: navsahyadri.id,
    },
  });
  const emp4 = await prisma.employee.create({
    data: { employeeCode: "GI-EMP-004", userId: emp4User.id, branchId: navsahyadri.id, fullName: "Kiran More", phone: "9822000014", department: "SALES_COUNTER", designation: "Counter Executive", salaryType: "MONTHLY", baseSalary: 18000, overtimeHourlyRate: 110 },
  });

  const todayDate = new Date(now.toISOString().slice(0, 10));
  await prisma.attendanceRecord.createMany({
    data: [
      { employeeId: emp1.id, branchId: ck.id, attendanceDate: todayDate, status: "PRESENT", checkInTime: "05:30", checkOutTime: "14:30", overtimeHours: 1.5, performanceRating: 5, approvalStatus: "APPROVED" },
      { employeeId: emp2.id, branchId: ck.id, attendanceDate: todayDate, status: "PRESENT", checkInTime: "05:00", checkOutTime: "14:00", overtimeHours: 2.0, performanceRating: 5, approvalStatus: "APPROVED" },
      { employeeId: emp3.id, branchId: fcRoad.id, attendanceDate: todayDate, status: "PRESENT", checkInTime: "07:00", checkOutTime: "16:00", overtimeHours: 0, performanceRating: 5, approvalStatus: "APPROVED" },
      { employeeId: emp4.id, branchId: navsahyadri.id, attendanceDate: addDays(-1), status: "PRESENT", checkInTime: "07:00", checkOutTime: "16:00", overtimeHours: 1, performanceRating: 5, approvalStatus: "APPROVED" },
      { employeeId: emp4.id, branchId: navsahyadri.id, attendanceDate: addDays(-2), status: "PRESENT", checkInTime: "07:10", checkOutTime: "16:00", overtimeHours: 0, approvalStatus: "PENDING", isBackdated: true, remarks: "Forgot to punch in morning rush - please approve" },
    ],
  });

  // 16. Quality & Food Safety Records
  await prisma.qualityCheck.create({
    data: {
      checkNumber: "GI-QC-261212-01",
      branchId: ck.id,
      checkType: "FOOD_HYGIENE",
      checklistScore: 98,
      status: "PASS",
      findings: "Morning sanitization of wet grinders, SS fermentation vats & hairnets verified.",
      checkedById: ckMgrId,
    },
  });

  await prisma.storageTemperatureLog.createMany({
    data: [
      { branchId: ck.id, equipmentName: "Walk-In Batter Cold Room #1", targetMinC: 2, targetMaxC: 5, recordedTempC: 3.8, status: "NORMAL", recordedById: ckMgrId },
      { branchId: fcRoad.id, equipmentName: "FC Road Counter Batter Chiller", targetMinC: 2, targetMaxC: 6, recordedTempC: 4.5, status: "NORMAL", recordedById: fcMgrId },
    ],
  });

  await prisma.cleaningSchedule.create({
    data: {
      branchId: ck.id,
      areaName: "Grinding & Fermentation Bay",
      frequency: "DAILY",
      scheduledDate: todayDate,
      completedAt: now,
      status: "COMPLETED",
      assignedEmployeeName: "Ganesh Shinde",
      verifiedById: ckMgrId,
      notes: "Food-grade sanitizer wash complete.",
    },
  });

  await prisma.equipmentMaintenance.create({
    data: {
      branchId: ck.id,
      equipmentCode: "EQ-WG-01",
      equipmentName: "100L Tilting Commercial Wet Grinder",
      maintenanceType: "PREVENTIVE",
      lastServiceDate: addDays(-20),
      nextServiceDue: addDays(10),
      cost: 2200,
      status: "OK",
      vendorName: "Sowbhagya Kitchen Equipments",
    },
  });

  // 17. Minimal Wastage + Feedback + Complaint
  await prisma.wastageRecord.create({
    data: {
      branchId: ck.id,
      itemType: "FINISHED_PRODUCT",
      productId: fpBatter.id,
      batchNo: "GI-PB-261212-01",
      quantity: 8,
      unit: "kg",
      estimatedCost: 320,
      stage: "PRODUCTION",
      reason: "Vessel residue & density sample test discard",
      recordedById: ckMgrId,
    },
  });

  await prisma.customerFeedback.create({
    data: {
      customerId: cust1.id,
      branchId: fcRoad.id,
      rating: 5,
      foodQualityRating: 5,
      serviceRating: 5,
      comments: "Softest idlis in Pune and piping hot sambar!",
    },
  });

  await prisma.complaint.create({
    data: {
      complaintNumber: "GI-CMP-261211-01",
      customerId: cust2.id,
      branchId: bhelkenagar.id,
      category: "DELIVERY_DELAY",
      severity: "LOW",
      description: "Sunday takeaway parcel waited 10 minutes due to morning crowd.",
      status: "RESOLVED",
      assignedToId: ownerId,
      resolutionNotes: "Apologized and added 50 bonus loyalty points.",
      resolvedAt: now,
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: ownerId,
      userEmail: "owner@gurujiidli.in",
      roleName: "Super Admin / Owner",
      module: "SYSTEM",
      action: "SEED",
      entityType: "Database",
      entityId: "INITIAL",
      summary: "Seeded Guruji Idli ERP with 1k weekday / 4k weekend idli volume across FC Road, Navsahyadri Kothrud & Bhelkenagar Kothrud.",
    },
  });

  console.log("Guruji Idli ERP profitable dataset seeded successfully!");
}

main()
  .catch((e) => {
    console.error("Seed error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
