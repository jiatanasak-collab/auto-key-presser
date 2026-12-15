// Auto Refine — background service worker
//
// กดปุ่ม Refine ในหน้าต่าง Craftsman ซ้ำ ๆ จนของที่เลือกไว้ถึงระดับเป้าหมาย
// อ่านระดับปัจจุบันจากป้าย "+N > +M" ใต้ชื่อของ
// การกดส่งผ่าน chrome.debugger จึงเป็นการคลิกจริง (isTrusted = true)

const DEFAULTS = {
  target: 7,             // ตีถึง +N แล้วหยุด
  buttonText: 'Refine',  // ข้อความบนปุ่มตีบวก
  delaySecs: 1.5,        // รอหลังผลออก ก่อนกดครั้งถัดไป
  stopIfRisk: true,      // หยุดถ้าป้าย "Fail = ..." บอกว่าของจะพัง/หาย
};

const PROTOCOL_VERSION = '1.3';
const sessions = new Map(); // tabId -> job

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const num = (v, d) => (v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

async function getCfg() {
  const s = await chrome.storage.local.get(DEFAULTS);
  s.target = clamp(Math.round(num(s.target, DEFAULTS.target)), 1, 99);
  s.buttonText = String(s.buttonText || DEFAULTS.buttonText).trim();
  s.delaySecs = clamp(num(s.delaySecs, DEFAULTS.delaySecs), 0, 60);
  s.stopIfRisk = !!s.stopIfRisk;
  return s;
}

/* ---------- ฟังก์ชันที่ส่งไปรันในหน้าเว็บ (ห้ามอ้างตัวแปรนอกฟังก์ชัน) ---------- */

// อ่านหน้าต่างตีบวก: ระดับตอนนี้, ป้าย Fail, ปุ่ม Refine
// scroll = true -> เลื่อนให้เห็นปุ่มก่อนคืนตำแหน่ง
function readRefinePanel(buttonText, scroll) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const deepest = (els) => els.filter((e) => !els.some((o) => o !== e && e.contains(o)));
  const all = [...document.body.querySelectorAll('*')].filter((el) => !/^(SCRIPT|STYLE)$/.test(el.tagName));

  // ระดับ: "+0 > +1" (รองรับ > → › ➜)
  const LV = /^\+(\d+)\s*[>→›➜»]\s*\+(\d+)/;
  const lv = deepest(all.filter((el) => LV.test(norm(el.innerText)) && vis(el)))[0];
  let level = null;
  let next = null;
  if (lv) {
    const m = LV.exec(norm(lv.innerText));
    level = Number(m[1]);
    next = Number(m[2]);
  }

  // ป้าย "Fail = item kept"
  const FT = /^(fail|ล้มเหลว|พลาด|ตีพลาด)\s*[=:]\s*(.{1,60})$/i;
  const ft = deepest(all.filter((el) => FT.test(norm(el.innerText)) && vis(el)))[0];
  const failTag = ft ? norm(ft.innerText) : null;

  // ปุ่ม Refine: ข้อความตรงกัน ไม่ใช่แท็บด้านบน เลือกอันที่ใหญ่ที่สุด
  const q = buttonText.toLowerCase();
  const labels = deepest(all.filter((el) => norm(el.innerText).toLowerCase() === q && vis(el)));
  let best = null;
  for (const l of labels) {
    if (l.closest('[role="tab"],[role="tablist"]')) continue;
    const btn = l.closest('button,[role="button"],a,[onclick]') || l;
    const r = btn.getBoundingClientRect();
    const area = r.width * r.height;
    if (!best || area > best.area) best = { btn, area };
  }
  let button = null;
  if (best) {
    const b = best.btn;
    if (scroll) b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    const cs = getComputedStyle(b);
    const disabled =
      b.disabled === true ||
      b.getAttribute('aria-disabled') === 'true' ||
      cs.pointerEvents === 'none' ||
      cs.cursor === 'not-allowed';
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const covered = !!top && !(b === top || b.contains(top) || top.contains(b));
    const inView = y >= 0 && y <= innerHeight && x >= 0 && x <= innerWidth;
    button = { x, y, disabled, covered, inView };
  }

  // ลายนิ้วมือของข้อความทั้งหน้า ใช้ดูว่ากดแล้วมีอะไรเปลี่ยนไหม
  const text = norm(document.body.innerText);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;

  return { level, next, failTag, button, hash };
}

// ปุ่มปิดหน้าต่างผลลัพธ์ที่อาจเด้งขึ้นหลังตีบวก (เลือกเฉพาะปุ่มที่อยู่บนสุด)
function findResultButton() {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const OK = /^(ok|okay|confirm|close|continue|ตกลง|ยืนยัน|ปิด|ต่อไป|รับทราบ)$/i;
  const hits = [...document.body.querySelectorAll('*')].filter((el) => {
    if (!OK.test(norm(el.innerText))) return false;
    const r = el.getBoundingClientRect();
    return r.width && r.height;
  });
  const deep = hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
  for (const el of deep.reverse()) {
    const btn = el.closest('button,[role="button"],a,[onclick]') || el;
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    if (top && (btn === top || btn.contains(top) || top.contains(btn))) return { x, y };
  }
  return null;
}

/* ---------- debugger ---------- */

async function evaluate(tabId, expression) {
  const res = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'evaluate failed');
  return res.result.value;
}

const read = (tabId, cfg, scroll = false) =>
  evaluate(tabId, `(${readRefinePanel})(${JSON.stringify(cfg.buttonText)}, ${scroll})`);

async function clickAt(tabId, x, y) {
  const t = { tabId };
  const base = { x, y, button: 'left', clickCount: 1 };
  await chrome.debugger.sendCommand(t, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await chrome.debugger.sendCommand(t, 'Input.dispatchMouseEvent', { ...base, type: 'mousePressed', buttons: 1 });
  await sleep(40);
  await chrome.debugger.sendCommand(t, 'Input.dispatchMouseEvent', { ...base, type: 'mouseReleased', buttons: 0 });
}

async function attach(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (err) {
    const msg = String(err?.message || err);
    if (/already attached/i.test(msg)) {
      throw new Error('แท็บนี้มี extension อื่นต่ออยู่ (เช่น Auto Key Presser กำลังทำงาน) ให้หยุดตัวนั้นก่อน');
    }
    if (/Cannot access|Cannot attach|chrome:\/\/|edge:\/\//i.test(msg)) throw new Error('ใช้กับหน้านี้ไม่ได้ ให้เปิดหน้าเกมก่อน');
    throw new Error(msg);
  }
  chrome.debugger.sendCommand({ tabId }, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
}

/* ---------- ตีบวก ---------- */

function riskyFail(tag) {
  if (!tag) return false;
  const t = tag.toLowerCase();
  if (/kept|not lost|ไม่หาย|คงเดิม|ไม่พัง/.test(t)) return false;
  return /destroy|lost|break|broken|vanish|disappear|พัง|หาย|แตก|สลาย/.test(t);
}

function finish(tabId, job, status, ok) {
  job.done = true;
  job.status = status;
  job.ok = !!ok;
  stop(tabId, job);
}

async function loop(tabId, job) {
  if (sessions.get(tabId) !== job || job.done) return;
  const cfg = await getCfg();
  job.target = cfg.target;
  try {
    const info = await read(tabId, cfg, true);
    if (info.level != null) job.level = info.level;

    if (info.level == null) {
      job.misses++;
      job.status = 'หาระดับของ (+N > +M) ไม่เจอ เลือกของในหน้าต่าง Craftsman ก่อน';
      if (job.misses >= 5) return finish(tabId, job, job.status);
      job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (info.level >= cfg.target) {
      return finish(tabId, job, `สำเร็จ! ของถึง +${info.level} แล้ว (เป้าหมาย +${cfg.target})`, true);
    }
    if (cfg.stopIfRisk && riskyFail(info.failTag)) {
      return finish(tabId, job, `หยุดก่อน: ระดับ +${info.level} ถ้าพลาดของอาจพัง (${info.failTag})`);
    }
    if (!info.button) {
      job.misses++;
      job.status = `หาปุ่ม "${cfg.buttonText}" ไม่เจอ`;
      if (job.misses >= 5) return finish(tabId, job, job.status);
      job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (info.button.covered) {
      // มีหน้าต่างผลลัพธ์บังอยู่ ลองกดปิด
      const ok = await evaluate(tabId, `(${findResultButton})()`);
      if (ok) await clickAt(tabId, ok.x, ok.y);
      job.timer = setTimeout(() => loop(tabId, job), 600);
      return;
    }
    if (info.button.disabled) {
      return finish(tabId, job, `ปุ่ม "${cfg.buttonText}" กดไม่ได้ (วัตถุดิบหรือเงินหมด?) หยุดที่ +${info.level}`);
    }
    job.misses = 0;

    // กดตีบวก
    const before = info;
    job.status = `กำลังตี +${before.level} → +${before.level + 1}`;
    await clickAt(tabId, info.button.x, info.button.y);
    job.attempts++;

    // รอผล: ระดับเปลี่ยน หรือข้อความในหน้าเปลี่ยน (เช่น จำนวนวัตถุดิบลดลง)
    let after = null;
    let changed = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      await sleep(300);
      if (sessions.get(tabId) !== job) return;
      const ok = await evaluate(tabId, `(${findResultButton})()`).catch(() => null);
      if (ok) {
        await clickAt(tabId, ok.x, ok.y);
        changed = true;
        await sleep(300);
      }
      after = await read(tabId, cfg).catch(() => null);
      if (!after) continue;
      if (after.level != null && after.level !== before.level) break;
      if (after.hash !== before.hash) changed = true;
      if (changed && Date.now() - t0 > 1500) break; // หน้าเปลี่ยนแล้วแต่ระดับเท่าเดิม = พลาด
    }

    if (after?.level != null && after.level > before.level) {
      job.success++;
      job.level = after.level;
      job.history.push(`+${before.level}→+${after.level} ✓`);
      job.noChange = 0;
    } else if (after?.level != null && after.level < before.level) {
      job.fail++;
      job.level = after.level;
      job.history.push(`+${before.level}→+${after.level} ✗ (ระดับตก)`);
      job.noChange = 0;
    } else if (changed) {
      job.fail++;
      job.history.push(`+${before.level} ✗`);
      job.noChange = 0;
    } else {
      job.attempts--;
      job.noChange++;
      if (job.noChange >= 3) {
        return finish(tabId, job, `กด "${cfg.buttonText}" แล้วไม่มีอะไรเกิดขึ้น 3 ครั้ง หยุดที่ +${before.level}`);
      }
    }
    if (job.history.length > 12) job.history.shift();
    job.status = `ตอนนี้ +${job.level} → เป้าหมาย +${cfg.target}`;
    job.timer = setTimeout(() => loop(tabId, job), cfg.delaySecs * 1000);
  } catch (err) {
    finish(tabId, job, 'เกิดข้อผิดพลาด: ' + (err?.message || err));
  }
}

async function start(tabId) {
  if (sessions.has(tabId)) return;
  await attach(tabId);
  const job = {
    level: null, target: null, attempts: 0, success: 0, fail: 0, misses: 0, noChange: 0,
    history: [], status: 'เริ่มตีบวก', done: false, ok: false, timer: null,
  };
  sessions.set(tabId, job);
  lastResult.delete(tabId);
  badge(tabId, 'ON', '#d97706');
  loop(tabId, job);
}

const lastResult = new Map(); // tabId -> job ที่จบแล้ว (ให้ popup แสดงผล)

async function stop(tabId, job = sessions.get(tabId)) {
  if (!job || sessions.get(tabId) !== job) return;
  sessions.delete(tabId);
  clearTimeout(job.timer);
  if (!job.done) job.status = `หยุดแล้ว ที่ +${job.level ?? '?'}`;
  lastResult.set(tabId, job);
  await chrome.debugger.detach({ tabId }).catch(() => {});
  badge(tabId, job.ok ? 'OK' : '', job.ok ? '#16a34a' : '#d97706');
  setTimeout(checkForUpdate, 500);
}

async function test(tabId) {
  const cfg = await getCfg();
  await attach(tabId);
  try {
    const info = await read(tabId, cfg, false);
    return { ...info, risky: riskyFail(info.failTag), buttonText: cfg.buttonText };
  } finally {
    await chrome.debugger.detach({ tabId }).catch(() => {});
  }
}

function badge(tabId, text, color) {
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

function stateOf(tabId) {
  const job = sessions.get(tabId) || lastResult.get(tabId);
  return {
    running: sessions.has(tabId),
    job: job && {
      level: job.level, target: job.target, attempts: job.attempts, success: job.success, fail: job.fail,
      history: job.history, status: job.status, done: job.done, ok: job.ok,
    },
    version: { running: RUNNING_VERSION, pending: pendingVersion },
  };
}

chrome.debugger.onDetach.addListener((src) => {
  const job = src.tabId != null && sessions.get(src.tabId);
  if (job) {
    sessions.delete(src.tabId);
    clearTimeout(job.timer);
    job.status = `หยุดแล้ว (ตัวดีบักถูกปิด) ที่ +${job.level ?? '?'}`;
    lastResult.set(src.tabId, job);
    badge(src.tabId, '', '#d97706');
  }
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const job = sessions.get(tabId);
  if (job) clearTimeout(job.timer);
  sessions.delete(tabId);
  lastResult.delete(tabId);
});

/* ---------- อัปเดตอัตโนมัติ (เหมือน Auto Key Presser) ---------- */

const RUNNING_VERSION = chrome.runtime.getManifest().version;
let pendingVersion = null;

async function checkForUpdate() {
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + Date.now(), { cache: 'no-store' });
    const v = (await res.json()).version;
    pendingVersion = v && v !== RUNNING_VERSION ? v : null;
  } catch {
    return;
  }
  if (pendingVersion && sessions.size === 0) chrome.runtime.reload();
}
chrome.alarms.create('check-update', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => a.name === 'check-update' && checkForUpdate());
checkForUpdate();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    const { tabId } = msg;
    switch (msg.type) {
      case 'getState':
        if (msg.checkUpdate) await checkForUpdate();
        return stateOf(tabId);
      case 'toggle':
        if (sessions.has(tabId)) await stop(tabId);
        else await start(tabId);
        return stateOf(tabId);
      case 'test':
        return { test: await test(tabId) };
      default:
        return { error: 'unknown message' };
    }
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ error: String(err?.message || err) }));
  return true;
});
