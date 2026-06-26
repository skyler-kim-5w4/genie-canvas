import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { EventLogEntry } from "@anr/protocol";

// node:sqlite is a newer built-in that bundlers (Vite/vitest) don't yet resolve
// statically. Load it at runtime via require; keep the type for the API surface.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => DatabaseSyncType;
};

export interface MemoryFact {
  key: string;
  value: string;
  updatedAt: number;
}

/**
 * Persistent state for the runtime: a key/value user-memory store and the common
 * event log (history / undo substrate). Backed by SQLite via Node's built-in
 * `node:sqlite` — no native dependency to compile.
 */
export class StateStore {
  private readonly db: DatabaseSyncType;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS memory (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS event_log (
        id TEXT PRIMARY KEY,
        ts INTEGER NOT NULL,
        capability TEXT NOT NULL,
        tool TEXT NOT NULL,
        args TEXT,
        result TEXT,
        sessionId TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS secrets (
        service TEXT PRIMARY KEY,
        username TEXT NOT NULL DEFAULT '',
        secret TEXT NOT NULL,
        updatedAt INTEGER NOT NULL
      );
    `);
  }

  // ---- app settings (non-secret config) ----

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
      )
      .run(key, value, Date.now());
  }

  getSetting(key: string): string | undefined {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  allSettings(): { key: string; value: string }[] {
    return this.db
      .prepare(`SELECT key, value FROM settings ORDER BY key ASC`)
      .all() as unknown as { key: string; value: string }[];
  }

  // ---- credentials (stored locally; plaintext — surface this to the user) ----

  saveSecret(service: string, username: string, secret: string): void {
    this.db
      .prepare(
        `INSERT INTO secrets (service, username, secret, updatedAt) VALUES (?, ?, ?, ?)
         ON CONFLICT(service) DO UPDATE SET username = excluded.username,
           secret = excluded.secret, updatedAt = excluded.updatedAt`,
      )
      .run(service, username, secret, Date.now());
  }

  /** Credential metadata WITHOUT secret values (safe to render/return). */
  listSecrets(): { service: string; username: string }[] {
    return this.db
      .prepare(`SELECT service, username FROM secrets ORDER BY service ASC`)
      .all() as unknown as { service: string; username: string }[];
  }

  deleteSecret(service: string): boolean {
    const info = this.db.prepare(`DELETE FROM secrets WHERE service = ?`).run(service);
    return Number(info.changes) > 0;
  }

  // ---- user memory ----

  remember(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO memory (key, value, updatedAt) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`,
      )
      .run(key, value, Date.now());
  }

  recall(key: string): string | undefined {
    const row = this.db.prepare(`SELECT value FROM memory WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  recallAll(): MemoryFact[] {
    return this.db
      .prepare(`SELECT key, value, updatedAt FROM memory ORDER BY updatedAt DESC`)
      .all() as unknown as MemoryFact[];
  }

  forget(key: string): boolean {
    const info = this.db.prepare(`DELETE FROM memory WHERE key = ?`).run(key);
    return Number(info.changes) > 0;
  }

  // ---- event log ----

  appendEvent(e: EventLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO event_log (id, ts, capability, tool, args, result, sessionId)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        e.id,
        e.ts,
        e.capability,
        e.tool,
        JSON.stringify(e.args ?? null),
        JSON.stringify(e.result ?? null),
        e.sessionId,
      );
  }

  recentEvents(limit = 50): EventLogEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM event_log ORDER BY ts DESC LIMIT ?`)
      .all(limit) as unknown as Array<{
      id: string;
      ts: number;
      capability: string;
      tool: string;
      args: string;
      result: string;
      sessionId: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      capability: r.capability,
      tool: r.tool,
      args: safeParse(r.args),
      result: safeParse(r.result),
      sessionId: r.sessionId,
    }));
  }

  close(): void {
    this.db.close();
  }
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
