import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
function setup({data={countryCode:'US',city:'Las Vegas',principalSubdivisionCode:'US-NV',postcode:'89101'},geoError=null,fetchImpl=null}={}){
 const html=fs.readFileSync(new URL('../admin.html',import.meta.url),'utf8');
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1],elements=new Map(),calls=[];
 function el(id){if(!elements.has(id)) elements.set(id,{value:'',textContent:'',disabled:false,handlers:{},classList:{add(){},remove(){},toggle(){}},addEventListener(t,f){this.handlers[t]=f},click(){},reset(){},scrollIntoView(){},focus(){},querySelector(){return {textContent:''}}});return elements.get(id)}
 const navigator={geolocation:{getCurrentPosition(ok,bad){if(geoError)bad(geoError);else ok({coords:{latitude:36.17,longitude:-115.14}})}}};
 const fetch=async (...args)=>{calls.push(args);return fetchImpl?fetchImpl(...args):{ok:true,json:async()=>data}};
 vm.runInNewContext(script,{document:{getElementById:el},navigator,fetch,Date,URLSearchParams,TextEncoder,TextDecoder,setTimeout,clearTimeout,console,encodeURIComponent});
 el('country_code').value='US';return {el,calls};
}
test('location fills blanks and preserves typed fields',async()=>{const {el,calls}=setup();el('city').value='My city';await el('fillLocation').handlers.click();assert.equal(el('city').value,'My city');assert.equal(el('state_code').value,'NV');assert.equal(el('postal_code').value,'89101');assert.match(calls[0][0],/latitude=36.17&longitude=-115.14/);assert.equal(calls[0][1].credentials,'omit')});
test('missing postcode and denied permission are explicit',async()=>{let s=setup({data:{countryCode:'US',city:'Las Vegas',principalSubdivisionCode:'US-NV'}});await s.el('fillLocation').handlers.click();assert.equal(s.el('postal_code').value,'');assert.match(s.el('locationStatus').textContent,/Not available: ZIP/);s=setup({geoError:{code:1}});await s.el('fillLocation').handlers.click();assert.match(s.el('locationStatus').textContent,/permission denied/i);assert.equal(s.calls.length,0)});
test('no overwrite of fields typed while lookup is pending or new form chosen',async()=>{let resolve;const s=setup({fetchImpl:()=>new Promise(r=>resolve=r)});const work=s.el('fillLocation').handlers.click();await Promise.resolve();s.el('city').value='Typed while waiting';resolve({ok:true,json:async()=>({countryCode:'US',city:'Las Vegas',principalSubdivisionCode:'US-NV',postcode:'89101'})});await work;assert.equal(s.el('city').value,'Typed while waiting');let finish;const t=setup({fetchImpl:()=>new Promise(r=>finish=r)});const pending=t.el('fillLocation').handlers.click();await Promise.resolve();t.el('newProvider').handlers.click();finish({ok:true,json:async()=>({countryCode:'US',city:'Las Vegas'})});await pending;assert.equal(t.el('city').value,'')});
test('no fill if GPS or form country is not US',async()=>{const s=setup({data:{countryCode:'CA',city:'Toronto',postcode:'M5H'}});await s.el('fillLocation').handlers.click();assert.equal(s.el('city').value,'');assert.match(s.el('locationStatus').textContent,/must both be US/)});
