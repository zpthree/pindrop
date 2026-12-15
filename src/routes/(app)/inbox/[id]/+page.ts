import {loadApi,withPeople} from '#lib/app/api.ts';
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
  ...(detail.report.requiredApproverIds||[]),
  ...(detail.report.approvals||[]).map((a:{userId:string})=>a.userId),
  ...[...detail.activity,...detail.screenshots,...(detail.requestedChanges||[])].flatMap(item=>[item.authorId,item.changeResolvedBy,...(item.added||[]),...(item.removed||[])])
 ])};
};
