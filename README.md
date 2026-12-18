# Auto Key Presser + Auto Refine

Extension 2 ตัวสำหรับ Microsoft Edge ใช้ช่วยเล่นเกมบนเว็บ

## Auto Key Presser (`extension/`)

- **กดปุ่ม:** กดปุ่มคีย์บอร์ดอัตโนมัติ ค่าเริ่มต้นคือเลข 4
- **คลิกข้อความ:** หาข้อความบนหน้าเว็บ แล้วคลิกให้ตามเวลาที่ตั้งไว้
- **พักให้บอท:** หยุดกดเป็นระยะ หรือหยุดเมื่อเจอคำที่ตั้งไว้ (เพิ่มได้หลายคำ แต่ละคำตั้งเวลาหยุดเองได้ เช่น เจอชื่อบอสแล้วหยุด 5 วิ) บอทในเกมจะได้ทำงาน เช่น ขายของตอนกระเป๋าเต็ม แล้วกลับมากดต่อเอง
- **ล่าบอส:** บอสตายหรือชาแนลไหนไม่มีบอส จะกดปุ่ม CH แล้วย้ายไปชาแนลถัดไปให้เอง (ข้ามชาแนล PK ได้)
- **ใช้ได้ทั้งเกมภาษาไทยและอังกฤษ:** ปุ่ม CH การ์ดชาแนล ปุ่มย้าย และหน้าต่างยืนยัน PK อ่านได้ทั้ง 2 ภาษา ส่วนชื่อบอส/คำที่ให้หยุด ใส่ 2 ภาษาคั่นด้วย `/` เช่น `First Pig / หมูป่าตัวแรก`
- **อัปเดตตัวเอง:** เช็กเวอร์ชันใหม่จาก repo นี้ทุก 1 ชั่วโมง

## Auto Refine (`refine/`)

- กดปุ่ม **Refine** ในหน้าต่าง Craftsman ซ้ำ ๆ จนของถึงระดับที่ตั้งไว้ เช่น +6 หรือ +7
- ถึงเป้าแล้ว เลือกชิ้นต่อไปในกระเป๋าให้เอง จนครบทุกชิ้น (เลือกเฉพาะ Special หรือ Normal ได้)
- อ่านระดับจากป้าย `+N > +M` และเลื่อนหาปุ่ม Refine ที่อยู่ด้านล่างให้เอง
- ถ้ามีหน้าต่างผลลัพธ์เด้งขึ้นมา จะกด OK ให้
- ตอนตีขั้นเสี่ยง (เช่น +6 → +7) จะกดปุ่ม **Refine with level-drop risk** ให้ แต่ถ้าหน้าต่างถามจะตีเกินเป้า จะกด Cancel แล้วหยุด
- ใช้ได้ทั้งเกมภาษาไทยและอังกฤษ (ปุ่ม Refine / ตีบวก, ป้าย Special / พิเศษ, Normal / ธรรมดา) ถ้าปุ่มในเกมเขียนต่างไป ใส่เพิ่มในช่อง "ข้อความบนปุ่มตีบวก" คั่นด้วย `,`
- หยุดเองเมื่อป้าย `Fail = ...` บอกว่าของจะพัง/หาย หรือเมื่อกดปุ่มไม่ได้แล้ว เช่น วัตถุดิบหมด

## ติดตั้ง (ทำครั้งเดียว)

1. เปิด PowerShell โดยคลิกขวาที่ปุ่ม Start แล้วเลือก **Terminal** หรือ **Windows PowerShell**
   จากนั้นวางคำสั่งนี้แล้วกด Enter:
   ```powershell
   Set-ExecutionPolicy Bypass -Scope Process -Force; [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; irm https://raw.githubusercontent.com/jiatanasak-collab/auto-key-presser/main/updater/install.ps1 | iex
   ```
   หรือใช้วิธีดาวน์โหลด [`updater/install.bat`](updater/install.bat) แล้วดับเบิลคลิกก็ได้
2. สคริปต์จะ:
   - โหลด extension ไปไว้ที่ `%LOCALAPPDATA%\AutoKeyPresser\extension`
   - โหลด Auto Refine ไปไว้ที่ `%LOCALAPPDATA%\AutoKeyPresser\refine`
   - ตั้งงานใน Task Scheduler ชื่อ **AutoKeyPresser Updater** ให้เช็กอัปเดตทุก 1 ชั่วโมง
   - เปิดหน้า `edge://extensions` ให้
3. ในหน้า `edge://extensions`:
   - ถ้ามี Auto Key Presser ตัวเก่าอยู่ ให้กด **Remove** ทิ้งก่อน
   - เปิด **Developer mode** และ**ต้องเปิดไว้ตลอด** ถ้าปิด Edge จะปิด extension นี้
   - กด **Load unpacked** แล้วเลือกโฟลเดอร์ `%LOCALAPPDATA%\AutoKeyPresser\extension`
     จากนั้นกด **Load unpacked** อีกครั้ง แล้วเลือก `%LOCALAPPDATA%\AutoKeyPresser\refine`
     (สคริปต์คัดลอก path ไว้ให้แล้ว วางในช่องที่อยู่ของหน้าต่างเลือกโฟลเดอร์ได้เลย)

## การอัปเดตทำงานยังไง

```
แก้โค้ดใน repo นี้ (ต้องเพิ่ม version ใน manifest.json ของโฟลเดอร์ที่แก้ทุกครั้ง)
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
| `refine/` | Auto Refine (Manifest V3) |
| `extension/` | ตัว extension (Manifest V3) ใช้ `chrome.debugger` ส่งการกดและคลิกแบบที่เบราว์เซอร์ถือว่าเป็นของจริง |
| `updater/install.bat` | ตัวติดตั้งสำหรับดับเบิลคลิก จะโหลด `install.ps1` จาก repo นี้มารัน |
| `updater/install.ps1` | ติดตั้งครั้งแรก และสร้างงานใน Task Scheduler |
| `updater/update.ps1` | เช็กและโหลดเวอร์ชันใหม่ |
| `updater/run-hidden.vbs` | ใช้รัน `update.ps1` โดยไม่ให้หน้าต่างดำเด้งขึ้นมา |

## ความปลอดภัย

ใครที่ push เข้า repo นี้ได้ ก็ส่งโค้ดเข้าไปในเบราว์เซอร์ของเครื่องที่ติดตั้งไว้ได้ และ extension นี้มีสิทธิ์ควบคุมหน้าเว็บ อย่าให้คนอื่นมีสิทธิ์แก้ไข repo นี้
