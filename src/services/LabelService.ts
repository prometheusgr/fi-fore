import { ForecastLabelRow, LabelNameRow, LabelRepository, TransactionLabelRow } from "../repositories/LabelRepository";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import {
  BULK_LABEL_MAX_IDS,
  BulkLabelKind,
  BulkLabelResult,
  LABEL_NAME_MAX_LENGTH,
  LabelWithUse,
  NO_TRANSACTION_LABELS,
  PreviousOwnLabels,
  TransactionLabels,
  cleanLabelName,
  labelKey,
} from "../models/Label";

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw new ValidationError("A label must be text");
  const name = cleanLabelName(value);
  if (name === "") throw new ValidationError("A label can't be empty");
  if (name.length > LABEL_NAME_MAX_LENGTH) {
    throw new ValidationError(`A label can be at most ${LABEL_NAME_MAX_LENGTH} characters`);
  }
  return name;
}

/** Clean, checked names with one per key, first spelling kept; throws on any bad one. */
export function parseLabelNames(values: unknown): string[] {
  if (!Array.isArray(values)) throw new ValidationError("Labels must be a list");
  const byKey = new Map<string, string>();
  for (const value of values) {
    const name = cleanName(value);
    if (!byKey.has(labelKey(name))) byKey.set(labelKey(name), name);
  }
  return [...byKey.values()];
}

function namesById(rows: TransactionLabelRow[]): Map<number, string[]> {
  const byId = new Map<number, string[]>();
  for (const row of rows) byId.set(row.transaction_id, [...(byId.get(row.transaction_id) ?? []), row.name]);
  return byId;
}

function groupNames(rows: LabelNameRow[]): Map<number, string[]> {
  const byId = new Map<number, string[]>();
  for (const row of rows) {
    const names = byId.get(row.id) ?? [];
    names.push(row.name);
    byId.set(row.id, names);
  }
  return byId;
}

// Reads stay well under SQLite's bound-parameter limit however many ids a bulk call carries (#1302).
const READ_CHUNK = 500;

async function readInChunks<T>(ids: number[], read: (chunk: number[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += READ_CHUNK) rows.push(...(await read(ids.slice(start, start + READ_CHUNK))));
  return rows;
}

function parseBulkKind(kind: unknown): BulkLabelKind {
  if (kind !== "transaction" && kind !== "forecast") throw new ValidationError("kind must be transaction or forecast");
  return kind;
}

function parseBulkIds(values: unknown): number[] {
  if (!Array.isArray(values) || values.length === 0) throw new ValidationError("Choose at least one item");
  if (values.length > BULK_LABEL_MAX_IDS) throw new ValidationError(`Choose at most ${BULK_LABEL_MAX_IDS} items at a time`);
  if (!values.every((id) => Number.isInteger(id) && id > 0)) throw new ValidationError("Every id must be a positive whole number");
  return [...new Set<number>(values)];
}

const hasKey = (names: string[], key: string): boolean => names.some((name) => labelKey(name) === key);

export interface AllLabelNames {
  transactions: Map<number, string[]>;
  forecasts: Map<number, string[]>;
}

export class LabelService {
  constructor(private readonly repository: LabelRepository) {}

  /** Every transaction's and plan item's label names, in two reads, for the workbook export (#1302). */
  async allLabelNames(): Promise<AllLabelNames> {
    const [transactions, forecasts] = await Promise.all([
      this.repository.allTransactionLabelNames(),
      this.repository.allForecastLabelNames(),
    ]);
    return { transactions: groupNames(transactions), forecasts: groupNames(forecasts) };
  }

  async listLabels(): Promise<LabelWithUse[]> {
    return this.repository.listWithUse();
  }

  /** Sets the transaction's own labels, which win over its plan's; null goes back to the plan's. */
  async setTransactionLabels(transactionId: number, values: unknown[] | null): Promise<TransactionLabels> {
    const names = values === null ? null : parseLabelNames(values);
    if (!(await this.repository.transactionExists(transactionId))) throw new NotFoundError("Transaction", transactionId);
    if (names === null) {
      await this.repository.clearTransactionLabels(transactionId);
    } else {
      const labels = await this.repository.ensure(names);
      await this.repository.replaceTransactionLabels(transactionId, labels.map((label) => label.id));
    }
    return this.getTransactionLabels(transactionId);
  }

  async getTransactionLabels(transactionId: number): Promise<TransactionLabels> {
    return (await this.labelsForTransactions([transactionId])).get(transactionId) ?? NO_TRANSACTION_LABELS;
  }

  async labelsForTransactions(transactionIds: number[]): Promise<Map<number, TransactionLabels>> {
    const [own, sets, plan] = await Promise.all([
      this.repository.ownLabelRows(transactionIds),
      this.repository.ownSetIds(transactionIds),
      this.repository.planLabelRows(transactionIds),
    ]);
    const ownById = namesById(own);
    const planById = namesById(plan);
    const ownSets = new Set(sets);
    return new Map(
      transactionIds.map((id) => {
        const planLabels = planById.get(id) ?? [];
        const ownSet = ownSets.has(id);
        const labels = ownSet ? (ownById.get(id) ?? []) : planLabels;
        return [id, { labels, inherited: !ownSet && planLabels.length > 0, planLabels, ownSet }];
      }),
    );
  }

  async setForecastLabels(forecastId: number, values: unknown[]): Promise<string[]> {
    const names = parseLabelNames(values);
    if (!(await this.repository.forecastExists(forecastId))) throw new NotFoundError("Forecast item", forecastId);
    const labels = await this.repository.ensure(names);
    await this.repository.replaceForecastLabels(forecastId, labels.map((label) => label.id));
    return this.getForecastLabels(forecastId);
  }

  async getForecastLabels(forecastId: number): Promise<string[]> {
    return this.repository.forecastLabelNames(forecastId);
  }

  /** One row, so every transaction and forecast carrying it shows the new name. */
  async renameLabel(id: number, value: unknown): Promise<void> {
    const name = cleanName(value);
    if (!(await this.repository.findById(id))) throw new NotFoundError("Label", id);
    const holder = await this.repository.findByName(name);
    if (holder && holder.id !== id) throw new ConflictError(`A label named ${holder.name} already exists`);
    await this.repository.rename(id, name);
  }

  /** Removes the label from every item that carries it. */
  async deleteLabel(id: number): Promise<void> {
    if (!(await this.repository.findById(id))) throw new NotFoundError("Label", id);
    await this.repository.delete(id);
  }

  /** Adds one label to each row's own labels; a transaction that inherits its plan's labels keeps showing them. */
  async bulkAddLabel(kind: unknown, ids: unknown, value: unknown): Promise<BulkLabelResult> {
    return this.bulkChange(parseBulkKind(kind), parseBulkIds(ids), parseLabelNames([value])[0], "add");
  }

  /** Removes one label from each row's own labels; a label a transaction only inherits stays. */
  async bulkRemoveLabel(kind: unknown, ids: unknown, value: unknown): Promise<BulkLabelResult> {
    return this.bulkChange(parseBulkKind(kind), parseBulkIds(ids), parseLabelNames([value])[0], "remove");
  }

  /** Puts rows' own labels back to what a bulk call reported; null clears a transaction's own set. */
  async restoreLabels(kind: unknown, previous: unknown): Promise<void> {
    const rowKind = parseBulkKind(kind);
    if (!Array.isArray(previous)) throw new ValidationError("previous must be a list");
    const rows = previous.map(parsePrevious);
    const ids = parseBulkIds(rows.map((row) => row.id));
    await this.repository.inTransaction(async () => {
      await this.requireAll(rowKind, ids);
      for (const row of rows) await this.writeOwn(rowKind, row.id, row.labels);
    });
  }

  private async bulkChange(kind: BulkLabelKind, ids: number[], name: string, action: "add" | "remove"): Promise<BulkLabelResult> {
    const key = labelKey(name);
    return this.repository.inTransaction(async () => {
      await this.requireAll(kind, ids);
      const states = await this.currentStates(kind, ids);
      const previous: PreviousOwnLabels[] = [];
      const next = new Map<number, string[]>();
      for (const id of ids) {
        const state = states.get(id) ?? { own: null, inherited: [] };
        const own = state.own ?? [];
        if (action === "add") {
          if (hasKey(own, key) || (state.own === null && hasKey(state.inherited, key))) continue;
          next.set(id, [...(state.own === null ? state.inherited : own), name]);
        } else {
          if (!hasKey(own, key)) continue;
          next.set(id, own.filter((existing) => labelKey(existing) !== key));
        }
        previous.push({ id, labels: state.own });
      }
      for (const [id, labels] of next) await this.writeOwn(kind, id, labels);
      return { changed: previous.length, previous };
    });
  }

  private async requireAll(kind: BulkLabelKind, ids: number[]): Promise<void> {
    const found = new Set<number>();
    const read = kind === "transaction" ? (chunk: number[]) => this.repository.existingTransactionIds(chunk) : (chunk: number[]) => this.repository.existingForecastIds(chunk);
    for (let start = 0; start < ids.length; start += READ_CHUNK) {
      for (const id of await read(ids.slice(start, start + READ_CHUNK))) found.add(id);
    }
    const missing = ids.find((id) => !found.has(id));
    if (missing !== undefined) throw new NotFoundError(kind === "transaction" ? "Transaction" : "Forecast item", missing);
  }

  private async currentStates(kind: BulkLabelKind, ids: number[]): Promise<Map<number, OwnState>> {
    const states = new Map<number, OwnState>();
    if (kind === "forecast") {
      const rows: ForecastLabelRow[] = await readInChunks(ids, (chunk) => this.repository.forecastLabelRows(chunk));
      for (const id of ids) states.set(id, { own: [], inherited: [] });
      for (const row of rows) states.get(row.forecast_id)?.own?.push(row.name);
      return states;
    }
    const [own, sets, plan] = await Promise.all([
      readInChunks(ids, (chunk) => this.repository.ownLabelRows(chunk)),
      readInChunks(ids, (chunk) => this.repository.ownSetIds(chunk)).then((rows) => new Set(rows)),
      readInChunks(ids, (chunk) => this.repository.planLabelRows(chunk)),
    ]);
    const ownById = namesById(own);
    const planById = namesById(plan);
    for (const id of ids) states.set(id, { own: sets.has(id) ? (ownById.get(id) ?? []) : null, inherited: planById.get(id) ?? [] });
    return states;
  }

  private async writeOwn(kind: BulkLabelKind, id: number, labels: string[] | null): Promise<void> {
    if (labels === null) {
      if (kind === "forecast") throw new ValidationError("A plan item's labels can't be cleared to null");
      await this.repository.clearTransactionLabels(id);
      return;
    }
    const ensured = await this.repository.ensure(labels);
    const ids = ensured.map((label) => label.id);
    if (kind === "transaction") await this.repository.replaceTransactionLabels(id, ids);
    else await this.repository.replaceForecastLabels(id, ids);
  }
}

interface OwnState {
  /** The row's own labels; null for a transaction with no own set. */
  own: string[] | null;
  /** A transaction's matched plan labels, shown while it has no own set. */
  inherited: string[];
}

function parsePrevious(value: unknown): PreviousOwnLabels {
  const row = (value ?? {}) as { id?: unknown; labels?: unknown };
  const id = row.id as number;
  if (row.labels === null) return { id, labels: null };
  return { id, labels: parseLabelNames(row.labels) };
}
