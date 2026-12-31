// SQL for the account a stored name links to, the same rule as accountIdResolver and migration 073 (#1724).
export function accountIdForName(nameSql: string, exactNameSql: string): string {
  return `(SELECT an.id FROM accounts an WHERE LOWER(TRIM(an.name)) = LOWER(TRIM(${nameSql})) ORDER BY an.name = ${exactNameSql} DESC, an.id LIMIT 1)`;
}

// Rows of the one account a name links to, else (while names are stored) the unlinked rows that store it.
export function rowsOfAccountNamed(alias: string, rawName: string, storesNames: boolean): { sql: string; params: string[] } {
  // Trimmed here as accountNameKey trims, so padding SQLite's TRIM keeps still finds the account.
  const name = rawName.trim();
  const linked = `${alias}.account_id IS ${accountIdForName("?", "?")}`;
  if (!storesNames) return { sql: `${linked} AND ${alias}.account_id IS NOT NULL`, params: [name, name] };
  return {
    sql: `${linked} AND (${alias}.account_id IS NOT NULL OR LOWER(TRIM(${alias}.account)) = LOWER(TRIM(?)))`,
    params: [name, name, name],
  };
}

// The account name a row shows: its account's, else (while names are stored) the one it stores.
export function accountNameSql(storesNames: boolean, t = "t", a = "a"): string {
  return storesNames ? `COALESCE(${a}.name, ${t}.account)` : `${a}.name`;
}

// SQLite's LOWER(TRIM(x)) on a stored name: spaces only, ASCII-only folding, so JS and SQL pick the same account.
export function accountNameKey(name: string): string {
  return name.replace(/^ +| +$/g, "").replace(/[A-Z]/g, (c) => c.toLowerCase());
}

// Picks the account a stored name links to, as migration 073 does: exact name first, else lowest id (#1724).
export function accountIdResolver(accounts: Array<{ id: number; name: string }>): (name: string | null | undefined) => number | null {
  const byKey = new Map<string, Array<{ id: number; name: string }>>();
  for (const account of [...accounts].sort((a, b) => a.id - b.id)) {
    const key = accountNameKey(account.name);
    byKey.set(key, [...(byKey.get(key) ?? []), account]);
  }
  // An incoming name is trimmed in full first, as rowsOfAccountNamed and createAccount trim it.
  return (rawName) => {
    const name = (rawName ?? "").trim();
    const candidates = name ? byKey.get(accountNameKey(name)) : undefined;
    if (!candidates) return null;
    return (candidates.find((a) => a.name === name) ?? candidates[0]).id;
  };
}

// One string per account: its key when a row has or (incoming only) names one, else the name it stores (#1724).
export function accountKeyer(
  accounts: Array<{ id: number; name: string }>,
): (row: { account?: string | null; account_id?: number | null }, stored?: boolean) => string {
  const resolve = accountIdResolver(accounts);
  return (row, stored = false) => {
    const id = row.account_id ?? (stored ? null : resolve(row.account));
    return id !== null ? `id:${id}` : `name:${accountNameKey((row.account ?? "").trim())}`;
  };
}

// The SQL twin of accountKeyer for stored rows; an unlinked row's name never links, by migration 073's triggers.
export function storedAccountKeySql(alias: string, storesNames: boolean): string {
  const name = storesNames ? `LOWER(TRIM(COALESCE(${alias}.account, '')))` : "''";
  return `COALESCE('id:' || ${alias}.account_id, 'name:' || ${name})`;
}
