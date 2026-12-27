import pg from 'pg';
import dns from 'node:dns/promises';
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  max: 2,
  connectionTimeoutMillis: 8000,
  idleTimeoutMillis: 10000
});

const blockedV4 = [
  [/^0\./, 'unspecified'], [/^10\./, 'private'], [/^127\./, 'loopback'],
  [/^169\.254\./, 'link-local'], [/^192\.168\./, 'private'],
  [/^192\.0\.0\./, 'special'], [/^192\.0\.2\./, 'documentation'], [/^192\.88\.99\./, 'special'],
  [/^198\.18\./, 'benchmark'], [/^198\.19\./, 'benchmark'],
  [/^198\.51\.100\./, 'documentation'], [/^203\.0\.113\./, 'documentation'],
  [/^22[4-9]\./, 'multicast/reserved'], [/^23[0-9]\./, 'multicast/reserved'],
  [/^24[0-9]\./, 'reserved'], [/^25[0-5]\./, 'reserved']
];
function allowedPort(url) {
  return url.protocol === 'https:' ? (url.port === '' || url.port === '443')
    : url.protocol === 'http:' && (url.port === '' || url.port === '80');
}
function publicIPv4(address) {
  if (net.isIP(address) !== 4) return false;
  if (blockedV4.some(([re]) => re.test(address))) return false;
  const p = address.split('.').map(Number);
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return false;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return false;
  if (p[0] === 198 && p[1] === 51) return false;
  if (p[0] === 203 && p[1] === 0) return false;
  return true;
}
async function resolvePinned(hostname) {
  if (net.isIP(hostname)) {
    if (!publicIPv4(hostname)) throw new Error('Destination IP is not public.');
    return hostname;
  }
  const records = await dns.lookup(hostname, { all: true, family: 4, verbatim: true });
  if (!records.length || records.some(r => !publicIPv4(r.address))) {
    throw new Error('Host did not resolve exclusively to public IPv4 addresses.');
  }
  return records[0].address;
}
function requestOnce(url, method, pinnedIP) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, {
      method,
      timeout: 10000,
      headers: { 'User-Agent': 'RideFinderPro-DirectoryMonitor/1.0', 'Range': 'bytes=0-0' },
      servername: url.hostname,
      lookup: (_hostname, _options, callback) => callback(null, pinnedIP, 4)
    }, res => {
      const result = { status: res.statusCode || 0, location: res.headers.location || null };
      res.destroy(); // Only response headers are needed; never download page content.
      resolve(result);
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out.')));
    req.on('error', reject);
    req.end();
  });
}
async function checkUrl(raw) {
  let current;
  try { current = new URL(raw); } catch { return { state: 'unreachable', detail: 'Invalid URL.' }; }
  if (!['http:', 'https:'].includes(current.protocol) || current.username || current.password || !allowedPort(current)) {
    return { state: 'unreachable', detail: 'URL scheme, credentials, or port is not allowed.' };
  }
  for (let hop = 0; hop <= 4; hop++) {
    let ip;
    try { ip = await resolvePinned(current.hostname); }
    catch (e) { return { state: 'unreachable', detail: e.message }; }
    let response;
    try {
      response = await requestOnce(current, 'HEAD', ip);
      if (response.status === 405 || response.status === 501) response = await requestOnce(current, 'GET', ip);
    } catch (e) {
      return { state: 'unreachable', detail: e.message.slice(0, 240) };
    }
    if ([301,302,303,307,308].includes(response.status) && response.location) {
      if (hop === 4) return { state: 'unreachable', detail: 'Too many redirects.' };
      try { current = new URL(response.location, current); }
      catch { return { state: 'unreachable', detail: 'Invalid redirect URL.' }; }
      if (!['http:', 'https:'].includes(current.protocol) || current.username || current.password || !allowedPort(current)) {
        return { state: 'unreachable', detail: 'Redirect destination is not allowed.' };
      }
      continue;
    }
    if (response.status === 404 || response.status === 410) {
      return { state: 'changed', detail: 'Page returned HTTP ' + response.status + '.' };
    }
    if (response.status >= 200 && response.status < 400) {
      return { state: 'reachable', detail: 'HTTP ' + response.status + '.' };
    }
    return { state: 'unreachable', detail: 'Page returned HTTP ' + response.status + '.' };
  }
  return { state: 'unreachable', detail: 'Could not complete URL check.' };
}

async function checkProvider(provider) {
  const links = [
    ['directory_source_url', provider.directory_source_url],
    ['website', provider.website],
    ['booking_url', provider.booking_url]
  ].filter(([, value]) => Boolean(value));
  const results = [];
  for (const [kind, url] of links) results.push({ kind, url, ...(await checkUrl(url)) });
  const source = results.find(r => r.kind === 'directory_source_url');
  const failed = results.filter(r => r.state !== 'reachable');
  let status = 'reachable';
  if (source && source.state === 'changed') status = 'changed';
  else if (failed.length) status = 'needs_manual_review';
  const note = results.length
    ? results.map(r => r.kind + ': ' + r.state + ' (' + r.detail + ')').join(' | ').slice(0, 1000)
    : 'No source, website, or booking URL is recorded.';
  const nextDays = status === 'reachable' ? 30 : 1;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE providers
       SET directory_check_status=$1,last_directory_checked_at=NOW(),
           next_directory_check_at=NOW()+($2 || ' days')::interval,
           directory_check_note=$3,updated_at=NOW()
       WHERE id=$4 AND moderation_status='approved' AND active=TRUE
       RETURNING id`,
      [status, nextDays, note, provider.id]
    );
    if (updated.rowCount) {
      await client.query(
        `INSERT INTO provider_directory_checks(provider_id,status,details,checked_at)
         VALUES($1,$2,$3::jsonb,NOW())`,
        [provider.id, status, JSON.stringify({ links: results, note, monitor: 'automated' })]
      );
    }
    await client.query('COMMIT');
    return { id: provider.id, name: provider.name, status, note };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const due = await pool.query(
    `SELECT id,name,directory_source_url,website,booking_url
     FROM providers
     WHERE moderation_status='approved' AND active=TRUE
       AND (next_directory_check_at IS NULL OR next_directory_check_at<=NOW()
            OR directory_check_status IN ('changed','unreachable','needs_manual_review'))
     ORDER BY next_directory_check_at ASC NULLS FIRST
     LIMIT 100`
  );
  const outcomes = [];
  for (const provider of due.rows) {
    try { outcomes.push(await checkProvider(provider)); }
    catch (e) { outcomes.push({ id: provider.id, name: provider.name, status: 'monitor_error', note: e.message }); }
  }
  console.log(JSON.stringify({ checked: outcomes.length, outcomes }));
}
main().catch(error => { console.error('Directory monitor failed:', error.message); process.exitCode = 1; })
  .finally(() => pool.end());
