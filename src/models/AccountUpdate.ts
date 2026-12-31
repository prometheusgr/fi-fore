export type UpdateSource = "sync" | "csv" | "bank-site";
export type UpdateAction = "reconnect" | "sync" | "bank-site" | "import-csv";
// How an account's last CSV arrived: downloaded in the bank browser, or a file the user chose.
export type ImportRoute = "bank-browser" | "upload";

/** Where an account's data comes from and the one action that updates it */
export interface AccountUpdate {
  source: UpdateSource;
  // Live provider id (e.g. "simplefin") when synced.
  provider: string | null;
  bankName: string | null;
  action: UpdateAction;
}
