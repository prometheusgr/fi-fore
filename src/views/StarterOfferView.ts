/** StarterOfferView - the Categories notice and the preview modal for the starter offer (#936) */

import { StarterOffer, StarterOfferLine, StarterFollows } from "../models/StarterOffer";
import { escapeHtml } from "./BaseView";
import { getAssumedBucketBadge } from "./components/Badges";
import { createModal } from "./components/Modal";

const MODAL_ID = "starter-offer-modal";

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

function noticeText(offer: StarterOffer): string {
  const additions = offer.lines.filter((line) => line.kind === "add").length;
  const moves = `${offer.noticeCount} of your categories can move under Home, Food, Medical and more`;
  const available = additions === 0 ? "." : `, and ${plural(additions, "new one")} ${additions === 1 ? "is" : "are"} available.`;
  return `${moves}${available} Nothing changes until you choose.`;
}

function generateNotice(offer: StarterOffer): string {
  return `
    <div class="alert alert-info starter-offer-notice" data-testid="starter-offer-notice">
      <p><strong>Starter categories have a new layout.</strong> ${escapeHtml(noticeText(offer))}</p>
      <div class="starter-offer-notice-actions">
        <button type="button" class="btn btn-secondary" data-action="starter-offer-review" data-testid="starter-offer-review">Review changes</button>
        <button type="button" class="btn btn-secondary" data-action="starter-offer-keep" data-testid="starter-offer-keep">Keep my categories</button>
      </div>
    </div>`;
}

function followsText(line: StarterOfferLine): string {
  const created = line.createsParent ? `adds ${line.parent} · ` : "";
  if (line.kind === "add") return `${created}new and empty`;
  if (line.kind === "move") return `${created}stays filed the same; only its place moves`;
  return `${created}${renameFollows(line.follows)}`;
}

function parentPhrase(line: StarterOfferLine): string {
  return line.parent ? `under ${line.parent}` : "at the top level";
}

function renameFollows(follows: StarterFollows): string {
  const parts = [
    { count: follows.transactions, text: plural(follows.transactions, "transaction") },
    { count: follows.forecasts, text: plural(follows.forecasts, "forecast") },
    { count: follows.rules, text: plural(follows.rules, "rule") },
  ].filter((part) => part.count > 0);
  if (parts.length === 0) return "nothing is filed under it yet";
  const single = parts.length === 1 && parts[0].count === 1;
  return `${parts.map((part) => part.text).join(", ")} ${single ? "follows" : "follow"} it`;
}

function bucketCell(line: StarterOfferLine): string {
  if (!line.bucket) return "";
  if (line.kind === "add") return getAssumedBucketBadge(line.bucket);
  return `<span class="category-bucket starter-offer-bucket">${escapeHtml(line.bucket)}</span>`;
}

function changePhrase(line: StarterOfferLine): string {
  if (line.kind === "add") return `${line.to} (${parentPhrase(line)})`;
  return `${line.from} → ${line.parent} › ${line.to}`;
}

function generateLine(line: StarterOfferLine, checked: boolean): string {
  const key = escapeHtml(line.key);
  const chip = line.coveredByBudgetOf
    ? `<span class="badge badge-assumed starter-offer-coverage" data-testid="starter-offer-coverage">${escapeHtml(`also covered by ${line.coveredByBudgetOf}'s budget`)}</span>`
    : "";
  return `
        <li class="starter-offer-line" data-testid="starter-offer-line" data-line-key="${key}">
          <label class="starter-offer-line-label">
            <input type="checkbox" data-action="starter-offer-toggle-line" data-line-key="${key}"${checked ? " checked" : ""}>
            <span class="starter-offer-change">${escapeHtml(changePhrase(line))}</span>
          </label>
          <span class="starter-offer-line-meta">${bucketCell(line)}${chip}</span>
          <div class="starter-offer-follows" data-testid="starter-offer-follows">${escapeHtml(followsText(line))}</div>
        </li>`;
}

function generateGroup(group: "rename" | "add", title: string, lines: StarterOfferLine[], checked: boolean): string {
  if (lines.length === 0) return "";
  const heading = `${title} (${lines.length})`;
  return `
      <section class="starter-offer-group" data-group="${group}">
        <div class="starter-offer-group-head">
          <label>
            <input type="checkbox" data-testid="starter-offer-group-${group}" data-action="starter-offer-toggle-group" data-group="${group}"${checked ? " checked" : ""}>
            <strong>${escapeHtml(heading)}</strong>
          </label>
          <button type="button" class="starter-offer-collapse" data-action="starter-offer-collapse" aria-expanded="true" aria-label="Show or hide ${escapeHtml(title)}">▾</button>
        </div>
        <ul class="starter-offer-lines">${lines.map((line) => generateLine(line, checked)).join("")}
        </ul>
      </section>`;
}

function generateSkipped(offer: StarterOffer): string {
  if (offer.skipped.length === 0) return "";
  return `
      <div class="starter-offer-skipped" data-testid="starter-offer-skipped">
        <strong>Not offered</strong>
        <ul>${offer.skipped.map((skip) => `<li>${escapeHtml(skip.name)}: ${escapeHtml(skip.reason)}</li>`).join("")}</ul>
      </div>`;
}

export function applyLabel(count: number): string {
  return `Apply ${plural(count, "change")}`;
}

function generateModal(offer: StarterOffer): string {
  const renames = offer.lines.filter((line) => line.kind !== "add");
  const additions = offer.lines.filter((line) => line.kind === "add");
  const content = `
    <div class="starter-offer-body" data-testid="${MODAL_ID}">
      <p class="starter-offer-intro">Nothing changes until you press Apply. Buckets you chose stay as they are.</p>
      ${generateGroup("rename", "Rename and move", renames, true)}
      ${generateGroup("add", "Add new categories", additions, false)}
      ${generateSkipped(offer)}
      <p class="starter-offer-footnote">Lines you leave unchecked are not offered again.</p>
    </div>`;
  const reasonHidden = renames.length > 0 ? " hidden" : "";
  return createModal({
    id: MODAL_ID,
    title: "Update your starter categories",
    content,
    size: "large",
    className: "starter-offer-modal",
    showCloseButton: true,
    submitButtonText: applyLabel(renames.length),
    submitAttributes: {
      "data-action": "starter-offer-apply",
      "data-testid": "starter-offer-apply",
      ...(renames.length > 0 ? {} : { disabled: "" }),
    },
    cancelAttributes: { "data-action": "starter-offer-close" },
    actionsNote: `<span class="starter-offer-disabled-reason" role="status" data-testid="starter-offer-apply-disabled-reason"${reasonHidden}>Select at least one change</span>`,
  });
}

/** The notice and its modal; empty unless a rename or move is left to offer. */
export function generateStarterOffer(offer?: StarterOffer): string {
  if (!offer || offer.noticeCount === 0) return "";
  return `${generateNotice(offer)}${generateModal(offer)}`;
}

export function getStarterOfferStyles(): string {
  return `
      .starter-offer-notice p {
        margin: 0 0 10px;
      }

      .starter-offer-notice-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }

      .modal.starter-offer-modal .modal-content {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        padding: 0;
        max-width: 700px;
      }

      .starter-offer-modal .modal-header {
        padding: 20px 24px 0;
      }

      .starter-offer-body {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 0 24px;
      }

      .starter-offer-modal .form-actions {
        flex: 0 0 auto;
        align-items: center;
        margin-top: 0;
        padding: 14px 24px;
        border-top: 1px solid var(--border);
        background: var(--surface);
      }

      .starter-offer-disabled-reason {
        margin-right: auto;
        color: var(--text-muted);
        font-size: 0.85rem;
      }

      .starter-offer-group-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-top: 16px;
      }

      .starter-offer-collapse {
        background: none;
        border: none;
        cursor: pointer;
        font-size: 1rem;
        color: var(--text-muted);
        padding: 4px 8px;
      }

      .starter-offer-lines {
        list-style: none;
        margin: 8px 0 0;
        padding: 0;
      }

      .starter-offer-line {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 12px;
        padding: 8px 0 8px 24px;
        border-top: 1px solid var(--border);
      }

      .starter-offer-line-label {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1 1 260px;
      }

      .starter-offer-line-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }

      .starter-offer-follows {
        flex-basis: 100%;
        padding-left: 24px;
        color: var(--text-muted);
        font-size: 0.85rem;
      }

      .starter-offer-skipped,
      .starter-offer-footnote {
        margin-top: 16px;
        color: var(--text-muted);
        font-size: 0.9rem;
      }

      .starter-offer-skipped ul {
        margin: 4px 0 0;
        padding-left: 20px;
      }

      @media (max-width: 767px) {
        .modal.starter-offer-modal .modal-content {
          width: 100%;
          max-width: none;
          max-height: 100vh;
          height: 100vh;
          border-radius: 0;
        }

        .starter-offer-modal .form-actions {
          flex-direction: column-reverse;
          align-items: stretch;
        }

        .starter-offer-disabled-reason {
          margin-right: 0;
        }
      }
  `;
}
