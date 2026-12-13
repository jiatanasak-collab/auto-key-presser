// Auto Key Presser — background service worker
//
// ทั้งการกดปุ่มและการคลิกส่งผ่าน chrome.debugger (Input.dispatch*Event)
// เบราว์เซอร์จึงถือว่าเป็นการกด/คลิกจริง (isTrusted = true)
//
// "พักให้บอท": บอทในเกมจะหยุดทำงาน 2-3 วินาทีทุกครั้งที่มีการกดปุ่ม
// ถ้ากดรัว ๆ บอทจะไม่ได้ทำงานเลย (เช่น ไม่ได้เปิดร้านขายของตอนกระเป๋าเต็ม)
// จึงมี 2 กลไก:
//   1) พักเป็นช่วง ๆ   — กด X วินาที แล้วหยุด Y วินาที ให้บอทได้ทำงาน
//   2) หยุดเมื่อเจอข้อความ — เช่น เจอคำว่า "ร้านค้า" ก็หยุดจนกว่าร้านจะปิด แล้วรออีก Z วินาที

importScripts('vpn.js');

const DEFAULTS = {
  key: '4',
  code: 'Digit4',
  keyCode: 52,
  label: '4',
  interval: 100,        // ms ระหว่างการกดแต่ละครั้ง
  hold: 30,             // ms ที่กดค้างก่อนปล่อย
  clickText: '',
  clickInterval: 60,    // วินาที
  restEnabled: false,   // พักเป็นช่วง ๆ
  workSecs: 20,         // กดกี่วินาที
  restSecs: 6,          // แล้วพักกี่วินาที
  // กฎ "หยุดเมื่อเจอข้อความ" แต่ละคำตั้งเวลาเองได้
  //   mode 'until': หยุดตลอดที่ยังเห็นคำนี้ พอหายแล้วรออีก secs วิ (เช่น หน้าร้านค้า)
  //   mode 'fixed': เห็นคำนี้แล้วหยุด secs วิ แล้วกดต่อ (เช่น ชื่อบอส)
  //                 จะหยุดอีกครั้งก็ต่อเมื่อคำนี้หายไปแล้วโผล่ขึ้นมาใหม่
  pauseRules: null,     // [{ text, mode, secs }]
  pauseTexts: '',       // แบบเก่า (v1.2-1.3) ใช้แปลงเป็น pauseRules
  resumeDelay: 3,
};

const PROTOCOL_VERSION = '1.3';
const GUARD_POLL_MS = 400;

// tabId -> { key: KeyJob|null, click: ClickJob|null, guard: { timer, rules: Map } }
const sessions = new Map();

let cfg = { ...DEFAULTS };
const cfgReady = loadCfg();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' ? Number(v) : d);

async function loadCfg() {
  const s = await chrome.storage.local.get(DEFAULTS);
  s.interval = clamp(num(s.interval, DEFAULTS.interval), 10, 3_600_000);
  s.hold = clamp(num(s.hold, 0), 0, 10_000);
  s.clickInterval = clamp(num(s.clickInterval, DEFAULTS.clickInterval), 1, 86_400);
  s.clickText = String(s.clickText || '').trim();
  s.restEnabled = !!s.restEnabled;
  s.workSecs = clamp(num(s.workSecs, DEFAULTS.workSecs), 1, 86_400);
  s.restSecs = clamp(num(s.restSecs, DEFAULTS.restSecs), 1, 86_400);
  s.resumeDelay = clamp(num(s.resumeDelay, DEFAULTS.resumeDelay), 0, 3_600);
  s.pauseRules = normalizeRules(s);
  cfg = s;
  return s;
}

function normalizeRules(s) {
  let rules = Array.isArray(s.pauseRules)
    ? s.pauseRules
    : parseTexts(s.pauseTexts).map((text) => ({ text, mode: 'until', secs: s.resumeDelay }));
  return rules
    .map((r) => ({
      text: String(r?.text || '').replace(/\s+/g, ' ').trim(),
      mode: r?.mode === 'fixed' ? 'fixed' : 'until',
      secs: clamp(num(r?.secs, 3), 0, 3_600),
    }))
    .filter((r) => r.text);
}

function parseTexts(raw) {
  return String(raw || '')
    .split(/[,\n]/)
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/* ---------- ต่อ/ตัด debugger ---------- */

async function ensureAttached(tabId) {
  let sess = sessions.get(tabId);
  if (sess) return sess;
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (err) {
    throw new Error(friendlyError(err));
  }
  chrome.debugger
    .sendCommand({ tabId }, 'Emulation.setFocusEmulationEnabled', { enabled: true })
    .catch(() => {});
  sess = { key: null, click: null, guard: { timer: null, rules: new Map() } };
  sessions.set(tabId, sess);
  return sess;
}

async function detachIfIdle(tabId) {
  const sess = sessions.get(tabId);
  if (!sess || sess.key || sess.click) return updateBadge(tabId);
  sessions.delete(tabId);
  clearTimeout(sess.guard.timer);
  await chrome.debugger.detach({ tabId }).catch(() => {});
  await updateBadge(tabId);
  if (pendingVersion && sessions.size === 0) setTimeout(checkForUpdate, 500);
}

function dropSession(tabId) {
  const sess = sessions.get(tabId);
  if (!sess) return;
  sessions.delete(tabId);
  if (sess.key) clearTimeout(sess.key.timer);
  if (sess.click) clearTimeout(sess.click.timer);
  clearTimeout(sess.guard.timer);
  updateBadge(tabId);
}

async function evaluate(tabId, expression) {
  const res = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
  });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'evaluate failed');
  return res.result.value;
}

/* ---------- เฝ้าดูข้อความที่ทำให้หยุด ---------- */

// รันในหน้าเว็บ: คืน true/false ของแต่ละคำว่ามองเห็นอยู่บนหน้าหรือไม่
function findVisibleTexts(texts) {
  const body = (document.body && document.body.innerText) || '';
  const page = body.replace(/\s+/g, ' ').toLowerCase();
  return texts.map((t) => page.includes(t.toLowerCase()));
}

// สถานะของแต่ละกฎ เก็บแยกตามคำ (เปลี่ยนลำดับหรือเพิ่มคำแล้วสถานะไม่หาย)
function ruleState(sess, rule) {
  const key = rule.mode + '|' + rule.text.toLowerCase();
  let st = sess.guard.rules.get(key);
  if (!st) {
    st = { visible: false, lastSeenAt: 0, pauseUntil: 0 };
    sess.guard.rules.set(key, st);
  }
  return st;
}

function startGuard(tabId) {
  const sess = sessions.get(tabId);
  if (!sess || sess.guard.timer) return;
  const tick = async () => {
    const s = sessions.get(tabId);
    if (s !== sess) return;
    const rules = cfg.pauseRules;
    if (rules.length) {
      try {
        const seen = await evaluate(tabId, `(${findVisibleTexts})(${JSON.stringify(rules.map((r) => r.text))})`);
        const now = Date.now();
        rules.forEach((rule, i) => {
          const st = ruleState(sess, rule);
          const visible = !!seen[i];
          if (visible) {
            st.lastSeenAt = now;
            if (!st.visible && rule.mode === 'fixed') st.pauseUntil = now + rule.secs * 1000;
          }
          st.visible = visible;
        });
      } catch {
        // หน้ากำลังโหลด ลองใหม่รอบหน้า
      }
    }
    updateBadge(tabId);
    if (sessions.get(tabId) === sess) sess.guard.timer = setTimeout(tick, GUARD_POLL_MS);
  };
  sess.guard.timer = setTimeout(tick, 0);
}

// ตอนนี้ต้องหยุดเพราะเจอข้อความหรือไม่ ถ้ามีหลายคำ เลือกคำที่ต้องหยุดนานที่สุด
function textPause(sess) {
  const now = Date.now();
  let best = null;
  for (const rule of cfg.pauseRules) {
    const st = ruleState(sess, rule);
    let left = 0;
    let msg = null;
    if (rule.mode === 'until') {
      if (st.visible) {
        left = Infinity;
        msg = `เจอ "${rule.text}" หยุดจนกว่าจะหาย`;
      } else if (st.lastSeenAt) {
        left = st.lastSeenAt + rule.secs * 1000 - now;
        msg = `"${rule.text}" หายแล้ว รออีก ${Math.ceil(left / 1000)} วิ`;
      }
    } else {
      left = st.pauseUntil - now;
      msg = `เจอ "${rule.text}" หยุด ${Math.ceil(left / 1000)} วิ`;
    }
    if (left > 0 && (!best || left > best.left)) best = { left, msg };
  }
  return best ? { msg: best.msg } : null;
}

/* ---------- กดปุ่มอัตโนมัติ ---------- */

function keyEvent(s, type) {
  const isKeypad = s.code.startsWith('Numpad');
  const params = {
    type,
    key: s.key,
    code: s.code,
    windowsVirtualKeyCode: s.keyCode,
    nativeVirtualKeyCode: s.keyCode,
    location: isKeypad ? 3 : 0,
    isKeypad,
  };
  if (type === 'keyDown') {
    if (s.key.length === 1) {
      params.text = s.key;
      params.unmodifiedText = s.key;
    } else {
      params.type = 'rawKeyDown';
    }
  }
  return params;
}

async function pressOnce(tabId, s) {
  const target = { tabId };
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', keyEvent(s, 'keyDown'));
  if (s.hold > 0) await sleep(s.hold);
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', keyEvent(s, 'keyUp'));
}

// คืนข้อความสถานะถ้าต้องพัก หรือ null ถ้ากดได้
function keyHold(sess, job) {
  const now = Date.now();
  const tp = textPause(sess);
  if (tp) {
    job.phaseStart = null; // พอข้อความหาย เริ่มช่วงกดใหม่
    return tp.msg;
  }
  if (!cfg.restEnabled) return null;
  if (job.phaseStart == null) {
    job.phase = 'work';
    job.phaseStart = now;
  }
  if (job.phase === 'work' && now - job.phaseStart >= cfg.workSecs * 1000) {
    job.phase = 'rest';
    job.phaseStart = now;
  }
  if (job.phase === 'rest') {
    const left = job.phaseStart + cfg.restSecs * 1000 - now;
    if (left > 0) return `พักให้บอททำงาน เหลือ ${Math.ceil(left / 1000)} วิ`;
    job.phase = 'work';
    job.phaseStart = now;
  }
  return null;
}

async function keyLoop(tabId, job) {
  const sess = sessions.get(tabId);
  if (sess?.key !== job) return;

  const hold = keyHold(sess, job);
  job.status = hold;
  if (hold) {
    job.timer = setTimeout(() => keyLoop(tabId, job), 200);
    return;
  }

  const startedAt = Date.now();
  job.current = pressOnce(tabId, cfg);
  try {
    await job.current;
    job.count++;
  } catch (err) {
    console.warn('press failed, stopping', err);
    job.current = null;
    await stopKey(tabId);
    return;
  }
  job.current = null;
  if (sessions.get(tabId)?.key !== job) return;
  const wait = Math.max(0, cfg.interval - (Date.now() - startedAt));
  job.timer = setTimeout(() => keyLoop(tabId, job), wait);
}

async function startKey(tabId) {
  await cfgReady;
  await loadCfg();
  const sess = await ensureAttached(tabId);
  if (sess.key) return;
  const job = { count: 0, timer: null, current: null, phase: 'work', phaseStart: null, status: null };
  sess.key = job;
  startGuard(tabId);
  await updateBadge(tabId);
  keyLoop(tabId, job);
}

async function stopKey(tabId) {
  const sess = sessions.get(tabId);
  const job = sess?.key;
  if (!job) return;
  sess.key = null;
  clearTimeout(job.timer);
  if (job.current) await job.current.catch(() => {});
  await detachIfIdle(tabId);
}

/* ---------- หาข้อความแล้วคลิก ---------- */

// ฟังก์ชันนี้ถูกส่งไปรันในหน้าเว็บ (ห้ามอ้างตัวแปรนอกฟังก์ชัน)
function findTextInPage(query, highlight) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const q = norm(query);
  if (!q) return { found: false };

  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) !== 0;
  };
  const ownText = (el) => {
    if (el instanceof HTMLInputElement && /^(button|submit|reset)$/i.test(el.type)) return el.value;
    return el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || '';
  };

  const matches = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HTML|BODY)$/.test(el.tagName)) continue;
    const t = norm(ownText(el));
    if (!t.includes(q) || !isVisible(el)) continue;
    matches.push({ el, t });
  }
  const deepest = matches.filter(
    (m) => !matches.some((o) => o.el !== m.el && m.el.contains(o.el)),
  );
  if (!deepest.length) return { found: false };

  deepest.sort((a, b) => (a.t === q ? 0 : 1) - (b.t === q ? 0 : 1) || a.t.length - b.t.length);
  let el = deepest[0].el;
  el = el.closest('a,button,[role="button"],[role="link"],[role="tab"],[role="menuitem"],input,label,summary,[onclick]') || el;

  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();

  if (highlight) {
    const prev = el.style.outline;
    const prevOffset = el.style.outlineOffset;
    el.style.outline = '3px solid #f59e0b';
    el.style.outlineOffset = '2px';
    setTimeout(() => {
      el.style.outline = prev;
      el.style.outlineOffset = prevOffset;
    }, 1500);
  }

  return {
    found: true,
    total: deepest.length,
    x: r.left + r.width / 2,
    y: r.top + r.height / 2,
    text: norm(ownText(el)).slice(0, 60),
  };
}

async function clickAt(tabId, x, y) {
  const target = { tabId };
  const base = { x, y, button: 'left', clickCount: 1 };
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { ...base, type: 'mousePressed', buttons: 1 });
  await sleep(40);
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { ...base, type: 'mouseReleased', buttons: 0 });
}

async function clickOnce(tabId, job) {
  job.lastAt = Date.now();
  try {
    const hit = await evaluate(tabId, `(${findTextInPage})(${JSON.stringify(cfg.clickText)}, false)`);
    if (hit?.found) {
      await clickAt(tabId, hit.x, hit.y);
      job.count++;
      job.last = { ok: true, msg: `คลิก "${hit.text}" แล้ว` };
    } else {
      job.misses++;
      job.last = { ok: false, msg: `ไม่พบข้อความ "${cfg.clickText}" ในหน้านี้` };
    }
  } catch (err) {
    job.last = { ok: false, msg: 'คลิกไม่สำเร็จ: ' + (err?.message || err) };
  }
}

async function clickLoop(tabId, job) {
  const sess = sessions.get(tabId);
  if (sess?.click !== job) return;
  const tp = textPause(sess);
  if (tp) {
    // ถึงเวลาคลิกแต่บอทกำลังทำงานอยู่ เลื่อนไปก่อน แล้วคลิกทันทีที่ว่าง
    job.status = `รอคลิก: ${tp.msg}`;
    job.nextAt = null;
    job.timer = setTimeout(() => clickLoop(tabId, job), 500);
    return;
  }
  job.status = null;
  await clickOnce(tabId, job);
  if (sessions.get(tabId)?.click !== job) return;
  job.nextAt = Date.now() + cfg.clickInterval * 1000;
  job.timer = setTimeout(() => clickLoop(tabId, job), cfg.clickInterval * 1000);
}

async function startClick(tabId) {
  await cfgReady;
  await loadCfg();
  if (!cfg.clickText) throw new Error('ใส่ข้อความที่จะให้คลิกก่อน');
  const sess = await ensureAttached(tabId);
  if (sess.click) return;
  const job = { count: 0, misses: 0, timer: null, nextAt: null, lastAt: null, last: null, status: null };
  sess.click = job;
  startGuard(tabId);
  await updateBadge(tabId);
  // ให้ตัวเฝ้าข้อความได้ตรวจหน้าเว็บก่อน 1 รอบ แล้วค่อยคลิกครั้งแรก
  job.timer = setTimeout(() => clickLoop(tabId, job), 300);
}

async function stopClick(tabId) {
  const sess = sessions.get(tabId);
  const job = sess?.click;
  if (!job) return;
  sess.click = null;
  clearTimeout(job.timer);
  await detachIfIdle(tabId);
}

// ต่อ debugger ชั่วคราวเพื่อทดสอบ แล้วตัดออกถ้าไม่มีงานอื่น
async function withTemporaryAttach(tabId, fn) {
  await cfgReady;
  await loadCfg();
  await ensureAttached(tabId);
  try {
    return await fn();
  } finally {
    await detachIfIdle(tabId);
  }
}

async function testFind(tabId) {
  await loadCfg();
  if (!cfg.clickText) throw new Error('ใส่ข้อความที่จะให้คลิกก่อน');
  return withTemporaryAttach(tabId, () =>
    evaluate(tabId, `(${findTextInPage})(${JSON.stringify(cfg.clickText)}, true)`),
  );
}

async function testPause(tabId) {
  await loadCfg();
  const texts = cfg.pauseRules.map((r) => r.text);
  if (!texts.length) throw new Error('ใส่ข้อความที่จะให้หยุดก่อน');
  return withTemporaryAttach(tabId, async () => {
    const seen = await evaluate(tabId, `(${findVisibleTexts})(${JSON.stringify(texts)})`);
    return { found: texts.filter((_, i) => seen[i]), total: texts.length };
  });
}

/* ---------- ทั่วไป ---------- */

/* ---------- อัปเดตอัตโนมัติ ----------
 * สคริปต์อัปเดตบน Windows จะโหลดไฟล์เวอร์ชันใหม่มาทับในโฟลเดอร์ extension
 * ตรงนี้คอยเช็กว่าไฟล์บนเครื่องเป็นเวอร์ชันใหม่แล้วหรือยัง ถ้าใช่ก็รีโหลดตัวเอง
 * แต่จะรอจนไม่มีการกด/คลิกค้างอยู่ จะได้ไม่ตัดกลางเกม
 */

const RUNNING_VERSION = chrome.runtime.getManifest().version;
let pendingVersion = null;

async function diskVersion() {
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + Date.now(), { cache: 'no-store' });
    return (await res.json()).version || null;
  } catch {
    return null; // ไฟล์กำลังถูกเขียนทับอยู่ เดี๋ยวลองใหม่
  }
}

async function checkForUpdate() {
  const v = await diskVersion();
  pendingVersion = v && v !== RUNNING_VERSION ? v : null;
  if (pendingVersion && sessions.size === 0) {
    console.log(`reloading ${RUNNING_VERSION} -> ${pendingVersion}`);
    chrome.runtime.reload();
  }
}

chrome.alarms.create('check-update', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'check-update') checkForUpdate();
});
checkForUpdate();

function stateOf(tabId) {
  const sess = sessions.get(tabId);
  const k = sess?.key;
  const c = sess?.click;
  const tp = sess ? textPause(sess) : null;
  return {
    key: { running: !!k, count: k?.count ?? 0, status: k?.status ?? null },
    click: {
      running: !!c,
      count: c?.count ?? 0,
      misses: c?.misses ?? 0,
      nextAt: c?.nextAt ?? null,
      last: c?.last ?? null,
      status: c?.status ?? null,
    },
    pause: {
      active: !!(tp || k?.status),
      text: tp?.msg ?? k?.status ?? null,
    },
    version: { running: RUNNING_VERSION, pending: pendingVersion },
    vpn: vpnState(),
  };
}

async function updateBadge(tabId) {
  const sess = sessions.get(tabId);
  let text = '';
  let color = '#16a34a';
  if (sess?.key || sess?.click) {
    const paused = textPause(sess) || sess.key?.status;
    if (paused) {
      text = 'พัก';
      color = '#6b7280';
    } else {
      text = sess.key && sess.click ? 'ALL' : sess.key ? 'ON' : 'CLK';
      if (!sess.key) color = '#b45309';
    }
  }
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {
    // แท็บถูกปิดไปแล้ว
  }
}

function friendlyError(err) {
  const msg = String(err?.message || err);
  if (/chrome:\/\/|edge:\/\/|extensions gallery|Cannot access|Cannot attach/i.test(msg)) {
    return 'ใช้กับหน้านี้ไม่ได้ (หน้า edge:// หรือหน้า Add-ons ของ Edge) ให้เปิดหน้าเกมก่อน';
  }
  if (/already attached/i.test(msg)) {
    return 'แท็บนี้มีตัวดีบักอื่นต่ออยู่ ให้ปิดแล้วลองใหม่';
  }
  return msg;
}

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) dropSession(source.tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => dropSession(tabId));

// เปลี่ยนการตั้งค่าใน popup แล้วมีผลทันทีแม้กำลังทำงานอยู่
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') loadCfg();
});

// ปุ่มลัด (ค่าเริ่มต้น Alt+Shift+4) เปิด/ปิดการกดปุ่ม
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-auto-press') return;
  const tabId = tab?.id ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  if (tabId == null) return;
  try {
    if (sessions.get(tabId)?.key) await stopKey(tabId);
    else await startKey(tabId);
  } catch (err) {
    console.warn(err);
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#dc2626' });
    await chrome.action.setBadgeText({ tabId, text: 'ERR' });
    setTimeout(() => updateBadge(tabId), 2000);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    const { tabId } = msg;
    switch (msg.type) {
      case 'getState':
        if (msg.checkUpdate) await checkForUpdate();
        return stateOf(tabId);
      case 'toggleKey':
        if (sessions.get(tabId)?.key) await stopKey(tabId);
        else await startKey(tabId);
        return stateOf(tabId);
      case 'toggleClick':
        if (sessions.get(tabId)?.click) await stopClick(tabId);
        else await startClick(tabId);
        return stateOf(tabId);
      case 'testFind':
        return { find: await testFind(tabId) };
      case 'testPause':
        return { pauseTest: await testPause(tabId) };
      case 'vpnToggle':
        return { vpn: await vpnToggle() };
      case 'vpnCheck':
        await vpnCheckIp();
        return { vpn: vpnState() };
      default:
        return { error: 'unknown message' };
    }
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ error: String(err?.message || err) }));
  return true;
});
