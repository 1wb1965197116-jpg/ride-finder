import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script = fs.readFileSync(new URL('../admin.html',import.meta.url),'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const tick = () => new Promise(resolve => setImmediate(resolve));
function makePage(storage, sessionStatus=200) {
  const els=new Map(), calls=[];
  function el(id) {
    if(!els.has(id)) {
      const classes=new Set(['hidden']);
      els.set(id,{id,value:'',textContent:'',disabled:false,handlers:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),toggle(){},contains:x=>classes.has(x)},addEventListener(type,fn){this.handlers[type]=fn},click(){},replaceChildren(){},append(){},querySelector(){return {textContent:''}}});
    }
    return els.get(id);
  }
  const localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const fetch=async(url,options={})=>{
    calls.push({url,options});
    if(url==='/api/health')return {ok:true,json:async()=>({databaseConfigured:true})};
    if(url==='/api/owner/session')return {ok:sessionStatus===200,status:sessionStatus,json:async()=>sessionStatus===200?{authorized:true}:{error:'Owner authorization required.'}};
    return {ok:true,json:async()=>({records:[]})};
  };
  vm.runInNewContext(script,{document:{getElementById:el,createElement:()=>({append(){}})},localStorage,fetch,Date,URLSearchParams,setTimeout,clearTimeout,console});
  return {el,calls};
}
test('remembers only after authentication, reconnects on reload, and signs out',async()=>{
  const storage=new Map(); const first=makePage(storage);
  first.el('token').value='test-only-token';
  await first.el('connect').handlers.click(); await tick();
  assert.equal(storage.get('rideFinderOwnerToken'),'test-only-token');
  assert.equal(first.el('token').value,'');
  assert.equal(first.el('providerPanel').classList.contains('hidden'),false);
  const next=makePage(storage); await tick();
  assert.equal(next.calls.find(c=>c.url==='/api/owner/session').options.headers.Authorization,'Bearer test-only-token');
  assert.equal(next.el('providerPanel').classList.contains('hidden'),false);
  next.el('forgetToken').handlers.click();
  assert.equal(storage.has('rideFinderOwnerToken'),false);
  assert.equal(next.el('providerPanel').classList.contains('hidden'),true);
  const third=makePage(storage); await tick(); assert.equal(third.calls.length,0);
});
test('invalid saved token is removed without unlocking admin',async()=>{
  const storage=new Map([['rideFinderOwnerToken','test-only-invalid']]);
  const page=makePage(storage,401); await tick();
  assert.equal(storage.has('rideFinderOwnerToken'),false);
  assert.equal(page.el('providerPanel').classList.contains('hidden'),true);
  assert.match(page.el('authStatus').textContent,/Access denied/);
});
test('transient service failure retains saved token',async()=>{
  const storage=new Map([['rideFinderOwnerToken','test-only-token']]);
  const page=makePage(storage,503); await tick();
  assert.equal(storage.has('rideFinderOwnerToken'),true);
  assert.equal(page.el('providerPanel').classList.contains('hidden'),true);
});
