"""Asset-free validation for the local staging path."""
import importlib.util
import json
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

P = Path(__file__).with_name('stage-model-pack.py')
spec = importlib.util.spec_from_file_location('stage_model_pack', P)
stage_model_pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage_model_pack)


class StageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.app = self.root / 'app'
        for name in ('assets', 'src', 'vendor'):
            (self.app / name).mkdir(parents=True)
        self.archive = self.root / 'example.zip'
        self.out = self.root / 'stage'
        self.json_bytes = b'[{"placeholder": true}]'
        self.png_header = b'\x89PNG\r\n\x1a\n'

    def make_zip(self, missing=None, invalid=None, duplicate=None):
        with zipfile.ZipFile(self.archive, 'w') as archive:
            for path in sorted(stage_model_pack.REQUIRED):
                if path == missing:
                    continue
                data = self.json_bytes if path.endswith('.json') else self.png_header
                archive.writestr(path, b'bad' if path == invalid else data)
                if path == duplicate:
                    with warnings.catch_warnings():
                        warnings.simplefilter('ignore')
                        archive.writestr(path, data)
            archive.writestr('mount.mjs', 'not the trusted loader')
            archive.writestr('../../outside', 'never extracted')

    def test_extracts_verified_data_but_no_zip_code_or_paths(self):
        self.make_zip()
        stage_model_pack.stage(self.archive, self.app, self.out)
        directory = self.out / 'local-model'
        self.assertIn('mountInkWaveModel', (directory / 'mount.mjs').read_text())
        self.assertTrue((self.out / 'src').is_symlink())
        self.assertEqual(
            set(json.loads((directory / 'asset-manifest.json').read_text())),
            stage_model_pack.REQUIRED,
        )
        self.assertFalse((self.root / 'outside').exists())

    def test_invalid_or_missing_data_cleans_up(self):
        for options in ({'missing': 'data/face.json'}, {'invalid': 'data/face.png'},
                        {'duplicate': 'data/face.json'}):
            self.make_zip(**options)
            with self.assertRaises(ValueError):
                stage_model_pack.stage(self.archive, self.app, self.out)
            self.assertFalse(self.out.exists())
            self.assertFalse(list(self.root.glob('.inkwave-stage-*')))

    def test_optional_face_maps_are_staged(self):
        self.make_zip()
        optional = ('data/face-normal.png', 'data/face-roughness.png', 'data/face-ao.png')
        with zipfile.ZipFile(self.archive, 'a') as archive:
            for name in optional:
                archive.writestr(name, self.png_header)
        stage_model_pack.stage(self.archive, self.app, self.out)
        manifest = json.loads((self.out / 'local-model' / 'asset-manifest.json').read_text())
        self.assertTrue(set(optional).issubset(manifest))

    def test_legacy_hair_surface_maps_are_not_staged(self):
        self.make_zip()
        unused = ('data/hair/001/hair-normal.png', 'data/hair/001/hair-rough.png')
        with zipfile.ZipFile(self.archive, 'a') as archive:
            for name in unused:
                archive.writestr(name, self.png_header)
        stage_model_pack.stage(self.archive, self.app, self.out)
        manifest = json.loads((self.out / 'local-model' / 'asset-manifest.json').read_text())
        for name in unused:
            self.assertNotIn(name, manifest)
            self.assertFalse((self.out / 'local-model' / name).exists())

    def test_existing_path_and_app_subdirectory_are_refused(self):
        self.make_zip()
        self.out.mkdir()
        for target in (self.out, self.app / 'inside'):
            with self.assertRaises(ValueError):
                stage_model_pack.stage(self.archive, self.app, target)


if __name__ == '__main__':
    unittest.main()
