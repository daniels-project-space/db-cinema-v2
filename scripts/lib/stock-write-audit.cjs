const ts = require("typescript");

function analyseSource(filename, text) {
  const file = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const constructors = new Map();
  const entries = [];
  const writes = [];
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.endsWith("_generated/server")) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const item of bindings.elements) {
      const imported = (item.propertyName ?? item.name).text;
      if (imported === "mutation" || imported === "internalMutation") constructors.set(item.name.text, imported);
    }
  }
  const line = node => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || !initializer || !ts.isCallExpression(initializer) || !ts.isIdentifier(initializer.expression)) continue;
      const kind = constructors.get(initializer.expression.text);
      if (kind) entries.push({ name: declaration.name.text, kind, line: line(declaration), qualified: false });
    }
  }
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const method = ts.isPropertyAccessExpression(callee) ? callee.name.text :
        ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression) ? callee.argumentExpression.text : null;
      if (["insert", "patch", "replace", "delete"].includes(method)) writes.push({ method, line: line(node), target: callee.expression.getText(file) });
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { entries, writes };
}

module.exports = { analyseSource };
