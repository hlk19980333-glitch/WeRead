"""Run only against a disposable Windows build tree with isolated SQLite files."""
import json
import threading
import time
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

from gzhreader_core.models import ArticleRecord, SourceProfile
from gzhreader_core.providers import WeReadError
from gzhreader_core.rpc import CoreApp, RpcServer
from gzhreader_core.service import ReaderService
from gzhreader_core.storage import Storage


class BodyTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(temp.cleanup)
        self.db = Storage(Path(temp.name) / 'test.db')
        self.db.upsert_source(SourceProfile('A', 'first'))
        self.db.update_settings({'auto_fetch_content': True})
        self.provider = Mock()
        self.provider.list_articles.side_effect = self.list_articles
        self.provider.fetch_content_html.side_effect = self.fetch
        self.calls = []
        self.events = []
        self.entered, self.release = threading.Event(), threading.Event()
        self.n = 2
        self.reader = ReaderService(self.db, self.provider, None, None, None)
        self.addCleanup(self.reader.stop)
        self.addCleanup(self.release.set)
        self.app = CoreApp.__new__(CoreApp)
        self.app.storage, self.app.reader, self.app._closed = self.db, self.reader, False
        self.app.shutdown = self.reader.stop
        self.app.emit = self.emit

    def emit(self, event, data):
        self.events.append(event)

    def article(self, origin):
        return ArticleRecord(origin[0], origin, origin, 'https://example.invalid/' + origin,
                             datetime.now(timezone.utc) - timedelta(minutes=int(origin[1:])))

    def list_articles(self, source, **kwargs):
        rows = [self.article(source.id + str(i)) for i in range(self.n)]
        return SimpleNamespace(articles=rows, newest_cursor=37)

    def fetch(self, origin):
        self.calls.append(origin)
        if origin == 'A0':
            self.entered.set()
            if not self.release.wait(5):
                raise TimeoutError('body held by test')
        return f'<div id="js_content"><b>{origin}</b></div>'

    def test_list_finishes_before_slow_body_and_next_refresh(self):
        self.db.upsert_source(SourceProfile('B', 'second'))
        done = threading.Event()
        def emit(event, payload):
            if event == 'sync.completed':
                done.set()
        self.assertTrue(self.reader.start_sync(emit, force=True)['accepted'])
        self.assertTrue(done.wait(2), 'list completion depends on body')
        self.assertTrue(self.entered.wait(2))
        self.assertFalse(self.reader.is_syncing)
        self.assertEqual(self.db.article_count(unread_only=True), 4)
        self.assertEqual(self.db.source('B')['sync_cursor'], 37)
        done.clear()
        self.assertTrue(self.reader.start_sync(emit, force=True)['accepted'])
        self.assertTrue(done.wait(2))
        self.assertEqual(self.calls, ['A0'])

    def test_rpc_slow_click_same_article_join_and_priority(self):
        self.reader.sync(self.emit, force=True)
        self.assertTrue(self.entered.wait(2))
        ids = {r['origin_id']: r['id'] for r in self.db.articles()}
        server = RpcServer(lambda emit: self.app)
        replies = {}
        got_a, got_b = threading.Event(), threading.Event()
        def write(row):
            if 'id' in row:
                replies[row['id']] = row
                if 1 in replies and 2 in replies:
                    got_a.set()
                if 3 in replies:
                    got_b.set()
        server.write = write
        def lines():
            for i, method, params in [
                (1, 'articles.read_content', {'article_id': ids['A0'], 'mark_read': False}),
                (2, 'articles.read_content', {'article_id': ids['A0']}),
                (3, 'articles.read_content', {'article_id': ids['A1']}),
                (4, 'articles.list', {}),
                (5, 'articles.read_content', {'article_id': True}),
            ]:
                yield json.dumps(dict(jsonrpc='2.0', id=i, method=method, params=params))
            self.assertEqual(len(replies[4]['result']), 2)
            self.assertEqual(replies[5]['error']['code'], -32602)
            self.assertNotIn(1, replies)
            self.assertTrue(got_b.wait(2))
            self.assertIn('<b>A1</b>', replies[3]['result']['html'])
            self.assertEqual(self.db.article_count(unread_only=True), 0)
            self.release.set()
            self.assertTrue(got_a.wait(2))
        with patch('sys.stdin', lines()):
            server.run()
        self.assertEqual(self.calls, ['A0', 'A1'])
        self.assertEqual(replies[1]['result'], replies[2]['result'])
        self.assertIn('<b>A0</b>', replies[1]['result']['html'])

    def test_opt_out_preview_and_explicit_click(self):
        self.db.update_settings({'auto_fetch_content': False})
        self.reader.sync(self.emit, force=True)
        self.assertFalse(self.entered.wait(.1))
        self.release.set()
        aid = self.db.articles()[0]['id']
        self.assertIn('A0', self.reader.read_content(aid, False)['html'])
        self.assertEqual(self.db.article_count(unread_only=True), 2)
        self.reader.read_content(aid)
        self.assertEqual(self.db.article_count(unread_only=True), 1)
        self.assertEqual(self.calls, ['A0'])

    def test_cache_limit_delay_and_unread(self):
        self.release.set()
        self.n = 23
        waits = []
        self.reader.sleep = waits.append
        self.reader.sync(self.emit, force=True)
        self.assertTrue(self.reader.bodies.idle.wait(4))
        self.assertEqual(len(set(self.calls)), 20)
        self.assertEqual(len(self.calls), 20)
        self.assertEqual(len(waits), 19)
        self.assertTrue(all(1.5 < delay <= 2 for delay in waits))
        self.assertEqual(self.db.article_count(unread_only=True), 23)
        self.assertEqual(len(self.db.pending_content(limit=23)), 3)
        self.assertEqual(self.db.articles()[0]['content'], 'A0')
        self.reader.read_content(self.db.articles()[0]['id'], False)
        self.assertEqual(len(self.calls), 20)

    def test_auth_stops_background_and_click(self):
        for flag, state, event in [('cooldown', 'cooldown', 'provider.cooldown'),
                                   ('verification_required', 'verification', 'verification.required'),
                                   ('reconnect', 'disconnected', 'credential.expired')]:
            with self.subTest(state=state):
                self.db.set_connection_state('weread', 'ready', '')
                self.provider.fetch_content_html.reset_mock()
                self.provider.fetch_content_html.side_effect = WeReadError('test', 'pause', **{flag: True})
                self.reader.sync(self.emit, force=True)
                self.assertTrue(self.reader.bodies.idle.wait(4))
                self.assertEqual(self.db.connection_state('weread')['state'], state)
                self.assertIn(event, self.events)
                self.assertTrue(self.reader.read_content(self.db.articles()[0]['id'], False)['fallback'])
                self.assertEqual(self.provider.fetch_content_html.call_count, 1)
                self.assertEqual(self.db.article_count(unread_only=True), 2)

    def test_explicit_expiry_stops_but_generic_error_does_not_force_login(self):
        self.provider.fetch_content_html.side_effect = ['{"errCode":42}', '登录超时']
        self.reader.sleep = lambda seconds: None
        self.reader.sync(self.emit, force=True)
        self.assertTrue(self.reader.bodies.idle.wait(4))
        self.assertEqual(self.provider.fetch_content_html.call_count, 2)
        self.assertEqual(self.events.count('credential.expired'), 1)
        self.assertEqual(self.db.connection_state('weread')['state'], 'disconnected')

    def test_stop_while_request_in_flight(self):
        self.reader.sync(self.emit, force=True)
        self.assertTrue(self.entered.wait(2))
        start = time.monotonic()
        self.reader.stop(timeout=.05)
        self.assertLess(time.monotonic() - start, .5)
        self.release.set()
        self.reader.stop()
        self.assertEqual(self.calls, ['A0'])
        self.assertEqual(len(self.db.pending_content()), 2)
        self.assertFalse(self.reader.start_sync(self.emit)['accepted'])

    def test_group_isolation(self):
        self.db.upsert_source(SourceProfile('B', 'second'))
        for key in ['A0', 'B0']:
            self.db.insert_article(self.article(key))
        empty = self.db.create_group('empty')['id']
        full = self.db.create_group('full')['id']
        self.db.assign_source_group('B', full)
        for params in [{'group_id': empty}, {'group_id': 999}, {'group_id': full, 'source_id': 'A'}]:
            self.assertEqual(self.app.dispatch('articles.list', params), [])
            self.assertEqual(self.app.dispatch('articles.mark_all_read', params), {'updated': 0})
        self.assertEqual(self.db.article_count(unread_only=True), 2)
        self.assertEqual(len(self.app.dispatch('articles.list', {'group_id': full})), 1)
        self.assertEqual(self.app.dispatch('articles.mark_all_read', {'group_id': full}), {'updated': 1})
        self.assertEqual(self.app.dispatch('articles.mark_all_read', {}), {'updated': 1})


if __name__ == '__main__':
    unittest.main(verbosity=2)
