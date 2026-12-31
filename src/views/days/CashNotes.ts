export interface CashNoteGroup {
  lines: string[];
  list: (items: string, continued: boolean) => string;
}

// Three lines fit under the cards without pushing the plan off a phone screen; the rest wait behind "N more".
export const CASH_NOTE_CAP = 3;

export function renderGroupUncapped(group: CashNoteGroup | null): string {
  return group && group.lines.length > 0 ? group.list(group.lines.join(""), false) : "";
}

// Order is the contract: freshness, stale, pending, gap, overdue. The first CASH_NOTE_CAP lines show, the rest sit in a details.
export function renderCashNotes(groups: Array<CashNoteGroup | null>): string {
  let room = CASH_NOTE_CAP;
  let shown = "";
  let rest = "";
  let hidden = 0;
  for (const group of groups) {
    if (!group || group.lines.length === 0) continue;
    const visible = group.lines.slice(0, room);
    const later = group.lines.slice(room);
    room -= visible.length;
    if (visible.length > 0) shown += group.list(visible.join(""), false);
    if (later.length > 0) rest += group.list(later.join(""), visible.length > 0);
    hidden += later.length;
  }
  if (hidden === 0) return shown;
  const summary = `${hidden} more ${hidden === 1 ? "note" : "notes"}`;
  return `${shown}<details class="cash-notes-more" data-testid="cash-notes-more"><summary>${summary}</summary>${rest}</details>`;
}

export function getCashNotesStyles(): string {
  return `
      .cash-notes-more { margin-top: var(--space-2); font-size: var(--text-sm); color: var(--text-muted); }
      .cash-notes-more summary { cursor: pointer; }
      @media (max-width: 767px) {
        .cash-freshness a, .cash-gap a, .overdue-plan-items a, .cash-notes-more summary { display: inline-flex; align-items: center; min-height: 44px; }
      }`;
}
