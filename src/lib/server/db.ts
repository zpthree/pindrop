import { MongoClient } from 'mongodb';
import { Store } from './store.js';
let instance:Promise<Store>|undefined;
export function getStore() {
 return instance??= (async()=>{if(!process.env.MONGODB_URI)throw new Error('MONGODB_URI must be configured; run npm run preview:setup for private development');const client=await new MongoClient(process.env.MONGODB_URI).connect();const store=new Store(client.db(process.env.MONGODB_DATABASE||'internal_feedback'));await store.init();return store;})();
}
