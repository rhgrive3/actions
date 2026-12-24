from email.utils import formatdate
import hashlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from urllib.error import HTTPError
import copy
import json
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('references', Path(__file__).parents[1] / 'fetch-inkwave-pinned-references.py')
refs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(refs)


class PinnedReferences(unittest.TestCase):
    def test_current_plan_keeps_all_88_paths_with_74_unique_urls(self):
        plan = refs.reference_plan()
        self.assertEqual(len(plan), 74)
        self.assertEqual(sum(len(x['targets']) for x in plan.values()), 88)
        self.assertTrue(any(len(x['targets']) == 3 for x in plan.values()))

    def test_wrong_commit_conflicting_hash_and_basename_collision_fail_before_fetch(self):
        manifests = {name: json.loads((refs.ROOT / 'patches/splatoon3/reference' / (name + '.json')).read_text())
                     for name in ['curated-numbers', 'weapons-fidelity-reference', 'object-shredder-1130']}
        catalog = refs.subprocess.check_output(['node', '--input-type=module', '-e',
            "import {MAIN_WEAPON_CATALOG as c} from './patches/splatoon3/runtime/main-weapon-catalog-data.mjs'; console.log(JSON.stringify(c))"], cwd=refs.ROOT)
        for failure in ['commit', 'hash', 'collision', 'escape']:
            data = copy.deepcopy(manifests)
            if failure == 'commit':
                data['weapons-fidelity-reference']['sourceCommit'] = '0' * 40
            elif failure == 'hash':
                data['weapons-fidelity-reference']['sources'][0]['expectedFileSha256'] = '0' * 64
            elif failure == 'escape':
                data['curated-numbers']['sources'][0]['id'] = '../escape'
            else:
                source = copy.deepcopy(data['weapons-fidelity-reference']['sources'][0])
                source['url'] = source['url'].replace('/weapon/', '/other-directory/')
                data['weapons-fidelity-reference']['sources'].append(source)
            with tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                reference = root / 'patches/splatoon3/reference'
                reference.mkdir(parents=True)
                for name, value in data.items():
                    (reference / (name + '.json')).write_text(json.dumps(value))
                with patch.object(refs.subprocess, 'check_output', return_value=catalog):
                    with self.assertRaises(ValueError, msg=failure):
                        refs.reference_plan(root)

    def test_duplicate_destinations_receive_identical_verified_bytes(self):
        data = b'fixed immutable reference bytes'
        plan = {'pinned-url': {'targets': {'one/a.json', 'two/a.json', 'three/a.json'}, 'hashes': {hashlib.sha256(data).hexdigest()}}}
        calls = []
        def opener(url, timeout):
            calls.append((url, timeout))
            return io.BytesIO(data)
        with tempfile.TemporaryDirectory() as temporary:
            self.assertEqual(refs.fetch_references(plan, temporary, opener), 1)
            for target in plan['pinned-url']['targets']:
                self.assertEqual((Path(temporary) / target).read_bytes(), data)
        self.assertEqual(calls, [('pinned-url', 30)])

    def test_hash_and_network_failures_publish_no_verifier_inputs(self):
        for opener in [lambda *a, **k: io.BytesIO(b'corrupt'), lambda *a, **k: (_ for _ in ()).throw(TimeoutError('stalled'))]:
            plan = {'pinned-url': {'targets': {'reference.json'}, 'hashes': {'0' * 64}}}
            with tempfile.TemporaryDirectory() as temporary:
                with self.assertRaises((ValueError, TimeoutError)):
                    refs.fetch_references(plan, temporary, opener)
                self.assertEqual(list(Path(temporary).iterdir()), [])



class VirtualClock:
    def __init__(self):
        self.now = 0
        self.delays = []

    def sleep(self, delay):
        self.delays.append(round(delay, 6))
        self.now += delay

    def gate(self):
        return refs._RateLimitGate(lambda: self.now, self.sleep, lambda: 1_800_000_000 + self.now)


class RateLimitedReferences(unittest.TestCase):
    URL = 'https://unit.test/pinned.json'
    PAYLOAD = b'{"value":42}'

    def plan(self):
        return {self.URL: {'targets': {'pinned.json'}, 'hashes': {hashlib.sha256(self.PAYLOAD).hexdigest()}}}

    def fetch(self, responses, directory, clock, calls=None):
        calls = [] if calls is None else calls
        pending = iter(responses)
        def opener(url, timeout):
            calls.append((url, timeout))
            result = next(pending)
            if isinstance(result, Exception):
                raise result
            return io.BytesIO(result)
        with patch.object(refs, '_RateLimitGate', return_value=clock.gate()):
            refs.fetch_references(self.plan(), directory, opener)
        return calls

    def rate_limit(self, after=None, code=429):
        headers = {} if after is None else {'Retry-After': after}
        return HTTPError(self.URL, code, 'test response', headers, None)

    def test_retries_same_pinned_url_after_numeric_or_date_header(self):
        for after in ['7', formatdate(1_800_000_007, usegmt=True)]:
            with self.subTest(after=after), tempfile.TemporaryDirectory() as t:
                clock = VirtualClock()
                calls = self.fetch([self.rate_limit(after), self.PAYLOAD], t, clock)
                self.assertEqual(calls, [(self.URL, 30)] * 2)
                self.assertEqual(clock.delays, [7])
                self.assertEqual((Path(t) / 'pinned.json').read_bytes(), self.PAYLOAD)

    def test_repeated_429_exhausts_attempts_and_does_not_publish(self):
        with tempfile.TemporaryDirectory() as t:
            clock = VirtualClock()
            first = self.rate_limit('invalid header')
            last = self.rate_limit()
            with self.assertRaises(HTTPError) as error:
                self.fetch([first, self.rate_limit(), self.rate_limit(), last], t, clock)
            self.assertIs(error.exception, last)
            self.assertEqual(clock.delays, [2, 4, 8])
            self.assertEqual(list(Path(t).iterdir()), [])

    def test_limits_shared_deadline_without_retrying_earlier_than_requested(self):
        for responses, expected in [
            ([self.rate_limit('46')], []),
            ([self.rate_limit('25'), self.rate_limit('25')], [25]),
        ]:
            with self.subTest(expected=expected), tempfile.TemporaryDirectory() as t:
                clock = VirtualClock()
                with self.assertRaises(HTTPError) as error:
                    self.fetch(responses, t, clock)
                self.assertEqual(error.exception.code, 429)
                self.assertEqual(clock.delays, expected)
                self.assertEqual(list(Path(t).iterdir()), [])

    def test_delayed_wakeup_cannot_send_a_retry_after_the_deadline(self):
        class SlowWake(VirtualClock):
            def sleep(self, delay):
                super().sleep(delay + 1)

        with tempfile.TemporaryDirectory() as t:
            clock = SlowWake()
            with self.assertRaisesRegex(HTTPError, 'retry budget exhausted'):
                self.fetch([self.rate_limit('45')], t, clock)
            self.assertEqual(clock.delays, [46])
            self.assertEqual(list(Path(t).iterdir()), [])

    def test_permanent_http_and_integrity_errors_are_not_retried(self):
        with tempfile.TemporaryDirectory() as t:
            clock = VirtualClock()
            denied = self.rate_limit('20', code=404)
            with self.assertRaises(HTTPError) as e:
                self.fetch([denied], t, clock)
            self.assertIs(e.exception, denied)
            self.assertEqual(clock.delays, [])
            with self.assertRaisesRegex(ValueError, 'pinned reference hash mismatch'):
                self.fetch([self.rate_limit('3'), b'bad bytes'], t, clock)
            self.assertEqual(clock.delays, [3])
            self.assertEqual(list(Path(t).iterdir()), [])

    def test_one_workers_rate_limit_delays_other_pinned_urls_without_burst(self):
        clock = VirtualClock()
        gate = clock.gate()
        gate.admit(self.URL)
        self.assertTrue(gate.defer({'Retry-After': '7'}, 2, 429))
        gate.admit('https://unit.test/another.json')
        gate.admit('https://unit.test/third.json')
        self.assertEqual(clock.delays, [7, 0.25])


    def test_503_respects_retry_after_and_preserves_receipt(self):
        for after in ['7', formatdate(1_800_000_007, usegmt=True)]:
            with self.subTest(after=after), tempfile.TemporaryDirectory() as t:
                clock = VirtualClock()
                unavailable = self.rate_limit(after, code=503)
                calls = self.fetch([unavailable, self.PAYLOAD], t, clock)
                self.assertEqual(calls, [(self.URL, 30)] * 2)
                self.assertEqual(clock.delays, [7])
                self.assertEqual((Path(t) / 'pinned.json').read_bytes(), self.PAYLOAD)

    def test_503_and_429_share_attempt_limit_and_close_retry_responses(self):
        for statuses in [(503, 503, 503, 503), (429, 503, 429, 503), (503, 429, 503, 429)]:
            with self.subTest(statuses=statuses), tempfile.TemporaryDirectory() as t:
                clock = VirtualClock()
                calls = []
                bodies = [io.BytesIO(b'transient') for _ in statuses]
                responses = [HTTPError(self.URL, status, 'test response',
                    {'Retry-After': 'invalid header'}, body) for status, body in zip(statuses, bodies)]
                with self.assertRaises(HTTPError) as error:
                    self.fetch(responses, t, clock, calls)
                self.assertIs(error.exception, responses[-1])
                self.assertEqual(calls, [(self.URL, 30)] * 4)
                self.assertEqual(clock.delays, [2, 4, 8])
                self.assertTrue(all(body.closed for body in bodies))
                self.assertEqual(list(Path(t).iterdir()), [])

    def test_503_and_429_share_the_same_retry_deadline(self):
        for statuses, after, delays in [
            ((503,), '46', []),
            ((503, 429), '25', [25]),
            ((429, 503), '25', [25]),
        ]:
            with self.subTest(statuses=statuses), tempfile.TemporaryDirectory() as t:
                clock = VirtualClock()
                calls = []
                responses = [self.rate_limit(after, code=status) for status in statuses]
                with self.assertRaises(HTTPError) as error:
                    self.fetch(responses, t, clock, calls)
                self.assertIs(error.exception, responses[-1])
                self.assertEqual(calls, [(self.URL, 30)] * len(responses))
                self.assertEqual(clock.delays, delays)
                self.assertEqual(list(Path(t).iterdir()), [])

    def test_503_deadline_exhaustion_does_not_get_mislabeled_429(self):
        class SlowWake(VirtualClock):
            def sleep(self, delay):
                super().sleep(delay + 1)

        with tempfile.TemporaryDirectory() as t:
            clock = SlowWake()
            calls = []
            with self.assertRaisesRegex(HTTPError, 'retry budget exhausted') as error:
                self.fetch([self.rate_limit('45', code=503)], t, clock, calls)
            self.assertEqual(error.exception.code, 503)
            self.assertEqual(calls, [(self.URL, 30)])
            self.assertEqual(clock.delays, [46])
            self.assertEqual(list(Path(t).iterdir()), [])

    def test_503_recovery_never_retries_permanent_or_unverified_responses(self):
        for code in [404, 502]:
            with self.subTest(code=code), tempfile.TemporaryDirectory() as t:
                clock = VirtualClock()
                calls = []
                denied = self.rate_limit('20', code=code)
                with self.assertRaises(HTTPError) as error:
                    self.fetch([self.rate_limit(code=503), denied], t, clock, calls)
                self.assertIs(error.exception, denied)
                self.assertEqual(calls, [(self.URL, 30)] * 2)
                self.assertEqual(clock.delays, [2])
                self.assertEqual(list(Path(t).iterdir()), [])
        with tempfile.TemporaryDirectory() as t:
            clock = VirtualClock()
            calls = []
            with self.assertRaisesRegex(ValueError, 'pinned reference hash mismatch'):
                self.fetch([self.rate_limit(code=503), b'bad bytes'], t, clock, calls)
            self.assertEqual(calls, [(self.URL, 30)] * 2)
            self.assertEqual(clock.delays, [2])
            self.assertEqual(list(Path(t).iterdir()), [])

if __name__ == '__main__':
    unittest.main()
