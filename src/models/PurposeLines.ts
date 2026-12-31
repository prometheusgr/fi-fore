// One line per Setup page and first-run screen: what the step does, what the household gets (#2298); Categories and Accounts open on their answer cards instead (#2477, #2469).
export const PURPOSE_LINES = {
  setup: "Everything you set once lives here, so your numbers stay right without more work.",
  "bank-connections": "See which banks fi-fore pulls from and fix one that stops, so new charges keep arriving on their own.",
  "bank-setup": "Save your bank's sign-in page once, so you can open it from fi-fore and download your charges there.",
  "budget-rules": "Choose how to split your money between needs, wants and savings, and fi-fore shows how close you are.",
  backup: "Save a copy of your data, so you can get it back if your computer breaks.",
  "labels": "Fix a misspelled label or remove one you do not use.",
  "label-report": "See what all the charges with one label cost, and download them to keep or to share.",
  "what-leaves": "See what fi-fore sends off this computer, so you know what stays here.",
  import: "Bring in your bank's transactions, so fi-fore can show what you really spent.",
  "plan-import": "Bring in the plan you keep in a spreadsheet, so fi-fore can show how your spending compares.",
  "how-it-works": "See how your plan and your bank's charges come together, so you know what to do each week.",
  about: "See which version you have, and tell us what is missing or broken.",
  "first-run-connect": "Link your bank so new charges show up here each day, with nothing to retype.",
  "first-run-upload": "See what you spent on Needs, Wants and Savings from any CSV your bank gives you, with no plan to set up first.",
  "first-run-mapping": "Check that each column was read right, so your dates and amounts come out right.",
  "first-run-ratio": "This is how your spending split between Needs, Wants and Savings in these months.",
} as const;

export type PurposeLineId = keyof typeof PURPOSE_LINES;
