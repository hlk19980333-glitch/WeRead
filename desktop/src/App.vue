<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useWorkspace } from './composables/useWorkspace'
import { formatTime } from './lib/dates'
import type { Article, Group } from './lib/types'
import {
  ArrowUp, ArrowUpRight, BookOpen, Check, ChevronDown, ChevronRight, Files,
  Inbox, Plus, RefreshCw, Search, Settings, Star, Trash2, X,
} from '@lucide/vue'

const {
  page, loading, loadFailed, busy, syncing, message, bootstrap, addUrl, resolvedSource, query,
  selectedSource, selectedGroup, collapsedGroups, settingsDraft,
  connectionReady, connectionCoolingDown, connectionTitle, articleItems, articlesLoading,
  articlesFailed, articlePage, hasMore, openingId,
  reload, loadArticles, sync, refresh, resolveLink, followSource, removeSource,
  saveSettings, reconnect,
  readContent, openOriginal, checkForUpdates,
  selectGroup, selectSourceFromSidebar, toggleGroupExpand, createGroup, renameGroup, deleteGroup, assignGroup,
  markAllRead,
} = useWorkspace()

function sourceInitial(name: string) { return (name || '公').slice(0, 1) }
const failedAvatars = ref<Set<string>>(new Set())
function httpsAvatar(url?: string) { return url ? url.replace(/^http:\/\//, 'https://') : '' }
function avatarOk(url?: string) { return !!url && !failedAvatars.value.has(httpsAvatar(url)) }
function avatarFail(url: string) { failedAvatars.value = new Set([...failedAvatars.value, url]) }

type SmartView = 'all' | 'unread' | 'starred'
const smartView = ref<SmartView>('all')
const activeTag = ref('')
const selectedArticleId = ref<number | null>(null)

function loadIds(key: string): Set<number> {
  try {
    const value = localStorage.getItem(key)
    return new Set<number>(value ? JSON.parse(value) as number[] : [])
  } catch { return new Set<number>() }
}
function saveIds(key: string, ids: Set<number>) {
  localStorage.setItem(key, JSON.stringify([...ids]))
}
const starredIds = ref<Set<number>>(loadIds('weiyue.starred'))

function toggleIn(target: { value: Set<number> }, key: string, id: number) {
  const next = new Set(target.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  target.value = next
  saveIds(key, next)
}
const toggleStar = (article: Article) => toggleIn(starredIds, 'weiyue.starred', article.id)
const isStarred = (article: Article) => starredIds.value.has(article.id)

const knownArticles = computed(() => {
  const map = new Map<number, Article>()
  for (const item of [...bootstrap.value.articles, ...articleItems.value]) map.set(item.id, item)
  return [...map.values()]
})
const starredCount = computed(() => knownArticles.value.filter(item => isStarred(item)).length)

const allTags = computed(() => {
  const counts = new Map<string, number>()
  for (const item of knownArticles.value) {
    for (const tag of item.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }))
})

const articleHtml = ref('')
const articleTitle = ref('')
const articleLoading = ref(false)
const articleError = ref('')

// Articles opened from the 未读 view stay in the list for this session: removing
// them the instant they are marked read looks like the click did nothing.
const keptInUnread = ref<Set<number>>(new Set())
const visibleArticles = computed(() => {
  let items = [...articleItems.value]
  if (smartView.value === 'unread') items = items.filter(item => !item.is_read || keptInUnread.value.has(item.id))
  else if (smartView.value === 'starred') items = items.filter(item => isStarred(item))
  if (activeTag.value) items = items.filter(item => (item.tags || []).includes(activeTag.value))
  return items
})

const selectedArticle = computed(() => knownArticles.value.find(item => item.id === selectedArticleId.value))
// Distinguish "auto-selected row" from "user actually opened this article".
// Without this, switching views shows a stale failure reason for an article
// that was never loaded.
const readerOpened = ref(false)
let contentRequestId = 0
let slowContentTimer: number | undefined
function ensureSelection() {
  const items = visibleArticles.value
  if (!items.some(item => item.id === selectedArticleId.value)) {
    selectedArticleId.value = items[0]?.id ?? null
    readerOpened.value = false
    articleHtml.value = ''
    articleError.value = ''
    articleLoading.value = false
    ++contentRequestId
    if (slowContentTimer) window.clearTimeout(slowContentTimer)
    // The selected row should open on its own: no extra "阅读正文" click.
    // Auto preview never marks the article as read.
    if (items[0]) void onArticleClick(items[0], true)
  }
}
// Only re-pick a row when the filter changes or the list first loads. Watching
// visibleArticles itself would steal the reader away: in the 未读 view, marking
// the just-opened article as read removes it from the list and the right pane
// would jump to a different article mid-read.
watch([smartView, activeTag], ensureSelection, { immediate: true })
watch(() => articleItems.value.length, length => {
  if (length && selectedArticleId.value === null) ensureSelection()
})

const smartLabels: Record<SmartView, string> = {
  all: '全部文章', unread: '未读', starred: '星标',
}
const groups = computed(() => bootstrap.value.groups || [])
const sources = computed(() => bootstrap.value.sources || [])
const counts = computed(() => bootstrap.value.source_counts || {})
const ungroupedSources = computed(() => sources.value.filter(source => !source.group_id))
const sourcesOf = (group: Group) => sources.value.filter(source => source.group_id === group.id)
const unreadOf = (sourceId: string) => counts.value[sourceId]?.unread || 0
const groupUnread = (group: Group) => sourcesOf(group).reduce((sum, source) => sum + unreadOf(source.id), 0)
const isExpanded = (group: Group) => !collapsedGroups.value.has(group.id)
const ungroupedCollapsed = ref(false)
const ungroupedUnread = computed(() => ungroupedSources.value.reduce((sum, source) => sum + unreadOf(source.id), 0))
const selectedSourceName = computed(() => sources.value.find(source => source.id === selectedSource.value)?.name || '')
const selectedGroupName = computed(() => groups.value.find(group => group.id === selectedGroup.value)?.name || '')
const baseTitle = computed(() => selectedSourceName.value || selectedGroupName.value || '全部文章')
const viewTitle = computed(() => smartView.value === 'all' ? baseTitle.value : smartLabels[smartView.value])

function scrollTop() {
  const column = document.querySelector('.article-scroll') as HTMLElement | null
  if (page.value === 'articles' && column) column.scrollTo({ top: 0, behavior: 'smooth' })
  else window.scrollTo({ top: 0, behavior: 'smooth' })
}
function selectSmartView(view: SmartView) {
  smartView.value = view
  keptInUnread.value = new Set()
  activeTag.value = ''
  page.value = 'articles'
  selectedSource.value = ''
  selectedGroup.value = null
  articlePage.value = 0
  scrollTop()
}
function selectThisGroup(group: Group) {
  smartView.value = 'all'
  keptInUnread.value = new Set()
  selectGroup(group.id)
  scrollTop()
}
function selectThisSource(sourceId: string) {
  smartView.value = 'all'
  keptInUnread.value = new Set()
  selectSourceFromSidebar(sourceId)
  scrollTop()
}
function selectTag(tag: string) {
  activeTag.value = activeTag.value === tag ? '' : tag
  smartView.value = 'all'
  keptInUnread.value = new Set()
  page.value = 'articles'
  articlePage.value = 0
  scrollTop()
}
async function onArticleClick(item: Article, auto = false) {
  const requestId = ++contentRequestId
  readerOpened.value = true
  selectedArticleId.value = item.id
  if (smartView.value === 'unread') {
    keptInUnread.value = new Set([...keptInUnread.value, item.id])
  }
  articleLoading.value = true
  articleHtml.value = ''
  articleTitle.value = ''
  articleError.value = ''
  if (slowContentTimer) window.clearTimeout(slowContentTimer)
  // A slow WeChat response must NOT throw the body away. The old Promise.race
  // ended the click after 20s and ignored a successful reply arriving later,
  // which left the reader stuck on the empty state. Here the timer only shows
  // a hint; the result still renders whenever it arrives.
  slowContentTimer = window.setTimeout(() => {
    if (requestId === contentRequestId && articleLoading.value) {
      message.value = '正文仍在加载，可先在浏览器中打开阅读'
    }
  }, 45000)
  try {
    const result = await readContent(item, !auto)
    if (requestId !== contentRequestId) return
    if (result && result.html) {
      articleHtml.value = result.html
      articleTitle.value = result.title || item.title
    } else {
      articleError.value = result?.reason || '微信暂时没有返回这篇文章的正文'
    }
  } catch (exc: any) {
    if (requestId !== contentRequestId) return
    articleError.value = exc?.message || '正文加载失败'
  } finally {
    if (requestId === contentRequestId) {
      articleLoading.value = false
      if (slowContentTimer) window.clearTimeout(slowContentTimer)
    }
  }
}

const newGroupName = ref('')
const editingGroupId = ref<number | null>(null)
const editingGroupName = ref('')
function startRename(group: Group) { editingGroupId.value = group.id; editingGroupName.value = group.name }
function saveRename(groupId: number) {
  const name = editingGroupName.value.trim()
  if (name) renameGroup(groupId, name)
  editingGroupId.value = null
}
function submitNewGroup() {
  const name = newGroupName.value.trim()
  if (!name) return
  createGroup(name)
  newGroupName.value = ''
}

const searchOpen = ref(false)
const searchInputEl = ref<HTMLInputElement | null>(null)
function openSearch() {
  searchOpen.value = true
  void nextTick(() => searchInputEl.value?.focus())
}
function onSearchClick() {
  if (!searchOpen.value && !query.value) openSearch()
  else if (!query.value) searchOpen.value = false
  else searchInputEl.value?.focus()
}
function onSearchFocusout() {
  if (!query.value) searchOpen.value = false
}
function onGlobalPointerDown(event: MouseEvent) {
  if (!searchOpen.value || query.value) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.search-box')) return
  searchOpen.value = false
}

const showBackTop = ref(false)
function onWindowScroll() { showBackTop.value = window.scrollY > 400 }
function onArticleScroll(event: Event) {
  const target = event.target as HTMLElement | null
  showBackTop.value = (target?.scrollTop || 0) > 400
}
onMounted(() => {
  window.addEventListener('scroll', onWindowScroll, { passive: true })
  window.addEventListener('pointerdown', onGlobalPointerDown, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onWindowScroll)
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
})
</script>

<template>
  <div class="app-shell" :class="{ loading }">
    <aside class="sidebar">
      <div class="sidebar-scroll">
        <div class="smart-section">
          <button :class="['smart-item', { active: smartView === 'all' && !selectedSource && selectedGroup === null }]" @click="selectSmartView('all')">
            <Files :size="16" :stroke-width="1.8" /><span>全部文章</span><i>{{ knownArticles.length }}</i>
          </button>
          <button :class="['smart-item', { active: smartView === 'unread' }]" @click="selectSmartView('unread')">
            <Inbox :size="16" :stroke-width="1.8" /><span>未读</span><i>{{ bootstrap.dashboard.unread_count }}</i>
          </button>
          <button :class="['smart-item', { active: smartView === 'starred' }]" @click="selectSmartView('starred')">
            <Star :size="16" :stroke-width="1.8" /><span>星标</span><i v-if="starredCount">{{ starredCount }}</i>
          </button>
        </div>

        <div v-if="sources.length" class="tree" aria-label="公众号分组">
          <div v-for="group in groups" :key="group.id" class="tree-group">
            <div :class="['tree-row', 'group-row', { active: page === 'articles' && selectedGroup === group.id && !selectedSource }]">
              <button class="tree-chevron" type="button" :aria-label="isExpanded(group) ? '收起分组' : '展开分组'" @click.stop="toggleGroupExpand(group.id)">
                <ChevronDown v-if="isExpanded(group)" :size="14" :stroke-width="2" />
                <ChevronRight v-else :size="14" :stroke-width="2" />
              </button>
              <button class="tree-label" type="button" @click="selectThisGroup(group)">{{ group.name }}</button>
              <span v-if="groupUnread(group)" class="tree-count">{{ groupUnread(group) }}</span>
            </div>
            <div v-if="isExpanded(group)" class="tree-children">
              <button v-for="source in sourcesOf(group)" :key="source.id" :class="['tree-row', 'child', { active: page === 'articles' && selectedSource === source.id && selectedGroup === null }]" @click="selectThisSource(source.id)">
                <span class="tree-avatar"><img v-if="avatarOk(source.avatar)" :src="httpsAvatar(source.avatar)" alt="" @error="avatarFail(source.avatar)"/><template v-else>{{ sourceInitial(source.name) }}</template></span>
                <span class="tree-label">{{ source.name }}</span>
                <span v-if="unreadOf(source.id)" class="tree-count">{{ unreadOf(source.id) }}</span>
              </button>
            </div>
          </div>
          <div v-if="ungroupedSources.length" class="tree-group">
            <div class="tree-row group-row static">
              <button class="tree-chevron" type="button" :aria-label="ungroupedCollapsed ? '展开未分组' : '收起未分组'" @click="ungroupedCollapsed = !ungroupedCollapsed">
                <ChevronRight v-if="ungroupedCollapsed" :size="14" :stroke-width="2" />
                <ChevronDown v-else :size="14" :stroke-width="2" />
              </button>
              <span class="tree-label muted">未分组</span>
              <span v-if="ungroupedUnread" class="tree-count">{{ ungroupedUnread }}</span>
            </div>
            <div v-if="!ungroupedCollapsed" class="tree-children">
              <button v-for="source in ungroupedSources" :key="source.id" :class="['tree-row', 'child', { active: page === 'articles' && selectedSource === source.id && selectedGroup === null }]" @click="selectThisSource(source.id)">
                <span class="tree-avatar"><img v-if="avatarOk(source.avatar)" :src="httpsAvatar(source.avatar)" alt="" @error="avatarFail(source.avatar)"/><template v-else>{{ sourceInitial(source.name) }}</template></span>
                <span class="tree-label">{{ source.name }}</span>
                <span v-if="unreadOf(source.id)" class="tree-count">{{ unreadOf(source.id) }}</span>
              </button>
            </div>
          </div>
        </div>

        <div v-if="allTags.length && page === 'articles'" class="tag-section">
          <div class="section-label">标签</div>
          <button v-for="tag in allTags" :key="tag.name" :class="['tag-item', { active: activeTag === tag.name }]" @click="selectTag(tag.name)">
            <span class="tag-dot"></span><span>{{ tag.name }}</span><i>{{ tag.count }}</i>
          </button>
          <button v-if="activeTag" class="tag-clear" @click="activeTag = ''">清除标签筛选</button>
        </div>
      </div>

      <div class="sidebar-bottom">
        <button :class="['nav-item', { active: page === 'sources' }]" aria-label="添加关注" title="添加关注" @click="page = 'sources'">
          <Plus :size="17" :stroke-width="1.8" /><span class="nav-label">添加关注</span>
        </button>
        <button :class="['nav-item', { active: page === 'settings' }]" aria-label="设置" title="设置" @click="page = 'settings'">
          <Settings :size="17" :stroke-width="1.8" /><span class="nav-label">设置</span>
        </button>
        <button v-if="!connectionReady && sources.length" class="connection connection-action warn" type="button" :disabled="busy || connectionCoolingDown" :title="connectionCoolingDown ? '正在冷却，请稍后再试' : '点击在浏览器中验证'" @click="reconnect()">
          <span class="status-dot"></span>
          <span class="connection-copy"><strong>{{ connectionTitle }}</strong><small>{{ bootstrap.connection.message || '点击在浏览器中重新验证' }}</small></span>
          <ArrowUpRight :size="14" :stroke-width="1.9" />
        </button>
        <div v-else class="connection" :class="connectionReady ? 'ok' : 'warn'">
          <span class="status-dot"></span>
          <span class="connection-copy"><small>{{ bootstrap.connection.message || '正在检查连接' }}</small></span>
        </div>
      </div>
    </aside>

    <main class="workspace">
      <div v-if="message" class="toast" role="status" aria-live="polite"><span>{{ message }}</span><button aria-label="关闭提示" @click="message = ''"><X :size="14" /></button></div>
      <div v-if="loadFailed" class="load-status" role="alert">工作台暂时无法加载。<button class="text-button" @click="reload">重新加载</button></div>
      <div v-else-if="loading" class="load-status" role="status">正在更新工作台…</div>

      <section v-if="page === 'articles'" class="page articles-page">
        <div class="articles-columns">
          <div class="article-column">
            <div class="list-header">
              <h1>{{ activeTag ? '#' + activeTag : viewTitle }}</h1>
              <div class="header-actions">
                <button class="header-action mark-all" :disabled="busy || !bootstrap.dashboard.unread_count" title="把当前范围的文章全部标为已读" @click="markAllRead()"><Check :size="14" :stroke-width="2" />全部已读</button>
                <div class="search-box" :class="{ open: searchOpen || !!query }">
                  <input ref="searchInputEl" v-model="query" aria-label="搜索文章" placeholder="搜索文章" @keydown.esc="searchOpen = false" @focusout="onSearchFocusout"/>
                  <button class="header-action" :class="{ active: !!query }" aria-label="搜索" title="搜索" @click="onSearchClick"><Search :size="16" :stroke-width="1.9" /></button>
                </div>
                <button class="header-action" :class="{ spinning: syncing }" aria-label="刷新并验证" title="刷新并验证微信读书连接" @click="refresh()"><RefreshCw :size="16" :stroke-width="1.9" /></button>
              </div>
            </div>
            <div class="article-scroll" @scroll="onArticleScroll">
              <p v-if="articlesLoading" class="list-status" role="status">正在搜索文章…</p>
              <p v-if="articlesFailed" class="list-status" role="alert">文章加载失败。<button class="text-button" @click="loadArticles">重试</button></p>
              <div v-if="visibleArticles.length && !articlesFailed" class="article-list" :aria-busy="articlesLoading">
                <div
                  v-for="item in visibleArticles"
                  :key="item.id"
                  role="button"
                  tabindex="0"
                  :class="['article-row', { opening: openingId === item.id, selected: selectedArticleId === item.id }]"
                  @click="onArticleClick(item)"
                  @keydown.enter="onArticleClick(item)"
                >
                  <span class="source-avatar"><img v-if="avatarOk(item.source_avatar)" :src="httpsAvatar(item.source_avatar)" alt="" @error="avatarFail(item.source_avatar)"/><template v-else>{{ sourceInitial(item.source_name) }}</template></span>
                  <span class="article-main">
                    <span class="article-meta">{{ item.source_name }} · {{ formatTime(item.published_at) }}</span>
                    <strong>{{ item.title }}</strong>
                    <span>{{ item.takeaway || item.summary || '点击打开微信原文' }}</span>
                    <span v-if="openingId === item.id" class="opening-tip">正在打开原文…</span>
                  </span>
                  <span class="row-tools" @click.stop>
                    <span v-if="!item.is_read" class="unread-dot"></span>
                  </span>
                </div>
              </div>
              <div v-else-if="!articlesLoading && !articlesFailed" class="empty-state"><h3>这里暂时没有文章</h3><p>换个视图，或者点右上角「立即刷新」。</p></div>
              <nav v-if="articleItems.length || articlePage" class="pagination" aria-label="文章分页"><button class="secondary-button small" :disabled="articlesLoading || articlePage === 0" @click="articlePage--">上一页</button><span>第 {{ articlePage + 1 }} 页</span><button class="secondary-button small" :disabled="articlesLoading || !hasMore" @click="articlePage++">下一页</button></nav>
            </div>
          </div>

          <aside class="reader-pane" aria-label="文章阅读">
            <div class="browser-bar">
              <button class="header-action" :class="{ active: !!selectedArticle && isStarred(selectedArticle) }" :disabled="!selectedArticle" :aria-label="selectedArticle && isStarred(selectedArticle) ? '取消收藏' : '收藏'" :title="selectedArticle && isStarred(selectedArticle) ? '取消收藏' : '收藏'" @click="selectedArticle && toggleStar(selectedArticle)"><Star :size="16" :stroke-width="1.9" :fill="selectedArticle && isStarred(selectedArticle) ? 'currentColor' : 'none'" /></button>
              <button class="header-action" :disabled="!selectedArticle || busy" aria-label="系统浏览器打开" title="系统浏览器打开" @click="openOriginal(selectedArticle)"><ArrowUpRight :size="16" :stroke-width="1.9" /></button>
            </div>
            <div class="article-reader" @scroll="onArticleScroll">
              <div v-if="articleLoading" class="reader-empty">
                <BookOpen :size="28" :stroke-width="1.5" />
                <p class="reader-article-title">{{ selectedArticle?.title }}</p>
                <p>{{ selectedArticle?.source_name }}</p>
                <p class="reader-loading">正在加载正文…</p>
              </div>
              <div v-else-if="articleHtml" class="article-content">
                <header class="article-heading">
                  <h2>{{ articleTitle || selectedArticle?.title }}</h2>
                  <p>{{ selectedArticle?.source_name }} · {{ formatTime(selectedArticle?.published_at) }}</p>
                </header>
                <div class="article-html" v-html="articleHtml"></div>
              </div>
              <div v-else-if="selectedArticle && readerOpened" class="reader-empty">
                <BookOpen :size="28" :stroke-width="1.5" />
                <h3>无法在应用内显示正文</h3>
                <p class="reader-reason">{{ articleError || '微信暂时没有返回这篇文章的正文' }}</p>
                <button class="reader-open-button" :disabled="busy" @click="openOriginal(selectedArticle)">
                  <ArrowUpRight :size="15" :stroke-width="2" />在浏览器中打开
                </button>
              </div>
              <div v-else-if="selectedArticle" class="reader-empty">
                <BookOpen :size="28" :stroke-width="1.5" />
                <h3 class="reader-article-title">{{ selectedArticle.title }}</h3>
                <p class="reader-hint">{{ selectedArticle.source_name }} · {{ formatTime(selectedArticle.published_at) }}</p>
              </div>
              <div v-else class="reader-empty">
                <BookOpen :size="28" :stroke-width="1.5" />
                <h3>选择一篇文章</h3>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <section v-else-if="page === 'sources'" class="page">
        <header class="page-header"><div><h1>添加关注</h1></div></header>
        <div class="add-source-panel">
          <label for="article-url">公众号文章链接</label>
          <div class="input-action"><input id="article-url" v-model="addUrl" placeholder="https://mp.weixin.qq.com/s/..." @keyup.enter="resolveLink"/><button class="primary-button" :disabled="busy || loading || !addUrl.trim()" @click="resolveLink">识别公众号</button></div>
          <div v-if="resolvedSource" class="source-confirm">
            <span class="source-avatar large"><img v-if="avatarOk(resolvedSource.avatar)" :src="httpsAvatar(resolvedSource.avatar)" alt="" @error="avatarFail(resolvedSource.avatar)"/><template v-else>{{ sourceInitial(resolvedSource.name) }}</template></span>
            <div><strong>{{ resolvedSource.name }}</strong><p>{{ resolvedSource.intro || '已识别公众号信息' }}</p></div><button class="primary-button" :disabled="busy" @click="followSource">开始关注</button>
          </div>
        </div>
        <div class="section-heading"><div><h2>分组管理</h2></div></div>
        <div class="group-manager">
          <div class="input-action"><input v-model="newGroupName" placeholder="新分组名称，例如：科技 / 设计" @keyup.enter="submitNewGroup"/><button class="secondary-button" :disabled="busy || !newGroupName.trim()" @click="submitNewGroup">创建分组</button></div>
          <div v-if="groups.length" class="group-list">
            <div v-for="group in groups" :key="group.id" class="group-manage-row">
              <template v-if="editingGroupId === group.id">
                <input v-model="editingGroupName" class="group-rename-input" aria-label="分组名称" @keyup.enter="saveRename(group.id)"/>
                <div class="row-actions"><button class="text-button" :disabled="busy" @click="saveRename(group.id)">保存</button><button class="text-button" @click="editingGroupId = null">取消</button></div>
              </template>
              <template v-else>
                <strong>{{ group.name }}</strong><span class="group-meta">{{ sourcesOf(group).length }} 个公众号</span>
                <div class="row-actions"><button :disabled="busy" @click="startRename(group)">重命名</button><button class="danger-text" :disabled="busy" @click="deleteGroup(group.id)">删除</button></div>
              </template>
            </div>
          </div>
          <p v-else class="help-text">还没有分组，创建后可以把下面的公众号移进去。</p>
        </div>
        <div class="section-heading"><div><h2>已关注 <span class="heading-count">{{ sources.length }}</span></h2></div></div>
        <div v-if="sources.length" class="source-list">
          <div v-for="source in sources" :key="source.id" class="source-row">
            <span class="source-avatar large"><img v-if="avatarOk(source.avatar)" :src="httpsAvatar(source.avatar)" alt="" @error="avatarFail(source.avatar)"/><template v-else>{{ sourceInitial(source.name) }}</template></span>
            <div class="source-info"><strong>{{ source.name }}</strong><span>{{ source.intro || '公众号内容' }}</span><small>{{ source.last_success_at ? '上次更新 ' + formatTime(source.last_success_at) : '等待首次更新' }}</small></div>
            <select class="group-select" :value="source.group_id || ''" :disabled="busy" aria-label="所属分组" @change="assignGroup(source.id, Number(($event.target as HTMLSelectElement).value) || null)">
              <option value="">未分组</option><option v-for="group in groups" :key="group.id" :value="group.id">{{ group.name }}</option>
            </select>
            <div class="row-actions">
              <button class="row-icon-button" :disabled="busy" aria-label="刷新该公众号" title="刷新该公众号" @click="sync(source.id)"><RefreshCw :size="15" :stroke-width="1.9" /></button>
              <button class="row-icon-button danger" :disabled="busy" aria-label="取消关注" title="取消关注" @click="removeSource(source)"><Trash2 :size="15" :stroke-width="1.9" /></button>
            </div>
          </div>
        </div>
        <div v-else class="empty-state left"><h3>从一个公众号开始</h3><p>找到你想关注的公众号文章，把链接粘贴到上方。</p></div>
      </section>

      <section v-else class="page settings-page">
        <header class="page-header"><div><h1>设置</h1></div><button class="primary-button" :disabled="busy || loading || loadFailed" @click="saveSettings">保存设置</button></header>
        <div class="settings-section"><div class="settings-title"><h2>自动刷新</h2></div><div class="settings-fields"><label>刷新频率<select v-model.number="settingsDraft.refresh_minutes"><option :value="15">每 15 分钟</option><option :value="30">每 30 分钟</option><option :value="60">每 1 小时</option><option :value="120">每 2 小时</option><option :value="240">每 4 小时</option><option :value="0">仅手动刷新</option></select></label></div></div>
        <div class="settings-section"><div class="settings-title"><h2>应用设置</h2></div><div class="settings-fields"><label class="switch-label"><input v-model="settingsDraft.autostart" type="checkbox"/>登录后自动启动</label><button class="secondary-button small update-button" :disabled="busy" @click="checkForUpdates()">检查更新</button></div></div>
      </section>
    </main>
    <transition name="fade">
      <button v-if="showBackTop" class="back-top" aria-label="返回顶部" title="返回顶部" @click="scrollTop()"><ArrowUp :size="17" :stroke-width="1.9" /></button>
    </transition>
  </div>
</template>
