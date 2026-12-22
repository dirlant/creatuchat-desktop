// Creatuchat (escritorio): abre WhatsApp Web en su propia ventana, con el mismo panel de la extensión de Chrome.
// Este proceso hace lo que en la extensión hacía el service worker: guarda los datos, llama a la API y se actualiza.
const { app, BrowserWindow, ipcMain, Menu, shell, dialog, net, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { autoUpdater } = require('electron-updater');

const API = 'https://creatulink.com/api/';
const WA_URL = 'https://web.whatsapp.com/';
const SELFTEST = process.argv.includes('--selftest');
const OUT = (process.argv.find((a) => a.startsWith('--out=')) || '').slice(6);

if (SELFTEST) {
  const tmp = path.join(os.tmpdir(), 'creatuchat-selftest');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} // perfil limpio en cada prueba
  app.setPath('userData', tmp);
}

// WhatsApp Web solo funciona con navegadores reconocidos: se presenta como Chrome
const chromeVer = process.versions.chrome;
const UA = process.platform === 'darwin'
  ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`
  : `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`;

let win = null;
const netlog = [];

// ---------- datos guardados (equivale a chrome.storage.local) ----------
let store = {};
let saveT = null;
const storeFile = () => path.join(app.getPath('userData'), 'store.json');
const loadStore = () => { try { store = JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch { store = {}; } };
const flushStore = () => {
  clearTimeout(saveT);
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    const tmp = storeFile() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store));
    fs.renameSync(tmp, storeFile());
  } catch (e) { console.error('No se pudo guardar:', e.message); }
};
const persist = () => { clearTimeout(saveT); saveT = setTimeout(flushStore, 300); };
ipcMain.handle('store:get', (_e, keys) => {
  if (keys == null) return { ...store };
  const isObj = typeof keys === 'object' && !Array.isArray(keys);
  const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
  const out = {};
  list.forEach((k) => { if (k in store) out[k] = store[k]; else if (isObj) out[k] = keys[k]; });
  return out;
});
ipcMain.handle('store:set', (_e, obj) => { Object.assign(store, obj || {}); persist(); });
ipcMain.handle('store:remove', (_e, keys) => { [].concat(keys || []).forEach((k) => delete store[k]); persist(); });

// ---------- llamadas a la API (equivale a background.js) ----------
const post = async (endpoint, body) => {
  try {
    const r = await net.fetch(API + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  } catch (e) { return { error: e.message }; }
};

// ---------- actualizaciones automáticas (electron-updater + GitHub Releases) ----------
// registro del actualizador (userData/actualizador.log) para poder ver por qué falla una instalación
const logActualizador = (nivel, a) => { try { require('fs').appendFileSync(path.join(app.getPath('userData'), 'actualizador.log'), new Date().toISOString() + ' ' + nivel + ' ' + a.map((x) => (x && x.stack) || (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n'); } catch {} };
autoUpdater.logger = { info: (...a) => logActualizador('INFO', a), warn: (...a) => logActualizador('WARN', a), error: (...a) => logActualizador('ERROR', a), debug: () => {} };
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
// En Mac la app no está firmada con una cuenta de Apple: no puede instalarse sola, así que se ofrece abrir la página de descarga
const MAC_SIN_FIRMA = process.platform === 'darwin';
let updateInfo = {}; // versión nueva encontrada (la lee el panel para mostrar «Nueva actualización»)
let manualCheck = false;
let forzando = false; // actualización obligatoria en curso (versión gratuita)
let ventanaForzar = null;
const estadoForzado = (st) => { try { if (ventanaForzar && !ventanaForzar.isDestroyed()) ventanaForzar.webContents.send('forzar:estado', st); } catch {} };
const msg = (opts) => dialog.showMessageBox(win || undefined, { type: 'info', ...opts });
autoUpdater.on('update-available', async (info) => {
  updateInfo = info || {};
  if (!manualCheck) return; // la revisión automática solo avisa en el panel
  manualCheck = false;
  if (MAC_SIN_FIRMA) {
    const m = await msg({ message: 'Hay una nueva versión de Creatuchat (' + info.version + ').', detail: 'En Mac descárgala desde GitHub e instálala sobre la actual (tu sesión y tu configuración se conservan).', buttons: ['Abrir la descarga', 'Más tarde'], defaultId: 0, cancelId: 1 });
    if (m.response === 0) shell.openExternal('https://github.com/dirlant/creatuchat-desktop/releases/latest');
    return;
  }
  const r = await msg({ message: 'Hay una nueva versión de Creatuchat (' + info.version + ').', detail: '¿Quieres descargarla e instalarla ahora?', buttons: ['Descargar e instalar', 'Más tarde'], defaultId: 0, cancelId: 1 });
  if (r.response === 0) autoUpdater.downloadUpdate().catch((e) => dialog.showErrorBox('Actualización', e.message));
});
autoUpdater.on('update-not-available', () => {
  updateInfo = {};
  if (manualCheck) { manualCheck = false; msg({ message: 'Ya tienes la última versión de Creatuchat (' + app.getVersion() + ').' }); }
});
autoUpdater.on('download-progress', (p) => { if (win) win.setProgressBar(p.percent / 100); estadoForzado({ progreso: p.percent, texto: 'Descargando la actualización… ' + Math.round(p.percent) + '%' }); });
// Cierra la app de verdad y lanza el instalador. WhatsApp Web puede vetar el cierre de la ventana (aviso de «salir de la página»),
// y entonces la app nunca se reinicia: se ignora ese veto y, si aun así sigue abierta, se destruyen las ventanas.
const instalarYSalir = () => {
  const { BrowserWindow } = require('electron');
  try { BrowserWindow.getAllWindows().forEach((w) => w.webContents.on('will-prevent-unload', (e) => e.preventDefault())); } catch {}
  logActualizador('INFO', ['instalando la actualización y cerrando']);
  autoUpdater.quitAndInstall(false, true); // forceRunAfter: vuelve a abrir la app al terminar de instalar
  setTimeout(() => { try { BrowserWindow.getAllWindows().forEach((w) => w.destroy()); } catch {} }, 3000);
};
autoUpdater.on('update-downloaded', async () => {
  if (win) win.setProgressBar(-1);
  if (forzando) { estadoForzado({ progreso: 100, texto: 'Instalando… Creatuchat se reiniciará solo.' }); setTimeout(instalarYSalir, 800); return; }
  const r = await msg({ message: 'La actualización está lista.', detail: 'Creatuchat se reiniciará para instalarla.', buttons: ['Reiniciar ahora', 'Al cerrar'], defaultId: 0, cancelId: 1 });
  if (r.response === 0) instalarYSalir();
});
autoUpdater.on('error', (e) => {
  if (win) win.setProgressBar(-1);
  if (forzando) estadoForzado({ error: true, texto: 'No se pudo actualizar: ' + ((e && e.message) || e) + '. Inténtalo de nuevo.' });
  if (manualCheck) { manualCheck = false; dialog.showErrorBox('No se pudo buscar actualizaciones', (e && e.message) || String(e)); }
});
// consulta GitHub Releases y devuelve la versión nueva ('' si no hay); se reutiliza el resultado durante 1 minuto
let ultimaConsulta = { t: 0, p: null };
const consultarActualizacion = () => {
  if (!app.isPackaged) return Promise.resolve('');
  if (ultimaConsulta.p && Date.now() - ultimaConsulta.t < 60000) return ultimaConsulta.p;
  ultimaConsulta.t = Date.now();
  ultimaConsulta.p = autoUpdater.checkForUpdates()
    .then((r) => { const v = r && r.isUpdateAvailable && r.updateInfo ? r.updateInfo.version : ''; updateInfo = v ? r.updateInfo : {}; return v; })
    .catch(() => '');
  return ultimaConsulta.p;
};
const buscarActualizaciones = (manual) => {
  if (!app.isPackaged) {
    if (manual) msg({ message: 'Las actualizaciones funcionan en la app instalada.', detail: 'Estás en modo desarrollo.' });
    return;
  }
  manualCheck = !!manual;
  autoUpdater.checkForUpdates().catch(() => {});
};

// tras escanear el QR, el preload pide recargar WhatsApp para inyectar la librería con la sesión ya iniciada
ipcMain.on('wa:reload', () => { if (win) win.webContents.reload(); });

// ---------- registro de usuarios y actualización obligatoria ----------
const MODAL_PRELOAD = path.join(__dirname, 'ventanas', 'modal-preload.js');
const PLATAFORMA = process.platform === 'darwin' ? 'mac' : 'windows';
const PRUEBA_MS = 15 * 86400000;
const hoyISO = () => new Date().toISOString().slice(0, 10);
// 'licencia' (vigente), 'prueba' (primeros 15 días) o 'ninguna' (versión gratuita: solo envío manual)
const estadoLicencia = () => {
  const l = store.wamLic || {};
  if (l.token && l.valid && (!l.until || l.until >= hoyISO())) return 'licencia';
  const t = store.wamTrial;
  return !t || !Number(t.start) || Date.now() < Number(t.start) + PRUEBA_MS ? 'prueba' : 'ninguna';
};
const idInstalacion = () => {
  if (!store.wamInstalacion) { store.wamInstalacion = crypto.randomUUID(); flushStore(); }
  return store.wamInstalacion;
};
const enviarRegistro = (datos) => post('registro-creatuchat', { instalacion: idInstalacion(), ...datos, version: app.getVersion(), plataforma: PLATAFORMA, licencia: estadoLicencia() });

let ventanaRegistro = null;
let registroListo = null;
ipcMain.handle('modal:info', () => ({ registro: store.wamRegistro || null, version: updateInfo.version || '', mac: MAC_SIN_FIRMA }));
ipcMain.on('modal:salir', () => app.quit());
const MOTIVOS_LIC = { token_no_encontrado: 'No encontramos esa licencia. Revisa el código.', numero_no_coincide: 'Esa licencia no está registrada para ese número de WhatsApp.', licencia_vencida: 'Esa licencia está vencida. Pide la renovación por WhatsApp.' };
const SOPORTE_TEL = '584122837925';
ipcMain.handle('registro:soporte', (_e, d) => {
  const quien = d && d.nombre ? ' Soy ' + String(d.nombre).slice(0, 60) + '.' : '';
  const num = d && d.numero ? ' Mi número de WhatsApp: +' + String(d.numero).replace(/\D/g, '') + '.' : '';
  shell.openExternal('https://wa.me/' + SOPORTE_TEL + '?text=' + encodeURIComponent('Hola, quiero solicitar una licencia de Creatuchat.' + quien + num));
});
ipcMain.handle('registro:enviar', async (_e, d) => {
  const datos = { nombre: String((d && d.nombre) || '').trim(), correo: String((d && d.correo) || '').trim().toLowerCase(), numero: String((d && d.numero) || '').replace(/\D/g, '') };
  const token = String((d && d.token) || '').trim();
  let lic = null; // con «Tengo licencia»: se valida antes de entrar y la app arranca ya con la licencia activa
  if (token) {
    const v = await post('licencia-whatsapp', { token, numero: datos.numero });
    if (v.error || !v.data) return { error: 'No se pudo verificar la licencia. Revisa tu conexión a internet e inténtalo de nuevo.' };
    if (v.status === 400) return { error: 'Escribe el código de tu licencia y tu número de WhatsApp.' };
    if (v.status !== 200 || !v.data.valida) return { error: MOTIVOS_LIC[v.data.motivo] || 'La licencia no es válida.' };
    lic = { token, valid: true, ia: v.data.ia === true, until: v.data.fecha_vencimiento || '', number: datos.numero, checkedAt: Date.now() };
  }
  const licPrevia = store.wamLic;
  if (lic) store.wamLic = lic; // así el registro ya reporta el estado «licencia»
  const r = await enviarRegistro(datos);
  if (r.error || !r.data || r.status !== 200 || !r.data.ok) {
    if (lic) store.wamLic = licPrevia;
    if (r.error || !r.data) return { error: 'No se pudo conectar con el servidor. Revisa tu conexión a internet e inténtalo de nuevo.' };
    return { error: r.data.error || 'No se pudo guardar el registro (error ' + r.status + ').' };
  }
  store.wamRegistro = { ...datos, fecha: new Date().toISOString() };
  flushStore();
  const f = registroListo; registroListo = null;
  if (f) f();
  return { ok: true };
});
// pide nombre, correo y número de WhatsApp antes de abrir WhatsApp; sin registrarse no se puede usar la app
const pedirRegistro = () => new Promise((resolve) => {
  registroListo = () => { const v = ventanaRegistro; ventanaRegistro = null; if (v && !v.isDestroyed()) v.destroy(); resolve(); };
  ventanaRegistro = new BrowserWindow({
    width: 460, height: 740, resizable: false, minimizable: false, maximizable: false, autoHideMenuBar: true, title: 'Creatuchat',
    icon: path.join(__dirname, 'build', 'icon.png'), backgroundColor: '#111b21',
    webPreferences: { preload: MODAL_PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  ventanaRegistro.setMenu(null);
  ventanaRegistro.on('closed', () => { if (registroListo) app.quit(); }); // cerrar sin registrarse = salir
  ventanaRegistro.loadFile(path.join(__dirname, 'ventanas', 'registro.html'));
});

// quien usa la versión gratuita (sin licencia vigente) debe actualizar cuando hay una versión nueva; con licencia es opcional
const exigirActualizacion = async () => {
  if (forzando || SELFTEST || !win || estadoLicencia() === 'licencia') return;
  const v = await consultarActualizacion();
  if (!v || forzando || !win) return;
  forzando = true;
  try { await win.loadURL('about:blank'); } catch {} // se detiene el panel: no puede seguir trabajando sin actualizar
  ventanaForzar = new BrowserWindow({
    parent: win, modal: true, width: 440, height: 440, resizable: false, minimizable: false, maximizable: false, autoHideMenuBar: true, title: 'Creatuchat',
    icon: path.join(__dirname, 'build', 'icon.png'), backgroundColor: '#111b21',
    webPreferences: { preload: MODAL_PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  ventanaForzar.setMenu(null);
  ventanaForzar.on('close', () => { if (forzando) app.quit(); }); // cerrar la ventana = salir
  ventanaForzar.loadFile(path.join(__dirname, 'ventanas', 'actualizar.html'));
};
ipcMain.handle('forzar:actualizar', async () => {
  if (MAC_SIN_FIRMA) { shell.openExternal('https://github.com/dirlant/creatuchat-desktop/releases/latest'); estadoForzado({ texto: 'Instala la versión nueva desde la descarga y vuelve a abrir Creatuchat.' }); return {}; }
  try { await autoUpdater.downloadUpdate(); return {}; } catch (e) { return { error: 'No se pudo descargar: ' + ((e && e.message) || e) }; }
});

// mensajes del panel (mismos nombres que en la extensión)
ipcMain.handle('bg:message', async (_e, m) => {
  switch (m && m.type) {
    case 'wam-license': return post('licencia-whatsapp', { token: m.token, numero: m.numero });
    case 'wam-notifs': return post('notificaciones-whatsapp', { token: m.token, numero: m.numero, ...(m.leida ? { leida: String(m.leida) } : {}) });
    case 'wam-ia': return post('ia-whatsapp', m.payload || {});
    case 'wam-update': return { status: 200, version: await consultarActualizacion() };
    case 'wam-badge': try { app.setBadgeCount(Math.min(m.count || 0, 99)); } catch {} return;
    case 'wam-open-sync': buscarActualizaciones(true); return;
    case 'wam-share': if (m.accion === 'whatsapp') compartirWhatsApp(); else { clipboard.writeText(LINK_COMPARTIR); } return { link: LINK_COMPARTIR };
    default: return;
  }
});

// ---------- ventana ----------
// compartir Creatuchat: el enlace lleva a la página de descarga
const LINK_COMPARTIR = 'https://creatuchat.vercel.app';
const TEXTO_COMPARTIR = 'Te recomiendo Creatuchat: envíos masivos y respuestas automáticas en WhatsApp. Descárgalo aquí: ' + LINK_COMPARTIR;
const copiarEnlace = () => {
  clipboard.writeText(LINK_COMPARTIR);
  return msg({ message: 'Enlace copiado al portapapeles.', detail: LINK_COMPARTIR + '\n\nPégalo en un chat, correo o red social para compartir Creatuchat.' });
};
const compartirWhatsApp = () => shell.openExternal('https://wa.me/?text=' + encodeURIComponent(TEXTO_COMPARTIR));
const crearMenu = () => {
  const toggle = () => win && win.webContents.send('toggle-panel');
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Creatuchat',
      submenu: [
        { label: 'Mostrar / ocultar panel', accelerator: 'CmdOrCtrl+Shift+P', click: toggle },
        { label: 'Buscar actualizaciones', click: () => buscarActualizaciones(true) },
        { label: 'Comunidad Creatuchat en WhatsApp', click: () => shell.openExternal('https://chat.whatsapp.com/LoEpBGHQy82CgluRUQz7mP?s=sh&p=a&iam=2') },
        { label: 'Compartir Creatuchat', submenu: [{ label: 'Copiar enlace de descarga', click: copiarEnlace }, { label: 'Compartir por WhatsApp', click: compartirWhatsApp }] },
        { type: 'separator' },
        { label: 'Recargar WhatsApp', accelerator: 'CmdOrCtrl+R', click: () => win && win.webContents.reload() },
        { label: 'Herramientas de desarrollo', accelerator: 'F12', click: () => win && win.webContents.toggleDevTools() },
        { type: 'separator' },
        { role: 'quit', label: 'Salir' },
      ],
    },
    { label: 'Edición', submenu: [{ role: 'undo', label: 'Deshacer' }, { role: 'redo', label: 'Rehacer' }, { type: 'separator' }, { role: 'cut', label: 'Cortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Pegar' }, { role: 'selectAll', label: 'Seleccionar todo' }] },
    { label: 'Ver', submenu: [{ role: 'resetZoom', label: 'Tamaño real' }, { role: 'zoomIn', label: 'Acercar' }, { role: 'zoomOut', label: 'Alejar' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Pantalla completa' }] },
  ]));
};

const crearVentana = () => {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Creatuchat',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#111b21',
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, // igual que la extensión: el panel vive en un mundo aislado y WhatsApp no ve su código
      nodeIntegration: false,
      sandbox: false, // el preload necesita leer los archivos de ext/
      partition: 'persist:whatsapp', // la sesión de WhatsApp queda guardada: el QR se escanea una sola vez
      spellcheck: false,
    },
  });
  win.webContents.setUserAgent(UA);
  win.webContents.session.setUserAgent(UA);

  // permisos: solo los que WhatsApp Web necesita, y solo para WhatsApp
  win.webContents.session.setPermissionRequestHandler((wc, permission, cb) => {
    const ok = new URL(wc.getURL()).hostname === 'web.whatsapp.com' && ['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission);
    cb(ok);
  });

  // los enlaces externos (de los chats) se abren en el navegador, no dentro de la app
  const externo = (url) => { try { const u = new URL(url); if (/^https?:$/.test(u.protocol)) shell.openExternal(url); } catch {} };
  win.webContents.setWindowOpenHandler(({ url }) => { externo(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).hostname !== 'web.whatsapp.com') { e.preventDefault(); externo(url); }
  });

  if (SELFTEST) {
    const ses = win.webContents.session;
    ses.webRequest.onErrorOccurred((d) => { if (netlog.length < 40) netlog.push('ERR ' + d.error + ' ' + d.url.slice(0, 120)); });
    ses.webRequest.onCompleted((d) => { if (d.statusCode >= 400 && netlog.length < 40) netlog.push(d.statusCode + ' ' + d.url.slice(0, 120)); });
    ses.webRequest.onBeforeRequest({ urls: ['wss://*/*', 'ws://*/*'] }, (d, cb) => { if (netlog.length < 40) netlog.push('WS ' + d.url.slice(0, 120)); cb({}); });
  }
  win.loadURL(WA_URL, { userAgent: UA });
  win.on('closed', () => { win = null; });
  return win;
};

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(async () => {
    loadStore();
    if (SELFTEST && process.argv.includes('--prueba-vencida')) store.wamTrial = { start: Date.now() - 20 * 86400000 }; // prueba de desarrollo: la prueba gratis ya terminó
    app.on('before-quit', flushStore);
    if (process.argv.includes('--probar-registro')) { // prueba de desarrollo: solo muestra el formulario de registro y lo captura
      pedirRegistro();
      await new Promise((r) => setTimeout(r, 2500));
      if (process.argv.includes('--con-licencia') && ventanaRegistro) { // además prueba «Tengo licencia» con un código falso: debe rechazarlo
        const wc = ventanaRegistro.webContents;
        await wc.executeJavaScript(`document.getElementById('nombre').value='Prueba';document.getElementById('correo').value='prueba@example.com';document.getElementById('numero').value='584120000000';document.getElementById('tl').click();document.getElementById('token').value='codigo-falso';document.getElementById('f').requestSubmit();`);
        await new Promise((r) => setTimeout(r, 4000));
        console.log('ERR_FORM=' + await wc.executeJavaScript(`document.getElementById('err').textContent`));
      }
      if (OUT && ventanaRegistro) fs.writeFileSync(OUT + '.png', (await ventanaRegistro.webContents.capturePage()).toPNG());
      return app.exit(0);
    }
    if (!SELFTEST && !store.wamRegistro) await pedirRegistro(); // sin registro no se abre la app
    crearMenu();
    crearVentana();
    if (SELFTEST) return selftest();
    if (store.wamRegistro) enviarRegistro(store.wamRegistro).catch(() => {}); // actualiza versión, estado de licencia y último uso
    setInterval(() => { if (store.wamRegistro) enviarRegistro(store.wamRegistro).catch(() => {}); }, 12 * 3600000);
    consultarActualizacion(); // al abrir la app: se verifica enseguida (el panel vuelve a preguntar cada hora)
    setTimeout(() => exigirActualizacion().catch(() => {}), 6000); // versión gratuita: actualización obligatoria
    setInterval(() => exigirActualizacion().catch(() => {}), 30 * 60000);
  });
  app.on('window-all-closed', () => app.quit());
}

// ---------- prueba automática (npm run selftest): comprueba que WhatsApp carga y que el panel se inyecta ----------
async function selftest() {
  const wc = win.webContents;
  const diag = {};
  const logs = [];
  wc.on('console-message', (_e, level, message, line, source) => { if (level >= 2 && logs.length < 40) logs.push(String(message).slice(0, 300) + ' @' + String(source).split('/').pop() + ':' + line); });
  wc.on('preload-error', (_e, p, err) => logs.push('PRELOAD-ERROR ' + err.message));
  diag.logs = logs;
  diag.red = netlog;
  await new Promise((r) => setTimeout(r, Number((process.argv.find((a) => a.startsWith('--wait=')) || '--wait=25').slice(7)) * 1000));
  for (let intento = 1; intento <= 4; intento++) {
    try {
      delete diag.error;
      Object.assign(diag, await wc.executeJavaScript(`({
        url: location.href,
        title: document.title,
        wpp: typeof window.WPP,
        wppReady: !!(window.WPP && window.WPP.isFullReady),
        panelEnDOM: !!document.getElementById('wam-root'),
        botonLateral: !!document.getElementById('creatuchat-fab'),
      })`));
      if (process.argv.includes('--simular-login')) { // comprueba la recarga automática: se simula la clave de sesión
        diag.antes = diag.wpp;
        await wc.executeJavaScript(`localStorage.setItem('ct-test', '1')`);
        await new Promise((r) => setTimeout(r, 12000));
        diag.despues = await wc.executeJavaScript(`typeof window.WPP`);
        await wc.executeJavaScript(`localStorage.removeItem('ct-test')`);
      }
      wc.send('toggle-panel');
      await new Promise((r) => setTimeout(r, 2500));
      if (process.argv.includes('--probar-prueba')) {
        diag.estado = await wc.executeJavaScript(`document.getElementById('wam-licstat').textContent`);
        await wc.executeJavaScript(`document.querySelector('#wam-source button[data-src="label"]').click()`);
        await new Promise((r) => setTimeout(r, 1500));
        diag.origenActivo = await wc.executeJavaScript(`document.querySelector('#wam-source button.on').dataset.src`);
        diag.pantallaLicencia = await wc.executeJavaScript(`!document.getElementById('wam-gate').hidden`);
      }
      diag.plan = await wc.executeJavaScript(`(() => { const e = document.getElementById('wam-plan'); if (!e) return null; const r = e.getBoundingClientRect(); return { texto: e.textContent, clase: e.className, oculto: e.hidden, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
      diag.menu = Menu.getApplicationMenu().items.map((m) => m.label + ': ' + m.submenu.items.filter((i) => i.type !== 'separator').map((i) => i.label + (i.submenu ? ' [' + i.submenu.items.map((x) => x.label).join(' | ') + ']' : '')).join(' | '));
      if (process.argv.includes('--probar-compartir')) {
        await clipboard.writeText('');
        Menu.getApplicationMenu().items[0].submenu.items.find((i) => i.label === 'Compartir Creatuchat').submenu.items[0].click();
        diag.portapapeles = await clipboard.readText();
      }
      if (process.argv.includes('--probar-compartir')) {
        diag.cabecera = await wc.executeJavaScript(`(() => { const r = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; }; const p = document.getElementById('wam-panel').getBoundingClientRect(); return { panel: [Math.round(p.x), Math.round(p.width)], share: r('wam-share'), bell: r('wam-bell'), dl: r('wam-dl'), about: r('wam-about'), close: r('wam-close') }; })()`);
        await wc.executeJavaScript(`document.getElementById('wam-share').click()`);
        diag.compartirAbierto = await wc.executeJavaScript(`(() => { const e = document.getElementById('wam-sharebox'); const b = e.getBoundingClientRect(); return { oculto: e.hidden, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; })()`);
        await wc.executeJavaScript(`document.getElementById('wam-sharecopy').click()`);
        await new Promise((r) => setTimeout(r, 500));
        diag.portapapelesPanel = await clipboard.readText();
        diag.textoBoton = await wc.executeJavaScript(`document.getElementById('wam-sharecopy').textContent`);
      }
      diag.panelVisible = await wc.executeJavaScript(`(() => { const p = document.getElementById('wam-panel'); return !!p && !p.hidden; })()`);
      diag.licenciaVisible = await wc.executeJavaScript(`(() => { const g = document.getElementById('wam-gate'); return !!g && !g.hidden; })()`);
      const img = await wc.capturePage();
      if (OUT) fs.writeFileSync(OUT + '.png', img.toPNG());
      break;
    } catch (e) { diag.error = e.message; await new Promise((r) => setTimeout(r, 4000)); }
  }
  if (OUT) fs.writeFileSync(OUT + '.json', JSON.stringify(diag, null, 2));
  console.log(JSON.stringify(diag));
  app.exit(0);
}
