import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const code=html.slice(html.indexOf('function rideAppUrl('),html.indexOf('function addRideAppLink('));
function url(name,dest){const context={state:{dest,destination:dest?.label||''},encodeURIComponent};vm.runInNewContext(code,context);return context.rideAppUrl(name)}
test('Uber universal link carries only selected destination coordinates',()=>{const result=new URL(url('Uber',{lat:'40.1',lon:'-74.2',label:'Place & Street'}));assert.equal(result.origin,'https://m.uber.com');assert.equal(result.pathname,'/looking');assert.deepEqual(JSON.parse(result.searchParams.get('drop[0]')),{latitude:40.1,longitude:-74.2,addressLine1:'Place & Street'});assert.equal([...result.searchParams.keys()].length,1)});
test('without verified coordinates open Uber, and Lyft uses documented native app link',()=>{assert.equal(url('Uber',null),'https://m.uber.com/looking');assert.equal(url('Uber',{lat:200,lon:0}),'https://m.uber.com/looking');assert.equal(url('Lyft',{lat:40,lon:-74}),'lyft://ridetype');assert.equal(url('Other',null),null)});

test('Blacklane opens its official booking page without inventing trip parameters',()=>{assert.equal(url('Blacklane',{lat:40,lon:-74,label:'Destination'}),'https://www.blacklane.com/en/')});
