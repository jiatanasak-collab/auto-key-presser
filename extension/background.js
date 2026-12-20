// SealClick — background service worker
//
// ทั้งการกดปุ่มและการคลิกส่งผ่าน chrome.debugger (Input.dispatch*Event)
// เบราว์เซอร์จึงถือว่าเป็นการกด/คลิกจริง (isTrusted = true)
//
// "พักให้บอท": บอทในเกมจะหยุดทำงาน 2-3 วินาทีทุกครั้งที่มีการกดปุ่ม
// ถ้ากดรัว ๆ บอทจะไม่ได้ทำงานเลย (เช่น ไม่ได้เปิดร้านขายของตอนกระเป๋าเต็ม)
// จึงมี 2 กลไก:
//   1) พักเป็นช่วง ๆ   — กด X วินาที แล้วหยุด Y วินาที ให้บอทได้ทำงาน
//   2) หยุดเมื่อเจอข้อความ — เช่น เจอคำว่า "ร้านค้า" ก็หยุดจนกว่าร้านจะปิด แล้วรออีก Z วินาที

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
  // ล่าบอส: บอสตายหรือไม่มีบอส -> ย้ายชาแนลถัดไป
  bossName: '',         // ชื่อบอส หลายตัวคั่นด้วย , ชื่อเดียวกันคนละภาษาคั่นด้วย / เช่น "First Pig / หมูป่า, Red Boar"
  hopChannels: '1-10',  // ชาแนลที่จะวน เช่น 1-10 หรือ 1,3,4,6
  hopSkipPK: true,      // ข้ามชาแนล PK
  hopGoneSecs: 5,       // ชื่อบอสหายไปนานเท่านี้ ถือว่าบอสตาย
  hopLoadSecs: 10,      // หลังกดย้าย รอโหลดชาแนลใหม่
  hopSearchSecs: 10,    // ถ้าไม่เจอบอสภายในเวลานี้ ย้ายต่อ
  hopClickBoss: true,   // เจอบอสแล้วคลิกที่ชื่อ ให้ตัวละครเดินไปตี
  hopClickSecs: 3,      // ยังเห็นบอสอยู่ คลิกซ้ำทุกกี่วิ
  resumeDelay: 3,
};

const PROTOCOL_VERSION = '1.3';
const GUARD_POLL_MS = 400;

// tabId -> { key, click, hop: Job|null, guard: { timer, rules: Map } }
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
  s.bossName = String(s.bossName || '').replace(/\s+/g, ' ').trim();
  s.bossNames = [...new Set(parseTexts(s.bossName))];
  s.hopList = parseChannels(s.hopChannels);
  s.hopSkipPK = !!s.hopSkipPK;
  s.hopGoneSecs = clamp(num(s.hopGoneSecs, DEFAULTS.hopGoneSecs), 1, 3_600);
  s.hopLoadSecs = clamp(num(s.hopLoadSecs, DEFAULTS.hopLoadSecs), 1, 600);
  s.hopSearchSecs = clamp(num(s.hopSearchSecs, DEFAULTS.hopSearchSecs), 1, 3_600);
  s.hopClickBoss = !!s.hopClickBoss;
  s.hopClickSecs = clamp(num(s.hopClickSecs, DEFAULTS.hopClickSecs), 1, 600);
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

// "1-5, 8, 10" -> [1,2,3,4,5,8,10]
function parseChannels(raw) {
  const out = new Set();
  for (const part of String(raw || '').split(/[,\s]+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let n = Math.min(a, b); n <= Math.max(a, b) && n <= 999; n++) if (n > 0) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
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
  sess = { key: null, click: null, hop: null, guard: { timer: null, rules: new Map() } };
  sessions.set(tabId, sess);
  return sess;
}

async function detachIfIdle(tabId) {
  const sess = sessions.get(tabId);
  if (!sess || sess.key || sess.click || sess.hop) return updateBadge(tabId);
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
  if (sess.hop) clearTimeout(sess.hop.timer);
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
// คำเดียวกันหลายภาษาคั่นด้วย / เช่น "Shop / ร้านค้า" เจอคำไหนก็นับว่าเจอ
function findVisibleTexts(texts) {
  const body = (document.body && document.body.innerText) || '';
  const page = body.replace(/\s+/g, ' ').toLowerCase();
  return texts.map((t) => t.toLowerCase().split('/').map((a) => a.trim()).filter(Boolean).some((a) => page.includes(a)));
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
  if (sess.hop?.phase === 'switching') return { msg: 'กำลังย้ายชาแนล' };
  return rulePause(sess);
}

function rulePause(sess) {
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


/* ---------- ล่าบอส: ย้ายชาแนลอัตโนมัติ ----------
 * เจอชื่อบอส -> อยู่ตีต่อ
 * ชื่อบอสหายไปนาน hopGoneSecs วิ -> ถือว่าบอสตาย -> ย้ายชาแนลถัดไป
 * ย้ายแล้วรอโหลด hopLoadSecs วิ -> หาบอส hopSearchSecs วิ -> ไม่เจอก็ย้ายต่อ
 * ระหว่างกำลังขายของ (กฎพักให้บอท) จะรอให้เสร็จก่อนค่อยย้าย
 */

// รันในหน้าเว็บ: หาปุ่ม CH มุมบนขวา (ข้อความแบบ "CH1")
function findChannelButton() {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  // ไทย/อังกฤษ: "CH1", "CH.1", "Ch 1" หรือ "ชาแนล 1", "Channel 1"
  const STRICT = /^CH\s*\.?\s*\d+$/i;
  const LOOSE = /^(ชาแนล|แชนแนล|แชแนล|ช่อง|channel|ch)\s*\.?\s*:?\s*\d+$/i;
  const find = (re) => {
    const hits = [...document.body.querySelectorAll('*')].filter((el) => re.test(norm(el.innerText)) && vis(el));
    return hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
  };
  let deep = find(STRICT);
  if (!deep.length) deep = find(LOOSE);
  if (!deep.length) return null;
  // ปุ่มอยู่มุมบนขวา: เลือกอันที่อยู่บน-ขวาสุด
  const at = (el) => { const r = el.getBoundingClientRect(); return r.right - r.top * 2; };
  const label = deep.sort((a, b) => at(b) - at(a))[0];
  const btn = label.closest('button,[role="button"],a,[onclick]') || label.parentElement || label;
  const r = btn.getBoundingClientRect();
  return { n: Number(norm(label.innerText).match(/\d+/)[0]), x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// รันในหน้าเว็บ: อ่านการ์ดในหน้า "ย้ายชาแนล"
// target = null -> คืนรายการการ์ดทั้งหมด / target = n -> เลื่อนไปที่การ์ด n แล้วคืนตำแหน่งปุ่ม "ย้าย"
function channelCards(target) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  // รองรับเกมภาษาไทยและอังกฤษ
  const LABEL = /^(ชาแนล|แชนแนล|แชแนล|ช่อง|channel|ch)\s*\.?\s*:?\s*(\d+)$/i;
  const LABEL_ANY = /(ชาแนล|แชนแนล|แชแนล|ช่อง|channel)\s*\.?\s*:?\s*\d+/gi;
  const CURRENT = /อยู่ที่นี่|ปัจจุบัน|\b(current|you are here|here|joined|connected)\b/i;
  const MOVE = /^(ย้าย|ย้ายเลย|เข้า|เข้าร่วม|เปลี่ยน|ไป|เลือก|move|join|enter|switch|change|go|select)$/i;
  const words = (s) => norm(String(s || '').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')).toLowerCase();
  const labels = [...document.body.querySelectorAll('*')].filter((el) => LABEL.test(norm(el.innerText)) && vis(el));
  const deep = labels.filter((l) => !labels.some((o) => o !== l && l.contains(o)));
  const cards = [];
  for (const label of deep) {
    const n = Number(LABEL.exec(norm(label.innerText))[2]);
    let card = label.parentElement;
    while (card && card !== document.body) {
      const t = norm(card.innerText);
      if ((t.match(LABEL_ANY) || []).length > 1) { card = null; break; }
      if (CURRENT.test(t) || [...card.querySelectorAll('*')].some((el) => MOVE.test(words(el.innerText)))) break;
      card = card.parentElement;
    }
    if (!card || card === document.body) continue;
    const t = norm(card.innerText);
    const isCurrent = CURRENT.test(t);
    const isPK = /(^|[^a-z])(PK|PVP)([^a-z]|$)|พีเค/i.test(t.replace(/(no|non)[\s-]*(pk|pvp)/gi, ''));
    const moves = [...card.querySelectorAll('*')].filter((el) => MOVE.test(words(el.innerText)) && vis(el));
    const move = moves.filter((m) => !moves.some((o) => o !== m && m.contains(o)))[0];
    cards.push({ n, isCurrent, isPK, card, move });
  }
  if (target == null) return cards.map(({ n, isCurrent, isPK, move }) => ({ n, isCurrent, isPK, canMove: !!move }));
  const c = cards.find((x) => x.n === target);
  if (!c || !c.move) return null;
  const btn = c.move.closest('button,[role="button"],a,[onclick]') || c.move;
  btn.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = btn.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// รันในหน้าเว็บ: หาปุ่มยืนยันที่เด้งขึ้นหลังกด "ย้าย" (เช่น ชาแนล PK: "ย้ายไปชาแนล PK")
function findConfirmButton() {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  // ไทย: "ย้ายไปชาแนล PK" / อังกฤษ: "Move to PK Channel" (ไม่ใส่คำเดี่ยว ๆ อย่าง "Move" กันไปกดปุ่มของการ์ดอื่น)
  const OK = /^(ย้ายไป.+|ยืนยัน.*|ตกลง|ย้ายเลย|เข้าเลย|confirm.*|ok|okay|yes.*|move to .+|go to .+|switch to .+|enter .+|join .+|change to .+)$/i;
  const words = (s) => norm(String(s || '').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' '));
  const hits = [...document.body.querySelectorAll('*')].filter((el) => OK.test(words(el.innerText)) && vis(el));
  const deep = hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
  if (!deep.length) return null;
  // ปุ่มที่อยู่บนสุด (เลเยอร์หน้าสุด) คือปุ่มของหน้าต่างยืนยัน
  for (const el of deep.reverse()) {
    const btn = el.closest('button,[role="button"],a,[onclick]') || el;
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    if (top && (btn === top || btn.contains(top) || top.contains(btn))) return { x, y, text: words(el.innerText) };
  }
  return null;
}

// รันในหน้าเว็บ: หน้าต่าง "ย้ายชาแนล" เปิดอยู่ไหม และปุ่มปิด (✕) อยู่ตรงไหน
function findPanelClose() {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const LABEL = /^(ชาแนล|แชนแนล|แชแนล|ช่อง|channel|ch)\s*\.?\s*:?\s*\d+$/i;
  const all = [...document.body.querySelectorAll('*')];
  const labels = all.filter((el) => LABEL.test(norm(el.innerText)) && vis(el));
  const deep = labels.filter((l) => !labels.some((o) => o !== l && l.contains(o)));
  if (deep.length < 2) return { open: false };
  // กล่องที่ครอบการ์ดทั้งหมด แล้วขยับขึ้นไปอีกนิดเพื่อหาหัวหน้าต่าง
  let box = deep[0];
  while (box && !deep.every((l) => box.contains(l))) box = box.parentElement;
  const CLOSE = /^(✕|✖|×|x|close|ปิด)$/i;
  for (let up = 0; box && up < 4; up++, box = box.parentElement) {
    const hits = [...box.querySelectorAll('*')].filter((el) => vis(el) &&
      (CLOSE.test(norm(el.innerText)) || CLOSE.test(norm(el.getAttribute('aria-label'))) || CLOSE.test(norm(el.getAttribute('title')))));
    const d = hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
    if (!d.length) continue;
    const at = (el) => { const r = el.getBoundingClientRect(); return r.right - r.top * 2; };
    const el = d.sort((a, b) => at(b) - at(a))[0];
    const btn = el.closest('button,[role="button"],a,[onclick]') || el;
    const r = btn.getBoundingClientRect();
    return { open: true, close: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
  }
  return { open: true, close: null };
}

// รันในหน้าเว็บ: ถ้าเมนูระบบของเกม (System Menu) เปิดอยู่ คืนตำแหน่งปุ่ม "Back to Game"
function findSystemMenuBack() {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const page = norm(document.body.innerText);
  if (!/system menu|เมนูระบบ|เมนูหลัก/.test(page)) return null;
  const BACK = /^(back to game|return to game|resume|กลับเข้าเกม|กลับสู่เกม|กลับไปเล่น.*|กลับเกม|เล่นต่อ)$/;
  const hits = [...document.body.querySelectorAll('*')].filter((el) => BACK.test(norm(el.innerText)) && vis(el));
  const d = hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
  if (!d.length) return null;
  const btn = d[0].closest('button,[role="button"],a,[onclick],li') || d[0];
  const r = btn.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// ปิดเมนูระบบของเกม ถ้าเปิดอยู่ (กด Esc ตอนไม่มีหน้าต่างอะไรเปิด เกมจะเปิดเมนูนี้)
async function dismissSystemMenu(tabId) {
  const back = await evaluate(tabId, `(${findSystemMenuBack})()`).catch(() => null);
  if (!back) return false;
  await clickAt(tabId, back.x, back.y);
  await sleep(300);
  return true;
}

// ปิดหน้าต่างย้ายชาแนล เฉพาะตอนที่เปิดอยู่จริง (ไม่กด Esc มั่ว ๆ เพราะเกมจะเปิดเมนูระบบ)
async function closeChannelPanel(tabId) {
  const p = await evaluate(tabId, `(${findPanelClose})()`).catch(() => null);
  if (p?.open) {
    if (p.close) await clickAt(tabId, p.close.x, p.close.y);
    else await pressEscape(tabId);
    await sleep(300);
  }
  await dismissSystemMenu(tabId);
}

async function pressEscape(tabId) {
  const p = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
  await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchKeyEvent', { ...p, type: 'rawKeyDown' }).catch(() => {});
  await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchKeyEvent', { ...p, type: 'keyUp' }).catch(() => {});
}

// รันในหน้าเว็บ: นับว่าแต่ละชื่อขึ้นบนจอกี่ครั้ง (บอสชื่อเดียวกันหลายตัวก็นับแยก)
// ชื่อเดียวกันหลายภาษาคั่นด้วย / เช่น "First Pig / หมูป่าตัวแรก" นับจากชื่อที่เจอเยอะสุด
function countVisibleTexts(texts) {
  const body = (document.body && document.body.innerText) || '';
  const page = body.replace(/\s+/g, ' ').toLowerCase();
  const count = (q) => {
    let n = 0;
    for (let i = page.indexOf(q); i !== -1; i = page.indexOf(q, i + q.length)) n++;
    return n;
  };
  return texts.map((t) => Math.max(0, ...t.toLowerCase().split('/').map((a) => a.trim()).filter(Boolean).map(count)));
}

// { total, byName: [{ name, n }] }
async function bossCounts(tabId) {
  const counts = await evaluate(tabId, `(${countVisibleTexts})(${JSON.stringify(cfg.bossNames)})`);
  const byName = cfg.bossNames.map((name, i) => ({ name, n: counts?.[i] || 0 }));
  return { total: byName.reduce((a, b) => a + b.n, 0), byName };
}

const describeBosses = (byName) =>
  byName.filter((b) => b.n).map((b) => (b.n > 1 ? `${b.name} ×${b.n}` : b.name)).join(', ');

// ลำดับชาแนลถัดไปจากชาแนลปัจจุบัน วนกลับต้นรายการ
function hopOrder(current) {
  const list = cfg.hopList;
  const i = list.findIndex((n) => n > (current ?? 0));
  const start = i === -1 ? 0 : i;
  return [...list.slice(start), ...list.slice(0, start)].filter((n) => n !== current);
}

async function openChannelPanel(tabId) {
  const ch = await evaluate(tabId, `(${findChannelButton})()`);
  if (!ch) throw new Error('หาปุ่ม CH มุมบนขวาไม่เจอ');
  await clickAt(tabId, ch.x, ch.y);
  for (let i = 0; i < 6; i++) {
    await sleep(500);
    const cards = await evaluate(tabId, `(${channelCards})(null)`);
    if (cards?.length) return { current: ch.n, cards };
  }
  throw new Error('กดปุ่ม CH แล้ว แต่หาการ์ดชาแนลไม่เจอ');
}

async function hopNext(tabId, job) {
  job.phase = 'switching';
  job.status = 'กำลังย้ายชาแนล';
  updateBadge(tabId);
  let panel;
  await dismissSystemMenu(tabId);
  try {
    panel = await openChannelPanel(tabId);
  } catch (err) {
    await closeChannelPanel(tabId);
    throw err;
  }
  const current = panel.cards.find((c) => c.isCurrent)?.n ?? panel.current ?? job.channel;
  job.channel = current;
  const byN = new Map(panel.cards.map((c) => [c.n, c]));
  for (const n of hopOrder(current)) {
    const c = byN.get(n);
    if (!c || c.isCurrent || !c.canMove || (cfg.hopSkipPK && c.isPK)) continue;
    const pos = await evaluate(tabId, `(${channelCards})(${n})`);
    if (!pos) continue;
    await clickAt(tabId, pos.x, pos.y);
    // บางชาแนล (เช่น PK) จะมีหน้าต่างให้กดยืนยันอีกครั้ง
    for (let i = 0; i < 5; i++) {
      await sleep(400);
      const ok = await evaluate(tabId, `(${findConfirmButton})()`).catch(() => null);
      if (ok) {
        await clickAt(tabId, ok.x, ok.y);
        break;
      }
    }
    job.channel = n;
    job.hops++;
    return n;
  }
  await closeChannelPanel(tabId);
  throw new Error('ไม่มีชาแนลในรายการที่ย้ายไปได้' + (cfg.hopSkipPK ? ' (ข้าม PK อยู่)' : ''));
}

function setPhase(job, phase, status) {
  job.phase = phase;
  job.phaseStart = Date.now();
  job.status = status;
}

async function hopTick(tabId, job) {
  const sess = sessions.get(tabId);
  if (sess?.hop !== job) return;
  const now = Date.now();
  const left = (secs) => Math.max(0, Math.ceil((job.phaseStart + secs * 1000 - now) / 1000));
  let delay = 500;
  try {
    if (job.phase === 'arriving') {
      if (now - job.phaseStart >= cfg.hopLoadSecs * 1000) {
        setPhase(job, 'searching', 'กำลังหาบอส');
        job.seenMax = new Map();
      }
      else job.status = `ย้ายไปชาแนล ${job.channel} แล้ว รอโหลด ${left(cfg.hopLoadSecs)} วิ`;
    } else if (job.phase === 'searching' || job.phase === 'present') {
      const { total, byName } = await bossCounts(tabId);
      // จำว่าในชาแนลนี้เคยเห็นบอสแต่ละชื่อพร้อมกันมากสุดกี่ตัว ใช้นับจำนวนบอสที่ตาย
      for (const b of byName) job.seenMax.set(b.name, Math.max(job.seenMax.get(b.name) || 0, b.n));
      if (total > 0) {
        if (job.phase !== 'present') setPhase(job, 'present', '');
        job.lastSeen = now;
        job.wantHop = null;
        job.status = `เจอบอส ${total} ตัว ที่ชาแนล ${job.channel ?? '?'}: ${describeBosses(byName)}`;
        if (cfg.hopClickBoss) await clickBoss(tabId, sess, job, byName);
      } else if (job.phase === 'present') {
        const gone = (now - job.lastSeen) / 1000;
        if (gone >= cfg.hopGoneSecs) {
          job.wantHop = cfg.bossNames.length > 1 ? 'บอสตายหมดแล้ว' : 'บอสตายแล้ว';
        } else {
          job.status = `ไม่เห็นบอสแล้ว ${Math.floor(gone)} วิ (ครบ ${cfg.hopGoneSecs} วิ ถือว่าตายหมด)`;
        }
      } else if (now - job.phaseStart >= cfg.hopSearchSecs * 1000) {
        job.wantHop = 'ไม่มีบอสในชาแนลนี้';
      } else {
        job.status = `ชาแนล ${job.channel ?? '?'} ยังไม่เจอบอส รออีก ${left(cfg.hopSearchSecs)} วิ`;
      }
      if (job.wantHop) {
        const busy = rulePause(sess);
        if (busy) {
          job.status = `${job.wantHop} รอให้บอทเสร็จก่อนย้าย (${busy.msg})`;
        } else {
          const why = job.wantHop;
          job.wantHop = null;
          if (job.phase === 'present') {
            let killed = 0;
            for (const n of job.seenMax.values()) killed += n;
            job.kills += killed;
          }
          const n = await hopNext(tabId, job);
          setPhase(job, 'arriving', `${why} ย้ายไปชาแนล ${n}`);
          job.lastBossClick = 0;
          job.errors = 0;
        }
      }
    }
  } catch (err) {
    job.errors++;
    setPhase(job, 'searching', `ย้ายไม่สำเร็จ: ${err?.message || err} จะลองใหม่`);
    job.wantHop = job.wantHop || 'ลองย้ายใหม่';
    delay = 5000;
  }
  if (sessions.get(tabId)?.hop !== job) return;
  updateBadge(tabId);
  job.timer = setTimeout(() => hopTick(tabId, job), delay);
}

// คลิกที่ชื่อบอส ให้ตัวละครเดินไปตี (เลือกตามลำดับชื่อที่ใส่ไว้)
// ระหว่างบอทกำลังขายของ (กฎพักบอท) จะไม่คลิก
async function clickBoss(tabId, sess, job, byName) {
  if (Date.now() - job.lastBossClick < cfg.hopClickSecs * 1000) return;
  const busy = rulePause(sess);
  if (busy) {
    job.status += ` · รอคลิกบอส (${busy.msg})`;
    return;
  }
  for (const b of byName) {
    if (!b.n) continue;
    for (const alias of b.name.split('/').map((a) => a.trim()).filter(Boolean)) {
      const hit = await evaluate(tabId, `(${findTextInPage})(${JSON.stringify(alias)}, false)`).catch(() => null);
      if (!hit?.found) continue;
      await clickAt(tabId, hit.x, hit.y);
      job.lastBossClick = Date.now();
      job.bossClicks++;
      job.status += ` · คลิก ${alias} แล้ว`;
      return;
    }
  }
  job.lastBossClick = Date.now();
}

async function startHop(tabId) {
  await cfgReady;
  await loadCfg();
  if (!cfg.bossNames.length) throw new Error('ใส่ชื่อบอสก่อน');
  if (cfg.hopList.length < 2) throw new Error('ใส่ชาแนลที่จะวนอย่างน้อย 2 ชาแนล เช่น 1-10');
  const sess = await ensureAttached(tabId);
  if (sess.hop) return;
  const ch = await evaluate(tabId, `(${findChannelButton})()`).catch(() => null);
  const job = { phase: 'searching', phaseStart: Date.now(), lastSeen: 0, channel: ch?.n ?? null,
    kills: 0, hops: 0, errors: 0, status: 'กำลังหาบอส', wantHop: null, timer: null, seenMax: new Map(),
    lastBossClick: 0, bossClicks: 0 };
  sess.hop = job;
  startGuard(tabId);
  await updateBadge(tabId);
  hopTick(tabId, job);
}

async function stopHop(tabId) {
  const sess = sessions.get(tabId);
  const job = sess?.hop;
  if (!job) return;
  sess.hop = null;
  clearTimeout(job.timer);
  await detachIfIdle(tabId);
}

// ทดสอบ: เช็กชื่อบอส ปุ่ม CH และการ์ดชาแนล (เปิดหน้าย้ายชาแนลแล้วปิด ไม่ย้ายจริง)
async function testHop(tabId) {
  return withTemporaryAttach(tabId, async () => {
    const out = { boss: null, ch: null, cards: null, error: null };
    if (cfg.bossNames.length) out.boss = (await bossCounts(tabId)).byName;
    try {
      const panel = await openChannelPanel(tabId);
      out.ch = panel.current;
      out.cards = panel.cards;
    } catch (err) {
      out.error = String(err?.message || err);
    }
    await closeChannelPanel(tabId);
    return out;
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
  const h = sess?.hop;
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
    hop: {
      running: !!h,
      phase: h?.phase ?? null,
      channel: h?.channel ?? null,
      kills: h?.kills ?? 0,
      hops: h?.hops ?? 0,
      bossClicks: h?.bossClicks ?? 0,
      status: h?.status ?? null,
    },
    version: { running: RUNNING_VERSION, pending: pendingVersion },
  };
}

async function updateBadge(tabId) {
  const sess = sessions.get(tabId);
  let text = '';
  let color = '#16a34a';
  if (sess?.hop?.phase === 'switching' || sess?.hop?.phase === 'arriving') {
    text = 'CH';
    color = '#7c3aed';
  } else if (sess?.key || sess?.click) {
    const paused = textPause(sess) || sess.key?.status;
    if (paused) {
      text = 'พัก';
      color = '#6b7280';
    } else {
      text = sess.key && sess.click ? 'ALL' : sess.key ? 'ON' : 'CLK';
      if (!sess.key) color = '#b45309';
    }
  } else if (sess?.hop) {
    text = 'BOS';
    color = '#7c3aed';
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
      case 'toggleHop':
        if (sessions.get(tabId)?.hop) await stopHop(tabId);
        else await startHop(tabId);
        return stateOf(tabId);
      case 'testHop':
        return { hopTest: await testHop(tabId) };
      case 'testPause':
        return { pauseTest: await testPause(tabId) };
      default:
        return { error: 'unknown message' };
    }
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ error: String(err?.message || err) }));
  return true;
});
