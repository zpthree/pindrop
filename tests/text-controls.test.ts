import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse} from 'svelte/compiler';
test('portal and popup interactive labels are text-only; portal supports email code entry',()=>{
 for(const file of ['src/routes/login/+page.svelte','extension/src/Popup.svelte']){
  const ast=parse(readFileSync(file,'utf8'));
  function visit(node:any,interactive=false){
   if(!node||typeof node!=='object')return;
   const active=interactive||['button','a'].includes(node.name);
   if(active&&node.type==='Text')assert.ok(!/[▤▦⌁↗＋→✕←]/u.test(node.data),file+' decorative interactive label');
   if(active)assert.ok(!['svg','i'].includes(node.name),file+' decorative interactive element');
   for(const [key,value] of Object.entries(node))if(key!=='parent'){if(Array.isArray(value))value.forEach(x=>visit(x,active));else if(value&&typeof value==='object')visit(value,active);}
  }visit(ast.html);
 }
 const content=readFileSync('extension/src/content.ts','utf8');
 for(const match of content.matchAll(/button\('([^']*)'/g))assert.ok(!/[＋←→✕↗]/u.test(match[1]),'extension literal button label');
 const portal=readFileSync('src/routes/login/+page.svelte','utf8');assert.match(portal,/autocomplete="one-time-code"/);assert.match(portal,/inputmode="numeric"/);assert.match(portal,/auth\/code/);
});

test('email code input uses a literal six-digit browser constraint',()=>{
 const ast=parse(readFileSync('src/routes/login/+page.svelte','utf8'));let pattern:any;
 function visit(node:any){if(!node||typeof node!=='object')return;if(node.name==='input'&&node.attributes?.some((a:any)=>a.name==='autocomplete'&&a.value?.[0]?.data==='one-time-code'))pattern=node.attributes.find((a:any)=>a.name==='pattern').value;for(const [key,value] of Object.entries(node))if(key!=='parent'){if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}}
 visit(ast.html);assert.equal(pattern.length,1);assert.equal(pattern[0].type,'MustacheTag');assert.equal(pattern[0].expression.value,'[0-9]{6}');
});
