import { Cursor, Feature, Machine, Snapshot, V1Scopes, Turn } from "@crowbar/contracts";
import type { Registration } from "./auth.ts";
import { isUnderWay, ordered, turnKey, type View } from "./view.ts";

export interface SQLite {
  run(sql: string, ...args: string[]): void;
  all(sql: string, ...args: string[]): unknown[];
}

function recent(turns: Turn[]) {
  const kept = new Map<string, number>();
  return [...turns]
    .reverse()
    .filter((turn) => {
      const count = kept.get(turn.thread) ?? 0;
      kept.set(turn.thread, count + 1);
      return count < 20 || isUnderWay(turn) || !!turn.details?.retry;
    })
    .reverse();
}

export class Cache {
  constructor(private readonly db: SQLite) {
    db.run(
      "CREATE TABLE IF NOT EXISTS machines (id TEXT PRIMARY KEY, name TEXT NOT NULL, origin TEXT NOT NULL, scopes TEXT NOT NULL, view TEXT)",
    );
    const columns = db.all("PRAGMA table_info(machines)") as { name: string }[];
    if (!columns.some(({ name }) => name === "features"))
      db.run("ALTER TABLE machines ADD COLUMN features TEXT NOT NULL DEFAULT '[]'");
    db.run(
      "CREATE TABLE IF NOT EXISTS drafts (machine TEXT NOT NULL, key TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY(machine, key))",
    );
  }

  register({ id, name, origin, scopes, features }: Registration) {
    this.db.run(
      "INSERT INTO machines(id,name,origin,scopes,features) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,origin=excluded.origin,scopes=excluded.scopes,features=excluded.features",
      id,
      name,
      origin,
      JSON.stringify(scopes),
      JSON.stringify(features),
    );
  }

  list(): Registration[] {
    const rows = this.db.all(
      "SELECT id,name,origin,scopes,features FROM machines ORDER BY rowid",
    ) as Record<string, string>[];
    return rows.map(({ id, name, origin, scopes, features }) => ({
      ...Machine.parse({ id, name }),
      origin,
      scopes: V1Scopes.parse(JSON.parse(scopes)),
      // Agreed anew on every connection. A newer app may have saved names this one lacks.
      features: Feature.array().catch([]).parse(JSON.parse(features)),
    }));
  }

  forget(id: string) {
    this.db.run("BEGIN IMMEDIATE");
    try {
      this.db.run("DELETE FROM drafts WHERE machine=?", id);
      this.db.run("DELETE FROM machines WHERE id=?", id);
      this.db.run("COMMIT");
    } catch (error) {
      this.db.run("ROLLBACK");
      throw error;
    }
  }

  load(id: string): View & { offline: Turn[]; features: Feature[] } {
    const [row] = this.db.all("SELECT view FROM machines WHERE id=?", id) as {
      view: string | null;
    }[];
    if (row?.view) {
      try {
        const view = JSON.parse(row.view);
        return {
          cursor: Cursor.parse(view.cursor),
          offline: Turn.array().parse(view.offline ?? []),
          features: Feature.array().parse(view.features ?? []),
          snapshot: ordered(Snapshot.parse(view.snapshot)),
        };
      } catch {
        this.db.run("UPDATE machines SET view=NULL WHERE id=?", id);
      }
    }
    return {
      cursor: null,
      offline: [],
      features: [],
      snapshot: { threads: [], projects: [], turns: [] },
    };
  }

  /** `features` are the ones the host sent this view with. */
  save(
    id: string,
    cursor: Cursor,
    snapshot: Snapshot,
    offline: Turn[] = [],
    features: readonly Feature[] = [],
  ) {
    const refreshed = offline.length ? new Set(snapshot.turns.map(turnKey)) : undefined;
    const view = JSON.stringify({
      cursor,
      features,
      offline: refreshed ? recent(offline.filter((turn) => !refreshed.has(turnKey(turn)))) : [],
      snapshot: { ...snapshot, turns: recent(snapshot.turns) },
    });
    this.db.run("UPDATE machines SET view=? WHERE id=?", view, id);
  }

  drafts(id: string) {
    const rows = this.db.all("SELECT key,text FROM drafts WHERE machine=?", id) as {
      key: string;
      text: string;
    }[];
    return new Map(rows.map(({ key, text }) => [key, text]));
  }

  draft(id: string, key: string, text: string) {
    if (text)
      this.db.run("INSERT OR REPLACE INTO drafts(machine,key,text) VALUES(?,?,?)", id, key, text);
    else this.clearDrafts(id, [key]);
  }

  clearDrafts(id: string, keys: readonly string[]) {
    // One statement, so SQLite removes every row or none.
    const marks = keys.map(() => "?").join(",");
    this.db.run(`DELETE FROM drafts WHERE machine=? AND key IN (${marks})`, id, ...keys);
  }
}
