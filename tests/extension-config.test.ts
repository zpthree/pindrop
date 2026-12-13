import assert from 'node:assert/strict';
import test from 'node:test';
import {allowedExtensionOrigins,configuredExtensionIds,extensionEnabled,primaryExtensionId} from '../src/lib/server/extension-api.js';

const bundled='chrome-extension://'+'a'.repeat(32);
const storeId='abcdefghijklmnopabcdefghijklmnop';
const secondId='ponmlkjihgfedcbaponmlkjihgfedcba';

function withEnv(values:Record<string,string|undefined>,run:()=>void){
 const previous:Record<string,string|undefined>={};
 for(const [key,value] of Object.entries(values)){
  previous[key]=process.env[key];
  if(value===undefined)delete process.env[key];
  else process.env[key]=value;
 }
 try{run();}
 finally{
  for(const [key,value] of Object.entries(previous)){
   if(value===undefined)delete process.env[key];
   else process.env[key]=value;
  }
 }
}

test('extension auth stays disabled in production unless valid CHROME_EXTENSION_IDS are configured',()=>{
 withEnv({NODE_ENV:'production',APP_ENV:'production',PRIVATE_DEV_SETUP:'false',CHROME_EXTENSION_IDS:undefined},()=>{
  assert.equal(extensionEnabled(),false);
  assert.deepEqual(allowedExtensionOrigins(bundled),[]);
  assert.equal(primaryExtensionId(bundled),undefined);
 });

 withEnv({NODE_ENV:'production',APP_ENV:'production',PRIVATE_DEV_SETUP:'false',CHROME_EXTENSION_IDS:'*, https://evil.test, short, '+'q'.repeat(32)},()=>{
  assert.deepEqual(configuredExtensionIds(),[]);
  assert.equal(extensionEnabled(),false);
  assert.deepEqual(allowedExtensionOrigins(bundled),[]);
 });
});

test('valid CHROME_EXTENSION_IDS enable production extension auth and allow only configured origins',()=>{
 withEnv({NODE_ENV:'production',APP_ENV:'production',PRIVATE_DEV_SETUP:'false',CHROME_EXTENSION_IDS:` ${storeId.toUpperCase()} , ${secondId}, ${storeId} `},()=>{
  assert.deepEqual(configuredExtensionIds(),[storeId,secondId]);
  assert.equal(extensionEnabled(),true);
  assert.deepEqual(allowedExtensionOrigins(bundled),['chrome-extension://'+storeId,'chrome-extension://'+secondId]);
  assert.equal(primaryExtensionId(bundled),storeId);
 });
});

test('private development setup still allows the bundled extension origin without CHROME_EXTENSION_IDS',()=>{
 withEnv({NODE_ENV:'development',APP_ENV:'development',PRIVATE_DEV_SETUP:'true',CHROME_EXTENSION_IDS:''},()=>{
  assert.equal(extensionEnabled(),true);
  assert.deepEqual(allowedExtensionOrigins(bundled),[bundled]);
  assert.equal(primaryExtensionId(bundled),'a'.repeat(32));
 });
});
