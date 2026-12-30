const {contextBridge,ipcRenderer:i}=require('electron')
function on(k,f){i.removeAllListeners(k);i.on(k,(_,x)=>f(x))}
contextBridge.exposeInMainWorld('readerWin',{
 start:(data,exit)=>{on('data',data);on('end',exit);return i.invoke('start')},
 write:s=>i.invoke('write',s),stop:()=>i.invoke('stop'),auto:v=>i.invoke('auto',v),
 tray:f=>on('tray',f),notify:(t,b)=>i.send('notify',t,b)
})
