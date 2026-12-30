"""Apply the Windows-only changes to the temporary PyInstaller tree, not upstream."""
from pathlib import Path
import shutil


def replace(text, before, after):
    if text.count(before) != 1:
        raise RuntimeError(f'Windows overlay anchor changed: {before[:80]}')
    return text.replace(before, after, 1)


def service(text):
    text = replace(text, 'class ReaderService:', 'from .body_cache import BodyCache\n\n\nclass ReaderService:')
    text = replace(text, '        self._worker: threading.Thread | None = None',
                   '        self._worker: threading.Thread | None = None\n        self.bodies = BodyCache(self, MAX_CONTENT_REQUESTS_PER_SYNC)')
    text = replace(text, '        self._stop_event.set()', '''        deadline = time.monotonic() + timeout
        self._stop_event.set()
        self.bodies.close(deadline)''')
    text = replace(text, 'worker.join(timeout=timeout)', 'worker.join(timeout=max(0, deadline - time.monotonic()))')
    text = replace(text, '        terminal_event: tuple[str, dict] | None = None', '''        terminal_event: tuple[str, dict] | None = None
        completed_sources = []
        self.bodies.emit = emit''')
    text = replace(text, '''                    summarized_ids: set[int] = set()
                    batch_origin_ids = {item.origin_id for item in batch.articles}
''', '')
    start = text.index('                        record = self.storage.article(article_id) if article_id else None')
    end = text.index('                        summarized_ids.add(pending["id"])\n', start) + len('                        summarized_ids.add(pending["id"])\n')
    if text[start:end].count('self._fill_content(') != 2:
        raise RuntimeError('Review upstream sync pipeline before packaging')
    text = text[:start] + text[end:]
    text = replace(text, '''                    self.storage.set_connection_state("weread", "ready", "微信读书已连接")
                    self._credential_notified = False''', '''                    with self.bodies.state_lock:
                        # A body request may have signalled a restriction while the list was in flight.
                        current = self.storage.connection_state("weread") or {}
                        if self.bodies.blocked() and current != connection:
                            stop_for_auth = True
                            break
                        self.storage.set_connection_state("weread", "ready", "微信读书已连接")
                        self._credential_notified = False
                    completed_sources.append(source.id)''')
    text = replace(text, '    def resolve_original_url(self, article_id:', '''                if terminal_event[0] == "sync.completed" and not stop_for_auth:
                    self.bodies.schedule(completed_sources, emit)

    def resolve_original_url(self, article_id:''')
    text = replace(text, '        """Fetch article HTML content for inline reading.', '''        return self.bodies.request(article_id, mark_read).result()

    def _load_body(self, article_id: int, mark_read: bool, background: bool) -> dict[str, Any]:
        """Fetch article HTML content for inline reading.''')
    text = replace(text, '        if not unreliable and url.startswith((', '        if not background and not unreliable and url.startswith((')
    text = replace(text, '        if not extracted.get("html") and origin_id:', '        if not extracted.get("html") and origin_id and not self.bodies.blocked():')
    text = replace(text, '        if not extracted.get("html"):\n            return {', '''        if (background and not extracted.get("html") and not self.bodies.blocked() and not unreliable
                and url.startswith(("https://mp.weixin.qq.com/", "http://mp.weixin.qq.com/"))):
            candidate = self._fetch_public_article(url)
            if candidate.get("html"):
                extracted, fallback = candidate, False
        if not extracted.get("html"):
            return {''')
    text = replace(text, '                for attempt in range(2):\n', '                for attempt in range(1 if background else 2):\n')
    text = replace(text, '''                        if attempt == 0 and not (exc.reconnect or exc.cooldown):
                            self.sleep(1.5)''', '''                        if not background and attempt == 0 and not (exc.reconnect or exc.cooldown or exc.verification_required):
                            if self._stop_event.wait(1.5) or self.bodies.blocked():
                                break''')
    text = replace(text, '''                        elif "登录超时" in page_html[:300] or '\"errCode\"' in page_html[:300]:
                            failure_reason = "微信读书授权已过期，请重新验证"''', '''                        elif "登录超时" in page_html[:300]:
                            raise WeReadError("expired", "微信读书授权已过期，请重新验证", reconnect=True)
                        elif '\"errCode\"' in page_html[:300]:
                            failure_reason = "微信读书没有返回正文，请稍后重试"''')
    text = replace(text, '                logger.warning("Could not read content for article %s: %s", article_id, exc)', '''                self.bodies.record_error(exc, record["source_id"])
                failure_reason = str(exc)''')
    text = replace(text, '            if real_url and not self._is_unreliable_url(real_url) and "mp.weixin.qq.com" in real_url:', '''            if not self.bodies.blocked() and real_url and not self._is_unreliable_url(real_url) and real_url.startswith(("https://mp.weixin.qq.com/", "http://mp.weixin.qq.com/")):''')
    return text


def rpc(text):
    text = replace(text, 'import threading\n', 'import threading\nfrom functools import partial\nfrom .body_cache import reply_body\n')
    text = replace(text, '        self.briefing = BriefingService(', '        self.reader.bodies.emit = self.emit\n        self.briefing = BriefingService(')
    text = replace(text, '            return self.storage.articles(\n', '''                selected = str(params.get("source_id") or "")
                if not source_ids or (selected and selected not in source_ids):
                    return []
            return self.storage.articles(
''')
    text = replace(text, '''            if single_source:
                source_ids = [single_source]
            elif group_id:
                source_ids = [row["id"] for row in self.storage.sources() if row.get("group_id") == group_id]
            else:
                source_ids = None''', '''            source_ids = [single_source] if single_source else None
            if group_id:
                source_ids = [row["id"] for row in self.storage.sources()
                              if row.get("group_id") == group_id and (not single_source or row["id"] == single_source)]
                if not source_ids:
                    return {"updated": 0}''')
    text = replace(text, '                    result = self.app.dispatch(request["method"], params)', '''                    if request["method"] == "articles.read_content" and isinstance(self.app, CoreApp):
                        future = self.app.reader.bodies.request(
                            self.app._integer(params, "article_id", minimum=1),
                            self.app._boolean(params, "mark_read", True),
                        )
                        future.add_done_callback(partial(reply_body, self, request))
                        continue
                    result = self.app.dispatch(request["method"], params)''')
    return text


def apply_overlay(package):
    windows = Path(__file__).resolve().parent
    if not package.resolve().is_relative_to((windows.parent / 'build').resolve()):
        raise ValueError('Overlay requires a temporary build tree')
    for name, transform in [('service.py', service), ('rpc.py', rpc)]:
        file = package / name
        output = transform(file.read_text(encoding='utf8'))
        compile(output, str(file), 'exec')
        file.write_text(output, encoding='utf8')
    shutil.copy2(windows / 'body_cache.py', package / 'body_cache.py')
