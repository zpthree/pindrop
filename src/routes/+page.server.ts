import {redirect} from '@sveltejs/kit';
export function load({url}){
 redirect(303,(url.searchParams.has('login')?'/login':'/inbox')+url.search);
}
