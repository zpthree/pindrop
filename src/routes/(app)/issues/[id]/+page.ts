import {loadApi,withPeople} from '#lib/app/api.ts';
import {allReactionUserIds} from '#lib/reactions.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,params,parent,depends})=>{
 const {users}=await parent();depends('app:detail');
 const offset=url.searchParams.get('commentOffset');
 const query=new URLSearchParams({activity:'1'});
 const focus=url.searchParams.get('comment');
 if(focus)query.set('comment',focus);
 if(offset)query.set('commentOffset',offset);
 const detail=await loadApi(fetch,'reports/'+encodeURIComponent(params.id)+'?'+query,url);
 return {detail,users:await withPeople(fetch,url,users,[
  detail.report.reporterId,
  ...(detail.report.videos||[]).map((v:{authorId?:string})=>v.authorId).filter(Boolean),
  ...(detail.report.requiredApproverIds||[]),
  ...(detail.report.approvals||[]).map((a:{userId:string})=>a.userId),
  ...[...detail.activity,...detail.screenshots].flatMap(item=>[item.authorId,...(item.added||[]),...(item.removed||[]),...allReactionUserIds(item.reactions)])
 ])};
};
