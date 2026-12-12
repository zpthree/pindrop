import {existsSync} from 'node:fs';
import {mkdir,chmod} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {MongoMemoryServer} from 'mongodb-memory-server';
if(existsSync('.env'))process.loadEnvFile('.env');
if(process.env.NODE_ENV==='production'||!['development','staging'].includes(process.env.APP_ENV?.trim()||'development'))throw new Error('Preview requires a development server and APP_ENV=development or staging');
if(process.env.PRIVATE_DEV_SETUP!=='true'||(process.env.DEV_FILE_MAIL!=='true'&&!process.env.MAILPIT_API_URL?.trim()))throw new Error('Private preview requires PRIVATE_DEV_SETUP=true and either DEV_FILE_MAIL=true or MAILPIT_API_URL; see README');
if(process.env.APP_ENV==='staging'&&!process.env.MAILPIT_API_URL?.trim())throw new Error('Staging requires Mailpit; real email is disabled');
if(!process.env.ALLOWED_EMAIL_DOMAINS||!process.env.BOOTSTRAP_ADMIN_EMAIL)throw new Error('Explicit allowed domains and bootstrap admin are required');
const origin=process.env.APP_ORIGIN||'http://localhost:5173';
const allowedOrigins=new Set(['http://localhost:5173','http://127.0.0.1:5173',...(process.env.PREVIEW_ALLOWED_ORIGINS||'').split(',').map(v=>v.trim()).filter(Boolean)]);
if(!allowedOrigins.has(origin))throw new Error('Preview origin must be explicitly allowed (set PREVIEW_ALLOWED_ORIGINS for custom origins)');
if(!/^https?:$/.test(new URL(origin).protocol)||new URL(origin).origin!==origin)throw new Error('APP_ORIGIN must be a canonical HTTP(S) origin without a path or trailing slash');
if(Buffer.byteLength(process.env.AUTH_CODE_SECRET||'')<32)throw new Error('Set AUTH_CODE_SECRET to at least 32 bytes before starting preview; see README');
await mkdir('.data',{recursive:true,mode:0o700});await chmod('.data',0o700);
let mongo;
if(!process.env.MONGODB_URI){await mkdir('.data/mongo',{recursive:true,mode:0o700});mongo=await MongoMemoryServer.create({binary:{downloadDir:resolve('.data/mongodb-binaries')},instance:{dbPath:resolve('.data/mongo'),storageEngine:'wiredTiger',ip:'127.0.0.1'}});process.env.MONGODB_URI=mongo.getUri();}
console.log('Starting private portal for '+origin+' on port 5173 with real MongoDB. Mail transport: '+(process.env.MAILPIT_API_URL?'Mailpit capture':'private file sink')+'.');
const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--host','0.0.0.0','--port','5173','--strictPort'],{stdio:'inherit',env:{...process.env,NODE_ENV:'development',APP_ORIGIN:origin}});
let stopping=false;async function stop(){if(stopping)return;stopping=true;app.kill('SIGTERM');if(mongo)await mongo.stop({doCleanup:false,force:false});}
process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());app.on('exit',async code=>{await stop();process.exitCode=code||0;});
