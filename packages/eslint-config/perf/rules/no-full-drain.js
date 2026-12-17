import {
  assignmentsIn,
  childrenOf,
  isFunction,
  ownNodes,
  referencedNames,
  resolveLocalFunction,
} from '../analysis.js';

/**
 * Names that carry a next-page cursor or the flag that another page exists.
 *
 * @type {RegExp}
 */
const DRAIN_NAME = /^(cursor|next_?cursor|next_?page_?token|has_?more)$/i;

/**
 * @typedef {import('estree').Node} Node
 * @typedef {import('estree').CallExpression} CallExpression
 * @typedef {import('eslint').Rule.RuleContext} RuleContext
 */

/**
 * The bindings a loop condition reads a cursor through: a cursor-named
 * binding, or the root binding of a member chain with a cursor-named property,
 * so `page` for `page.next_cursor`.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} test the loop condition.
 * @returns {Set<string>} the binding names.
 */
function cursorBindingsIn(context, test) {
  /** @type {Set<string>} */
  const names = new Set();
  /**
   * @param {Node} node the node to visit.
   * @returns {void}
   */
  const visit = (node) => {
    if (node.type === 'Identifier') {
      if (DRAIN_NAME.test(node.name)) {
        names.add(node.name);
      }
      return;
    }
    if (node.type === 'MemberExpression') {
      /** @type {Node} */
      let root = node;
      let named = false;
      while (
        root.type === 'MemberExpression' ||
        root.type === 'ChainExpression'
      ) {
        if (root.type === 'ChainExpression') {
          root = root.expression;
          continue;
        }
        if (
          !root.computed &&
          root.property.type === 'Identifier' &&
          DRAIN_NAME.test(root.property.name)
        ) {
          named = true;
        }
        if (root.computed) {
          visit(root.property);
        }
        root = root.object;
      }
      if (named && root.type === 'Identifier') {
        names.add(root.name);
      }
      visit(root);
      return;
    }
    if (isFunction(node)) {
      return;
    }
    for (const child of childrenOf(context, node)) {
      visit(child);
    }
  };
  visit(test);
  return names;
}

/**
 * Whether an expression passes a cursor along: it reads a cursor-named
 * binding or property, or sets a cursor-named key in an object literal.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node the expression.
 * @returns {boolean} true when it carries a cursor.
 */
function passesCursor(context, node) {
  if (node.type === 'Identifier') {
    return DRAIN_NAME.test(node.name);
  }
  if (
    (node.type === 'MemberExpression' || node.type === 'Property') &&
    !node.computed
  ) {
    const key = node.type === 'Property' ? node.key : node.property;
    if (key.type === 'Identifier' && DRAIN_NAME.test(key.name)) {
      return true;
    }
    return passesCursor(
      context,
      node.type === 'Property' ? node.value : node.object
    );
  }
  return childrenOf(context, node).some((child) =>
    passesCursor(context, child)
  );
}

/**
 * Whether a node lies inside another node's source range.
 *
 * @param {Node} node the node.
 * @param {Node | null | undefined} container the possible container.
 * @returns {boolean} true when the node is inside it.
 */
function isWithin(node, container) {
  if (!container?.range || !node.range) {
    return false;
  }
  return (
    node.range[0] >= container.range[0] && node.range[1] <= container.range[1]
  );
}

/**
 * Whether an expression awaits, outside any nested function.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node the expression.
 * @returns {boolean} true when it contains an await.
 */
function containsAwait(context, node) {
  if (node.type === 'AwaitExpression') {
    return true;
  }
  if (isFunction(node)) {
    return false;
  }
  return childrenOf(context, node).some((child) =>
    containsAwait(context, child)
  );
}

/**
 * Whether a statement leaves the loop: a `break`, a `return`, or a block
 * whose statements include one.
 *
 * @param {Node | null | undefined} statement the statement.
 * @returns {boolean} true when it exits.
 */
function exitsLoop(statement) {
  if (!statement) {
    return false;
  }
  if (
    (statement.type === 'BreakStatement' && !statement.label) ||
    statement.type === 'ReturnStatement'
  ) {
    return true;
  }
  return (
    statement.type === 'BlockStatement' &&
    statement.body.some((child) => exitsLoop(child))
  );
}

/**
 * Whether a loop's body follows a cursor whatever its condition: it
 * reassigns a cursor-named binding from an awaited page, and leaves the loop
 * through a `break` or `return` guarded by a cursor-named check.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node[]} nodes the loop's own nodes, without a `for` initialiser.
 * @returns {boolean} true when the body drains a cursor.
 */
function bodyDrainsCursor(context, nodes) {
  const assignments = assignmentsIn(nodes);
  /** @type {Set<string>} */
  const awaited = new Set();
  for (const { targets, value, declared } of assignments) {
    if (declared && containsAwait(context, value)) {
      targets.forEach((target) => awaited.add(target));
    }
  }
  const followsCursor = assignments.some(
    ({ targets, value, declared }) =>
      !declared &&
      targets.some((target) => DRAIN_NAME.test(target)) &&
      (containsAwait(context, value) ||
        [...referencedNames(context, value)].some((name) => awaited.has(name)))
  );
  if (!followsCursor) {
    return false;
  }
  return nodes.some(
    (node) =>
      node.type === 'IfStatement' &&
      (exitsLoop(node.consequent) || exitsLoop(node.alternate)) &&
      cursorBindingsIn(context, node.test).size > 0
  );
}

/**
 * Reports frontend code that follows a cursor until it runs out: a loop whose
 * condition reads a cursor or `hasMore` value that the loop reassigns from an
 * awaited page, a loop under any condition (a page cap, `while (true)`) whose
 * body reassigns a cursor from an awaited page and exits on a cursor check,
 * or a function that calls itself with the next cursor. The
 * page then waits on every page of the collection.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const noFullDrain = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow following a cursor until it runs out; show one page with usePagedList, or drain on purpose with useAllPages({ reason }).',
    },
    schema: [],
    messages: {
      drainLoop:
        'This loop reads every page until the cursor runs out, so the view waits on the whole collection. Show one page with usePagedList, or drain on purpose with useAllPages({ reason }) from @webbpulse/api-client.',
      drainRecursion:
        'This function calls itself with the next cursor until it runs out, so the view waits on the whole collection. Show one page with usePagedList, or drain on purpose with useAllPages({ reason }) from @webbpulse/api-client.',
    },
  },
  create(context) {
    /**
     * @param {import('estree').WhileStatement | import('estree').DoWhileStatement | import('estree').ForStatement} loop the loop statement.
     * @returns {void}
     */
    const checkLoop = (loop) => {
      const init = loop.type === 'ForStatement' ? loop.init : null;
      const nodes = ownNodes(context, loop).filter(
        (node) => !isWithin(node, init)
      );
      if (!nodes.some((node) => node.type === 'AwaitExpression')) {
        return;
      }
      /** @type {Set<string>} */
      const bindings = loop.test
        ? cursorBindingsIn(context, loop.test)
        : new Set();
      const reassigned = assignmentsIn(nodes).some(
        ({ targets, declared }) =>
          !declared && targets.some((target) => bindings.has(target))
      );
      if (reassigned || bodyDrainsCursor(context, nodes)) {
        context.report({ node: loop, messageId: 'drainLoop' });
      }
    };

    return {
      WhileStatement: checkLoop,
      DoWhileStatement: checkLoop,
      ForStatement: checkLoop,
      /**
       * @param {CallExpression} call the call.
       * @returns {void}
       */
      CallExpression(call) {
        if (call.callee.type !== 'Identifier') {
          return;
        }
        const target = resolveLocalFunction(context, call.callee);
        if (!target) {
          return;
        }
        const recursive = context.sourceCode
          .getAncestors(call)
          .some((ancestor) => ancestor === target);
        if (
          recursive &&
          call.arguments.some((argument) => passesCursor(context, argument))
        ) {
          context.report({ node: call, messageId: 'drainRecursion' });
        }
      },
    };
  },
};

export default noFullDrain;
