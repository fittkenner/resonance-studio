"""No model required: exercise cache validation without loading a checkpoint."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('demucs_local', Path(__file__).resolve().parents[1] / 'backend' / 'demucs_local.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class TestLocalCache(unittest.TestCase):
    def test_missing_weights_no_model_import(self):
        with tempfile.TemporaryDirectory() as d, patch.object(module, 'cache_directory', return_value=Path(d)):
            with self.assertRaises(FileNotFoundError):
                module.main(['probe'])
            with self.assertRaises(FileNotFoundError):
                module.main(['separate', 'input.wav', 'output'])

    def test_valid_checksum_and_corruption(self):
        with tempfile.TemporaryDirectory() as d:
            data = b'synthetic checksum fixture, not a model'
            name = 'sample-' + hashlib.sha256(data).hexdigest()[:8] + '.th'
            path = Path(d) / name
            path.write_bytes(data)
            kw = dict(filename=name, checksum=hashlib.sha256(data).hexdigest()[:8])
            self.assertEqual(module.verified_checkpoint(d, **kw), path)
            path.write_bytes(data + b'x')
            with self.assertRaises(ValueError):
                module.verified_checkpoint(d, **kw)
            path.write_bytes(data)
            (Path(d) / 'sample.th').write_bytes(data)
            with self.assertRaises(ValueError):
                module.verified_checkpoint(d, **kw)

    def test_invalid_command(self):
        with self.assertRaises(ValueError):
            module.main(['download-anything'])

if __name__ == '__main__':
    unittest.main()
