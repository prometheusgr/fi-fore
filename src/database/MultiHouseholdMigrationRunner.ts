import { DatabaseManager } from "./DatabaseManager";

export interface HouseholdMigrationResult {
  householdId: string;
  dbPath: string;
  success: boolean;
  migrationsApplied: number;
  error?: string;
}

export interface MultiHouseholdMigrationResult {
  totalHouseholds: number;
  successCount: number;
  failureCount: number;
  householdResults: HouseholdMigrationResult[];
}

/** Orchestrates applying pending migrations across every known household database file at deploy time */
export class MultiHouseholdMigrationRunner {
  public async runAll(): Promise<MultiHouseholdMigrationResult> {
    const householdIds = DatabaseManager.listKnownHouseholdIds();
    const householdResults: HouseholdMigrationResult[] = [];

    for (const householdId of householdIds) {
      householdResults.push(await this.runForHousehold(householdId));
    }

    const successCount = householdResults.filter((r) => r.success).length;

    return {
      totalHouseholds: householdResults.length,
      successCount,
      failureCount: householdResults.length - successCount,
      householdResults,
    };
  }

  private async runForHousehold(householdId: string): Promise<HouseholdMigrationResult> {
    const logPrefix = `[household:${householdId}]`;
    // Resolved inside the try, so a rejected id fails one entry instead of escaping runAll().
    let manager: DatabaseManager | null = null;

    try {
      manager = DatabaseManager.getInstanceForHousehold(householdId);
      console.log(`${logPrefix} Applying pending migrations...`);
      await manager.waitUntilReady();
      const runner = await manager.getMigrationRunner();
      const status = await runner.getStatus();
      const applied = manager.getLastRunMigrationsApplied();
      console.log(
        `${logPrefix} Migrations complete (schema version ${status.currentVersion}, ` +
          `${applied} applied this run)`,
      );
      const waiting = manager.getLastRunMigrationsBlocked().length;
      if (waiting > 0) console.warn(`${logPrefix} ${waiting} migration(s) wait for this household's data`);

      return {
        householdId,
        dbPath: manager.getDatabasePath(),
        success: true,
        // This run's count: a cumulative one cannot confirm a migration landed.
        migrationsApplied: applied,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`${logPrefix} Migration failed: ${message}`);

      return {
        householdId,
        dbPath: manager ? manager.getDatabasePath() : "",
        success: false,
        migrationsApplied: 0,
        error: message,
      };
    }
  }
}
