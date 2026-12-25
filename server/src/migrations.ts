import { q, one, tx, execSql } from './db.js';

export type Migration = {
  version: number;
  name: string;
  up: string;
};

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    up: /* sql */ `
      CREATE SEQUENCE IF NOT EXISTS booking_code_seq START WITH 1001;

      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('customer','worker','admin')),
        phone TEXT,
        email TEXT,
        name TEXT,
        google_id TEXT,
        zone_ids JSONB NOT NULL DEFAULT '[]',
        work_start TEXT DEFAULT '09:00',
        work_end TEXT DEFAULT '18:00',
        daily_capacity INT DEFAULT 4,
        leave_dates JSONB NOT NULL DEFAULT '[]',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (role, phone)
      );

      CREATE TABLE IF NOT EXISTS otp_codes (
        id SERIAL PRIMARY KEY,
        phone TEXT NOT NULL,
        role TEXT NOT NULL,
        code TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used BOOLEAN NOT NULL DEFAULT FALSE
      );

      CREATE TABLE IF NOT EXISTS zones (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        pincodes JSONB NOT NULL DEFAULT '[]',
        active BOOLEAN NOT NULL DEFAULT TRUE
      );

      CREATE TABLE IF NOT EXISTS sites (
        id SERIAL PRIMARY KEY,
        customer_id INT NOT NULL REFERENCES users(id),
        label TEXT NOT NULL DEFAULT 'Home',
        address TEXT NOT NULL,
        pincode TEXT NOT NULL,
        zone_id INT REFERENCES zones(id),
        system_kw NUMERIC NOT NULL DEFAULT 3,
        panel_count INT NOT NULL DEFAULT 8,
        panel_brand TEXT,
        inverter_brand TEXT,
        roof_type TEXT,
        roof_height TEXT,
        water_available BOOLEAN DEFAULT TRUE,
        install_year INT,
        photos JSONB NOT NULL DEFAULT '[]',
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS service_types (
        id SERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT,
        icon TEXT DEFAULT '☀️',
        base_min INT NOT NULL DEFAULT 300,
        base_max INT NOT NULL DEFAULT 500,
        per_panel_min INT NOT NULL DEFAULT 40,
        per_panel_max INT NOT NULL DEFAULT 60,
        stages JSONB NOT NULL DEFAULT '[]',
        checklist JSONB NOT NULL DEFAULT '[]',
        sort INT NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT TRUE
      );

      CREATE TABLE IF NOT EXISTS amc_plans (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        duration_months INT NOT NULL DEFAULT 12,
        visits JSONB NOT NULL DEFAULT '[]',
        price_per_panel INT NOT NULL DEFAULT 0,
        base_price INT NOT NULL DEFAULT 0,
        active BOOLEAN NOT NULL DEFAULT TRUE
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id SERIAL PRIMARY KEY,
        customer_id INT NOT NULL REFERENCES users(id),
        site_id INT NOT NULL REFERENCES sites(id),
        plan_id INT NOT NULL REFERENCES amc_plans(id),
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        price INT NOT NULL,
        payment_status TEXT NOT NULL DEFAULT 'unpaid',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS bookings (
        id SERIAL PRIMARY KEY,
        code TEXT,
        customer_id INT NOT NULL REFERENCES users(id),
        site_id INT NOT NULL REFERENCES sites(id),
        service_type_id INT NOT NULL REFERENCES service_types(id),
        subscription_id INT REFERENCES subscriptions(id),
        visit_no INT,
        due_date TEXT,
        date TEXT,
        slot TEXT,
        zone_id INT REFERENCES zones(id),
        worker_id INT REFERENCES users(id),
        status TEXT NOT NULL DEFAULT 'booked',
        start_otp TEXT NOT NULL,
        estimate_min INT,
        estimate_max INT,
        quote_items JSONB NOT NULL DEFAULT '[]',
        quote_status TEXT NOT NULL DEFAULT 'none',
        final_amount INT,
        payment_mode TEXT NOT NULL DEFAULT 'later',
        payment_status TEXT NOT NULL DEFAULT 'unpaid',
        checklist_results JSONB NOT NULL DEFAULT '{}',
        before_photos JSONB NOT NULL DEFAULT '[]',
        after_photos JSONB NOT NULL DEFAULT '[]',
        customer_notes TEXT,
        worker_notes TEXT,
        rating INT,
        review TEXT,
        submitted_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        completed_by TEXT,
        is_redo BOOLEAN NOT NULL DEFAULT FALSE,
        parent_booking_id INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS bookings_code_unique_idx ON bookings(code) WHERE code IS NOT NULL;

      CREATE TABLE IF NOT EXISTS booking_events (
        id SERIAL PRIMARY KEY,
        booking_id INT NOT NULL REFERENCES bookings(id),
        status TEXT NOT NULL,
        note TEXT,
        actor TEXT,
        at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS issues (
        id SERIAL PRIMARY KEY,
        booking_id INT NOT NULL REFERENCES bookings(id),
        customer_id INT NOT NULL REFERENCES users(id),
        description TEXT NOT NULL,
        photos JSONB NOT NULL DEFAULT '[]',
        wants_redo BOOLEAN NOT NULL DEFAULT FALSE,
        status TEXT NOT NULL DEFAULT 'open',
        admin_note TEXT,
        redo_booking_id INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        customer_id INT NOT NULL REFERENCES users(id),
        booking_id INT REFERENCES bookings(id),
        subscription_id INT REFERENCES subscriptions(id),
        amount INT NOT NULL,
        method TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'success',
        ref TEXT,
        collected_by INT REFERENCES users(id),
        settled BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        channel TEXT NOT NULL,
        user_id INT,
        "to" TEXT,
        title TEXT,
        body TEXT NOT NULL,
        read BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: '002_auth_and_attempt_hardening',
    up: /* sql */ `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_role TEXT NOT NULL DEFAULT 'superadmin';
      CREATE UNIQUE INDEX IF NOT EXISTS users_admin_email_unique_idx ON users(lower(email)) WHERE role='admin' AND email IS NOT NULL;
      ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS start_otp_attempts INT NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 3,
    name: '003_production_indexes_and_payment_refs',
    up: /* sql */ `
      CREATE INDEX IF NOT EXISTS bookings_customer_idx ON bookings(customer_id);
      CREATE INDEX IF NOT EXISTS bookings_worker_date_idx ON bookings(worker_id, date);
      CREATE INDEX IF NOT EXISTS bookings_zone_date_slot_idx ON bookings(zone_id, date, slot);
      CREATE INDEX IF NOT EXISTS bookings_status_idx ON bookings(status);
      CREATE INDEX IF NOT EXISTS payments_booking_idx ON payments(booking_id);
      CREATE INDEX IF NOT EXISTS payments_collected_settled_idx ON payments(collected_by, settled);
      CREATE INDEX IF NOT EXISTS messages_user_channel_idx ON messages(user_id, channel);
      CREATE INDEX IF NOT EXISTS otp_codes_phone_role_idx ON otp_codes(phone, role);

      ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_order_id TEXT;
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_payment_id TEXT;
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS payments_idempotency_key_idx ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL;
    `,
  },
  {
    version: 4,
    name: '004_razorpay_orders_and_refunds',
    up: /* sql */ `
      CREATE TABLE IF NOT EXISTS payment_orders (
        id SERIAL PRIMARY KEY,
        order_id TEXT NOT NULL UNIQUE,
        customer_id INT NOT NULL REFERENCES users(id),
        booking_id INT REFERENCES bookings(id),
        subscription_id INT REFERENCES subscriptions(id),
        amount_paise INT NOT NULL,
        booking_amount INT NOT NULL DEFAULT 0,
        subscription_amount INT NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'created', -- created | paid | paid_conflict | failed | refunded
        provider TEXT NOT NULL DEFAULT 'razorpay', -- razorpay | demo
        provider_payment_id TEXT,
        receipt TEXT NOT NULL,
        idempotency_key TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        paid_at TIMESTAMPTZ
      );

      CREATE UNIQUE INDEX IF NOT EXISTS payment_orders_idempotency_idx
        ON payment_orders(customer_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS payment_orders_booking_idx ON payment_orders(booking_id);
      CREATE INDEX IF NOT EXISTS payment_orders_subscription_idx ON payment_orders(subscription_id);

      ALTER TABLE payments ADD COLUMN IF NOT EXISTS refund_id TEXT;
      ALTER TABLE payments ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_payment_id_idx
        ON payments(provider_payment_id) WHERE provider_payment_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS webhook_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `,
  },
  {
    version: 5,
    name: '005_device_tokens_and_message_delivery',
    up: /* sql */ `
      CREATE TABLE IF NOT EXISTS device_tokens (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        platform TEXT NOT NULL DEFAULT 'unknown',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS device_tokens_user_active_idx ON device_tokens(user_id, active);

      CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_unique_idx
        ON users(google_id) WHERE google_id IS NOT NULL;

      ALTER TABLE messages ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'logged';
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS provider TEXT;
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS provider_msg_id TEXT;
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS error TEXT;
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
    `,
  },
  {
    version: 6,
    name: '006_account_deletion',
    up: /* sql */ `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
    `,
  },
  {
    version: 7,
    name: '007_partner_sharing',
    up: /* sql */ `
      -- Opt-in sharing with a partner business (DPDP Act 2023: consent must be recorded and withdrawable)
      ALTER TABLE users ADD COLUMN IF NOT EXISTS partner_share BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS partner_ref TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS partner_prompted_at TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS users_partner_ref_idx ON users(partner_ref) WHERE partner_ref IS NOT NULL;

      CREATE TABLE IF NOT EXISTS partner_consents (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id),
        granted BOOLEAN NOT NULL,
        text TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS partner_consents_user_idx ON partner_consents(user_id, id);

      -- Extra plant details (all optional)
      ALTER TABLE sites ADD COLUMN IF NOT EXISTS system_type TEXT;
      ALTER TABLE sites ADD COLUMN IF NOT EXISTS has_battery BOOLEAN;
      ALTER TABLE sites ADD COLUMN IF NOT EXISTS monthly_bill INT;
    `,
  },
  {
    version: 8,
    name: '008_unverified_phone',
    up: /* sql */ `
      -- Google sign-in users can add a contact number without an SMS check (phone_verified=false).
      -- Whoever later proves that number with an SMS code takes it over.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT TRUE;
    `,
  },
  {
    version: 9,
    name: '009_archive_setup_items',
    up: /* sql */ `
      -- "Deleted" setup items that past bookings still point to are archived (hidden) instead of removed.
      ALTER TABLE service_types ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
      ALTER TABLE amc_plans ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
      ALTER TABLE zones ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
    `,
  },
  {
    version: 10,
    name: '010_site_location_and_slot_alerts',
    up: /* sql */ `
      -- Exact map pin of a solar system, set by the customer or by the technician on site
      ALTER TABLE sites ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
      ALTER TABLE sites ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
      ALTER TABLE sites ADD COLUMN IF NOT EXISTS location_source TEXT;
      -- "date slot" an alert was already sent for, so each missed/urgent slot alerts once
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS missed_alert_for TEXT;
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS soon_alert_for TEXT;
    `,
  },
  {
    version: 11,
    name: '011_invoices_webpush_idempotency',
    up: /* sql */ `
      -- One invoice per payment. The snapshot is fixed when issued, so later setting changes never alter old invoices.
      CREATE TABLE IF NOT EXISTS invoices (
        id SERIAL PRIMARY KEY,
        number TEXT NOT NULL UNIQUE,
        payment_id INT NOT NULL UNIQUE REFERENCES payments(id) ON DELETE CASCADE,
        customer_id INT NOT NULL REFERENCES users(id),
        booking_id INT REFERENCES bookings(id),
        subscription_id INT REFERENCES subscriptions(id),
        amount INT NOT NULL,
        snapshot JSONB NOT NULL,
        issued_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS invoices_customer_idx ON invoices(customer_id);
      CREATE INDEX IF NOT EXISTS invoices_booking_idx ON invoices(booking_id);
      CREATE TABLE IF NOT EXISTS invoice_counters (fy TEXT PRIMARY KEY, last INT NOT NULL);

      -- Dashboard alerts in the browser (Web Push)
      CREATE TABLE IF NOT EXISTS web_push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      -- Server-generated keys. Never returned by the settings API and not part of the data export.
      CREATE TABLE IF NOT EXISTS app_secrets (key TEXT PRIMARY KEY, value JSONB NOT NULL);

      -- Lets a phone safely resend a saved action: the same key is only ever carried out once.
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        user_id INT NOT NULL,
        key TEXT NOT NULL,
        status INT,
        response JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, key)
      );
    `,
  },
];

export async function runMigrations(migrations: Migration[] = MIGRATIONS): Promise<{ applied: string[]; currentVersion: number }> {
  await execSql(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  const rows = await q<{ version: number }>(`SELECT version FROM schema_migrations ORDER BY version ASC`);
  const appliedSet = new Set(rows.map((r) => Number(r.version)));
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  const newlyApplied: string[] = [];

  for (const m of ordered) {
    if (appliedSet.has(m.version)) continue;
    await tx(async () => {
      await execSql(m.up);
      await q(`INSERT INTO schema_migrations(version, name) VALUES ($1, $2)`, [m.version, m.name]);
    });
    newlyApplied.push(m.name);
  }

  const latest = await one<{ v: number }>(`SELECT COALESCE(MAX(version), 0)::int AS v FROM schema_migrations`);
  return { applied: newlyApplied, currentVersion: latest?.v ?? 0 };
}
