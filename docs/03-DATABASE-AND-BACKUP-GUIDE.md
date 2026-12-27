# Phase 5: Database & Backup Documentation — Guruji Idli ERP

## 1. Database Engine & Schema Overview

- **Engine**: PostgreSQL 14+ (configured via `DATABASE_URL` in `.env`, compatible with local PostgreSQL, AWS RDS, Railway, Render, and Supabase).
- **ORM**: Prisma ORM (`prisma/schema.prisma`) with strict Foreign Keys, Decimal monetary/quantity precision (`@db.Decimal(14,2)` / `@db.Decimal(12,3)`), Composite Indexes, and ACID transactions (`prisma.$transaction`).

### Key Table Groups
| Domain | Tables |
|---|---|
| Multi-Branch & RBAC | `Branch`, `Role`, `RolePermission`, `User`, `AuditLog` |
| Procurement (Module 1) | `Supplier`, `RawMaterial`, `PurchaseRequest`, `PurchaseRequestItem`, `PurchaseOrder`, `PurchaseOrderItem`, `GoodsReceipt`, `GoodsReceiptItem`, `PurchaseReturn`, `SupplierPayment` |
| Inventory (Module 2) | `Product`, `InventoryBatch`, `StockMovement`, `WastageRecord`, `StockTransfer`, `StockTransferItem`, `StockVerification`, `StockVerificationItem` |
| Production (Module 3) | `Recipe`, `RecipeIngredient`, `ProductionBatch`, `ProductionMaterialUsage`, `FermentationRecord` |
| Branch <-> CK (Module 4) | `BranchStockRequest`, `BranchStockRequestItem`, `DispatchChallan`, `DispatchChallanItem`, `BranchGoodsReceipt`, `BranchGoodsReceiptItem` |
| POS & Reconciliation (Module 5) | `TaxConfig`, `SalesOrder`, `SalesOrderItem`, `Payment`, `DailyReconciliation` |
| Finance & Accounting (Module 6) | `Expense`, `LedgerTransaction` |
| HR & Payroll (Module 7) | `Employee`, `ShiftSchedule`, `AttendanceRecord`, `LeaveRequest`, `PayrollRecord` |
| CRM (Module 8) | `Customer`, `CustomerFeedback`, `Complaint`, `SpecialOffer`, `PromotionalCampaignLog`, `PromotionalCampaignRecipient` |
| Quality & Food Safety (Module 9) | `QualityCheck`, `StorageTemperatureLog`, `CleaningSchedule`, `EquipmentMaintenance` |

---

## 2. Data Integrity & Audit Controls

1. **FEFO / Batch Stock Ledger**: Every stock addition (`creditStock`) or deduction (`debitStockFefo`) executes inside a PostgreSQL transaction, updates `InventoryBatch`, and appends an immutable `StockMovement` record with `balanceAfter`.
2. **No Destructive Financial Deletions**: Sales invoices and recorded expenses use non-destructive reversal workflows (`status = REVERSED` + offsetting `LedgerTransaction` + offsetting `StockMovement`) preserving a complete audit trail.
3. **Immutable Audit Trail**: Logins, approvals, exports, RBAC matrix edits, and operational transactions write structured entries to `AuditLog`.

---

## 3. Database Backup & Restore Strategy

### Automated Daily Backup (Windows Task Scheduler / Cron)
Run `pg_dump` in custom compressed format (`-Fc`) nightly (e.g., 11:30 PM IST):

```powershell
$Date = Get-Date -Format "yyyyMMdd_HHmm"
& "C:\Program Files\PostgreSQL\14\bin\pg_dump.exe" `
  -h 127.0.0.1 -p 5432 -U guruji_app -Fc `
  -f "E:\Backups\guruji_idli_erp_$Date.dump" guruji_idli_erp
```

### Restore Procedure
```powershell
& "C:\Program Files\PostgreSQL\14\bin\pg_restore.exe" `
  -h 127.0.0.1 -p 5432 -U guruji_app -d guruji_idli_erp --clean --if-exists `
  "E:\Backups\guruji_idli_erp_YYYYMMDD_HHMM.dump"
```

### Retention Policy Recommendation
- **Daily automated backups**: Retain 14 days locally + sync encrypted copy to offsite Cloud Storage (S3 / Google Drive / Backblaze).
- **Monthly end-of-month backups**: Retain 7 years for GST & Indian statutory audit compliance.
