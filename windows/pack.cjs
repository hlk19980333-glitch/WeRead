const fs=require('fs'),path=require('path'),{pathToFileURL}=require('url')
const root=path.resolve(__dirname,'../desktop'),out=path.join(__dirname,'../build/WeRead-x64-3.6.2'),app=path.join(out,'resources/app')
const bridge={name:'windows',enforce:'pre',transform(src,id){
 src=require('./progress.cjs')(src,id)
 if(id.endsWith('/src/App.vue'))return src
 if(id.endsWith('/src/lib/core.ts'))return `import {RpcClient} from './rpc-client';export const isDesktop=true;const w=window.readerWin;if(!w)throw Error('Windows bridge unavailable');export const core=new RpcClient({async spawn(events){await w.start(events.data,()=>events.exit(new Error('阅读核心退出')));return {write:w.write,kill:w.stop}}})`
 if(id.endsWith('/src/composables/useWorkspace.ts'))return src.replace(/^import .*from '@tauri-apps\/.*$/gm,'').replace('const checkForUpdates =', 'const checkForUpdates =').replace('if (!isDesktop) { if (showResult)', 'if (window.readerWin) { if (showResult)').replace('请在桌面应用中检查更新','Windows 便携版暂不支持自动更新')+`
const w=window.readerWin,enable=()=>w.auto(true),disable=()=>w.auto(false),isEnabled=()=>w.auto(),isPermissionGranted=async()=>true,requestPermission=async()=>'granted',sendNotification=({title,body})=>w.notify(title,body),listen=async(_,f)=>{w.tray(payload=>f({payload}));return ()=>w.tray(()=>{})},check=async()=>null,relaunch=async()=>{}`
}}
async function buildUI(outDir){
 const {build}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')).href)
 await build({root,base:'./',plugins:[bridge],build:{outDir}})
}
async function pack(){
 fs.cpSync(path.dirname(require('electron')),out,{recursive:true,filter:p=>!['default_app.asar','electron.exe'].includes(path.basename(p))})
 const {NtExecutable,NtExecutableResource,Resource,Data}=await import('resedit')
 const exe=NtExecutable.from(fs.readFileSync(require('electron')),{ignoreCert:true})
 const res=NtExecutableResource.from(exe)
 const icons=Data.IconFile.from(fs.readFileSync(path.join(root,'src-tauri/icons/icon.ico'))).icons.map(i=>i.data)
 const groups=Resource.IconGroupEntry.fromEntries(res.entries)
 if(!groups.length)throw Error('Missing icon group')
 for(const g of groups)Resource.IconGroupEntry.replaceIconsForResource(res.entries,g.id,g.lang,icons)
 res.outputResource(exe)
 fs.writeFileSync(path.join(out,'WeRead.exe'),Buffer.from(exe.generate()))
 fs.mkdirSync(app,{recursive:true})
 for(const file of ['main.cjs','preload.cjs','shadcn-vue-LICENSE.txt'])fs.copyFileSync(path.join(__dirname,file),path.join(app,file))
 for(const file of ['LICENSE','THIRD_PARTY_NOTICES.md'])fs.copyFileSync(path.join(root,'..',file),path.join(app,file))
 fs.copyFileSync(path.join(root,'src-tauri/icons/icon.ico'),path.join(app,'icon.ico'))
 fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'weread',version:require('../desktop/package.json').version,main:'main.cjs'}))
 fs.cpSync(process.argv[2],path.join(app,'core-speed'),{recursive:true})
 await buildUI(path.join(app,'ui'))
}
if(require.main===module)pack().catch(e=>{console.error(e);process.exitCode=1})
module.exports={buildUI}

