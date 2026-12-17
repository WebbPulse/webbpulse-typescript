import { describe, expect, it } from 'vitest';

import { globToRegExp } from './glob.js';

describe('globToRegExp', () => {
  it.each([
    ['assets/settings-*.js', 'assets/settings-AbC123.js', true],
    ['assets/settings-*.js', 'assets/nested/settings-x.js', false],
    ['**/settings-*.js', 'assets/nested/settings-x.js', true],
    ['SettingsPage', 'SettingsPage', true],
    ['Settings?age', 'SettingsPage', true],
    ['Settings?age', 'Settings/age', false],
    ['index.js', 'indexXjs', false],
    ['a+(b)', 'a+(b)', true],
    ['assets/*', 'assets/x.js.map', true],
    ['assets/*.js', 'prefix/assets/x.js', false],
  ])('%s against %s is %s', (glob, subject, matches) => {
    expect(globToRegExp(glob).test(subject)).toBe(matches);
  });
});
