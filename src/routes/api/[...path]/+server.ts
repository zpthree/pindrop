import { readJsonObject } from '#lib/server/public-api.ts';
import { mediaType } from '#lib/server/media-type.ts';
import type {RequestHandler} from './$types';
import {json} from '@sveltejs/kit';
import {getStore} from '#lib/server/db.ts';
import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {isBrowserCallback,loginDestination} from '#lib/app/api.ts';
import {normalizeEmail,Problem,requireAdmin} from '#lib/server/policy.ts';
import {allowDeviceRoute,allowedExtensionOrigins,deviceIdentity,revokeDevice} from '#lib/server/extension-api.ts';
import {requestGate} from '#lib/server/security.ts';
import {sendAccessRequest,sendAccessApproval,sendOrganizationInvite,sendLogin,sendReviewRequest} from '#lib/server/mail.ts';
import {isSiteOwner,requiresSubscription} from '#lib/server/organizations.ts';
import {asProblem,loadBillingAdapter} from '#lib/server/billing-adapter.ts';
import {storageUsage} from '#lib/server/storage.ts';
import {oid,presentUser,reviewUploadId} from '#lib/server/store.ts';
import {reviewPageHref} from '#lib/review-email.ts';
import {sessionCookieMaxAge} from '#lib/session-duration.ts';
function jsonLimit(method:string,path:string){
 if(method==='POST'&&/^(?:reports|reports\/[a-f0-9]{24}\/screenshot|visitor-feedback\/[a-f0-9]{24}|projects\/[a-f0-9]{24}\/files\/sync|folder-connections\/[a-f0-9]{24}\/sync)$/.test(path))return 2900000;
 return path.startsWith('auth/')||path==='access-requests'?64*1024:256*1024;
}

const handler:RequestHandler=async(event)=>{
 const {request,cookies,params,url}=event;
 const headers:Record<string,string>={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
 try {
  const portal=new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin;
  const deviceOrigin=requestGate(request,portal,allowedExtensionOrigins());
  if(deviceOrigin){
   headers['Access-Control-Allow-Origin']=deviceOrigin;
   headers['Access-Control-Allow-Headers']='Authorization, Content-Type, X-Fieldnote-Extension';
   headers['Access-Control-Allow-Methods']='GET, POST, PATCH, OPTIONS';
   headers.Vary='Origin';
  }
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  const root=await getStore();let store=root;const path=params.path||'';const method=request.method;
  const hasJson=['POST','PATCH','DELETE'].includes(method);
  const limit=jsonLimit(method,path);
  if(hasJson){
   if(mediaType(request) !== 'application/json')throw new Problem(415,'JSON required');
   if(Number(request.headers.get('content-length'))>limit)throw new Problem(413,'Payload too large');
  }
  const readBody=()=>readJsonObject(request,limit);
  const reply=(value:unknown,status=200)=>json(value,{status,headers});
  if(deviceOrigin){
   if(method==='POST'&&path==='auth/logout'){
    await root.rate('device-auth-ip:'+event.getClientAddress(),30,15*60e3);
    await readBody();
    await revokeDevice(root,request);
    return reply({ok:true});
   }
   allowDeviceRoute(method,path);
  }
  const session=deviceOrigin?'':cookies.get('feedback_session')||'';
  if(path==='branding'&&method==='GET'){
   const identity=await root.identity(session);
   return reply(identity?.active&&await root.organizations.hasAccess(identity.active.id)
    ?await root.forOrganization(identity.active.id).getBranding():DEFAULT_BRANDING);
  }
  if(path==='auth/logout'&&method==='POST'){
   await readBody();
   await root.logout(session);cookies.delete('feedback_session',{path:'/'});return reply({ok:true});
  }
  if(path==='access-requests'&&method==='POST'){
   if((await loadBillingAdapter()).isConfigured())throw new Problem(409,'Sign up to create your organization directly.');
   await root.rate(`access-request-ip:${event.getClientAddress()}`,5,15*60e3);
   const body=await readBody();
   const email=normalizeEmail(body.email);
   await root.rate(`access-request-email:${email}`,2,60*60e3);
   if(await root.organizations.requestAccess(email)){
    try{await sendAccessRequest(email,portal);}
    catch{console.error('Access request saved but owner notification failed');}
   }
   return reply({ok:true});
  }
  if(path==='auth/request'&&method==='POST'){
   await store.rate(`login-ip:${event.getClientAddress()}`,10,15*60e3);
   const body=await readBody();
   const email=normalizeEmail(body.email);
   await store.rate(`login-email:${email}`,3,15*60e3);
   if(!await store.organizations.canSignIn(email))return reply({ok:true});
   const challenge=await store.issueChallenge(email);
   const signupIntent=body.intent==='signup'&&(await loadBillingAdapter()).isConfigured();
   await sendLogin(email,challenge.token,portal,challenge.code,DEFAULT_BRANDING.appName,body.next&&!isBrowserCallback(body.next)?loginDestination(body.next):undefined,signupIntent);return reply({ok:true});
  }
  if(['auth/consume','auth/code'].includes(path)&&method==='POST'){
   await store.rate(`consume:${event.getClientAddress()}`,30,15*60e3);
   const body=await readBody();
   const invalid=()=>reply({error:'Invalid or expired sign-in credentials',code:'INVALID_LOGIN'},401);
   let auth;
   if(path==='auth/code'){
    // Count all submitted identities, including unknown/disallowed emails, before validation.
    const identity=typeof body.email==='string'?body.email.trim().toLowerCase().slice(0,254):'';
    await store.rate(`code-email:${identity}`,10,15*60e3);
    let email:string;try{email=normalizeEmail(body.email);}catch{return invalid();}
    if(typeof body.code!=='string'||!/^\d{6}$/.test(body.code)||!await store.organizations.canSignIn(email))return invalid();
    auth=await store.consumeCode(email,body.code,process.env.BOOTSTRAP_ADMIN_EMAIL||'');
   }else{
    if(typeof body.token!=='string'||!body.token||body.token.length>100)return invalid();
    auth=await store.consumeLogin(body.token,process.env.BOOTSTRAP_ADMIN_EMAIL||'',{requireEligible:true});
   }
   if(!auth)return invalid();
   if(!await store.organizations.canSignIn(auth.user.email)){await store.logout(auth.token);throw new Problem(403,'Use an approved or invited email address');}
   cookies.set('feedback_session',auth.token,{path:'/',httpOnly:true,secure:process.env.NODE_ENV==='production'||portal.startsWith('https:'),sameSite:'lax',maxAge:sessionCookieMaxAge(auth.sessionDays)});return reply({user:presentUser(auth.user),needsOrganization:auth.needsOrganization});
  }
  const feedback=/^(visitor|review)-feedback\/([a-f0-9]{24})$/.exec(path);
  if(feedback&&method==='POST'){
   await store.rate(`visitor-feedback:${event.getClientAddress()}`,20,15*60e3);
   await store.rate(`visitor-project:${feedback[2]}`,100,15*60e3);
   const body=await readBody();
   const outcome:any=feedback[1]==='review'
    ?await store.submitReviewFeedback(feedback[2],body)
    :await store.submitVisitorFeedback(feedback[2],body);
   return reply(outcome?.kind==='proof_comment'?{ok:true,kind:'proof_comment'}:{ok:true},201);
  }
  const widgetIssue=/^visitor-feedback\/([a-f0-9]{24})\/issues\/([a-f0-9]{24})(\/comments)?$/.exec(path);
  if(widgetIssue){
   const [,projectId,reportId,commentsPath]=widgetIssue;
   if(!commentsPath&&method==='GET'){
    await store.rate(`visitor-issue-read:${event.getClientAddress()}`,120,15*60e3);
    return reply(await store.widgetIssueDetail(projectId,reportId,url.searchParams.get('origin')));
   }
   if(commentsPath&&method==='POST'){
    await store.rate(`visitor-feedback:${event.getClientAddress()}`,20,15*60e3);
    await store.rate(`visitor-project:${projectId}`,100,15*60e3);
    return reply(await store.submitWidgetComment(projectId,reportId,await readBody(),url.searchParams.get('origin')),201);
   }
  }
  let identity;
  if(deviceOrigin){
   const key='device-auth-ip:'+event.getClientAddress();
   await root.assertNotRateLimited(key,30,15*60e3);
   identity=await deviceIdentity(root,request);
   if(!identity)await root.rate(key,30,15*60e3);
  }else identity=await root.identity(session);
  if(!identity)throw new Problem(401,'Authentication required');
  const user=identity.user;
  const organization=identity.active;
  const teams=root.organizations;
  const body=hasJson?await readBody():{};
  if(method==='POST'&&(path==='billing/checkout'||path==='billing/portal')){
   if(!organization||organization.role!=='admin')throw new Problem(403,'Organization admin required');
   if(body.organizationId!==organization.id||body.userId!==String(user._id))throw new Problem(409,'Account changed. Refresh and try again.');
   const adapter=await loadBillingAdapter();
   if(!adapter.requiresSubscription(organization.id)||!adapter.isConfigured())throw new Problem(403,'Billing is unavailable for this organization.');
   await root.rate('billing:'+user._id,10,60e3);
   if(path==='billing/checkout'&&(typeof body.interval!=='string'||!body.interval.trim()))throw new Problem(400,'Choose a billing interval.');
   const result=path==='billing/portal'
    ?await adapter.createPortal(root.db,{organizationId:organization.id,origin:portal})
    :await adapter.createCheckout(root.db,{
    organizationId:organization.id,email:user.email,interval:body.interval,
    planId:body.planId!==undefined?body.planId:body.tier,origin:portal
   });
   const target=typeof result?.url==='string'?URL.parse(result.url):null;
   const allowHttp=target?.protocol==='http:'&&(target.origin===portal||
    (process.env.NODE_ENV!=='production'&&['localhost','127.0.0.1','[::1]'].includes(target.hostname)));
   if(!target||target.username||target.password||(target.protocol!=='https:'&&!allowHttp))throw new Error('Invalid billing redirect');
   return reply({url:target.href});
  }
  if(organization&&!await teams.hasAccess(organization.id)){
   return reply({error:'An active subscription is required.',code:'SUBSCRIPTION_REQUIRED'},402);
  }
  if(path==='organizations'&&method==='GET'){
   const team=organization?.role==='admin'?await teams.team(organization.id):null;
   const members=team?.members.filter(m=>!m.expiresAt||m.expiresAt>new Date()).map(({email,role,expiresAt})=>({email,role,expiresAt}));
   return reply({email:user.email,canCreate:!organization&&await teams.canCreate(user.email),invitations:identity.invitations,active:organization,members});
  }
  if(path==='organizations'&&method==='POST'){
   if(organization)throw new Problem(409,'This account already belongs to an organization.');
   await root.rate('organization:'+user._id,10,3600000);
   const id=await teams.create(user.email,body.name);
   await root.bindSessions(user,id);
   return reply({id,requiresSubscription:requiresSubscription(id)},201);
  }
  const action=/^organizations\/([a-f0-9]{24})\/(accept|members|rename|session-duration)$/.exec(path);
  if(action){
   const [,id,op]=action;
   if(op==='accept'&&method==='POST'){
    if(organization)throw new Problem(403,'This account already belongs to an organization.');
    await teams.accept(id,user.email);
    const sessionDays=await root.bindSessions(user,id);
    if(session)cookies.set('feedback_session',session,{path:'/',httpOnly:true,secure:process.env.NODE_ENV==='production'||portal.startsWith('https:'),sameSite:'lax',maxAge:sessionCookieMaxAge(sessionDays)});
    return reply({ok:true});
   }
   if(organization?.id!==id||organization.role!=='admin')throw new Problem(403,'Organization admin required');
   if(op==='rename'&&method==='PATCH'){
    await teams.rename(id,user.email,body.name);
    return reply({ok:true});
   }
   if(op==='session-duration'&&method==='PATCH'){
    const sessionDays=await teams.updateSessionDuration(id,user.email,body.sessionDays);
    return reply({sessionDays});
   }
   if(op==='members'&&method==='POST'){
    await root.rate('organization-invite:'+user._id,30,3600000);
    const invite=await teams.invite(id,user.email,body.email,body.role);
    try{if(!invite.suppressed)await sendOrganizationInvite(invite.email,invite.name,portal);}
    catch{return reply({delivered:false},201);}
    return reply({delivered:true},201);
   }
   if(op==='members'&&(method==='PATCH'||method==='DELETE')){
    if(method==='PATCH'&&!body.role)throw new Problem(400,'Choose a role');
    await teams.change(id,user.email,body.email,method==='DELETE'?null:body.role);
    return reply({ok:true});
   }
  }
  if(!organization)return reply({error:'Join or create an organization',code:'ORGANIZATION_REQUIRED'},403);
  const queuedAccount=request.headers.get('X-Feedback-Account');
  if(queuedAccount&&queuedAccount!==user._id+':'+organization.id)throw new Problem(409,'Account changed. Refresh before syncing offline feedback.');
  store=root.forOrganization(organization.id);
  await store.rate(`user:${user._id}`,180);
  if(path==='storage'&&method==='GET')return reply(await storageUsage(store));
  if(path==='me'&&method==='PATCH')return reply({user:{...await store.updateProfile(user,body),feedbackView:store.feedbackViewOf(user)}});
  if(path==='me/feedback-view'&&method==='PATCH')return reply({feedbackView:await store.updateFeedbackView(user,body)});
  if(path==='me/feedback-view'&&method==='DELETE')return reply({feedbackView:await store.updateFeedbackView(user,null)});
  const siteOwner=!deviceOrigin&&isSiteOwner(user.email,organization);
  if(path==='me'&&method==='GET')return reply({user:{...presentUser(user),feedbackView:store.feedbackViewOf(user)},organization,siteOwner,
   showBilling:!deviceOrigin&&organization.role==='admin'&&requiresSubscription(organization.id)});
  if(path==='access-requests'&&method==='GET'){
   if(!siteOwner)throw new Problem(403,'Site owner access required');
   return reply(await teams.accessOverview(Number(url.searchParams.get('page')||1)));
  }
  const accessRequest=/^access-requests\/([a-f0-9]{24})$/.exec(path);
  if(accessRequest&&method==='PATCH'){
   if(!siteOwner)throw new Problem(403,'Site owner access required');
   const email=await teams.decideAccess(oid(accessRequest[1]),body.decision);
   if(!email)return reply({ok:true});
   try{await sendAccessApproval(email,portal);}
   catch{return reply({delivered:false});}
   return reply({delivered:true});
  }
  if(path==='notification-settings'&&(method==='GET'||method==='PATCH')){
   if(method==='PATCH'){
    if(body.organizationId!==organization.id||body.userId!==String(user._id))throw new Problem(409,'Account changed. Refresh and try again.');
    if(body.scope==='organization')requireAdmin(user);
    await teams.saveNotificationSettings(organization.id,user.email,body.scope,body.preferences);
   }
   const settings=await teams.notificationSettings(organization.id,user.email);
   if(!settings)throw new Problem(403,'Organization membership required');
   return reply(settings);
  }
  if(path==='notifications'&&method==='GET'){return reply(await store.listNotifications(user,url.searchParams));}
  if(path==='notifications/unread-count'&&method==='GET'){return reply({unreadCount:await store.unreadNotificationCount(user)});}
  if(path==='notifications/read-all'&&method==='POST'){return reply(await store.markAllNotificationsRead(user));}
  const notificationMatch=/^notifications\/([a-f0-9]{24})$/.exec(path);
  if(notificationMatch&&method==='PATCH'){
   if(body.read!==undefined&&typeof body.read!=='boolean')throw new Problem(400,'read must be a boolean');
   return reply(await store.markNotificationRead(user,notificationMatch[1],body.read??true));
  }
  if(path==='branding'&&method==='PATCH'){requireAdmin(user);await store.rate(`branding:${user._id}`,30,60*60e3);return reply(await store.updateBranding(user,body));}
  if(path==='branding'&&method==='DELETE'){requireAdmin(user);await store.rate(`branding:${user._id}`,30,60*60e3);return reply(await store.resetBranding(user));}
  if(path==='users'&&method==='GET'){
   const ids=url.searchParams.getAll('id');
   if(ids.length>50)throw new Problem(400,'Request up to 50 users at a time');
   return reply(await store.users(ids.length?ids.map(oid):undefined));
  }
  const profile=/^users\/([a-f0-9]{24})$/.exec(path);
  if(profile&&method==='GET'){
   if(url.searchParams.get('summary')==='1'){
    requireAdmin(user);
    return reply({person:await store.userSummary(profile[1])});
   }
   return reply(await store.userProfile(profile[1],Number(url.searchParams.get('page')||1)));
  }
  if(profile&&method==='PATCH'){return reply({person:await store.updateGuestName(user,profile[1],body)});}
  if(path==='projects'){
   if(method==='GET'){const projects=await store.projects();return reply(!deviceOrigin&&user.role==='admin'?projects:projects.map(({memberEmails,...project})=>project));}
   if(method==='POST'){requireAdmin(user);await store.rate(`create-project:${user._id}`,20,60*60e3);return reply(await store.createProject(user,body),201);}
  }
  const projectSettings=/^projects\/([a-f0-9]{24})$/.exec(path);
  if(projectSettings&&method==='PATCH'){return reply(await store.updateProject(user,projectSettings[1],body));}
  const projectFilesRoute=/^projects\/([a-f0-9]{24})\/files(?:\/(sync|[a-f0-9]{24}))?$/.exec(path);
  if(projectFilesRoute){
   const [,projectId,sub]=projectFilesRoute;
   if(!sub&&method==='GET')return reply(await store.projectFiles(projectId,url.searchParams));
   if(sub==='sync'&&method==='POST'){
    await store.rate(`file-sync:${user._id}`,120,60*60e3);
    return reply(await store.syncProjectFiles(user,projectId,body));
   }
   if(sub&&sub!=='sync'&&method==='GET')return reply(await store.projectFileDetail(projectId,sub));
   if(sub&&sub!=='sync'&&method==='PATCH')return reply(await store.updateProjectFileMeta(user,projectId,sub,body));
  }
  const singleProjectFile=/^project-files\/([a-f0-9]{24})$/.exec(path);
  if(singleProjectFile&&method==='GET')return reply(await store.projectFileById(singleProjectFile[1]));
  if(path==='folder-connections'){
   if(method==='GET')return reply(await store.listFolderConnections(url.searchParams));
   if(method==='POST'){
    await store.rate(`folder-connection:${user._id}`,60,60*60e3);
    return reply(await store.createFolderConnection(user,body),201);
   }
  }
  const folderConnRoute=/^folder-connections\/([a-f0-9]{24})(?:\/(sync))?$/.exec(path);
  if(folderConnRoute){
   const [,connId,sub]=folderConnRoute;
   if(sub==='sync'&&method==='POST'){
    await store.rate(`file-sync:${user._id}`,120,60*60e3);
    return reply(await store.syncFolderConnection(user,connId,body));
   }
   if(!sub&&method==='DELETE')return reply(await store.deleteFolderConnection(user,connId));
  }
  if(path==='review-requests'&&method==='POST'){
   requireAdmin(user);await store.rate(`review-request:${user._id}`,10,60*60e3);
   const [review,branding]=await Promise.all([store.createReviewRequest(user,body),store.getBranding()]);
   const guideUrl=(email?:string)=>portal+'/join/'+review.token+(email?'?'+new URLSearchParams({email}):'');
   const deliveries:{email:string;status:'sent'|'captured'|'failed'}[]=[];
   for(const email of review.recipients){
    let status:'sent'|'captured'|'failed';
    const pageLinks=review.pages.map(page=>reviewUploadId(page)||!/^https?:\/\//i.test(page)?null:reviewPageHref(page,email,review.visitorFeedback));
    try{const result=await sendReviewRequest(email,{...review,pageLinks,reviewUrl:guideUrl(email),expiresAt:review.expiresAt?.toISOString()??null,appName:branding.appName});status=result.transport==='postmark'?'sent':'captured';}
    catch{status='failed';}
    await store.recordReviewDelivery(review.id,email,status);deliveries.push({email,status});
   }
   const url=guideUrl(review.recipients.length===1?review.recipients[0]:undefined);
   return reply({url,proofId:review.proofId,proofNumber:review.proofNumber,title:review.title,expiresAt:review.expiresAt,deliveries},201);
  }
  if(path==='proofs'){
   if(method==='GET')return reply(await store.proofs(url.searchParams));
   if(method==='POST'){
    await store.rate(`create-proof:${user._id}`,30,60*60e3);
    return reply(await store.createProof(user,body),201);
   }
  }
  const proofRevisions=/^proofs\/([a-f0-9]{24})\/file-revisions$/.exec(path);
  if(proofRevisions){
   if(method==='GET')return reply(await store.proofRevisionChoices(user,proofRevisions[1],url.searchParams.get('q')||''));
   if(method==='POST')return reply(await store.addProofFileRevision(user,proofRevisions[1],body),201);
  }
  const proofReactionRoute=/^proofs\/([a-f0-9]{24})\/comments\/([a-f0-9]{24})\/reactions$/.exec(path);
  if(proofReactionRoute&&method==='POST'){
   return reply(await store.toggleProofCommentReaction(user,proofReactionRoute[1],proofReactionRoute[2],body.reaction,body.active));
  }
  const proofChangeRoute=/^proofs\/([a-f0-9]{24})\/comments\/([a-f0-9]{24})\/change$/.exec(path);
  if(proofChangeRoute&&method==='POST'){
   if(user.guest)throw new Problem(403,'Guest access cannot update requested changes');
   return reply(await store.setProofCommentChangeState(user,proofChangeRoute[1],proofChangeRoute[2],body.done));
  }
  const proofCommentRoute=/^proofs\/([a-f0-9]{24})\/comments\/([a-f0-9]{24})$/.exec(path);
  if(proofCommentRoute){
   const [,id,commentId]=proofCommentRoute;
   if(method==='PATCH')return reply(await store.editProofComment(user,id,commentId,body.body,body.revision));
   if(method==='DELETE'){
    await store.deleteProofComment(user,id,commentId);
    return reply({ok:true});
   }
  }
  const proofMatch=/^proofs\/([a-f0-9]{24})(?:\/(comments|mentions|approval))?$/.exec(path);
  if(proofMatch){
   const [,id,sub]=proofMatch;
   if(method==='POST'&&sub==='approval'){
    if(user.guest)throw new Problem(403,'Guest access cannot approve proofs');
    return reply(await store.setProofApproval(user,id,body.approved));
   }
   if(method==='POST'&&sub==='mentions'){
    if(user.guest)throw new Problem(403,'Account required');
    if(body.preview!==undefined)return reply(await store.previewProofMentions(user,id,body.preview,body.commentId));
    const {projectId,pages}=await store.proof(id);
    if(typeof body.query!=='string'||typeof body.after!=='string')throw new Problem(400,'Invalid mention search');
    return reply({proof:{projectId,pages},...await store.mentionGuestPage(projectId,body.query,body.after)});
   }
   if(method==='GET'&&!sub){
    const offset=Number(url.searchParams.get('commentOffset')||0);
    const detail=await store.proofDetail(user,id,offset,300,url.searchParams.get('comment'));
    return reply({...detail,profileBase:portal+'/users/',guest:!!user.guest});
   }
   if(method==='PATCH'&&!sub){
    if(user.guest)throw new Problem(403,'Guest access cannot update proofs');
    return reply(await store.updateProof(user,id,body));
   }
   if(method==='POST'&&sub==='comments'){
    return reply(await store.addProofComment(user,id,body.body,{replyToId:body.replyToId,action:body.action}),201);
   }
  }
  if(path==='invitations'&&method==='GET'){
   return reply(await store.listReviewGuides(user));
  }
  if(/^invitations\/[a-f0-9]{24}$/.test(path)&&method==='DELETE'){await store.revokeInvitation(user,path.split('/')[1]);return reply({ok:true});}
  if(path==='devices'&&method==='GET')return reply(await store.listDevices(user));
  if(/^devices\/[a-f0-9]{24}$/.test(path)&&method==='DELETE'){
   await store.revoke(user,path.split('/')[1]);return reply({ok:true});
  }
  if(path==='mcp-keys'){
   if(method==='GET')return reply(await store.listMcpKeys(user,url.searchParams.get('scope')==='organization'));
   if(method==='POST'){
    await store.rate('create-mcp-key:'+user._id,60,3600_000);
    return reply(await store.createApiKey(user,body,'personal'),201);
   }
  }
  if(/^mcp-keys\/[a-f0-9]{24}$/.test(path)&&method==='DELETE'){
   await store.revokeMcpKey(user,path.split('/')[1]);return reply({ok:true});
  }
  if(path==='api-keys'){
   if(method==='GET')return reply(await store.listApiKeys(user,url.searchParams.get('kind'),url.searchParams.get('scope')==='organization'));
   requireAdmin(user);
   if(method==='POST'){await store.rate(`create-api-key:${user._id}`,20,60*60e3);return reply(await store.createApiKey(user,body),201);}
  }
  if(/^api-keys\/[a-f0-9]{24}$/.test(path)&&method==='DELETE'){await store.revokeApiKey(user,path.split('/')[1]);return reply({ok:true});}
  if(path==='reports'){
   if(method==='GET'){return reply(url.searchParams.get('paginated')==='1'?await store.reportPage(url.searchParams):await store.reports(url.searchParams));}
   if(method==='POST'){return reply(await store.createReport(user,body),201);}
  }
  const commentReactionRoute=/^reports\/([a-f0-9]{24})\/comments\/([a-f0-9]{24})\/reactions$/.exec(path);
  if(commentReactionRoute&&method==='POST'){
   return reply(await store.toggleCommentReaction(user,commentReactionRoute[1],commentReactionRoute[2],body.reaction,body.active));
  }
  const commentRoute=/^reports\/([a-f0-9]{24})\/comments\/([a-f0-9]{24})$/.exec(path);
  if(commentRoute){
   const [,id,commentId]=commentRoute;
   if(method==='PATCH')return reply(await store.editComment(user,id,commentId,body.body,body.revision));
   if(method==='DELETE'){
    await store.deleteComment(user,id,commentId);
    return reply({ok:true});
   }
  }
  const match=/^reports\/([a-f0-9]{24})(?:\/(comments|screenshot|mentions|approval))?$/.exec(path);
  if(match){const [,id,sub]=match;
   if(method==='POST'&&sub==='approval'){
    if(user.guest)throw new Problem(403,'Guest access cannot approve feedback');
    return reply(await store.setApproval(user,id,body.approved));
   }
   if(method==='POST'&&sub==='mentions'){
    if(user.guest)throw new Problem(403,'Account required');
    if(!deviceOrigin&&body.preview!==undefined)return reply(await store.previewMentions(user,id,body.preview,body.commentId));
    const {projectId,page}=await store.report(id);
    if(typeof body.query!=='string'||typeof body.after!=='string')throw new Problem(400,'Invalid mention search');
    return reply({report:{projectId,page},...await store.mentionGuestPage(projectId,body.query,body.after)});
   }
   if(method==='POST'&&sub==='screenshot')return reply(await store.updateScreenshot(user,id,body,deviceOrigin?'extension':'widget'),201);
   if(method==='GET'&&sub==='screenshot'){
    const version=url.searchParams.get('version');
    const shot=await store.screenshot(id,version===null?undefined:Number(version));
    if(!shot)throw new Problem(404,'No screenshot');
    return new Response(new Uint8Array(shot.bytes),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'inline',
     'Content-Security-Policy':"default-src 'none'; sandbox",'X-Robots-Tag':'noindex, nofollow'}});
   }
   if(method==='GET'&&!sub){
    const offset=Number(url.searchParams.get('commentOffset')||0);
    const activity=url.searchParams.get('activity')==='1';
    // Read the report after the events so every linked version is in the history,
    // even when a teammate uploads while this request is in flight.
    const thread=activity?await store.reportActivity(id,offset,300,url.searchParams.get('comment')):await store.reportComments(id,offset);
    const report=await store.report(id);
    const [mentionable,screenshots,fileContext,parentProof]=await Promise.all([
     user.guest?[]:store.mentionableUsers(report.projectId),
     activity?store.screenshotHistory(report):undefined,
     report.fileFeedback?.fileId&&report.fileFeedback?.source!=='upload'?store.projectFileContext(report.projectId,String(report.fileFeedback.fileId)):Promise.resolve(null),
     report.proofId?store.proofSummary(String(report.proofId),report.fileFeedback?.fileId ?? reviewUploadId(report.page) ?? undefined):Promise.resolve(null)
    ]);
    return reply({report,...thread,screenshots,fileContext,parentProof,profileBase:portal+'/users/',guest:!!user.guest,currentUserId:String(user._id),mentionable});
   }
   if(method==='PATCH'&&!sub){if(user.guest)throw new Problem(403,'Guest access cannot change feedback status or assignment');return reply(await store.updateReport(user,id,body));}
   if(method==='POST'&&sub==='comments'){
    if(deviceOrigin&&body.action!==undefined)throw new Problem(403,'Comment actions require workspace access');
    return reply(await store.addComment(user,id,body.body,{replyToId:body.replyToId,action:body.action,clientMutationId:body.clientMutationId}),201);
   }
  }
  throw new Problem(404,'Endpoint not found');
 }catch(error){
  const known=asProblem(error);
  if(known?.status===413)headers.Connection='close';
  if(!known)console.error('Portal API failure',request.method,params.path?.split('/')[0],error instanceof Error?error.name:'unknown');
  return json({error:known?known.message:'Service unavailable; check private server configuration',...(known?.code?{code:known.code}:{})},{status:known?known.status:503,headers});}
};
export const GET=handler;export const POST=handler;export const PATCH=handler;export const DELETE=handler;export const OPTIONS=handler;
