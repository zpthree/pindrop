import { MongoError } from 'mongodb';

export function isDuplicateKey(error: unknown): boolean {
 return error instanceof MongoError && error.code === 11000;
}

// A competing insert can win the first upsert. Never retry an ambiguous
// write, which could double-charge a rate or increment a counter twice.
export async function retryUpsert<T>(write: () => Promise<T>): Promise<T> {
 for (let attempt = 1; ; attempt++) {
  try {
   return await write();
  } catch (error) {
   if (attempt >= 3 || !isDuplicateKey(error)) throw error;
  }
 }
}
