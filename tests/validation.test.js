import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProvider, safeUrl, normalizeMatchText, normalizePhone, websiteHost, duplicateScore, fareFreshness, fareComparability, groupTripFeasible, accessibleVehicleFit, airportFareCost, validDirectoryCheckStatus } from '../server.js';

test('normalizes a valid provider record', () => {
  const provider = normalizeProvider({
    name: 'Example Taxi',
    category: 'taxi',
    service_area: 'Jersey City, NJ',
    phone: '+1 201 555 0100',
    website: 'https://example.com'
  });
  assert.equal(provider.name, 'Example Taxi');
  assert.equal(provider.category, 'taxi');
  assert.equal(provider.name, 'Example Taxi');
});

test('rejects unsupported categories and missing service area', () => {
  assert.throws(() => normalizeProvider({ name: 'Test', category: 'unknown', service_area: 'NJ' }));
  assert.throws(() => normalizeProvider({ name: 'Test Taxi', category: 'taxi' }));
});

test('rejects unsafe URL protocols', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('https://example.com'), 'https://example.com/');
});
test('rejects unsafe phone formats', () => {
  assert.throws(() => normalizeProvider({name:'Test Taxi',category:'taxi',service_area:'NJ',phone:'call-me-now'}));
});

test('accepts supported provider categories and leaves verification to moderation', () => {
  const provider=normalizeProvider({name:'Regional Van',category:'van',service_area:'New Jersey'});
  assert.equal(provider.category,'van');
  assert.equal(provider.name,'Regional Van');
});

test('normalizes duplicate identity signals',()=>{assert.equal(normalizeMatchText('CITY-TAXI, LLC!'),'city taxi llc');assert.equal(normalizePhone('+1 (201) 555-0100'),'12015550100');assert.equal(websiteHost('https://www.example.com/book'),'example.com');});
test('detects strong provider duplicate matches',()=>{const a={name:'Metro Taxi LLC',category:'taxi',service_area:'Jersey City NJ',phone:'+1 201 555 0100',website:'https://metro.example'};const b={name:'Metro Taxi, LLC',category:'taxi',service_area:'Jersey City, NJ',phone:'201-555-0100',website:'https://www.metro.example/contact'};assert.ok(duplicateScore(a,b).score>=5);});
test('does not flag weak name similarity alone',()=>{assert.ok(duplicateScore({name:'City Cab',category:'taxi',service_area:'NJ'},{name:'City Car Service',category:'private_driver',service_area:'Barbados'}).score<5);});
test('requires current sourced fares and rejects invalid date values',()=>{const now=new Date('2026-12-26T12:00:00Z');assert.equal(fareFreshness({source_url:null,expires_at:'2026-12-30',effective_at:now},now),'missing_source');assert.equal(fareFreshness({source_url:'https://x.test',expires_at:null,effective_at:now},now),'missing_expiry');assert.equal(fareFreshness({source_url:'https://x.test',expires_at:'not-a-date',effective_at:now},now),'missing_expiry');assert.equal(fareFreshness({source_url:'https://x.test',expires_at:'2026-12-25',effective_at:now},now),'expired');assert.equal(fareFreshness({source_url:'https://x.test',expires_at:'2026-12-30',effective_at:'not-a-date'},now),'stale');assert.equal(fareFreshness({source_url:'https://x.test',expires_at:'2026-12-30',effective_at:'2026-11-01'},now),'stale');assert.equal(fareFreshness({source_url:'https://x.test',expires_at:'2027-01-10',effective_at:'2026-12-20'},now),'current');});

test('accepts and normalizes a directory source URL',()=>{const p=normalizeProvider({name:'Source Taxi',category:'taxi',service_area:'NJ',directory_source_url:'https://official.example/provider'});assert.equal(p.directory_source_url,'https://official.example/provider');});
test('rejects unsafe directory source URL',()=>{assert.throws(()=>normalizeProvider({name:'Source Taxi',category:'taxi',service_area:'NJ',directory_source_url:'javascript:alert(1)'}));});


test('directory check workflow accepts only the four reviewed outcomes',()=>{for(const status of ['reachable','changed','unreachable','needs_manual_review'])assert.equal(validDirectoryCheckStatus(status),true);for(const status of ['closed','unknown','approved',''])assert.equal(validDirectoryCheckStatus(status),false);});

test('normalizes structured nationwide provider location fields',()=>{
  const p=normalizeProvider({name:'Hudson Taxi',category:'taxi',service_area:'Hudson County',country_code:'us',state_code:'nj',city:'Jersey City',postal_code:'07302'});
  assert.equal(p.country_code,'US');
  assert.equal(p.state_code,'NJ');
  assert.equal(p.city,'Jersey City');
  assert.equal(p.postal_code,'07302');
});
test('rejects malformed structured provider location fields',()=>{
  assert.throws(()=>normalizeProvider({name:'Bad State Taxi',category:'taxi',service_area:'US',state_code:'New Jersey'}));
  assert.throws(()=>normalizeProvider({name:'Bad Country Taxi',category:'taxi',service_area:'US',country_code:'USA'}));
  assert.throws(()=>normalizeProvider({name:'Bad Postal Taxi',category:'taxi',service_area:'US',postal_code:'!'}));
});

test('ranks only fares with confirmed passenger, luggage, vehicle and route details as comparable',()=>{
 const requirements={passengers:4,bags:3,vehicle_class:'van',pickup:'Jersey City, NJ',destination:'Newark Airport'};
 const complete=fareComparability({passenger_capacity:6,luggage_capacity:4,vehicle_class:'van',pickup_area:'Jersey City, NJ',destination_area:'Newark Airport'},requirements);
 assert.equal(complete.comparable,true);
 assert.equal(complete.route_status,'route_specific');
 const unknown=fareComparability({passenger_capacity:null,luggage_capacity:null,vehicle_class:null,pickup_area:null,destination_area:null},requirements);
 assert.equal(unknown.comparable,false);
 assert.deepEqual(unknown.reasons,['passenger_capacity_unconfirmed','luggage_capacity_unconfirmed','vehicle_class_unconfirmed','route_unconfirmed']);
});
test('flags insufficient seats and luggage rather than treating the fare as a match',()=>{
 const result=fareComparability({passenger_capacity:3,luggage_capacity:1,vehicle_class:'van',pickup_area:'Jersey City',destination_area:'Newark'}, {passengers:4,bags:2,vehicle_class:'van',pickup:'Jersey City',destination:'Newark'});
 assert.equal(result.comparable,false);
 assert.ok(result.reasons.includes('insufficient_passenger_capacity'));
 assert.ok(result.reasons.includes('insufficient_luggage_capacity'));
});
test('does not require route-specific fare when no trip route was supplied',()=>{
 const result=fareComparability({passenger_capacity:4,luggage_capacity:2,vehicle_class:'suv'}, {passengers:2,bags:1});
 assert.equal(result.comparable,true);
 assert.equal(result.route_status,'general_rate');
});


test('group trip can combine smaller vehicles for a party larger than 20',()=>{
 const fares=[
  {min_passengers:1,passenger_capacity:12,luggage_capacity:8},
  {min_passengers:1,passenger_capacity:12,luggage_capacity:8}
 ];
 assert.equal(groupTripFeasible(fares,20,12),true);
 assert.equal(groupTripFeasible(fares,21,17),false);
});
test('group trip respects each fare minimum passenger count',()=>{
 assert.equal(groupTripFeasible([
  {min_passengers:3,passenger_capacity:8,luggage_capacity:4},
  {min_passengers:3,passenger_capacity:8,luggage_capacity:4}
 ],5,4),false);
 assert.equal(groupTripFeasible([
  {min_passengers:3,passenger_capacity:8,luggage_capacity:4},
  {min_passengers:3,passenger_capacity:8,luggage_capacity:4}
 ],6,8),true);
});
test('group trip rejects unknown or insufficient luggage capacity',()=>{
 assert.equal(groupTripFeasible([{min_passengers:1,passenger_capacity:10,luggage_capacity:null}],8,2),false);
 assert.equal(groupTripFeasible([{min_passengers:1,passenger_capacity:10,luggage_capacity:1}],8,2),false);
});

test('group trip rejects unknown luggage capacity when luggage is requested',()=>{
 assert.equal(groupTripFeasible([{min_passengers:1,passenger_capacity:10,luggage_capacity:null}],8,0),true);
 assert.equal(groupTripFeasible([{min_passengers:1,passenger_capacity:10,luggage_capacity:null}],8,1),false);
});

test('accessible fare requires wheelchair class, enough spaces and a confirmed ramp or lift',()=>{
 assert.equal(accessibleVehicleFit({vehicle_class:'wheelchair_accessible',wheelchair_spaces:2,boarding_method:'ramp'},2),true);
 assert.equal(accessibleVehicleFit({vehicle_class:'wheelchair_accessible',wheelchair_spaces:1,boarding_method:'lift'},2),false);
 assert.equal(accessibleVehicleFit({vehicle_class:'wheelchair_accessible',wheelchair_spaces:2,boarding_method:'not_specified'},1),false);
 assert.equal(accessibleVehicleFit({vehicle_class:'van',wheelchair_spaces:2,boarding_method:'ramp'},1),false);
});
test('airport all-in price requires confirmed fee statuses and adds excluded charges',()=>{
 const base={amount_cents:10000,airport_fee_status:'included',parking_fee_status:'not_applicable',toll_fee_status:'included'};
 assert.equal(airportFareCost(base),10000);
 assert.equal(airportFareCost({...base,airport_fee_status:'unknown'}),null);
 assert.equal(airportFareCost({...base,parking_fee_status:'excluded',parking_fee_cents:null}),null);
 assert.equal(airportFareCost({...base,parking_fee_status:'excluded',parking_fee_cents:1500,toll_fee_status:'excluded',toll_fee_cents:800}),12300);
});
test('accessible fare rejects invalid requested wheelchair counts',()=>{
 assert.equal(accessibleVehicleFit({vehicle_class:'wheelchair_accessible',wheelchair_spaces:8,boarding_method:'lift'},0),false);
 assert.equal(accessibleVehicleFit({vehicle_class:'wheelchair_accessible',wheelchair_spaces:8,boarding_method:'lift'},9),false);
});
