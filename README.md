# ArcMarket — Backend Setup & Deployment Guide

Yeh guide tujhe teen cheezein sikhayegi:
1. MongoDB Atlas (free database) set up karna
2. Apne laptop pe local test karna
3. Render pe deploy karna (placement drive ke demo ke liye live link)

---

## Project Structure

```
arcmarket-backend/
├── server.js              # Main Express server
├── package.json
├── .env                   # (tu banayega — real secrets, GitHub pe kabhi push mat karna)
├── .env.example           # (template, isko copy karke .env banao)
├── models/
│   └── User.js            # MongoDB user schema
├── routes/
│   └── auth.js            # /api/register, /api/login, /api/logout, /api/me
├── middleware/
│   └── requireAuth.js     # Login-protected pages/routes
└── public/                # Saara frontend (HTML, CSS, JS, images) yahan hai
    ├── index.html
    ├── log.html
    ├── register.html
    ├── dashboard.html      # sirf login ke baad hi khulega
    ├── profile.html        # sirf login ke baad hi khulega
    ├── security.html       # sirf login ke baad hi khulega
    ├── cart.js
    ├── account.js
    └── css/...
```

---

## Step 1 — MongoDB Atlas (Free Database)

1. https://www.mongodb.com/cloud/atlas/register pe jaake free account banao.
2. "Build a Database" → **M0 Free** tier select karo → koi bhi cloud provider/region choose karo → "Create".
3. **Database Access** (left sidebar) → "Add New Database User" → username/password bana ke yaad rakh lo.
4. **Network Access** (left sidebar) → "Add IP Address" → "Allow Access from Anywhere" (0.0.0.0/0) select karo — isse Render se bhi connect ho payega.
5. "Database" pe wapas jaake **Connect** button dabao → "Drivers" choose karo → connection string copy karo. Yeh aisi dikhegi:
   ```
   mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   ```
6. `<username>` aur `<password>` ko apne real values se replace karo, aur `mongodb.net/` ke baad `arcmarket` daal do (database ka naam), jaise:
   ```
   mongodb+srv://shivam:mypassword@cluster0.xxxxx.mongodb.net/arcmarket?retryWrites=true&w=majority
   ```

---

## Step 2 — Local Setup (apne laptop pe test karne ke liye)

```bash
# 1. Dependencies install karo
npm install

# 2. .env file banao
cp .env.example .env
```

Ab `.env` file kholo aur values bharo:
```
MONGODB_URI=mongodb+srv://shivam:mypassword@cluster0.xxxxx.mongodb.net/arcmarket?retryWrites=true&w=majority
SESSION_SECRET=koi_bhi_lambi_random_string_daal_do
PORT=3000
NODE_ENV=development
```

Random secret banane ke liye terminal me yeh chala sakte ho:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Server chalao:
```bash
npm start
```

Browser me kholo: **http://localhost:3000**

Test karo:
- `register.html` pe jaake ek naya account banao
- Automatically login ho ke `index.html` pe redirect ho jayega
- Koi bhi product ka "ADD TO BAG" try karo — kaam karega (kyunki login hai)
- `dashboard.html` direct URL se khol ke dekho — tera naam/email dikhega
- Sign Out kar ke dubara `dashboard.html` khol ke dekho — login page pe bhej dega

---

## Step 3 — Render pe Deploy karna

1. Apna code GitHub pe push karo (naya repo bana ke):
   ```bash
   git init
   git add .
   git commit -m "ArcMarket with login backend"
   git branch -M main
   git remote add origin https://github.com/<your-username>/arcmarket.git
   git push -u origin main
   ```
   ⚠️ `.env` file **push nahi hogi** (already `.gitignore` me hai) — yeh sahi hai, secrets GitHub pe nahi jaani chahiye.

2. https://render.com pe jaake GitHub se sign in karo.
3. **New +** → **Web Service** → apna `arcmarket` repo select karo.
4. Settings bharo:
   - **Name**: arcmarket (ya jo bhi naam)
   - **Region**: Singapore (India ke sabse paas)
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
5. **Environment Variables** section me add karo:
   - `MONGODB_URI` = apni Atlas connection string
   - `SESSION_SECRET` = apni random secret string
   - `NODE_ENV` = `production`
6. **Create Web Service** dabao. 2-3 minute me deploy ho jayega.
7. Render tujhe ek URL dega jaise `https://arcmarket.onrender.com` — yehi tera live link hai jo placement drive me dikhana hai.

**Note:** Render ka free tier thodi der inactive rehne ke baad "sleep" ho jata hai aur agli request pe uthne me ~30-50 seconds lagte hain. Demo se pehle ek baar link khol ke "jagaa" lena taaki live demo ke time slow na lage.

---

## Kya-Kya Kaam Karta Hai (Feature Summary)

- ✅ Register (naya account, password securely hashed with bcrypt)
- ✅ Login (session-based, 7 din tak yaad rakhta hai)
- ✅ Logout
- ✅ `dashboard.html`, `profile.html`, `security.html` — sirf login ke baad accessible, warna login page pe redirect
- ✅ Add to Cart — login zaroori hai, warna login page pe bhej dega (login ke baad wapas index.html pe aa jayega)
- ✅ Dashboard/Profile/Security navbar me asli logged-in user ka naam, email, initials dikhta hai
- ✅ Sign Out button real session khatam karta hai
- ✅ **Wishlist** — index.html ke har product pe ♡ icon, click karke real wishlist me add/remove hota hai (MongoDB me save)
- ✅ **Orders** — cart dropdown ka "Checkout" button real order banata hai (MongoDB me), dashboard pe turant dikhta hai
- ✅ **Addresses** — dashboard pe "+ Add new" se naya address add, Edit/Remove/Set Default sab real (MongoDB me save)
- ✅ **Arc Points** — har order ke total ka 5% points ke roop me milta hai, dashboard pe real total aur tier (Bronze/Silver/Gold) dikhta hai
- ✅ Dashboard ke saare stats (Total Orders, Total Spent, Wishlist count, Arc Points) ab **real data** se calculate hote hain, hardcoded nahi hain

## Scope Note

- Order status abhi "Processing" hi rehta hai jab tak koi admin panel se manually "Shipped"/"Delivered" na kare — asli logistics/shipping simulate karna is scope se bahar hai (jo bhi status ho, honestly wahi dashboard pe dikhta hai)
- Product catalog database me nahi hai (products index.html me hardcoded hain) — cart/wishlist/orders inhe naam se identify karte hain, jo demo ke liye kaafi hai
- Payment gateway integrate nahi hai — "Checkout" seedha order create kar deta hai bina payment ke (demo purpose)

