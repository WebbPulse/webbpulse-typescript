/**
 * A stand-in API module for the pending helper tests, which mock it with
 * `vi.mock` so its `fetch` is never called.
 *
 * @packageDocumentation
 */

/**
 * Loads the project names.
 *
 * @returns The project names.
 */
export async function fetchProjects(): Promise<readonly string[]> {
  const response = await fetch('/api/projects');
  const body: unknown = await response.json();
  return Array.isArray(body)
    ? body.filter((item): item is string => typeof item === 'string')
    : [];
}
