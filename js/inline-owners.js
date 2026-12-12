import { parse as parseScript } from '../vendor/acorn-8.17.0.mjs';
import { identifier } from './identity.js';

// Keep decimal digits separate from strings so numeric addition cannot
// become concatenation. Never coerce an unresolved expression to text.
function staticValue(node, scope) {
  if (node?.type === 'Identifier') return scope[node.name];
  if (node?.type === 'Literal') {
    if (typeof node.value === 'string') return node.value;
    if (/^\d[\d_]*n?$/.test(node.raw)) return { digits: node.raw.replace(/_|n$/g, '') };
  } else if (node?.type === 'AssignmentExpression' && node.operator === '=') {
    return staticValue(node.right, scope);
  } else if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = staticValue(node.left, scope);
    const right = staticValue(node.right, scope);
    if (left === undefined || right === undefined) return;
    if (typeof left === 'string' || typeof right === 'string') {
      return (left.digits ?? left) + (right.digits ?? right);
    }
  } else if (node?.type === 'TemplateLiteral') {
    let text = node.quasis[0].value.cooked;
    for (const [i, expression] of node.expressions.entries()) {
      const value = staticValue(expression, scope);
      if (value === undefined) return;
      text += (value.digits ?? value) + node.quasis[i + 1].value.cooked;
    }
    return text;
  }
}

function propertyName(node, scope) {
  const key = node.property ?? node.key;
  return !node.computed && key.type === 'Identifier' ? key.name : staticValue(key, scope);
}

function targetName(node, scope) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression') return propertyName(node, scope);
}

function objectCall(node, name, scope) {
  return node?.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' && node.callee.object.name === 'Object' &&
    targetName(node.callee, scope) === name;
}

function* propertyValues(object, name, scope) {
  if (object?.type === 'ObjectExpression') {
    for (const property of object.properties) {
      if (property.type === 'Property' && propertyName(property, scope) === name) {
        yield property.value;
      } else if (name === 'value' && property.type === 'SpreadElement') {
        yield* propertyValues(property.argument, name, scope);
      }
    }
  } else if (objectCall(object, 'assign', scope)) {
    // An Object.defineProperty descriptor may itself be assembled from
    // several source objects. Keep all evidence, including overwritten IDs.
    for (const argument of object.arguments) yield* propertyValues(argument, name, scope);
  } else {
    throw new Error('Cannot verify an account ID descriptor.');
  }
}

// A parameter or destructured binding hides any outer constant of that name.
function shadow(pattern, scope) {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier': scope[pattern.name] = undefined; break;
    case 'AssignmentPattern': shadow(pattern.left, scope); break;
    case 'RestElement': shadow(pattern.argument, scope); break;
    case 'ArrayPattern': for (const item of pattern.elements) shadow(item, scope); break;
    case 'ObjectPattern': for (const p of pattern.properties) shadow(p.value ?? p, scope); break;
  }
}

const blocks = new Set(['BlockStatement', 'StaticBlock', 'CatchClause', 'ForStatement',
  'ForInStatement', 'ForOfStatement', 'SwitchStatement']);

// Keep bindings local to this script. Walk the syntax tree iteratively and
// remember only immutable primitive values, never objects or function results.
function* scopedNodes(program) {
  const stack = [{ children: [program].values(), scope: Object.create(null) }];
  while (stack.length) {
    const frame = stack.at(-1);
    const { done, value: node } = frame.children.next();
    if (done) {
      stack.pop();
      continue;
    }
    let scope = frame.scope;
    if (Array.isArray(node)) {
      stack.push({ children: node.values(), scope });
      continue;
    }
    if (!node?.type) continue;
    if (blocks.has(node.type) || node.params) {
      scope = Object.create(scope);
      if (node.params) {
        shadow(node.id, scope);
        for (const param of node.params) shadow(param, scope);
      }
      if (node.type === 'CatchClause') shadow(node.param, scope);
    }
    if (node.type === 'VariableDeclaration') {
      for (const { id, init } of node.declarations) {
        shadow(id, scope);
        if (node.kind === 'const' && id.type === 'Identifier') {
          const value = staticValue(init, scope);
          // Avoid exponential expansion through repeated constant concatenation.
          if (typeof value !== 'string' || value.length <= program.end) scope[id.name] = value;
        }
      }
    }
    yield { node, scope };
    stack.push({ children: Object.values(node).values(), scope });
  }
}

// Parse the entire script without executing it. Acorn resolves identifier and
// string escapes and knows when a slash starts a regex, division or a comment.
export function readInlineOwners(text, sourceType, owners) {
  let program;
  try { program = parseScript(text, { ecmaVersion: 'latest', sourceType }); }
  catch {
    // Parser diagnostics can contain private source fragments.
    throw new Error('Cannot verify account IDs in an invalid inline script.');
  }
  function addOwner(expression, scope) {
    const value = staticValue(expression, scope);
    const id = identifier(value?.digits ?? value);
    if (!id) throw new Error('Cannot verify an account ID in an inline script.');
    owners.add(id);
  }
  for (const { node, scope } of scopedNodes(program)) {
    if (node.type === 'ObjectExpression') {
      // Includes each source passed to Object.assign, but excludes destructuring.
      for (const value of propertyValues(node, 'USER_ID', scope)) addOwner(value, scope);
    } else if (node.type === 'AssignmentExpression' && targetName(node.left, scope) === 'USER_ID') {
      if (node.operator !== '=') throw new Error('Cannot verify a compound account ID assignment.');
      addOwner(node.right, scope);
    } else if (node.type === 'VariableDeclarator' && node.init && targetName(node.id, scope) === 'USER_ID') {
      addOwner(node.init, scope);
    } else if (objectCall(node, 'defineProperty', scope) && staticValue(node.arguments[1], scope) === 'USER_ID') {
      const values = [...propertyValues(node.arguments[2], 'value', scope)];
      if (!values.length) throw new Error('Cannot verify an account ID descriptor.');
      for (const value of values) addOwner(value, scope);
    } else if (node.type === 'LabeledStatement' && node.label.name === 'USER_ID') {
      // A standalone {USER_ID:701} parses as a block containing a label.
      addOwner(node.body.expression ?? node.body, scope);
    }
  }
}
