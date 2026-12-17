import {
  awaitedRequestOf,
  boundNames,
  referencedNames,
  requestMatcher,
  unwrap,
} from '../analysis.js';

/**
 * @typedef {import('estree').Node} Node
 * @typedef {import('estree').CallExpression} CallExpression
 */

/**
 * One statement that awaits a read request: the call and the names its
 * result is stored under.
 *
 * @typedef {object} AwaitedRead
 * @property {Node} statement the statement.
 * @property {CallExpression} call the awaited read request.
 * @property {string[]} bound the names the statement binds or assigns.
 */

/**
 * The awaited read a statement makes, when the whole statement is
 * `await read()`, `x = await read()` or a single `const x = await read()`.
 *
 * @param {Node} statement the statement.
 * @param {(call: CallExpression) => boolean} isRead which calls are read requests.
 * @returns {AwaitedRead | null} the awaited read, or null for any other statement.
 */
function awaitedReadOf(statement, isRead) {
  if (statement.type === 'VariableDeclaration') {
    const [declarator] = statement.declarations;
    if (statement.declarations.length !== 1 || !declarator?.init) {
      return null;
    }
    const call = awaitedRequestOf(declarator.init, isRead);
    return call ? { statement, call, bound: boundNames(declarator.id) } : null;
  }
  if (statement.type !== 'ExpressionStatement') {
    return null;
  }
  const expression = unwrap(statement.expression);
  if (
    expression.type === 'AssignmentExpression' &&
    expression.operator === '='
  ) {
    const call = awaitedRequestOf(expression.right, isRead);
    return call
      ? { statement, call, bound: boundNames(expression.left) }
      : null;
  }
  if (expression.type === 'AwaitExpression') {
    const call = awaitedRequestOf(expression, isRead);
    return call ? { statement, call, bound: [] } : null;
  }
  return null;
}

/**
 * Reports two or more consecutive statements that each await a read request
 * when no later request uses a value an earlier one produced. Awaiting them
 * one by one adds their round trips together; `Promise.all` overlaps them.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const preferParallelReads = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Require independent awaited reads to start together with Promise.all instead of one after another.',
    },
    schema: [],
    messages: {
      parallelReads:
        'These {{count}} awaited reads do not depend on each other. Start them together with Promise.all so their round trips overlap.',
    },
  },
  create(context) {
    const { isRead } = requestMatcher(context);

    /**
     * @param {AwaitedRead[]} run consecutive independent reads.
     * @returns {void}
     */
    const reportRun = (run) => {
      const first = run[0];
      const last = run[run.length - 1];
      if (run.length < 2 || !first?.statement.loc || !last?.statement.loc) {
        return;
      }
      context.report({
        loc: { start: first.statement.loc.start, end: last.statement.loc.end },
        messageId: 'parallelReads',
        data: { count: String(run.length) },
      });
    };

    /**
     * @param {Node[]} statements a statement list.
     * @returns {void}
     */
    const checkStatements = (statements) => {
      /** @type {AwaitedRead[]} */
      let run = [];
      /** @type {Set<string>} */
      let bound = new Set();
      for (const statement of statements) {
        const read = awaitedReadOf(statement, isRead);
        if (!read) {
          reportRun(run);
          run = [];
          bound = new Set();
          continue;
        }
        const uses = referencedNames(context, read.call);
        const dependent =
          [...uses].some((name) => bound.has(name)) ||
          read.bound.some((name) => bound.has(name));
        if (dependent) {
          reportRun(run);
          run = [];
          bound = new Set();
        }
        run.push(read);
        for (const name of read.bound) {
          bound.add(name);
        }
      }
      reportRun(run);
    };

    return {
      Program(node) {
        checkStatements(node.body);
      },
      BlockStatement(node) {
        checkStatements(node.body);
      },
      StaticBlock(node) {
        checkStatements(node.body);
      },
      SwitchCase(node) {
        checkStatements(node.consequent);
      },
    };
  },
};

export default preferParallelReads;
