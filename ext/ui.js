// Panel flotante dentro de WhatsApp Web. Se comunica con bridge.js (mundo MAIN) vía postMessage.
(() => {
  if (window.__wamLoaded) return;
  window.__wamLoaded = true;

  const TAG = 'WAM';
  const $ = (s, r = document) => r.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const rndInt = (a, b) => Math.round(rnd(a, b));

  // ---------- puente ----------
  let seq = 0;
  const pending = new Map();
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || m.tag !== TAG || m.dir !== 'res') return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.ok ? p.resolve(m.data) : p.reject(new Error(m.data));
  });
  // Cualquier promesa rechazada sin manejar queda registrada en la pestaña Registro (en vez de ensuciar la consola).
  // «Extension context invalidated» = la extensión se recargó/actualizó con esta página abierta: basta con recargar la página.
  window.addEventListener('unhandledrejection', (e) => {
    e.preventDefault();
    const r = e.reason;
    const msg = String((r && r.message) || r || 'error desconocido');
    const texto = /Extension context invalidated/i.test(msg)
      ? 'La extensión se recargó o actualizó con esta página abierta: recarga WhatsApp Web (Ctrl+Shift+R).'
      : 'Error interno: ' + msg + (r && r.stack ? ' · ' + String(r.stack).split(String.fromCharCode(10)).slice(1, 2).join('').trim() : '');
    try { log(texto, 'err'); } catch {}
  });
  const call = (action, payload) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      window.postMessage({ tag: TAG, dir: 'req', id, action, payload }, '*');
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error('Tiempo de espera agotado'));
      }, 60000);
    });

  // ---------- configuración ----------
  const PRESETS = {
    seguro: { minDelay: 25, maxDelay: 60, batchMin: 15, batchMax: 25, pauseMin: 8, pauseMax: 15, dailyLimit: 150 },
    normal: { minDelay: 12, maxDelay: 30, batchMin: 25, batchMax: 40, pauseMin: 5, pauseMax: 10, dailyLimit: 300 },
    rapido: { minDelay: 5, maxDelay: 12, batchMin: 40, batchMax: 60, pauseMin: 3, pauseMax: 6, dailyLimit: 600 },
  };
  // mensajes de ejemplo (regestión); la persona puede editarlos, borrarlos y crear todos los que quiera
  const EXAMPLE_MSGS = [
    'Holaa bella, pudiste revisar la propuesta que te envié?',
    'Holaa bella, se me habilitó un cupo para esta semana, sigues interesada?',
    'Holaa bella, aún sigues interesada en el servicio?',
    'Holaa bella, quedé pendiente de tu respuesta sobre la propuesta, qué te pareció?',
    'Holaa bella, estoy por abrir cupos nuevos para una nueva promoción, quisieras más información?',
    'Holaa bella, cómo estás? Quería saber si lograste ver la información que te mandé.',
    'Holaa bella, justo me quedó un espacio libre, quieres que te lo reserve?',
    'Holaa bella, qué te pareció la propuesta? Si quieres te la explico por aquí.',
    'Holaa bella, sigues pensando en el servicio o prefieres que lo dejemos para más adelante?',
    'Holaa bella, no quiero que te quedes sin tu cupo, lo retomamos esta semana?',
  ];
  const OLD_DEFAULT_MSG = 'Hola {nombre}, {¿cómo estás?|¿qué tal?}';
  const DEFAULTS = {
    ...PRESETS.normal,
    typing: true,
    jitter: true,
    maxErrors: 5,
    auto: true,
    warmup: true,
    skip72: false,
    hoursOn: true,
    hourFrom: 8,
    hourTo: 20,
    source: 'numeros',
    nums: '',
    ia: { on: false, mode: 'auto', scope: 'etiquetas', modos: { etiquetas: true, palabras: false, todos: false, nuevos: false, noLeidos: true }, noLeidosMig: true, pasos: {}, labels: [], instrucciones: '', instrLista: [], maxDia: 100, horas: 0, instrAplicadas: '', horarioOn: true, inicio: '08:00', cierre: '20:00', palabras: '', kwExtra: false, consent: false },
    messages: [...EXAMPLE_MSGS],
    kw: { on: false, palabras: '', pasos: {} },
  };
  let cfg = { ...DEFAULTS };
  // los mensajes se guardan en el almacenamiento de la extensión y también en localStorage (copia de respaldo)
  const save = () => {
    chrome.storage.local.set({ wamCfg: cfg });
    try { localStorage.setItem('wam_messages', JSON.stringify(cfg.messages)); } catch {}
  };

  // ---------- estado ----------
  let recipients = []; // {id, name}
  let data = { labels: [] };
  let run = { state: 'idle', sent: 0, failed: 0, stop: false, paused: false };

  // ---------- UI ----------
  const root = document.createElement('div');
  root.id = 'wam-root';
  root.innerHTML = `
  <div id="wam-panel" hidden>
    <div class="wam-head"><img id="wam-logo" class="wam-lt" alt=""><img id="wam-logo-d" class="wam-dk" alt=""><div class="wam-title" title="Envíos masivos"><img id="wam-word" class="wam-wd wam-lt" alt="Creatuchat"><img id="wam-word-d" class="wam-wd wam-dk" alt="Creatuchat"></div><button id="wam-share" class="wam-bell" title="Compartir Creatuchat" aria-label="Compartir"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg></button><button id="wam-bell" class="wam-bell" title="Avisos"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><b id="wam-avibadge" class="wam-badge" hidden></b></button><button id="wam-dl" class="wam-aboutbtn wam-reflic" title="Actualizar: busca una versión nueva y revisa tu licencia y permisos">Actualizar</button><button id="wam-about" class="wam-aboutbtn" title="Estado y licencia">Acerca</button><button id="wam-close" title="Cerrar">×</button></div>
    <button id="wam-plan" class="wam-plan" type="button" title="Tu plan actual: toca para ver o activar una licencia"><b id="wam-plan-nom"></b><span id="wam-plan-det"></span></button>
    <div id="wam-avibox" hidden>
      <div class="wam-avihead"><b>Avisos</b></div>
      <div class="wam-sum"><span id="wam-avinfo">Sin avisos.</span>
        <span><a id="wam-avrefresh">Actualizar</a> · <a id="wam-avreadall">Marcar todos como leídos</a></span></div>
      <div id="wam-avlist"></div>
    </div>
    <div id="wam-sharebox" hidden>
      <b>Compartir Creatuchat</b>
      <button id="wam-sharecopy" class="wam-btn">Copiar enlace</button>
      <button id="wam-sharewa" class="wam-btn alt">Compartir por WhatsApp</button>
    </div>
    <div id="wam-aboutbox" hidden>
      <div class="wam-aboutrow"><span>Conexión</span><span id="wam-conn">…</span></div>
      <div class="wam-aboutrow"><span>Licencia</span><span id="wam-licstat"></span></div>
      <div class="wam-aboutrow"><span>Número de WhatsApp</span><b id="wam-aboutnum">…</b></div>
      <div class="wam-aboutrow"><span>Versión</span><b id="wam-aboutver"></b></div>
      <div class="wam-aboutrow"><span>Comunidad</span><a href="https://chat.whatsapp.com/LoEpBGHQy82CgluRUQz7mP?s=sh&amp;p=a&amp;iam=2" target="_blank" rel="noopener noreferrer">Grupo de WhatsApp</a></div>
      <button id="wam-changelic" class="wam-btn alt">Cambiar licencia</button>
    </div>

    <div id="wam-reco" hidden>
      <div class="wam-card">
        <b>Recomendaciones de envío</b>
        <p class="wam-hint">Creatuchat no te limita: tú decides cuánto y cuándo enviar. Estas pautas reducen el riesgo de que WhatsApp bloquee tu número.</p>
        <ul class="wam-hint" style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px">
          <li><b>Calienta el número:</b> si es nuevo o casi no envía, empieza con unos 30 mensajes al día y sube de a poco (60, 100, 150).</li>
          <li><b>Pocos al día:</b> evita ráfagas grandes. Menos de 150–200 mensajes diarios es lo más seguro.</li>
          <li><b>Deja los tiempos aleatorios:</b> las pausas y los intervalos variables parecen más humanos que un ritmo fijo.</li>
          <li><b>Horario de día:</b> envía entre las 8:00 y las 20:00, no de madrugada.</li>
          <li><b>Escribe a quien te conoce:</b> contactos que te guardaron o que te escribieron antes. Los desconocidos reportan más.</li>
          <li><b>Varía el mensaje:</b> usa varios textos y variables como {nombre}; el mismo texto a todos es la señal más clara de spam.</li>
          <li><b>Respeta las bajas:</b> si alguien pide no recibir más, no le escribas otra vez.</li>
          <li><b>Evita las conversaciones recientes:</b> activa «Limitar conversaciones de 72 horas» para no repetir a quien ya habló contigo.</li>
          <li><b>Si empiezan los errores o bloqueos:</b> para y retoma otro día con menos volumen.</li>
        </ul>
        <p class="wam-hint">El uso de WhatsApp para envíos masivos va contra sus términos y siempre existe riesgo de bloqueo, aunque sigas estas pautas.</p>
        <button id="wam-reco-close" class="wam-btn">Entendido</button>
      </div>
    </div>

    <div id="wam-gate">
      <div class="wam-card">
        <img id="wam-biglogo" alt="Creatuchat">
        <b>Activar licencia</b>
        <input id="wam-token" placeholder="Token de licencia" autocomplete="off">
        <p class="wam-hint">Número de WhatsApp detectado: <b id="wam-num">…</b></p>
        <button id="wam-activate" class="wam-btn">Activar</button>
        <button id="wam-gate-close" class="wam-btn alt" hidden>Cerrar</button>
        <div id="wam-gate-msg" class="wam-notice">Ingresa el token de tu licencia.</div>
        <a id="wam-support" class="wam-btn alt" href="#" target="_blank" rel="noopener noreferrer">Solicitar licencia por WhatsApp</a>
        <p class="wam-hint">Soporte por WhatsApp: <b>+58 412-2837925</b></p>
        <div id="wam-gate-detail" class="wam-hint"></div>
      </div>
    </div>

    <div id="wam-avbar" class="wam-avbar" hidden></div>
    <div id="wam-comu" class="wam-comu" hidden>
      <div><b>Únete a la comunidad Creatuchat</b><span>Consejos de uso, novedades y soporte en un grupo de WhatsApp.</span></div>
      <a class="wam-btn" href="https://chat.whatsapp.com/LoEpBGHQy82CgluRUQz7mP?s=sh&amp;p=a&amp;iam=2" target="_blank" rel="noopener noreferrer">Unirme</a>
      <button id="wam-comu-x" title="Ocultar esta invitación" aria-label="Ocultar">×</button>
    </div>

    <div class="wam-tabbar wam-seg">
      <button data-tab="auto" class="on">Envío Automático</button>
      <button data-tab="ia">Envío con IA</button>
    </div>
    <div class="wam-subbar wam-seg" id="wam-iasubbar" hidden>
      <button data-isub="cfg" class="on">Configuración</button>
      <button data-isub="tr">Entrenamientos</button>
      <button data-isub="met">Métricas</button>
    </div>
    <div class="wam-subbar wam-seg" id="wam-subbar">
      <button data-sub="env" class="on">Envío</button>
      <button data-sub="msg">Mensajes</button>
      <button data-sub="kw">Palabras clave</button>
      <button data-sub="met">Métricas</button>
    </div>

    <div class="wam-body" data-body="env">
      <div id="wam-resume" class="wam-card wam-resume" hidden>
        <b>Envío pendiente</b>
        <div id="wam-resume-info" class="wam-hint"></div>
        <div class="wam-row">
          <button id="wam-resume-go" class="wam-btn">Reanudar</button>
          <button id="wam-resume-drop" class="wam-btn alt danger">Descartar</button>
        </div>
      </div>
      <h4>Destinatarios</h4>
      <div class="wam-card">
        <div class="wam-seg" id="wam-source">
          <button data-src="numeros" title="Por número (manual)">Manual</button>
          <button data-src="label" class="on">Por etiqueta</button>
          <button data-src="excel">Por Excel</button>
        </div>
        <div id="wam-pane-label">
          <div id="wam-llist" class="wam-list"></div>
          <div id="wam-lblsum" class="wam-hint"></div>
          <button id="wam-lbldl" class="wam-btn alt" type="button" title="Descarga un Excel con los contactos de las etiquetas marcadas, para subirlo luego en «Por Excel»">⬇ Descargar contactos (Excel)</button>
          <div id="wam-lbldlmsg" class="wam-hint"></div>
        </div>
        <div id="wam-pane-numeros" hidden>
          <p class="wam-hint"><b>Por número (manual).</b> Escribe el número completo, con código de país (ej: 56912345678), o varios separados por comas («,»).</p>
          <textarea id="wam-nums" rows="3" placeholder="Ej: 56912345678, 573001234567, 5491122334455"></textarea>
          <div id="wam-nsum" class="wam-notice"></div>
        </div>
        <div id="wam-pane-excel" hidden>
          <p class="wam-hint">Sube un Excel (.xlsx, .xls o .csv) con una columna de nombre y otra de teléfono (con el código de país, ej: 56912345678). Las demás columnas sirven para personalizar el mensaje.</p>
          <button id="wam-tpl" class="wam-btn alt">Descargar formato de ejemplo</button>
          <label class="wam-file"><input type="file" id="wam-file" accept=".xlsx,.xls,.csv"><span id="wam-filename">Elegir archivo…</span></label>
          <div id="wam-xmap" hidden>
            <label>Columna de nombre <select id="wam-colname"></select></label>
            <label>Columna de teléfono <select id="wam-colphone"></select></label>
            <div id="wam-xsum" class="wam-notice"></div>
          </div>
        </div>
        <div class="wam-sum"><span id="wam-count">0 contactos</span>
          <span><a id="wam-refresh" title="Recargar etiquetas">Actualizar</a> · <a id="wam-clear">Vaciar</a></span></div>
        <div id="wam-rlist" class="wam-list small"></div>
      </div>

      <div class="wam-card">
        <label class="wam-sw"><span>Limitar conversaciones de 72 horas<small>Salta a quien ya tenga una conversación con mensajes en las últimas 72 horas.</small></span><input type="checkbox" id="skip72"><i></i></label>
        <a id="wam-reco-open" class="wam-hint" href="#" style="display:block;margin-top:8px">Ver recomendaciones de envío</a>
      </div>
      <h4>Velocidad</h4>
      <div class="wam-card">
        <div class="wam-seg" id="wam-presets">
          <button data-p="seguro">Seguro</button><button data-p="normal">Normal</button><button data-p="rapido">Rápido</button>
        </div>
        <label class="wam-sw"><span>Tiempos aleatorios seguros</span><input type="checkbox" id="auto"><i></i></label>
        <label class="wam-sw"><span>Simular "escribiendo…"</span><input type="checkbox" id="typing"><i></i></label>
        <label class="wam-sw"><span>Variación humana</span><input type="checkbox" id="jitter"><i></i></label>
        <label class="wam-sw"><span>Calentamiento gradual<small>Recomendación: solo avisa, no bloquea.</small></span><input type="checkbox" id="warmup"><i></i></label>
        <label class="wam-sw"><span>Horario recomendado<small>Solo avisa si envías fuera de horario.</small></span><input type="checkbox" id="hoursOn"><i></i></label>
        <details>
          <summary>Ajustes avanzados</summary>
          <label>Intervalo (seg) <span><input type="number" id="minDelay" min="1"> – <input type="number" id="maxDelay" min="1"></span></label>
          <label>Pausa cada (mensajes) <span><input type="number" id="batchMin" min="1"> – <input type="number" id="batchMax" min="1"></span></label>
          <label>Duración pausa (min) <span><input type="number" id="pauseMin" min="1"> – <input type="number" id="pauseMax" min="1"></span></label>
          <label>Horario permitido (hora) <span><input type="number" id="hourFrom" min="0" max="23"> – <input type="number" id="hourTo" min="1" max="24"></span></label>
          <label>Límite diario recomendado <span><input type="number" id="dailyLimit" min="1"></span></label>
          <label>Parar tras errores seguidos <span><input type="number" id="maxErrors" min="1"></span></label>
        </details>
      </div>

      <h4>Progreso</h4>
      <div class="wam-card">
        <div id="wam-stats">Listo.</div>
        <div class="wam-bar"><div id="wam-barfill"></div></div>
        <div id="wam-log"></div>
      </div>

    </div>

    <div class="wam-body" data-body="met" hidden>
      <h4>Métricas · Resumen</h4>
      <div class="wam-card">
        <div class="wam-kpis">
          <div><b id="k-today">0</b><span>Enviados hoy</span></div>
          <div><b id="k-total">0</b><span>Enviados en total</span></div>
          <div><b id="k-fail">0</b><span>Fallidos</span></div>
          <div><b id="k-rate">–</b><span>Éxito</span></div>
          <div><b id="k-gap">–</b><span>Intervalo típico</span></div>
          <div><b id="k-hour">–</b><span>Por hora</span></div>
        </div>
      </div>
      <h4>Últimos 7 días</h4>
      <div class="wam-card"><div id="wam-chart" class="wam-chart"></div></div>
      <h4>Uso por mensaje</h4>
      <div class="wam-card" id="wam-bymsg"></div>
      <h4>Historial reciente</h4>
      <div class="wam-card">
        <div id="wam-hist" class="wam-list small"></div>
        <button id="wam-clearmet" class="wam-btn alt danger">Borrar métricas</button>
      </div>
    </div>

    <div class="wam-body" data-body="msg" hidden>
      <h4>Mensajes</h4>
      <div class="wam-card">
        <div id="wam-msgs"></div>
        <button id="wam-addmsg" class="wam-btn alt">+ Agregar otro mensaje</button>
        <div class="wam-hint">Variables disponibles (toca una para insertarla):</div>
        <div id="wam-vars" class="wam-vars"></div>
        <button id="wam-examples" class="wam-btn alt">Cargar mensajes de ejemplo</button>
        <p class="wam-hint">Crea todos los mensajes que quieras: cada envío elige uno al azar. <code>{Hola|Buenas}</code> = variante al azar.</p>
        <div class="wam-prev" id="wam-prev"></div>
      </div>
    </div>

    <div class="wam-body" data-body="kw" hidden>
      <h4>Respuestas por palabra clave</h4>
      <div class="wam-card">
        <div id="wam-kwstatus" class="wam-hint">Apagado: no responde a palabras clave.</div>
        <p class="wam-hint">Sin IA: cuando un cliente te escribe una de estas palabras, se le envían automáticamente los pasos que definas (textos o imágenes), uno tras otro. Cada palabra tiene sus propios pasos. Solo puede funcionar esto o la IA, no las dos a la vez.</p>
        <div id="wam-kwslot-kw"></div>
      </div>
    </div>

    <div id="wam-iahead" class="wam-iahead" hidden>
      <div id="wam-iawarn" class="wam-notice bad" hidden></div>
      <div id="wam-iastatus" class="wam-hint">IA apagada.</div>
    </div>

    <div class="wam-body" data-body="iacfg" hidden>
      <h4>Configuración</h4>
      <div class="wam-card">

        <p class="wam-hint">La IA responde sola y enseguida (unos 3 segundos), respetando el horario y el límite diario. Las pausas largas son solo para los envíos masivos.</p>

        <div class="wam-hint"><b>Modalidades</b> (activa una o varias)</div>
        <div id="wam-iamodos">
          <label class="wam-sw"><span>Por etiquetas<small>Chats con las etiquetas que elijas más abajo.</small></span><input type="checkbox" data-modo="etiquetas"><i></i></label>
          <label class="wam-sw"><span>Por palabras claves<small>Cuando un mensaje entrante contenga alguna palabra clave.</small></span><input type="checkbox" data-modo="palabras"><i></i></label>
          <label class="wam-sw"><span>Para todos los chats<small>Cualquier chat individual con respuesta pendiente.</small></span><input type="checkbox" data-modo="todos"><i></i></label>
          <label class="wam-sw"><span>Conversaciones nuevas<small>Chats donde el negocio todavía no ha escrito.</small></span><input type="checkbox" data-modo="nuevos"><i></i></label>
          <label class="wam-sw"><span>Solo no leídos<small>Salta los chats que ya abriste y respondiste: solo atiende los que tienen mensajes sin leer.</small></span><input type="checkbox" data-modo="noLeidos"><i></i></label>
        </div>
        <p class="wam-hint" id="wam-iamodohint"></p>
        <div id="wam-kwslot-ia">
        <div id="wam-iakwbox">
          <div class="wam-hint"><b id="wam-kwtitle">Palabras claves para activar al asistente</b></div>
          <div id="wam-kwchips" class="wam-chips"><input id="iaKwInput" placeholder="Escribe una palabra y pulsa Enter" autocomplete="off" maxlength="60"></div>
          <div id="wam-iapasos">
            <p class="wam-hint" id="wam-iapasos-vacio"><b>Pasos de cada palabra clave:</b> agrega una palabra arriba (o toca una que ya tengas) para decidir qué se envía primero —textos o imágenes— cuando un cliente la escriba, antes de que la IA empiece a responder.</p>
            <div id="wam-iapasos-cuerpo" hidden>
            <div class="wam-hint"><b id="wam-iapasos-tit">Pasos</b></div>
            <div class="wam-hint">Cada paso puede ser un <b>texto</b>, una <b>imagen</b> (con un texto opcional) o un <b>audio</b>.</div>
            <label class="wam-sw"><span>Enviar estos pasos primero<small id="wam-kwsw-small">Cuando el cliente escriba esta palabra, se mandan en orden estos primeros pasos; solo después la IA empieza a responder.</small></span><input type="checkbox" id="iaPasosOn"><i></i></label>
            <div id="wam-iapasos-lista"></div>
            <div class="wam-row"><button id="wam-iapaso-add" class="wam-btn alt">+ Agregar paso</button><button id="wam-iapaso-def" class="wam-btn alt">Pasos por defecto</button></div>
            <p class="wam-hint">Puedes usar <code>{nombre}</code> (nombre del contacto) y <code>{palabra}</code> (la palabra clave detectada), también en el texto que acompaña a una imagen. Las imágenes se reducen automáticamente para que se envíen rápido.</p>
            </div>
          </div>
          <details class="wam-more"><summary>Más información</summary>
            <p class="wam-hint" id="wam-kwmore-p">Escribe una palabra o frase y pulsa <b>Enter</b> para agregarla; toca la × para quitarla; <b>toca una palabra</b> para configurar sus pasos (⚡ = tiene pasos activos). No distingue mayúsculas, minúsculas ni tildes («PRECIO», «Precio» y «precio» son lo mismo), y detecta la palabra aunque lleve más letras al final: «precio» también encuentra «precios». Desde que se activa en un chat, el asistente sigue la conversación aunque el cliente ya no use la palabra.</p>
          </details>
        </div>
        </div>
        <details class="wam-more"><summary>Más información</summary>
          <p class="wam-hint">Al activarla busca los chats y, si falta tu respuesta (el último mensaje es del cliente), continúa la conversación, leído o no. Solo chats individuales (no grupos). Si una persona del equipo responde en un chat, la IA se aparta de ese chat 24 horas.</p>
        </details>

        <div id="wam-ialabels-box">
          <div class="wam-hint"><b>Etiquetas que usará la IA</b> (elige al menos una)</div>
          <div id="wam-ialabels" class="wam-list"></div>
        </div>

        <div class="wam-hint" style="margin-top:10px"><b>Horario de trabajo</b></div>
        <label class="wam-sw"><span>Responder solo dentro del horario</span><input type="checkbox" id="iaHorarioOn"><i></i></label>
        <label>Hora de inicio <span><input type="time" id="iaInicio"></span></label>
        <label>Hora de cierre <span><input type="time" id="iaCierre"></span></label>
        <p class="wam-hint" id="wam-iahorario"></p>
        <button id="wam-ianow" class="wam-btn alt">Revisar ahora</button>
        <button id="wam-iareset" class="wam-btn alt danger">Borrar memoria de la IA (empezar de cero)</button>
        <p class="wam-hint">Borrar la memoria quita lo que la IA recuerda: qué chats ya atendió, cuáles tenía en atención, a quién ya le envió los pasos y la lista «Necesitan a una persona». Tu configuración (palabras, pasos, etiquetas, entrenamiento, horario) se conserva.</p>
      </div>
    </div>

    <div class="wam-body" data-body="iatr" hidden>
      <h4>Entrenamiento de la IA</h4>
      <div class="wam-card">
        <p class="wam-hint">Escribe una instrucción por cada punto: qué vendes o qué servicio das, tu tono, precios y horarios, y qué NO debe hacer. La IA las sigue en orden y solo usa esta información.</p>
        <div id="iaInstrList" class="wam-ilist"></div>
        <button id="iaInstrAdd" class="wam-btn alt" type="button">＋ Agregar instrucción</button>
        <div id="iaInstrCount" class="wam-hint"></div>
        <div class="wam-hint">Ideas rápidas (toca para agregar):</div>
        <div id="iaInstrIdeas" class="wam-ideas"></div>
        <div id="wam-iatrain" class="wam-notice" hidden>Tienes cambios sin aplicar. La IA sigue respondiendo con el entrenamiento anterior hasta que pulses «Reiniciar IA».</div>
        <button id="wam-iaupdate" class="wam-btn" disabled>Reiniciar IA</button>
      </div>
      <h4>Probar respuestas</h4>
      <div class="wam-card">
        <p class="wam-hint">Escribe como si fueras un cliente y mira cómo contestaría la IA. Usa el texto de arriba tal como está, aunque aún no hayas pulsado «Reiniciar IA». No envía nada por WhatsApp (cuenta en tu límite diario de consultas de IA).</p>
        <div class="wam-phone">
          <div class="wam-phone-top"><span class="wam-av">C</span><div><b>Cliente de prueba</b><small id="wam-pvst">en línea</small></div></div>
          <div id="wam-pv" class="wam-pv"></div>
        </div>
        <div class="wam-pvrow"><input id="wam-pvin" placeholder="Mensaje del cliente…" maxlength="500"><button id="wam-pvgo" class="wam-btn">Probar</button></div>
        <button id="wam-pvclr" class="wam-btn alt">Limpiar conversación de prueba</button>
      </div>
    </div>

    <div class="wam-body" data-body="iamet" hidden>
      <h4>Métricas · Resumen</h4>
      <div class="wam-card">
        <div class="wam-kpis">
          <div><b id="ik-state">–</b><span>Estado</span></div>
          <div><b id="ik-today">0</b><span>Respuestas hoy</span></div>
          <div><b id="ik-total">0</b><span>Respuestas en total</span></div>
          <div><b id="ik-steps">0</b><span>Pasos enviados hoy</span></div>
          <div><b id="ik-chats">0</b><span>Chats en atención</span></div>
          <div><b id="ik-human">0</b><span>Necesitan persona</span></div>
        </div>
      </div>
      <h4>Necesitan a una persona</h4>
      <div class="wam-card"><div id="wam-iahuman" class="wam-list small">Ninguno.</div></div>
    </div>

    <div id="wam-foot-bulk" class="wam-foot">
      <div id="wam-hint-bulk" class="wam-notice bad wam-span" hidden>La IA está en marcha: el envío masivo está bloqueado. Pausa la IA (pestaña IA) para usarlo. Solo puede funcionar una de las dos a la vez.</div>
      <button id="wam-start" class="wam-btn big">INICIAR ENVÍO</button>
      <button id="wam-pause" class="wam-btn alt">Pausar</button>
      <button id="wam-stop" class="wam-btn alt danger">Detener</button>
    </div>
    <div id="wam-foot-kw" class="wam-foot" hidden>
      <button id="wam-kwstart" class="wam-btn">Iniciar</button>
      <button id="wam-kwpause" class="wam-btn alt" disabled>Pausar</button>
    </div>
    <div id="wam-foot-ia" class="wam-foot" hidden>
      <div id="wam-hint-ia" class="wam-notice bad wam-span" hidden>Hay un envío masivo en curso: la IA no puede iniciarse hasta que termine o lo detengas. Solo puede funcionar una de las dos a la vez.</div>
      <button id="wam-iastart" class="wam-btn">Iniciar IA</button>
      <button id="wam-iapause" class="wam-btn alt" disabled>Pausar IA</button>
    </div>
  </div>`;
  document.documentElement.appendChild(root);

  const panel = $('#wam-panel');
  $('#wam-logo').src = chrome.runtime.getURL('icons/mark.png');
  $('#wam-biglogo').src = chrome.runtime.getURL('icons/logo.png');
  $('#wam-word').src = chrome.runtime.getURL('icons/wordmark.png');
  $('#wam-logo-d').src = chrome.runtime.getURL('icons/mark-dark.png');
  $('#wam-word-d').src = chrome.runtime.getURL('icons/wordmark-dark.png');
  $('#wam-close').onclick = () => (panel.hidden = true);
  $('#wam-aboutver').textContent = chrome.runtime.getManifest().version;
  // un solo desplegable abierto a la vez: avisos (campanita) o "Acerca"
  const abrirAvisos = () => { $('#wam-aboutbox').hidden = true; $('#wam-avibox').hidden = false; renderNotifs(); fetchNotifs(true); };
  // revisa de nuevo la licencia y los permisos (IA incluida) sin recargar la página
  // «Actualizar»: abre la actualización de la app (en la extensión, la página para bajar los archivos nuevos desde GitHub)
  // y, de paso, vuelve a revisar la licencia y los permisos (por ejemplo, si te habilitaron la IA)
  $('#wam-dl').onclick = async () => {
    try { chrome.runtime.sendMessage({ type: 'wam-open-sync' }); } catch { log('Recarga esta página (Ctrl+Shift+R) para usar Actualizar.', 'err'); }
    const ia0 = !!(lic.valid && lic.ia);
    let ok = false;
    try { ok = await checkLicense(); } catch {}
    try { await checkUpdate(); } catch {}
    const ia1 = !!(lic.valid && lic.ia);
    const msg = !lic.token ? 'Sin licencia: ingresa tu token.' : !ok ? (lic.reason || 'Licencia no válida.') : 'Licencia al día hasta ' + lic.until + ' · IA ' + (ia1 ? 'habilitada' : 'no incluida') + (ia1 !== ia0 ? ' (cambió)' : '') + (nueva ? ' · NUEVA ACTUALIZACIÓN ' + nueva + ': usa el botón Sincronizar' : '');
    log('Actualizado: ' + msg, ok ? 'ok' : 'err');
    setStats(msg);
  };
  $('#wam-share').onclick = () => { $('#wam-aboutbox').hidden = true; $('#wam-avibox').hidden = true; $('#wam-sharebox').hidden = !$('#wam-sharebox').hidden; };
  $('#wam-about').onclick = () => { const b = $('#wam-aboutbox'); $('#wam-sharebox').hidden = true; $('#wam-avibox').hidden = true; b.hidden = !b.hidden; };
  $('#wam-bell').onclick = () => { if ($('#wam-avibox').hidden) abrirAvisos(); else $('#wam-avibox').hidden = true; };
  panel.addEventListener('click', (e) => {
    if (!e.target.closest('#wam-aboutbox, #wam-about')) $('#wam-aboutbox').hidden = true;
    if (!e.target.closest('#wam-sharebox, #wam-share')) $('#wam-sharebox').hidden = true;
    if (!e.target.closest('#wam-avibox, #wam-bell, #wam-avbar')) $('#wam-avibox').hidden = true;
  });
  // dos secciones (Envío Automático / Envío con IA); la primera tiene pestañas internas: Envío, Mensajes y Métricas
  let wamSub = 'env'; // pestaña interna activa del envío automático
  let wamIaSub = 'cfg'; // pestaña interna activa del envío con IA: cfg | tr | met
  let wamSec = 'auto';
  const showView = () => {
    const enIa = wamSec === 'ia';
    const view = enIa ? 'ia' + wamIaSub : wamSub;
    panel.querySelectorAll('.wam-tabbar button').forEach((x) => x.classList.toggle('on', x.dataset.tab === wamSec));
    panel.querySelectorAll('#wam-subbar button').forEach((x) => x.classList.toggle('on', x.dataset.sub === wamSub));
    panel.querySelectorAll('#wam-iasubbar button').forEach((x) => x.classList.toggle('on', x.dataset.isub === wamIaSub));
    $('#wam-subbar').hidden = enIa;
    $('#wam-iasubbar').hidden = !enIa;
    $('#wam-iahead').hidden = !enIa;
    panel.querySelectorAll('[data-body]').forEach((d) => (d.hidden = d.dataset.body !== view));
    if (view === 'met') renderMetrics();
    if (view === 'kw') kwMount('kw');
    if (view === 'iacfg') { kwMount('ia'); renderIaLabels(); }
    $('#wam-foot-kw').hidden = view !== 'kw';
    if (enIa) { renderIaSug(); renderIaHuman(); }
    $('#wam-foot-bulk').hidden = !(view === 'env' || view === 'msg'); // botones del envío masivo
    $('#wam-foot-ia').hidden = !enIa; // botones de la IA
  };
  panel.querySelectorAll('.wam-tabbar button').forEach((x) => { x.onclick = () => { wamSec = x.dataset.tab; showView(); }; });
  panel.querySelectorAll('#wam-iasubbar button').forEach((x) => { x.onclick = () => { wamIaSub = x.dataset.isub; wamSec = 'ia'; showView(); }; });
  panel.querySelectorAll('#wam-subbar button').forEach((x) => { x.onclick = () => { wamSub = x.dataset.sub; wamSec = 'auto'; showView(); }; });
  chrome.runtime.onMessage.addListener((m) => {
    if (m && m.type === 'wam-toggle') { panel.hidden = !panel.hidden; if (!panel.hidden) refreshData(); }
  });


  const log = (t, cls = '') => {
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = `${new Date().toLocaleTimeString()} ${t}`;
    const l = $('#wam-log');
    l.prepend(d);
    while (l.children.length > 200) l.lastChild.remove();
  };

  // ---------- campos de configuración ----------
  const numFields = ['minDelay', 'maxDelay', 'batchMin', 'batchMax', 'pauseMin', 'pauseMax', 'dailyLimit', 'maxErrors', 'hourFrom', 'hourTo'];
  const boolFields = ['auto', 'typing', 'jitter', 'warmup', 'hoursOn', 'skip72'];
  const syncFields = () => {
    numFields.forEach((k) => ($('#' + k).value = cfg[k]));
    boolFields.forEach((k) => ($('#' + k).checked = cfg[k]));
    renderMsgs();
    markPreset();
  };
  const markPreset = () => {
    panel.querySelectorAll('[data-p]').forEach((b) => {
      const p = PRESETS[b.dataset.p];
      b.classList.toggle('on', Object.keys(p).every((k) => cfg[k] === p[k]));
    });
  };
  numFields.forEach((k) => ($('#' + k).onchange = (e) => {
    const isHour = k === 'hourFrom' || k === 'hourTo';
    cfg[k] = isHour ? Math.min(k === 'hourFrom' ? 23 : 24, Math.max(k === 'hourFrom' ? 0 : 1, +e.target.value || 0)) : Math.max(1, +e.target.value || 1);
    e.target.value = cfg[k];
    save(); markPreset();
  }));
  boolFields.forEach((k) => ($('#' + k).onchange = (e) => { cfg[k] = e.target.checked; save(); }));
  panel.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => {
    Object.assign(cfg, PRESETS[b.dataset.p]); save(); syncFields();
  }));

  // ---------- mensajes (sin límite; se guardan en el almacenamiento de la extensión y en localStorage) ----------
  const renderMsgs = () => {
    const box = $('#wam-msgs');
    box.innerHTML = '';
    cfg.messages.forEach((m, i) => {
      const row = document.createElement('div');
      row.className = 'wam-msg';
      const ta = document.createElement('textarea');
      ta.rows = 3;
      ta.value = m;
      ta.placeholder = 'Mensaje ' + (i + 1);
      ta.onfocus = () => { lastTa = ta; };
      ta.oninput = () => { cfg.messages[i] = ta.value; save(); renderPreview(); };
      row.appendChild(ta);
      if (cfg.messages.length > 1) {
        const x = document.createElement('a');
        x.textContent = '×';
        x.title = 'Quitar mensaje';
        x.onclick = () => { cfg.messages.splice(i, 1); save(); renderMsgs(); renderPreview(); };
        row.appendChild(x);
      }
      box.appendChild(row);
    });
    $('#wam-addmsg').textContent = `+ Agregar otro mensaje (${cfg.messages.length})`;
  };
  $('#wam-examples').onclick = () => {
    if (activeMsgs().length && !confirm('Se reemplazarán tus mensajes actuales por los 10 de ejemplo. ¿Continuar?')) return;
    cfg.messages = [...EXAMPLE_MSGS];
    save(); renderMsgs(); renderPreview();
  };
  $('#wam-addmsg').onclick = () => {
    cfg.messages.push('');
    save();
    renderMsgs();
    box_focus();
  };
  const box_focus = () => { const t = $('#wam-msgs').querySelectorAll('textarea'); t[t.length - 1]?.focus(); };
  const activeMsgs = () => cfg.messages.map((m) => m.trim()).filter(Boolean);
  let lastMsg = -1;
  const pickMsg = () => {
    const a = activeMsgs();
    if (a.length <= 1) { lastMsg = 0; return a[0] || ''; }
    let i;
    do { i = Math.floor(Math.random() * a.length); } while (i === lastMsg); // nunca el mismo dos veces seguidas
    lastMsg = i;
    return a[i];
  };

  // ---------- mensaje ----------
  const spin = (t) => {
    let prev;
    do {
      prev = t;
      t = t.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, g) => {
        const o = g.split('|');
        return o[Math.floor(Math.random() * o.length)];
      });
    } while (t !== prev);
    return t;
  };
  // nombre de variable: sin tildes, minúsculas y con _ (ej. "Fecha de pago" -> fecha_de_pago)
  const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  // primero se reemplazan las variables y luego las variantes {a|b}
  const build = (r, tpl = pickMsg()) => {
    const vars = r.vars || { nombre: r.name || '' };
    const t = tpl.replace(/\{([^{}|]+)\}/g, (m, k) => {
      const key = norm(k);
      return key in vars ? String(vars[key]).replace(/[{}|]/g, '') : m;
    });
    return spin(t)
      .replace(/ +([,!.?])/g, '$1')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  };
  const renderPreview = () => { $('#wam-prev').textContent = build(recipients[0] || { name: 'Ana' }, activeMsgs()[0] || ''); };

  // ---------- destinatarios ----------
  // recipients = chats de las etiquetas marcadas (sin duplicados ni excluidos)
  const labelChats = new Map(); // labelId -> [{id,name}]
  const selected = new Set(); // etiquetas marcadas
  const excluded = new Set(); // quitados a mano con ×
  const rebuild = () => {
    const seen = new Set();
    recipients = [];
    const push = (r) => {
      if (seen.has(r.id) || excluded.has(r.id)) return;
      seen.add(r.id);
      recipients.push(r);
    };
    // un solo origen a la vez: etiquetas o Excel, nunca los dos
    if (cfg.source === 'excel') buildExcel().forEach(push);
    else if (cfg.source === 'numeros') buildNums().forEach(push);
    else selected.forEach((id) => (labelChats.get(id) || []).forEach(push));
    renderRecipients();
  };

  // ----- origen Excel -----
  let excel = { headers: [], rows: [], rawRows: [], colName: -1, colPhone: -1, stats: null };
  const buildExcel = () => {
    const out = [], seen = new Set();
    let invalid = 0, dup = 0;
    if (excel.colPhone < 0) { excel.stats = null; return out; }
    for (let n = 0; n < excel.rows.length; n++) {
      const row = excel.rows[n];
      const rawPhone = excel.rawRows[n] ? excel.rawRows[n][excel.colPhone] : row[excel.colPhone];
      let digits = (typeof rawPhone === 'number' ? String(Math.round(rawPhone)) : String(rawPhone ?? '')).replace(/\D/g, '').replace(/^0+/, '');
      if (digits.length < 8 || digits.length > 15) { invalid++; continue; }
      if (seen.has(digits)) { dup++; continue; }
      seen.add(digits);
      const vars = {};
      excel.headers.forEach((h, i) => { const k = norm(h); if (k) vars[k] = String(row[i] ?? '').trim(); });
      vars.nombre = excel.colName >= 0 ? String(row[excel.colName] ?? '').trim() : '';
      vars.telefono = digits;
      const pk = norm(excel.headers[excel.colPhone] || '');
      if (pk) vars[pk] = digits; // {celular}, {whatsapp}… también dan el número limpio
      out.push({ id: digits + '@c.us', name: vars.nombre, vars });
    }
    excel.stats = { invalid, dup, total: excel.rows.length, valid: out.length };
    return out;
  };
  // ----- origen «Por número»: uno o varios números separados por comas, punto y coma o saltos de línea -----
  let numsStats = null;
  const buildNums = () => {
    const out = [], seen = new Set();
    let invalid = 0, dup = 0;
    const malos = []; // lo que se escribió mal, para marcarlo como error
    String(cfg.nums || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean).forEach((raw) => {
      const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
      if (digits.length < 8 || digits.length > 15) { invalid++; malos.push(raw); return; }
      if (seen.has(digits)) { dup++; return; }
      seen.add(digits);
      out.push({ id: digits + '@c.us', name: '', vars: { nombre: '', telefono: digits } });
    });
    numsStats = { valid: out.length, invalid, dup, malos };
    return out;
  };
  // variables que se pueden usar en el mensaje según el origen elegido
  const varKeys = () => {
    if (cfg.source === 'numeros') return ['nombre', 'telefono'];
    if (cfg.source !== 'excel') return ['nombre'];
    return [...new Set(['nombre', 'telefono', ...excel.headers.map(norm).filter(Boolean)])];
  };

  const renderRecipients = () => {
    $('#wam-count').textContent = `${recipients.length} contactos`;
    const sum = [...selected].reduce((n, id) => n + (labelChats.get(id) || []).length, 0);
    $('#wam-lblsum').textContent = selected.size
      ? `${selected.size} etiqueta(s): ${sum} contactos` + (sum !== recipients.length ? ` · ${recipients.length} en total sin repetir` : '')
      : '';
    const ns = cfg.source === 'numeros' ? numsStats : null;
    $('#wam-nsum').hidden = !ns || (!ns.valid && !ns.invalid && !ns.dup);
    $('#wam-nsum').className = 'wam-notice' + (ns && ns.invalid ? ' bad' : '');
    $('#wam-nsum').textContent = ns
      ? ns.valid + ' número(s) válido(s)' + (ns.dup ? ' · ' + ns.dup + ' repetido(s)' : '') +
        (ns.invalid ? ' · ✗ ' + ns.invalid + ' con error (deben tener entre 8 y 15 dígitos, con código de país): ' + ns.malos.slice(0, 8).join(', ') + (ns.malos.length > 8 ? '…' : '') : '')
      : '';
    const st = excel.stats;
    $('#wam-xsum').textContent = st
      ? `${st.valid} válidos de ${st.total} filas` + (st.invalid ? ` · ${st.invalid} sin teléfono válido` : '') + (st.dup ? ` · ${st.dup} repetidos` : '')
      : '';
    renderVars();
    renderPreview();
    $('#wam-rlist').innerHTML = '';
    recipients.slice(0, 300).forEach((r) => {
      const d = document.createElement('div');
      d.textContent = `${r.name || ''} ${r.id.split('@')[0]}`;
      const x = document.createElement('a');
      x.textContent = '×';
      x.onclick = () => { excluded.add(r.id); rebuild(); };
      d.prepend(x);
      $('#wam-rlist').appendChild(d);
    });
    if (recipients.length > 300) $('#wam-rlist').append(`… y ${recipients.length - 300} más`);
  };
  const clearExcel = () => {
    excel = { headers: [], rows: [], rawRows: [], colName: -1, colPhone: -1, stats: null };
    $('#wam-file').value = '';
    $('#wam-filename').textContent = 'Elegir archivo…';
    $('#wam-xmap').hidden = true;
  };
  const clearNums = () => { cfg.nums = ''; numsStats = null; $('#wam-nums').value = ''; };
  const clearLabels = () => {
    selected.clear();
    $('#wam-llist').querySelectorAll('input').forEach((i) => (i.checked = false));
  };
  $('#wam-clear').onclick = () => {
    excluded.clear();
    clearLabels();
    clearExcel();
    clearNums();
    save();
    rebuild();
  };

  // selector de origen: Por etiqueta / Por Excel (excluyentes)
  const applySource = () => {
    panel.querySelectorAll('#wam-source button').forEach((b) => b.classList.toggle('on', b.dataset.src === cfg.source));
    $('#wam-pane-label').hidden = cfg.source !== 'label';
    $('#wam-pane-excel').hidden = cfg.source !== 'excel';
    $('#wam-pane-numeros').hidden = cfg.source !== 'numeros';
    $('#wam-refresh').hidden = cfg.source !== 'label';
    $('#wam-nums').value = cfg.nums || '';
    rebuild();
  };
  panel.querySelectorAll('#wam-source button').forEach((b) => {
    b.onclick = async () => {
      if (b.dataset.src === cfg.source) return;
      if (b.dataset.src !== 'numeros' && !lic.valid && !enPrueba() && !(lic.token && (await checkLicense()))) {
        if (!lic.reason) lic.reason = MSG_LIC();
        gateOpen = true; renderLic();
        return;
      }
      if ((selected.size || excel.rows.length || String(cfg.nums || '').trim()) && !confirm('Cambiar de origen quitará la selección actual. ¿Continuar?')) return;
      excluded.clear();
      clearLabels();
      clearExcel();
      clearNums();
      cfg.source = b.dataset.src;
      save();
      applySource();
    };
  });

  // lectura del archivo
  const guessCol = (headers, re) => headers.findIndex((h) => re.test(norm(h)));
  const loadFile = (file) => {
    const reader = new FileReader();
    reader.onerror = () => log('No se pudo leer el archivo', 'err');
    reader.onload = () => {
      try {
        const wb = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        // texto tal como se ve en Excel (fechas y montos con formato) + valores numéricos reales
        // (para que un teléfono guardado como número no se convierta en 5.9E+11)
        const fmtAll = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
        const rawAll = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, rawNumbers: true, defval: '' });
        const keep = fmtAll.map((r, i) => (r.some((c) => String(c).trim() !== '') ? i : -1)).filter((i) => i >= 0);
        if (keep.length < 2) throw new Error('El archivo no tiene filas de datos');
        const aoa = keep.map((i) => fmtAll[i]);
        const raw = keep.map((i) => rawAll[i]);
        const headers = aoa[0].map((h) => String(h).trim());
        const rows = aoa.slice(1, 5001);
        const rawRows = raw.slice(1, 5001);
        let colName = guessCol(headers, /(^|_)(nombre|name|cliente|contacto)(_|$)/);
        let colPhone = guessCol(headers, /(tel|cel|whats|phone|movil|numero|fono)/);
        if (colPhone < 0) { // la columna con más celdas que parecen teléfonos
          let best = 0;
          headers.forEach((_, i) => {
            const n = rows.filter((r) => String(r[i]).replace(/\D/g, '').length >= 8).length;
            if (n > best) { best = n; colPhone = i; }
          });
        }
        if (colName < 0) colName = headers.findIndex((_, i) => i !== colPhone);
        excluded.clear();
        excel = { headers, rows, rawRows, colName, colPhone, stats: null };
        const opts = (sel, withNone) => {
          sel.innerHTML = '';
          if (withNone) sel.add(new Option('(ninguna)', -1));
          headers.forEach((h, i) => sel.add(new Option(h || 'Columna ' + (i + 1), i)));
        };
        opts($('#wam-colname'), true);
        opts($('#wam-colphone'), false);
        $('#wam-colname').value = colName;
        $('#wam-colphone').value = colPhone;
        $('#wam-filename').textContent = file.name;
        $('#wam-xmap').hidden = false;
        if (colPhone < 0) log('No se encontró la columna de teléfono: elígela manualmente', 'err');
        log(`Excel cargado: ${rows.length} filas`);
        rebuild();
      } catch (e) {
        clearExcel();
        log('Excel no válido: ' + e.message, 'err');
        rebuild();
      }
    };
    reader.readAsArrayBuffer(file);
  };
  $('#wam-file').onchange = (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); };
  $('#wam-colname').onchange = (e) => { excel.colName = +e.target.value; rebuild(); };
  $('#wam-colphone').onchange = (e) => { excel.colPhone = +e.target.value; rebuild(); };
  $('#wam-nums').oninput = (e) => { cfg.nums = e.target.value.slice(0, 20000); save(); rebuild(); };

  // formato de ejemplo descargable
  $('#wam-tpl').onclick = () => {
    const rows = [
      ['Nombre', 'Telefono', 'Empresa', 'Monto', 'Fecha'],
      ['Ana Pérez', '56912345678', 'Panadería Sol', '25.000', '30/11/2026'],
      ['Luis Gómez', '56987654321', 'Ferretería Norte', '48.500', '02/12/2026'],
      ['María Rojas', '595991234567', 'Café Central', '12.000', '05/12/2026'],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 20 }, { wch: 12 }, { wch: 14 }];
    for (let r = 1; r < rows.length; r++) { const c = ws[XLSX.utils.encode_cell({ r, c: 1 })]; c.t = 's'; c.z = '@'; }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Contactos');
    XLSX.writeFile(wb, 'formato-contactos.xlsx');
  };

  // variables del mensaje (chips); se insertan donde está el cursor
  let lastTa = null;
  const renderVars = () => {
    const box = $('#wam-vars');
    box.innerHTML = '';
    varKeys().forEach((k) => {
      const c = document.createElement('a');
      c.textContent = '{' + k + '}';
      c.onmousedown = (e) => e.preventDefault();
      c.onclick = () => {
        const ta = lastTa && document.contains(lastTa) ? lastTa : $('#wam-msgs textarea');
        if (!ta) return;
        ta.setRangeText('{' + k + '}', ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input'));
        ta.focus();
      };
      box.appendChild(c);
    });
  };

  const setConn = (ready) => {
    $('#wam-conn').textContent = ready ? '● listo' : '○ cargando…';
    $('#wam-conn').className = ready ? 'ok' : '';
  };

  // lista de etiquetas con contador por etiqueta; al marcar/desmarcar se recalcula el total
  const renderLabels = () => {
    const el = $('#wam-llist');
    el.innerHTML = '';
    if (!data.labels.length) { el.textContent = 'No hay etiquetas (requiere WhatsApp Business).'; return; }
    data.labels.forEach((lb) => {
      const l = document.createElement('label');
      const i = document.createElement('input');
      i.type = 'checkbox';
      i.value = lb.id;
      i.checked = selected.has(lb.id);
      i.onchange = () => { i.checked ? selected.add(lb.id) : selected.delete(lb.id); rebuild(); };
      const s = document.createElement('span');
      s.textContent = lb.name;
      const n = document.createElement('em');
      n.id = 'wam-n-' + lb.id;
      n.textContent = labelChats.has(lb.id) ? labelChats.get(lb.id).length : '…';
      l.append(i, s, n);
      el.appendChild(l);
    });
  };
  const loadLabelCounts = async () => {
    for (const lb of data.labels) {
      try {
        const chats = (await call('chatsByLabel', { labelId: lb.id })).filter((c) => !c.isGroup);
        labelChats.set(lb.id, chats.map((c) => ({ id: c.id, name: c.name })));
      } catch (e) {
        labelChats.set(lb.id, []);
        log(`Etiqueta ${lb.name}: ${e.message}`, 'err');
      }
      const n = document.getElementById('wam-n-' + lb.id);
      if (n) n.textContent = labelChats.get(lb.id).length;
      if (selected.has(lb.id)) rebuild();
    }
  };
  // descarga los contactos de las etiquetas marcadas en un Excel (Nombre, Telefono, Etiqueta) listo para subir en «Por Excel»
  $('#wam-lbldl').onclick = async () => {
    const msg = $('#wam-lbldlmsg'), btn = $('#wam-lbldl');
    const ids = [...selected];
    if (!ids.length) { msg.textContent = 'Marca primero una o varias etiquetas.'; return; }
    btn.disabled = true; msg.textContent = 'Reuniendo contactos…';
    try {
      const porChat = new Map(); // chatId -> {name, etiquetas:[]}
      for (const id of ids) {
        const nombre = (data.labels.find((l) => l.id === id) || {}).name || id;
        let chats = labelChats.get(id);
        if (!chats) { chats = (await call('chatsByLabel', { labelId: id })).filter((c) => !c.isGroup).map((c) => ({ id: c.id, name: c.name })); labelChats.set(id, chats); }
        chats.forEach((c) => { const e = porChat.get(c.id) || { name: c.name, et: [] }; e.et.push(nombre); porChat.set(c.id, e); });
      }
      if (!porChat.size) { msg.textContent = 'Las etiquetas marcadas no tienen contactos.'; return; }
      const fonos = await call('phonesOf', { ids: [...porChat.keys()] });
      const rows = [['Nombre', 'Telefono', 'Etiqueta']], vistos = new Set();
      let sinNumero = 0;
      porChat.forEach((e, cid) => {
        const tel = fonos[cid] || '';
        if (!tel) { sinNumero++; return; }
        if (vistos.has(tel)) return;
        vistos.add(tel);
        rows.push([e.name && e.name.replace(/D/g, '') !== tel ? e.name : '', tel, e.et.join(', ')]);
      });
      if (rows.length < 2) { msg.textContent = 'No se pudo obtener el número de ningún contacto.'; return; }
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 26 }, { wch: 16 }, { wch: 28 }];
      for (let r = 1; r < rows.length; r++) { const c = ws[XLSX.utils.encode_cell({ r, c: 1 })]; c.t = 's'; c.z = '@'; }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Contactos');
      const fecha = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, 'contactos-etiquetas-' + fecha + '.xlsx');
      msg.textContent = (rows.length - 1) + ' contactos descargados' + (sinNumero ? ' · ' + sinNumero + ' sin número visible (omitidos)' : '') + '. Súbelo luego en «Por Excel».';
      log('Contactos de ' + ids.length + ' etiqueta(s) descargados: ' + (rows.length - 1) + (sinNumero ? ' (' + sinNumero + ' sin número)' : ''), 'ok');
    } catch (e) { msg.textContent = 'No se pudo descargar: ' + e.message; } finally { btn.disabled = false; }
  };
  let refreshTries = 0;
  const refreshData = async () => {
    try {
      const st = await call('status');
      setConn(st.ready);
      if (!st.ready) return;
      data = await call('getData');
      // WhatsApp recién iniciado sincroniza las etiquetas poco a poco: si aún no hay ninguna con nombre, se reintenta unos minutos
      if (!data.labels.length && refreshTries < 24) { refreshTries++; setTimeout(refreshData, 5000); if (refreshTries === 1) log('Esperando a que WhatsApp termine de cargar las etiquetas…'); }
      else if (!data.labels.length) log('No se encontraron etiquetas (WhatsApp devolvió ' + (data.total || 0) + '). Requiere WhatsApp Business; pulsa «Actualizar» para reintentar.', 'err');
      else refreshTries = 0;
      labelChats.clear();
      renderLabels();
      renderIaLabels();
      loadLabelCounts();
    } catch (e) {
      log('Error leyendo datos: ' + e.message, 'err');
      $('#wam-llist').textContent = 'Error: ' + e.message;
    }
  };
  $('#wam-refresh').onclick = () => { refreshTries = 0; refreshData(); };

  // ---------- métricas (historial persistente en el almacenamiento de la extensión) ----------
  const MAX_LOG = 5000;
  let sendLog = []; // {t, ok, id, name, m (índice de mensaje), err}
  const record = (e) => {
    sendLog.push({ t: Date.now(), ...e });
    if (sendLog.length > MAX_LOG) sendLog = sendLog.slice(-MAX_LOG);
    chrome.storage.local.set({ wamLog: sendLog });
    if (!$('[data-body="met"]').hidden) renderMetrics();
  };
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
  const renderMetrics = () => {
    const oks = sendLog.filter((e) => e.ok);
    const fails = sendLog.length - oks.length;
    const today = dayKey(Date.now());
    $('#k-today').textContent = oks.filter((e) => dayKey(e.t) === today).length;
    $('#k-total').textContent = oks.length;
    $('#k-fail').textContent = fails;
    $('#k-rate').textContent = sendLog.length ? Math.round((oks.length / sendLog.length) * 100) + '%' : '–';

    // intervalo típico (mediana) y ritmo por hora, solo entre envíos seguidos
    const gaps = [];
    for (let i = 1; i < oks.length; i++) {
      const g = (oks[i].t - oks[i - 1].t) / 1000;
      if (g < 300) gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    $('#k-gap').textContent = gaps.length ? fmt(gaps[Math.floor(gaps.length / 2)]) : '–';
    const span = gaps.reduce((a, b) => a + b, 0);
    $('#k-hour').textContent = span > 60 ? Math.round((gaps.length / span) * 3600) : '–';

    // últimos 7 días
    const days = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
    const counts = days.map((d) => oks.filter((e) => dayKey(e.t) === dayKey(d)).length);
    const max = Math.max(1, ...counts);
    const chart = $('#wam-chart');
    chart.innerHTML = '';
    days.forEach((d, i) => {
      const col = document.createElement('div');
      col.innerHTML = '<em></em><i></i><span></span>';
      col.querySelector('em').textContent = counts[i] || '';
      col.querySelector('i').style.height = (counts[i] / max) * 80 + '%';
      col.querySelector('span').textContent = d.toLocaleDateString('es', { weekday: 'short' }).slice(0, 3);
      chart.appendChild(col);
    });

    // uso por mensaje
    const by = {};
    oks.forEach((e) => { if (e.m != null) by[e.m] = (by[e.m] || 0) + 1; });
    const box = $('#wam-bymsg');
    box.innerHTML = '';
    const keys = Object.keys(by).sort((a, b) => a - b);
    if (!keys.length) box.textContent = 'Aún no hay envíos.';
    const bmax = Math.max(1, ...Object.values(by));
    keys.forEach((k) => {
      const row = document.createElement('div');
      row.className = 'wam-bar-row';
      row.innerHTML = '<span></span><div class="wam-bar"><div></div></div><em></em>';
      row.querySelector('span').textContent = 'Mensaje ' + (+k + 1);
      row.querySelector('.wam-bar > div').style.width = (by[k] / bmax) * 100 + '%';
      row.querySelector('em').textContent = by[k];
      box.appendChild(row);
    });

    // historial
    const hist = $('#wam-hist');
    hist.innerHTML = '';
    sendLog.slice(-40).reverse().forEach((e) => {
      const d = document.createElement('div');
      const when = new Date(e.t).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      d.textContent = (e.ok ? '✓ ' : '✗ ') + when + ' · ' + (e.name || String(e.id).split('@')[0]) + (e.ok ? '' : ' · ' + e.err);
      if (!e.ok) d.style.color = 'var(--err)';
      hist.appendChild(d);
    });
    if (!sendLog.length) hist.textContent = 'Sin historial.';
  };
  $('#wam-clearmet').onclick = () => {
    if (!confirm('¿Borrar todo el historial de métricas?')) return;
    sendLog = [];
    chrome.storage.local.set({ wamLog: [] });
    renderMetrics();
  };

  // ---------- licencia ----------
  const LIC_REASONS = {
    token_no_encontrado: 'El token no existe. Revísalo.',
    numero_no_coincide: 'Este token pertenece a otro número de WhatsApp.',
    licencia_vencida: 'La licencia está vencida.',
    ia_no_habilitada: 'Tu licencia no incluye el asistente con IA.',
  };
  const GRACE_MS = 24 * 3600 * 1000; // sin conexión: se tolera hasta 24 h desde la última verificación correcta
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  let lic = { token: '', valid: false, ia: false, motivo: '', until: '', number: '', checkedAt: 0, reason: '', detail: '', checking: false };
  let gateOpen = false;
  const saveLic = () => chrome.storage.local.set({ wamLic: { token: lic.token, valid: lic.valid, ia: lic.ia, until: lic.until, number: lic.number, checkedAt: lic.checkedAt } });

  // ---------- prueba gratis: 15 días con todo menos la IA; después solo el envío Manual es gratis (etiquetas, Excel, palabras clave e IA requieren licencia) ----------
  const PRUEBA_DIAS = 15;
  let prueba = { start: 0 }; // se guarda en wamTrial la primera vez que se abre el panel
  const pruebaFin = () => (prueba.start ? prueba.start + PRUEBA_DIAS * 86400000 : 0);
  const enPrueba = () => !prueba.start || Date.now() < pruebaFin(); // sin fecha todavía (aún cargando) se considera en prueba
  const pruebaTerminada = () => !!prueba.start && Date.now() >= pruebaFin();
  const pruebaDias = () => Math.max(0, Math.ceil((pruebaFin() - Date.now()) / 86400000));
  const MSG_LIC = () => (pruebaTerminada()
    ? 'Terminó tu prueba gratis de ' + PRUEBA_DIAS + ' días. Para seguir usando etiquetas, Excel, palabras clave y la IA necesitas una licencia. Solo el envío manual (pegar los números) sigue siendo gratis.'
    : 'Para usar etiquetas, Excel, palabras clave o la IA necesitas una licencia. Solo el envío manual (pegar los números) es gratis.');
  // Soporte por WhatsApp: el mensaje cambia según el caso (licencia vencida, otro problema o pedir una licencia)
  const SOPORTE_TEL = '584122837925';
  const mensajeSoporte = () => {
    const num = lic.number ? ' Mi número de WhatsApp: +' + lic.number + '.' : '';
    if (lic.token && lic.motivo === 'licencia_vencida') return { texto: 'Renovar mi licencia por WhatsApp', msg: 'Hola, mi licencia de Creatuchat está vencida' + (lic.until ? ' (venció el ' + lic.until + ')' : '') + '. Quisiera renovarla.' + num };
    if (lic.token && lic.motivo) return { texto: 'Pedir ayuda con mi licencia por WhatsApp', msg: 'Hola, tengo un problema con mi licencia de Creatuchat: ' + (LIC_REASONS[lic.motivo] || lic.motivo) + num };
    if (!lic.token && pruebaTerminada()) return { texto: 'Solicitar licencia por WhatsApp', msg: 'Hola, mi prueba gratis de Creatuchat terminó y quiero solicitar una licencia.' + num };
    return { texto: 'Solicitar licencia por WhatsApp', msg: 'Hola, quiero solicitar una licencia de Creatuchat.' + num };
  };
  // plan que está usando la persona ahora mismo (franja visible bajo la cabecera)
  const planInfo = () => {
    if (lic.token && (lic.checking || (!lic.valid && lic.reason === 'Verificando licencia…'))) return { cls: 'wait', nom: 'Verificando licencia…', det: '' };
    if (lic.token && lic.valid) return { cls: 'lic', nom: 'Plan: Con licencia', det: 'hasta ' + lic.until + (lic.ia ? ' · IA incluida' : ' · sin IA') };
    if (lic.token) return { cls: 'bad', nom: 'Licencia no válida', det: 'toca para ver el motivo' };
    if (enPrueba() && prueba.start) return { cls: 'prueba', nom: 'Plan: Prueba gratis', det: pruebaDias() + (pruebaDias() === 1 ? ' día restante' : ' días restantes') + ' · todo menos IA' };
    if (!prueba.start) return { cls: 'wait', nom: '', det: '' };
    return { cls: 'free', nom: 'Plan: Gratuito', det: 'solo envío manual · toca para activar licencia' };
  };
  const renderPlan = () => {
    const p = planInfo();
    const el = $('#wam-plan');
    el.hidden = !p.nom;
    el.className = 'wam-plan ' + p.cls;
    $('#wam-plan-nom').textContent = p.nom;
    $('#wam-plan-det').textContent = p.det;
  };
  $('#wam-plan').onclick = () => { gateOpen = true; renderLic(); };
  const renderLic = () => {
    renderPlan();
    const st = $('#wam-licstat');
    st.textContent = !lic.token ? (enPrueba() && prueba.start ? 'Prueba gratis: ' + pruebaDias() + (pruebaDias() === 1 ? ' día restante' : ' días restantes') : 'Versión gratuita') : lic.checking ? 'Verificando…' : lic.valid ? 'Licencia hasta ' + lic.until : 'Licencia no válida';
    st.className = lic.valid || !lic.token ? 'ok' : 'bad';
    $('#wam-num').textContent = lic.number ? '+' + lic.number : 'no disponible aún';
    $('#wam-aboutnum').textContent = lic.number ? '+' + lic.number : 'no disponible aún';
    if (!$('#wam-token').value) $('#wam-token').value = lic.token;
    $('#wam-gate-msg').textContent = lic.checking ? 'Verificando licencia…' : lic.reason || 'Ingresa el token de tu licencia.';
    $('#wam-gate-msg').className = 'wam-notice' + (lic.reason && !lic.checking ? ' bad' : '');
    $('#wam-gate-detail').textContent = lic.detail || '';
    const sop = mensajeSoporte();
    $('#wam-support').textContent = sop.texto;
    $('#wam-support').href = 'https://wa.me/' + SOPORTE_TEL + '?text=' + encodeURIComponent(sop.msg);
    $('#wam-gate').hidden = !gateOpen; // solo se muestra cuando la persona quiere activar una licencia o usa algo que la requiere
    $('#wam-gate-close').hidden = false;
    $('#wam-start').disabled = !!(cfg.ia && cfg.ia.on);
    renderIaAcceso();
  };
  // la pestaña IA solo existe para las licencias que el administrador habilitó para el asistente con IA
  const renderIaAcceso = () => {
    const permitido = !!(lic.valid && lic.ia);
    const tab = panel.querySelector('[data-tab="ia"]');
    if (tab) {
      tab.hidden = !permitido;
      if (!permitido && tab.classList.contains('on')) { const auto = panel.querySelector('[data-tab="auto"]'); if (auto) auto.click(); }
    }
    if (!permitido && lic.token && !lic.checking && cfg.ia && cfg.ia.on) {
      cfg.ia.on = false; save(); // sin permiso la IA se apaga sola
      try { renderIaRun(); } catch {}
    }
  };
  $('#wam-licstat').onclick = () => { gateOpen = true; renderLic(); };
  // compartir: copia el enlace de descarga al portapapeles (o abre WhatsApp con el mensaje listo)
  const compartir = (accion) => (e) => {
    e.preventDefault();
    try { chrome.runtime.sendMessage({ type: 'wam-share', accion }, () => {}); } catch {}
    if (accion !== 'whatsapp') { const a = e.target; const t = a.textContent; a.textContent = '¡Enlace copiado!'; setTimeout(() => { a.textContent = t; }, 2000); log('Enlace de descarga copiado al portapapeles', 'ok'); }
  };
  $('#wam-sharecopy').onclick = compartir('copiar');
  $('#wam-sharewa').onclick = compartir('whatsapp');
  $('#wam-changelic').onclick = () => { $('#wam-aboutbox').hidden = true; $('#wam-avibox').hidden = true; gateOpen = true; renderLic(); };
  $('#wam-gate-close').onclick = () => { gateOpen = false; renderLic(); };
  $('#wam-reco-open').onclick = (e) => { e.preventDefault(); $('#wam-reco').hidden = false; };
  $('#wam-reco-close').onclick = () => { $('#wam-reco').hidden = true; };

  const fetchLicense = (token, numero) =>
    new Promise((resolve) => chrome.runtime.sendMessage({ type: 'wam-license', token, numero }, (r) => resolve(r || { error: chrome.runtime.lastError?.message || 'sin respuesta' })));

  // Número de la cuenta abierta: primero de los datos de sesión de WhatsApp Web, luego de WPP
  const myNumber = async () => {
    for (const k of ['last-wid-md', 'last-wid']) {
      try {
        const raw = String(localStorage.getItem(k) || '').replace(/"/g, '');
        const n = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
        if (n.length >= 8) return n;
      } catch {}
    }
    try { return (await call('me')).number || ''; } catch { return ''; }
  };

  // Verifica la licencia contra la API. Devuelve true si se puede usar la extensión.
  // Sin licencia válida (vencida, revocada, otro número o sin token) solo queda el envío Manual, que es gratis:
  // si estaba elegido otro origen se pasa a Manual. No se llama cuando solo falla la conexión (ahí no se sabe si la licencia sirve).
  const forzarManual = (motivo) => {
    if (cfg.source === 'numeros') return;
    excluded.clear(); clearLabels(); clearExcel();
    cfg.source = 'numeros';
    save(); applySource();
    log(motivo + ' Se pasó al envío Manual, que es gratis.', 'err');
  };
  const checkLicense = async () => {
    if (!lic.token) { lic.valid = false; lic.reason = ''; renderLic(); if (!enPrueba()) forzarManual(MSG_LIC()); return false; }
    lic.checking = true; renderLic();
    try {
      const me = { number: await myNumber() };
      if (!me.number) { lic.reason = 'No se pudo leer tu número de WhatsApp. Inicia sesión en WhatsApp Web y recarga la página.'; lic.valid = false; return false; }
      lic.number = me.number;
      fetchNotifs().catch(() => {}); // avisos del administrador (no bloquea la validación)
      const r = await fetchLicense(lic.token, lic.number);
      lic.detail = r.error
        ? 'Error de conexión: ' + r.error
        : 'Respuesta del servidor: HTTP ' + r.status + (r.data && r.data.motivo ? ' · ' + r.data.motivo : '') + (r.data && r.data.valida ? ' · válida' : '');
      if (r.status === 200 && r.data) {
        if (r.data.valida) {
          lic.valid = true; lic.motivo = ''; lic.ia = r.data.ia === true; lic.until = r.data.fecha_vencimiento || ''; lic.reason = ''; lic.checkedAt = Date.now();
        } else {
          lic.valid = false; lic.ia = false; lic.motivo = r.data.motivo || ''; lic.reason = LIC_REASONS[r.data.motivo] || 'Licencia no válida.';
          if (!enPrueba()) forzarManual(lic.reason);
        }
      } else if (r.status === 400) {
        lic.valid = false; lic.reason = 'Falta el token o el número.';
      } else {
        // 500 o sin conexión: se tolera si hubo una verificación correcta reciente y no ha vencido
        const recent = lic.checkedAt && Date.now() - lic.checkedAt < GRACE_MS && (!lic.until || lic.until >= todayStr());
        lic.valid = !!recent;
        lic.reason = recent ? '' : 'No se pudo verificar la licencia. Revisa tu conexión.';
        if (recent) log('Sin conexión con el servidor de licencias: se usa la última verificación', 'err');
      }
      saveLic();
      return lic.valid;
    } finally {
      lic.checking = false;
      renderLic();
    }
  };
  $('#wam-activate').onclick = async () => {
    lic.token = $('#wam-token').value.trim();
    lic.checkedAt = 0; // un token nuevo no hereda la tolerancia sin conexión
    gateOpen = false;
    await checkLicense();
  };

  // ---------- avisos del administrador (módulo "Notificaciones Bot" del admin de Agendaconmigo) ----------
  let notifs = [];
  let readIds = new Set();
  let lastNotifFetch = 0;
  let avPrevUnread = -1; // para animar la campana solo cuando llega un aviso nuevo (no al cargar)
  const NOTIF_EVERY_MS = 60 * 60 * 1000; // los avisos se actualizan cada hora (además al abrir la pestaña Avisos o pulsar Actualizar)
  const TIPO_LABEL = { info: 'Información', aviso: 'Aviso', importante: 'Importante' };
  const saveRead = () => chrome.storage.local.set({ wamRead: [...readIds].slice(-500) });
  // el servidor es la fuente de verdad (n.leida); readIds es solo la marca local hasta que el servidor confirma
  const isRead = (n) => !!n.leida || readIds.has(n.id);
  // aviso «Nueva actualización»: lo genera la propia extensión cuando GitHub tiene una versión mayor que la instalada
  let updNotif = null;
  const REPO_URL = 'https://github.com/dirlant/whatsapp-regestion';
  const ZIP_URL = REPO_URL + '/archive/refs/heads/main.zip';
  const REPO_URL_APP = 'https://github.com/dirlant/creatuchat-desktop';
  const allNotifs = () => (updNotif ? [updNotif, ...notifs] : notifs);
  const unreadList = () => allNotifs().filter((n) => !isRead(n));
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
  const fmtAviso = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };

  const renderNotifs = () => {
    const un = unreadList();
    const urgent = un.some((n) => n.tipo === 'importante');
    const badge = $('#wam-avibadge');
    badge.hidden = !un.length;
    badge.textContent = un.length;
    const bell = $('#wam-bell');
    if (bell && bell.classList && avPrevUnread >= 0 && un.length > avPrevUnread) { // llegó un aviso nuevo: la campana se mueve un momento
      bell.classList.add('nuevo');
      setTimeout(() => bell.classList.remove('nuevo'), 2500);
    }
    avPrevUnread = un.length;
    const bar = $('#wam-avbar');
    bar.hidden = !un.length;
    bar.className = 'wam-avbar' + (urgent ? ' urgent' : '');
    bar.textContent = '';
    if (un.length) {
      const a = document.createElement('a');
      a.textContent = 'Tienes ' + un.length + (un.length === 1 ? ' aviso sin leer' : ' avisos sin leer') + ' — Ver';
      a.onclick = () => abrirAvisos();
      bar.appendChild(a);
    }
    try { chrome.runtime.sendMessage({ type: 'wam-badge', count: un.length, urgent }); } catch {}

    $('#wam-avinfo').textContent = allNotifs().length ? allNotifs().length + ' aviso(s) · ' + un.length + ' sin leer' : 'Sin avisos.';
    const box = $('#wam-avlist');
    box.innerHTML = '';
    [...allNotifs()].sort((a, b) => (isRead(a) ? 1 : 0) - (isRead(b) ? 1 : 0)).forEach((n) => {
      const leido = isRead(n);
      const card = document.createElement('div');
      card.className = 'wam-aviso ' + n.tipo + (leido ? ' read' : '');
      const h = document.createElement('b');
      h.textContent = n.titulo;
      const tag = document.createElement('em');
      tag.textContent = TIPO_LABEL[n.tipo] || '';
      const p = document.createElement('p');
      p.textContent = n.mensaje;
      const meta = document.createElement('div');
      meta.className = 'wam-hint';
      const st = document.createElement('span');
      st.className = 'wam-st ' + (leido ? 'read' : 'new');
      st.textContent = leido ? '✓ Leído' : '● Nuevo';
      meta.append(st, ' · ' + fmtAviso(n.fecha));
      card.append(h, tag, p, meta);
      const url = safeUrl(n.link);
      if (url) {
        const l = document.createElement('a');
        l.href = url; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.textContent = String(n.id).startsWith('upd-') ? ((chrome.runtime.getManifest() || {}).desktop ? 'Ver novedades' : 'Descargar actualización') : 'Abrir enlace';
        card.appendChild(l);
      }
      if (!leido) {
        const r = document.createElement('a');
        r.className = 'wam-markread';
        r.textContent = 'Marcar como leído';
        r.onclick = () => markRead([n.id]);
        card.appendChild(r);
      }
      box.appendChild(card);
    });
  };

  // Pide los avisos al backend (por el service worker). Con markId también marca ese aviso como leído
  // en el servidor (POST con "leida": id, idempotente). Si falla, se conservan los últimos guardados.
  const markAttempts = new Map(); // id -> intentos de sincronizar la lectura (máx. 3, para no insistir sin fin)
  const fetchNotifs = async (force = false, markId = '') => {
    if (!lic.token || !lic.number) return false;
    // consultas automáticas: como máximo una por hora (55 min de margen para que el temporizador de 1 h no quede justo por debajo)
    if (!force && Date.now() - lastNotifFetch < NOTIF_EVERY_MS - 5 * 60 * 1000) return false;
    if (!force) markAttempts.clear(); // cada consulta periódica vuelve a intentar las lecturas pendientes
    lastNotifFetch = Date.now();
    const payload = { type: 'wam-notifs', token: lic.token, numero: lic.number };
    if (markId) payload.leida = markId;
    const r = await new Promise((resolve) =>
      chrome.runtime.sendMessage(payload, (x) => resolve(x || { error: chrome.runtime.lastError?.message || 'sin respuesta' })));
    if (!(r.status === 200 && r.data && Array.isArray(r.data.notificaciones))) return false;
    notifs = r.data.notificaciones
      .filter((n) => n && n.id && n.titulo)
      .map((n) => ({ ...n, leida: n.leida === true, tipo: TIPO_LABEL[n.tipo] ? n.tipo : 'info' }))
      .slice(0, 100);
    // lo que el servidor ya confirmó como leído deja de ser una marca local pendiente
    notifs.forEach((n) => { if (n.leida) { readIds.delete(n.id); markAttempts.delete(n.id); } });
    saveRead();
    chrome.storage.local.set({ wamNotifs: notifs });
    renderNotifs();
    // avisos que el usuario marcó pero el servidor aún no registra (p. ej. se marcó sin conexión): se reintenta uno
    if (!markId) {
      const pend = notifs.find((n) => !n.leida && readIds.has(n.id) && (markAttempts.get(n.id) || 0) < 3);
      if (pend) { markAttempts.set(pend.id, (markAttempts.get(pend.id) || 0) + 1); fetchNotifs(true, pend.id); }
    }
    return true;
  };

  // Marca avisos como leídos: se ve al instante y se confirma en el servidor, uno por uno
  const markRead = async (ids) => {
    ids.forEach((id) => readIds.add(id));
    saveRead();
    renderNotifs();
    for (const id of ids) if (!String(id).startsWith('upd-')) await fetchNotifs(true, id); // el aviso de actualización es local: no existe en el servidor
  };
  // ----- actualizaciones: compara la versión instalada con la publicada en GitHub -----
  const verNum = (v) => String(v || '0').split('.').map((x) => parseInt(x, 10) || 0);
  const verMayor = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; } return false; };
  const checkUpdate = async () => {
    const r = await new Promise((resolve) => chrome.runtime.sendMessage({ type: 'wam-update' }, (x) => resolve(x || {})));
    const actual = chrome.runtime.getManifest().version;
    const nueva = r.version && verMayor(r.version, actual) ? r.version : '';
    const esApp = !!(chrome.runtime.getManifest() || {}).desktop; // app de escritorio: se actualiza sola desde GitHub Releases
    const detalle = esApp
      ? 'Pulsa «Actualizar» (arriba): se descarga e instala sola y la app se reinicia. Tu sesión de WhatsApp y tu configuración se conservan.'
      : 'Pulsa «Actualizar» (arriba) para traer los archivos nuevos desde GitHub, o descarga el ZIP con el enlace de abajo.';
    updNotif = nueva ? { id: 'upd-' + nueva, tipo: 'importante', titulo: 'Nueva actualización', mensaje: 'Hay una nueva versión de Creatuchat (' + nueva + '; tienes la ' + actual + '). ' + detalle, link: esApp ? REPO_URL_APP + '/releases/latest' : ZIP_URL, fecha: new Date().toISOString(), leida: false } : null;
    const dl = $('#wam-dl');
    dl.classList.toggle('nuevo', !!nueva);
    dl.title = nueva ? 'Nueva actualización disponible (' + nueva + '): pulsa Actualizar' : 'Actualizar: busca una versión nueva y revisa tu licencia y permisos';
    renderNotifs();
    return nueva;
  };
  setTimeout(() => checkUpdate().catch(() => {}), 4000);
  setInterval(() => checkUpdate().catch(() => {}), NOTIF_EVERY_MS);
  $('#wam-avrefresh').onclick = () => { fetchNotifs(true); checkUpdate(); };
  $('#wam-avreadall').onclick = () => markRead(unreadList().map((n) => n.id));
  setInterval(() => fetchNotifs().catch(() => {}), NOTIF_EVERY_MS);

  // ---------- envío ----------
  const fmt = (s) => { s = Math.round(s); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };

  let statsPrefix = '';
  const setStats = (extra = '') => {
    const total = run.total ?? recipients.length;
    $('#wam-stats').textContent = `${statsPrefix}Enviados ${run.sent} · Fallidos ${run.failed} · Total ${total}${extra ? ' — ' + extra : ''}`;
    $('#wam-barfill').style.width = total ? ((run.sent + run.failed) / total) * 100 + '%' : '0%';
  };

  // espera interrumpible; devuelve false si se detuvo
  const wait = async (sec, label) => {
    const end = Date.now() + sec * 1000;
    while (Date.now() < end) {
      if (run.stop) return false;
      if (run.paused) { setStats('Pausado'); await sleep(500); continue; }
      setStats(`${label} ${fmt((end - Date.now()) / 1000)}`);
      await sleep(250);
    }
    return true;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const SAFE_MIN = 1; // segundos: se respeta el intervalo que elija la persona (el riesgo de intervalos cortos solo se advierte)
  const nextDelay = () => {
    if (cfg.auto) {
      // distribución log-normal alrededor del punto medio del rango (como un humano: muchos tiempos
      // cercanos al centro y algunos largos), con piso seguro y cansancio gradual
      const lo = Math.max(SAFE_MIN, cfg.minDelay);
      const hi = Math.max(lo * 1.5, cfg.maxDelay);
      const median = Math.sqrt(lo * hi);
      const fatigue = 1 + Math.min(0.3, run.sent * 0.004);
      let d = median * Math.exp(0.45 * gauss()) * fatigue;
      if (cfg.jitter && Math.random() < 0.1) d *= rnd(1.5, 2.2);
      return Math.min(hi * 2.5, Math.max(lo, d));
    }
    let d = rnd(cfg.minDelay, Math.max(cfg.minDelay, cfg.maxDelay));
    if (cfg.jitter && Math.random() < 0.12) d *= rnd(1.5, 2.5);
    return d;
  };
  // Modo seguro: ritmo de teclado humano (~90–200 ms por carácter, entre 2 y 25 s).
  const typingMs = (txt) => {
    if (!cfg.typing) return 0;
    if (cfg.auto) return Math.min(25000, Math.max(2000, txt.length * rnd(90, 200)));
    return Math.min(7000, Math.max(1200, txt.length * rnd(35, 70)));
  };

  // ----- límites del modo seguro: tope diario real, calentamiento gradual, horario y orden aleatorio -----
  const WARMUP = [30, 60, 100, 150]; // envíos permitidos en cada uno de los primeros días de uso
  const sentToday = () => { const k = dayKey(Date.now()); return sendLog.filter((e) => e.ok && dayKey(e.t) === k).length; };
  const activeDaysBefore = () => {
    const k = dayKey(Date.now());
    return new Set(sendLog.filter((e) => e.ok && dayKey(e.t) !== k).map((e) => dayKey(e.t))).size;
  };
  const dailyAllowance = () => {
    let lim = cfg.dailyLimit;
    if (cfg.auto && cfg.warmup) {
      const d = activeDaysBefore();
      if (d < WARMUP.length) lim = Math.min(lim, WARMUP[d]);
    }
    return lim;
  };
  const hoursActive = () => cfg.auto && cfg.hoursOn && cfg.hourFrom < cfg.hourTo;
  const inWindow = () => { const n = new Date(); const h = n.getHours() + n.getMinutes() / 60; return h >= cfg.hourFrom && h < cfg.hourTo; };
  const secondsToWindow = () => {
    const n = new Date();
    const t = new Date(n);
    t.setHours(cfg.hourFrom, 0, 0, 0);
    if (t <= n) t.setDate(t.getDate() + 1);
    return (t - n) / 1000 + rnd(0, 600); // hasta 10 min extra para no arrancar siempre a la misma hora
  };
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // ----- envío pendiente: se guarda la cola restante para poder retomarla si se cierra la pestaña o se apaga el equipo -----
  let job = null; // { queue, total, sent, failed, source, startedAt }
  const persistJob = () => (job ? chrome.storage.local.set({ wamJob: job }) : chrome.storage.local.remove('wamJob'));
  const renderResume = () => {
    const show = !!(job && job.queue.length) && run.state !== 'running';
    $('#wam-resume').hidden = !show;
    if (!show) return;
    $('#wam-resume-info').textContent = `Quedan ${job.queue.length} de ${job.total} contactos · enviados ${job.sent}, fallidos ${job.failed} · iniciado ` +
      new Date(job.startedAt).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  };
  $('#wam-resume-drop').onclick = () => {
    if (!confirm('¿Descartar el envío pendiente? Los contactos que faltan no recibirán el mensaje.')) return;
    job = null; persistJob(); renderResume();
  };
  $('#wam-resume-go').onclick = () => start(true);

  const start = async (resume = false) => {
    if (run.state === 'running') return;
    if (cfg.ia && cfg.ia.on) {
      const msg = 'La IA está en marcha: pausa la IA (pestaña IA) para hacer un envío masivo. Solo puede funcionar una de las dos a la vez.';
      log(msg, 'err');
      setStats(msg);
      return;
    }
    const requiereLic = (resume === true && job ? job.source : cfg.source) !== 'numeros'; // el envío manual por número es gratis
    if (requiereLic && !enPrueba() && !(await checkLicense())) {
      if (!lic.reason) lic.reason = MSG_LIC();
      gateOpen = true; renderLic();
      return log(lic.reason || 'Licencia no válida', 'err');
    }
    if (resume !== true) {
      if (!recipients.length) return log('No hay destinatarios', 'err');
      if (cfg.source === 'excel' && !excel.rows.length) return log('Carga primero un archivo Excel', 'err');
    } else if (!job || !job.queue.length) return log('No hay un envío pendiente', 'err');
    {
      if (!activeMsgs().length) return log('Escribe al menos un mensaje', 'err');
      const allowedVars = new Set(resume === true ? (job.queue[0].vars ? Object.keys(job.queue[0].vars) : ['nombre']) : varKeys());
      const unknown = new Set();
      activeMsgs().forEach((m) => [...m.matchAll(/{([^{}|]+)}/g)].forEach((x) => { if (!allowedVars.has(norm(x[1]))) unknown.add(x[0]); }));
      if (unknown.size) {
        return log('Variables sin datos: ' + [...unknown].join(' ') + (cfg.source === 'excel' ? ' (no existen como columna en el Excel)' : ' (solo existen al enviar por Excel)'), 'err');
      }
    }
    try { if (!(await call('status')).ready) throw 0; } catch { return log('WhatsApp aún no está listo', 'err'); }
    // Solo avisos: la decisión de enviar es de la persona, aunque supere lo recomendado
    const allowed = dailyAllowance();
    const pending = resume === true ? job.queue.length : recipients.length;
    const avisos = [];
    if (sentToday() + pending > allowed) avisos.push(`• Hoy se recomienda enviar hasta ${allowed} mensajes (ya llevas ${sentToday()}) y este envío tiene ${pending}. Superarlo aumenta el riesgo de que WhatsApp bloquee tu número.`);
    if (hoursActive() && !inWindow()) avisos.push(`• Estás fuera del horario recomendado (${cfg.hourFrom}:00–${cfg.hourTo}:00).`);
    if (cfg.minDelay < 8) avisos.push('• Intervalo mínimo de ' + cfg.minDelay + ' s: menos de 8 s entre mensajes es muy rápido y arriesgado.');
    if (!cfg.auto) avisos.push('• Tiempos aleatorios apagados: los envíos a intervalos fijos son más fáciles de detectar.');
    if (!confirm(`${resume === true ? 'Se reanudará el envío' : 'Se enviarán'} a ${pending} contactos.` +
      (avisos.length ? `\n\nAdvertencias (no se bloquea nada, tú decides):\n${avisos.join('\n')}\n\nVer «Recomendaciones de envío» en la pestaña Envío.` : '') + '\n\n¿Continuar?')) return;
    if (resume !== true && job && job.queue.length && !confirm('Hay un envío pendiente sin terminar. Iniciar uno nuevo lo descartará. ¿Continuar?')) return;

    let queue;
    if (resume === true) {
      queue = [...job.queue];
      run = { state: 'running', sent: job.sent, failed: job.failed, stop: false, paused: false, total: job.total };
    } else {
      queue = cfg.auto ? shuffle([...recipients]) : [...recipients];
      job = { queue, total: queue.length, sent: 0, failed: 0, source: cfg.source, startedAt: Date.now() };
      run = { state: 'running', sent: 0, failed: 0, stop: false, paused: false, total: queue.length };
    }
    statsPrefix = '';
    let processed = 0;
    renderIaRun(); // la IA queda bloqueada mientras dure el envío masivo
    persistJob(); renderResume();
    let nextPauseAt = rndInt(cfg.batchMin, cfg.batchMax);
    let sinceBreak = 0, consecErr = 0, lastLic = Date.now(), avisoLimite = false, avisoHorario = false;
    log('Envío iniciado');

    for (let i = 0; i < queue.length; i++) {
      if (run.stop) break;
      if (requiereLic && Date.now() - lastLic > 30 * 60 * 1000) {
        lastLic = Date.now();
        if (!enPrueba() && !(await checkLicense())) { log('Envío detenido: ' + (lic.reason || 'licencia no válida'), 'err'); break; }
      }
      if (!avisoLimite && sentToday() >= dailyAllowance()) { avisoLimite = true; log(`Aviso: ya enviaste ${sentToday()} hoy, por encima de lo recomendado (${dailyAllowance()}). El envío continúa; hay más riesgo de bloqueo.`, 'err'); }
      if (!avisoHorario && hoursActive() && !inWindow()) { avisoHorario = true; log(`Aviso: envío fuera del horario recomendado (${cfg.hourFrom}:00–${cfg.hourTo}:00). Continúa.`); }
      const r = queue[i];

      if (sinceBreak >= nextPauseAt) {
        const mins = rnd(cfg.pauseMin, Math.max(cfg.pauseMin, cfg.pauseMax));
        log(`Pausa de ${fmt(mins * 60)} (tras ${sinceBreak} mensajes)`);
        if (!(await wait(mins * 60, 'Pausa'))) break;
        sinceBreak = 0;
        nextPauseAt = rndInt(cfg.batchMin, cfg.batchMax);
      }
      while (run.paused && !run.stop) await sleep(500);
      if (run.stop) break;

      const who = r.name || r.id.split('@')[0];
      const text = build(r);
      const msgIdx = lastMsg;
      // se guarda ANTES de enviar: si la pestaña se cierra a mitad, no se repite este contacto (evita duplicados)
      job.queue = queue.slice(i + 1);
      persistJob();
      try {
        let to = r.id;
        if (to.endsWith('@c.us')) {
          const ex = await call('checkNumber', { phone: to.split('@')[0] });
          if (!ex) throw new Error('No tiene WhatsApp');
          to = ex.id;
        }
        if (cfg.skip72) {
          let lt = 0;
          try { lt = (await call('lastMsgTime', { id: to })).t || 0; } catch {}
          if (lt && Date.now() / 1000 - lt < 72 * 3600) { const oe = new Error('conversación con mensajes en las últimas 72 h'); oe.omitir = true; throw oe; }
        }
        setStats(`Enviando a ${who}…`);
        await call('send', { to, text, typingMs: typingMs(text) });
        run.sent++; sinceBreak++; consecErr = 0;
        record({ ok: true, id: r.id, name: r.name, m: msgIdx });
        log(`✓ ${who}`, 'ok');
      } catch (e) {
        if (e.omitir) { // se salta sin contar como envío ni como fallo, y sin esperar el intervalo
          log(`↷ ${who}: omitido (${e.message})`);
          processed++; job.sent = run.sent; job.failed = run.failed; persistJob(); setStats();
          continue;
        }
        run.failed++; consecErr++;
        record({ ok: false, id: r.id, name: r.name, err: e.message });
        log(`✗ ${who}: ${e.message}`, 'err');
        if (consecErr >= cfg.maxErrors) { processed++; job.sent = run.sent; job.failed = run.failed; persistJob(); log(`Detenido: ${consecErr} errores seguidos`, 'err'); break; }
      }
      processed++;
      job.sent = run.sent; job.failed = run.failed;
      persistJob();
      setStats();
      if (i < queue.length - 1 && !(await wait(nextDelay(), 'Próximo en'))) break;
    }
    run.state = 'idle';
    renderIaRun();
    const finished = processed >= queue.length;
    if (finished) job = null; // terminó todo: no queda nada pendiente
    else if (job) job.queue = queue.slice(processed);
    persistJob(); renderResume();
    statsPrefix = finished ? 'Terminado. ' : 'Detenido. ';
    setStats();
    log(finished ? 'Envío terminado' : `Envío detenido. Quedan ${queue.length - processed} contactos pendientes: puedes reanudar`);
  };

  $('#wam-start').onclick = () => start(false);
  const bulkPause = () => {
    run.paused = !run.paused;
    $('#wam-pause').textContent = run.paused ? 'Reanudar' : 'Pausar';
  };
  const bulkStop = () => { run.stop = true; run.paused = false; $('#wam-pause').textContent = 'Pausar'; };
  $('#wam-pause').onclick = bulkPause;
  $('#wam-stop').onclick = bulkStop;

  // ---------- IA: responder chats individuales no leídos (sugerencia o automático) ----------
  // Cada consulta llama a /api/ia-whatsapp (por el service worker) con la conversación; la IA devuelve la
  // respuesta, la etiqueta que corresponde y si hace falta una persona. Solo chats individuales no leídos.
  const IA_SCAN_MS = 2 * 60 * 1000;
  const IA_MAX_PER_SCAN = 5; // consultas a la IA por revisión (control de costo)
  let iaBusy = false;
  let iaSeen = {}; // chatId -> hora del último mensaje del cliente ya atendido (no se vuelve a consultar)
  let iaSug = []; // sugerencias pendientes de aprobar
  let iaHuman = []; // chats que necesitan a una persona
  let iaCount = { day: 0, n: 0 }; // respuestas automáticas enviadas hoy
  let iaPausedDay = 0; // día en que el servidor avisó que se alcanzó el tope de consultas
  let iaEngaged = {}; // chatId -> true: conversaciones que la IA viene atendiendo (se continúan aunque ya no sean "nuevas")
  let iaSentT = {}; // chatId -> hora (segundos) del último mensaje enviado por la IA
  let kwPasosT = {}; // igual que iaPasosT pero para las respuestas por palabra clave sin IA
  let kwSeen = {}; // chatId -> hora (s) del último mensaje del cliente ya atendido por las respuestas por palabra clave
  let iaPasosT = {}; // 'palabra|chatId' -> cuándo (ms) se le enviaron los pasos de esa palabra (para no repetirlos enseguida)
  let iaPause = {}; // chatId -> hasta cuándo (ms) la IA se aparta porque una persona respondió
  const IA_PAUSE_MS = 24 * 3600 * 1000;
  let iaAgain = false; // llegó algo mientras se revisaba: se vuelve a revisar al terminar
  let iaKickT = null;

  const iaDay = () => dayKey(Date.now());
  const iaToday = () => (iaCount.day === iaDay() ? iaCount.n : 0);
  const iaPersist = () => {
    const keys = Object.keys(iaSeen);
    if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((k) => delete iaSeen[k]);
    [iaEngaged, iaSentT].forEach((o) => { const k = Object.keys(o); if (k.length > 500) k.slice(0, k.length - 500).forEach((x) => delete o[x]); });
    Object.keys(iaPause).forEach((k) => { if (iaPause[k] < Date.now()) delete iaPause[k]; });
    chrome.storage.local.set({ wamIa: { seen: iaSeen, sug: iaSug.slice(0, 50), human: iaHuman.slice(0, 50), count: iaCount, engaged: iaEngaged, sentT: iaSentT, pause: iaPause, pasosT: iaPasosT } });
  };
  const setIaStatus = (t) => { $('#wam-iastatus').textContent = t; };
  // mientras se edita la configuración de la IA (pasos, palabras, entrenamiento, etiquetas…) la IA se detiene sola y retoma unos segundos después del último cambio
  const IA_HOLD_MS = 8000;
  let iaHoldUntil = 0, iaHoldTimer = null;
  const iaEditando = () => Date.now() < iaHoldUntil;
  const iaHold = () => {
    if (!cfg.ia.on) return;
    iaHoldUntil = Date.now() + IA_HOLD_MS;
    setIaStatus('IA en pausa mientras editas. Retoma sola unos segundos después de tu último cambio.');
    clearTimeout(iaHoldTimer);
    iaHoldTimer = setTimeout(() => { iaHoldUntil = 0; if (cfg.ia.on) { setIaStatus('IA retomando…'); iaScan(true); } }, IA_HOLD_MS + 100);
  };
  const iaCanRun = () => !!(cfg.ia.on && !iaEditando() && lic.valid && (!cfg.ia.modos.etiquetas || cfg.ia.labels.length > 0) && run.state !== 'running');
  // etiquetas con las que la IA clasifica y etiqueta chats: solo si la modalidad «Por etiquetas» está activa
  const iaEtiquetasClasif = () => (cfg.ia.modos.etiquetas ? cfg.ia.labels : []);
  const iaLabelName = (id) => { const l = data.labels.find((x) => String(x.id) === String(id)); return l ? l.name : String(id); };
  const iaWarn = (t) => { const w = $('#wam-iawarn'); w.textContent = t || ''; w.hidden = !t; };

  const iaAddHuman = (c, motivo, t) => {
    iaHuman = iaHuman.filter((x) => x.chatId !== c.id);
    iaHuman.unshift({ chatId: c.id, name: c.name, motivo, t });
  };

  // ----- palabras clave: la IA se activa en un chat cuando el cliente escribe alguna -----
  const iaNorm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' '); // sin tildes, en minusculas y con espacios o saltos de linea repetidos como uno
  // lista de palabras claves tal como las escribió el usuario (sin repetidas, mínimo 2 letras); se guarda una por línea
  const iaKwLista = (st) => {
    const vistas = new Set();
    return String((st || cfg.ia).palabras || '').split(/[\n,;]+/).map((x) => x.trim()).filter((x) => {
      if (x.length < 2) return false;
      const k = iaNorm(x);
      if (vistas.has(k)) return false;
      vistas.add(k);
      return true;
    });
  };
  const iaKeywords = () => [...new Set(String(cfg.ia.palabras || '').split(/[\n,;]+/).map((x) => iaNorm(x).trim()).filter((x) => x.length >= 2))];
  const iaEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // ¿lo pendiente del cliente (sus mensajes desde la última respuesta del negocio) contiene una palabra clave? No distingue mayúsculas ni tildes. La palabra clave debe EMPEZAR una palabra del mensaje: «precio» encuentra «precio», «Precios» y «¿PRECIO?», pero no «aprecio» (a mitad de palabra).
  // devuelve la palabra clave (tal como la escribió el usuario) que aparece en lo pendiente del cliente, o '' si ninguna
  const iaKwMatch = (c, st) => {
    const lista = iaKwLista(st);
    if (!lista.length) return '';
    const txt = [];
    for (let i = c.msgs.length - 1; i >= 0 && c.msgs[i].de === 'cliente'; i--) if (c.msgs[i].texto) txt.push(c.msgs[i].texto);
    const t = ' ' + iaNorm(txt.join(' \n ')) + ' ';
    return lista.find((k) => new RegExp('(^|[^a-z0-9])' + iaEsc(iaNorm(k).trim())).test(t)) || ''; // inicio de palabra, sin exigir el final (plurales y variantes)
  };
  const iaMatchKw = (c) => !!iaKwMatch(c);
  // ----- modalidades: se pueden activar una o varias -----
  // Las modalidades de "qué chats" se SUMAN (basta con cumplir una): etiquetas, palabras claves, todos, nuevas.
  // "Solo no leídos" es una restricción: limita esos chats a los que tengan mensajes sin leer (y, sola, atiende todos los no leídos).
  const MODOS_QUE = ['etiquetas', 'palabras', 'todos', 'nuevos'];
  const iaModosActivos = () => ['etiquetas', 'palabras', 'todos', 'nuevos', 'noLeidos'].filter((k) => cfg.ia.modos[k]);
  const renderIaModos = () => {
    const m = cfg.ia.modos;
    panel.querySelectorAll('#wam-iamodos input[data-modo]').forEach((i) => { i.checked = !!m[i.dataset.modo]; });
    // cada módulo solo funciona si su modalidad está activa: si no, queda bloqueado (y la IA no lo usa)
    $('#wam-kwslot-ia').hidden = !m.palabras; // las palabras claves y sus pasos solo aparecen con el interruptor «Por palabras claves» encendido
    $('#wam-ialabels-box').hidden = !m.etiquetas; // las etiquetas solo aparecen con el interruptor «Por etiquetas» encendido
    renderIaLabels();
    const nombres = { etiquetas: 'con las etiquetas elegidas', palabras: 'cuando un mensaje entrante tenga una palabra clave', todos: 'todos los chats individuales', nuevos: 'las conversaciones nuevas' };
    const que = MODOS_QUE.filter((k) => m[k]);
    let t;
    if (!iaModosActivos().length) t = 'Activa al menos una modalidad para que la IA pueda funcionar.';
    else if (!que.length) t = 'La IA atiende todos los chats individuales que tengan mensajes sin leer.';
    else {
      t = 'La IA atiende: ' + que.map((k) => nombres[k]).join(' · ') + '.' + (que.length > 1 && !m.todos ? ' Basta con que el chat cumpla UNA de ellas.' : '');
      if (m.todos && que.length > 1) t += ' Con «todos los chats», las demás modalidades no restringen nada.';
      if (m.noLeidos) t += ' Y solo en chats con mensajes sin leer.';
    }
    $('#wam-iamodohint').textContent = t;
  };
  // ¿este chat entra en alguna modalidad activa?
  const iaCalifica = (c) => {
    const m = cfg.ia.modos;
    if (m.noLeidos && !(Number(c.unread) > 0)) return false; // restricción "solo no leídos"
    if (iaEngaged[c.id]) return true; // lo que la IA ya viene atendiendo continúa sin volver a calificar
    if (!MODOS_QUE.some((k) => m[k])) return true; // solo "no leídos": todos los no leídos
    if (m.todos) return true;
    if (m.etiquetas && (c.labels || []).some((l) => cfg.ia.labels.includes(l))) return true;
    if (m.nuevos && c.nuevo) return true;
    if (m.palabras && iaMatchKw(c)) return true;
    return false;
  };
  // qué chats pedirle al puente: con una sola modalidad de etiquetas o de nuevos se le pide solo eso; si no, todos y se filtra acá
  const iaPeticion = () => {
    const m = cfg.ia.modos;
    const soloEtiq = m.etiquetas && !m.palabras && !m.todos && !m.nuevos;
    const soloNuevos = m.nuevos && !m.etiquetas && !m.palabras && !m.todos;
    if (soloEtiq) return { scope: 'etiquetas', limit: 60 };
    if (soloNuevos) return { scope: 'nuevos', limit: 60 };
    return { scope: 'palabras', limit: 120 }; // todos los chats individuales
  };
  // ----- palabras claves como etiquetas: se escribe y con Enter se agrega; la × la quita -----
  // ----- pasos por defecto de cada palabra clave -----
  const PASOS_DEFECTO = ['¡Hola {nombre}! 😊 Gracias por escribirnos.', 'Ya vi tu mensaje sobre «{palabra}». En un momento te ayudo con todo el detalle.'];
  const pasosDefecto = () => PASOS_DEFECTO.map((t) => ({ tipo: 'texto', texto: t }));
  const MAX_PASOS = 6;
  let iaKwSel = ''; // palabra clave (normalizada) seleccionada para editar sus pasos
  // un paso es { tipo: 'texto', texto } o { tipo: 'imagen', imgId, nombre, caption }; se aceptan los pasos antiguos (solo texto, como cadena)
  const iaPasoNorm = (x) => (x && typeof x === 'object' ? x : { tipo: 'texto', texto: String(x || '') });
  // el editor de palabras clave y pasos sirve a dos módulos: «Envío con IA» (cfg.ia) y «Envío Automático» (cfg.kw)
  let kwCtx = 'ia';
  const kwStore = () => (kwCtx === 'kw' ? cfg.kw : cfg.ia);
  const kwPT = () => (kwCtx === 'kw' ? kwPasosT : iaPasosT);
  const iaPasosObj = (nk) => (kwStore().pasos[nk] || (kwStore().pasos[nk] = { on: false, textos: [] }));
  // ----- imágenes de los pasos: se reducen y se guardan aparte (una clave por imagen) para no hacer pesada la configuración -----
  const iaImgCache = {};
  const iaImgKey = (id) => 'wamImg_' + id;
  const iaImgGuardar = async (id, dataUrl) => { iaImgCache[id] = dataUrl; await chrome.storage.local.set({ [iaImgKey(id)]: dataUrl }); };
  const iaImgCargar = async (id) => {
    if (!id) return '';
    if (iaImgCache[id]) return iaImgCache[id];
    const r = await chrome.storage.local.get(iaImgKey(id));
    const v = r && r[iaImgKey(id)];
    if (v) iaImgCache[id] = v;
    return v || '';
  };
  const iaImgBorrar = (id) => { delete iaImgCache[id]; try { chrome.storage.local.remove(iaImgKey(id)); } catch {} };
  const iaImgBorrarPaso = (x) => { const p = iaPasoNorm(x); if ((p.tipo === 'imagen' || p.tipo === 'audio') && p.imgId) iaImgBorrar(p.imgId); };
  // audios de los pasos: se guardan tal cual (sin recodificar) en la misma clave de almacenamiento que las imágenes
  const AUDIO_MAX = 8 * 1024 * 1024;
  const audioEsOgg = (nombre, tipo) => /ogg|opus|oga/i.test(String(tipo || '')) || /\.(ogg|opus|oga)$/i.test(String(nombre || ''));
  const audioMime = (f) => {
    if (audioEsOgg(f.name, f.type)) return 'audio/ogg; codecs=opus'; // formato de las notas de voz de WhatsApp
    if (f.type && /^audio\//.test(f.type)) return f.type;
    const ext = (String(f.name || '').split('.').pop() || '').toLowerCase();
    return { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', amr: 'audio/amr', mpeg: 'audio/mpeg', mp4: 'audio/mp4', '3gp': 'audio/3gpp', weba: 'audio/webm', webm: 'audio/webm', flac: 'audio/flac' }[ext] || '';
  };
  const audioLeer = (f) => new Promise((resolve, reject) => {
    if (f.size > AUDIO_MAX) return reject(new Error('El audio pesa más de 8 MB'));
    const mime = audioMime(f);
    if (!mime) return reject(new Error('Formato no reconocido (usa OGG/OPUS, MP3, M4A, AAC, WAV o AMR)'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('No se pudo leer el audio'));
    fr.onload = () => resolve({ dataUrl: fr.result, mime });
    fr.readAsDataURL(new Blob([f], { type: mime }));
  });
  const iaImg = {
    // reduce la imagen (máx. 1280 px, JPEG) para que pese poco y se envíe rápido
    comprimir: (file) => new Promise((resolve, reject) => {
      if (file.size > 20 * 1024 * 1024) return reject(new Error('La imagen pesa más de 20 MB'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('No se pudo leer la imagen'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('El archivo no es una imagen válida'));
        img.onload = () => {
          const intentar = (max, q) => {
            const k = Math.min(1, max / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
            const cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            const ctx = cv.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // los PNG con fondo transparente quedan sobre blanco
            ctx.drawImage(img, 0, 0, w, h);
            return cv.toDataURL('image/jpeg', q);
          };
          let d = intentar(1280, 0.82);
          if (d.length > 1200000) d = intentar(960, 0.65);
          if (d.length > 1200000) d = intentar(720, 0.55);
          resolve(d);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    }),
  };
  // pasos activos y completos de una palabra clave (texto con contenido o imagen ya elegida), o null
  const iaPasosDe = (k, st) => {
    const p = (st || cfg.ia).pasos[iaNorm(k)];
    if (!p || !p.on) return null;
    const pasos = (p.textos || []).map(iaPasoNorm).filter((x) => (x.tipo === 'imagen' || x.tipo === 'audio' ? !!x.imgId : !!String(x.texto || '').trim()));
    return pasos.length ? { pasos } : null;
  };
  const renderIaPasos = () => {
    const box = $('#wam-iapasos');
    const sel = iaKwLista(kwStore()).find((k) => iaNorm(k) === iaKwSel);
    $('#wam-iapasos-vacio').hidden = !!sel;
    $('#wam-iapasos-cuerpo').hidden = !sel;
    if (!sel) return;
    const p = iaPasosObj(iaKwSel);
    p.textos = p.textos.map(iaPasoNorm);
    $('#wam-iapasos-tit').textContent = (kwCtx === 'ia' ? 'Primeros pasos para «' + sel + '» (antes de que la IA responda)' : 'Pasos para «' + sel + '»');
    $('#iaPasosOn').checked = !!p.on;
    const cont = $('#wam-iapasos-lista');
    cont.innerHTML = '';
    p.textos.forEach((paso, i) => {
      const row = document.createElement('div');
      row.className = 'wam-paso';
      const cab = document.createElement('div');
      cab.className = 'wam-paso-cab';
      const n = document.createElement('b');
      n.textContent = 'Paso ' + (i + 1);
      const tipos = document.createElement('div');
      tipos.className = 'wam-seg wam-seg-mini';
      [['texto', 'Texto'], ['imagen', 'Imagen'], ['audio', 'Audio']].forEach(([tipo, rotulo]) => {
        const b = document.createElement('button');
        b.textContent = rotulo;
        b.className = paso.tipo === tipo ? 'on' : '';
        b.onclick = () => {
          if (paso.tipo === tipo) return;
          iaImgBorrarPaso(paso);
          p.textos[i] = tipo === 'imagen' ? { tipo: 'imagen', imgId: '', nombre: '', caption: '' }
            : tipo === 'audio' ? { tipo: 'audio', imgId: '', nombre: '', mime: '' } : { tipo: 'texto', texto: '' };
          save(); renderIaKwChips();
        };
        tipos.appendChild(b);
      });
      const x = document.createElement('a');
      x.textContent = '×';
      x.title = 'Quitar paso';
      x.onclick = () => { iaImgBorrarPaso(paso); p.textos.splice(i, 1); save(); renderIaKwChips(); };
      cab.append(n, tipos, x);
      row.appendChild(cab);
      if (paso.tipo === 'imagen') {
        const vista = document.createElement('img');
        vista.className = 'wam-paso-img';
        vista.alt = '';
        vista.hidden = !paso.imgId;
        if (paso.imgId) iaImgCargar(paso.imgId).then((d) => { if (d) vista.src = d; else vista.hidden = true; });
        const lab = document.createElement('label');
        lab.className = 'wam-file';
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = 'image/*';
        const sp = document.createElement('span');
        sp.textContent = paso.imgId ? 'Cambiar imagen (' + (paso.nombre || 'imagen') + ')' : 'Elegir imagen…';
        fi.onchange = async () => {
          const f = fi.files && fi.files[0];
          if (!f) return;
          if (!/^image\//.test(f.type || '')) { iaWarn('Elige un archivo de imagen (JPG, PNG, WebP…).'); return; }
          try {
            const dataUrl = await iaImg.comprimir(f);
            if (paso.imgId) iaImgBorrar(paso.imgId);
            const id = 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            await iaImgGuardar(id, dataUrl);
            paso.imgId = id;
            paso.nombre = f.name || 'imagen';
            iaWarn('');
            save(); renderIaKwChips();
          } catch (e) { iaWarn('No se pudo usar la imagen: ' + e.message); }
        };
        lab.append(fi, sp);
        const cap = document.createElement('textarea');
        cap.rows = 2;
        cap.maxLength = 500;
        cap.value = paso.caption || '';
        cap.placeholder = 'Texto que acompaña la imagen (opcional)';
        cap.oninput = () => { paso.caption = cap.value; save(); };
        row.append(vista, lab, cap);
      } else if (paso.tipo === 'audio') {
        const player = document.createElement('audio');
        player.controls = true;
        player.style.cssText = 'display:block;width:100%;margin:6px 0';
        player.hidden = !paso.imgId;
        if (paso.imgId) iaImgCargar(paso.imgId).then((d) => { if (d) player.src = d; else player.hidden = true; });
        const lab = document.createElement('label');
        lab.className = 'wam-file';
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = 'audio/*,.ogg,.opus,.oga,.mp3,.m4a,.aac,.wav,.amr,.3gp,.flac';
        const sp = document.createElement('span');
        sp.textContent = paso.imgId ? 'Cambiar audio (' + (paso.nombre || 'audio') + ')' : 'Elegir audio…';
        fi.onchange = async () => {
          const f = fi.files && fi.files[0];
          if (!f) return;
          try {
            const { dataUrl, mime } = await audioLeer(f);
            if (paso.imgId) iaImgBorrar(paso.imgId);
            const id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            await iaImgGuardar(id, dataUrl);
            paso.imgId = id;
            paso.nombre = f.name || 'audio';
            paso.mime = mime;
            iaWarn('');
            save(); renderIaKwChips();
          } catch (e) { iaWarn('No se pudo usar el audio: ' + e.message); }
        };
        lab.append(fi, sp);
        const nota = document.createElement('div');
        nota.className = 'wam-hint';
        nota.textContent = 'Los audios OGG/OPUS (los de WhatsApp) se envían como nota de voz; MP3, M4A, WAV, AAC y AMR, como archivo de audio. Máximo 8 MB.';
        row.append(player, lab, nota);
      } else {
        const ta = document.createElement('textarea');
        ta.rows = 2;
        ta.maxLength = 500;
        ta.value = paso.texto || '';
        ta.placeholder = 'Mensaje que se envía en este paso';
        ta.oninput = () => { paso.texto = ta.value; save(); renderIaKwChips(true); };
        row.appendChild(ta);
      }
      cont.appendChild(row);
    });
    $('#wam-iapaso-add').disabled = p.textos.length >= MAX_PASOS;
  };
  // sinPasos=true: solo actualiza las marcas ⚡ (se usa mientras se escribe en un paso, sin reconstruir el panel)
  const renderIaKwChips = (sinPasos) => {
    const cont = $('#wam-kwchips');
    const input = $('#iaKwInput');
    cont.querySelectorAll('.wam-chip').forEach((c) => c.remove());
    iaKwLista(kwStore()).forEach((k, i) => {
      const nk = iaNorm(k);
      const chip = document.createElement('span');
      chip.className = 'wam-chip' + (iaKwSel === nk ? ' sel' : '');
      const t = document.createElement('span');
      t.textContent = (iaPasosDe(k, kwStore()) ? '⚡ ' : '') + k;
      t.title = 'Toca para configurar sus pasos';
      t.onclick = () => { iaKwSel = iaKwSel === nk ? '' : nk; renderIaKwChips(); };
      const x = document.createElement('a');
      x.textContent = '×';
      x.title = 'Quitar';
      x.onclick = () => iaKwQuitar(i);
      chip.append(t, x);
      cont.insertBefore(chip, input);
    });
    if (!sinPasos) renderIaPasos();
  };
  const iaKwCambio = () => { save(); renderIaKwChips(); if (kwCtx === 'ia' && cfg.ia.on && cfg.ia.modos.palabras) iaScan(true); };
  // agrega una o varias palabras (separadas por coma, punto y coma o salto de línea); devuelve true si agregó alguna nueva
  const iaKwAdd = (texto) => {
    const nuevas = String(texto || '').split(/[\n,;]+/).map((x) => x.trim()).filter((x) => x.length >= 2);
    if (!nuevas.length) return false;
    const lista = iaKwLista(kwStore());
    const claves = new Set(lista.map(iaNorm));
    let agregadas = 0;
    nuevas.forEach((x) => {
      if (claves.has(iaNorm(x))) return;
      lista.push(x); claves.add(iaNorm(x)); agregadas++;
      const p = iaPasosObj(iaNorm(x));
      if (!p.on && !iaPasosDe(x, kwStore())) { p.on = true; p.textos = pasosDefecto(); } // una palabra nueva nace con los pasos activados: primero se envían y luego responde la IA
    });
    if (!agregadas) return false;
    kwStore().palabras = lista.join('\n').slice(0, 2000);
    iaKwSel = iaNorm(nuevas[nuevas.length - 1]); // se abre su panel de pasos para configurarlos enseguida
    iaKwCambio();
    return true;
  };
  const iaKwQuitar = (i) => {
    const lista = iaKwLista(kwStore());
    const [quitada] = lista.splice(i, 1);
    if (quitada) {
      const po = kwStore().pasos[iaNorm(quitada)];
      if (po && po.textos) po.textos.forEach(iaImgBorrarPaso); // sus imágenes guardadas también se borran
      delete kwStore().pasos[iaNorm(quitada)];
      Object.keys(kwPT()).forEach((k) => { if (k.startsWith(iaNorm(quitada) + '|')) delete kwPT()[k]; });
      if (iaKwSel === iaNorm(quitada)) iaKwSel = '';
    }
    kwStore().palabras = lista.join('\n');
    iaKwCambio();
  };
  {
    const kwIn = $('#iaKwInput');
    kwIn.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
        e.preventDefault();
        iaKwAdd(kwIn.value);
        kwIn.value = '';
      } else if (e.key === 'Backspace' && !kwIn.value) { // con el cuadro vacío, Borrar quita la última
        const l = iaKwLista(kwStore());
        if (l.length) iaKwQuitar(l.length - 1);
      }
    };
    kwIn.onblur = () => { if (kwIn.value.trim()) { iaKwAdd(kwIn.value); kwIn.value = ''; } }; // lo escrito no se pierde al salir del cuadro
    kwIn.onpaste = (e) => {
      const t = ((e.clipboardData || window.clipboardData) && (e.clipboardData || window.clipboardData).getData('text')) || '';
      if (/[\n,;]/.test(t)) { e.preventDefault(); iaKwAdd(t); } // pegar "precio, cita, info" crea una etiqueta por palabra
    };
    $('#wam-kwchips').onclick = (e) => { if (!(e.target.closest && e.target.closest('.wam-chip'))) kwIn.focus(); };
  }
  $('#iaPasosOn').onchange = (e) => {
    if (!iaKwSel) return;
    const p = iaPasosObj(iaKwSel);
    p.on = e.target.checked;
    Object.keys(kwPT()).forEach((k) => { if (k.startsWith(iaKwSel + '|')) delete kwPT()[k]; }); // al apagar/encender los pasos se olvida a quién ya se enviaron (sirve para volver a probar)
    if (p.on && !iaPasosDe(iaKwSel, kwStore())) { p.textos.forEach(iaImgBorrarPaso); p.textos = pasosDefecto(); } // al activarlos por primera vez (sin pasos completos) se cargan los pasos por defecto
    save(); renderIaKwChips();
  };
  $('#wam-iapaso-add').onclick = () => {
    if (!iaKwSel) return;
    const p = iaPasosObj(iaKwSel);
    if (p.textos.length >= MAX_PASOS) return;
    p.textos.push({ tipo: 'texto', texto: '' });
    save(); renderIaPasos();
  };
  $('#wam-iapaso-def').onclick = () => {
    if (!iaKwSel) return;
    const p = iaPasosObj(iaKwSel);
    if (iaPasosDe(iaKwSel, kwStore()) && !confirm('Se reemplazarán los pasos actuales por los pasos por defecto. ¿Continuar?')) return;
    p.textos.forEach(iaImgBorrarPaso);
    p.textos = pasosDefecto();
    save(); renderIaKwChips();
  };
  // mueve el editor de palabras clave al módulo indicado ('ia' o 'kw') y lo deja trabajando con sus datos
  const KW_MORE_IA = "Escribe una palabra o frase y pulsa <b>Enter</b> para agregarla; toca la × para quitarla; <b>toca una palabra</b> para configurar sus pasos (⚡ = tiene pasos activos). No distingue mayúsculas, minúsculas ni tildes («PRECIO», «Precio» y «precio» son lo mismo), y detecta la palabra aunque lleve más letras al final: «precio» también encuentra «precios». Desde que se activa en un chat, el asistente sigue la conversación aunque el cliente ya no use la palabra.";
  const KW_MORE_KW = 'Escribe una palabra o frase y pulsa Enter para agregarla; toca la × para quitarla; toca una palabra para configurar sus pasos (⚡ = tiene pasos activos). No distingue mayúsculas, minúsculas ni tildes, y detecta la palabra aunque lleve más letras al final («precio» también encuentra «precios»). Cada cliente recibe los pasos de una palabra como máximo una vez cada 12 horas.';
  const kwMount = (ctx) => {
    kwCtx = ctx;
    iaKwSel = '';
    const slot = $(ctx === 'kw' ? '#wam-kwslot-kw' : '#wam-kwslot-ia');
    const box = $('#wam-iakwbox');
    if (box.parentNode !== slot) slot.appendChild(box);
    $('#wam-kwtitle').textContent = ctx === 'kw' ? 'Palabras claves para responder automáticamente' : 'Palabras claves para activar al asistente';
    $('#wam-kwsw-small').textContent = ctx === 'kw' ? 'Cuando el cliente escriba esta palabra, se mandan estos pasos en orden, uno tras otro.' : 'Cuando el cliente escriba esta palabra, se mandan en orden estos primeros pasos; solo después la IA empieza a responder.';
    $('#wam-kwmore-p').textContent = ctx === 'kw' ? KW_MORE_KW : KW_MORE_IA;
    renderIaKwChips();
  };
  const iaSetModo = (clave, on) => {
    cfg.ia.modos[clave] = !!on;
    save();
    renderIaModos();
    if (!iaModosActivos().length && cfg.ia.on) { cfg.ia.on = false; save(); renderIaRun(); iaWarn('La IA se pausó: tiene que haber al menos una modalidad activa.'); }
    else if (cfg.ia.on) iaScan(true);
  };
  panel.querySelectorAll('#wam-iamodos input[data-modo]').forEach((i) => { i.onchange = () => iaSetModo(i.dataset.modo, i.checked); });

  // ----- horario de trabajo de la IA: hora de inicio y hora de cierre -----
  const iaMin = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const iaHorarioActivo = () => !!cfg.ia.horarioOn && iaMin(cfg.ia.inicio) !== null && iaMin(cfg.ia.cierre) !== null && iaMin(cfg.ia.inicio) !== iaMin(cfg.ia.cierre);
  const iaEnHorario = () => {
    const a = iaMin(cfg.ia.inicio), c = iaMin(cfg.ia.cierre);
    const n = new Date(), ahora = n.getHours() * 60 + n.getMinutes();
    return a < c ? ahora >= a && ahora < c : ahora >= a || ahora < c; // si el cierre es menor que el inicio, la jornada cruza la medianoche
  };
  const renderIaHorario = () => {
    $('#wam-iahorario').textContent = iaHorarioActivo()
      ? 'La IA responde de ' + cfg.ia.inicio + ' a ' + cfg.ia.cierre + (iaMin(cfg.ia.cierre) < iaMin(cfg.ia.inicio) ? ' (cruza la medianoche)' : '') + '. Fuera de ese horario no contesta; al iniciar la jornada atiende lo que quedó pendiente.'
      : 'La IA responde a cualquier hora.';
  };

  // ----- Iniciar / Pausar de la IA (independiente del envío masivo) -----
  // Solo puede funcionar UNA de las dos cosas: la IA o un envío masivo (incluida la reactivación con IA).
  const renderIaRun = () => {
    const on = !!cfg.ia.on;
    const masivo = run.state === 'running';
    $('#wam-iastart').disabled = on || masivo;
    $('#wam-iastart').textContent = on ? 'IA en marcha' : 'Iniciar IA';
    $('#wam-iapause').disabled = !on;
    $('#wam-start').disabled = on; // envío masivo bloqueado mientras la IA está en marcha
    $('#wam-hint-bulk').hidden = !on;
    $('#wam-hint-ia').hidden = !masivo;
  };

  // ----- entrenamiento: lo escrito es un borrador hasta pulsar «Reiniciar IA» -----
  // ----- entrenamiento como lista de instrucciones (al servidor se envía como texto numerado en cfg.ia.instrucciones) -----
  const INSTR_IDEAS = ['Responde sin emojis.', 'Usa frases cortas.', 'Termina siempre con una pregunta.', 'Antes de ofrecer algo, haz un diagnóstico preguntando la situación actual del cliente.', 'No inventes precios; si no los sé, pasa el chat a una persona.', 'Atiendo de lunes a sábado de 9:00 a 18:00.'];
  const instrJoin = (lista) => (lista || []).map((t) => String(t).trim()).filter(Boolean).map((t, k) => (k + 1) + '. ' + t).join('\n').slice(0, 3000);
  const instrGuardar = () => {
    cfg.ia.instrucciones = instrJoin(cfg.ia.instrLista);
    const n = $('#iaInstrCount'); if (n) n.textContent = cfg.ia.instrucciones.length + ' / 3000 caracteres';
    save(); renderIaTrain();
  };
  const instrRender = (foco) => {
    const box = $('#iaInstrList');
    box.innerHTML = '';
    if (!cfg.ia.instrLista.length) { const e = document.createElement('div'); e.className = 'wam-hint'; e.textContent = 'Aún no hay instrucciones. Pulsa «Agregar instrucción» o toca una idea rápida.'; box.appendChild(e); }
    cfg.ia.instrLista.forEach((txt, k) => {
      const row = document.createElement('div'); row.className = 'wam-irow';
      const num = document.createElement('span'); num.className = 'wam-inum'; num.textContent = k + 1;
      const ta = document.createElement('textarea'); ta.rows = 2; ta.maxLength = 400; ta.value = txt; ta.placeholder = 'Ej: Responde sin emojis.';
      ta.oninput = () => { cfg.ia.instrLista[k] = ta.value; instrGuardar(); };
      ta.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); cfg.ia.instrLista.splice(k + 1, 0, ''); instrRender(k + 1); }
        else if (e.key === 'Backspace' && !ta.value && cfg.ia.instrLista.length) { e.preventDefault(); cfg.ia.instrLista.splice(k, 1); instrGuardar(); instrRender(Math.max(0, k - 1)); }
      };
      const x = document.createElement('a'); x.className = 'wam-ix'; x.textContent = '×'; x.title = 'Quitar esta instrucción';
      x.onclick = () => { cfg.ia.instrLista.splice(k, 1); instrGuardar(); instrRender(); };
      row.append(num, ta, x); box.appendChild(row);
      if (foco === k) setTimeout(() => ta.focus(), 0);
    });
    const n = $('#iaInstrCount'); if (n) n.textContent = (cfg.ia.instrucciones || '').length + ' / 3000 caracteres';
  };
  const instrIdeas = () => {
    const box = $('#iaInstrIdeas'); box.innerHTML = '';
    INSTR_IDEAS.forEach((t) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'wam-idea'; b.textContent = '+ ' + t;
      b.onclick = () => { if (cfg.ia.instrLista.length >= 30) return; if (!cfg.ia.instrLista.includes(t)) cfg.ia.instrLista.push(t); instrGuardar(); instrRender(); };
      box.appendChild(b);
    });
  };
  const iaTrainDirty = () => (cfg.ia.instrucciones || '') !== (cfg.ia.instrAplicadas || '');
  const renderIaTrain = () => {
    const d = iaTrainDirty();
    $('#wam-iatrain').hidden = !d;
    $('#wam-iaupdate').disabled = !d;
  };

  // ----- pantalla -----
  const renderIaLabels = () => {
    const el = $('#wam-ialabels');
    el.innerHTML = '';
    if (!data.labels.length) { el.textContent = 'No hay etiquetas (requiere WhatsApp Business) o aún no se cargaron.'; return; }
    data.labels.forEach((lb) => {
      const l = document.createElement('label');
      const i = document.createElement('input');
      i.type = 'checkbox';
      i.checked = cfg.ia.labels.includes(String(lb.id));
      i.disabled = !cfg.ia.modos.etiquetas; // bloqueadas mientras «Por etiquetas» esté apagada
      i.onchange = () => {
        const id = String(lb.id);
        cfg.ia.labels = i.checked ? [...new Set([...cfg.ia.labels, id])] : cfg.ia.labels.filter((x) => x !== id);
        if (cfg.ia.modos.etiquetas && !cfg.ia.labels.length && cfg.ia.on) { cfg.ia.on = false; renderIaRun(); iaWarn('La IA se pausó: tiene que haber al menos una etiqueta.'); }
        save();
        if (cfg.ia.on) iaScan(true);
      };
      const s = document.createElement('span');
      s.textContent = lb.name;
      l.append(i, s);
      el.appendChild(l);
    });
  };
  const renderIaSug = () => {
    const box = $('#wam-iasug');
    if (!box) return; // el modo sugerencia ya no existe
    box.innerHTML = '';
    if (!iaSug.length) { box.textContent = 'No hay sugerencias pendientes.'; return; }
    iaSug.forEach((s) => {
      const card = document.createElement('div');
      card.className = 'wam-iacard';
      const h = document.createElement('b');
      h.textContent = s.name;
      const q = document.createElement('div');
      q.className = 'wam-hint';
      q.textContent = 'Cliente: ' + s.lastText;
      let ta = null;
      if (s.pasos) { // la palabra clave tiene pasos por defecto: se aprueban todos juntos
        const tit = document.createElement('div');
        tit.className = 'wam-hint';
        tit.textContent = 'Pasos de «' + s.palabra + '» (se envían en orden; luego la IA continúa la conversación):';
        card.append(h, q, tit);
        s.pasos.forEach((x, i) => {
          const p = iaPasoNorm(x);
          const d = document.createElement('div');
          d.className = 'wam-iapaso';
          d.textContent = (i + 1) + '. ' + (p.tipo === 'audio' ? '🎤 Audio' + (p.nombre ? ': ' + p.nombre : '') : p.tipo === 'imagen' ? '🖼 Imagen' + (p.nombre ? ': ' + p.nombre : '') + (p.caption ? ' — «' + p.caption + '»' : '') : p.texto);
          card.appendChild(d);
        });
      } else {
        ta = document.createElement('textarea');
        ta.rows = 3;
        ta.value = s.respuesta;
        card.append(h, q, ta);
      }
      if (s.etiquetaId) {
        const tg = document.createElement('div');
        tg.className = 'wam-hint';
        tg.textContent = 'Etiqueta: ' + iaLabelName(s.etiquetaId);
        card.appendChild(tg);
      }
      const row = document.createElement('div');
      row.className = 'wam-row';
      const ok = document.createElement('button');
      ok.className = 'wam-btn';
      ok.textContent = s.pasos ? 'Enviar pasos' : 'Enviar';
      ok.onclick = async () => { ok.disabled = true; if (s.pasos) await iaApprovePasos(s); else await iaApprove(s, ta.value); ok.disabled = false; };
      const no = document.createElement('button');
      no.className = 'wam-btn alt';
      no.textContent = 'Descartar';
      no.onclick = () => { iaSug = iaSug.filter((x) => x.chatId !== s.chatId); iaPersist(); renderIaSug(); };
      row.append(ok, no);
      card.appendChild(row);
      box.appendChild(card);
    });
  };
  const renderIaMetrics = () => {
    const hoy = iaDay();
    $('#ik-state').textContent = cfg.ia.on ? (iaEditando() ? 'Editando' : 'Activa') : 'Pausada';
    $('#ik-today').textContent = iaToday();
    $('#ik-total').textContent = iaCount.total || 0;
    $('#ik-steps').textContent = Object.values(iaPasosT).filter((t) => dayKey(t) === hoy).length;
    $('#ik-chats').textContent = Object.keys(iaEngaged).length;
    $('#ik-human').textContent = iaHuman.length;
  };
  const renderIaHuman = () => {
    renderIaMetrics();
    const box = $('#wam-iahuman');
    box.innerHTML = '';
    if (!iaHuman.length) { box.textContent = 'Ninguno.'; return; }
    iaHuman.forEach((h) => {
      const d = document.createElement('div');
      d.className = 'wam-iahuman';
      const x = document.createElement('a');
      x.textContent = '×';
      x.title = 'Quitar de la lista';
      x.onclick = () => { iaHuman = iaHuman.filter((y) => y.chatId !== h.chatId); iaPersist(); renderIaHuman(); };
      const t = document.createElement('span');
      t.textContent = h.name + ' — ' + (h.motivo || 'requiere a una persona');
      d.append(x, t);
      box.appendChild(d);
    });
  };
  const syncIa = () => {
    renderIaRun();
    renderIaKwChips();
    renderIaModos();
    instrRender();
    renderIaTrain();
    $('#iaHorarioOn').checked = !!cfg.ia.horarioOn;
    $('#iaInicio').value = cfg.ia.inicio;
    $('#iaCierre').value = cfg.ia.cierre;
    renderIaHorario();
    renderIaLabels(); renderIaSug(); renderIaHuman();
  };

  // ----- acciones -----
  const iaApplyLabel = async (chatId, labelId, chatLabels) => {
    if (!labelId || !cfg.ia.modos.etiquetas) return; // con «Por etiquetas» apagada no se toca ninguna etiqueta
    const remove = cfg.ia.labels.filter((id) => id !== String(labelId) && (chatLabels || []).includes(id));
    try { await call('iaSetLabel', { chatId, add: String(labelId), remove }); } catch (e) { log('No se pudo etiquetar: ' + e.message, 'err'); }
  };
  // «escribiendo…» visible ~3 s + un tiempo según el largo del texto (~45 ms por letra, tope 15 s), con una pequeña variación al azar
  const iaTyping = (t) => Math.round(Math.min(15000, 3000 + String(t).length * 45) * (0.92 + Math.random() * 0.16));
  const iaDeliver = async (chat, text, labelId) => {
    await call('send', { to: chat.id, text, typingMs: iaTyping(text) });
    iaSentT[chat.id] = Math.floor(Date.now() / 1000); // para distinguir luego si una persona del equipo tomó el chat
    iaEngaged[chat.id] = true; // la IA continúa esta conversación aunque deje de ser "nueva"
    iaPersist();
    await iaApplyLabel(chat.id, labelId, chat.labels);
  };
  // Envía los pasos de una palabra clave en orden (con pausas cortas) y deja el chat "en atención" de la IA:
  // cuando el cliente responda, la IA continúa la conversación con los pasos ya en el historial.
  // los pasos de una palabra se envían a un chat una vez cada 12 h (aunque la IA ya lo estuviera atendiendo)
  const IA_PASOS_MS = 12 * 3600 * 1000;
  const iaPasosKey = (kw, chatId) => iaNorm(kw) + '|' + chatId;
  const iaPasosRecientes = (kw, chatId, mapa) => Date.now() - ((mapa || iaPasosT)[iaPasosKey(kw, chatId)] || 0) < IA_PASOS_MS;
  // opts.engage=false: respuestas por palabra clave SIN IA (el chat no queda «en atención» de la IA ni va a su lista de personas)
  const iaEnviarPasos = async (chat, kw, pasos, opts = {}) => {
    const engage = opts.engage !== false;
    const vars = (t) => String(t || '').replace(/\{nombre\}/gi, chat.name || '').replace(/\{palabra\}/gi, kw).replace(/ +([,!.?])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
    let enviados = 0;
    try {
      for (let i = 0; i < pasos.length; i++) {
        if (engage && !lic.valid) break; // las respuestas por palabra clave sin IA no requieren licencia
        const paso = iaPasoNorm(pasos[i]);
        if (paso.tipo === 'imagen') {
          const dataUrl = await iaImgCargar(paso.imgId);
          if (!dataUrl) throw new Error('no se encontró la imagen del paso ' + (i + 1) + ' (vuelve a elegirla)');
          await call('sendImage', { to: chat.id, dataUrl, caption: vars(paso.caption), filename: paso.nombre || 'imagen.jpg' });
        } else if (paso.tipo === 'audio') {
          const dataUrl = await iaImgCargar(paso.imgId);
          if (!dataUrl) throw new Error('no se encontró el audio del paso ' + (i + 1) + ' (vuelve a elegirlo)');
          await call('sendAudio', { to: chat.id, dataUrl, filename: paso.nombre || 'audio', ptt: audioEsOgg(paso.nombre, paso.mime) });
        } else {
          const t = vars(paso.texto);
          if (!t) continue;
          await call('send', { to: chat.id, text: t, typingMs: iaTyping(t) });
        }
        if (engage) iaSentT[chat.id] = Math.floor(Date.now() / 1000);
        enviados++;
        if (i < pasos.length - 1) await sleep(rnd(1500, 3000));
      }
      if (!enviados) return false; // no se envió ningún paso: el chat no queda en atención de la IA
      if (engage) { iaEngaged[chat.id] = true; iaPersist(); }
      log('✓ Pasos de «' + kw + '» enviados a ' + chat.name, 'ok');
      return true;
    } catch (e) {
      if (engage) iaAddHuman({ id: chat.id, name: chat.name }, 'No se pudieron enviar los pasos: ' + e.message, 0);
      log('✗ Pasos para ' + chat.name + ': ' + e.message, 'err');
      return false;
    }
  };
  const iaApprovePasos = async (s) => {
    if (!lic.valid) return log('Licencia no válida', 'err');
    if (await iaEnviarPasos({ id: s.chatId, name: s.name, labels: s.labels }, s.palabra, s.pasos)) {
      iaSug = iaSug.filter((x) => x.chatId !== s.chatId);
      iaPersist(); renderIaSug();
    }
  };
  const iaApprove = async (s, text) => {
    const t = String(text || '').trim();
    if (!t) return;
    if (!lic.valid) return log('Licencia no válida', 'err');
    try {
      await iaDeliver({ id: s.chatId, labels: s.labels }, t, s.etiquetaId);
      iaSug = iaSug.filter((x) => x.chatId !== s.chatId);
      iaPersist(); renderIaSug();
      log('✓ IA (aprobada): ' + s.name, 'ok');
    } catch (e) {
      log('✗ No se pudo enviar a ' + s.name + ': ' + e.message, 'err');
    }
  };
  const iaAsk = (c) => new Promise((resolve) => {
    const mensajes = c.msgs.filter((m) => m.texto && m.texto.trim()).map((m) => ({ de: m.de, texto: m.texto, t: m.t }));
    chrome.runtime.sendMessage({
      type: 'wam-ia',
      payload: {
        token: lic.token, numero: lic.number, contacto: c.name, mensajes,
        es_nuevo: !!c.nuevo,
        etiquetas: iaEtiquetasClasif().map((id) => ({ id, nombre: iaLabelName(id) })),
        instrucciones: cfg.ia.instrAplicadas, // solo el entrenamiento ya aplicado con «Reiniciar IA»
      },
    }, (x) => resolve(x || { error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'sin respuesta' }));
  });
  // ----- revisión de chats -----
  const iaInFlight = new Set(); // chats que se están consultando ahora (evita atender dos veces el mismo)
  // onlyIds: revisión RÁPIDA solo de los chats que acaban de recibir un mensaje (no recorre todos los chats)
  const iaScan = async (manual = false, onlyIds = null) => {
    const full = !onlyIds;
    if (full && iaBusy) { iaAgain = true; return; } // se repite apenas termine la revisión completa en curso
    if (!iaCanRun()) { if (manual && !iaEditando()) setIaStatus('Activa la IA y elige al menos una etiqueta.'); return; }
    const auto = true;
    if (iaPausedDay === iaDay()) return setIaStatus('Se alcanzó el tope diario de consultas de IA. Continúa mañana.');
    if (auto && iaHorarioActivo() && !iaEnHorario()) return setIaStatus('Fuera del horario de trabajo (' + cfg.ia.inicio + '–' + cfg.ia.cierre + '). La IA retoma a las ' + cfg.ia.inicio + '.');
    if (full) iaBusy = true;
    let hayMas = false; // quedaron chats pendientes por el tope de consultas por revisión
    try {
      const st = await call('status');
      if (!st.ready) { setTimeout(() => iaScan(false), 5000); return setIaStatus('Esperando a que WhatsApp termine de cargar…'); }
      setIaStatus('Revisando chats…');
      const pet = iaPeticion();
      const cands = await call('iaCandidates', { scope: pet.scope, labelIds: cfg.ia.labels, limit: pet.limit, maxAgeSec: full ? cfg.ia.horas * 3600 : 0, incluir: Object.keys(iaEngaged), solo: onlyIds || undefined });
      let asked = 0;
      let nuevas = 0;
      const dg = { cands: cands.length, atendidos: 0, leidos: 0, sinModo: 0 }; // para explicar por qué no se atendió un chat
      let aviso = ''; // problema de esta revisión: se muestra en lugar del resumen
      for (const c of cands) {
        if (!iaCanRun()) break;
        if (iaInFlight.has(c.id)) continue; // ya se está atendiendo (revisión rápida y completa a la vez)
        const last = c.msgs[c.msgs.length - 1];
        if (iaPause[c.id] && iaPause[c.id] > Date.now()) continue; // una persona tomó este chat
        const enviadoIA = iaSentT[c.id];
        if (enviadoIA && c.msgs.some((m) => m.de === 'yo' && m.t > enviadoIA + 20)) {
          // alguien del equipo escribió después de la IA: la IA se aparta de este chat
          iaPause[c.id] = Date.now() + IA_PAUSE_MS;
          delete iaEngaged[c.id];
          log('IA en pausa 24 h en ' + c.name + ': una persona respondió');
          continue;
        }
        if (!last || last.de !== 'cliente') continue; // ya respondió el negocio
        if (cfg.ia.horas > 0 && Date.now() / 1000 - last.t > cfg.ia.horas * 3600) continue; // mensaje demasiado viejo (0 = sin límite)
        if ((iaSeen[c.id] || 0) >= last.t) { dg.atendidos++; continue; } // ya atendido
        if (!iaCalifica(c)) { if (cfg.ia.modos.noLeidos && !(Number(c.unread) > 0)) dg.leidos++; else dg.sinModo++; continue; } // no entra en ninguna modalidad activa
        // palabra clave con pasos por defecto: se envían apenas llega la palabra; la IA continúa cuando el cliente responda
        if (cfg.ia.modos.palabras) {
          const kw = iaKwMatch(c);
          const paso = kw ? iaPasosDe(kw) : null;
          if (kw && !paso) log('Palabra «' + kw + '» detectada en ' + c.name + ', pero no tiene pasos activos: responde la IA directamente');
          if (paso && iaPasosRecientes(kw, c.id)) log('Palabra «' + kw + '» en ' + c.name + ': sus pasos ya se enviaron hace menos de 12 h, responde la IA');
          else if (paso) {
            iaSeen[c.id] = last.t;
            if (!auto) {
              iaSug = iaSug.filter((x) => x.chatId !== c.id);
              iaSug.unshift({ chatId: c.id, name: c.name, labels: c.labels, lastText: last.texto.slice(0, 200), respuesta: '', pasos: paso.pasos, palabra: kw, etiquetaId: '', t: last.t });
              nuevas++;
            } else {
              iaInFlight.add(c.id);
              try { if (await iaEnviarPasos({ id: c.id, name: c.name, labels: c.labels }, kw, paso.pasos)) { iaPasosT[iaPasosKey(kw, c.id)] = Date.now(); iaPersist(); } } finally { iaInFlight.delete(c.id); }
            }
            continue;
          }
        }
        if (asked >= IA_MAX_PER_SCAN) { hayMas = true; break; } // el resto sigue en la próxima revisión (que arranca enseguida)
        if (!last.texto || last.tipo !== 'chat') {
          iaAddHuman(c, 'El último mensaje no es de texto (foto, audio, sticker…)', last.t);
          iaSeen[c.id] = last.t;
          continue;
        }
        asked++;
        iaInFlight.add(c.id);
        try {
          const r = await iaAsk(c);
          if (r.status === 429) { iaPausedDay = iaDay(); aviso = 'Se alcanzó el tope diario de consultas de IA. Continúa mañana.'; break; }
          if (r.status !== 200 || !r.data) { aviso = 'La IA no respondió (' + (r.error || 'HTTP ' + r.status) + '). Se reintenta en la próxima revisión.'; break; }
          if (r.data.valida === false) { aviso = 'Licencia: ' + (LIC_REASONS[r.data.motivo] || 'no válida'); break; }
          iaSeen[c.id] = last.t;
          const d = r.data;
          if (d.sin_respuesta) continue; // la charla llegó a un cierre ("gracias", "ok"): no hay nada que contestar
          if (d.requiere_humano || !d.respuesta) { delete iaEngaged[c.id]; iaAddHuman(c, d.motivo || 'La IA prefirió que responda una persona', last.t); continue; }
          if (!auto) {
            iaSug = iaSug.filter((x) => x.chatId !== c.id);
            iaSug.unshift({ chatId: c.id, name: c.name, labels: c.labels, lastText: last.texto.slice(0, 200), respuesta: d.respuesta, etiquetaId: d.etiqueta_id || '', t: last.t });
            nuevas++;
            continue;
          }
          // automático: responde enseguida (el cliente está en plena conversación; las pausas son solo para envíos masivos)
          try {
            await iaDeliver(c, d.respuesta, d.etiqueta_id);
            iaCount = { day: iaDay(), n: iaToday() + 1, total: (iaCount.total || 0) + 1 };
            log('✓ IA respondió a ' + c.name, 'ok');
          } catch (e) {
            iaAddHuman(c, 'No se pudo enviar la respuesta: ' + e.message, last.t);
            log('✗ IA no pudo responder a ' + c.name + ': ' + e.message, 'err');
          }
        } finally {
          iaInFlight.delete(c.id);
        }
      }
      iaPersist(); renderIaSug(); renderIaHuman();
      setIaStatus(aviso || 'IA activa · respuestas hoy: ' + iaToday() + ' · requieren persona: ' + iaHuman.length + (nuevas ? ' · ' + nuevas + ' nuevas' : '') + (full ? ' · revisó ' + dg.cands + ' chat(s) con mensaje del cliente pendiente' + (dg.cands ? ': ' + dg.atendidos + ' ya atendidos, ' + dg.leidos + ' ya leídos (se saltan por «Solo no leídos»), ' + dg.sinModo + ' sin la palabra clave o etiqueta' : '') : ''));
    } catch (e) {
      setIaStatus('Error: ' + e.message);
    } finally {
      if (full) {
        iaBusy = false;
        if (iaAgain) { iaAgain = false; setTimeout(() => iaScan(false), 1500); }
        else if (hayMas) setTimeout(() => iaScan(false), 3000);
      }
    }
  };

  // Reacción inmediata: al llegar un mensaje se atiende ese chat en ~0,3 s (varios mensajes seguidos se juntan)
  let iaKickIds = new Set();
  const iaKick = (chatId) => {
    if (!iaCanRun()) return;
    if (chatId) iaKickIds.add(String(chatId));
    clearTimeout(iaKickT);
    iaKickT = setTimeout(() => { const ids = [...iaKickIds]; iaKickIds = new Set(); iaScan(false, ids.length ? ids : null); }, 300);
  };
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (ev.source === window && m && m.tag === TAG && m.dir === 'evt' && m.event === 'new_message') { iaKick(m.chatId); kwKick(m.chatId); }
  });

  // ---------- Envío Automático: respuestas por palabra clave (sin IA) ----------
  // Cuando un cliente escribe una palabra clave configurada, se le envían sus pasos (textos o imágenes) en orden. No usa IA.
  const KW_MAX_AGE_S = 24 * 3600; // solo chats con mensaje del cliente de las últimas 24 h
  const KW_HOLD_MS = 8000; // se detiene mientras editas y retoma unos segundos después del último cambio
  let kwHoldUntil = 0, kwHoldTimer = null, kwBusy = false, kwKickT = null, kwKickIds = new Set();
  const kwInFlight = new Set();
  const kwEditando = () => Date.now() < kwHoldUntil;
  const setKwStatus = (t) => { $('#wam-kwstatus').textContent = t; };
  const kwPersist = () => {
    const k = Object.keys(kwSeen);
    if (k.length > 500) k.slice(0, k.length - 500).forEach((x) => delete kwSeen[x]);
    chrome.storage.local.set({ wamKw: { seen: kwSeen, pasosT: kwPasosT } });
  };
  const kwPermitido = () => enPrueba() || !!lic.valid; // las palabras clave son de la prueba o de licencia; sin ellas solo queda el envío Manual
  const kwCanRun = () => !!(cfg.kw.on && !kwEditando() && !cfg.ia.on && kwPermitido());
  const renderKwRun = () => {
    const on = !!cfg.kw.on;
    $('#wam-kwstart').disabled = on;
    $('#wam-kwpause').disabled = !on;
    $('#wam-kwstart').textContent = on ? 'En marcha' : 'Iniciar';
    if (!on) setKwStatus('Apagado: no responde a palabras clave.');
    else if (!kwPermitido()) setKwStatus('En pausa: tu prueba terminó y las palabras clave requieren licencia.');
  };
  const kwHold = () => {
    if (!cfg.kw.on) return;
    kwHoldUntil = Date.now() + KW_HOLD_MS;
    setKwStatus('En pausa mientras editas. Retoma sola unos segundos después de tu último cambio.');
    clearTimeout(kwHoldTimer);
    kwHoldTimer = setTimeout(() => { kwHoldUntil = 0; if (cfg.kw.on) kwScan(true); }, KW_HOLD_MS + 100);
  };
  const kwScan = async (manual = false, onlyIds = null) => {
    if (cfg.kw.on && !kwPermitido()) { renderKwRun(); return; }
    if (!kwCanRun()) return;
    const full = !onlyIds;
    if (full && kwBusy) return;
    if (full) kwBusy = true;
    try {
      const st = await call('status');
      if (!st.ready) return setKwStatus('Esperando a que WhatsApp termine de cargar…');
      const cands = await call('iaCandidates', { scope: 'palabras', labelIds: [], limit: 120, maxAgeSec: full ? KW_MAX_AGE_S : 0, incluir: [], solo: onlyIds || undefined });
      for (const c of cands) {
        if (!kwCanRun()) break;
        if (kwInFlight.has(c.id)) continue;
        const last = c.msgs[c.msgs.length - 1];
        if (!last || last.de !== 'cliente') continue; // ya respondió el negocio
        if (Date.now() / 1000 - last.t > KW_MAX_AGE_S) continue;
        if ((kwSeen[c.id] || 0) >= last.t) continue; // ya atendido
        const kw = iaKwMatch(c, cfg.kw);
        if (!kw) continue;
        kwSeen[c.id] = last.t;
        const paso = iaPasosDe(kw, cfg.kw);
        if (!paso) { log('Palabra «' + kw + '» en ' + c.name + ': no tiene pasos activos'); continue; }
        if (iaPasosRecientes(kw, c.id, kwPasosT)) { log('Palabra «' + kw + '» en ' + c.name + ': sus pasos ya se enviaron hace menos de 12 h'); continue; }
        kwInFlight.add(c.id);
        try {
          if (await iaEnviarPasos({ id: c.id, name: c.name }, kw, paso.pasos, { engage: false })) kwPasosT[iaPasosKey(kw, c.id)] = Date.now();
        } finally { kwInFlight.delete(c.id); }
      }
      kwPersist();
      const hoy = iaDay();
      setKwStatus('Activo · pasos enviados hoy: ' + Object.values(kwPasosT).filter((t) => dayKey(t) === hoy).length);
    } catch (e) {
      setKwStatus('Error: ' + e.message);
    } finally {
      if (full) kwBusy = false;
    }
  };
  const kwKick = (chatId) => {
    if (!kwCanRun()) return;
    if (chatId) kwKickIds.add(String(chatId));
    clearTimeout(kwKickT);
    kwKickT = setTimeout(() => { const ids = [...kwKickIds]; kwKickIds = new Set(); kwScan(false, ids.length ? ids : null); }, 300);
  };
  const kwStart = () => {
    if (cfg.kw.on) return;
    if (!kwPermitido()) { lic.reason = MSG_LIC(); gateOpen = true; renderLic(); setKwStatus('Las palabras clave requieren licencia.'); return; }
    if (cfg.ia.on) { setKwStatus('La IA está en marcha: pausa la IA para usar las respuestas por palabra clave. Solo puede funcionar una de las dos.'); return; }
    if (!iaKwLista(cfg.kw).some((k) => iaPasosDe(k, cfg.kw))) { setKwStatus('Agrega al menos una palabra clave con pasos activos y completos.'); return; }
    if (!confirm('Cuando un cliente escriba una de tus palabras clave, se le enviarán los pasos automáticamente. ¿Iniciar?')) return;
    cfg.kw.on = true;
    save();
    renderKwRun();
    setKwStatus('Iniciado. Revisando chats…');
    kwScan(true);
  };
  const kwPause = () => {
    if (!cfg.kw.on) return;
    cfg.kw.on = false;
    save();
    renderKwRun();
  };
  $('#wam-kwstart').onclick = kwStart;
  $('#wam-kwpause').onclick = kwPause;
  setInterval(() => kwScan(false), IA_SCAN_MS);
  ['input', 'change', 'click'].forEach((ev) => panel.querySelector('[data-body="kw"]').addEventListener(ev, (e) => {
    if (ev === 'click' && !e.target.closest('#wam-iakwbox')) return;
    kwHold();
  }, true));

  // ----- controles -----
  const iaStart = () => {
    if (cfg.ia.on) return;
    if (cfg.kw.on) { iaWarn('Las respuestas por palabra clave (Envío Automático) están en marcha: pausa primero esa función. Solo puede funcionar una de las dos.'); return; }
    if (run.state === 'running') { iaWarn('Hay un envío masivo en curso: espera a que termine o detenlo para iniciar la IA. Solo puede funcionar una de las dos a la vez.'); return; }
    if (!iaModosActivos().length) { iaWarn('Activa al menos una modalidad (por etiquetas, palabras claves, todos los chats…).'); return; }
    if (cfg.ia.modos.etiquetas && !cfg.ia.labels.length) { iaWarn('La modalidad «Por etiquetas» está activa: elige al menos una etiqueta (o apaga la modalidad).'); return; }
    if (cfg.ia.modos.palabras && !iaKeywords().length) { iaWarn('Escribe al menos una palabra clave (o apaga la modalidad «Por palabras claves»).'); return; }
    if (cfg.ia.modos.todos && !confirm('Con «Para todos los chats» el asistente responderá solo a TODAS las conversaciones individuales con respuesta pendiente, incluso antiguas. ¿Iniciarlo igual?')) return;
    if (!lic.valid) { iaWarn('La licencia no está activa.'); return; }
    if (!cfg.ia.consent && !confirm('Las conversaciones con respuesta pendiente se enviarán a un servicio de IA para generar las respuestas. ¿Continuar?')) return;
    if (!confirm('La IA responderá sola a tus clientes. ¿Iniciarla?')) return;
    cfg.ia.consent = true;
    iaWarn('');
    cfg.ia.on = true;
    save();
    renderIaRun();
    setIaStatus('IA iniciada. Revisando chats…');
    iaScan(true); // se pone a trabajar de inmediato
  };
  const iaPauseNow = () => {
    if (!cfg.ia.on) return;
    cfg.ia.on = false;
    save();
    renderIaRun();
    setIaStatus('IA en pausa: no responde hasta que pulses «Iniciar IA». Lo que ya estaba en curso termina.');
  };
  $('#wam-iastart').onclick = iaStart;
  $('#wam-iapause').onclick = iaPauseNow;
  const iaHorarioCambio = () => { save(); renderIaHorario(); if (cfg.ia.on) iaScan(true); };
  $('#iaHorarioOn').onchange = (e) => { cfg.ia.horarioOn = e.target.checked; iaHorarioCambio(); };
  $('#iaInicio').onchange = (e) => { if (iaMin(e.target.value) !== null) cfg.ia.inicio = e.target.value; else e.target.value = cfg.ia.inicio; iaHorarioCambio(); };
  $('#iaCierre').onchange = (e) => { if (iaMin(e.target.value) !== null) cfg.ia.cierre = e.target.value; else e.target.value = cfg.ia.cierre; iaHorarioCambio(); };
  // cualquier cambio en la configuración de la IA la pone en pausa un momento (el botón Pausar IA no cambia: sigue siendo la pausa manual)
  ['input', 'change', 'click'].forEach((ev) => panel.querySelectorAll('[data-body="iacfg"], [data-body="iatr"]').forEach((el) => el.addEventListener(ev, (e) => {
    if (ev === 'click' && !e.target.closest('#wam-iakwbox, #wam-iamodos, #wam-ialabels-box, #wam-iaupdate, .wam-seg')) return;
    if (e.target.closest('#wam-ianow')) return;
    iaHold();
  }, true)));
  $('#iaInstrAdd').onclick = () => { if (cfg.ia.instrLista.length >= 30) return; cfg.ia.instrLista.push(''); instrRender(cfg.ia.instrLista.length - 1); };
  instrIdeas();
  // ----- probar respuestas: conversación simulada con el texto actual del entrenamiento (no envía nada por WhatsApp) -----
  let pvMsgs = [];
  const pvHora = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const pvRender = (extra, escribiendo) => {
    const box = $('#wam-pv');
    box.innerHTML = '';
    if (!pvMsgs.length && !escribiendo && !extra) { const d = document.createElement('div'); d.className = 'wam-pvm nota'; d.textContent = 'Escribe abajo como si fueras el cliente.'; box.appendChild(d); }
    pvMsgs.forEach((m) => {
      const d = document.createElement('div'); d.className = 'wam-pvm ' + (m.de === 'yo' ? 'ia' : 'cli');
      const tx = document.createElement('span'); tx.textContent = m.texto;
      const h = document.createElement('i'); h.textContent = pvHora(m.t) + (m.de === 'yo' ? ' ✓✓' : '');
      d.append(tx, h); box.appendChild(d);
    });
    if (escribiendo) { const d = document.createElement('div'); d.className = 'wam-pvm ia typing'; d.innerHTML = '<b></b><b></b><b></b>'; box.appendChild(d); }
    if (extra) { const d = document.createElement('div'); d.className = 'wam-pvm nota'; d.textContent = extra; box.appendChild(d); }
    $('#wam-pvst').textContent = escribiendo ? 'escribiendo…' : 'en línea';
    box.scrollTop = box.scrollHeight;
  };
  const pvEnviar = () => {
    const inp = $('#wam-pvin'), txt = inp.value.trim();
    if (!txt) return;
    if (!lic.valid || !lic.ia) { pvRender('La IA requiere una licencia con IA incluida.'); return; }
    inp.value = '';
    pvMsgs.push({ de: 'cliente', texto: txt, t: Math.floor(Date.now() / 1000) });
    pvRender('', true);
    $('#wam-pvgo').disabled = true;
    chrome.runtime.sendMessage({
      type: 'wam-ia',
      payload: { token: lic.token, numero: lic.number, contacto: 'Cliente de prueba', mensajes: pvMsgs.map((m) => ({ de: m.de, texto: m.texto, t: m.t })), es_nuevo: pvMsgs.length === 1, etiquetas: [], instrucciones: cfg.ia.instrucciones },
    }, (x) => {
      x = x || { error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'sin respuesta' };
      $('#wam-pvgo').disabled = false;
      if (x.status === 429) return pvRender('Se alcanzó el tope diario de consultas de IA.');
      if (x.status !== 200 || !x.data) return pvRender('La IA no respondió: ' + ((x.data && x.data.error) || x.error || 'HTTP ' + x.status));
      const d = x.data;
      if (d.valida === false) return pvRender('Licencia: ' + (LIC_REASONS[d.motivo] || 'no válida'));
      if (d.sin_respuesta) return pvRender('La IA no respondería (la conversación llegó a un cierre).');
      if (d.requiere_humano || !d.respuesta) return pvRender('La IA pasaría este chat a una persona: ' + (d.motivo || 'no pudo responder con seguridad') + '.');
      pvMsgs.push({ de: 'yo', texto: d.respuesta, t: Math.floor(Date.now() / 1000) });
      pvRender();
    });
  };
  $('#wam-pvgo').onclick = pvEnviar;
  $('#wam-pvin').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); pvEnviar(); } };
  $('#wam-pvclr').onclick = () => { pvMsgs = []; pvRender(); };
  pvRender();
  $('#wam-iaupdate').onclick = () => {
    if (!iaTrainDirty()) return;
    const pend = iaSug.length + iaHuman.length;
    if (pend && !confirm('La IA volverá a revisar los chats pendientes con el nuevo entrenamiento: se descartan las ' + iaSug.length + ' sugerencia(s) actuales y se reevalúan los ' + iaHuman.length + ' chat(s) que necesitaban a una persona. ¿Actualizar?')) return;
    cfg.ia.instrAplicadas = cfg.ia.instrucciones;
    [...iaSug, ...iaHuman].forEach((x) => { delete iaSeen[x.chatId]; }); // se vuelven a consultar con lo nuevo
    iaSug = []; iaHuman = [];
    save(); iaPersist(); renderIaSug(); renderIaHuman(); renderIaTrain(); iaWarn('');
    setIaStatus('IA actualizada con el nuevo entrenamiento.' + (cfg.ia.on ? ' Revisando chats…' : ''));
    if (cfg.ia.on) iaScan(true);
  };
  $('#wam-ianow').onclick = () => iaScan(true);
  $('#wam-iareset').onclick = () => {
    if (!confirm('La IA olvidará todo lo que recuerda (chats atendidos, chats en atención, pasos ya enviados y la lista de «Necesitan a una persona») y empezará de cero. Tu configuración se conserva y la IA quedará en pausa hasta que pulses «Iniciar IA». ¿Reiniciar?')) return;
    iaSeen = {}; iaSug = []; iaHuman = []; iaEngaged = {}; iaSentT = {}; iaPasosT = {}; iaPause = {}; iaPausedDay = 0;
    clearTimeout(iaHoldTimer); iaHoldUntil = 0;
    cfg.ia.on = false;
    save(); iaPersist(); renderIaRun(); renderIaHuman();
    iaWarn('');
    setIaStatus('IA reiniciada: empieza de cero y está en pausa. Pulsa «Iniciar IA» cuando quieras que vuelva a trabajar.');
    log('IA reiniciada: se borró su memoria de chats atendidos');
  };
  setInterval(() => iaScan(false), IA_SCAN_MS);

  // ---------- init ----------
  // invitación a la comunidad: se muestra hasta que la persona la oculta (el enlace sigue en «Acerca»)
  chrome.storage.local.get('wamComu').then(({ wamComu }) => { $('#wam-comu').hidden = !!(wamComu && wamComu.oculta); });
  $('#wam-comu-x').onclick = () => { $('#wam-comu').hidden = true; chrome.storage.local.set({ wamComu: { oculta: true } }); };
  chrome.storage.local.get('wamTrial').then(({ wamTrial }) => {
    if (wamTrial && Number(wamTrial.start)) prueba = { start: Number(wamTrial.start) };
    else {
      prueba = { start: Date.now() };
      chrome.storage.local.set({ wamTrial: prueba });
      log('Prueba gratis de ' + PRUEBA_DIAS + ' días iniciada: puedes usar etiquetas, Excel y palabras clave (la IA requiere licencia).', 'ok');
    }
    renderLic();
  });
  chrome.storage.local.get('wamLic').then(({ wamLic }) => {
    if (wamLic) lic = { ...lic, ...wamLic, valid: false, checking: false, reason: wamLic.token ? 'Verificando licencia…' : '' };
    renderLic();
  });
  chrome.storage.local.get('wamJob').then(({ wamJob }) => {
    if (wamJob && wamJob.tipo === 'ia') chrome.storage.local.remove('wamJob');
    else if (wamJob && Array.isArray(wamJob.queue) && wamJob.queue.length) { job = wamJob; renderResume(); }
  });
  chrome.storage.local.get(['wamRead', 'wamNotifs']).then(({ wamRead, wamNotifs }) => {
    if (Array.isArray(wamRead)) readIds = new Set(wamRead);
    if (Array.isArray(wamNotifs)) notifs = wamNotifs; // se muestran al instante, aunque no haya conexión
    renderNotifs();
  });
  chrome.storage.local.get('wamKw').then(({ wamKw }) => { if (wamKw) { kwSeen = wamKw.seen || {}; kwPasosT = wamKw.pasosT || {}; } });
  chrome.storage.local.get('wamIa').then(({ wamIa }) => {
    if (!wamIa) return;
    iaSeen = wamIa.seen || {}; iaSug = []; iaHuman = Array.isArray(wamIa.human) ? wamIa.human : [];
    iaCount = wamIa.count || iaCount;
    iaEngaged = wamIa.engaged || {}; iaSentT = wamIa.sentT || {}; iaPause = wamIa.pause || {}; iaPasosT = wamIa.pasosT || {};
    renderIaSug(); renderIaHuman();
  });
  chrome.storage.local.get('wamLog').then(({ wamLog }) => { if (Array.isArray(wamLog)) sendLog = wamLog; renderMetrics(); });
  chrome.storage.local.get('wamCfg').then(({ wamCfg }) => {
    cfg = { ...DEFAULTS, ...(wamCfg || {}) };
    if (wamCfg && wamCfg.message && !wamCfg.messages) cfg.messages = [wamCfg.message]; // versión anterior
    if (!Array.isArray(cfg.messages) || !cfg.messages.length) cfg.messages = [''];
    // sin mensajes propios (o solo el de ejemplo anterior): se cargan los 10 de ejemplo
    if (cfg.messages.every((m) => !m.trim() || m === OLD_DEFAULT_MSG)) {
      let backup = null;
      try { backup = JSON.parse(localStorage.getItem('wam_messages') || 'null'); } catch {}
      cfg.messages = Array.isArray(backup) && backup.some((m) => String(m).trim() && m !== OLD_DEFAULT_MSG) ? backup : [...EXAMPLE_MSGS];
      save();
    }
    if (!['label', 'excel', 'numeros'].includes(cfg.source)) cfg.source = 'numeros';
    if (typeof cfg.nums !== 'string') cfg.nums = '';
    cfg.ia = { ...DEFAULTS.ia, ...(wamCfg && wamCfg.ia ? wamCfg.ia : {}) };
    cfg.ia.mode = 'auto'; // el modo sugerencia ya no existe
    cfg.kw = { ...DEFAULTS.kw, ...(wamCfg && wamCfg.kw ? wamCfg.kw : {}) };
    if (!cfg.kw.pasos || typeof cfg.kw.pasos !== 'object') cfg.kw.pasos = {};
    if (typeof cfg.kw.palabras !== 'string') cfg.kw.palabras = '';
    cfg.kw.on = !!cfg.kw.on;
    if (!Array.isArray(cfg.ia.labels)) cfg.ia.labels = [];
    if (iaMin(cfg.ia.inicio) === null) cfg.ia.inicio = '08:00';
    if (iaMin(cfg.ia.cierre) === null) cfg.ia.cierre = '20:00';
    { // configuraciones anteriores: alcance único (etiquetas / nuevos / palabras) + interruptor de palabras -> modalidades
      const g = wamCfg && wamCfg.ia ? wamCfg.ia : {};
      cfg.ia.pasos = g.pasos && typeof g.pasos === 'object' ? { ...g.pasos } : {};
      if (g.modos && typeof g.modos === 'object') cfg.ia.modos = { ...DEFAULTS.ia.modos, ...g.modos };
      else cfg.ia.modos = { etiquetas: g.scope !== 'nuevos' && g.scope !== 'palabras', nuevos: g.scope === 'nuevos', palabras: g.scope === 'palabras' || !!g.kwExtra, todos: false, noLeidos: false };
    }
    if (!(wamCfg && wamCfg.ia && wamCfg.ia.noLeidosMig)) { cfg.ia.modos.noLeidos = true; cfg.ia.noLeidosMig = true; } // una sola vez: la IA atiende solo chats sin leer (los ya abiertos y respondidos se saltan)
    { const h = Number(cfg.ia.horas); cfg.ia.horas = Number.isFinite(h) ? Math.min(720, Math.max(0, h)) : 0; }
    if (!cfg.ia.horasEditada) cfg.ia.horas = 0; // por defecto sin límite: revisa todas las conversaciones pendientes y responde según el contexto
    if (typeof cfg.ia.instrAplicadas !== 'string') cfg.ia.instrAplicadas = cfg.ia.instrucciones || ''; // entrenamiento ya aplicado (versiones anteriores)
    if (!Array.isArray(cfg.ia.instrLista)) { // entrenamiento anterior (un solo texto): se convierte en lista, una instrucción por línea
      const viejo = cfg.ia.instrucciones || '';
      cfg.ia.instrLista = viejo.split(/\n+/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 30);
      const nuevo = instrJoin(cfg.ia.instrLista);
      if (cfg.ia.instrAplicadas === viejo) cfg.ia.instrAplicadas = nuevo; // lo ya aplicado sigue contando como aplicado
      cfg.ia.instrucciones = nuevo;
    }
    cfg.ia.labels = cfg.ia.labels.map(String);
    syncIa();
    renderKwRun();
    syncFields();
    applySource();
    renderPreview();
  });
  const t0 = Date.now();
  let diagShown = false;
  const poll = setInterval(async () => {
    try {
      const st = await call('status');
      setConn(st.ready);
      if (st.ready) { clearInterval(poll); refreshData(); checkLicense().then(() => iaScan(false)).catch(() => {}); }
      else if (!diagShown && Date.now() - t0 > 25000) {
        diagShown = true;
        log(`WhatsApp no termina de cargar la librería interna (WPP=${st.hasWPP}, isReady=${st.isReady}, isFullReady=${st.isFullReady}, inyectada=${st.injected}, cargador=${st.loaderType}, globales=[${st.has}], otras=[${st.keys}], WhatsApp Web ${st.waVersion || '?'}, librería ${st.version || '?'}). Recarga la página con Ctrl+Shift+R.`, 'err');
      }
    } catch {}
  }, 2000);
})();
