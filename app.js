'use strict';
/* VoiceOfSign — dialogue PWA
 * 1) Web Bluetooth: ESP32 glove button ("BTN_PRESSED") toggles the mic (push-to-talk).
 * 2) STT engines: cloud Web Speech (needs internet) or local Whisper via Transformers.js (works offline after setup).
 * 3) PWA: registers sw.js. All IDs below must match index.html.
 */
const CFG = {
  glove: {
    name: 'VoiceOfSign_Glove',
    service: '4fafc201-1fb5-459e-8fcc-c5c9c331914b',
    char: 'beb5483e-36e1-4688-b7f5-ea07361b26a5',
    buttonMsg: 'BTN_PRESSED',
  },
  cloudLang: 'ar-SA',
  model: 'Xenova/whisper-tiny',          // folder: models/Xenova/whisper-tiny/  (try 'Xenova/whisper-base' for better Arabic)
  dtype: 'q8',
  lib: './vendor/transformers.min.js',
  maxRecordSec: 60,
  readyFlag: 'vos_model_ready',
};

const $ = (id) => document.getElementById(id);
const el = {
  theme: $('themeBtn'), themeIcon: $('themeIcon'), text: $('textBox'), mic: $('micButton'), micIcon: $('micIcon'),
  status: $('statusText'), ind: $('indicator'), connect: $('connectBtn'), setup: $('setupBtn'),
  engine: $('engineSelect'), net: $('netBadge'), model: $('modelBadge'), ble: $('bleBadge'),
  progWrap: $('progressWrap'), prog: $('progressBar'),
};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
};
const setStatus = (t) => { el.status.textContent = t; };
function badge(node, text, cls) { node.textContent = text; node.className = 'badge' + (cls ? ' ' + cls : ''); }

/* ---------- PWA ---------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () =>
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW registration failed', e)));
}

/* ---------- theme ---------- */
function applyTheme(dark) {
  document.body.classList.toggle('dark-mode', dark);
  document.body.classList.toggle('light-mode', !dark);
  el.themeIcon.setAttribute('href', dark ? '#i-moon' : '#i-sun');
  store.set('vos_theme', dark ? 'dark' : 'light');
}
applyTheme(store.get('vos_theme') !== 'light');
el.theme.addEventListener('click', () => applyTheme(!document.body.classList.contains('dark-mode')));

/* ---------- network badge ---------- */
function updateNet() {
  navigator.onLine ? badge(el.net, 'الشبكة: متصل', 'ok') : badge(el.net, 'الشبكة: أوفلاين', 'warn');
}
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);
updateNet();

/* ---------- mic UI state ---------- */
let active = null;            // null | 'cloud' | 'local'
let transcribing = false;
function setMicUI(on) {
  el.mic.classList.toggle('active', on);
  el.text.classList.toggle('listening', on);
  el.ind.classList.toggle('active', on);
  el.micIcon.setAttribute('href', on ? '#i-mic' : '#i-mic-off');
}

/* ---------- cloud STT (Web Speech API) ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null, cloudFailedNetwork = false;

function startCloud() {
  if (!SR) { setStatus('هذا المتصفح لا يدعم Web Speech. استخدم Chrome أو الوضع المحلي.'); return false; }
  cloudFailedNetwork = false;
  recognition = new SR();
  recognition.lang = CFG.cloudLang;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onstart = () => { active = 'cloud'; setMicUI(true); setStatus('جاري الاستماع (سحابي)... تحدث الآن'); };
  recognition.onresult = (ev) => {
    // rebuild the whole text each time: avoids duplicated phrases on Android Chrome
    let t = '';
    for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript + ' ';
    if (t.trim()) el.text.textContent = t.trim();
  };
  recognition.onerror = (ev) => {
    const msgs = {
      'not-allowed': 'لم يُسمح بالوصول إلى الميكروفون',
      'service-not-allowed': 'خدمة التعرف غير مسموحة في هذا المتصفح',
      'network': 'لا يوجد اتصال بالإنترنت للتعرف السحابي',
      'no-speech': 'لم أسمع أي صوت، قرّب الميكروفون وتحدث',
      'audio-capture': 'لم أجد ميكروفون',
      'language-not-supported': 'اللغة غير مدعومة',
    };
    if (ev.error === 'network') cloudFailedNetwork = true;
    if (ev.error !== 'aborted') setStatus(msgs[ev.error] || ('خطأ: ' + ev.error));
  };
  recognition.onend = () => {
    active = null; setMicUI(false);
    if (cloudFailedNetwork && el.engine.value === 'auto') {
      setStatus('لا يوجد نت — التحويل تلقائيًا إلى الوضع المحلي...');
      startLocal();
    } else if (/^جاري/.test(el.status.textContent)) setStatus('الميكروفون متوقف');
  };
  try { recognition.start(); return true; } catch (e) { setStatus('تعذّر بدء الاستماع: ' + e.message); return false; }
}

/* ---------- local STT (Whisper via Transformers.js) ---------- */
let asrPromise = null;
let mediaStream = null, recorder = null, chunks = [], recTimer = null, recTick = null;

function showProgress(p) {
  el.progWrap.hidden = p == null;
  if (p != null) el.prog.style.width = Math.max(0, Math.min(100, p)) + '%';
}

function loadModel(onPct) {
  if (asrPromise) return asrPromise;
  const files = {};                                   // aggregate progress across model files
  const cb = (p) => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = { l: p.loaded, t: p.total };
      let l = 0, t = 0; for (const f in files) { l += files[f].l; t += files[f].t; }
      if (onPct && t) onPct(Math.round((l / t) * 100));
    }
  };
  asrPromise = (async () => {
    const { pipeline, env } = await import(CFG.lib);
    env.allowLocalModels = true;                      // look in ./models/ first (self-hosted, no internet needed)
    env.allowRemoteModels = true;                     // fall back to Hugging Face only if local files are missing
    env.localModelPath = new URL('./models/', location.href).href;
    env.useBrowserCache = true;                       // keep downloaded files across visits / offline
    const base = new URL('./vendor/', location.href).href;
    env.backends.onnx.wasm.wasmPaths = {              // self-hosted WASM runtime (no CDN)
      mjs: base + 'ort-wasm-simd-threaded.mjs',
      wasm: base + 'ort-wasm-simd-threaded.wasm',
    };
    env.backends.onnx.wasm.numThreads = 1;            // multi-thread needs cross-origin isolation (unavailable on static hosts)
    return pipeline('automatic-speech-recognition', CFG.model, { dtype: CFG.dtype, device: 'wasm', progress_callback: cb });
  })().catch((e) => { asrPromise = null; throw e; });
  return asrPromise;
}

async function setupOffline() {
  el.setup.disabled = true;
  try {
    setStatus('طلب إذن الميكروفون...');
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    badge(el.model, 'النموذج المحلي: جاري التجهيز...', 'warn');
    showProgress(0);
    await loadModel((pct) => { showProgress(pct); setStatus('تجهيز النموذج المحلي... ' + pct + '%'); });
    store.set(CFG.readyFlag, '1');
    badge(el.model, 'النموذج المحلي: جاهز ✓', 'ok');
    setStatus('الوضع الأوفلاين جاهز ✓');
  } catch (e) {
    console.error(e);
    badge(el.model, 'النموذج المحلي: فشل التجهيز', 'bad');
    setStatus('فشل التجهيز: ' + (e.message || e) + ' — تأكد من الإنترنت أو من وجود ملفات models/');
  } finally { showProgress(null); el.setup.disabled = false; }
}
el.setup.addEventListener('click', setupOffline);
if (store.get(CFG.readyFlag) === '1') badge(el.model, 'النموذج المحلي: محفوظ (يُحمَّل عند أول استخدام)', 'ok');

async function startLocal() {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) { setStatus('لا يمكن فتح الميكروفون: ' + e.message); return; }
  chunks = [];
  recorder = new MediaRecorder(mediaStream);
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = onLocalStopped;
  recorder.start();
  active = 'local'; setMicUI(true);
  let sec = 0;
  const tick = () => setStatus(`جاري التسجيل (محلي) ${sec}ث — اضغط مرة ثانية للإيقاف`);
  tick();
  recTick = setInterval(() => { sec++; tick(); }, 1000);
  recTimer = setTimeout(stopMic, CFG.maxRecordSec * 1000);
}

async function onLocalStopped() {
  clearInterval(recTick); clearTimeout(recTimer);
  mediaStream && mediaStream.getTracks().forEach((t) => t.stop());
  active = null; setMicUI(false);
  transcribing = true; el.mic.classList.add('busy');
  try {
    setStatus(asrPromise ? 'جاري تحويل الكلام إلى نص...' : 'جاري تحميل النموذج من الجهاز...');
    const asr = await loadModel((pct) => setStatus('تحميل النموذج... ' + pct + '%'));
    setStatus('جاري تحويل الكلام إلى نص...');
    const buf = await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer();
    const ctx = new AudioContext({ sampleRate: 16000 });          // Whisper expects 16 kHz mono
    const audio = (await ctx.decodeAudioData(buf)).getChannelData(0);
    ctx.close();
    const out = await asr(audio, { language: 'arabic', task: 'transcribe', chunk_length_s: 30 });
    el.text.textContent = (out.text || '').trim() || '...';
    badge(el.model, 'النموذج المحلي: جاهز ✓', 'ok');
    setStatus('الميكروفون متوقف');
  } catch (e) {
    console.error(e);
    setStatus('تعذّر التحويل المحلي: ' + (e.message || e) + ' — اضغط "تجهيز الوضع الأوفلاين" وأنت أونلاين.');
  } finally { transcribing = false; el.mic.classList.remove('busy'); }
}

/* ---------- push-to-talk toggle (screen button AND glove button) ---------- */
function stopMic() {
  if (active === 'cloud' && recognition) recognition.stop();
  else if (active === 'local' && recorder && recorder.state !== 'inactive') recorder.stop();
}
function toggleMic() {
  if (transcribing) return;
  if (active) { stopMic(); return; }
  const choice = el.engine.value;
  const useCloud = choice === 'cloud' || (choice === 'auto' && navigator.onLine && !!SR);
  useCloud ? startCloud() : startLocal();
}
el.mic.addEventListener('click', toggleMic);

/* ---------- BLE (Web Bluetooth) ---------- */
let device = null, lastBtn = 0;
if (!('bluetooth' in navigator)) {
  el.connect.disabled = true;
  badge(el.ble, 'القفاز: غير مدعوم في هذا المتصفح (يلزم Chrome)', 'bad');
}
async function openGatt() {
  const server = await device.gatt.connect();
  const svc = await server.getPrimaryService(CFG.glove.service);
  const ch = await svc.getCharacteristic(CFG.glove.char);
  await ch.startNotifications();
  ch.addEventListener('characteristicvaluechanged', (ev) => {
    const msg = new TextDecoder().decode(ev.target.value).trim();
    const now = Date.now();
    if (msg === CFG.glove.buttonMsg && now - lastBtn > 400) { lastBtn = now; toggleMic(); }
  });
  badge(el.ble, 'القفاز: متصل ✓', 'ok');
}
async function connectGlove() {
  try {
    badge(el.ble, 'القفاز: جاري الاتصال...', 'warn');
    device = await navigator.bluetooth.requestDevice({
      filters: [{ name: CFG.glove.name }],
      optionalServices: [CFG.glove.service],
    });
    device.addEventListener('gattserverdisconnected', async () => {
      badge(el.ble, 'القفاز: انقطع الاتصال، إعادة المحاولة...', 'warn');
      for (let i = 1; i <= 5; i++) {
        try { await new Promise((r) => setTimeout(r, 1500 * i)); await openGatt(); return; } catch (_) {}
      }
      badge(el.ble, 'القفاز: غير متصل — اضغط "اتصال بالقفاز"', 'bad');
    });
    await openGatt();
  } catch (e) { badge(el.ble, 'القفاز: فشل الاتصال (' + (e.name === 'NotFoundError' ? 'لم يُختر جهاز' : e.message) + ')', 'bad'); }
}
el.connect.addEventListener('click', connectGlove);
