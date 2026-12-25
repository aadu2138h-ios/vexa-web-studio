# Vexa Web Studio

Custom-built startup websites, interactive sample previews, client order management, and an integrated studio admin portal — powered by a zero-dependency Python 3 standard library backend and SQLite.

## Live Demo (GitHub Pages)

- **Static Preview:** `https://aadu2138h-ios.github.io/vexa-web-studio/`
- On GitHub Pages (and `file://` previews), the site runs in client-side static preview mode using seeded demo data in browser `localStorage` — no backend server is required for browsing samples, testing orders/tracking, submitting reviews/contacts, or previewing the admin portal.
- For full SQLite persistence and REST API handling, run `server.py` locally as shown below.

## Quick Start (Local Full-Stack)

### Option 1: One-Click Windows Launch
Double-click `start_vexa.bat` (or run it from Command Prompt / PowerShell).  
It starts `server.py` on `http://127.0.0.1:8000` and opens your browser automatically.

### Option 2: Run Manually
```powershell
cd vexa-web-studio
python server.py
```
Then open:
- **Public Studio Site:** [http://127.0.0.1:8000/](http://127.0.0.1:8000/)
- **Order & Track Project:** [http://127.0.0.1:8000/order](http://127.0.0.1:8000/order)
- **Client Reviews:** [http://127.0.0.1:8000/reviews](http://127.0.0.1:8000/reviews)
- **Contact Studio:** [http://127.0.0.1:8000/contact](http://127.0.0.1:8000/contact)
- **Admin Portal:** [http://127.0.0.1:8000/admin](http://127.0.0.1:8000/admin)

Set a custom port anytime with the `PORT` environment variable:
```powershell
$env:PORT=8080; python server.py
```

## Default Admin Credentials

- **Email:** `admin@vexa.studio`
- **Password:** `vexa2026`

> These are **demo default credentials** intended for local preview and the GitHub Pages static demo. Change the password inside **Admin Portal → Settings** (`POST /api/admin/password`) before deploying `server.py` to any real public server.

## Database & Architecture

- **Backend:** `server.py` using Python 3 `http.server.ThreadingHTTPServer` and `sqlite3` (no third-party `pip` dependencies).
- **Database:** `vexa.db` is created and seeded automatically on first launch with 6 sample websites, 4 sample orders, 6 income/expense ledger entries, 4 customer contacts, and 5 client reviews.
- **Security:** `server.py`, `start_vexa.bat`, `vexa.db`, `*.py`, `*.db`, `*.bat`, `__pycache__`, and path-traversal requests are blocked from HTTP download. Admin routes verify Bearer tokens or `HttpOnly` session cookies (`vexa_admin_token`).

## Key REST API Endpoints

### Public
- `GET /api/health` — Server health check
- `GET /api/samples?home=1` — Sample websites (`?home=1` returns featured homepage cards)
- `POST /api/orders` — Submit a new website order (returns generated `VX-XXXX` code)
- `GET /api/orders/track?code=VX-1001&email=...` — Track live order status and payments
- `POST /api/contacts` — Submit a customer inquiry
- `GET /api/reviews?featured=1` — Fetch visible reviews and rating breakdown
- `POST /api/reviews` — Submit a new client review

### Admin (Protected)
- `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/me`, `POST /api/admin/password`
- `GET /api/admin/overview` — KPIs and monthly income vs. expense series
- `GET/POST/PATCH/DELETE /api/admin/samples` — Manage showcase samples & homepage visibility
- `GET/PATCH/DELETE /api/admin/orders`, `POST /api/admin/orders/<id>/payment` — Update orders & record payments atomically
- `GET/POST/DELETE /api/admin/transactions` — Studio income & expense ledger
- `GET/PATCH/DELETE /api/admin/contacts` — Manage customer messages & replies
- `GET/PATCH/DELETE /api/admin/reviews` — Moderate review visibility & homepage featuring
