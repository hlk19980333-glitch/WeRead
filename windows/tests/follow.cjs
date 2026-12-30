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
        case 'subscriptions.resolve_link':
          if(params.url.endsWith('fail'))throw Error('文章不可用')
          return {id:params.url.endsWith('known')?'a':'new',name:'城市与日常',intro:'记录城市的日常与生活方式'}
        case 'sources.assign_group': return {}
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
  get('.sidebar [aria-label=添加关注]').click();await tick()
  const set=(selector,text)=>{const el=get(selector);el.value=text;el.dispatchEvent(new Event('input'))}
  const input='#article-url',submit='.command-info .primary-button'
  set(input,'乙');await tick();check(document.querySelectorAll('.feed-results button').length===1,'filter')
  set(input,'不存在');await tick();check(get('.feed-results p'),'empty query')
  for(const suffix of ['invalid','fail','known','new']){
    set(input,suffix==='invalid'?'https://example.com':'https://mp.weixin.qq.com/s/'+suffix)
    await tick();get(submit).click();await tick();await tick()
    if(suffix==='invalid')check(get('.link-error')&&!count('subscriptions.resolve_link'),'invalid')
    if(suffix==='fail')check(get('.link-error').textContent.includes('文章不可用'),'failure')
    if(suffix==='known')check(get('.source-confirm').textContent.includes('已关注')&&!get('.source-confirm .primary-button'),'duplicate')
  }
  const sel=get('.source-confirm select')
  sel.value='9';sel.dispatchEvent(new Event('change'));await tick()
  window.snap=true
  await new Promise(r=>setTimeout(r,900))
  get('.source-confirm .primary-button').click();await tick();await tick()
  check(count('subscriptions.add')===1&&last('sources.assign_group').group_id===9,'assignment')
  set(input,'');state.bootstrap.value.sources=[];await tick();check(get('.feed-results p').textContent.includes('还没有'),'empty')
  app.unmount(); check(!events.size && !scheduled.length, 'unhandled errors: ' + scheduled)
  return 'PASS: group, search, invalid, failure, duplicate, add, assign, empty'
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
    page.evaluate("(x)=>{window.done=("+payload['test']+")(x)}",{'scripts':payload['scripts']})
    page.wait_for_timeout(450)
    page.screenshot(path='confirm.png')
    print(page.evaluate("window.done"))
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



