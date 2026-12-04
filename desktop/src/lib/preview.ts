import { dayKey } from './dates'
import { defaultSettings, type Article, type Bootstrap, type Briefing, type Group, type Source } from './types'

/** Browser-only demo data, isolated from the desktop transport and persisted workspace. */
export function createPreviewClient() {
  const listeners = new Map<string, Set<(payload: unknown) => void | Promise<void>>>()
  let nextGroupId = 2
  const emit = (event: string, payload: unknown) => {
    for (const listener of listeners.get(event) ?? []) void Promise.resolve(listener(payload)).catch(console.warn)
  }
  const articles: Article[] = [
    { id: 1, source_id: 'demo-1', source_avatar: '',
          source_name: '少数派', title: '把信息整理成真正能回看的知识', published_at: new Date().toISOString(), summary: '文章讨论了信息收集与知识整理的差别。与其不断增加订阅，不如建立稳定的筛选、摘要和回顾节奏。', takeaway: '好的阅读系统不是收集更多，而是留下真正重要的内容。', key_points: ['先筛选，再阅读', '摘要服务于回顾', '定期清理低价值来源'], tags: ['阅读', '知识管理'], content: '这是一篇用于桌面界面预览的示例文章。整理个人资料库时，可以按主题归档并定期回顾。', url: 'https://mp.weixin.qq.com/', is_read: 0, summary_status: 'done' },
    { id: 2, source_id: 'demo-2', source_avatar: '',
          source_name: '产品沉思录', title: '如何保持长期而稳定的输入', published_at: new Date(Date.now() - 3600000).toISOString(), summary: '稳定的内容输入依赖清楚的关注范围和低摩擦的回顾工具，而不是依赖意志力。', takeaway: '让系统承担重复工作，把注意力留给判断。', key_points: ['减少重复操作', '保持固定节奏'], tags: ['产品', '方法'], content: '示例正文。', url: 'https://mp.weixin.qq.com/', is_read: 0, summary_status: 'done' },
    { id: 3, source_id: 'demo-1', source_avatar: '',
          source_name: '少数派', title: '示例：正文暂不可用的文章', published_at: new Date(Date.now() - 7200000).toISOString(), summary: '用于预览正文加载失败时的原因说明和在浏览器中打开按钮。', takeaway: '', key_points: [], tags: [], content: '', url: 'https://mp.weixin.qq.com/s/WRdemo', is_read: 0, summary_status: 'done' },
  ]
  const state: Bootstrap = {
    dashboard: { today_count: 2, unread_count: 2, today_briefing: null },
    settings: defaultSettings(),
    sources: [
      { id: 'demo-1', name: '少数派', intro: '高效工作与品质生活', avatar: '', enabled: 1, status: 'active', group_id: 1 },
      { id: 'demo-2', name: '产品沉思录', intro: '产品与个人成长', avatar: '', enabled: 1, status: 'active' },
    ],     groups: [{ id: 1, name: '设计', position: 0 }], source_counts: {}, articles, briefings: [],
    connection: { state: 'disconnected', message: '需要连接微信读书', reconnect_required: true },
    scheduler: { running: true, syncing: false },
  }
  function findArticle(id: unknown) {
    const article = state.articles.find(item => item.id === id)
    if (!article) throw new Error('文章不存在或已经删除')
    return article
  }
  function refreshCounts() {
    state.dashboard.unread_count = state.articles.filter(item => !item.is_read).length
    const counts: Bootstrap['source_counts'] = {}
    for (const source of state.sources) counts[source.id] = { total: 0, unread: 0 }
    for (const article of state.articles) {
      const count = counts[article.source_id] ?? { total: 0, unread: 0 }
      count.total += 1
      if (!article.is_read) count.unread += 1
      counts[article.source_id] = count
    }
    state.source_counts = counts
  }
  return {
    start: async () => {},
    stop: async () => {},
    on<T = unknown>(event: string, listener: (payload: T) => void | Promise<void>): () => void {
      const set = listeners.get(event) ?? new Set()
      const callback = (payload: unknown) => listener(payload as T)
      set.add(callback)
      listeners.set(event, set)
      return () => { set.delete(callback) }
    },
    async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      let result: unknown
      switch (method) {
        case 'app.bootstrap':
          refreshCounts()
          state.dashboard.today_briefing = state.briefings.find(item => item.day === dayKey(new Date(), state.settings.timezone)) ?? null
          result = state
          break
        case 'articles.list': {
          const words = String(params.query ?? '').toLowerCase().trim().split(/\s+/)
          const filtered = state.articles.filter(item =>
            (!params.source_id || item.source_id === params.source_id) && (!params.unread_only || !item.is_read) &&
            words.every(word => `${item.title} ${item.content} ${item.summary} ${item.source_name}`.toLowerCase().includes(word)))
          const offset = Number(params.offset ?? 0)
          result = filtered.slice(offset, offset + Number(params.limit ?? 200))
          break
        }
        case 'articles.get': case 'articles.retry_summary': result = findArticle(params.article_id); break
        case 'articles.mark_read': findArticle(params.article_id).is_read = params.read === false ? 0 : 1; refreshCounts(); result = { ok: true }; break
        case 'articles.resolve_original': case 'articles.open_original': {
          const article = findArticle(params.article_id)
          article.is_read = 1
          refreshCounts()
          result = {
            url: article.url || 'https://mp.weixin.qq.com/',
            opened: true,
            fallback: false,
          }
          break
        }
        case 'articles.read_content': {
          const article = findArticle(params.article_id)
          if (params.mark_read !== false) { article.is_read = 1; refreshCounts() }
          const unavailable = article.id === 3
          result = {
            url: article.url || 'https://mp.weixin.qq.com/',
            fallback: unavailable,
            html: unavailable ? '' : `<p>这是一篇示例文章的预览内容。</p><p>实际部署后会显示从微信原文页面提取到的正文 HTML。</p>`,
            title: article.title,
            reason: unavailable ? '微信读书授权已过期，请重新验证' : '',
          }
          break
        }
        case 'articles.read_counts':
          refreshCounts()
          result = { dashboard: state.dashboard, source_counts: state.source_counts }
          break
        case 'articles.mark_all_read': {
          const sourceIds = new Set<string>()
          if (params.source_id) sourceIds.add(String(params.source_id))
          else if (params.group_id) {
            for (const source of state.sources) {
              if (source.group_id === Number(params.group_id)) sourceIds.add(source.id)
            }
          }
          let updated = 0
          for (const article of state.articles) {
            const inScope = sourceIds.size === 0 || sourceIds.has(article.source_id)
            if (inScope && !article.is_read) { article.is_read = 1; updated += 1 }
          }
          refreshCounts()
          result = { updated }
          break
        }
        case 'subscriptions.list': result = state.sources; break
        case 'subscriptions.resolve_link':
          if (!/^https?:\/\/mp\.weixin\.qq\.com\//.test(String(params.url))) throw new Error('请粘贴有效的公众号文章链接')
          result = { id: 'MP_WXS_preview', name: '识别到的公众号', intro: '请确认后开始关注', avatar: '', sample_url: params.url, status: 'active' }
          break
        case 'subscriptions.add': {
          const source = params.source as Source
          if (!state.sources.some(item => item.id === source.id)) state.sources.unshift({ ...source, enabled: 1 })
          result = source
          break
        }
        case 'subscriptions.update': {
          const source = state.sources.find(item => item.id === params.source_id)
          if (source) source.enabled = Boolean(params.enabled)
          result = { ok: true }
          break
        }
        case 'subscriptions.remove':
          state.sources = state.sources.filter(item => item.id !== params.source_id)
          state.articles = state.articles.filter(item => item.source_id !== params.source_id)
          result = { ok: true }
          break
        case 'subscriptions.sync':
          if (state.scheduler.syncing) return { accepted: false } as T
          state.scheduler.syncing = true
          emit('sync.started', {})
          setTimeout(() => { state.scheduler.syncing = false; emit('sync.completed', { inserted: 0, errors: [] }) }, 300)
          result = { accepted: true }
          break
        case 'auth.start': case 'auth.reconnect':
          state.connection = { state: 'ready', message: '微信读书已连接', reconnect_required: false }
          emit('auth.completed', {})
          result = { accepted: true }
          break
        case 'groups.create': {
          const group: Group = { id: nextGroupId++, name: String(params.name || '').trim() || '新分组', position: state.groups.length }
          state.groups.push(group)
          result = group
          break
        }
        case 'groups.rename': {
          const group = state.groups.find(item => item.id === Number(params.group_id))
          if (group) group.name = String(params.name || '').trim() || group.name
          result = { ok: true }
          break
        }
        case 'groups.delete': {
          const id = Number(params.group_id)
          state.groups = state.groups.filter(item => item.id !== id)
          for (const source of state.sources) if (source.group_id === id) source.group_id = null
          result = { ok: true }
          break
        }
        case 'sources.assign_group': {
          const source = state.sources.find(item => item.id === params.source_id)
          if (source) source.group_id = Number(params.group_id) || null
          result = { ok: true }
          break
        }
        case 'subscriptions.resync': result = { accepted: true }; break
        case 'briefings.list': result = state.briefings; break
        case 'briefings.generate': {
          const day = String(params.day || dayKey(new Date(), state.settings.timezone))
          const briefing: Briefing = { day, overview: '今天的内容主要围绕阅读方法和产品思考。', article_count: state.articles.length, markdown: `# ${day} 每日简报\n\n今天的阅读内容已经整理完成。\n\n## 阅读与知识管理\n\n- 建立稳定的筛选、摘要和回顾节奏。\n- [打开示例原文](https://mp.weixin.qq.com/)`, file_path: `Documents/微阅/Briefings/${day}.md` }
          state.briefings = [briefing, ...state.briefings.filter(item => item.day !== day)].sort((a, b) => b.day.localeCompare(a.day))
          emit('briefing.ready', { day })
          result = briefing
          break
        }
        case 'settings.get': result = state.settings; break
        case 'settings.update': {
          const settings = params.settings as Partial<Bootstrap['settings']>
          state.settings = { ...state.settings, ...settings, ai: { ...state.settings.ai, ...settings.ai } }
          result = state.settings
          break
        }
        case 'system.open_url': case 'system.open_path': result = { ok: true }; break
        default: throw new Error(`预览不支持此操作：${method}`)
      }
      return structuredClone(result) as T
    },
  }
}
