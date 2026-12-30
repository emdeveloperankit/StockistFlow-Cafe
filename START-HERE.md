# StockistFlow Cafe · Local QR pilot

## Phone par demo

1. ZIP ko laptop par extract karo. Node.js 24 LTS chahiye (https://nodejs.org). App chalane ke liye npm install ya paid plan ki zaroorat nahi hai.
2. Laptop aur phone ek hi trusted private Wi-Fi par rakho. Windows mein START-LAN.bat kholo. Mac/Linux terminal mein project folder se `node server.cjs --lan --open` chalao. Terminal khula rakho. Browser na khule toh terminal ka **Owner (private)** link apne laptop mein kholo. Private link kisi ko mat do.
3. Owner mein table number daalo. QR phone se scan karo. Agar phone se nahi khulta toh laptop ka sahi Wi-Fi IPv4 check karo. VPN ya multiple network adapters hon toh CAFE_IP set karo (Windows PowerShell mein `$env:CAFE_IP="192.168.1.25"` ki jagah apna IP). Phir usi terminal mein `node server.cjs --lan --open` chalao. Network par devices ke beech connectivity honi chahiye. Public network ya port forwarding mat use karo.
4. Sample naam aur test number daal kar scratch karo. Owner mein coupon code, Rs 750 aur ek naya bill ID jaise TEST-01 daalo. Verify karo, phir test payment confirm karo. Customer ka page khud update hoga ya Bill status dabao.
5. Customer private feedback de sakta hai. Google ka real review link sirf actual business ke liye owner ke Settings mein daalo. Demo se real Google reviews mat submit karo. Har rating par review link same hai.
6. Laptop-only demo ke liye START.bat ya `node server.cjs --open` chalao. Is mode mein QR sirf laptop par chalega. Ek time par sirf ek server chalao. Ctrl+C se band karo.

## Google Sheets ko ek baar connect karo

Owner → Settings → CRM Sheet kholein. Us nayi Sheet par edit access chahiye.
1. Extensions → Apps Script. Owner page par **Private Code.gs copy karein** dabao. Code ko nayi Sheet ke blank script mein paste karke save karo. Zip ki raw Code.gs mein key nahi hai.
2. Function **setup** ko Run karo. Apne Google account ki Sheets permission screen check karke allow karo. Agar headers ka error aaye toh CRM Sheet ka naam aur first row check karo. Google Sheet alag hai toh Code.gs mein SHEET_ID ko apni copy ke ID se update karke app restart karo.
3. Deploy → New deployment → Web app → Execute as me → Who has access • Anyone. Deploy karo. Yeh sirf signed data receive karne wala Google endpoint hai. Website deploy nahi hoti. Sheet aur Apps Script private rakho. Public endpoint allow na ho toh CSV export use karo.
4. /exec URL ko Owner → Settings mein paste karo aur Connect dabao. Pending count zero hone par ek sample entry se chaaron tabs verify karo. Kisi ko personal key ya owner URL mat bhejo.
5. Data local SQLite se Google Sheets ki taraf jaata hai. Google par ki hui editing app ko update nahi karti. Queue connection aane par pending customers retry karti hai. Do laptops ko ek hi Sheet se pair mat karo. Sheet mein manual edits ya header changes mat karo. Agar kabhi connection band karna ho toh Google Apps Script deployment archive karo.

## Data aur limits

- Yeh local pilot hai. QR Tally ki jagah local form kholta hai, jisse turant scratch card milta hai. StockistFlow website mein koi change nahi hai. WhatsApp, email, OTP, POS aur paid API band hain.
- Har mobile par IST calendar din mein ek coupon. 24 ghante tak valid. 5, 10, 15 ya 20 percent. Rs 499 minimum bill, max Rs 150 chhoot. Ek bill ID dobara nahi chalegi. Verify se code use nahi hota. Redeem ke baad hi bill count hota hai. Mobile verify nahi hota. Naam aur birthday repeat registration par badal sakte hain. Yeh fraud-proof identity system nahi hai.
- Customers, Coupons, Feedback aur Followups search aur CSV export milte hain. Followups mein aaj ke birthdays aur aakhri payment (ya registration) se 30 din wale contacts dikhte hain. Koi external message nahi jaata. Keyword search sirf apne private feedback mein hai. Public Google reviews import nahi hote.
- Local database aur private keys data/ mein hain. Server stop karke data/ ka encrypted backup rakho. Folder ko public ya shared location mein mat daalo. Purani ZIP ya blank data se existing setup replace mat karo. QR IP badalne par dobara print karna hoga. Local HTTP aur unverified mobile ke chalte demo mein sample data hi rakho. Real deployment se pehle TLS, identity verification, staff roles, retention/deletion process, consent notice aur restore tests chahiye.
- Daily refresh server chalte waqt hota hai. Staff page sirf localhost par hai. Akele trusted laptop par use karo. Laptop ko unattended na chhodo.

## Tests

Node.js 24 aur dev dependencies ke saath `npm ci` aur `npm test` chalao. Tests alag temporary SQLite ka use karte hain. Google runtime test mock hai. qr.cjs bundled QR library hai. Dobara bundle karne ke liye `npx esbuild node_modules/qrcode/lib/index.js --bundle --platform=node --outfile=qr.cjs --minify --legal-comments=inline` chalao.
