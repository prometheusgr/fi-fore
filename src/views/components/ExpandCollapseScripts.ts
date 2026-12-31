/** ExpandCollapseScripts - Generates JavaScript for hierarchical expand/collapse functionality */

export interface ExpandCollapseConfig {
  /** CSS selector for parent rows (default: ".category-parent") */
  parentSelector?: string;

  /** Whether to include expand icon manipulation (default: true) */
  includeIcon?: boolean;

  /** Data attribute for category ID (default: "data-category-id") */
  categoryIdAttribute?: string;

  /** Data attribute for parent ID reference (default: "data-parent-id") */
  childDataAttribute?: string;
}

/** Generate JavaScript functions for expand/collapse functionality */
export function getExpandCollapseScripts(
  config: ExpandCollapseConfig = {},
): string {
  const {
    parentSelector = ".category-parent",
    includeIcon = true,
    categoryIdAttribute = "data-category-id",
    childDataAttribute = "data-parent-id",
  } = config;

  const iconManipulation = includeIcon
    ? `
          const icon = row.querySelector('.expand-icon');
          if (icon) {
            icon.classList.ICON_ACTION('collapsed');
          }`
    : "";

  return `
    <script>
      function toggleCategory(categoryId) {
        const row = document.querySelector('[${categoryIdAttribute}="' + categoryId + '"]');
        if (!row) return;

        row.classList.toggle('collapsed');
        const isCollapsed = row.classList.contains('collapsed');${iconManipulation.replace("ICON_ACTION", "toggle")}

        // Recursively toggle all descendants
        function toggleChildren(parentId, hide) {
          const children = document.querySelectorAll('[${childDataAttribute}="' + parentId + '"]');
          children.forEach(child => {
            if (hide) {
              child.classList.add('hidden');
              // If this child is also a parent, collapse it and hide its children recursively
              const childId = child.getAttribute('${categoryIdAttribute}');
              if (childId) {
                if (child.classList.contains('${parentSelector.replace(".", "")}')) {
                  child.classList.add('collapsed');${iconManipulation.replace("ICON_ACTION", "add")}
                }
                // Always recurse to hide all descendants
                toggleChildren(childId, true);
              }
            } else {
              child.classList.remove('hidden');
              // Don't auto-expand children, keep them collapsed if they were
            }
          });
        }

        toggleChildren(categoryId, isCollapsed);
      }

      function expandAllCategories() {
        // Get all parent category rows that are currently collapsed
        const parentRows = document.querySelectorAll('${parentSelector}.collapsed');
        parentRows.forEach(row => {
          row.classList.remove('collapsed');${iconManipulation.replace("ICON_ACTION", "remove")}
          const categoryId = row.getAttribute('${categoryIdAttribute}');
          if (categoryId) {
            // Show immediate children
            const children = document.querySelectorAll('[${childDataAttribute}="' + categoryId + '"]');
            children.forEach(child => {
              child.classList.remove('hidden');
            });
          }
        });
      }

      function collapseAllCategories() {
        // First, hide all child rows
        const childRows = document.querySelectorAll('[${childDataAttribute}]');
        childRows.forEach(child => {
          child.classList.add('hidden');
        });

        // Then collapse all parent rows
        const parentRows = document.querySelectorAll('${parentSelector}');
        parentRows.forEach(row => {
          row.classList.add('collapsed');${iconManipulation.replace("ICON_ACTION", "add")}
        });
      }
    </script>
  `;
}
