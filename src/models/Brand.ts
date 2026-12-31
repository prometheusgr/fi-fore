/** The product tagline, decided in docs/BRAND.md; one copy for first run and About. */
export const TAGLINE = "Your money plan for tomorrow, checked against today.";

/** The descriptor from docs/BRAND.md: explains the ratio where it is first met. */
export const DESCRIPTOR = "Needs, wants, savings: your 50/30/20 split, on the plan and the actuals.";

// Fixed, not the clock: the line changes only when someone decides it does.
export const COPYRIGHT = "© 2026 fi-fore";

export interface BrandValueProof {
  label: string;
  href: string;
}

export interface BrandValue {
  name: string;
  means: string;
  proof: BrandValueProof | null;
}

const WHAT_LEAVES = "/api/what-leaves";

/** The seven values from PRODUCT.md > Values; a null proof means no screen proves it yet. */
export const BRAND_VALUES: readonly BrandValue[] = [
  { name: "Your data, your machine", means: "Your money data lives on your own computer. A copy goes anywhere else only when your household chooses it, and the app says where that copy is.", proof: { label: "What leaves this machine", href: WHAT_LEAVES } },
  { name: "Facts, not prescriptions", means: "fi-fore holds your plan to a clear standard and tells you plainly where you stand against it. What to change, if anything, is your household's call, not ours.", proof: { label: "Budget rules", href: "/budget-rules/config" } },
  { name: "Honest labels", means: "We say plainly where your data can end up. On desktop and self-host it never reaches us, so there is nothing for us to read. We don't build or plan anything around collecting your data. Services we rely on, like GitHub or your bank-data provider, keep records of their own; we name them rather than pretend they don't exist.", proof: { label: "Who can read your money", href: WHAT_LEAVES } },
  { name: "The free core is the product", means: "The free app is the whole plan-and-check loop, not a trial or a teaser to sell you an upgrade. No screen, feature or report is held back behind a payment. If we charge for anything later, it is convenience you could do yourself, like managed backups or hosting.", proof: null },
  { name: "Leaving is trivial", means: "Your data is one plain SQLite file. Save it, open it with any SQLite tool, or move it to another computer, with no export request and no lock-in.", proof: { label: "Backup & Restore", href: "/api/backup" } },
  { name: "Open by default", means: "Trust comes from being able to read the code, not from our promises. The source will be published under the AGPL-3.0 license, so anyone can inspect what fi-fore does with your data.", proof: { label: "License and source", href: "#about-license" } },
  { name: "We ask, we don't watch", means: "We learn what to build only from what households choose to tell us: opt-in sharing, interviews and issues. We never track or count people who didn't agree, not in the app and not on this site.", proof: { label: "Ask us", href: "#ask-us" } },
];
