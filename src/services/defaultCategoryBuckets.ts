import type { DefaultBucket } from "../models/Bucket";

export { FALLBACK_BUCKET, bucketKey, bucketRank, type DefaultBucket } from "../models/Bucket";

export const SAVINGS_BUCKET = "Savings";

// The seed colors equal the palette's --needs/--wants/--savings; migration 089 rewrote older seeds to them.
export const NEEDS_BUCKET_COLOR = "#225c60";
export const WANTS_BUCKET_COLOR = "#65398f";
export const SAVINGS_BUCKET_COLOR = "#b55386";

interface StarterLeaf {
  name: string;
  bucket: DefaultBucket;
}

interface StarterParent {
  name: string;
  children: StarterLeaf[];
}

const needs = (name: string): StarterLeaf => ({ name, bucket: "Needs" });
const wants = (name: string): StarterLeaf => ({ name, bucket: "Wants" });
const savings = (name: string): StarterLeaf => ({ name, bucket: "Savings" });

// The starter hierarchy of docs/STARTER_CATEGORIES.md: one list for seeding a new household (#757)
// and the import-time defaults (#272). Names are unique across the tree, as the categories table requires.
const STARTER_TREE: readonly (StarterParent | StarterLeaf)[] = [
  {
    name: "Home",
    children: [
      needs("Home Mortgage"),
      needs("Rent"),
      needs("Home Maintenance"),
      needs("Home Insurance"),
      needs("Utilities"),
      needs("HOA"),
      wants("Home Improvement"),
    ],
  },
  { name: "Food", children: [needs("Groceries"), wants("Restaurants"), wants("Meal Delivery")] },
  {
    name: "Medical",
    children: [needs("Prescriptions"), needs("Health Insurance"), needs("Medical Care")],
  },
  { name: "Entertainment", children: [wants("Hobbies"), wants("Media")] },
  { name: "Transportation", children: [needs("Automotive"), needs("Gasoline/Fuel")] },
  { name: "Family", children: [needs("Childcare"), needs("Education")] },
  {
    name: "Shopping",
    children: [wants("Clothing/Shoes"), wants("Electronics"), wants("Gifts")],
  },
  {
    name: "Bills & Subscriptions",
    children: [needs("Telephone"), wants("Dues & Subscriptions"), wants("Online Services")],
  },
  needs("Insurance"),
  needs("Loans"),
  needs("Taxes"),
  wants("Personal Care"),
  wants("Travel"),
  wants("Services"),
  wants("Charitable Giving"),
  savings("Investments"),
  savings("Retirement Contributions"),
  savings("Savings"),
];

// Bumped when a release changes the starter tree; 1 is the flat list of 0.9.1.
export const STARTER_DEFAULTS_VERSION = 2;

// user_preferences key holding the version a household was seeded at or last resolved the offer for.
export const STARTER_DEFAULTS_VERSION_KEY = "starter_defaults_version";

export type StarterChange =
  | { version: number; kind: "rename"; from: string; to: string; parent: string }
  | { version: number; kind: "move"; name: string; parent: string }
  | { version: number; kind: "add"; name: string; parent: string | null };

const rename = (from: string, to: string, parent: string): StarterChange => ({ version: 2, kind: "rename", from, to, parent });
const move = (name: string, parent: string): StarterChange => ({ version: 2, kind: "move", name, parent });
const add = (name: string, parent: string | null): StarterChange => ({ version: 2, kind: "add", name, parent });

// What each version changed from the one before. A rename reads as a delete plus an add in a tree diff, so it is explicit.
// Child/Dependent renames onto the existing Childcare: the offer skips it, as it never merges categories.
export const STARTER_CHANGES: readonly StarterChange[] = [
  rename("Mortgages", "Home Mortgage", "Home"),
  rename("Healthcare/Medical", "Medical Care", "Medical"),
  rename("Child/Dependent", "Childcare", "Family"),
  ...["Rent", "Home Maintenance", "Utilities", "Home Improvement"].map((name) => move(name, "Home")),
  ...["Groceries", "Restaurants"].map((name) => move(name, "Food")),
  move("Hobbies", "Entertainment"),
  ...["Automotive", "Gasoline/Fuel"].map((name) => move(name, "Transportation")),
  ...["Childcare", "Education"].map((name) => move(name, "Family")),
  ...["Clothing/Shoes", "Electronics", "Gifts"].map((name) => move(name, "Shopping")),
  ...["Telephone", "Dues & Subscriptions", "Online Services"].map((name) => move(name, "Bills & Subscriptions")),
  add("HOA", "Home"),
  add("Home Insurance", "Home"),
  add("Meal Delivery", "Food"),
  add("Prescriptions", "Medical"),
  add("Health Insurance", "Medical"),
  add("Media", "Entertainment"),
  add("Services", null),
];

// The parents a version introduces. Any other parent a change names already existed, so a household that removed it is not given it back.
export const STARTER_NEW_PARENTS: Readonly<Record<number, readonly string[]>> = {
  2: ["Home", "Food", "Medical", "Transportation", "Family", "Shopping", "Bills & Subscriptions"],
};

// Banks send their own names; an unambiguous one files under the starter leaf (a name with several plausible leaves has no entry).
const STARTER_ALIASES = new Map<string, string>([
  ["mortgages", "Home Mortgage"],
  ["healthcare/medical", "Medical Care"],
  ["child/dependent", "Childcare"],
]);

export interface StarterCategory {
  name: string;
  parent: string | null;
  // A parent has one only when all its children share it; a mixed parent has none.
  bucket: DefaultBucket | null;
}

function sharedBucket(children: StarterLeaf[]): DefaultBucket | null {
  const first = children[0].bucket;
  return children.every((child) => child.bucket === first) ? first : null;
}

// Parents precede their children, in tree order, so sort_order can follow position.
export function starterCategories(): StarterCategory[] {
  return STARTER_TREE.flatMap((node): StarterCategory[] =>
    "children" in node
      ? [
          { name: node.name, parent: null, bucket: sharedBucket(node.children) },
          ...node.children.map(({ name, bucket }) => ({ name, parent: node.name, bucket })),
        ]
      : [{ name: node.name, parent: null, bucket: node.bucket }],
  );
}

// Every seeded category with a bucket; derived, so the lists cannot drift.
export function starterBuckets(): { name: string; bucket: DefaultBucket }[] {
  return starterCategories().flatMap(({ name, bucket }) => (bucket ? [{ name, bucket }] : []));
}

const BUCKET_BY_NAME = new Map<string, DefaultBucket>(
  starterBuckets().map(({ name, bucket }) => [name.toLowerCase(), bucket]),
);

export function defaultBucketFor(categoryName: string): DefaultBucket | null {
  return BUCKET_BY_NAME.get(categoryName.trim().toLowerCase()) ?? null;
}

export function starterAliasTarget(categoryName: string): string | null {
  return STARTER_ALIASES.get(categoryName.trim().toLowerCase()) ?? null;
}
