const DEFAULTS = { target: 7, buttonText: 'Refine, ตีบวก', delaySecs: 1.5, stopIfRisk: true, autoNext: true, kind: '' };
const $ = (id) => document.getElementById(id);
let tabId = null;
let saveTimer = null;

init();

async function init() {
  const override = new URLSearchParams(location.search).get('tabId'); // ใช้ตอนทดสอบ
  if (override) tabId = Number(override);
  else tabId = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id ?? null;

  const s = await chrome.storage.local.get(DEFAULTS);
  $('target').value = s.target;
  $('buttonText').value = s.buttonText;
  $('delaySecs').value = s.delaySecs;
  $('stopIfRisk').checked = s.stopIfRisk;
  $('autoNext').checked = s.autoNext;
  $('kind').value = s.kind;
  renderKind();
  renderChips();

  ['target', 'buttonText', 'delaySecs'].forEach((id) => $(id).addEventListener('input', () => {
    renderChips();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }));
  $('stopIfRisk').addEventListener('change', save);
  $('autoNext').addEventListener('change', () => { renderKind(); save(); });
  $('kind').addEventListener('change', save);
  document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    $('target').value = c.dataset.t;
    renderChips();
    save();
  }));
  $('toggleBtn').addEventListener('click', onToggle);
  $('testBtn').addEventListener('click', onTest);

  await refresh(true);
  setInterval(refresh, 500);
}

function values() {
  return {
    target: Math.min(99, Math.max(1, Math.round(Number($('target').value) || DEFAULTS.target))),
    buttonText: $('buttonText').value.trim() || DEFAULTS.buttonText,
    delaySecs: Math.max(0, Number($('delaySecs').value) || 0),
    stopIfRisk: $('stopIfRisk').checked,
    autoNext: $('autoNext').checked,
    kind: $('kind').value,
  };
}

async function save() {
  clearTimeout(saveTimer);
  await chrome.storage.local.set(values());
}

function renderKind() {
  $('kindRow').classList.toggle('off', !$('autoNext').checked);
  $('kind').disabled = !$('autoNext').checked;
}

function renderChips() {
  const t = String(values().target);
  document.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.t === t)));
}

async function refresh(checkUpdate = false) {
  if (tabId == null) return;
  const st = await chrome.runtime.sendMessage({ type: 'getState', tabId, checkUpdate }).catch(() => null);
  if (st && !st.error) render(st);
}

function render(st) {
  $('version').textContent = st.version?.running ? 'v' + st.version.running : '';
  $('updateNote').hidden = !st.version?.pending;
  if (st.version?.pending) $('updateNote').textContent = `มีเวอร์ชันใหม่ v${st.version.pending} จะอัปเดตเมื่อหยุดตีบวก`;

  $('toggleBtn').textContent = st.running ? 'หยุด' : 'เริ่มตีบวก';
  $('toggleBtn').classList.toggle('running', st.running);
  const j = st.job;
  $('runBox').hidden = !j;
  if (!j) return;
  const target = j.target ?? values().target;
  const pct = j.level == null ? 0 : Math.min(100, (j.level / target) * 100);
  $('bar').style.width = pct + '%';
  $('status').textContent = j.status || '';
  $('status').className = 'counter status' + (j.ok ? ' done' : '');
  $('sAttempts').textContent = j.attempts;
  $('sSuccess').textContent = j.success;
  $('sFail').textContent = j.fail;
  $('history').textContent = (j.history || []).join('  ');
  $('itemsDone').textContent = j.items ? `ตีถึงเป้าแล้ว ${j.items} ชิ้น` : '';
}

async function onToggle() {
  hideError();
  if (tabId == null) return showError('ไม่พบแท็บที่จะใช้งาน');
  $('toggleBtn').disabled = true;
  try {
    await save();
    const res = await chrome.runtime.sendMessage({ type: 'toggle', tabId });
    if (res?.error) showError(res.error);
    else render(res);
  } finally {
    $('toggleBtn').disabled = false;
  }
}

async function onTest() {
  hideError();
  const out = $('testResult');
  out.className = 'hint';
  out.textContent = 'กำลังทดสอบ…';
  $('testBtn').disabled = true;
  try {
    await save();
    const res = await chrome.runtime.sendMessage({ type: 'test', tabId });
    if (res?.error) {
      out.textContent = '';
      return showError(res.error);
    }
    const t = res.test;
    const lines = [];
    let ok = true;
    if (t.level == null) {
      if (values().autoNext && t.cells.length) lines.push('• ระดับของ: ยังไม่ได้เลือกของ (ตอนเริ่มจะเลือกชิ้นแรกให้เอง)');
      else { lines.push('• ระดับของ: ไม่เจอ (เลือกของในหน้าต่าง Craftsman ก่อน)'); ok = false; }
    }
    else lines.push(`• ระดับของ: +${t.level} > +${t.next}`);
    if (!t.button) { lines.push(`• ปุ่ม "${t.buttonText}": ไม่เจอ`); ok = false; }
    else {
      let b = `• ปุ่ม "${t.buttonText}": เจอ`;
      if (!t.button.inView) b += ' (อยู่ด้านล่าง จะเลื่อนลงไปกดให้เอง)';
      if (t.button.disabled) { b += ' แต่กดไม่ได้'; ok = false; }
      lines.push(b);
    }
    lines.push(t.failTag ? `• ถ้าพลาด: ${t.failTag}${t.risky ? ' ⚠ ของอาจพัง' : ''}` : '• ป้าย Fail: ไม่เจอ');
    const target = values().target;
    const todo = t.cells.filter((c) => c.level < target).length;
    lines.push(t.cells.length
      ? `• ของในกระเป๋า: เจอ ${t.cells.length} ชิ้น ยังไม่ถึง +${target} อีก ${todo} ชิ้น`
      : '• ของในกระเป๋า: ไม่เจอ (เลือกชิ้นถัดไปเองไม่ได้)');
    if (!ok || !t.cells.length) {
      const d = t.debug || {};
      lines.push(`ข้อมูลสำหรับส่งให้ผู้ทำ: frames=${d.frames} cross=${d.crossOrigin} | refine=${JSON.stringify(d.refineTexts)} | plus=${JSON.stringify(d.plusTexts)}`);
    }
    out.className = 'hint ' + (ok ? 'ok' : 'bad');
    out.textContent = lines.join('\n');
  } finally {
    $('testBtn').disabled = false;
  }
}

function showError(m) { $('error').textContent = m; $('error').hidden = false; }
function hideError() { $('error').hidden = true; }
