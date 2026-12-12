import { parse as parseScript } from '../vendor/acorn-8.17.0.mjs';
import { identifier, isOwnerKey } from './identity.js';

function unverifiable() {
  throw new Error('Cannot verify an account ID in an inline script.');
}

const decimalInteger = /^(?:0|[1-9][\d_]*)n?$/;

// Never follow a binding, even a const. Only exact primitives can take part
// in a + expression, since even concatenation would stringify a rounded ID.
function literal(node) {
  if (node?.type === 'Literal') {
    if (typeof node.value === 'string') return node.value;
    if (decimalInteger.test(node.raw) &&
        (typeof node.value === 'bigint' || Number.isSafeInteger(node.value))) return node.value;
  } else if (node?.type === 'TemplateLiteral' && !node.expressions.length) {
    return node.quasis[0].value.cooked;
  } else if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = literal(node.left);
    const right = literal(node.right);
    if (left === undefined || right === undefined) return;
    if (typeof left === 'string' || typeof right === 'string') return left + right;
    if (typeof left === typeof right) {
      const sum = left + right;
      if (typeof sum === 'bigint' || Number.isSafeInteger(sum)) return sum;
    }
  }
}

function literalText(node) {
  // A standalone decimal token supplies its original digits at any precision.
  if (node?.type === 'Literal' && decimalInteger.test(node.raw)) return node.raw.replace(/_|n$/g, '');
  const value = literal(node);
  if (value !== undefined) return String(value);
}

// Bare property names are syntax, not variable references.
function propertyName(node) {
  const key = node.property ?? node.key;
  return !node.computed && key.name !== undefined ? key.name : literalText(key);
}

// An unresolved write key could hide an owner. Ordinary reads are allowed.
function writeKey(node) {
  return propertyName(node) ?? unverifiable();
}

function ownerTarget(node) {
  if (node?.type === 'ChainExpression') node = node.expression;
  // A for-in loop writes to its declaration even if a legacy var has an initializer.
  if (node?.type === 'VariableDeclaration') return node.declarations.some(decl => ownerTarget(decl.id));
  if (node?.type === 'Identifier') return isOwnerKey(node.name);
  if (node?.type === 'MemberExpression') return isOwnerKey(writeKey(node));
  return false;
}

function builtinMethod(node) {
  if (node?.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return;
  const { object } = node.callee;
  const name = object.type === 'MemberExpression' ? propertyName(object) : object.name;
  if (name === 'Object' || name === 'Reflect') return name + '.' + writeKey(node.callee);
}

function* descriptorValues(node) {
  if (node?.type === 'ObjectExpression') {
    for (const property of node.properties) {
      if (property.type === 'SpreadElement') {
        yield* descriptorValues(property.argument);
      } else {
        const key = writeKey(property);
        if (key === 'get' || key === 'set') unverifiable();
        if (key === 'value') yield property.value;
      }
    }
  } else if (builtinMethod(node) === 'Object.assign') {
    // Keep all evidence, including overwritten IDs.
    for (const argument of node.arguments) yield* descriptorValues(argument);
  } else unverifiable();
}

function* nodes(program) {
  const stack = [[program].values()];
  while (stack.length) {
    const { done, value } = stack.at(-1).next();
    if (done) stack.pop();
    else if (Array.isArray(value)) stack.push(value.values());
    else if (value?.type) {
      yield value;
      stack.push(Object.values(value).values());
    }
  }
}

// Acorn handles identifier escapes, strings, comments and regexes without
// executing the paste. Parser diagnostics can contain private source fragments.
export function readInlineOwners(text, sourceType, owners) {
  let program;
  try { program = parseScript(text, { ecmaVersion: 'latest', sourceType }); }
  catch { throw new Error('Cannot verify account IDs in an invalid inline script.'); }

  function addOwner(expression) {
    const id = identifier(literalText(expression));
    if (!id) unverifiable();
    owners.add(id);
  }

  for (const node of nodes(program)) {
    switch (node.type) {
      case 'ObjectExpression':
        // Also visits object literals passed to Object.assign.
        for (const property of node.properties) {
          if (property.type === 'Property' && isOwnerKey(writeKey(property))) addOwner(property.value);
        }
        break;
      case 'PropertyDefinition':
      case 'MethodDefinition':
        if (isOwnerKey(writeKey(node))) addOwner(node.value);
        break;
      case 'AssignmentExpression':
        if (ownerTarget(node.left)) {
          if (node.operator !== '=') unverifiable();
          addOwner(node.right);
        }
        break;
      case 'VariableDeclarator':
        if (ownerTarget(node.id)) addOwner(node.init);
        break;
      case 'LabeledStatement':
        // A standalone {USER_ID:701} parses as a block containing a label.
        if (isOwnerKey(node.label.name)) addOwner(node.body.expression);
        break;
      case 'CallExpression': {
        const method = builtinMethod(node);
        const define = method === 'Reflect.defineProperty' || method === 'Object.defineProperty';
        if (!define && method !== 'Reflect.set' && method !== 'Reflect.deleteProperty') break;
        const [, key, value] = node.arguments;
        if (node.arguments.some(arg => arg.type === 'SpreadElement')) unverifiable();
        if (!isOwnerKey(literalText(key) ?? unverifiable())) break;
        if (method === 'Reflect.deleteProperty') unverifiable();
        if (define) {
          const values = [...descriptorValues(value)];
          if (!values.length) unverifiable();
          for (const expression of values) addOwner(expression);
        } else addOwner(value);
        break;
      }
      // Patterns are visited at every depth. Check both the property being
      // unpacked and its destination, including aliases, defaults and rest.
      case 'ObjectPattern':
        for (const property of node.properties) {
          if (property.type === 'Property' &&
              (isOwnerKey(writeKey(property)) || ownerTarget(property.value))) unverifiable();
        }
        break;
      case 'ArrayPattern':
        if (node.elements.some(ownerTarget)) unverifiable();
        break;
      case 'RestElement':
      case 'UpdateExpression':
        if (ownerTarget(node.argument)) unverifiable();
        break;
      case 'UnaryExpression':
        if (node.operator === 'delete' && ownerTarget(node.argument)) unverifiable();
        break;
      case 'AssignmentPattern':
      case 'ForInStatement':
      case 'ForOfStatement':
        if (ownerTarget(node.left)) unverifiable();
        break;
      case 'CatchClause':
        if (ownerTarget(node.param)) unverifiable();
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (node.params.some(ownerTarget) || ownerTarget(node.id)) unverifiable();
        break;
      case 'ClassDeclaration':
      case 'ClassExpression':
        if (ownerTarget(node.id)) unverifiable();
        break;
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
        if (ownerTarget(node.local)) unverifiable();
        break;
    }
  }
}
