/** DesignTokens - the SharedStyles color tokens for canvas charts, which can't read var(--…) (#268) */
(function () {
  function channels(value) {
    const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join("") : hex[1];
      return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16));
    }
    const rgb = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    return rgb ? rgb.slice(1, 4).map(Number) : null;
  }

  function withAlpha(value, alpha) {
    if (alpha === undefined) return value;
    const rgb = channels(value);
    return rgb ? `rgba(${rgb.join(", ")}, ${alpha})` : value;
  }

  function color(name, alpha) {
    const value = window.getComputedStyle(window.document.documentElement).getPropertyValue(name).trim();
    return withAlpha(value, alpha);
  }

  function resolve(value, alpha) {
    const reference = String(value).match(/^var\((--[\w-]+)\)$/);
    return reference ? color(reference[1], alpha) : withAlpha(String(value), alpha);
  }

  // Canvas text can't inherit CSS, so charts take the app font from --font-sans (#2344).
  function applyChartFont() {
    const family = window.getComputedStyle(window.document.documentElement).getPropertyValue("--font-sans").trim();
    if (window.Chart && family) window.Chart.defaults.font.family = family;
  }

  // Loaded before the chart scripts, so these run ahead of their handlers.
  window.document.addEventListener("DOMContentLoaded", applyChartFont);
  window.document.addEventListener("htmx:afterSwap", applyChartFont);

  window.DesignTokens = { color, resolve };
})();
