/** Sends this browser's time zone on each full page load; the server keeps it only while the household has made no choice (#1343) */

(function () {
  if (window.HouseholdTimeZone) return;

  const HouseholdTimeZone = {
    init() {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!zone) return;
      fetch("/api/time-zone/seed", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ time_zone: zone }).toString(),
      }).catch(() => {});
    },
  };

  window.HouseholdTimeZone = HouseholdTimeZone;
  document.addEventListener("DOMContentLoaded", () => HouseholdTimeZone.init());
})();
