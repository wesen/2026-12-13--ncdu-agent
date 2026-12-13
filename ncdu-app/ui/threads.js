// Sessions and their full transcripts live in Slop. Only the selected id and
// user-assigned titles belong in the viewer's app document.
(function (N) {
  var h = N.h;

  function markdown(title, turns) {
    var lines = ['# ' + title.replace(/[\r\n]/g, ' ')];
    function section(name, value) {
      if (value == null || value === '') return;
      var text =
        typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      // Literal blocks keep filenames and model-authored HTML inert.
      lines.push(
        '',
        '### ' + name,
        '',
        text
          .split('\n')
          .map(function (s) {
            return '    ' + s;
          })
          .join('\n'),
      );
    }
    turns.forEach(function (turn) {
      if (turn.question) section('You', turn.question.text);
      var a = turn.answer;
      if (!a) return;
      a.parts.forEach(function (p) {
        if (p.kind === 'tool') {
          section('Tool call', {
            name: p.name,
            input: p.input,
            status: p.status,
          });
          section('Result', p.result);
          section('Error', p.error);
        } else section(p.kind === 'thinking' ? 'Thinking' : 'Agent', p.text);
      });
      section('Error', a.error);
    });
    return lines.join('\n');
  }

  function create(host) {
    var api = N.bridge.agent;
    var prefix = N.bridge.state.disk ? 'ncdu:disk:' : 'ncdu:main:';
    var doc = N.bridge.threadPreferences();
    var titles = {},
      rows = [],
      active = null,
      session = null;
    var busy = false,
      running = false;
    var drafts = new Map();
    var tabs = h('div.thread-tabs');
    var add = h('button.btn.new-thread', '+ Thread');
    var menu = h(
      'select.thread-actions',
      { 'aria-label': 'Thread actions' },
      [
        ['', 'Actions'],
        ['rename', 'Rename'],
        ['md', 'Save Markdown'],
        ['json', 'Save JSON'],
        ['refresh', 'Reload threads'],
        ['delete', 'Delete thread…'],
      ].map(function (o) {
        return h('option', { value: o[0] }, o[1]);
      }),
    );
    var edit = h('div.thread-edit', { hidden: true });
    var bar = h('div.threads', [h('div.thread-row', [tabs, add, menu]), edit]);
    function title(row) {
      return titles[row.id] || row.title || 'Untitled';
    }
    function level(row) {
      return row.key.slice(prefix.length).split(':')[0];
    }
    function selectTitle() {
      var selected = tabs.querySelector('.selected');
      if (selected)
        selected.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    function draw() {
      N.clear(tabs);
      rows.forEach(function (row) {
        var selected = row.id === active?.id;
        var btn = h(
          'button.thread-tab' + (selected ? '.selected' : ''),
          {
            title: title(row) + ' · ' + level(row),
            'aria-pressed': String(selected),
            onclick: function () {
              if (!selected)
                action(function () {
                  return choose(row);
                });
            },
          },
          title(row),
        );
        tabs.appendChild(btn);
      });
      requestAnimationFrame(selectTitle);
    }
    function lock(value) {
      busy = value;
      bar.querySelectorAll('button, select, input').forEach(function (n) {
        n.disabled = value;
      });
      host.effort.disabled = value;
      host.send.disabled = value || running;
    }
    async function action(fn) {
      if (busy) return;
      lock(true);
      edit.hidden = true;
      try {
        await fn();
      } catch (e) {
        if (e.code !== 'declined') N.bridge.toast(e.message || String(e), true);
      } finally {
        lock(false);
      }
    }
    async function remember() {
      if (!doc) return;
      try {
        await doc.set({ active: active?.id || '', titles: titles });
      } catch (e) {
        N.bridge.toast('Could not save thread preferences: ' + e.message, true);
      }
    }
    function close() {
      if (session) session.close();
      session = null;
    }
    async function choose(row, initial) {
      var turns = row ? await api.transcript(row.id) : [];
      close();
      if (active) drafts.set(active.id, host.composer.value);
      host.composer.value = drafts.get(row?.id) || '';
      active = row;
      running = !!row?.running;
      if (row && N.bridge.state.disk) host.effort.value = level(row);
      host.restore(turns, running);
      draw();
      if (!initial) await remember();
    }
    async function refresh(id) {
      rows = (await api.list()).filter(function (r) {
        return r.key.startsWith(prefix);
      });
      rows.sort(function (a, b) {
        return String(b.updated || '').localeCompare(String(a.updated || ''));
      });
      await choose(
        rows.find(function (r) {
          return r.id === id;
        }) ||
          rows[0] ||
          null,
        true,
      );
    }
    async function createThread(firstSend) {
      var key = prefix + host.effort.value + ':' + crypto.randomUUID();
      var n = rows.length + 1;
      while (
        rows.some(function (r) {
          return title(r) === 'Thread ' + n;
        })
      )
        n++;
      var name = 'Thread ' + n;
      var opened = await api.open(key, host.options(name));
      close();
      if (active) {
        drafts.set(active.id, host.composer.value);
        host.composer.value = '';
      }
      session = opened;
      active = { id: opened.id, key: key, title: name };
      rows.unshift(active);
      running = false;
      if (!firstSend) host.restore([], false);
      draw();
      await remember();
      host.composer.focus();
    }
    async function connect() {
      if (!active) await createThread(true);
      if (!session) {
        var opened = await api.open(active.key, host.options(title(active)));
        if (opened.id !== active.id) {
          opened.close();
          throw new Error('Thread changed. Reload threads.');
        }
        session = opened;
      }
      return session;
    }
    function editThread(deleting) {
      var input = h('input', {
        value: title(active),
        'aria-label': 'Thread title',
      });
      var confirm = h(
        'button.btn.primary',
        deleting ? 'Delete permanently' : 'Save',
      );
      var cancel = h('button.btn', 'Cancel');
      N.clear(edit).append(
        deleting
          ? h(
              'span',
              'Delete “' + title(active) + '” and its saved conversation?',
            )
          : input,
        confirm,
        cancel,
      );
      edit.hidden = false;
      cancel.onclick = function () {
        edit.hidden = true;
      };
      confirm.onclick = function () {
        if (!deleting && !input.value.trim()) return;
        action(async function () {
          if (deleting) {
            if (running) throw new Error('Wait for the active run to finish.');
            var selected = session || (await api.open(active.key));
            if (selected.id !== active.id) {
              selected.close();
              throw new Error('Thread changed. Reload threads.');
            }
            session = null;
            await selected.delete();
            delete titles[active.id];
            rows = rows.filter(function (r) {
              return r.id !== active.id;
            });
            drafts.delete(active.id);
            active = null;
            await choose(rows[0] || null);
          } else {
            titles[active.id] = input.value.trim();
            await remember();
            draw();
          }
        });
      };
      input.onkeydown = function (e) {
        if (e.key === 'Enter') confirm.click();
        if (e.key === 'Escape') cancel.click();
      };
      if (!deleting) input.select();
    }
    menu.onchange = function () {
      var choice = menu.value;
      menu.value = '';
      if (choice === 'refresh')
        return action(function () {
          return refresh(active?.id);
        });
      if (!choice || !active) return;
      if (choice === 'rename' || choice === 'delete')
        return editThread(choice === 'delete');
      action(async function () {
        var turns = await api.transcript(active.id);
        var downloads = await window.claude.use('downloads');
        if (!downloads) throw new Error('Downloads unavailable');
        var clean = turns.map(function (t) {
          if (!t.answer) return t;
          return {
            question: t.question,
            answer: Object.assign({}, t.answer, {
              parts: t.answer.parts.map(function (p) {
                var copy = Object.assign({}, p);
                delete copy.executor;
                return copy;
              }),
            }),
          };
        });
        await downloads.save({
          filename: 'ncdu-transcript.' + choice,
          data:
            choice === 'md'
              ? markdown(title(active), clean)
              : JSON.stringify({ title: title(active), turns: clean }, null, 2),
        });
      });
    };
    add.onclick = function () {
      action(createThread);
    };
    host.effort.onchange = function () {
      if (active)
        action(async function () {
          try {
            await createThread();
          } catch (e) {
            host.effort.value = level(active);
            throw e;
          }
        });
    };
    function init() {
      return action(async function () {
        var prefs =
          doc &&
          (await doc.get().catch(function () {
            return null;
          }));
        var saved = prefs?.exists ? prefs.data() : {};
        titles = saved.titles || {};
        await refresh(saved.active);
      });
    }
    return {
      element: bar,
      init: init,
      lock: lock,
      connect: connect,
      busy: function () {
        return busy || running;
      },
    };
  }
  N.threads = { create: create };
})(window.NCDU);
