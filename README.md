# Auto Key Presser

Extension สำหรับ Microsoft Edge ใช้ช่วยเล่นเกมบนเว็บ

- **กดปุ่ม:** กดปุ่มคีย์บอร์ดอัตโนมัติ ค่าเริ่มต้นคือเลข 4
- **คลิกข้อความ:** หาข้อความบนหน้าเว็บ แล้วคลิกให้ตามเวลาที่ตั้งไว้
- **พักให้บอท:** หยุดกดเป็นระยะ หรือหยุดเมื่อเจอคำที่ตั้งไว้ (เพิ่มได้หลายคำ แต่ละคำตั้งเวลาหยุดเองได้ เช่น เจอชื่อบอสแล้วหยุด 5 วิ) บอทในเกมจะได้ทำงาน เช่น ขายของตอนกระเป๋าเต็ม แล้วกลับมากดต่อเอง
- **VPN ส่วนตัว:** ส่งเว็บใน Edge ผ่านเซิร์ฟเวอร์ของเราเองบน Fly.io เว็บจะเห็น IP ของเซิร์ฟเวอร์แทน IP จริง
- **อัปเดตตัวเอง:** เช็กเวอร์ชันใหม่จาก repo นี้ทุก 1 ชั่วโมง

## ติดตั้ง (ทำครั้งเดียว)

1. เปิด PowerShell โดยคลิกขวาที่ปุ่ม Start แล้วเลือก **Terminal** หรือ **Windows PowerShell**
   จากนั้นวางคำสั่งนี้แล้วกด Enter:
   ```powershell
   Set-ExecutionPolicy Bypass -Scope Process -Force; [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; irm https://raw.githubusercontent.com/jiatanasak-collab/auto-key-presser/main/updater/install.ps1 | iex
   ```
   หรือใช้วิธีดาวน์โหลด [`updater/install.bat`](updater/install.bat) แล้วดับเบิลคลิกก็ได้
2. สคริปต์จะ:
   - โหลด extension ไปไว้ที่ `%LOCALAPPDATA%\AutoKeyPresser\extension`
   - ตั้งงานใน Task Scheduler ชื่อ **AutoKeyPresser Updater** ให้เช็กอัปเดตทุก 1 ชั่วโมง
   - เปิดหน้า `edge://extensions` ให้
3. ในหน้า `edge://extensions`:
   - ถ้ามี Auto Key Presser ตัวเก่าอยู่ ให้กด **Remove** ทิ้งก่อน
   - เปิด **Developer mode** และ**ต้องเปิดไว้ตลอด** ถ้าปิด Edge จะปิด extension นี้
   - กด **Load unpacked** แล้วเลือกโฟลเดอร์ `%LOCALAPPDATA%\AutoKeyPresser\extension`
     (สคริปต์คัดลอก path ไว้ให้แล้ว วางในช่องที่อยู่ของหน้าต่างเลือกโฟลเดอร์ได้เลย)

## VPN ส่วนตัว (Fly.io)

extension ทำ VPN แบบคุมทั้งเครื่องไม่ได้ แต่ส่งเว็บทั้งหมดใน Edge ผ่าน proxy ของเราเองได้ ผลที่ได้บนเว็บเหมือน VPN
(โปรแกรมอื่นในเครื่องยังใช้เน็ตตรงเหมือนเดิม) การเชื่อมต่อระหว่าง Edge กับเซิร์ฟเวอร์เข้ารหัสด้วย HTTPS และมีรหัสผ่าน คนอื่นใช้แทนไม่ได้

**สร้างเซิร์ฟเวอร์ (ทำครั้งเดียว)**

1. สมัคร [fly.io](https://fly.io/app/sign-up) แล้วผูกบัตรเครดิตที่ [Billing](https://fly.io/dashboard) (Fly ไม่ให้สร้างเซิร์ฟเวอร์ถ้ายังไม่ผูกบัตร)
2. เปิด PowerShell แล้ววางคำสั่งนี้:
   ```powershell
   Set-ExecutionPolicy Bypass -Scope Process -Force; [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; irm https://raw.githubusercontent.com/jiatanasak-collab/auto-key-presser/main/server/deploy.ps1 | iex
   ```
   สคริปต์จะติดตั้ง `flyctl` ให้ล็อกอิน Fly.io (เปิดเบราว์เซอร์ให้) สร้างเซิร์ฟเวอร์ที่สิงคโปร์ ตั้งรหัสผ่านแบบสุ่ม
   แล้วคัดลอก **รหัสเชื่อมต่อ** ไว้ให้ (บันทึกไว้ที่ไฟล์ `akp-vpn.txt` บนหน้าจอ Desktop ด้วย)
   - อยากได้ประเทศอื่น ให้วางคำสั่ง `$env:AKP_REGION = 'nrt'` ก่อน (nrt = ญี่ปุ่น, lax = อเมริกา, fra = เยอรมนี, lhr = อังกฤษ)
3. เปิด extension → แท็บ **VPN** → วางรหัสเชื่อมต่อ → กด **เปิด VPN** จะขึ้น IP ที่เว็บเห็นให้ดู

**ตัวเลือก:** ใช้กับ *ทุกเว็บ* หรือ *เฉพาะเว็บที่เลือก* (ใส่ชื่อเว็บ เช่น `example-game.com` เว็บอื่นใช้เน็ตตรงตามปกติ ประหยัดค่าเน็ตของเซิร์ฟเวอร์)
แท็บ VPN ใช้ proxy ที่ซื้อมาได้ด้วย ใส่แบบ `http://user:pass@host:port` หรือ `host:port:user:pass`

**ค่าใช้จ่าย** (ราคา Fly.io ธ.ค. 2026 เช็กราคาล่าสุดที่ [fly.io/pricing](https://fly.io/pricing/))
- เซิร์ฟเวอร์เล็กสุด (shared-cpu-1x 256MB) ประมาณ 2.2 USD/เดือน ถ้าเปิดทั้งเดือน แต่ตั้งไว้ให้หลับเองตอนไม่มีคนใช้ จ่ายตามเวลาที่ใช้จริง
- ค่าเน็ตขาออก ประมาณ 0.04 USD/GB (เอเชีย) เล่นเกมเว็บทั่วไปใช้ไม่กี่ GB/เดือน ดูวิดีโอผ่าน VPN จะเปลืองกว่ามาก
- IP ของเซิร์ฟเวอร์อาจเปลี่ยนได้เมื่อเซิร์ฟเวอร์รีสตาร์ต

**ลบเซิร์ฟเวอร์ (หยุดจ่ายเงิน):** `flyctl apps destroy ชื่อแอป` (ชื่อแอปอยู่ในไฟล์ `akp-vpn.txt`)

## การอัปเดตทำงานยังไง

```
แก้โค้ดใน repo นี้ (ต้องเพิ่ม version ใน extension/manifest.json ทุกครั้ง)
  → Task Scheduler รันสคริปต์ updater/update.ps1 ทุกชั่วโมง เช็ก version บน GitHub
  → ถ้าใหม่กว่า จะโหลดไฟล์มาทับใน %LOCALAPPDATA%\AutoKeyPresser\extension
  → extension เช็กไฟล์บนเครื่องทุก 5 นาที และทุกครั้งที่เปิดหน้าต่าง extension
  → เจอเวอร์ชันใหม่ ก็รีโหลดตัวเอง
     (ถ้ากำลังกดหรือคลิกอยู่ จะรอจนกดหยุดทุกอย่างก่อน)
```

- **อยากอัปเดตทันที:** รันคำสั่งติดตั้งด้านบนอีกรอบ ระบบจะโหลดเวอร์ชันล่าสุดมาให้ แล้วเปิดหน้าต่าง extension
- **ดูประวัติการอัปเดต:** เปิดไฟล์ `%LOCALAPPDATA%\AutoKeyPresser\update.log`
- **เลิกอัปเดตอัตโนมัติ:** เปิด Task Scheduler แล้วลบงาน **AutoKeyPresser Updater**

## โครงสร้าง repo

| โฟลเดอร์ | เนื้อหา |
|---|---|
| `extension/` | ตัว extension (Manifest V3) ใช้ `chrome.debugger` ส่งการกดและคลิกแบบที่เบราว์เซอร์ถือว่าเป็นของจริง |
| `updater/install.bat` | ตัวติดตั้งสำหรับดับเบิลคลิก จะโหลด `install.ps1` จาก repo นี้มารัน |
| `updater/install.ps1` | ติดตั้งครั้งแรก และสร้างงานใน Task Scheduler |
| `updater/update.ps1` | เช็กและโหลดเวอร์ชันใหม่ |
| `updater/run-hidden.vbs` | ใช้รัน `update.ps1` โดยไม่ให้หน้าต่างดำเด้งขึ้นมา |
| `server/` | เซิร์ฟเวอร์ VPN (HTTPS proxy เขียนด้วย Go) และ `deploy.ps1` สำหรับสร้างบน Fly.io |

## ความปลอดภัย

ใครที่ push เข้า repo นี้ได้ ก็ส่งโค้ดเข้าไปในเบราว์เซอร์ของเครื่องที่ติดตั้งไว้ได้ และ extension นี้มีสิทธิ์ควบคุมหน้าเว็บ อย่าให้คนอื่นมีสิทธิ์แก้ไข repo นี้
