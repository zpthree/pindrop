import {loadApi} from '#lib/app/api.ts';
import type {LayoutLoad} from './$types';
export const load:LayoutLoad=async({fetch,url,depends,setHeaders})=>{
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
 depends('app:session','app:workspace','app:notifications');
 const {user,organization,siteOwner,showBilling}=await loadApi(fetch,'me',url);
 const [projects,users,notificationsMeta]=await Promise.all([
  loadApi(fetch,'projects',url),
  loadApi(fetch,'users',url),
  loadApi(fetch,'notifications/unread-count',url)
 ]);
 return {user,organization,siteOwner:!!siteOwner,showBilling:!!showBilling,projects,users,notificationsMeta:notificationsMeta as {unreadCount:number}};
};
