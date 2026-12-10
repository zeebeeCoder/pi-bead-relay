import { readFile } from "node:fs/promises";
import { parse } from "acorn";
import { simple } from "acorn-walk";

function isReviewBoundary(node) {
  switch (node.type) {
    case "ExportNamedDeclaration":
    case "ExportDefaultDeclaration":
      return node.declaration && isReviewBoundary(node.declaration);
    case "FunctionDeclaration":
      return true;
    case "VariableDeclaration":
      return node.declarations.some(({ init }) =>
        ["ArrowFunctionExpression", "FunctionExpression"].includes(init?.type),
      );
    case "ExpressionStatement": {
      const call = node.expression;
      const member = call.callee;
      return (
        call.type === "CallExpression" &&
        member.type === "MemberExpression" &&
        !member.computed &&
        member.object.type === "Identifier" &&
        member.object.name === "pi" &&
        ["on", "registerTool"].includes(member.property.name)
      );
    }
    default:
      return false;
  }
}

function check(source, file) {
  const tree = parse(source, {
    ecmaVersion: "latest",
    sourceType: file.endsWith(".cjs") ? "script" : "module",
    allowReturnOutsideFunction: file.endsWith(".cjs"),
    locations: true,
  });

  function visitSiblings({ body }) {
    for (let i = 1; i < body.length; i++) {
      const prev = body[i - 1];
      const next = body[i];
      if (!isReviewBoundary(prev) && !isReviewBoundary(next)) continue;

      // Between sibling statements there is only trivia. A blank line inside
      // a block comment is not a blank line separating two statements.
      const gap = source
        .slice(prev.end, next.start)
        .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, "#");
      if (!/\n[^\S\n]*\n/.test(gap)) {
        console.error(
          `${file}:${next.loc.start.line}: add a blank line between these sibling statements (keep documentation with its function).`,
        );
        process.exitCode = 1;
      }
    }
  }

  simple(tree, { Program: visitSiblings, BlockStatement: visitSiblings });
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: npm run check:structure -- <changed JS files>");
  process.exitCode = 1;
}
for (const file of files) {
  try {
    check(await readFile(file, "utf8"), file);
  } catch (error) {
    console.error(`${file}: ${error.message}`);
    process.exitCode = 1;
  }
}
