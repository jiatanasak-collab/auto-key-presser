// Auto Refine — background service worker
//
// กดปุ่ม Refine ในหน้าต่าง Craftsman ซ้ำ ๆ จนของที่เลือกไว้ถึงระดับเป้าหมาย
// อ่านระดับปัจจุบันจากป้าย "+N > +M" ใต้ชื่อของ
// การกดส่งผ่าน chrome.debugger จึงเป็นการคลิกจริง (isTrusted = true)

const DEFAULTS = {
  target: 7,             // ตีถึง +N แล้วหยุด
  buttonText: 'Refine, ตีบวก',  // ข้อความบนปุ่มตีบวก หลายแบบคั่นด้วย , (เกมภาษาไทย/อังกฤษ)
  delaySecs: 1.5,        // รอหลังผลออก ก่อนกดครั้งถัดไป
  stopIfRisk: true,      // หยุดถ้าป้าย "Fail = ..." บอกว่าของจะพัง/หาย
  autoNext: true,        // ถึงเป้าแล้ว เลือกของชิ้นถัดไปในกระเป๋าให้เอง
  kind: '',              // เลือกเฉพาะป้ายนี้ (Special / Normal) ว่าง = ทุกชิ้น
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
  // ใช้ได้ทั้งเกมภาษาไทยและอังกฤษ: เติมคำมาตรฐานให้เสมอ
  s.buttonTexts = [...new Set([...s.buttonText.split(/[,/]/), 'Refine', 'ตีบวก'].map((t) => t.trim()).filter(Boolean))];
  s.delaySecs = clamp(num(s.delaySecs, DEFAULTS.delaySecs), 0, 60);
  s.stopIfRisk = !!s.stopIfRisk;
  s.autoNext = !!s.autoNext;
  s.kind = String(s.kind || '').trim().toLowerCase();
  return s;
}

/* ---------- ฟังก์ชันที่ส่งไปรันในหน้าเว็บ (ห้ามอ้างตัวแปรนอกฟังก์ชัน) ----------
 * ทุกฟังก์ชันค้นทั้งหน้าหลักและ iframe ที่อยู่โดเมนเดียวกัน (ตำแหน่งคลิกแปลงเป็นพิกัดหน้าหลักให้แล้ว)
 */

// ใช้ร่วมกัน: ส่งเป็นข้อความแล้วประกอบในหน้าเว็บ
const PAGE_HELPERS = `
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const letters = (s) => norm(String(s || '').replace(/[^\\p{L}\\p{M}\\p{N}+\\s]/gu, ' ')).toLowerCase();
  const frames = [];
  let crossOrigin = 0;
  (function walk(doc, ox, oy) {
    frames.push({ doc, ox, oy });
    for (const f of doc.querySelectorAll('iframe,frame')) {
      try {
        const d = f.contentDocument;
        if (!d || !d.body) { crossOrigin++; continue; }
        const r = f.getBoundingClientRect();
        walk(d, ox + r.left + f.clientLeft, oy + r.top + f.clientTop);
      } catch (e) { crossOrigin++; }
    }
  })(document, 0, 0);
  const offsetOf = (el) => frames.find((f) => f.doc === el.ownerDocument) || frames[0];
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) !== 0;
  };
  const all = [];
  for (const f of frames) for (const el of f.doc.body.querySelectorAll('*')) if (!/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) all.push(el);
  const deepest = (els) => els.filter((e) => !els.some((o) => o !== e && e.contains(o)));
  const clickable = (el) => el.closest('button,[role="button"],a,[onclick]') || el;
  // ตำแหน่งกลางปุ่มในพิกัดหน้าหลัก + เช็กว่ามีอะไรบังไหม
  const pointOf = (el) => {
    const r = el.getBoundingClientRect();
    const f = offsetOf(el);
    const lx = r.left + r.width / 2, ly = r.top + r.height / 2;
    const top = el.ownerDocument.elementFromPoint(lx, ly);
    const view = el.ownerDocument.defaultView;
    return {
      x: f.ox + lx, y: f.oy + ly,
      covered: !!top && !(el === top || el.contains(top) || top.contains(el)),
      inView: ly >= 0 && ly <= view.innerHeight && lx >= 0 && lx <= view.innerWidth,
    };
  };
`;

// อ่านหน้าต่างตีบวก: ระดับตอนนี้, ป้าย Fail, ปุ่ม Refine
function readRefinePanel(buttonText, scroll) {
  /*HELPERS*/
  // ระดับ: "+0 > +1" ลูกศรอาจเป็นรูป จึงยอมให้มีอะไรคั่นก็ได้ แต่ต้องเป็น +N ตามด้วย +(N+1)
  let level = null;
  let next = null;
  const LV = /^\+(\d+)[^\d+]{0,6}\+(\d+)/;
  const lvCands = deepest(all.filter((el) => {
    const m = LV.exec(norm(el.innerText));
    return m && Number(m[2]) === Number(m[1]) + 1 && vis(el);
  }));
  if (lvCands[0]) {
    const m = LV.exec(norm(lvCands[0].innerText));
    level = Number(m[1]);
    next = Number(m[2]);
  }

  // ไทย/อังกฤษ: "Fail = item kept" / "ล้มเหลว = ไอเทมคงอยู่" / "หากล้มเหลว: ..."
  const FT = /^(fail|failure|failing|if (it )?fails|on fail|(ถ้า|หาก|เมื่อ)?(ตี)?(ล้มเหลว|พลาด|ไม่สำเร็จ|ไม่ติด))(?![a-z]).{0,70}$/i;
  const ft = deepest(all.filter((el) => FT.test(norm(el.innerText)) && /[=:]/.test(el.innerText) && vis(el)))[0];
  const failTag = ft ? norm(ft.innerText) : null;

  // ปุ่ม Refine: ข้อความ (ตัดไอคอนออก) ตรงกับที่ตั้งไว้ เลือกอันที่ใหญ่สุด (ปุ่มใหญ่ ไม่ใช่แท็บด้านบน)
  const qs = [].concat(buttonText).map(letters);
  const labels = deepest(all.filter((el) => qs.includes(letters(el.innerText)) && vis(el)));
  let best = null;
  for (const l of labels) {
    const btn = clickable(l);
    const r = btn.getBoundingClientRect();
    const tabish = !!btn.closest('[role="tab"],[role="tablist"]');
    const score = r.width * r.height * (tabish ? 0.01 : 1);
    if (!best || score > best.score) best = { btn, score };
  }
  let button = null;
  if (best) {
    const b = best.btn;
    if (scroll) b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const cs = b.ownerDocument.defaultView.getComputedStyle(b);
    const disabled = b.disabled === true || b.getAttribute('aria-disabled') === 'true' ||
      cs.pointerEvents === 'none' || cs.cursor === 'not-allowed';
    button = { ...pointOf(b), disabled, candidates: labels.length };
  }

  const text = frames.map((f) => f.doc.body.innerText).join('|');
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;

  // ข้อมูลช่วยหาสาเหตุ ตอนกดทดสอบ
  const debug = {
    frames: frames.length, crossOrigin,
    refineTexts: [...new Set(deepest(all.filter((el) => /refine|ตีบวก/i.test(el.innerText || '') && norm(el.innerText).length < 30 && vis(el))).map((el) => norm(el.innerText)))].slice(0, 6),
    plusTexts: [...new Set(deepest(all.filter((el) => /^\+\d+/.test(norm(el.innerText)) && norm(el.innerText).length < 30 && vis(el))).map((el) => norm(el.innerText)))].slice(0, 6),
  };
  return { level, next, failTag, button, hash, debug };
}

// ช่องของในกระเป๋า: หาจากป้าย Special / Normal ใต้รูปของแต่ละช่อง
// index = null -> คืนรายการช่อง / index = n -> เลื่อนไปช่อง n แล้วคืนตำแหน่งให้คลิก
function bagCells(index) {
  /*HELPERS*/
  const TAG = /^(special|normal|rare|epic|unique|legend\w*|mythic\w*|common|uncommon|ธรรมดา|ปกติ|ทั่วไป|พิเศษ|หายาก|ตำนาน|มหากาพย์|ยูนีค|เอพิค|แรร์)$/i;
  const tags = deepest(all.filter((el) => TAG.test(norm(el.innerText)) && vis(el)));
  const cells = [];
  for (const t of tags) {
    let cell = t.parentElement;
    // ขึ้นไปจนเจอกล่องที่มีป้ายแค่อันเดียว (กล่องของช่องนั้น)
    while (cell && cell.parentElement) {
      const up = cell.parentElement;
      const n = tags.filter((o) => up.contains(o)).length;
      if (n > 1) break;
      cell = up;
    }
    if (!cell || cells.some((c) => c.cell === cell)) continue;
    const m = /\+(\d+)/.exec(norm(cell.innerText));
    cells.push({ cell, level: m ? Number(m[1]) : 0, kind: norm(t.innerText) });
  }
  if (index == null) return cells.map(({ level, kind }, i) => ({ i, level, kind }));
  const c = cells[index];
  if (!c) return null;
  c.cell.scrollIntoView({ block: 'center', behavior: 'instant' });
  return pointOf(clickable(c.cell));
}

// ปุ่มปิดหน้าต่างผลลัพธ์ที่อาจเด้งขึ้นหลังตีบวก (เลือกเฉพาะปุ่มที่อยู่บนสุด)
function findResultButton() {
  /*HELPERS*/
  const OK = /^(ok|okay|confirm|close|continue|got it|ตกลง|ยืนยัน|ปิด|ต่อไป|ถัดไป|รับทราบ)$/i;
  const hits = deepest(all.filter((el) => OK.test(letters(el.innerText)) && vis(el)));
  for (const el of hits.reverse()) {
    const p = pointOf(clickable(el));
    if (!p.covered && p.inView) return p;
  }
  return null;
}

// หน้าต่างยืนยันที่เด้งขึ้นหลังกด Refine (เช่น +6 → +7: "Refine with level-drop risk")
// คืนตำแหน่งปุ่มยืนยัน ปุ่มยกเลิก และระดับ +a → +b ที่เขียนในหน้าต่าง
function findRiskConfirm(mainText) {
  /*HELPERS*/
  const mains = [].concat(mainText).map(letters);
  // อังกฤษ: "Refine with level-drop risk" / ไทย: "ตีบวก (เสี่ยงลดระดับ)", "ยืนยันการตีบวก" ...
  const OK = /^(refine .+|confirm.*|yes.*|proceed.*|continue.*|accept.*|ยืนยัน.*|ตกลง.*|ยอมรับ.*|ตีบวก.+|ตีต่อ.*|เสริม.+|อัปเกรด.+|อัพเกรด.+)$/;
  const CANCEL = /^(cancel|no|back|ยกเลิก|ไม่|ไม่ใช่|ไม่ตี|ย้อนกลับ)$/;
  const oks = deepest(all.filter((el) => {
    const t = letters(el.innerText);
    return !mains.includes(t) && OK.test(t) && vis(el) && !el.closest('[role="tab"],[role="tablist"]');
  }));
  for (const el of oks.reverse()) {
    const btn = clickable(el);
    const p = pointOf(btn);
    if (p.covered || !p.inView) continue;
    // กล่องของหน้าต่างนี้ = ตัวแม่ที่มีทั้งปุ่มยกเลิก และระดับ +a → +b
    // ต้องเห็นระดับในหน้าต่าง ถึงจะถือว่าเป็นหน้าต่างยืนยันตีบวกจริง (กันกดแท็บ "Refine G")
    const LVL = /\+(\d+)\s*(?:to|→|->|>|›|»|➜|⇒|ไป|เป็น|สู่|ขึ้น|ขึ้นเป็น)?\s*\+(\d+)/i;
    let box = btn.parentElement;
    let cancel = null;
    let m = null;
    while (box && box !== box.ownerDocument.body) {
      if (!cancel) cancel = deepest([...box.querySelectorAll('*')].filter((x) => CANCEL.test(letters(x.innerText)) && vis(x)))[0];
      if (cancel) {
        m = LVL.exec(norm(box.innerText));
        if (m) break;
      }
      box = box.parentElement;
    }
    if (!cancel || !m || Number(m[2]) !== Number(m[1]) + 1) continue;
    return {
      ok: p, cancel: pointOf(clickable(cancel)),
      from: m ? Number(m[1]) : null, to: m ? Number(m[2]) : null,
      label: norm(el.innerText),
    };
  }
  return null;
}

const pageFn = (fn) => fn.toString().replace('/*HELPERS*/', PAGE_HELPERS);

/* ---------- debugger ---------- */

async function evaluate(tabId, expression) {
  const res = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'evaluate failed');
  return res.result.value;
}

const read = (tabId, cfg, scroll = false) =>
  evaluate(tabId, `(${pageFn(readRefinePanel)})(${JSON.stringify(cfg.buttonTexts)}, ${scroll})`);
const resultButton = (tabId) => evaluate(tabId, `(${pageFn(findResultButton)})()`);
const riskConfirm = (tabId, cfg) => evaluate(tabId, `(${pageFn(findRiskConfirm)})(${JSON.stringify(cfg.buttonTexts)})`);
const listCells = (tabId) => evaluate(tabId, `(${pageFn(bagCells)})(null)`);
const cellPoint = (tabId, i) => evaluate(tabId, `(${pageFn(bagCells)})(${i})`);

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
  if (/kept|keep|not lost|safe|remain|ไม่หาย|ไม่สูญหาย|คงเดิม|คงอยู่|ไม่พัง|ไม่แตก|ไม่ถูกทำลาย|ปลอดภัย/.test(t)) return false;
  return /destroy|lost|break|broken|vanish|disappear|พัง|หาย|แตก|สลาย|ทำลาย/.test(t);
}

// ป้ายของในกระเป๋า ไทย/อังกฤษ ให้เป็นค่าเดียวกัน
function kindKey(k) {
  const t = String(k || '').trim().toLowerCase();
  if (/^(special|พิเศษ)$/.test(t)) return 'special';
  if (/^(normal|common|ธรรมดา|ปกติ|ทั่วไป)$/.test(t)) return 'normal';
  return t;
}

// เลือกของชิ้นถัดไปที่ยังไม่ถึงเป้า คืน true ถ้าเลือกได้
async function pickNext(tabId, job, cfg, why) {
  const cells = (await listCells(tabId)) || [];
  const kindOk = (c) => !cfg.kind || kindKey(c.kind) === kindKey(cfg.kind);
  const cands = cells.filter((c) => c.level < cfg.target && !job.skip.has(c.i) && kindOk(c));
  if (!cands.length) {
    const left = cells.filter((c) => c.level < cfg.target && kindOk(c)).length;
    finish(tabId, job, cells.length
      ? `เสร็จหมดแล้ว! ตีถึง +${cfg.target} ไป ${job.items} ชิ้น` + (left ? ` (ข้าม ${left} ชิ้น)` : '')
      : 'หาช่องของในกระเป๋าไม่เจอ (ป้าย Special / Normal หรือ พิเศษ / ธรรมดา)', cells.length > 0);
    return false;
  }
  const c = cands[0];
  // เลือกช่องเดิมซ้ำโดยไม่ได้ตีเลย แปลว่าเลือกไม่ติด ให้ข้ามช่องนี้
  if (job.lastPick === c.i && job.attemptsAtPick === job.attempts) {
    job.pickRepeat = (job.pickRepeat || 0) + 1;
    if (job.pickRepeat >= 3) {
      job.skip.add(c.i);
      job.pickRepeat = 0;
      return pickNext(tabId, job, cfg, why);
    }
  } else {
    job.pickRepeat = 0;
  }
  job.lastPick = c.i;
  job.attemptsAtPick = job.attempts;
  const pos = await cellPoint(tabId, c.i);
  if (!pos) {
    job.skip.add(c.i);
    return pickNext(tabId, job, cfg, why);
  }
  await clickAt(tabId, pos.x, pos.y);
  job.status = `${why} → เลือกชิ้นถัดไป (ช่องที่ ${c.i + 1}, +${c.level})`;
  return true;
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

    if (info.level == null && cfg.autoNext && job.misses === 0 && job.attempts === 0 && job.items === 0) {
      job.misses++;
      if (await pickNext(tabId, job, cfg, 'ยังไม่ได้เลือกของ')) job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (info.level == null) {
      job.misses++;
      job.status = 'หาระดับของ (+N > +M) ไม่เจอ เลือกของในหน้าต่าง Craftsman ก่อน';
      if (job.misses >= 5) return finish(tabId, job, job.status);
      job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (info.level >= cfg.target) {
      if (!cfg.autoNext) return finish(tabId, job, `สำเร็จ! ของถึง +${info.level} แล้ว (เป้าหมาย +${cfg.target})`, true);
      if (job.attempts > job.attemptsAtPick) job.items++;
      job.attemptsAtPick = job.attempts;
      if (await pickNext(tabId, job, cfg, `ชิ้นนี้ถึง +${info.level} แล้ว`)) job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (cfg.stopIfRisk && riskyFail(info.failTag)) {
      if (!cfg.autoNext) return finish(tabId, job, `หยุดก่อน: ระดับ +${info.level} ถ้าพลาดของอาจพัง (${info.failTag})`);
      if (job.lastPick != null) job.skip.add(job.lastPick);
      if (await pickNext(tabId, job, cfg, `ข้ามชิ้นนี้ที่ +${info.level} (ถ้าพลาดอาจพัง)`)) job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (!info.button) {
      job.misses++;
      job.status = `หาปุ่ม "${cfg.buttonText}" ไม่เจอ`;
      if (job.misses >= 5) return finish(tabId, job, job.status);
      job.timer = setTimeout(() => loop(tabId, job), 1000);
      return;
    }
    if (info.button.covered) {
      // มีหน้าต่างยืนยันค้างอยู่ (ไม่ได้มาจากการกดรอบนี้) -> กดยกเลิกเพื่อความปลอดภัย
      const cf = await riskConfirm(tabId, cfg).catch(() => null);
      if (cf) {
        await clickAt(tabId, cf.cancel.x, cf.cancel.y);
        job.timer = setTimeout(() => loop(tabId, job), 600);
        return;
      }
      // มีหน้าต่างผลลัพธ์บังอยู่ ลองกดปิด
      const ok = await resultButton(tabId);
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
    let t0 = Date.now();
    let baseHash = before.hash;
    let confirmed = false;
    while (Date.now() - t0 < 8000) {
      await sleep(300);
      if (sessions.get(tabId) !== job) return;
      // หน้าต่างยืนยัน (เช่น ตี +6 → +7 มีความเสี่ยงระดับตก) -> กดยืนยัน ถ้าไม่เกินเป้า
      if (!confirmed) {
        const cf = await riskConfirm(tabId, cfg).catch(() => null);
        if (cf) {
          const to = cf.to ?? before.level + 1;
          const from = cf.from ?? before.level;
          if (to > cfg.target || from !== before.level) {
            await clickAt(tabId, cf.cancel.x, cf.cancel.y);
            job.attempts--;
            return finish(tabId, job, `กดยกเลิกให้แล้ว: หน้าต่างถามจะตี +${from} → +${to} ซึ่งเกินเป้า +${cfg.target}`);
          }
          await clickAt(tabId, cf.ok.x, cf.ok.y);
          confirmed = true;
          job.confirms = (job.confirms || 0) + 1;
          job.status = `กด "${cf.label}" แล้ว กำลังตี +${from} → +${to}`;
          await sleep(300);
          const base = await read(tabId, cfg).catch(() => null);
          if (base) baseHash = base.hash;
          t0 = Date.now();
          changed = false;
          continue;
        }
      }
      const ok = await resultButton(tabId).catch(() => null);
      if (ok) {
        await clickAt(tabId, ok.x, ok.y);
        changed = true;
        await sleep(300);
      }
      after = await read(tabId, cfg).catch(() => null);
      if (!after) continue;
      if (after.level != null && after.level !== before.level) break;
      if (after.hash !== baseHash) changed = true;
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
    items: 0, skip: new Set(), lastPick: null, attemptsAtPick: 0,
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
    const cells = (await listCells(tabId)) || [];
    return { ...info, risky: riskyFail(info.failTag), buttonText: cfg.buttonText, cells };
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
      history: job.history, status: job.status, done: job.done, ok: job.ok, items: job.items,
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
