// Calistirmak icin: node sohbet.js  (ek kutuphane gerekmez)
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);

const DOSYA = path.join(__dirname, 'veri.json');
let veri = { davet: crypto.randomBytes(4).toString('hex'), kullanicilar: {}, oturumlar: {},
  kanallar: { genel: [], oyun: [], muzik: [] }, sira: 0 };
if (fs.existsSync(DOSYA)) veri = JSON.parse(fs.readFileSync(DOSYA, 'utf8'));
if (process.env.DAVET) veri.davet = process.env.DAVET;
// Kalici veritabani (Upstash Redis). Ayarlar yoksa veri.json kullanilir.
const DB_URL = process.env.UPSTASH_REDIS_REST_URL, DB_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
async function db(komut) {
  const c = await fetch(DB_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + DB_TOKEN },
    body: JSON.stringify(komut), signal: AbortSignal.timeout(10000) });
  const j = await c.json();
  if (!c.ok || j.error) throw new Error(j.error || c.status);
  return j.result;
}
let bekleyen = null, yazma = Promise.resolve();
function yaz() {
  clearTimeout(bekleyen); bekleyen = null;
  yazma = yazma.then(() => db(['SET', 'sohbet', JSON.stringify(veri)]))
    .catch(e => { console.error('Veritabani yazilamadi:', e.message); kaydet(); });
  return yazma;
}
function kaydet() {
  if (DB_URL) { if (!bekleyen) bekleyen = setTimeout(yaz, 2000); return; }
  fs.writeFileSync(DOSYA + '.tmp', JSON.stringify(veri));
  fs.renameSync(DOSYA + '.tmp', DOSYA);
}
async function yukle() {
  if (DB_URL) {
    const eski = await db(['GET', 'sohbet']); // okunamazsa sunucu baslamaz, veri ezilmez
    if (eski) veri = JSON.parse(eski);
    if (process.env.DAVET) veri.davet = process.env.DAVET;
    console.log('Veritabani bagli');
  } else console.log('Veritabani YOK: veriler kalici degil olabilir');
  kaydet();
}
process.on('SIGTERM', () => (bekleyen ? yaz() : yazma).finally(() => process.exit(0)));
const var_mi = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const denemeler = new Map();
const sesteki = new Map(); // ses odasindakiler (bellekte)

// Ikon (PNG) kod ile uretilir
function crc(b) {
  let c = ~0;
  for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function parca(tip, d) {
  const u = Buffer.alloc(4), s = Buffer.alloc(4), g = Buffer.concat([Buffer.from(tip), d]);
  u.writeUInt32BE(d.length); s.writeUInt32BE(crc(g));
  return Buffer.concat([u, g, s]);
}
function ikon(n) {
  const h = Buffer.alloc(13); h.writeUInt32BE(n, 0); h.writeUInt32BE(n, 4); h[8] = 8; h[9] = 2;
  const p = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = x / n, b = y / n;
    const balon = (a > .22 && a < .78 && b > .28 && b < .62) || (a > .3 && a < .44 && b >= .62 && b < .74);
    p.set(balon ? [255, 255, 255] : [15, 118, 110], y * (n * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), parca('IHDR', h),
    parca('IDAT', zlib.deflateSync(p)), parca('IEND', Buffer.alloc(0))]);
}
const IKON192 = ikon(192), IKON512 = ikon(512);

const MANIFEST = JSON.stringify({ name: 'Sohbet', short_name: 'Sohbet', start_url: '/', display: 'standalone',
  background_color: '#111827', theme_color: '#0f766e',
  icons: [{ src: '/192.png', sizes: '192x192', type: 'image/png' }, { src: '/512.png', sizes: '512x512', type: 'image/png' }] });
const SW = `self.addEventListener('fetch', e => {});`;

const SAYFA = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b0b10"><link rel="manifest" href="/manifest.json"><title>Sohbet</title>
<style>
:root{color-scheme:light dark}
body{margin:0;height:100dvh;display:flex;flex-direction:column;font-family:system-ui,sans-serif}
button,input{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid gray}
.secili{background:#0f766e;color:#fff}
#giris{margin:auto;display:flex;flex-direction:column;gap:8px;width:min(300px,90%)}
#uygulama{flex:1;min-height:0;display:flex;flex-direction:column}
nav,form#yaz{display:flex;gap:8px;padding:8px;overflow-x:auto;flex-shrink:0}
nav button{white-space:nowrap}
#mesajlar{flex:1;overflow-y:auto;padding:0 12px;overflow-wrap:anywhere}
#metin{flex:1;min-width:0}
#videolar{display:flex;gap:6px;overflow-x:auto;flex-shrink:0}
video{width:min(80%,420px);max-height:35vh;background:#000;border-radius:8px}
[hidden]{display:none!important}
/* neon tema */
:root{color-scheme:dark}
body{background:#0b0b10;color:#eafff6;font-family:ui-monospace,monospace}
button,input{background:#181824;color:#eafff6;border:1px solid #2c3b37;border-radius:4px;min-height:44px}
button:active,.secili{background:#39ffb0;color:#06130e;border-color:#39ffb0}
input:focus{outline:2px solid #39ffb0}
#mesajlar b{color:#39ffb0}
video{object-fit:contain;cursor:pointer}
video.tam{position:fixed;inset:0;width:100%;height:100%;max-height:none;z-index:9;border-radius:0}
/* animasyonlar */
#mesajlar p{animation:gel .25s ease-out}
@keyframes gel{from{opacity:0;transform:translateY(10px)}}
button{transition:transform .1s,background .2s,box-shadow .2s}
button:hover{box-shadow:0 0 10px #39ffb066}
button:active{transform:scale(.93)}
video{animation:buyu .3s ease-out}
@keyframes buyu{from{opacity:0;transform:scale(.85)}}
#giris{animation:gel .4s ease-out}
#sesdurum:not(:empty){animation:nabiz 1.6s infinite}
@keyframes nabiz{50%{opacity:.5}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<form id="giris">
<h2>Sohbet</h2>
<input id="ad" placeholder="Kullanıcı adı" autocomplete="username">
<input id="sifre" type="password" placeholder="Şifre (en az 6)" autocomplete="current-password">
<input id="davet" placeholder="Davet kodu (yalnız kayıt için)">
<label><input type="checkbox" id="hatirla" style="min-height:0"> Beni hatırla (otomatik giriş)</label>
<button value="giris">Giriş yap</button><button value="kayit">Kayıt ol</button>
<p id="hata"></p>
</form>
<div id="uygulama" hidden>
<nav id="kanallar"></nav>
<div id="videolar"><video id="benim" autoplay muted playsinline hidden></video></div>
<div id="mesajlar"></div>
<small id="sesdurum"></small>
<form id="yaz"><input id="metin" placeholder="Mesaj yaz" maxlength="500" autocomplete="off"><button>Gönder</button></form>
<nav><button id="ses">Sese katıl</button><button id="sustur" hidden>Mikrofonu kapat</button><button id="kamera" hidden>Kamerayı aç</button><button id="ekran" hidden>Ekran paylaş</button><button id="yeni">Kanal aç</button><button id="kur" hidden>Uygulamayı yükle</button><button id="efekt">Efekt sesleri: açık</button><button id="cik">Çıkış</button></nav>
</div>
<script>
const $ = id => document.getElementById(id);
let anahtar = localStorage.getItem('anahtar') || sessionStorage.getItem('anahtar'), kanal = 'genel', son = 0, mesgul = false, teklif;

async function iste(yol, govde) {
  const c = await fetch(yol, { method: govde ? 'POST' : 'GET',
    headers: { Authorization: anahtar || '' }, body: govde && JSON.stringify(govde) });
  const j = await c.json();
  if (c.status === 401) cikis();
  if (!c.ok) throw new Error(j.hata);
  return j;
}
function cikis() {
  sesCik();
  anahtar = null; localStorage.removeItem('anahtar'); sessionStorage.removeItem('anahtar');
  $('uygulama').hidden = true; $('giris').hidden = false;
}
function ac() { $('giris').hidden = true; $('uygulama').hidden = false; sec('genel'); }
function sec(k) { kanal = k; son = 0; $('mesajlar').replaceChildren(); yenile(); }

async function yenile() {
  if (!anahtar || mesgul) return;
  mesgul = true;
  const k = kanal;
  try {
    const j = await iste('/mesajlar?kanal=' + k + '&sonra=' + son);
    if (k === kanal) {
      $('kanallar').replaceChildren(...j.kanallar.map(x => {
        const b = document.createElement('button');
        b.textContent = '# ' + x; b.className = x === kanal ? 'secili' : '';
        b.onclick = () => sec(x); return b;
      }));
      if (son && j.mesajlar.length) cal(880, 1175);
      for (const m of j.mesajlar) {
        const p = document.createElement('p'), b = document.createElement('b');
        b.textContent = m.ad + ': '; p.append(b, m.metin); $('mesajlar').append(p);
        son = m.id; $('mesajlar').scrollTop = $('mesajlar').scrollHeight;
      }
    }
  } catch (e) {}
  mesgul = false;
}
setInterval(yenile, 1500);

$('giris').onsubmit = async e => {
  e.preventDefault(); $('hata').textContent = '';
  try {
    const j = await iste('/' + e.submitter.value, { ad: $('ad').value, sifre: $('sifre').value, davet: $('davet').value });
    anahtar = j.anahtar;
    if (e.submitter.value === 'kayit' && !$('hatirla').checked)
      $('hatirla').checked = confirm('Kayıt tamam! Beni hatırla açılsın mı? Açarsan bir dahaki sefere otomatik girersin.');
    ($('hatirla').checked ? localStorage : sessionStorage).setItem('anahtar', anahtar); ac();
  } catch (x) { $('hata').textContent = x.message; }
};
$('yaz').onsubmit = async e => {
  e.preventDefault();
  const metin = $('metin').value.trim();
  if (!metin) return;
  try { await iste('/gonder', { kanal, metin }); $('metin').value = ''; yenile(); }
  catch (x) { alert(x.message); }
};
$('yeni').onclick = async () => {
  const ad = $('metin').value.trim();
  if (!ad) return alert('Önce mesaj kutusuna kanal adını yaz, sonra Kanal aç düğmesine bas');
  try { await iste('/kanal', { ad }); $('metin').value = ''; sec(ad); } catch (x) { alert(x.message); }
};
$('cik').onclick = cikis;

let ac2, efektAcik = localStorage.getItem('efekt') !== 'kapali', sesdekiler = null;
const efektYaz = () => $('efekt').textContent = 'Efekt sesleri: ' + (efektAcik ? 'açık' : 'kapalı');
function cal(...notalar) {
  if (!efektAcik || !ac2) return;
  notalar.forEach((f, i) => {
    const o = ac2.createOscillator(), k = ac2.createGain(), t = ac2.currentTime + i * 0.09;
    o.frequency.value = f;
    k.gain.setValueAtTime(0.12, t); k.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(k).connect(ac2.destination); o.start(t); o.stop(t + 0.13);
  });
}
addEventListener('pointerdown', () => { ac2 = ac2 || new AudioContext(); ac2.resume(); });
$('efekt').onclick = () => { efektAcik = !efektAcik; localStorage.setItem('efekt', efektAcik ? 'acik' : 'kapali'); efektYaz(); cal(880); };
efektYaz();

let mik, sesId, oda, giden = [], esler = new Map(), sesMesgul = false;
function esSil(id) { const e = esler.get(id); if (e) { e.pc.close(); e.ses.remove(); e.gor.remove(); esler.delete(id); } }
function esAc(id, teklifci) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const ses = document.createElement('audio'); ses.autoplay = true; document.body.append(ses);
  mik.getTracks().forEach(t => pc.addTrack(t, mik));
  const gor = document.createElement('video'); gor.autoplay = true; gor.playsInline = true; gor.muted = true; gor.hidden = true;
  gor.title = 'Tam ekran için dokun'; gor.onclick = () => gor.classList.toggle('tam'); $('videolar').append(gor);
  pc.ontrack = e => { if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0; (e.track.kind === 'video' ? gor : ses).srcObject = new MediaStream([e.track]); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') return esSil(id);
    if (pc.connectionState === 'connected') pc.getSenders().forEach(hizAyarla);
  };
  const es = { pc, ses, gor };
  if (teklifci) es.video = pc.addTransceiver(vid || 'video', { direction: 'sendrecv' });
  esler.set(id, es); return es;
}
async function sdpGonder(id, pc, aciklama) {
  await pc.setLocalDescription(aciklama);
  await new Promise(tamam => {
    if (pc.iceGatheringState === 'complete') return tamam();
    pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && tamam();
    setTimeout(tamam, 3000);
  });
  giden.push({ kime: id, sdp: pc.localDescription });
}
async function sesDongu() {
  document.querySelectorAll('video.tam[hidden]').forEach(v => v.classList.remove('tam'));
  if (!sesId || sesMesgul) return;
  sesMesgul = true;
  const id = sesId, gonder = giden.splice(0);
  try {
    const j = await iste('/ses', { id, oda, sinyaller: gonder, gor: !!vid });
    if (id === sesId) {
      for (const k of [...esler.keys()]) if (!j.uyeler.some(u => u.id === k)) esSil(k);
      for (const g of j.gelen) {
        const es = esler.get(g.kimden) || esAc(g.kimden);
        await es.pc.setRemoteDescription(g.sdp);
        if (g.sdp.type === 'offer') {
          es.video = es.pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
          if (es.video) { es.video.direction = 'sendrecv'; await es.video.sender.replaceTrack(vid); }
        }
        if (g.sdp.type === 'offer') await sdpGonder(g.kimden, es.pc, await es.pc.createAnswer());
      }
      for (const u of j.uyeler) if (id < u.id && !esler.has(u.id)) {
        const es = esAc(u.id, true);
        await sdpGonder(u.id, es.pc, await es.pc.createOffer());
      }
      const simdiki = j.uyeler.map(u => u.id);
      if (sesdekiler) {
        if (simdiki.some(x => !sesdekiler.includes(x))) cal(523, 659, 784);
        else if (sesdekiler.some(x => !simdiki.includes(x))) cal(784, 523);
      }
      sesdekiler = simdiki;
      for (const u of j.uyeler) if (esler.has(u.id)) esler.get(u.id).gor.hidden = !u.gor;
      $('sesdurum').textContent = 'Seste (#' + oda + '): sen' + j.uyeler.map(u => ', ' + u.ad).join('');
    }
  } catch (e) {}
  sesMesgul = false;
}
setInterval(sesDongu, 1000);
function sesCik() {
  if (!sesId) return;
  iste('/ses', { id: sesId, cik: true }).catch(() => {});
  sesId = null; giden = []; sesdekiler = null; cal(660, 440);
  [...esler.keys()].forEach(esSil);
  mik.getTracks().forEach(t => t.stop());
  videoAyarla(null); $('kamera').hidden = $('ekran').hidden = true;
  $('ses').textContent = 'Sese katıl'; $('sustur').hidden = true; $('sesdurum').textContent = '';
}
$('ses').onclick = async () => {
  if (sesId) return sesCik();
  try { mik = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { return alert('Mikrofona izin vermelisin'); }
  cal(523, 784);
  oda = kanal; sesId = Math.random().toString(36).slice(2, 12);
  $('kamera').hidden = false;
  $('ekran').hidden = /Android|iPhone|iPad/.test(navigator.userAgent) || !navigator.mediaDevices.getDisplayMedia;
  $('ses').textContent = 'Sesten çık'; $('sustur').hidden = false; $('sustur').textContent = 'Mikrofonu kapat';
};
let vid = null, tur = '';
async function hizAyarla(g) {
  if (!g.track || g.track.kind !== 'video') return;
  const p = g.getParameters();
  if (!p.encodings || !p.encodings.length) return;
  p.encodings[0].maxFramerate = 60;
  p.encodings[0].maxBitrate = 6000000;
  try { await g.setParameters(p); } catch (e) {}
}
function videoAyarla(t, yeniTur = '') {
  if (vid) vid.stop();
  vid = t; tur = yeniTur;
  for (const e of esler.values()) if (e.video) e.video.sender.replaceTrack(t).then(() => hizAyarla(e.video.sender)).catch(() => {});
  $('benim').srcObject = t && new MediaStream([t]); $('benim').hidden = !t;
  $('kamera').textContent = tur === 'kamera' ? 'Kamerayı kapat' : 'Kamerayı aç';
  $('ekran').textContent = tur === 'ekran' ? 'Paylaşımı durdur' : 'Ekran paylaş';
}
async function videoAc(yeniTur) {
  if (tur === yeniTur) return videoAyarla(null);
  try {
    const a = yeniTur === 'ekran' ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 }, width: { max: 1920 }, height: { max: 1080 } } })
      : await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
    const t = a.getVideoTracks()[0];
    if (!sesId) return t.stop();
    t.onended = () => { if (vid === t) videoAyarla(null); };
    if (yeniTur === 'ekran') t.contentHint = 'motion';
    videoAyarla(t, yeniTur);
  } catch (e) { alert('Kamera veya ekran açılamadı'); }
}
$('kamera').onclick = () => videoAc('kamera');
$('ekran').onclick = () => videoAc('ekran');
$('sustur').onclick = () => {
  const t = mik.getAudioTracks()[0]; t.enabled = !t.enabled;
  $('sustur').textContent = t.enabled ? 'Mikrofonu kapat' : 'Mikrofonu aç';
};
addEventListener('beforeinstallprompt', e => { e.preventDefault(); teklif = e; $('kur').hidden = false; });
$('kur').onclick = () => { teklif.prompt(); $('kur').hidden = true; };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
if (anahtar) ac();
</script></body></html>`;

function yanit(res, kod, govde, tur = 'application/json') {
  res.writeHead(kod, { 'Content-Type': tur, 'Cache-Control': 'no-store' });
  res.end(tur === 'application/json' ? JSON.stringify(govde) : govde);
}
async function govdeOku(req) {
  let s = '';
  for await (const p of req) { s += p; if (s.length > 60000) throw new Error('buyuk'); }
  const j = JSON.parse(s);
  if (!j || typeof j !== 'object') throw new Error('gecersiz');
  return j;
}
function oturumAc(res, ad) {
  const anahtar = crypto.randomBytes(24).toString('hex');
  veri.oturumlar[anahtar] = ad; kaydet();
  yanit(res, 200, { anahtar });
}

const sunucu = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), yol = url.pathname;
    if (req.method === 'GET') {
      if (yol === '/') return yanit(res, 200, SAYFA, 'text/html; charset=utf-8');
      if (yol === '/manifest.json') return yanit(res, 200, MANIFEST, 'application/manifest+json');
      if (yol === '/sw.js') return yanit(res, 200, SW, 'text/javascript');
      if (yol === '/192.png') return yanit(res, 200, IKON192, 'image/png');
      if (yol === '/512.png') return yanit(res, 200, IKON512, 'image/png');
    }
    const g = req.method === 'POST' ? await govdeOku(req) : {};

    if (req.method === 'POST' && (yol === '/kayit' || yol === '/giris')) {
      const ad = String(g.ad || '').trim().toLowerCase(), sifre = String(g.sifre || '');
      if (!/^[a-z0-9_çğıöşü]{3,20}$/.test(ad) || sifre.length < 6)
        return yanit(res, 400, { hata: 'Ad 3-20 harf/rakam, şifre en az 6 karakter olmalı' });
      const d = denemeler.get(ad);
      if (d && d.n >= 5 && Date.now() - d.t < 60000) return yanit(res, 429, { hata: 'Bir dakika bekle' });
      const hatali = mesaj => {
        denemeler.set(ad, { n: d && Date.now() - d.t < 60000 ? d.n + 1 : 1, t: Date.now() });
        yanit(res, 400, { hata: mesaj });
      };
      if (yol === '/kayit') {
        if (g.davet !== veri.davet) return hatali('Davet kodu yanlış');
        const tuz = crypto.randomBytes(16).toString('hex');
        const ozet = (await scrypt(sifre, tuz, 32)).toString('hex');
        if (var_mi(veri.kullanicilar, ad)) return yanit(res, 400, { hata: 'Bu ad alınmış' });
        veri.kullanicilar[ad] = { tuz, ozet };
      } else {
        const k = var_mi(veri.kullanicilar, ad) && veri.kullanicilar[ad];
        if (!k || (await scrypt(sifre, k.tuz, 32)).toString('hex') !== k.ozet) return hatali('Ad veya şifre yanlış');
      }
      return oturumAc(res, ad);
    }

    const t = req.headers.authorization || '';
    if (!var_mi(veri.oturumlar, t)) return yanit(res, 401, { hata: 'Giriş yap' });
    const ad = veri.oturumlar[t];

    if (req.method === 'GET' && yol === '/mesajlar') {
      const k = url.searchParams.get('kanal'), sonra = Number(url.searchParams.get('sonra')) || 0;
      if (!var_mi(veri.kanallar, k)) return yanit(res, 404, { hata: 'Kanal yok' });
      return yanit(res, 200, { kanallar: Object.keys(veri.kanallar), mesajlar: veri.kanallar[k].filter(m => m.id > sonra) });
    }
    if (req.method === 'POST' && yol === '/gonder') {
      const metin = String(g.metin || '').trim().slice(0, 500);
      if (!var_mi(veri.kanallar, g.kanal) || !metin) return yanit(res, 400, { hata: 'Boş mesaj veya kanal yok' });
      const l = veri.kanallar[g.kanal];
      l.push({ id: ++veri.sira, ad, metin });
      if (l.length > 200) l.shift();
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/kanal') {
      const k = String(g.ad || '');
      if (!/^[a-z0-9-]{2,20}$/.test(k) || var_mi(veri.kanallar, k) || Object.keys(veri.kanallar).length >= 30)
        return yanit(res, 400, { hata: 'Kanal açılamadı: 2-20 küçük harf/rakam, yeni bir ad' });
      veri.kanallar[k] = []; kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/ses') {
      const id = String(g.id || ''), simdi = Date.now();
      for (const [k, u] of sesteki) if (simdi - u.t > 8000) sesteki.delete(k);
      if (g.cik) { sesteki.delete(id); return yanit(res, 200, {}); }
      if (!/^[a-z0-9]{6,20}$/.test(id) || !var_mi(veri.kanallar, g.oda)) return yanit(res, 400, { hata: 'Ses odası yok' });
      let ben = sesteki.get(id);
      if (ben && ben.ad !== ad) return yanit(res, 400, { hata: 'Geçersiz' });
      if (!ben) sesteki.set(id, ben = { ad, oda: g.oda, gelen: [] });
      ben.t = simdi; ben.gor = !!g.gor;
      for (const x of Array.isArray(g.sinyaller) ? g.sinyaller.slice(0, 20) : []) {
        const h = sesteki.get(x.kime);
        if (h && h.oda === ben.oda && h.gelen.length < 50) h.gelen.push({ kimden: id, sdp: x.sdp });
      }
      const uyeler = [...sesteki].filter(([k, u]) => k !== id && u.oda === ben.oda).map(([k, u]) => ({ id: k, ad: u.ad, gor: u.gor }));
      return yanit(res, 200, { uyeler, gelen: ben.gelen.splice(0) });
    }
    yanit(res, 404, { hata: 'Yok' });
  } catch (e) {
    yanit(res, 400, { hata: 'Geçersiz istek' });
  }
});
yukle().then(() => sunucu.listen(process.env.PORT || 3000, () =>
  console.log('Hazir: http://localhost:' + (process.env.PORT || 3000) + '\nDavet kodu: ' + veri.davet)))
  .catch(e => { console.error('Veritabanina baglanilamadi:', e.message); process.exit(1); });
