/** Rule offer bar and its notices (docs/CATEGORY_RULES_SPEC.md › The offer) */

import { escapeHtml, formatMoney } from "../BaseView";
import { getAssumedBucketBadge } from "./Badges";
import { RuleChangedRow, RuleOffer } from "../../models/CategoryRule";
import type { BudgetCoverage } from "../../services/CategoryBudgetService";
import { formatBudgetAmount } from "../reconciliation/shared/CategoryBudgetLabel";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

// ", moving $1,204 from Wants to Needs": only when the server knew the sum.
function bucketMovePhrase(offer: RuleOffer): string {
  const { bucket, bucketMove } = offer;
  if (!bucketMove || bucket?.kind !== "bucket") return "";
  const from = bucketMove.from ? ` from ${bucketMove.from}` : "";
  return `, moving ${formatMoney(bucketMove.amount)}${from} to ${bucket.name}`;
}

function countLine(offer: RuleOffer): string {
  const change = `${plural(offer.count, "other transaction will change", "other transactions will change")}${bucketMovePhrase(offer)}.`;
  if (offer.handSetCount === 0) return change;
  return `${change} ${plural(offer.handSetCount, "you set by hand stays as it is", "you set by hand stay as they are")}.`;
}

// The change variant counts rows the rule set, not "other" bank rows (spec copy table).
function changeCountLine(offer: RuleOffer): string {
  return `${plural(offer.count, "transaction will change", "transactions will change")}${bucketMovePhrase(offer)}.`;
}

// "Groceries counts toward Needs": the category's current bucket, so the ratio effect shows before the click.
function bucketLine(offer: RuleOffer): string {
  const { bucket } = offer;
  if (!bucket) return "";
  const name = escapeHtml(offer.categoryName);
  const phrase =
    bucket.kind === "income"
      ? `${name} counts as income`
      : `${name} counts toward ${escapeHtml(bucket.name)}${bucket.assumed ? ` ${getAssumedBucketBadge(bucket.name, "assumed")}` : ""}`;
  return `<p class="rule-offer-bucket" data-testid="rule-offer-bucket">${phrase}</p>`;
}

export function ruleOfferHeading(offer: RuleOffer): string {
  if (offer.variant === "change") {
    return `Change your rule for “${offer.pattern}” to ${offer.categoryName}?`;
  }
  const subject = offer.count > 0 ? "" : "future ";
  return `Always categorize ${subject}“${offer.description}” as ${offer.categoryName}?`;
}

// Descriptions as the user reads them: the offer and the merchant list show examples the same way.
export function quoteExamples(examples: string[]): string {
  return examples.map((example) => `“${example}”`).join(", ");
}

// The part of the bar that follows the field: replaced as the pattern changes.
export function renderRuleOfferPreview(offer: RuleOffer): string {
  const lines: string[] = [];
  if (!offer.coversEdited) {
    lines.push(
      `<p class="rule-offer-reason" data-testid="rule-offer-disabled-reason">This pattern doesn't match this transaction.</p>`,
    );
  } else if (offer.count > 0) {
    lines.push(
      `<p class="rule-offer-count" data-testid="rule-offer-count">${escapeHtml(countLine(offer))}</p>`,
    );
  }
  if (offer.coversEdited && offer.examples.length > 0) {
    lines.push(
      `<p class="rule-offer-examples" data-testid="rule-offer-examples">${escapeHtml(`Also matches ${quoteExamples(offer.examples)}.`)}</p>`,
    );
  }
  return lines.join("\n    ");
}

export function renderRuleOfferBar(offer: RuleOffer): string {
  if (offer.variant === "change") {
    // No pattern field: the rule's pattern is fixed, the one-click fix is its category.
    // rule-offer-update takes the place of rule-offer-always (spec › Selectors).
    return `<div class="rule-offer-bar" data-testid="rule-offer-bar" role="region" aria-live="polite" aria-label="Category rule" data-transaction-id="${offer.transactionId}" data-description="${escapeHtml(offer.description)}" data-category-id="${offer.categoryId}" data-rule-id="${offer.ruleId}" data-pattern="${escapeHtml(offer.pattern)}">
  <div class="rule-offer-text">
    <p class="rule-offer-label-tag" data-testid="rule-offer-label">Rule suggestion</p>
    <p class="rule-offer-heading">${escapeHtml(ruleOfferHeading(offer))}</p>
    ${bucketLine(offer)}
    <div class="rule-offer-preview">
    ${offer.count > 0 ? `<p class="rule-offer-count" data-testid="rule-offer-count">${escapeHtml(changeCountLine(offer))}</p>` : ""}
    </div>
    <div class="alert alert-error" data-testid="rule-offer-error" hidden></div>
  </div>
  <div class="rule-offer-actions">
    <button type="button" class="btn btn-primary" data-action="rule-offer-update" data-testid="rule-offer-update">Update rule</button>
    <button type="button" class="btn btn-secondary" data-action="rule-offer-once" data-testid="rule-offer-once">Just this one</button>
  </div>
</div>`;
  }
  return `<div class="rule-offer-bar" data-testid="rule-offer-bar" role="region" aria-live="polite" aria-label="Category rule" data-transaction-id="${offer.transactionId}" data-description="${escapeHtml(offer.description)}" data-category-id="${offer.categoryId}">
  <div class="rule-offer-text">
    <p class="rule-offer-label-tag" data-testid="rule-offer-label">Rule suggestion</p>
    <p class="rule-offer-heading">${escapeHtml(ruleOfferHeading(offer))}</p>
    ${bucketLine(offer)}
    <div class="rule-offer-field">
      <label class="rule-offer-label" for="rule-offer-pattern">Match descriptions containing</label>
      <input type="text" id="rule-offer-pattern" class="form-input" data-testid="rule-offer-pattern" value="${escapeHtml(offer.pattern)}" autocomplete="off" spellcheck="false">
      <button type="button" class="rule-offer-link" data-action="rule-offer-pattern-full" data-testid="rule-offer-pattern-full">Use full description</button>
    </div>
    <div class="rule-offer-preview">
    ${renderRuleOfferPreview(offer)}
    </div>
    <div class="alert alert-error" data-testid="rule-offer-error" hidden></div>
  </div>
  <div class="rule-offer-actions">
    <button type="button" class="btn btn-primary" data-action="rule-offer-always" data-testid="rule-offer-always">Always do this</button>
    <button type="button" class="btn btn-secondary" data-action="rule-offer-once" data-testid="rule-offer-once">Just this one</button>
  </div>
</div>`;
}

export interface RuleBudgetLine {
  coverage: BudgetCoverage;
  category: string;
  month: string;
  changed: number;
}

function possessive(name: string): string {
  return name.endsWith("s") ? `${name}'` : `${name}'s`;
}

// Budget state in plain words (docs/REPEAT_MERCHANT_COVERAGE_SPEC.md); an income category says nothing.
// `words` escapes the names for HTML; plain text passes them through.
function budgetSentence({ coverage, category, changed }: RuleBudgetLine, words: (text: string) => string = escapeHtml): string | null {
  const name = words(category);
  const these = changed === 1 ? "this charge" : `these ${changed}`;
  const stillNeed = `so ${these} still ${changed === 1 ? "needs" : "need"} review.`;
  switch (coverage.kind) {
    case "budgeted": {
      const owner = words(coverage.category);
      const amount = formatBudgetAmount({ amount: 0 - coverage.amount, frequency: coverage.frequency });
      const counts =
        changed === 1
          ? "This charge counts toward it; it does not need review."
          : `These ${changed} charges count toward it; none need review.`;
      return `${owner} has a ${amount} budget. ${counts}`;
    }
    case "none":
      return `${name} has no budget, ${stillNeed}`;
    case "paused":
      return `${words(possessive(coverage.category))} budget is ${coverage.reason} this month, ${stillNeed}`;
    case "income":
      return null;
  }
}

function budgetLine(line: RuleBudgetLine | undefined): string {
  if (!line || line.changed === 0) return "";
  const sentence = budgetSentence(line);
  if (!sentence) return "";
  return `<p class="rule-notice-budget" data-testid="rule-notice-budget">${sentence}</p>`;
}

function setBudgetButton(line: RuleBudgetLine | undefined): string {
  if (!line || line.changed === 0 || line.coverage.kind !== "none") return "";
  return `<button type="button" class="btn btn-primary" data-action="rule-notice-set-budget" data-category="${escapeHtml(line.category)}" data-month="${escapeHtml(line.month)}" data-testid="rule-notice-set-budget">Set a budget</button> `;
}

/** The budget line as plain words, for a notice built in the browser (Categories, #2479); null when there is none */
export function ruleBudgetWords(line: RuleBudgetLine | undefined): { sentence: string; canSet: boolean; category: string; month: string } | null {
  if (!line || line.changed === 0) return null;
  const sentence = budgetSentence(line, (text) => text);
  if (!sentence) return null;
  return { sentence, canSet: line.coverage.kind === "none", category: line.category, month: line.month };
}

export function renderRuleSavedNotice(ruleId: number, changed: number, budget?: RuleBudgetLine): string {
  const message = changed > 0 ? `Rule saved. ${changed} changed.` : "Rule saved.";
  return `<div class="alert alert-info rule-notice" role="status" data-testid="rule-notice">${message} ${budgetLine(budget)}${setBudgetButton(budget)}<button type="button" class="btn btn-secondary" data-action="rule-undo" data-rule-id="${ruleId}" data-testid="rule-notice-undo">Undo</button></div>`;
}

// After "Update rule" (#772): the rule stays, so the Undo button carries its previous
// definition back to the undo route instead of asking to delete the rule.
export function renderRuleUpdatedNotice(
  ruleId: number,
  moved: number,
  previous: { pattern: string; categoryId: number },
): string {
  const message = moved > 0 ? `Rule updated. ${moved} changed.` : "Rule updated.";
  return `<div class="alert alert-info rule-notice" role="status" data-testid="rule-notice">${message} <button type="button" class="btn btn-secondary" data-action="rule-undo" data-rule-id="${ruleId}" data-pattern="${escapeHtml(previous.pattern)}" data-category-id="${previous.categoryId}" data-testid="rule-notice-undo">Undo</button></div>`;
}

export function renderRuleUndoneNotice(restored: RuleChangedRow[]): string {
  const categories = new Set(restored.map((row) => row.category));
  let message = "Rule undone.";
  if (categories.size === 1) {
    message = `Rule undone. ${restored.length} back to ${escapeHtml(restored[0].category)}.`;
  } else if (restored.length > 0) {
    message = `Rule undone. ${restored.length} changed back.`;
  }
  return `<div class="alert alert-info rule-notice" role="status" data-testid="rule-notice">${message}</div>`;
}

// Where the bar and its notices land; the controller carries them across a reload of the page.
export function renderRuleOfferSlot(): string {
  return `<div id="rule-offer-slot" class="rule-offer-slot" data-controller="category-rules"></div>`;
}

export function getRuleOfferStyles(): string {
  return `
    <style>
      /* The slot is what sticks: a sticky child can't move outside its parent's box; under the jump-to bar when the page has one. */
      .rule-offer-slot {
        position: sticky;
        top: calc(var(--sticky-header-height, 0px) + 8px);
        z-index: 90;
        display: flow-root;
      }

      .rule-offer-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 12px 16px;
        margin-bottom: 12px;
        /* Tinted, with a thick edge: the user's eyes are on the edited row, so the bar must stand out from the page. */
        background: var(--accent-bg);
        border: 1px solid var(--primary-color);
        border-left: 6px solid var(--primary-color);
        border-radius: var(--card-radius);
        box-shadow: var(--box-shadow);
        animation: rule-offer-arrive 1.2s ease-out 1;
      }

      @keyframes rule-offer-arrive {
        from {
          opacity: 0;
          transform: translateY(-12px);
          box-shadow: 0 0 0 0 rgba(0, 123, 255, 0.55);
        }
        30% {
          opacity: 1;
          transform: none;
          box-shadow: 0 0 0 8px rgba(0, 123, 255, 0.35);
        }
        to {
          box-shadow: var(--box-shadow);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .rule-offer-bar {
          animation: none;
        }
      }

      .rule-offer-label-tag {
        font-size: 0.75rem;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        /* Darker than --primary-color: 12px text on the tint needs 4.5:1. */
        color: var(--primary-hover);
      }

      .rule-offer-text p {
        margin: 0;
      }

      .rule-offer-heading {
        font-weight: 600;
        overflow-wrap: anywhere;
      }

      .rule-offer-bucket,
      .rule-offer-count,
      .rule-offer-examples,
      .rule-offer-reason {
        color: var(--muted-color);
        overflow-wrap: anywhere;
      }

      .rule-offer-reason {
        font-size: 0.875rem;
      }

      .rule-offer-field {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px 12px;
        margin: 8px 0;
      }

      .rule-offer-label {
        font-size: 0.875rem;
        color: var(--muted-color);
      }

      .rule-offer-field .form-input {
        flex: 1 1 14rem;
        min-width: 0;
      }

      .rule-offer-link {
        padding: 0;
        border: 0;
        background: none;
        color: var(--primary-color);
        font: inherit;
        text-decoration: underline;
        cursor: pointer;
      }

      .rule-offer-text {
        flex: 1 1 20rem;
        min-width: 0;
      }

      .rule-offer-text .alert {
        margin: 8px 0 0;
      }

      .rule-offer-actions {
        display: flex;
        gap: 8px;
      }

      .rule-notice {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
      }

      .rule-notice-budget {
        flex: 1 1 100%;
        margin: 0;
        overflow-wrap: anywhere;
      }

      @media (max-width: 600px) {
        .rule-offer-bar {
          position: fixed;
          left: 8px;
          right: 8px;
          /* Above the bottom nav: the page reserves the same 76px for it (NavigationView.ts). */
          bottom: 76px;
          flex-direction: column;
          align-items: stretch;
          margin: 0;
          max-height: calc(100vh - 100px);
          overflow-y: auto;
        }

        .rule-offer-field {
          flex-direction: column;
          align-items: stretch;
        }

        .rule-offer-field .form-input {
          flex: none;
        }

        .rule-offer-text {
          flex: none;
        }

        .rule-offer-link {
          align-self: flex-start;
        }

        .rule-offer-actions {
          flex-direction: column;
        }

        .rule-offer-actions .btn {
          width: 100%;
        }
      }
    </style>
  `;
}
