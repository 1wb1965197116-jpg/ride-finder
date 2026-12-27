import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeProvider } from '../server.js';
test('quick add uses pending provider endpoint and preserves the manual form', async () => {
  const html = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {id, value:'', textContent:'', disabled:false, handlers:{}, classList:{add(){},remove(){},toggle(){}}, addEventListener(type, fn){this.handlers[type]=fn}, click(){}, querySelector(){return {textContent:''}}});
    return elements.get(id);
  }
  const requests=[];
  const fetch = async (url, options) => {
    requests.push({url,options});
    return {ok:true,json:async()=>({provider:{id:'42'},possible_duplicate:{name:'Existing Uber'}})};
  };
  vm.runInNewContext(script,{document:{getElementById:element},fetch,Date,URLSearchParams,TextEncoder,TextDecoder,setTimeout,clearTimeout,console});
  element('name').value='Manual work in progress';
  element('quickProvider').value='uber';
  await element('addQuickProvider').handlers.click();
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,'/api/owner/providers');
  assert.equal(requests[0].options.method,'POST');
  const payload=JSON.parse(requests[0].options.body);
  assert.equal(payload.name,'Uber');
  assert.equal(normalizeProvider(payload).category,'rideshare');
  assert.match(element('quickProviderStatus').textContent,/review queue/);
  assert.match(element('quickProviderStatus').textContent,/Possible duplicate: Existing Uber/);
  assert.equal(element('name').value,'Manual work in progress');
  assert.equal(element('addQuickProvider').disabled,false);
  assert.equal(element('quickProvider').value,'');
});
