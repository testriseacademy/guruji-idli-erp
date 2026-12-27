# Phase 2: System Architecture — Guruji Idli ERP

## 1. Application Architecture

Guruji Idli ERP uses a unified, production-grade **Next.js App Router + TypeScript + Prisma + PostgreSQL** full-stack architecture:

- **Presentation Layer**: React + Tailwind CSS + Lucide Icons + Recharts responsive SaaS UI with left sidebar navigation, top context bar (notifications, active branch filter, quick actions, user menu), modal/drawer workflows, and searchable paginated data tables.
- **API & Domain Service Layer**: Next.js Route Handlers (`/api/**`) backed by Zod input validation, JWT/HttpOnly cookie session authentication (`jose`), granular RBAC permission guards, branch isolation enforcement, and atomic `prisma.$transaction` domain services.
- **Persistence Layer**: PostgreSQL 14 relational database managed by Prisma ORM with strict Primary Keys, Foreign Keys, Composite Indexes, Decimal monetary/quantity precision, and immutable `AuditLog` + `StockMovement` + `LedgerTransaction` trails.
- **Export & Document Layer**: Server/client generation of Excel (`.xlsx` via ExcelJS), CSV (`.csv`), and PDF (`.pdf` via jsPDF + AutoTable) for reports, GST Tax Invoices, Purchase Orders, and Dispatch Challans.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    Branch ||--o{ User : "assigned to"
    Role ||--o{ RolePermission : "grants"
    Role ||--o{ User : "assigned to"
    Branch ||--o{ InventoryBatch : "holds"
    Branch ||--o{ PurchaseOrder : "receives at"
    Supplier ||--o{ PurchaseOrder : "fulfills"
    PurchaseOrder ||--o{ PurchaseOrderItem : "contains"
    PurchaseOrder ||--o{ GoodsReceipt : "received via"
    RawMaterial ||--o{ PurchaseOrderItem : "ordered in"
    RawMaterial ||--o{ RecipeIngredient : "used in"
    Product ||--o{ Recipe : "defined by"
    Recipe ||--o{ RecipeIngredient : "requires"
    Recipe ||--o{ ProductionBatch : "produces"
    ProductionBatch ||--o{ FermentationRecord : "tracks"
    Branch ||--o{ BranchStockRequest : "requests"
    BranchStockRequest ||--o{ DispatchChallan : "dispatched by"
    DispatchChallan ||--o{ BranchGoodsReceipt : "confirmed by"
    Branch ||--o{ SalesOrder : "sells at"
    Customer ||--o{ SalesOrder : "places"
    SalesOrder ||--o{ SalesOrderItem : "includes"
    SalesOrder ||--o{ Payment : "settled by"
    Branch ||--o{ DailyReconciliation : "reconciles"
    Branch ||--o{ Expense : "incurs"
    Branch ||--o{ Employee : "employs"
    Employee ||--o{ AttendanceRecord : "logs"
    Employee ||--o{ LeaveRequest : "requests"
    Employee ||--o{ PayrollRecord : "paid via"
    Branch ||--o{ QualityCheck : "inspects"
```

---

## 3. Role & Permission Matrix (11 Roles x 6 Actions)

Actions: **V** = View, **C** = Create, **E** = Edit, **D** = Delete/Void, **A** = Approve, **X** = Export.
Scope: **ALL** = All Branches + Central Kitchen, **OWN** = Assigned Branch Only, **CK** = Central Kitchen Only.

| Role | Scope | Dashboard | Purchase | Inventory | Production | Branch-CK | POS/Sales | Reconcil. | Finance | HR | CRM | Quality | Branches | Reports | RBAC/Audit |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1. Super Admin / Owner | ALL | V,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,C,E,D,A,X | V,X | V,C,E,D,A,X |
| 2. Admin | ALL | V,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | V,C,E,X | V,X | V,C,E,X |
| 3. Branch Manager | OWN | V,X | V,C | V,C,E | - | V,C,A | V,C,E,X | V,C,E,A,X | V,C,X | V,C,E,A | V,C,E,X | V,C,E | V | V,X | - |
| 4. Purchase Manager | ALL | V | V,C,E,A,X | V | - | - | - | - | V | - | - | V,C | V | V,X | - |
| 5. Central Kitchen Mgr | CK | V,X | V,C | V,C,E,A,X | V,C,E,A,X | V,C,E,A,X | - | - | - | V | - | V,C,E,A,X | V | V,X | - |
| 6. Production Staff | CK | V | - | V | V,C,E | V | - | - | - | - | - | V,C | - | V | - |
| 7. Inventory Manager | ALL | V,X | V,C | V,C,E,A,X | V | V,C,E | - | V,X | - | - | - | V,C | V | V,X | - |
| 8. Accountant | ALL | V,X | V,C,E,A,X | V,X | V | - | V,X | V,X | V,C,E,A,X | V,A,X | - | - | V | V,X | V |
| 9. HR Manager | ALL | V | - | - | - | - | - | - | V | V,C,E,A,X | - | - | V | V,X | - |
| 10. Billing Staff | OWN | V | - | V | - | - | V,C,X | V | - | - | V,C,E | - | - | V | - |
| 11. Delivery / Dispatch | ALL | V | - | V | - | V,C,E | - | - | - | - | - | V | - | V | - |

*Permissions are stored dynamically in `RolePermission` and editable by Super Admin / Admin in Settings -> Roles & Permissions.*

---

## 4. API Route Architecture

| Namespace | Endpoints | Responsibilities |
|---|---|---|
| `/api/auth` | `login`, `logout`, `me` | Bcrypt verification, JWT cookie issuance, active user/role/branch profile |
| `/api/dashboard` | `GET /api/dashboard` | Live 11 KPIs, branch sales chart, revenue vs expense trend, low-stock & expiry alerts |
| `/api/purchase` | `suppliers`, `materials`, `requests`, `orders`, `receipts`, `payments`, `returns` | Complete procurement cycle, auto low-stock PR, GRN inventory credit + payable |
| `/api/inventory` | `batches`, `movements`, `wastage`, `transfers`, `verifications` | Real-time stock, batch/expiry tracking, transfers, physical count reconciliation |
| `/api/production` | `recipes`, `batches`, `fermentation` | Recipe BOM calculation, atomic RM deduction + FG creation, prep time & QC |
| `/api/branch-kitchen` | `requests`, `dispatches`, `receipts` | 5-stage Branch -> CK -> Production/Packing -> Dispatch Challan -> Branch GRN |
| `/api/sales` | `orders`, `invoices`, `payments` | Counter & online POS billing, GST tax split, atomic stock deduct, loyalty points |
| `/api/reconciliation` | `GET`, `POST` | Opening + Received - Sales Consumption - Wastage = Expected vs Actual closing stock |
| `/api/finance` | `overview`, `expenses`, `ledger`, `gst-config` | P&L, cash flow, daily cash summary, utility/rent/other expenses, GST slabs |
| `/api/hr` | `employees`, `shifts`, `attendance`, `leaves`, `payroll` | Employee ID generation, attendance/leave proration, overtime, payroll disbursement |
| `/api/crm` | `customers`, `feedback`, `complaints`, `offers`, `campaigns` | Loyalty ledger, complaint lifecycle, consent-enforced campaign dispatch |
| `/api/quality` | `checks`, `temperatures`, `cleaning`, `equipment` | Hygiene, RM QC, fermentation, storage temp, cleaning & equipment maintenance |
| `/api/branches` | `GET`, `POST`, `PATCH` | Central Kitchen & Outlets management, comparative branch KPIs |
| `/api/reports` | `GET /api/reports?type=...&format=json|csv|xlsx|pdf` | All 17 reports with Date Range, Branch, Product, Category filters & multi-format export |
| `/api/settings` | `roles`, `audit-logs`, `uploads` | Dynamic RBAC matrix editing, immutable audit trail, invoice file upload/download |

---

## 5. Module-Wise Development Plan

1. **Foundation**: Isolated PostgreSQL 14 dev setup, Prisma schema + migrations + seed data, JWT auth, RBAC + branch-isolation middleware.
2. **Core Supply Chain**: Purchase Management -> Inventory Management -> Production Management -> Branch-to-Central-Kitchen Dispatch.
3. **Retail & Finance**: Sales/POS Billing (GST) -> Daily Branch Reconciliation -> Finance & Accounting.
4. **People, Quality & Growth**: Employee & HR Payroll -> CRM (Consent-Gated) -> Quality & Food Safety -> Multi-Branch Command Center.
5. **Analytics, Testing & Verification**: 17 Reports + Excel/CSV/PDF Exports -> Automated Integration Test Suite -> Live Browser Verification -> Production Docs.
