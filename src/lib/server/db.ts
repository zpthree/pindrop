import { startRemovalWorker } from './storage-removals.js';
import { reapExpiredUploadSessions } from './chunked-uploads.js';
import { startNotificationWorker } from './notification-email.js';
import { MongoClient } from 'mongodb';
import { Store } from './store.js';

let instance: Promise<Store> | undefined;
// Shutdown can arrive while MongoDB is connecting or indexes are building.
let shuttingDown = false;
process.once('sveltekit:shutdown', () => { shuttingDown = true; });

function checkRunning() {
 if (shuttingDown) throw new Error('Server is shutting down');
}

async function connectStore() {
 checkRunning();
 const uri = process.env.MONGODB_URI;
 if (!uri) throw new Error('MONGODB_URI must be configured; run npm run preview:setup for private development');
 const client = new MongoClient(uri, { socketTimeoutMS: 45_000, serverSelectionTimeoutMS: 10_000 });
 try {
  await client.connect();
  checkRunning();
  const store = new Store(client.db(process.env.MONGODB_DATABASE || 'internal_feedback'));
  await store.init();
  checkRunning();
  const stopWorker = startNotificationWorker(store);
  const stopRemovals = startRemovalWorker(store.db, reapExpiredUploadSessions);
  process.once('sveltekit:shutdown', () => {
   stopRemovals();
   void stopWorker().finally(() => client.close()).catch(() => console.error('Failed to close MongoDB connection'));
  });
  return store;
 } catch (error) {
  await client.close().catch(() => {});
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
