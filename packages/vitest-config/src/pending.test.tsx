import { render, screen } from '@testing-library/react';
import { type ReactElement, useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import '@webbpulse/vitest-config/setup';

import {
  DEFAULT_PLACEHOLDER_PATTERNS,
  expectNoPlaceholderWhilePending,
  findPlaceholderText,
  reportPlaceholderWhilePending,
} from './pending';

/** The loaded state of the project list fixture. */
type Projects = readonly string[] | undefined;

/**
 * Fetches the project list and stores it once the response arrives.
 *
 * @returns The projects, or undefined while the request is pending.
 */
function useProjects(): Projects {
  const [projects, setProjects] = useState<Projects>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/projects', { signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json();
        setProjects(
          Array.isArray(body)
            ? body.filter((item): item is string => typeof item === 'string')
            : []
        );
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, []);
  return projects;
}

/**
 * Shows "No project" while the request is pending, the bug the helper catches.
 *
 * @returns The project label.
 */
function EagerPlaceholder() {
  const projects = useProjects();
  return <p>{projects?.[0] ?? 'No project'}</p>;
}

/**
 * Shows a busy region while pending and "No project" only once an empty list
 * arrives.
 *
 * @returns The project label or a busy region.
 */
function BusyThenEmpty() {
  const projects = useProjects();
  if (projects === undefined) {
    return (
      <div role="status" aria-busy="true">
        Loading projects
      </div>
    );
  }
  return <p>{projects[0] ?? 'No project'}</p>;
}

/**
 * Shows "Unknown" only after a 150 ms show delay while pending.
 *
 * @returns Nothing at first, then "Unknown".
 */
function DelayedUnknown() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setShown(true);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return shown ? <span>Unknown</span> : null;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('expectNoPlaceholderWhilePending', () => {
  it('fails when a component shows "No project" while pending', async () => {
    await expect(
      expectNoPlaceholderWhilePending(<EagerPlaceholder />)
    ).rejects.toThrow(/"No project"/);
  });

  it('passes when a component shows a busy region while pending', async () => {
    const result = await expectNoPlaceholderWhilePending(<BusyThenEmpty />);
    expect(result.getByRole('status')).toHaveAttribute('aria-busy', 'true');
  });

  it('passes a component that shows "No project" only after an empty response', async () => {
    await expectNoPlaceholderWhilePending(<BusyThenEmpty />);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('[]')))
    );
    try {
      render(<BusyThenEmpty />);
      expect(await screen.findByText('No project')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('waits past the show delay in real time', async () => {
    await expect(
      expectNoPlaceholderWhilePending(<DelayedUnknown />)
    ).rejects.toThrow(/"Unknown"/);
  });

  it('advances fake timers past the show delay', async () => {
    vi.useFakeTimers();
    await expect(
      expectNoPlaceholderWhilePending(<DelayedUnknown />)
    ).rejects.toThrow(/"Unknown"/);
  });

  it('ignores text that appears only after a longer show delay', async () => {
    await expectNoPlaceholderWhilePending(<DelayedUnknown />, {
      showDelayMs: 50,
    });
  });

  it('restores the global fetch', async () => {
    const before = globalThis.fetch;
    await expectNoPlaceholderWhilePending(<BusyThenEmpty />);
    expect(globalThis.fetch).toBe(before);
  });

  it('holds fetch pending and rejects it when the request aborts', async () => {
    const requests: Promise<Response>[] = [];
    const controller = new AbortController();
    /**
     * Starts one request and records its promise.
     *
     * @returns Nothing visible.
     */
    function Recorder() {
      useEffect(() => {
        requests.push(fetch('/api/projects', { signal: controller.signal }));
      }, []);
      return null;
    }
    await expectNoPlaceholderWhilePending(<Recorder />);
    const [request] = requests;
    const settled = vi.fn();
    void request?.then(settled, settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    controller.abort();
    await expect(request).rejects.toThrow();
  });
});

describe('reportPlaceholderWhilePending', () => {
  it('reports the matches and warns instead of failing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { matches } = await reportPlaceholderWhilePending(
        <EagerPlaceholder />
      );
      expect(matches.map((match) => match.text)).toEqual(['No project']);
      expect(warn).toHaveBeenCalledWith(
        'Empty-value text "No project" rendered while data was pending.'
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('findPlaceholderText', () => {
  /**
   * Renders markup and finds its empty-value text.
   *
   * @param ui - The markup to render.
   * @param options - The patterns to look for.
   * @returns The matched texts.
   */
  function texts(
    ui: ReactElement,
    options?: Parameters<typeof findPlaceholderText>[1]
  ): string[] {
    const { container } = render(ui);
    return findPlaceholderText(container, options).map((match) => match.text);
  }

  it('matches the default patterns and reports the innermost element', () => {
    expect(
      texts(
        <div>
          <span>
            <b>None</b>
          </span>
          <span>N/A</span>
          <span>No open issues</span>
          <span>Unknown</span>
        </div>
      )
    ).toEqual(['None', 'N/A', 'No open issues', 'Unknown']);
  });

  it('leaves ordinary text alone', () => {
    expect(
      texts(
        <p>
          Nobody knows. <span>No way this is a placeholder sentence today</span>
        </p>
      )
    ).toEqual([]);
  });

  it('flags a dash only when it fills a whole cell', () => {
    expect(
      texts(
        <div>
          <table>
            <tbody>
              <tr>
                <td>{'\u2014'}</td>
                <td>{'3 \u2014 4'}</td>
              </tr>
            </tbody>
          </table>
          <span>{'\u2014'}</span>
        </div>
      )
    ).toEqual(['\u2014']);
    expect(
      texts(<div role="gridcell">{'\u2014'}</div>, { cellDash: false })
    ).toEqual([]);
  });

  it('replaces the default patterns and adds exact strings', () => {
    expect(
      texts(
        <div>
          <span>None</span>
          <span>Untitled</span>
          <span>Nothing yet</span>
        </div>,
        { pendingText: [/^untitled$/i], extraText: ['Nothing yet'] }
      )
    ).toEqual(['Untitled', 'Nothing yet']);
    expect(DEFAULT_PLACEHOLDER_PATTERNS.length).toBeGreaterThan(0);
  });
});
