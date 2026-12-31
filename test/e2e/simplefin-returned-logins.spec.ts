import Database from "better-sqlite3";
import { test, expect } from "./fixtures";
import { withHtmxSwap } from "./helpers/htmx";

// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled views, shared with the server
const { generateSimpleFinMapping } = require("../../dist/views/LiveConnectionsView");
// eslint-disable-next-line @typescript-eslint/no-require-imports -- compiled service, shared with the server
const { SIMPLEFIN_SECRET_NAME } = require("../../dist/services/SimpleFinSyncService");

// #1466: two logins at one bank, one failing; real SimpleFIN is off limits, so Manage accounts answers with the rendered mapping.
const MAPPING = generateSimpleFinMapping({
  notices: [{ code: "con.auth", msg: "Authentication required", conn_id: "E2E-1466-B" }],
  connections: [
    { id: "E2E-1466-A", name: "Capital One", accounts: [{ id: "E2E-1466-CHK", name: "360 Checking" }] },
    { id: "E2E-1466-B", name: "Capital One (2)", accounts: [] },
  ],
  rows: [
    {
      id: "E2E-1466-CHK",
      name: "360 Checking",
      institution: "Capital One",
      balance: 10,
      selectedAccountId: null,
      suggested: false,
      guessedType: "cash",
      newAccount: { name: "360 Checking", accountType: "cash" },
    },
  ],
  options: [],
});

test("Manage accounts names the failing login and lists what SimpleFIN returned (#1466)", async ({ page, workerDbPath }) => {
  const db = new Database(workerDbPath);
  try {
    db.prepare("INSERT INTO household_secrets (name, ciphertext) VALUES (?, ?)").run(SIMPLEFIN_SECRET_NAME, Buffer.from("e2e-unreadable"));
  } finally {
    db.close();
  }
  await page.route((url) => url.pathname === "/api/live-connections/simplefin/accounts", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: MAPPING }),
  );
  await page.goto("/api/live-connections");
  await withHtmxSwap(page, () => page.getByTestId("simplefin-manage").click());

  await expect(page.getByTestId("simplefin-notice")).toContainText("Capital One (2) needs a new sign-in at SimpleFIN.");
  await expect(page.getByTestId("simplefin-notice-fix")).toHaveAttribute("href", "https://bridge.simplefin.org/");
  await expect(page.getByRole("link", { name: "Import this bank by CSV instead" })).toBeVisible();
  await expect(page.getByTestId("simplefin-bank-missing")).toContainText("A bank that isn't listed has to be added at SimpleFIN first.");
  const returned = page.getByTestId("simplefin-returned");
  await expect(returned.getByText("No accounts returned")).toBeHidden();
  await returned.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(returned.getByTestId("simplefin-returned-connection")).toHaveCount(2);
  await expect(returned.getByTestId("simplefin-returned-connection").last()).toContainText("No accounts returned");
  await expect(returned.getByTestId("simplefin-returned-connection").first()).toContainText("360 Checking");
});
