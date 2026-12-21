# ChitConnect Architecture & Database ER Diagram

## 1. Architecture Overview

ChitConnect is a modular-monolith multi-organizer Chit Fund Management SaaS platform built for independent organizers in Telangana, India.

- **Two Business Roles Only**: `ADMIN` (organizer/foreman) and `CUSTOMER` (subscriber). No Staff or Collection Agent roles exist anywhere in the schema, APIs, or UI.
- **Strict Multi-Tenant Isolation**: Every tenant-owned record carries `tenant_id`. The active tenant is resolved server-side from verified membership (`tenant_users`), never trusted blindly from client parameters.
- **Shared Customer Identity**: A single `users` record may participate in chit groups across multiple organizations (`customer_profiles` unique per `(tenant_id, user_id)`).
- **Double-Entry Financial Integrity**: Every payment, reversal, payout, and expense posts balanced Debit/Credit lines (`Total Debit == Total Credit`). Financial transactions are never hard-deleted.
- **Dual Runtime Delivery**:
  1. **Live Interactive Full-Stack Preview (`server.ts` + `src/`)**: Express + React + TypeScript serving `/api/v1/*` with persistent JSON storage using exact integer paise math, scrypt password hashing, HMAC JWT + refresh rotation, Razorpay sandbox webhook HMAC verification, and real CSV exports.
  2. **Enterprise Java 21 Companion Stack (`backend/` + `deployment/`)**: Maven Spring Boot 3.3.5 project, Flyway MySQL 8 migration (`V1__init_schema.sql`), `DECIMAL(19,2)`, Docker Compose, and Nginx reverse proxy.

## 2. Database ER Diagram

```mermaid
erDiagram
    USERS ||--o{ TENANT_USERS : belongs_to
    TENANTS ||--o{ TENANT_USERS : has_members
    TENANTS ||--|| TENANT_SETTINGS : configures
    TENANTS ||--o{ CUSTOMER_PROFILES : manages
    USERS ||--o{ CUSTOMER_PROFILES : identifies
    CUSTOMER_PROFILES ||--o{ NOMINEES : nominates
    CUSTOMER_PROFILES ||--o{ KYC_DOCUMENTS : verifies
    TENANTS ||--o{ CHIT_PRODUCTS : defines
    TENANTS ||--o{ CHIT_GROUPS : operates
    CHIT_GROUPS ||--o{ CHIT_MEMBERS : enrolls
    CUSTOMER_PROFILES ||--o{ CHIT_MEMBERS : holds_ticket
    CHIT_GROUPS ||--o{ INSTALLMENT_PERIODS : schedules
    INSTALLMENT_PERIODS ||--o{ MEMBER_INSTALLMENTS : bills
    CHIT_MEMBERS ||--o{ MEMBER_INSTALLMENTS : owes
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
    MEMBER_INSTALLMENTS ||--o{ PAYMENT_ALLOCATIONS : receives
    PAYMENTS ||--o| RECEIPTS : generates
    PAYMENTS ||--o| CASH_COLLECTIONS : records_cash
    CHIT_GROUPS ||--o{ MONTHLY_DRAWS : conducts
    MONTHLY_DRAWS ||--o| DRAW_RESULTS : selects_winner
    MONTHLY_DRAWS ||--o| PAYOUTS : stages
    PAYOUTS ||--o| PAYOUT_TRANSACTIONS : disburses
    TENANTS ||--o{ ACCOUNTS : owns_coa
    TENANTS ||--o{ JOURNAL_ENTRIES : posts
    JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : balances
    ACCOUNTS ||--o{ JOURNAL_LINES : classifies
    TENANTS ||--o{ EXPENSES : incurs
    SUBSCRIPTION_PLANS ||--o{ SUBSCRIPTIONS : bills
    TENANTS ||--o| SUBSCRIPTIONS : subscribes
    TENANTS ||--o{ AUDIT_LOGS : records
```

## 3. Windows CMD Setup & Execution Commands

### Run the Live Web + Express Preview Locally
```cmd
npm install
npm run dev
npm run test:backend
```

### Run the Java 21 Spring Boot + MySQL 8 Stack (Docker)
```cmd
copy .env.example .env
docker compose -f deployment\docker-compose.yml up --build -d
```

### Backup & Recovery (MySQL 8)
```cmd
docker exec -t chitconnect-mysql-1 mysqldump -u root -p chitconnect > backup_chitconnect.sql
docker exec -i chitconnect-mysql-1 mysql -u root -p chitconnect < backup_chitconnect.sql
```

## 4. Regulatory Compliance Notice (Telangana, India)

ChitConnect provides workflow scaffolding aligned with the **Chit Funds Act, 1982** and applicable **Telangana Chit Fund Rules** (Foreman registration, Prior Sanction Order, Section 20 bank FD security, masked KYC/AML workflows, and financial retention). This software does **not** guarantee legal compliance. Live monetary operations remain disabled (`operations_enabled = false`) until verified by qualified legal counsel, a chartered accountant, and the appropriate Chit Registrar.
