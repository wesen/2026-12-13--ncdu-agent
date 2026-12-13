"""Consume the disposable profile's freshly minted link. Never print session material."""
from pathlib import Path
import html
import http.client
import http.cookies
import json
import re
import urllib.parse

cookies = {}
import sys
state = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('state')
port = int((state/'port').read_text())
live = f'apps.localhost:{port}'
main = f'slop.localhost:{port}'


def request(host, path, payload=None):
    assert host in (main, live)
    conn = http.client.HTTPConnection('127.0.0.1', port)
    jar = cookies.setdefault(host, {})
    headers = {'Host': host, 'Origin': 'http://' + host, 'Content-Type': 'application/json',
               'Cookie': '; '.join(k + '=' + v for k, v in jar.items())}
    conn.request('POST' if payload else 'GET', path, json.dumps(payload) if payload else None, headers)
    res = conn.getresponse()
    for name, value in res.getheaders():
        if name.lower() == 'set-cookie':
            for key, morsel in http.cookies.SimpleCookie(value).items():
                jar[key] = morsel.value
    body = res.read()
    print(host, path.split('?')[0], res.status)
    return res.status, res.getheader('Location'), body


def follow(location):
    url = urllib.parse.urlsplit(location)
    assert url.scheme == 'http'
    return request(url.netloc, url.path + '?' + url.query)


view = {'path': '/ncdu', 'invite': ''}
assert request(live, '/_site/views', view)[0] in (401, 403)
link = re.search('href="([^"]+)"', (state/'login.html').read_text())
assert follow(html.unescape(link[1]))[0] == 303
assert follow(html.unescape(link[1]))[0] == 400
status, location, _ = request(live, '/_site/login?return=/ncdu')
assert status == 303
status, location, _ = follow(location)
assert status == 303
status, location, _ = follow(location)
assert status == 303 and location == '/ncdu'
assert request(live, location)[0] == 200
status, _, body = request(live, '/_site/views', view)
assert status == 200 and json.loads(body)['level'] in ('admin', 'owner')
