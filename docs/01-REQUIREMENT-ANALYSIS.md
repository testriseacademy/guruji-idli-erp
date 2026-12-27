# Phase 1: Requirement Analysis — Guruji Idli ERP

## 1. Source Priorities & Traceability Basis

This analysis integrates:
1. **Primary Handwritten Client Requirement Documents** (`Requirement/Guruji idle req 1.jpg`, `2.jpg`, `3.jpeg`, `4.jpeg`) — terminology and workflows from these sheets take top precedence.
2. **Master ERP Specification** — expands the handwritten notes into 11 interconnected modules, Role-Based Access Control (RBAC), GST accounting compliance, Multi-Branch isolation, and Security controls.
3. **Finalized Scope**: Client confirmed the 4 images inside `Requirement/` constitute the complete handwritten requirement set. Core operational defaults (recipes, GST slabs, packaging units, roles, alerts) are database-driven and editable from the ERP UI.

---

## 2. Transcription of Handwritten Requirement Documents

### Document 1 (`Guruji idle req 1.jpg`)
- **Title**: ERP For Guruji Idli
- **1. Introduction**:
  - A: Purchasing raw material (e.g., Rice, Dal)
  - B: Managing stock of Raw Material
  - C: Preparing Idli Batter & other food Products
  - D: Managing Kitchen Operations
  - E: Taking Branch Order
  - F: Generating Bills & Accepting Payments
  - G: Managing Employee & salary
  - H: Tracking daily Sales & Expenses
  - I: Maintaining Accounts & Financial Reports
- **2. Business Profile of Guruji Idli**:
  1. Purchase -> Raw Material Procurement
  2. Inventory -> Stock & Waste management
  3. Production -> Idli Batter & more
  4. Sales -> Counter & online order
  5. Billing -> GST invoices & Payment
  6. Employee -> Attendance & Payroll
  7. Finance -> Income expenses & Profit
  8. Customer Management -> Feedback & Loyalty
  9. Management -> Business Performance Report

*(Note: Left margin preview of an adjacent unsubmitted page shows `Fridge`, `(Rest)`, `...ndli`, `1 kg`, indicating future recipe/storage detail pages.)*

### Document 2 (`Guruji idle req 2.jpg`)
- **3. Main Modules of Guruji Idli ERP**:
  - **(A) Module 1 — Purchase Management**:
    - Manager checks available stock
    - System identifies materials below minimum stock level
    - Purchase request is generated
    - Select the supplier
    - Purchase order is created
    - Material received from supplier
    - Verify Quality & Quantity
    - System updates inventory automatically
    - Supplier invoice is recorded for payment
  - **(B) Module 2 — Inventory Management**:
    - Real time stock update
    - Minimum stock alert
    - Expiry date tracking
    - Batchwise inventory tracking
    - Daily wastage record
    - Stock transfer between outlets
    - Physical stock verification
  - **(C) Module 3 — Production Management**:
    - Recipe management
    - Ingredient quantity calculation
    - Production planning
    - Batch no. generation
    - Prep. time tracking *(explicit handwritten requirement)*
    - Food Quality Control
    - Production wastage tracking
    - Finished product availability
  - **(D) Module 4 — Branch to Central Kitchen (Sale & Order Management)** (Flowchart):
    - Stage 1: **Branch Outlet** `(Daily Sales stock & order Requirement)`
    - Stage 2: **Central Kitchen Order Management** `(Receive, verify & Approve Branch Order)`
    - Stage 3: **Production & Packaging** `(Production Planning, Preparation & Packing)`
    - Stage 4: **Dispatch & Delivery** `(Dispatch challan, vehicle & delivery confirmation)`

### Document 3 (`Guruji idle req 3.jpeg`)
- **Module 4 Flowchart Continuation (Stage 5)**:
  - **Branch Stock & Sales Reconciliation** `(Goods Receive, stock update & sales reporting)` *(Broken out as Module 5 in the Master Prompt)*
- **Module 5 (E) — Finance & Accounting Management**:
  - Daily sales recording, Purchase expenses recording, Supplier payment, Employee salary payment, Electricity & water bills, Rent payment, GST related accounting, Profit & loss statement, Cash flow management.
- **Module 6 (F) — Employee Management & H.R**:
  - Employee registration, Attendance management, Shifts scheduling, Leave management, Salary calculation & overtime tracking, Employee performance report, Payroll record.
- **Module 7 (G) — Customer Relationship Management**:
  - Customer feedback, Complaint management, Loyalty points, Special offers, Customer preferences, Promotional message & consent.
- **Module 8 (H) — Quality & Food Safety Management**:
  - Raw material quality, Food preparation hygiene, Batter fermentation record, Food storage temp, Cleaning schedule, Equipment maintenance, Expiry date & food waste, Supplier quality.
- **Module 9 (I) — Multi Branch Management**:
  - Centralised sales monitoring, Branch wise stock tracking, Branch wise profit comparison, Centralised purchasing, Easier management of outlets, Standardised recipes.

### Document 4 (`Guruji idle req 4.jpeg`)
- **Module 10 (I/J) — Reporting & Analysis**:
  1. Daily Sales Report -> Track Daily Revenue
  2. Monthly Sales Report -> Compare Monthly Performance
  3. Inventory Report -> Check Available Stock
  4. Purchase Report -> Monitor Purchase
  5. Wastage Report -> Identify Food Wastage
  6. Employee Report -> Track Attendance
  7. Profit & Loss Report -> Measure Profitability
  8. Product Sales Report -> Identify Best Selling Product

---

## 3. Integrated End-to-End Business Workflow

```text
Supplier Master
  -> Low Stock Alert (< minStockLevel)
  -> Purchase Request (PR)
  -> Supplier Selection & Purchase Order (PO)
  -> Goods Receipt Note (GRN: Verify Quality & Qty + Supplier Invoice Upload)
  -> Raw Material Inventory Batch (+StockMovement, +SupplierPayable, +QualityCheck)
  -> Production Planning & Recipe Calculation
  -> Production Batch (Prep Time, Fermentation Record, QC, Packaging)
       - Atomic Deduct: Raw Material Batches
       - Atomic Add: Finished Goods Batches (+Wastage & Production Cost)
  -> Branch Stock Request (Branch Outlet Daily Requirement)
  -> Central Kitchen Verification & Approval
  -> Dispatch Challan (Vehicle / Driver / Dispatched Qty)
  -> Branch Goods Receipt (Verified / Damaged / Missing Qty + Delivery Confirmation)
  -> Branch Inventory Updated
  -> Counter & Online Sales / Billing (GST Invoice CGST/SGST/IGST + Cash/UPI/Bank/Card)
       - Atomic Deduct: Branch Stock + Loyalty Points + Finance Income Entry
  -> Daily Branch Stock & Sales Reconciliation
       - Opening + Received - Consumption - Wastage = Expected vs Physical Actual -> Variance
  -> Finance Ledger, P&L, Cash Flow, HR Payroll & Multi-Branch Analytics
```

---

## 4. Module Dependencies Matrix

| Module | Depends On | Triggers / Feeds |
|---|---|---|
| 1. Purchase Management | Suppliers, Raw Materials, Inventory Alerts, Branches | Inventory (GRN batch credit), Quality (RM QC), Finance (Payables/Expenses) |
| 2. Inventory Management | Locations (CK & Branches), Raw Materials, Finished Products | Purchase Alerts, Production Stock Check, Dispatch Availability, POS Stock Check |
| 3. Production Management | Recipes, Raw Material Inventory, Quality/Fermentation | Finished Goods Inventory, Wastage, Production Costing, Branch Order Fulfillment |
| 4. Branch to Central Kitchen | Branch Stock Requests, Central Kitchen Finished Stock | Dispatch Challan, CK Stock Deduction, Branch GRN Stock Credit, Inter-branch Transfer History |
| 5. Sales, Billing & Reconciliation | Branch Inventory, Menu Products, Tax Config, CRM Customers | Stock Consumption, Finance Sales Revenue & GST Summary, Loyalty Points, Daily Reconciliation |
| 6. Finance & Accounting | Sales Invoices, Purchase Invoices, Payroll, Expense Categories | P&L Statement, Cash Flow, Outstanding Payables, Daily Cash Summary, Branch Financial Reports |
| 7. Employee & HR | Branches, Departments, Shifts | Attendance, Leave, Overtime, Payroll Expense -> Finance |
| 8. CRM | Sales Invoices, Customers | Loyalty Redemptions, Feedback, Complaints, Consent-Checked Campaign Queue |
| 9. Quality & Food Safety | Suppliers, Raw Materials, Production Batches, Equipment | Batch QC Hold/Pass Status, Supplier Quality Score, Hygiene/Temp/Cleaning Logs |
| 10. Multi-Branch Management | All Branches/CK, Users, RBAC | Branch Data Isolation, Consolidated & Comparative Analytics |
| 11. Reporting & Analytics | All Transactional Modules | 17 Operational & Financial Reports + Excel/CSV/PDF Exports |

---

## 5. Missing Information, Assumptions & Pending Clarifications

> [!IMPORTANT]
> The following items are intentionally implemented with **safe, configurable, reversible defaults** and must be confirmed with the client / Chartered Accountant before production go-live.

### Pending Client Clarifications
1. **Additional Requirement Pages**: Left margin of `Guruji idle req 1.jpg` suggests additional handwritten sheets (possibly detailed recipes/packaging weights like `1 kg`, `Fridge`). Future pages will be imported into configurable Recipe & Product Masters.
2. **Exact Standardized Recipes & BOM Mapping**: Exact Rice/Urad Dal/Poha/Salt ratios per batch of Idli Batter and exact batter consumption per counter menu item (e.g., 1 Plate Idli vs 1 kg Retail Batter) need client sign-off. *Default*: Editable Recipe Master with yield quantity, prep time target, and ingredient lines; POS items map to finished products or recipe-linked stock consumption.
3. **Production Packaging SKUs**: Whether Central Kitchen dispatches bulk batter cans (e.g., 10 kg/20 kg) or pre-packed retail pouches (500g/1kg). *Default*: Configurable `unit` and `packSize` per product.
4. **Online Ordering Channels**: Whether Zomato/Swiggy/ONDC API webhooks or manual online order entry at counter is required initially. *Default*: Order Source (`COUNTER`, `ONLINE_SWIGGY`, `ONLINE_ZOMATO`, `DIRECT_APP`) supported in POS & Sales with webhook-ready service hooks.
5. **WhatsApp / SMS Gateway Provider**: Provider choice (Gupshup, Interakt, Twilio, Meta Cloud API) and DLT template IDs for India SMS. *Default*: Integration-ready queue table strictly enforcing `marketingConsent = true`.
6. **Invoice File Storage**: Local server disk vs AWS S3 / Supabase Storage for Purchase Invoice & Expense receipts. *Default*: Authenticated local storage adapter (`./uploads`) replaceable by S3/Supabase env config.
7. **Payroll Statutory Rules**: Exact overtime multiplier (1.5x vs 2x), paid leave monthly accrual, PF/ESIC/Professional Tax applicability per branch/state. *Default*: Configurable per-employee daily/monthly pay + overtime rate + attendance/approved-leave proration + editable deduction field.

### Chartered Accountant (CA) Verification Checklist (GST & Accounting)
1. **GST Classification**: Confirm 5% GST (no ITC) for restaurant dine-in/takeaway vs 5%/18% with ITC for packaged/branded batter sold retail.
2. **Input Tax Credit (ITC) Segregation**: Confirm whether input GST from Raw Material purchases can be offset against output GST under Guruji Idli's GST registration structure.
3. **GSTIN Structure**: Single state GSTIN covering multiple branches vs separate GSTINs per state (requiring IGST on inter-state transfers).
4. **Invoice Series & Credit/Debit Notes**: Confirm GST-compliant sequential invoice numbering and formal credit note issuance for Purchase Returns / Sales Reversals instead of destructive deletes.
5. **Inventory Valuation Policy**: Confirm FIFO vs Weighted Average Cost for closing stock valuation in Financial Statements.

---

## 6. Requirement Traceability Matrix (RTM)

| Req ID | Source | Requirement Summary | ERP Module | Schema / Route Mapping |
|---|---|---|---|---|
| REQ-01 | Img 1,2 | Raw material master, min stock alerts, PR, supplier select, PO, GRN QC/Qty, invoice, payments, returns | M1 Purchase | `Supplier`, `RawMaterial`, `PurchaseRequest`, `PurchaseOrder`, `GoodsReceipt`, `SupplierPayment`, `PurchaseReturn` -> `/purchase` |
| REQ-02 | Img 1,2 | Real-time stock (CK & branches), batch/expiry tracking, wastage, inter-outlet transfers, physical verification, valuation | M2 Inventory | `InventoryBatch`, `StockMovement`, `WastageRecord`, `StockTransfer`, `StockVerification` -> `/inventory` |
| REQ-03 | Img 2 | Recipes, ingredient calc, production plan, batch no., prep time tracking, fermentation, QC, packaging, cost, atomic RM->FG | M3 Production | `Recipe`, `RecipeIngredient`, `ProductionBatch`, `FermentationRecord` -> `/production` |
| REQ-04 | Img 2,3 | Branch daily requirement -> Request -> CK verify/approve -> Production & packing -> Dispatch challan/vehicle -> Branch GRN | M4 Branch-CK | `BranchStockRequest`, `DispatchChallan`, `BranchGoodsReceipt` -> `/branch-kitchen` |
| REQ-05 | Img 1,3 | Counter & online orders, GST invoices, Cash/UPI/Bank, daily Opening+Rec-Cons-Waste=Expected vs Actual reconciliation | M5 POS & Reconcil. | `SalesOrder`, `SalesOrderItem`, `Payment`, `DailyReconciliation` -> `/pos`, `/reconciliation` |
| REQ-06 | Img 1,3 | Sales/Purchase/Salary/Rent/Electricity/Water expenses, GST config (CGST/SGST/IGST), Cash flow, P&L, branch finance | M6 Finance | `Expense`, `LedgerTransaction`, `TaxConfig`, `BankCashSummary` -> `/finance` |
| REQ-07 | Img 1,3 | Employee ID, profile, branch, shifts, attendance, leaves, overtime, attendance-linked payroll, performance | M7 HR & Payroll | `Employee`, `ShiftSchedule`, `AttendanceRecord`, `LeaveRequest`, `PayrollRecord` -> `/hr` |
| REQ-08 | Img 1,3 | Customer profile, purchase history, loyalty, feedback, complaints, offers, preferences, consent-gated promo messages | M8 CRM | `Customer`, `CustomerFeedback`, `Complaint`, `SpecialOffer`, `PromotionalCampaignLog` -> `/crm` |
| REQ-09 | Img 3 | RM quality, food hygiene, fermentation, storage temp, cleaning schedule, equipment maintenance, expiry/waste, supplier QC | M9 Quality | `QualityCheck`, `StorageTemperatureLog`, `CleaningSchedule`, `EquipmentMaintenance` -> `/quality` |
| REQ-10 | Img 1,3 | Multi-branch centralized monitoring, branch-isolated access, profit & stock comparison, standardized recipes | M10 Multi-Branch | `Branch` (`CENTRAL_KITCHEN` / `OUTLET`), RBAC + Branch Isolation Middleware -> `/branches` |
| REQ-11 | Img 4 | 8 core handwritten reports + 9 additional reports, filters, Excel/CSV/PDF exports | M11 Reporting | `/reports` + `/api/reports/[type]` + Excel/CSV/PDF export engine |
| REQ-12 | Prompt | 11 User Roles, 6 Granular Permissions, Password Hash, Audit Logs, No Destructive Financial Deletes | Security & RBAC | `User`, `Role`, `RolePermission`, `AuditLog`, Reversal Entries -> `/settings/rbac` |
