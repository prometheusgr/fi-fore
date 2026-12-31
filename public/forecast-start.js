/** ForecastStart - a new forecast's suggested start month and the past charges behind it (#533) */
(function () {
  if (window.ForecastStart) return;

  function dayLabel(date) {
    const [year, m, d] = date.slice(0, 10).split("-").map(Number);
    return new Date(year, m - 1, d).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  const ForecastStart = {
    dayLabel,

    lifespanText(startMonth, endMonth) {
      const start = startMonth ? `Starts ${window.LocalDate.monthLabel(startMonth)}` : "";
      const end = endMonth ? `ends ${window.LocalDate.monthLabel(endMonth)}` : "runs until cancelled";
      const text = [start, end].join(start ? " · " : "");
      return text.charAt(0).toUpperCase() + text.slice(1);
    },

    async fetchSuggestion(record) {
      const params = new URLSearchParams();
      Object.entries(record).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") params.set(key, value);
      });
      const response = await fetch(`/api/forecast/start-suggestion?${params}`);
      const result = await response.json();
      return result.success ? result.data : null;
    },

    renderEvidence(container, suggestion, { currentStart } = {}) {
      container.replaceChildren();
      const evidence = suggestion ? suggestion.evidence : [];
      container.hidden = !suggestion;
      if (!suggestion) return;
      const offersStart = currentStart !== undefined;
      container.append(offersStart ? suggestedStartLine(suggestion, currentStart) : startSummary(suggestion));
      if (!evidence.length) return;
      const list = document.createElement("ul");
      list.className = "forecast-start-list";
      evidence.forEach((transaction) => {
        const item = document.createElement("li");
        item.textContent = `${dayLabel(transaction.date)} · ${transaction.description} · ${window.FormatMoney.format(transaction.amount)}`;
        list.append(item);
      });
      container.append(list);
    },
  };

  function startSummary({ evidence, startMonth }) {
    const summary = document.createElement("p");
    summary.className = "forecast-start-summary";
    summary.textContent = evidence.length
      ? `Matched ${evidence.length} past ${evidence.length === 1 ? "charge" : "charges"}, so it starts ${window.LocalDate.monthLabel(startMonth)}:`
      : "No past charges match, so it starts this month.";
    return summary;
  }

  // Editing keeps the saved start; the suggestion is offered, never applied.
  function suggestedStartLine({ evidence, startMonth }, currentStart) {
    const summary = document.createElement("p");
    summary.className = "forecast-start-summary";
    if (!evidence.length) {
      summary.textContent = "No past charges match.";
      return summary;
    }
    const charges = `${evidence.length} past ${evidence.length === 1 ? "charge" : "charges"}`;
    summary.textContent = `Suggested start ${window.LocalDate.monthLabel(startMonth)}, from ${charges}:`;
    if (startMonth !== currentStart) {
      const use = document.createElement("button");
      use.type = "button";
      use.className = "btn btn-secondary btn-sm";
      use.dataset.action = "use-suggested-start";
      use.dataset.month = startMonth;
      use.textContent = `Start ${window.LocalDate.monthLabel(startMonth)}`;
      summary.append(use);
    }
    return summary;
  }

  window.ForecastStart = ForecastStart;
})();
