export const COMMENT_REACTIONS = [
 { key: 'thumbs_up', label: 'Thumbs up' }
] as const;

export type CommentReactionKey = (typeof COMMENT_REACTIONS)[number]['key'];
export type CommentReactions = Partial<Record<CommentReactionKey, string[]>>;

const VALID_REACTION_KEYS = new Set<string>(COMMENT_REACTIONS.map(item => item.key));

export function isCommentReaction(value: unknown): value is CommentReactionKey {
 return typeof value === 'string' && VALID_REACTION_KEYS.has(value);
}

export function reactionLabel(key: CommentReactionKey): string {
 return COMMENT_REACTIONS.find(item => item.key === key)?.label ?? key;
}

export function normalizeCommentReactions(raw: unknown): CommentReactions {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
 const source = raw as Record<string, unknown>;
 const normalized: CommentReactions = {};
 for (const { key } of COMMENT_REACTIONS) {
  const list = source[key];
  if (!Array.isArray(list)) continue;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
   if (typeof entry !== 'string' || !entry || seen.has(entry)) continue;
   seen.add(entry);
   unique.push(entry);
  }
  if (unique.length) normalized[key] = unique;
 }
 return normalized;
}

export function reactionUserIds(reactions: unknown, key: CommentReactionKey): string[] {
 return normalizeCommentReactions(reactions)[key] ?? [];
}

export function allReactionUserIds(reactions: unknown): string[] {
 const normalized = normalizeCommentReactions(reactions);
 const seen = new Set<string>();
 const ids: string[] = [];
 for (const list of Object.values(normalized)) {
  if (!list) continue;
  for (const id of list) {
   if (seen.has(id)) continue;
   seen.add(id);
   ids.push(id);
  }
 }
 return ids;
}

export function hasUserReacted(reactions: unknown, key: CommentReactionKey, userId: string): boolean {
 return Boolean(userId) && reactionUserIds(reactions, key).includes(userId);
}

export function toggleReactionLocally(
 reactions: unknown,
 key: CommentReactionKey,
 userId: string,
 active: boolean
): CommentReactions {
 const next = normalizeCommentReactions(reactions);
 const existing = next[key] ?? [];
 const filtered = existing.filter(id => id !== userId);
 if (active && userId) {
  next[key] = [...filtered, userId];
 } else if (filtered.length) {
  next[key] = filtered;
 } else {
  delete next[key];
 }
 return next;
}

export function formatReactionTooltip(
 key: CommentReactionKey,
 userIds: string[],
 currentUserId: string,
 nameOf: (id: string) => string
): string {
 const label = reactionLabel(key);
 if (!userIds.length) return label;
 const ordered = userIds.includes(currentUserId)
  ? [currentUserId, ...userIds.filter(id => id !== currentUserId)]
  : userIds;
 const names = ordered.slice(0, 3).map(id => (id === currentUserId ? 'You' : nameOf(id)));
 const remaining = ordered.length - names.length;
 if (remaining > 0) {
  return `${names.join(', ')}, and ${remaining} ${remaining === 1 ? 'other' : 'others'}`;
 }
 if (names.length === 1) return names[0];
 if (names.length === 2) return `${names[0]} and ${names[1]}`;
 return `${names[0]}, ${names[1]}, and ${names[2]}`;
}
