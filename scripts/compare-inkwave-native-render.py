#!/usr/bin/env python3
"""Compare matched full-frame replays and their separately captured images."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('reference', type=Path)
parser.add_argument('candidate', type=Path)
parser.add_argument('--out', type=Path, required=True)
parser.add_argument('--min-speedup', type=float, default=1.3)
parser.add_argument('--max-changed-fraction', type=float, default=None, help='Optional stricter per-view fraction of changed pixels')
parser.add_argument('--max-channel-delta', type=int, default=None, help='Optional stricter maximum per-channel difference')
parser.add_argument('--images-only', action='store_true', help='Validate RGB/alpha and final replay state without claiming FPS')
parser.add_argument('--reverse-reference', type=Path, help='Reference replay from the predeclared reversed-order pair')
parser.add_argument('--reverse-candidate', type=Path, help='Candidate replay from the predeclared reversed-order pair')
args = parser.parse_args()
if (args.reverse_reference is None) != (args.reverse_candidate is None):
    parser.error('both reversed-order replay paths are required')
if args.reverse_reference and args.images_only:
    parser.error('counterbalanced repeats are only for timed comparisons')

def compare_pair(reference, candidate):
    before = json.loads((reference / 'result.json').read_text())
    after = json.loads((candidate / 'result.json').read_text())
    errors = []
    if after.get('perfExperiment') and not (after.get('nativePerfActivation') or {}).get('applied'):
        errors.append('requested optimization did not activate: '+after['perfExperiment'])
    for label, result in [('reference', before), ('candidate', after)]:
        if result['status'] != 'passed':
            errors.append(f'{label}: replay did not pass')
        if result['errors']:
            errors.append(f'{label}: browser errors')
        if bool(result.get('imagesOnly')) != args.images_only:
            errors.append(f'{label}: measurement mode differs from comparator mode')
        if not args.images_only and len(result['windows']) < 3:
            errors.append(f'{label}: at least three complete windows required')
        if any(w['newPrograms'] for w in result['windows']):
            errors.append(f'{label}: cold shader in measured windows')

    for key in ['stage', 'quality', 'setupFrames', 'warmup', 'frames', 'runs']:
        if before[key] != after[key]:
            errors.append(f'mismatched {key}')
    for key in ['syncFrames','occlusionChecks','imagesOnly']:
        if bool(before.get(key)) != bool(after.get(key)):
            errors.append(f'mismatched {key}')
    if before.get('activePreroll',0)!=after.get('activePreroll',0):
        errors.append('mismatched active preroll')
    for key in ['native', 'actors', 'bots', 'state', 'quality', 'atlas', 'sourceSha256', 'renderer','device','framebuffer','paused','menu','textureQuality','textureLimit','textureCount']:
        if before['setup'].get(key) != after['setup'].get(key):
            errors.append(f'mismatched setup: {key}')
    for key in ['cpu', 'node', 'viewport', 'renderer','browser','browserVersion','device']:
        if before['environment'].get(key) != after['environment'].get(key):
            errors.append(f'mismatched environment: {key}')

    pairs = []
    if args.images_only and before.get('semantic') != after.get('semantic'):
        errors.append('image replay: final actor/paint state differs')
    if len(before['windows']) != len(after['windows']):
        errors.append('window counts differ')
    for a, b in zip(before['windows'], after['windows']):
        for key in ['run', 'firstStep', 'frames', 'traceSha256', 'actors', 'paint', 'quality', 'scale', 'state', 'glError']:
            if a[key] != b[key]:
                errors.append(f'window {a["run"]}: mismatched {key}')
        pairs.append({'run': a['run'], 'firstStep': a['firstStep'], 'frames': a['frames'],
                      'referenceFps': a['fps'], 'candidateFps': b['fps'],
                      'speedup': b['fps'] / a['fps'], 'traceSha256': a['traceSha256'],
                      'gridSha256': a['paint']['gridSha256']})

    images = []
    views=['forward', 'left', 'back', 'right']
    if before.get('occlusionChecks'):
        views+=['feet-lowered','feet-raised','window-off']
    for name in views:
        files = [reference / (name + '.png'), candidate / (name + '.png')]
        if not all(f.exists() for f in files):
            errors.append(f'{name}: missing image')
            continue
        a, b = [np.asarray(Image.open(f).convert('RGBA'), dtype=np.int16) for f in files]
        if a.shape != b.shape:
            errors.append(f'{name}: image dimensions differ')
            continue
        delta = np.abs(a - b)
        mean = float(delta[:, :, :3].mean())
        p99 = float(np.percentile(delta[:, :, :3], 99))
        alpha = int(delta[:, :, 3].max())
        images.append({'view': name, 'width': a.shape[1], 'height': a.shape[0],
                       'meanRgbDelta': mean, 'p99RgbDelta': p99, 'maxDelta': int(delta.max()),
                       'changedPixels': int(np.any(delta != 0, axis=2).sum()), 'maxAlphaDelta': alpha,
                       'sha256': [hashlib.sha256(f.read_bytes()).hexdigest() for f in files]})
        if args.max_changed_fraction is not None and images[-1]['changedPixels'] / (a.shape[0] * a.shape[1]) > args.max_changed_fraction:
            errors.append(f'{name}: changed pixel fraction exceeds {args.max_changed_fraction}')
        if args.max_channel_delta is not None and images[-1]['maxDelta'] > args.max_channel_delta:
            errors.append(f'{name}: max channel difference exceeds {args.max_channel_delta}')
        # Existing material-native image budget, in 8-bit output channel levels.
        if mean > 1.25 or p99 > 3 or alpha:
            errors.append(f'{name}: image difference exceeds mean<=1.25/p99<=3/alpha=0')
    return before, after, errors, pairs, images

def throughput(result):
    windows = result['windows']
    return sum(w['frames'] for w in windows) * 1000 / sum(w['elapsedMs'] for w in windows)

replays = [('AB', compare_pair(args.reference, args.candidate))]
if args.reverse_reference:
    replays.append(('BA', compare_pair(args.reverse_reference, args.reverse_candidate)))
before, after, _, _, _ = replays[0][1]
errors, pairs, images, order_results = [], [], [], []
balanced = len(replays) == 2
for label, (a, b, pair_errors, pair_windows, pair_images) in replays:
    errors.extend(f'{label}: {e}' if balanced else e for e in pair_errors)
    pairs.extend(dict(p, order=label) if balanced else p for p in pair_windows)
    images.extend(dict(p, order=label) if balanced else p for p in pair_images)
    if not args.images_only:
        af, bf = throughput(a), throughput(b)
        order_results.append({'order': label, 'referenceFps': af, 'candidateFps': bf,
                              'speedup': bf / af, 'errors': pair_errors,
                              'referencePerfMetrics': a.get('nativePerfAfterTiming'),
                              'candidatePerfMetrics': b.get('nativePerfAfterTiming')})

if balanced:
    # Reject incomparable repetitions, rather than treating a different
    # build, replay, or runner as a second sample of the same experiment.
    for label, (a, b, _, _, _) in replays:
        for key in ['contentHash', 'sourceInputHash', 'revision']:
            if not a.get(key) or a.get(key) != b.get(key):
                errors.append(f'{label}: mismatched same-source {key}')
        for side, original, repeat in [('reference', before, a), ('candidate', after, b)]:
            for key in ['stage', 'quality', 'setupFrames', 'warmup', 'frames', 'runs',
                        'activePreroll', 'syncFrames', 'occlusionChecks', 'perfExperiment',
                        'contentHash', 'sourceInputHash', 'revision', 'environment', 'setup']:
                if original.get(key) != repeat.get(key):
                    errors.append(f'{label} {side}: mismatched repeat {key}')
            ow, rw = original['windows'], repeat['windows']
            if len(ow) != len(rw):
                errors.append(f'{label} {side}: mismatched repeat window count')
            for x, y in zip(ow, rw):
                for key in ['run', 'firstStep', 'frames', 'traceSha256', 'actors', 'paint',
                            'quality', 'scale', 'state', 'glError']:
                    if x[key] != y[key]:
                        errors.append(f'{label} {side}: repeat window {x["run"]} mismatched {key}')

def pooled_throughput(side):
    windows = [w for _, data in replays for w in data[side]['windows']]
    return sum(w['frames'] for w in windows) * 1000 / sum(w['elapsedMs'] for w in windows)

# The fixed AB+BA sample includes both orders, not just the faster replay.
# Keep the same whole-frame minimum and all image/activation/semantic
# checks in both orders; retain per-order speeds for auditing.
reference_fps, candidate_fps = (None,None) if args.images_only else (pooled_throughput(0), pooled_throughput(1))
speedup = None if args.images_only else candidate_fps / reference_fps
if speedup is not None and speedup < args.min_speedup:
    errors.append(f'whole-frame speedup {speedup:.4f} below {args.min_speedup}')
report = {'schema': 1, 'status': 'failed' if errors else 'passed', 'errors': errors,
          'referenceContentHash': before['contentHash'], 'candidateContentHash': after['contentHash'],
          'environment': before['environment'], 'stage': before['stage'], 'quality': before['quality'],
          'referenceFps': reference_fps, 'candidateFps': candidate_fps, 'speedup': speedup,
          'fpsImprovementPercent': None if speedup is None else (speedup - 1) * 100, 'pairs': pairs, 'images': images,
          'experiment':after.get('perfExperiment'), 'activation':after.get('nativePerfActivation'),
          'referencePerfMetrics':before.get('nativePerfAfterTiming'), 'candidatePerfMetrics':after.get('nativePerfAfterTiming'),
          'referenceCompletedFrameMs':before.get('completedFrameMs'),
          'candidateCompletedFrameMs':after.get('completedFrameMs'),
          'limits': [before['measurement'], 'This is a software-rendered replay, not a physical GPU or whole-device benchmark.']}
if balanced:
    report['orderResults'] = order_results
    report['limits'].append('Predeclared AB+BA, six timed windows per variant, pooled total frames / elapsed time; all paired images and replay semantics must pass.')
args.out.parent.mkdir(parents=True, exist_ok=True)
args.out.write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({k: report[k] for k in ['status', 'errors', 'referenceFps', 'candidateFps', 'fpsImprovementPercent']}))
raise SystemExit(bool(errors))
