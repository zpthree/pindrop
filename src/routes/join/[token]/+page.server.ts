import {error} from '@sveltejs/kit';
import {grantsExtensionAccess} from '$lib/server/extension-access';
import {getStore} from '$lib/server/db';
export async function load({params,setHeaders}) {
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 const store=await getStore();
 const invite=/^[A-Za-z0-9_-]{43}$/.test(params.token)?await store.invitation(params.token):null;
 if(!invite)error(410,'This invitation has expired or was revoked. Ask your contact for a new link.');
 const project=await store.project(invite.projectId);
 const install=process.env.EXTENSION_INSTALL_URL||'';
 const portal=new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin;
 const uploadedPages:Record<string,string>={};
 for(const page of invite.reviewPages||[]){const url=new URL(page);if(url.origin===portal&&/^\/files\/[a-f0-9]{24}$/.test(url.pathname))uploadedPages[page]=url.pathname+'?review='+encodeURIComponent(params.token);}
 const extensionAccess=grantsExtensionAccess(invite);
 return {extensionAccess,uploadedPages,reviewPages:(invite.reviewPages||[]) as string[],reviewNotes:(invite.reviewNotes||'') as string,visitorReview:invite.kind==='review'&&invite.reviewMode==='visitor'&&project.visitorFeedback===true,projectId:String(project._id),token:params.token,project:project.name,origins:extensionAccess?project.origins as string[]:[],expiresAt:invite.expiresAt.toISOString(),portal:new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin,install:install.startsWith('https://chromewebstore.google.com/')?install:''};
}
