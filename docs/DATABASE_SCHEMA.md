# My Nursery Database Schema

## Source of truth and compatibility

`schema.sql` is the canonical runtime schema. The application uses one
`mysql2/promise` connection pool configured through `DB_HOST`, `DB_PORT`,
`DB_DATABASE`, `DB_USERNAME`, and `DB_PASSWORD`. Tables use InnoDB and
`utf8mb4`; schema changes are applied by the versioned, forward-only migrations
in `server/migrations.ts` and recorded in `schema_migrations`.

The documented target is MySQL 8.0.16 or later. The current development
environment has also exercised startup and migrations on MariaDB 10.4.32; this
is a compatibility observation, not a replacement for MySQL certification.
The application does not configure a database timezone. Store business dates as
ISO `YYYY-MM-DD` values and keep database/server timezone settings consistent
for `DATETIME` timestamps.

## Entity groups

The runtime schema contains 67 tables:

| Area | Tables |
| --- | --- |
| Tenant and access | `nurseries`, `users`, `nursery_memberships`, `nursery_settings` |
| Catalog and inventory | `categories`, `products`, `suppliers`, `inventory_batches`, `stock_transactions`, `stock_adjustments` |
| Purchasing and seed packets | `purchases`, `purchase_items`, `purchase_payments`, `purchase_returns`, `seed_packet_configurations`, `seed_packet_lots`, `seed_packet_transactions` |
| Production and materials | `production_batches`, `production_inputs`, `batch_activities`, `units`, `unit_conversions`, `tray_capacity_mappings` |
| Labour and expenses | `labour`, `labour_entries`, `labour_payments`, `expense_categories`, `expenses` |
| Farmers and sales | `farmers`, `farmer_crops`, `sales`, `sale_items`, `payments`, `sales_returns`, `reminders`, `follow_up_logs`, `notifications` |
| Bookings | `bookings`, `booking_items`, `booking_item_allocations`, `booking_payments`, `booking_deliveries`, `booking_refunds` |
| Tasks | `tasks`, `task_comments`, `task_activity`, `task_attachments` |
| HR, attendance, and payroll | `biometric_devices`, `biometric_device_mappings`, `attendance_imports`, `attendance_sync_logs`, `salary_profiles`, `attendance_logs`, `attendance_summary`, `salary_records`, `salary_payments`, `salary_profile_history`, `attendance_periods` |
| Operations and audit | `audit_logs`, `backups`, `code_sequences`, `installation_meta`, `schema_migrations`, `update_history` |
| Publisher licensing | `publisher_customers`, `publisher_licenses`, `publisher_software_versions` |

`nurseries` is the tenant root. Tenant-owned operational records carry a
`nursery_id`; request authorization verifies the active user's membership and
derives the tenant from the signed session rather than accepting a
client-provided tenant identifier. Publisher tables are for the separate
publisher/license-management tool.

## Key relationships and invariants

- `users.nursery_id` retains the account's primary/legacy nursery. A Super Admin
  has a `NULL` nursery. `nursery_memberships` grants an account access to each
  nursery independently, with an `owner`, `manager`, or `staff` role. The active
  membership is checked on every tenant request, so an owner can switch only
  among assigned nurseries while managers and staff remain limited to theirs.
- Catalog, purchasing, inventory, production, sales, farmers, bookings, tasks,
  and expenses are scoped to a nursery. Their foreign keys connect records to
  their owning catalog, supplier, purchase, batch, farmer, sale, or booking.
- Seed packet configurations define the seed variety and packet weight/count
  ratio. Purchase lots retain packet-specific stock and transactions record
  seed-count and weight movements.
- Attendance identities are existing `users` (staff) and `labour` records.
  `attendance_logs` references one of those identities and enforces one record
  per worker per date; composite tenant foreign keys prevent cross-nursery
  references.
- `salary_profiles` stores the current monthly/daily rate and policy settings;
  `salary_profile_history` stores auditable changes. Payroll records snapshot
  the applied rate/policy and are unique per worker and month. Attendance
  periods are unique per nursery and month.
- `salary_payments` references a payroll record and has a unique
  `(nursery_id, idempotency_key)` constraint. Similar tenant-scoped idempotency
  constraints protect other supported payment workflows.
- Money columns use fixed-precision `DECIMAL` types. Count and quantity columns
  use integer or fixed-precision decimal types as appropriate; packet ratios
  are calculated from packet weight and seed count rather than manually entered.
- `code_sequences` serializes per-tenant document numbering so concurrent
  purchases, stock movements, invoices, and other generated records cannot
  reuse the same code. Sequence gaps after rolled-back transactions are valid.

## Migration and data-safety notes

- Startup applies migrations after creating any missing runtime schema tables.
  Existing records are preserved; the decimal migration validates values before
  changing floating-point columns and fails instead of silently rounding unsafe
  values.
- Retired messaging tables are not recreated for new installs. If legacy
  messaging tables exist, the forward migration renames them to `legacy_*`
  tables rather than dropping their historical data.
- Do not manually drop tables or reset a customer database. Use reviewed,
  forward-only migrations and take a verified backup before production schema
  changes.
- QA workflow tests use the separate `my_nursery_qa_20261209` database and
  synthetic accounts; they do not target the configured customer database.

## HR/payroll policy boundary

Monthly working days and paid-leave allowance are captured in each salary
profile and snapshotted for generated payroll. Present days, half-days, paid
leave within the configured allowance, overtime, bonuses, deductions, and
advances contribute according to the payroll domain rules. The current schema
does not provide a weekly-off/holiday calendar or a separate leave approval
workflow; these policies must not be inferred from attendance data.
