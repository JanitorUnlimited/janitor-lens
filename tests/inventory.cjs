const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const source = readFileSync(resolve(__dirname,'../src-tauri/scripts/inventory.js'),'utf8');
const inventory = Function(source+'\nreturn lensInventory')();

const coin = {id:'coin',name:'Gold',quantity:5,category:'currency'};
const bread = {name:'Bread',category:'food',quantity:1};
const base = {items:inventory.items([
  {...coin,owner:'{{user}}'},
  {...coin,id:'merchant',owner:'Alice',quantity:42},
  {id:'secret',name:'Archive key',category:'access',tags:['Important','secret']},
  {id:'home',name:'Apartment key',category:'access'},
])};
const purchase = amount=>({transaction:{remove:[{id:'coin',quantity:amount}],add:[bread]}});

test('manual inventory normalization validates IDs, counts, tags, sizes and ownership',()=>{
  const [item] = inventory.items([{...bread,tags:['Groceries','groceries'],owner:' {{CHAR}} '}]);
  assert.match(item.id,/^[a-zA-Z0-9_-]{1,48}$/);
  assert.equal(item.owner,'char');
  assert.deepEqual(item.tags,['groceries']);
  for (const row of [{quantity:0},{quantity:-1},{quantity:0.2},{quantity:2**31},{quantity:'1'},
    {name:' '},{name:'a'.repeat(81)},{id:'a b'},{category:'invalid'},{owner:'a'.repeat(49)},
    {tags:Array(7).fill('tag')},{tags:['x'.repeat(25)]},{tags:['ﬀ'.repeat(24)]}]) {
    assert.throws(()=>inventory.items([{...bread,...row}]));
  }
  assert.throws(()=>inventory.items([coin,coin]),/Duplicate/);
  assert.throws(()=>inventory.items(Array(129).fill(bread)),/128/);
});

test('inventory_search scopes results to owner and filters without modifying stored items',()=>{
  assert.equal(inventory.tool.function.name,'inventory_search');
  const lookup = args=>inventory.search(base,args).result;
  const found = lookup({category:'currency'});
  assert.deepEqual(found.items.map(i=>i.id),['coin']);
  found.items[0].quantity = 0;
  assert.equal(base.items[0].quantity,5);
  assert.deepEqual(lookup({owner:'Alice',category:'currency'}).items.map(i=>i.id),['merchant']);
  assert.deepEqual(lookup({name:'KEY',tag:'secret'}).items.map(i=>i.id),['secret']);
  assert.deepEqual(lookup({owner:'Alice',category:'food'}).items,[]);
  for (const args of [null,{}, {owner:'user'}, {category:'all'}, {category:'food',action:'add'}]) {
    assert.ok(lookup(args).error);
  }
});

test('exact tag aliases find balances and returned IDs credit without renaming or creating duplicates',()=>{
  const usd={...coin,name:'US Dollars',tags:['$', 'usd', 'bucks', 'cash']};
  const cash={items:inventory.items([usd,{...coin,id:'cad',name:'Canadian Dollars',tags:['$', 'cad', 'cash']},
    {...usd,id:'alice',owner:'Alice'}])};
  const ids=args=>inventory.search(cash,args).result.items.map(i=>i.id);
  assert.deepEqual(ids({name:'BuCKs'}),['coin']);
  assert.deepEqual(ids({name:'buck'}),[]);
  assert.deepEqual(ids({name:'$'}),['coin','cad']);
  assert.deepEqual(ids({name:'$',tag:'USD'}),['coin']);
  assert.deepEqual(ids({name:'bucks',category:'food'}),[]);
  const credit={add:[{id:'coin',quantity:7}]};
  const result=inventory.resolve(cash,credit,[],new Set(['coin']));
  assert.equal(result.error,'');
  assert.deepEqual(result.items,[{...cash.items[0],quantity:12},...cash.items.slice(1)]);
  assert.equal(cash.items[0].quantity,5);
  assert.match(inventory.resolve(cash,credit,[],new Set(['alice'])).error,/Look up/);
  for (const add of [{name:'$',category:'currency'},{name:'Bucks',category:'currency'},
    {name:'US DOLLARS',category:'currency',tags:['money']},{id:'missing'},{id:'coin',owner:'Alice'},
    {id:'coin',tags:[]},{id:'coin',quantity:2147483647}]) {
    const invalid=inventory.resolve(cash,{remove:[{id:'coin'}],add:[add]});
    assert.ok(invalid.error);
    assert.deepEqual(invalid.items,cash.items);
  }
  const added=inventory.resolve(cash,{add:[{category:'currency',name:'Australian Dollars',tags:['$','cash']}]});
  assert.equal(added.items.length,4);
});

test('failed payments and malformed late changes roll back the entire batch',()=>{
  for (const command of [purchase(10),{changes:[{action:'add',...bread},{action:'remove',id:'coin',quantity:10}]},
    {transaction:{remove:[],add:[bread]}},{transaction:{remove:[{id:'coin',quantity:1}]}},
    {changes:[{action:'add',...bread},{action:'mint',quantity:9}]},
    {changes:[{action:'remove',id:'coin',owner:'Alice'}]},
    {changes:[{action:'remove',id:'coin',quantity:0}]},
    {changes:[{action:'remove',id:'coin',quantity:2},{action:'remove',id:'coin',quantity:4}]},
    {changes:[{action:'add',...bread}],transaction:purchase(1).transaction}]) {
    const next = inventory.resolve(base,command);
    assert.ok(next.error);
    assert.deepEqual(next.items,base.items);
    assert.equal(inventory.context(next).error,next.error);
  }
  assert.equal(base.items[0].quantity,5);
  assert.equal(base.items.length,4);
});

test('currency must be checked in tool mode, and a valid purchase changes only this branch',()=>{
  assert.match(inventory.resolve(base,purchase(2),[],true).error,/lookup/);
  assert.match(inventory.resolve(base,purchase(2),[],new Set(['merchant'])).error,/lookup/);
  const {summary,result} = inventory.search(base,{category:'currency'});
  const next = inventory.resolve(base,purchase(2),[summary],new Set(result.items.map(i=>i.id)));
  assert.equal(next.error,'');
  assert.equal(next.items[0].quantity,3);
  assert.equal(next.items.at(-1).name,'Bread');
  assert.deepEqual(next.lookups,[summary]);
  assert.equal(base.items[0].quantity,5);
  assert.deepEqual(inventory.context(next),{});
  const spendAll = inventory.resolve(next,{changes:[
    {action:'remove',owner:'user',name:'Gold',category:'currency',quantity:3},
    {action:'add',...bread}
  ]});
  assert.equal(spendAll.error,'');
  assert.equal(spendAll.items.at(-1).quantity,2);
  assert.equal(spendAll.items.find(i=>i.id==='coin'),undefined);
  assert.equal(spendAll.items.find(i=>i.id==='merchant').quantity,42);
});

test('direct finds, transfer and consumption run after the reply, with no tool call',()=>{
  const found = inventory.resolve(base,{changes:[{action:'add',...bread,quantity:3}]},[],true);
  assert.equal(found.error,'');
  const transferred = inventory.resolve(found,{changes:[
    {action:'transfer',to:'Alice',id:'secret'},
    {action:'transfer',to:'Alice',id:found.items.at(-1).id,quantity:2}
  ]},[],true);
  assert.equal(transferred.error,'');
  const key = transferred.items.find(i=>i.id==='secret');
  assert.equal(key.owner,'Alice');
  assert.deepEqual(key.tags,['important','secret']);
  const stacks = transferred.items.filter(i=>i.name==='Bread');
  assert.notEqual(stacks[0].id,stacks[1].id);
  assert.deepEqual(stacks.map(i=>[i.owner,i.quantity]),[['user',1],['Alice',2]]);
  const consumed = inventory.resolve(transferred,{remove:[{owner:'Alice',name:'Bread',category:'food',quantity:1}]});
  assert.equal(consumed.items.at(-1).quantity,1);
  assert.equal(found.items.at(-1).quantity,3);
  assert.equal(found.items.find(i=>i.id==='secret').owner,'user');
});

test('ambiguous names are rejected and show/prepare scopes last just one turn',()=>{
  const state = {items:inventory.items([coin,{...coin,id:'other'}])};
  assert.match(inventory.resolve(state,{remove:[{name:'Gold',category:'currency'}]}).error,/Ambiguous/);
  const shown = inventory.resolve(base,{show:['food'],prepare:['access']});
  assert.deepEqual(shown.show,['food']);
  const data = inventory.context(shown);
  assert.ok(data.categories.includes('food'));
  assert.ok(data.items.every(i=>i.category==='access'));
  assert.equal(data.items.length,2);
  assert.deepEqual(inventory.context(inventory.resolve(shown,null)),{});
  assert.doesNotMatch(inventory.instructions(shown,true),/Archive key/);
  assert.match(inventory.instructions(shown,true),/inventory_search/);
  assert.doesNotMatch(inventory.instructions(shown,false),/inventory_search/);
});
