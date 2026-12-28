# ArcMarket — Full-Stack Luxury E-Commerce Platform

Role-based e-commerce web app built with **Node.js, Express, MongoDB (Mongoose), and Vanilla HTML/CSS/JS** with separate **Customer**, **Employee**, and **Admin** panels, **Google & GitHub OAuth 2.0**, and **Forgot/Reset Password**.

---

## Project Structure

```
arcmarket/
├── server.js                  # Express entry point, RBAC page guards, security headers
├── package.json
├── .gitignore                 # Excludes .env, *.env, node_modules/
├── .env.example               # Template for all env variables
├── data/
│   └── seedProducts.js        # Initial catalog synced with storefront HTML cards
├── scripts/
│   └── seed.js                # npm run seed (catalog + optional Admin/Employee setup)
├── middleware/
│   ├── requireAuth.js         # Session & role-based guards (customer / employee / admin)
│   └── rateLimit.js           # In-memory rate limiter for auth endpoints
├── models/
│   ├── User.js                # Roles, OAuth IDs, reset tokens, wishlist, addresses, 2FA prefs
│   ├── Product.js             # MongoDB catalog (server-side price & stock verification)
│   └── Order.js               # Orders with 6-stage lifecycle & status history
├── utils/
│   ├── activity.js            # Activity log, session regeneration & revocation
│   └── mailer.js              # Optional SMTP mailer (nodemailer) for reset emails
├── routes/
│   ├── auth.js                # /api/register, /api/login, /api/logout, /api/forgot-password, /api/reset-password, /api/me
│   ├── oauth.js               # /auth/google, /auth/github + callbacks + /api/oauth/status
│   ├── account.js             # Wishlist, Orders (server-verified pricing/stock), Addresses
│   ├── security.js            # Security score, password update, 2FA prefs, active sessions
│   ├── employee.js            # /api/employee/* (orders, stock, read-only customers)
│   └── admin.js               # /api/admin/* (revenue, user/role CRUD, product CRUD, orders)
└── public/
    ├── index.html             # Luxury storefront home
    ├── new.html               # New Arrivals catalog
    ├── log.html               # Sign In (Email/Password + Google + GitHub + Forgot Password)
    ├── register.html          # Customer Sign Up (+ Google + GitHub)
    ├── forgot-password.html   # Request password reset link
    ├── reset-password.html    # Set new password from token
    ├── dashboard.html         # Customer Panel (customer only)
    ├── employee.html          # Employee Operations Panel (employee & admin)
    ├── admin.html             # Admin Control Panel (admin only)
    ├── profile.html           # Shared Profile editor (all roles)
    ├── security.html          # Shared Security & Sessions manager (all roles)
    ├── utils.js               # Shared XSS escaping, safe redirect & formatting helpers
    ├── account.js, cart.js, dashboard.js, security.js, employee.js, admin.js
    └── css/
```

---

## Quick Local Setup

```bash
npm install
cp .env.example .env
# Fill in MONGODB_URI, SESSION_SECRET, BASE_URL in .env
npm run seed    # Syncs products and creates Admin/Employee if env vars are set
npm start       # http://localhost:3000
```

> **Note:** `server.js` also auto-seeds the product catalog idempotently on MongoDB connection, so storefront checkout works immediately.

---

## Separate Role Panels

| Role | Panel URL | Capabilities |
|---|---|---|
| **Customer** | `/dashboard.html` | Orders, 5-stage tracking, wishlist, saved addresses, Arc Points (Bronze/Silver/Gold), profile & security |
| **Employee** | `/employee.html` | Order fulfillment queue (status updates), low-stock alerts, inventory stock management, read-only customer directory |
| **Admin** | `/admin.html` | Revenue & store analytics, create/suspend users, promote/demote roles (`customer` / `employee` / `admin`), full Product CRUD, all orders |

Public signup (`/api/register`) **always** assigns `role: "customer"`. Create staff accounts via:
1. Setting `ADMIN_EMAIL` / `ADMIN_PASSWORD` (and optionally `EMPLOYEE_EMAIL` / `EMPLOYEE_PASSWORD`) in `.env` and running `npm run seed`, **or**
2. Logging in as Admin → **Admin Panel → + Add Staff / User** or changing any user's role in **Users & Roles**.

---

## Activating Google & GitHub OAuth

Both buttons on `log.html` and `register.html` are wired to real server-side OAuth 2.0 routes with CSRF `state` verification. Add these environment variables in `.env` (or Render → Environment):

### Google OAuth
1. Open [Google Cloud Console Credentials](https://console.cloud.google.com/apis/credentials) → **Create OAuth 2.0 Client ID** (Web application).
2. Add Authorized Redirect URI:
   - Local: `http://localhost:3000/auth/google/callback`
   - Production: `https://your-app.onrender.com/auth/google/callback`
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### GitHub OAuth
1. Open **GitHub Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set Authorization callback URL:
   - Local: `http://localhost:3000/auth/github/callback`
   - Production: `https://your-app.onrender.com/auth/github/callback`
3. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

---

## Forgot Password Setup (SMTP or Demo Mode)

- **Real emails (Production):** Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` (works with Gmail App Password, Brevo, Resend SMTP, Mailtrap).
- **Testing without SMTP:** Automatically displays a clickable 15-minute reset link in local dev (`NODE_ENV != production`). On a demo deployment without SMTP, you can optionally set `ALLOW_DEMO_RESET_LINK=true`.

---

## Render Deployment

1. Push to GitHub (`.env` and `node_modules/` are ignored via `.gitignore`).
2. Create a **Web Service** on Render:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
3. Add Environment Variables: `MONGODB_URI`, `SESSION_SECRET`, `NODE_ENV=production`, `BASE_URL=https://your-app.onrender.com`, plus optional OAuth / SMTP / seed keys.
4. Run `npm run seed` once via Render Shell (or locally pointing at the same DB) to seed your initial Admin account.

---

## Security Highlights

- Passwords hashed with `bcryptjs` (cost 10); reset tokens stored only as SHA-256 hashes with 15-minute expiry.
- Session fixation protection (`req.session.regenerate`), `httpOnly` + `sameSite: "lax"` + production `secure` cookies stored in MongoDB.
- Order totals, stock availability, and Arc Points calculated **server-side** from the MongoDB `Product` catalog.
- XSS escaping (`ArcUtils.escapeHtml`) across all dynamic DOM renders and strict safe-redirect validation on login.
- Rate limiting on login, register, password reset, and password change endpoints.
- Basic HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

---

## Startup Production Launch & Money Settlement Guide

### Where Does Customer Payment Money Go?
ArcMarket does **not** hold customer money in MongoDB or inside your server code. The real startup flow is:

1. **Online Payments (UPI / Credit Card / Debit Card / Net Banking):**
   - Customer pays inside **Razorpay Checkout** → money goes to Razorpay's RBI-regulated nodal account → automatically settles into **your linked Bank Account** in **T+2 business days** (minus ~2% + GST gateway fee).
   - Set these 3 Render Environment Variables to switch from Sandbox to **Live Money Settlement**:
     - `RAZORPAY_KEY_ID`
     - `RAZORPAY_KEY_SECRET`
     - `RAZORPAY_WEBHOOK_SECRET` (Webhook URL: `https://your-app.onrender.com/api/payments/razorpay/webhook`)
2. **Cash on Delivery (COD):**
   - Your courier partner (e.g. Shiprocket / Delhivery) collects cash from the customer and remits COD payout to your bank account weekly (usually T+7). Mark orders `Paid` in **Admin → Payments & Bank** once remitted (or automatic on `Delivered` in Employee Panel).
3. **Startup Compliance Checklist (Required for Razorpay KYC):**
   - Business/Personal **PAN**, Aadhaar, and **Bank Account** (Current account recommended once registered as Proprietorship/Pvt Ltd/LLP).
   - **Legal pages included:** `/legal.html` (`#privacy`, `#terms`, `#shipping`, `#refund`, `#contact`) — submit these URLs during Razorpay KYC.
   - **Accounting Exports:** Download **Users**, **Orders**, and **Payments** CSVs directly from **Admin Panel** (`↓ Export CSV`).
   - **Password Security:** All passwords are one-way encrypted using **bcrypt**; Admins can inspect every user's profile, addresses, orders, payment IDs, verification flags, and audit history — **never** plain passwords.
