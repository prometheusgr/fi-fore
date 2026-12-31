// Core max-lines-per-function, minus view functions that only return a CSS string (#1652).
const { builtinRules } = require("eslint/use-at-your-own-risk");

const core = builtinRules.get("max-lines-per-function");
const STYLE_FUNCTION = /^(get|generate)\w*Styles$/;

function nameOf(node) {
  if (node.id) return node.id.name;
  const parent = node.parent;
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") return parent.id.name;
  if ((parent?.type === "MethodDefinition" || parent?.type === "Property") && parent.key.type === "Identifier") return parent.key.name;
  return "";
}

module.exports = {
  meta: { ...core.meta, docs: { description: "max-lines-per-function, skipping get*Styles/generate*Styles CSS functions" } },
  create(context) {
    const filtered = Object.create(context, {
      report: {
        value(descriptor) {
          if (!STYLE_FUNCTION.test(nameOf(descriptor.node))) context.report(descriptor);
        },
      },
    });
    return core.create(filtered);
  },
};
