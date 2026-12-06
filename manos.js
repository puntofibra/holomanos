/*!
 * MANOS.JS — Motor de seguimiento de manos y gestos para webs
 * Proyecto HOLOMANOS · puntofibra
 *
 * Uso mínimo:
 *   import { Manos } from 'https://puntofibra.github.io/holomanos/manos.js';
 *   const manos = new Manos();
 *   await manos.iniciar();                 // pide la cámara y carga la IA
 *   manos.on('pinzaInicio', m => console.log('pellizco en', m.pinzaPx));
 *   function bucle(){ manos.actualizar(); requestAnimationFrame(bucle); } bucle();
 *
 * Ver README.md para la lista completa de eventos y propiedades.
 */

const MP_VER = '0.10.14';
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/wasm`;
const MP_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export const CONEXIONES = [
  [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]
];
const PUNTAS = [8, 12, 16, 20];
// umbrales (distancia punta-muñeca / tamaño de palma) para dedo estirado
const EXT = [1.38, 1.5, 1.4, 1.15];

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class Manos {
  constructor(opciones = {}) {
    this.op = Object.assign({
      maxManos: 2,
      espejo: true,          // como un espejo (lo normal con la cámara frontal)
      raton: true,           // el ratón/dedo en pantalla actúa como una mano extra
      suavizado: 0.55,       // 0 = nada, 1 = máximo (más lento)
      ancho: null, alto: null, // tamaño del área (por defecto, la ventana)
      video: null,           // <video> propio (opcional)
      gpu: true
    }, opciones);
    this.manos = [];           // manos detectadas en el último fotograma
    this.listo = false;
    this.camara = false;
    this._ev = {};
    this._est = {};            // estado interno por mano (histéresis, eventos)
    this._suave = {};
    this._res = null;
    this._ultVT = -1;
    this._t0 = performance.now();
    this._raton = { x: 0, y: 0, abajo: false, mueve: -99, shift: false, puno: false, id: 'raton' };
    this._ultJuntar = 0;
    this.W = this.op.ancho || innerWidth;
    this.H = this.op.alto || innerHeight;
    if (!this.op.ancho) addEventListener('resize', () => { this.W = innerWidth; this.H = innerHeight; });
    if (this.op.raton) this._ponerRaton();
  }

  /* ---------- eventos ---------- */
  on(nombre, fn) { (this._ev[nombre] ||= []).push(fn); return this; }
  off(nombre, fn) { this._ev[nombre] = (this._ev[nombre] || []).filter(f => f !== fn); return this; }
  _emit(nombre, dato) { (this._ev[nombre] || []).forEach(f => { try { f(dato); } catch (e) { console.error(e); } }); }

  ajustarArea(ancho, alto) { this.W = ancho; this.H = alto; }

  /* ---------- arranque ---------- */
  async iniciar(onEstado = () => {}) {
    onEstado('Pidiendo acceso a la cámara…');
    const v = this.op.video || Object.assign(document.createElement('video'), { playsInline: true, muted: true, autoplay: true });
    v.setAttribute('playsinline', ''); v.muted = true;
    this.video = v;
    const stream = await this._abrirCamaraDelantera();
    v.srcObject = stream;
    await v.play();
    if (!v.videoWidth) await new Promise(r => v.addEventListener('loadedmetadata', r, { once: true }));
    this.camara = true;
    onEstado('Cargando visión artificial…');
    const vision = await import(MP_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(MP_WASM);
    const crear = delegate => vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MP_MODEL, delegate },
      runningMode: 'VIDEO', numHands: this.op.maxManos,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5
    });
    try { this.detector = await crear(this.op.gpu ? 'GPU' : 'CPU'); }
    catch (e) { onEstado('GPU no disponible, usando CPU…'); this.detector = await crear('CPU'); }
    this.listo = true;
    onEstado('¡Listo!');
    this._emit('listo', this);
    return this;
  }

  /* ---------- cámara delantera (en portátiles facingMode se ignora: se elige por nombre) ---------- */
  async _abrirCamaraDelantera() {
    const tam = { width: { ideal: 1280 }, height: { ideal: 720 } };
    const abrir = extra => navigator.mediaDevices.getUserMedia({ video: { ...tam, ...extra }, audio: false });
    let guardada = null;
    try { guardada = localStorage.getItem('holomanos_cam'); } catch (e) {}
    let stream;
    if (guardada) { try { stream = await abrir({ deviceId: { exact: guardada } }); } catch (e) { stream = null; } }
    if (!stream) { try { stream = await abrir({ facingMode: { exact: 'user' } }); } catch (e) { stream = await abrir({ facingMode: 'user' }); } }
    if (guardada && stream) return stream;
    // Con el permiso ya concedido, los nombres de las cámaras son visibles: elegimos la delantera
    try {
      const pista = stream.getVideoTracks()[0];
      const actual = pista.getSettings();
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const nota = d => {
        const n = (d.label || '').toLowerCase();
        let p = 0;
        if (/front|frontal|delanter|user|facetime|integrated|integrada|built-in|internal|hd webcam|hd camera|webcam/.test(n)) p += 10;
        if (/back|rear|trasera|environment|world|posterior/.test(n)) p -= 20;
        if (/\bir\b|infrared|infrarroj|windows hello|depth|virtual|obs|droidcam|iriun|phone link|enlace movil|enlace móvil/.test(n)) p -= 30;
        return p;
      };
      let mejor = cams.reduce((a, b) => (nota(b) > nota(a) ? b : a), cams[0]);
      const actualCam = cams.find(c => c.deviceId === actual.deviceId);
      const actualMal = actual.facingMode === 'environment' || (actualCam && nota(actualCam) < nota(mejor));
      if (mejor && actualMal && mejor.deviceId !== actual.deviceId) {
        stream.getTracks().forEach(t => t.stop());
        stream = await abrir({ deviceId: { exact: mejor.deviceId } });
      }
      const id = stream.getVideoTracks()[0].getSettings().deviceId;
      if (id) try { localStorage.setItem('holomanos_cam', id); } catch (e) {}
    } catch (e) { console.warn('No se pudo elegir cámara', e); }
    return stream;
  }

  /* Pasa a la siguiente cámara (por si aun así sale la que no es) y la recuerda */
  async cambiarCamara() {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    if (cams.length < 2 || !this.video) return;
    const actual = this.video.srcObject?.getVideoTracks()[0]?.getSettings().deviceId;
    const sig = cams[(cams.findIndex(c => c.deviceId === actual) + 1) % cams.length];
    this.video.srcObject?.getTracks().forEach(t => t.stop());
    this.video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: sig.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
    });
    await this.video.play();
    try { localStorage.setItem('holomanos_cam', sig.deviceId); } catch (e) {}
    return sig.label;
  }

  detener() {
    if (this.video?.srcObject) this.video.srcObject.getTracks().forEach(t => t.stop());
    this.camara = false; this.listo = false;
  }

  /* ---------- coordenadas: de la imagen de la cámara a la pantalla (modo "cover") ---------- */
  aPantalla(l) {
    const v = this.video;
    let mx = this.op.espejo ? 1 - l.x : l.x, my = l.y;
    const va = v.videoWidth / v.videoHeight, sa = this.W / this.H;
    let sx, sy;
    if (va > sa) { sx = 0.5 + (mx - 0.5) * (va / sa); sy = my; }
    else { sx = mx; sy = 0.5 + (my - 0.5) * (sa / va); }
    return [sx * this.W, sy * this.H];
  }

  /* ---------- llamar una vez por fotograma ---------- */
  actualizar(ahora = performance.now()) {
    const t = (ahora - this._t0) / 1000;
    const dt = Math.min(0.1, t - (this._t || t)) || 1 / 60;
    this._t = t;
    const lista = [];

    if (this.listo && this.video.readyState >= 2 && this.video.currentTime !== this._ultVT) {
      this._ultVT = this.video.currentTime;
      try { this._res = this.detector.detectForVideo(this.video, ahora); } catch (e) { /* fotograma perdido */ }
    }
    const r = this._res;
    if (this.listo && r && r.landmarks) {
      const usados = {};
      r.landmarks.forEach((lm, i) => {
        let id = r.handednesses?.[i]?.[0]?.categoryName || ('m' + i);
        if (usados[id]) id += '2';
        usados[id] = 1;
        const crudo = lm.map(l => this.aPantalla(l));
        let s = this._suave[id];
        const k = 1 - this.op.suavizado;
        if (!s || dist(s[0], crudo[0]) > this.H * 0.25) s = crudo.map(p => p.slice());
        else s.forEach((p, j) => { p[0] += (crudo[j][0] - p[0]) * k; p[1] += (crudo[j][1] - p[1]) * k; });
        this._suave[id] = s;
        lista.push(this._analizar(id, s, t, dt));
      });
    }
    // mano virtual con ratón / dedo
    const R = this._raton;
    if (this.op.raton && (!this.camara || t - R.mueve < 2 || R.abajo)) lista.push(this._manoRaton(t, dt));

    // manos que desaparecen
    const vistos = new Set(lista.map(m => m.id));
    for (const id in this._est) {
      const e = this._est[id];
      if (!vistos.has(id) && t - e.visto > 0.25) {
        if (e.pinza) this._emit('pinzaFin', Object.assign({}, e.ultima, { pinza: false, perdida: true }));
        if (e.puno) this._emit('punoFin', e.ultima);
        this._emit('manoSale', e.ultima);
        delete this._est[id]; delete this._suave[id];
      }
    }
    // dos manos abiertas juntas
    const ab = lista.filter(m => m.abierta);
    if (ab.length >= 2) {
      const d = dist(ab[0].centroPx, ab[1].centroPx);
      if (d < (ab[0].palma + ab[1].palma) * 0.95 && t - this._ultJuntar > 1.5) {
        this._ultJuntar = t;
        this._emit('juntarManos', { a: ab[0], b: ab[1], centroPx: [(ab[0].centroPx[0] + ab[1].centroPx[0]) / 2, (ab[0].centroPx[1] + ab[1].centroPx[1]) / 2] });
      }
    }
    this.manos = lista;
    this._emit('fotograma', lista);
    return lista;
  }

  _analizar(id, P, t, dt) {
    const e = this._est[id] ||= { pinza: false, puno: false, apunta: false, abierta: false, nPuno: 0, nNoPuno: 9, palma0: 0, visto: t, prevC: null, nueva: true };
    const palma = Math.max(10, dist(P[0], P[9]));
    const r = PUNTAS.map(i => dist(P[0], P[i]) / palma);
    const ext = r.map((v, i) => v > EXT[i]);
    const doblado = r.map((v, i) => v < EXT[i] * 0.78);
    const pinzaD = dist(P[4], P[8]) / palma;

    const punoAhora = doblado.every(Boolean);
    if (punoAhora) { e.nPuno++; } else { e.nPuno = 0; e.nNoPuno++; }
    const puno = e.puno ? punoAhora || e.nPuno > 0 : e.nPuno >= 3;

    let pinza;
    if (puno) pinza = false;
    else pinza = e.pinza ? pinzaD < 0.45 : (pinzaD < 0.3 && r[0] > 0.95);

    const apunta = !pinza && !puno && ext[0] && !ext[1] && !ext[2] && pinzaD > 0.45;
    const abierta = !pinza && ext.every(Boolean);

    const centro = [(P[0][0] + P[9][0]) / 2, (P[0][1] + P[9][1]) / 2];
    const vel = e.prevC ? [(centro[0] - e.prevC[0]) / dt, (centro[1] - e.prevC[1]) / dt] : [0, 0];
    e.prevC = centro;

    const m = {
      id, lado: id, raton: false, puntos: P, palma,
      pinza, puno, apunta, abierta,
      pinzaPx: [(P[4][0] + P[8][0]) / 2, (P[4][1] + P[8][1]) / 2],
      indicePx: P[8], centroPx: centro, vel,
      dedos: ext, distPinza: pinzaD,
      profundidad: 0
    };
    if (pinza && !e.pinza) e.palma0 = palma;
    m.profundidad = e.palma0 ? palma / e.palma0 - 1 : 0; // >0 acercando, <0 alejando (respecto al inicio del pellizco)
    this._eventos(e, m, t);
    return m;
  }

  _manoRaton(t, dt) {
    const R = this._raton;
    const e = this._est.raton ||= { pinza: false, puno: false, apunta: false, abierta: false, visto: t, prevC: null, nueva: true };
    const c = [R.x, R.y];
    const vel = e.prevC ? [(c[0] - e.prevC[0]) / dt, (c[1] - e.prevC[1]) / dt] : [0, 0];
    e.prevC = c;
    const m = {
      id: 'raton', lado: 'raton', raton: true, puntos: null, palma: 70,
      pinza: R.abajo && !R.shift, puno: R.puno, apunta: R.shift, abierta: false,
      pinzaPx: c, indicePx: c, centroPx: c, vel, dedos: [false, false, false, false], distPinza: 1,
      profundidad: 0
    };
    R.puno = false;
    this._eventos(e, m, t);
    return m;
  }

  _eventos(e, m, t) {
    e.visto = t; e.ultima = m;
    if (e.nueva) { e.nueva = false; this._emit('manoEntra', m); }
    const par = (clave, ini, fin) => {
      if (m[clave] && !e[clave]) this._emit(ini, m);
      if (!m[clave] && e[clave]) this._emit(fin, m);
      e[clave] = m[clave];
    };
    par('pinza', 'pinzaInicio', 'pinzaFin');
    par('puno', 'punoInicio', 'punoFin');
    par('apunta', 'apuntarInicio', 'apuntarFin');
    par('abierta', 'abiertaInicio', 'abiertaFin');
    if (m.pinza) this._emit('pinzaMueve', m);
  }

  _ponerRaton() {
    const R = this._raton;
    const t = () => (performance.now() - this._t0) / 1000;
    addEventListener('pointermove', ev => { R.x = ev.clientX; R.y = ev.clientY; R.mueve = t(); R.shift = ev.shiftKey; });
    addEventListener('pointerdown', ev => {
      if (ev.target.closest && ev.target.closest('button, a, input, .no-mano')) return;
      R.x = ev.clientX; R.y = ev.clientY; R.abajo = true; R.mueve = t(); R.shift = ev.shiftKey;
    });
    addEventListener('pointerup', () => { R.abajo = false; });
    addEventListener('pointercancel', () => { R.abajo = false; });
    addEventListener('dblclick', ev => { R.x = ev.clientX; R.y = ev.clientY; R.puno = true; R.mueve = t(); });
    addEventListener('keydown', ev => { if (ev.key === 'Shift') R.shift = true; });
    addEventListener('keyup', ev => { if (ev.key === 'Shift') R.shift = false; });
  }

  /* ---------- ayuda: dibujar las manos en un canvas 2D ---------- */
  dibujarEsqueleto(ctx, opciones = {}) {
    const c = Object.assign({ color: 'rgba(90,240,255,0.9)', brillo: 14, grosor: 2 }, opciones);
    ctx.save();
    ctx.lineCap = 'round';
    for (const m of this.manos) {
      if (!m.puntos) continue;
      const P = m.puntos;
      ctx.strokeStyle = c.color; ctx.lineWidth = c.grosor;
      ctx.shadowColor = c.color; ctx.shadowBlur = c.brillo;
      ctx.beginPath();
      for (const [a, b] of CONEXIONES) { ctx.moveTo(P[a][0], P[a][1]); ctx.lineTo(P[b][0], P[b][1]); }
      ctx.stroke();
      ctx.fillStyle = '#e8feff';
      P.forEach((p, i) => {
        ctx.beginPath();
        ctx.arc(p[0], p[1], [4, 8, 12, 16, 20].includes(i) ? 4.5 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  /* ---------- nombre del gesto en español ---------- */
  static gesto(m) {
    if (m.pinza) return 'PINZA';
    if (m.puno) return 'PUÑO';
    if (m.apunta) return 'APUNTANDO';
    if (m.abierta) return 'MANO ABIERTA';
    return 'MANO';
  }
}

export default Manos;
