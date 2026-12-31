/**
 * Feature flags — single source of truth for v1/v2 feature gating.
 *
 * Flags are driven by environment variables so they can be toggled at
 * runtime without recompiling (useful for development, testing, and
 * gradual v2 roll-out).
 *
 * Usage:
 *   import { Features } from "./config/features";
 *   if (Features.SERVER_MODE) { ... }
 *
 * Enable via environment variable:
 *   FEATURE_IMPORTER_STANDALONE_UI=true npm run dev
 */
export const Features = {
  /**
   * Standalone importer UI integration toggle.
   *
   * When enabled:
   *   - Import route defaults to standalone importer surface behavior
   *   - Host integration can be switched incrementally during extraction
   *
   * Activate with FEATURE_IMPORTER_STANDALONE_UI=true
   */
  IMPORTER_STANDALONE_UI: process.env.FEATURE_IMPORTER_STANDALONE_UI === "true",

  /**
   * Local importer host API toggle.
   *
   * When enabled:
   *   - /api/importer/* JSON endpoints are registered for external importer runtime
   *   - Legacy /api/bank-import/* remains available for backward compatibility
   *
   * Activate with FEATURE_IMPORTER_API_ENABLED=true
   */
  IMPORTER_API_ENABLED: process.env.FEATURE_IMPORTER_API_ENABLED === "true",

  /**
   * Server deployment target — the process serves multiple households over
   * HTTP rather than running as a single-user desktop app.
   *
   * This is not a user preference: it describes which process topology the
   * app was started as, so it is set by the entrypoint, never from the UI.
   *
   * When enabled:
   *   - `servicesFor`/`databaseFor` throw instead of falling back to the
   *     process singleton, so a route the household middleware does not cover
   *     fails loudly instead of serving the desktop database (#161)
   *   - Desktop-only routes (backup/restore) refuse regardless of whether
   *     household context happens to be attached
   *
   * Activate with FIFORE_SERVER_MODE=true
   */
  SERVER_MODE: process.env.FIFORE_SERVER_MODE === "true",
} as const;
