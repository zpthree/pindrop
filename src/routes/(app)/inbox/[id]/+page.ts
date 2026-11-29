import {loadApi} from '$lib/app/api';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,params,parent,depends,data})=>{
 await parent();depends('app:detail');
 return {...data,detail:await loadApi(fetch,'reports/'+encodeURIComponent(params.id),url)};
};
