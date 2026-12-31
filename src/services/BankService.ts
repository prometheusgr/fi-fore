import { Bank } from "../models/Bank";
import { Account } from "../models/Account";
import { BankRepository } from "../repositories/BankRepository";

export class BankService {
  constructor(private repo: BankRepository) {}

  async getAllBanks(): Promise<Bank[]> {
    return this.repo.getAll();
  }

  async getBankById(id: number): Promise<Bank | null> {
    return this.repo.getById(id);
  }

  async createBank(name: string, url: string | null): Promise<number> {
    if (!name?.trim()) throw new Error("Bank name is required");
    return this.repo.create({ name: name.trim(), url: url?.trim() || null });
  }

  async updateBank(id: number, fields: Partial<Pick<Bank, "name" | "url">>): Promise<void> {
    if (fields.name !== undefined && !fields.name.trim()) {
      throw new Error("Bank name cannot be empty");
    }
    await this.repo.update(id, fields);
  }

  async deleteBank(id: number): Promise<void> {
    await this.repo.delete(id);
  }

  async getAccountsForBank(bankId: number): Promise<Account[]> {
    return this.repo.getAccountsForBank(bankId);
  }
}
