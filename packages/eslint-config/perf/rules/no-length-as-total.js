import { findVariable, unwrap } from '../analysis.js';

/**
 * The hooks whose result holds only the pages loaded so far.
 *
 * @type {Set<string>}
 */
const PAGED_HOOKS = new Set(['usePagedList', 'useAllPages', 'useInfiniteList']);

/**
 * Wording that presents a number as the size of the whole collection.
 *
 * @type {RegExp}
 */
const TOTAL_WORDING = /\b(results?|items?|total|of|found|showing)\b/i;

/**
 * Prop names that take the size of the whole collection.
 *
 * @type {RegExp}
 */
const TOTAL_PROP = /total|count/i;

/**
 * The prop and `formatCount` key that take the number of rows loaded so far,
 * which is the one place `.length` belongs.
 *
 * @type {string}
 */
const LOADED_COUNT_KEY = 'loadedCount';

/**
 * The api-client helper that formats a count from its server total.
 *
 * @type {string}
 */
const FORMAT_COUNT = 'formatCount';

/**
 * @typedef {import('estree').Node} Node
 * @typedef {import('estree').MemberExpression} MemberExpression
 * @typedef {import('eslint').Rule.RuleContext} RuleContext
 */

/**
 * Whether a call is one of the paged hooks, called bare or off a namespace
 * such as `api.usePagedList`.
 *
 * @param {Node | null | undefined} node the possible call.
 * @returns {boolean} true for a paged hook call.
 */
function isPagedHookCall(node) {
  if (!node) {
    return false;
  }
  const call = unwrap(node);
  if (call.type !== 'CallExpression') {
    return false;
  }
  const callee = call.callee;
  if (callee.type === 'Identifier') {
    return PAGED_HOOKS.has(callee.name);
  }
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    PAGED_HOOKS.has(callee.property.name)
  );
}

/**
 * The key a `.length` read fills in the state object passed to
 * `formatCount`, called bare or off a namespace.
 *
 * @param {MemberExpression & import('eslint').Rule.NodeParentExtension} member the `.length` read.
 * @returns {string | null} the key, or null when the read is not a
 *   `formatCount` state value.
 */
function formatCountKeyOf(member) {
  const property = member.parent;
  if (
    property.type !== 'Property' ||
    property.computed ||
    property.value !== member ||
    property.key.type !== 'Identifier'
  ) {
    return null;
  }
  const object = property.parent;
  const call = object.parent;
  if (
    object.type !== 'ObjectExpression' ||
    call?.type !== 'CallExpression' ||
    call.arguments[0] !== object
  ) {
    return null;
  }
  const callee = call.callee;
  const named =
    (callee.type === 'Identifier' && callee.name === FORMAT_COUNT) ||
    (callee.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property.type === 'Identifier' &&
      callee.property.name === FORMAT_COUNT);
  return named ? property.key.name : null;
}

/**
 * The root identifier of a member chain, so `list` for `list.data.items`.
 *
 * @param {Node} node the expression.
 * @returns {import('estree').Identifier | null} the root, or null when the
 *   chain does not start at a name.
 */
function rootIdentifier(node) {
  /** @type {Node} */
  let current = unwrap(node);
  while (current.type === 'MemberExpression') {
    current = unwrap(current.object);
  }
  return current.type === 'Identifier' ? current : null;
}

/**
 * Whether an expression reads from a binding that a paged hook's result
 * initialises, whole or destructured, in a scope the expression can see.
 *
 * @param {RuleContext} context the rule context.
 * @param {Node} node the expression `.length` is read from.
 * @returns {boolean} true when it holds a paged list's loaded rows.
 */
function readsPagedResult(context, node) {
  const root = rootIdentifier(node);
  if (!root) {
    return false;
  }
  const variable = findVariable(context, root, root.name);
  if (!variable) {
    return false;
  }
  return variable.defs.some(
    (definition) =>
      definition.type === 'Variable' && isPagedHookCall(definition.node.init)
  );
}

/**
 * The text a string-building wrapper around `.length` adds: the quasis of a
 * template literal and the string literals of a `+` concatenation.
 *
 * @param {Node} node the wrapper.
 * @returns {string} the joined literal text.
 */
function literalTextOf(node) {
  if (node.type === 'TemplateLiteral') {
    return node.quasis.map((quasi) => quasi.value.cooked ?? '').join(' ');
  }
  if (node.type === 'BinaryExpression') {
    return `${literalTextOf(node.left)} ${literalTextOf(node.right)}`;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return '';
}

/**
 * The JSX expression container that renders `.length` as text, with the
 * outermost string-building wrapper between them. A comparison, conditional,
 * call or any other use of the number returns null.
 *
 * @param {MemberExpression} member the `.length` read.
 * @returns {{ container: import('estree-jsx').JSXExpressionContainer, wrapper: Node } | null}
 *   the container and wrapper, or null when the number is not rendered.
 */
function renderingContainer(member) {
  /** @type {Node} */
  let wrapper = member;
  let parent = member.parent;
  while (parent) {
    if (
      parent.type === 'TemplateLiteral' ||
      (parent.type === 'BinaryExpression' && parent.operator === '+') ||
      parent.type === 'ChainExpression'
    ) {
      wrapper = parent;
      parent = parent.parent;
      continue;
    }
    if (parent.type === 'JSXExpressionContainer') {
      return { container: parent, wrapper };
    }
    return null;
  }
  return null;
}

/**
 * Whether a rendered number sits beside total-like wording or in a total
 * prop. A `loadedCount` prop, such as `<Count>`'s, never presents a total.
 *
 * @param {import('estree-jsx').JSXExpressionContainer} container the container.
 * @param {Node} wrapper the string-building wrapper around the number.
 * @returns {boolean} true when it presents the number as a total.
 */
function presentsAsTotal(container, wrapper) {
  const parent = container.parent;
  if (parent.type === 'JSXAttribute') {
    const propName =
      parent.name.type === 'JSXIdentifier'
        ? parent.name.name
        : parent.name.name.name;
    if (propName === LOADED_COUNT_KEY) {
      return false;
    }
    return (
      TOTAL_PROP.test(propName) || TOTAL_WORDING.test(literalTextOf(wrapper))
    );
  }
  if (parent.type !== 'JSXElement' && parent.type !== 'JSXFragment') {
    return false;
  }
  if (TOTAL_WORDING.test(literalTextOf(wrapper))) {
    return true;
  }
  const index = parent.children.indexOf(container);
  return [parent.children[index - 1], parent.children[index + 1]].some(
    (sibling) =>
      sibling?.type === 'JSXText' && TOTAL_WORDING.test(sibling.value)
  );
}

/**
 * Reports the `.length` of a `usePagedList`, `useAllPages` or
 * `useInfiniteList` result presented as a total: rendered in JSX beside
 * total-like wording such as "results", "of" or "showing", passed to a prop
 * named like `total` or `count`, including `<Count total>`, or given as
 * `formatCount`'s `total`. The rows hold only the pages loaded so far, so the
 * number undercounts the collection. Comparisons, conditionals and a
 * `loadedCount` prop or `formatCount` key are never reported. The rule is
 * report-only and off in every preset.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
export const noLengthAsTotal = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        "Disallow rendering a paged list's loaded rows' length as its total; render the server total with formatCount or <Count>.",
    },
    schema: [],
    messages: {
      lengthAsTotal:
        '{{name}}.length counts only the pages loaded so far, so it undercounts the collection. Render the server total with formatCount or <Count> from @webbpulse/api-client (PLAT-744).',
    },
  },
  create(context) {
    return {
      /**
       * @param {MemberExpression & import('eslint').Rule.NodeParentExtension} member the member read.
       * @returns {void}
       */
      MemberExpression(member) {
        if (
          member.computed ||
          member.property.type !== 'Identifier' ||
          member.property.name !== 'length' ||
          member.object.type === 'Super'
        ) {
          return;
        }
        const formatKey = formatCountKeyOf(member);
        const rendered = formatKey === null ? renderingContainer(member) : null;
        const asTotal =
          formatKey === null
            ? rendered !== null &&
              presentsAsTotal(rendered.container, rendered.wrapper)
            : formatKey === 'total';
        if (!asTotal || !readsPagedResult(context, member.object)) {
          return;
        }
        context.report({
          node: member,
          messageId: 'lengthAsTotal',
          data: { name: context.sourceCode.getText(member.object) },
        });
      },
    };
  },
};

export default noLengthAsTotal;
