# Private disk usage

Slop serves the workbench and stores snapshots in SQLite. The only program
that visits a directory is the independent Linux command in ../disk-scan.
The launcher uses the existing Slop worktree at ../../slop-worktrees/ncdu-hostfs
(the checkout name predates removal of the extension). Use Slop commit
078e3468 or its descendants, Go with SQLite support, Node, pnpm, Python 3,
Bash, OpenSSL and tmux. Run as an ordinary user.

## Start and publish

Run these commands from private-app. The smoke test creates a disposable
profile with a random name and loopback port, exercises login and ingestion
and removes its own profile. The next two commands create a fresh persistent
profile. Skip start on an installed profile. Issue a publisher once per source.

```sh
pnpm install --frozen-lockfile
python3 smoke.py
./run.sh start
./run.sh publisher laptop
./run.sh login --open
```

Follow both links on the private one-time page within two minutes. The workbench
is at http://apps.localhost:18320/ncdu. Keep login pages, archives, credentials
and the state directory private. The publisher command prints the URL and
credential path. Never put the token value on the command line.

```sh
cd ../disk-scan
go run ./cmd/disk-scan /home/manuel/code/others --source laptop \
  --archive ../private-app/state/others.ndjson \
  --publish http://apps.localhost:18320/ncdu/api \
  --token-file ../private-app/state/publisher-laptop.token
```

The scanner and receiver use protocol version 2. Finish active uploads using
the versions that started them before running `./run.sh deploy` on that
profile. A version 1 archive needs its original program and receiver.
Completed generations remain queryable because the SQLite schema is unchanged.
Use a new scan to produce a version 2 archive.

Each archive needs a fresh filename outside the scanned directory. Omit
both publishing options to collect offline. After a network interruption,
use the same destination and token options with `--replay PATH` in place
of the directory, source, exclusions and archive flags. A replay sends
the original batches. Matching receipts prevent duplicate insertion.

## Separate home profile

The installed home profile uses port 18321. On a new installation create
it with `./run.sh start --profile home --port 18321`. Run the following
from private-app. Named profiles live in /var/tmp, which may be reclaimed
by the operating system. Back up important data separately.

```sh
./run.sh login --profile home --open
./run.sh publisher --profile home home
cd ../disk-scan
profile="/var/tmp/ncdu-$(id -u)-home"
go run ./cmd/disk-scan /home/manuel --source home \
  --exclude code/wesen/2026-12-13--ncdu-agent/private-app/state \
  --exclude code/wesen/2026-12-13--ncdu-agent/private-app/sign-in \
  --archive "$profile/home.ndjson" \
  --publish http://apps.localhost:18321/ncdu/api \
  --token-file "$profile/publisher-home.token"
```

When the root equals the account home, inventory.Exclusions adds these
literal exclusions. Repeat --exclude for other sensitive paths including
any custom private data directories. Excluding .env still allows project/.env.

```text
.ssh  .gnupg  .aws  .azure  .kube  .docker  .config  .password-store
.local/share/keyrings  .local/share/kwalletd  .mozilla  .thunderbird
.codex  .claude  .pi  .pki  .netrc  .git-credentials  .npmrc  .env
```

Files are indexed under /demo. Directory totals charge multiply linked
files once, at the lexicographically first visible path. Exclusions and
errors mark partial results. Symlinks, mounts and special files are never
followed. Filenames and metadata can be sensitive. Publishing a source
allows its delegate to supply measurements. Only issue credentials to trusted
collectors. Revoke a compromised delegate in Slop before replacing its file.

## Check publication

```sh
./run.sh cli --profile home call ncdu1 scan.status '{}' -o json
./run.sh cli --profile home call ncdu1 scan.list '{}' -o json
./run.sh stop --profile home
./run.sh restart --profile home
```

The first index appears automatically after completion. Choose Refresh to
pick up a later upload. In the console run `/eval return await fx.snapshots()`
and then `/eval return await source("home").latest().files().top(5).run()`.
Replace latest() with at(gen) to pin a published generation. The unqualified
queries select the highest completed generation. Scan again to collect changes.

## Agent and console

The private profile uses the original ncdu-app dock. Manual JavaScript works
without a provider. Enter these commands separately in Agent with Ctrl+Enter.

```js
/eval return await files().top(5).run()
/eval return await fx.status()
/eval return await save("large", files().bigger("10MB").top(20))
/eval return await ui.tile({v:1,title:"Large",blocks:[{kind:"table",columns:["path","size"],bind:{saved:"large"}}]})
```

## Query help and previews

After deploying, reload the page and use **+ Thread** so Slop opens a session
with the new prompt. Existing conversations retain their original instructions.
The Docs pane and the console share the private runtime reference.

```js
/eval return help()
/eval return help("paths")
/eval return help.search("last modified")
/eval return help.examples("cleanup")
/eval return dirs("/demo").doc()
```

Paste the following as one message and press Ctrl+Enter.

```js
/eval const q = dirs("/demo")
  .where("name", "in", ["node_modules", ".venv"])
  .orderBy("alloc", "desc").limit(10).withActivity()
return ui.preview({title:"Dependency folders", blocks:[ui.table(q)]})
```

Click a live directory path to browse or a newest file path to inspect it.
**Open as tile** saves the query. Saving with an existing title updates that
tile. Reopening a thread displays retained table rows as a static snapshot.
Very large preview results omit rows to fit the existing tool response budget.
Keep the query small when the results must be present in the transcript.

Use `.where("path","in",paths)` for exact matches and `.under(path)` for a
subtree. Membership does not preserve input order. The old `.at()` is gone.
Activity is computed only on the returned directory page. It requires a final
limit. Dates are file modification times in UTC and may include clock errors.
An empty directory returns null activity fields. Use `scanned` to check whether
a directory is partial. A grouped query uses `key` and `files`, whereas a
directory row uses `name` and `nfiles`.

## Write and download a report

On an existing installation, run `pnpm install --frozen-lockfile` in
`private-app` before `./run.sh deploy` to install the local report build
dependencies. Refresh the workbench and choose **+ Thread** for the latest
agent instructions. With chat enabled, click **Write report**. This puts an
editable request in the composer and preserves your draft as additional
context. Customize the scope, then send. For example, you can add this
instruction to the request.

> Focus on dependency directories under /demo. Compare the largest five by
> allocated MiB. For each, include a representative file path, the evidence
> for the recommendation, and what I need to verify before cleaning up.

The usual review controls apply to queries and sharing their results with
Lunaroute. The agent has access to indexed metadata only. Review its units,
coverage, estimates and recommendations against the measured rows. The app
does not independently verify claims or run cleanup actions.

The **Reports** tile opens automatically when a final answer starts with a
level-one Markdown heading or contains a Mermaid fence. Use the picker to
switch revisions, including partial results and reports from closed chats.
The tile reads your saved conversations. Only its position is saved with
the layout. Use **Copy Markdown** for source or **Copy reference** to cite it.

At the top of the answer select **Markdown**, **HTML** or **PDF**, then
confirm **Save** in Slop. Use **↑ Report and downloads** below the answer
to return to the controls. **Expand** gives tables and figures more room.
**History** can reopen a closed conversation. It reconstructs the report
locally without re-querying the disk or contacting the model. For ordinary
prose, click **Export answer…**. Each report download uses the last answer
segment after the tools. **Actions → Save Markdown** exports a conversation,
including tool results. Check for private paths before sharing either file.

- Markdown preserves the source, including Mermaid fences. Treat this as
  untrusted text in other editors. Disable active content and remote assets.
- HTML is a standalone offline page. PDF includes searchable text, embedded
  Roboto fonts and page numbers. For filenames outside Roboto's coverage,
  prefer HTML or Markdown. Both rendered formats embed the diagrams as PNGs.
- An interrupted answer is labeled **Partial report** in the workbench.
  That label describes the turn. The report itself should also say whether
  the underlying scan was complete. Ask for missing details before sharing.

The agent writes ordinary Markdown beginning with `# Title`. Use a
`mermaid` fence for each plain flowchart, sequence diagram or
`xychart-beta` line or bar chart. Supply matching measurements and units
in a table. Here is an example using invented data.

```mermaid
xychart-beta
  title "Allocated space"
  x-axis [alpha, beta]
  y-axis "MiB" 0 --> 100
  bar [85, 42]
```

```mermaid
flowchart TD
  A[Identify the owner] --> B[Verify the backup]
  B --> C[Check whether a rebuild is possible]
```

The renderer uses the workbench limits of eight figures per document and
9,000 characters per figure. It shows source with a warning for unsupported
figures, failed layouts, invalid series and plots beyond those limits.
Links, active HTML and workbench commands stay inert in the rendered document.

For a synthetic test without a profile or provider, run
`python3 check-reports.py --chromium /path/to/chromium` with Python
Playwright, qpdf and pdftotext installed. An optional `--output` directory
keeps the three files. The browser test intercepts requests, simulates the
download capability and opens the standalone document offline.

## External chat

To opt into external chat, use `./run.sh enable-pi` on the running profile.
It restarts Slop with Pi's Lunaroute DeepSeek 4.1 Flash, enables the sample
policy for members and grants only the Desktop owner unlimited monthly
Slop tokens. Provider charges and context limits still apply. Keep this
profile owner-only. To verify, run
`./run.sh cli llm usage owner@desktop.local -o json` and check that
`allowed` is true and `remaining` is null.
The four effort settings open separate Slop conversations. Medium is the
default. The complex tier supplies xhigh. Changing settings requires a restart.

The provider gets chat prompts, session context and tool results you approve.
Treat paths as private. By default, review code and results separately.
**Auto** skips both prompts for subsequent read-only queries and sends results
including paths to Lunaroute. Turn it off to resume review. It resets on reload.
Model calls run in a fresh worker and can query metadata and list tiles.
Only the owner can save tile proposals and use the manual console to change
saved queries or tiles. Slop records history and usage. Do not paste untrusted
commands into the manual console. The private actor exposes no shell, content
reads, byte verification or filesystem mutations.

After reviewing changes, use `./run.sh deploy` while idle to update the
snapshot and refresh the API policy without rebuilding the index. Refresh the tab.
The source workbench is shared with the demo. The private deployment excludes
the fixture generator and substitutes its own manifest and actor.

## Retire a profile

Stop before purging. Purge deletes the entire dedicated local
profile, including all generations, credentials and logs. This operation
cannot be undone. It does not remove the selected scan directory.

```sh
./run.sh stop
./run.sh purge --confirm-private-profile
```

Close the dedicated browser profile and clear its site data separately.
Backups and storage-level recovery are outside logical deletion. Keep guest access and sharing disabled. This development launcher trusts
the local OS account, reviewed worktrees and the selected directory's parent.

## Reading an agent turn

Use the Slop runtime with commit `09122140` or later for ordered streaming.
Refresh the workbench after upgrading. The page renders provider thinking when
available, assistant text and eval calls in creation order. Open an eval to
inspect its code and local result. Scroll up to pause automatic following.
**Latest ↓** resumes it. **Expand** enlarges the pane and Escape restores it.

## Threads and saved transcripts

The private workbench needs Slop commit `c55d8711` for
`agent.transcript(id)`. Upgrade the Slop worktree and restart the server
before deploying the app. Refresh the browser after deployment.

Use **+ Thread** for a fresh model conversation. Click **×** to close a tab or
**Actions → Close other tabs** to keep just the selected tab open. These
choices survive reloads. With all tabs closed, sending a message starts a
fresh conversation. **Actions → Delete thread** separately asks you to
confirm permanent removal.

Open **History** to browse recent conversations first. Search by title,
original thread number, ID or summary. Paste a copied reference into the
search field to locate its conversation. **Closed only** limits the list to hidden
tabs. Select a result to reopen it and restore the recorded timeline. Drafts
survive tab changes and closing a tab within the same page. Reloading the
page clears drafts.

The workbench reads saved transcripts one at a time in the background.
It uses the first substantive question to label numbered threads and shows
an excerpt of the latest exchange. This runs locally without calling a
model. To request an AI description of the selected thread instead, choose
**Actions → Generate title & summary…** and confirm. This sends limited
excerpts of the first and two most recent exchanges to the configured
provider. Paths in the prose may be included. Tool records and thinking are
excluded. The request has no tools and adds no chat turn. **Rename** takes
priority over generated titles. After another turn, History uses the updated
local description until you generate a new one.

Completed thinking folds automatically. Expand to review it. The tool card
formats JavaScript for reading and highlights YAML. Copy code to get the
original input or copy the result separately. **Copy round** includes the
question, thinking, tools and answer. **Actions → Copy transcript** copies
the conversation as Markdown. If clipboard access fails, copy manually
from the dialog. References and transcript exports include identifiers
and dates when recorded. Review copied text for private paths.

**Save Markdown** and **Save JSON** can include private paths. Slop asks
before saving. Changing effort creates a new conversation because the server
fixes inference settings when a session opens. Auto starts off for each
selected conversation.

Slop keeps the authoritative session, model turns and ordered timeline under
`state/data/agent/`. The app stores the selected session, closed IDs, manual
titles and requested AI descriptions in the owner's `threads/{self}`
document. Replay shows saved prompts, provider thinking when present,
answers, eval inputs and returned results. It executes no code, makes no
model request and shows the original card specifications without refreshing
their queries. Manual /eval, unsent drafts and results withheld from the
provider stay outside the transcript. Use **Reload threads** for changes
made in another tab.

## Arranging the workbench

Drag a tab toward a tile's left, right, top or bottom edge. Release when
the preview highlights the intended half. Drop in the center to join tabs.
Drop on a tab strip to insert at the marker. Escape cancels a drag. Resize
adjacent tiles by dragging the gutter. Slop stores the layout in
`layout/{self}` independently of the selected conversation.
