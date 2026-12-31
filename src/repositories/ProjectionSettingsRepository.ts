import { BaseRepository } from "./BaseRepository";
import {
  ProjectionSettings,
  ProjectionSettingsMap,
} from "../models/ProjectionSettings";
import { DatabaseManager } from "../database/DatabaseManager";
import { DEFAULT_OWNED_RATES } from "../models/OwnedAsset";

// Income keeps pace with prices unless the household says otherwise.
export const DEFAULT_INCOME_GROWTH_RATE = 3.0;

// What a home, a car or another owned thing gains or loses a year by default (#2611).
const DEFAULT_OWNED_VALUE_RATES = {
  home_value_rate: DEFAULT_OWNED_RATES.home,
  car_value_rate: DEFAULT_OWNED_RATES.car,
  other_value_rate: DEFAULT_OWNED_RATES.other,
};

export class ProjectionSettingsRepository extends BaseRepository {
  constructor(dbManager?: DatabaseManager) {
    super(dbManager);
  }

  /** Get all projection settings */
  async getAllSettings(): Promise<ProjectionSettings[]> {
    const rows = await this.allAsync<ProjectionSettings>(
      `SELECT * FROM projection_settings ORDER BY display_name ASC`
    );
    return rows.map((row) => ({
      ...row,
      setting_value: Number(row.setting_value),
      min_value: row.min_value !== null ? Number(row.min_value) : null,
      max_value: row.max_value !== null ? Number(row.max_value) : null,
    }));
  }

  /** Get settings as a key-value map for easy lookup */
  async getSettingsMap(): Promise<ProjectionSettingsMap> {
    const settings = await this.getAllSettings();
    const map: ProjectionSettingsMap = {
      investment_growth_rate: 7.0,
      inflation_rate: 3.0,
      income_growth_rate: DEFAULT_INCOME_GROWTH_RATE,
      savings_interest_rate: 4.0,
      ...DEFAULT_OWNED_VALUE_RATES,
    };
    for (const setting of settings) {
      if (setting.setting_key in map) {
        map[setting.setting_key as keyof ProjectionSettingsMap] =
          setting.setting_value;
      }
    }
    return map;
  }

  /** Get a single setting by key */
  async getSetting(key: string): Promise<ProjectionSettings | null> {
    const row = await this.getAsync<ProjectionSettings>(
      `SELECT * FROM projection_settings WHERE setting_key = ?`,
      [key]
    );
    if (!row) return null;
    return {
      ...row,
      setting_value: Number(row.setting_value),
      min_value: row.min_value !== null ? Number(row.min_value) : null,
      max_value: row.max_value !== null ? Number(row.max_value) : null,
    };
  }

  /** Update a setting value */
  async updateSetting(key: string, value: number): Promise<void> {
    await this.runAsync(
      `UPDATE projection_settings SET setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE setting_key = ?`,
      [value, key]
    );
  }

  /** Reset all settings to their default values */
  async resetToDefaults(): Promise<void> {
    await this.runAsync(
      `UPDATE projection_settings SET setting_value = CASE setting_key
        WHEN 'investment_growth_rate' THEN 7.0
        WHEN 'inflation_rate' THEN 3.0
        WHEN 'income_growth_rate' THEN ${DEFAULT_INCOME_GROWTH_RATE}
        WHEN 'savings_interest_rate' THEN 4.0
        WHEN 'home_value_rate' THEN ${DEFAULT_OWNED_VALUE_RATES.home_value_rate}
        WHEN 'car_value_rate' THEN ${DEFAULT_OWNED_VALUE_RATES.car_value_rate}
        WHEN 'other_value_rate' THEN ${DEFAULT_OWNED_VALUE_RATES.other_value_rate}
        END,
        updated_at = CURRENT_TIMESTAMP`
    );
  }
}
