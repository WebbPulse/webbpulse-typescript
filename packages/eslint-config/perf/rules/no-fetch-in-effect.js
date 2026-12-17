import {
  calleeParts,
  readSitesIn,
  requestMatcher,
  resolveLocalFunction,
} from '../analysis.js';

/**
 * React hooks whose callback runs after render.
 *
 * @type {ReadonlySet<string>}
 */
const EFFECT_HOOKS = new Set([
  'useEffect',
  'useLayoutEffect',
  'useInsertionEffect',
]);

/**
 * Reports a read request started from an effect's callback, directly or
 * through a local helper the effect calls. Loading data in an effect hand
 * rolls the loading state, refetches on every mount and gates the request
 * behind the first render; a shared query hook does none of that.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const noFetchInEffect = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow read requests started from useEffect or useLayoutEffect; read through usePolledQuery or a query hook.',
    },
    schema: [],
    messages: {
      fetchInEffect:
        'This read starts inside {{hook}}. Read through usePolledQuery or the product query hook instead, so the request is shared, cached and not gated on render.',
    },
  },
  create(context) {
    const { isRead } = requestMatcher(context);
    return {
      CallExpression(node) {
        const parts = calleeParts(node);
        if (
          !parts ||
          !EFFECT_HOOKS.has(parts.name) ||
          (parts.object !== null && parts.object !== 'React')
        ) {
          return;
        }
        const [callback] = node.arguments;
        if (!callback) {
          return;
        }
        const effect = resolveLocalFunction(context, callback);
        if (!effect) {
          return;
        }
        for (const site of readSitesIn(context, effect, isRead)) {
          context.report({
            node: site,
            messageId: 'fetchInEffect',
            data: { hook: parts.name },
          });
        }
      },
    };
  },
};

export default noFetchInEffect;
