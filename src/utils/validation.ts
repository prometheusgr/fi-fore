import { ValidationError } from "../errors/AppError";

/** Extract a single string from a route param (Express 5 types params as string | string[]) */
export function paramString(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** True when value is a `YYYY-MM` month string. */
export function isValidMonth(value: unknown): value is string {
  return typeof value === "string" && MONTH_PATTERN.test(value);
}

const UNSIGNED_RATE = /^\s*(\d+\.?\d*|\.\d+)\s*$/;
const SIGNED_RATE = /^\s*-?(\d+\.?\d*|\.\d+)\s*$/;

/** A rate typed as a number or a decimal string, blank as null; anything else NaN, never coerced (#2580, #2611) */
export function rateFrom(value: unknown, { signed = false } = {}): number | null {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return null;
  if (typeof value === "number") return value;
  if (typeof value === "string" && (signed ? SIGNED_RATE : UNSIGNED_RATE).test(value)) return Number(value);
  return Number.NaN;
}

// The years the Year page opens; outside them it falls back to this year.
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;

export function isValidYear(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}$/.test(value)) return false;
  const year = Number(value);
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

// Bucket colors land in inline style attributes, so only plain hex colors are allowed.
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value);
}

/** Safely parse an ID parameter from request params */
export function parseIdParam(value: string | string[], paramName = "id"): number {
  const parsed = parseInt(paramString(value), 10);
  if (isNaN(parsed) || parsed < 1) {
    throw new ValidationError(`Invalid ${paramName}`);
  }
  return parsed;
}

/** Safely parse a numeric query parameter */
export function parseNumericQuery(
  value: string | string[] | undefined,
  defaultValue: number,
  min?: number,
  max?: number
): number {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }

  const parsed = parseInt(paramString(value), 10);
  if (isNaN(parsed)) {
    return defaultValue;
  }

  if (min !== undefined && parsed < min) {
    return min;
  }
  if (max !== undefined && parsed > max) {
    return max;
  }

  return parsed;
}

// null when absent, NaN when present but invalid (a 400), so callers can tell the two apart.
export function parseOptionalPositiveInt(
  value: unknown
): number | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return NaN;
  }
  return parsed;
}

/** Safely parse a float parameter */
export function parseFloatParam(value: string | string[], paramName = "amount"): number {
  const parsed = parseFloat(paramString(value));
  if (isNaN(parsed)) {
    throw new ValidationError(`Invalid ${paramName}`);
  }
  return parsed;
}

// Express 5 parses a repeated key as an array and a bracketed one as an object; take only plain strings.
export function queryStrings(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((v): v is string => typeof v === "string" && v !== "");
}

export function queryString(value: unknown): string | undefined {
  return queryStrings(value)[0];
}

export function queryInt(value: unknown, fallback: number, min?: number, max?: number): number {
  return parseNumericQuery(queryString(value), fallback, min, max);
}

export function queryOptionalInt(value: unknown): number | undefined {
  const parsed = Number.parseInt(queryString(value) ?? "", 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export function queryEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const text = queryString(value);
  return allowed.find((option) => option === text) ?? fallback;
}
