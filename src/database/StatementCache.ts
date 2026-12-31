import type BetterSqlite3 from "better-sqlite3";

// Covers the distinct SQL of the heaviest page (~180 queries); bounded because IN-list SQL varies with its length (#1714).
export const STATEMENT_CACHE_SIZE = 256;

// Prepared statements for one connection, least recently used evicted first; a new connection starts empty.
export class StatementCache {
  private connection: BetterSqlite3.Database | null = null;
  private readonly statements = new Map<string, BetterSqlite3.Statement>();

  prepare(connection: BetterSqlite3.Database, sql: string): BetterSqlite3.Statement {
    if (connection !== this.connection) {
      this.clear();
      this.connection = connection;
    }
    const cached = this.statements.get(sql);
    if (cached) {
      this.statements.delete(sql);
      this.statements.set(sql, cached);
      return cached;
    }
    const statement = connection.prepare(sql);
    this.statements.set(sql, statement);
    if (this.statements.size > STATEMENT_CACHE_SIZE) {
      this.statements.delete(this.statements.keys().next().value as string);
    }
    return statement;
  }

  clear(): void {
    this.statements.clear();
    this.connection = null;
  }
}
