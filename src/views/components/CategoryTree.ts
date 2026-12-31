import { CategoryWithPath } from "../../models/Category";

export interface CategoryTreeNode {
  category: CategoryWithPath;
  depth: number;
  categoryId: string;
  parentId?: string;
  isParent: boolean;
  isChild: boolean;
  parentAttr: string;
}

// Parents are visited before their children; a category whose total (children included) is zero is skipped.
export function walkCategoryTree(
  categoryTree: CategoryWithPath[],
  totalOf: (category: CategoryWithPath) => number,
  visit: (node: CategoryTreeNode) => void,
  depth: number = 0,
  parentId?: string,
): void {
  for (const category of categoryTree) {
    if (totalOf(category) === 0) continue;

    const categoryId = `cat-${category.id}`;
    const children = category.children ?? [];
    visit({
      category,
      depth,
      categoryId,
      parentId,
      isParent: children.length > 0,
      isChild: !!parentId,
      parentAttr: parentId ? `data-parent-id="${parentId}"` : "",
    });
    walkCategoryTree(children, totalOf, visit, depth + 1, categoryId);
  }
}
