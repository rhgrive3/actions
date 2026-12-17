#!/usr/bin/env python3
"""Stage a user's private INKWAVE model pack for testing with the committed loader."""
import argparse
import hashlib
import json
import shutil
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SLOTS = ('000', '001', '003', '004', '006', '007')
REQUIRED = {'data/face.json', 'data/face.png', 'data/eye-teal.png', 'data/lid-fold.png',
            *(f'data/lid{i}.png' for i in range(6))}
OPTIONAL = {'data/face-normal.png', 'data/face-roughness.png', 'data/face-ao.png'}
for slot in SLOTS:
    stem = f'data/hair/{slot}/'
    REQUIRED.update(stem + name for name in ('mesh.json', 'hair-detail.png', 'hair-normal.png', 'hair-rough.png'))
    if slot != '007':
        REQUIRED.add(stem + 'hair-color.png')
    else:
        OPTIONAL.add(stem + 'hair-color.png')


def stage(archive, app, out):
    app, out = app.resolve(), out.resolve()
    repo = HERE.parents[2]
    for root in (repo, app):
        if out == root or root in out.parents:
            raise ValueError('stage outside the source checkout so private assets are never tracked')
    if out.exists():
        raise ValueError('output directory already exists; choose a new directory')
    for name in ('src', 'vendor', 'assets'):
        if not (app / name).is_dir():
            raise ValueError(f'INKWAVE directory is missing {name}/')
    if not out.parent.is_dir():
        raise ValueError('output parent directory does not exist')
    tmp = Path(tempfile.mkdtemp(prefix='.inkwave-stage-', dir=out.parent))
    try:
        model = tmp / 'local-model'
        model.mkdir()
        with zipfile.ZipFile(archive) as source:
            members = {}
            size = 0
            for member in source.infolist():
                name = member.filename
                if name not in REQUIRED | OPTIONAL:
                    # In particular, never run or copy modules supplied inside the ZIP.
                    continue
                if name in members or member.is_dir() or member.file_size > 4 * 1024 * 1024:
                    raise ValueError(f'invalid or duplicate model entry: {name}')
                members[name] = member
                size += member.file_size
            missing = REQUIRED - members.keys()
            if missing or size > 14 * 1024 * 1024:
                raise ValueError(f'incomplete or oversized model pack; missing: {sorted(missing)}')
            manifest = {}
            for name, member in sorted(members.items()):
                data = source.read(member)
                if name.endswith('.png') and not data.startswith(b'\x89PNG\r\n\x1a\n'):
                    raise ValueError(f'invalid PNG: {name}')
                if name.endswith('.json'):
                    parts = json.loads(data)
                    if not isinstance(parts, list) or not parts:
                        raise ValueError(f'expected model parts: {name}')
                target = model / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
                manifest[name] = hashlib.sha256(data).hexdigest()
        for file in ('mount.mjs', 'run-model.html'):
            shutil.copyfile(HERE / file, model / file)
        shutil.copyfile(HERE.parent / 'character-neck-fit.mjs', model / 'character-neck-fit.mjs')
        (model / 'asset-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
        for name in ('src', 'vendor', 'assets'):
            (tmp / name).symlink_to(app / name, target_is_directory=True)
        tmp.rename(out)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--app', type=Path, required=True, help='path to inkwave-public/')
    parser.add_argument('--out', type=Path, required=True, help='new stage directory outside the checkout')
    args = parser.parse_args()
    try:
        stage(args.archive, args.app, args.out)
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        parser.error(str(error))
    print(f'Serve {args.out} on 127.0.0.1; open /local-model/run-model.html?style=slick&view=75')


if __name__ == '__main__':
    main()
