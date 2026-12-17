import {
  calleeParts,
  childrenOf,
  isFunction,
  isInComponentOrHook,
  readSitesIn,
  requestMatcher,
  resolveLocalFunction,
} from '../analysis.js';

/**
 * Receivers a timer function may be called through.
 *
 * @type {ReadonlySet<string>}
 */
const TIMER_RECEIVERS = new Set(['window', 'globalThis', 'self']);

/**
 * The timer a call schedules, when it is `setInterval` or `setTimeout`
 * called bare or through a global receiver.
 *
 * @param {import('estree').CallExpression} call the call.
 * @returns {'setInterval' | 'setTimeout' | null} the timer, or null.
 */
function timerOf(call) {
  const parts = calleeParts(call);
  if (!parts || (parts.object !== null && !TIMER_RECEIVERS.has(parts.object))) {
    return null;
  }
  if (parts.name === 'setInterval' || parts.name === 'setTimeout') {
    return parts.name;
  }
  return null;
}

/**
 * Whether a file holds React components: a `.tsx` or `.jsx` file.
 *
 * @param {string} filename the file name.
 * @returns {boolean} true for a component file.
 */
function isComponentFile(filename) {
  return /\.[jt]sx$/.test(filename);
}

/**
 * Reports a `setInterval`, or a `setTimeout` that reschedules the function
 * it runs in, whose callback starts a read request, inside a component or
 * hook. Hand rolled polling has no backoff, no idle stretch, no shared cache
 * and no visibility handling; `usePolledQuery`'s `intervalMs` has all four.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const noIntervalPolling = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow setInterval or recursive setTimeout polling of a request in a component or hook; use usePolledQuery intervalMs.',
    },
    schema: [],
    messages: {
      intervalPolling:
        'This {{timer}} polls a request by hand. Use usePolledQuery with intervalMs instead, which shares, backs off and pauses while the page is hidden.',
    },
  },
  create(context) {
    const { isRead } = requestMatcher(context);
    const componentFile = isComponentFile(context.filename);

    /**
     * @param {import('estree').Node} node the node.
     * @returns {import('estree').Node[]} its ancestors, outermost first.
     */
    const ancestorsOf = (node) => context.sourceCode.getAncestors(node);

    /**
     * Whether a `setTimeout` callback calls back into a function that
     * encloses the `setTimeout`, so the timer reschedules itself.
     *
     * @param {import('estree').CallExpression} call the setTimeout call.
     * @param {import('estree').Node} callback its callback.
     * @returns {import('estree').Node | null} the rescheduled function, or null.
     */
    const rescheduledFunction = (call, callback) => {
      const enclosing = new Set(ancestorsOf(call).filter(isFunction));
      const direct = resolveLocalFunction(context, callback);
      if (!direct) {
        return null;
      }
      if (enclosing.has(direct)) {
        return direct;
      }
      /** @type {import('estree').Node | null} */
      let found = null;
      /**
       * @param {import('estree').Node} node the node to visit.
       * @returns {void}
       */
      const visit = (node) => {
        if (found || (isFunction(node) && node !== direct)) {
          return;
        }
        if (node.type === 'CallExpression') {
          const target = resolveLocalFunction(context, node.callee);
          if (target && target !== direct && enclosing.has(target)) {
            found = target;
            return;
          }
        }
        for (const child of childrenOf(context, node)) {
          visit(child);
        }
      };
      visit(direct);
      return found;
    };

    return {
      CallExpression(node) {
        const timer = timerOf(node);
        const [callback] = node.arguments;
        if (!timer || !callback) {
          return;
        }
        if (!componentFile && !isInComponentOrHook(node, ancestorsOf)) {
          return;
        }
        const polled =
          timer === 'setInterval'
            ? resolveLocalFunction(context, callback)
            : rescheduledFunction(node, callback);
        if (polled && readSitesIn(context, polled, isRead).length > 0) {
          context.report({
            node,
            messageId: 'intervalPolling',
            data: { timer },
          });
        }
      },
    };
  },
};

export default noIntervalPolling;
