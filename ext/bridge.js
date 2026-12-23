// Corre en el mundo MAIN de la página: accede a WPP (wa-js) y responde a ui.js por postMessage.
(() => {
  const TAG = 'WAM';
  const reply = (id, ok, data) =>
    window.postMessage({ tag: TAG, dir: 'res', id, ok, data }, '*');

  const ready = () => !!(window.WPP && WPP.isFullReady);

  const toId = (x) => (x && x._serialized) || String(x);

  const actions = {
    async status() {
      const w = window.WPP;
      return {
        ready: ready(),
        hasWPP: !!w,
        isReady: !!(w && w.isReady),
        isFullReady: !!(w && w.isFullReady),
        version: (w && w.version) || '',
        injected: !!(w && w.webpack && w.webpack.isInjected),
        waVersion: (window.Debug && window.Debug.VERSION) || '',
        loaderType: (w && w.webpack && w.webpack.loaderType) || '',
        has: ['require', '__d', 'importNamespace', 'ErrorGuard', 'webpackChunkwhatsapp_web_client', '__debug']
          .filter((k) => { try { return typeof window[k] !== 'undefined'; } catch { return false; } }).join(','),
        keys: Object.keys(window).filter((k) => /webpack|^__d$|require|debug|comet|^Debug$/i.test(k)).slice(0, 12).join(','),
      };
    },

    // número de la cuenta que tiene abierta WhatsApp Web (solo dígitos)
    async me() {
      let wid = null;
      try { wid = WPP.conn.getMyUserId(); } catch {}
      if (!wid) { try { wid = WPP.whatsapp.Conn.wid; } catch {} }
      const raw = (wid && (wid.user || wid._serialized)) || '';
      return { number: String(raw).split('@')[0].replace(/\D/g, '') };
    },

    async getData() {
      let labels = [];
      let total = 0; // etiquetas que devolvió WhatsApp (aunque no tengan nombre todavía)
      const mapear = (arr) => { total = arr.length; return arr.map((l) => ({ id: String(l.id), name: l.name || '', color: l.hexColor })).filter((l) => l.name); };
      try {
        labels = mapear(await WPP.labels.getAllLabels());
      } catch (e) {
        try { labels = mapear(WPP.whatsapp.LabelStore.getModelsArray()); } catch {}
      }
      // si getAllLabels no trajo nada con nombre, se prueba directo con el almacén de etiquetas
      if (!labels.length) { try { const alt = mapear(WPP.whatsapp.LabelStore.getModelsArray()); if (alt.length) labels = alt; } catch {} }
      return { labels, total };
    },

    // Chats (individuales y grupos) que tienen una etiqueta
    async chatsByLabel({ labelId }) {
      const chats = await WPP.chat.list({ withLabels: [String(labelId)] });
      const out = chats.map((c) => ({
        id: toId(c.id),
        name: c.name || c.formattedTitle || c.contact?.pushname || toId(c.id).split('@')[0],
        isGroup: !!c.isGroup,
      }));
      // chat.list solo ve los chats que WhatsApp ya cargó en memoria; las asociaciones etiqueta→chat vienen completas
      // en labelItemCollection, así que se suman los chats que faltan (sin duplicar).
      try {
        const vistos = new Set(out.map((x) => x.id));
        const lb = WPP.whatsapp.LabelStore.get(String(labelId));
        const items = (lb && lb.labelItemCollection && lb.labelItemCollection.getModelsArray && lb.labelItemCollection.getModelsArray()) || [];
        for (const it of items) {
          if (it.parentType !== 'Chat' || !it.parentId) continue;
          const id = toId(it.parentId);
          if (!id || vistos.has(id)) continue;
          vistos.add(id);
          let ct = null;
          try { ct = WPP.whatsapp.ContactStore.get(it.parentId); } catch {}
          out.push({
            id,
            name: (ct && (ct.name || ct.formattedName || ct.pushname)) || id.split('@')[0],
            isGroup: /@g\.us$/.test(id),
          });
        }
      } catch {}
      return out;
    },

    // Números de teléfono de una lista de chats. @c.us trae el número en el id; los @lid se resuelven con el contacto (mejor esfuerzo).
    async phonesOf({ ids }) {
      const out = {};
      for (const id of ids || []) {
        const s = String(id);
        if (/@c.us$/.test(s)) { out[s] = s.split('@')[0].replace(/D/g, ''); continue; }
        let tel = '';
        try {
          const r = await WPP.contact.getPhoneNumber(s);
          tel = String((r && (r.user || r._serialized)) || '').split('@')[0].replace(/D/g, '');
        } catch {}
        if (!tel) {
          try {
            const ct = WPP.whatsapp.ContactStore.get(s);
            const pn = ct && (ct.phoneNumber || ct.pnUser);
            tel = String((pn && (pn.user || pn._serialized)) || pn || '').split('@')[0].replace(/D/g, '');
          } catch {}
        }
        out[s] = tel;
      }
      return out;
    },

    // Hora (segundos) del último mensaje de la conversación, o 0 si no hay conversación previa. Solo lee, no marca nada como leído.
    async lastMsgTime({ id }) {
      let t = 0;
      try { const c = WPP.whatsapp.ChatStore.get(id); if (c && c.t) t = Number(c.t) || 0; } catch {}
      try {
        const msgs = await WPP.chat.getMessages(id, { count: 1 });
        const m = msgs && msgs[msgs.length - 1];
        if (m && m.t) t = Math.max(t, Number(m.t) || 0);
      } catch {}
      return { t };
    },

    async checkNumber({ phone }) {
      const r = await WPP.contact.queryExists(phone);
      return r ? { id: toId(r.wid) } : null;
    },

    // ----- IA: chats individuales (leídos o no) con sus últimos mensajes. Se leen SIN marcarlos como leídos -----
    // scope: 'etiquetas' -> chats que tengan alguna de labelIds
    //        'nuevos'    -> conversaciones nuevas (el negocio nunca escribió) + las que la IA ya viene atendiendo ('incluir')
    // maxAgeSec: solo chats con actividad en las últimas N horas (evita contestar conversaciones viejas)
    async iaCandidates({ scope, labelIds, limit, maxAgeSec, incluir, solo }) {
      const opts = { onlyUsers: true };
      if (scope === 'etiquetas') {
        if (!labelIds || !labelIds.length) return [];
        opts.withLabels = labelIds.map(String);
      }
      let chats = await WPP.chat.list(opts);
      if (solo && solo.length) {
        // revisión RÁPIDA: solo los chats que acaban de recibir un mensaje (no se leen los demás)
        const set = new Set(solo.map(String));
        chats = chats.filter((c) => set.has(toId(c.id)));
      } else {
        const ahora = Math.floor(Date.now() / 1000);
        if (maxAgeSec) chats = chats.filter((c) => !c.t || ahora - Number(c.t) <= maxAgeSec);
        chats.sort((a, b) => Number(b.t || 0) - Number(a.t || 0)); // los más recientes primero
        chats = chats.slice(0, 300); // tope de chats examinados por revisión (con "sin límite" no se recorren miles)
      }
      const forzados = new Set((incluir || []).map(String));
      let miNumero = '';
      try { miNumero = String(WPP.conn.getMyUserId().user || ''); } catch {}
      const out = [];
      const dg = { chats: chats.length, personas: 0, errLeer: 0, alDia: 0, errMsg: '' }; // diagnóstico de la última revisión
      globalThis.__wamIaDiag = dg;
      for (const c of chats) {
        if (out.length >= (limit || 40)) break;
        const id = toId(c.id);
        if (!id.endsWith('@c.us') && !id.endsWith('@lid')) continue; // solo personas (no grupos, difusiones, estados ni canales)
        if (miNumero && id.startsWith(miNumero + '@')) continue; // el chat "Tú"
        if (c.contact && c.contact.isBlocked) continue;
        dg.personas++;
        let msgs = [];
        try { msgs = await WPP.chat.getMessages(id, { count: 21 }); } catch (e) { dg.errLeer++; if (!dg.errMsg) dg.errMsg = String((e && e.message) || e).slice(0, 120); continue; }
        const lista = (msgs || []).map((m) => ({
          de: m.id && m.id.fromMe ? 'yo' : 'cliente',
          tipo: m.type || '',
          texto: m.type === 'chat' ? String(m.body || '') : String(m.caption || ''),
          t: Number(m.t || 0),
        })).sort((a, b) => a.t - b.t);
        const ultimo = lista[lista.length - 1];
        if (!ultimo || ultimo.de !== 'cliente') { dg.alDia++; continue; } // al día: el último mensaje es del negocio (no ocupa cupo)
        const nuevo = lista.length <= 20 && !lista.some((m) => m.de === 'yo'); // historial completo y sin nada enviado por el negocio
        if (scope === 'nuevos' && !nuevo && !forzados.has(id)) continue;
        out.push({
          id,
          name: c.name || c.formattedTitle || (c.contact && (c.contact.name || c.contact.pushname)) || id.split('@')[0],
          labels: (c.labels || []).map(String),
          nuevo,
          unread: Number(c.unreadCount || 0),
          msgs: lista.slice(-20),
        });
      }
      return out;
    },

    async iaDiag() { return globalThis.__wamIaDiag || {}; },

    // ----- IA: conversaciones con etiqueta que quedaron detenidas (el último mensaje es del negocio) para reactivarlas -----
    // Devuelve los últimos 3 mensajes de cada una como contexto. Se leen SIN marcarlos como leídos.
    async iaReactivar({ labelIds, dias, limit }) {
      if (!labelIds || !labelIds.length) return [];
      let chats = await WPP.chat.list({ onlyUsers: true, withLabels: labelIds.map(String) });
      const ahora = Math.floor(Date.now() / 1000);
      const minSeg = Math.max(0, Number(dias) || 0) * 86400;
      chats = chats.filter((c) => !c.t || ahora - Number(c.t) >= minSeg); // sin actividad desde hace al menos N días
      chats.sort((a, b) => Number(b.t || 0) - Number(a.t || 0)); // primero los más recientes (más probables de retomar)
      chats = chats.slice(0, 600);
      let miNumero = '';
      try { miNumero = String(WPP.conn.getMyUserId().user || ''); } catch {}
      const out = [];
      for (const c of chats) {
        if (out.length >= (limit || 500)) break;
        const id = toId(c.id);
        if (!id.endsWith('@c.us') && !id.endsWith('@lid')) continue; // solo personas
        if (miNumero && id.startsWith(miNumero + '@')) continue;
        if (c.contact && c.contact.isBlocked) continue;
        let msgs = [];
        try { msgs = await WPP.chat.getMessages(id, { count: 6 }); } catch { continue; }
        const lista = (msgs || []).map((m) => ({
          de: m.id && m.id.fromMe ? 'yo' : 'cliente',
          tipo: m.type || '',
          texto: m.type === 'chat' ? String(m.body || '') : String(m.caption || ''),
          t: Number(m.t || 0),
        })).sort((a, b) => a.t - b.t);
        const ultimo = lista[lista.length - 1];
        if (!ultimo || ultimo.de !== 'yo') continue; // si el último mensaje es del cliente, lo atiende la IA de respuestas
        out.push({
          id,
          name: c.name || c.formattedTitle || (c.contact && (c.contact.name || c.contact.pushname)) || id.split('@')[0],
          labels: (c.labels || []).map(String),
          msgs: lista.slice(-3),
        });
      }
      return out;
    },

    // Pone la etiqueta "add" y quita las de "remove" en un chat (solo WhatsApp Business)
    async iaSetLabel({ chatId, add, remove }) {
      const ops = [];
      if (add) ops.push({ labelId: String(add), type: 'add' });
      (remove || []).forEach((l) => ops.push({ labelId: String(l), type: 'remove' }));
      if (!ops.length) return { ok: true };
      await WPP.labels.addOrRemoveLabels(chatId, ops);
      return { ok: true };
    },

    // Envía una imagen (data URL) con un texto opcional
    async sendImage({ to, dataUrl, caption, filename }) {
      const res = await WPP.chat.sendFileMessage(to, dataUrl, {
        type: 'image',
        filename: filename || 'imagen.jpg',
        caption: caption || undefined,
        createChat: true,
      });
      return { id: res && res.id };
    },

    // Envía un audio (data URL). ptt=true: como nota de voz (OGG/OPUS); si no, como archivo de audio
    async sendAudio({ to, dataUrl, filename, ptt }) {
      const res = await WPP.chat.sendFileMessage(to, dataUrl, {
        type: 'audio',
        isPtt: !!ptt,
        filename: filename || 'audio',
        createChat: true,
      });
      return { id: res && res.id };
    },

    async send({ to, text, typingMs }) {
      if (typingMs > 0) {
        try { await WPP.chat.markIsComposing(to, typingMs); } catch {}
        await new Promise((r) => setTimeout(r, typingMs));
      }
      const res = await WPP.chat.sendTextMessage(to, text, { createChat: true });
      try { await WPP.chat.markIsPaused(to); } catch {}
      return { id: res?.id };
    },
  };

  // Avisa a la interfaz cuando llega un mensaje de un cliente (no envía su contenido).
  let hooked = false;
  const hookEvents = () => {
    if (hooked) return;
    hooked = true;
    try {
      WPP.on('chat.new_message', (m) => {
        try {
          if (!m || (m.id && m.id.fromMe) || m.isNewMsg === false) return;
          window.postMessage({ tag: TAG, dir: 'evt', event: 'new_message', chatId: toId((m.id && m.id.remote) || m.from) }, '*');
        } catch {}
      });
    } catch {}
  };
  try { if (ready()) hookEvents(); else WPP.webpack.onFullReady(hookEvents); } catch {}
  // por si la librería terminó de cargar sin avisar: se reintenta hasta engancharse
  const retry = setInterval(() => { if (hooked) clearInterval(retry); else if (ready()) { hookEvents(); clearInterval(retry); } }, 2000);

  window.addEventListener('message', async (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || m.tag !== TAG || m.dir !== 'req') return;
    try {
      if (m.action !== 'status' && m.action !== 'me' && !ready()) throw new Error('WhatsApp aún no está listo');
      reply(m.id, true, await actions[m.action](m.payload || {}));
    } catch (e) {
      reply(m.id, false, e?.message || String(e));
    }
  });
})();
