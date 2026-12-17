import {
  awaitedRequestOf,
  boundNames,
  childrenOf,
  findVariable,
  isFunction,
  referencedNames,
  requestMatcher,
  unwrap,
} from '../analysis.js';

/**
 * Property and binding names that carry a page cursor or continuation token.
 *
 * @type {RegExp}
 */
const CURSOR_NAME =
  /cursor|next|token|after|offset|continuation|marker|^page$|startkey|lastevaluated/i;

/**
 * Request options that set the page size. A loop that already asks for a
 * page size is paging deliberately through a large collection.
 *
 * @type {RegExp}
 */
const PAGE_SIZE_NAME =
  /^(limit|page_?size|pageSize|per_?page|perPage|max_?results|maxResults)$/;

/**
 * Loop statement types.
 *
 * @type {ReadonlySet<string>}
 */
const LOOP_TYPES = new Set([
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
]);

/**
 * @typedef {import('estree').Node} Node
 * @typedef {import('estree').CallExpression} CallExpression
 */

/**
 * Every node in a loop that belongs to this loop: not inside a nested
 * function or a nested loop.
 *
 * @param {import('eslint').Rule.RuleContext} context the rule context.
 * @param {Node} loop the loop.
 * @returns {Node[]} the nodes.
 */
function ownNodes(context, loop) {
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
 * The names an awaited request's result is stored under: the declarator or
 * assignment target that takes `await request(...)`.
 *
 * @param {Node[]} nodes the loop's own nodes.
 * @param {CallExpression} call the awaited request.
 * @param {(call: CallExpression) => boolean} isRead which calls are read requests.
 * @returns {string[]} the result's names.
 */
function resultNames(nodes, call, isRead) {
  for (const node of nodes) {
    if (node.type === 'VariableDeclarator' && node.init) {
      if (awaitedRequestOf(node.init, isRead) === call) {
        return boundNames(node.id);
      }
    }
    if (node.type === 'AssignmentExpression' && node.operator === '=') {
      if (awaitedRequestOf(node.right, isRead) === call) {
        return boundNames(node.left);
      }
    }
  }
  return [];
}

/**
 * Whether a request call passes a page size in an object literal argument.
 *
 * @param {CallExpression} call the request call.
 * @returns {boolean} true when it sets a page size.
 */
function setsPageSize(call) {
  return call.arguments.some((argument) => {
    const inner = unwrap(argument);
    return (
      inner.type === 'ObjectExpression' &&
      inner.properties.some(
        (property) =>
          property.type === 'Property' &&
          !property.computed &&
          property.key.type === 'Identifier' &&
          PAGE_SIZE_NAME.test(property.key.name)
      )
    );
  });
}

/**
 * Whether an expression reads a cursor out of the response: a cursor-named
 * member of a response value, a cursor-named response binding, or a value
 * already derived from a cursor.
 *
 * @param {import('eslint').Rule.RuleContext} context the rule context.
 * @param {Node} node the expression.
 * @param {Set<string>} response names holding the response or values from it.
 * @param {Set<string>} cursors names holding a cursor from the response.
 * @returns {boolean} true when the expression carries a response cursor.
 */
function carriesCursor(context, node, response, cursors) {
  let found = false;
  /**
   * @param {Node} current the node to visit.
   * @returns {void}
   */
  const visit = (current) => {
    if (found) {
      return;
    }
    if (current.type === 'Identifier') {
      found =
        cursors.has(current.name) ||
        (response.has(current.name) && CURSOR_NAME.test(current.name));
      return;
    }
    if (current.type === 'MemberExpression') {
      /** @type {Node} */
      let root = current;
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
          CURSOR_NAME.test(root.property.name)
        ) {
          named = true;
        }
        root = root.object;
      }
      if (
        root.type === 'Identifier' &&
        (cursors.has(root.name) || (named && response.has(root.name)))
      ) {
        found = true;
        return;
      }
    }
    for (const child of childrenOf(context, current)) {
      visit(child);
    }
  };
  visit(node);
  return found;
}

/**
 * The value assignments in a loop's own nodes, as target names and the
 * assigned expression.
 *
 * @param {Node[]} nodes the loop's own nodes.
 * @returns {{ targets: string[], value: Node, declared: boolean }[]} the assignments.
 */
function assignmentsIn(nodes) {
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
 * Whether a variable is declared inside a loop, so it does not carry a value
 * from one iteration to the next.
 *
 * @param {import('eslint').Rule.RuleContext} context the rule context.
 * @param {Node} loop the loop.
 * @param {Node} from a node in the scope to search from.
 * @param {string} name the variable name.
 * @returns {boolean} true when it is declared inside the loop body.
 */
function declaredInsideBody(context, loop, from, name) {
  const variable = findVariable(context, from, name);
  const definition = variable?.defs[0];
  if (
    !definition ||
    !('body' in loop) ||
    !loop.body.range ||
    !definition.name.range
  ) {
    return false;
  }
  const [start, end] = loop.body.range;
  const [at] = definition.name.range;
  return at >= start && at < end;
}

/**
 * Reports an awaited read inside a loop whose arguments take a cursor read
 * from the previous iteration's response. Each page then waits for the one
 * before it, so the read costs one round trip per page.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const noSerialPagination = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow awaiting cursor pages one after another in a loop; read with one large limit or a server aggregate.',
    },
    schema: [],
    messages: {
      serialPagination:
        'Each page waits for the cursor from the one before it. Read the collection with one large limit, or add a server aggregate, instead of following the cursor.',
    },
  },
  create(context) {
    const { isRead } = requestMatcher(context);

    /**
     * @param {Node} loop the loop statement.
     * @returns {void}
     */
    const checkLoop = (loop) => {
      const nodes = ownNodes(context, loop);
      const assignments = assignmentsIn(nodes);
      for (const node of nodes) {
        if (node.type !== 'AwaitExpression') {
          continue;
        }
        const call = awaitedRequestOf(node, isRead);
        if (!call || setsPageSize(call)) {
          continue;
        }
        const response = new Set(resultNames(nodes, call, isRead));
        if (response.size === 0) {
          continue;
        }
        /** @type {Set<string>} */
        const cursors = new Set();
        let changed = true;
        while (changed) {
          changed = false;
          for (const { targets, value } of assignments) {
            const fromResponse = [...referencedNames(context, value)].some(
              (name) => response.has(name)
            );
            const cursor = carriesCursor(context, value, response, cursors);
            for (const target of targets) {
              if (fromResponse && !response.has(target)) {
                response.add(target);
                changed = true;
              }
              if (cursor && !cursors.has(target)) {
                cursors.add(target);
                changed = true;
              }
            }
          }
        }
        const argumentNames = new Set(
          call.arguments.flatMap((argument) => [
            ...referencedNames(context, argument),
          ])
        );
        const carried = [...argumentNames].some(
          (name) =>
            cursors.has(name) &&
            assignments.some(
              ({ targets, declared }) => !declared && targets.includes(name)
            ) &&
            !declaredInsideBody(context, loop, call, name)
        );
        if (carried) {
          context.report({ node: call, messageId: 'serialPagination' });
        }
      }
    };

    return {
      ForStatement: checkLoop,
      ForInStatement: checkLoop,
      ForOfStatement: checkLoop,
      WhileStatement: checkLoop,
      DoWhileStatement: checkLoop,
    };
  },
};

export default noSerialPagination;
