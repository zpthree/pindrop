export type Access = {
 _id: string;
 name: string;
 prefix: string;
 projectId: string | null;
 scopes: string[];
 createdAt: string;
 lastUsedAt: string | null;
 expiresAt: string | null;
 revokedAt?: string;
 personal?: boolean;
 inactive?: boolean;
};
