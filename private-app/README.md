# Private disk usage

Run from this directory on Linux as an ordinary user. The launcher expects the
Slop checkout at `../../slop-worktrees/ncdu-hostfs` with SLOP3-044 installed.
You need Go with SQLite build support, Node, pnpm, Python 3, Bash, OpenSSL
and tmux. Reserve loopback port 18320 for this instance. The launcher
refuses to reuse an existing profile. Start with a disposable test.

```sh
python3 smoke.py
```

This installs the locked packages, builds the UI and tests a temporary
directory, including hardlinks, a FIFO, a mount-independent outside symlink,
a sparse file and a permission error. It consumes its own one-time login,
withdraws the grant and purges its generated profile. Its component test
uses jsdom. For an interactive owner session, use a clean absolute path to
one directory that you are comfortable indexing.

```sh
./run.sh start /absolute/path/to/approved-directory
```

Open the printed local file in a dedicated browser profile within two
minutes. Follow both links in order. The first signs in on the main host.
Return to the local file and follow the second link to the live app. Click
**Scan directory**. If you see “Open Slop Desktop to sign in” or the link
has expired, use the following command in this directory. It renews the
one-time link without interrupting the scan. Reopen the local file and
follow both links in the same browser profile.

```sh
./run.sh login && xdg-open state/login.html
```

The visible root is always `/demo`. Only metadata is
collected. Partial means at least one entry could not be included reliably.
The directory table lists up to 5,000 folders and 5,000 other entries.
Filtering applies to those rows. Directory totals cover the indexed subtree.
File lengths count each name, while directory totals charge each linked file
to its first binary-sorted path. Allocated bytes exclude directory overhead.

```sh
./run.sh cli call ncdu1 scan.status '{}' -o json
./run.sh cli app logs ncdu1
./run.sh stop
./run.sh restart
```

Restart reuses the installed code, index and trust decision and creates a
fresh sign-in link. If progress stopped after an interruption, cancel the
attempt and rescan. A changed root identity requires a new profile. After
a failed startup inspect `state/start.log` locally. Keep the profile, login
link, logs and filenames private. Never push this working directory as an
app. The launcher stages only explicitly named files.

## Retire a profile

Withdraw host access while the server is running. The saved result is still
readable. Stop before purging. Purge deletes the entire dedicated local
profile, including all generations, credentials and logs. This operation
cannot be undone. It does not remove the selected scan directory.

```sh
./run.sh cli app untrust ncdu hostfs
./run.sh stop
./run.sh purge --confirm-private-profile
```

Close the dedicated browser profile and clear its site data separately.
Backups and storage-level recovery are outside logical deletion. Treat any
update as a new code review and create a fresh profile. Do not grant this
app guests, external model access or sharing. Use the fixture demo for those
experiments. This development launcher trusts the local OS account, the
reviewed worktrees and the selected directory's parent. It has no raw read,
hash, verify, agent or file modification actions.
