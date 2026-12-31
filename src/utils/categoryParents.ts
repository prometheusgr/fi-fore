import { REQUIRED_CATEGORIES, type Category } from "../models/Category";

const isRoot = (name: string): boolean => REQUIRED_CATEGORIES.some((root) => root.toLowerCase() === name.trim().toLowerCase());

/** Each category's ancestor just below Income or Expense; under any other top-level category, that one (#2697) */
export function expenseParents(categories: Pick<Category, "id" | "name" | "parent_id">[]): Map<string, string> {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const parents = new Map<string, string>();
  for (const category of categories) {
    const chain = [category];
    for (let up = byId.get(category.parent_id ?? -1); up && !chain.includes(up); up = byId.get(up.parent_id ?? -1)) chain.push(up);
    const top = chain[chain.length - 1];
    parents.set(category.name, chain.length > 1 && isRoot(top.name) ? chain[chain.length - 2].name : top.name);
  }
  return parents;
}
