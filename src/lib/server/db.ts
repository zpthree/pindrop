import { MongoClient } from 'mongodb';
import { Store } from './store.js';

let instance: Promise<Store> | undefined;

async function connectStore() {
 const uri = process.env.MONGODB_URI;
 if (!uri) throw new Error('MONGODB_URI must be configured; run npm run preview:setup for private development');
 const client = new MongoClient(uri);
 try {
  await client.connect();
  const store = new Store(client.db(process.env.MONGODB_DATABASE || 'internal_feedback'));
  await store.init();
  process.once('sveltekit:shutdown', () => {
   void client.close().catch(() => console.error('Failed to close MongoDB connection'));
  });
  return store;
 } catch (error) {
  await client.close();
  throw error;
 }
}

export function getStore() {
 // Share in-flight initialization, but let the next request retry a failed start.
 return instance ??= connectStore().catch(error => {
  instance = undefined;
  throw error;
 });
}
