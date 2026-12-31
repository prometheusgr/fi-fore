import type { DatabaseManager } from "../database/DatabaseManager";
import type {
  SampleAccount,
  SampleBankBalance,
  SampleForecast,
  SampleHousehold,
  SampleOwnedAsset,
  SampleTransaction,
  SampleWhatIf,
} from "../services/sampleHousehold";

const SAMPLE_SEEDED_ON_KEY = "sample_household_seeded_on";

export async function readSampleSeededOn(db: DatabaseManager): Promise<string | null> {
  const row = await db.getAsync<{ preference_value: string }>(
    "SELECT preference_value FROM user_preferences WHERE preference_key = ?",
    [SAMPLE_SEEDED_ON_KEY],
  );
  return row?.preference_value ?? null;
}

export async function writeSampleHousehold(db: DatabaseManager, sample: SampleHousehold, seededOn: string): Promise<void> {
  await db.executeTransaction(async (tx) => {
    const accountIds = await insertAccounts(tx, sample.accounts);
    await insertBankBalances(tx, sample.bankBalances, accountIds);
    const forecastIds = await insertForecasts(tx, sample.forecasts);
    await insertLoans(tx, sample.accounts, accountIds, forecastIds);
    await insertOwnedAssets(tx, sample.ownedAssets, accountIds);
    await insertWhatIfs(tx, sample.whatIfs);
    const transferIds = await insertTransfers(tx, sample, accountIds);
    await insertTransactions(tx, sample.transactions, accountIds, forecastIds, transferIds);
    // A sample is a household that has already confirmed its buckets.
    await tx.runAsync("UPDATE category_rule_mappings SET assumed = 0");
    await setPreference(tx, "onboarding_completed", "true");
    await setPreference(tx, SAMPLE_SEEDED_ON_KEY, seededOn);
  });
}

async function setPreference(db: DatabaseManager, key: string, value: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO user_preferences (preference_key, preference_value) VALUES (?, ?)
     ON CONFLICT(preference_key) DO UPDATE SET preference_value = excluded.preference_value`,
    [key, value],
  );
}

async function insertAccounts(db: DatabaseManager, accounts: SampleAccount[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const account of accounts) {
    const row = await db.getAsync<{ id: number }>(
      "INSERT INTO accounts (name, account_type, last_imported_at) VALUES (?, ?, ?) RETURNING id",
      [account.name, account.type, account.lastImportedAt],
    );
    const id = Number(row!.id);
    ids.set(account.name, id);
    if (account.link) {
      await db.runAsync(
        "INSERT INTO bank_live_connections (account_id, provider, external_account_id, sync_status, last_synced_at) VALUES (?, 'simplefin', ?, 'connected', ?)",
        [id, `sample-${id}`, account.link.lastSyncedAt],
      );
    }
    for (const statement of account.statements) {
      await db.runAsync(
        "INSERT INTO statement_balances (account_id, statement_date, balance) VALUES (?, ?, ?)",
        [id, statement.date, statement.balance],
      );
    }
  }
  return ids;
}

async function insertBankBalances(db: DatabaseManager, balances: SampleBankBalance[], accountIds: Map<string, number>): Promise<void> {
  for (const b of balances) {
    await db.runAsync(
      `INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, opening_balance, recorded_on, pending_total, pending_count)
       VALUES (?, ?, ?, NULL, ?, ?, ?)`,
      [accountIds.get(b.account)!, b.balanceDate, b.balance, b.balanceDate, b.pendingTotal, b.pendingCount],
    );
  }
}

async function insertForecasts(db: DatabaseManager, forecasts: SampleForecast[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const f of forecasts) {
    const row = await db.getAsync<{ id: number }>(
      `INSERT INTO forecasts (category, amount, frequency, target_month, end_month, notes, forecast_type, account_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [f.category, f.amount, f.frequency, f.targetMonth, f.endMonth ?? null, f.notes, f.forecastType, f.accountType],
    );
    ids.set(f.key, Number(row!.id));
  }
  return ids;
}

async function insertLoans(
  db: DatabaseManager,
  accounts: SampleAccount[],
  accountIds: Map<string, number>,
  forecastIds: Map<string, number>,
): Promise<void> {
  for (const account of accounts) {
    if (!account.loan) continue;
    const accountId = accountIds.get(account.name)!;
    const paymentId = forecastIds.get(account.loan.paymentForecastKey) ?? null;
    await db.runAsync(
      "INSERT INTO loans (account_id, annual_rate, payment_forecast_id) VALUES (?, ?, ?)",
      [accountId, account.loan.annualRate, paymentId],
    );
  }
}

async function insertOwnedAssets(
  db: DatabaseManager,
  assets: SampleOwnedAsset[],
  accountIds: Map<string, number>,
): Promise<void> {
  for (const asset of assets) {
    const loanAccountId = asset.loanAccount ? accountIds.get(asset.loanAccount) ?? null : null;
    await db.runAsync(
      "INSERT INTO owned_assets (kind, name, value, value_month, loan_account_id, address, vehicle_year, vehicle_make, vehicle_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [asset.kind, asset.name, asset.value, asset.valueMonth, loanAccountId, asset.address, asset.vehicleYear, asset.vehicleMake, asset.vehicleModel],
    );
  }
}

async function insertWhatIfs(db: DatabaseManager, whatIfs: SampleWhatIf[]): Promise<void> {
  for (const w of whatIfs) {
    const row = await db.getAsync<{ id: number }>("INSERT INTO scenarios (name, is_active, start_month) VALUES (?, 0, ?) RETURNING id", [w.name, w.startMonth]);
    for (const line of w.lines) {
      await db.runAsync(
        `INSERT INTO forecasts (category, amount, frequency, target_month, end_month, title, scenario_id, forecast_type, account_type)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'transaction', 'cash')`,
        [line.category, line.amount, line.frequency, line.targetMonth, line.endMonth, line.title, Number(row!.id)],
      );
    }
  }
}

async function insertTransfers(
  db: DatabaseManager,
  sample: SampleHousehold,
  accountIds: Map<string, number>,
): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const transfer of sample.transfers) {
    const row = await db.getAsync<{ id: number }>(
      "INSERT INTO transfers (from_account_id, to_account_id) VALUES (?, ?) RETURNING id",
      [accountIds.get(transfer.from)!, accountIds.get(transfer.to)!],
    );
    ids.set(transfer.key, Number(row!.id));
  }
  return ids;
}

async function insertTransactions(
  db: DatabaseManager,
  transactions: SampleTransaction[],
  accountIds: Map<string, number>,
  forecastIds: Map<string, number>,
  transferIds: Map<string, number>,
): Promise<void> {
  for (const t of transactions) {
    const forecastId = t.forecastKey ? forecastIds.get(t.forecastKey) : undefined;
    // A matched row is reconciled by its match; any other reconciled row was reviewed.
    const reviewedAt = t.reconciledAt && forecastId === undefined ? t.reconciledAt : null;
    const row = await db.getAsync<{ id: number }>(
      `INSERT INTO transactions (date, account_id, description, amount, category, original_category, created_at, reviewed, reviewed_date, transfer_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [
        t.date,
        accountIds.get(t.account) ?? null,
        t.description,
        t.amount,
        t.category,
        t.category,
        t.createdAt,
        reviewedAt ? 1 : 0,
        reviewedAt,
        t.transferKey ? transferIds.get(t.transferKey)! : null,
      ],
    );
    if (forecastId !== undefined && t.reconciledAt) {
      const month = t.date.slice(0, 7);
      await db.runAsync(
        `INSERT INTO reconciliation_matches (forecast_item_id, transaction_id, match_type, forecast_month, occurrence_month, created_at, updated_at)
         VALUES (?, ?, 'manual', ?, ?, ?, ?)`,
        [forecastId, Number(row!.id), month, month, t.reconciledAt, t.reconciledAt],
      );
    }
  }
}
