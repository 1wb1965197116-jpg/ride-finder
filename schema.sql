CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS providers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 160),
 category TEXT NOT NULL CHECK(category IN ('taxi','rideshare','van','shuttle','limousine','private_driver','airport','accessible','other')),
 phone TEXT, website TEXT, booking_url TEXT, service_area TEXT NOT NULL, country_code CHAR(2) NOT NULL DEFAULT 'US', state_code CHAR(2), city TEXT, postal_code TEXT, description TEXT,
 active BOOLEAN NOT NULL DEFAULT FALSE, verified BOOLEAN NOT NULL DEFAULT FALSE,
 verification_notes TEXT, moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK(moderation_status IN ('pending','approved','rejected','suspended')),
 moderation_note TEXT, rejection_reason TEXT, verified_at TIMESTAMPTZ, directory_source_url TEXT,
 directory_check_status TEXT NOT NULL DEFAULT 'not_checked' CHECK(directory_check_status IN ('not_checked','reachable','changed','unreachable','needs_manual_review')),
 last_directory_checked_at TIMESTAMPTZ, next_directory_check_at TIMESTAMPTZ, directory_check_note TEXT,
 duplicate_review_status TEXT NOT NULL DEFAULT 'clear' CHECK(duplicate_review_status IN ('clear','needs_review','confirmed_duplicate')),
 suspected_duplicate_of UUID REFERENCES providers(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE providers ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS moderation_note TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_reviewed_at TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS next_review_at TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS duplicate_review_status TEXT NOT NULL DEFAULT 'clear';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS suspected_duplicate_of UUID REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS directory_source_url TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS directory_check_status TEXT NOT NULL DEFAULT 'not_checked';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_directory_checked_at TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS next_directory_check_at TIMESTAMPTZ;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS directory_check_note TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS country_code CHAR(2) NOT NULL DEFAULT 'US';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS state_code CHAR(2);
ALTER TABLE providers ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS postal_code TEXT;
CREATE INDEX IF NOT EXISTS providers_geo_search_idx ON providers(country_code,state_code,city,postal_code);
CREATE INDEX IF NOT EXISTS providers_directory_check_due_idx ON providers(next_directory_check_at) WHERE active=TRUE AND moderation_status='approved';

CREATE TABLE IF NOT EXISTS provider_fares (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
 amount_cents INTEGER NOT NULL CHECK(amount_cents>=0), currency CHAR(3) NOT NULL DEFAULT 'USD',
 fare_label TEXT NOT NULL, passenger_capacity INTEGER CHECK(passenger_capacity IS NULL OR passenger_capacity>0),
 min_passengers INTEGER NOT NULL DEFAULT 1 CHECK(min_passengers BETWEEN 1 AND 100),
 vehicle_class TEXT CHECK(vehicle_class IS NULL OR vehicle_class IN ('sedan','premium','suv','xl','van','minibus','wheelchair_accessible','other')),
 luggage_capacity INTEGER CHECK(luggage_capacity IS NULL OR luggage_capacity>=0),
 wheelchair_spaces INTEGER CHECK(wheelchair_spaces IS NULL OR wheelchair_spaces BETWEEN 0 AND 8),
 boarding_method TEXT CHECK(boarding_method IS NULL OR boarding_method IN ('ramp','lift','not_specified')),
 airport_fee_status TEXT NOT NULL DEFAULT 'unknown' CHECK(airport_fee_status IN ('included','excluded','not_applicable','unknown')),
 airport_fee_cents INTEGER CHECK(airport_fee_cents IS NULL OR airport_fee_cents>=0),
 parking_fee_status TEXT NOT NULL DEFAULT 'unknown' CHECK(parking_fee_status IN ('included','excluded','not_applicable','unknown')),
 parking_fee_cents INTEGER CHECK(parking_fee_cents IS NULL OR parking_fee_cents>=0),
 toll_fee_status TEXT NOT NULL DEFAULT 'unknown' CHECK(toll_fee_status IN ('included','excluded','not_applicable','unknown')),
 toll_fee_cents INTEGER CHECK(toll_fee_cents IS NULL OR toll_fee_cents>=0),
 meet_greet_status TEXT NOT NULL DEFAULT 'unknown' CHECK(meet_greet_status IN ('yes','no','unknown')),
 flight_tracking_status TEXT NOT NULL DEFAULT 'unknown' CHECK(flight_tracking_status IN ('yes','no','unknown')),
 pickup_area TEXT, destination_area TEXT, source_url TEXT,
 effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ,
 verified BOOLEAN NOT NULL DEFAULT FALSE,
 moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK(moderation_status IN ('pending','approved','rejected','suspended')),
 moderation_note TEXT, verified_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS observed_on DATE;
ALTER TABLE provider_fares ALTER COLUMN effective_at DROP NOT NULL;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS min_passengers INTEGER NOT NULL DEFAULT 1;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS vehicle_class TEXT;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS luggage_capacity INTEGER;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS wheelchair_spaces INTEGER;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS boarding_method TEXT;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS airport_fee_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS airport_fee_cents INTEGER;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS parking_fee_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS parking_fee_cents INTEGER;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS toll_fee_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS toll_fee_cents INTEGER;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS meet_greet_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS flight_tracking_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS moderation_note TEXT;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE provider_fares ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE TABLE IF NOT EXISTS admin_audit_log (
 id BIGSERIAL PRIMARY KEY, action TEXT NOT NULL, entity_type TEXT NOT NULL,
 entity_id TEXT, details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE admin_audit_log ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS providers_duplicate_review_idx ON providers(duplicate_review_status,created_at);
CREATE INDEX IF NOT EXISTS providers_area_active_idx ON providers(active,moderation_status,service_area);
CREATE INDEX IF NOT EXISTS provider_fares_lookup_idx ON provider_fares(provider_id,moderation_status,verified,expires_at);
CREATE INDEX IF NOT EXISTS provider_fares_price_idx ON provider_fares(amount_cents) WHERE verified=TRUE AND moderation_status='approved';
CREATE INDEX IF NOT EXISTS providers_review_due_idx ON providers(next_review_at) WHERE active=TRUE AND moderation_status='approved';
CREATE INDEX IF NOT EXISTS provider_fares_expiry_idx ON provider_fares(expires_at) WHERE verified=TRUE AND moderation_status='approved';
CREATE INDEX IF NOT EXISTS provider_fares_history_idx ON provider_fares(provider_id,created_at DESC);

CREATE TABLE IF NOT EXISTS provider_directory_checks (
 id BIGSERIAL PRIMARY KEY,
 provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('reachable','changed','unreachable','needs_manual_review')),
 details JSONB NOT NULL DEFAULT '{}'::jsonb,
 checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS provider_directory_checks_history_idx
 ON provider_directory_checks(provider_id,checked_at DESC);
