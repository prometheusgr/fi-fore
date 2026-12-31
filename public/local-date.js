/** LocalDate - browser-zone date helpers */
(function () {
  if (window.LocalDate) {
    window.LocalDate.init();
    return;
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  const LocalDate = {
    init(root = document) {
      root
        .querySelectorAll("time[data-local-date]")
        .forEach((el) => LocalDate.localize(el));
      root
        .querySelectorAll("time[data-local-age]")
        .forEach((el) => LocalDate.localizeAge(el));
    },

    localize(el) {
      const date = new Date(el.getAttribute("datetime"));
      if (!Number.isNaN(date.getTime())) {
        el.textContent = el.dataset.localDate === "short" ? LocalDate.shortDateString(date) : LocalDate.toDateString(date);
      }
    },

    localizeAge(el) {
      const date = new Date(el.getAttribute("datetime"));
      if (!Number.isNaN(date.getTime())) {
        el.textContent = LocalDate.ageText(date, new Date());
      }
    },

    // Whole local calendar days, so last night reads "yesterday", not "today".
    ageText(date, now) {
      const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
      // Rounded: a DST day is 23 or 25 hours long.
      const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
      if (days <= 0) return "today";
      if (days === 1) return "yesterday";
      return `${days} days ago`;
    },

    toDateString(date) {
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    },

    // "Nov 26"
    shortDateString(date) {
      return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    },

    currentMonth(now = new Date()) {
      return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    },

    addMonths(month, n) {
      const [year, monthNum] = month.split("-").map(Number);
      return LocalDate.currentMonth(new Date(year, monthNum - 1 + n, 1));
    },

    // "Nov 2025" or "November 2025"
    monthLabel(month, style = "short") {
      const [year, monthNum] = month.split("-").map(Number);
      return new Date(year, monthNum - 1, 1).toLocaleDateString("en-US", { month: style, year: "numeric" });
    },

    // First and last day of a YYYY-MM month
    monthRange(month) {
      const [year, monthNum] = month.split("-").map(Number);
      return {
        dateFrom: LocalDate.toDateString(new Date(year, monthNum - 1, 1)),
        dateTo: LocalDate.toDateString(new Date(year, monthNum, 0)),
      };
    },
  };

  window.LocalDate = LocalDate;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => LocalDate.init());
  } else {
    LocalDate.init();
  }
  document.addEventListener("htmx:afterSwap", (event) =>
    LocalDate.init(event.detail?.target || document),
  );
})();
