import { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { createApi, type BaseQueryFn } from '@reduxjs/toolkit/query/react';

type Row = {
  path: string;
  name: string;
  size: number;
  alloc: number;
  kind?: string;
  mtime?: number;
  scanned?: number;
};
type Status = {
  root: string;
  available: boolean;
  state: string;
  current: number;
  gen: number;
  phase: string;
  walked: number;
  totals: null | {
    bytes: number;
    alloc: number;
    nfiles: number;
    scanned: number;
  };
};
type Call = { action: string; args?: object };
type Client = { call: (name: string, args: object) => Promise<unknown> };
declare const claude: { use(name: 'slop'): Promise<Client> };
declare const NCDU: {
  fmt: { bytes: (n: number) => string };
  treemap: {
    render: (
      items: { label: string; path: string; value: number }[],
      opts: { onPick: (path: string) => void },
    ) => SVGElement;
  };
};
const bytes = NCDU.fmt.bytes;
let client: Promise<Client>;
const baseQuery: BaseQueryFn<Call, unknown, string> = async ({
  action,
  args,
}) => {
  try {
    client ??= claude.use('slop');
    return { data: await (await client).call(action, args || {}) };
  } catch (e) {
    return { error: String(e) };
  }
};
const disk = createApi({
  baseQuery,
  tagTypes: ['Status'],
  endpoints: (build) => ({
    status: build.query<Status, void>({
      query: () => ({ action: 'scan.status' }),
      providesTags: ['Status'],
    }),
    control: build.mutation<Status, Call>({
      query: (call) => call,
      invalidatesTags: ['Status'],
    }),
    list: build.query<
      { results: { rows: Row[]; gen: number }[] },
      { path: string; gen: number; sort: string }
    >({
      query: ({ path, sort }) => ({
        action: 'q.runMany',
        args: {
          binds: ['dirs', 'tree'].map((op) => ({
            id: op,
            ir: {
              op: 'orderBy',
              field: sort,
              dir: 'desc',
              of: {
                op: 'where',
                field: 'parent',
                cmp: 'eq',
                value: path,
                of: { op, path },
              },
            },
          })),
        },
      }),
      keepUnusedDataFor: 0,
    }),
  }),
});
const store = configureStore({
  reducer: { [disk.reducerPath]: disk.reducer },
  middleware: (g) => g().concat(disk.middleware),
  devTools: false,
});

function Directory({ root, gen }: { root: string; gen: number }) {
  const [path, go] = useState(root);
  const [sort, setSort] = useState('alloc');
  const [filter, setFilter] = useState('');
  const [selected, select] = useState<Row>();
  const map = useRef<HTMLDivElement>(null);
  const { currentData, error } = disk.useListQuery({ path, gen, sort });
  const [dirs, files] = currentData?.results || [];
  const enter = (p: string) => {
    go(p);
    setFilter('');
    select(undefined);
  };
  useEffect(() => {
    const el = map.current;
    if (!el || !dirs) return;
    el.replaceChildren(
      NCDU.treemap.render(
        dirs.rows.map((d) => ({
          path: d.path,
          label: d.name,
          value: sort === 'size' ? d.size : d.alloc,
        })),
        { onPick: enter },
      ),
    );
  }, [dirs, sort]);
  const rows = [...(dirs?.rows || []), ...(files?.rows || [])].filter((r) =>
    r.name.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <section>
      <nav>
        <button
          disabled={path === root}
          onClick={() => enter(path.slice(0, path.lastIndexOf('/')))}
        >
          ↑ Parent
        </button>
        <strong>{path}</strong>
        <input
          type="search"
          aria-label="Filter names"
          placeholder="Filter this directory"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          aria-label="Order by"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="alloc">Allocated first</option>
          <option value="size">Largest first</option>
        </select>
      </nav>
      {error ? (
        <p role="alert">{String(error)}</p>
      ) : !currentData ? (
        <p>Reading index…</p>
      ) : dirs.gen !== gen ? (
        <p>Refreshing result…</p>
      ) : (
        <>
          <div className="grid">
            <div>
              {(dirs.rows.length === 5000 || files.rows.length === 5000) && (
                <p>
                  Showing up to 5,000 directories and 5,000 files. Filter
                  applies to displayed rows.
                </p>
              )}
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Length</th>
                    <th>Allocated</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.path}>
                      <td>
                        <button
                          onClick={() => (r.kind ? select(r) : enter(r.path))}
                        >
                          {r.kind ? '' : '▸ '}
                          {r.name}
                          {r.scanned === 2 ? ' · partial' : ''}
                        </button>
                      </td>
                      <td>{bytes(r.size)}</td>
                      <td>{bytes(r.alloc)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <p>No matching entries in this index.</p>}
            </div>
            <aside>
              <h2>Subdirectory usage</h2>
              <div ref={map} />
              {!dirs.rows.length && <p>No subdirectories indexed.</p>}
              <h2>File metadata</h2>
              {selected ? (
                <>
                  <strong>{selected.path}</strong>
                  <p>
                    {selected.kind} · {selected.size.toLocaleString()} bytes
                    long · {selected.alloc.toLocaleString()} bytes allocated
                  </p>
                  {selected.mtime ? (
                    <p>
                      Modified{' '}
                      {new Date(selected.mtime * 1000).toLocaleString()}
                    </p>
                  ) : null}
                </>
              ) : (
                <p>Select a file to inspect its metadata.</p>
              )}
            </aside>
          </div>
        </>
      )}
    </section>
  );
}

function App() {
  const [poll, setPoll] = useState(0);
  const {
    data: s,
    error,
    refetch,
  } = disk.useStatusQuery(undefined, { pollingInterval: poll });
  const [control, result] = disk.useControlMutation();
  const running = s?.state === 'running';
  useEffect(() => {
    setPoll(running ? 1000 : 0);
  }, [running]);
  if (!s) return <p>{error ? String(error) : 'Connecting…'}</p>;
  const t = s.totals;
  return (
    <>
      <header>
        <div>
          <small>PRIVATE · READ ONLY</small>
          <h1>Disk usage</h1>
        </div>
        <button onClick={refetch}>Refresh</button>
        <button
          className="primary"
          disabled={result.isLoading || (!running && !s.available)}
          onClick={() =>
            control(
              running
                ? { action: 'scan.cancel', args: { gen: s.gen } }
                : { action: 'scan.start' },
            )
          }
        >
          {running ? 'Cancel scan' : t ? 'Rescan' : 'Scan directory'}
        </button>
      </header>
      {!s.available && (
        <p role="alert">
          Filesystem grant unavailable. Only saved results can be viewed.
        </p>
      )}
      {(error || result.error) && (
        <p role="alert">{String(error || result.error)}</p>
      )}
      <p role="status">
        Scan {s.gen} · {s.state}{' '}
        {running || s.state === 'failed' ? s.phase : ''} ·{' '}
        {s.walked.toLocaleString()} entries visited
      </p>
      {t && (
        <>
          <div className="metrics">
            <strong>{bytes(t.alloc)} allocated</strong>
            <span>{bytes(t.bytes)} unique length</span>
            <span>{t.nfiles.toLocaleString()} entries</span>
            <span>Result {s.current}</span>
          </div>
          {t.scanned === 2 && (
            <p role="alert">
              Partial coverage. Inaccessible entries are excluded from totals.
            </p>
          )}
          <Directory key={s.current} root={s.root} gen={s.current} />
        </>
      )}
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <App />
  </Provider>,
);
