// VPN (proxy) — ส่งเว็บใน Edge ผ่านเซิร์ฟเวอร์ของเราเอง ด้วย chrome.proxy
// extension ทำ VPN ทั้งเครื่องไม่ได้ แต่ตั้ง proxy ให้ทั้งเบราว์เซอร์ได้
// เซิร์ฟเวอร์อยู่ในโฟลเดอร์ server/ ของ repo (deploy ขึ้น Fly.io)
//
// การตั้งค่าใน storage:
//   vpnCode  : รหัสเชื่อมต่อ เช่น https://user:pass@akp-vpn-xxxx.fly.dev:443
//   vpnOn    : เปิดอยู่หรือไม่ (เปิดค้างไว้ข้ามการรีสตาร์ต Edge และการอัปเดต)
//   vpnScope : 'all' ทุกเว็บ หรือ 'sites' เฉพาะเว็บใน vpnSites
//   vpnSites : รายชื่อโดเมน คั่นด้วยบรรทัดหรือ ,

const VPN_DEFAULTS = { vpnCode: '', vpnOn: false, vpnScope: 'all', vpnSites: '' };

const vpn = {
  server: null,        // { scheme, host, port, user, pass }
  on: false,
  scope: 'all',
  sites: [],
  error: null,
  ip: null,            // { ip, where }
  checking: false,
  authTries: new Map(),
};

// รับได้ทั้ง  https://user:pass@host:port  และแบบที่ร้านขาย proxy ชอบให้  host:port:user:pass
function parseVpnCode(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let m = /^([a-z0-9.-]+):(\d{1,5}):([^:]+):(.+)$/i.exec(s);
  if (m) return { scheme: 'http', host: m[1], port: Number(m[2]), user: m[3], pass: m[4] };
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return null;
  }
  const scheme = url.protocol.replace(':', '');
  if (!['http', 'https'].includes(scheme) || !url.hostname) return null;
  return {
    scheme,
    host: url.hostname,
    port: Number(url.port) || (scheme === 'https' ? 443 : 80),
    user: decodeURIComponent(url.username),
    pass: decodeURIComponent(url.password),
  };
}

function parseSites(raw) {
  return String(raw || '')
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/, '').replace(/^\*\./, ''))
    .filter((s) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(s));
}

function proxyConfig(server, scope, sites) {
  const proxyStr = `${server.scheme === 'https' ? 'HTTPS' : 'PROXY'} ${server.host}:${server.port}`;
  if (scope === 'sites') {
    const pac = `function FindProxyForURL(url, host) {
  var sites = ${JSON.stringify(sites)};
  host = host.toLowerCase();
  for (var i = 0; i < sites.length; i++) {
    if (host === sites[i] || dnsDomainIs(host, '.' + sites[i])) return ${JSON.stringify(proxyStr)};
  }
  return 'DIRECT';
}`;
    return { mode: 'pac_script', pacScript: { data: pac } };
  }
  return {
    mode: 'fixed_servers',
    rules: {
      singleProxy: { scheme: server.scheme, host: server.host, port: server.port },
      bypassList: ['<local>', 'localhost', '127.0.0.1', '[::1]'],
    },
  };
}

// ทำทีละครั้ง กันสลับเปิด/ปิดเร็ว ๆ แล้วค่าตีกัน
let vpnQueue = Promise.resolve();
function vpnApply() {
  vpnQueue = vpnQueue.then(vpnApplyNow, vpnApplyNow);
  return vpnQueue;
}

async function vpnApplyNow() {
  const s = await chrome.storage.local.get(VPN_DEFAULTS);
  vpn.server = parseVpnCode(s.vpnCode);
  vpn.ip = null;
  if (!s.vpnOn) {
    vpn.on = false;
    await chrome.proxy.settings.clear({ scope: 'regular' }).catch(() => {});
    await setWebRtcGuard(false);
    return;
  }
  if (!vpn.server) {
    vpn.on = false;
    vpn.error = 'รหัสเชื่อมต่อไม่ถูกต้อง';
    await chrome.storage.local.set({ vpnOn: false });
    return;
  }
  const sites = parseSites(s.vpnSites);
  vpn.scope = s.vpnScope === 'sites' ? 'sites' : 'all';
  vpn.sites = sites;
  if (s.vpnScope === 'sites' && !sites.length) {
    vpn.on = false;
    vpn.error = 'ใส่ชื่อเว็บที่จะให้ผ่าน VPN ก่อน';
    await chrome.storage.local.set({ vpnOn: false });
    return;
  }
  const control = await chrome.proxy.settings.get({});
  if (control.levelOfControl === 'controlled_by_other_extensions') {
    vpn.on = false;
    vpn.error = 'มี extension อื่นคุม proxy อยู่ ให้ปิด extension VPN ตัวอื่นก่อน';
    await chrome.storage.local.set({ vpnOn: false });
    return;
  }
  vpn.authTries.clear();
  await chrome.proxy.settings.set({ value: proxyConfig(vpn.server, s.vpnScope, sites), scope: 'regular' });
  await setWebRtcGuard(s.vpnScope === 'all');
  vpn.on = true;
  vpn.error = null;
  if (s.vpnScope === 'all') vpnCheckIp();
}

// กัน WebRTC เผย IP จริง ตอนส่งทุกเว็บผ่าน VPN
async function setWebRtcGuard(on) {
  const pref = chrome.privacy?.network?.webRTCIPHandlingPolicy;
  if (!pref) return;
  if (on) await pref.set({ value: 'disable_non_proxied_udp' }).catch(() => {});
  else await pref.clear({}).catch(() => {});
}

async function vpnCheckIp() {
  // โหมดเฉพาะเว็บ การเช็กนี้ไม่ผ่าน VPN จึงไม่เช็ก
  if (vpn.checking || !vpn.on || vpn.scope !== 'all') return;
  vpn.checking = true;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    const res = await fetch('https://ipinfo.io/json', { cache: 'no-store', signal: ctl.signal });
    clearTimeout(t);
    const j = await res.json();
    vpn.ip = { ip: j.ip, where: [j.city, j.country].filter(Boolean).join(', ') };
    if (vpn.on) vpn.error = null;
  } catch {
    vpn.ip = null;
    if (vpn.on && !vpn.error) vpn.error = 'ต่อเซิร์ฟเวอร์ไม่ได้ เช็กรหัสเชื่อมต่อ หรือรอเซิร์ฟเวอร์ตื่นสักครู่แล้วกด "เช็ก IP"';
  } finally {
    vpn.checking = false;
  }
}

function vpnState() {
  return {
    on: vpn.on,
    error: vpn.error,
    ip: vpn.ip,
    checking: vpn.checking,
    scope: vpn.scope,
    sites: vpn.sites,
    host: vpn.server ? `${vpn.server.host}:${vpn.server.port}` : null,
  };
}

// ใส่ชื่อผู้ใช้/รหัสผ่านให้ proxy เอง ถ้าผิดซ้ำ ๆ จะยกเลิก ไม่วนถามไม่จบ
chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    const srv = vpn.server;
    if (!details.isProxy || !vpn.on || !srv || details.challenger?.host !== srv.host) {
      callback({});
      return;
    }
    const n = (vpn.authTries.get(details.requestId) || 0) + 1;
    vpn.authTries.set(details.requestId, n);
    if (vpn.authTries.size > 500) vpn.authTries.clear();
    if (n > 2) {
      vpn.error = 'ชื่อผู้ใช้หรือรหัสผ่าน VPN ไม่ถูกต้อง';
      callback({ cancel: true });
      return;
    }
    callback({ authCredentials: { username: srv.user, password: srv.pass } });
  },
  { urls: ['<all_urls>'] },
  ['asyncBlocking'],
);

chrome.proxy.onProxyError.addListener((e) => {
  if (!vpn.on) return;
  // แจ้งเฉพาะปัญหาที่ตัว proxy ไม่ใช่ปัญหาของเว็บปลายทาง
  if (!/PROXY/.test(e.error)) return;
  vpn.error = `VPN มีปัญหา: ${e.error}`;
});

async function vpnToggle() {
  const { vpnOn } = await chrome.storage.local.get(VPN_DEFAULTS);
  vpn.error = null;
  await chrome.storage.local.set({ vpnOn: !vpnOn }); // onChanged ด้านล่างจะเรียก vpnApply
  await sleep(50);
  await vpnQueue;
  return vpnState();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (['vpnCode', 'vpnOn', 'vpnScope', 'vpnSites'].some((k) => k in changes)) vpnApply();
});

// เปิดค้างไว้ หลังรีสตาร์ต Edge หรือ extension อัปเดตตัวเอง ให้ต่อใหม่
vpnApply();
