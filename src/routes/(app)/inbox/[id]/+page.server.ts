import {bundledExtensionOrigin} from '$lib/server/bundled-extension';
export const load=()=>({extensionId:bundledExtensionOrigin.replace('chrome-extension://','')});
