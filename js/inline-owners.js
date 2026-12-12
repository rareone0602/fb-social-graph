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

// Only unwrap references to functions and receivers. Write keys and values
// still have to pass the literal-only check, including inside sequences.
function unwrap(node) {
  while (node) {
    if (node.type === 'ChainExpression' || node.type === 'ParenthesizedExpression') node = node.expression;
    else if (node.type === 'SequenceExpression') node = node.expressions.at(-1);
    else break;
  }
  return node;
}

const writers = new Set([
  'Reflect.set', 'Reflect.defineProperty', 'Reflect.deleteProperty',
  'Object.defineProperty', 'Object.defineProperties', 'Object.assign', 'Object.fromEntries',
]);
const readKeys = new Map([
  ['Reflect.get', 1], ['Reflect.has', 1], ['Reflect.getOwnPropertyDescriptor', 1],
  ['Object.hasOwn', 1], ['Object.getOwnPropertyDescriptor', 1],
  ['hasOwnProperty', 0], ['propertyIsEnumerable', 0],
]);

const missingOrSpread = node => !node || node.type === 'SpreadElement';

function elements(node) {
  if (node?.type !== 'ArrayExpression' || node.elements.some(missingOrSpread)) unverifiable();
  return node.elements;
}

function argumentsFor(args, wrappers, consumed) {
  for (const wrapper of wrappers) {
    if (args.some(missingOrSpread)) return;
    if (wrapper === 'apply') {
      if (args[1]?.type !== 'ArrayExpression') return;
      args = args[1].elements;
    } else if (wrapper === 'call' || wrapper === 'bind') {
      args = args.slice(1);
    } else {
      // An immediately invoked bind may have supplied only a prefix.
      consumed.add(wrapper);
      if (wrapper.arguments.some(missingOrSpread)) return;
      args = wrapper.arguments.slice(1).concat(args);
    }
  }
  if (!args.some(missingOrSpread)) return args;
}

// Peel wrappers before checking arguments. Only a recognized method imposes
// restrictions on call/apply/bind, so unrelated functions remain ordinary JS.
function builtinCall(node, consumed) {
  let fn = unwrap(node.callee);
  let args = node.arguments;
  const wrappers = [];
  while (fn) {
    if (fn.type === 'CallExpression') {
      const bind = unwrap(fn.callee);
      if (bind.type !== 'MemberExpression' || propertyName(bind) !== 'bind') return;
      wrappers.push(fn);
      fn = unwrap(bind.object);
      continue;
    }
    if (fn.type !== 'MemberExpression') return;
    const receiver = unwrap(fn.object);
    const key = propertyName(fn);
    const name = receiver.type === 'MemberExpression' ? propertyName(receiver) : receiver.name;
    if (name === 'Reflect' && key === 'apply') {
      // Reflect.apply(fn, receiver, argv) has the same argument layout as
      // fn.apply(receiver, argv) once the first argument is removed.
      args = argumentsFor(args, wrappers, consumed) ?? unverifiable();
      fn = unwrap(args[0]);
      args = args.slice(1);
      wrappers.length = 0;
      wrappers.push('apply');
      continue;
    }
    if (key === 'call' || key === 'apply' || key === 'bind') {
      wrappers.push(key);
      fn = receiver;
      continue;
    }
    const method = name === 'Object' || name === 'Reflect' ? name + '.' + (key ?? unverifiable()) : key;
    if (!writers.has(method) && !readKeys.has(method)) return;
    args = argumentsFor(args, wrappers, consumed);
    if (args) return { method, args };
    if (writers.has(method)) unverifiable();
    return;
  }
}

function* entryFields(array) {
  for (const entry of elements(array)) {
    const [key, value] = elements(entry);
    yield [key, literalText(key) ?? unverifiable(), value];
  }
}

// Enumerate every literal source field, retaining overwritten keys. A nested
// assign contributes its target too, since the result is itself a source.
function* fields(node, consumed) {
  if (node?.type === 'ChainExpression') node = node.expression;
  if (node?.type === 'ObjectExpression') {
    for (const property of node.properties) {
      if (property.type === 'SpreadElement') yield* fields(property.argument, consumed);
      else yield [property.key, writeKey(property), property.value];
    }
  } else if (node?.type === 'CallExpression') {
    const call = builtinCall(node, consumed);
    consumed.add(node);
    if (call?.method === 'Object.assign') {
      for (const argument of call.args) yield* fields(argument, consumed);
    } else if (call?.method === 'Object.fromEntries') yield* entryFields(call.args[0]);
    else unverifiable();
  } else unverifiable();
}

const guardedContexts = new Set([
  'CallExpression', 'NewExpression', 'VariableDeclarator', 'ArrayExpression',
  'AssignmentExpression', 'AssignmentPattern', 'PropertyDefinition',
]);

function* nodes(program, verified) {
  const stack = [{ children: [program].values(), guarded: false }];
  while (stack.length) {
    const frame = stack.at(-1);
    const { done, value: node } = frame.children.next();
    if (done) stack.pop();
    else if (Array.isArray(node)) stack.push({ children: node.values(), guarded: frame.guarded });
    else if (node?.type) {
      // A verified key may itself be a concatenation or a conditional read.
      // Calls and arrays nested inside a read must still be checked.
      const guarded = guardedContexts.has(node.type) || (frame.guarded && !verified.has(node));
      yield { node, guarded };
      stack.push({ children: Object.values(node).values(), guarded });
    }
  }
}

// Acorn handles identifier escapes, strings, comments and regexes without
// executing the paste. Parser diagnostics can contain private source fragments.
export function readInlineOwners(text, sourceType, owners) {
  let program;
  try { program = parseScript(text, { ecmaVersion: 'latest', sourceType }); }
  catch { throw new Error('Cannot verify account IDs in an invalid inline script.'); }

  // Exempt only the exact key or value validated at its enclosing node.
  // Nested calls already handled as binds or field sources still have their
  // children visited, but must not be reinterpreted as independent writes.
  const verified = new WeakSet();
  const consumed = new WeakSet();

  function addOwner(expression) {
    const id = identifier(literalText(expression));
    if (!id) unverifiable();
    verified.add(expression);
    owners.add(id);
  }

  function checkField(key, name, value, descriptor = false) {
    verified.add(key);
    if (!isOwnerKey(name)) return;
    if (!descriptor) return addOwner(value);
    let found = false;
    for (const [, field, expression] of fields(value, consumed)) {
      if (field === 'get' || field === 'set') unverifiable();
      if (field === 'value') {
        addOwner(expression);
        found = true;
      }
    }
    if (!found) unverifiable();
  }

  function checkCall(node) {
    const call = builtinCall(node, consumed);
    if (!call) return;
    const { method, args } = call;
    if (readKeys.has(method)) {
      const key = args[readKeys.get(method)];
      if (key) verified.add(key);
    } else if (method === 'Object.fromEntries') {
      for (const field of entryFields(args[0])) checkField(...field);
    } else if (method === 'Object.defineProperties') {
      for (const field of fields(args[1], consumed)) checkField(...field, true);
    } else if (method === 'Object.assign') {
      for (const source of args.slice(1)) {
        for (const field of fields(source, consumed)) checkField(...field);
      }
    } else {
      const [, key, value] = args;
      const name = literalText(key) ?? unverifiable();
      if (method === 'Reflect.deleteProperty' && isOwnerKey(name)) unverifiable();
      checkField(key, name, value, method !== 'Reflect.set');
    }
  }

  for (const { node, guarded } of nodes(program, verified)) {
    switch (node.type) {
      case 'ObjectExpression':
        for (const property of node.properties) {
          if (property.type === 'Property' && !verified.has(property.key)) {
            checkField(property.key, writeKey(property), property.value);
          }
        }
        break;
      case 'PropertyDefinition':
      case 'MethodDefinition':
        checkField(node.key, writeKey(node), node.value);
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
      case 'CallExpression':
        if (!consumed.has(node)) checkCall(node);
        break;
      case 'MemberExpression':
        // Writes have already been checked at their enclosing assignment.
        if (node.computed) verified.add(node.property);
        break;
      case 'BinaryExpression':
        if (['in', '===', '!==', '==', '!='].includes(node.operator)) {
          verified.add(node.left);
          if (node.operator !== 'in') verified.add(node.right);
        } else if (node.operator === '+' && guarded && isOwnerKey(literal(node))) {
          unverifiable();
        }
        break;
      case 'Literal':
      case 'TemplateLiteral':
        // A loose key in a call, binding or array could feed an aliased writer.
        if (guarded && isOwnerKey(literal(node))) unverifiable();
        break;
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
