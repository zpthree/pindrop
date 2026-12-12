import {loadApi} from '#lib/app/api.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,params,parent,depends})=>{
 await parent();depends('app:detail');
 const offset=url.searchParams.get('commentOffset');
 const query=offset?'?'+new URLSearchParams({commentOffset:offset}):'';
 return {detail:await loadApi(fetch,'reports/'+encodeURIComponent(params.id)+query,url)};
};
