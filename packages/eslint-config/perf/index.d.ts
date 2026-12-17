import type { ESLint, Linter, Rule } from 'eslint';

/** Call patterns treated as requests when no settings add to them. */
export declare const DEFAULT_REQUEST_CALLEES: readonly string[];

/** Callee name patterns treated as writes, which the rules never report. */
export declare const DEFAULT_WRITE_CALLEES: readonly string[];

/** The namespace the plugin registers under. */
export declare const PERF_PLUGIN_NAME: 'webbpulse-perf';

/** The `webbpulse-perf` rules, by name. */
export declare const perfRules: {
  'no-fetch-in-effect': Rule.RuleModule;
  'no-full-drain': Rule.RuleModule;
  'no-interval-polling': Rule.RuleModule;
  'no-serial-pagination': Rule.RuleModule;
  'prefer-parallel-reads': Rule.RuleModule;
};

/** The `webbpulse-perf` plugin. */
export declare const perfPlugin: ESLint.Plugin;

/** Every `webbpulse-perf` rule at `error`. */
export declare const PERF_RULES: Linter.RulesRecord;

export default perfPlugin;
