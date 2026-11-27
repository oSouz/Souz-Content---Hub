'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('souzHub',{
  souzID:(command,payload)=>ipcRenderer.invoke('souz-id:invoke',command,payload),
  licenses:(command,payload)=>ipcRenderer.invoke('souz-id:invoke',command,payload),
  environment:()=>ipcRenderer.invoke('hub:environment'),
  updateState:()=>ipcRenderer.invoke('hub:updateState'),
  products:()=>ipcRenderer.invoke('hub:products'),
  selectEffectsFolder:()=>ipcRenderer.invoke('hub:selectEffectsFolder'),
  showFolder:()=>ipcRenderer.invoke('hub:showFolder'),
  installApp:(productId)=>ipcRenderer.invoke('hub:installApp',productId),
  installLocal:(productId)=>ipcRenderer.invoke('hub:installLocal',productId),
});
