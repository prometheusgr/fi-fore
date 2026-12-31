import { NotFoundError, ValidationError } from "../errors/AppError";
import { OWNED_ADDRESS_MAX, OWNED_GROWTH_RATE_MAX, OWNED_GROWTH_RATE_MIN, OWNED_NAME_MAX, OWNED_VEHICLE_TEXT_MAX, OWNED_VEHICLE_YEARS_AHEAD, OWNED_VEHICLE_YEAR_MIN, isOwnedKind, type OwnedAsset, type OwnedAssetFields } from "../models/OwnedAsset";
import { AccountType, isClosed } from "../models/Account";
import { DEFAULT_LOAN_TERM_YEARS, LOAN_TERM_YEARS_CHOICES } from "../models/Loan";
import type { AccountService } from "./AccountService";
import type { OwnedAssetRepository } from "../repositories/OwnedAssetRepository";
import type { LoanService } from "./LoanService";
import type { HouseholdClockService } from "./HouseholdClockService";
import { isValidMonth, rateFrom } from "../utils/validation";
import { roundMoney } from "../utils/moneyUtils";

const NEW_LOAN = "new";

interface NewLoan {
  name: string;
  annual_rate: number | null;
  originated_month: string | null;
  term_years: number | null;
}

function checkedRate(rate: number | null): number | null {
  if (rate !== null && !(Number.isFinite(rate) && rate >= OWNED_GROWTH_RATE_MIN && rate <= OWNED_GROWTH_RATE_MAX)) {
    throw new ValidationError(`The rate takes a number from ${OWNED_GROWTH_RATE_MIN} to ${OWNED_GROWTH_RATE_MAX}% a year.`);
  }
  return rate;
}

// A blank term is the common mortgage; anything not on the dropdown is a typo.
function termFrom(raw: unknown): number {
  if (raw === undefined || raw === null || String(raw).trim() === "") return DEFAULT_LOAN_TERM_YEARS;
  const years = Number(raw);
  if (!(LOAN_TERM_YEARS_CHOICES as readonly number[]).includes(years)) throw new ValidationError(`Pick a term of ${LOAN_TERM_YEARS_CHOICES.join(", ")} years`);
  return years;
}

// Only a home has a purchase month for now; blank is not entered.
function purchaseMonthFrom(body: Record<string, unknown>): string | null {
  const raw = body.purchase_month;
  if (body.kind !== "home" || raw === undefined || raw === null || String(raw).trim() === "") return null;
  if (!isValidMonth(raw)) throw new ValidationError("Enter the month you bought it");
  return raw;
}

// Only a home keeps an address; blank is not entered.
function addressFrom(body: Record<string, unknown>): string | null {
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (body.kind !== "home" || address === "") return null;
  if (address.length > OWNED_ADDRESS_MAX) throw new ValidationError(`Keep the address to ${OWNED_ADDRESS_MAX} characters`);
  return address;
}

type VehicleFields = Pick<OwnedAssetFields, "vehicle_year" | "vehicle_make" | "vehicle_model">;

// A number is read as its text, so a make or model sent as 3 is kept (#2741).
function vehicleText(body: Record<string, unknown>, key: string, label: string): string | null {
  const raw = body[key];
  const text = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
  if (text.length > OWNED_VEHICLE_TEXT_MAX) throw new ValidationError(`Keep the ${label} to ${OWNED_VEHICLE_TEXT_MAX} characters`);
  return text === "" ? null : text;
}

// The newest year counts from the household's year, not the server's (#2741).
function vehicleYear(body: Record<string, unknown>, householdYear: number): string | null {
  const year = typeof body.vehicle_year === "string" || typeof body.vehicle_year === "number" ? String(body.vehicle_year).trim() : "";
  if (year === "") return null;
  const newest = householdYear + OWNED_VEHICLE_YEARS_AHEAD;
  if (!/^\d{4}$/.test(year) || Number(year) < OWNED_VEHICLE_YEAR_MIN || Number(year) > newest) throw new ValidationError(`Enter the year as four digits, ${OWNED_VEHICLE_YEAR_MIN} to ${newest}`);
  return year;
}

// Only a car keeps a year, make and model; blank is not entered.
function vehicleFrom(body: Record<string, unknown>, householdYear: number): VehicleFields {
  if (body.kind !== "car") return { vehicle_year: null, vehicle_make: null, vehicle_model: null };
  return { vehicle_year: vehicleYear(body, householdYear),vehicle_make: vehicleText(body, "vehicle_make", "make"), vehicle_model: vehicleText(body, "vehicle_model", "model") };
}

/** What the household owns (#2501): values it enters by hand, nothing fetched */
export class OwnedAssetService {
  constructor(
    private readonly repository: OwnedAssetRepository,
    private readonly loanService: Pick<LoanService, "withTerms" | "saveFor" | "validateTerms">,
    private readonly accountService: Pick<AccountService, "getAllAccountsWithStats" | "createAccount">,
    private readonly householdClock: Pick<HouseholdClockService, "today">,
  ) {}

  list(): Promise<OwnedAsset[]> {
    return this.repository.getAll();
  }

  // Undo puts a removed thing back with the rate it had.
  async create(body: Record<string, unknown>): Promise<number> {
    const fields = await this.fieldsFrom(body, null);
    const rate = checkedRate(rateFrom(body.growth_rate, { signed: true }));
    return this.withNewLoan(body, fields, (withLoan) => this.repository.create(withLoan, rate));
  }

  async update(id: number, body: Record<string, unknown>): Promise<void> {
    const saved = await this.existing(id);
    const fields = await this.fieldsFrom(body, saved.loan_account_id);
    await this.withNewLoan(body, fields, (withLoan) => this.repository.update(id, withLoan));
  }

  // "+ New loan" makes the loan account and links it in one step: a refusal leaves neither behind (#2690).
  private async withNewLoan<T>(body: Record<string, unknown>, fields: OwnedAssetFields, save: (fields: OwnedAssetFields) => Promise<T>): Promise<T> {
    if (!this.isNewLoan(body)) return save(fields);
    const loan = this.newLoanFrom(body);
    const terms = { annual_rate: loan.annual_rate, payment_forecast_id: null, maturity_month: null as string | null, originated_month: loan.originated_month, term_years: loan.term_years, escrow_monthly: null as number | null };
    await this.loanService.validateTerms(terms);
    return this.repository.inTransaction(async () => {
      const made = await this.accountService.createAccount(loan.name, AccountType.CREDIT);
      if (!made.success || made.accountId === undefined) throw new ValidationError(made.message || "Couldn't create the loan");
      await this.loanService.saveFor(made.accountId, terms);
      return save({ ...fields, loan_account_id: made.accountId });
    });
  }

  private isNewLoan(body: Record<string, unknown>): boolean {
    return body.loan_account_id === NEW_LOAN;
  }

  private newLoanFrom(body: Record<string, unknown>): NewLoan {
    const name = typeof body.new_loan_name === "string" ? body.new_loan_name.trim() : "";
    if (!name) throw new ValidationError("Give the new loan a name");
    if (name.length > OWNED_NAME_MAX) throw new ValidationError(`Keep the loan's name to ${OWNED_NAME_MAX} characters`);
    const annual_rate = rateFrom(body.new_loan_rate);
    const originated_month = isValidMonth(body.purchase_month) && body.kind === "home" ? body.purchase_month : null;
    return { name, annual_rate, originated_month, term_years: originated_month ? termFrom(body.loan_term_years) : null };
  }

  /** A thing's own rate, % a year, negative a loss; null hands it back to its kind's default (#2611) */
  async setGrowthRate(id: number, rate: number | null): Promise<void> {
    await this.existing(id);
    await this.repository.setGrowthRate(id, checkedRate(rate));
  }

  async remove(id: number): Promise<void> {
    await this.existing(id);
    await this.repository.delete(id);
  }

  private async existing(id: number): Promise<OwnedAsset> {
    const asset = await this.repository.getById(id);
    if (!asset) throw new NotFoundError("Owned thing", id);
    return asset;
  }

  private async fieldsFrom(body: Record<string, unknown>, savedLoan: number | null): Promise<OwnedAssetFields> {
    if (!isOwnedKind(body.kind)) throw new ValidationError("Pick a home, a car or something else");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw new ValidationError("Give it a name");
    if (name.length > OWNED_NAME_MAX) throw new ValidationError(`Keep its name to ${OWNED_NAME_MAX} characters`);
    const value = Number(body.value);
    if (String(body.value ?? "").trim() === "" || !Number.isFinite(value) || value < 0) throw new ValidationError("Enter its value as a number, 0 or more");
    if (!isValidMonth(body.value_month)) throw new ValidationError("Enter the month the value is from");
    const householdYear = Number((await this.householdClock.today()).slice(0, 4));
    return { kind: body.kind, name, value: roundMoney(value), value_month: body.value_month, loan_account_id: await this.loanFrom(body.loan_account_id, savedLoan), purchase_month: purchaseMonthFrom(body), address: addressFrom(body), ...vehicleFrom(body, householdYear) };
  }

  // An open loan, or the closed one the thing already names, so saving its value keeps the link.
  private async loanFrom(raw: unknown, savedLoan: number | null): Promise<number | null> {
    if (raw === NEW_LOAN) return null;
    if (raw === undefined || raw === null || String(raw).trim() === "") return null;
    const id = Number(raw);
    const accounts = await this.loanService.withTerms(await this.accountService.getAllAccountsWithStats());
    const loan = accounts.find((account) => account.id === id && account.loan);
    if (!loan || (isClosed(loan) && id !== savedLoan)) throw new ValidationError("Paid for by must be a loan account or No loan");
    return id;
  }
}
