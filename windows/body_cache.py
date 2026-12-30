"""Windows body scheduler: the RPC reader and list sync never wait for prefetch."""
from collections import OrderedDict
from concurrent.futures import Future
from datetime import datetime, timedelta, timezone
from html import escape
import logging
import threading
import time

from .providers.weread import extract_mp_content

log = logging.getLogger(__name__)


class BodyCache:
    def __init__(self, reader, limit):
        self.reader = reader
        self.db = reader.storage
        self.stop = reader._stop_event
        self.limit = limit
        self.cv = threading.Condition()
        self.idle = threading.Event()
        self.idle.set()
        self.workers = {}
        self.pending = OrderedDict()
        self.flights = {}
        self.html = OrderedDict()
        self.round = None
        self.emit = None
        self.state_lock = threading.Lock()
        self.last_fetch = None

    def _start(self, lane, target):
        if lane not in self.workers:
            thread = threading.Thread(target=target, daemon=True, name='reader-' + lane)
            thread.start()
            self.workers[lane] = thread
        self.cv.notify_all()

    def close(self, deadline):
        with self.cv:
            self.pending.clear()
            self.round = None
            self.cv.notify_all()
            workers = tuple(self.workers.values())
            flights = tuple(self.flights.values())
        for future in flights:
            future.cancel()
        for thread in workers:
            if thread is not threading.current_thread():
                thread.join(max(0, deadline - time.monotonic()))

    def schedule(self, sources, emit):
        """Replace stale pending work instead of accumulating refresh rounds."""
        with self.cv:
            if self.stop.is_set():
                return
            self.emit = emit
            if sources:
                self.idle.clear()
                self.round = tuple(sources)
                self._start('cache', self._background)

    def request(self, article_id, mark_read):
        row = self.db.article(article_id)
        if not row:
            raise ValueError('文章不存在')
        with self.cv:
            if self.stop.is_set():
                raise ValueError('服务正在关闭')
            if mark_read:
                self.db.mark_read(article_id, True)
            if article_id in self.flights:
                if article_id in self.pending:
                    self.pending.move_to_end(article_id, last=False)
                return self.flights[article_id]
            future = Future()
            key = (article_id, row['source_id'], row['origin_id'])
            if key in self.html:
                self.html.move_to_end(key)
                future.set_result(self.html[key].copy())
                return future
            if len(self.pending) >= 16:
                raise ValueError('正在打开多篇文章，请稍后重试')
            self.flights[article_id] = future
            self.pending[article_id] = row
            self.pending.move_to_end(article_id, last=False)
            self._start('click', self._foreground)
            return future

    def _foreground(self):
        while True:
            with self.cv:
                self.cv.wait_for(lambda: self.stop.is_set() or self.pending)
                if self.stop.is_set():
                    return
                aid, row = self.pending.popitem(last=False)
                future = self.flights[aid]
            self._run(row, future, False)

    def _background(self):
        while True:
            with self.cv:
                self.cv.wait_for(lambda: self.stop.is_set() or self.round is not None)
                if self.stop.is_set():
                    return
                sources, self.round = self.round, None
            try:
                self._prefetch(sources)
            except Exception:
                log.exception('Background cache interrupted')
            finally:
                with self.cv:
                    if self.round is None:
                        self.idle.set()

    def _prefetch(self, sources):
        remaining = self.limit
        for source in sources:
            if not remaining or self.stop.is_set() or not self.reader._auto_fetch_content():
                return
            for row in self.db.pending_content(limit=remaining, source_id=source):
                if self.last_fetch is not None:
                    delay = max(0, 2 - (time.monotonic() - self.last_fetch))
                    if self.reader.sleep is time.sleep:
                        if self.stop.wait(delay):
                            return
                    else:
                        self.reader.sleep(delay)
                with self.cv:
                    self.cv.wait_for(lambda: self.stop.is_set() or self.round is not None or not self.flights)
                    if self.stop.is_set() or self.round is not None or self.reader.is_syncing:
                        return
                    if not self.reader._auto_fetch_content() or self.blocked():
                        return
                    if not (self.db.source(source) or {}).get('enabled'):
                        break
                    current = self.db.article(row['id'])
                    if not current or current['content_status'] == 'done':
                        continue
                    future = self.flights[row['id']] = Future()
                self._run(current, future, True)
                self.last_fetch = time.monotonic()
                remaining -= 1
                if self.stop.is_set() or self.blocked() or not remaining:
                    return

    def blocked(self):
        state = self.db.connection_state('weread') or {}
        return self.stop.is_set() or state.get('state') in ('verification', 'cooldown') or bool(state.get('reconnect_required'))

    def record_error(self, error, source):
        """Keep the normal verification and rate-limit signals even outside sync."""
        if not (error.verification_required or error.cooldown or error.reconnect):
            return
        with self.state_lock:
            if self.blocked():
                return
            self.reader.provider.mark_error(error)
            payload = {'source_id': source, 'message': str(error)}
            until = ''
            if error.verification_required:
                state, event = 'verification', 'verification.required'
            elif error.cooldown:
                state, event = 'cooldown', 'provider.cooldown'
                delay = error.cooldown_minutes
                until = (datetime.now(timezone.utc) + timedelta(minutes=delay)).isoformat()
                payload.update(cooldown_until=until, hours=max(1, (delay + 59) // 60))
            else:
                state, event = 'disconnected', 'credential.expired'
            self.db.set_connection_state('weread', state, str(error), state != 'cooldown' or error.reconnect, until)
        if self.emit and not self.stop.is_set():
            self.emit(event, payload)

    def _run(self, row, future, background):
        aid = row['id']
        try:
            if not future.set_running_or_notify_cancel():
                return
            if self.blocked():
                result = {'url': row['url'], 'fallback': True, 'html': '', 'title': '',
                          'reason': '当前连接不可用，请检查微信读书连接状态'}
            else:
                result = self.reader._load_body(aid, mark_read=False, background=background)
            if self.stop.is_set():
                raise ValueError('服务正在关闭')
            if result.get('html'):
                # Preserve searchable plain text in the existing schema, never raw markup.
                text = extract_mp_content('<div id="js_content">' + result['html'] + '</div>')
                if text and row.get('content') != text:
                    self.db.update_content(aid, text)
                if len(result['html']) <= 512_000:
                    with self.cv:
                        self.html[(aid, row['source_id'], row['origin_id'])] = result.copy()
                        if len(self.html) > 24:
                            self.html.popitem(last=False)
            elif row.get('content'):
                result.update(html='<p>' + escape(row['content']).replace('\n', '<br>') + '</p>',
                              title=row['title'], fallback=False, reason='')
            future.set_result(result)
        except Exception as exc:
            if not future.done():
                future.set_exception(exc)
            if not self.stop.is_set():
                log.exception('Body request failed for article %s', aid)
        finally:
            with self.cv:
                self.flights.pop(aid, None)
                self.cv.notify_all()


def reply_body(server, request, future):
    if 'id' not in request or server.app.reader._stop_event.is_set():
        return
    response = {'jsonrpc': '2.0', 'id': request['id']}
    try:
        response['result'] = future.result()
    except (ValueError, TypeError) as exc:
        response['error'] = {'code': -32602, 'message': str(exc)}
    except Exception:
        response['error'] = {'code': -32000, 'message': '操作没有完成，请稍后再试'}
    server.write(response)
