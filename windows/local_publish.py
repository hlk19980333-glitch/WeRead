import os
from pathlib import Path
from threading import RLock

_lock = RLock()

def _write(stream, data):
    stream.seek(0)
    if stream.write(data) != len(data):
        raise OSError('Incomplete write')
    stream.truncate()
    stream.flush()
    os.fsync(stream.fileno())


def publish(source, target):
    source, target = Path(source), Path(target)
    with _lock:
        try:
            os.replace(source, target)
            return
        except OSError as exc:
            if getattr(exc, 'winerror', None) != 17 or source.parent != target.parent:
                raise
        # Caller owns temporary-file cleanup. Only use this for small local files.
        data = source.read_bytes()
        if target.is_symlink():
            raise OSError('Unexpected symbolic link')
        try:
            out = target.open('xb')
        except FileExistsError:
            with target.open('r+b') as out:
                previous = out.read()
                try:
                    _write(out, data)
                except OSError:
                    _write(out, previous)
                    raise
        else:
            try:
                with out:
                    _write(out, data)
            except OSError:
                target.unlink(missing_ok=True)
                raise
