# Round-07 · แนวทางสร้างและเรนเดอร์

ใช้ Direction-AB เป็นตัวอย่างหน้าตา ใช้ Round-04 สำหรับข้อความ โครงหน้าจอ และสถานะเดิม ใช้ไฟล์ 06 สำหรับรายชื่อและสถานะใหม่ 95–98 ไฟล์ 07 สำหรับชื่อและรหัส และไฟล์ 08 สำหรับกลุ่มไอคอน

## ภาพประกอบ

ภาพสร้างด้วย ImageGen ใช้บิลลี่ท่าสงสัยจาก Round-04 เป็นภาพอ้างอิง ไม่แก้ภาพต้นฉบับ ใช้ลายเส้นหมึกดำ สีแบน ตัวกระดาษครีม ตาเหลืองครึ่งหลับ เส้นใบเสร็จสีเขียวหม่น และใบไม้สีเขียวด้านขวาบน พื้นโปร่งใส ไม่มีตัวอักษร เงา หรือฉากหลัง วางองค์ประกอบให้เห็นชัดเมื่อลดขนาด เก็บขอบใส 24 px รอบตัวภาพ

| ไฟล์ | คำสั่งเฉพาะภาพ |
| --- | --- |
| illus-duplicate.png | Billi holds exactly two identical cream receipts side by side, with the same three green marks. A slightly puzzled expression. No magnifier. |
| illus-over-limit.png | Billi pushes a full mint green piggy bank with both arms. Several golden coins overflow from the top. No magnifier. |
| illus-no-receipt.png | Billi holds a completely empty pale mint picture frame at chest height. No magnifier. |
| illus-not-found.png | Billi holds an open pale blue paper map with a dotted route, looking lost. No text or magnifier. |
| illus-session.png | Billi holds a single oversized golden key and looks calm. Add one small green spark. No padlock, text, or magnifier. |
| illus-offline.png | Billi looks at a disconnected green Wi-Fi glyph marked with a muted coral slash. No magnifier. |
| spot-petty-cash.png | A compact mint green piggy bank and golden coins, square framing, dark ink and flat fills. No text. |
| spot-advance.png | Two simplified cream-colored hands exchanging a mint green banknote, square framing. No text or logos. |

## ไอคอนและ motion

วาดไอคอนเวกเตอร์ 24 × 24 ตามไฟล์ 08 เส้นหมึก currentColor 1.75 px ปลายมน ใช้พื้นวงกลมสีอ่อนตามกลุ่มหมวดหมู่ แยกไอคอนเอกสารและไม่ใช้โลโก้บริการจริงในไอคอนประเภทเอกสาร

เรนเดอร์ด้วย Chromium เปิดจากไฟล์ในเครื่อง ฟอนต์อยู่ในแพ็ก ถ่ายมือถือที่ 390 × 844 CSS px ที่ DPR 2 และเดสก์ท็อปที่ 1440 × 900 ที่ DPR 1 เมื่อเนื้อหายาวกว่าจอให้เก็บภาพแรกและภาพเต็มหน้า วางเฟรม motion จากแอนิเมชัน CSS โดยตรง
