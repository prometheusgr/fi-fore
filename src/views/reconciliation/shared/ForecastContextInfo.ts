import { CategoryReconciliation } from "../../../models/Reconciliation";
import { whatIfPageUrl } from "../../../models/WhatIfPage";
import { escapeHtml } from "../../BaseView";
import { monthPlanUrl } from "../../components/MonthLensBar";

export function generateForecastContextInfo(
  cat: CategoryReconciliation,
  month: string
): string {
  if (!cat.forecasts || cat.forecasts.length === 0) {
    return "";
  }

  const scenarioIds = new Set<number>();
  cat.forecasts.forEach((f) => {
    if (f.scenario_id) scenarioIds.add(f.scenario_id);
  });

  const scenarioLinks = Array.from(scenarioIds)
    .map((id) => {
      const forecast = cat.forecasts!.find((f) => f.scenario_id === id);
      const url = whatIfPageUrl({ compare: [id], together: false });
      return `<a href="${url}" hx-get="${url}" hx-target="#main" hx-push-url="true" class="forecast-context-link">${escapeHtml(
        forecast?.scenario_name || `What-if ${id}`
      )}</a>`;
    })
    .join(", ");

  const forecastUrl = escapeHtml(
    monthPlanUrl(month, cat.category)
  );

  return `
    <div class="forecast-context-info">
      <div class="forecast-context-row">
        <strong>Forecasts:</strong> ${cat.forecast_count} item(s)
        <a href="${forecastUrl}"
           hx-get="${forecastUrl}" hx-target="#main" hx-push-url="true"
           class="forecast-context-link">View/Edit →</a>
      </div>
      ${
        scenarioIds.size > 0
          ? `
        <div class="forecast-context-row">
          <strong>What-if:</strong> ${scenarioLinks}
        </div>
      `
          : ""
      }
    </div>
  `;
}
