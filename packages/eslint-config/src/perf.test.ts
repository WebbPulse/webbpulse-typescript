import { Linter, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';

import { perfPlugin, perfRules } from '../perf/index.js';

const STANDUPLESS_CALLEES = [
  'listProjects',
  'getTriageSummary',
  'listViews',
  'getInboxCount',
  'getReviews',
  'getPulseCount',
  'getTeam',
  'getMembers',
  'markRead',
  'acceptInvite',
  'listWorkspaces',
];

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
  settings: { 'webbpulse-perf': { requestCallees: STANDUPLESS_CALLEES } },
});

const HOOK_FILE = 'src/hooks/useThing.ts';
const COMPONENT_FILE = 'src/components/Thing.tsx';
const SERVICE_FILE = 'src/lib/service.ts';

const USE_WORKSPACE_PROJECTS = `
export const listAllProjects = async (
  workspaceId: string,
  teamId: string,
  signal?: AbortSignal,
  includeSubTeams = false,
  narrowing: ProjectNarrowing = {}
): Promise<ProjectRead[]> => {
  const projects: ProjectRead[] = [];
  let cursor: string | null = null;
  do {
    const page = await listProjects(
      workspaceId,
      {
        ...narrowing,
        ...(teamId === '' ? {} : { team_id: teamId }),
        ...(teamId !== '' && includeSubTeams
          ? { include_sub_teams: true }
          : {}),
        ...(cursor === null ? {} : { cursor }),
      },
      signal
    );
    projects.push(...page.projects);
    if (page.next_cursor !== null && page.next_cursor === cursor) break;
    cursor = page.next_cursor;
  } while (cursor !== null);
  return projects;
};
`;

const SIDEBAR_DATA_PROVIDER = `
export const SIDEBAR_POLL_MS = 60000;

export const SidebarDataProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { workspace } = useWorkspace();
  const auth = useQueryAuth();
  const workspaceId = workspace?.id ?? '';
  const enabled = workspaceId !== '';
  useRealtime(workspaceId);
  const noticedPollMs = useRealtimePollMs(SIDEBAR_POLL_MS);

  const { data: triage } = usePolledQuery(
    ({ signal }) => getTriageSummary(workspaceId, signal),
    { intervalMs: noticedPollMs, enabled, queryKey: triageSummaryKey(workspaceId), auth }
  );
  const { data: views } = usePolledQuery(
    ({ signal }) => listViews(workspaceId, { scope: 'all' }, signal),
    { intervalMs: SIDEBAR_POLL_MS, enabled, queryKey: viewsKey(workspaceId, 'all', ''), auth }
  );
  const { data: inboxCount } = usePolledQuery(
    ({ signal }) => getInboxCount(workspaceId, signal),
    { intervalMs: noticedPollMs, enabled, queryKey: inboxCountKey(workspaceId), auth }
  );
  const { data: reviews } = usePolledQuery(
    ({ signal }) => getReviews(workspaceId, signal),
    { intervalMs: SIDEBAR_POLL_MS, enabled, queryKey: reviewsKey(workspaceId), auth }
  );
  const { data: pulseCount } = usePolledQuery(
    ({ signal }) => getPulseCount(workspaceId, signal),
    { intervalMs: SIDEBAR_POLL_MS, enabled, queryKey: pulseCountKey(workspaceId), auth }
  );

  const value = useMemo(
    () => ({ workspaceId, triage, views, inboxCount, reviews, pulseCount }),
    [workspaceId, triage, views, inboxCount, reviews, pulseCount]
  );
  return <SidebarDataContext.Provider value={value}>{children}</SidebarDataContext.Provider>;
};
`;

const SIDEBAR_HAND_ROLLED = `
export const SidebarDataProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? '';
  const [inboxCount, setInboxCount] = useState<number | null>(null);
  const [triage, setTriage] = useState<TriageSummaryRead | null>(null);

  useEffect(() => {
    if (workspaceId === '') return undefined;
    const read = async () => {
      setInboxCount(await getInboxCount(workspaceId));
      setTriage(await getTriageSummary(workspaceId));
    };
    void read();
    const timer = setInterval(() => void read(), SIDEBAR_POLL_MS);
    return () => clearInterval(timer);
  }, [workspaceId]);

  return <SidebarDataContext.Provider value={{ workspaceId, inboxCount, triage }}>{children}</SidebarDataContext.Provider>;
};
`;

describe('webbpulse-perf', () => {
  tester.run('no-fetch-in-effect', perfRules['no-fetch-in-effect'], {
    valid: [
      {
        code: SIDEBAR_DATA_PROVIDER,
        filename: 'src/contexts/SidebarDataContext.tsx',
      },
      {
        code: `useEffect(() => {
          const onFocus = () => { void fetch('/api/ping'); };
          window.addEventListener('focus', onFocus);
          return () => window.removeEventListener('focus', onFocus);
        }, []);`,
        filename: HOOK_FILE,
      },
      {
        code: `useEffect(() => { void markRead(issueId); }, [issueId]);`,
        filename: HOOK_FILE,
      },
      {
        code: `useEffect(() => {
          void fetch('/api/events', { method: 'POST', body: payload });
        }, [payload]);`,
        filename: HOOK_FILE,
      },
      {
        code: `useEffect(() => { void apiClient.post('/seen', { id }); }, [id]);`,
        filename: HOOK_FILE,
      },
      {
        code: `useEffect(() => { document.title = title; }, [title]);`,
        filename: HOOK_FILE,
      },
      {
        code: `const load = () => fetch('/api/items');
        useEffect(() => { const cache = new Map(); cache.get('x'); }, []);`,
        filename: HOOK_FILE,
      },
      {
        code: `useMemo(() => fetch('/api/items'), []);`,
        filename: HOOK_FILE,
      },
    ],
    invalid: [
      {
        code: `useEffect(() => {
          fetch('/api/items').then((r) => r.json()).then(setItems);
        }, []);`,
        filename: HOOK_FILE,
        errors: [{ messageId: 'fetchInEffect', data: { hook: 'useEffect' } }],
      },
      {
        code: `React.useLayoutEffect(() => {
          void (async () => { setTeam(await getTeam(teamId)); })();
        }, [teamId]);`,
        filename: HOOK_FILE,
        errors: [
          { messageId: 'fetchInEffect', data: { hook: 'useLayoutEffect' } },
        ],
      },
      {
        code: `const load = useCallback(async () => {
          const response = await apiClient.get('/teams');
          setTeams(response.data);
        }, []);
        useEffect(() => { void load(); }, [load]);`,
        filename: HOOK_FILE,
        errors: [{ messageId: 'fetchInEffect' }],
      },
      {
        code: `async function loadMembers(id: string) { return getMembers(id); }
        useEffect(() => { loadMembers(teamId).then(setMembers); }, [teamId]);`,
        filename: HOOK_FILE,
        errors: [{ messageId: 'fetchInEffect' }],
      },
      {
        code: `useEffect(() => {
          void this.client.request('GET', '/me').then(setMe);
        }, []);`,
        filename: HOOK_FILE,
        errors: [{ messageId: 'fetchInEffect' }],
      },
      {
        code: SIDEBAR_HAND_ROLLED,
        filename: 'src/contexts/SidebarDataContext.tsx',
        errors: [{ messageId: 'fetchInEffect' }],
      },
    ],
  });

  tester.run('no-interval-polling', perfRules['no-interval-polling'], {
    valid: [
      {
        code: SIDEBAR_DATA_PROVIDER,
        filename: 'src/contexts/SidebarDataContext.tsx',
      },
      {
        code: `export function RelativeTime() {
          const [now, setNow] = useState(Date.now());
          useEffect(() => {
            const timer = setInterval(() => setNow(Date.now()), 1000);
            return () => clearInterval(timer);
          }, []);
          return <span>{now}</span>;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function useDebounced(value: string) {
          useEffect(() => {
            const timer = setTimeout(() => void fetch('/api/search?q=' + value), 300);
            return () => clearTimeout(timer);
          }, [value]);
        }`,
        filename: HOOK_FILE,
      },
      {
        code: `export function startHeartbeat() {
          setInterval(() => void fetch('/api/heartbeat'), 30000);
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export function useTicker() {
          useEffect(() => {
            const timer = setInterval(() => refetch(), 5000);
            return () => clearInterval(timer);
          }, []);
        }`,
        filename: HOOK_FILE,
      },
      {
        code: `export function usePresence() {
          useEffect(() => {
            const timer = setInterval(() => void apiClient.post('/presence', {}), 30000);
            return () => clearInterval(timer);
          }, []);
        }`,
        filename: HOOK_FILE,
      },
    ],
    invalid: [
      {
        code: SIDEBAR_HAND_ROLLED,
        filename: 'src/contexts/SidebarDataContext.tsx',
        errors: [
          { messageId: 'intervalPolling', data: { timer: 'setInterval' } },
        ],
      },
      {
        code: `export function useInboxCount(workspaceId: string) {
          useEffect(() => {
            const id = window.setInterval(async () => {
              setCount(await getInboxCount(workspaceId));
            }, 60000);
            return () => window.clearInterval(id);
          }, [workspaceId]);
        }`,
        filename: HOOK_FILE,
        errors: [{ messageId: 'intervalPolling' }],
      },
      {
        code: `export function useStatus() {
          useEffect(() => {
            let timer: ReturnType<typeof setTimeout>;
            const tick = async () => {
              setStatus(await fetch('/api/status'));
              timer = setTimeout(tick, 5000);
            };
            void tick();
            return () => clearTimeout(timer);
          }, []);
        }`,
        filename: HOOK_FILE,
        errors: [
          { messageId: 'intervalPolling', data: { timer: 'setTimeout' } },
        ],
      },
      {
        code: `async function poll() {
          await apiClient.get('/jobs');
          setTimeout(() => { void poll(); }, 2000);
        }`,
        filename: COMPONENT_FILE,
        errors: [
          { messageId: 'intervalPolling', data: { timer: 'setTimeout' } },
        ],
      },
    ],
  });

  tester.run('no-serial-pagination', perfRules['no-serial-pagination'], {
    valid: [
      {
        code: `export const listAllProjects = async (workspaceId: string) => {
          const page = await listProjects(workspaceId, { limit: 1000 });
          return page.projects;
        };`,
        filename: HOOK_FILE,
      },
      {
        code: `export async function exportAll() {
          let cursor: string | null = null;
          do {
            const page = await listProjects(workspaceId, { cursor, limit: 500 });
            rows.push(...page.projects);
            cursor = page.next_cursor;
          } while (cursor !== null);
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function waitForJob(id: string) {
          let job = await apiClient.get('/jobs/' + id);
          while (job.data.status !== 'done') {
            await sleep(1000);
            job = await apiClient.get('/jobs/' + job.data.id);
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function loadEach(ids: string[]) {
          for (const id of ids) {
            const team = await getTeam(id);
            teams.push(team);
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function drain() {
          while (queue.length > 0) {
            const next = queue.shift();
            await apiClient.post('/items', next);
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function sweep() {
          for (let i = 0; i < 3; i++) {
            const cursor = await getCursor();
            const page = await listProjects(workspaceId, { cursor });
            rows.push(page);
          }
        }`,
        filename: SERVICE_FILE,
      },
    ],
    invalid: [
      {
        code: USE_WORKSPACE_PROJECTS,
        filename: 'src/hooks/useWorkspaceProjects.ts',
        errors: [{ messageId: 'serialPagination' }],
      },
      {
        code: `export async function all() {
          let after: string | undefined;
          for (;;) {
            const { items, nextToken } = await apiClient.get('/items', { query: { after } });
            out.push(...items);
            if (!nextToken) break;
            after = nextToken;
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'serialPagination' }],
      },
      {
        code: `export async function all() {
          let cursor = '';
          while (true) {
            const response = await fetch('/api/items?cursor=' + cursor);
            const body = await response.json();
            out.push(...body.items);
            if (!body.next) return out;
            cursor = body.next;
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'serialPagination' }],
      },
    ],
  });

  tester.run('no-full-drain', perfRules['no-full-drain'], {
    valid: [
      {
        code: `export async function exportIssues(signal: AbortSignal) {
          const issues = await readAllPages({ reason: 'export', fetchPage: readIssuePage, signal });
          return toCsv(issues);
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function firstPage(workspaceId: string) {
          const page = await listProjects(workspaceId, { cursor: null, limit: 50 });
          return { projects: page.projects, nextCursor: page.next_cursor };
        }`,
        filename: HOOK_FILE,
      },
      {
        code: `export async function process(cursor: string) {
          while (cursor !== '') {
            await apiClient.post('/process', { cursor });
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function render(page: Page) {
          while (page.hasMore) {
            await paint(page.items);
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export function moveToEnd(text: string) {
          let cursor = 0;
          while (cursor < text.length) {
            cursor = text.indexOf(' ', cursor) + 1 || text.length;
          }
          return cursor;
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export function useExportRows() {
          return useAllPages({ reason: 'export' });
        }`,
        filename: HOOK_FILE,
      },
      {
        code: `export async function retry(cursor: string, attempts: number) {
          const page = await listProjects(workspaceId, { cursor });
          return page;
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function pollUntilDone(maxAttempts: number) {
          for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            const status = await getStatus(jobId);
            if (status.done) break;
            await sleep(1000);
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export async function firstNonEmpty(cursor: string | null) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const page = await getPage(cursor);
            if (page.cursor === null) break;
            out.push(...page.items);
          }
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `export function scan(text: string) {
          let cursor = 0;
          while (true) {
            cursor = text.indexOf(' ', cursor) + 1;
            if (cursor === 0) break;
          }
        }`,
        filename: SERVICE_FILE,
      },
    ],
    invalid: [
      {
        code: `export async function listAll(maxPages: number) {
          const items: Item[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < maxPages; page += 1) {
            const result = await fetchPage(cursor);
            items.push(...result.items);
            if (result.cursor === null) break;
            cursor = result.cursor;
          }
          return items;
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 4 }],
      },
      {
        code: `export async function all() {
          let cursor: string | null = null;
          while (true) {
            const page = await apiClient.get('/items', { query: { cursor } });
            out.push(...page.items);
            if (!page.next_cursor) break;
            cursor = page.next_cursor;
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 3 }],
      },
      {
        code: `export async function all() {
          let nextCursor: string | undefined;
          for (;;) {
            const page = await getPage(nextCursor);
            out.push(...page.items);
            if (!page.hasMore) {
              return out;
            }
            nextCursor = page.nextCursor;
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 3 }],
      },
      {
        code: USE_WORKSPACE_PROJECTS,
        filename: 'src/hooks/useWorkspaceProjects.ts',
        errors: [{ messageId: 'drainLoop', line: 11 }],
      },
      {
        code: `export async function exportAll() {
          let cursor: string | null = null;
          do {
            const page = await listProjects(workspaceId, { cursor, limit: 500 });
            rows.push(...page.projects);
            cursor = page.next_cursor;
          } while (cursor !== null);
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 3 }],
      },
      {
        code: `export async function all() {
          let hasMore = true;
          let nextPageToken: string | undefined;
          while (hasMore) {
            ({ items, hasMore, nextPageToken } = await apiClient.get('/items', { query: { nextPageToken } }));
            out.push(...items);
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 4 }],
      },
      {
        code: `export async function all() {
          let page = await apiClient.get('/items');
          while (page.data.nextCursor) {
            out.push(...page.data.items);
            page = await apiClient.get('/items', { query: { cursor: page.data.nextCursor } });
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 3 }],
      },
      {
        code: `export async function all() {
          for (let page = await getPage(null); page.next_cursor !== null; page = await getPage(page.next_cursor)) {
            out.push(...page.items);
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 2 }],
      },
      {
        code: `export async function all() {
          let cursor: string | null = null;
          for (; cursor !== undefined; ) {
            const page = await getPage(cursor);
            out.push(...page.items);
            cursor = page.next_cursor ?? undefined;
          }
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainLoop', line: 3 }],
      },
      {
        code: `export async function fetchAll(cursor?: string): Promise<Item[]> {
          const page = await apiClient.get('/items', { query: { cursor, limit: 100 } });
          if (!page.data.next_cursor) return page.data.items;
          return [...page.data.items, ...(await fetchAll(page.data.next_cursor))];
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'drainRecursion', line: 4 }],
      },
      {
        code: `const loadAll = async (after: string | null, acc: Item[]): Promise<Item[]> => {
          const page = await getPage(after);
          return page.hasMore ? loadAll(page.nextCursor, [...acc, ...page.items]) : acc;
        };`,
        filename: HOOK_FILE,
        errors: [{ messageId: 'drainRecursion', line: 3 }],
      },
    ],
  });

  tester.run('prefer-parallel-reads', perfRules['prefer-parallel-reads'], {
    valid: [
      {
        code: `async function accept() {
          await acceptInvite(token);
          const after = await listWorkspaces(controller.signal);
          return after;
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function load() {
          const team = await getTeam(teamId);
          const members = await getMembers(team.id);
          return { team, members };
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function load() {
          const { data: me } = await apiClient.get('/me');
          const workspaces = await apiClient.get('/users/' + me.id + '/workspaces');
          return workspaces;
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function load() {
          const [team, members] = await Promise.all([getTeam(teamId), getMembers(teamId)]);
          return { team, members };
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function save() {
          await apiClient.post('/issues', body);
          const list = await apiClient.get('/issues');
          return list;
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function load() {
          const team = await getTeam(teamId);
          setTeam(team);
          const members = await getMembers(teamId);
          return members;
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function load() {
          const a = await loadLocal(teamId);
          const b = await readCache(teamId);
          return [a, b];
        }`,
        filename: SERVICE_FILE,
      },
      {
        code: `async function load() {
          const response = await fetch('/api/team');
          const body = await response.json();
          return body;
        }`,
        filename: SERVICE_FILE,
      },
    ],
    invalid: [
      {
        code: `async function load() {
          const team = await getTeam(teamId);
          const members = await getMembers(teamId);
          return { team, members };
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'parallelReads', data: { count: '2' }, line: 2 }],
      },
      {
        code: `async function load() {
          const me = (await apiClient.get('/me')).data;
          const teams = await apiClient.get('/teams');
          const views = await apiClient.get('/views');
          const detail = await apiClient.get('/teams/' + teams.data[0].id);
          return { me, teams, views, detail };
        }`,
        filename: SERVICE_FILE,
        errors: [
          {
            messageId: 'parallelReads',
            data: { count: '3' },
            line: 2,
            endLine: 4,
          },
        ],
      },
      {
        code: `async function load() {
          await fetch('/api/a');
          await fetch('/api/b', { method: 'GET' });
        }`,
        filename: SERVICE_FILE,
        errors: [{ messageId: 'parallelReads', data: { count: '2' } }],
      },
    ],
  });

  tester.run('no-length-as-total', perfRules['no-length-as-total'], {
    valid: [
      {
        code: `export function Tags() {
          const tags = ['a', 'b'];
          return <p>{tags.length} results</p>;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function Issues() {
          const { items } = usePagedList(listIssues);
          return items.length > 0 ? <p>Showing results</p> : null;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function Issues() {
          const { items } = usePagedList(listIssues);
          return <p>{items.length === 0 ? 'No' : 'Some'} results</p>;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function Issues() {
          const { items, total, hasMore } = usePagedList(listIssues);
          return <p>{formatCount({ total, loadedCount: items.length, hasMore })} results</p>;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function Issues() {
          const list = useInfiniteList(listIssues);
          return <Count total={list.total} loadedCount={list.items.length} hasMore={list.hasMore} />;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function Issues() {
          const { items } = usePagedList(listIssues);
          return <ul data-size={items.length}>{items.map((item) => <li key={item.id}>{item.title}</li>)}</ul>;
        }`,
        filename: COMPONENT_FILE,
      },
      {
        code: `export function Issues() {
          const { items } = usePagedList(listIssues);
          return <p>{items.length && <span>Loaded</span>}</p>;
        }`,
        filename: COMPONENT_FILE,
      },
    ],
    invalid: [
      {
        code: `export function Issues() {
          const { items } = usePagedList(listIssues);
          return <p>{items.length} results</p>;
        }`,
        filename: COMPONENT_FILE,
        errors: [
          { messageId: 'lengthAsTotal', data: { name: 'items' }, line: 3 },
        ],
      },
      {
        code: `export function Issues() {
          const list = useInfiniteList(listIssues);
          return <p>Showing {list.items.length}</p>;
        }`,
        filename: COMPONENT_FILE,
        errors: [
          {
            messageId: 'lengthAsTotal',
            data: { name: 'list.items' },
            line: 3,
          },
        ],
      },
      {
        code: `export function Export() {
          const { rows } = useAllPages(listRows, { reason: 'export' });
          return <Badge count={rows.length} />;
        }`,
        filename: COMPONENT_FILE,
        errors: [{ messageId: 'lengthAsTotal', data: { name: 'rows' } }],
      },
      {
        code: `export function Issues() {
          const { items: issues } = api.usePagedList(listIssues);
          return <Header label={\`\${issues.length} items found\`} />;
        }`,
        filename: COMPONENT_FILE,
        errors: [{ messageId: 'lengthAsTotal', data: { name: 'issues' } }],
      },
      {
        code: `export function Issues() {
          const { data } = useInfiniteList(listIssues);
          return <p>{page} of {data!.items.length}</p>;
        }`,
        filename: COMPONENT_FILE,
        errors: [{ messageId: 'lengthAsTotal', data: { name: 'data!.items' } }],
      },
      {
        code: `export function Issues() {
          const { items } = usePagedList(listIssues);
          return <Summary total={items.length} />;
        }`,
        filename: COMPONENT_FILE,
        errors: [{ messageId: 'lengthAsTotal', data: { name: 'items' } }],
      },
      {
        code: `export function Issues() {
          const list = useInfiniteList(listIssues);
          return <Count total={list.items.length} loadedCount={list.items.length} />;
        }`,
        filename: COMPONENT_FILE,
        errors: [
          {
            messageId: 'lengthAsTotal',
            data: { name: 'list.items' },
            column: 32,
          },
        ],
      },
      {
        code: `export function Issues() {
          const { items, hasMore } = usePagedList(listIssues);
          return <p>{formatCount({ total: items.length, loadedCount: items.length, hasMore })}</p>;
        }`,
        filename: COMPONENT_FILE,
        errors: [
          {
            messageId: 'lengthAsTotal',
            data: { name: 'items' },
            column: 43,
          },
        ],
      },
    ],
  });
});

describe('webbpulse-perf settings', () => {
  it('rejects a requestCallees setting that is not a list of strings', () => {
    const linter = new Linter({ configType: 'flat' });
    expect(() =>
      linter.verify('const a = 1;', {
        plugins: { 'webbpulse-perf': perfPlugin },
        settings: { 'webbpulse-perf': { requestCallees: 'listProjects' } },
        rules: { 'webbpulse-perf/prefer-parallel-reads': 'error' },
      })
    ).toThrow(/requestCallees must be an array of strings/);
  });

  it('rejects a callee pattern with more than two segments', () => {
    const linter = new Linter({ configType: 'flat' });
    expect(() =>
      linter.verify('const a = 1;', {
        plugins: { 'webbpulse-perf': perfPlugin },
        settings: { 'webbpulse-perf': { requestCallees: ['a.b.c'] } },
        rules: { 'webbpulse-perf/prefer-parallel-reads': 'error' },
      })
    ).toThrow(/must be "name" or "object.name"/);
  });

  it('reports nothing for a product callee until settings name it', () => {
    const linter = new Linter({ configType: 'flat' });
    const code = `async function load() {
      const team = await getTeam(teamId);
      const members = await getMembers(teamId);
      return { team, members };
    }`;
    const config = {
      plugins: { 'webbpulse-perf': perfPlugin },
      rules: { 'webbpulse-perf/prefer-parallel-reads': 'error' as const },
    };
    expect(linter.verify(code, config)).toEqual([]);
    expect(
      linter.verify(code, {
        ...config,
        settings: { 'webbpulse-perf': { requestCallees: ['get*'] } },
      })
    ).toHaveLength(1);
  });
});
