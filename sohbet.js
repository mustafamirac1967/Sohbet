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
function tasi() {
  for (const id in veri.sunucular || {}) if (!veri.kanallar[id + '~+genel']) { veri.kanallar[id + '~+genel'] = []; kaydet(); }
  if (veri.arkadasTasindi) return;
  for (const k in veri.ozel || {}) {
    const [a, b] = k.split('|');
    if (!veri.ozel[k].length || !var_mi(veri.kullanicilar, a) || !var_mi(veri.kullanicilar, b)) continue;
    for (const [x, y] of [[a, b], [b, a]]) { const u = veri.kullanicilar[x]; u.arkadas = [...new Set([...(u.arkadas || []), y])]; }
  }
  veri.arkadasTasindi = true; kaydet();
}
// Render uyumasin diye sunucu kendi adresini 10 dakikada bir yoklar
if (process.env.RENDER_EXTERNAL_URL)
  setInterval(() => fetch(process.env.RENDER_EXTERNAL_URL + '/sw.js').catch(() => {}), 10 * 60 * 1000);
process.on('SIGTERM', () => (bekleyen ? yaz() : yazma).finally(() => process.exit(0)));
const var_mi = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const denemeler = new Map();
const cevrimici = new Map(), yaziyor = new Map(), fotolar = new Map();
const yonetici = () => String(process.env.YONETICI || '').toLowerCase();
const sunuculari = () => veri.sunucular || (veri.sunucular = {});
function erisim(k, kim) {
  if (!var_mi(veri.kanallar, k)) return false;
  const x = k.includes('~') && sunuculari()[k.split('~')[0]];
  return !!(x && x.uyeler.includes(kim));
}
const yetkili = (kim, k) => kim === yonetici() || !!(veri.kullanicilar[kim] || {}).mod || (k.includes('~') && (sunuculari()[k.split('~')[0]] || {}).sahip === kim);
const arkadaslar = k => { const u = veri.kullanicilar[k]; return u.arkadas || (u.arkadas = []); };
const arkadasMi = (a, b) => var_mi(veri.kullanicilar, b) && arkadaslar(a).includes(b);
function mesajListesi(k, ben) {
  if (k === '') return []; // ana sayfa
  if (typeof k !== 'string') return null;
  if (k[0] !== '@') return erisim(k, ben) ? veri.kanallar[k] : null;
  const o = k.slice(1);
  if (o === ben || !arkadasMi(ben, o)) return null;
  veri.ozel = veri.ozel || {};
  const a = [ben, o].sort().join('|');
  return veri.ozel[a] || (veri.ozel[a] = []);
}
async function fotoSil(id) {
  if (!id) return;
  fotolar.delete(id);
  if (DB_URL) await db(['DEL', 'foto:' + id]).catch(() => {});
}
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
function pingo(x, y) { // x, y: 0..200
  const yuvarlak = (l, t, w, h, r) => { const dx = Math.max(l + r - x, 0, x - (l + w - r)), dy = Math.max(t + r - y, 0, y - (t + h - r)); return x >= l && x <= l + w && y >= t && y <= t + h && dx * dx + dy * dy <= r * r; };
  const daire = (cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  if (daire(76, 108, 10) || daire(124, 108, 10)) return [43, 20, 89];
  if (Math.abs(x - 100) <= 20 && Math.abs(y - (132 + 8 * (1 - ((x - 100) / 20) ** 2))) <= 4) return [43, 20, 89];
  if (yuvarlak(20, 90, 28, 48, 14) || yuvarlak(152, 90, 28, 48, 14)) return [215, 109, 90];
  const kuyruk = y >= 154 && y <= 184 && x >= 62 - (y - 154) * 0.2 && x <= 92 - (y - 162) * 1.6 && x <= 92;
  if (yuvarlak(34, 68, 132, 94, 44) || kuyruk || (y < 98 && daire(100, 98, 64) && !daire(100, 98, 52))) return [255, 255, 255];
  const t = y / 200;
  return [43 + Math.round(120 * t), 20 + Math.round(60 * t), 89 - Math.round(20 * t)];
}
function ikon(n) {
  const h = Buffer.alloc(13); h.writeUInt32BE(n, 0); h.writeUInt32BE(n, 4); h[8] = 8; h[9] = 2;
  const p = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    p.set(pingo(x * 200 / n, y * 200 / n), y * (n * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), parca('IHDR', h),
    parca('IDAT', zlib.deflateSync(p)), parca('IEND', Buffer.alloc(0))]);
}
const IKON192 = ikon(192), IKON512 = ikon(512);

const MANIFEST = JSON.stringify({ name: 'Pingo', short_name: 'Pingo', start_url: '/', display: 'standalone',
  background_color: '#111827', theme_color: '#0f766e',
  icons: [{ src: '/192.png', sizes: '192x192', type: 'image/png' }, { src: '/512.png', sizes: '512x512', type: 'image/png' }] });
const SW = `self.addEventListener('fetch', e => {});`;

const SAYFA = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b0b10"><link rel="manifest" href="/manifest.json"><title>Sohbet</title>
<style>:root{--vurgu:#39ffb0}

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
button:active,.secili{background:var(--vurgu);color:#06130e;border-color:var(--vurgu)}
input:focus{outline:2px solid var(--vurgu)}
#mesajlar b{color:var(--vurgu)}
video{object-fit:contain;cursor:pointer}
video.tam{position:fixed;inset:0;width:100%;height:100%;max-height:none;z-index:9;border-radius:0}
/* animasyonlar */
#mesajlar p{animation:gel .25s ease-out}
@keyframes gel{from{opacity:0;transform:translateY(10px)}}
button{transition:transform .1s,background .2s,box-shadow .2s}
button:hover{box-shadow:0 0 10px var(--vurgu)}
button:active{transform:scale(.93)}
video{animation:buyu .3s ease-out}
@keyframes buyu{from{opacity:0;transform:scale(.85)}}
#giris{animation:gel .4s ease-out}
#sesdurum:not(:empty){animation:nabiz 1.6s infinite}
@keyframes nabiz{50%{opacity:.5}}
#uyeler{display:flex;gap:6px;overflow-x:auto;padding:0 8px;flex-shrink:0}
#uyeler button{white-space:nowrap}
#mesajlar img{display:block;max-width:min(100%,360px);border-radius:8px}
#mesajlar p button{min-height:30px;padding:2px 8px;margin:2px}
#renk{flex:0 0 56px;height:44px;padding:2px}

#uygulama:not([hidden]){animation:ekranac .5s cubic-bezier(.2,.8,.2,1)}
#giris:not([hidden]){animation:ekranac .5s cubic-bezier(.2,.8,.2,1)}
@keyframes ekranac{from{opacity:0;transform:translateY(24px) scale(.96)}}
#ara{margin:4px 8px;animation:nabiz 1s infinite}
.pencere{background:#181824;color:#eafff6;border:1px solid var(--vurgu);border-radius:8px;width:min(320px,80vw);animation:ekranac .25s ease-out}
.pencere::backdrop{background:#000a}
.pencere div{display:flex;justify-content:flex-end;gap:8px}
#acilis{position:fixed;inset:0;z-index:20;background:radial-gradient(circle,#12352b,#0b0b10 65%);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;transition:opacity .6s,transform .6s,visibility .6s}
#acilis.git{opacity:0;transform:scale(1.25);visibility:hidden}
.logo{position:relative;width:110px;height:110px;border-radius:30px;background:var(--vurgu);display:flex;align-items:center;justify-content:center;font-size:56px;animation:zipla .9s cubic-bezier(.2,1.6,.4,1) both}
.logo::after{content:'';position:absolute;inset:0;border-radius:30px;border:3px solid var(--vurgu);animation:halka 1.2s .6s infinite}
.isim{display:flex;font-size:34px;font-weight:700;letter-spacing:6px}
.isim span{animation:harf .5s both}
.cubuk{width:180px;height:5px;border-radius:5px;background:#181824;overflow:hidden}
.cubuk i{display:block;height:100%;background:var(--vurgu);animation:dol 1.8s ease-in-out both}
@keyframes zipla{from{transform:scale(0) rotate(-180deg)}}
@keyframes halka{to{transform:scale(1.8);opacity:0}}
@keyframes harf{from{opacity:0;transform:translateY(30px)}}
@keyframes dol{from{width:0}to{width:100%}}
@keyframes sira{from{opacity:0;transform:translateY(40px) scale(.9)}}
body.sirayla #giris>*,body.sirayla #uygulama>*{animation:sira .6s cubic-bezier(.2,1.3,.4,1) both}
body.sirayla #giris>:nth-child(2),body.sirayla #uygulama>:nth-child(2){animation-delay:.08s}
body.sirayla #giris>:nth-child(3),body.sirayla #uygulama>:nth-child(3){animation-delay:.16s}
body.sirayla #giris>:nth-child(4),body.sirayla #uygulama>:nth-child(4){animation-delay:.24s}
body.sirayla #giris>:nth-child(n+5),body.sirayla #uygulama>:nth-child(n+5){animation-delay:.32s}
#acilis{animation:kaybol .5s 4s forwards}
@keyframes kaybol{to{opacity:0;visibility:hidden}}
#hatakutu{position:fixed;left:8px;right:8px;top:8px;z-index:30;background:#3b0d0d;color:#ffd7d7;padding:12px;border-radius:8px;font-size:13px;overflow-wrap:anywhere}
#ayarlar{position:fixed;inset:0;z-index:12;background:#0b0b10;display:flex;flex-direction:column;animation:ekranac .35s cubic-bezier(.2,1.2,.4,1)}
#ayarlar header{display:flex;justify-content:space-between;align-items:center;padding:8px 12px}
#ayarlar nav{display:flex;gap:6px;overflow-x:auto;padding:0 8px;flex-shrink:0}
#ayarlar section{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;width:min(520px,100%);margin:0 auto;box-sizing:border-box;animation:yandan .3s ease-out}
#ayarlar label{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#181824;padding:10px 12px;border-radius:8px;flex-shrink:0}
#ayarlar select{max-width:55%;min-height:40px;background:#0b0b10;color:#eafff6;border:1px solid #2c3b37;border-radius:6px}
#ayarlar input[type=checkbox],#ayarlar input[type=range]{accent-color:var(--vurgu);min-height:28px}
#ayarlar input[type=checkbox]{width:28px}
#ayarlar section>button,#ayarlar section>input{flex-shrink:0}
@keyframes yandan{from{opacity:0;transform:translateX(30px)}}
body.animsiz *{animation:none!important;transition:none!important}
body.siki #mesajlar p{margin:2px 0}
body.ayna #benim{transform:scaleX(-1)}
.avatar{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;object-fit:cover;background:var(--vurgu);color:#06130e;font-weight:700;margin-right:6px;vertical-align:middle}
#mesajlar img.avatar{display:inline-block;width:28px;max-width:28px;border-radius:50%}
#benimfoto .avatar{width:96px;height:96px;font-size:40px}
#benimfoto{display:flex;justify-content:center;flex-shrink:0}
#sesliler{display:flex;gap:8px;flex-wrap:wrap;padding:0 8px;flex-shrink:0}
#sesliler div{display:flex;align-items:center;gap:6px;background:#181824;border:2px solid transparent;border-radius:20px;padding:4px 10px;cursor:pointer}
#sesliler div.konusuyor{border-color:var(--vurgu);box-shadow:0 0 12px var(--vurgu)}
#sesliler input{width:90px;min-height:24px;padding:0}
#mesajlar blockquote{margin:0 0 2px;padding-left:8px;border-left:3px solid var(--vurgu);opacity:.7;font-size:.85em}
#mesajlar p.etiket{background:#2b2a10;border-radius:6px;padding:4px}
#mesajlar small{opacity:.55;margin-left:6px}
#mesajlar video,#mesajlar audio{display:block;max-width:100%;animation:none}
#mesajlar video{width:320px}
#ekler{display:flex;gap:6px;padding:0 8px;align-items:center;flex-shrink:0}
#ekler input{flex:1;min-width:0}
#sunucular,#emojiler{display:flex;gap:6px;padding:6px 8px 0;overflow-x:auto;flex-shrink:0}
#sunucular button{border-radius:22px;white-space:nowrap}
#emojiler{flex-wrap:wrap;max-height:30vh;animation:ekranac .25s}
#sabit{margin:4px 8px;padding:6px 10px;border-left:3px solid var(--vurgu);background:#181824;font-size:.85em;max-height:12vh;overflow-y:auto;flex-shrink:0}
/* cam tema */
body,#ayarlar,#acilis,#yan,.pencere{background:linear-gradient(160deg,#2b1459,#7d2f66 60%,#a9503f);color:#fff}
body{background-attachment:fixed}
button,input,#ayarlar label,#sesliler div,#sabit{background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.28)}
button,input{border-radius:22px}
.secili,button:active{background:var(--vurgu);color:#1d0f33}
input::placeholder{color:#ffffffaa}
select,option{background:#2b1459;color:#fff}
#mesajlar p{background:rgba(255,255,255,.12);border-radius:18px;padding:8px 12px;margin:6px 0;width:fit-content;max-width:100%}
#uygulama{flex-direction:row}
#orta{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
#baslik{display:flex;align-items:center;gap:10px;padding:8px 12px;font-size:20px;font-weight:700;flex-shrink:0}
#yan{display:flex;flex-direction:column;gap:8px;padding:10px;box-sizing:border-box;overflow-y:auto;position:fixed;top:0;bottom:0;left:0;width:min(290px,82vw);z-index:8;transform:translateX(-105%);transition:transform .35s cubic-bezier(.2,1,.3,1)}
#yan.acik{transform:none;box-shadow:0 0 0 100vw #0008}
#yan #sunucular,#yan #kanallar,#yan #uyeler,#yan #altmenu{display:flex;flex-direction:column;padding:0;overflow:visible;margin:0;gap:6px;max-width:none}
#yan button{width:100%;text-align:left;flex-shrink:0}
#yan h4{margin:8px 0 0;font-size:12px;opacity:.75;letter-spacing:2px}
#sag{display:none}
#yuzen{display:flex;justify-content:space-between;margin:4px 12px 10px;padding:6px;border-radius:32px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);backdrop-filter:blur(12px);flex-shrink:0;align-self:center;width:min(360px,calc(100% - 24px));box-sizing:border-box;animation:ekranac .4s}
#yuzen button{width:48px;height:48px;padding:0;border-radius:24px;font-size:20px;border:0}
@media (min-width:700px){
#yan{position:static;width:230px;transform:none;transition:none;flex-shrink:0;background:rgba(0,0,0,.22)}
#yan.acik{box-shadow:none}
#sag{display:flex;flex-direction:column;gap:6px;width:210px;flex-shrink:0;padding:10px;box-sizing:border-box;overflow-y:auto;background:rgba(0,0,0,.22)}
#sag #uyeler{display:flex;flex-direction:column;padding:0;overflow:visible;max-width:none}
#menuac{display:none}
}
#telefon{margin-left:auto;width:46px;height:46px;padding:0;font-size:20px}
#telefon.kapat{background:#e5484d}
#orta.ana #mesajlar::before{content:'👋 Aramak ya da yazmak için bir kişiye dokun. Kanallar için sunucu aç ya da davet bekle.';display:block;text-align:center;opacity:.8;margin-top:30vh}
#gelen{position:fixed;inset:0;z-index:25;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;background:linear-gradient(160deg,#2b1459,#7d2f66 60%,#a9503f);animation:ekranac .4s}
#gelen .avatar{width:130px;height:130px;font-size:56px;margin:0;animation:nabiz 1s infinite}
#gelen div{display:flex;gap:40px}
#gelen button{width:96px;height:96px;border-radius:48px;border:0;font-size:16px}
#goruldu{display:block;text-align:right;padding:0 14px;opacity:.7;flex-shrink:0}
#mesajlar img.gif{display:block;max-width:min(100%,320px);border-radius:12px}
.avatar{cursor:pointer}
.kart{text-align:center;padding-top:0;overflow:hidden}
.kart .serit{height:70px;margin:0 -16px}
.kart .avatar{width:96px;height:96px;font-size:40px;margin:-48px 0 0;border:4px solid #2b1459}
.kart p{margin:6px 0;overflow-wrap:anywhere}
.kart small{display:block;opacity:.7}
.logo{background:linear-gradient(160deg,#2b1459,#7d2f66 60%,#d76d5a);box-shadow:0 0 30px #d76d5a99}
#veda{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;background:linear-gradient(160deg,#2b1459,#7d2f66 60%,#a9503f);animation:ekranac .6s}
#veda .logo{width:120px;height:120px}
#veda h1,#veda p,#veda small{margin:0;max-width:520px;animation:gel .8s both}
#veda h1{font-size:34px}
#veda .cubuk{width:260px;margin-top:18px}
#veda .cubuk i{background:#fff;animation:dol 7s linear both}
#seskanallari{display:flex;flex-direction:column;gap:6px;flex-shrink:0}
.sesteki{display:flex;align-items:center;padding-left:22px;font-size:.9em;animation:ekranac .3s}
</style></head><body>
<script>
addEventListener('error', function (e) {
  if (!e.message) return;
  var k = document.getElementById('hatakutu') || document.body.appendChild(document.createElement('div'));
  k.id = 'hatakutu'; k.textContent = 'Hata: ' + e.message + ' (satır ' + e.lineno + ')';
});
</script>
<template id="veda-logo"><div class="logo"><svg viewBox="0 0 200 200" width="96" height="96"><path d="M42 98a58 58 0 0 1 116 0" fill="none" stroke="#fff" stroke-width="12"/><rect x="34" y="68" width="132" height="94" rx="44" fill="#fff"/><rect x="20" y="90" width="28" height="48" rx="14" fill="#d76d5a"/><rect x="152" y="90" width="28" height="48" rx="14" fill="#d76d5a"/><path d="M62 154L56 184L92 162Z" fill="#fff"/><circle cx="76" cy="108" r="10" fill="#2b1459"/><circle cx="124" cy="108" r="10" fill="#2b1459"/><path d="M80 132Q100 148 120 132" fill="none" stroke="#2b1459" stroke-width="8" stroke-linecap="round"/></svg></div></template>
<div id="acilis"><div class="logo"><svg viewBox="0 0 200 200" width="96" height="96"><path d="M42 98a58 58 0 0 1 116 0" fill="none" stroke="#fff" stroke-width="12"/><rect x="34" y="68" width="132" height="94" rx="44" fill="#fff"/><rect x="20" y="90" width="28" height="48" rx="14" fill="#d76d5a"/><rect x="152" y="90" width="28" height="48" rx="14" fill="#d76d5a"/><path d="M62 154L56 184L92 162Z" fill="#fff"/><circle cx="76" cy="108" r="10" fill="#2b1459"/><circle cx="124" cy="108" r="10" fill="#2b1459"/><path d="M80 132Q100 148 120 132" fill="none" stroke="#2b1459" stroke-width="8" stroke-linecap="round"/></svg></div><div class="isim"><span style="animation-delay:0.35s">P</span><span style="animation-delay:0.44s">I</span><span style="animation-delay:0.53s">N</span><span style="animation-delay:0.62s">G</span><span style="animation-delay:0.71s">O</span></div><div class="cubuk"><i></i></div></div>
<form id="giris">
<h2>Pingo</h2>
<input id="ad" placeholder="Kullanıcı adı" autocomplete="username">
<input id="sifre" type="password" placeholder="Şifre (en az 6)" autocomplete="current-password">
<input id="davet" placeholder="Davet kodu (yalnız kayıt için)">
<label><input type="checkbox" id="hatirla" style="min-height:0"> Beni hatırla (otomatik giriş)</label>
<button value="giris">Giriş yap</button><button value="kayit">Kayıt ol</button>
<p id="hata"></p>
</form>
<div id="uygulama" hidden>
<div id="sunucular"></div>
<div id="ust"><nav id="kanallar"></nav><div id="uyeler"></div></div>
<button id="ara" hidden></button>
<div id="sabit" hidden></div>
<div id="sesliler"></div>
<div id="videolar"><video id="benim" autoplay muted playsinline hidden></video></div>
<div id="mesajlar"></div>
<small id="sesdurum"></small>
<small id="goruldu"></small>
<small id="yazan"></small>
<div id="emojiler" hidden></div>
<div id="ekler"><button id="emoji" type="button">😀</button><button id="anket" type="button">📊</button><button id="kayit" type="button">🎙️</button><button id="ekle" type="button">📎</button><input type="file" id="ek" hidden><input id="arama" placeholder="🔍 Mesajlarda ara"></div>
<button id="yanitbar" hidden></button>
<form id="yaz"><input type="file" id="dosya" accept="image/*" hidden><button type="button" id="menuac" aria-label="Menü">☰</button><button type="button" id="fotoekle">📷</button><input id="metin" placeholder="Mesaj yaz" maxlength="500" autocomplete="off"><button>Gönder</button></form>
<nav id="altmenu"><button id="ses">Sese katıl</button><button id="sustur" hidden>Mikrofonu kapat</button><button id="kamera" hidden>Kamerayı aç</button><button id="ekran" hidden>Ekran paylaş</button><button id="yayinses">Yayına ses ver: açık</button><button id="ayarac">⚙️ Ayarlar</button><button id="yeni">Kanal aç</button><button id="kur" hidden>Uygulamayı yükle</button><button id="efekt">Efekt sesleri: açık</button><input type="color" id="renk" value="#39ffb0" title="Ad rengin"><input id="durum" placeholder="Durumun" maxlength="40"><button id="profil">Profili kaydet</button><button id="kanalsil" hidden>Kanalı sil</button><button id="kaldir" hidden>Uygulamayı kaldır</button><button id="cik">Çıkış</button></nav>
</div>
<script>
const $ = id => document.getElementById(id);
function pencere(yazi, soru) {
  return new Promise(tamam => {
    const k = document.createElement('dialog'), p = document.createElement('p'), alt = document.createElement('div');
    k.className = 'pencere'; p.textContent = yazi;
    const ekle = (ad, deger, sinif) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = ad; b.className = sinif;
      b.onclick = () => { k.close(); k.remove(); tamam(deger); }; alt.append(b);
    };
    if (soru) ekle('Vazgeç', false, '');
    ekle('Tamam', true, 'secili');
    k.oncancel = () => { k.remove(); tamam(false); };
    k.append(p, alt); document.body.append(k); k.showModal();
  });
}
const onay = yazi => pencere(yazi, true);
window.alert = yazi => { pencere(yazi); };
let anahtar = localStorage.getItem('anahtar') || sessionStorage.getItem('anahtar'), kanal = '', son = 0, mesgul = false, teklif;

async function iste(yol, govde) {
  const c = await fetch(yol, { method: govde ? 'POST' : 'GET',
    headers: { Authorization: anahtar || '' }, body: govde && JSON.stringify(govde) });
  const j = await c.json();
  if (c.status === 401) cikis();
  if (!c.ok) throw new Error(j.hata);
  return j;
}
function cikis() {
  if (window.Android) Android.oturum('');
  if ($('ayarlar')) $('ayarlar').hidden = true;
  sesCik();
  anahtar = null; localStorage.removeItem('anahtar'); sessionStorage.removeItem('anahtar');
  $('uygulama').hidden = true; $('giris').hidden = false;
}
function ac() { if (window.Android) Android.oturum(anahtar); $('giris').hidden = true; $('uygulama').hidden = false; sec(''); }
function sec(k) { sabitler.clear(); if (typeof yanitIptal === 'function') yanitIptal(); kanal = k; son = 0; duzenlenen = null; $('mesajlar').replaceChildren(); yenile(); }

const surumum = '__SURUM__';
let sorulanZaman = 0, zil = 0, ben = '', admin = false, renkler = {}, duzenlenen = null, yazdi = 0, yeniler = 0, secili = null;
async function islem(yol, veriler) {
  try { await iste(yol, veriler); secili = null; yenile(); } catch (x) { alert(x.message); }
}
function dugme(yazi, is) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = yazi;
  b.onclick = e => { e.stopPropagation(); is(); }; return b;
}
let avatarlar = {}, avatarImza = null;
// yalnizca bilgi degistiyse yeniden ciz (titremeyi onler)
function degisti(el, ...bilgi) {
  const imza = JSON.stringify(bilgi);
  if (el.imza === imza) return false;
  el.imza = imza; return true;
}
let kisiler = [];
function profilKarti(kim) {
  const u = kisiler.find(x => x.ad === kim) || { ad: kim };
  const k = document.createElement('dialog'), serit = document.createElement('div');
  k.className = 'pencere kart'; serit.className = 'serit'; serit.style.background = u.renk || 'var(--vurgu)';
  const yaz = (etiket, metin) => { if (!metin) return; const e = document.createElement(etiket); e.textContent = metin; k.append(e); };
  const gun = t => t && new Date(t).toLocaleDateString('tr-TR');
  k.append(serit, avatar(kim));
  yaz('h2', kim); yaz('p', u.durum); yaz('p', u.hakkinda);
  yaz('small', gun(u.tarih) && 'Üyelik: ' + gun(u.tarih));
  yaz('small', gun(u.dostluk) && 'Arkadaşlık: ' + gun(u.dostluk));
  if (u.arkadas) k.append(dugme('💬 Mesaj', () => { k.close(); sunucu = ''; sec('@' + kim); }));
  k.append(dugme('Kapat', () => k.close()));
  k.onclose = () => k.remove();
  document.body.append(k); k.showModal();
}
function avatar(kim) {
  const a = document.createElement(avatarlar[kim] ? 'img' : 'span'); a.className = 'avatar';
  if (avatarlar[kim]) { a.src = '/foto/' + avatarlar[kim]; a.alt = ''; }
  else a.textContent = (kim[0] || '?').toUpperCase();
  a.onclick = e => { e.stopPropagation(); if (!a.closest('.kart, #gelen')) profilKarti(kim); };
  return a;
}
function mesajCiz(m) {
  const p = document.createElement('p'); p.id = 'm' + m.id;
  if (m.ad === ben) p.dataset.ben = '1';
  const b = document.createElement('b'); b.textContent = m.ad + (m.ad === patron ? ' 👑' : modlar.includes(m.ad) ? ' 🛡️' : '') + ': '; b.style.color = renkler[m.ad] || '';
  if (m.yanit) { const q = document.createElement('blockquote'); q.textContent = m.yanit.ad + ': ' + m.yanit.metin; p.append(q); }
  if (!m.silindi && m.ad !== ben && String(m.metin).toLowerCase().includes('@' + ben)) p.className = 'etiket';
  p.append(avatar(m.ad), b, m.silindi ? '(silindi)' : m.metin + (m.duzenlendi ? ' (düzenlendi)' : ''));
  if (m.t) { const z = document.createElement('small'); z.textContent = new Date(m.t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); p.append(z); }
  if (m.dosya) {
    if (m.dosya.tur.startsWith('image/')) { const r = document.createElement('img'); r.className = 'gif'; r.src = '/dosya/' + m.dosya.id; p.append(r); }
    else {
    const turu = m.dosya.tur.split('/')[0], oynar = turu === 'audio' || turu === 'video';
    const o = document.createElement(oynar ? turu : 'a'); o.onclick = e => e.stopPropagation();
    if (oynar) { o.controls = true; o.preload = 'metadata'; o.src = '/dosya/' + m.dosya.id; }
    else { o.href = '/dosya/' + m.dosya.id; o.download = m.dosya.ad; o.textContent = ' 📎 ' + m.dosya.ad; o.style.color = 'var(--vurgu)'; }
    p.append(o);
    }
  }
  if (m.anket) m.anket.secenekler.forEach((y, n) => {
    const q = dugme(y + ' · ' + Object.values(m.anket.oylar).filter(o => o === n).length, () => islem('/islem', { kanal, id: m.id, tur: 'oy', secim: n }));
    q.style.display = 'block'; q.className = m.anket.oylar[ben] === n ? 'secili' : ''; p.append(q);
  });
  if (m.davet && m.ad !== ben) p.append(dugme('✅ Sunucuya katıl', async () => {
    try { const r = await iste('/katil', { id: m.id, kimden: m.ad }); sunucu = r.id; sec(r.id + '~genel'); } catch (x) { alert(x.message); }
  }));
  if (m.foto) { const i = document.createElement('img'); i.src = '/foto/' + m.foto; i.onload = () => $('mesajlar').scrollTop += i.height; p.append(i); }
  for (const e in m.tepki || {}) if (m.tepki[e].length) p.append(dugme(e + ' ' + m.tepki[e].length, () => islem('/islem', { kanal, id: m.id, tur: e })));
  p.onclick = () => {
    if (m.silindi) return;
    const eski = p.querySelector('.islem'); document.querySelectorAll('#mesajlar .islem').forEach(x => x.remove());
    if (eski) return;
    const s = document.createElement('span'); s.className = 'islem'; s.style.display = 'block';
    for (const e of ['👍', '❤️', '😂', '😮', '😢', '🔥']) s.append(dugme(e, () => islem('/islem', { kanal, id: m.id, tur: e })));
    s.append(dugme('Yanıtla', () => { yanitlanan = m.id; $('yanitbar').textContent = '↩ ' + m.ad + ' kişisine yanıt · iptal'; $('yanitbar').hidden = false; $('metin').focus(); }));
    s.append(dugme('@' + m.ad, () => { $('metin').value += '@' + m.ad + ' '; $('metin').focus(); }));
    if (m.ad === ben) s.append(dugme('Düzenle', () => { duzenlenen = m.id; $('metin').value = m.metin; $('metin').focus(); }));
    if (modum || kanal[0] === '@') s.append(dugme(m.sabit ? 'Sabitlemeyi kaldır' : '📌 Sabitle', () => islem('/islem', { kanal, id: m.id, tur: 'sabitle' })));
    if (m.ad === ben || modum) s.append(dugme('Sil', () => onay('Mesaj silinsin mi?').then(t => t && islem('/islem', { kanal, id: m.id, tur: 'sil' }))));
    p.append(s);
  };
  return p;
}
async function yenile() {
  if (!anahtar || mesgul) return;
  mesgul = true;
  const k = kanal;
  try {
    const j = await iste('/mesajlar?kanal=' + encodeURIComponent(k) + '&s=' + sunucu + (document.hidden ? '' : '&g=1') + '&sonra=' + son + (Date.now() - yazdi < 2000 ? '&yaz=1' : ''));
    if (k === kanal) {
      ben = j.ben; admin = j.yonetici;
      if (j.surum !== surumum && Date.now() - sorulanZaman > 300000) {
        sorulanZaman = Date.now();
        onay('🚀 Yeni güncelleme var! Tamam dersen uygulama yenilenir.').then(t => t && location.reload());
      }
      renkler = Object.fromEntries(j.uyeler.map(u => [u.ad, u.renk]));
      benimDurum = (j.uyeler.find(u => u.ad === ben) || {}).durum || '';
      kisiler = j.uyeler;
      avatarlar = Object.fromEntries(j.uyeler.map(u => [u.ad, u.avatar]));
      if (degisti($('yasaklar'), j.yasaklilar)) $('yasaklar').replaceChildren(...j.yasaklilar.map(x => dugme('Engeli kaldır: ' + x, () => islem('/engelle', { ad: x, kaldir: true }))));
      if (degisti($('benimfoto'), ben, avatarlar[ben])) $('benimfoto').replaceChildren(avatar(ben));
      const imza = JSON.stringify(avatarlar);
      if (avatarImza !== null && imza !== avatarImza) { $('mesajlar').replaceChildren(); son = 0; j.mesajlar = []; }
      avatarImza = imza;
      $('kanalsil').hidden = !admin || !k.includes('~') || k.endsWith('~genel');
      if (degisti($('kanallar'), j.kanallar, kanal)) $('kanallar').replaceChildren(...j.kanallar.filter(x => !x.includes('~+')).map(x => {
        const b = dugme('# ' + x.split('~').pop(), () => sec(x)); b.className = x === kanal ? 'secili' : ''; return b;
      }));
      if (degisti($('uyeler'), [j.istekler, j.uyeler, j.yeni, kanal, ben, admin])) $('uyeler').replaceChildren(...j.uyeler.filter(u => u.arkadas).map(u => {
        const b = dugme((u.acik ? '🟢 ' : '⚫ ') + u.ad + (u.durum ? ' · ' + u.durum : '') + (j.yeni.includes(u.ad) ? ' 🔴' : ''), () => sec('@' + u.ad));
        b.prepend(avatar(u.ad));
        b.className = kanal === '@' + u.ad ? 'secili' : '';
        if (admin && kanal === '@' + u.ad) b.append(dugme('🛡️', () => islem('/mod', { ad: u.ad })));
        if (admin && kanal === '@' + u.ad) b.append(dugme('Engelle', () => onay(u.ad + ' engellensin mi?').then(t => t && islem('/engelle', { ad: u.ad }).then(() => sec(sunucu ? sunucu + '~genel' : '')))));
        return b;
      }));
      if ($('uyeler').ek !== $('uyeler').imza) {
        $('uyeler').ek = $('uyeler').imza;
        const arkadas = (kim, tur) => islem('/arkadas', { ad: kim, tur });
        $('uyeler').prepend(dugme('➕ Arkadaş ekle', async () => {
          const kim = await sor('Arkadaşının kullanıcı adı');
          if (kim) try { await iste('/arkadas', { ad: kim, tur: 'iste' }); alert('İstek gönderildi'); } catch (x) { alert(x.message); }
        }), ...j.istekler.flatMap(x => [dugme('✅ ' + x + ' isteğini kabul et', () => arkadas(x, 'kabul')), dugme('✖ ' + x + ' reddet', () => arkadas(x, 'red'))]));
        if (kanal[0] === '@') $('uyeler').append(dugme('Arkadaşlıktan çıkar', () => onay(kanal.slice(1) + ' çıkarılsın mı?').then(t => t && arkadas(kanal.slice(1), 'sil'))));
      }
      if (j.yeni.length > yeniler) cal(1319, 988, 1319);
      yeniler = j.yeni.length;
      gelenArama(j.arayanlar[0]); buzlar = j.buz;
      const benimSon = Math.max(0, ...[...$('mesajlar').children].filter(x => x.dataset.ben).map(x => Number(x.id.slice(1))));
      $('goruldu').textContent = kanal[0] === '@' && benimSon && j.goruldu >= benimSon ? '✓✓ Görüldü' : '';
      if (degisti($('yazan'), j.yazanlar)) {
        $('yazan').replaceChildren(...j.yazanlar.map(avatar));
        if (j.yazanlar.length) $('yazan').append(j.yazanlar.join(', ') + ' yazıyor...');
      }
      if (son && j.mesajlar.some(m => m.id > son && m.ad !== ben) && ayar.mesajSesi) cal(988, 1319);
      for (const m of j.mesajlar) {
        const eski = document.getElementById('m' + m.id);
        if (m.sabit && !m.silindi) sabitler.set(m.id, m.ad + ': ' + m.metin); else sabitler.delete(m.id);
        if (m.silindi) { if (eski) eski.remove(); }
        else if (eski) eski.replaceWith(mesajCiz(m));
        else { $('mesajlar').append(mesajCiz(m)); $('mesajlar').scrollTop = $('mesajlar').scrollHeight; }
        son = Math.max(son, m.v || m.id);
      }
      seslerim = j.kanallar.filter(x => x.includes('~+'));
      if ($('seskanallari') && degisti($('seskanallari'), [seslerim, j.odalar, sesId && oda])) $('seskanallari').replaceChildren(...seslerim.flatMap(x => {
        const b = dugme('🔊 ' + x.split('+').pop(), () => sesKanali(x));
        b.className = sesId && oda === x ? 'secili' : '';
        return [b, ...(j.odalar[x] || []).map(kim => { const e = document.createElement('div'); e.className = 'sesteki'; e.append(avatar(kim), kim); return e; })];
      }));
      modum = j.mod; modlar = j.modlar; patron = j.patron;
      $('sabit').hidden = !sabitler.size;
      if (degisti($('sabit'), [...sabitler])) $('sabit').replaceChildren(...[...sabitler.values()].map(y => { const q = document.createElement('div'); q.textContent = '📌 ' + y; return q; }));
      if (degisti($('sunucular'), [j.sunucular, sunucu, kanal])) {
        const git = id => { sunucu = id; sec(id ? id + '~genel' : ''); };
        const dugmeler = [{ id: '', ad: '🏠 Ana' }, ...j.sunucular].map(x => { const b = dugme(x.ad, () => git(x.id)); b.className = x.id === sunucu ? 'secili' : ''; return b; });
        dugmeler.push(dugme('➕ Sunucu', async () => {
          const isim = await sor('Sunucunun adı ne olsun?');
          if (isim) try { git((await iste('/sunucu', { ad: isim })).id); } catch (x) { alert(x.message); }
        }));
        const bu = j.sunucular.find(x => x.id === sunucu);
        if (bu && bu.sahip) dugmeler.push(dugme('⚙️ Sunucu ayarları', () => sunucuAyar(bu)));
        if (bu) dugmeler.push(dugme(bu.sahip ? '🗑️ Sunucuyu sil' : '🚪 Ayrıl', () => onay(bu.ad + ': emin misin?').then(t => t && islem('/ayril', { id: bu.id }).then(() => git('')))));
        if (kanal[0] === '@') for (const x of j.sunucular) dugmeler.push(dugme('✉️ ' + x.ad + ' daveti gönder', () => islem('/davet', { sunucu: x.id, kime: kanal.slice(1) })));
        $('sunucular').replaceChildren(...dugmeler);
      }
    }
  } catch (e) { if (e.message === 'Kanal yok') sunucu = '', kanal = '', son = 0, $('mesajlar').replaceChildren(); }
  mesgul = false;
}
setInterval(yenile, 1500);

$('giris').onsubmit = async e => {
  e.preventDefault(); $('hata').textContent = '';
  try {
    const j = await iste('/' + e.submitter.value, { ad: $('ad').value, sifre: $('sifre').value, davet: $('davet').value });
    anahtar = j.anahtar;
    if (e.submitter.value === 'kayit' && !$('hatirla').checked)
      $('hatirla').checked = await onay('Kayıt tamam! Beni hatırla açılsın mı? Açarsan bir dahaki sefere otomatik girersin.');
    ($('hatirla').checked ? localStorage : sessionStorage).setItem('anahtar', anahtar); ac();
  } catch (x) { $('hata').textContent = x.message; }
};
$('yaz').onsubmit = async e => {
  e.preventDefault();
  const metin = $('metin').value.trim();
  if (!metin) return;
  try {
    if (duzenlenen) await iste('/islem', { kanal, id: duzenlenen, tur: 'duzenle', metin });
    else await iste('/gonder', { kanal, metin, yanit: yanitlanan });
    yanitIptal();
    duzenlenen = null; $('metin').value = ''; yenile();
  } catch (x) { alert(x.message); }
};
$('metin').oninput = () => { yazdi = Date.now(); };
$('fotoekle').onclick = () => $('dosya').click();
$('dosya').onchange = async () => {
  const f = $('dosya').files[0];
  if (!f) return;
  try {
    const r = await createImageBitmap(f), o = Math.min(1, 900 / Math.max(r.width, r.height));
    const c = document.createElement('canvas'); c.width = r.width * o; c.height = r.height * o;
    c.getContext('2d').drawImage(r, 0, 0, c.width, c.height);
    await iste('/gonder', { kanal, foto: c.toDataURL('image/jpeg', 0.65).split(',')[1] });
    yenile();
  } catch (x) { alert(x.message); }
  $('dosya').value = '';
};
$('profil').onclick = () => islem('/profil', { renk: $('renk').value, durum: $('durum').value, hakkinda: $('hakkinda').value });
$('kanalsil').onclick = () => onay('Kanal silinsin mi?').then(t => t && islem('/kanalsil', { ad: kanal }).then(() => sec(sunucu ? sunucu + '~genel' : '')));
$('yeni').onclick = async () => {
  const isim = await sor('Kanal adı (küçük harf, rakam)');
  if (isim) try { await iste('/kanal', { ad: isim, sunucu }); sec((sunucu ? sunucu + '~' : '') + isim); } catch (x) { alert(x.message); }
};
$('cik').onclick = cikis;
var hedefOda = '', seslerim = [];
function sesKanali(x) {
  if (sesId && oda === x) return;
  if (sesId) sesCik();
  hedefOda = x; $('ses').click();
}
function vedaEt() {
  if ($('ayarlar')) $('ayarlar').hidden = true;
  sesCik();
  const e = document.createElement('div'); e.id = 'veda';
  const logo = document.querySelector('#veda-logo').content.cloneNode(true);
  const yaz = (etiket, metin, gecikme) => { const x = document.createElement(etiket); x.textContent = metin; x.style.animationDelay = gecikme + 's'; e.append(x); };
  e.append(logo);
  yaz('h1', 'Teşekkürler' + (ben ? ', ' + ben : '') + '! 💜', .3);
  yaz('p', 'Pingo’da geçirdiğin her sohbet, her kahkaha ve her gece yarısı araması için.', 1);
  yaz('p', 'Hesabın ve mesajların seni burada bekliyor olacak. Kendine iyi bak, yine görüşelim. 👋', 1.8);
  const c = document.createElement('div'); c.className = 'cubuk'; c.append(document.createElement('i')); e.append(c);
  yaz('small', 'Pingo bilgisayarından kaldırılıyor...', 2.4);
  document.body.append(e); cal(784, 659, 523, 392);
  setTimeout(() => { location.href = 'sohbet://kaldir'; }, 7000);
}
var buzlar = [{ urls: 'stun:stun.l.google.com:19302' }];
function gelenArama(kim) {
  let e = $('gelen');
  if (!kim) { if (e) e.remove(); return; }
  if (!e || e.dataset.kim !== kim) {
    if (e) e.remove();
    e = document.createElement('div'); e.id = 'gelen'; e.dataset.kim = kim;
    const yazi = document.createElement('h2'), alt = document.createElement('div');
    yazi.textContent = kim + ' seni arıyor';
    const ac2d = dugme('📞 Aç', () => { e.remove(); sesCik(); sunucu = ''; sec('@' + kim); $('ses').click(); });
    const red = dugme('✖ Reddet', () => { e.remove(); islem('/reddet', { kimden: kim }); });
    ac2d.style.background = '#2fbf71'; red.style.background = '#e5484d';
    alt.append(red, ac2d); e.append(avatar(kim), yazi, alt); document.body.append(e);
  }
  if (ayar.zil && Date.now() - zil > 2500) { zil = Date.now(); cal(659, 880, 659, 880, 659, 880); }
}
function sunucuAyar(bu) {
  const k = document.createElement('dialog'); k.className = 'pencere';
  const yap = (tur, deger) => { k.close(); islem('/sunucuayar', { id: bu.id, tur, deger }); };
  k.onclose = () => k.remove();
  k.append(dugme('✏️ Adını değiştir', async () => { k.close(); const yeni = await sor('Yeni sunucu adı'); if (yeni) yap('ad', yeni); }),
    ...seslerim.filter(x => !x.endsWith('~+genel')).map(x => dugme('Ses kanalını sil: ' + x.split('+').pop(), () => yap('seskanalsil', x))),
    ...bu.uyeler.filter(x => x !== ben).map(x => dugme('Çıkar: ' + x, () => yap('cikar', x))), dugme('Kapat', () => k.close()));
  document.body.append(k); k.showModal();
}
// Android uygulamasi ekran karelerini buraya gonderir
function androidEkran() { return !!(window.Android && Android.ekranBaslat); }
const tuval = document.createElement('canvas'), sonResim = new Image();
function kareCiz() {
  if (!sonResim.naturalWidth) return;
  if (tuval.width !== sonResim.naturalWidth || tuval.height !== sonResim.naturalHeight) { tuval.width = sonResim.naturalWidth; tuval.height = sonResim.naturalHeight; }
  tuval.getContext('2d').drawImage(sonResim, 0, 0);
}
sonResim.onload = () => {
  if (!sesId) return Android.ekranDurdur();
  kareCiz();
  if (tur !== 'ekran') videoAyarla(tuval.captureStream(15).getVideoTracks()[0], 'ekran');
};
function ekranKare(veriler) { sonResim.src = 'data:image/jpeg;base64,' + veriler; }
function ekranBitti() { if (tur === 'ekran') videoAyarla(null); }
setInterval(() => { if (tur === 'ekran' && androidEkran()) kareCiz(); }, 500);
var sunucu = '', modum = false, modlar = [], patron = '';
const sabitler = new Map();
function sor(yazi) {
  return new Promise(tamam => {
    const k = document.createElement('dialog'), f = document.createElement('form'), giris = document.createElement('input'), b = document.createElement('button');
    k.className = 'pencere'; f.method = 'dialog'; giris.style.width = '100%'; giris.style.boxSizing = 'border-box'; b.textContent = 'Tamam';
    f.append(yazi, giris, b); k.append(f); document.body.append(k);
    k.onclose = () => { k.remove(); tamam(giris.value.trim()); };
    k.oncancel = () => { giris.value = ''; };
    k.showModal();
  });
}
$('emoji').onclick = () => { $('emojiler').hidden = !$('emojiler').hidden; };
for (const e of Array.from('😀😂🤣😊😍😎🤔😴😭😡👍👎👏🙏💪🔥❤💔🎉🎮⚽🍕☕👀')) $('emojiler').append(dugme(e, () => { $('metin').value += e; }));
$('anket').onclick = async () => {
  const y = await sor('Anket: Soru | seçenek 1 | seçenek 2');
  if (!y) return;
  const par = y.split('|');
  if (par.length < 3) return alert('Soruyu ve en az iki seçeneği | ile ayır');
  islem('/gonder', { kanal, anket: par });
};
const mikrofon = acik => { const t = sesId && mik && mik.getAudioTracks()[0]; if (t) t.enabled = acik; };
const basTusu = e => ayar.basKonus && e.code === 'KeyV' && !/INPUT|TEXTAREA/.test(e.target.tagName);
addEventListener('keydown', e => { if (basTusu(e)) mikrofon(true); });
addEventListener('keyup', e => { if (basTusu(e)) mikrofon(false); });
if (navigator.userAgent.includes('Electron')) { // PC: pencere arkadayken bildirim
  let bSon = 0, bArayan = '';
  setInterval(async () => {
    if (!anahtar) return;
    try {
      const j = await iste('/bildirim?sonra=' + bSon);
      if (!document.hasFocus()) {
        for (const x of j.liste) new Notification(x.baslik, { body: x.metin });
        if (j.arayan && j.arayan !== bArayan) new Notification('📞 ' + j.arayan + ' seni arıyor');
      }
      bArayan = j.arayan; bSon = j.son;
    } catch (e) {}
  }, 5000);
}
var yanitlanan = null;
function yanitIptal() { yanitlanan = null; $('yanitbar').hidden = true; }
$('yanitbar').onclick = yanitIptal;
const ara2 = () => { const a = $('arama').value.toLocaleLowerCase('tr'); for (const p of $('mesajlar').children) p.hidden = !!a && !p.textContent.toLocaleLowerCase('tr').includes(a); };
$('arama').oninput = ara2;
function dosyaGonder(blob, ad) {
  if (blob.size > 1000000) return alert('En fazla 1 MB gönderebilirsin');
  const r = new FileReader(), hedef = kanal;
  r.onload = async () => {
    try { await iste('/gonder', { kanal: hedef, yanit: yanitlanan, dosya: { ad, tur: blob.type, veri: r.result.split(',').pop() } }); yanitIptal(); yenile(); }
    catch (x) { alert(x.message); }
  };
  r.readAsDataURL(blob);
}
$('ekle').onclick = () => $('ek').click();
$('ek').onchange = () => { const f = $('ek').files[0]; if (f) dosyaGonder(f, f.name); $('ek').value = ''; };
let kaydedici = null;
$('kayit').onclick = async () => {
  if (kaydedici) return kaydedici.stop();
  try {
    const akis = await navigator.mediaDevices.getUserMedia({ audio: true }), parcalar = [];
    kaydedici = new MediaRecorder(akis, { audioBitsPerSecond: 32000 });
    const sure = setTimeout(() => kaydedici && kaydedici.stop(), 60000);
    kaydedici.ondataavailable = e => parcalar.push(e.data);
    kaydedici.onstop = () => {
      clearTimeout(sure); akis.getTracks().forEach(t => t.stop());
      dosyaGonder(new Blob(parcalar, { type: 'audio/webm' }), 'sesli-mesaj.webm');
      kaydedici = null; $('kayit').textContent = '🎙️';
    };
    kaydedici.start(); $('kayit').textContent = '⏹️ Gönder';
  } catch (e) { alert('Mikrofon açılamadı'); }
};
// kim konusuyor + kisiye ozel ses
const hacim = e => Math.min(1, ayar.ses / 100 * ((ayar.kisi[e.ad] ?? 100) / 100));
setInterval(async () => {
  const kisiler = sesId ? [{ ad: ben }, ...esler.values()] : [];
  if (degisti($('sesliler'), kisiler.map(k => k.ad))) $('sesliler').replaceChildren(...kisiler.map(k => {
    const kutu = document.createElement('div'); kutu.dataset.ad = k.ad || ''; kutu.append(avatar(k.ad || '?'), k.ad || '...');
    if (k.pc) kutu.onclick = () => {
      if (kutu.querySelector('input')) return;
      const r = document.createElement('input'); r.type = 'range'; r.value = ayar.kisi[k.ad] ?? 100;
      r.oninput = () => { ayar.kisi[k.ad] = Number(r.value); uygula(); };
      r.onchange = () => r.remove(); kutu.append(r);
    };
    return kutu;
  }));
  let benSeviye = 0;
  const seviye = {};
  for (const e of esler.values()) {
    try { (await e.pc.getStats()).forEach(x => {
      if (x.kind !== 'audio') return;
      if (x.type === 'inbound-rtp') seviye[e.ad] = x.audioLevel;
      if (x.type === 'media-source') benSeviye = x.audioLevel;
    }); } catch (x) {}
    e.ses.volume = hacim(e);
  }
  for (const kutu of $('sesliler').children) kutu.classList.toggle('konusuyor', (kutu.dataset.ad === ben ? benSeviye : seviye[kutu.dataset.ad]) > 0.02);
}, 300);
let karisim, yayinKaynak = null, yayinParca = null, yayinSesi = localStorage.getItem('yayinses') !== 'kapali';
const yayinYaz = () => $('yayinses').textContent = 'Yayına ses ver: ' + (yayinSesi ? 'açık' : 'kapalı');
$('yayinses').hidden = /Android|iPhone|iPad/.test(navigator.userAgent);
$('yayinses').onclick = () => {
  yayinSesi = !yayinSesi; localStorage.setItem('yayinses', yayinSesi ? 'acik' : 'kapali'); yayinYaz();
  if (tur === 'ekran') { if (!yayinSesi) yayinSesiKes(); else alert('Sesi vermek için paylaşımı durdurup yeniden başlat'); }
};
yayinYaz();
$('kaldir').hidden = !navigator.userAgent.includes('Electron');
$('kaldir').onclick = () => onay('Pingo bu bilgisayardan kaldırılsın mı? Hesabın ve mesajların silinmez.').then(t => { if (t) vedaEt(); });

let ac2, efektAcik = localStorage.getItem('efekt') !== 'kapali', sesdekiler = null;
const efektYaz = () => $('efekt').textContent = 'Efekt sesleri: ' + (efektAcik ? 'açık' : 'kapalı');
function cal(...notalar) {
  if (!efektAcik || !ac2) return;
  notalar.forEach((f, i) => {
    const o = ac2.createOscillator(), k = ac2.createGain(), t = ac2.currentTime + i * 0.075;
    o.type = 'triangle'; o.frequency.value = f;
    k.gain.setValueAtTime(0.001, t); k.gain.exponentialRampToValueAtTime(Math.max(0.002, 0.16 * ayar.efektSeviye / 50), t + 0.012); k.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(k).connect(ac2.destination); o.start(t); o.stop(t + 0.22);
  });
}
addEventListener('pointerdown', () => { ac2 = ac2 || new AudioContext(); ac2.resume(); });
$('efekt').onclick = () => { efektAcik = !efektAcik; localStorage.setItem('efekt', efektAcik ? 'acik' : 'kapali'); efektYaz(); cal(880); };
efektYaz();

let mik, sesId, oda, giden = [], esler = new Map(), sesMesgul = false;
function esSil(id) { const e = esler.get(id); if (e) { e.pc.close(); e.ses.remove(); e.gor.remove(); esler.delete(id); } }
function esAc(id, teklifci) {
  const pc = new RTCPeerConnection({ iceServers: buzlar });
  const ses = document.createElement('audio'); ses.autoplay = true; document.body.append(ses);
  karisim.stream.getTracks().forEach(t => pc.addTrack(t, karisim.stream));
  const gor = document.createElement('video'); gor.autoplay = true; gor.playsInline = true; gor.muted = true; gor.hidden = true;
  gor.title = 'Tam ekran için dokun'; gor.onclick = () => tamGecis(gor); $('videolar').append(gor);
  pc.ontrack = e => { if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0; (e.track.kind === 'video' ? gor : ses).srcObject = new MediaStream([e.track]); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') return esSil(id);
    if (pc.connectionState === 'connected') pc.getSenders().forEach(hizAyarla);
  };
  ses.volume = ayar.ses / 100;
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
    if (j.red && id === sesId) { sesCik(); alert('Arama reddedildi'); }
    // ozel aramada karsi taraf kapatinca bizimki de kapanir
    if (id === sesId && oda[0] === '@' && sesdekiler && sesdekiler.length && !j.uyeler.length) sesCik();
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
        if (simdiki.some(x => !sesdekiler.includes(x))) cal(392, 587);
        else if (sesdekiler.some(x => !simdiki.includes(x))) cal(587, 392);
      }
      sesdekiler = simdiki;
      for (const u of j.uyeler) if (esler.has(u.id)) esler.get(u.id).ad = u.ad;
      for (const u of j.uyeler) if (esler.has(u.id)) esler.get(u.id).gor.hidden = !u.gor;
      $('sesdurum').textContent = (oda[0] === '@' ? 'Özel arama (' + oda.slice(1) + '): sen' : 'Seste (' + oda.split('~').pop().replace('+', '🔊 ') + '): sen') + j.uyeler.map(u => ', ' + u.ad).join('');
    }
  } catch (e) {}
  sesMesgul = false;
}
setInterval(sesDongu, 1000);
function sesCik() {
  if (!sesId) return;
  iste('/ses', { id: sesId, cik: true }).catch(() => {});
  sesId = null; giden = []; sesdekiler = null; cal(659, 440, 330);
  [...esler.keys()].forEach(esSil);
  mik.getTracks().forEach(t => t.stop());
  videoAyarla(null); $('kamera').hidden = $('ekran').hidden = true;
  $('ses').textContent = 'Sese katıl'; $('sustur').hidden = true; $('sesdurum').textContent = '';
}
$('ses').onclick = async () => {
  if (sesId) return sesCik();
  try { mik = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: ayar.mik || undefined, echoCancellation: ayar.yanki, noiseSuppression: ayar.gurultu, autoGainControl: ayar.kazanc } }); }
  catch (e) { mik = new MediaStream(); alert('Mikrofon açılamadı, sese mikrofonsuz katıldın'); }
  ac2 = ac2 || new AudioContext(); ac2.resume();
  karisim = ac2.createMediaStreamDestination(); // mikrofon + yayin sesi
  if (mik.getAudioTracks().length) ac2.createMediaStreamSource(mik).connect(karisim);
  cal(330, 440, 659);
  oda = hedefOda || kanal; hedefOda = ''; sesId = Math.random().toString(36).slice(2, 12);
  $('kamera').hidden = false;
  $('ekran').hidden = !androidEkran() && (/Android|iPhone|iPad/.test(navigator.userAgent) || !navigator.mediaDevices.getDisplayMedia);
  if (ayar.basKonus && mik.getAudioTracks()[0]) mik.getAudioTracks()[0].enabled = false;
  $('ses').textContent = 'Sesten çık'; $('sustur').hidden = false; $('sustur').textContent = 'Mikrofonu kapat';
};
function tamGecis(v) {
  const once = v.getBoundingClientRect();
  v.classList.toggle('tam');
  const sonra = v.getBoundingClientRect();
  if (!sonra.width || !ayar.anim) return;
  $('videolar').style.overflow = 'visible';
  const a = v.animate([
    { transformOrigin: '0 0', transform: 'translate(' + (once.left - sonra.left) + 'px,' + (once.top - sonra.top) + 'px) scale(' + once.width / sonra.width + ',' + once.height / sonra.height + ')' },
    { transformOrigin: '0 0', transform: 'none' }
  ], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
  a.onfinish = () => { $('videolar').style.overflow = ''; };
}
$('benim').onclick = () => tamGecis($('benim'));
let vid = null, tur = '';
function yayinSesiKes() {
  if (!yayinKaynak) return;
  yayinKaynak.disconnect(); yayinParca.stop(); yayinKaynak = yayinParca = null;
}
async function hizAyarla(g) {
  if (!g.track || g.track.kind !== 'video') return;
  const p = g.getParameters();
  if (!p.encodings || !p.encodings.length) return;
  p.encodings[0].maxFramerate = 60;
  p.encodings[0].maxBitrate = 6000000;
  try { await g.setParameters(p); } catch (e) {}
}
function videoAyarla(t, yeniTur = '') {
  if (tur === 'ekran' && yeniTur !== 'ekran' && androidEkran()) Android.ekranDurdur();
  if (vid) vid.stop();
  yayinSesiKes();
  vid = t; tur = yeniTur;
  for (const e of esler.values()) if (e.video) e.video.sender.replaceTrack(t).then(() => hizAyarla(e.video.sender)).catch(() => {});
  $('benim').srcObject = t && new MediaStream([t]); $('benim').hidden = !t;
  $('kamera').textContent = tur === 'kamera' ? 'Kamerayı kapat' : 'Kamerayı aç';
  $('ekran').textContent = tur === 'ekran' ? 'Paylaşımı durdur' : 'Ekran paylaş';
}
async function videoAc(yeniTur) {
  if (yeniTur === 'ekran' && androidEkran()) return tur === 'ekran' ? videoAyarla(null) : Android.ekranBaslat();
  if (tur === yeniTur) return videoAyarla(null);
  try {
    const a = yeniTur === 'ekran' ? await navigator.mediaDevices.getDisplayMedia({ audio: yayinSesi && { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: { frameRate: { ideal: Number(ayar.fps), max: Number(ayar.fps) }, width: { max: Number(ayar.ekran) * 16 / 9 }, height: { max: Number(ayar.ekran) } } })
      : await navigator.mediaDevices.getUserMedia({ video: { deviceId: ayar.kam || undefined, width: { ideal: Number(ayar.kalite) * 16 / 9 }, height: { ideal: Number(ayar.kalite) } } });
    const t = a.getVideoTracks()[0];
    if (!sesId) return t.stop();
    t.onended = () => { if (vid === t) videoAyarla(null); };
    if (yeniTur === 'ekran') t.contentHint = 'motion';
    videoAyarla(t, yeniTur);
    const sesParcasi = a.getAudioTracks()[0];
    if (yeniTur === 'ekran' && sesParcasi) {
      yayinParca = sesParcasi;
      yayinKaynak = ac2.createMediaStreamSource(new MediaStream([sesParcasi]));
      yayinKaynak.connect(karisim);
    }
  } catch (e) { alert('Kamera veya ekran açılamadı'); }
}
$('kamera').onclick = () => videoAc('kamera');
$('ekran').onclick = () => videoAc('ekran');
$('sustur').onclick = () => {
  const t = mik.getAudioTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  t.enabled ? cal(440, 622) : cal(440, 294);
  $('sustur').textContent = t.enabled ? 'Mikrofonu kapat' : 'Mikrofonu aç';
};
addEventListener('beforeinstallprompt', e => { e.preventDefault(); teklif = e; $('kur').hidden = false; });
$('kur').onclick = () => { teklif.prompt(); $('kur').hidden = true; };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
let benimDurum = '';
const ayar = Object.assign({ mik: '', kam: '', yanki: true, gurultu: true, kazanc: true, ses: 100, efektSeviye: 50, mesajSesi: true, zil: true,
  basKonus: false, kisi: {}, kalite: '480', fps: '60', ekran: '1080', ayna: true, vurgu: '#ffffff', yazi: '16', siki: false, anim: true, acilis: true },
  JSON.parse(localStorage.getItem('ayarlar') || '{}'));
function uygula() {
  localStorage.setItem('ayarlar', JSON.stringify(ayar));
  document.documentElement.style.setProperty('--vurgu', ayar.vurgu);
  document.body.style.fontSize = ayar.yazi + 'px';
  for (const [sinif, acik] of [['animsiz', !ayar.anim], ['siki', ayar.siki], ['ayna', ayar.ayna]]) document.body.classList.toggle(sinif, acik);
  for (const e of esler.values()) e.ses.volume = hacim(e);
}
const panel = document.createElement('div'); panel.id = 'ayarlar'; panel.hidden = true;
panel.innerHTML = '<header><h2>⚙️ Ayarlar</h2><button id="ayarkapat">✕</button></header><nav></nav>';
document.body.append(panel);
const yasakDiv = document.createElement('div'); yasakDiv.id = 'yasaklar';
const bolumler = ['Profil', 'Ses', 'Görüntü', 'Görünüm', 'Hesap'].map((ad, i) => {
  const b = document.createElement('button'), bolum = document.createElement('section');
  b.textContent = ad; b.className = i ? '' : 'secili'; bolum.hidden = i > 0;
  b.onclick = () => {
    panel.querySelectorAll('section').forEach(x => x.hidden = x !== bolum);
    panel.querySelectorAll('nav button').forEach(x => x.className = x === b ? 'secili' : '');
  };
  panel.querySelector('nav').append(b); panel.append(bolum); return bolum;
});
function satir(i, yazi, anahtarAd, tur, secenekler) {
  const l = document.createElement('label'), k = document.createElement(tur === 'sec' ? 'select' : 'input');
  l.append(yazi, k); bolumler[i].append(l); k.id = 'a-' + anahtarAd;
  if (tur === 'sec') for (const [deger, ad] of secenekler) k.add(new Option(ad, deger));
  else k.type = tur;
  const ozellik = tur === 'checkbox' ? 'checked' : 'value';
  k[ozellik] = ayar[anahtarAd];
  k.oninput = () => { ayar[anahtarAd] = k[ozellik]; uygula(); };
}
const benimFoto = document.createElement('div'); benimFoto.id = 'benimfoto';
const fotoSec = document.createElement('input'); fotoSec.type = 'file'; fotoSec.accept = 'image/*'; fotoSec.hidden = true;
const fotoDugme = document.createElement('button'); fotoDugme.textContent = '🖼️ Profil fotoğrafı seç';
fotoDugme.onclick = () => fotoSec.click();
fotoSec.onchange = async () => {
  const f = fotoSec.files[0];
  if (!f) return;
  try {
    const r = await createImageBitmap(f), k = Math.min(r.width, r.height), c = document.createElement('canvas');
    c.width = c.height = 128;
    c.getContext('2d').drawImage(r, (r.width - k) / 2, (r.height - k) / 2, k, k, 0, 0, 128, 128);
    await iste('/profil', { renk: $('renk').value, durum: $('durum').value, foto: c.toDataURL('image/jpeg', 0.8).split(',')[1] });
    yenile();
  } catch (x) { alert(x.message); }
  fotoSec.value = '';
};
const hakkinda = document.createElement('input'); hakkinda.id = 'hakkinda'; hakkinda.placeholder = 'Hakkında (profil kartında görünür)'; hakkinda.maxLength = 160;
const kartim = dugme('👤 Profil kartımı gör', () => profilKarti(ben));
bolumler[0].append(benimFoto, fotoDugme, fotoSec, $('renk'), $('durum'), hakkinda, $('profil'), kartim);
satir(1, 'Mikrofon', 'mik', 'sec', [['', 'Varsayılan']]);
satir(1, 'Yankı engelleme', 'yanki', 'checkbox');
satir(1, 'Gürültü azaltma', 'gurultu', 'checkbox');
satir(1, 'Otomatik mikrofon seviyesi', 'kazanc', 'checkbox');
satir(1, 'Konuşma sesi', 'ses', 'range');
satir(1, 'Efekt ses seviyesi', 'efektSeviye', 'range');
satir(1, 'Mesaj sesi', 'mesajSesi', 'checkbox');
satir(1, 'Arama zili', 'zil', 'checkbox');
satir(1, 'Bas konuş (V tuşu, PC)', 'basKonus', 'checkbox');
bolumler[1].append($('efekt'), $('yayinses'), 'Mikrofon ayarları sese yeniden katılınca geçerli olur.');
satir(2, 'Kamera', 'kam', 'sec', [['', 'Varsayılan']]);
satir(2, 'Kamera kalitesi', 'kalite', 'sec', [['480', '480p'], ['720', '720p'], ['1080', '1080p']]);
satir(2, 'Ekran paylaşım FPS', 'fps', 'sec', [['15', '15'], ['30', '30'], ['60', '60']]);
satir(2, 'Ekran paylaşım kalitesi', 'ekran', 'sec', [['720', '720p'], ['1080', '1080p']]);
satir(2, 'Kendi görüntümü aynala', 'ayna', 'checkbox');
satir(3, 'Tema rengi', 'vurgu', 'color');
satir(3, 'Yazı boyutu', 'yazi', 'sec', [['14', 'Küçük'], ['16', 'Normal'], ['19', 'Büyük']]);
satir(3, 'Sıkışık mesajlar', 'siki', 'checkbox');
satir(3, 'Animasyonlar', 'anim', 'checkbox');
satir(3, 'Açılış ekranı', 'acilis', 'checkbox');
const sifreKutu = yer => { const k = document.createElement('input'); k.type = 'password'; k.placeholder = yer; bolumler[4].append(k); return k; };
const eskiSifre = sifreKutu('Eski şifre'), yeniSifre = sifreKutu('Yeni şifre (en az 6)');
const degistir = document.createElement('button'); degistir.textContent = 'Şifreyi değiştir';
degistir.onclick = async () => {
  try { await iste('/sifre', { eski: eskiSifre.value, yeni: yeniSifre.value }); eskiSifre.value = yeniSifre.value = ''; alert('Şifre değişti'); }
  catch (x) { alert(x.message); }
};
bolumler[4].append(yasakDiv, degistir, $('cik'), $('kaldir'));
$('ayarac').onclick = async () => {
  panel.hidden = false;
  $('renk').value = renkler[ben] || ayar.vurgu; $('durum').value = benimDurum;
  $('hakkinda').value = (kisiler.find(u => u.ad === ben) || {}).hakkinda || '';
  try {
    const liste = await navigator.mediaDevices.enumerateDevices();
    for (const [id, tur] of [['mik', 'audioinput'], ['kam', 'videoinput']]) {
      const k = $('a-' + id); k.length = 1;
      liste.filter(c => c.kind === tur && c.deviceId && c.deviceId !== 'default').forEach((c, i) => k.add(new Option(c.label || 'Cihaz ' + (i + 1), c.deviceId)));
      k.value = ayar[id];
    }
  } catch (e) {}
};
$('ayarkapat').onclick = () => { panel.hidden = true; };
// yerlesim: sol menu, orta sohbet, sag kisiler (PC)
function eleman(etiket, id, ...cocuklar) { const e = document.createElement(etiket); if (id) e.id = id; e.append(...cocuklar); return e; }
const yan = eleman('div', 'yan'), sag = eleman('div', 'sag', eleman('h4', '', 'KİŞİLER'));
const kanalAdi = eleman('span', ''), baslik = eleman('div', 'baslik', $('menuac'), kanalAdi);
const kap = $('uygulama'), ust = $('ust');
const orta = eleman('div', 'orta');
yan.append($('sunucular'), eleman('h4', '', 'KANALLAR'), $('kanallar'), eleman('h4', 'sesbaslik', 'SES KANALLARI'), eleman('div', 'seskanallari'), eleman('h4', 'kisibaslik', 'KİŞİLER'), $('uyeler'), eleman('h4', '', 'MENÜ'), $('altmenu'));
ust.remove();
orta.append(baslik, ...kap.children);
kap.append(yan, orta, sag);
const menu = acik => yan.classList.toggle('acik', acik);
$('menuac').onclick = () => menu();
yan.addEventListener('click', e => { if (e.target.closest('#kanallar button, #uyeler button')) menu(false); }, true);
orta.addEventListener('click', e => { if (!e.target.closest('#menuac, #yuzen')) menu(false); }, true);
const genis = matchMedia('(min-width:700px)');
function yerlestir() {
  if (genis.matches) sag.append($('uyeler')); else $('kisibaslik').after($('uyeler'));
  $('kisibaslik').hidden = genis.matches;
}
genis.addEventListener('change', yerlestir); yerlestir();
const yuzen = eleman('div', 'yuzen');
for (const [simge, ad, is] of [['☰', 'Menü', () => menu()], ['🎤', 'Ses', () => $('ses').click()], ['📹', 'Kamera', () => sesId ? $('kamera').click() : alert('Önce 🎤 ile sese katıl')],
    ['🖥️', 'Ekran', () => !sesId ? alert('Önce 🎤 ile sese katıl') : $('ekran').hidden ? alert('Bu cihazda ekran paylaşımı yok') : $('ekran').click()], ['⚙️', 'Ayarlar', () => $('ayarac').click()]]) {
  const b = dugme(simge, is); b.setAttribute('aria-label', ad); yuzen.append(b);
}
orta.append(yuzen);
const sesKanaliAc = dugme('➕ Ses kanalı', async () => {
  const isim = await sor('Ses kanalı adı (küçük harf, rakam)');
  if (isim) try { await iste('/kanal', { ad: isim, sunucu, ses: true }); yenile(); } catch (x) { alert(x.message); }
});
sesKanaliAc.id = 'seskanali'; $('yeni').after(sesKanaliAc);
const telefon = dugme('📞', () => {
  const buArama = sesId && oda === kanal;
  if (sesId) sesCik();
  if (!buArama) $('ses').click();
});
telefon.id = 'telefon'; baslik.append(telefon);
setInterval(() => {
  const ozel = kanal[0] === '@', kanalda = kanal.includes('~');
  kanalAdi.textContent = !kanal ? '🏠 Ana Sayfa' : ozel ? kanal : '# ' + kanal.split('~').pop();
  telefon.hidden = !ozel;
  const aramada = !!sesId && oda === kanal;
  telefon.textContent = aramada ? '📵' : '📞'; telefon.className = aramada ? 'kapat' : '';
  telefon.setAttribute('aria-label', aramada ? 'Aramayı bitir' : 'Ara');
  yuzen.children[1].hidden = !sesId;
  yuzen.children[2].hidden = yuzen.children[3].hidden = !sesId;
  $('ses').hidden = !sesId;
  $('sesbaslik').hidden = $('seskanallari').hidden = $('seskanali').hidden = !sunucu;
  $('yeni').hidden = !sunucu;
  $('kanallar').previousElementSibling.hidden = !sunucu;
  $('yaz').hidden = $('ekler').hidden = !kanal;
  orta.classList.toggle('ana', !kanal);
  yuzen.children[1].className = sesId ? 'secili' : '';
}, 300);
if (ayar.vurgu === '#39ffb0') ayar.vurgu = '#ffffff';
uygula();
if (!ayar.acilis) $('acilis').remove();
if (anahtar) ac();
setTimeout(() => { document.title = 'Pingo'; }, 6000);
setTimeout(() => {
  if ($('acilis')) $('acilis').classList.add('git');
  document.body.classList.add('sirayla');
  setTimeout(() => { document.body.classList.remove('sirayla'); if ($('acilis')) $('acilis').remove(); }, 1200);
}, 2000);
</script></body></html>`;

const SURUM = crypto.createHash('sha1').update(SAYFA).digest('hex').slice(0, 10);

function yanit(res, kod, govde, tur = 'application/json') {
  res.writeHead(kod, { 'Content-Type': tur, 'Cache-Control': 'no-store' });
  res.end(tur === 'application/json' ? JSON.stringify(govde) : govde);
}
async function govdeOku(req) {
  let s = '';
  for await (const p of req) { s += p; if (s.length > (req.url === '/gonder' ? 1500000 : 200000)) throw new Error('buyuk'); }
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
      if (yol === '/') return yanit(res, 200, SAYFA.replace('__SURUM__', SURUM), 'text/html; charset=utf-8');
      if (yol === '/manifest.json') return yanit(res, 200, MANIFEST, 'application/manifest+json');
      if (yol === '/sw.js') return yanit(res, 200, SW, 'text/javascript');
      if (yol === '/192.png') return yanit(res, 200, IKON192, 'image/png');
      if (yol === '/512.png') return yanit(res, 200, IKON512, 'image/png');
    }
    if (req.method === 'GET' && yol.startsWith('/foto/')) {
      const id = yol.slice(6);
      if (!/^[a-f0-9]{32}$/.test(id)) return yanit(res, 404, { hata: 'Yok' });
      const v = fotolar.get(id) || (DB_URL && await db(['GET', 'foto:' + id]));
      if (!v) return yanit(res, 404, { hata: 'Yok' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' });
      return res.end(Buffer.from(v, 'base64'));
    }
    if (req.method === 'GET' && yol.startsWith('/dosya/')) {
      const id = yol.slice(7);
      const v = /^[a-f0-9]{32}$/.test(id) && (fotolar.get(id) || (DB_URL && await db(['GET', 'foto:' + id])));
      if (!v) return yanit(res, 404, { hata: 'Yok' });
      const [tur, icerik] = v.split('|');
      const oynar = /^(audio|video)[/][a-z0-9.+-]+$/.test(tur) || /^image[/](gif|png|jpeg|webp)$/.test(tur);
      res.writeHead(200, { 'Content-Type': oynar ? tur : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': oynar ? 'inline' : 'attachment' });
      return res.end(Buffer.from(icerik, 'base64'));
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
        veri.kullanicilar[ad] = { tuz, ozet, tarih: Date.now() };
      } else {
        const k = var_mi(veri.kullanicilar, ad) && veri.kullanicilar[ad];
        if (!k || (await scrypt(sifre, k.tuz, 32)).toString('hex') !== k.ozet) return hatali('Ad veya şifre yanlış');
      }
      if (veri.yasak && var_mi(veri.yasak, ad)) return yanit(res, 403, { hata: 'Bu hesap engellendi' });
      return oturumAc(res, ad);
    }

    const t = req.headers.authorization || '';
    if (!var_mi(veri.oturumlar, t)) return yanit(res, 401, { hata: 'Giriş yap' });
    const ad = veri.oturumlar[t];

    if (req.method === 'GET' && yol === '/bildirim') {
      const sonra = Number(url.searchParams.get('sonra')) || 0, liste = [];
      const ekle = (l, yer) => { for (const m of l) if (sonra && m.id > sonra && m.ad !== ad && !m.silindi) liste.push({ id: m.id, baslik: m.ad + ' · ' + yer, metin: m.metin || 'Ek gönderdi' }); };
      for (const k in veri.kanallar) if (erisim(k, ad)) ekle(veri.kanallar[k], '#' + k.split('~').pop());
      for (const k in veri.ozel || {}) if (k.split('|').includes(ad)) ekle(veri.ozel[k], 'özel');
      const arayan = [...sesteki.values()].find(u => Date.now() - u.t < 8000 && u.ad !== ad && u.oda[0] === '@' && u.oda.slice(1).split('|').includes(ad));
      return yanit(res, 200, { son: veri.sira, liste: liste.sort((a, b) => a.id - b.id).slice(-5), arayan: arayan ? arayan.ad : '' });
    }
    if (req.method === 'GET' && yol === '/mesajlar') {
      const k = url.searchParams.get('kanal'), sonra = Number(url.searchParams.get('sonra')) || 0;
      const l = mesajListesi(k, ad), simdi = Date.now();
      if (!l) return yanit(res, 404, { hata: 'Kanal yok' });
      cevrimici.set(ad, simdi);
      if (url.searchParams.get('yaz')) yaziyor.set(ad, { k, t: simdi });
      veri.okunmadi = veri.okunmadi || {};
      const okunmadi = veri.okunmadi[ad] || [];
      if (k[0] === '@' && okunmadi.includes(k.slice(1))) { veri.okunmadi[ad] = okunmadi.filter(x => x !== k.slice(1)); kaydet(); }
      const uyeler = Object.keys(veri.kullanicilar).filter(x => !(veri.yasak && veri.yasak[x]) && (x === ad || arkadasMi(ad, x) || Object.values(sunuculari()).some(y => y.uyeler.includes(ad) && y.uyeler.includes(x)))).map(x => ({ ad: x, arkadas: arkadasMi(ad, x),
        acik: simdi - (cevrimici.get(x) || 0) < 8000, renk: veri.kullanicilar[x].renk, durum: veri.kullanicilar[x].durum, avatar: veri.kullanicilar[x].avatar,
        hakkinda: veri.kullanicilar[x].hakkinda, tarih: veri.kullanicilar[x].tarih, dostluk: (veri.kullanicilar[ad].arkadasTarih || {})[x] }));
      const yazanlar = [...yaziyor].filter(([x, y]) => x !== ad && simdi - y.t < 4000 && (k[0] === '@' ? x === k.slice(1) && y.k === '@' + ad : y.k === k)).map(([x]) => x);
      const sestekiler = [...sesteki.values()].filter(u => simdi - u.t < 8000);
      const arayanlar = sestekiler.filter(u => u.ad !== ad && u.oda[0] === '@' && u.oda.slice(1).split('|').includes(ad) && !u.red && !u.bitti && !sestekiler.some(x => x.ad === ad && x.oda === u.oda)).map(u => u.ad);
      veri.okundu = veri.okundu || {};
      if (k[0] === '@' && url.searchParams.get('g') && l.length) {
        const a = ad + '|' + k.slice(1), son = l[l.length - 1].id;
        if (veri.okundu[a] !== son) { veri.okundu[a] = son; kaydet(); }
      }
      const buz = [{ urls: 'stun:stun.l.google.com:19302' }];
      if (process.env.TURN_URL) buz.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
      const odalar = {};
      for (const u of sesteki.values()) if (simdi - u.t < 8000 && u.oda.includes('~+') && erisim(u.oda, ad)) (odalar[u.oda] = odalar[u.oda] || []).push(u.ad);
      return yanit(res, 200, { odalar, buz, istekler: veri.kullanicilar[ad].istek || [], goruldu: k[0] === '@' ? veri.okundu[k.slice(1) + '|' + ad] || 0 : 0, yasaklilar: ad === yonetici() ? Object.keys(veri.yasak || {}) : [], surum: SURUM, arayanlar, ben: ad, yonetici: ad === yonetici(), kanallar: Object.keys(veri.kanallar).filter(x => { const s = url.searchParams.get('s') || ''; return erisim(x, ad) && !!s && x.startsWith(s + '~'); }),
        sunucular: Object.entries(sunuculari()).filter(([, x]) => x.uyeler.includes(ad)).map(([id, x]) => ({ id, ad: x.ad, uyeler: x.uyeler, sahip: x.sahip === ad })),
        mod: yetkili(ad, k), modlar: Object.keys(veri.kullanicilar).filter(x => veri.kullanicilar[x].mod), patron: yonetici(), uyeler, yazanlar,
        yeni: veri.okunmadi[ad] || [], mesajlar: l.filter(m => (m.v || m.id) > sonra) });
    }
    if (req.method === 'POST' && yol === '/gonder') {
      const l = mesajListesi(g.kanal, ad), metin = String(g.metin || '').trim().slice(0, 500);
      const foto = typeof g.foto === 'string' && g.foto.length < 180000 && /^[A-Za-z0-9+/=]+$/.test(g.foto) ? g.foto : '';
      const ek = g.dosya && typeof g.dosya.veri === 'string' && g.dosya.veri.length < 1400000 && /^[A-Za-z0-9+/=]+$/.test(g.dosya.veri) ? g.dosya : null;
      if (!g.kanal || String(g.kanal).includes('~+') || !l || (!metin && !foto && !ek && !Array.isArray(g.anket))) return yanit(res, 400, { hata: 'Gönderilemedi (foto çok büyük olabilir)' });
      const m = { id: ++veri.sira, ad, metin, t: Date.now() };
      const par = Array.isArray(g.anket) ? g.anket.map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 6) : [];
      if (par.length > 2) { m.metin = '📊 ' + par[0]; m.anket = { secenekler: par.slice(1), oylar: {} }; }
      const asil = l.find(x => x.id === g.yanit && !x.silindi);
      if (asil) m.yanit = { ad: asil.ad, metin: (asil.metin || 'ek').slice(0, 60) };
      if (ek) {
        const id = crypto.randomBytes(16).toString('hex'), tur = String(ek.tur || '').split(';')[0].replace('|', '');
        m.dosya = { id, tur, ad: String(ek.ad || 'dosya').slice(0, 60) };
        fotolar.set(id, tur + '|' + ek.veri);
        if (DB_URL) await db(['SET', 'foto:' + id, tur + '|' + ek.veri]);
        veri.fotoSira = (veri.fotoSira || []).concat(id);
        while (veri.fotoSira.length > 100) await fotoSil(veri.fotoSira.shift());
      }
      m.v = m.id;
      if (foto) {
        m.foto = crypto.randomBytes(16).toString('hex');
        fotolar.set(m.foto, foto);
        if (DB_URL) await db(['SET', 'foto:' + m.foto, foto]);
        veri.fotoSira = (veri.fotoSira || []).concat(m.foto);
        while (veri.fotoSira.length > 100) await fotoSil(veri.fotoSira.shift());
      }
      l.push(m);
      if (l.length > 200) { const e = l.shift(); await fotoSil(e.foto); await fotoSil(e.dosya && e.dosya.id); }
      if (g.kanal[0] === '@') {
        const h = g.kanal.slice(1);
        veri.okunmadi = veri.okunmadi || {};
        veri.okunmadi[h] = [...new Set([...(veri.okunmadi[h] || []), ad])];
      }
      yaziyor.delete(ad); kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/islem') {
      const l = mesajListesi(g.kanal, ad), m = l && l.find(x => x.id === g.id);
      if (!m || m.silindi) return yanit(res, 404, { hata: 'Mesaj yok' });
      if (g.tur === 'sil' && (m.ad === ad || yetkili(ad, g.kanal))) {
        await fotoSil(m.foto); await fotoSil(m.dosya && m.dosya.id); delete m.dosya; delete m.yanit; delete m.foto; delete m.tepki; m.metin = ''; m.silindi = true;
      } else if (g.tur === 'sabitle' && (g.kanal[0] === '@' || yetkili(ad, g.kanal))) {
        m.sabit = !m.sabit;
      } else if (g.tur === 'oy' && m.anket && m.anket.secenekler[g.secim] !== undefined) {
        m.anket.oylar[ad] = g.secim;
      } else if (g.tur === 'duzenle' && m.ad === ad && String(g.metin || '').trim()) {
        m.metin = String(g.metin).trim().slice(0, 500); m.duzenlendi = true;
      } else if (['👍', '❤️', '😂', '😮', '😢', '🔥'].includes(g.tur)) {
        m.tepki = m.tepki || {};
        const t = m.tepki[g.tur] || [];
        m.tepki[g.tur] = t.includes(ad) ? t.filter(x => x !== ad) : t.concat(ad);
      } else return yanit(res, 403, { hata: 'Yetkin yok' });
      m.v = ++veri.sira; kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/sifre') {
      const u = veri.kullanicilar[ad], yeni = String(g.yeni || '');
      if ((await scrypt(String(g.eski || ''), u.tuz, 32)).toString('hex') !== u.ozet) return yanit(res, 400, { hata: 'Eski şifre yanlış' });
      if (yeni.length < 6) return yanit(res, 400, { hata: 'Yeni şifre en az 6 karakter olmalı' });
      u.tuz = crypto.randomBytes(16).toString('hex');
      u.ozet = (await scrypt(yeni, u.tuz, 32)).toString('hex');
      for (const x in veri.oturumlar) if (veri.oturumlar[x] === ad && x !== t) delete veri.oturumlar[x];
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/profil') {
      const u = veri.kullanicilar[ad];
      if (/^#[0-9a-f]{6}$/.test(g.renk)) u.renk = g.renk;
      u.durum = String(g.durum || '').slice(0, 40);
      if (typeof g.hakkinda === 'string') u.hakkinda = g.hakkinda.slice(0, 160);
      if (typeof g.foto === 'string' && g.foto.length < 60000 && /^[A-Za-z0-9+/=]+$/.test(g.foto)) {
        await fotoSil(u.avatar);
        u.avatar = crypto.randomBytes(16).toString('hex');
        fotolar.set(u.avatar, g.foto);
        if (DB_URL) await db(['SET', 'foto:' + u.avatar, g.foto]);
      }
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && (yol === '/engelle' || yol === '/kanalsil')) {
      if (ad !== yonetici()) return yanit(res, 403, { hata: 'Yetkin yok' });
      const h = String(g.ad || '');
      if (yol === '/kanalsil') {
        if (h === 'genel' || h.endsWith('~genel') || !var_mi(veri.kanallar, h)) return yanit(res, 400, { hata: 'Bu kanal silinemez' });
        for (const m of veri.kanallar[h]) { await fotoSil(m.foto); await fotoSil(m.dosya && m.dosya.id); }
        delete veri.kanallar[h];
      } else {
        if (h === ad || !var_mi(veri.kullanicilar, h)) return yanit(res, 400, { hata: 'Kullanıcı yok' });
        veri.yasak = veri.yasak || {};
        if (g.kaldir) { delete veri.yasak[h]; kaydet(); return yanit(res, 200, {}); }
        veri.yasak[h] = true;
        for (const t in veri.oturumlar) if (veri.oturumlar[t] === h) delete veri.oturumlar[t];
      }
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/arkadas') {
      const h = String(g.ad || '').trim().toLowerCase(), ben = veri.kullanicilar[ad];
      if (h === ad || !var_mi(veri.kullanicilar, h)) return yanit(res, 400, { hata: 'Böyle bir kullanıcı yok' });
      const o = veri.kullanicilar[h], bag = () => { ben.arkadas = [...new Set([...arkadaslar(ad), h])]; o.arkadas = [...new Set([...arkadaslar(h), ad])]; };
      const bekleyen = (ben.istek || []).includes(h);
      const tarihle = () => { if (arkadasMi(ad, h)) return; for (const [u, k] of [[ben, h], [o, ad]]) { u.arkadasTarih = u.arkadasTarih || {}; u.arkadasTarih[k] = Date.now(); } };
      if (g.tur === 'sil') { ben.arkadas = arkadaslar(ad).filter(x => x !== h); o.arkadas = arkadaslar(h).filter(x => x !== ad); }
      else if (g.tur !== 'iste' && g.tur !== 'kabul' && g.tur !== 'red') return yanit(res, 400, { hata: 'Geçersiz' });
      else if (bekleyen && g.tur !== 'red') { tarihle(); bag(); }
      else if (g.tur === 'iste' && !arkadasMi(ad, h)) o.istek = [...new Set([...(o.istek || []), ad])].slice(-50);
      if (g.tur !== 'iste' || bekleyen) ben.istek = (ben.istek || []).filter(x => x !== h);
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/reddet') {
      for (const u of sesteki.values()) if (u.ad === g.kimden && u.oda === '@' + [ad, u.ad].sort().join('|')) u.red = true;
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/sunucuayar') {
      const x = sunuculari()[g.id], deger = String(g.deger || '').trim();
      if (!x || x.sahip !== ad) return yanit(res, 403, { hata: 'Yalnızca sunucu sahibi' });
      if (g.tur === 'ad' && deger) x.ad = deger.slice(0, 24);
      else if (g.tur === 'seskanalsil' && deger.startsWith(g.id + '~+')) delete veri.kanallar[deger];
      else if (g.tur === 'cikar' && deger !== ad) x.uyeler = x.uyeler.filter(y => y !== deger);
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/sunucu') {
      const isim = String(g.ad || '').trim().slice(0, 24);
      if (!isim || Object.keys(sunuculari()).length >= 50) return yanit(res, 400, { hata: 'Sunucu adı yaz' });
      const id = crypto.randomBytes(4).toString('hex');
      sunuculari()[id] = { ad: isim, sahip: ad, uyeler: [ad] }; veri.kanallar[id + '~genel'] = []; veri.kanallar[id + '~+genel'] = []; kaydet();
      return yanit(res, 200, { id });
    }
    if (req.method === 'POST' && yol === '/davet') {
      const x = sunuculari()[g.sunucu], l = mesajListesi('@' + g.kime, ad);
      if (!x || !x.uyeler.includes(ad) || !l) return yanit(res, 400, { hata: 'Davet gönderilemedi' });
      const m = { id: ++veri.sira, ad, t: Date.now(), metin: x.ad + ' sunucusuna davet', davet: g.sunucu };
      m.v = m.id; l.push(m);
      veri.okunmadi = veri.okunmadi || {};
      veri.okunmadi[g.kime] = [...new Set([...(veri.okunmadi[g.kime] || []), ad])];
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/katil') {
      const l = mesajListesi('@' + g.kimden, ad), m = l && l.find(y => y.id === g.id && y.ad !== ad && y.davet);
      const x = m && sunuculari()[m.davet];
      if (!x || !x.uyeler.includes(m.ad)) return yanit(res, 400, { hata: 'Davet geçersiz' });
      if (!x.uyeler.includes(ad)) x.uyeler.push(ad);
      kaydet();
      return yanit(res, 200, { id: m.davet });
    }
    if (req.method === 'POST' && yol === '/ayril') {
      const x = sunuculari()[g.id];
      if (!x) return yanit(res, 404, { hata: 'Sunucu yok' });
      if (x.sahip === ad) {
        for (const k in veri.kanallar) if (k.startsWith(g.id + '~')) delete veri.kanallar[k];
        delete veri.sunucular[g.id];
      } else x.uyeler = x.uyeler.filter(y => y !== ad);
      kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/mod') {
      if (ad !== yonetici() || !var_mi(veri.kullanicilar, g.ad)) return yanit(res, 403, { hata: 'Yetkin yok' });
      veri.kullanicilar[g.ad].mod = !veri.kullanicilar[g.ad].mod; kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/kanal') {
      const kisa = String(g.ad || ''), x = g.sunucu && sunuculari()[g.sunucu];
      const k = (g.sunucu ? g.sunucu + '~' : '') + (g.ses ? '+' : '') + kisa;
      if (!/^[a-z0-9-]{2,20}$/.test(kisa) || !(x && x.uyeler.includes(ad)) || var_mi(veri.kanallar, k) || Object.keys(veri.kanallar).length >= 200)
        return yanit(res, 400, { hata: 'Kanal açılamadı: 2-20 küçük harf/rakam, yeni bir ad' });
      veri.kanallar[k] = []; kaydet();
      return yanit(res, 200, {});
    }
    if (req.method === 'POST' && yol === '/ses') {
      const id = String(g.id || ''), simdi = Date.now();
      for (const [k, u] of sesteki) if (simdi - u.t > 8000) sesteki.delete(k);
      if (g.cik) {
        const giden = sesteki.get(id);
        if (giden && giden.ad === ad) {
          sesteki.delete(id);
          if (giden.oda[0] === '@') for (const u of sesteki.values()) if (u.oda === giden.oda) u.bitti = true;
        }
        return yanit(res, 200, {});
      }
      if (!/^[a-z0-9]{6,20}$/.test(id) || (typeof g.oda !== 'string')) return yanit(res, 400, { hata: 'Ses odası yok' });
      let odaAdi = g.oda;
      if (g.oda[0] === '@') {
        const o = g.oda.slice(1);
        if (o === ad || !arkadasMi(ad, o)) return yanit(res, 400, { hata: 'Kullanıcı yok' });
        odaAdi = '@' + [ad, o].sort().join('|');
      } else if (!erisim(g.oda, ad)) return yanit(res, 400, { hata: 'Ses odası yok' });
      let ben = sesteki.get(id);
      if (ben && ben.ad !== ad) return yanit(res, 400, { hata: 'Geçersiz' });
      if (!ben) sesteki.set(id, ben = { ad, oda: odaAdi, gelen: [] });
      ben.t = simdi; ben.gor = !!g.gor;
      for (const x of Array.isArray(g.sinyaller) ? g.sinyaller.slice(0, 20) : []) {
        const h = sesteki.get(x.kime);
        if (h && h.oda === ben.oda && h.gelen.length < 50) h.gelen.push({ kimden: id, sdp: x.sdp });
      }
      const uyeler = [...sesteki].filter(([k, u]) => k !== id && u.oda === ben.oda).map(([k, u]) => ({ id: k, ad: u.ad, gor: u.gor }));
      return yanit(res, 200, { red: !!ben.red, uyeler, gelen: ben.gelen.splice(0) });
    }
    yanit(res, 404, { hata: 'Yok' });
  } catch (e) {
    yanit(res, 400, { hata: 'Geçersiz istek' });
  }
});
yukle().then(tasi).then(() => sunucu.listen(process.env.PORT || 3000, () =>
  console.log('Hazir: http://localhost:' + (process.env.PORT || 3000) + '\nDavet kodu: ' + veri.davet)))
  .catch(e => { console.error('Veritabanina baglanilamadi:', e.message); process.exit(1); });
