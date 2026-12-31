import { Page } from "@playwright/test";

export interface CreatedForecast {
  id: number;
}

export interface CreatedTransaction {
  id: number;
}

/**
 * Mark onboarding complete. The worker DB is shared, so a spec that resets onboarding
 * must call this afterwards or later specs on that worker land on /onboarding, not /days.
 */
export async function completeOnboarding(page: Page): Promise<void> {
  const res = await page.request.get("/onboarding/skip", { maxRedirects: 0 });
  if (res.status() !== 302) {
    throw new Error(`Failed to complete onboarding: HTTP ${res.status()}`);
  }
}

/**
 * Seed a household the way a returning user has it: onboarded, so /days renders
 * rather than sending the browser to first run (#792).
 */
export async function seedOnboardedHousehold(page: Page): Promise<void> {
  await completeOnboarding(page);
}

/**
 * Create a category via API. Safe to call multiple times (idempotent).
 */
export async function createCategory(
  page: Page,
  name: string,
  parentId?: number,
): Promise<void> {
  const res = await page.request.post("/api/categories/quick", {
    data: parentId ? { name, parentId } : { name },
  });

  if (res.ok()) {
    return;
  }

  let message = `Failed to create category "${name}"`;
  try {
    const body = await res.json();
    if (typeof body?.message === "string") {
      message = body.message;
    }

    // Category creation is intentionally idempotent in tests.
    if (message.toLowerCase().includes("already exists")) {
      return;
    }
  } catch {
    const text = await res.text();
    if (text) {
      message = text;
    }
  }

  throw new Error(`createCategory failed (${res.status()}): ${message}`);
}

/** The category's id by name, from the app's own list */
export async function categoryIdByName(page: Page, name: string): Promise<number> {
  const categories = await (await page.request.get("/api/categories/list")).json();
  const found = categories.data.find((c: { name: string }) => c.name === name);
  if (!found) throw new Error(`No category named "${name}"`);
  return found.id as number;
}

/** Sets a category's bucket the way Categories does (#2477): one PUT, the bucket found by name in its picker */
export async function setCategoryBucket(page: Page, category: string, bucket: string): Promise<void> {
  const id = await categoryIdByName(page, category);
  const picker = await (await page.request.get(`/api/categories/${id}/picker?field=bucket`)).text();
  const match = new RegExp(`<option value="(\\d+)"[^>]*>${bucket}</option>`).exec(picker);
  if (!match) throw new Error(`No bucket named "${bucket}" in the active rule`);
  const res = await page.request.put(`/api/categories/${id}/bucket`, { data: { ruleCategoryId: Number(match[1]) } });
  if (!res.ok()) throw new Error(`Could not set the bucket of ${category}: HTTP ${res.status()}`);
}

/**
 * The seeded top-level Income category, which classifies its children as plan revenue.
 */
export async function incomeCategoryId(page: Page): Promise<number> {
  const res = await page.request.get("/api/categories/list");
  const { data } = await res.json();
  const income = data.find(
    (c: { name: string; parent_id: number | null }) =>
      c.name === "Income" && c.parent_id === null,
  );
  if (!income) throw new Error("Seeded Income category not found");
  return income.id;
}

/**
 * Create a forecast item via API.
 */
export async function createForecast(
  page: Page,
  opts: {
    category: string;
    amount: number;
    frequency: string;
    target_month?: string;
    end_month?: string;
    interval_months?: number;
    notes?: string;
    account_type?: string;
    forecast_type?: string;
  },
): Promise<CreatedForecast> {
  const res = await page.request.post("/api/forecast/items", {
    data: {
      category: opts.category,
      amount: opts.amount,
      frequency: opts.frequency,
      target_month: opts.target_month,
      end_month: opts.end_month,
      interval_months: opts.interval_months,
      notes: opts.notes || "",
      account_type: opts.account_type,
      forecast_type: opts.forecast_type,
    },
  });

  if (!res.ok()) {
    const bodyText = await res.text();
    throw new Error(
      `createForecast failed (${res.status()}): ${bodyText || "no response body"}`,
    );
  }

  const body = await res.json();
  if (!body?.data?.item?.id) {
    throw new Error("createForecast returned unexpected payload");
  }
  return { id: body.data.item.id };
}

/**
 * Create a single transaction via API.
 */
export async function createTransaction(
  page: Page,
  opts: {
    date: string;
    account?: string;
    description: string;
    amount: number;
    category?: string;
  },
): Promise<CreatedTransaction> {
  const res = await page.request.post("/api/transactions", {
    data: {
      date: opts.date,
      account: opts.account || "Test Account",
      description: opts.description,
      amount: opts.amount,
      // Omitted, the row arrives as the bank would send it: Uncategorized, set by the bank.
      category: opts.category,
    },
  });
  const body = await res.json();
  return { id: body.data.transaction.id };
}

/**
 * Create a match between a forecast and a transaction via API.
 */
export async function createMatch(
  page: Page,
  opts: {
    forecastItemId: number;
    transactionId: number;
    notes?: string;
    updateForecastMonth?: boolean;
    forecastMonth?: string;
  },
): Promise<void> {
  await page.request.post("/api/reconciliation/data/match", {
    data: {
      forecastItemId: opts.forecastItemId,
      transactionId: opts.transactionId,
      notes: opts.notes || "E2E test match",
      updateForecastMonth: opts.updateForecastMonth ?? false,
      forecastMonth: opts.forecastMonth,
    },
  });
}

/**
 * Delete a forecast item via API.
 */
export async function deleteForecast(page: Page, id: number): Promise<void> {
  await page.request.delete(`/api/forecast/items/${id}`);
}

/**
 * Delete a match via API.
 */
export async function deleteMatch(page: Page, id: number): Promise<void> {
  await page.request.delete(`/api/reconciliation/data/match/${id}`);
}

/**
 * Get the current month in YYYY-MM format.
 */
export function getCurrentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Get the previous month in YYYY-MM format.
 */
export function getPreviousMonth(month?: string): string {
  let year: number, m: number;
  if (month) {
    [year, m] = month.split("-").map(Number);
  } else {
    const now = new Date();
    year = now.getFullYear();
    m = now.getMonth() + 1;
  }
  m -= 1;
  if (m < 1) {
    m = 12;
    year -= 1;
  }
  return `${year}-${String(m).padStart(2, "0")}`;
}

/**
 * Get the next month in YYYY-MM format.
 */
export function getNextMonth(month?: string): string {
  let year: number, m: number;
  if (month) {
    [year, m] = month.split("-").map(Number);
  } else {
    const now = new Date();
    year = now.getFullYear();
    m = now.getMonth() + 1;
  }
  m += 1;
  if (m > 12) {
    m = 1;
    year += 1;
  }
  return `${year}-${String(m).padStart(2, "0")}`;
}
