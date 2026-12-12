#!/usr/bin/env python3
"""Exercise both comparator protocols without a browser or timing noise."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

COMPARATOR = Path(__file__).with_name('compare-inkwave-native-render.py')
VIEWS = ['forward', 'left', 'back', 'right', 'feet-lowered', 'feet-raised', 'window-off']


class ComparatorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.out = self.root / 'comparison.json'

    def write(self, name, elapsed=100, active=True, trace='trace', pixel=0, revision='same-build'):
        candidate = name.startswith('candidate')
        d = self.root / name
        d.mkdir(exist_ok=True)
        result = {
            'status': 'passed', 'errors': [], 'imagesOnly': False,
            'stage': 'robo', 'quality': 'high', 'setupFrames': 925, 'warmup': 30,
            'frames': 10, 'runs': 3, 'activePreroll': 60, 'syncFrames': True,
            'occlusionChecks': True, 'contentHash': 'same-stage', 'sourceInputHash': 'same-source',
            'revision': revision, 'setup': {'native': True}, 'environment': {'cpu': 'fixture'},
            'perfExperiment': 'ink-tiles' if candidate else '',
            'nativePerfActivation': {'applied': active} if candidate else None,
            'measurement': 'fixture',
            'windows': [
                {'run': i, 'firstStep': i*10, 'frames': 10, 'elapsedMs': elapsed,
                 'fps': 10000/elapsed, 'newPrograms': 0, 'traceSha256': trace,
                 'actors': [], 'paint': {'gridSha256': 'grid'}, 'quality': 'high',
                 'scale': 1, 'state': 'playing', 'glError': 0}
                for i in range(3)
            ],
        }
        (d / 'result.json').write_text(json.dumps(result))
        for name in VIEWS:
            Image.new('RGBA', (2,2), (pixel,0,0,255)).save(d / (name + '.png'))

    def invoke(self, balanced=True):
        cmd = [sys.executable, str(COMPARATOR), str(self.root/'reference'),
               str(self.root/'candidate'), '--out', str(self.out),
               '--min-speedup', '1.0', '--max-changed-fraction', '0', '--max-channel-delta', '0']
        if balanced:
            cmd += ['--reverse-reference', str(self.root/'reference-reverse'),
                    '--reverse-candidate', str(self.root/'candidate-reverse')]
        p = subprocess.run(cmd, capture_output=True, text=True)
        self.assertTrue(self.out.exists(), p.stderr)
        return p.returncode, json.loads(self.out.read_text())

    def baseline(self):
        self.write('reference')
        self.write('candidate', 80)
        self.write('reference-reverse')
        self.write('candidate-reverse', 110)

    def test_both_orders_pooled_without_cherry_picking(self):
        self.baseline()
        code, r = self.invoke()
        self.assertEqual(code, 0)
        self.assertAlmostEqual(r['speedup'], 200/190)
        self.assertEqual(len(r['pairs']), 6)
        self.assertEqual(len(r['images']), 14)
        self.assertLess(r['orderResults'][1]['speedup'], 1)
        self.write('candidate-reverse', 130)
        code, r = self.invoke()
        self.assertEqual(code, 1)
        self.assertAlmostEqual(r['speedup'], 200/210)

    def test_second_order_activation_image_and_replay_mismatch_are_fatal(self):
        self.baseline()
        for patch, expected in [
            ({'active': False}, 'did not activate'),
            ({'pixel': 1}, 'changed pixel fraction'),
            ({'trace': 'different'}, 'traceSha256'),
            ({'revision': 'different'}, 'revision'),
        ]:
            with self.subTest(patch=patch):
                self.write('candidate-reverse', 70, **patch)
                code, r = self.invoke()
                self.assertEqual(code, 1)
                self.assertTrue(any(expected in e for e in r['errors']), r)
                self.assertGreater(r['speedup'], 1)

    def test_single_pair_legacy_threshold(self):
        self.write('reference')
        self.write('candidate', 101)
        code, r = self.invoke(False)
        self.assertEqual(code, 1)
        self.assertEqual(len(r['pairs']), 3)
        self.assertNotIn('orderResults', r)


if __name__ == '__main__':
    unittest.main()
