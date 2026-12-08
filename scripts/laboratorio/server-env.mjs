import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const literal = (node) => ts.isStringLiteralLike(node) ? node.text
  : node.kind === ts.SyntaxKind.TrueKeyword ? true
  : node.kind === ts.SyntaxKind.FalseKeyword ? false : null;
// Dos sitios de inyección en el build fijado por el lockfile.
export const expectedEnvBlocks = 2;
const publicValues = new Map(Object.entries({
  ASSETS_PREFIX: (node) => ts.isVoidExpression(node) && ts.isNumericLiteral(unwrap(node.expression))
    && unwrap(node.expression).text === "0",
  BASE_URL: (node) => literal(node) === "/",
  DEV: (node) => literal(node) === false,
  MODE: (node) => literal(node) === "production",
  PROD: (node) => literal(node) === true,
  SITE: (node) => literal(node) === "https://laboratorio.vet24cr.com",
  SSR: (node) => literal(node) === true,
  PUBLIC_VET24_LAB: (node) => literal(node) === true,
  PUBLIC_VET24_LAB_SHA: (node) => typeof literal(node) === "string"
    && /^(?:[a-f0-9]{40}|unknown)$/.test(literal(node)),
  PUBLIC_VET24_LAB_DIRTY: (node) => typeof literal(node) === "boolean",
}));

function unwrap(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function key(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return literal(unwrap(name.expression));
  return null;
}

function isObjectAssign(node) {
  const callee = unwrap(node.expression);
  return (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))
    && ts.isIdentifier(unwrap(callee.expression)) && unwrap(callee.expression).text === "Object"
    && (ts.isPropertyAccessExpression(callee) ? callee.name.text : literal(unwrap(callee.argumentExpression))) === "assign";
}

export function checkServerEnv(server, commit) {
  const problems = [];
  let blocks = 0;
  for (const entry of readdirSync(server, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:mjs|cjs|js)$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    const source = ts.createSourceFile("bundle.js", readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const file = /^[a-z0-9_.-]+$/i.test(entry.name) ? entry.name : "bundle.js";
    const report = (code, pos) => {
      const { line, character } = source.getLineAndCharacterOfPosition(pos);
      problems.push(code + " " + file + ":" + (line + 1) + ":" + (character + 1));
    };
    for (const error of source.parseDiagnostics) report("LAB_ENV_PARSE", error.start ?? 0);

    function visit(node) {
      if (ts.isObjectLiteralExpression(node)) {
        const keys = node.properties.map((property) => key(property.name));
        const isEnv = keys.includes("ASSETS_PREFIX") || keys.includes("PUBLIC_VET24_LAB")
          || ["BASE_URL", "MODE", "PROD", "SSR"].filter((name) => keys.includes(name)).length >= 3;
        if (isEnv) {
          blocks++;
          let first = node;
          while (ts.isParenthesizedExpression(first.parent)) first = first.parent;
          const call = first.parent;
          if (!ts.isCallExpression(call) || !isObjectAssign(call)
              || call.arguments.length !== 2 || call.arguments[0] !== first) {
            report("LAB_ENV_SHAPE", node.getStart(source));
          } else {
            const inherited = unwrap(call.arguments[1]);
            if (!ts.isObjectLiteralExpression(inherited) || inherited.properties.length !== 0) {
              report("LAB_ENV_INHERITED", inherited.getStart(source));
            }
          }
          const seen = new Set();
          node.properties.forEach((property, index) => {
            const name = keys[index];
            const validate = publicValues.get(name);
            if (!ts.isPropertyAssignment(property) || !validate || seen.has(name)
                || !validate(unwrap(property.initializer))) report("LAB_ENV_PROPERTY", property.getStart(source));
            if (commit && ts.isPropertyAssignment(property) && (
              (name === "PUBLIC_VET24_LAB_SHA" && literal(unwrap(property.initializer)) !== commit)
              || (name === "PUBLIC_VET24_LAB_DIRTY" && literal(unwrap(property.initializer)) !== false))) {
              report("LAB_ENV_COMMIT", property.getStart(source));
            }
            seen.add(name);
          });
          if (commit && [...publicValues.keys()].some((name) => !seen.has(name))) {
            report("LAB_ENV_INCOMPLETE", node.getStart(source));
          }
        }
      }
      if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
          && ts.isMetaProperty(unwrap(node.expression)) && unwrap(node.expression).keywordToken === ts.SyntaxKind.ImportKeyword
          && (ts.isPropertyAccessExpression(node) ? node.name.text : literal(unwrap(node.argumentExpression))) === "env") {
        report("LAB_ENV_UNRESOLVED", node.getStart(source));
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { blocks, problems };
}
