const {app,BrowserWindow,ipcMain,Menu,Tray,Notification}=require('electron')
const path=require('path'),{spawn}=require('child_process')
const {nativeImage}=require('electron')
app.setAppUserModelId('com.weread.microreader.windows')
let win,child,tray,closing=false
const show=()=>{if(win){win.restore();win.show();win.focus()}}
if(!app.requestSingleInstanceLock())app.quit()
else {
app.on('second-instance',show)
app.on('before-quit',()=>{closing=true;child?.stdin.end()})
app.whenReady().then(()=>{
 const logo=nativeImage.createFromPath(path.join(__dirname,'ui','weread-icon.png'))
 const icon=logo.isEmpty()?path.join(__dirname,'icon.ico'):logo.resize({width:64,height:64,quality:'best'})
 win=new BrowserWindow({show:false,titleBarStyle:"hidden",titleBarOverlay:{height:36,color:"#fafafa",symbolColor:"#36383c"},width:1180,height:760,minWidth:960,minHeight:640,icon,webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}})
 win.setIcon(icon)
 win.on('show',()=>win.setIcon(icon))
 win.once('ready-to-show',()=>win.show())
 win.webContents.once('did-fail-load',()=>win.show())
 win.removeMenu();win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.on('close',e=>{if(!closing){e.preventDefault();win.hide()}})
 const send=(key,v)=>{if(!win.isDestroyed())win.webContents.send(key,v)}
 tray=new Tray(icon);tray.setToolTip('微阅');tray.on('click',show)
 tray.setContextMenu(Menu.buildFromTemplate([{label:'打开微阅',click:show},...['refresh','briefing','pause'].map((a,i)=>({label:['刷新','生成简报','暂停 / 恢复刷新'][i],click:()=>send('tray',a)})),{label:'退出',click:()=>app.quit()}]))
 ipcMain.handle('start',()=>{
  if(child)return
  const p=child=spawn(path.join(__dirname,'core-speed','reader.exe'),[],{windowsHide:true,stdio:['pipe','pipe','ignore']})
  p.stdout.setEncoding('utf8');p.stdout.on('data',s=>{if(child===p)send('data',s)})
  const end=()=>{if(child===p){child=null;send('end')}}
  p.on('error',end);p.on('close',end);p.stdin.on('error',end)
 })
 ipcMain.handle('write',(_,s)=>{if(!child)throw Error('核心未启动');child.stdin.write(s)})
 ipcMain.handle('stop',()=>{child?.stdin.end()})
 ipcMain.handle('auto',(_,v)=>{if(typeof v==='boolean')app.setLoginItemSettings({openAtLogin:v});return app.getLoginItemSettings().openAtLogin})
 ipcMain.on('notify',(_,title,body)=>new Notification({title,body,icon}).show())
 win.loadFile(path.join(__dirname,'ui/index.html'))
})
}

