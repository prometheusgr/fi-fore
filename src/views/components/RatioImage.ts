import type { HomeRatio } from "../../services/HomeService";
import { formatMonthDisplay, monthPhase } from "../../utils/dateUtils";
import { bucketKey } from "../../models/Bucket";
import { escapeHtml } from "../BaseView";
import { bucketColor } from "./BucketColor";
import { createModal } from "./Modal";
import { partsOf } from "./RatioBar";
import { ratioAxisTop } from "./RatioColumns";

// Shares, period and standard only: an amount beside a share reveals income (#1898).
export const RATIO_IMAGE_FIELDS = ["period", "basis", "buckets", "wordmark", "url"] as const;

// The common link-preview size, so the image reads the same wherever it is posted, whatever the window.
export const RATIO_IMAGE_SIZE = { width: 1200, height: 630 } as const;

export const RATIO_IMAGE_NOTE = "This shows your household's ratio; check with whoever shares it.";

const RATIO_IMAGE_MODAL_ID = "ratio-image-modal";

const STANDARD: Record<string, { name: string; standard: number }> = {
  needs: { name: "Needs", standard: 50 },
  wants: { name: "Wants", standard: 30 },
  savings: { name: "Savings", standard: 20 },
};

export interface RatioImageBucket {
  name: string;
  share: number;
  standard: number;
}

export interface RatioImageData {
  period: string;
  basis: string;
  buckets: RatioImageBucket[];
  wordmark: string;
  url: string;
}

export type RatioImageOp =
  | { kind: "rect"; x: number; y: number; w: number; h: number; fill: string }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string; width: number }
  | { kind: "text"; x: number; y: number; text: string; size: number; weight: number; fill: string; align: "left" | "center" | "right" };

export interface RatioImageDrawing {
  width: number;
  height: number;
  ops: RatioImageOp[];
}

function basisOf(ratio: HomeRatio): string {
  if (ratio.currentBlendsPlan) return "Spent so far + plan and typical spending still to come";
  return monthPhase(ratio.month) === "past" ? "Spent" : "Spent so far";
}

function standardBuckets(ratio: HomeRatio): RatioImageBucket[] {
  const shares = new Map((ratio.current?.ratios ?? []).map((bucket) => [bucketKey(bucket.categoryName), partsOf(bucket).share]));
  return Object.entries(STANDARD)
    .filter(([key]) => shares.has(key))
    .map(([key, { name, standard }]) => ({ name, share: shares.get(key)!, standard }));
}

/** The image's whole content, built field by field so nothing else can reach it */
export function buildRatioImageData(ratio: HomeRatio): RatioImageData | null {
  if (!ratio.ruleActive || !ratio.current) return null;
  const buckets = standardBuckets(ratio);
  if (buckets.length === 0) return null;
  return { period: formatMonthDisplay(ratio.month, "long"), basis: basisOf(ratio), buckets, wordmark: "fi-fore", url: "fi-fore.com" };
}

const PAD = 80;
const PLOT_TOP = 200;
const BASELINE = 440;
const COLUMN_WIDTH = 140;
const TARGET_WIDTH = 220;
const FOOTER_RULE = 556;
const FOOTER_TEXT = 600;
const TEXT = "var(--text-color)";
const MUTED = "var(--muted-color)";
const RULE = "var(--border-color)";

function text(x: number, y: number, value: string, size: number, weight: number, fill: string, align: "left" | "center" | "right" = "center"): RatioImageOp {
  return { kind: "text", x, y, text: value, size, weight, fill, align };
}

function line(x1: number, x2: number, y: number, stroke: string, width: number): RatioImageOp {
  return { kind: "line", x1, y1: y, x2, y2: y, stroke, width };
}

function bucketOps(bucket: RatioImageBucket, center: number, top: number): RatioImageOp[] {
  const plot = BASELINE - PLOT_TOP;
  const height = Math.round((Math.max(0, bucket.share) / top) * plot);
  const target = BASELINE - Math.round((bucket.standard / top) * plot);
  return [
    { kind: "rect", x: center - COLUMN_WIDTH / 2, y: BASELINE - height, w: COLUMN_WIDTH, h: height, fill: bucketColor(bucket.name) },
    line(center - TARGET_WIDTH / 2, center + TARGET_WIDTH / 2, target, TEXT, 4),
    text(center, Math.min(BASELINE - height, target) - 12, `${bucket.share}%`, 40, 700, TEXT),
    text(center, 482, bucket.name, 30, 700, TEXT),
    text(center, 516, `standard ${bucket.standard}%`, 24, 400, MUTED),
  ];
}

/** Every mark on the image at its fixed size, in palette tokens the browser resolves when it paints */
export function layoutRatioImage(data: RatioImageData): RatioImageDrawing {
  const { width, height } = RATIO_IMAGE_SIZE;
  const top = ratioAxisTop(data.buckets.flatMap((bucket) => [bucket.share, bucket.standard]));
  const slot = (width - PAD * 2) / data.buckets.length;
  const columns = data.buckets.flatMap((bucket, i) => bucketOps(bucket, Math.round(PAD + slot * (i + 0.5)), top));
  return {
    width,
    height,
    ops: [
      { kind: "rect", x: 0, y: 0, w: width, h: height, fill: "var(--card-bg)" },
      text(PAD, 96, `Ratio · ${data.period}`, 44, 700, TEXT, "left"),
      text(PAD, 140, `${data.basis}, against the 50/30/20 standard`, 26, 400, MUTED, "left"),
      line(PAD, width - PAD, BASELINE, RULE, 2),
      ...columns,
      line(PAD, width - PAD, FOOTER_RULE, RULE, 2),
      text(PAD, FOOTER_TEXT, data.wordmark, 30, 700, TEXT, "left"),
      text(width - PAD, FOOTER_TEXT, data.url, 26, 400, MUTED, "right"),
    ],
  };
}

/** The image in words, for the preview's alt text */
export function ratioImageAlt(data: RatioImageData): string {
  const shares = data.buckets.map((bucket) => `${bucket.name} ${bucket.share}%, standard ${bucket.standard}%`).join("; ");
  return `Ratio · ${data.period}, ${data.basis.charAt(0).toLowerCase()}${data.basis.slice(1)}: ${shares}. ${data.wordmark}, ${data.url}`;
}

function renderDialog(alt: string): string {
  return createModal({
    id: RATIO_IMAGE_MODAL_ID,
    title: "Save as image",
    titleId: `${RATIO_IMAGE_MODAL_ID}-title`,
    content: `
      <img class="ratio-image-preview" data-testid="ratio-image-preview" alt="${escapeHtml(alt)}" width="${RATIO_IMAGE_SIZE.width}" height="${RATIO_IMAGE_SIZE.height}">
      <p class="ratio-image-note">${escapeHtml(RATIO_IMAGE_NOTE)}</p>
      <p class="ratio-image-status" role="status" data-testid="ratio-image-status"></p>`,
    showCloseButton: true,
    cancelButtonText: "Close",
    cancelAttributes: { "data-action": "close-ratio-image" },
    submitButtonText: "Save",
    submitAttributes: { "data-action": "save-ratio-image", "data-testid": "ratio-image-save" },
    actionsNote: `<button type="button" class="btn btn-secondary" data-action="copy-ratio-image" data-testid="ratio-image-copy">Copy</button>`,
    size: "medium",
    attributes: { role: "dialog", "aria-modal": "true", "aria-labelledby": `${RATIO_IMAGE_MODAL_ID}-title`, "data-testid": RATIO_IMAGE_MODAL_ID },
  });
}

/** The card's menu holding Save as image, and its preview dialog; drawn and saved in the browser by public/ratio-image-controller.js and public/overflow-menu.js (#2381, #2394) */
export function renderRatioImageControls(ratio: HomeRatio): string {
  const data = buildRatioImageData(ratio);
  if (!data) return "";
  const drawing = escapeHtml(JSON.stringify(layoutRatioImage(data)));
  const filename = `fi-fore-ratio-${ratio.month}.png`;
  return `
    <div class="ratio-image" data-controller="ratio-image">
      <div class="ratio-menu" data-overflow-menu data-testid="ratio-menu"><button type="button" class="ratio-menu-toggle" aria-label="More for the ratio" title="More for the ratio" aria-haspopup="menu" aria-expanded="false" data-testid="ratio-menu-toggle"><span aria-hidden="true">⋯</span></button>
        <div class="ratio-menu-list" role="menu" hidden>
          <button type="button" class="ratio-menu-item ratio-image-open" role="menuitem" data-action="open-ratio-image" data-testid="ratio-image-open" aria-haspopup="dialog" aria-controls="${RATIO_IMAGE_MODAL_ID}" data-filename="${escapeHtml(filename)}" data-drawing="${drawing}">Save as image</button>
        </div>
      </div>
      ${renderDialog(ratioImageAlt(data))}
    </div>`;
}

export function getRatioImageStyles(): string {
  return `
    .ratio-image { flex: none; }
    .ratio-menu { position: relative; }
    .ratio-menu-toggle { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 8px; color: var(--text-muted); font-size: 1.25rem; line-height: 1; cursor: pointer; padding: 0; border: 0; background: none; }
    .ratio-menu-toggle:hover, .ratio-menu-toggle[aria-expanded="true"] { background: var(--surface-sunken); color: var(--text); }
    .ratio-menu-toggle:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: 2px; }
    .ratio-menu-list { position: absolute; right: 0; top: calc(100% + 4px); z-index: 20; min-width: 11rem; padding: 4px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; box-shadow: var(--card-shadow); }
    .ratio-menu-list[hidden] { display: none; }
    .ratio-menu-item { display: block; width: 100%; padding: 8px 12px; border: 0; border-radius: 6px; background: none; font: inherit; color: var(--text); text-align: left; cursor: pointer; }
    .ratio-menu-item:hover, .ratio-menu-item:focus-visible { background: var(--accent-tint); }
    @media (max-width: 767px) { .ratio-menu-toggle { width: 44px; height: 44px; } .ratio-menu-item { min-height: 44px; } }
    .ratio-image-preview { display: block; width: 100%; height: auto; border: 1px solid var(--border-color); border-radius: var(--card-radius); }
    .ratio-image-note { margin: var(--space-2) 0 0; color: var(--muted-color); font-size: var(--text-sm); }
    .ratio-image-status { margin: var(--space-1) 0 0; min-height: 1.2em; font-size: var(--text-sm); }
  `;
}
