/** Month (#2432): the ⋯ menu, the overview chart, its highlights in the table, the status after a plan change, the Needs card's Try a change (#2582) and Wants groups in print (#2697) */

const MonthTrendsController = {
  init() {
    const root = document.querySelector('[data-controller="month-trends"]');
    if (!root) return;
    this.bindRoot(root);
    this.drawChart(root);
    this.showCurrentMonth(root);
  },

  // Idempotent: a re-init after an HTMX swap must not double-bind the container.
  bindRoot(root) {
    if (root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    root.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]");
      if (action) this.handleAction(action.dataset.action, action);
    });
    // Capture runs before htmx sees the change on the group, so the last box left checked never sends.
    root.addEventListener("change", (event) => this.keepOneAccountType(root, event), true);
    root.addEventListener("htmx:responseError", (event) => this.restoreAccountTypes(event));
    root.addEventListener("mouseover", (event) => this.highlightCategory(root, event.target.closest("tr[data-category]")));
    root.addEventListener("focusin", (event) => this.highlightCategory(root, event.target.closest("tr[data-category]")));
    root.addEventListener("mouseleave", () => this.highlightCategory(root, null));
  },

  // A parent's children are rows, which can't sit in a <details>, so its button shows and hides them (#2767).
  setCategoryGroup(toggle, open) {
    toggle.setAttribute("aria-expanded", String(open));
    const parent = toggle.closest("tr").dataset.group;
    for (const row of toggle.closest("table").querySelectorAll("tr.month-child-row")) if (row.dataset.parent === parent) row.hidden = !open;
  },

  // Print shows every Wants, How-it-adds-up and category group open (#2766, #2767), then closes the ones the reader had closed (#2697).
  openWantsForPrint() {
    for (const toggle of document.querySelectorAll('button.month-group-toggle[aria-expanded="false"]')) {
      this.setCategoryGroup(toggle, true);
      toggle.dataset.printOpened = "true";
    }
    for (const group of document.querySelectorAll("details.month-wants-group:not([open]), details.ratio-breakdown-group:not([open])")) {
      group.open = true;
      group.dataset.printOpened = "true";
    }
  },

  closeWantsAfterPrint() {
    for (const toggle of document.querySelectorAll('button.month-group-toggle[data-print-opened="true"]')) {
      this.setCategoryGroup(toggle, false);
      delete toggle.dataset.printOpened;
    }
    for (const group of document.querySelectorAll('details.month-wants-group[data-print-opened="true"], details.ratio-breakdown-group[data-print-opened="true"]')) {
      group.open = false;
      delete group.dataset.printOpened;
    }
  },

  handleAction(action, element) {
    if (action === "toggle-category-group") this.setCategoryGroup(element, element.getAttribute("aria-expanded") !== "true");
    if (action === "print-month") window.print();
    if (action === "export-month-markdown") this.exportMarkdown();
    if (action === "needs-change-pick") this.pressLever(element);
    if (action === "needs-change-close") this.closeChange();
  },

  // One change at a time: the chip picked reads as chosen while its preview is open.
  pressLever(chip) {
    document.querySelectorAll('[data-action="needs-change-pick"]').forEach((other) => other.setAttribute("aria-pressed", String(other === chip)));
  },

  // Close drops the preview: nothing was saved, so nothing is left behind.
  closeChange() {
    const slot = document.getElementById("needs-change-preview");
    const chosen = document.querySelector('[data-action="needs-change-pick"][aria-pressed="true"]');
    if (slot) slot.innerHTML = "";
    this.pressLever(null);
    if (chosen) chosen.focus();
  },

  // A preview opens on its first amount; a kept change on the line that links to it; redrawn figures clear an earlier refusal.
  focusChange(event) {
    const target = event.detail && event.detail.target;
    if (target && target.id === "needs-change-figures") {
      const alert = document.querySelector('[data-testid="needs-change-alert"]');
      if (alert) alert.innerHTML = "";
      return;
    }
    if (!target || target.id !== "needs-change-preview") return;
    const kept = target.querySelector('[data-testid="needs-change-kept"]');
    if (kept) {
      this.pressLever(null);
      kept.focus();
      return;
    }
    const first = target.querySelector("input");
    if (first) first.focus();
  },

  // A pick that answers after Close finds no chip chosen, and the preview stays closed.
  closedPick(event) {
    const path = event.detail.requestConfig && event.detail.requestConfig.path;
    const picking = event.detail.requestConfig && event.detail.requestConfig.verb === "get" && path && path.indexOf("/api/month/needs-change") === 0;
    return picking && !document.querySelector('[data-action="needs-change-pick"][aria-pressed="true"]');
  },

  // A refused preview or keep answers 4xx: its message shows in the preview, which stays as it was.
  showChangeRefusal(event) {
    const { xhr, target } = event.detail;
    if (target && target.id === "needs-change-preview" && this.closedPick(event)) {
      event.detail.shouldSwap = false;
      event.detail.isError = false;
      return;
    }
    if (!target || xhr.status < 400 || !target.closest('[data-testid="needs-change"]')) return;
    event.detail.shouldSwap = false;
    event.detail.isError = false;
    const slot = document.querySelector('[data-testid="needs-change-alert"]') || document.getElementById("needs-change-preview");
    if (slot) slot.innerHTML = xhr.responseText;
  },

  keepOneAccountType(root, event) {
    if (!event.target.matches('[data-action="toggle-account-type"]')) return;
    if (root.querySelector('[data-action="toggle-account-type"]:checked')) return;
    event.target.checked = true;
    event.stopPropagation();
  },

  // A refused save leaves the boxes as the page last drew them.
  restoreAccountTypes(event) {
    const group = event.target.closest?.('[data-testid="month-account-types"]');
    if (!group) return;
    group.querySelectorAll('[data-action="toggle-account-type"]').forEach((box) => { box.checked = box.defaultChecked; });
  },

  exportMarkdown() {
    const link = document.createElement("a");
    link.href = "/api/month/export.md";
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  },

  // A frame too narrow for every month opens on last month and this one, or this one alone when both do not fit.
  showCurrentMonth(root) {
    const frame = root.querySelector('[data-testid="month-table-frame"]');
    if (!frame || frame.dataset.scrolled === "true") return;
    frame.dataset.scrolled = "true";
    const current = frame.querySelector("thead th.is-current");
    const label = frame.querySelector("thead .month-row-label");
    if (!current || !label || frame.scrollWidth <= frame.clientWidth) return;
    const visibleFrom = label.getBoundingClientRect().right;
    const visibleTo = frame.getBoundingClientRect().left + frame.clientWidth;
    const lastMonth = current.previousElementSibling !== label ? current.previousElementSibling : current;
    const from = lastMonth.getBoundingClientRect().left;
    const shift = current.getBoundingClientRect().right - from <= visibleTo - visibleFrom ? from - visibleFrom : current.getBoundingClientRect().left - visibleFrom;
    frame.scrollLeft = Math.max(0, frame.scrollLeft + shift);
  },

  chartData(canvas) {
    const json = (name) => JSON.parse(canvas.dataset[name] || "null");
    return {
      labels: json("months"),
      keys: json("monthKeys"),
      moneyIn: json("moneyIn"),
      needs: json("needs"),
      needsPlan: json("needsPlan"),
      wants: json("wants"),
      wantsPlan: json("wantsPlan"),
      saved: json("saved"),
      cash: json("cash"),
      categories: json("categories") || {},
      buckets: json("buckets"),
      colors: json("bucketColors"),
      currentIndex: Number(canvas.dataset.currentIndex),
    };
  },

  // Solid = happened; a light tint with an outline = plan, as on Home and the ratio bars.
  bar(label, values, color, stack, plan) {
    return {
      label,
      data: values,
      stack,
      backgroundColor: DesignTokens.resolve(color, plan ? 0.22 : 0.85),
      borderColor: DesignTokens.resolve(color),
      borderWidth: plan ? 1 : 0,
      yAxisID: "y",
      order: 2,
    };
  },

  line(label, values, token, options) {
    return {
      type: "line",
      label,
      data: values,
      borderColor: DesignTokens.color(token),
      backgroundColor: DesignTokens.color(token),
      borderWidth: 2,
      pointRadius: 2.5,
      tension: 0.2,
      spanGaps: false,
      yAxisID: "y",
      order: 0,
      ...options,
    };
  },

  datasets(data) {
    const dashedAhead = { segment: { borderDash: (ctx) => (ctx.p1DataIndex > data.currentIndex ? [5, 4] : undefined) } };
    return [
      this.bar(data.buckets[0], data.needs, data.colors[0], "actual", false),
      this.bar(data.buckets[1], data.wants, data.colors[1], "actual", false),
      this.bar(`${data.buckets[0]} plan`, data.needsPlan, data.colors[0], "plan", true),
      this.bar(`${data.buckets[1]} plan`, data.wantsPlan, data.colors[1], "plan", true),
      this.line("Money in", data.moneyIn, "--accent", dashedAhead),
      this.line("Saved", data.saved, "--savings", dashedAhead),
      this.line("Cash at month end", data.cash, "--forecast-color", { ...dashedAhead, yAxisID: "y1", pointRadius: 0 }),
      this.line("Highlighted category", data.keys.map(() => null), "--text", { hidden: true, borderWidth: 3, pointRadius: 3 }),
    ];
  },

  money(value, compact) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: compact ? "compact" : "standard", maximumFractionDigits: 0 }).format(value);
  },

  // This month's column is tinted, as it is in the table.
  currentBand(data) {
    return {
      id: "monthCurrentBand",
      beforeDatasetsDraw(chart) {
        const x = chart.scales.x;
        if (!(data.currentIndex >= 0)) return;
        const half = (x.getPixelForValue(1) - x.getPixelForValue(0)) / 2 || 20;
        const centre = x.getPixelForValue(data.currentIndex);
        const { top, bottom } = chart.chartArea;
        chart.ctx.save();
        chart.ctx.fillStyle = DesignTokens.color("--accent-tint");
        chart.ctx.fillRect(centre - half, top, half * 2, bottom - top);
        chart.ctx.restore();
      },
    };
  },

  options(data, root) {
    const grid = { color: (ctx) => DesignTokens.color(ctx.tick.value === 0 ? "--chart-grid-strong" : "--chart-grid") };
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      onHover: (_event, elements) => this.highlightMonth(root, elements.length ? data.keys[elements[0].index] : null),
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.parsed.y !== null && item.parsed.y !== 0,
          callbacks: { label: (item) => `${item.dataset.label}: ${this.money(item.parsed.y, false)}` },
        },
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } },
        y: { stacked: false, beginAtZero: true, grid, ticks: { maxTicksLimit: 6, callback: (value) => this.money(value, true) } },
        y1: { position: "right", grid: { display: false }, ticks: { maxTicksLimit: 6, callback: (value) => this.money(value, true) } },
      },
    };
  },

  // Idempotent: a canvas already drawn keeps its chart.
  drawChart(root) {
    const canvas = root.querySelector('[data-testid="month-overview-canvas"]');
    if (!canvas || canvas.dataset.drawn === "true" || typeof Chart === "undefined") return;
    canvas.dataset.drawn = "true";
    if (this.chart) this.chart.destroy();
    this.highlighted = undefined;
    const data = this.chartData(canvas);
    this.chart = new Chart(canvas, {
      type: "bar",
      data: { labels: data.labels, datasets: this.datasets(data) },
      options: this.options(data, root),
      plugins: [this.currentBand(data)],
    });
    this.categories = data.categories;
    canvas.addEventListener("mouseleave", () => this.highlightMonth(root, null));
  },

  highlightMonth(root, month) {
    root.querySelectorAll(".month-table .is-highlighted").forEach((cell) => cell.classList.remove("is-highlighted"));
    if (!month) return;
    root.querySelectorAll(`.month-table [data-month="${month}"]`).forEach((cell) => cell.classList.add("is-highlighted"));
  },

  // A category row hovered or focused in the table draws its months as a line on the chart.
  highlightCategory(root, row) {
    const name = row ? row.dataset.category : null;
    if (!this.chart || !this.chart.canvas.isConnected || this.highlighted === name) return;
    this.highlighted = name;
    root.querySelectorAll("tr.month-category-row.is-highlighted").forEach((tr) => tr.classList.remove("is-highlighted"));
    const dataset = this.chart.data.datasets[this.chart.data.datasets.length - 1];
    const values = name ? this.categories[name] : null;
    dataset.hidden = !values;
    dataset.label = name || "Highlighted category";
    if (values) {
      dataset.data = values;
      row.classList.add("is-highlighted");
    }
    this.chart.update();
  },

  // A refused plan change answers 4xx: show its message above the sections instead of dropping it.
  showRefusal(event) {
    const { xhr, target } = event.detail;
    if (!target || target.id !== "month-trends-body" || xhr.status < 400) return;
    event.detail.shouldSwap = false;
    event.detail.isError = false;
    const slot = target.querySelector('[data-testid="month-alert"]');
    if (slot) slot.innerHTML = xhr.responseText;
  },

  focusStatus(event) {
    const body = event.detail && event.detail.target && event.detail.target.id === "month-trends-body" ? document.getElementById("month-trends-body") : null;
    const status = body && body.querySelector('[data-testid="month-status"]');
    if (!status) return;
    status.focus();
    this.offerUndo(status);
  },

  // Update plan / Add to plan answer with what Undo needs; Undo posts it back and the body refreshes.
  offerUndo(status) {
    if (!status.dataset.undoItem || !window.UndoNotice) return;
    const values = { itemId: status.dataset.undoItem, previousAmount: status.dataset.undoAmount || "" };
    window.UndoNotice.show({
      anchor: status,
      message: "Plan line changed.",
      onUndo: () => window.htmx.ajax("POST", "/api/month/plan-line/undo", { target: "#month-trends-body", swap: "outerHTML", values }),
    });
  },
};

document.addEventListener("DOMContentLoaded", () => MonthTrendsController.init());
document.addEventListener("htmx:afterSwap", (event) => {
  MonthTrendsController.init();
  MonthTrendsController.focusStatus(event);
  MonthTrendsController.focusChange(event);
});
window.addEventListener("beforeprint", () => MonthTrendsController.openWantsForPrint());
window.addEventListener("afterprint", () => MonthTrendsController.closeWantsAfterPrint());
document.addEventListener("htmx:beforeSwap", (event) => {
  MonthTrendsController.showRefusal(event);
  MonthTrendsController.showChangeRefusal(event);
});
