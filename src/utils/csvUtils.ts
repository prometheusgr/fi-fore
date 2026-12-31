// Shared CSV utilities in TypeScript
export function escapeCsvField(field: string): string {
  const str = String(field || "");
  if (str.includes('"') || str.includes(",") || str.includes("\n")) {
    return '"' + str.replaceAll('"', '""') + '"';
  }
  return str;
}

export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i++; // consume escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

export function buildLineFromHeader(
  headerLine: string,
  updates: {
    date?: string;
    account?: string;
    description?: string;
    amount?: string;
    category?: string;
  }
): string {
  const headerCols = parseCsvLine(headerLine.toLowerCase());
  const dateIdx = headerCols.findIndex((h) => h.includes("date"));
  const accountIdx = headerCols.findIndex((h) => h.includes("account"));
  const descIdx = Math.max(
    headerCols.findIndex((h) => h.includes("description")),
    headerCols.findIndex((h) => h.includes("memo")),
    headerCols.findIndex((h) => h.includes("details"))
  );
  const amountIdx = headerCols.findIndex((h) => h.includes("amount"));
  const categoryIdx = headerCols.findIndex((h) => h.includes("category"));

  const cols = new Array(headerCols.length).fill("");
  if (dateIdx >= 0) cols[dateIdx] = updates.date || "";
  if (accountIdx >= 0) cols[accountIdx] = updates.account || "";
  if (descIdx >= 0) cols[descIdx] = updates.description || "";
  if (amountIdx >= 0) cols[amountIdx] = updates.amount || "";
  if (categoryIdx >= 0) cols[categoryIdx] = updates.category || "";

  return cols.map(escapeCsvField).join(",");
}

export function buildDefaultLine(updates: {
  date?: string;
  description?: string;
  amount?: string;
  account?: string;
  category?: string;
}): string {
  return [
    updates.date || "",
    updates.description || "",
    updates.amount || "",
    updates.account || "",
    updates.category || "",
  ]
    .map(escapeCsvField)
    .join(",");
}
