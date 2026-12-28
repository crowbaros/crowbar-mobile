import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite";
import { Cache } from "@crowbar/client-runtime";

export function createCache() {
  const db = openDatabaseSync("crowbar.db");
  db.execSync("PRAGMA journal_mode = WAL");
  return cacheFor(db);
}

export function cacheFor(db: SQLiteDatabase) {
  return new Cache({
    run: (sql, ...args) => db.runSync(sql, ...args),
    all: (sql, ...args) => db.getAllSync(sql, ...args),
  });
}
