/** Utility functions for parsing and handling query parameters */

import type { ParsedQs } from "qs";

import { DEFAULT_ACCOUNT_TYPES, isAccountType } from "../models/Account";

// Query values may be one string, an array, or absent; absent means every default type.
export function parseAccountTypes(
  queryValue:
    | string
    | string[]
    | ParsedQs
    | ParsedQs[]
    | (string | ParsedQs)[]
    | undefined,
): string[] {
  if (Array.isArray(queryValue)) {
    return queryValue as string[];
  }
  if (queryValue && typeof queryValue === "string") {
    return [queryValue];
  }
  return [...DEFAULT_ACCOUNT_TYPES];
}

// Only known types survive; none left means the default types.
export function parseKnownAccountTypes(
  queryValue: Parameters<typeof parseAccountTypes>[0],
): string[] {
  const known = parseAccountTypes(queryValue).filter(
    (type) => typeof type === "string" && isAccountType(type),
  );
  return known.length > 0 ? known : [...DEFAULT_ACCOUNT_TYPES];
}
