import { reschedule } from './notification-email.js';
import { events, personalEvents, effectiveFrequency, frequencies, inherited, initialDefaults, type NotificationSettings, type Overrides, type Preferences } from '../notification-settings.js';
import { effectiveSessionDays, MAX_SESSION_DAYS, type SessionDays } from '../session-duration.js';
import { ObjectId, type Db } from 'mongodb';
import { getBillingAdapter, loadBillingAdapter } from './billing-adapter.js';
import { isDuplicateKey, retryUpsert } from './mongo.js';
import { allowedEmail, normalizeEmail, Problem, textInput } from './policy.js';

export const ORIGINAL_ORG = '000000000000000000000001';
export function requiresSubscription(id: string) {
 return getBillingAdapter().requiresSubscription(id);
}
type Role = 'admin' | 'member';
type Seat = { email: string; role: Role; expiresAt?: Date; notifications?: Overrides };
type Organization = { _id: string; name: string; members: Seat[]; bootstrapped: boolean; notifications?: Preferences; sessionDays?: SessionDays };
type AccessRequest = { email: string; requestedAt: Date; approvedAt?: Date; claimingAt?: Date };

// A crashed creator must not lock an approval indefinitely.
const availableApproval = () => ({ $or: [
 { claimingAt: { $exists: false } }, { claimingAt: { $lt: new Date(Date.now() - 5 * 60e3) } }
] });

export function isSiteOwner(email: string, team?: {id: string; role: string}) {
 return team?.id === ORIGINAL_ORG && team.role === 'admin' &&
  email === process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
}

function organizationName(id: string, name: string) {
 return id === ORIGINAL_ORG && name === 'Original workspace' ? 'My organization' : name;
}

function roleInput(value: unknown): Role {
 if (value !== 'admin' && value !== 'member') throw new Problem(400, 'Choose a valid role');
 return value;
}

function nameInput(value: unknown) {
 const name = textInput(value, 'organization name', 80);
 if (/[\x00-\x1f]/.test(name)) throw new Problem(400, 'Invalid organization name');
 return name;
}

function sessionDaysInput(value: unknown): SessionDays {
 if (value === null) return null;
 if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_SESSION_DAYS) {
  throw new Problem(400, `Session duration must be between 1 and ${MAX_SESSION_DAYS} days, or no limit`);
 }
 return value;
}

function membershipConflict(error: unknown): never {
 if (isDuplicateKey(error)) {
  throw new Problem(409, 'This account already belongs to an organization.');
 }
 throw error;
}

const adminSeat = (email: string) => ({ email, role: 'admin' as const, expiresAt: { $exists: false } });
const live = () => ({ $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }] });

// One document per team makes invitations, acceptance and last-admin protection
// atomic even on standalone Mongo. Only the verified account email identifies a seat.
export class Organizations {
 constructor(private db: Db) {}
 private get teams() { return this.db.collection<Organization>('organizations'); }
 private get requests() { return this.db.collection<AccessRequest>('accessRequests'); }

 async upgrade() {
  await (await loadBillingAdapter()).upgrade(this.db);
  await this.requests.createIndex({ email: 1 }, { unique: true });
  await this.requests.createIndex({ requestedAt: -1, _id: -1 });
  // Both fields are on the same array element. All accepted seats have a
  // missing (null) expiry, so concurrent joins and creates cannot both win.
  // Invitations have an expiry and do not reserve an account.
  try {
   await this.teams.createIndex({ 'members.email': 1, 'members.expiresAt': 1 }, { unique: true });
  } catch (error) {
   if (isDuplicateKey(error)) {
    throw new Error('Resolve duplicate organization memberships before upgrading. See the upgrade instructions in docs/deployment.md.');
   }
   throw error;
  }
  // Publish the original roster once, after the backfill. A retry must never
  // re-enrol a removed account. Domains only identify pre-organization members.
  if (await this.teams.findOne({ _id: ORIGINAL_ORG }, { projection: { _id: 1 } })) return;
  if (await this.db.collection<{ _id: string }>('settings').findOne({ _id: 'originalOrganizationDeleted' })) return;
  // Only the old self-service portal pairing flow stored a string creator.
  await this.db.collection('invitations').updateMany({
   organizationId: { $exists: false }, kind: { $exists: false }, createdBy: { $type: 'string' }
  }, { $set: { kind: 'portal' } });
  await Promise.all(['projects','reports','comments','notifications','uploads','invitations','devices','apiKeys','sessions']
   .map(name => this.db.collection(name).updateMany({ organizationId: { $exists: false } }, { $set: { organizationId: ORIGINAL_ORG } })));
  for await (const guest of this.db.collection('users').find({ guest: true, mergedInto: { $exists: false } })) {
   await retryUpsert(() => this.db.collection('contacts').updateOne({ _id: guest._id }, { $setOnInsert: { ...guest, organizationId: ORIGINAL_ORG } }, { upsert: true }));
  }
  const members: Seat[] = [];
  for await (const user of this.db.collection('users').find({ guest: { $ne: true }, mergedInto: { $exists: false } })) {
   if (user.role === 'admin' || allowedEmail(user.email, process.env.ALLOWED_EMAIL_DOMAINS || '')) {
    members.push({ email: normalizeEmail(user.email), role: user.role === 'admin' ? 'admin' : 'member' });
   }
  }
  await retryUpsert(() => this.teams.updateOne({ _id: ORIGINAL_ORG }, { $setOnInsert: {
   name: 'My organization', members, bootstrapped: members.some(member => member.role === 'admin')
  } }, { upsert: true }));
 }

 async bootstrap(email: string) {
  // The configured address can claim an empty installation once, including
  // when it already existed as a guest or extension account.
  if (await this.teams.findOne({ _id: { $ne: ORIGINAL_ORG }, members: { $elemMatch: { email, expiresAt: { $exists: false } } } })) return;
  // Only the configured bootstrap address can start a new, empty site workspace.
  if (!await this.teams.findOne({ _id: ORIGINAL_ORG }, { projection: { _id: 1 } })) {
   await this.teams.updateOne({ _id: ORIGINAL_ORG }, { $setOnInsert: {
    name: 'My organization', members: [], bootstrapped: false
   } }, { upsert: true });
  }
  await this.teams.updateOne({ _id: ORIGINAL_ORG, bootstrapped: false }, [
   { $set: { bootstrapped: true, members: { $concatArrays: [
    { $filter: { input: '$members', cond: { $ne: ['$$this.email', { $literal: email }] } } },
    { $literal: [{ email, role: 'admin' }] }
   ] } } }
  ]).catch(membershipConflict);
 }

 async requestAccess(email: string) {
  email = normalizeEmail(email);
  if (await this.teams.findOne({ members: { $elemMatch: { email, expiresAt: { $exists: false } } } }, { projection: { _id: 1 } })) return false;
  try {
   const result = await this.requests.updateOne({ email }, {
    $setOnInsert: { email, requestedAt: new Date() }
   }, { upsert: true });
   return result.upsertedCount === 1;
  } catch (error) {
   if (isDuplicateKey(error)) return false;
   throw error;
  }
 }

 async accessOverview(page: number) {
  const limit = 50, offset = (page - 1) * limit;
  if (!Number.isSafeInteger(page) || page < 1 || page > 2000) throw new Problem(400, 'Invalid page');
  // Invitations, including expired ones, have an expiry until the recipient joins.
  const members = { $filter: {
   input: '$members', as: 'seat', cond: { $eq: [{ $type: '$$seat.expiresAt' }, 'missing'] }
  } };
  const [requests, total, usage] = await Promise.all([
   this.requests.find().sort({ requestedAt: -1, _id: -1 }).skip(offset).limit(limit).toArray(),
   this.requests.countDocuments(),
   this.teams.aggregate([
    { $group: { _id: null, organizations: { $sum: 1 }, members: { $sum: { $size: members } } } }
   ]).toArray()
  ]);
  return { requests, total, limit, organizations: usage[0]?.organizations ?? 0, members: usage[0]?.members ?? 0 };
 }

 async decideAccess(id: ObjectId, decision: unknown) {
  const pending = { _id: id, approvedAt: { $exists: false } };
  if (decision === 'approve') {
   const request = await this.requests.findOneAndUpdate(pending, { $set: { approvedAt: new Date() } });
   if (request) return request.email;
  } else if (decision === 'decline' || decision === 'revoke') {
   const result = await this.requests.deleteOne({ _id: id, approvedAt: { $exists: decision === 'revoke' }, ...availableApproval() });
   if (result.deletedCount) return null;
  } else throw new Problem(400, 'Choose approve, decline or revoke');
  throw new Problem(409, 'This request changed. Refresh the page and try again.');
 }

 async hasAccess(id: string) {
  const adapter = await loadBillingAdapter();
  return adapter.hasAccess(this.db, id);
 }

 async canCreate(email: string) {
  const adapter = await loadBillingAdapter();
  return adapter.isConfigured() || !!await this.requests.findOne({ email, approvedAt: { $type: 'date' } }, { projection: { _id: 1 } });
 }

 async canSignIn(email: string) {
  return email === process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() ||
   !!await this.teams.findOne({ members: { $elemMatch: { email, ...live() } } }, { projection: { _id: 1 } }) ||
   this.canCreate(email);
 }

 async list(email: string) {
  const teams = await this.teams.find({ members: { $elemMatch: { email, ...live() } } },
   { projection: { name: 1, sessionDays: 1, 'members.$': 1 } }).sort({ name: 1, _id: 1 }).toArray();
  return teams.map(({ _id, name, sessionDays, members: [seat] }) => ({
   id: _id, name: organizationName(_id, name), role: seat.role, pending: !!seat.expiresAt,
   sessionDays: effectiveSessionDays(sessionDays)
  }));
 }

 async create(email: string, rawName: unknown) {
  email = normalizeEmail(email);
  const name = nameInput(rawName);
  const adapter = await loadBillingAdapter();
  const claimingAt = new Date();
  const approval = adapter.isConfigured() ? null : await this.requests.findOneAndUpdate(
   { email, approvedAt: { $type: 'date' }, ...availableApproval() }, { $set: { claimingAt } });
  if (!adapter.isConfigured() && !approval) throw new Problem(403, 'The site owner must approve your request before you can create an organization.');
  const claim = approval ? { _id: approval._id, claimingAt } : { email };
  const id = new ObjectId().toHexString();
  try {
   await this.teams.insertOne({ _id: id, name, members: [{ email, role: 'admin' }], bootstrapped: true });
  } catch (error) {
   if (approval) await this.requests.updateOne(claim, { $unset: { claimingAt: '' } });
   membershipConflict(error);
  }
  await this.requests.deleteOne(claim);
  return id;
 }

 async team(id: string) {
  const team = await this.teams.findOne({ _id: id });
  if (!team) throw new Problem(404, 'Organization not found');
  return team;
 }

 async role(id: string, email: string) {
  const team = await this.teams.findOne({ _id: id, members: { $elemMatch: { email, expiresAt: { $exists: false } } } },
   { projection: { 'members.$': 1 } });
  return team?.members[0].role;
 }

 async newIssueSubscribers(id: string) {
  const team = await this.teams.findOne({ _id: id, 'members.notifications.newIssue': { $in: ['live','hourly','daily'] } },
   { projection: { 'members.email': 1, 'members.notifications.newIssue': 1, 'members.expiresAt': 1 } });
  const subscribers = new Map<string, Exclude<typeof frequencies[number], 'off'>>();
  for (const member of team?.members ?? []) {
   const frequency = member.notifications?.newIssue;
   if (!member.expiresAt && frequency && frequency !== 'off') subscribers.set(member.email, frequency);
  }
  return subscribers;
 }

 async notificationSettings(id: string, email: string): Promise<NotificationSettings | null> {
  const team = await this.teams.findOne({ _id: id, members: { $elemMatch: { email, expiresAt: { $exists: false } } } },
   { projection: { notifications: 1, 'members.$': 1 } });
  if (!team) return null;
  return { defaults: team.notifications ?? initialDefaults, personal: { ...inherited, ...team.members[0].notifications } };
 }

 async saveNotificationSettings(id: string, email: string, scope: unknown, input: unknown) {
  if (scope !== 'organization' && scope !== 'personal') throw new Problem(400, 'Invalid notification scope');
  const allowed: readonly unknown[] = scope === 'personal' ? [...frequencies, 'inherit'] : frequencies;
  if (!input || typeof input !== 'object' || !('mention' in input) || !('assignment' in input)
   || !allowed.includes(input.mention) || !allowed.includes(input.assignment)) {
   throw new Problem(400, 'Choose a frequency for mentions and assignments');
  }
  if ('newIssue' in input && (scope !== 'personal' || !(frequencies as readonly unknown[]).includes(input.newIssue))) {
   throw new Problem(400, 'Choose a personal frequency for new issues');
  }
  const values = { mention: input.mention, assignment: input.assignment };
  const result = scope === 'organization'
   ? await this.teams.updateOne({ _id: id, members: { $elemMatch: adminSeat(email) } },
      { $set: { notifications: values as Preferences } })
   : await this.teams.updateOne({ _id: id, members: { $elemMatch: { email, expiresAt: { $exists: false } } } },
      { $set: { 'members.$.notifications.mention': values.mention,
       'members.$.notifications.assignment': values.assignment,
       ...('newIssue' in input ? { 'members.$.notifications.newIssue': input.newIssue } : {}) } });
  if (!result.matchedCount) throw new Problem(403, 'Your organization access has changed');
  const team = await this.team(id);
  const members = team.members.filter(m => !m.expiresAt && (scope === 'organization' || m.email === email));
  const users = await this.db.collection('users').find({ email: { $in: members.map(m => m.email) }, guest: { $ne: true },
   mergedInto: { $exists: false } }, { projection: { email: 1 } }).toArray();
  const ids = new Map(users.map(user => [user.email, String(user._id)]));
  const defaults = team.notifications ?? initialDefaults;
  const changedAt = new Date();
  for (const {kind} of scope === 'personal' ? personalEvents : events) {
   const targets = members.filter(m => scope === 'personal' || (m.notifications ?? inherited)[kind] === 'inherit');
   const recipients = targets.flatMap(m => ids.has(m.email) ? [ids.get(m.email)!] : []);
   if (!recipients.length) continue;
   const frequency = effectiveFrequency({ defaults, personal: targets[0].notifications ?? inherited }, kind);
   await reschedule(this.db, { organizationId: id, recipientId: { $in: recipients }, kind,
    'delivery.dueAt': { $exists: true }, 'delivery.claim': { $exists: false },
    'delivery.frequency': { $ne: frequency } }, frequency, changedAt);
  }
 }

 async rename(id: string, actor: string, name: unknown) {
  const result = await this.teams.updateOne({ _id: id, members: { $elemMatch: adminSeat(actor) } }, { $set: { name: nameInput(name) } });
  if (!result.matchedCount) throw new Problem(403, 'Admin role required');
 }

 async sessionDays(id: string): Promise<SessionDays> {
  const team = await this.teams.findOne({ _id: id }, { projection: { sessionDays: 1 } });
  return effectiveSessionDays(team?.sessionDays);
 }

 async updateSessionDuration(id: string, actor: string, value: unknown): Promise<SessionDays> {
  const days = sessionDaysInput(value);
  const result = await this.teams.updateOne({ _id: id, members: { $elemMatch: adminSeat(actor) } }, { $set: { sessionDays: days } });
  if (!result.matchedCount) throw new Problem(403, 'Admin role required');
  if (days !== null) {
   const now = new Date();
   const maxExpiry = { $add: [{ $ifNull: ['$createdAt', now] }, days * 86400e3] };
   await Promise.all(['sessions', 'devices'].map(async name => {
    const credentials = this.db.collection(name);
    // $min ignores null (unlimited) and preserves any earlier expiry.
    await credentials.updateMany({ organizationId: id }, [{ $set: { expiresAt: { $min: ['$expiresAt', maxExpiry] } } }]);
    await credentials.deleteMany({ organizationId: id, expiresAt: { $lte: now } });
   }));
  }
  return days;
 }

 async invite(id: string, actor: string, address: unknown, role: unknown) {
  const email = normalizeEmail(address);
  const seat = { email, role: roleInput(role), expiresAt: new Date(Date.now() + 7 * 86400e3) };
  const eligible = { _id: id, members: { $elemMatch: adminSeat(actor), $not: { $elemMatch: { email, ...live() } } } };
  const suppressed = !!await this.teams.findOne({
   _id: { $ne: id }, members: { $elemMatch: { email, expiresAt: { $exists: false } } }
  }, { projection: { _id: 1 } });
  const team = suppressed ? await this.teams.findOne(eligible, { projection: { name: 1 } })
   : await this.teams.findOneAndUpdate(eligible, [{ $set: { members: { $concatArrays: [
   { $filter: { input: '$members', cond: { $or: [
    { $eq: [{ $type: '$$this.expiresAt' }, 'missing'] }, { $gt: ['$$this.expiresAt', '$$NOW'] }
   ] } } }, { $literal: [seat] }
  ] } } }]).catch(membershipConflict);
  if (!team) throw new Problem(409, 'Already a member or invited, or admin access changed');
  return { ...seat, suppressed, name: organizationName(id, team.name) };
 }

 async accept(id: string, email: string) {
  const result = await this.teams.updateOne({ _id: id, members: { $elemMatch: { email, expiresAt: { $gt: new Date() } } } },
   { $unset: { 'members.$.expiresAt': '' } }).catch(membershipConflict);
  if (!result.matchedCount) throw new Problem(404, 'Invitation unavailable or expired');
  await this.requests.deleteOne({ email });
 }

 async change(id: string, actor: string, address: unknown, role: unknown) {
  const email = normalizeEmail(address);
  if (id === ORIGINAL_ORG && email === process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()) {
   throw new Problem(409, 'The site owner cannot be demoted or removed');
  }
  if (email === actor) throw new Problem(409, 'Another admin must change your access');
  // The acting admin must still be present when the write wins.
  const previous = await this.teams.findOneAndUpdate({
   _id: id, members: { $all: [
    { $elemMatch: adminSeat(actor) }, { $elemMatch: role === null ? { email } : { email, ...live() } }
   ] }
  }, role === null ? { $pull: { members: { email } } } : { $set: { 'members.$[target].role': roleInput(role) } },
  role === null ? {} : { arrayFilters: [{ 'target.email': email }] });
  if (!previous) throw new Problem(404, 'Member unavailable or admin access changed');
  if (previous.members.find(member => member.email === email)?.expiresAt) return;
  // Authorization is checked live. Retire credentials as well so they do not
  // come back to life if the person rejoins or becomes an admin again.
  if (role !== 'admin') {
   const account = await this.db.collection('users').findOne({ email }, { projection: { _id: 1 } });
   if (account && role === null) {
    const userId = String(account._id);
    await this.db.collection('sessions').deleteMany({ userId: account._id, organizationId: { $in: [id, null] } });
    await this.db.collection('notifications').updateMany({ organizationId: id, recipientId: userId, 'delivery.dueAt': { $exists: true } }, { $unset: { delivery: '' } });
    type ApprovalRecord = { organizationId: string; status: string; requiredApproverIds?: string[]; approvals?: { userId: string }[] };
    for (const collection of ['reports', 'proofs']) {
     await this.db.collection<ApprovalRecord>(collection).updateMany(
      { organizationId: id, status: { $ne: 'resolved' }, requiredApproverIds: userId },
      { $pull: { requiredApproverIds: userId, approvals: { userId } } }
     );
    }
   }
   if (account) await this.db.collection('apiKeys').updateMany(
    { organizationId: id, createdBy: account._id, revokedAt: { $exists: false },
     ...(role === 'member' ? { prefix: { $not: /^(mcp|pdm)_/ } } : {}) }, { $set: { revokedAt: new Date() }, $unset: { mcpSlot: '' } });
  }
  if (role === null) {
   await this.db.collection('invitations').updateMany(
    { organizationId: id, kind: 'portal', rules: email }, { $set: { revokedAt: new Date() } });
   await this.db.collection('devices').deleteMany({ organizationId: id, email });
  }
 }
}
