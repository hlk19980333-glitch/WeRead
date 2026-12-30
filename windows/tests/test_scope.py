import threading
from unittest.mock import Mock
from gzhreader_core.rpc import CoreApp
for full in (False, True):
    app=Mock()
    app._closed=False
    app._auth_thread=None
    app._lifecycle_lock=threading.RLock()
    app.storage.sources.return_value=[dict(id=f'MP_WXS_{n}', enabled=n!=3) for n in range(1,4)]
    app.login.run.return_value={'ok':True}
    assert CoreApp._background_auth(app,'MP_WXS_2',all_sources=full)['accepted']
    app._auth_thread.join(3)
    app.login.run.assert_called_once_with('MP_WXS_2',app.emit,extra_source_ids=['MP_WXS_1'] if full else [])
    app.reader.sync.assert_called_once_with(app.emit,'' if full else 'MP_WXS_2',force=True)
print('scope OK')
