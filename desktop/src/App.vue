<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useWorkspace } from './composables/useWorkspace'
import { formatTime } from './lib/dates'
import type { Article, Group } from './lib/types'
import {
  Maximize2, Minimize2, Type, BookOpenText, ArrowUp, ArrowUpRight, BookOpen, Check, ChevronDown, ChevronRight,
  FolderCog, Files, Inbox, Plus, RefreshCw, Search, Settings, Star, Trash2, X,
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
function avatarFail(url: string) { failedAvatars.value = new Set([...failedAvatars.value, httpsAvatar(url)]) }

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
const filteredArticles = computed(() => {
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

const searchOpen = ref(false)
const searchInputEl = ref<HTMLInputElement | null>(null)
function openSearch() {
  searchOpen.value = true
  void nextTick(() => searchInputEl.value?.focus())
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
let scrollOwner:HTMLElement|null=null
function backToTop(){
 if(scrollOwner?.isConnected) scrollOwner.scrollTo({top:0,behavior:"smooth"})
 else scrollTop()
}
function onWindowScroll() { showBackTop.value = window.scrollY > 400 }
function onArticleScroll(event: Event) {
  const target = event.target as HTMLElement | null
  scrollOwner=target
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

const focusMode=ref(false), typeOpen=ref(false)
function pref(key:string, fallback:number,min:number,max:number){
 let saved=0; try{saved=Number(localStorage.getItem(key))}catch{}; const val=ref(Math.min(max,Math.max(min,saved||fallback)))
 watch(val,n=>{try{localStorage.setItem(key,String(n))}catch{}})
 return val
}
const scale=pref('reader-size',17,14,24), serif=pref('reader-face',1,1,2)
const navWidth=pref('reader-nav',184,174,272), listWidth=pref('reader-list',356,280,520)
function resizeColumn(e:PointerEvent,nav:boolean){
 const el=e.currentTarget as HTMLElement
 el.setPointerCapture(e.pointerId)
 const col=nav?navWidth:listWidth
 const origin=(el.parentElement!).offsetWidth, start=e.clientX
 el.onpointermove=ev=>{col.value=Math.round(Math.max(nav?174:280,Math.min(nav?272:520,origin+ev.clientX-start)))}
 el.onlostpointercapture=()=>{el.onpointermove=null}
}
function dismiss(e:KeyboardEvent){
 if(e.isComposing||panel.value?.open||menu.value?.matches(':popover-open'))return
 if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();showPanel();return}
 if(e.ctrlKey && e.key.toLowerCase()==='f' && page.value==='articles' && !focusMode.value){
   e.preventDefault();openSearch();searchInputEl.value?.select()
 }
 if(e.key==='Escape'){if(typeOpen.value)typeOpen.value=false;else focusMode.value=false}
}
watch([page,selectedArticleId,focusMode],()=>{showBackTop.value=false})
watch([page,selectedArticleId],()=>{focusMode.value=typeOpen.value=false; showBackTop.value=false})
onMounted(()=>{window.addEventListener('keydown',dismiss);window.addEventListener('add-feed',showPanel)})
onBeforeUnmount(()=>{window.removeEventListener('keydown',dismiss);window.removeEventListener('add-feed',showPanel)})

const feedPictures=computed(()=>new Map(sources.value.map(s=>[s.id,s.avatar])))
function photo(item:Article){
 const current=feedPictures.value.get(item.source_id)
 return avatarOk(current)?current:item.source_avatar||''
}
watch([query,articlePage,selectedGroup,selectedSource,activeTag,smartView],()=>{
 document.querySelector('.article-scroll')?.scrollTo(0,0)
 showBackTop.value=false
},{flush:'post'})
watch(page,()=>{document.querySelector('.workspace')?.scrollTo(0,0)},{flush:'post'})
function excerpt(item:Article){
 return [item.takeaway,item.summary].map(t=>t?.trim()).find(t=>t && t!==item.title.trim() && !/^点击(?:阅读正文|打开微信原文|查看原文|阅读全文)[。…]*$/.test(t)) || ''
}
const compact=pref('weiyue.showCompanions.v2',2,1,2)
const cachedText=(a?:Article)=>a?.content?.trim()||''
const digestText=(a?:Article)=>{
 const text=a?.digest?.trim()
 return text&&text!==a?.title?.trim()&&!/^点击(阅读正文|打开微信原文|查看原文|阅读全文)[。…]*$/.test(text)?text:''
}
const localText=computed(()=>cachedText(selectedArticle.value)||digestText(selectedArticle.value))
const titleKey=(s:string)=>s.normalize('NFKC').replace(/\s/g,'').toLowerCase()
const companions=computed(()=>{
 const pairs=new Map<number,Article>()
 const long=articleItems.value.filter(a=>cachedText(a).length>=500)
 for(const a of articleItems.value){
  if(!a.source_id||cachedText(a)||digestText(a).length<120||!a.published_at)continue
  const key=titleKey(a.title)
  if(key.length<14)continue
  const stamp=Date.parse(a.published_at)
  const matched=long.filter(b=>{
   if(a.source_id!==b.source_id||a.id===b.id)return false
   const earlier=Date.parse(b.published_at)
   if(!(stamp>earlier&&stamp-earlier<=6*3600000)||new Date(stamp).toDateString()!==new Date(earlier).toDateString())return false
   const other=titleKey(b.title)
   return other.length>=key.length+4 && other.startsWith(key)
  })
  if(matched.length===1)pairs.set(a.id,matched[0]!)
 }
 return pairs
})
const related=computed(()=>selectedArticle.value?companions.value.get(selectedArticle.value.id):undefined)
const foldable=computed(()=>smartView.value==='all'&&!query.value.trim()&&!activeTag.value?
 new Set([...companions.value.keys()].filter(id=>!starredIds.value.has(id))):new Set<number>())
const visibleArticles=computed(()=>compact.value===2?filteredArticles.value.filter(a=>!foldable.value.has(a.id)):filteredArticles.value)
function changeShortVisibility(e:Event){
 compact.value=(e.target as HTMLInputElement).checked ? 1 : 2
 if(compact.value===2 && selectedArticle.value && foldable.value.has(selectedArticle.value.id)) clearReader()
}
function markScope(){
 if(compact.value===2 && filteredArticles.value.some(a=>!a.is_read && foldable.value.has(a.id)) &&
    !window.confirm('当前范围内有隐藏的未读文章，是否一并标为已读？'))return
 return markAllRead()
}


function dayLabel(value?:string){
 if(!value)return ''
 const date=new Date(value.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/,'$1T$2Z'))
 if(isNaN(date.getTime()))return ''
 const now=new Date()
 if(date.toDateString()===now.toDateString())return '今天'
 now.setDate(now.getDate()-1)
 if(date.toDateString()===now.toDateString())return '昨天'
 return date.toLocaleDateString('zh-CN',{year:date.getFullYear()===new Date().getFullYear()?undefined:'numeric',month:'long',day:'numeric'})
}
const progress=ref(0)
watch(selectedArticleId,()=>progress.value=0)
function moveRow(e:KeyboardEvent,step:number){
 const rows=Array.from(document.querySelectorAll<HTMLElement>('.article-row'))
 rows[rows.indexOf(e.currentTarget as HTMLElement)+step]?.focus()
}
function readerScroll(e:Event){
 onArticleScroll(e)
 const el=e.target as HTMLElement
 progress.value=Math.min(100,100*el.scrollTop/Math.max(1,el.scrollHeight-el.clientHeight))
}

const panel=ref<HTMLDialogElement>(), menu=ref<HTMLElement>(), linkInput=ref<HTMLInputElement>()
const targetId=ref(''), targetGroup=ref<number|null>(null), draft=ref(''), editing=ref(false)
const contextFeed=computed(()=>sources.value.find(x=>x.id===targetId.value))
const contextGroup=computed(()=>groups.value.find(x=>x.id===targetGroup.value))
const candidates=computed(()=>sources.value.filter(x=>x.name.toLowerCase().includes(addUrl.value.trim().toLowerCase())))
const isLink=computed(()=>/^(https?:|mp\.weixin\.|www\.)/i.test(addUrl.value.trim()))
const followGroup=ref(0),linkProblem=ref(''), readingLink=ref(false), savingFeed=ref(false)
const knownFeed=computed(()=>sources.value.find(x=>x.id===resolvedSource.value?.id))
function showPanel(){
 menu.value?.hidePopover()
 if(!panel.value?.open){
  addUrl.value=''
  linkProblem.value=''
  followGroup.value=0
  panel.value?.showModal()
 }
 linkInput.value?.focus()
}
function openFeed(id:string){panel.value?.close();selectThisSource(id)}
function cancelPanel(){
 if(!savingFeed.value){panel.value?.close();addUrl.value=''}
}
async function showMenu(e:MouseEvent,feed='',group:number|null=null){
 const el=menu.value
 if(!el)return
 targetId.value=feed;targetGroup.value=group;editing.value=false;draft.value=''
 const box=(e.currentTarget as HTMLElement).getBoundingClientRect()
 const x=e.clientX||box.right,y=e.clientY||box.bottom
 await nextTick()
 el.showPopover()
 el.style.left=Math.max(6,Math.min(x,innerWidth-el.offsetWidth-8))+'px'
 el.style.top=Math.max(40,Math.min(y,innerHeight-el.offsetHeight-8))+'px'
 el.scrollTop=0
 el.querySelector('button:enabled')?.focus({preventScroll:true})
}
function menuKey(e:KeyboardEvent){
 if(!['ArrowDown','ArrowUp'].includes(e.key)||editing.value)return
 e.preventDefault()
 const nodes=Array.from(menu.value!.querySelectorAll<HTMLButtonElement>('button:enabled'))
 const at=nodes.indexOf(document.activeElement as HTMLButtonElement)
 nodes[(at+(e.key==='ArrowDown'?1:-1)+nodes.length)%nodes.length]?.focus()
}
async function moveFeed(id:string,groupId:number|null){
 menu.value?.hidePopover()
 await assignGroup(id,groupId)
}
async function editName(rename=false){
 if(!rename)targetGroup.value=null
 draft.value=rename?contextGroup.value?.name||'':''
 editing.value=true
 await nextTick()
 menu.value?.querySelector('input')?.select()
}
async function commitName(){
 const name=draft.value.trim()
 if(!name||busy.value)return
 const group=contextGroup.value,feed=contextFeed.value
 if(groups.value.some(g=>g.name===name&&g.id!==group?.id)){message.value='分组名称已存在';return}
 if(group)await renameGroup(group.id,name)
 else await createGroup(name)
 const updated=groups.value.find(g=>g.name===name)
 if(!updated)return
 menu.value?.hidePopover()
 if(feed&&!group)await assignGroup(feed.id,updated.id)
}
function removeTarget(){
 const feed=contextFeed.value,group=contextGroup.value
 menu.value?.hidePopover()
 if(feed)void removeSource(feed)
 else if(group)askDelete(group)
}
watch(groups,list=>{if(followGroup.value&&!list.some(g=>g.id===followGroup.value))followGroup.value=0})

let inputEpoch=0
watch(addUrl,()=>{inputEpoch++;linkProblem.value='';followGroup.value=0},{flush:'sync'})
async function inspectLink(){
 if(readingLink.value||savingFeed.value||busy.value||loading.value||!addUrl.value.trim())return
 if(resolvedSource.value)return
 let raw=addUrl.value.trim()
 try{
  const url=new URL(raw)
  if(!['https:','http:'].includes(url.protocol)||url.hostname!=='mp.weixin.qq.com'||url.username||url.password||url.port||url.pathname==='/')throw Error()
 }catch{linkProblem.value='请粘贴完整的微信文章链接，例如 https://mp.weixin.qq.com/s/…';return}
 const at=inputEpoch
 readingLink.value=true
 linkProblem.value=''
 try{
  await resolveLink()
  if(at===inputEpoch && !resolvedSource.value){ linkProblem.value=message.value||'未能识别公众号，请检查链接后重试';message.value='' }
 }finally{readingLink.value=false}
}
async function addFeed(){
 if(!resolvedSource.value||knownFeed.value||busy.value||savingFeed.value)return
 const id=resolvedSource.value.id, group=followGroup.value
 savingFeed.value=true
 try{
  await followSource(group)
  if(sources.value.some(x=>x.id===id)){
   panel.value?.close()
   if(group && sources.value.find(x=>x.id===id)?.group_id!==group) message.value='已关注，但分组未保存，请右键公众号重新选择'
  }else{linkProblem.value=message.value||'关注未完成，请重试'}
 }finally{savingFeed.value=false}
}
function askDelete(group:Group){
 if(window.confirm('删除分组「'+group.name+'」？组内公众号会移至未分组，文章会保留。'))deleteGroup(group.id)
}
</script>

<template>
  <header class="window-caption"><BookOpenText :size="17" :stroke-width="1.8"/><span>微阅</span></header>
  <div class="app-shell" :class="{ loading, reading:focusMode, song:serif===2 }" :style="{'--nav':navWidth+'px','--list':listWidth+'px','--text':scale+'px'}">
    <dialog ref="panel" class="follow-dialog" aria-label="添加关注" @cancel.prevent="cancelPanel" @click.self="cancelPanel">
      <div class="command-shell">
        <div class="command-input">
          <Search :size="19"/>
          <input id="article-url" ref="linkInput" v-model="addUrl" aria-label="公众号文章链接或名称" placeholder="粘贴微信文章链接，或搜索已关注的公众号…" :readonly="savingFeed" autofocus @keydown.enter.prevent="!$event.isComposing && (isLink ? inspectLink() : candidates.length && addUrl.trim() && openFeed(candidates[0].id))"/>
          <button aria-label="关闭添加关注" @click="cancelPanel" :disabled="savingFeed"><X :size="17"/></button>
        </div>
        <div class="command-info"><h2>添加关注</h2><span>粘贴任意一篇公众号文章链接</span>
          <button v-if="!resolvedSource" class="primary-button" :disabled="!addUrl.trim() || busy || loading || readingLink || !isLink" @click="inspectLink">{{ readingLink ? '识别中…' : '识别公众号' }}</button>
          <button v-else class="secondary-button" :disabled="savingFeed" @click="addUrl='';linkInput?.focus()">换个链接</button>
        </div>
        <p v-if="linkProblem" class="link-error" role="alert">{{linkProblem}}</p>
        <div v-if="resolvedSource" class="source-confirm">
            <span class="source-avatar large"><img v-if="avatarOk(resolvedSource.avatar)" :src="httpsAvatar(resolvedSource.avatar)" alt="" @error="avatarFail(resolvedSource.avatar)"/><template v-else>{{ sourceInitial(resolvedSource.name) }}</template></span>
            <div aria-live="polite"><strong>{{resolvedSource.name}}</strong><p>{{knownFeed?'已关注此公众号':resolvedSource.intro}}</p></div>
            <button v-if="knownFeed" class="secondary-button" @click="openFeed(knownFeed.id)">查看文章</button>
            <template v-else><select v-if="groups.length" aria-label="关注后加入分组" v-model.number="followGroup" :disabled="savingFeed"><option :value="0">未分组</option><option v-for="g in groups" :key="g.id" :value="g.id">{{g.name}}</option></select>
            <button class="primary-button" :disabled="busy || savingFeed" @click="addFeed">{{savingFeed?'关注中…':'确认关注'}}</button></template>
          </div>
        <div v-if="!isLink && !resolvedSource" class="feed-results">
          <h3>已关注 <span>{{candidates.length}}</span></h3>
          <button v-for="feed in candidates" :key="feed.id" @click="openFeed(feed.id)">
            <span class="tree-avatar"><img v-if="avatarOk(feed.avatar)" :src="httpsAvatar(feed.avatar)" alt="" @error="avatarFail(feed.avatar)"/><template v-else>{{sourceInitial(feed.name)}}</template></span>
            <span>{{feed.name}}</span><small>{{groups.find(g=>g.id===feed.group_id)?.name||'未分组'}}</small>
          </button>
          <p v-if="!candidates.length">{{sources.length?'未找到匹配的订阅，请粘贴文章链接添加。':'还没有关注公众号'}}</p>
        </div>
      </div>
    </dialog>
    <div ref="menu" popover="auto" class="feed-menu" @keydown="menuKey" @contextmenu.prevent>
      <div class="menu-title">{{contextFeed?.name||contextGroup?.name||'我的订阅'}}</div>
      <template v-if="editing">
        <input v-model="draft" placeholder="分组名称" aria-label="分组名称" @keydown.enter.prevent="!$event.isComposing && commitName()"/>
        <button :disabled="busy||!draft.trim()" @click="commitName"><Check/>{{contextGroup?'保存名称':contextFeed?'创建并移入':'创建分组'}}</button>
      </template>
      <template v-else>
        <template v-if="contextFeed">
          <div class="menu-caption">移至分组</div>
          <div class="move-list">
            <button :disabled="busy||!contextFeed.group_id" @click="moveFeed(contextFeed.id,null)">未分组<Check v-if="!contextFeed.group_id"/></button>
            <button v-for="g in groups" :key="g.id" :disabled="busy||contextFeed.group_id===g.id" @click="moveFeed(contextFeed.id,g.id)">{{g.name}}<Check v-if="contextFeed.group_id===g.id"/></button>
          </div>
        </template>
        <button v-if="contextGroup" @click="editName(true)"><FolderCog/>重命名分组</button>
        <button class="new-folder" @click="editName()"><Plus/>{{contextFeed?'新建分组并移入':'新建分组'}}</button>
        <button v-if="contextGroup||contextFeed" class="remove-feed" :disabled="busy" @click="removeTarget"><Trash2/>{{contextFeed?'取消关注':'删除分组'}}</button>
      </template>
    </div>

    <aside class="sidebar">

<div class="split" title="拖动调整侧栏，双击还原" @pointerdown="resizeColumn($event,true)" @dblclick="navWidth=184"></div>

        <nav class="view-list" aria-label="文章视图">
          <button class="view-link" :aria-current="(page === 'articles' && smartView === 'all' && !selectedSource && selectedGroup === null) ? 'page' : undefined" @click="selectSmartView('all')">
            <Files/><span>全部文章</span>
          </button>
          <button class="view-link" :aria-current="(page === 'articles' && smartView === 'unread') ? 'page' : undefined" @click="selectSmartView('unread')">
            <Inbox/><span>未读</span><i v-if="bootstrap.dashboard.unread_count">{{bootstrap.dashboard.unread_count>99?"99+":bootstrap.dashboard.unread_count}}</i>
          </button>
          <button class="view-link" :aria-current="(page === 'articles' && smartView === 'starred') ? 'page' : undefined" @click="selectSmartView('starred')">
            <Star/><span>星标</span>
          </button>
        </nav>

        <div class="sidebar-scroll"><div class="feed-title" @contextmenu.prevent="showMenu($event)">我的订阅 <button title="新建分组" aria-label="新建分组" @click="showMenu($event).then(()=>editName())"><Plus :size="14"/></button></div><div v-if="sources.length||groups.length" class="tree" aria-label="公众号分组">
          <div v-for="group in groups" :key="group.id" class="tree-group">
            <div @contextmenu.prevent.stop="showMenu($event,'',group.id)" :class="['tree-row', 'group-row', { active: page === 'articles' && selectedGroup === group.id && !selectedSource }]">
              <button class="tree-chevron" type="button" :aria-label="isExpanded(group) ? '收起分组' : '展开分组'" @click.stop="toggleGroupExpand(group.id)">
                <ChevronDown v-if="isExpanded(group)" :size="14" :stroke-width="2" />
                <ChevronRight v-else :size="14" :stroke-width="2" />
              </button>
              <button class="tree-label" type="button" @click="selectThisGroup(group)">{{ group.name }}</button>
              <span v-if="groupUnread(group)" class="tree-count">{{ groupUnread(group) }}</span>
            </div>
            <div v-if="isExpanded(group)" class="tree-children">
              <button v-for="source in sourcesOf(group)" :key="source.id" :class="['tree-row', 'child', { active: page === 'articles' && selectedSource === source.id && selectedGroup === null }]" @contextmenu.prevent.stop="showMenu($event,source.id)" @click="selectThisSource(source.id)">
                <span class="tree-avatar" :style="{'--tone':(source.name||'微').charCodeAt(0)*71%360}"><img v-if="avatarOk(source.avatar)" :src="httpsAvatar(source.avatar)" alt="" @error="avatarFail(source.avatar)"/><template v-else>{{ sourceInitial(source.name) }}</template></span>
                <span dir="auto" class="tree-label" :title="source.name">{{ source.name }}</span>
                <span v-if="unreadOf(source.id)" class="tree-count">{{ unreadOf(source.id) }}</span>
              </button>
            </div>
          </div>
          <div v-if="ungroupedSources.length" class="tree-group">
            <div class="tree-row group-row static" @contextmenu.prevent="showMenu($event)">
              <button class="tree-chevron" type="button" :aria-label="ungroupedCollapsed ? '展开未分组' : '收起未分组'" @click="ungroupedCollapsed = !ungroupedCollapsed">
                <ChevronRight v-if="ungroupedCollapsed" :size="14" :stroke-width="2" />
                <ChevronDown v-else :size="14" :stroke-width="2" />
              </button>
              <span class="tree-label muted">未分组</span>
              <span v-if="ungroupedUnread" class="tree-count">{{ ungroupedUnread }}</span>
            </div>
            <div v-if="!ungroupedCollapsed" class="tree-children">
              <button v-for="source in ungroupedSources" :key="source.id" :class="['tree-row', 'child', { active: page === 'articles' && selectedSource === source.id && selectedGroup === null }]" @contextmenu.prevent.stop="showMenu($event,source.id)" @click="selectThisSource(source.id)">
                <span class="tree-avatar" :style="{'--tone':(source.name||'微').charCodeAt(0)*71%360}"><img v-if="avatarOk(source.avatar)" :src="httpsAvatar(source.avatar)" alt="" @error="avatarFail(source.avatar)"/><template v-else>{{ sourceInitial(source.name) }}</template></span>
                <span class="tree-label" :title="source.name">{{ source.name }}</span>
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
        <button class="nav-item" aria-label="添加关注" title="添加关注 (Ctrl+K)" @click="showPanel">
          <Plus :size="17" :stroke-width="1.8" /><span class="nav-label">添加关注</span>
        </button>
        <button :class="['nav-item', { active: page === 'settings' }]" aria-label="设置" title="设置" @click="page = 'settings'">
          <Settings :size="17" :stroke-width="1.8" /><span class="nav-label">设置</span>
        </button>
        <button v-if="!connectionReady && sources.length" class="connection connection-action warn" type="button" :disabled="busy || connectionCoolingDown" :title="connectionCoolingDown ? '正在冷却，请稍后再试' : '连接微信读书'" @click="requestLogin()">
          <span class="status-dot"></span>
          <span class="connection-copy"><strong>{{ connectionTitle }}</strong><small>{{ bootstrap.connection.message || '点击连接' }}</small></span>
          <ArrowUpRight :size="14" :stroke-width="1.9" />
        </button>
        <div v-else class="connection" :class="connectionReady ? 'ok' : 'warn'">
          <span class="status-dot"></span>
          <span class="connection-copy"><small>{{ bootstrap.connection.message || (connectionReady ? '已连接' : '正在检查连接') }}</small></span>
        </div>
      </div>
    </aside>

    <main class="workspace">
      <div v-if="message" class="toast" role="status" aria-live="polite"><span>{{ message }}</span><button aria-label="关闭提示" @click="message = ''"><X :size="14" /></button></div>
      <div v-if="loadFailed" class="load-status" role="alert">工作台暂时无法加载。<button class="text-button" @click="reload">重新加载</button></div>
      <div v-else-if="loading" class="load-status" role="status">正在更新工作台…</div>

      <section v-if="page === 'articles'" class="page articles-page">
        <div class="articles-columns">
          <div class="article-column"><div class="split" title="拖动调整列表，双击还原" @pointerdown="resizeColumn($event,false)" @dblclick="listWidth=356"></div>
            <div class="list-header">
              <h1 :title="activeTag ? activeTag : viewTitle">{{ activeTag ? '#' + activeTag : viewTitle }}</h1>
              <div class="header-actions">
                <button class="header-action mark-all" :disabled="busy || !bootstrap.dashboard.unread_count" title="把当前范围的文章全部标为已读" @click="markScope()"><Check :size="14" :stroke-width="2" />全部已读</button>

                <button class="header-action" :class="{ spinning: syncing }" aria-label="刷新并验证" title="刷新并验证微信读书连接" @click="refresh()"><RefreshCw :size="16" :stroke-width="1.9" /></button>
              </div>
            </div>
            <div class="filter-field" role="search">
                  <input ref="searchInputEl" v-model="query" aria-label="搜索文章" placeholder="搜索文章" title="搜索文章 (Ctrl+F)" @keydown.esc="searchOpen = false" @focusout="onSearchFocusout"/>
                  <button class="header-action" :class="{ active: !!query }" aria-label="搜索" title="搜索" @click="openSearch"><Search :size="16" :stroke-width="1.9" /></button>
                <button v-if="query" aria-label="清空搜索" @click="query='';openSearch()"><X :size="14"/></button></div>
            <div class="article-scroll" @scroll.passive="onArticleScroll">
              <p v-if="articlesLoading" class="list-status" role="status">正在搜索文章…</p>
              <p v-if="articlesFailed" class="list-status" role="alert">文章加载失败。<button class="text-button" @click="loadArticles">重试</button></p>
              <div v-if="visibleArticles.length && !articlesFailed" class="article-list" :aria-busy="articlesLoading">
                <template v-for="(item,idx) in visibleArticles" :key="item.id">
<div class="day" v-if="dayLabel(item.published_at) && (!idx || dayLabel(visibleArticles[idx-1]?.published_at)!==dayLabel(item.published_at))">{{dayLabel(item.published_at)}}</div>
<div
                  role="button"
                  tabindex="0"
                  :class="['article-row', { opening: openingId === item.id, selected: selectedArticleId === item.id }]"
                  @click="onArticleClick(item)"
                  @keydown.enter.prevent="onArticleClick(item)" @keydown.space.prevent="onArticleClick(item)"
                  @keydown.down.prevent="moveRow($event,1)" @keydown.up.prevent="moveRow($event,-1)"
                  :title="item.title" :aria-current="selectedArticleId===item.id?'true':undefined"
                >

                  <span class="article-main">
                    <span class="article-meta"><i class="feed-photo" :style="{'--tone':(item.source_name||'微').charCodeAt(0)*71%360}"><img v-if="avatarOk(photo(item))" :src="httpsAvatar(photo(item))" alt="" loading="lazy" @error="avatarFail(photo(item))"/><template v-else>{{sourceInitial(item.source_name||'微')}}</template></i><span>{{item.source_name}}</span><time v-if="item.published_at">{{formatTime(item.published_at).slice(-5)}}</time></span>
                    <strong>{{ item.title }}</strong>
                    <span v-if="excerpt(item)" class="excerpt">{{ excerpt(item) }}</span>
                    <span v-if="openingId === item.id" class="opening-tip">正在打开原文…</span>
                  </span>
                  <span class="row-tools">
                    <span v-if="!item.is_read" class="unread-dot"></span>
                  </span>
                </div></template>
              </div>
              <div v-else-if="!articlesLoading && !articlesFailed" class="empty-state"><h3>这里暂时没有文章</h3><p>换个视图，或者点右上角「立即刷新」。</p></div>
              <nav v-if="hasMore || articlePage" class="pagination" aria-label="文章分页"><button class="secondary-button small" :disabled="articlesLoading || articlePage === 0" @click="articlePage--">上一页</button><span>第 {{ articlePage + 1 }} 页</span><button class="secondary-button small" :disabled="articlesLoading || !hasMore" @click="articlePage++">下一页</button></nav>
            </div>
          </div>

          <aside class="reader-pane" aria-label="文章阅读">
            <div class="browser-bar">
<div class="read-label" v-if="selectedArticle"><span class="by-avatar"><img v-if="avatarOk(photo(selectedArticle))" :src="httpsAvatar(photo(selectedArticle))" alt="" @error="avatarFail(photo(selectedArticle))"/><template v-else>{{sourceInitial(selectedArticle.source_name)}}</template></span><b>{{selectedArticle.source_name}}</b></div><span class="read-label" v-else></span>
<div class="meter" :style="{width:progress+'%'}"></div>
<div class="typography" @focusout="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node | null) && (typeOpen=false)">
<button class="header-action" aria-label="阅读排版" title="阅读排版" :aria-expanded="typeOpen" @click="typeOpen=!typeOpen"><Type :size="17"/></button>
<div v-if="typeOpen" class="choices">
<button :class="{chosen:serif===1}" @click="serif=1">黑体</button><button :class="{chosen:serif===2}" @click="serif=2">宋体</button>
<div><button :disabled="scale<=14" @click="scale--">A−</button>{{scale}}<button :disabled="scale>=24" @click="scale++">A+</button></div></div></div>
<button class="header-action" :disabled="!selectedArticle" :title="focusMode?'退出专注阅读 (Esc)':'专注阅读'" @click="focusMode=!focusMode"><Minimize2 v-if="focusMode" :size="16"/><Maximize2 v-else :size="16"/></button>
<span class="divider" data-slot="separator" role="separator" aria-orientation="vertical"></span>
              <button class="header-action" :class="{ active: !!selectedArticle && isStarred(selectedArticle) }" :disabled="!selectedArticle" :aria-label="selectedArticle && isStarred(selectedArticle) ? '取消收藏' : '收藏'" :title="selectedArticle && isStarred(selectedArticle) ? '取消收藏' : '收藏'" @click="selectedArticle && toggleStar(selectedArticle)"><Star :size="16" :stroke-width="1.9" :fill="selectedArticle && isStarred(selectedArticle) ? 'currentColor' : 'none'" /></button>
              <button class="header-action" :disabled="!selectedArticle || busy" aria-label="系统浏览器打开" title="系统浏览器打开" @click="openOriginal(selectedArticle)"><ArrowUpRight :size="16" :stroke-width="1.9" /></button>
            </div>
            <div class="article-reader" tabindex="0" aria-label="文章正文" @scroll="readerScroll">
              <div v-if="selectedArticle && readerOpened && !articleHtml && localText" class="article-content local-copy">
                <header class="article-heading">
                  <h2>{{selectedArticle.title}}</h2>
                  <p>{{formatTime(selectedArticle.published_at)}}</p>
                </header>
                <div class="local-info" role="status"><b>{{cachedText(selectedArticle)?'本地正文 · 纯文本':'来源摘要 · 可能不完整'}}</b>
                  <span>{{articleLoading?'正在加载原文…':(articleError || '暂时无法加载原文')}}</span>
                </div>
                <button v-if="related" class="companion" :disabled="articlesLoading" @click="onArticleClick(related)"><span>查看同日长文</span>{{related.title}}<ChevronRight :size="16"/></button>
                <div class="article-html local-text" dir="auto">{{localText}}</div>
                <div class="local-actions">
                  <button v-if="!articleLoading" class="secondary-button" :disabled="articlesLoading" @click="onArticleClick(selectedArticle)">重试加载原文</button>
                  <button class="secondary-button" :disabled="openingId===selectedArticle.id" @click="openOriginal(selectedArticle)">在浏览器中打开</button>
                </div>
              </div>
              <div v-else-if="articleLoading" class="reader-empty" role="status">
                <BookOpen :size="28" :stroke-width="1.5" />
                <p class="reader-article-title">{{ selectedArticle?.title }}</p>
                <p>{{ selectedArticle?.source_name }}</p>
                <div class="bones" aria-hidden="true"><div v-for="i in 4" :key="i" data-slot="skeleton"></div></div><p class="reader-loading">正在加载正文…</p>
              </div>
              <div v-else-if="articleHtml" class="article-content">
                <header class="article-heading">
                  <h2>{{ articleTitle || selectedArticle?.title }}</h2>
                  <p v-if="selectedArticle?.published_at">{{formatTime(selectedArticle.published_at)}}</p>
                </header>
                <div dir="auto" class="article-html" v-html="articleHtml"></div>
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
                <h3>{{sources.length?'选择一篇文章':'欢迎使用微阅'}}</h3>
<p>{{sources.length?'在列表中用 ↑ ↓ 选择，按 Enter 打开':'粘贴一篇公众号文章链接，开始订阅'}}</p>
<button v-if="!sources.length" class="primary-button" @click="showPanel">添加关注</button>
              </div>
            </div>
          </aside>
        </div>
      </section>

      <section v-else class="page settings-page">
        <header class="page-header"><div><h1>设置</h1></div><button class="primary-button" :disabled="busy || loading || loadFailed" @click="saveSettings">保存设置</button></header>
        <div class="settings-section"><div class="settings-title"><h2>自动刷新</h2></div><div class="settings-fields"><label>刷新频率<select v-model.number="settingsDraft.refresh_minutes"><option :value="15">每 15 分钟</option><option :value="30">每 30 分钟</option><option :value="60">每 1 小时</option><option :value="120">每 2 小时</option><option :value="240">每 4 小时</option><option :value="0">仅手动刷新</option></select></label></div></div>
        <div class="settings-section"><div class="settings-title"><h2>文章列表</h2></div>
          <div class="settings-fields"><label class="switch-label"><input id="show-short" type="checkbox" :checked="compact===1" @change="changeShortVisibility"/>显示疑似短版</label>
          <p class="short-help">默认隐藏同页已有对应长文的短版。未读、星标和搜索结果仍会保留。此项即时生效。</p></div></div>
        <div class="settings-section"><div class="settings-title"><h2>应用设置</h2></div><div class="settings-fields"><label class="switch-label"><input v-model="settingsDraft.autostart" type="checkbox"/>登录后自动启动</label><button class="secondary-button small update-button" :disabled="busy" @click="checkForUpdates()">检查更新</button></div></div>
      </section>
    </main>
    <transition name="fade">
      <button v-if="showBackTop" class="back-top" aria-label="返回顶部" title="返回顶部" @click="backToTop()"><ArrowUp :size="17" :stroke-width="1.9" /></button>
    </transition>
  </div>
</template>
