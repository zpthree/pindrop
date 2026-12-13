// Run after npm run build. The proxy supplies the connection address, just as
// the documented single-hop deployment does. No login emails are generated.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer, request} from 'node:http';
import {MongoClient,ObjectId} from 'mongodb';
import {MongoMemoryServer} from 'mongodb-memory-server';

const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
const host='127.0.0.1',port=5198;
const proxy=createServer((req,res)=>{
 const upstream=request({host,port,path:req.url,method:req.method,headers:{
  ...req.headers,'x-forwarded-for':req.socket.remoteAddress
 }},response=>{res.writeHead(response.statusCode);response.pipe(res);});
 upstream.on('error',()=>{res.writeHead(502);res.end();});
 req.pipe(upstream);
});
proxy.listen(0,host);
await once(proxy,'listening');
const origin='http://'+host+':'+proxy.address().port;
// An idle server must drain persisted jobs even before the first request.
// A nonexistent account exercises cancellation without contacting a mail provider.
const client=await new MongoClient(mongo.getUri()).connect();
const notifications=client.db('proxy_check').collection('notifications');
const job=await notifications.insertOne({organizationId:'000000000000000000000001',recipientId:String(new ObjectId()),
 kind:'mention',delivery:{dueAt:new Date(0),frequency:'daily'}});
const app=spawn(process.execPath,['build'],{env:{
 ...process.env,NODE_ENV:'production',APP_ENV:'production',APP_ORIGIN:origin,ORIGIN:origin,
 HOST:host,PORT:String(port),ADDRESS_HEADER:'x-forwarded-for',XFF_DEPTH:'1',
 AUTH_CODE_SECRET:'synthetic-adapter-check-secret-at-least-32-bytes',
 MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'proxy_check',
 BOOTSTRAP_ADMIN_EMAIL:'admin@example.test'
},stdio:'ignore'});
function attempt(localAddress,index=0){
 return new Promise((resolve,reject)=>{
  const req=request(origin+'/api/auth/request',{method:'POST',localAddress,agent:false,
   headers:{Origin:origin,'Content-Type':'application/json'}},res=>{res.resume();resolve(res.statusCode);});
  req.on('error',reject);
  req.end(JSON.stringify({email:'unapproved'+index+'@closed.test'}));
 });
}
try{
 const pending={_id:job.insertedId,delivery:{$exists:true}};
 for(let i=0;i<100&&await notifications.findOne(pending);i++)await new Promise(resolve=>setTimeout(resolve,100));
 assert.equal(await notifications.countDocuments(pending),0,'notification worker did not start before first HTTP request');
 let ready=false;
 for(let i=0;i<100&&!ready;i++){
  ready=(await fetch(origin+'/api/me')).status===401;
  if(!ready)await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(ready,'production adapter failed to start');
 for(let i=0;i<10;i++)assert.equal(await attempt('127.0.0.1',i),200);
 assert.equal(await attempt('127.0.0.1'),429);
 assert.equal(await attempt('127.0.0.2'),200);
 console.log('PASS production adapter: one client reaches its limit, a second client through the same proxy is independent');
}finally{
 proxy.close();
 try{
  if(app.exitCode===null&&app.signalCode===null){
   const done=once(app,'exit');
   app.kill('SIGTERM');
   const timeout=setTimeout(()=>app.kill('SIGKILL'),10000);
   const [code,signal]=await done;
   clearTimeout(timeout);
   assert.equal(signal,null,'production adapter did not shut down cleanly');
   assert.equal(code,0);
  }
 }finally{await client.close();await mongo.stop();}
}
