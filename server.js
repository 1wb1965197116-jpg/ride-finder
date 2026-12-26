import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pg from 'pg';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 10000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '32kb' }));
app.use('/api/', rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false }));

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000
    })
  : null;

const categories = new Set(['taxi','rideshare','van','shuttle','limousine','private_driver','airport','accessible','other']);
const cleanText = (value, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const safeUrl = (value) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.toString() : null;
  } catch { return null; }
};
const validPhone = (value) => {
  const phone = cleanText(value, 40);
  return phone && /^[+()0-9. -]{7,40}$/.test(phone) ? phone : null;
};
const adminTokenMatches = (provided) => {
  const expected = process.env.OWNER_ADMIN_TOKEN || '';
  if (!expected || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const requireAdmin = (req, res, next) => {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!adminTokenMatches(token)) return res.status(401).json({ error: 'Owner authorization required.' });
  next();
};
const requireDatabase = (req, res, next) => {
  if (!pool) return res.status(503).json({ error: 'Database is not configured yet.' });
  next();
};

function normalizeProvider(input = {}) {
  const name = cleanText(input.name, 160);
  const category = cleanText(input.category, 40);
  const service_area = cleanText(input.service_area, 240);
  if (name.length < 2) throw new Error('Provider name must be at least 2 characters.');
  if (!categories.has(category)) throw new Error('Choose a supported provider category.');
  if (!service_area) throw new Error('Service area is required.');
  const website = input.website ? safeUrl(input.website) : null;
  const booking_url = input.booking_url ? safeUrl(input.booking_url) : null;
  if (input.website && !website) throw new Error('Website must be a valid HTTP or HTTPS URL.');
  if (input.booking_url && !booking_url) throw new Error('Booking URL must be a valid HTTP or HTTPS URL.');
  return {
    name, category, service_area,
    phone: input.phone ? validPhone(input.phone) : null,
    website, booking_url,
    description: cleanText(input.description, 1000) || null,
    active: input.active !== false,
    verified: input.verified === true,
    verification_notes: cleanText(input.verification_notes, 1000) || null
  };
}

app.get('/api/owner/session', requireDatabase, requireAdmin, (req, res) => res.json({ authorized: true }));

app.get('/api/health', (req, res) => res.json({
  status: 'ok',
  databaseConfigured: Boolean(pool),
  service: 'ride-finder-pro'
}));

app.get('/api/providers', requireDatabase, async (req, res, next) => {
  try {
    const area = cleanText(req.query.area, 120);
    const category = cleanText(req.query.category, 40);
    const pickup = cleanText(req.query.pickup, 120);
    const destination = cleanText(req.query.destination, 120);
    const passengers = Math.min(100, Math.max(1, Number.parseInt(req.query.passengers || '1', 10) || 1));
    const result = await pool.query(
      `SELECT p.id, p.name, p.category, p.phone, p.website, p.booking_url,
              p.service_area, p.description, p.verified,
              f.amount_cents, f.currency, f.fare_label, f.passenger_capacity,
              f.effective_at, f.expires_at
       FROM providers p
       LEFT JOIN LATERAL (
         SELECT amount_cents, currency, fare_label, passenger_capacity, effective_at, expires_at
         FROM provider_fares
         WHERE provider_id = p.id AND verified = TRUE AND p.verified = TRUE
           AND currency = 'USD'
           AND (expires_at IS NULL OR expires_at > NOW())
           AND (passenger_capacity IS NULL OR passenger_capacity >= $5)
           AND (pickup_area IS NULL OR ($3::text IS NOT NULL AND pickup_area ILIKE '%' || $3 || '%'))
           AND (destination_area IS NULL OR ($4::text IS NOT NULL AND destination_area ILIKE '%' || $4 || '%'))
         ORDER BY amount_cents ASC LIMIT 1
       ) f ON TRUE
       WHERE p.active = TRUE
         AND ($1::text IS NULL OR p.service_area ILIKE $1)
         AND ($2::text IS NULL OR p.category = $2)
       ORDER BY CASE WHEN f.amount_cents IS NULL THEN 1 ELSE 0 END,
                f.amount_cents ASC, p.name ASC
       LIMIT 200`,
      [area ? '%' + area + '%' : null, categories.has(category) ? category : null, pickup || null, destination || null, passengers]
    );
    res.json({ providers: result.rows, note: 'Only verified provider records and verified, unexpired USD fares matching passenger capacity and any supplied route filters are price-ranked. A missing fare means price is unknown.' });
  } catch (error) { next(error); }
});

app.get('/api/owner/providers', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT p.*,
        f.id AS latest_fare_id, f.amount_cents AS latest_fare_amount_cents,
        f.currency AS latest_fare_currency, f.fare_label AS latest_fare_label,
        f.verified AS latest_fare_verified, f.expires_at AS latest_fare_expires_at
       FROM providers p
       LEFT JOIN LATERAL (
         SELECT id, amount_cents, currency, fare_label, verified, expires_at
         FROM provider_fares WHERE provider_id = p.id
         ORDER BY created_at DESC LIMIT 1
       ) f ON TRUE
       ORDER BY p.updated_at DESC LIMIT 500`
    );
    res.json({ providers: result.rows });
  } catch (error) { next(error); }
});

app.post('/api/owner/providers', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const p = normalizeProvider(req.body);
    const result = await pool.query(
      `INSERT INTO providers (name, category, phone, website, booking_url, service_area, description, active, verified, verification_notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [p.name,p.category,p.phone,p.website,p.booking_url,p.service_area,p.description,p.active,p.verified,p.verification_notes]
    );
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['create','provider',result.rows[0].id]);
    res.status(201).json({ provider: result.rows[0] });
  } catch (error) { if (error.message && !error.code) return res.status(400).json({ error: error.message }); next(error); }
});

app.put('/api/owner/providers/:id', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const p = normalizeProvider(req.body);
    const result = await pool.query(
      `UPDATE providers SET name=$1, category=$2, phone=$3, website=$4, booking_url=$5,
       service_area=$6, description=$7, active=$8, verified=$9, verification_notes=$10, updated_at=NOW()
       WHERE id=$11 RETURNING *`,
      [p.name,p.category,p.phone,p.website,p.booking_url,p.service_area,p.description,p.active,p.verified,p.verification_notes,req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Provider not found.' });
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['update','provider',req.params.id]);
    res.json({ provider: result.rows[0] });
  } catch (error) { if (error.message && !error.code) return res.status(400).json({ error: error.message }); next(error); }
});

app.post('/api/owner/providers/:id/fares', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const amount = Number(req.body.amount_cents);
    const label = cleanText(req.body.fare_label, 120);
    const currency = cleanText(req.body.currency || 'USD', 3).toUpperCase();
    const capacity = req.body.passenger_capacity == null ? null : Number(req.body.passenger_capacity);
    const source = req.body.source_url ? safeUrl(req.body.source_url) : null;
    if (!Number.isSafeInteger(amount) || amount < 0) return res.status(400).json({ error: 'Fare must be a non-negative integer amount in cents.' });
    if (!label) return res.status(400).json({ error: 'Fare label is required (for example, published base fare).' });
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'Currency must be a three-letter code.' });
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100)) return res.status(400).json({ error: 'Passenger capacity must be between 1 and 100.' });
    if (req.body.source_url && !source) return res.status(400).json({ error: 'Source URL must be HTTP or HTTPS.' });
    if (req.body.verified === true && !source) return res.status(400).json({ error: 'A source URL is required before a fare can be marked verified.' });
    const expiresAt = req.body.expires_at ? new Date(req.body.expires_at) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) return res.status(400).json({ error: 'Expiry must be a valid date and time.' });
    if (expiresAt && expiresAt <= new Date()) return res.status(400).json({ error: 'Expiry must be in the future.' });
    const provider = await pool.query('SELECT id FROM providers WHERE id=$1', [req.params.id]);
    if (!provider.rowCount) return res.status(404).json({ error: 'Provider not found.' });
    const result = await pool.query(
      `INSERT INTO provider_fares (provider_id, amount_cents, currency, fare_label, passenger_capacity, pickup_area, destination_area, source_url, expires_at, verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.params.id,amount,currency,label,capacity,cleanText(req.body.pickup_area,120)||null,cleanText(req.body.destination_area,120)||null,source,expiresAt,req.body.verified === true]
    );
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['create','fare',result.rows[0].id]);
    res.status(201).json({ fare: result.rows[0] });
  } catch (error) { next(error); }
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/admin.html', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.use((error, req, res, next) => {
  console.error('Request failed:', error.message);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, '0.0.0.0', () => console.log(`Ride Finder Pro listening on ${port}`));
}

export { app, normalizeProvider, safeUrl };
 + params.length; }
    if (category && categories.has(category)) { params.push(category); where += ' AND p.category = 
    const result = await pool.query(
      `SELECT p.id, p.name, p.category, p.phone, p.website, p.booking_url,
              p.service_area, p.description, p.verified,
              f.amount_cents, f.currency, f.fare_label, f.passenger_capacity,
              f.effective_at, f.expires_at
       FROM providers p
       LEFT JOIN LATERAL (
         SELECT amount_cents, currency, fare_label, passenger_capacity, effective_at, expires_at
         FROM provider_fares
         WHERE provider_id = p.id AND verified = TRUE
           AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY amount_cents ASC LIMIT 1
       ) f ON TRUE
       ${where}
       ORDER BY CASE WHEN f.amount_cents IS NULL THEN 1 ELSE 0 END,
                f.amount_cents ASC, p.name ASC
       LIMIT 200`,
      params
    );
    res.json({ providers: result.rows, note: 'Only verified, unexpired published fares are price-ranked. A missing fare means price is unknown.' });
  } catch (error) { next(error); }
});

app.post('/api/owner/providers', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const p = normalizeProvider(req.body);
    const result = await pool.query(
      `INSERT INTO providers (name, category, phone, website, booking_url, service_area, description, active, verified, verification_notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [p.name,p.category,p.phone,p.website,p.booking_url,p.service_area,p.description,p.active,p.verified,p.verification_notes]
    );
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['create','provider',result.rows[0].id]);
    res.status(201).json({ provider: result.rows[0] });
  } catch (error) { if (error.message && !error.code) return res.status(400).json({ error: error.message }); next(error); }
});

app.put('/api/owner/providers/:id', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const p = normalizeProvider(req.body);
    const result = await pool.query(
      `UPDATE providers SET name=$1, category=$2, phone=$3, website=$4, booking_url=$5,
       service_area=$6, description=$7, active=$8, verified=$9, verification_notes=$10, updated_at=NOW()
       WHERE id=$11 RETURNING *`,
      [p.name,p.category,p.phone,p.website,p.booking_url,p.service_area,p.description,p.active,p.verified,p.verification_notes,req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Provider not found.' });
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['update','provider',req.params.id]);
    res.json({ provider: result.rows[0] });
  } catch (error) { if (error.message && !error.code) return res.status(400).json({ error: error.message }); next(error); }
});

app.post('/api/owner/providers/:id/fares', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const amount = Number(req.body.amount_cents);
    const label = cleanText(req.body.fare_label, 120);
    const currency = cleanText(req.body.currency || 'USD', 3).toUpperCase();
    const capacity = req.body.passenger_capacity == null ? null : Number(req.body.passenger_capacity);
    const source = req.body.source_url ? safeUrl(req.body.source_url) : null;
    if (!Number.isSafeInteger(amount) || amount < 0) return res.status(400).json({ error: 'Fare must be a non-negative integer amount in cents.' });
    if (!label) return res.status(400).json({ error: 'Fare label is required (for example, published base fare).' });
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'Currency must be a three-letter code.' });
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100)) return res.status(400).json({ error: 'Passenger capacity must be between 1 and 100.' });
    if (req.body.source_url && !source) return res.status(400).json({ error: 'Source URL must be HTTP or HTTPS.' });
    const provider = await pool.query('SELECT id FROM providers WHERE id=$1', [req.params.id]);
    if (!provider.rowCount) return res.status(404).json({ error: 'Provider not found.' });
    const result = await pool.query(
      `INSERT INTO provider_fares (provider_id, amount_cents, currency, fare_label, passenger_capacity, pickup_area, destination_area, source_url, expires_at, verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.params.id,amount,currency,label,capacity,cleanText(req.body.pickup_area,120)||null,cleanText(req.body.destination_area,120)||null,source,req.body.expires_at || null,req.body.verified === true]
    );
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['create','fare',result.rows[0].id]);
    res.status(201).json({ fare: result.rows[0] });
  } catch (error) { next(error); }
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/admin.html', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.use((error, req, res, next) => {
  console.error('Request failed:', error.message);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, '0.0.0.0', () => console.log(`Ride Finder Pro listening on ${port}`));
}

export { app, normalizeProvider, safeUrl };
 + params.length; }
    const result = await pool.query(
      `SELECT p.id, p.name, p.category, p.phone, p.website, p.booking_url,
              p.service_area, p.description, p.verified,
              f.amount_cents, f.currency, f.fare_label, f.passenger_capacity,
              f.effective_at, f.expires_at
       FROM providers p
       LEFT JOIN LATERAL (
         SELECT amount_cents, currency, fare_label, passenger_capacity, effective_at, expires_at
         FROM provider_fares
         WHERE provider_id = p.id AND verified = TRUE
           AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY amount_cents ASC LIMIT 1
       ) f ON TRUE
       ${where}
       ORDER BY CASE WHEN f.amount_cents IS NULL THEN 1 ELSE 0 END,
                f.amount_cents ASC, p.name ASC
       LIMIT 200`,
      params
    );
    res.json({ providers: result.rows, note: 'Only verified, unexpired published fares are price-ranked. A missing fare means price is unknown.' });
  } catch (error) { next(error); }
});

app.post('/api/owner/providers', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const p = normalizeProvider(req.body);
    const result = await pool.query(
      `INSERT INTO providers (name, category, phone, website, booking_url, service_area, description, active, verified, verification_notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [p.name,p.category,p.phone,p.website,p.booking_url,p.service_area,p.description,p.active,p.verified,p.verification_notes]
    );
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['create','provider',result.rows[0].id]);
    res.status(201).json({ provider: result.rows[0] });
  } catch (error) { if (error.message && !error.code) return res.status(400).json({ error: error.message }); next(error); }
});

app.put('/api/owner/providers/:id', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const p = normalizeProvider(req.body);
    const result = await pool.query(
      `UPDATE providers SET name=$1, category=$2, phone=$3, website=$4, booking_url=$5,
       service_area=$6, description=$7, active=$8, verified=$9, verification_notes=$10, updated_at=NOW()
       WHERE id=$11 RETURNING *`,
      [p.name,p.category,p.phone,p.website,p.booking_url,p.service_area,p.description,p.active,p.verified,p.verification_notes,req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Provider not found.' });
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['update','provider',req.params.id]);
    res.json({ provider: result.rows[0] });
  } catch (error) { if (error.message && !error.code) return res.status(400).json({ error: error.message }); next(error); }
});

app.post('/api/owner/providers/:id/fares', requireDatabase, requireAdmin, async (req, res, next) => {
  try {
    const amount = Number(req.body.amount_cents);
    const label = cleanText(req.body.fare_label, 120);
    const currency = cleanText(req.body.currency || 'USD', 3).toUpperCase();
    const capacity = req.body.passenger_capacity == null ? null : Number(req.body.passenger_capacity);
    const source = req.body.source_url ? safeUrl(req.body.source_url) : null;
    if (!Number.isSafeInteger(amount) || amount < 0) return res.status(400).json({ error: 'Fare must be a non-negative integer amount in cents.' });
    if (!label) return res.status(400).json({ error: 'Fare label is required (for example, published base fare).' });
    if (!/^[A-Z]{3}$/.test(currency)) return res.status(400).json({ error: 'Currency must be a three-letter code.' });
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100)) return res.status(400).json({ error: 'Passenger capacity must be between 1 and 100.' });
    if (req.body.source_url && !source) return res.status(400).json({ error: 'Source URL must be HTTP or HTTPS.' });
    const provider = await pool.query('SELECT id FROM providers WHERE id=$1', [req.params.id]);
    if (!provider.rowCount) return res.status(404).json({ error: 'Provider not found.' });
    const result = await pool.query(
      `INSERT INTO provider_fares (provider_id, amount_cents, currency, fare_label, passenger_capacity, pickup_area, destination_area, source_url, expires_at, verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.params.id,amount,currency,label,capacity,cleanText(req.body.pickup_area,120)||null,cleanText(req.body.destination_area,120)||null,source,req.body.expires_at || null,req.body.verified === true]
    );
    await pool.query('INSERT INTO admin_audit_log (action, entity_type, entity_id) VALUES ($1,$2,$3)', ['create','fare',result.rows[0].id]);
    res.status(201).json({ fare: result.rows[0] });
  } catch (error) { next(error); }
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/admin.html', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.use((error, req, res, next) => {
  console.error('Request failed:', error.message);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  app.listen(port, '0.0.0.0', () => console.log(`Ride Finder Pro listening on ${port}`));
}

export { app, normalizeProvider, safeUrl };
