import { env } from '../config/env.js';
import { SqliteStore } from './sqliteStore.js';
import { PrismaStore } from './prismaStore.js';

export type DataStore = SqliteStore | PrismaStore;

let storeInstance: DataStore | null = null;

export function getDb(): DataStore {
  if (!storeInstance) {
    if (env.dbDriver === 'postgres' && env.databaseUrl) {
      storeInstance = new PrismaStore();
    } else {
      storeInstance = new SqliteStore(env.sqlitePath);
    }
  }
  return storeInstance;
}
