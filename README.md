# สำหรับเบบี๋

Angular 21 · จับคู่การ์ด แตะดอกไม้ จำลำดับ คิดเลขไวแบบพิมพ์คำตอบ และจดหมาย ผู้เล่นเริ่มด้วย 5 หัวใจ แพ้เสียหนึ่งดวง เมื่อเหลือ 0 ดวงจึงเห็นคำถามปลายเปิดจากเจ้าของ พิมพ์ตอบแล้วรับ 1 ดวง แต่ละข้อใช้ได้ครั้งเดียว การแก้ข้อความข้อที่ตอบแล้วจะไม่นำข้อเดิมกลับมาถาม เมื่อไม่มีข้อใหม่ ผู้เล่นจะรอจนเจ้าของเพิ่มคำถาม การ push Git ไม่ล้างคำถามหรือคำตอบใน Supabase หน้าเจ้าของเพิ่มคำถาม และอ่านคำตอบกับเวลาเข้าเล่นได้

เกมทั้ง 4 เกมมีด่านแยกกัน ตั้งแต่ 1 ถึง 10 ชนะแล้วปลดล็อกด่านถัดไป แพ้แล้วเล่นด่านเดิม เมื่อถึงด่าน 10 เล่นซ้ำทำคะแนนสูงสุดต่อได้ เกมจับคู่เพิ่มจำนวนคู่ เกมแตะดอกไม้ย้ายช่องเร็วขึ้น เกมจำลำดับต้องจำหลายรอบขึ้น และเกมคิดเลขลดเวลาและเพิ่มโจทย์คูณในด่าน 3 ฐานข้อมูลเก็บด่านแยกจากคะแนน และยังเก็บคะแนน/คำตอบเดิมเมื่อรัน SQL รุ่นนี้

## 1. เปิดดู UI จาก VS Code บน Windows

แตก ZIP แล้วเปิดโฟลเดอร์ `love-note-hearts` ที่มี `package.json` ใน VS Code เปิด Terminal แล้วรัน

```powershell
node .\local-preview\preview.cjs
```

คำสั่งนี้เปิดฟอร์มกรอก Gmail เพื่อเข้าเล่นที่ http://127.0.0.1:4300/ หน้า Admin อยู่ที่ URL เดิมที่เติม `?owner=1` และยืนยันผ่าน Google เพื่อทดสอบการล็อกอินจริง ให้คัดลอก `src/runtime-config.example.json` เป็น `src/runtime-config.json` แล้วใส่ Project URL และ Publishable key ของ Supabase ตามหัวข้อถัดไป

หากอยากลองเกมด้วยข้อมูลทดลองก่อน ให้หยุดโปรแกรมด้วย Ctrl+C แล้วรัน `node .\local-preview\preview.cjs --demo` จากนั้นเปิดหน้าเดิมแล้วกรอก Gmail ตามบทบาทแล้วกด **เข้าสู่ระบบ** โหมดนี้ใช้ตัวอย่างและข้อมูลในเบราว์เซอร์ ไม่ส่งอีเมลหรือเชื่อม Supabase ลองเล่นจนชนะหนึ่งรอบเพื่อดูด่านถัดไป หรือกดยอมแพ้ 5 รอบเพื่อเปิดคำถาม แล้วกลับไปดูคำตอบที่หน้าเจ้าของโดยใช้เบราว์เซอร์เดิม

ชุด preview ใช้ไฟล์ที่ build มาแล้ว จึงไม่โหลด Rollup ของ Windows และไม่อัปเดตอัตโนมัติเมื่อแก้โค้ด หากต้องการพัฒนาแบบแก้แล้วเห็นผลทันที ให้ใช้ Node.js 24 แล้วรัน `npm ci` และ `npm start` ในสภาพแวดล้อมที่ build Angular ได้ เช่น Ubuntu บน WSL ถ้า Windows เครื่องนี้บล็อก Rollup สร้าง `src/runtime-config.json` จากไฟล์ตัวอย่างและใช้ค่า `demo: true` กับ `demoEmails` จากไฟล์ใน `private-setup` สำหรับเดโมที่เปิดจาก localhost เท่านั้น หรือใช้ค่า Supabase จริงตามหัวข้อถัดไป

## 2. ตั้ง Supabase สำหรับใช้งานจริง

1. เปิดโปรเจกต์ Supabase เดิม ไปที่ **SQL Editor → New query** วางทั้งหมดจาก `supabase/setup.sql` แล้วกด Run
2. เปิด New query อีกครั้ง วางและรัน `private-setup/enable-accounts.sql` เพื่อเปิดสิทธิ์ Gmail ทั้งสองตามบทบาทที่กำหนดไว้ ไฟล์นี้ถูกละเว้นโดย Git
3. เปิด **Anonymous Sign-Ins** ใน Supabase สำหรับผู้เล่น จากนั้นตั้ง Google OAuth สำหรับ Admin ตาม [คู่มือ Supabase](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) สร้าง OAuth client แบบ Web application ใน Google Cloud แล้วใส่ **Callback URL ของ Supabase** ใน Authorized redirect URIs ของ Google จากนั้นนำ Client ID กับ Client Secret ไปใส่ใน Google provider ที่ Supabase โดยเก็บ Client Secret ไว้ที่ Supabase เท่านั้น ถ้า Google OAuth ยังอยู่โหมด Testing ให้เพิ่ม Gmail ทั้งสองเป็น Test users
4. ใน **Supabase → Authentication → URL Configuration** ตั้ง **Site URL** เป็นลิงก์ GitHub Pages ของเกม และเพิ่ม URL ที่ใช้ใน **Redirect URLs** สำหรับทดสอบให้เพิ่ม `http://127.0.0.1:4300/` และ `http://127.0.0.1:4300/?owner=1` หากใช้ลิงก์ Admin แยกบนเว็บจริงให้เพิ่ม URL ที่ลงท้าย `?owner=1` ด้วย
5. เปิดให้ Supabase Auth สร้างผู้ใช้ใหม่สำหรับการเข้าเล่นครั้งแรกและการยืนยันบัญชี Admin ผู้เล่นกรอกอีเมลที่กำหนดแล้วกดเข้าสู่ระบบ โดยไม่ต้องใช้รหัสหรืออีเมลยืนยัน ระบบจะใช้ความคืบหน้าผู้เล่นชุดเดิมจากอีเมลที่ตั้งไว้

ผู้ที่รู้ Gmail ผู้เล่นสามารถเข้าแทนและส่งคำตอบในชื่อผู้เล่นได้เนื่องจากทางเข้าใช้การตรวจชื่ออีเมลเท่านั้น ผู้เล่นไม่สามารถอ่านประวัติย้อนหลังหรือแก้คำถาม หน้า Admin ใช้ Google ยืนยันตัวตน และเข้าจากลิงก์ที่ลงท้าย `?owner=1` บัญชี Admin เพิ่มและแก้ไขคำถามได้ ประวัติเดิมแสดงข้อความคำถามที่บันทึกในตอนตอบ

## 3. อัปเดต repo เดิมและสร้าง QR

1. คัดลอกเนื้อหาโฟลเดอร์จาก ZIP ไปทับในโฟลเดอร์ Git เดิมที่มี `package.json` เก็บ `.git` และไฟล์ตั้งค่าในเครื่องไว้ได้ หาก `src/app/questions.ts` เก่ายังอยู่ ให้ลบได้ เพราะเวอร์ชันนี้ใช้คำถามที่เพิ่มจากหน้าเจ้าของ
2. ที่ GitHub repo เดิมไปที่ **Settings → Secrets and variables → Actions → Variables** ตรวจว่า `SUPABASE_URL` และ `SUPABASE_PUBLISHABLE_KEY` ตั้งแล้ว ใช้คีย์ที่ขึ้นต้น `sb_publishable_`
3. เปิด **Settings → Pages** เลือก **GitHub Actions** แล้วรันจาก Terminal ใน repo เดิม

```powershell
git remote -v
git status --short
git add .
git commit -m "Use Gmail sign-in and open-ended questions"
git push
```

ถ้า repo ตั้ง Pages ครั้งแรก ไปที่แท็บ **Actions** แล้วรัน **Publish Angular to GitHub Pages** บน `main` หลังตั้งค่าครบ ตรวจว่า Actions แสดงงานสำเร็จก่อนเปิดเว็บใน Settings → Pages เข้าเป็นเจ้าของเพื่อเพิ่มคำถามอย่างน้อยหนึ่งข้อ แล้วทดลองล็อกอินผู้เล่นบนมือถือ ใช้ลิงก์หน้าเล่นใน Chrome เพื่อดาวน์โหลด QR หรือใช้ QR เดิมของ GitHub Pages หาก URL เดิม
