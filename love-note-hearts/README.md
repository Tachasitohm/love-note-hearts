# พักเล่นกับเธอ · เกมหัวใจ

โปรเจกต์ Angular 21 สำหรับผู้เล่นหนึ่งคนและเจ้าของหนึ่งคน ใช้ Supabase เก็บหัวใจ คะแนน คำถาม คำตอบ และประวัติเข้าสู่ระบบ เกมมีจับคู่การ์ด ทายคำถามความรู้ทั่วไป แตะดอกไม้ จำลำดับ และคิดเลขไว เล่นซ้ำได้ทุกเกม

ผู้เล่นเริ่มด้วยหัวใจ 5 ดวง ชนะแล้วหัวใจเท่าเดิม แพ้หรือยอมแพ้เสีย 1 ดวง ถ้าปิดหน้าระหว่างเล่น รอบที่ค้างจะนับแพ้เมื่อเริ่มรอบถัดไป เมื่อหัวใจไม่เต็ม ส่งคำตอบปลายเปิดแล้วได้ 1 ดวง ไม่ต้องมีเฉลย ระบบสุ่มเกมตามกติกาเดิม และหมุนคำถามเติมหัวใจโดยให้ข้อที่ยังไม่เคยตอบมาก่อน เมื่อครบแล้วจะวนจากข้อที่ตอบนานที่สุด

## 1. ตั้งค่า Supabase ครั้งแรก

1. สร้างโปรเจกต์ที่ https://supabase.com/dashboard
2. ใน **SQL Editor** เปิด New query วางทั้งหมดจาก `supabase/setup.sql` แล้วกด Run
3. ใน **Authentication → Users** สร้างผู้ใช้ 2 คนแบบยืนยันอีเมลทันที (Auto Confirm User)
   - ผู้เล่น ใช้อีเมลสมมติสำหรับเกม เช่น `player@example.com` และตั้ง password เป็นวันเดือนปีเกิดของผู้เล่นแบบ **DDMMYYYY พ.ศ. 8 หลัก** โดยไม่เว้นวรรค ผู้เล่นกรอกแค่วันเกิดในหน้าจอเกม
   - เจ้าของ ใช้อีเมลของคุณกับรหัสผ่านยาวที่ตั้งเอง หน้านี้อ่านคำตอบย้อนหลังได้ จึงไม่ใช้วันเกิดอย่างเดียวเป็นรหัสผ่าน
4. คัดลอก User UID ของทั้งสองบัญชี ใช้รัน SQL ด้านล่าง โดยแทนค่า UUID ให้ตรงกับบัญชีจริง

```sql
insert into arcade_private.members (user_id, role) values
  ('PLAYER-USER-UUID', 'player'),
  ('OWNER-USER-UUID', 'owner');
```

5. ใน **Authentication settings** ปิด **Allow new users to sign up** เพื่อให้ใช้บัญชีที่สร้างไว้ ส่วนอีเมลสมมติของผู้เล่นเป็นค่าที่ Angular ใช้ส่งเข้า Supabase จึงจะมองเห็นได้จากหน้าเว็บ
6. คัดลอก **Project URL** และ **Publishable key** จากหน้า Connect หรือ **Settings → API Keys** ใช้เฉพาะคีย์ที่ขึ้นต้น `sb_publishable_` เก็บรหัสผ่าน วันเกิด และคีย์ secret ไว้นอก Git

## 2. เปิดในเครื่อง Windows

ติดตั้ง [Git for Windows](https://git-scm.com/downloads/win) และ [Node.js 24](https://nodejs.org/) แล้วเปิดโฟลเดอร์ที่แตก ZIP ใน VS Code ใช้ PowerShell รันตามนี้

```powershell
Copy-Item src/runtime-config.example.json src/runtime-config.json
```

เปิด `src/runtime-config.json` แล้วใส่ Project URL, Publishable key และอีเมลผู้เล่นจริง จากนั้นรัน

```powershell
npm ci
npm start
```

เปิด http://localhost:4200 กด **สำหรับเจ้าของเว็บ** แล้วเข้าสู่ระบบเพื่อเพิ่มคำถามปลายเปิดอย่างน้อยหนึ่งข้อก่อนส่งลิงก์ให้ผู้เล่น จากนั้นออกจากระบบและลองเข้าด้วยวันเกิด ผู้เล่นที่ใช้วันเกิดร่วมกันในหลายเครื่องจะใช้หัวใจ คะแนน และประวัติชุดเดียวกัน

## 3. เผยแพร่บน GitHub Pages

1. สร้าง repo ว่างบน GitHub เช่น `love-note-hearts` เลือก Public หากใช้ GitHub Free ปล่อยให้ GitHub สร้างเป็น repo ว่างโดยไม่เลือก README หรือ .gitignore
2. ตั้งค่า **Settings → Secrets and variables → Actions → Variables** แล้วเพิ่มตัวแปร 3 ตัว

   | ชื่อตัวแปร | ค่า |
   | --- | --- |
   | `SUPABASE_URL` | Project URL |
   | `SUPABASE_PUBLISHABLE_KEY` | Publishable key ขึ้นต้นด้วย `sb_publishable_` |
   | `ARCADE_PLAYER_EMAIL` | อีเมลสมมติของบัญชีผู้เล่น |

3. ในเทอร์มินัลของ VS Code ที่เปิดโฟลเดอร์โปรเจกต์ ใช้คำสั่งนี้และเปลี่ยนชื่อผู้ใช้ GitHub ให้ตรงกับของคุณ ถ้า Git ขอชื่อและอีเมลก่อน commit ให้ตั้งด้วย `git config user.name "ชื่อของคุณ"` และ `git config user.email "อีเมลของคุณ"` เมื่อ Git Credential Manager เปิดหน้าลงชื่อเข้าใช้ ให้ลงชื่อในบัญชี GitHub ของคุณ

```powershell
git init -b main
git add .
git commit -m "Initial Angular arcade"
git remote add origin https://github.com/YOUR-USERNAME/love-note-hearts.git
git push -u origin main
```

4. ใน repo ไปที่ **Settings → Pages → Build and deployment → Source** เลือก **GitHub Actions** จากนั้นในแท็บ **Actions** เลือก **Publish Angular to GitHub Pages** กด **Run workflow** บน branch `main` หากเปิด Pages หลัง push ครั้งแรก
5. เมื่อ workflow สำเร็จ เปิดลิงก์ใน **Settings → Pages** เช่น `https://YOUR-USERNAME.github.io/love-note-hearts/` ทดสอบด้วยมือถือ แล้วสร้าง QR จาก URL นี้ เว็บเล่นได้ผ่าน GitHub Pages และ Supabase แม้ปิดคอม QR ของเว็บ ChatGPT Sites เก่ายังชี้ไปที่เว็บเก่า

## 4. อัปเดต

- เพิ่มคำถามเติมหัวใจผ่านหน้าเจ้าของได้ทันที ข้อมูลบันทึกใน Supabase โดยไม่ต้อง push หรือ build
- คำถามเกมทายความรู้ทั่วไปอยู่ใน `src/app/questions.ts` จดหมายอยู่ใน `src/app/letter.ts` หน้าตาอยู่ใน `src/styles.css`
- เมื่อแก้โค้ด ให้รันคำสั่งด้านล่าง GitHub Actions จะติดตั้ง dependency, build และเผยแพร่ให้ จากนั้นตรวจสถานะในแท็บ Actions ใช้ QR ใบเดิมได้ถ้า URL ไม่เปลี่ยน

```powershell
git add .
git commit -m "Update arcade"
git push
```

หน้าเจ้าของอ่านคำตอบและประวัติเข้าสู่เว็บสำเร็จได้ครั้งละ 100 รายการต่อประเภท เวลาที่แสดงขึ้นกับเขตเวลาของเครื่องที่เปิดดู ระบบใช้สิทธิ์ในฐานข้อมูลแยกผู้เล่นออกจากเจ้าของ คะแนนมาจากเกมในเบราว์เซอร์ จึงเหมาะกับการเล่นกันเองและไม่มีระบบต้านโกงสำหรับการแข่งขัน วันเกิดเป็นรหัสที่คนรู้จักอาจเดาได้ หากเปลี่ยนใจ สามารถเปลี่ยนรหัสผู้เล่นผ่าน Supabase ได้
