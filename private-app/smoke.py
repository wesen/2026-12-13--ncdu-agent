"""Integrate the Desktop owner, live view and scanner using only temporary data."""
from pathlib import Path
from subprocess import run, PIPE
from tempfile import TemporaryDirectory
import json
import os
import stat
import time

os.chdir(Path(__file__).resolve().parent)
if Path('state').exists() or os.geteuid() == 0:
    raise SystemExit('Run as an ordinary user without an existing private profile')


def cli(*args, denied=False):
    result = run(['./run.sh', 'cli', *args, '-o', 'json'], stdout=PIPE, stderr=PIPE, text=True)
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
    run(['python3', 'check-login.py'], check=True)
    run(['./run.sh', 'login'], check=True)
    run(['python3', 'check-login.py'], check=True)
    cli('call', 'ncdu1', 'scan.status', '{}', '--as', 'anonymous', denied='not_found')
    assert call('scan.start')['state'] == 'running'
    begin = time.monotonic()
    while True:
        result = call('scan.status')
        if result['state'] != 'running':
            break
        if time.monotonic() - begin > 120:
            raise RuntimeError('No completion within the integration test window')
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
    assert {f['name'] for f in files['rows']} == {'pipe','link','z','<img src=x onerror=alert(1)>'}
    size, allocation = expected(tree)
    replay = dict(status=result, results=[dirs,files], expected=dict(bytes=size,alloc=allocation))
    run(['node', 'check-ui.cjs'], input=json.dumps(replay), text=True, check=True, timeout=10)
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
    run(['./run.sh','deploy'],check=True)
    run(['./run.sh', 'stop'], check=True)
    run(['./run.sh', 'restart'], check=True)
    assert call('scan.status')['totals'] == totals
    cli('app','untrust','ncdu','hostfs')
    after = call('scan.status')
    assert not after['available'] and after['totals'] == totals
    call('scan.start', denied='hostfs grant unavailable')
    print('Passed guest denial, query checks, restart, revocation and retained result')


with TemporaryDirectory(prefix='ncdu-private-') as tmp:
    tree = Path(tmp)/'tree'
    (tree/'one/two').mkdir(parents=True)
    (tree/'one/a').write_bytes(b'sample')
    os.link(tree/'one/a', tree/'z')
    with (tree/'one/two/sparse').open('wb') as f:
        f.truncate(65536)
    # Cross both a directory page and the 200-row accounting batch.
    for i in range(200):
        (tree/'one'/str(i)).touch()
    (tree/'<img src=x onerror=alert(1)>').touch()
    (tree/'denied').mkdir(mode=0)
    (Path(tmp)/'outside').write_text('outside the scan')
    (tree/'link').symlink_to(Path(tmp))
    os.mkfifo(tree/'pipe')
    run(['./run.sh','start',str(tree)],check=True)
    try:
        verify(tree)
    finally:
        if Path('state/ready').exists():
            run(['./run.sh','stop'],check=True)
        run(['./run.sh','purge','--confirm-private-profile'],check=True)
