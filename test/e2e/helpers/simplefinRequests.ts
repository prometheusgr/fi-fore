import Database from "better-sqlite3";

/** Writes requests fi-fore "sent" an hour ago, as the server would log them (#2441); 24 puts Sync now at the guard. */
export function seedSimpleFinRequests(dbPath: string, count: number, { warned = false } = {}): void {
  const db = new Database(dbPath);
  try {
    const insert = db.prepare("INSERT INTO simplefin_requests (requested_at, kind, http_status, warned) VALUES (datetime('now', '-1 hour'), 'sync', 200, ?)");
    for (let i = 0; i < count; i++) insert.run(warned ? 1 : 0);
  } finally {
    db.close();
  }
}
