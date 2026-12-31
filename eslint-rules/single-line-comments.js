// AGENTS.md › Clean Code Principles: a comment is one short line, only for a non-obvious WHY.
const TOOL_DIRECTIVE = /^\s*(eslint|istanbul|c8|global|@ts-|!)/;

module.exports = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: {
      multiLine:
        "Comments are one short line, only for a non-obvious WHY (AGENTS.md › Clean Code Principles). Shorten it or drop it.",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;

    function isOwnLine(comment) {
      const before = sourceCode.getTokenBefore(comment, { includeComments: true });
      return !before || before.loc.end.line < comment.loc.start.line;
    }

    return {
      Program() {
        let run = [];

        function report(first, last) {
          context.report({ loc: { start: first.loc.start, end: last.loc.end }, messageId: "multiLine" });
        }

        function endRun() {
          if (run.length > 1) report(run[0], run[run.length - 1]);
          run = [];
        }

        for (const comment of sourceCode.getAllComments()) {
          if (TOOL_DIRECTIVE.test(comment.value)) {
            endRun();
          } else if (comment.type === "Block") {
            endRun();
            if (comment.loc.start.line !== comment.loc.end.line) report(comment, comment);
          } else if (!isOwnLine(comment)) {
            endRun();
          } else {
            const previous = run[run.length - 1];
            if (previous && comment.loc.start.line === previous.loc.end.line + 1) run.push(comment);
            else {
              endRun();
              run = [comment];
            }
          }
        }
        endRun();
      },
    };
  },
};
