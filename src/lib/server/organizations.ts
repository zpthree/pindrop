import { MongoServerError, ObjectId, type Db } from 'mongodb';
import { allowedEmail, normalizeEmail, Problem, textInput } from './policy.js';

export const ORIGINAL_ORG = '000000000000000000000001';
type Role = 'admin' | 'member';
type Seat = { email: string; role: Role; expiresAt?: Date };
type Organization = { _id: string; name: string; members: Seat[]; bootstrapped: boolean };
type AccessRequest = { email: string; requestedAt: Date; approvedAt?: Date };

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

function membershipConflict(error: unknown): never {
 if (error instanceof MongoServerError && error.code === 11000) {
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
  await this.requests.createIndex({ email: 1 }, { unique: true });
  // Both fields are on the same array element. All accepted seats have a
  // missing (null) expiry, so concurrent joins and creates cannot both win.
  // Invitations have an expiry and do not reserve an account.
  try {
   await this.teams.createIndex({ 'members.email': 1, 'members.expiresAt': 1 }, { unique: true });
  } catch (error) {
   if (error instanceof MongoServerError && error.code === 11000) {
    throw new Error('Resolve duplicate organization memberships before upgrading. See the upgrade instructions in docs/deployment.md.');
   }
   throw error;
  }
  // Publish the original roster once, after the backfill. A retry must never
  // re-enrol a removed account. Domains only identify pre-organization members.
  if (await this.teams.findOne({ _id: ORIGINAL_ORG }, { projection: { _id: 1 } })) return;
  // Only the old self-service portal pairing flow stored a string creator.
  await this.db.collection('invitations').updateMany({
   organizationId: { $exists: false }, kind: { $exists: false }, createdBy: { $type: 'string' }
  }, { $set: { kind: 'portal' } });
  await Promise.all(['projects','reports','comments','notifications','uploads','invitations','devices','apiKeys','sessions']
   .map(name => this.db.collection(name).updateMany({ organizationId: { $exists: false } }, { $set: { organizationId: ORIGINAL_ORG } })));
  for await (const guest of this.db.collection('users').find({ guest: true, mergedInto: { $exists: false } })) {
   await this.db.collection('contacts').updateOne({ _id: guest._id }, { $setOnInsert: { ...guest, organizationId: ORIGINAL_ORG } }, { upsert: true });
  }
  const members: Seat[] = [];
  for await (const user of this.db.collection('users').find({ guest: { $ne: true }, mergedInto: { $exists: false } })) {
   if (user.role === 'admin' || allowedEmail(user.email, process.env.ALLOWED_EMAIL_DOMAINS || '')) {
    members.push({ email: normalizeEmail(user.email), role: user.role === 'admin' ? 'admin' : 'member' });
   }
  }
  await this.teams.updateOne({ _id: ORIGINAL_ORG }, { $setOnInsert: {
   name: 'My organization', members, bootstrapped: members.some(member => member.role === 'admin')
  } }, { upsert: true });
 }

 async bootstrap(email: string) {
  // The configured address can claim an empty installation once, including
  // when it already existed as a guest or extension account.
  if (await this.teams.findOne({ _id: { $ne: ORIGINAL_ORG }, members: { $elemMatch: { email, expiresAt: { $exists: false } } } })) return;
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
   if (error instanceof MongoServerError && error.code === 11000) return false;
   throw error;
  }
 }

 async accessOverview(page: number) {
  const limit = 50, offset = (page - 1) * limit;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset)) throw new Problem(400, 'Invalid page');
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
   const result = await this.requests.deleteOne({ _id: id, approvedAt: { $exists: decision === 'revoke' } });
   if (result.deletedCount) return null;
  } else throw new Problem(400, 'Choose approve, decline or revoke');
  throw new Problem(409, 'This request changed. Refresh the page and try again.');
 }

 async canCreate(email: string) {
  return !!await this.requests.findOne({ email, approvedAt: { $type: 'date' } }, { projection: { _id: 1 } });
 }

 async canSignIn(email: string) {
  return email === process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() ||
   !!await this.teams.findOne({ members: { $elemMatch: { email, ...live() } } }, { projection: { _id: 1 } }) ||
   this.canCreate(email);
 }

 async list(email: string) {
  const teams = await this.teams.find({ members: { $elemMatch: { email, ...live() } } },
   { projection: { name: 1, 'members.$': 1 } }).sort({ name: 1, _id: 1 }).toArray();
  return teams.map(({ _id, name, members: [seat] }) => ({
   id: _id, name: organizationName(_id, name), role: seat.role, pending: !!seat.expiresAt
  }));
 }

 async create(email: string, rawName: unknown) {
  email = normalizeEmail(email);
  const name = nameInput(rawName);
  // Claim the approval atomically so a concurrent revocation or second creation cannot also win.
  const approval = await this.requests.findOneAndDelete({ email, approvedAt: { $type: 'date' } });
  if (!approval) throw new Problem(403, 'The site owner must approve your request before you can create an organization.');
  const id = new ObjectId().toHexString();
  await this.teams.insertOne({ _id: id, name, members: [{ email, role: 'admin' }], bootstrapped: true }).catch(membershipConflict);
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

 async rename(id: string, actor: string, name: unknown) {
  const result = await this.teams.updateOne({ _id: id, members: { $elemMatch: adminSeat(actor) } }, { $set: { name: nameInput(name) } });
  if (!result.matchedCount) throw new Problem(403, 'Admin role required');
 }

 async invite(id: string, actor: string, address: unknown, role: unknown) {
  const email = normalizeEmail(address);
  if (await this.teams.findOne({ members: { $elemMatch: { email, expiresAt: { $exists: false } } } }, { projection: { _id: 1 } })) {
   throw new Problem(409, 'This address is already a member of an organization.');
  }
  const seat = { email, role: roleInput(role), expiresAt: new Date(Date.now() + 7 * 86400e3) };
  const team = await this.teams.findOneAndUpdate({
   _id: id, members: { $elemMatch: adminSeat(actor), $not: { $elemMatch: { email, ...live() } } }
  }, [{ $set: { members: { $concatArrays: [
   { $filter: { input: '$members', cond: { $or: [
    { $eq: [{ $type: '$$this.expiresAt' }, 'missing'] }, { $gt: ['$$this.expiresAt', '$$NOW'] }
   ] } } }, { $literal: [seat] }
  ] } } }]).catch(membershipConflict);
  if (!team) throw new Problem(409, 'Already a member or invited, or admin access changed');
  return { ...seat, name: organizationName(id, team.name) };
 }

 async accept(id: string, email: string) {
  const result = await this.teams.updateOne({ _id: id, members: { $elemMatch: { email, expiresAt: { $gt: new Date() } } } },
   { $unset: { 'members.$.expiresAt': '' } }).catch(membershipConflict);
  if (!result.matchedCount) throw new Problem(404, 'Invitation unavailable or expired');
  await this.requests.deleteOne({ email });
 }

 async change(id: string, actor: string, address: unknown, role: unknown) {
  const email = normalizeEmail(address);
  if (email === actor) throw new Problem(409, 'Another admin must change your access');
  // The acting admin must still be present when the write wins.
  const previous = await this.teams.findOneAndUpdate({
   _id: id, members: { $elemMatch: adminSeat(actor) }, 'members.email': email
  }, role === null ? { $pull: { members: { email } } } : { $set: { 'members.$[target].role': roleInput(role) } },
  role === null ? {} : { arrayFilters: [{ 'target.email': email }] });
  if (!previous) throw new Problem(404, 'Member unavailable or admin access changed');
  if (previous.members.find(member => member.email === email)?.expiresAt) return;
  // Authorization is checked live. Retire credentials as well so they do not
  // come back to life if the person rejoins or becomes an admin again.
  if (role !== 'admin') {
   const account = await this.db.collection('users').findOne({ email }, { projection: { _id: 1 } });
   if (account && role === null) await this.db.collection('sessions').deleteMany({ userId: account._id });
   if (account) await this.db.collection('apiKeys').updateMany(
    { organizationId: id, createdBy: account._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() }, $unset: { mcpSlot: '' } });
  }
  if (role === null) {
   await this.db.collection('invitations').updateMany(
    { organizationId: id, kind: 'portal', rules: email }, { $set: { revokedAt: new Date() } });
   await this.db.collection('devices').deleteMany({ organizationId: id, email });
  }
 }
}
