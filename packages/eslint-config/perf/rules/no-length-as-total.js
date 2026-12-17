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
 * The components that already render a server total, which the rule never
 * reports.
 *
 * @type {Set<string>}
 */
const COUNT_COMPONENTS = new Set(['Count']);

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
 * The name of a JSX element, such as `Count` or `ui.Count`'s last part.
 *
 * @param {import('estree-jsx').JSXOpeningElement} opening the opening element.
 * @returns {string} the name, or an empty string for a namespaced name.
 */
function elementName(opening) {
  const name = opening.name;
  if (name.type === 'JSXIdentifier') {
    return name.name;
  }
  if (name.type === 'JSXMemberExpression') {
    return name.property.name;
  }
  return '';
}

/**
 * Whether a rendered number sits beside total-like wording or in a total
 * prop, outside a `<Count>`.
 *
 * @param {import('estree-jsx').JSXExpressionContainer} container the container.
 * @param {Node} wrapper the string-building wrapper around the number.
 * @returns {boolean} true when it presents the number as a total.
 */
function presentsAsTotal(container, wrapper) {
  const parent = container.parent;
  if (parent.type === 'JSXAttribute') {
    const opening = parent.parent;
    if (
      opening.type === 'JSXOpeningElement' &&
      COUNT_COMPONENTS.has(elementName(opening))
    ) {
      return false;
    }
    const propName =
      parent.name.type === 'JSXIdentifier'
        ? parent.name.name
        : parent.name.name.name;
    return (
      TOTAL_PROP.test(propName) || TOTAL_WORDING.test(literalTextOf(wrapper))
    );
  }
  if (parent.type !== 'JSXElement' && parent.type !== 'JSXFragment') {
    return false;
  }
  if (
    parent.type === 'JSXElement' &&
    COUNT_COMPONENTS.has(elementName(parent.openingElement))
  ) {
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
 * Reports JSX that renders the `.length` of a `usePagedList`, `useAllPages`
 * or `useInfiniteList` result as a count: beside total-like wording such as
 * "results", "of" or "showing", or passed to a `total` or `count` prop. The
 * rows hold only the pages loaded so far, so the number undercounts the
 * collection. Comparisons, conditionals, `formatCount(...)` and `<Count>` are
 * never reported. The rule is report-only and off in every preset.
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
        const rendered = renderingContainer(member);
        if (
          !rendered ||
          !presentsAsTotal(rendered.container, rendered.wrapper) ||
          !readsPagedResult(context, member.object)
        ) {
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
