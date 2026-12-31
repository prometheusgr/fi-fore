/** SeriesSlots - eight fixed series colors for open sets such as categories; the rest fold into Other (#1253, docs/COLOR_SCHEME_SPEC.md) */
(function () {
  const SLOT_COUNT = 8;
  const OTHER = "var(--text-disabled)";

  function colorAt(index) {
    return index < SLOT_COUNT ? `var(--series-${index + 1})` : OTHER;
  }

  // A category's slot is its place in the household's stable category order, so filtering never repaints the rest
  function assign(datasets, categoryOrder) {
    let unlisted = categoryOrder.length;
    const kept = [];
    const other = { label: "Other", color: OTHER, data: [] };
    datasets.forEach((ds) => {
      const listed = categoryOrder.indexOf(ds.categoryId);
      const slot = listed >= 0 ? listed : unlisted++;
      if (slot < SLOT_COUNT) {
        kept.push({ ...ds, color: colorAt(slot) });
        return;
      }
      other.data = ds.data.map((value, i) => value + (other.data[i] || 0));
    });
    return other.data.length ? [...kept, other] : kept;
  }

  window.SeriesSlots = { colorAt, assign };
})();
