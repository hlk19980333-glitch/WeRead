// Windows-only source patches. Anchors are checked by progress.cjs before Vite compiles Vue.
module.exports = function renderer(change, app) {
  if (app) return patchApp(change)
  patchList(change)
  patchForms(change)
}

function patchApp(change) {
  change('<p class="reader-reason">', `<button class="reader-open-button" :disabled="articlesLoading" @click="onArticleClick(selectedArticle)">重新加载正文</button>
                <p class="reader-reason" role="alert">`)
  change('connectionReady, connectionCoolingDown, connectionTitle,',
    'connectionReady, connectionCoolingDown, connectionTitle, syncLabel, slowSync, verifying, emptyGroup, authStatus, stopping, requestLogin, cancelLogin,')
  change('v-if="!connectionReady && sources.length"', `v-if="verifying" type="button" class="connect-status" :disabled="stopping" @click="cancelLogin"><span role="status">{{stopping?'正在取消…':authStatus}}</span><b v-if="!stopping">取消</b></button>
        <div v-else-if="syncing" class="sync-status" role="status"><span>{{syncLabel}}</span><progress/></div>
        <button v-else-if="!connectionReady && sources.length"`)
  change('spinning: syncing', 'spinning: syncing && !slowSync')
  change('aria-label="刷新并验证" title="刷新并验证微信读书连接"',
    `aria-label="刷新文章列表" :disabled="syncing || verifying || loading" :title="syncing ? syncLabel : verifying ? '等待验证' : connectionCoolingDown ? '检查冷却状态' : connectionReady ? '刷新全部公众号' : '连接并更新全部公众号'"`)

  change('<button class="secondary-button small update-button"',
    `<button class="secondary-button small" :disabled="busy || loading || !sources.length" @click="requestLogin()">{{ connectionCoolingDown ? '检查冷却状态' : '重新验证微信读书' }}</button><button class="secondary-button small update-button"`)
  change('busy || !bootstrap.dashboard.unread_count',
    `busy || emptyGroup || articlesLoading || articlesFailed || !!query.trim() || !!activeTag || smartView === 'starred' || !bootstrap.dashboard.unread_count`)
  change('title="把当前范围的文章全部标为已读"', `:title="emptyGroup ? '该分组暂无公众号' : query.trim() || activeTag || smartView === 'starred' ? '请先退出筛选' : '把当前范围的文章全部标为已读'"`)
  change('@keydown.esc="searchOpen = false"', '@keydown.esc="if (!$event.isComposing) { query = \'\'; searchOpen = false }"')
  change('正在搜索文章…', `{{ query.trim() ? '正在搜索文章…' : '正在加载列表…' }}`)
  change('@click="loadArticles"', '@click="loadArticles()"')

  change('换个视图，或者点右上角「立即刷新」。', `{{ query.trim() ? '请更换关键词或按 Esc 清空搜索。' : emptyGroup ? '可在添加关注页将公众号移入此组。' : '换个视图，或者点右上角刷新。' }}`)
  change('const selectedArticle = computed(', `// A progress refresh can move an open article off the current page.
const selectedArticle = ref<Article>()
`, 'const readerOpened =')
  change('function ensureSelection()', `function clearReader() {
  ++contentRequestId
  if (slowContentTimer) window.clearTimeout(slowContentTimer)
  selectedArticleId.value = null
  selectedArticle.value = undefined
  readerOpened.value = articleLoading.value = false
  articleHtml.value = articleTitle.value = articleError.value = ''
}
watch([smartView, activeTag, query, selectedGroup, selectedSource, articlePage], clearReader)
watch(() => bootstrap.value.sources, sources => {
  if (selectedArticle.value && !sources.some(source => source.id === selectedArticle.value?.source_id)) clearReader()
})
onBeforeUnmount(clearReader)

`, 'const smartLabels:')
  change('async function onArticleClick(item: Article, auto = false) {', `async function onArticleClick(item: Article) {
  if (articlesLoading.value || (articleLoading.value && selectedArticleId.value === item.id)) return
  selectedArticle.value = item`)
  change('await readContent(item, !auto)', 'await readContent(item)')
  change('}, 45000)', '}, 8000)')
  change('<div class="article-reader"', '<div class="article-reader" :key="selectedArticleId ?? 0"')
  change('!selectedArticle || busy', '!selectedArticle || openingId === selectedArticle.id')
  change(':disabled="busy" @click="openOriginal(selectedArticle)"', ':disabled="openingId === selectedArticle.id" @click="openOriginal(selectedArticle)"')
}

function patchList(change) {
  change('const busy = computed(() => syncing.value || actions.value.size > 0)',
    'const busy = computed(() => syncing.value || verifying.value || actions.value.size > 0)')
  change('const articleItems = ref<Article[]>([])', `const emptyGroup = computed(() => selectedGroup.value !== null && !selectedSource.value &&
    !bootstrap.value.sources.some(source => source.group_id === selectedGroup.value))
  const articleItems = ref<Article[]>([])`)
  change('async function loadArticles() {', 'async function loadArticles(quiet = false) {')
  change('    articlesLoading.value = true\n    articlesFailed.value = false', `    if (!quiet) articlesLoading.value = true
    if (emptyGroup.value) {
      articleItems.value = []
      hasMore.value = articlesFailed.value = articlesLoading.value = false
      return
    }`)
  change('articleItems.value = items.slice(0, 50)', 'articlesFailed.value = false\n      articleItems.value = items.slice(0, 50)')
  change('if (request === listRequest) { articlesFailed.value = true;', 'if (!quiet && request === listRequest) { articlesFailed.value = true;')
  change('if (syncing.value) return\n    syncing.value = true', 'if (syncing.value || verifying.value || connectionCoolingDown.value || disposed) return\n    syncing.value = true')
  change('      message.value = exc?.message || \'正文获取失败\'\n      if (markRead) void refreshCounts()\n      return null',
    '      if (markRead) void refreshCounts()\n      throw exc')
  change('async function markAllRead() {', `async function markAllRead() {
    if (busy.value || emptyGroup.value || query.value.trim() || articlesLoading.value || articlesFailed.value) return
    actions.value.add('mark-all')`)
  change('      await reload()\n      if (page.value === \'articles\') await loadArticles()\n    } catch (error) { message.value = errorMessage(error) }',
    `      await reload()
    } catch (error) { message.value = errorMessage(error) }
    finally { actions.value.delete('mark-all') }`)
  change('    disposed = true', '    disposed = true\n    if (messageTimer) clearTimeout(messageTimer)')
}

function patchForms(change) {
  change('  const resolveLink =', `  let linkVersion = 0
  watch(addUrl, () => { ++linkVersion; resolvedSource.value = null }, { flush:'sync' })
  const resolveLink =`)
  change("resolvedSource.value = await core.call<Source>('subscriptions.resolve_link', { url: addUrl.value.trim() })", `const version = linkVersion
    try {
      const source = await core.call<Source>('subscriptions.resolve_link', { url: addUrl.value.trim() })
      if (!disposed && linkVersion === version) resolvedSource.value = source
    } catch (error) {
      if (!disposed && linkVersion === version) throw error
    }`)
  change('    const source = resolvedSource.value', '    const version = linkVersion\n    const source = resolvedSource.value')
  change(`    resolvedSource.value = null
    addUrl.value = ''
    await reload()
    if (!connectionReady.value) await core.call('auth.start', { source_id: source.id })
    else await sync(source.id)`, `    if (version === linkVersion) {
      resolvedSource.value = null
      addUrl.value = ''
    }
    await reload()
    if (disposed || loadFailed.value) return
    if (syncing.value) { pendingSource = source.id; return }
    if (connectionCoolingDown.value || verifying.value) return
    if (!connectionReady.value) message.value='已关注，连接微信读书后可同步文章'
    else await sync(source.id)`)
  change('    // 设置页只保留刷新频率', `    const settings: Partial<Settings> = {}
    const baseline: Settings = JSON.parse(settingsBaseline)
    if (draft.refresh_minutes !== baseline.refresh_minutes) settings.refresh_minutes = draft.refresh_minutes
    if (draft.autostart !== baseline.autostart) settings.autostart = draft.autostart
    if (!Object.keys(settings).length) { message.value = '设置没有变化'; return }
`, '    let result = await core.call<Settings &')
  change('isDesktop && draft.autostart !== bootstrap.value.settings.autostart', 'isDesktop && settings.autostart !== undefined')
  change('    settingsDraft.value = clone(result)\n    settingsBaseline = JSON.stringify(settingsDraft.value)', `    settingsBaseline = JSON.stringify(result)
    if (JSON.stringify(settingsDraft.value) === JSON.stringify(draft)) settingsDraft.value = clone(result)`)
  change("    if (result.briefing_due_now && confirm('今天的简报时间已经过去，是否现在生成？')) await generateBriefing()\n", '')
  change("      core.on('briefing.ready', async () => { await reload(); await notify('每日简报', '简报已经准备好') }),\n", '')
}

