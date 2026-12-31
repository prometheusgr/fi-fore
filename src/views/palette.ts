/** The single home for palette values; getDesignTokens() and the generated palette.css / palette.json read it (docs/COLOR_SCHEME_SPEC.md). */
export const PALETTE: Readonly<Record<string, string>> = {
  "--surface": "#ffffff",
  "--page-bg": "#f6f7f9",
  "--ground": "#eef3fa",
  "--surface-sunken": "#eceff3",
  "--border": "#dde1e7",
  "--border-strong": "#7d8693",
  "--text": "#1f2933",
  "--text-muted": "#5b6573",
  "--text-disabled": "#8a939f",
  "--text-unused": "var(--text-muted)",
  "--text-on-color": "#ffffff",
  "--accent": "#1976d2",
  "--accent-hover": "#1565c0",
  "--accent-tint": "#e8f1fc",
  "--accent-border": "#9cc3ef",
  "--brand": "#1d4e89",
  "--brand-deep": "#163e6e",
  "--text-on-brand-muted": "#dce7f5",
  "--good": "#2e7d32",
  "--good-tint": "#e9f5ea",
  "--good-border": "#a8d5ab",
  "--attention": "#8a5a00",
  "--attention-tint": "#fff6e0",
  "--attention-border": "#f2cf7a",
  "--danger": "#c62828",
  "--danger-tint": "#fdeced",
  "--danger-border": "#f0b3b3",
  "--info": "var(--accent-hover)",
  "--info-tint": "var(--accent-tint)",
  "--info-border": "var(--accent-border)",
  "--needs": "#225c60",
  "--wants": "#65398f",
  "--savings": "#b55386",
  "--bucket-other": "var(--text-disabled)",
  "--forecast-color": "var(--text-muted)",
  "--series-1": "#2a78d6",
  "--series-2": "#eb6834",
  "--series-3": "#1baf7a",
  "--series-4": "#eda100",
  "--series-5": "#e87ba4",
  "--series-6": "#008300",
  "--series-7": "#6250d6",
  "--series-8": "#e34948",
};

const VAR_REF = /^var\((--[\w-]+)\)$/;

export function resolvePalette(): Record<string, string> {
  const resolve = (value: string): string => {
    const ref = value.match(VAR_REF);
    return ref ? resolve(PALETTE[ref[1]]) : value;
  };
  return Object.fromEntries(Object.entries(PALETTE).map(([name, value]) => [name, resolve(value)]));
}

export function paletteDeclarations(indent: string): string {
  return Object.entries(PALETTE)
    .map(([name, value]) => `${indent}${name}: ${value};`)
    .join("\n");
}

export function paletteToCss(): string {
  return `:root {\n${paletteDeclarations("  ")}\n}\n`;
}

export function paletteToJson(): string {
  return `${JSON.stringify(resolvePalette(), null, 2)}\n`;
}
