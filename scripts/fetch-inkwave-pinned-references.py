#!/usr/bin/env python3
"""Fetch each unique pinned URL, validate bytes, and preserve verifier paths."""
import concurrent.futures
from email.utils import parsedate_to_datetime
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import threading
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
BASE = 'https://raw.githubusercontent.com/Leanny/splat3/'
_MAX_FETCH_WORKERS = 4
_RETRYABLE_HTTP = frozenset((429, 503))
_RATE_RETRY_DELAYS = (2, 4, 8)
_RATE_RETRY_BUDGET = 45
_RATE_RECOVERY_SPACING = 0.25


def reference_plan(root=ROOT):
    read = lambda name: json.loads((root / 'patches/splatoon3/reference' / (name + '.json')).read_text())
    curated, fidelity = read('curated-numbers'), read('weapons-fidelity-reference')
    receipt = read('object-shredder-1130')['receipt']
    catalog = json.loads(subprocess.check_output(['node', '--input-type=module', '-e',
        "import {MAIN_WEAPON_CATALOG as c} from './patches/splatoon3/runtime/main-weapon-catalog-data.mjs'; console.log(JSON.stringify(c))"], cwd=root))
    commit = curated['sourceCommit']
    if not re.fullmatch('[0-9a-f]{40}', commit) or any(x != commit for x in [fidelity['sourceCommit'], receipt['commit'], catalog['sourceCommit']]):
        raise ValueError('reference sourceCommit mismatch')
    plan = {}
    destinations = {}

    def add(url, target, digest=None):
        if not url.startswith(BASE + commit + '/'):
            raise ValueError('reference URL does not match pinned commit: ' + url)
        relative = PurePosixPath(url[len(BASE + commit + '/'):])
        if relative.is_absolute() or '..' in relative.parts or '?' in url or '#' in url:
            raise ValueError('invalid pinned source path')
        target = PurePosixPath(target)
        if target.is_absolute() or '..' in target.parts:
            raise ValueError('invalid reference destination')
        if target in destinations and destinations[target] != url:
            raise ValueError('different URLs share a reference destination')
        destinations[target] = url
        entry = plan.setdefault(url, {'targets': set(), 'hashes': set()})
        entry['targets'].add(str(target))
        if digest:
            if not re.fullmatch('[0-9a-f]{64}', digest):
                raise ValueError('invalid source hash')
            entry['hashes'].add(digest)
            if len(entry['hashes']) != 1:
                raise ValueError('conflicting hashes for pinned URL: ' + url)

    for source in curated['sources']:
        add(source['url'], source['id'], source['sha256'])
    for source in fidelity['sources']:
        if source.get('expectedFileSha256'):
            if source.get('sourceCommit', commit) != commit:
                raise ValueError('fidelity sourceCommit mismatch')
            add(source['url'], 'weapons/' + source['url'].rsplit('/', 1)[-1], source['expectedFileSha256'])
    add(BASE + commit + '/' + receipt['path'], 'object-damage.json', receipt['sha256'])
    for record in catalog['records']:
        add(BASE + commit + '/' + record['sourcePath'], 'catalog/' + record['sourcePath'], record['sourceSha256'])
    for relative in ['data/mush/1130/WeaponInfoMain.json', 'data/language/USen.json', 'data/language/JPja.json']:
        add(BASE + commit + '/' + relative, 'catalog/' + relative)
    return plan


class _RateLimitGate:
    """Share transient HTTP cooldown and the retry deadline across workers."""

    def __init__(self, clock=time.monotonic, sleep=time.sleep, wall_clock=time.time):
        self.clock, self.sleep, self.wall_clock = clock, sleep, wall_clock
        self.lock = threading.Lock()
        self.not_before = 0
        self.deadline = None
        self.status = None
        self.stopped = False

    def admit(self, url, retry=False):
        while True:
            with self.lock:
                now = self.clock()
                if self.stopped or (retry and self.deadline is not None and
                                    max(now, self.not_before) > self.deadline):
                    self.stopped = True
                    raise urllib.error.HTTPError(url, self.status, 'pinned reference retry budget exhausted', None, None)
                delay = self.not_before - now
                if delay <= 0:
                    if self.deadline is not None:
                        # Release the waiting workers gradually, not as a burst.
                        self.not_before = now + _RATE_RECOVERY_SPACING
                    return
            self.sleep(delay)

    def defer(self, headers, fallback, status):
        value = (headers.get('Retry-After') or '').strip() if headers else ''
        delay = fallback
        if re.fullmatch('[0-9]+', value):
            delay = max(delay, float(value))
        elif value:
            try:
                date = parsedate_to_datetime(value)
                if date.tzinfo is not None:
                    delay = max(delay, date.timestamp() - self.wall_clock())
            except (AttributeError, TypeError, ValueError, OverflowError, OSError):
                pass
        with self.lock:
            if self.stopped:
                return False
            self.status = status
            now = self.clock()
            if self.deadline is None:
                self.deadline = now + _RATE_RETRY_BUDGET
            resume = max(self.not_before, now + delay)
            if resume > self.deadline:
                # Never retry sooner than the origin requested just to fit our budget.
                self.stopped = True
                return False
            self.not_before = resume
            return True

    def stop(self, status):
        with self.lock:
            if not self.stopped:
                self.status = status
                self.stopped = True


def _read_pinned(opener, gate, url):
    for attempt in range(len(_RATE_RETRY_DELAYS) + 1):
        gate.admit(url, retry=attempt > 0)
        try:
            with opener(url, timeout=30) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code not in _RETRYABLE_HTTP:
                raise
            try:
                if attempt == len(_RATE_RETRY_DELAYS):
                    gate.stop(error.code)
                    raise
                if not gate.defer(error.headers, _RATE_RETRY_DELAYS[attempt], error.code):
                    raise
            finally:
                error.close()


def fetch_references(plan, output, opener=urllib.request.urlopen):
    output = Path(output)
    gate = _RateLimitGate()

    def download(item):
        url, entry = item
        data = _read_pinned(opener, gate, url)
        digest = hashlib.sha256(data).hexdigest()
        if entry['hashes'] and digest not in entry['hashes']:
            raise ValueError('pinned reference hash mismatch: ' + url)
        return url, entry, data

    # Finish all downloads/validation before publishing any verifier input.
    with concurrent.futures.ThreadPoolExecutor(max_workers=_MAX_FETCH_WORKERS) as pool:
        results = list(pool.map(download, sorted(plan.items())))
    for url, entry, data in results:
        for relative in sorted(entry['targets']):
            target = output / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = target.with_name(target.name + '.partial')
            temporary.write_bytes(data)
            temporary.replace(target)
        print('verified', url, hashlib.sha256(data).hexdigest(), ','.join(sorted(entry['targets'])))
    return len(results)


if __name__ == '__main__':
    plan = reference_plan()
    print('Unique pinned source GETs:', fetch_references(plan, ROOT / '.reference-data'))
