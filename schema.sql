CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  category TEXT NOT NULL CHECK (category IN ('taxi','rideshare','van','shuttle','limousine','private_driver','airport','accessible','other')),
  phone TEXT,
  website TEXT,
  booking_url TEXT,
  service_area TEXT NOT NULL,
  description TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS provider_fares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  fare_label TEXT NOT NULL,
  passenger_capacity INTEGER CHECK (passenger_capacity IS NULL OR passenger_capacity > 0),
  pickup_area TEXT,
  destination_area TEXT,
  source_url TEXT,
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id BIGSERIAL PRIMARY KEY,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS providers_area_active_idx ON providers (active, service_area);
CREATE INDEX IF NOT EXISTS provider_fares_lookup_idx ON provider_fares (provider_id, verified, expires_at);
CREATE INDEX IF NOT EXISTS provider_fares_price_idx ON provider_fares (amount_cents) WHERE verified = TRUE;