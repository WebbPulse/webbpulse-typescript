/**
 * The small glob dialect route budgets use to select chunks by name or file.
 */

const SPECIAL = /[.+^${}()|[\]\\]/;

/**
 * Compiles a glob into an anchored regular expression.
 *
 * `**` matches any run of characters including `/`, `*` matches any run that
 * does not cross a `/`, and `?` matches one character other than `/`. Every
 * other character matches itself.
 *
 * @param glob - The pattern, such as `assets/settings-*.js`.
 * @returns A regular expression that matches the whole string only.
 */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);
    if (char === '*' && glob.charAt(index + 1) === '*') {
      source += '.*';
      index += 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else if (SPECIAL.test(char)) {
      source += `\\${char}`;
    } else {
      source += char;
    }
  }
  return new RegExp(`^${source}$`);
}
