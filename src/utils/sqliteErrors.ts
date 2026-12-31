// better-sqlite3 puts the constraint name on the thrown error's code.
export function sqliteErrorCode(err: unknown): string | undefined {
  return (err as { code?: string } | null | undefined)?.code;
}
