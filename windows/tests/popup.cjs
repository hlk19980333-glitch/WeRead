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
  const rows = [1, 2].map(id => ({ id, source_id:'a', title:id===1?'沿着运河散步，重新认识一座城市':'留在书桌上的物件，和它们的故事', published_at:new Date().toISOString(),summary:id===2?'点击阅读正文':'沿着老街往前走，在桥边的树荫下停一停。', source_name:id===1?'城市漫步':'日常设计', is_read:0, tags:[] }))
  rows[1].source_id='b'
  const names=['读书与生活','设计笔记','周末画报','城市漫步','远方来信','山野手记']
  const titles=['在路上遇到的好设计：从一块路牌说起','旧书店里，藏着一座城的记忆','如何规划一条适合步行的城市路线？从街巷尺度到行道树的选择','阳台上的四季','当一座旧厂房变成图书馆','周末去山里，出发前的准备清单']
  for(let k=0;k<44;k++) rows.push({...rows[0],id:k+3,source_id:'s'+k%21,source_name:names[k%6],title:titles[k%6],summary:'',is_read:k%2,published_at:new Date(Date.now()-86400000*(1+Math.floor(k/5))).toISOString()})
  let status = 'ready', syncing = false, resolveLink, pendingSearch, settings, poll, scheduled = []
  const interval = window.setInterval
  window.setInterval = (fn, ms) => {
    if (ms === 5000) { poll = fn; return -1 }
    return interval(fn, ms)
  }
  let created=[];const core = {
    on(event, listener) { events.set(event, listener); return () => events.delete(event) },
    async call(method, params) {
      calls.push({ method, params })
      switch (method) {
        case 'app.bootstrap': return {
          connection: { state: status, message: '' }, scheduler: { syncing }, settings: { ...settings },
          sources: [{ id:'a', name:'城市漫步', group_id:9, enabled:1 }, { id:'b', name:'日常设计与生活方式研究室', avatar:'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2290%22 height=%2230%22%3E%3Crect width=%2290%22 height=%2230%22 fill=%22%23cb734f%22/%3E%3Ccircle cx=%2245%22 cy=%2215%22 r=%228%22 fill=%22white%22/%3E%3C/svg%3E', enabled:1 }, ...Array.from({length:21},(_,k)=>({id:"s"+k,name:names[k%6]+(k>5?k:""),enabled:1}))],
          groups: [...created,{ id:9, name:'人文与城市'},{id:10,name:'设计资源与城市建筑研究的超长分组名称示例' }], articles: [], briefings: [], source_counts: {}, dashboard: { unread_count:2 },
        }
        case 'articles.list':
          if (params.query === '旧') return new Promise(resolve => { pendingSearch = resolve })
          return structuredClone(params.query ? [{ ...rows[1], title:params.query }] : rows)
        case 'articles.read_content': return new Promise(resolve => reads.set(params.article_id, resolve))
        case 'articles.read_counts': return { dashboard:{unread_count:0}, source_counts:{} }
        case 'subscriptions.sync': syncing = true; return { accepted:true }
        case 'scheduler.status': return { syncing }
        case 'auth.reconnect': return { accepted:true }
        case 'subscriptions.resolve_link': return new Promise(resolve => { resolveLink = resolve })
        case 'groups.create':created=[{id:42,name:params.name}];return {};case 'groups.rename':created[0].name=params.name;return {};case 'sources.assign_group':case 'subscriptions.remove':case 'groups.delete':return {}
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
  check(document.querySelectorAll('.article-row').length === 46 && reads.size === 0, 'initial list is not passive')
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
  reads.get(1)({ html:'<p>从旧码头出发，沿着河岸向北走。早晨的雾气还没散尽，石阶上已经坐满了喝茶的街坊。</p><h3>桥的另一边</h3><p>穿过桥洞，河面忽然开阔起来。对岸的白墙映在水里，偶尔有船经过，把倒影分成细细的波纹。</p>' }); await tick()
  check(get('.article-html'), 'retry failed')
  get('[title="专注阅读"]').click(); await tick()
  check(!get('.sidebar').offsetWidth,'focus failed')
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));await tick()
  check(get('.sidebar').offsetWidth,'exit failed')
  get('[aria-label="阅读排版"]').click();await tick()
  get('.choices div button:last-child').click();await tick()
  check(get('.app-shell').style.getPropertyValue('--text')==='18px','font failed')
  get('[aria-label="阅读排版"]').click()
  window.rpc=calls;return true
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
  check(last('subscriptions.sync').source_id === 'a', 'wrong refresh scope')
  syncing = false; await poll(); await tick()
  check(!state.syncing.value, 'missing terminal event stuck')
  status = 'verification'
  await Promise.all([emit('verification.required'), emit('sync.skipped',{reason:'verification_required'})])
  await state.reconnect(); await tick()
  check(count('auth.reconnect') === 1 && state.verifying.value, 'duplicate auth')
  await emit('auth.failed',{message:'取消'}); await emit('verification.required')
  check(count('auth.reconnect') === 1 && !state.verifying.value, 'auto auth loop')
  status = 'cooldown'; await state.reload(); await state.reconnect(); await state.refresh()
  check(count('auth.reconnect') === 1 && count('subscriptions.sync') === 2, 'cooldown ignored')
  status = 'ready'; await state.reload(); state.page.value = 'settings'; await tick()
  const manual = [...document.querySelectorAll('button')].find(button => button.textContent.includes('重新验证微信读书'))
  check(manual && !manual.disabled && manual.offsetWidth > 0, 'missing manual auth')
  manual.click(); await tick(); check(count('auth.reconnect') === 2, 'manual retry blocked')
  status = 'cooldown'; await emit('provider.cooldown',{message:'请稍后再试'})
  check(!state.verifying.value && state.connectionCoolingDown.value, 'provider cooldown did not release verification lock')
  status = 'ready'; await state.reload(); await emit('auth.completed')
  state.settingsDraft.value.refresh_minutes = 15
  await state.saveSettings()
  check(JSON.stringify(last('settings.update').settings) === '{"refresh_minutes":15}' && settings.auto_summary, 'hidden preferences overwritten')
  check(!events.has('briefing.ready') && !count('briefings.generate'), 'unsolicited briefing')
  state.page.value = 'sources'; await tick()
  state.addUrl.value = 'A'; const old = state.resolveLink(); state.addUrl.value = 'B'; state.addUrl.value = 'A'
  resolveLink({ id:'a' }); await old; check(!state.resolvedSource.value, 'stale link')
  const current = state.resolveLink(); resolveLink({ id:'b',name:'日常设计' }); await current
  await state.followSource(); syncing = false; await emit('sync.completed'); await tick()
  check(count('subscriptions.sync') === 3 && last('subscriptions.sync').source_id === 'b', 'missing follow-up')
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
    page = browser.new_page(offline=True, device_scale_factor=1.5,viewport={'width':1440,'height':800})
    page.set_content('<style>'+payload['css']+'</style><div id="app"></div>')
    page.add_script_tag(content=payload['vue'])
    print(browser.version, page.evaluate(payload['test'], {'scripts': payload['scripts']}))
    page.wait_for_timeout(500)
    page.evaluate("""() => {
      document.querySelector('.toast button')?.click()
      let col=document.querySelector('.article-column'), old=col.offsetWidth
      let split=col.querySelector('.split')
      window.old=old
    }""")
    b=page.locator('.article-column .split').bounding_box()
    page.mouse.move(b['x']+4,300)
    page.mouse.down()
    page.mouse.move(b['x']+154,300,steps=5)
    page.mouse.up()
    assert page.evaluate("document.querySelector('.article-column').offsetWidth===window.old+150")
    assert page.locator('.feed-photo img').first.evaluate("e=>e.naturalWidth===90")
    assert page.locator('.feed-photo').count()==46
    page.mouse.move(1000,500)
    page.locator('.article-row').nth(1).hover()
    page.wait_for_timeout(220)
    assert page.locator('.article-row').nth(1).evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(248, 248, 249)'
    assert page.locator('.article-row').first.evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(242, 242, 244)'
    page.evaluate("document.querySelector('.article-reader').firstElementChild.style.height='1700px';document.querySelector('.article-reader').scrollTop=220")
    page.keyboard.press('Control+k')
    page.wait_for_timeout(200)
    assert page.locator('#article-url').evaluate('e=>document.activeElement===e')
    page.locator('.feed-results button').first.hover()
    page.screenshot(path='palette.png',scale='css')
    page.keyboard.press('Escape')
    assert page.evaluate("document.querySelector('.article-reader').scrollTop===220")
    page.set_viewport_size({'width':944,'height':600})
    row=page.locator('.tree-row.child').nth(1)
    row.click(button='right')
    page.locator('.move-list button').nth(1).hover()
    page.screenshot(path='feedmenu.png',scale='css')
    page.locator('.move-list button').nth(1).click()
    page.wait_for_timeout(250)
    assert page.evaluate("window.rpc.some(c=>c.method==='sources.assign_group'&&c.params.group_id===9&&c.params.source_id==='b')")
    row.click(button='right')
    page.locator('.new-folder').click()
    page.locator('.feed-menu input').fill('测试分组')
    page.keyboard.press('Enter')
    page.wait_for_timeout(200)
    assert page.evaluate("window.rpc.some(c=>c.method==='sources.assign_group'&&c.params.group_id===42&&c.params.source_id==='b')")
    page.get_by_text('测试分组',exact=True).first.click(button='right')
    page.get_by_text('重命名分组',exact=True).click()
    page.locator('.feed-menu input').fill('新名称')
    page.keyboard.press('Enter')
    page.wait_for_timeout(250)
    assert page.evaluate("window.rpc.some(c=>c.method==='groups.rename'&&c.params.group_id===42&&c.params.name==='新名称')")
    page.keyboard.press('Escape')
    row.click(button='right')
    page.once('dialog',lambda d:d.dismiss())
    page.locator('.remove-feed').click()
    assert page.evaluate("!window.rpc.some(c=>c.method==='subscriptions.remove')")
    row.click(button='right')
    page.once('dialog',lambda d:d.accept())
    page.locator('.remove-feed').click()
    page.wait_for_timeout(200)
    assert page.evaluate("window.rpc.some(c=>c.method==='subscriptions.remove'&&c.params.source_id==='b')")
    page.locator('.group-row .tree-label').first.click(button='right')
    page.locator('.remove-feed').click()
    assert page.evaluate("!window.rpc.some(c=>c.method==='groups.delete')")
    page.locator('.sidebar [aria-label=添加关注]').click()
    page.mouse.click(50,120)
    assert not page.locator('dialog').is_visible()
    print('PASS: context, assignment, create group, cancel/confirm unfollow, cancel group delete, popup, scroll')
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














