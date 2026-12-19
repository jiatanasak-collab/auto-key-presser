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
  bossName: '',
  hopChannels: '1-10',
  hopSkipPK: true,
  hopGoneSecs: 5,
  hopLoadSecs: 10,
  hopSearchSecs: 10,
  hopClickBoss: true,
  hopClickSecs: 3,
  pauseTexts: '',
  resumeDelay: 3,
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
  tipPause: $('tipPause'),
  dotPause: $('dotPause'),
  rules: $('rules'),
  dotHop: $('dotHop'),
  tipHop: $('tipHop'),
  bossName: $('bossName'),
  hopChannels: $('hopChannels'),
  hopSkipPK: $('hopSkipPK'),
  hopGoneSecs: $('hopGoneSecs'),
  hopLoadSecs: $('hopLoadSecs'),
  hopSearchSecs: $('hopSearchSecs'),
  hopClickBoss: $('hopClickBoss'),
  hopClickSecs: $('hopClickSecs'),
  clickBossFields: $('clickBossFields'),
  clickBox: $('clickBox'),
  testHopBtn: $('testHopBtn'),
  hopResult: $('hopResult'),
  toggleHopBtn: $('toggleHopBtn'),
  hopCounter: $('hopCounter'),
  hopStatus: $('hopStatus'),
  addRuleBtn: $('addRuleBtn'),
  ruleTpl: $('ruleTpl'),
  testPauseBtn: $('testPauseBtn'),
  pauseResult: $('pauseResult'),
  restEnabled: $('restEnabled'),
  restFields: $('restFields'),
  workSecs: $('workSecs'),
  restSecs: $('restSecs'),
  pauseNow: $('pauseNow'),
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
  els.bossName.value = settings.bossName;
  els.hopChannels.value = settings.hopChannels;
  els.hopSkipPK.checked = settings.hopSkipPK;
  els.hopGoneSecs.value = settings.hopGoneSecs;
  els.hopLoadSecs.value = settings.hopLoadSecs;
  els.hopSearchSecs.value = settings.hopSearchSecs;
  els.hopClickBoss.checked = settings.hopClickBoss;
  els.hopClickSecs.value = settings.hopClickSecs;
  renderClickBossFields();
  // แท็บคลิกเดิมย้ายมาอยู่ในแท็บล่าบอส: ถ้าตั้งข้อความไว้แล้ว เปิดส่วนนี้ไว้ให้เห็น
  els.clickBox.open = !!settings.clickText;
  els.restEnabled.checked = settings.restEnabled;
  els.workSecs.value = settings.workSecs;
  els.restSecs.value = settings.restSecs;
  renderRestFields();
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
    els.bossName, els.hopChannels, els.hopGoneSecs, els.hopLoadSecs, els.hopSearchSecs, els.hopClickSecs,
  ].forEach((input) => input.addEventListener('input', onFieldInput));
  els.restEnabled.addEventListener('change', () => {
    renderRestFields();
    flushFields();
  });
  els.testPauseBtn.addEventListener('click', onTestPause);
  els.hopSkipPK.addEventListener('change', () => flushFields());
  els.hopClickBoss.addEventListener('change', () => {
    renderClickBossFields();
    flushFields();
  });
  els.toggleHopBtn.addEventListener('click', () => run(els.toggleHopBtn, 'toggleHop'));
  els.testHopBtn.addEventListener('click', onTestHop);
  els.addRuleBtn.addEventListener('click', () => {
    const row = addRuleRow({ text: '', mode: 'fixed', secs: 5 });
    row.querySelector('.r-text').focus();
  });
  els.clickText.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') run(els.toggleClickBtn, 'toggleClick');
  });

  await refresh(true);
  setInterval(refresh, 500);
}

function showTab(name) {
  if (name === 'click') name = 'hop'; // แท็บคลิกเดิมอยู่ในแท็บล่าบอสแล้ว
  if (!['key', 'pause', 'hop'].includes(name)) name = 'key';
  els.tabs.forEach((t) => {
    const on = t.id === `tab-${name}`;
    t.setAttribute('aria-selected', String(on));
    $(t.getAttribute('aria-controls')).hidden = !on;
  });
  els.tipKey.hidden = name !== 'key';
  els.tipPause.hidden = name !== 'pause';
  els.tipHop.hidden = name !== 'hop';
  hideError();
}

async function send(type) {
  return chrome.runtime.sendMessage({ type, tabId });
}

async function refresh(checkUpdate = false) {
  if (tabId == null) return;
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

  const hop = state.hop || {};
  els.dotHop.classList.toggle('on', !!hop.running);
  els.toggleHopBtn.textContent = hop.running ? 'หยุด' : 'เริ่มล่าบอส';
  els.toggleHopBtn.classList.toggle('running', !!hop.running);
  els.hopCounter.textContent = hop.running
    ? `ชาแนลตอนนี้ ${hop.channel ?? '?'} · บอสตาย ${fmt(hop.kills)} ตัว · ย้ายไป ${fmt(hop.hops)} ครั้ง` +
      (hop.bossClicks ? ` · คลิกบอส ${fmt(hop.bossClicks)} ครั้ง` : '')
    : '\u00a0';
  els.hopStatus.hidden = !(hop.running && hop.status);
  if (hop.running && hop.status) els.hopStatus.textContent = hop.status;

  const ver = state.version || {};
  $('version').textContent = ver.running ? 'v' + ver.running : '';
  const note = $('updateNote');
  note.hidden = !ver.pending;
  if (ver.pending) note.textContent = `มีเวอร์ชันใหม่ v${ver.pending} จะอัปเดตให้เองเมื่อกดหยุดทุกอย่าง`;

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

function renderClickBossFields() {
  els.clickBossFields.classList.toggle('off', !els.hopClickBoss.checked);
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

async function onTestHop() {
  hideError();
  els.hopResult.className = 'hint';
  els.hopResult.textContent = 'กำลังทดสอบ… (จะเปิดหน้าย้ายชาแนลแล้วปิด ไม่ย้ายจริง)';
  els.testHopBtn.disabled = true;
  try {
    await flushFields();
    const res = await send('testHop');
    if (res?.error) {
      els.hopResult.textContent = '';
      return showError(res.error);
    }
    const t = res.hopTest;
    const lines = [];
    let ok = true;
    if (t.boss == null) { lines.push('• ยังไม่ได้ใส่ชื่อบอส'); ok = false; }
    else {
      for (const b of t.boss) {
        lines.push(b.n ? `• ${b.name}: เจอบนจอ ${b.n} ตัว` : `• ${b.name}: ตอนนี้ไม่เจอ`);
      }
      if (!t.boss.some((b) => b.n)) lines.push('  (ถ้าบอสอยู่บนจอแต่ขึ้นว่าไม่เจอ แปลว่าหาชื่อนี้ไม่ได้)');
    }
    if (t.error) { lines.push('• ' + t.error); ok = false; }
    else {
      const list = t.cards.map((c) => c.n + (c.isPK ? '(PK)' : '') + (c.isCurrent ? '★' : '')).join(', ');
      lines.push(`• ปุ่ม CH: เจอ (อยู่ชาแนล ${t.ch ?? '?'})`);
      lines.push(`• การ์ดชาแนล: เจอ ${t.cards.length} อัน → ${list}`);
    }
    els.hopResult.className = 'hint ' + (ok ? 'ok' : 'bad');
    els.hopResult.textContent = lines.join('\n');
  } finally {
    els.testHopBtn.disabled = false;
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
    bossName: els.bossName.value.trim(),
    hopChannels: els.hopChannels.value.trim(),
    hopSkipPK: els.hopSkipPK.checked,
    hopGoneSecs: Math.max(1, Math.round(numOr(els.hopGoneSecs.value, DEFAULTS.hopGoneSecs))),
    hopLoadSecs: Math.max(1, Math.round(numOr(els.hopLoadSecs.value, DEFAULTS.hopLoadSecs))),
    hopSearchSecs: Math.max(1, Math.round(numOr(els.hopSearchSecs.value, DEFAULTS.hopSearchSecs))),
    hopClickBoss: els.hopClickBoss.checked,
    hopClickSecs: Math.max(1, Math.round(numOr(els.hopClickSecs.value, DEFAULTS.hopClickSecs))),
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
  els.hopResult.textContent = '';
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
