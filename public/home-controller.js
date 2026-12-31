/** Home page: draws Months ahead's income, spending and net once its card swaps in (#1858) */

const HomeController = {
  init() {
    document.querySelectorAll('[data-testid="home-flows-chart"]').forEach((canvas) => this.drawFlows(canvas));
  },

  // Idempotent: a canvas already drawn keeps its chart.
  drawFlows(canvas) {
    if (canvas.dataset.bound === "true" || typeof Chart === "undefined") return;
    canvas.dataset.bound = "true";
    const data = this.flowsData(canvas);
    new Chart(canvas, {
      type: "bar",
      data: { labels: data.labels, datasets: [...this.barSeries(data), this.netSeries(data)] },
      options: this.flowsOptions(data),
    });
  },

  flowsData(canvas) {
    const json = (name) => JSON.parse(canvas.dataset[name] || "[]");
    return {
      labels: json("labels"),
      titles: json("titles"),
      incomeActual: json("incomeActual"),
      incomePlan: json("incomePlan"),
      spendingActual: json("spendingActual"),
      spendingPlan: json("spendingPlan"),
      net: json("net"),
      nowIndex: Number(canvas.dataset.nowIndex),
    };
  },

  // Solid = happened; a light tint with an outline = plan, as on the Ratio card.
  bar(label, values, token, stack, plan) {
    return {
      label,
      data: values,
      stack,
      backgroundColor: DesignTokens.color(token, plan ? 0.25 : 0.85),
      borderColor: DesignTokens.color(token),
      borderWidth: plan ? 1 : 0,
      order: 1,
    };
  },

  barSeries(data) {
    return [
      this.bar("Income", data.incomeActual, "--accent", "income", false),
      this.bar("Income plan", data.incomePlan, "--accent", "income", true),
      this.bar("Spending", data.spendingActual, "--text-muted", "spending", false),
      this.bar("Spending plan", data.spendingPlan, "--text-muted", "spending", true),
    ];
  },

  netSeries(data) {
    return {
      type: "line",
      label: "Net",
      data: data.net,
      stack: "net",
      borderColor: DesignTokens.color("--text"),
      backgroundColor: DesignTokens.color("--text"),
      borderWidth: 2,
      pointRadius: 2.5,
      tension: 0.2,
      segment: { borderDash: (ctx) => (ctx.p1DataIndex >= data.nowIndex ? [5, 4] : undefined) },
      order: 0,
    };
  },

  // Every other month counted from Now, so Now always shows and labels never crowd a half-width card.
  axisLabel(data, index) {
    return (index - data.nowIndex) % 2 === 0 ? data.labels[index] : "";
  },

  money(value, compact) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: compact ? "compact" : "standard",
      maximumFractionDigits: 0,
    }).format(value);
  },

  flowsOptions(data) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.parsed.y !== 0,
          callbacks: {
            title: (items) => data.titles[items[0].dataIndex],
            label: (item) => `${item.dataset.label}: ${this.money(item.parsed.y, false)}`,
          },
        },
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 0, autoSkip: false, callback: (_v, i) => this.axisLabel(data, i) } },
        y: {
          stacked: true,
          grid: {
            color: (ctx) => DesignTokens.color(ctx.tick.value === 0 ? "--chart-grid-strong" : "--chart-grid"),
          },
          ticks: { maxTicksLimit: 6, callback: (value) => this.money(value, true) },
        },
      },
    };
  },
};

document.addEventListener("DOMContentLoaded", () => HomeController.init());
document.addEventListener("htmx:afterSwap", () => HomeController.init());
