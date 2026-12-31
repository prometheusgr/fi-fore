const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");
const { AskAboutService, ASK_ABOUT_RECIPIENT_KEY } = require("../dist/services/AskAboutService");
const { MAIL_DRAFT_MAX_LENGTH, isSimpleMailDraftUrl } = require("../dist/utils/mailDraft");
const { NotFoundError, ValidationError } = require("../dist/errors/AppError");

const MONTH = "2026-12";
const TODAY = "2026-12-22";

// #2689: Ask about it on a mystery charge: a prefilled draft, a note on the charge, the address remembered.
describe("AskAboutService (#2689)", function () {
  let dbManager;
  let services;
  let ask;

  async function insertCharge(id, { amount = -75, description = "Venmo", date = `${MONTH}-18` } = {}) {
    await dbManager.runAsync(
      `INSERT INTO transactions (id, date, account_id, description, amount, category, reviewed)
       VALUES (?, ?, (SELECT id FROM accounts WHERE name = 'Chase Checking ••4321'), ?, ?, 'Uncategorized', 0)`,
      [id, date, description, amount],
    );
  }

  async function unmatched() {
    return (await services.reconciliationService.getMonthlyReconciliation(MONTH)).unmatched_transactions;
  }

  async function expectRejects(promise, ErrorType) {
    try {
      await promise;
    } catch (error) {
      expect(error).to.be.instanceOf(ErrorType);
      return error;
    }
    throw new Error("expected a rejection");
  }

  beforeEach(async function () {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("ask-about-service"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    await dbManager.runAsync("DELETE FROM transactions WHERE id > 0");
    await dbManager.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", [ASK_ABOUT_RECIPIENT_KEY]);
    await dbManager.runAsync("DELETE FROM accounts WHERE name = 'Chase Checking ••4321'");
    await dbManager.runAsync("INSERT INTO accounts (name, account_type) VALUES ('Chase Checking ••4321', 'cash')");
    ask = new AskAboutService({
      transactionRepository: services.transactionRepo,
      userPreferenceService: services.userPreferenceService,
      householdClock: { today: async () => TODAY },
    });
    await insertCharge(501);
  });

  afterEach(async function () {
    await dbManager.close();
  });

  describe("draftFor", function () {
    it("prefills the charge's amount, description and date, with no address the first time", async function () {
      const draft = await ask.draftFor(501);
      expect(draft).to.deep.equal({
        transactionId: 501,
        recipient: "",
        subject: "Question about a $75.00 Venmo charge",
        body: "Hey, there's a $75.00 Venmo charge on Dec 18. Do you remember what it was for?",
      });
    });

    it("keeps the account's name and number out of the draft", async function () {
      const draft = await ask.draftFor(501);
      expect(JSON.stringify(draft)).not.to.contain("Chase");
      expect(JSON.stringify(draft)).not.to.contain("4321");
    });

    it("calls money coming in a deposit", async function () {
      await insertCharge(502, { amount: 40, description: "Zelle from Sam" });
      const draft = await ask.draftFor(502);
      expect(draft.subject).to.equal("Question about a $40.00 Zelle from Sam deposit");
      expect(draft.body).to.equal("Hey, there's a $40.00 Zelle from Sam deposit on Dec 18. Do you remember what it was for?");
    });

    it("puts a bank description that runs over several lines on one line", async function () {
      await insertCharge(504, { description: "AMAZON\r\n  MKTPLACE\tPMTS" });
      const draft = await ask.draftFor(504);
      expect(draft.subject).to.equal("Question about a $75.00 AMAZON MKTPLACE PMTS charge");
      await ask.send(504, { recipient: "partner@example.com", subject: draft.subject, body: draft.body });
    });

    it("words a charge with no description by its amount alone", async function () {
      await dbManager.runAsync(`INSERT INTO transactions (id, date, description, amount, category, reviewed) VALUES (505, '${MONTH}-18', NULL, -12, 'Uncategorized', 0)`);
      const draft = await ask.draftFor(505);
      expect(draft.subject).to.equal("Question about a $12.00 charge");
      expect(draft.body).to.equal("Hey, there's a $12.00 charge on Dec 18. Do you remember what it was for?");
    });

    it("refuses a charge that doesn't exist", async function () {
      await expectRejects(ask.draftFor(9999), NotFoundError);
    });
  });

  describe("send", function () {
    const message = { recipient: "partner@example.com", subject: "Question about a $75.00 Venmo charge", body: "What was this?" };

    it("returns a simple mail draft to the address, with the subject and edited body", async function () {
      const sent = await ask.send(501, message);
      expect(sent.mailto).to.equal("mailto:partner@example.com?subject=Question%20about%20a%20%2475.00%20Venmo%20charge&body=What%20was%20this%3F");
      expect(isSimpleMailDraftUrl(sent.mailto)).to.equal(true);
    });

    it("notes on the charge who was asked and when, and the charge stays in Needs Review", async function () {
      const sent = await ask.send(501, message);
      expect(sent.note).to.equal("Asked partner@example.com on 2026-12-22");
      const row = (await unmatched()).find((t) => t.transaction_id === 501);
      expect(row, "still needs review").to.exist;
      expect(row.notes).to.equal("Asked partner@example.com on 2026-12-22");
      expect(row.reviewed).to.equal(false);
      expect(row.is_matched).to.equal(false);
    });

    it("remembers the address for the next charge", async function () {
      await ask.send(501, { ...message, recipient: " partner@example.com " });
      await insertCharge(503, { description: "Square" });
      expect((await ask.draftFor(503)).recipient).to.equal("partner@example.com");
      expect(await services.userPreferenceService.getPreference(ASK_ABOUT_RECIPIENT_KEY)).to.equal("partner@example.com");
    });

    it("refuses anything but one plain address, and writes nothing", async function () {
      for (const recipient of ["", "partner", "a@x.example,b@y.example", "a@x.example?cc=c@z.example"]) {
        await expectRejects(ask.send(501, { ...message, recipient }), ValidationError);
      }
      expect((await unmatched()).find((t) => t.transaction_id === 501).notes ?? null).to.equal(null);
      expect(await services.userPreferenceService.getPreference(ASK_ABOUT_RECIPIENT_KEY)).to.equal(null);
    });

    it("refuses a message too long for one mail link, and writes nothing", async function () {
      const error = await expectRejects(ask.send(501, { ...message, body: "x".repeat(MAIL_DRAFT_MAX_LENGTH) }), ValidationError);
      expect(error.message).to.match(/too long/);
      expect((await unmatched()).find((t) => t.transaction_id === 501).notes ?? null).to.equal(null);
    });

    it("refuses an empty subject or a subject on two lines", async function () {
      await expectRejects(ask.send(501, { ...message, subject: "  " }), ValidationError);
      await expectRejects(ask.send(501, { ...message, subject: "Hi\nBcc: evil@x.example" }), ValidationError);
      await expectRejects(ask.send(501, { ...message, subject: "Hi\u2028Bcc: evil@x.example" }), ValidationError);
    });

    it("refuses a charge that doesn't exist", async function () {
      await expectRejects(ask.send(9999, message), NotFoundError);
    });
  });
});
