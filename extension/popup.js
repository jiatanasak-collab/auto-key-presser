const DEFAULTS = {
  key: '4',
  code: 'Digit4',
  keyCode: 52,
  label: '4',
  interval: 100,
  hold: 30,
  clickText: '',
  clickInterval: 60,
  popupTab: 'key',
  restEnabled: false,
  workSecs: 20,
  restSecs: 6,
  pauseRules: null,
  pauseTexts: '',
  resumeDelay: 3,
  vpnCode: '',
  vpnScope: 'all',
  vpnSites: '',
};

const $ = (id) => document.getElementById(id);
const els = {
  tabs: [...document.querySelectorAll('[role="tab"]')],
  dotKey: $('dotKey'),
  dotClick: $('dotClick'),
  keyCap: $('keyCap'),
  captureBtn: $('captureBtn'),
  interval: $('interval'),
  hold: $('hold'),
  rate: $('rate'),
  toggleKeyBtn: $('toggleKeyBtn'),
  keyCounter: $('keyCounter'),
  clickText: $('clickText'),
  clickInterval: $('clickInterval'),
  testFindBtn: $('testFindBtn'),
  findResult: $('findResult'),
  toggleClickBtn: $('toggleClickBtn'),
  clickCounter: $('clickCounter'),
  clickLast: $('clickLast'),
  tipKey: $('tipKey'),
  tipClick: $('tipClick'),
  tipPause: $('tipPause'),
  dotPause: $('dotPause'),
  rules: $('rules'),
  addRuleBtn: $('addRuleBtn'),
  ruleTpl: $('ruleTpl'),
  testPauseBtn: $('testPauseBtn'),
  pauseResult: $('pauseResult'),
  restEnabled: $('restEnabled'),
  restFields: $('restFields'),
  workSecs: $('workSecs'),
  restSecs: $('restSecs'),
  pauseNow: $('pauseNow'),
  dotVpn: $('dotVpn'),
  tipVpn: $('tipVpn'),
  tipDebug: $('tipDebug'),
  vpnStatus: $('vpnStatus'),
  vpnTitle: $('vpnTitle'),
  vpnIp: $('vpnIp'),
  vpnCode: $('vpnCode'),
  vpnShow: $('vpnShow'),
  vpnScopes: [...document.querySelectorAll('input[name="vpnScope"]')],
  vpnSites: $('vpnSites'),
  toggleVpnBtn: $('toggleVpnBtn'),
  vpnCheckBtn: $('vpnCheckBtn'),
  error: $('error'),
  chips: [...document.querySelectorAll('.chip')],
};

let tabId = null;
let settings = { ...DEFAULTS };
let capturing = false;
let lastState = null;

init();

async function init() {
  const params = new URLSearchParams(location.search);
  const override = params.get('tabId'); // ใช้ตอนทดสอบ
  if (override) {
    tabId = Number(override);
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id ?? null;
  }

  settings = await chrome.storage.local.get(DEFAULTS);
  els.interval.value = settings.interval;
  els.hold.value = settings.hold;
  els.clickText.value = settings.clickText;
  els.clickInterval.value = settings.clickInterval;
  renderRules(initialRules());
  els.restEnabled.checked = settings.restEnabled;
  els.workSecs.value = settings.workSecs;
  els.restSecs.value = settings.restSecs;
  renderRestFields();
  els.vpnCode.value = settings.vpnCode;
  els.vpnSites.value = settings.vpnSites;
  els.vpnScopes.forEach((r) => (r.checked = r.value === settings.vpnScope));
  renderVpnScope();
  renderKey();
  renderRate();
  showTab(params.get('tab') || settings.popupTab);

  els.tabs.forEach((t) =>
    t.addEventListener('click', () => {
      const name = t.id.replace('tab-', '');
      showTab(name);
      chrome.storage.local.set({ popupTab: name });
    }),
  );
  els.toggleKeyBtn.addEventListener('click', () => run(els.toggleKeyBtn, 'toggleKey'));
  els.toggleClickBtn.addEventListener('click', () => run(els.toggleClickBtn, 'toggleClick'));
  els.testFindBtn.addEventListener('click', onTestFind);
  els.captureBtn.addEventListener('click', startCapture);
  els.chips.forEach((chip) =>
    chip.addEventListener('click', () => {
      const d = chip.dataset;
      saveKey({ key: d.key, code: d.code, keyCode: Number(d.keycode), label: d.label });
    }),
  );
  [
    els.interval, els.hold, els.clickText, els.clickInterval,
    els.workSecs, els.restSecs,
  ].forEach((input) => input.addEventListener('input', onFieldInput));
  els.restEnabled.addEventListener('change', () => {
    renderRestFields();
    flushFields();
  });
  els.testPauseBtn.addEventListener('click', onTestPause);
  els.addRuleBtn.addEventListener('click', () => {
    const row = addRuleRow({ text: '', mode: 'fixed', secs: 5 });
    row.querySelector('.r-text').focus();
  });
  initVpn();
  els.clickText.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') run(els.toggleClickBtn, 'toggleClick');
  });

  await refresh(true);
  setInterval(refresh, 500);
}

function showTab(name) {
  if (!['key', 'click', 'pause', 'vpn'].includes(name)) name = 'key';
  els.tabs.forEach((t) => {
    const on = t.id === `tab-${name}`;
    t.setAttribute('aria-selected', String(on));
    $(t.getAttribute('aria-controls')).hidden = !on;
  });
  els.tipKey.hidden = name !== 'key';
  els.tipClick.hidden = name !== 'click';
  els.tipPause.hidden = name !== 'pause';
  els.tipVpn.hidden = name !== 'vpn';
  els.tipDebug.hidden = name === 'vpn';
  hideError();
}

async function send(type) {
  return chrome.runtime.sendMessage({ type, tabId });
}

async function refresh(checkUpdate = false) {
  const state = await chrome.runtime.sendMessage({ type: 'getState', tabId, checkUpdate }).catch(() => null);
  if (state && !state.error) renderState(state);
  else if (lastState) renderState(lastState); // อัปเดตตัวนับถอยหลัง
}

const fmt = (n) => n.toLocaleString('th-TH');

function renderState(state) {
  lastState = state;
  const { key, click } = state;

  els.dotKey.classList.toggle('on', key.running);
  els.toggleKeyBtn.textContent = key.running ? 'หยุด' : 'เริ่มกด';
  els.toggleKeyBtn.classList.toggle('running', key.running);
  const keyCount = key.running || key.count ? `กดไปแล้ว ${fmt(key.count)} ครั้ง` : '\u00a0';
  els.keyCounter.textContent = key.running && key.status ? `${key.status} · ${keyCount}` : keyCount;

  els.dotClick.classList.toggle('on', click.running);
  els.toggleClickBtn.textContent = click.running ? 'หยุด' : 'เริ่มคลิก';
  els.toggleClickBtn.classList.toggle('running', click.running);
  if (click.running && click.status) {
    els.clickCounter.textContent = `คลิกไปแล้ว ${fmt(click.count)} ครั้ง · ${click.status}`;
  } else if (click.running) {
    const secs = click.nextAt ? Math.max(0, Math.ceil((click.nextAt - Date.now()) / 1000)) : null;
    const next = secs == null ? 'กำลังคลิก…' : `ครั้งถัดไปใน ${fmtSecs(secs)}`;
    els.clickCounter.textContent = `คลิกไปแล้ว ${fmt(click.count)} ครั้ง · ${next}`;
  } else {
    els.clickCounter.textContent = ' ';
  }
  if (click.running && click.last) {
    els.clickLast.hidden = false;
    els.clickLast.textContent = click.last.msg;
    els.clickLast.className = 'last ' + (click.last.ok ? 'ok' : 'bad');
  } else {
    els.clickLast.hidden = true;
  }

  const ver = state.version || {};
  $('version').textContent = ver.running ? 'v' + ver.running : '';
  const note = $('updateNote');
  note.hidden = !ver.pending;
  if (ver.pending) note.textContent = `มีเวอร์ชันใหม่ v${ver.pending} จะอัปเดตให้เองเมื่อกดหยุดทุกอย่าง`;

  renderVpn(state.vpn);

  const pause = state.pause || {};
  els.dotPause.classList.toggle('on', !!pause.active);
  if ((key.running || click.running) && pause.active) {
    els.pauseNow.hidden = false;
    els.pauseNow.className = 'last wait';
    els.pauseNow.textContent = `ตอนนี้: ${pause.text}`;
  } else if (key.running || click.running) {
    els.pauseNow.hidden = false;
    els.pauseNow.className = 'last ok';
    els.pauseNow.textContent = 'ตอนนี้: กำลังทำงาน';
  } else {
    els.pauseNow.hidden = true;
  }
}

function renderRestFields() {
  els.restFields.classList.toggle('off', !els.restEnabled.checked);
}

function fmtSecs(s) {
  if (s < 60) return `${s} วิ`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} นาที ${r} วิ` : `${m} นาที`;
}

async function run(btn, type) {
  hideError();
  if (tabId == null) return showError('ไม่พบแท็บที่จะใช้งาน');
  btn.disabled = true;
  try {
    await flushFields();
    const res = await send(type);
    if (res?.error) showError(res.error);
    else renderState(res);
  } finally {
    btn.disabled = false;
  }
}

async function onTestPause() {
  hideError();
  els.pauseResult.className = 'hint';
  els.pauseResult.textContent = 'กำลังหา…';
  els.testPauseBtn.disabled = true;
  try {
    await flushFields();
    const res = await send('testPause');
    if (res?.error) {
      els.pauseResult.textContent = '';
      showError(res.error);
    } else if (res.pauseTest.found.length) {
      els.pauseResult.className = 'hint ok';
      els.pauseResult.textContent = `ตอนนี้เจอ: ${res.pauseTest.found.join(', ')} (จะหยุดกด)`;
    } else {
      els.pauseResult.className = 'hint';
      els.pauseResult.textContent = 'ตอนนี้ไม่เจอ (กดได้ตามปกติ)';
    }
  } finally {
    els.testPauseBtn.disabled = false;
  }
}

async function onTestFind() {
  hideError();
  els.findResult.className = 'hint';
  els.findResult.textContent = 'กำลังหา…';
  els.testFindBtn.disabled = true;
  try {
    await flushFields();
    const res = await send('testFind');
    if (res?.error) {
      els.findResult.textContent = '';
      showError(res.error);
    } else if (res.find?.found) {
      const extra = res.find.total > 1 ? ` (เจอ ${res.find.total} จุด จะคลิกจุดที่ตรงที่สุด)` : '';
      els.findResult.className = 'hint ok';
      els.findResult.textContent = `เจอแล้ว ไฮไลต์สีส้มในหน้าเว็บ${extra}`;
    } else {
      els.findResult.className = 'hint bad';
      els.findResult.textContent = 'ไม่พบข้อความนี้ในหน้า';
    }
  } finally {
    els.testFindBtn.disabled = false;
  }
}

/* ---------- เลือกปุ่ม ---------- */

function startCapture() {
  if (capturing) return stopCapture();
  capturing = true;
  els.keyCap.textContent = 'กดปุ่ม…';
  els.keyCap.className = 'keycap listening';
  els.captureBtn.textContent = 'ยกเลิก (Esc)';
  window.addEventListener('keydown', onCaptureKey, true);
}

function stopCapture() {
  capturing = false;
  window.removeEventListener('keydown', onCaptureKey, true);
  els.captureBtn.textContent = 'เปลี่ยนปุ่ม…';
  renderKey();
}

function onCaptureKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') return stopCapture();
  stopCapture();
  saveKey(normalizeKey(e));
}

// ใช้ตำแหน่งปุ่มจริง (code) เป็นหลัก ถ้าเปิดแป้นภาษาไทยอยู่ กดเลข 4 จะได้ "ภ"
// แต่เกมส่วนใหญ่ต้องการ "4" จึงแปลงกลับเป็นตัวอักษรภาษาอังกฤษ
function normalizeKey(e) {
  let key = e.key;
  let m;
  if ((m = /^Digit(\d)$/.exec(e.code)) || (m = /^Numpad(\d)$/.exec(e.code))) key = m[1];
  else if ((m = /^Key([A-Z])$/.exec(e.code))) key = m[1].toLowerCase();
  return { key, code: e.code || key, keyCode: e.keyCode, label: labelFor(key, e.code) };
}

function labelFor(key, code) {
  if (code.startsWith('Numpad')) return 'Num ' + (key.length === 1 ? key : code.slice(6));
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  const names = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Control: 'Ctrl' };
  return names[key] || key;
}

async function saveKey(k) {
  settings = { ...settings, ...k };
  await chrome.storage.local.set(k);
  renderKey();
}

function renderKey() {
  els.keyCap.textContent = settings.label;
  els.keyCap.className = 'keycap' + (settings.label.length > 2 ? ' small' : '');
  els.chips.forEach((chip) =>
    chip.setAttribute('aria-pressed', String(chip.dataset.code === settings.code)),
  );
}

/* ---------- ช่องตั้งค่า ---------- */

let saveTimer = null;

function readFields() {
  return {
    interval: Math.max(10, Math.round(Number(els.interval.value) || DEFAULTS.interval)),
    hold: Math.max(0, Math.round(Number(els.hold.value) || 0)),
    clickText: els.clickText.value.trim(),
    clickInterval: Math.max(1, Math.round(Number(els.clickInterval.value) || DEFAULTS.clickInterval)),
    pauseRules: readRules(),
    restEnabled: els.restEnabled.checked,
    workSecs: Math.max(1, Math.round(Number(els.workSecs.value) || DEFAULTS.workSecs)),
    restSecs: Math.max(1, Math.round(Number(els.restSecs.value) || DEFAULTS.restSecs)),
  };
}

/* ---------- กฎหยุดเมื่อเจอข้อความ ---------- */

// แปลงการตั้งค่าแบบเก่า (ช่องเดียวคั่นด้วย ,) เป็นรายการคำ
function initialRules() {
  if (Array.isArray(settings.pauseRules)) return settings.pauseRules;
  return String(settings.pauseTexts || '')
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ text, mode: 'until', secs: settings.resumeDelay ?? 3 }));
}

function renderRules(rules) {
  els.rules.textContent = '';
  (rules.length ? rules : [{ text: '', mode: 'until', secs: 3 }]).forEach(addRuleRow);
}

function addRuleRow(rule) {
  const row = els.ruleTpl.content.firstElementChild.cloneNode(true);
  row.querySelector('.r-text').value = rule.text;
  row.querySelector('.r-mode').value = rule.mode === 'fixed' ? 'fixed' : 'until';
  row.querySelector('.r-secs').value = rule.secs;
  row.querySelectorAll('input').forEach((i) => i.addEventListener('input', onFieldInput));
  row.querySelector('.r-mode').addEventListener('change', onFieldInput);
  row.querySelector('.r-del').addEventListener('click', () => {
    row.remove();
    if (!els.rules.children.length) addRuleRow({ text: '', mode: 'until', secs: 3 });
    flushFields();
  });
  els.rules.append(row);
  return row;
}

function readRules() {
  return [...els.rules.querySelectorAll('.rule')]
    .map((row) => ({
      text: row.querySelector('.r-text').value.trim(),
      mode: row.querySelector('.r-mode').value,
      secs: Math.max(0, Math.round(numOr(row.querySelector('.r-secs').value, 3))),
    }))
    .filter((r) => r.text);
}

function numOr(v, d) {
  return v === '' || !Number.isFinite(Number(v)) ? d : Number(v);
}

function onFieldInput() {
  renderRate();
  els.findResult.textContent = '';
  els.pauseResult.textContent = '';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushFields, 300);
}

async function flushFields() {
  clearTimeout(saveTimer);
  const values = readFields();
  settings = { ...settings, ...values };
  await chrome.storage.local.set(values);
}

function renderRate() {
  const { interval, hold } = readFields();
  const period = Math.max(interval, hold);
  const perSec = 1000 / period;
  const rate =
    perSec >= 1
      ? `≈ ${perSec.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ครั้ง/วินาที`
      : `≈ ทุก ${(period / 1000).toLocaleString('th-TH', { maximumFractionDigits: 1 })} วินาที`;
  els.rate.textContent =
    hold >= interval ? `${rate} (กดค้างนานกว่ารอบ ระบบจะรอให้ปล่อยปุ่มก่อน)` : rate;
}

/* ---------- ข้อผิดพลาด ---------- */

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = false;
}

function hideError() {
  els.error.hidden = true;
}

/* ---------- VPN ---------- */

function initVpn() {
  els.vpnShow.addEventListener('click', () => {
    const show = els.vpnCode.type === 'password';
    els.vpnCode.type = show ? 'text' : 'password';
    els.vpnShow.textContent = show ? 'ซ่อน' : 'แสดง';
  });
  // บันทึกตอนพิมพ์เสร็จ (ถ้าเปิด VPN อยู่ จะต่อใหม่ด้วยค่าใหม่ทันที)
  els.vpnCode.addEventListener('change', saveVpnFields);
  els.vpnSites.addEventListener('change', saveVpnFields);
  els.vpnScopes.forEach((r) =>
    r.addEventListener('change', () => {
      renderVpnScope();
      saveVpnFields();
    }),
  );
  els.vpnCode.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onToggleVpn();
  });
  els.toggleVpnBtn.addEventListener('click', onToggleVpn);
  els.vpnCheckBtn.addEventListener('click', async () => {
    hideError();
    els.vpnCheckBtn.disabled = true;
    els.vpnIp.textContent = 'กำลังเช็ก…';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'vpnCheck' });
      if (res?.vpn) renderVpn(res.vpn);
    } finally {
      els.vpnCheckBtn.disabled = false;
    }
  });
}

function vpnFields() {
  return {
    vpnCode: els.vpnCode.value.trim(),
    vpnScope: els.vpnScopes.find((r) => r.checked)?.value || 'all',
    vpnSites: els.vpnSites.value.trim(),
  };
}

async function saveVpnFields() {
  const v = vpnFields();
  if (v.vpnCode === settings.vpnCode && v.vpnScope === settings.vpnScope && v.vpnSites === settings.vpnSites) return;
  settings = { ...settings, ...v };
  await chrome.storage.local.set(v);
}

function renderVpnScope() {
  els.vpnSites.disabled = vpnFields().vpnScope !== 'sites';
}

async function onToggleVpn() {
  hideError();
  const turningOn = !lastState?.vpn?.on;
  if (turningOn && !vpnFields().vpnCode) {
    els.vpnCode.focus();
    return showError('วางรหัสเชื่อมต่อก่อน');
  }
  els.toggleVpnBtn.disabled = true;
  try {
    await saveVpnFields();
    const res = await chrome.runtime.sendMessage({ type: 'vpnToggle' });
    if (res?.error) showError(res.error);
    else if (res?.vpn) renderVpn(res.vpn);
  } finally {
    els.toggleVpnBtn.disabled = false;
  }
}

function renderVpn(v) {
  if (!v) return;
  if (lastState) lastState.vpn = v;
  els.dotVpn.classList.toggle('on', v.on);
  els.toggleVpnBtn.textContent = v.on ? 'ปิด VPN' : 'เปิด VPN';
  els.toggleVpnBtn.classList.toggle('running', v.on);
  els.vpnStatus.className = 'vpn-status' + (v.error ? ' bad' : v.on ? ' on' : '');
  els.vpnCheckBtn.hidden = !v.on || v.scope !== 'all';
  if (v.error) {
    els.vpnTitle.textContent = v.on ? 'เปิดอยู่ แต่มีปัญหา' : 'ต่อไม่ได้';
    els.vpnIp.textContent = v.error;
  } else if (v.on) {
    els.vpnTitle.textContent = 'เชื่อมต่อแล้ว';
    if (v.checking) els.vpnIp.textContent = 'กำลังเช็ก IP…';
    else if (v.scope === 'sites') els.vpnIp.textContent = `เฉพาะ ${v.sites.join(', ')}`;
    else if (v.ip) els.vpnIp.textContent = `IP ที่เว็บเห็น: ${v.ip.ip}${v.ip.where ? ' (' + v.ip.where + ')' : ''}`;
    else els.vpnIp.textContent = `ผ่าน ${v.host}`;
  } else {
    els.vpnTitle.textContent = 'ปิดอยู่';
    els.vpnIp.textContent = 'เว็บเห็น IP จริงของเครื่องนี้';
  }
}
