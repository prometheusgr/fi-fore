/** FormatMoney - browser twin of formatMoney() in src/views/BaseView.ts */
(function () {
  if (window.FormatMoney) return;

  const full = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const whole = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

  // `|| 0` drops the sign of an amount that rounds to -0.
  function roundToDollars(amount) {
    return Math.sign(amount) * Math.round(Math.abs(amount)) || 0;
  }

  window.FormatMoney = {
    format(amount, { whole: wholeDollars = false } = {}) {
      return wholeDollars ? whole.format(roundToDollars(amount)) : full.format(amount);
    },
  };
})();
