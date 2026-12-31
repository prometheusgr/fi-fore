/** UndoNotice - "Deleted · Undo" notice for reversible actions (UX.md › Destructive or bulk action) */
(function () {
  if (window.UndoNotice) return;

  // Long enough to read the message and reach for Undo, short enough not to linger as clutter.
  const UNDO_WINDOW_MS = 10000;

  const handlers = new WeakMap();
  const actions = new WeakMap();
  const timers = new WeakMap();
  let bound = false;

  function startTimer(notice) {
    clearTimeout(timers.get(notice));
    timers.set(notice, setTimeout(() => dismiss(notice), UNDO_WINDOW_MS));
  }

  function dismiss(notice) {
    clearTimeout(timers.get(notice));
    handlers.delete(notice);
    actions.delete(notice);
    notice.remove();
  }

  function bindEvents() {
    if (bound) return;
    bound = true;
    document.addEventListener("click", (event) => {
      const target = event.target instanceof Element && event.target;
      const extra = target && target.closest('.undo-notice [data-action="notice-action"]');
      if (extra) {
        const onClick = actions.get(extra.closest(".undo-notice"));
        dismiss(extra.closest(".undo-notice"));
        if (onClick) onClick();
        return;
      }
      const button = target && target.closest('.undo-notice [data-action="undo"]');
      if (!button) return;
      const notice = button.closest(".undo-notice");
      const onUndo = handlers.get(notice);
      dismiss(notice);
      if (onUndo) onUndo();
    });
  }

  function show({ anchor, message, onUndo, action, focus = false }) {
    bindEvents();
    document.querySelectorAll(".undo-notice").forEach(dismiss);

    const notice = document.createElement("div");
    notice.className = "alert alert-info undo-notice";
    notice.setAttribute("role", "status");
    notice.dataset.testid = "undo-notice";
    notice.append(message + " ");
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "btn btn-secondary";
    undo.textContent = "Undo";
    undo.dataset.action = "undo";
    notice.append(undo);
    if (action) {
      const extra = document.createElement("button");
      extra.type = "button";
      extra.className = "btn btn-secondary";
      extra.textContent = action.label;
      extra.dataset.action = "notice-action";
      notice.append(" ", extra);
      actions.set(notice, action.onClick);
    }

    handlers.set(notice, onUndo);
    notice.addEventListener("focusin", () => clearTimeout(timers.get(notice)));
    notice.addEventListener("focusout", () => startTimer(notice));
    anchor.after(notice);
    startTimer(notice);
    if (focus) undo.focus();
    return notice;
  }

  window.UndoNotice = { show, UNDO_WINDOW_MS };
})();
