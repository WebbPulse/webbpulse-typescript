/**
 * The shared Vitest setup file. It registers the jest-dom matchers on Vitest's
 * `expect`, unmounts whatever a test rendered once the test finishes, and
 * installs the jsdom shims the `@webbpulse/ui` controls need.
 *
 * @packageDocumentation
 */

import '@testing-library/jest-dom/vitest';
import './jsdom.js';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(cleanup);
