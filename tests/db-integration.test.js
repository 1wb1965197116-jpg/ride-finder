import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const databaseUrl = process.env.DATABASE_URL;

test('PostgreSQL API integration: moderation, fare ranking, pagination, and directory suspension', {
  skip: !databaseUrl ? 'DATABASE_URL is not configured; database integration runs in CI with PostgreSQL.' : false,
  timeout: 30000
}, async () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const token = 'ci-integration-owner-token';
  const port = 18765;
  let server;

  try {
    const schema = await readFile(path.join(root, 'schema.sql'), 'utf8');
    await pool.query(schema);
    await pool.query('TRUNCATE provider_directory_checks, provider_fares, providers, admin_audit_log RESTART IDENTITY CASCADE');

    server = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: { ...process.env, PORT: String(port), OWNER_ADMIN_TOKEN: token, DATABASE_SSL: 'false' },
      stdio: 'ignore'
    });

    const base = `http://127.0.0.1:${port}`;
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    let health;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (server.exitCode !== null) throw new Error(`API server exited with code ${server.exitCode}`);
      try {
        const response = await fetch(`${base}/api/health`);
        if (response.ok) { health = await response.json(); break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.ok(health, 'API server should become healthy');
    assert.equal(health.databaseConfigured, true);

    // Owner-only fixed-ID fill: exact ID and name, both fields blank, no protected changes.
    const targets=[['4dbecee2-6454-447e-8af4-89d6d65fd990','GO Airlink NYC',null,null],['9c2a304d-48c6-4247-bdb5-415f0e3e7509','Happy Limousine','Existing City',null],['1f2f6f84-cc62-43e6-8e10-ba5072a78bc4','Wrong Provider',null,null],['f98f3c01-9e09-438b-b694-620375da79a7','Legacy Limousine',null,null],['5ef085b4-157a-4c96-8807-82fc2fa89756','North Lake Tahoe Express',null,null]];
    for(const [id,name,city,state] of targets)await pool.query("INSERT INTO providers(id,name,category,service_area,country_code,city,state_code,moderation_status,active,verified) VALUES($1,$2,'taxi','test','US',$3,$4,'approved',true,true)",[id,name,city,state]);
    const fillUrl=`${base}/api/owner/providers/fill-known-locations`;
    assert.equal((await fetch(fillUrl,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);
    const fillResponse=await fetch(fillUrl,{method:'POST',headers,body:'{}'}); assert.equal(fillResponse.status,200);const fill=await fillResponse.json();
    assert.equal(fill.results.length,13);assert.equal(fill.results[0].status,'updated');assert.match(fill.results[1].reason,/already set/);assert.match(fill.results[2].reason,/Name does not match/);assert.equal(fill.results[3].status,'updated');assert.match(fill.results[4].reason,/not found/);assert.equal(fill.results[5].status,'updated');assert.equal(fill.results[5].city,'Truckee');assert.equal(fill.results[5].state_code,'CA');
    const protectedRows=await pool.query('SELECT id,city,state_code,moderation_status,active,verified FROM providers WHERE id=ANY($1::uuid[])',[targets.map(x=>x[0])]);
    const updated=protectedRows.rows.find(x=>x.id===targets[0][0]);assert.equal(updated.city,'New York');assert.equal(updated.state_code,'NY');assert.equal(updated.moderation_status,'approved');assert.equal(updated.active,true);assert.equal(updated.verified,true);
    const legacy=protectedRows.rows.find(x=>x.id===targets[3][0]);assert.equal(legacy.city,'Trenton');assert.equal(legacy.state_code,'NJ');assert.equal(legacy.moderation_status,'approved');assert.equal(legacy.verified,true);const tahoe=protectedRows.rows.find(x=>x.id===targets[4][0]);assert.equal(tahoe.city,'Truckee');assert.equal(tahoe.state_code,'CA');assert.equal(tahoe.moderation_status,'approved');assert.equal(tahoe.verified,true);
    const again=await (await fetch(fillUrl,{method:'POST',headers,body:'{}'})).json();assert.equal(again.results[0].status,'skipped');
    await pool.query('TRUNCATE provider_directory_checks, provider_fares, providers, admin_audit_log RESTART IDENTITY CASCADE');

    // Display-only labels use all exact-name records regardless of page or moderation filter.
    const keepId='9c2a304d-48c6-4247-bdb5-415f0e3e7509';
    await pool.query("INSERT INTO providers(id,name,category,service_area,country_code,moderation_status) VALUES($1,'Happy Limousine','taxi','one','US','approved')",[keepId]);
    const duplicate=(await pool.query("INSERT INTO providers(name,category,service_area,country_code,moderation_status) VALUES('Happy Limousine','taxi','other','US','pending') RETURNING id")).rows[0].id;
    const suggested=(await pool.query("INSERT INTO providers(name,category,service_area,country_code,phone,website,moderation_status) VALUES('Example Exact','taxi','one','US','123','https://example.org','approved') RETURNING id")).rows[0].id;
    await pool.query("INSERT INTO providers(name,category,service_area,country_code,moderation_status) VALUES('Example Exact','taxi','two','US','pending')");
    const labels=await (await fetch(`${base}/api/owner/providers?q=Happy&status=pending`,{headers})).json();assert.equal(labels.providers.find(p=>p.id===duplicate).owner_keep_badge,'owner_named_duplicate');
    const originals=await (await fetch(`${base}/api/owner/providers?q=Happy&status=approved`,{headers})).json();assert.equal(originals.providers.find(p=>p.id===keepId).owner_keep_badge,'original_keep');
    const examples=await (await fetch(`${base}/api/owner/providers?q=Example%20Exact`,{headers})).json();assert.equal(examples.providers.find(p=>p.id===suggested).owner_keep_badge,'suggested_keep');assert.equal(examples.providers.find(p=>p.id!==suggested).owner_keep_badge,null);
    await pool.query('DELETE FROM providers WHERE id=$1',[keepId]);
    const missingKeep=await (await fetch(`${base}/api/owner/providers?q=Happy`,{headers})).json();assert.equal(missingKeep.providers[0].owner_keep_badge,null);
    await pool.query('TRUNCATE provider_directory_checks, provider_fares, providers, admin_audit_log RESTART IDENTITY CASCADE');

    // Batch loads only unique exact-name providers with no existing fares, once only.
    const seed=await pool.query("INSERT INTO providers(name,category,service_area,country_code,moderation_status,active,verified) VALUES ('North Lake Tahoe Express','shuttle','test','US','approved',true,false),('Bell Limousine','limousine','test','US','approved',true,true),('Bell Limousine','limousine','other','US','pending',false,false),('Crown Cab','taxi','test','US','approved',true,true) RETURNING id,name");
    const crown=seed.rows.find(x=>x.name==='Crown Cab');await pool.query("INSERT INTO provider_fares(provider_id,amount_cents,fare_label) VALUES($1,123,'Existing fare')",[crown.id]);
    const faresUrl=`${base}/api/owner/providers/load-published-fares`;
    assert.equal((await fetch(faresUrl,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);
    const loaded=await (await fetch(faresUrl,{method:'POST',headers,body:'{}'})).json();
    assert.equal(loaded.results.length,38);const tahoeResult=loaded.results.find(x=>x.name==='North Lake Tahoe Express');assert.equal(tahoeResult.status,'loaded');assert.equal(tahoeResult.count,2);
    assert.match(loaded.results.find(x=>x.name==='Bell Limousine').reason,/Multiple exact/);assert.match(loaded.results.find(x=>x.name==='Crown Cab').reason,/Existing fare/);assert.match(loaded.results.find(x=>x.name==='GO Airlink NYC').reason,/No exact/);
    const saved=await pool.query('SELECT * FROM provider_fares WHERE provider_id=$1 ORDER BY amount_cents',[tahoeResult.id]);assert.equal(saved.rows.length,2);assert.equal(saved.rows[0].amount_cents,6500);assert.equal(saved.rows[1].amount_cents,8500);assert.equal(saved.rows[0].currency,'USD');assert.equal(saved.rows[0].verified,false);assert.equal(saved.rows[0].moderation_status,'pending');assert.equal(saved.rows[0].effective_at,null);assert.equal(saved.rows[0].expires_at,null);assert.equal(saved.rows[0].observed_on.toISOString().slice(0,10),'2026-12-27');assert.match(saved.rows[0].source_url,/NLTE_Flyer/);
    const rowUrl=`${base}/api/owner/fares/${saved.rows[0].id}/verify-publish`;
    assert.equal((await fetch(rowUrl,{method:'PATCH',headers,body:'{}'})).status,400);
    assert.equal((await fetch(rowUrl,{method:'PATCH',headers:{'content-type':'application/json'},body:'{}'})).status,401);
    const rowExpiry=new Date(Date.now()+86400000).toISOString();
    const publishResponse=await fetch(rowUrl,{method:'PATCH',headers,body:JSON.stringify({expires_at:rowExpiry})});assert.equal(publishResponse.status,200);const published=await publishResponse.json();assert.equal(published.fare.verified,true);assert.equal(published.fare.moderation_status,'approved');
    for(const bad of ['invalid',new Date(Date.now()-86400000).toISOString(),new Date(Date.now()+31*86400000).toISOString()])assert.equal((await fetch(rowUrl,{method:'PATCH',headers,body:JSON.stringify({expires_at:bad})})).status,400);
    const auditRow=await pool.query("SELECT * FROM admin_audit_log WHERE entity_type='fare' AND action='moderate' AND entity_id=$1",[saved.rows[0].id]);assert.equal(auditRow.rowCount,1);assert.equal(auditRow.rows[0].details.verified,true);
    const unchangedProvider=await pool.query('SELECT active,verified,moderation_status FROM providers WHERE id=$1',[tahoeResult.id]);assert.equal(unchangedProvider.rows[0].active,true);assert.equal(unchangedProvider.rows[0].verified,false);assert.equal(unchangedProvider.rows[0].moderation_status,'approved');
    const otherFare=(await pool.query('SELECT verified,moderation_status FROM provider_fares WHERE id=$1',[saved.rows[1].id])).rows[0];assert.equal(otherFare.verified,false);assert.equal(otherFare.moderation_status,'pending');
    const staged=await (await fetch(`${base}/api/owner/published-fares`,{headers})).json();assert.equal(staged.fares.length,2);
    const againFare=await (await fetch(faresUrl,{method:'POST',headers,body:'{}'})).json();assert.match(againFare.results.find(x=>x.name==='North Lake Tahoe Express').reason,/Existing fare/);assert.equal((await pool.query('SELECT count(*)::int n FROM provider_fares WHERE provider_id=$1',[tahoeResult.id])).rows[0].n,2);
    await pool.query('TRUNCATE provider_directory_checks, provider_fares, providers, admin_audit_log RESTART IDENTITY CASCADE');

    const created = await fetch(`${base}/api/owner/providers`, {
      method: 'POST', headers,
      body: JSON.stringify({
        name: 'CI Integration Taxi', category: 'taxi', service_area: 'Jersey City, NJ',
        country_code: 'US', state_code: 'NJ', city: 'Jersey City', postal_code: '07302',
        phone: '+1 201 555 0101', website: 'https://ci-taxi.example',
        directory_source_url: 'https://ci-taxi.example/directory'
      })
    });
    assert.equal(created.status, 201);
    const createdBody = await created.json();
    const providerId = createdBody.provider.id;
    assert.equal(createdBody.provider.moderation_status, 'pending');

    let publicSearch = await fetch(`${base}/api/providers?state=NJ&city=Jersey%20City`);
    let publicBody = await publicSearch.json();
    assert.equal(publicBody.providers.length, 0, 'pending provider must remain private');

    const approved = await fetch(`${base}/api/owner/providers/${providerId}/moderation`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ status: 'approved', verified: true, note: 'Verified in isolated CI test.' })
    });
    assert.equal(approved.status, 200);

    // Delete requires owner authorization, explicit exact-ID confirmation, and preserves unrelated records.
    const deleteRecord=await pool.query("INSERT INTO providers(name,category,service_area,country_code,city,state_code,moderation_status) VALUES ('Delete Test','taxi','Test','US','Reno','NV','approved') RETURNING id");
    const deleteId=deleteRecord.rows[0].id, deleteUrl=`${base}/api/owner/providers/${deleteId}`;
    let deleted=await fetch(deleteUrl,{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({confirm_id:deleteId})}); assert.equal(deleted.status,401);
    deleted=await fetch(deleteUrl,{method:'DELETE',headers,body:JSON.stringify({confirm_id:providerId})}); assert.equal(deleted.status,400);
    deleted=await fetch(deleteUrl,{method:'DELETE',headers,body:JSON.stringify({confirm_id:deleteId})}); assert.equal(deleted.status,200);
    const deletedBody=await deleted.json(); assert.equal(deletedBody.deleted,true); assert.equal(deletedBody.provider.id,deleteId); assert.equal(deletedBody.provider.name,'Delete Test');
    deleted=await fetch(deleteUrl,{method:'DELETE',headers,body:JSON.stringify({confirm_id:deleteId})}); assert.equal(deleted.status,404);
    assert.equal((await pool.query('SELECT count(*)::int n FROM providers WHERE id=$1',[providerId])).rows[0].n,1);

    const row = { name:'  ci integration taxi ', category:'taxi', service_area:'Jersey City, NJ', country_code:'US', state_code:'NJ', city:'Jersey City', directory_source_url:'https://ci-taxi.example/directory' };
    const postImport = providers => fetch(`${base}/api/owner/providers/import`, {method:'POST',headers,body:JSON.stringify({providers})});
    // A unique unlocated approved record receives its first location without changing protected fields.
    await pool.query('UPDATE providers SET city=NULL,state_code=NULL WHERE id=$1',[providerId]);
    let response = await postImport([row]);
    let result = await response.json();
    assert.equal(result.updated,1); assert.equal(result.created,0); assert.equal(result.updated_providers[0].id,providerId);
    let db = await pool.query('SELECT * FROM providers WHERE id=$1',[providerId]);
    assert.equal(db.rows[0].city,'Jersey City'); assert.equal(db.rows[0].state_code,'NJ');
    assert.equal(db.rows[0].verified,true); assert.equal(db.rows[0].moderation_status,'approved');
    response=await postImport([{...row,state_code:undefined}]); result=await response.json(); assert.equal(result.updated,1);
    response=await postImport([{...row,city:undefined,state_code:undefined}]); result=await response.json(); assert.equal(result.skipped,1); assert.equal(result.created,0);
    // An earlier duplicate anywhere in inventory makes an unlocated match ambiguous, even if approved.
    await pool.query(`INSERT INTO providers(name,category,service_area,country_code,state_code,city,directory_source_url) VALUES ('Hidden Duplicate Taxi','taxi','Las Vegas','US',NULL,NULL,'https://example.com'),('Hidden Duplicate Taxi','taxi','Las Vegas','US','NV','Las Vegas','https://example.com')`);
    response=await postImport([{...row,name:'Hidden Duplicate Taxi',city:'Las Vegas',state_code:'NV'}]); result=await response.json();
    assert.equal(response.status,201); assert.equal(result.updated,0); assert.equal(result.created,0); assert.equal(result.skipped,1);
    assert.equal(result.ambiguous[0].candidate_ids.length,2); assert.equal(result.ambiguous[0].match_count,2); assert.equal(result.ambiguous[0].status_counts.pending,2);
    db=await pool.query("SELECT city,state_code FROM providers WHERE name='Hidden Duplicate Taxi' AND city IS NULL"); assert.equal(db.rows[0].state_code,null);

    response = await postImport([row]);
    assert.equal(response.status,201);
    result = await response.json();
    assert.equal(result.updated,1); assert.equal(result.created,0);
    db = await pool.query('SELECT * FROM providers WHERE id=$1',[providerId]);
    assert.equal(db.rows[0].phone,'+1 201 555 0101');
    assert.equal(db.rows[0].postal_code,'07302');
    assert.equal(db.rows[0].moderation_status,'approved'); assert.equal(db.rows[0].verified,true); assert.equal(db.rows[0].active,true);
    response = await postImport([{...row,city:'',state_code:'NJ',phone:'',postal_code:null}]);
    result=await response.json(); assert.equal(result.updated,1);
    db=await pool.query('SELECT * FROM providers WHERE id=$1',[providerId]);
    assert.equal(db.rows[0].city,'Jersey City'); assert.equal(db.rows[0].phone,'+1 201 555 0101');
    response=await postImport([{...row,city:'Miami',state_code:'FL'},{...row,city:'Miami',state_code:'FL',phone:'+1 305 555 0100'}]);
    result=await response.json(); assert.equal(result.created,1); assert.equal(result.updated,0); assert.equal(result.skipped,1);
    // Multiple same-name records in different locations and moderation states remain conflicts.
    await pool.query(`INSERT INTO providers(name,category,service_area,country_code,city,state_code,directory_source_url,moderation_status,active) VALUES ('Status Conflict','taxi','New York','US','New York','NY','https://example.com','approved',true),('Status Conflict','taxi','Miami','US','Miami','FL','https://example.com','rejected',false),('Status Conflict','taxi','Reno','US','Reno','NV','https://example.com','suspended',false)`);
    const statusBefore=await pool.query("SELECT id,city,state_code,updated_at FROM providers WHERE name='Status Conflict' ORDER BY id");
    response=await postImport([{...row,name:' status conflict ',city:'New York',state_code:'NY'}]); result=await response.json();
    assert.equal(result.created,0); assert.equal(result.updated,0); assert.equal(result.skipped,1);
    assert.equal(result.ambiguous[0].match_count,3); assert.deepEqual(result.ambiguous[0].status_counts,{pending:0,approved:1,rejected:1,suspended:1});
    const statusAfter=await pool.query("SELECT id,city,state_code,updated_at FROM providers WHERE name='Status Conflict' ORDER BY id"); assert.deepEqual(statusAfter.rows,statusBefore.rows);
    response=await postImport([{...row,city:undefined,state_code:undefined}]);
    result=await response.json(); assert.equal(result.skipped,1); assert.equal(result.ambiguous[0].row,1); assert.equal(result.ambiguous[0].match_count,2); assert.equal(result.ambiguous[0].status_counts.approved,1); assert.equal(result.ambiguous[0].status_counts.pending,1);
    response=await postImport([row]); result=await response.json(); assert.equal(result.updated,0); assert.equal(result.skipped,1); assert.equal(result.ambiguous[0].match_count,2);
    response=await postImport([{...row,city:'Miami',state_code:'FL'}, {...row,category:'invalid'}]);
    assert.equal(response.status,400);
    db=await pool.query('SELECT count(*)::int AS n FROM providers WHERE lower(trim(name))=$1',['ci integration taxi']);
    assert.equal(db.rows[0].n,2);
    await pool.query(`INSERT INTO providers(name,category,service_area,country_code,state_code,city,directory_source_url) VALUES ('CI Integration Taxi','taxi','Jersey City, NJ','US','NJ','Jersey City','https://ci-taxi.example')`);
    response=await postImport([row]); result=await response.json();
    assert.equal(result.updated,0); assert.equal(result.created,0); assert.equal(result.skipped,1); assert.equal(result.ambiguous[0].candidate_ids.length,3); assert.equal(result.ambiguous[0].match_count,3);
    await pool.query("DELETE FROM providers WHERE id<>$1 AND city='Jersey City' AND lower(trim(name))='ci integration taxi'",[providerId]);
    const before=await pool.query('SELECT service_area FROM providers WHERE id=$1',[providerId]);
    response=await postImport([{...row,service_area:'Changed area'}, {...row,category:'invalid'}]);
    assert.equal(response.status,400);
    const after=await pool.query('SELECT service_area FROM providers WHERE id=$1',[providerId]);
    assert.equal(after.rows[0].service_area,before.rows[0].service_area);
    response=await postImport(Array(101).fill(row)); assert.equal(response.status,400);
    response=await postImport([{...row,directory_source_url:''}]); assert.equal(response.status,400);

    const expiry = new Date(Date.now() + 7 * 86400000).toISOString();
    const fareCreated = await fetch(`${base}/api/owner/providers/${providerId}/fares`, {
      method: 'POST', headers,
      body: JSON.stringify({
        amount_cents: 2500, currency: 'USD', fare_label: 'CI test flat fare',
        passenger_capacity: 4, min_passengers: 1, vehicle_class: 'sedan',
        luggage_capacity: 2, source_url: 'https://ci-taxi.example/fare',
        effective_at: new Date().toISOString().slice(0, 10), expires_at: expiry, verified: true
      })
    });
    assert.equal(fareCreated.status, 201);
    const fareBody = await fareCreated.json();
    assert.equal(fareBody.fare.moderation_status, 'pending');

    const fareApproved = await fetch(`${base}/api/owner/fares/${fareBody.fare.id}/moderation`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ status: 'approved', verified: true, note: 'Source checked in CI.' })
    });
    assert.equal(fareApproved.status, 200);

    publicSearch = await fetch(`${base}/api/providers?state=NJ&city=Jersey%20City&passengers=2&bags=1`);
    publicBody = await publicSearch.json();
    assert.equal(publicBody.providers.length, 1);
    assert.equal(publicBody.providers[0].id, providerId);
    assert.equal(Number(publicBody.providers[0].amount_cents), 2500);

    const inventory = await fetch(`${base}/api/owner/providers?page=1&limit=10&q=CI%20Integration&status=approved`, { headers });
    assert.equal(inventory.status, 200);
    const inventoryBody = await inventory.json();
    assert.equal(inventoryBody.total, 1);
    assert.equal(inventoryBody.providers[0].id, providerId);
    assert.equal(inventoryBody.page, 1);

    const suspended = await fetch(`${base}/api/owner/providers/${providerId}/directory-check`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ status: 'changed', note: 'CI test: source page changed.' })
    });
    assert.equal(suspended.status, 200);

    publicSearch = await fetch(`${base}/api/providers?state=NJ&city=Jersey%20City`);
    publicBody = await publicSearch.json();
    assert.equal(publicBody.providers.length, 0, 'changed directory source must remove provider from public search');

    const audit = await fetch(`${base}/api/owner/audit-log?page=1&limit=50`, { headers });
    assert.equal(audit.status, 200);
    const auditBody = await audit.json();
    assert.ok(auditBody.total >= 4, 'owner actions should be recorded');
    assert.ok(auditBody.entries.some(entry => entry.action === 'create' && entry.entity_type === 'provider'));
    assert.ok(auditBody.entries.some(entry => entry.action === 'moderate' && entry.entity_type === 'fare'));
    assert.ok(auditBody.entries.some(entry => entry.action === 'directory_check' && entry.entity_type === 'provider'));

    const filteredAudit = await fetch(`${base}/api/owner/audit-log?entity_type=fare&limit=10`, { headers });
    assert.equal(filteredAudit.status, 200);
    const filteredAuditBody = await filteredAudit.json();
    assert.ok(filteredAuditBody.entries.length >= 2);
    assert.ok(filteredAuditBody.entries.every(entry => entry.entity_type === 'fare'));

    const history = await fetch(`${base}/api/owner/providers/${providerId}/directory-history`, { headers });
    assert.equal(history.status, 200);
    const historyBody = await history.json();
    assert.equal(historyBody.checks.length, 1);
    assert.equal(historyBody.checks[0].status, 'changed');
  } finally {
    if (server && server.exitCode === null) server.kill('SIGTERM');
    await pool.query('TRUNCATE provider_directory_checks, provider_fares, providers, admin_audit_log RESTART IDENTITY CASCADE').catch(() => {});
    await pool.end();
  }
});
