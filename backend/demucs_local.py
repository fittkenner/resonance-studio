"""Pinned, local-only Demucs runtime. Only the explicit prepare command downloads weights."""
from pathlib import Path
import hashlib
import sys

SIGNATURE = '955717e8'
CHECKPOINT = SIGNATURE + '-8726e21a.th'
CHECKSUM_PREFIX = '8726e21a'
MODEL_URL = 'https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/' + CHECKPOINT


def cache_directory():
    import torch
    return Path(torch.hub.get_dir()) / 'checkpoints'


def verified_checkpoint(directory, *, filename=CHECKPOINT, checksum=CHECKSUM_PREFIX):
    """Require the upstream checkpoint filename and checksum prefix before loading."""
    root = Path(directory)
    path = root / filename
    if not path.is_file():
        raise FileNotFoundError('Demucs model weights are missing; run the explicit prepare command.')
    candidates = [p for p in root.glob('*.th') if p.stem.split('-', 1)[0] == filename.split('-', 1)[0]]
    if candidates != [path]:
        raise ValueError('Ambiguous local Demucs checkpoint; remove duplicate model files.')
    if path.stat().st_size > 512 * 1024 * 1024:
        raise ValueError('Demucs checkpoint exceeds size limit.')
    with path.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else hash_stream(stream)
    if not digest.startswith(checksum):
        raise ValueError('Demucs checkpoint checksum mismatch; download the official file again.')
    return path


def hash_stream(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        digest.update(block)
    return digest.hexdigest()


def prepare():
    import torch
    root = cache_directory()
    root.mkdir(parents=True, exist_ok=True)
    target = root / CHECKPOINT
    if target.exists():
        verified_checkpoint(root)
    else:
        # This network operation is never called by the studio or its readiness probe.
        torch.hub.download_url_to_file(MODEL_URL, str(target), hash_prefix=CHECKSUM_PREFIX)
        verified_checkpoint(root)
    print('Official Demucs checkpoint prepared locally.')


def main(argv):
    if argv == ['prepare']:
        prepare()
        return
    if argv != ['probe'] and not (len(argv) == 3 and argv[0] == 'separate'):
        raise ValueError('Use prepare, probe, or separate INPUT OUTPUT_DIRECTORY.')
    root = cache_directory()
    verified_checkpoint(root)
    # --repo forces local checkpoint lookup; no remote model repository is used.
    if argv == ['probe']:
        from demucs.pretrained import get_model
        model = get_model(SIGNATURE, repo=root)
        if set(model.sources) != {'vocals', 'drums', 'bass', 'other'} or model.samplerate != 44100 or model.audio_channels != 2:
            raise ValueError('Incompatible local Demucs model.')
        print('Local Demucs model ready.')
    else:
        from demucs.separate import main as separate
        separate(['--repo', str(root), '-n', SIGNATURE, '-d', 'cpu', '--shifts', '0', '-j', '1', '--out', argv[2], argv[1]])


if __name__ == '__main__':
    main(sys.argv[1:])
