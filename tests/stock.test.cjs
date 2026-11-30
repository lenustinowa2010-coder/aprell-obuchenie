const {test} = require('node:test');
const assert = require('node:assert/strict');
const {validate, stale, select} = require('../assets/stock.js');
const product = {sku:'F4630-01',title:'Сумка F4630 Чёрный',url:'https://aprellshop.ru/catalog/sumka/mini-sumki/f4630-01',status:'matched',quantities:{warehouse:4,galereya:0,hollywood:-1}};
const data = () => ({schemaVersion:1,source:'1C UNF',asOf:'2026-11-30T13:00:00+03:00',products:[structuredClone(product)],unmatchedStock:[]});
test('valid stock preserves real zeros and negative balances',()=>{assert.equal(validate(data()).products[0].quantities.hollywood,-1)});
test('unmatched is unknown, never zero',()=>{const d=data(); d.products[0].status='unmatched'; assert.throws(()=>validate(d)); d.products[0].quantities={warehouse:null,galereya:null,hollywood:null}; assert.equal(validate(d).products[0].quantities.warehouse,null)});
test('invalid stock cannot replace the last good snapshot',()=>{for(const change of [p=>p.url='https://evil.example/',p=>p.quantities.warehouse='4',p=>p.quantities.galereya=null]){const d=data();change(d.products[0]);assert.throws(()=>validate(d))}});
test('old snapshots are visibly stale even if the browser just fetched them',()=>{const d=data();assert.equal(stale(d,Date.parse(d.asOf)+91*60000),true);assert.equal(stale(d,Date.parse(d.asOf)+30*60000),false)});
test('search includes official colour and exact prefixes',()=>{const rows=[product,{...product,sku:'4630-01',title:'Сумка 4630 Чёрный'}]; assert.equal(select(rows,'F4630 черный','',false).length,1); assert.equal(select(rows,'','galereya',true).length,0);assert.equal(select(rows,'','warehouse',true).length,2)});
const {productForURL} = require('../assets/stock.js');
test('model rows match the complete official URL, preserving colour and prefix',()=>{
 const d=data();d.products.push({...product,sku:'4630-01',url:'https://aprellshop.ru/catalog/sumka/mini-sumki/4630-01'});
 assert.equal(productForURL(d,'https://aprellshop.ru/catalog/sumka/mini-sumki/F4630-01/?x=1').sku,'F4630-01');
 assert.equal(productForURL(d,'https://aprellshop.ru/catalog/sumka/mini-sumki/f4630-02'),null);
 assert.equal(productForURL(d,'https://evil.example/catalog/sumka/mini-sumki/f4630-01'),null);
});
test('verified former URLs work but conflicting aliases stay unknown',()=>{
 const d=data();const old='https://aprellshop.ru/catalog/sumka/mini-sumki/old-colour';d.products[0].urls=[old];
 assert.equal(productForURL(d,old).sku,'F4630-01');
 d.products.push({...product,sku:'OTHER',urls:[old]});assert.equal(productForURL(d,old),null);
});
test('retired official page uses separately verified manager row, never guesses from base model',()=>{
 const d=data(); const url='https://aprellshop.ru/catalog/sumka/mini-sumki/s4630-20';
 d.modelStocks=[{url,status:'matched',quantities:{warehouse:2,galereya:1,hollywood:0}}];validate(d);
 assert.equal(productForURL(d,url).quantities.warehouse,2);
 assert.equal(productForURL(d,url.replace('-20','-99')),null);
 d.modelStocks[0].quantities.hollywood=null;assert.throws(()=>validate(d));
});
