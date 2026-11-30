const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
const {modelEntries,matches}=require('../assets/catalog-search.js');
const catalog=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../katalog/data.json')));
const find=q=>catalog.models.filter(m=>matches(modelEntries(m),q)).map(m=>String(m.art));
test('all print names and full official articles find model 4630',()=>{for(const q of ['F4630-D','f4630d','F4630 D','далматин','жираф','леопард','зебра','WS4630-15'])assert.ok(find(q).includes('4630'),q)});
test('colour and model can be entered in any order, ё and е are equivalent',()=>{for(const q of ['5120 бордовый','бордовый 5120','F4630-K коровий'])assert.equal(find(q).length,1,q);assert.deepEqual(find('4630 чёрный'),find('4630 черный'))});
test('prefix and colour must coexist in one variant',()=>{assert.equal(find('F4630 красный').length,0);assert.equal(find('W5120 голубой').length,0)});
test('clearing search restores all models and leading zeros work',()=>{assert.equal(find('').length,catalog.models.length);assert.ok(find('0182').includes('182'));assert.ok(find('182').includes('182'))});
