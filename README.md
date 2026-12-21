# ChitConnect — Multi-Organizer Chit Fund Management SaaS

Commercial-grade multi-tenant chit fund management platform designed for independent organizers in Telangana, India.

## Business Roles (Strictly Two)
- **ADMIN**: Chit fund organizer managing an isolated workspace (customers, KYC, chit groups, installments, cash collections, online payments, draws, payouts, double-entry accounting, reports, compliance, subscriptions, settings, audit logs).
- **CUSTOMER**: Subscriber accessing enrolled groups, available schemes, installment schedules, online payment checkout, receipts, draw results, payout status, KYC uploads, and notifications.

## Repository Structure
- `frontend/` — React + TypeScript + Tailwind v4 frontend (`index.html`, `src/`)
- `backend/` — Express full-stack API (`backend/server.ts`, `backend/server/*`) and Java 21 + Spring Boot 3.3.5 companion (`backend/pom.xml`, `backend/src/`)
- `database/` — Persistent JSON data store (`database/chitconnect-db.json`) and MySQL 8 Flyway schema (`database/migrations/V1__init_schema.sql`)
- `deployment/` — Docker Compose & Nginx reverse-proxy configuration
- `docs/architecture/ARCHITECTURE_AND_ER.md` — Complete architecture, Mermaid ER diagram, Windows CMD commands, and compliance guide

## Sandbox Demo Workspaces (Live Preview)
- **Admin A (Hyderabad)**: `admin@lakshmichits.in` / `ChitAdmin@2026`
- **Admin B (Warangal — isolated tenant)**: `admin@kakatiyachits.in` / `ChitAdmin@2026`
- **Customer (Enrolled in both organizations)**: `priya.reddy@example.in` / `ChitCust@2026`

## Quick Verification Commands (Windows CMD)
```cmd
npm install
npm run test:backend
npm run lint
npm run build
```

> **Note**: Online payment processing uses a HMAC-verified Razorpay sandbox adapter. Live funds must remain disabled until statutory approvals under the Chit Funds Act, 1982 and Telangana Rules are verified.
