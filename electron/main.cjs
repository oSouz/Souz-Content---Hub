'use strict';
const {app,BrowserWindow,ipcMain,dialog,shell,safeStorage} = require('electron');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {APPS,stageInstaller} = require('./release-artifact.cjs');
const {pathToFileURL} = require('node:url');
const {readAuthConfig} = require('./auth-config.cjs');
const {createSouzID} = require('./souz-id.cjs');
const path = require('node:path');
const {installLocalDll,resolvePluginPath,PLUGIN_NAMES}=require('./install-core.cjs');
const {createUpdateService}=require('./updates.cjs');
const IS_DEV=Boolean(process.env.SOUZ_DEV_URL);
const updatesEnabled=process.platform==='win32' && app.isPackaged && !IS_DEV;
const updates=createUpdateService({
  enabled:updatesEnabled,
  updater:updatesEnabled ? require('electron-updater').autoUpdater : null
});
function settingsFile(){return path.join(app.getPath('userData'),'settings.json');}
function defaultRoot(){return path.join(app.getPath('documents'),'Souz Content','Effects Souz Content');}
function getSettings(){
  try {const data=JSON.parse(fs.readFileSync(settingsFile(),'utf8'));return {effectsFolder:typeof data.effectsFolder==='string'?data.effectsFolder:defaultRoot()};}
  catch{return {effectsFolder:defaultRoot()};}
}
function setSettings(settings){fs.mkdirSync(app.getPath('userData'),{recursive:true});fs.writeFileSync(settingsFile(),JSON.stringify(settings,null,2));}
const appPage = pathToFileURL(path.join(__dirname,'..','dist','index.html')).href;
function isHubPage(url) {
  if (!IS_DEV) return url === appPage;
  const candidate = URL.canParse(url) ? new URL(url) : null;
  return candidate?.origin === new URL(process.env.SOUZ_DEV_URL).origin;
}
function createWindow(){
  const win=new BrowserWindow({width:1250,height:820,minWidth:940,minHeight:640,backgroundColor:'#0c0e13',title:'Souz Content Hub',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
  win.webContents.on('will-navigate', (event, url) => {
    if (!isHubPage(url)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  if(IS_DEV) win.loadURL(process.env.SOUZ_DEV_URL);
  else win.loadFile(path.join(__dirname,'..','dist','index.html'));
}
app.whenReady().then(()=>{
  let souzID = createSouzID({config: null});
  try {
    const config = readAuthConfig(!app.isPackaged);
    if (config) {
      souzID = createSouzID({
        config,
        createClient: require('@supabase/supabase-js').createClient,
        transport: require('ws'),
        root: path.join(app.getPath('userData'), 'souz-id'),
        safeStorage
      });
    }
  } catch {
    console.error('O Souz ID não pôde ser inicializado.');
  }
  ipcMain.handle('souz-id:invoke', (event, command, payload) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent || !isHubPage(frame.url)) {
      throw new Error('Origem do Souz ID inválida.');
    }
    return souzID.invoke(command, payload);
  });
  ipcMain.handle('hub:updateState',()=>updates.getState());
  ipcMain.handle('hub:environment',()=>({platform:process.platform,appVersion:app.getVersion(),effectsFolder:getSettings().effectsFolder,documentsFolder:app.getPath('documents')}));
  ipcMain.handle('hub:selectEffectsFolder',async()=>{
    const r=await dialog.showOpenDialog({title:'Escolher pasta de plugins Souz Content',properties:['openDirectory','createDirectory']});
    if(r.canceled||!r.filePaths[0])return null;
    const settings={effectsFolder:r.filePaths[0]};setSettings(settings);return settings.effectsFolder;
  });
  ipcMain.handle('hub:showFolder',async()=>{
    const folder=getSettings().effectsFolder;fs.mkdirSync(folder,{recursive:true});return shell.openPath(folder);
  });
  ipcMain.handle('hub:products',()=>{
    const root=getSettings().effectsFolder;
    return [...PLUGIN_NAMES.keys()].map(id=>({id,installed:fs.existsSync(resolvePluginPath(root,id)),file:resolvePluginPath(root,id)}));
  });
  ipcMain.handle('hub:installLocal',async(_event,productId)=>{
    if(!PLUGIN_NAMES.has(productId))throw new Error('Identificador de produto inválido.');
    const picked=await dialog.showOpenDialog({title:'Selecione a DLL compilada e autorizada',properties:['openFile'],filters:[{name:'Plugin FFGL',extensions:['dll']}]});
    if(picked.canceled||!picked.filePaths[0])return null;
    return installLocalDll({source:picked.filePaths[0],targetRoot:getSettings().effectsFolder,productId});
  });
  let installerRunning = false;
  ipcMain.handle('hub:installApp', async (event, productId) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent || !isHubPage(frame.url) || !APPS.has(productId)) {
      throw new Error('Solicitação de instalação inválida.');
    }
    if (process.platform !== 'win32' || process.arch !== 'x64') {
      throw new Error('Este instalador requer Windows x64.');
    }
    if (installerRunning) throw new Error('Já existe uma instalação em andamento.');
    installerRunning = true;
    let staged;
    try {
      const picked = await dialog.showOpenDialog({
        title:'Selecione o manifesto que acompanha o instalador oficial',
        properties:['openFile'],
        filters:[{name:'Manifesto Souz',extensions:['json']}]
      });
      if (picked.canceled || !picked.filePaths[0]) return null;
      staged = await stageInstaller(picked.filePaths[0], productId, app.getPath('temp'));
      const answer = await dialog.showMessageBox({
        type:'question',
        title:'Instalar aplicativo',
        message:`Abrir o instalador de ${APPS.get(productId)} ${staged.version}?`,
        detail:'Prossiga somente se o manifesto e o instalador vieram de uma fonte oficial da Souz Content.',
        buttons:['Cancelar','Abrir instalador'],
        defaultId:0,
        cancelId:0
      });
      if (answer.response !== 1) return null;
      const child = spawn(staged.installer, [], {cwd:staged.folder, stdio:'ignore'});
      const [code] = await once(child, 'exit');
      if (code !== 0) throw new Error('O instalador foi cancelado ou não concluiu a instalação.');
      return {version:staged.version};
    } finally {
      installerRunning = false;
      if (staged) await fs.promises.rm(staged.folder,{recursive:true,force:true}).catch(()=>{});
    }
  });

  createWindow();
  updates.start();
  app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createWindow();});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
