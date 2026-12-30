module.exports=function progress(src,id){
 const app = id.endsWith('/src/App.vue')
 if (!app && !id.endsWith('/src/composables/useWorkspace.ts')) return src
 src = src.replace(/\r\n/g, '\n')
 function anchor(text) {
   const index = src.indexOf(text)
   if (index < 0 || src.lastIndexOf(text) !== index) throw Error(`Missing or ambiguous ${id}: ${text}`)
   return index
 }
 function change(from, to, end) {
   const start = anchor(from)
   const stop = end ? anchor(end) : start + from.length
   if (stop <= start) throw Error(`Invalid range: ${from}`)
   src = src.slice(0, start) + to + src.slice(stop)
 }
 require('./renderer.cjs')(change, app)
 if (app) return src
 change('const syncing = ref(false)',`const syncing = ref(false)
  const slowSync = ref(false), syncLabel = ref('检查新文章…')
  const brief = (text = '') => /WinError 17|\\\\secrets\\\\/i.test(text) ? '上次保存失败，请重新验证' : String(text || '').slice(0,40)
  const verifying = ref(false)
  let manualScope:string|null=null
  let needsLogin=false
  const authStatus=ref('等待登录')
  const stopping=ref(false)
  async function requestLogin(id=''){
    if(disposed || syncing.value || verifying.value)return
    if(connectionCoolingDown.value)return reload()
    if(!bootstrap.value.sources.length){window.dispatchEvent(new Event('add-feed'));return}
    const item=bootstrap.value.sources.find(s=>(!id||s.id===id)&&s.enabled!==false&&s.enabled!==0&&s.status!=='unsupported')
    if(!item){message.value='暂无可更新的公众号';return}
    stopping.value=false
    authStatus.value='正在打开登录窗口'
    await reconnect(item.id,!id)
  }
  async function cancelLogin(){
    if(!verifying.value || stopping.value)return
    stopping.value=true
    try{await core.call('auth.cancel',{})}
    catch{stopping.value=false;message.value='取消失败，请关闭登录窗口'}
  }
  let pendingSource = ''
  let progressTimer: ReturnType<typeof setTimeout> | undefined
  let progressBusy = false
  let epoch=0
  function updateProgress({current,total}: {current:number;total:number}) {
    if (!syncing.value || disposed) return
    syncLabel.value = '列表 ' + current + ' / ' + total
    if (progressTimer || progressBusy || page.value !== 'articles') return
    progressTimer = setTimeout(async () => {
      progressTimer = undefined
      if (disposed || !syncing.value || page.value !== 'articles' || articlesLoading.value) return
      progressBusy = true
      try { await Promise.all([loadArticles(true), refreshCounts()]) }
      finally { progressBusy = false }
    }, 900)
  }
  async function finishSync() {
    const resume=needsLogin?manualScope:null
    manualScope=null
    needsLogin=false
    syncing.value = false
    await reload()
    if (disposed || syncing.value || loadFailed.value) return

    if(resume!==null && !connectionCoolingDown.value && !verifying.value){pendingSource='';return requestLogin(resume)}
    if (!pendingSource) return
    const id = pendingSource
    pendingSource = ''
    if (connectionReady.value && bootstrap.value.sources.some(source => source.id === id)) await sync(id)
  }
  watch(syncing, (active,previous,cleanup)=>{
    const token=++epoch
    slowSync.value=false
    syncLabel.value='检查新文章…'
    if(!active)return
    const since=Date.now()
    let waiting=false
    async function poll(){
      if(disposed || epoch!==token)return
      const seconds=Math.floor((Date.now()-since)/1000)
      slowSync.value=seconds>=30
      if(waiting){if(seconds>=30)syncLabel.value='核心响应较慢，等待中';return}
      waiting=true
      try{
        const data=await core.call<Bootstrap['scheduler']>('scheduler.status')
        if(disposed || epoch!==token)return
        if(data.syncing === false){await finishSync();return}
        if (!syncLabel.value.startsWith('列表 ')) syncLabel.value=(slowSync.value?'后台同步':'同步中')+' · '+seconds+' 秒'
      }catch{if(epoch===token)syncLabel.value='状态读取失败，正在重试'}finally{waiting=false}
    }
    const timer=setInterval(poll,5000)
    cleanup(()=>{
      clearInterval(timer)
      if (progressTimer) clearTimeout(progressTimer)
      progressTimer = undefined
    })
  },{flush:'sync'})`)
 change('bootstrap.value = data','data.connection.message=brief(data.connection.message)\n      bootstrap.value = data')
 change('const reconnect = (sourceId = \'\') => runAction(\'auth\', async () => {', `const reconnect = (sourceId = '', all = false) => runAction('auth', async () => {
    if (syncing.value || verifying.value || disposed) return
    if (connectionCoolingDown.value) {
      await reload()
      if (connectionCoolingDown.value || loadFailed.value || syncing.value || disposed) return
    }`)
 change("await core.call('auth.reconnect', { source_id: id })", `stopping.value = false
    verifying.value = true
    try {
      const response = await core.call<{accepted:boolean;message?:string}>('auth.reconnect', { source_id:id, all_sources:all })
      if (!verifying.value || disposed) return
      if (!response.accepted) {
        verifying.value = false
        message.value = brief(response.message) || '正在连接'
        return
      }
    } catch (error) {
      verifying.value = false
      throw error
    }`)
 change('  // 顶部刷新按钮', `  function refresh(sourceId = '') {
    if (syncing.value || verifying.value || disposed) return
    if (connectionCoolingDown.value) {
      message.value = '正在检查冷却状态，请稍后再试'
      return reload()
    }
    if (!connectionReady.value || !bootstrap.value.sources.length) return requestLogin(sourceId)
    manualScope=sourceId
    needsLogin=false
    return sync(sourceId)
  }

`, '  const toggleRefreshPause =')
 change('  let autoAuthInFlight = false', ``, '  onMounted(async () => {')
 change("'provider.cooldown', async payload => { message.value = payload.message; await reload() }", "'provider.cooldown', async payload => { verifying.value = false; message.value = brief(payload.message); await reload() }")
 change("'auth.failed', payload => { message.value = payload.message }", "'auth.failed', async payload => { verifying.value=false; message.value=brief(payload.message); await reload() }")
 change('const request = ++reloadRequest', 'const request = ++reloadRequest, syncEpoch = epoch')
 change('syncing.value = Boolean(data.scheduler.syncing)', 'if (syncEpoch === epoch) syncing.value = Boolean(data.scheduler.syncing)')
 change("'auth.completed', async () => { message.value", "'auth.completed', async () => { verifying.value=false; message.value")
 change("'core.disconnected', () => { syncing.value = false }", "'core.disconnected', () => { syncing.value = false; verifying.value = false }")
 change("'sync.started', () => { syncing.value = true }", ` 'sync.started', () => { syncing.value = true }),
      core.on<{current:number;total:number}>('sync.progress', updateProgress`)
 change("        syncing.value = false\n        message.value = payload.inserted", "        message.value = payload.inserted")
 change("'已是最新内容'\n        await reload()", "'已是最新内容'\n        await finishSync()")
 change("'sync.failed', async payload => { syncing.value = false; message.value = payload.message; await reload() }", "'sync.failed', async payload => { message.value = brief(payload.message); await finishSync() }")
 change("core.on('verification.required',", `core.on('verification.required', async () => {
        needsLogin=manualScope!==null
        message.value = '微信读书需要重新验证'
        await reload()

      }),
      core.on<{ message: string; reason?: string }>('sync.skipped', async payload => {
        needsLogin=manualScope!==null && payload.reason==='verification_required'
        message.value = brief(payload.message)
        await finishSync()
      }),
      `, "core.on<{ message: string }>('link_resolution.progress'")
 change("if (event.payload === 'refresh') void sync()", "if (event.payload === 'refresh') void refresh('')")
 change('return { page, loading, loadFailed, busy, syncing,','return { page, loading, loadFailed, busy, syncing, syncLabel, slowSync, verifying, emptyGroup, authStatus, stopping, requestLogin, cancelLogin,')
 change("message.value = '请在打开的浏览器中完成微信读书连接'", "message.value = ''")
 change("core.on<{ message: string }>('auth.progress', payload => { message.value = payload.message })",
   "core.on<{ stage:string }>('auth.progress', payload => { if(verifying.value)authStatus.value=payload.stage==='importing'?'更新中，可最小化窗口':({opening:'正在打开登录窗口',waiting:'等待扫码',captcha:'请完成安全验证',verifying:'正在确认连接'} as Record<string,string>)[payload.stage] || '正在连接' })")
 change("message.value = '微信读书已连接，正在同步全部公众号…'", "message.value = '已连接，正在更新所选订阅'")
 change("message.value=brief(payload.message); await reload() }","message.value=stopping.value?'已取消连接':brief(payload.message); stopping.value=false; await reload() }")
 change("if (!result.accepted) { message.value = result.message || '正在刷新，请稍候'", "if (!result.accepted) { manualScope=null; needsLogin=false; message.value = result.message || '正在刷新，请稍候'")
 change("syncing.value = false; message.value = errorMessage(error)", "manualScope=null; needsLogin=false; syncing.value = false; message.value = errorMessage(error)")
 return src
}
