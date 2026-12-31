import { PairCandidate, TransferLeg, TransferRepository } from "../repositories/TransferRepository";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";

/** ACH settles in up to 3 business days; Friday to Wednesday is 5 calendar days. */
export const TRANSFER_PAIR_WINDOW_DAYS = 5;

export interface PairSuggestion extends PairCandidate {
  /** Neither leg has another candidate, so pairing it cannot be a wrong guess between several. */
  unambiguous: boolean;
}

// Two unlinked rows are not one account: pair() then says neither belongs to a known account.
function sameAccount(a: TransferLeg, b: TransferLeg): boolean {
  return a.account_id !== null && a.account_id === b.account_id;
}

export class TransferService {
  constructor(private transferRepo: TransferRepository) {}

  /** Links two opposite-signed transactions in different accounts as one transfer. */
  async pair(firstId: number, secondId: number, autoPaired = false): Promise<number> {
    if (firstId === secondId) {
      throw new ValidationError("A transfer needs two different transactions");
    }
    const first = await this.transferRepo.getLeg(firstId);
    const second = await this.transferRepo.getLeg(secondId);
    if (!first || !second) {
      throw new NotFoundError("Transaction");
    }
    if (first.transfer_id !== null || second.transfer_id !== null) {
      throw new ConflictError("Transaction is already part of a transfer");
    }
    if (sameAccount(first, second)) {
      throw new ValidationError("A transfer needs two different accounts");
    }
    if (!(first.amount < 0 !== second.amount < 0) || first.amount === 0 || second.amount === 0) {
      throw new ValidationError("A transfer needs one outflow and one inflow");
    }

    const [out, into] = first.amount < 0 ? [first, second] : [second, first];
    const fromAccountId = out.account_id;
    const toAccountId = into.account_id;
    if (fromAccountId === null || toAccountId === null) {
      throw new ValidationError("Both transactions must belong to a known account");
    }
    return this.transferRepo.createTransfer(
      fromAccountId,
      toAccountId,
      [first.id, second.id],
      autoPaired,
    );
  }

  // With a month, only pairs with a leg dated in it; ambiguity still counts candidates just past its edges.
  async getSuggestions(month?: string): Promise<PairSuggestion[]> {
    const candidates = await this.transferRepo.findPairCandidates(TRANSFER_PAIR_WINDOW_DAYS, month);
    const perLeg = new Map<number, number>();
    for (const c of candidates) {
      for (const id of [c.out.transaction_id, c.into.transaction_id]) {
        perLeg.set(id, (perLeg.get(id) ?? 0) + 1);
      }
    }
    return candidates
      .filter((c) => !month || c.out.date.startsWith(month) || c.into.date.startsWith(month))
      .map((c) => ({
        ...c,
        unambiguous: perLeg.get(c.out.transaction_id) === 1 && perLeg.get(c.into.transaction_id) === 1,
      }));
  }

  /** Pairs unambiguous matches that involve a transaction stored after `afterId`; older history stays for the user. */
  async autoPairAfter(afterId: number): Promise<number> {
    const suggestions = await this.getSuggestions();
    const fresh = suggestions.filter(
      (s) =>
        s.unambiguous &&
        (s.out.transaction_id > afterId || s.into.transaction_id > afterId),
    );
    return this.pairEach(fresh, true);
  }

  /** The Pair all action: every unambiguous suggestion, history included. */
  async pairAllUnambiguous(): Promise<number> {
    const suggestions = await this.getSuggestions();
    return this.pairEach(suggestions.filter((s) => s.unambiguous), false);
  }

  private async pairEach(suggestions: PairSuggestion[], autoPaired: boolean): Promise<number> {
    let paired = 0;
    for (const s of suggestions) {
      try {
        await this.pair(s.out.transaction_id, s.into.transaction_id, autoPaired);
        paired += 1;
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
      }
    }
    return paired;
  }

  /** "Not a transfer": this exact pair is never suggested or auto-paired again. */
  async dismiss(firstId: number, secondId: number): Promise<void> {
    if (firstId === secondId) {
      throw new ValidationError("A pair needs two different transactions");
    }
    const first = await this.transferRepo.getLeg(firstId);
    const second = await this.transferRepo.getLeg(secondId);
    if (!first || !second) {
      throw new NotFoundError("Transaction");
    }
    await this.transferRepo.recordDismissal(firstId, secondId);
  }

  /** Marks one transaction as a transfer to or from another account, with no second leg imported. */
  async markAsTransfer(transactionId: number, otherAccountId: number): Promise<number> {
    const leg = await this.transferRepo.getLeg(transactionId);
    if (!leg) {
      throw new NotFoundError("Transaction");
    }
    if (leg.transfer_id !== null) {
      throw new ConflictError("Transaction is already part of a transfer");
    }
    const ownAccountId = leg.account_id;
    const otherExists = await this.transferRepo.accountExists(otherAccountId);
    if (ownAccountId === null || !otherExists) {
      throw new ValidationError("Both transactions must belong to a known account");
    }
    if (ownAccountId === otherAccountId) {
      throw new ValidationError("A transfer needs two different accounts");
    }
    const [from, to] = leg.amount < 0 ? [ownAccountId, otherAccountId] : [otherAccountId, ownAccountId];
    return this.transferRepo.createTransfer(from, to, [leg.id]);
  }

  /** Unlinks the transfer either leg belongs to; both legs return to their prior state and the pair is not suggested again. */
  async unpair(transactionId: number): Promise<void> {
    const leg = await this.transferRepo.getLeg(transactionId);
    if (!leg) {
      throw new NotFoundError("Transaction");
    }
    if (leg.transfer_id === null) {
      throw new ConflictError("Transaction is not part of a transfer");
    }
    const legIds = await this.transferRepo.getLegIds(leg.transfer_id);
    if (legIds.length === 2) {
      await this.transferRepo.recordDismissal(legIds[0], legIds[1]);
    }
    await this.transferRepo.deleteTransfer(leg.transfer_id);
  }
}
