from __future__ import annotations

from datetime import datetime, timezone

import pytest

from gzhreader_core.storage import Storage
from gzhreader_core.models import ArticleRecord, SourceProfile


def _make_storage(tmp_path) -> Storage:
    storage = Storage(tmp_path / "data.db")
    return storage


def _source(source_id: str, name: str) -> SourceProfile:
    return SourceProfile(id=source_id, name=name)


def _article(source_id: str, origin_id: str, url: str) -> ArticleRecord:
    return ArticleRecord(
        source_id=source_id,
        origin_id=origin_id,
        title=f"标题 {origin_id}",
        url=url,
        published_at=datetime.now(timezone.utc),
        author="作者",
    )


def test_group_crud_and_rename_conflict(tmp_path):
    storage = _make_storage(tmp_path)
    group = storage.create_group("科技")
    assert group["name"] == "科技"
    with pytest.raises(ValueError):
        storage.create_group("科技")
    with pytest.raises(ValueError):
        storage.create_group("  ")
    storage.rename_group(int(group["id"]), "科技媒体")
    names = [row["name"] for row in storage.groups()]
    assert names == ["科技媒体"]
    storage.rename_group(int(group["id"]), "科技媒体")  # 允许保持原名
    other = storage.create_group("另一组")
    with pytest.raises(ValueError):
        storage.rename_group(int(group["id"]), "另一组")  # 与其他分组同名冲突
    storage.delete_group(int(other["id"]))
    storage.delete_group(int(group["id"]))
    assert storage.groups() == []


def test_assign_and_delete_group_resets_sources(tmp_path):
    storage = _make_storage(tmp_path)
    storage.upsert_source(_source("MP_WXS_1", "公众号A"))
    group = storage.create_group("分组1")
    storage.assign_source_group("MP_WXS_1", int(group["id"]))
    assert storage.source("MP_WXS_1")["group_id"] == group["id"]
    with pytest.raises(ValueError):
        storage.assign_source_group("MP_WXS_1", 99999)
    storage.assign_source_group("MP_WXS_1", None)
    assert storage.source("MP_WXS_1")["group_id"] is None
    storage.assign_source_group("MP_WXS_1", int(group["id"]))
    storage.delete_group(int(group["id"]))
    assert storage.source("MP_WXS_1")["group_id"] is None


def test_articles_filter_by_group_sources(tmp_path):
    storage = _make_storage(tmp_path)
    storage.upsert_source(_source("MP_WXS_1", "公众号A"))
    storage.upsert_source(_source("MP_WXS_2", "公众号B"))
    storage.upsert_source(_source("MP_WXS_3", "公众号C"))
    for index, source_id in enumerate(("MP_WXS_1", "MP_WXS_2", "MP_WXS_3"), start=1):
        storage.insert_article(_article(source_id, f"r{index}", f"https://mp.weixin.qq.com/s/a{index}"))
    group = storage.create_group("分组1")
    storage.assign_source_group("MP_WXS_1", int(group["id"]))
    storage.assign_source_group("MP_WXS_2", int(group["id"]))

    rows = storage.articles(source_ids=["MP_WXS_1", "MP_WXS_2"])
    assert {row["source_id"] for row in rows} == {"MP_WXS_1", "MP_WXS_2"}

    rows_with_query = storage.articles(source_ids=["MP_WXS_1", "MP_WXS_2"], query="标题 r3")
    assert rows_with_query == []

    counts = storage.article_counts_by_source()
    assert counts["MP_WXS_1"]["total"] == 1
    assert counts["MP_WXS_1"]["unread"] == 1
