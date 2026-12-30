// Run with Node and the workspace Python environment. No desktop process or real data.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const transform = require('../progress.cjs')
const desktop = path.resolve(__dirname, '../../desktop')
const local = require('node:module').createRequire(path.join(desktop, 'package.json'))
const ts = local('typescript')
const vue = local('@vue/compiler-sfc')
const read = file => fs.readFileSync(file, 'utf8')
const source = file => read(path.join(desktop, 'src', file))
const transformed = file => transform(source(file), '/src/' + file)
function compile(text) {
  const result = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true,
  })
  assert.deepEqual(result.diagnostics.map(d => d.messageText), [])
  return result.outputText
}
assert.match(read(path.resolve(__dirname, '../pack.cjs')), /if\(id.endsWith\('\/src\/App.vue'\)\)return src/)
assert.throws(() => transform(source('App.vue').replace('刷新并验证微信读书连接', 'changed'), '/src/App.vue'), /Missing/)
const { descriptor, errors } = vue.parse(transformed('App.vue'))
assert.deepEqual(errors, [])
const app = compile(vue.compileScript(descriptor, { id: 'reader', inlineTemplate: true }).content)
assert.match(app, /刷新文章列表/)
assert.match(app, /emptyGroup/)
const workspace = compile(transformed('composables/useWorkspace.ts'))
const scripts = {
  '@lucide/vue': read(local.resolve('@lucide/vue')),
  '../lib/types': compile(source('lib/types.ts')),
  '../lib/dates': compile(source('lib/dates.ts')),
  './composables/useWorkspace': workspace,
  App: app,
}

async function test({ scripts }) {
  const check = (ok, message) => { if (!ok) throw Error(message) }
  const { nextTick } = Vue
  const events = new Map(), calls = [], reads = new Map()
  const rows = [1, 2].map(id => ({ id, source_id:'a', title:'标题' + id, source_name:'测试号', is_read:0, tags:[] }))
  let status = 'ready', syncing = false, resolveLink, pendingSearch, settings, poll, scheduled = []
  const interval = window.setInterval
  window.setInterval = (fn, ms) => {
    if (ms === 5000) { poll = fn; return -1 }
    return interval(fn, ms)
  }
  const core = {
    on(event, listener) { events.set(event, listener); return () => events.delete(event) },
    async call(method, params) {
      calls.push({ method, params })
      switch (method) {
        case 'app.bootstrap': return {
          connection: { state: status, message: '' }, scheduler: { syncing }, settings: { ...settings },
          sources: [{ id:'a', name:'测试号', enabled:1 }, { id:'b', name:'测试号乙', enabled:1 }],
          groups: [{ id:9, name:'空分组' }], articles: [], briefings: [], source_counts: {}, dashboard: { unread_count:2 },
        }
        case 'articles.list':
          if (params.query === '旧') return new Promise(resolve => { pendingSearch = resolve })
          return structuredClone(params.query ? [{ ...rows[1], title:params.query }] : rows)
        case 'articles.read_content': return new Promise(resolve => reads.set(params.article_id, resolve))
        case 'articles.read_counts': return { dashboard:{unread_count:0}, source_counts:{} }
        case 'subscriptions.sync': syncing = true; return { accepted:true }
        case 'scheduler.status': return { syncing }
        case 'auth.cancel': return {ok:true}
        case 'auth.reconnect': return { accepted:true }
        case 'subscriptions.resolve_link': return new Promise(resolve => { resolveLink = resolve })
        case 'subscriptions.add': syncing = true; return {}
        case 'settings.update': Object.assign(settings, params.settings); return { ...settings, briefing_due_now:true }
        default: throw Error('Unexpected RPC ' + method)
      }
    },
  }
  const modules = { vue: Vue, '../lib/core':{ core, isDesktop:false } }
  for (const [id, script] of Object.entries(scripts)) {
    modules[id] = {}
    const require = name => {
      if (name.startsWith('@tauri-apps/')) return {}
      const target = modules[name.replace(/^\.\/lib\//, '../lib/')]
      if (!target) throw Error('Unknown module: ' + name)
      return target
    }
    new Function('require', 'exports', script)(require, modules[id])
  }
  settings = { ...modules['../lib/types'].defaultSettings(), auto_summary:true }
  const mod = modules['./composables/useWorkspace'], setup = mod.useWorkspace
  let state
  mod.useWorkspace = () => state = setup()
  const app = Vue.createApp(modules.App.default)
  app.config.errorHandler = err => scheduled.push(String(err))
  app.mount('#app')
  const emit = (name, payload = {}) => events.get(name)(payload)
  const get = selector => document.querySelector(selector)
  const count = name => calls.filter(c => c.method === name).length
  const last = name => calls.filter(c => c.method === name).at(-1)?.params
  const until = async predicate => {
    const deadline = performance.now() + 3500
    while (!predicate()) {
      if (performance.now() > deadline) throw Error('Timed out: ' + predicate + ' / ' + scheduled)
      await new Promise(requestAnimationFrame)
    }
  }
  const ready = () => until(() => !state.articlesLoading.value && !state.loading.value)
  const tick = async () => { await nextTick(); await nextTick(); await nextTick() }
  await ready()
  check(document.querySelectorAll('.article-row').length === 2 && reads.size === 0, 'initial list is not passive')
  check(!get('.mark-all').disabled, 'global mark disabled')
  const refresh = () => get('[aria-label="刷新文章列表"]').click()
  const before = count('app.bootstrap')
  refresh(); refresh(); await tick()
  check(count('subscriptions.sync') === 1 && last('subscriptions.sync').source_id === '' && !count('auth.reconnect'), 'ready refresh forced auth')
  await poll(); await tick()
  check(count('scheduler.status') === 1 && count('app.bootstrap') === before, 'heavy poll')
  const lists = count('articles.list')
  for (let current = 1; current <= 4; current++) emit('sync.progress', {current, total:4})
  await until(() => count('articles.list') > lists)
  check(count('articles.list') === lists + 1 && !state.articlesLoading.value, 'progress was not coalesced')
  const clickRow = i => document.querySelectorAll('.article-row')[i].click()
  clickRow(0); clickRow(0); clickRow(1); await tick()
  check(count('articles.read_content') === 2 && last('articles.read_content').mark_read, 'duplicate click')
  syncing = false
  await emit('sync.completed'); await tick()
  reads.get(2)({ html:'正文乙' }); await tick()
  reads.get(1)({ html:'正文甲' }); await tick()
  check(get('.article-html')?.innerText === '正文乙', 'stale read overwrote selected article')
  clickRow(0); await tick()
  reads.get(1)({ reason:'网络暂不可用' }); await tick()
  const retry = [...document.querySelectorAll('button')].find(b=>b.textContent.includes('重新加载正文'))
  check(retry && !retry.disabled, 'missing retry')
  retry.click(); await tick()
  reads.get(1)({ html:'重试成功' }); await tick()
  check(get('.article-html')?.innerText === '重试成功', 'retry failed')
  get('[title="专注阅读"]').click(); await tick()
  check(!get('.sidebar').offsetWidth,'focus failed')
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));await tick()
  check(get('.sidebar').offsetWidth,'exit failed')
  get('[aria-label="阅读排版"]').click();await tick()
  get('.choices div button:last-child').click();await tick()
  check(get('.app-shell').style.getPropertyValue('--text')==='18px','font failed')
  get('[aria-label="阅读排版"]').click()
  const input = get('[aria-label="搜索文章"]')
  const search = text => { input.value = text; input.dispatchEvent(new Event('input')) }
  search('旧'); await until(() => pendingSearch)
  check(!get('.article-html'), 'old reader persisted')
  search('新'); await tick(); await ready()
  pendingSearch(rows); await tick()
  check(get('.article-row').innerText.includes('新') && get('.mark-all').disabled, 'stale search')
  input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await tick(); await ready()
  check(input.value === '', 'Escape did not clear query')
  get('.tree-label').click(); await tick(); await ready()
  check(get('.mark-all').disabled && !get('.article-row'), 'empty group not protected')
  await state.markAllRead(); check(!count('articles.mark_all_read'), 'empty group wrote to core')
  state.selectSourceFromSidebar('a'); await tick(); await ready()
  refresh(); await tick()
  check(last('subscriptions.sync').source_id === '', 'wrong refresh scope')
  syncing = false; await poll(); await tick()
  check(!state.syncing.value, 'missing terminal event stuck')
  status = 'verification'
  await Promise.all([emit('verification.required'), emit('sync.skipped',{reason:'verification_required'})])
  check(!count('auth.reconnect') && !count('auth.start'), 'automatic login')
  refresh();refresh();await tick()
  check(!get('dialog[open]') && last('auth.reconnect').all_sources && count('auth.reconnect')===1 && state.verifying.value,'direct refresh')
  await emit('auth.progress',{stage:'waiting'});await tick()
  check(get('.connect-status').innerText.includes('等待扫码'),'status')
  get('.connect-status').click();await tick()
  check(count('auth.cancel')===1,'cancel')
  await emit('auth.failed',{message:'取消'}); await emit('verification.required')
  check(count('auth.reconnect') === 1 && !state.verifying.value, 'auto auth loop')
  status = 'cooldown'; await state.reload(); await state.reconnect(); await state.refresh()
  check(count('auth.reconnect') === 1 && count('subscriptions.sync') === 2, 'cooldown ignored')
  status = 'ready'; await state.reload(); state.page.value = 'settings'; await tick()
  const manual = [...document.querySelectorAll('button')].find(button => button.textContent.includes('重新验证微信读书'))
  check(manual && !manual.disabled && manual.offsetWidth > 0, 'missing manual auth')
  manual.click(); await tick(); check(count('auth.reconnect') === 2 && last('auth.reconnect').all_sources, 'manual retry blocked')
  status = 'cooldown'; await emit('provider.cooldown',{message:'请稍后再试'})
  check(!state.verifying.value && state.connectionCoolingDown.value, 'provider cooldown did not release verification lock')
  status = 'ready'; await state.reload(); await emit('auth.completed')
  state.page.value='articles';await tick()
  refresh();await tick()
  syncing=false;status='verification'
  await emit('verification.required');await emit('sync.completed');await tick()
  check(count('auth.reconnect')===3 && last('auth.reconnect').all_sources,'manual refresh did not continue')
  await emit('auth.failed',{message:'取消'});await emit('sync.skipped',{reason:'verification_required'});await tick()
  check(count('auth.reconnect')===3,'unexpected restart')
  status='ready';await state.reload()
  state.settingsDraft.value.refresh_minutes = 15
  await state.saveSettings()
  check(JSON.stringify(last('settings.update').settings) === '{"refresh_minutes":15}' && settings.auto_summary, 'hidden preferences overwritten')
  check(!events.has('briefing.ready') && !count('briefings.generate'), 'unsolicited briefing')
  get('.sidebar [aria-label=添加关注]').click(); await tick()
  state.addUrl.value = 'A'; const old = state.resolveLink(); state.addUrl.value = 'B'; state.addUrl.value = 'A'
  resolveLink({ id:'a' }); await old; check(!state.resolvedSource.value, 'stale link')
  const current = state.resolveLink(); resolveLink({ id:'b',name:'测试号乙' }); await current
  const beforeFollow=count('subscriptions.sync'); await state.followSource(); syncing = false; await emit('sync.completed'); await tick()
  check(count('subscriptions.sync') === beforeFollow+1 && last('subscriptions.sync').source_id === 'b', 'missing follow-up')
  syncing = false; await emit('sync.completed')
  app.unmount(); check(!events.size && !scheduled.length, 'unhandled errors: ' + scheduled)
  return 'PASS: passive list, scope, lightweight poll, progress, late reads, search, empty group, auth, preferences, briefing, follow-up, cleanup'
}

const runner = `
import json, sys
from playwright.sync_api import sync_playwright
payload = json.loads(sys.stdin.buffer.read())
with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome',headless=True)
    page = browser.new_page(offline=True, viewport={'width':1280,'height':800})
    page.set_content('<style>'+payload['css']+'</style><div id="app"></div>')
    page.add_script_tag(content=payload['vue'])
    print(browser.version, page.evaluate(payload['test'], {'scripts': payload['scripts']}))
    browser.close()
`
const python = process.env.PYTHON || path.resolve(__dirname, '../../../.venv/Scripts/python.exe')
const result = spawnSync(python, ['-c', runner], {
  input: JSON.stringify({ scripts, test:test.toString(), css:source('style.css')+source('controls.css'), vue:read(local.resolve('vue/dist/vue.global.prod.js')) }),
  encoding:'utf8', timeout:30000, env:{ ...process.env, PYTHONIOENCODING:'utf-8' },
})
if (result.error) throw result.error
if (result.status) throw Error(result.stderr)
process.stdout.write(result.stdout)



