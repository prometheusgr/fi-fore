import { ServiceContainer } from "../../src/core/ServiceContainer";

const container = ServiceContainer.getInstance();

const forecast: { getMonthlyForecast: unknown } = container.get("forecastService");
void forecast;

// @ts-expect-error accountService is not a ForecastService
void container.get("accountService").getMonthlyForecast;

// @ts-expect-error unknown key
container.get("noSuchService");

// @ts-expect-error factory must return the type mapped to the key
container.register("accountService", () => 42);

// @ts-expect-error override instance must match the key's type
container.override("accountService", "not a service");
