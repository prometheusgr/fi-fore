const { expect } = require("chai");
const {
  renderLabelChips,
  renderLabelsEditor,
  renderTransactionLabels,
  getLabelStyles,
} = require("../../dist/views/components/Labels");

/** #1141: label chips, the shared chip editor and a Transactions row's labels. */
describe("Labels component (#1141)", () => {
  const none = { labels: [], inherited: false, planLabels: [], ownSet: false };

  describe("renderLabelChips()", () => {
    it("renders one escaped chip per label", () => {
      const html = renderLabelChips(["rental-oak-st", "<b>x</b>"]);
      expect(html.match(/class="label-chip"/g)).to.have.length(2);
      expect(html).to.include("&lt;b&gt;x&lt;/b&gt;");
      expect(html).to.not.include("<b>x</b>");
    });
  });

  describe("renderLabelsEditor()", () => {
    const editor = () => renderLabelsEditor({ inputId: "forecast-labels-input", labels: ["remodel-2027"] });

    it("lists each label as a chip with a named remove button", () => {
      const html = editor();
      expect(html).to.include('data-labels-editor');
      expect(html).to.include('data-action="remove-label"');
      expect(html).to.include('aria-label="Remove label remodel-2027"');
    });

    it("adds through a text field with autocomplete and a length cap", () => {
      const html = editor();
      expect(html).to.match(/<input[^>]*id="forecast-labels-input"[^>]*>/);
      expect(html).to.include('list="label-suggestions"');
      expect(html).to.include('maxlength="40"');
    });

    it("keeps the names in one hidden field the form sends", () => {
      expect(editor()).to.include('name="labels" value="[&quot;remodel-2027&quot;]"');
    });

    it("has no inline handlers", () => {
      expect(editor()).to.not.match(/\son[a-z]+=/i);
    });
  });

  describe("renderTransactionLabels()", () => {
    const transaction = { id: 7, description: "Home Depot" };

    it("says No labels in muted words when there are none", () => {
      const html = renderTransactionLabels(transaction, none);
      expect(html).to.include("No labels");
      expect(html).to.not.include('class="label-chip"');
    });

    it("shows the labels and a pencil named for the transaction", () => {
      const html = renderTransactionLabels(transaction, { ...none, labels: ["shared-apt"], ownSet: true });
      expect(html).to.include("shared-apt");
      expect(html).to.include('aria-label="Change labels of Home Depot"');
      expect(html).to.include('data-testid="transaction-labels-button"');
    });

    it("says when the labels come from the matched plan item", () => {
      const html = renderTransactionLabels(transaction, { labels: ["remodel"], inherited: true, planLabels: ["remodel"], ownSet: false });
      expect(html).to.include("from plan");
    });

    it("offers the plan's labels back only when its own set hides them", () => {
      const planButton = /<button[^>]*data-testid="transaction-labels-plan"[^>]*>/;
      const own = renderTransactionLabels(transaction, { labels: [], inherited: false, planLabels: ["remodel"], ownSet: true });
      expect(own).to.include("Use plan's labels");
      expect(own.match(planButton)[0]).to.not.include("hidden");
      const inherited = renderTransactionLabels(transaction, { labels: ["remodel"], inherited: true, planLabels: ["remodel"], ownSet: false });
      expect(inherited.match(planButton)[0]).to.include("hidden");
    });

    it("holds a closed picker with Save, Cancel and an error slot", () => {
      const html = renderTransactionLabels(transaction, none);
      expect(html).to.match(/data-testid="transaction-labels-picker"[^>]*hidden/);
      expect(html).to.include('data-action="row-save-labels"');
      expect(html).to.include('data-action="row-cancel-labels"');
      expect(html).to.include('data-testid="transaction-labels-error"');
      expect(html).to.not.match(/\son[a-z]+=/i);
    });
  });

  it("styles use tokens only", () => {
    expect(getLabelStyles()).to.not.match(/#[0-9a-fA-F]{3,8}\b/);
  });
});
