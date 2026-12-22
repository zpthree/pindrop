import {loadEnv} from 'vite';
import {Script} from 'node:vm';
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
// Small uncompressed ZIP: no platform utilities needed in the production build image.
const storeBuild=process.argv.includes('--store');
const root='extension/dist',local=[],central=[];let offset=0;
const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(data){let crc=0xffffffff;for(const byte of data)crc=crcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function addEntry(relative,data){
 const name=Buffer.from(relative),crc=crc32(data);
 const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(33,12);header.writeUInt32LE(crc,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26);
 const index=Buffer.alloc(46);index.writeUInt32LE(0x02014b50);index.writeUInt16LE(20,4);index.writeUInt16LE(20,6);index.writeUInt16LE(0x800,8);index.writeUInt16LE(33,14);index.writeUInt32LE(crc,16);index.writeUInt32LE(data.length,20);index.writeUInt32LE(data.length,24);index.writeUInt16LE(name.length,28);index.writeUInt32LE(offset,42);
 local.push(header,name,data);central.push(index,name);offset+=header.length+name.length+data.length;
}
async function add(directory='',overrides={}){
 for(const entry of await readdir(join(root,directory),{withFileTypes:true})){
  const relative=directory?directory+'/'+entry.name:entry.name;
  if(entry.isDirectory()){await add(relative,overrides);continue;}if(!entry.isFile())continue;
  addEntry(relative,overrides[relative]??await readFile(join(root,relative)));
 }
}
const manifest=JSON.parse(await readFile(root+'/manifest.json','utf8'));
const portal=new URL(process.env.APP_ORIGIN||loadEnv('development',process.cwd(),'').APP_ORIGIN||'http://localhost:5173');
const portalPattern=portal.protocol+'//'+portal.hostname+'/*';
// Let the service worker contact the configured API even behind proxies that intercept OPTIONS.
manifest.host_permissions=[portalPattern];
await writeFile(root+'/manifest.json',JSON.stringify(manifest,null,2));
new Script(await readFile(root+'/content.js','utf8'));
const storeManifest={...manifest};
delete storeManifest.key;
const outFile=storeBuild?'extension/chrome-web-store/pindrop-chrome-web-store.zip':'extension/pindrop-extension.zip';
await add('',storeBuild?{'manifest.json':Buffer.from(JSON.stringify(storeManifest,null,2))}:{});
const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(central.length/2,8);end.writeUInt16LE(central.length/2,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
await writeFile(outFile,Buffer.concat([...local,directory,end]));console.log('Packaged '+outFile);
