import {bundledExtensionOrigin} from '$lib/server/bundled-extension';
import type {RequestHandler} from './$types';
import {json} from '@sveltejs/kit';
import {getStore} from '$lib/server/db';
import {allowedEmail,normalizeEmail,Problem,textInput,requireAdmin} from '$lib/server/policy';
import {requestGate} from '$lib/server/security';
import {sendLogin,sendExtensionCode,sendReviewRequest} from '$lib/server/mail';
import {oid,presentUser,type User} from '$lib/server/store';
const handler:RequestHandler=async(event)=>{
 const {request,cookies,params,url}=event;let cors:string|null=null;
 const headers:Record<string,string>={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
 try {
  const portal=new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin;
  const extensions=(process.env.EXTENSION_ORIGINS||'').split(',').map(x=>x.trim()).filter(x=>/^chrome-extension:\/\/[a-p]{32}$/.test(x));
  extensions.push(bundledExtensionOrigin);
  cors=requestGate(request,portal,extensions);
  if(cors){headers['Access-Control-Allow-Origin']=cors;headers['Access-Control-Allow-Credentials']='true';headers.Vary='Origin';headers['Access-Control-Allow-Headers']='Authorization, Content-Type, X-Fieldnote-Extension';headers['Access-Control-Allow-Methods']='GET, POST, PATCH, DELETE, OPTIONS';}
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  const store=await getStore();const path=params.path||'';const method=request.method;
  let body:any={};
  if(['POST','PATCH','DELETE'].includes(method)){
   if(!request.headers.get('content-type')?.startsWith('application/json'))throw new Problem(415,'JSON required');
   const reader=request.body?.getReader();let total=0;const chunks:Uint8Array[]=[];
   if(reader){while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>2900000){await reader.cancel();throw new Problem(413,'Payload too large');}chunks.push(value);}}
   try{body=JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{throw new Problem(400,'Invalid JSON');}
   if(!body||typeof body!=='object'||Array.isArray(body))throw new Problem(400,'JSON object required');
  }
  const reply=(value:unknown,status=200)=>json(value,{status,headers});
  if(path==='branding'&&method==='GET')return reply(await store.getBranding());
  if(path==='auth/request'&&method==='POST'){
   if(cors)throw new Problem(403,'Use portal to sign in');
   await store.rate(`login-ip:${event.getClientAddress()}`,10,15*60e3);
   const email=normalizeEmail(body.email);
   if(!allowedEmail(email,process.env.ALLOWED_EMAIL_DOMAINS||''))throw new Problem(403,'Email domain is not allowed');
   await store.rate(`login-email:${email}`,3,15*60e3);
   const [challenge,branding]=await Promise.all([store.issueChallenge(email),store.getBranding()]);await sendLogin(email,challenge.token,portal,challenge.code,branding.appName);return reply({ok:true});
  }
  if(['auth/consume','auth/code'].includes(path)&&method==='POST'){
   if(cors)throw new Problem(403,'Use portal to sign in');
   await store.rate(`consume:${event.getClientAddress()}`,30,15*60e3);
   const invalid=()=>reply({error:'Invalid or expired sign-in credentials',code:'INVALID_LOGIN'},401);
   let auth;
   if(path==='auth/code'){
    // Count all submitted identities, including unknown/disallowed emails, before validation.
    const identity=typeof body.email==='string'?body.email.trim().toLowerCase().slice(0,254):'';
    await store.rate(`code-email:${identity}`,10,15*60e3);
    let email:string;try{email=normalizeEmail(body.email);}catch{return invalid();}
    if(typeof body.code!=='string'||!/^\d{6}$/.test(body.code)||!allowedEmail(email,process.env.ALLOWED_EMAIL_DOMAINS||''))return invalid();
    auth=await store.consumeCode(email,body.code,process.env.BOOTSTRAP_ADMIN_EMAIL||'');
   }else{
    if(typeof body.token!=='string'||!body.token||body.token.length>100)return invalid();
    auth=await store.consumeLogin(body.token,process.env.BOOTSTRAP_ADMIN_EMAIL||'');
   }
   if(!auth)return invalid();
   if(!allowedEmail(auth.user.email,process.env.ALLOWED_EMAIL_DOMAINS||'')){await store.logout(auth.token);throw new Problem(403,'Email domain is not allowed');}
   cookies.set('feedback_session',auth.token,{path:'/',httpOnly:true,secure:process.env.NODE_ENV==='production'||portal.startsWith('https:'),sameSite:'lax',maxAge:7*86400});return reply({user:presentUser(auth.user)});
  }
  const inviteRequest=/^invitations\/([A-Za-z0-9_-]{43})\/request$/.exec(path);
  if(inviteRequest&&method==='POST'){
   if(cors)throw new Problem(403,'Use the invitation page');
   await store.rate(`invite-ip:${event.getClientAddress()}`,10,15*60e3);
   const email=normalizeEmail(body.email);await store.rate(`invite-email:${email}`,3,15*60e3);
   const challenge=await store.requestExtensionCode(inviteRequest[1],email);
   if(challenge){const branding=await store.getBranding();await sendExtensionCode(email,challenge.code,challenge.expiresAt,portal,branding.appName);}
   return reply({ok:true});
  }
  const visitorFeedback=/^visitor-feedback\/([a-f0-9]{24})$/.exec(path);
  if(visitorFeedback&&method==='POST'){
   if(cors)throw new Problem(403,'Use the website feedback form');
   await store.rate(`visitor-feedback:${event.getClientAddress()}`,20,15*60e3);
   await store.rate(`visitor-project:${visitorFeedback[1]}`,100,15*60e3);
   await store.submitVisitorFeedback(visitorFeedback[1],body);return reply({ok:true},201);
  }
  if(path==='pair/exchange'&&method==='POST'){
   if(!cors)throw new Problem(403,'Pairing exchange requires an allowed extension');
   await store.rate(`pair:${event.getClientAddress()}`,30,15*60e3);
   const identity=typeof body.email==='string'?body.email.trim().toLowerCase().slice(0,254):'';
   await store.rate(`extension-email:${identity}`,10,15*60e3);
   const device=await store.exchangeExtensionCode(identity,body.code);if(!device)throw new Problem(401,'Invalid or expired email and code. Request a new code from your invitation link.');return reply(device);
  }
  const bearer=request.headers.get('authorization');let scope:string|undefined;let user:User|null=null;
  if(bearer){if(!/^Bearer [A-Za-z0-9_-]{43}$/.test(bearer))throw new Problem(401,'Invalid bearer');const device=await store.device(bearer.slice(7));if(device){scope=device.projectId;user=await store.db.collection<User>('users').findOne({_id:device.userId});}}
  else if(!cors) user=await store.session(cookies.get('feedback_session')||'');
  if(!user||(!scope&&!allowedEmail(user.email,process.env.ALLOWED_EMAIL_DOMAINS||'')))throw new Problem(401,'Authentication required');
  user=await store.ensureProfile(user);
  await store.rate(`user:${user._id}`,180);
  const portalOnly=()=>{if(cors||bearer)throw new Problem(403,'Portal session required');};
  let accessibleProjects:Awaited<ReturnType<typeof store.extensionProjects>>|undefined;
  const extensionProjects=async()=>accessibleProjects??=await store.extensionProjects(user!,scope!);
  const scopeProject=async(id:string)=>{if(scope&&!(await extensionProjects()).some(project=>String(project._id)===id))throw new Problem(403,'Your account does not have access to this project');};
  if(path==='extension/sign-in'&&method==='POST'){
   portalOnly();await store.rate(`extension-sign-in:${user._id}`,10,15*60e3);
   return reply(await store.portalExtensionCode(user,textInput(body.projectId,'project',24)));
  }
  if(path==='me'&&method==='PATCH')return reply({user:await store.updateProfile(user,body)});
  if(path==='me'&&method==='GET')return reply({user:presentUser(user),projectId:scope});
  if(path==='notifications'&&method==='GET'){portalOnly();return reply(await store.listNotifications(user,url.searchParams));}
  if(path==='notifications/unread-count'&&method==='GET'){portalOnly();return reply({unreadCount:await store.unreadNotificationCount(user)});}
  if(path==='notifications/read-all'&&method==='POST'){portalOnly();return reply(await store.markAllNotificationsRead(user));}
  const notificationMatch=/^notifications\/([a-f0-9]{24})$/.exec(path);
  if(notificationMatch&&method==='PATCH'){
   portalOnly();
   if(body.read!==undefined&&typeof body.read!=='boolean')throw new Problem(400,'read must be a boolean');
   return reply(await store.markNotificationRead(user,notificationMatch[1],body.read??true));
  }
  if(path==='branding'&&method==='PATCH'){portalOnly();requireAdmin(user);await store.rate(`branding:${user._id}`,30,60*60e3);return reply(await store.updateBranding(user,body));}
  if(path==='branding'&&method==='DELETE'){portalOnly();requireAdmin(user);await store.rate(`branding:${user._id}`,30,60*60e3);return reply(await store.resetBranding(user));}
  if(path==='auth/logout'&&method==='POST'){portalOnly();await store.logout(cookies.get('feedback_session')||'');cookies.delete('feedback_session',{path:'/'});return reply({ok:true});}
  if(path==='users'&&method==='GET'){portalOnly();return reply(await store.db.collection<User>('users').find({mergedInto:{$exists:false}},{projection:{email:1,role:1,name:1,firstName:1,lastName:1,username:1,guest:1,avatarVersion:1}}).limit(500).map(user=>({...presentUser(user),email:user.guest?undefined:user.email})).toArray());}
  const profile=/^users\/([a-f0-9]{24})$/.exec(path);
  if(profile&&method==='GET'){portalOnly();return reply(await store.userProfile(profile[1],Number(url.searchParams.get('page')||1)));}
  if(path==='projects'){
   if(method==='GET'){const projects=scope?await extensionProjects():await store.db.collection('projects').find({}).toArray();return reply(!scope&&user.role==='admin'?projects:projects.map(({memberEmails,...project})=>project));}
   if(method==='POST'){requireAdmin(user);await store.rate(`create-project:${user._id}`,20,60*60e3);return reply(await store.createProject(user,body),201);}
  }
  const projectSettings=/^projects\/([a-f0-9]{24})$/.exec(path);
  if(projectSettings&&method==='PATCH'){portalOnly();return reply(await store.updateProject(user,projectSettings[1],body));}
  if(path==='devices'&&method==='GET'){portalOnly();return reply(await store.db.collection('devices').find(user.role==='admin'?{}:{userId:user._id},{projection:{hash:0}}).toArray());}
  if(path==='review-requests'&&method==='POST'){
   portalOnly();requireAdmin(user);await store.rate(`review-request:${user._id}`,10,60*60e3);
   const [review,branding]=await Promise.all([store.createReviewRequest(user,body),store.getBranding()]),reviewUrl=portal+'/join/'+review.token;
   const deliveries:{email:string;status:'sent'|'captured'|'failed'}[]=[];
   for(const email of review.recipients){
    let status:'sent'|'captured'|'failed';
    try{const result=await sendReviewRequest(email,{...review,reviewUrl,expiresAt:review.expiresAt.toISOString(),appName:branding.appName});status=result.transport==='smtp'?'sent':'captured';}
    catch{status='failed';}
    await store.recordReviewDelivery(review.id,email,status);deliveries.push({email,status});
   }
   return reply({url:reviewUrl,expiresAt:review.expiresAt,deliveries},201);
  }
  if(path==='invitations'){
   portalOnly();requireAdmin(user);
   if(method==='GET')return reply(await store.db.collection('invitations').find({},{projection:{hash:0}}).sort({createdAt:-1}).limit(200).toArray());
   if(method==='POST'){const invite=await store.createInvitation(user,body);return reply({url:portal+'/join/'+invite.token,expiresAt:invite.expiresAt},201);}
  }
  if(/^invitations\/[a-f0-9]{24}$/.test(path)&&method==='DELETE'){portalOnly();await store.revokeInvitation(user,path.split('/')[1]);return reply({ok:true});}
  if(path==='api-keys'){
   portalOnly();requireAdmin(user);
   if(method==='GET')return reply(await store.listApiKeys(user));
   if(method==='POST'){await store.rate(`create-api-key:${user._id}`,20,60*60e3);return reply(await store.createApiKey(user,body),201);}
  }
  if(/^api-keys\/[a-f0-9]{24}$/.test(path)&&method==='DELETE'){portalOnly();await store.revokeApiKey(user,path.split('/')[1]);return reply({ok:true});}
  if(path.startsWith('devices/')&&method==='DELETE'){portalOnly();await store.revoke(user,path.split('/')[1]);return reply({ok:true});}
  if(path==='reports'){
   if(method==='GET'){if(scope){const projectId=url.searchParams.get('projectId')||scope;await scopeProject(projectId);url.searchParams.set('projectId',projectId);}return reply(url.searchParams.get('paginated')==='1'?await store.reportPage(url.searchParams):await store.reports(url.searchParams));}
   if(method==='POST'){await scopeProject(body.projectId);return reply(await store.createReport(user,body),201);}
  }
  const match=/^reports\/([a-f0-9]{24})(?:\/(comments|screenshot))?$/.exec(path);
  if(match){const [,id,sub]=match;
   const report=scope||method==='GET'?await store.report(id):null;
   if(report)await scopeProject(report.projectId);
   if(method==='GET'&&sub==='screenshot'){const shot=await store.screenshot(id);if(!shot)throw new Problem(404,'No screenshot');return new Response(new Uint8Array(shot.bytes),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'inline'}});}
   if(method==='GET'&&!sub&&report){
    const [thread,mentionable]=await Promise.all([
     store.reportComments(id,Number(url.searchParams.get('commentOffset')||0)),
     user.guest?[]:store.mentionableUsers(report.projectId)
    ]);
    return reply({report,...thread,profileBase:portal+'/users/',guest:!!user.guest,mentionable});
   }
   if(method==='PATCH'&&!sub){if(user.guest)throw new Problem(403,'Guest access cannot change feedback status or assignment');return reply(await store.updateReport(user,id,body));}
   if(method==='POST'&&sub==='comments')return reply(await store.addComment(user,id,body.body),201);
  }
  throw new Problem(404,'Endpoint not found');
 }catch(error){const known=error instanceof Problem;return json({error:known?error.message:'Service unavailable; check private server configuration'},{status:known?error.status:503,headers});}
};
export const GET=handler;export const POST=handler;export const PATCH=handler;export const DELETE=handler;export const OPTIONS=handler;
