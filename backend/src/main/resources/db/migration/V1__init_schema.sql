-- =============================================================================
-- ChitConnect MySQL 8 Flyway Migration: V1__init_schema.sql
-- Strict Multi-Tenant SaaS Schema | Business Roles: ADMIN and CUSTOMER ONLY
-- All financial values use DECIMAL(19,2). All timestamps stored in UTC.
-- =============================================================================

CREATE TABLE roles (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(32) NOT NULL UNIQUE -- Strictly 'ADMIN' or 'CUSTOMER'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO roles (name) VALUES ('ADMIN'), ('CUSTOMER');

CREATE TABLE permissions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(80) NOT NULL UNIQUE,
    description VARCHAR(255) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE users (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(160) NOT NULL UNIQUE,
    full_name VARCHAR(140) NOT NULL,
    phone VARCHAR(24) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE user_roles (
    user_id BIGINT NOT NULL,
    role_id BIGINT NOT NULL,
    PRIMARY KEY (user_id, role_id),
    CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id),
    CONSTRAINT fk_ur_role FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE refresh_tokens (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMP(3) NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_rt_user FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_rt_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Multi-Tenant Organization Tables
-- =============================================================================
CREATE TABLE tenants (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(20) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    legal_name VARCHAR(200) NOT NULL,
    city VARCHAR(80) NOT NULL,
    district VARCHAR(80) NOT NULL,
    state VARCHAR(60) NOT NULL DEFAULT 'Telangana',
    pincode VARCHAR(12) NOT NULL,
    foreman_name VARCHAR(140) NOT NULL,
    foreman_registration_no VARCHAR(80),
    gstin VARCHAR(25),
    sandbox_mode BOOLEAN NOT NULL DEFAULT TRUE,
    operations_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tenant_users (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    role_name VARCHAR(32) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_tenant_user (tenant_id, user_id),
    CONSTRAINT fk_tu_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_tu_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organizer_profiles (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL UNIQUE,
    phone VARCHAR(24) NOT NULL,
    email VARCHAR(160) NOT NULL,
    address VARCHAR(300) NOT NULL,
    bank_name VARCHAR(120),
    bank_account_masked VARCHAR(32),
    ifsc_code VARCHAR(20),
    CONSTRAINT fk_op_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tenant_settings (
    tenant_id BIGINT PRIMARY KEY,
    receipt_prefix VARCHAR(10) NOT NULL DEFAULT 'CC',
    default_commission_pct DECIMAL(5,2) NOT NULL DEFAULT 5.00,
    default_late_fee DECIMAL(19,2) NOT NULL DEFAULT 150.00,
    grace_days INT NOT NULL DEFAULT 5,
    notify_sms_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    notify_whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    notify_email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT fk_ts_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Customer & KYC Tables (Single user_id may belong to multiple tenants)
-- =============================================================================
CREATE TABLE customer_profiles (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    customer_code VARCHAR(32) NOT NULL,
    full_name VARCHAR(140) NOT NULL,
    occupation VARCHAR(120),
    monthly_income DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    pan_masked VARCHAR(32),
    aadhaar_masked VARCHAR(32),
    kyc_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_cp_tenant_user (tenant_id, user_id),
    UNIQUE KEY uk_cp_tenant_code (tenant_id, customer_code),
    CONSTRAINT fk_cp_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_cp_user FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_cp_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE customer_addresses (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    customer_id BIGINT NOT NULL,
    address_line VARCHAR(300) NOT NULL,
    city VARCHAR(80) NOT NULL,
    state VARCHAR(60) NOT NULL DEFAULT 'Telangana',
    pincode VARCHAR(12) NOT NULL,
    CONSTRAINT fk_ca_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_ca_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE nominees (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    customer_id BIGINT NOT NULL,
    name VARCHAR(140) NOT NULL,
    relationship VARCHAR(60) NOT NULL,
    phone VARCHAR(24) NOT NULL,
    share_pct DECIMAL(5,2) NOT NULL DEFAULT 100.00,
    CONSTRAINT fk_nom_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_nom_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE kyc_documents (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    customer_id BIGINT NOT NULL,
    doc_type VARCHAR(32) NOT NULL,
    document_number_masked VARCHAR(40) NOT NULL,
    storage_key VARCHAR(255) NOT NULL,
    file_name VARCHAR(180) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    verified_by_user_id BIGINT,
    verified_at TIMESTAMP(3),
    uploaded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_kyc_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_kyc_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(id),
    INDEX idx_kyc_tenant_status (tenant_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Chit Products, Groups, Members & Agreements
-- =============================================================================
CREATE TABLE chit_products (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    name VARCHAR(140) NOT NULL,
    chit_value DECIMAL(19,2) NOT NULL,
    member_count INT NOT NULL,
    duration_months INT NOT NULL,
    monthly_installment DECIMAL(19,2) NOT NULL,
    commission_pct DECIMAL(5,2) NOT NULL,
    late_fee DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT fk_prod_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chit_groups (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    product_id BIGINT,
    group_code VARCHAR(32) NOT NULL,
    name VARCHAR(160) NOT NULL,
    pso_number VARCHAR(80),
    commencement_cert_no VARCHAR(80),
    chit_value DECIMAL(19,2) NOT NULL,
    member_count INT NOT NULL,
    duration_months INT NOT NULL,
    monthly_installment DECIMAL(19,2) NOT NULL,
    commission_pct DECIMAL(5,2) NOT NULL,
    late_fee DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    dividend_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    draw_method VARCHAR(32) NOT NULL DEFAULT 'FIXED_SEQUENCE',
    start_date DATE NOT NULL,
    monthly_due_day INT NOT NULL,
    current_month INT NOT NULL DEFAULT 1,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_grp_tenant_code (tenant_id, group_code),
    CONSTRAINT fk_grp_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_grp_product FOREIGN KEY (product_id) REFERENCES chit_products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chit_group_terms (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    version_no INT NOT NULL DEFAULT 1,
    agreement_terms TEXT NOT NULL,
    effective_from DATE NOT NULL,
    CONSTRAINT fk_cgt_group FOREIGN KEY (group_id) REFERENCES chit_groups(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chit_members (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    customer_id BIGINT NOT NULL,
    ticket_number INT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    has_won BOOLEAN NOT NULL DEFAULT FALSE,
    won_month INT,
    joined_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_cm_group_ticket (group_id, ticket_number),
    UNIQUE KEY uk_cm_group_customer (group_id, customer_id),
    CONSTRAINT fk_cm_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_cm_group FOREIGN KEY (group_id) REFERENCES chit_groups(id),
    CONSTRAINT fk_cm_customer FOREIGN KEY (customer_id) REFERENCES customer_profiles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chit_agreements (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    member_id BIGINT NOT NULL,
    storage_key VARCHAR(255) NOT NULL,
    accepted_at TIMESTAMP(3) NOT NULL,
    CONSTRAINT fk_ca_member FOREIGN KEY (member_id) REFERENCES chit_members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Installments, Payments, Webhooks & Receipts
-- =============================================================================
CREATE TABLE installment_periods (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    month_number INT NOT NULL,
    due_date DATE NOT NULL,
    installment_amount DECIMAL(19,2) NOT NULL,
    dividend_per_member DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    net_payable DECIMAL(19,2) NOT NULL,
    UNIQUE KEY uk_ip_group_month (group_id, month_number),
    CONSTRAINT fk_ip_group FOREIGN KEY (group_id) REFERENCES chit_groups(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE member_installments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    period_id BIGINT NOT NULL,
    member_id BIGINT NOT NULL,
    customer_id BIGINT NOT NULL,
    month_number INT NOT NULL,
    due_date DATE NOT NULL,
    base_amount DECIMAL(19,2) NOT NULL,
    dividend_amount DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    late_fee DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    net_due DECIMAL(19,2) NOT NULL,
    paid_amount DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    status VARCHAR(20) NOT NULL DEFAULT 'UPCOMING',
    paid_at TIMESTAMP(3),
    UNIQUE KEY uk_mi_period_member (period_id, member_id),
    CONSTRAINT fk_mi_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_mi_period FOREIGN KEY (period_id) REFERENCES installment_periods(id),
    CONSTRAINT fk_mi_member FOREIGN KEY (member_id) REFERENCES chit_members(id),
    INDEX idx_mi_tenant_status (tenant_id, status, due_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    customer_id BIGINT NOT NULL,
    amount DECIMAL(19,2) NOT NULL,
    mode VARCHAR(32) NOT NULL,
    status VARCHAR(20) NOT NULL,
    payment_date DATE NOT NULL,
    reference_no VARCHAR(100) NOT NULL,
    remarks VARCHAR(255),
    recorded_by_user_id BIGINT NOT NULL,
    reversed_payment_id BIGINT,
    reversal_reason VARCHAR(255),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_pay_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    INDEX idx_pay_tenant_date (tenant_id, payment_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payment_allocations (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    payment_id BIGINT NOT NULL,
    member_installment_id BIGINT NOT NULL,
    allocated_amount DECIMAL(19,2) NOT NULL,
    UNIQUE KEY uk_pa_pay_inst (payment_id, member_installment_id),
    CONSTRAINT fk_pa_payment FOREIGN KEY (payment_id) REFERENCES payments(id),
    CONSTRAINT fk_pa_inst FOREIGN KEY (member_installment_id) REFERENCES member_installments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE cash_collections (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    payment_id BIGINT NOT NULL UNIQUE,
    slip_number VARCHAR(60),
    collected_by_user_id BIGINT NOT NULL,
    CONSTRAINT fk_cc_payment FOREIGN KEY (payment_id) REFERENCES payments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payment_gateway_transactions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    payment_id BIGINT,
    order_id VARCHAR(100) NOT NULL UNIQUE,
    gateway_payment_id VARCHAR(100),
    amount DECIMAL(19,2) NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    status VARCHAR(20) NOT NULL,
    signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_pgt_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payment_webhook_events (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id VARCHAR(120) NOT NULL UNIQUE, -- Idempotency guarantee
    provider VARCHAR(40) NOT NULL,
    event_type VARCHAR(80) NOT NULL,
    order_id VARCHAR(100) NOT NULL,
    signature_valid BOOLEAN NOT NULL,
    processed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE receipts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    payment_id BIGINT NOT NULL UNIQUE,
    receipt_number VARCHAR(40) NOT NULL,
    amount DECIMAL(19,2) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ISSUED',
    issued_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uk_rec_tenant_no (tenant_id, receipt_number),
    CONSTRAINT fk_rec_payment FOREIGN KEY (payment_id) REFERENCES payments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Draws & Payouts
-- =============================================================================
CREATE TABLE monthly_draws (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    group_id BIGINT NOT NULL,
    month_number INT NOT NULL,
    draw_date DATE NOT NULL,
    method VARCHAR(32) NOT NULL DEFAULT 'FIXED_SEQUENCE',
    status VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED',
    UNIQUE KEY uk_md_group_month (group_id, month_number),
    CONSTRAINT fk_md_group FOREIGN KEY (group_id) REFERENCES chit_groups(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE draw_participants (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    draw_id BIGINT NOT NULL,
    member_id BIGINT NOT NULL,
    eligible BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE KEY uk_dp_draw_member (draw_id, member_id),
    CONSTRAINT fk_dp_draw FOREIGN KEY (draw_id) REFERENCES monthly_draws(id),
    CONSTRAINT fk_dp_member FOREIGN KEY (member_id) REFERENCES chit_members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE draw_results (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    draw_id BIGINT NOT NULL UNIQUE,
    winner_member_id BIGINT NOT NULL,
    gross_pot DECIMAL(19,2) NOT NULL,
    commission_amount DECIMAL(19,2) NOT NULL,
    discount_amount DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    net_payout DECIMAL(19,2) NOT NULL,
    approved_by_user_id BIGINT,
    approved_at TIMESTAMP(3),
    CONSTRAINT fk_dr_draw FOREIGN KEY (draw_id) REFERENCES monthly_draws(id),
    CONSTRAINT fk_dr_winner FOREIGN KEY (winner_member_id) REFERENCES chit_members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payouts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    draw_id BIGINT NOT NULL UNIQUE,
    member_id BIGINT NOT NULL,
    gross_amount DECIMAL(19,2) NOT NULL,
    commission_deducted DECIMAL(19,2) NOT NULL,
    other_deductions DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    net_payout DECIMAL(19,2) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING_APPROVAL',
    approved_by_user_id BIGINT,
    approved_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_pyo_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_pyo_draw FOREIGN KEY (draw_id) REFERENCES monthly_draws(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payout_transactions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    payout_id BIGINT NOT NULL UNIQUE,
    channel VARCHAR(20) NOT NULL,
    transfer_reference VARCHAR(100) NOT NULL,
    payout_date DATE NOT NULL,
    completed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_pt_payout FOREIGN KEY (payout_id) REFERENCES payouts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payout_documents (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    payout_id BIGINT NOT NULL,
    storage_key VARCHAR(255) NOT NULL,
    file_name VARCHAR(180) NOT NULL,
    uploaded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_pd_payout FOREIGN KEY (payout_id) REFERENCES payouts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Double-Entry Accounting & Expenses
-- =============================================================================
CREATE TABLE accounts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    code VARCHAR(16) NOT NULL,
    name VARCHAR(120) NOT NULL,
    account_type VARCHAR(20) NOT NULL, -- ASSET, LIABILITY, INCOME, EXPENSE, EQUITY
    UNIQUE KEY uk_acc_tenant_code (tenant_id, code),
    CONSTRAINT fk_acc_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE journal_entries (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    entry_number VARCHAR(32) NOT NULL,
    entry_date DATE NOT NULL,
    description VARCHAR(255) NOT NULL,
    reference_type VARCHAR(32) NOT NULL,
    reference_id VARCHAR(64) NOT NULL,
    posted BOOLEAN NOT NULL DEFAULT TRUE,
    total_debit DECIMAL(19,2) NOT NULL,
    total_credit DECIMAL(19,2) NOT NULL,
    created_by_user_id BIGINT NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CHECK (total_debit = total_credit),
    UNIQUE KEY uk_je_tenant_no (tenant_id, entry_number),
    CONSTRAINT fk_je_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE journal_lines (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    journal_entry_id BIGINT NOT NULL,
    account_id BIGINT NOT NULL,
    debit_amount DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    credit_amount DECIMAL(19,2) NOT NULL DEFAULT 0.00,
    memo VARCHAR(200),
    CONSTRAINT fk_jl_entry FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id),
    CONSTRAINT fk_jl_account FOREIGN KEY (account_id) REFERENCES accounts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE expenses (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    category VARCHAR(40) NOT NULL,
    description VARCHAR(255) NOT NULL,
    amount DECIMAL(19,2) NOT NULL,
    expense_date DATE NOT NULL,
    payment_mode VARCHAR(20) NOT NULL,
    reference_no VARCHAR(80),
    journal_entry_id BIGINT,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_exp_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- SaaS Subscriptions, Notifications & Audit Logs
-- =============================================================================
CREATE TABLE subscription_plans (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(80) NOT NULL,
    monthly_price DECIMAL(19,2) NOT NULL,
    annual_price DECIMAL(19,2) NOT NULL,
    max_groups INT NOT NULL,
    max_customers INT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE subscriptions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL UNIQUE,
    plan_id BIGINT NOT NULL,
    billing_cycle VARCHAR(16) NOT NULL,
    status VARCHAR(20) NOT NULL,
    current_period_start DATE NOT NULL,
    current_period_end DATE NOT NULL,
    CONSTRAINT fk_sub_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    CONSTRAINT fk_sub_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE notification_templates (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(60) NOT NULL UNIQUE,
    channel VARCHAR(20) NOT NULL,
    subject VARCHAR(160),
    body_template TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE notifications (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    channel VARCHAR(20) NOT NULL,
    title VARCHAR(160) NOT NULL,
    message TEXT NOT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_ntf_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    INDEX idx_ntf_user (user_id, is_read)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE audit_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    actor_user_id BIGINT NOT NULL,
    actor_role VARCHAR(32) NOT NULL,
    action VARCHAR(80) NOT NULL,
    entity_type VARCHAR(60) NOT NULL,
    entity_id VARCHAR(64) NOT NULL,
    details VARCHAR(500),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_aud_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id),
    INDEX idx_aud_tenant_time (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
