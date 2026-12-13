"""Integrate the Desktop owner, live view and scanner using only temporary data."""
from pathlib import Path
from subprocess import run, PIPE
from tempfile import TemporaryDirectory
import json
import os
import stat
import time

os.chdir(Path(__file__).resolve().parent)
import http.client
import socket
import secrets
profile = 'smoke-' + secrets.token_hex(8)
state = Path(f'/var/tmp/ncdu-{os.getuid()}-{profile}')
with socket.socket() as probe:
    probe.bind(('127.0.0.1',0))
    port = probe.getsockname()[1]

def launcher(action, *args):
    run(['./run.sh',action,'--profile',profile,*args],check=True)


def cli(*args, denied=False):
    result = run(['./run.sh', 'cli', '--profile',profile,*args, '-o', 'json'], stdout=PIPE, stderr=PIPE, text=True)
    if denied:
        assert result.returncode and denied in result.stderr, result.stderr
        return
    if result.returncode:
        raise RuntimeError(result.stderr)
    return json.loads(result.stdout)


def call(name, args=None, **opts):
    return cli('call', 'ncdu1', name, json.dumps(args or {}), **opts)


def expected(tree):
    unique = {}
    for parent, _, files in os.walk(tree):
        for name in files:
            s = (Path(parent)/name).lstat()
            if stat.S_ISREG(s.st_mode):
                unique[(s.st_dev, s.st_ino)] = s
    return sum(s.st_size for s in unique.values()), sum(s.st_blocks * 512 for s in unique.values())


def verify(tree):
    for _ in range(2):
        launcher('login')
        run(['python3', 'check-login.py',state],check=True)
    cli('call', 'ncdu1', 'scan.status', '{}', '--as', 'anonymous', denied='not_found')
    conn = http.client.HTTPConnection('127.0.0.1',port)
    conn.request('POST','/ncdu/api/scans','{}',{'Host':f'apps.localhost:{port}'})
    assert conn.getresponse().status == 401
    conn.close()
    launcher('publisher','pc')
    archive = state/'fixture.jsonl'
    cmd = ['go','run','./cmd/disk-scan','--format','json']
    run(cmd+[tree,'--archive',archive,'--source','pc'],cwd='../disk-scan',check=True)
    def replay(label):
        return run(cmd+['--replay',archive,'--publish',f'http://apps.localhost:{port}/ncdu/api',
                        '--token-file',state/f'publisher-{label}.token'],cwd='../disk-scan',
                   capture_output=True,text=True)
    launcher('publisher','other')
    denied = replay('other')
    assert denied.returncode and 'HTTP 403' in denied.stderr, denied.stderr
    assert not call('scan.status')['current']
    # Prove a rejected batch rolls back its valid prefix in a real Slop turn.
    # A subsequent replay uses the same upload ID, sequence and file paths.
    original = archive.read_bytes()
    records = [json.loads(line) for line in original.splitlines()]
    assert records[0]['body']['v'] == 2
    batch = next(r['body'] for r in records if r['route']=='files')
    batch['rows'][-1][0] = '/demo/..'
    archive.write_text(''.join(json.dumps(r)+'\n' for r in records))
    rejected = replay('pc')
    assert rejected.returncode and 'HTTP 4' in rejected.stderr, rejected.stderr
    assert not call('scan.status')['current']
    archive.write_bytes(original)
    begin = time.monotonic()
    for _ in range(2):
        reply = replay('pc')
        assert reply.returncode == 0, reply.stderr
        assert json.loads(reply.stdout)[0]['gen'] == 1
    result = call('scan.status')
    assert result['current'] == 1 and result['state'] == 'complete', result
    totals = result['totals']
    assert (totals['bytes'], totals['alloc']) == expected(tree), totals
    assert totals['scanned'] == 2 and totals['ndirs'] == 3, totals
    print('Independent accounting matched', totals, 'seconds since start reply', round(time.monotonic()-begin,2))
    binds = [{'id': op, 'ir': {'op': 'orderBy', 'field': 'alloc', 'dir': 'desc',
              'of': {'op':'where', 'field':'parent', 'cmp':'eq', 'value':'/demo',
                     'of': {'op':op,'path':'/demo'}}}} for op in ('dirs','tree')]
    dirs, files = call('q.runMany', {'binds': binds})['results']
    assert {d['name'] for d in dirs['rows']} == {'one','denied'}
    assert {f['name'] for f in files['rows']} == {'z','<img src=x onerror=alert(1)>'}
    size, allocation = expected(tree)
    ui_data = dict(status=result, results=[dirs,files], expected=dict(bytes=size,alloc=allocation))
    run(['node', 'check-ui.cjs',next(state.glob('bundle.*'))], input=json.dumps(ui_data), text=True, check=True, timeout=10)
    bad = {'op':'whereJs','of':{'op':'files'},'src':'()=>true'}
    assert 'only declarative' in call('q.runMany', {'binds':[{'ir':bad}]})['results'][0]['message']
    call('q.save', {'id':'unsafe','ir':bad}, denied='only declarative')
    q = {'op':'limit','n':3,'of':{'op':'files'}}
    assert call('q.explain', {'ir':q})['matched'] == totals['nfiles']
    assert call('file.stat', {'path':'/demo/z'})['size'] == 6
    assert call('scan.errors')['total'] > 0
    call('q.save', {'id':'big','ir':q})
    assert json.loads(call('q.list')[0]['ir']) == q
    tile = {'v':1,'title':'Big','blocks':[{'kind':'table','columns':['path','size'],'bind':{'saved':'big'}}]}
    tid = call('tile.create',{'spec':tile})['id']
    assert call('tile.get', {'id':tid})['title']=='Big'
    assert len(call('q.runMany', {'binds':[{'id':'a','saved':'big'}]})['results'][0]['rows'])==3
    launcher('deploy')
    launcher('stop')
    launcher('restart')
    assert call('scan.status')['totals'] == totals
    assert call('scan.list')[0]['source']=='pc'
    q['snapshot']={'source':'pc','gen':1}
    assert call('q.run',{'ir':q})['source']=='pc'
    print('Passed guest denial, source isolation, replay, queries, restart and retained result')


with TemporaryDirectory(prefix='ncdu-private-') as tmp:
    tree = Path(tmp)/'tree'
    (tree/'one/two').mkdir(parents=True)
    (tree/'one/a').write_bytes(b'sample')
    os.link(tree/'one/a', tree/'z')
    with (tree/'one/two/sparse').open('wb') as f:
        f.truncate(65536)
    # Exercise directory pagination.
    for i in range(200):
        (tree/'one'/str(i)).touch()
    (tree/'<img src=x onerror=alert(1)>').touch()
    (tree/'denied').mkdir(mode=0)
    (Path(tmp)/'outside').write_text('outside the scan')
    (tree/'link').symlink_to(Path(tmp))
    os.mkfifo(tree/'pipe')
    launcher('start','--port',str(port))
    try:
        verify(tree)
    finally:
        if (state/'ready').exists():
            launcher('stop')
        launcher('purge','--confirm-private-profile')
        for dest in ('state','sign-in'):
            (Path(dest)/f'login-{profile}.html').unlink(missing_ok=True)
