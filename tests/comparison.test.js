import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('comparison shows real categories, missing fares, cheapest listed and AI fallback',async()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const script=html.slice(html.indexOf('let comparisonResults=[];'),html.indexOf('async function searchDirectory()'));
 const elements={};
 function element(id){return elements[id] ||= {textContent:'',children:[],append(...x){this.children.push(...x)},replaceChildren(){this.children=[]},showModal(){this.open=true},close(){this.open=false}}}
 const document={createElement:()=>({textContent:'',children:[],append(...x){this.children.push(...x)}})};
 const ctx={document,$:element,Intl,Map,Number,Math,addRideAppLink:()=>{},fetch:async()=>({ok:false,json:async()=>({})})};
 vm.createContext(ctx);vm.runInContext(script,ctx);
 const results=[{name:'Bus firm',category:'other',amount_cents:null,phone:'+1 (201) 555-0100',passenger_capacity:null,luggage_capacity:null,wheelchair_spaces:null,verified:false},{name:'Car',category:'rideshare',amount_cents:1250,phone:'+1 305 555 0101',currency:'USD',passenger_capacity:4,luggage_capacity:2,wheelchair_spaces:0,verified:true,booking_url:'https://example.com'}];
 ctx.results=results;vm.runInContext('comparisonResults=results',ctx);await element('compareCategories').onclick();
 assert.match(element('comparisonCheapest').textContent,/Car.*\$12.50/);assert.match(element('comparisonCheapest').textContent,/unknown, not more expensive/);
 assert.equal(element('comparisonCategories').children.length,2);assert.equal(element('comparisonCategories').children[0].children[0].textContent,'rideshare');
 assert.match(element('comparisonAI').textContent,/unavailable/);
 ctx.results=[results[0]];vm.runInContext('comparisonResults=results',ctx);await element('compareCategories').onclick();
 assert.match(element('comparisonCheapest').textContent,/No fare is listed/);
 const card=element('comparisonCategories').children[0].children[2];assert.match(card.children[2].textContent,/Fare: not listed/);assert.equal(card.children[2].children[0].href,'tel:+12015550100');assert.match(card.children[2].children[0].textContent,/201.*555-0100 to confirm price/);assert.match(card.children[1].textContent,/Passengers: not listed/);assert.match(card.children[1].textContent,/unverified/);
});
