/**
 * Shared analysis for the `webbpulse-perf` rules: which calls are requests,
 * which of those are reads, and which local functions a call reaches.
 *
 * @packageDocumentation
 */

/**
 * The settings key the rules read their configuration from.
 *
 * @type {string}
 */
export const SETTINGS_KEY = 'webbpulse-perf';

/**
 * Call patterns treated as requests by default: the global `fetch`, and the
 * request methods of an `@webbpulse/api-client` `ApiClient` or
 * `EnvelopeClient` held as `api`, `client` or any name ending in `Client`.
 *
 * @type {readonly string[]}
 */
export const DEFAULT_REQUEST_CALLEES = Object.freeze([
  'fetch',
  'window.fetch',
  'globalThis.fetch',
  'self.fetch',
  ...['request', 'get', 'post', 'put', 'patch', 'delete'].flatMap((method) => [
    `api.${method}`,
    `client.${method}`,
    `*Client.${method}`,
  ]),
]);

/**
 * Callee names treated as writes by default. A write is never reported: only
 * reads load data a page waits on.
 *
 * @type {readonly string[]}
 */
export const DEFAULT_WRITE_CALLEES = Object.freeze([
  'post',
  'put',
  'patch',
  'delete',
  'post*',
  'put*',
  'patch*',
  'delete*',
  'create*',
  'update*',
  'remove*',
  'save*',
  'set*',
  'add*',
  'send*',
  'submit*',
  'upsert*',
  'mark*',
  'archive*',
  'restore*',
  'move*',
  'track*',
  'upload*',
  'accept*',
  'approve*',
  'reject*',
  'cancel*',
  'confirm*',
  'verify*',
  'convert*',
  'join*',
  'leave*',
  'invite*',
  'revoke*',
  'resend*',
  'refresh*',
  'reset*',
  'enable*',
  'disable*',
  'toggle*',
  'assign*',
  'link*',
  'unlink*',
  'subscribe*',
  'unsubscribe*',
]);

/**
 * HTTP methods that only read.
 *
 * @type {ReadonlySet<string>}
 */
const READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * Node types that wrap an expression without changing its value.
 *
 * @type {ReadonlySet<string>}
 */
const TRANSPARENT_WRAPPERS = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
  'ChainExpression',
]);

/**
 * Node types that start a new function body.
 *
 * @type {ReadonlySet<string>}
 */
const FUNCTION_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
]);

/**
 * Promise methods that keep the request they are chained on.
 *
 * @type {ReadonlySet<string>}
 */
const PROMISE_CHAIN_METHODS = new Set(['then', 'catch', 'finally']);

/**
 * Hooks whose first argument is a function the component calls later.
 *
 * @type {ReadonlySet<string>}
 */
const CALLBACK_HOOKS = new Set(['useCallback', 'useEffectEvent']);

/**
 * @typedef {import('estree').Node} Node
 * @typedef {import('estree').CallExpression} CallExpression
 * @typedef {import('eslint').Rule.RuleContext} RuleContext
 * @typedef {import('eslint').Scope.Variable} Variable
 */

/**
 * A compiled callee pattern: one or two name segments, each a glob.
 *
 * @typedef {object} CalleePattern
 * @property {RegExp | null} object the receiver's last name, or null for a bare call.
 * @property {RegExp} name the called function or method name.
 */

/**
 * What a rule needs to classify calls in one file.
 *
 * @typedef {object} RequestMatcher
 * @property {(call: CallExpression) => boolean} isRequest true for a request call.
 * @property {(call: CallExpression) => boolean} isRead true for a request call that only reads.
 */

/**
 * Compiles one glob segment, where `*` matches any run of identifier
 * characters, into an anchored regular expression.
 *
 * @param {string} segment the glob segment.
 * @returns {RegExp} the compiled expression.
 */
function compileSegment(segment) {
  const escaped = segment
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\w$]*');
  return new RegExp(`^${escaped}$`);
}

/**
 * Compiles a callee pattern such as `fetch`, `apiClient.get` or `*Client.get`.
 *
 * @param {string} pattern the pattern text.
 * @returns {CalleePattern} the compiled pattern.
 * @throws {TypeError} when the pattern has more than two segments.
 */
function compilePattern(pattern) {
  const segments = pattern.split('.');
  if (segments.length === 1 && segments[0] !== '') {
    return { object: null, name: compileSegment(pattern) };
  }
  const [object, name] = segments;
  if (segments.length !== 2 || !object || !name) {
    throw new TypeError(
      `${SETTINGS_KEY}: callee pattern "${pattern}" must be "name" or "object.name".`
    );
  }
  return { object: compileSegment(object), name: compileSegment(name) };
}

/**
 * Reads one string-list setting, rejecting anything that is not a list of
 * strings.
 *
 * @param {unknown} settings the `webbpulse-perf` settings object.
 * @param {string} key the setting name.
 * @returns {string[]} the configured strings, empty when unset.
 * @throws {TypeError} when the setting is not an array of strings.
 */
function readStringList(settings, key) {
  if (typeof settings !== 'object' || settings === null) {
    return [];
  }
  const value = Object.getOwnPropertyDescriptor(settings, key)?.value;
  if (value === undefined) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === 'string')
  ) {
    throw new TypeError(`${SETTINGS_KEY}.${key} must be an array of strings.`);
  }
  return value;
}

/**
 * Strips the type assertions, non-null assertions and optional chains that
 * wrap an expression.
 *
 * @param {Node} node the expression.
 * @returns {Node} the expression inside the wrappers.
 */
export function unwrap(node) {
  let current = node;
  while (TRANSPARENT_WRAPPERS.has(current.type) && 'expression' in current) {
    current = current.expression;
  }
  return current;
}

/**
 * The name of a non-computed property key or member property.
 *
 * @param {Node} node the key or property.
 * @param {boolean} computed whether it is computed.
 * @returns {string | null} the name, or null when it has none.
 */
function staticName(node, computed) {
  if (!computed && node.type === 'Identifier') {
    return node.name;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return null;
}

/**
 * The last name of a call's receiver: `client` for `this.client.get()`,
 * `apiClient` for `apiClient.get()`.
 *
 * @param {Node} node the receiver expression.
 * @returns {string | null} the name, or null when it has none.
 */
function receiverName(node) {
  const inner = unwrap(node);
  if (inner.type === 'Identifier') {
    return inner.name;
  }
  if (inner.type === 'ThisExpression') {
    return 'this';
  }
  if (inner.type === 'MemberExpression') {
    return staticName(inner.property, inner.computed);
  }
  return null;
}

/**
 * The receiver and name a call is made through.
 *
 * @param {CallExpression} call the call.
 * @returns {{ object: string | null, name: string } | null} the callee's
 *   receiver name (null for a bare call) and name, or null when the callee
 *   has no static name.
 */
export function calleeParts(call) {
  const callee = unwrap(call.callee);
  if (callee.type === 'Identifier') {
    return { object: null, name: callee.name };
  }
  if (callee.type === 'MemberExpression') {
    const name = staticName(callee.property, callee.computed);
    if (name === null) {
      return null;
    }
    return { object: receiverName(callee.object) ?? '', name };
  }
  return null;
}

/**
 * Whether a call matches any of the patterns.
 *
 * @param {CallExpression} call the call.
 * @param {CalleePattern[]} patterns the compiled patterns.
 * @returns {boolean} true on a match.
 */
function matchesAny(call, patterns) {
  const parts = calleeParts(call);
  if (parts === null) {
    return false;
  }
  return patterns.some((pattern) =>
    pattern.object === null
      ? parts.object === null && pattern.name.test(parts.name)
      : parts.object !== null &&
        pattern.object.test(parts.object) &&
        pattern.name.test(parts.name)
  );
}

/**
 * The value of a `method` property in any object literal argument.
 *
 * @param {CallExpression} call the call.
 * @returns {Node | null} the method value, or null when no argument sets one.
 */
function methodOption(call) {
  for (const argument of call.arguments) {
    const inner = unwrap(argument);
    if (inner.type !== 'ObjectExpression') {
      continue;
    }
    for (const property of inner.properties) {
      if (
        property.type === 'Property' &&
        staticName(property.key, property.computed) === 'method'
      ) {
        return property.value;
      }
    }
  }
  return null;
}

/**
 * Whether a method value is a literal read method.
 *
 * @param {Node} node the method value.
 * @returns {boolean} true for a literal GET or HEAD.
 */
function isReadMethod(node) {
  const inner = unwrap(node);
  return (
    inner.type === 'Literal' &&
    typeof inner.value === 'string' &&
    READ_METHODS.has(inner.value.toUpperCase())
  );
}

/**
 * Builds the request matcher for a file from the rule context's settings.
 *
 * @param {RuleContext} context the rule context.
 * @returns {RequestMatcher} the matcher.
 * @throws {TypeError} when the settings are malformed.
 */
export function requestMatcher(context) {
  const settings = context.settings[SETTINGS_KEY];
  const requests = [
    ...DEFAULT_REQUEST_CALLEES,
    ...readStringList(settings, 'requestCallees'),
  ].map(compilePattern);
  const writes = [
    ...DEFAULT_WRITE_CALLEES,
    ...readStringList(settings, 'writeCallees'),
  ].map(compileSegment);

  /**
   * @param {CallExpression} call the call.
   * @returns {boolean} true for a request call.
   */
  const isRequest = (call) => matchesAny(call, requests);

  /**
   * @param {CallExpression} call the call.
   * @returns {boolean} true for a request call that only reads.
   */
  const isRead = (call) => {
    if (!isRequest(call)) {
      return false;
    }
    const parts = calleeParts(call);
    if (parts === null) {
      return false;
    }
    if (parts.name === 'request') {
      const [first] = call.arguments;
      if (first && unwrap(first).type === 'Literal') {
        return isReadMethod(first);
      }
    }
    if (writes.some((pattern) => pattern.test(parts.name))) {
      return false;
    }
    const method = methodOption(call);
    return method === null || isReadMethod(method);
  };

  return { isRequest, isRead };
}

/**
 * The request call an expression evaluates, looking through wrappers and
 * `.then`, `.catch` and `.finally` chains.
 *
 * @param {Node} node the expression.
 * @param {(call: CallExpression) => boolean} predicate which calls count.
 * @returns {CallExpression | null} the request call, or null.
 */
export function requestCallOf(node, predicate) {
  const inner = unwrap(node);
  if (inner.type !== 'CallExpression') {
    return null;
  }
  if (predicate(inner)) {
    return inner;
  }
  const callee = unwrap(inner.callee);
  if (
    callee.type === 'MemberExpression' &&
    PROMISE_CHAIN_METHODS.has(
      staticName(callee.property, callee.computed) ?? ''
    )
  ) {
    return requestCallOf(callee.object, predicate);
  }
  return null;
}

/**
 * The request call an expression awaits, looking through wrappers and member
 * access on the awaited value, so `(await get(path)).data` counts.
 *
 * @param {Node | null | undefined} node the expression.
 * @param {(call: CallExpression) => boolean} predicate which calls count.
 * @returns {CallExpression | null} the awaited request call, or null.
 */
export function awaitedRequestOf(node, predicate) {
  if (!node) {
    return null;
  }
  let current = unwrap(node);
  while (current.type === 'MemberExpression') {
    current = unwrap(current.object);
  }
  if (current.type !== 'AwaitExpression') {
    return null;
  }
  return requestCallOf(current.argument, predicate);
}

/**
 * Whether a node is a function.
 *
 * @param {Node} node the node.
 * @returns {boolean} true for a function declaration or expression.
 */
export function isFunction(node) {
  return FUNCTION_TYPES.has(node.type);
}

/**
 * The child nodes of a node, by the parser's visitor keys.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node the node.
 * @returns {Node[]} the children.
 */
export function childrenOf(context, node) {
  const keys = context.sourceCode.visitorKeys[node.type] ?? [];
  /** @type {Node[]} */
  const children = [];
  for (const key of keys) {
    const value = node[key];
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (
        typeof item === 'object' &&
        item !== null &&
        'type' in item &&
        typeof item.type === 'string'
      ) {
        children.push(item);
      }
    }
  }
  return children;
}

/**
 * Every identifier a node reads, skipping property names and object keys
 * that are not computed.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node the node.
 * @returns {Set<string>} the names.
 */
export function referencedNames(context, node) {
  /** @type {Set<string>} */
  const names = new Set();
  /**
   * @param {Node} current the node to visit.
   * @returns {void}
   */
  const visit = (current) => {
    if (current.type === 'Identifier') {
      names.add(current.name);
      return;
    }
    if (current.type === 'MemberExpression' && !current.computed) {
      visit(current.object);
      return;
    }
    if (current.type === 'Property' && !current.computed) {
      visit(current.value);
      return;
    }
    for (const child of childrenOf(context, current)) {
      visit(child);
    }
  };
  visit(node);
  return names;
}

/**
 * Every name a binding pattern declares.
 *
 * @param {Node} pattern the pattern.
 * @returns {string[]} the bound names.
 */
export function boundNames(pattern) {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        property.type === 'RestElement'
          ? boundNames(property.argument)
          : boundNames(property.value)
      );
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) =>
        element ? boundNames(element) : []
      );
    case 'RestElement':
      return boundNames(pattern.argument);
    case 'AssignmentPattern':
      return boundNames(pattern.left);
    default:
      return [];
  }
}

/**
 * Finds the variable a name refers to from a node's scope.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node a node in the scope to search from.
 * @param {string} name the name.
 * @returns {Variable | null} the variable, or null for a global or unknown name.
 */
export function findVariable(context, node, name) {
  /** @type {import('eslint').Scope.Scope | null} */
  let scope = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get(name);
    if (variable) {
      return variable;
    }
    scope = scope.upper;
  }
  return null;
}

/**
 * The local function an identifier names: a function declaration, or a
 * `const` holding a function or a `useCallback` of one.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node the identifier.
 * @returns {Node | null} the function, or null when it is not a local one.
 */
export function resolveLocalFunction(context, node) {
  const inner = unwrap(node);
  if (isFunction(inner)) {
    return inner;
  }
  if (inner.type !== 'Identifier') {
    return null;
  }
  const variable = findVariable(context, inner, inner.name);
  if (!variable || variable.defs.length !== 1) {
    return null;
  }
  const [definition] = variable.defs;
  if (!definition) {
    return null;
  }
  if (definition.type === 'FunctionName') {
    return definition.node;
  }
  if (
    definition.type !== 'Variable' ||
    definition.parent.kind !== 'const' ||
    !definition.node.init
  ) {
    return null;
  }
  const init = unwrap(definition.node.init);
  if (isFunction(init)) {
    return init;
  }
  if (init.type === 'CallExpression') {
    const parts = calleeParts(init);
    const [callback] = init.arguments;
    if (parts && CALLBACK_HOOKS.has(parts.name) && callback) {
      const fn = unwrap(callback);
      return isFunction(fn) ? fn : null;
    }
  }
  return null;
}

/**
 * The body of a function, for walking.
 *
 * @param {Node} fn the function.
 * @returns {Node | null} its body, or null when it has none.
 */
function functionBody(fn) {
  if (
    fn.type === 'FunctionDeclaration' ||
    fn.type === 'FunctionExpression' ||
    fn.type === 'ArrowFunctionExpression'
  ) {
    return fn.body;
  }
  return null;
}

/**
 * The places in a function body that start a read request: a read request
 * call written there, or a call there to a local function that reaches one.
 * Callbacks handed to other calls (event handlers, timers, subscriptions) are
 * not followed, because the function does not run them itself; immediately
 * invoked functions and local helpers it calls are.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} fn the function to search.
 * @param {(call: CallExpression) => boolean} isRead which calls are read requests.
 * @returns {CallExpression[]} the call sites in the function's own body.
 */
export function readSitesIn(context, fn, isRead) {
  /** @type {CallExpression[]} */
  const sites = [];
  /** @type {Set<Node>} */
  const visited = new Set([fn]);

  /**
   * @param {Node} current the node to search.
   * @returns {boolean} true when it reaches a read request.
   */
  const reaches = (current) => {
    let found = false;
    /**
     * @param {Node} node the node to visit.
     * @returns {void}
     */
    const visit = (node) => {
      if (found || isFunction(node)) {
        return;
      }
      if (node.type === 'CallExpression') {
        if (isRead(node) || reachesThroughCall(node)) {
          found = true;
          return;
        }
      }
      for (const child of childrenOf(context, node)) {
        visit(child);
      }
    };
    visit(current);
    return found;
  };

  /**
   * @param {CallExpression} call the call.
   * @returns {boolean} true when the function it calls reaches a read request.
   */
  const reachesThroughCall = (call) => {
    const target = resolveLocalFunction(context, call.callee);
    if (!target || visited.has(target)) {
      return false;
    }
    visited.add(target);
    const body = functionBody(target);
    return body !== null && reaches(body);
  };

  /**
   * @param {Node} node the node to visit.
   * @returns {void}
   */
  const collect = (node) => {
    if (isFunction(node)) {
      return;
    }
    if (node.type === 'CallExpression') {
      if (isRead(node) || reachesThroughCall(node)) {
        sites.push(node);
      }
    }
    for (const child of childrenOf(context, node)) {
      collect(child);
    }
  };

  const body = functionBody(fn);
  if (body) {
    collect(body);
  }
  return sites;
}

/**
 * Loop statement types.
 *
 * @type {ReadonlySet<string>}
 */
export const LOOP_TYPES = new Set([
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
]);

/**
 * Every node in a loop that belongs to this loop: not inside a nested
 * function or a nested loop.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} loop the loop.
 * @returns {Node[]} the nodes.
 */
export function ownNodes(context, loop) {
  /** @type {Node[]} */
  const nodes = [];
  /**
   * @param {Node} node the node to visit.
   * @returns {void}
   */
  const visit = (node) => {
    if (node !== loop && (isFunction(node) || LOOP_TYPES.has(node.type))) {
      return;
    }
    nodes.push(node);
    for (const child of childrenOf(context, node)) {
      visit(child);
    }
  };
  visit(loop);
  return nodes;
}

/**
 * The value assignments in a loop's own nodes, as target names and the
 * assigned expression.
 *
 * @param {Node[]} nodes the loop's own nodes.
 * @returns {{ targets: string[], value: Node, declared: boolean }[]} the assignments.
 */
export function assignmentsIn(nodes) {
  /** @type {{ targets: string[], value: Node, declared: boolean }[]} */
  const assignments = [];
  for (const node of nodes) {
    if (node.type === 'VariableDeclarator' && node.init) {
      assignments.push({
        targets: boundNames(node.id),
        value: node.init,
        declared: true,
      });
    }
    if (node.type === 'AssignmentExpression') {
      assignments.push({
        targets: boundNames(node.left),
        value: node.right,
        declared: false,
      });
    }
  }
  return assignments;
}

/**
 * Whether any function enclosing a node is a React component or hook, by its
 * name: `use` followed by a capital for a hook, a capitalised name for a
 * component.
 *
 * @param {Node} node the node.
 * @param {(node: Node) => Node[]} ancestorsOf the context's ancestor lookup.
 * @returns {boolean} true inside a component or hook.
 */
export function isInComponentOrHook(node, ancestorsOf) {
  return ancestorsOf(node).some((ancestor) => {
    const name = functionName(ancestor);
    return name !== null && /^(use[A-Z0-9]|[A-Z])/.test(name);
  });
}

/**
 * The name a function is declared or assigned under.
 *
 * @param {Node} node a node that may be a function.
 * @returns {string | null} the name, or null for an anonymous or non-function node.
 */
function functionName(node) {
  if (node.type === 'FunctionDeclaration') {
    return node.id?.name ?? null;
  }
  if (
    node.type !== 'FunctionExpression' &&
    node.type !== 'ArrowFunctionExpression'
  ) {
    return null;
  }
  if (node.type === 'FunctionExpression' && node.id) {
    return node.id.name;
  }
  const { parent } = node;
  if (
    parent?.type === 'VariableDeclarator' &&
    parent.id.type === 'Identifier'
  ) {
    return parent.id.name;
  }
  return null;
}
