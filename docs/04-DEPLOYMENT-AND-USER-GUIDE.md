# Phase 5: Deployment, Admin Setup & User Guide — Guruji Idli ERP

## 1. Environment Configuration

Copy `.env.example` to `.env` and configure production values:

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/guruji_idli_erp?schema=public"
JWT_SECRET="generate-a-64-character-cryptographically-random-hex-secret"
COMPANY_LEGAL_NAME="Guruji Idli Foods Pvt. Ltd."
COMPANY_DEFAULT_GSTIN="27AABCG1234F1Z5"
COMPANY_STATE_CODE="27"
UPLOAD_DIR="./uploads"
```

> **Local Development Cluster Note**: A project-isolated PostgreSQL 14 development cluster can be started/stopped via `npm run db:start` and `npm run db:stop` (uses `.pgdata/` on port `5433`). For Supabase or an existing PostgreSQL server on port `5432`, update `DATABASE_URL` in `.env` directly.

---

## 2. Production Deployment Steps

```powershell
# 1. Install dependencies
npm ci

# 2. Generate Prisma Client & deploy database schema
npx prisma generate
npx prisma db push

# 3. Seed initial RBAC roles, Central Kitchen, Outlets & Masters
npm run db:seed

# 4. Build optimized Next.js production bundle
npm run build

# 5. Start production server
npm run start
```

### Post-Deployment Admin Setup Checklist
1. Sign in as **Super Admin / Owner** (`owner@gurujiidli.in`, initial seeded password `Guruji@2026`).
2. **Immediately change passwords** or create real user accounts in **RBAC & Audit Logs -> ERP Users**.
3. Open **Finance & GST -> Configurable GST Slabs** and review GST rates with your **Chartered Accountant (CA)** before issuing live production tax invoices.
4. Review **Multi-Branch** settings (GSTIN, State Code, branch manager assignments).
5. Review **Central Kitchen Prod. -> Standardized Recipes** to finalize exact batch ratios for Idli Batter, Chutney, Sambar, and retail packaging.

---

## 3. Seeded Role Accounts (11 RBAC Roles)

| Role | Email | Branch Scope |
|---|---|---|
| Mandar Sir (Super Admin / Owner) | `owner@gurujiidli.in` | All Branches |
| Admin | `admin@gurujiidli.in` | All Branches |
| Branch Manager (FC Road) | `fcroad.mgr@gurujiidli.in` | FC Road Only |
| Branch Manager (Navsahyadri Kothrud) | `kothrud.mgr@gurujiidli.in` | Navsahyadri Kothrud Only |
| Purchase Manager | `purchase@gurujiidli.in` | All Branches |
| Central Kitchen Manager | `ck.mgr@gurujiidli.in` | Central Kitchen |
| Production Staff | `prod@gurujiidli.in` | Central Kitchen |
| Inventory Manager | `inventory@gurujiidli.in` | All Branches |
| Accountant | `accounts@gurujiidli.in` | All Branches |
| HR Manager | `hr@gurujiidli.in` | All Branches |
| Billing Staff (FC Road) | `billing.fc@gurujiidli.in` | FC Road Outlet Only |
| Delivery / Dispatch Staff | `dispatch@gurujiidli.in` | Dispatch & Delivery |

---

## 4. End-to-End Operational User Guide

1. **Procurement (`/purchase`)**: Monitor automatic Low Stock Alerts -> click **Scan Low Stock & Create PR** -> convert PR to **Purchase Order** -> Approve PO -> **Receive GRN** (upload supplier invoice PDF/image & verify QC/Qty) -> Raw Material stock & Supplier Payable update automatically -> record **Supplier Payments** or **Purchase Returns**.
2. **Central Kitchen Production (`/production`)**: Define **Standardized Recipes** -> open **New Production Batch** to scale ingredients dynamically with live CK stock verification -> track **Prep Time**, **Batter Fermentation**, **Packaging**, and **QC** -> Raw Materials deduct & Finished Goods batch adds automatically.
3. **Branch <-> Central Kitchen (`/branch-kitchen`)**: Outlets submit **Branch Stock Requests** -> CK Manager approves -> Kitchen marks **Packed** -> Dispatch Staff creates **Dispatch Challan** with Vehicle/Driver details (deducts CK stock) -> Branch confirms **Branch Goods Receipt** recording good/damaged/missing quantities (credits Branch stock).
4. **POS & GST Billing (`/pos`)**: Select Counter or Online channel (Swiggy/Zomato/Direct), pick items, link customer & redeem/earn loyalty points, choose Cash/UPI/Card/Bank, generate printable GST Invoice (CGST+SGST or IGST) -> Branch stock & Finance income update automatically.
5. **Daily Reconciliation (`/reconciliation`)**: At end-of-day per outlet, verify `Opening + Received - Sold - Wastage = Expected Closing` against **Actual Physical Stock** to detect variances.
6. **Finance & HR (`/finance`, `/hr`)**: Track Rent, Electricity, Water & miscellaneous bills, review Cash Flow & P&L, manage Employee attendance/shifts/leaves/overtime, and calculate attendance-linked Payroll.
7. **CRM & Quality (`/crm`, `/quality`)**: Manage Loyalty, Feedback, Complaints, consent-enforced WhatsApp/SMS campaigns, Hygiene Checklists, Fridge/Cold Room Temperature logs, Cleaning schedules & Equipment maintenance.
8. **Reports (`/reports`)**: Run all 17 operational & financial reports filtered by Date Range, Branch, Product, and Category, and export directly to **Excel (.xlsx)**, **CSV**, or **PDF**.
