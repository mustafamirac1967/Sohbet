// Calistirmak icin: node sohbet.js  (ek kutuphane gerekmez)
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);

const DOSYA = path.join(__dirname, 'veri.json');
let veri = { davet: crypto.randomBytes(4).toString('hex'), kullanicilar: {}, oturumlar: {},
  kanallar: { genel: [], oyun: [], muzik: [] }, sira: 0 };
if (fs.existsSync(DOSYA)) veri = JSON.parse(fs.readFileSync(DOSYA, 'utf8'));
if (process.env.DAVET) veri.davet = process.env.DAVET;
function kaydet() {
  fs.writeFileSync(DOSYA + '.tmp', JSON.stringify(veri));
  fs.renameSync(DOSYA + '.tmp', DOSYA);
}
kaydet();
const var_mi = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const denemeler = new Map();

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
<meta name="theme-color" content="#0f766e"><link rel="manifest" href="/manifest.json"><title>Sohbet</title>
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
[hidden]{display:none!important}
</style></head><body>
<form id="giris">
<h2>Sohbet</h2>
<input id="ad" placeholder="Kullanıcı adı" autocomplete="username">
<input id="sifre" type="password" placeholder="Şifre (en az 6)" autocomplete="current-password">
<input id="davet" placeholder="Davet kodu (yalnız kayıt için)">
<button value="giris">Giriş yap</button><button value="kayit">Kayıt ol</button>
<p id="hata"></p>
</form>
<div id="uygulama" hidden>
<nav id="kanallar"></nav>
<div id="mesajlar"></div>
<form id="yaz"><input id="metin" placeholder="Mesaj yaz" maxlength="500" autocomplete="off"><button>Gönder</button></form>
<nav><button id="yeni">Kanal aç</button><button id="kur" hidden>Uygulamayı yükle</button><button id="cik">Çıkış</button></nav>
</div>
<script>
const $ = id => document.getElementById(id);
let anahtar = localStorage.getItem('anahtar'), kanal = 'genel', son = 0, mesgul = false, teklif;

async function iste(yol, govde) {
  const c = await fetch(yol, { method: govde ? 'POST' : 'GET',
    headers: { Authorization: anahtar || '' }, body: govde && JSON.stringify(govde) });
  const j = await c.json();
  if (c.status === 401) cikis();
  if (!c.ok) throw new Error(j.hata);
  return j;
}
function cikis() {
  anahtar = null; localStorage.removeItem('anahtar');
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
    anahtar = j.anahtar; localStorage.setItem('anahtar', anahtar); ac();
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
  const ad = prompt('Kanal adı (küçük harf, rakam)');
  if (!ad) return;
  try { await iste('/kanal', { ad }); sec(ad); } catch (x) { alert(x.message); }
};
$('cik').onclick = cikis;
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
  for await (const p of req) { s += p; if (s.length > 5000) throw new Error('buyuk'); }
  const j = JSON.parse(s);
  if (!j || typeof j !== 'object') throw new Error('gecersiz');
  return j;
}
function oturumAc(res, ad) {
  const anahtar = crypto.randomBytes(24).toString('hex');
  veri.oturumlar[anahtar] = ad; kaydet();
  yanit(res, 200, { anahtar });
}

http.createServer(async (req, res) => {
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
    yanit(res, 404, { hata: 'Yok' });
  } catch (e) {
    yanit(res, 400, { hata: 'Geçersiz istek' });
  }
}).listen(process.env.PORT || 3000, () =>
  console.log('Hazir: http://localhost:' + (process.env.PORT || 3000) + '\nDavet kodu: ' + veri.davet));
