import {error} from '@sveltejs/kit';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import type {RequestHandler} from './$types';

const pdfRoot=dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const formats=new Map([
 ['wasm',/^[a-z0-9_-]+\.(?:wasm|js)$/i],
 ['cmaps',/^[a-z0-9_-]+\.bcmap$/i],
 ['standard_fonts',/^[a-z0-9_-]+\.(?:pfb|ttf)$/i]
]);

export const GET:RequestHandler=async({params:{group,name}})=>{
 if(name.length>128||!formats.get(group)?.test(name))error(404);
 const bytes=await readFile(join(pdfRoot,group,name)).catch((cause:NodeJS.ErrnoException)=>{
  if(cause.code==='ENOENT'||cause.code==='ENAMETOOLONG')error(404);
  throw cause;
 });
 return new Response(new Uint8Array(bytes),{headers:{
  'Content-Type':/\.wasm$/i.test(name)?'application/wasm':/\.js$/i.test(name)?'text/javascript':'application/octet-stream',
  'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'
 }});
};
