import { randomUUID } from 'node:crypto';
import { ObjectId, type Db, type Filter } from 'mongodb';
import { isDuplicateKey } from './mongo.js';
import { personalEvents, effectiveFrequency, initialDefaults, inherited, type Frequency, type Kind } from '../notification-settings.js';
import type { Store, NotificationRecord, User } from './store.js';
import { sendNotificationEmail } from './mail.js';

type Cadence = Exclude<Frequency, 'off'>;
type Delivery = { frequency: Cadence; dueAt: Date; claim?: string; failures?: number };
type Queued = NotificationRecord & { delivery: Delivery };

export function emailDueAt(frequency: Cadence, createdAt: Date) {
 const due = new Date(createdAt);
 if (frequency === 'hourly') due.setUTCHours(due.getUTCHours() + 1, 0, 0, 0);
 if (frequency === 'daily') {
  due.setUTCHours(9, 0, 0, 0);
  if (due <= createdAt) due.setUTCDate(due.getUTCDate() + 1);
 }
 return due;
}

// Store delivery state with the in-app notification. A mention edit preserves
// the original schedule, and deleting the notification cancels pending delivery.
export async function schedules(store: Store, ids: string[], kind: Kind, createdAt: Date) {
 const result = new Map<string, Delivery>();
 if (!ids.length) return result;
 const [team, users] = await Promise.all([
  store.organizations.team(store.organizationId),
  store.db.collection<User>('users').find({
   _id: { $in: ids.map(id => new ObjectId(id)) }, guest: { $ne: true }, mergedInto: { $exists: false }
  }, { projection: { email: 1 } }).toArray()
 ]);
 const seats = new Map(team.members.filter(m => !m.expiresAt).map(m => [m.email, m]));
 for (const user of users) {
  const seat = seats.get(user.email);
  if (!seat) continue;
  const frequency = effectiveFrequency({ defaults: team.notifications ?? initialDefaults, personal: seat.notifications ?? inherited }, kind);
  if (frequency !== 'off') result.set(String(user._id), { frequency, dueAt: emailDueAt(frequency, createdAt) });
 }
 return result;
}

const lockMs = 30_000;
const leaseMs = 120_000;
const maxEntries = 30;

// Reschedule only pending mail. Re-enabling email must not replay an opt-out.
// For a change that races a claim, derive the boundary from the event time.
export async function reschedule(db: Db, filter: Filter<NotificationRecord>, frequency: Frequency, changedAt?: Date) {
 const queue = db.collection<NotificationRecord>('notifications');
 if (frequency === 'off') {
  await queue.updateMany(filter, { $unset: { delivery: '' } });
  return;
 }
 const hour = 3600000;
 const period = frequency === 'daily' ? 24 * hour : hour;
 const offset = frequency === 'daily' ? 9 * hour : 0;
 const dueAt = changedAt ? emailDueAt(frequency, changedAt) : frequency === 'live' ? '$createdAt' :
  { $add: [{ $dateTrunc: { date: { $subtract: ['$createdAt', offset] }, unit: frequency === 'daily' ? 'day' : 'hour' } }, period + offset] };
 await queue.updateMany(filter, [
  { $set: { 'delivery.frequency': frequency, 'delivery.dueAt': dueAt } },
  { $unset: 'delivery.claim' }
 ]);
}

// updateMany alone is only atomic per document. Serialize the claim for
// each recipient's digest before touching individual notifications.
async function claimBatch(db: Db, first: Queued, now: Date, claim: string) {
 const { organizationId, recipientId, delivery: { frequency } } = first;
 const queue = db.collection<Queued>('notifications');
 const expiresAt = new Date(+now + leaseMs);
 const due = { 'delivery.dueAt': { $lte: now } };
 const update = { $set: { 'delivery.claim': claim, 'delivery.dueAt': expiresAt } };
 const group = { organizationId, recipientId, 'delivery.frequency': frequency };
 if (frequency === 'live') {
  return (await queue.updateOne({ ...group, ...due, _id: first._id }, update)).modifiedCount;
 }
 const locks = db.collection<{ _id: string; claim: string; expiresAt: Date }>('notificationLocks');
 const _id = [organizationId, recipientId, frequency].join(':');
 try {
  await locks.updateOne({ _id, expiresAt: { $lte: now } }, { $set: { claim, expiresAt: new Date(+now + lockMs) } }, { upsert: true });
 } catch (error) {
  if (isDuplicateKey(error)) return 0;
  throw error;
 }
 try {
  return (await queue.updateMany({ ...group, ...due }, update)).modifiedCount;
 } finally {
  await locks.deleteOne({ _id, claim }).catch(() => console.error('Notification lock release failed, awaiting expiry'));
 }
}

export async function deliverNext(store: Store, now: Date, send = sendNotificationEmail) {
 const queue = store.db.collection<Queued>('notifications');
 const due = { 'delivery.dueAt': { $lte: now } };
 const claim = randomUUID();
 const skipped: Filter<Queued>[] = [];
 // Skip a busy digest as a group, even when it contains many older entries.
 let first: Queued;
 while (true) {
  const candidate = await queue.findOne(skipped.length ? { ...due, $nor: skipped } : due,
   { sort: { 'delivery.dueAt': 1, _id: 1 } });
  if (!candidate) return false;
  if (await claimBatch(store.db, candidate, now, claim)) {
   first = candidate;
   break;
  }
  const { organizationId, recipientId, delivery: { frequency } } = candidate;
  skipped.push(frequency === 'live' ? { _id: candidate._id } : { organizationId, recipientId, 'delivery.frequency': frequency });
  if (skipped.length >= 10) return false;
 }
 const { organizationId, recipientId, delivery: { frequency } } = first;
 const claimed = { organizationId, recipientId, 'delivery.claim': claim };
 let sent = false;
 try {
  const user = await store.db.collection<User>('users').findOne({
   _id: new ObjectId(recipientId), guest: { $ne: true }, mergedInto: { $exists: false }
  });
  const scoped = store.forOrganization(organizationId);
  const branding = await scoped.getBranding();
  const settings = user && await store.organizations.hasAccess(organizationId)
   ? await store.organizations.notificationSettings(organizationId, user.email)
   : null;
  if (settings && user) {
   // Never send a disabled category, even when the preference changed
   // after the notification was queued.
   for (const {kind} of personalEvents) {
    const current = effectiveFrequency(settings, kind);
    if (current === frequency) continue;
    await reschedule(store.db, { ...claimed, kind }, current);
   }
   const items = await queue.find(claimed, { projection: { kind: 1, reportId: 1, commentId: 1, reportTitle: 1 } })
    .sort({ createdAt: -1, _id: -1 }).limit(maxEntries).toArray();
   if (items.length) {
    const count = items.length === maxEntries ? await queue.countDocuments(claimed) : items.length;
    await send(user.email, branding.appName, frequency, items, count);
    sent = true;
   }
  }
  // Only retry the idempotent cleanup once the provider accepted the email.
  try {
   await queue.updateMany(claimed, { $unset: { delivery: '' } });
  } catch (error) {
   if (!sent) throw error;
   console.error('Notification email sent but cleanup failed, retrying cleanup');
   await queue.updateMany(claimed, { $unset: { delivery: '' } });
  }
 } catch {
  if (sent) {
   console.error('Notification email sent but cleanup failed');
   return true;
  }
  try {
   const exhausted = await queue.updateMany({ ...claimed, 'delivery.failures': { $gte: 9 } }, { $unset: { delivery: '' } });
   await queue.updateMany(claimed, [
    { $set: { 'delivery.failures': { $add: [{ $ifNull: ['$delivery.failures', 0] }, 1] } } },
    { $set: { 'delivery.dueAt': { $add: [new Date(), { $min: [3600000, { $multiply: [30000, { $pow: [2, '$delivery.failures'] }] }] }] } } },
    { $unset: 'delivery.claim' }
   ]);
   console.error(exhausted.modifiedCount ? 'Notification email retries exhausted' : 'Notification email failed, retry scheduled');
  } catch {
   console.error('Notification email retry update failed, awaiting claim expiry');
  }
 }
 return true;
}

export function startNotificationWorker(store: Store, send = sendNotificationEmail) {
 let stopped = false;
 let timer: ReturnType<typeof setTimeout>;
 async function tick() {
  try {
   for (let i = 0; !stopped && i < 50; i++) {
    if (!await deliverNext(store, new Date(), send)) break;
   }
  } catch { console.error('Could not process notification email queue'); }
  if (!stopped) timer = setTimeout(() => { running = tick(); }, 10_000).unref();
 }
 let running = tick();
 return async () => { stopped = true; clearTimeout(timer); await running; };
}
