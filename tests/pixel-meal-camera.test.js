const test = require('node:test');
const assert = require('node:assert/strict');
const {readMeal, calculateMeal, measure} = require('../android/app/src/main/assets/meal-portions.js');
const {normalizeProduct} = require('../netlify/functions/barcode-lookup.js')._test;

function product(serving_size,quantity='200 g',extra={}) {
    return readMeal(normalizeProduct({product_name:'Test',serving_size,quantity,
        nutriments:{'energy-kcal_100g':350,proteins_100g:10,...extra}},'1234567890123','fixture'));
}
function totals(m,mode,n) {
    return calculateMeal(m,mode,n,m.name).analysis.totals;
}
test('40 g serving is not 100 g and matches a fifth of a packet',()=>{
    const m = product('1 bar (40 g)');
    assert.equal(totals(m,'servings',1).calories,140);
    assert.deepEqual(totals(m,'servings',1),totals(m,'g',40));
    assert.deepEqual(totals(m,'servings',1),totals(m,'pack',20));
    assert.equal(totals(m,'g',12.5).protein_g,1.3);
});
test('do not invent a serving or silently assume a whole packet',()=>{
    const m = product('','6 x 30 g');
    assert.deepEqual(Object.keys(m.modes),['g']);
    assert.equal(m.modes.g.initial,'');
    for (const n of [0,NaN,-1,Infinity]) assert.equal(calculateMeal(m,'g',n),null);
    assert.equal(measure('2 × 125 ml'),null);
});
test('drinks and per-serving-only products',()=>{
    const m = product('250 ml','1 L',{'energy-kcal_serving':120,'energy-kcal_100g':undefined});
    assert.equal(totals(m,'pack',50).calories,240);
    assert.equal(totals(m,'ml',125).calories,60);
});
test('Australian label kJ, serving and pack columns',()=>{
    const panel={panel:true,basis:'100',unit:'ml',kj:418.4,serving:250,servingsPerPack:4};
    assert.equal(totals(readMeal(panel),'pack',25).calories,250);
    assert.equal(totals(readMeal({...panel,basis:'serving'}),'ml',125).calories,50);
    assert.throws(()=>readMeal({...panel,kcal:500}));
    assert.throws(()=>readMeal({panel:true,unreadable:true}));
});
test('photo correction scales items, macros and micronutrients together',()=>{
    const m=readMeal({foodItems:[{name:'Rice',calories:200,portion_weight_g:150}],
        totals:{calories:200,protein_g:5},micronutrients:{iron_mg:4}});
    const a=calculateMeal(m,'plate',50,m.name).analysis;
    assert.deepEqual(a.totals,{calories:100,protein_g:2.5});
    assert.equal(a.foodItems[0].portion_weight_g,75);
    assert.equal(a.micronutrients.iron_mg,2);
    assert.equal(totals(m,'g',75).calories,100);
});
