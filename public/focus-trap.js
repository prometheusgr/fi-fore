/** Modal dialogs: Tab stays inside, the page behind is inert, Escape closes from anywhere (#2078) */

const FOCUSABLE = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type='hidden'])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]:not([tabindex='-1']):not(:disabled)",
].join(",");

const FocusTrap = window.FocusTrap || {
  active: new Map(),

  activate(dialog, onEscape) {
    this.deactivate(dialog);
    const inerted = this.inertBackground(dialog);
    const onKeydown = (event) => {
      if (event.key === "Escape" && onEscape) {
        event.preventDefault();
        onEscape();
      } else if (event.key === "Tab") {
        this.keepFocusInside(dialog, event);
      }
    };
    document.addEventListener("keydown", onKeydown);
    this.active.set(dialog, { inerted, onKeydown });
  },

  deactivate(dialog) {
    const entry = this.active.get(dialog);
    if (!entry) return;
    document.removeEventListener("keydown", entry.onKeydown);
    entry.inerted.forEach((el) => el.removeAttribute("inert"));
    this.active.delete(dialog);
  },

  // Siblings of the dialog and of each ancestor, so the dialog itself stays reachable wherever it sits.
  inertBackground(dialog) {
    const inerted = [];
    for (let node = dialog; node && node !== document.documentElement; node = node.parentElement) {
      Array.from(node.parentElement?.children || []).forEach((sibling) => {
        if (sibling === node || sibling.hasAttribute("inert") || sibling.matches("script, style, link")) return;
        sibling.setAttribute("inert", "");
        inerted.push(sibling);
      });
    }
    return inerted;
  },

  focusable(dialog) {
    return Array.from(dialog.querySelectorAll(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
  },

  keepFocusInside(dialog, event) {
    const focusable = this.focusable(dialog);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!dialog.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  },
};

window.FocusTrap = FocusTrap;
