import type { TransactionRepository } from "../repositories/TransactionRepository";
import type { UserPreferenceService } from "./UserPreferenceService";
import type { Transaction } from "../models/Transaction";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { formatShortDate } from "../utils/dateUtils";
import { formatMoney } from "../utils/formatMoney";
import { MAIL_DRAFT_MAX_LENGTH, buildMailDraftUrl, isOneLineSubject, isSingleMailAddress } from "../utils/mailDraft";

/** The household's last-asked address, prefilled on the next ask (#2689) */
export const ASK_ABOUT_RECIPIENT_KEY = "ask_about_recipient";

export interface AskAboutDeps {
  transactionRepository: Pick<TransactionRepository, "getById" | "setNote">;
  userPreferenceService: Pick<UserPreferenceService, "getPreference" | "setPreference">;
  householdClock: { today(): Promise<string> };
}

export interface AskAboutDraft {
  transactionId: number;
  recipient: string;
  subject: string;
  body: string;
}

export interface AskAboutMessage {
  recipient: unknown;
  subject: unknown;
  body: unknown;
}

export interface AskAboutSent {
  mailto: string;
  note: string;
}

// The draft names the charge only: amount, description and date, never the account, whose name can carry its number.
function chargeWords(t: Transaction): string {
  const description = (t.description ?? "").replace(/\s+/g, " ").trim();
  return [formatMoney(Math.abs(t.amount)), description, t.amount < 0 ? "charge" : "deposit"].filter(Boolean).join(" ");
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function checkedMessage(message: AskAboutMessage): { recipient: string; subject: string; body: string } {
  const recipient = text(message.recipient).trim();
  const subject = text(message.subject).trim();
  if (!isSingleMailAddress(recipient)) throw new ValidationError("Enter one email address, like partner@example.com.");
  if (!subject || !isOneLineSubject(subject)) throw new ValidationError("Write the subject on one line.");
  return { recipient, subject, body: text(message.body) };
}

/** Ask about it on Check-in: a mail draft the user sends from their own mail app, and a note on the charge (#2689) */
export class AskAboutService {
  constructor(private readonly deps: AskAboutDeps) {}

  private async charge(transactionId: number): Promise<Transaction> {
    const transaction = await this.deps.transactionRepository.getById(transactionId);
    if (!transaction) throw new NotFoundError("Transaction", transactionId);
    return transaction;
  }

  async draftFor(transactionId: number): Promise<AskAboutDraft> {
    const t = await this.charge(transactionId);
    const recipient = (await this.deps.userPreferenceService.getPreference(ASK_ABOUT_RECIPIENT_KEY)) ?? "";
    return {
      transactionId,
      recipient,
      subject: `Question about a ${chargeWords(t)}`,
      body: `Hey, there's a ${chargeWords(t)} on ${formatShortDate(t.date)}. Do you remember what it was for?`,
    };
  }

  async send(transactionId: number, message: AskAboutMessage): Promise<AskAboutSent> {
    await this.charge(transactionId);
    const { recipient, subject, body } = checkedMessage(message);
    const mailto = buildMailDraftUrl({ to: recipient, subject, body });
    if (mailto.length > MAIL_DRAFT_MAX_LENGTH) {
      throw new ValidationError("That message is too long for a mail link. Shorten it and send again.");
    }
    const note = `Asked ${recipient} on ${await this.deps.householdClock.today()}`;
    await this.deps.transactionRepository.setNote(transactionId, note);
    await this.deps.userPreferenceService.setPreference(ASK_ABOUT_RECIPIENT_KEY, recipient);
    return { mailto, note };
  }
}
