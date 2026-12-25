"""Vexa Studio local web server, SQLite database layer, and REST API.

Serves static assets safely and provides public and admin endpoints using only
Python's standard library.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
from datetime import date, datetime, timedelta, timezone
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("VEXA_DB_PATH", str(BASE_DIR / "vexa.db"))).resolve()
MAX_BODY_BYTES = 8 * 1024 * 1024  # 8 MB (supports thumbnail data URLs)

DB_LOCK = threading.RLock()

CLEAN_ROUTES: dict[str, str] = {
    "/": "index.html",
    "/order": "order.html",
    "/contact": "contact.html",
    "/reviews": "reviews.html",
    "/admin": "admin.html",
}

FORBIDDEN_SUFFIXES = {
    ".py",
    ".pyc",
    ".pyo",
    ".pyd",
    ".db",
    ".sqlite",
    ".sqlite3",
    ".bat",
    ".cmd",
    ".ps1",
    ".sh",
    ".db-wal",
    ".db-shm",
    ".db-journal",
}

FORBIDDEN_NAMES = {
    "server.py",
    "start_vexa.bat",
    "vexa.db",
    "__pycache__",
}

MIME_OVERRIDES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}

VALID_ORDER_STATUSES = {"New", "In Progress", "Review", "Completed", "Cancelled"}
VALID_CONTACT_STATUSES = {"Unread", "In Conversation", "Replied", "Archived"}

VEXA_FAVICON_SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
    b'<rect width="32" height="32" rx="8" fill="#0F172A"/>'
    b'<path d="M9 9.5L16 23L23 9.5" stroke="#4F46E5" stroke-width="3.2" '
    b'stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
    b'<circle cx="16" cy="9.5" r="2" fill="#10B981"/>'
    b"</svg>"
)


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def months_ago_date(months: int, day: int = 12) -> str:
    """Return a YYYY-MM-DD string `months` calendar months before today."""
    today = date.today()
    total_months = today.year * 12 + (today.month - 1) - months
    year, month_idx = divmod(total_months, 12)
    month = month_idx + 1
    safe_day = min(day, 28)
    if months == 0:
        safe_day = min(day, today.day)
    return f"{year:04d}-{month:02d}-{safe_day:02d}"


def month_ym_shift(base: date, delta_months: int) -> str:
    """Return YYYY-MM shifted by delta_months from base date."""
    total_months = base.year * 12 + (base.month - 1) + delta_months
    year, month_idx = divmod(total_months, 12)
    return f"{year:04d}-{month_idx + 1:02d}"


def hash_password(password: str, salt: str | None = None) -> str:
    """Return salted SHA-256 hash formatted as `salt$hexdigest`."""
    salt_val = salt or secrets.token_hex(16)
    digest = hashlib.sha256((salt_val + password).encode("utf-8")).hexdigest()
    return f"{salt_val}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored `salt$hexdigest`."""
    if "$" not in stored_hash:
        return False
    salt_val, expected_digest = stored_hash.split("$", 1)
    actual_digest = hashlib.sha256((salt_val + password).encode("utf-8")).hexdigest()
    return hmac.compare_digest(actual_digest, expected_digest)


def get_db() -> sqlite3.Connection:
    """Open a SQLite connection configured with Row factory."""
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def _parse_json_list(raw: Any) -> list[str]:
    if isinstance(raw, list):
        return [str(x).strip() for x in raw if str(x).strip()]
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return []
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return [str(x).strip() for x in parsed if str(x).strip()]
        except json.JSONDecodeError:
            pass
        return [part.strip() for part in text.split(",") if part.strip()]
    return []


def _to_int_bool(val: Any, default: int = 0) -> int:
    if val is None:
        return default
    if isinstance(val, bool):
        return 1 if val else 0
    if isinstance(val, (int, float)):
        return 1 if val else 0
    if isinstance(val, str):
        lowered = val.strip().lower()
        if lowered in {"1", "true", "yes", "on"}:
            return 1
        if lowered in {"0", "false", "no", "off", ""}:
            return 0
    return 1 if val else 0


def _to_float(val: Any, default: float = 0.0) -> float:
    if val is None or val == "":
        return default
    return float(val)


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.strip().lower()).strip("-")
    return slug or f"sample-{secrets.token_hex(3)}"


def _unique_slug(conn: sqlite3.Connection, base_slug: str) -> str:
    candidate = base_slug
    counter = 2
    while conn.execute("SELECT 1 FROM samples WHERE slug = ?", (candidate,)).fetchone():
        candidate = f"{base_slug}-{counter}"
        counter += 1
    return candidate


def _next_order_code(conn: sqlite3.Connection) -> str:
    rows = conn.execute("SELECT order_code FROM orders").fetchall()
    max_num = 1000
    for row in rows:
        match = re.match(r"^VX-(\d+)$", str(row["order_code"]).upper())
        if match:
            max_num = max(max_num, int(match.group(1)))
    candidate_num = max_num + 1
    while True:
        code = f"VX-{candidate_num}"
        exists = conn.execute(
            "SELECT 1 FROM orders WHERE order_code = ?", (code,)
        ).fetchone()
        if not exists:
            return code
        candidate_num += 1


def _row_to_sample(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "slug": row["slug"],
        "title": row["title"],
        "category": row["category"],
        "description": row["description"],
        "target_url": row["target_url"],
        "preview_theme": row["preview_theme"],
        "preview_image": row["preview_image"],
        "price_label": row["price_label"],
        "turnaround": row["turnaround"],
        "tags": _parse_json_list(row["tags"]),
        "show_on_home": int(row["show_on_home"]),
        "sort_order": int(row["sort_order"]),
        "created_at": row["created_at"],
    }


def _row_to_order(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "order_code": row["order_code"],
        "customer_name": row["customer_name"],
        "customer_email": row["customer_email"],
        "customer_phone": row["customer_phone"],
        "company_name": row["company_name"],
        "package_name": row["package_name"],
        "inspired_by": row["inspired_by"],
        "addons": _parse_json_list(row["addons"]),
        "estimated_price": float(row["estimated_price"]),
        "agreed_price": float(row["agreed_price"]),
        "paid_amount": float(row["paid_amount"]),
        "timeline": row["timeline"],
        "reference_url": row["reference_url"],
        "requirements": row["requirements"],
        "status": row["status"],
        "admin_notes": row["admin_notes"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _row_to_transaction(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "type": row["type"],
        "title": row["title"],
        "category": row["category"],
        "amount": float(row["amount"]),
        "order_id": row["order_id"],
        "customer_name": row["customer_name"],
        "payment_method": row["payment_method"],
        "tx_date": row["tx_date"],
        "notes": row["notes"],
        "created_at": row["created_at"],
    }


def _row_to_contact(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "phone": row["phone"],
        "subject": row["subject"],
        "message": row["message"],
        "status": row["status"],
        "admin_reply": row["admin_reply"],
        "replied_at": row["replied_at"],
        "created_at": row["created_at"],
    }


def _row_to_review(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "author_name": row["author_name"],
        "company": row["company"],
        "website_type": row["website_type"],
        "rating": int(row["rating"]),
        "title": row["title"],
        "comment": row["comment"],
        "is_visible": int(row["is_visible"]),
        "is_featured": int(row["is_featured"]),
        "created_at": row["created_at"],
    }


def init_db() -> None:
    """Create schema tables and seed initial data if tables are empty."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with DB_LOCK:
        conn = get_db()
        try:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS samples (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    slug TEXT UNIQUE NOT NULL,
                    title TEXT NOT NULL,
                    category TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    target_url TEXT NOT NULL,
                    preview_theme TEXT NOT NULL DEFAULT 'custom',
                    preview_image TEXT NOT NULL DEFAULT '',
                    price_label TEXT NOT NULL DEFAULT '',
                    turnaround TEXT NOT NULL DEFAULT '',
                    tags TEXT NOT NULL DEFAULT '[]',
                    show_on_home INTEGER NOT NULL DEFAULT 1,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    order_code TEXT UNIQUE NOT NULL,
                    customer_name TEXT NOT NULL,
                    customer_email TEXT NOT NULL,
                    customer_phone TEXT NOT NULL DEFAULT '',
                    company_name TEXT NOT NULL DEFAULT '',
                    package_name TEXT NOT NULL,
                    inspired_by TEXT NOT NULL DEFAULT '',
                    addons TEXT NOT NULL DEFAULT '[]',
                    estimated_price REAL NOT NULL DEFAULT 0,
                    agreed_price REAL NOT NULL DEFAULT 0,
                    paid_amount REAL NOT NULL DEFAULT 0,
                    timeline TEXT NOT NULL DEFAULT '',
                    reference_url TEXT NOT NULL DEFAULT '',
                    requirements TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'New',
                    admin_notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS transactions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
                    title TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'General',
                    amount REAL NOT NULL,
                    order_id INTEGER NULL,
                    customer_name TEXT NOT NULL DEFAULT '',
                    payment_method TEXT NOT NULL DEFAULT '',
                    tx_date TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS contacts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL,
                    phone TEXT NOT NULL DEFAULT '',
                    subject TEXT NOT NULL,
                    message TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'Unread',
                    admin_reply TEXT NOT NULL DEFAULT '',
                    replied_at TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS reviews (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    author_name TEXT NOT NULL,
                    company TEXT NOT NULL DEFAULT '',
                    website_type TEXT NOT NULL DEFAULT '',
                    rating INTEGER NOT NULL,
                    title TEXT NOT NULL DEFAULT '',
                    comment TEXT NOT NULL,
                    is_visible INTEGER NOT NULL DEFAULT 1,
                    is_featured INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS admin_sessions (
                    token TEXT PRIMARY KEY,
                    email TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );
                """
            )

            now_iso = utc_now_iso()

            if conn.execute("SELECT COUNT(*) FROM settings").fetchone()[0] == 0:
                conn.executemany(
                    "INSERT INTO settings (key, value) VALUES (?, ?)",
                    [
                        ("admin_email", "admin@vexa.studio"),
                        ("admin_password_hash", hash_password("vexa2026")),
                        ("startup_name", "Vexa"),
                        ("contact_email", "hello@vexa.studio"),
                        ("contact_phone", "+1 (555) 234-8910"),
                    ],
                )

            if conn.execute("SELECT COUNT(*) FROM samples").fetchone()[0] == 0:
                seed_samples = [
                    (
                        "lumina-cafe",
                        "Lumina Artisan Roasters",
                        "Food & Cafe",
                        "Warm specialty coffee roastery and bakery site with interactive menu filters, roast notes, and table reservation flow.",
                        "samples/lumina-cafe/index.html",
                        "espresso",
                        "assets/lumina-cafe/cafe-hero.jpg",
                        "From $399",
                        "4 days",
                        json.dumps(["Menu", "Reservations", "Mobile First"]),
                        1,
                        1,
                        now_iso,
                    ),
                    (
                        "aura-fashion",
                        "AURA Streetwear Studio",
                        "E-Commerce",
                        "Editorial streetwear boutique storefront featuring lookbook drops, category filtering, and a live slide-out shopping bag.",
                        "samples/aura-fashion/index.html",
                        "noir-fashion",
                        "assets/aura-fashion/fashion-hero.jpg",
                        "From $1,199",
                        "10 days",
                        json.dumps(["Storefront", "Cart", "Lookbook"]),
                        1,
                        2,
                        now_iso,
                    ),
                    (
                        "novatech-saas",
                        "NovaTech Cloud AI",
                        "SaaS & Tech",
                        "Sleek dark-slate B2B cloud AI analytics platform with live metric dashboard, Monthly/Annual pricing toggle, and demo waitlist.",
                        "samples/novatech-saas/index.html",
                        "indigo-saas",
                        "",
                        "From $899",
                        "7 days",
                        json.dumps(["Pricing Toggle", "Dark UI", "Waitlist"]),
                        1,
                        3,
                        now_iso,
                    ),
                    (
                        "zenith-fitness",
                        "Zenith Performance Club",
                        "Fitness & Studio",
                        "High-energy performance club site with weekly class schedule filters, coach profiles, membership tiers, and trial pass form.",
                        "samples/zenith-fitness/index.html",
                        "emerald-fit",
                        "",
                        "From $599",
                        "5 days",
                        json.dumps(["Schedule", "Membership", "Coaches"]),
                        1,
                        4,
                        now_iso,
                    ),
                    (
                        "verdant-estates",
                        "Verdant Luxury Estates",
                        "Real Estate",
                        "Architectural luxury real estate showcase with filterable property listings, detail modal, and private viewing booking.",
                        "samples/verdant-estates/index.html",
                        "sand-estate",
                        "",
                        "From $999",
                        "8 days",
                        json.dumps(["Listings", "Filter", "Viewing Form"]),
                        1,
                        5,
                        now_iso,
                    ),
                    (
                        "pulse-clinic",
                        "Pulse Dental & Wellness",
                        "Healthcare",
                        "Calm patient-focused dental and wellness clinic site with service tabs, doctor bios, and appointment scheduling.",
                        "samples/pulse-clinic/index.html",
                        "teal-clinic",
                        "",
                        "From $649",
                        "6 days",
                        json.dumps(["Appointments", "Doctors", "Trust UI"]),
                        1,
                        6,
                        now_iso,
                    ),
                ]
                conn.executemany(
                    """
                    INSERT INTO samples (
                        slug, title, category, description, target_url, preview_theme,
                        preview_image, price_label, turnaround, tags, show_on_home,
                        sort_order, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    seed_samples,
                )

            # Idempotent backfill for existing DBs with empty preview_image
            for slug, img_path in (
                ("lumina-cafe", "assets/lumina-cafe/cafe-hero.jpg"),
                ("aura-fashion", "assets/aura-fashion/fashion-hero.jpg"),
            ):
                conn.execute(
                    """
                    UPDATE samples
                    SET preview_image = ?
                    WHERE slug = ? AND COALESCE(TRIM(preview_image), '') = ''
                    """,
                    (img_path, slug),
                )

            if conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0] == 0:
                t_m3 = f"{months_ago_date(3, 8)}T10:15:00Z"
                t_m2 = f"{months_ago_date(2, 18)}T16:40:00Z"
                t_m1 = f"{months_ago_date(1, 14)}T11:20:00Z"
                t_m0 = f"{months_ago_date(0, 4)}T09:05:00Z"
                seed_orders = [
                    (
                        "VX-1001",
                        "Elena Vance",
                        "elena@vancebotanicals.com",
                        "+1 (555) 712-3044",
                        "Vance Botanicals",
                        "E-Commerce Store",
                        "aura-fashion",
                        json.dumps(["Custom SEO Setup"]),
                        1299.0,
                        1299.0,
                        1299.0,
                        "10 days",
                        "https://vancebotanicals.example",
                        "Full boutique skincare e-commerce storefront with editorial lookbook, category filtering, and Stripe checkout.",
                        "Completed",
                        "Launched on custom domain; client confirmed 38% conversion lift in week 1.",
                        t_m3,
                        t_m2,
                    ),
                    (
                        "VX-1002",
                        "Marcus Chen",
                        "marcus@metricflow.io",
                        "+1 (555) 890-4412",
                        "MetricFlow Labs",
                        "Business Pro",
                        "novatech-saas",
                        json.dumps(["Copywriting & Brand Kit"]),
                        899.0,
                        899.0,
                        450.0,
                        "2 weeks",
                        "https://metricflow.example",
                        "B2B SaaS marketing site with interactive pricing toggle, product dashboard preview, and waitlist modal.",
                        "In Progress",
                        "Design system approved. Completing responsive pricing calculator and waitlist integration.",
                        t_m1,
                        now_iso,
                    ),
                    (
                        "VX-1003",
                        "Sophia Morales",
                        "sophia@solispilates.com",
                        "+1 (555) 623-9821",
                        "Solis Pilates Studio",
                        "Business Pro",
                        "zenith-fitness",
                        json.dumps([]),
                        699.0,
                        699.0,
                        350.0,
                        "1 week",
                        "",
                        "Studio website with weekly class timetable filter, instructor profiles, and first-visit trial pass request.",
                        "Review",
                        "Staging link shared with Sophia for final copy sign-off.",
                        t_m0,
                        now_iso,
                    ),
                    (
                        "VX-1004",
                        "Liam Thorne",
                        "liam@thornearch.com",
                        "+1 (555) 318-7709",
                        "Thorne Architectural Group",
                        "Custom Web App",
                        "verdant-estates",
                        json.dumps(["CMS / Admin Panel"]),
                        1499.0,
                        1499.0,
                        0.0,
                        "3 weeks",
                        "https://thornearch.example",
                        "Luxury residential portfolio with neighborhood filter, architectural spec modal, and private tour scheduling.",
                        "New",
                        "Kickoff call scheduled for Friday morning.",
                        now_iso,
                        now_iso,
                    ),
                ]
                conn.executemany(
                    """
                    INSERT INTO orders (
                        order_code, customer_name, customer_email, customer_phone,
                        company_name, package_name, inspired_by, addons,
                        estimated_price, agreed_price, paid_amount, timeline,
                        reference_url, requirements, status, admin_notes,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    seed_orders,
                )

            if conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 0:
                order_rows = {
                    r["order_code"]: r["id"]
                    for r in conn.execute("SELECT id, order_code FROM orders").fetchall()
                }
                seed_tx = [
                    (
                        "income",
                        "VX-1001 Kickoff Deposit (50%)",
                        "Client Payment",
                        650.0,
                        order_rows.get("VX-1001"),
                        "Elena Vance",
                        "Stripe",
                        months_ago_date(3, 10),
                        "Initial 50% deposit for Vance Botanicals storefront",
                        now_iso,
                    ),
                    (
                        "income",
                        "VX-1001 Final Launch Payment",
                        "Client Payment",
                        649.0,
                        order_rows.get("VX-1001"),
                        "Elena Vance",
                        "Stripe",
                        months_ago_date(2, 18),
                        "Remaining balance settled on production launch",
                        now_iso,
                    ),
                    (
                        "expense",
                        "Cloud Hosting & Edge CDN",
                        "Infrastructure",
                        49.0,
                        None,
                        "Cloudflare / Render",
                        "Corporate Card",
                        months_ago_date(2, 22),
                        "Monthly hosting cluster & staging previews",
                        now_iso,
                    ),
                    (
                        "income",
                        "VX-1002 Kickoff Deposit (50%)",
                        "Client Payment",
                        450.0,
                        order_rows.get("VX-1002"),
                        "Marcus Chen",
                        "Bank Transfer",
                        months_ago_date(1, 15),
                        "Deposit for MetricFlow Labs SaaS build",
                        now_iso,
                    ),
                    (
                        "expense",
                        "Design Tools & Font Licensing",
                        "Software",
                        79.0,
                        None,
                        "Figma / Foundry",
                        "Corporate Card",
                        months_ago_date(1, 20),
                        "Studio design tools and commercial type license",
                        now_iso,
                    ),
                    (
                        "income",
                        "VX-1003 Staging Milestone Payment",
                        "Client Payment",
                        350.0,
                        order_rows.get("VX-1003"),
                        "Sophia Morales",
                        "Stripe",
                        months_ago_date(0, 5),
                        "50% deposit upon staging preview delivery",
                        now_iso,
                    ),
                ]
                conn.executemany(
                    """
                    INSERT INTO transactions (
                        type, title, category, amount, order_id, customer_name,
                        payment_method, tx_date, notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    seed_tx,
                )

            if conn.execute("SELECT COUNT(*) FROM contacts").fetchone()[0] == 0:
                seed_contacts = [
                    (
                        "Daniel Brooks",
                        "daniel@oakridgeclinic.com",
                        "+1 (555) 392-1104",
                        "Custom patient intake portal quote",
                        "We loved the Pulse Dental sample and need a multi-location clinic website with online appointment booking and doctor bios. Can we launch within two weeks?",
                        "Unread",
                        "",
                        "",
                        now_iso,
                    ),
                    (
                        "Priya Nair",
                        "priya@kettleroast.co",
                        "+1 (555) 841-2290",
                        "Coffee roastery menu & table booking site",
                        "Hi Vexa team! Looking to refresh our cafe site in a style similar to Lumina Artisan Roasters, plus seasonal roast subscriptions.",
                        "Unread",
                        "",
                        "",
                        now_iso,
                    ),
                    (
                        "Hannah Lindqvist",
                        "hannah@nordicstudio.io",
                        "+1 (555) 603-7741",
                        "SaaS launch timeline & CMS integration",
                        "Do your Business Pro builds include an admin dashboard where our marketing team can swap case studies and pricing tiers?",
                        "In Conversation",
                        "Sent scope breakdown for Business Pro + CMS add-on and asked about Stripe billing links.",
                        now_iso,
                        f"{months_ago_date(0, 2)}T14:20:00Z",
                    ),
                    (
                        "Owen Gallagher",
                        "owen@gallagherhomes.com",
                        "+1 (555) 419-5528",
                        "Re-platforming real estate listings",
                        "Interested in a clean luxury property showcase like Verdant Estates for our 24 active coastal listings.",
                        "Replied",
                        "Shared interactive Verdant Estates breakdown and turnaround schedule (8 business days).",
                        f"{months_ago_date(1, 25)}T17:05:00Z",
                        f"{months_ago_date(1, 24)}T10:12:00Z",
                    ),
                ]
                conn.executemany(
                    """
                    INSERT INTO contacts (
                        name, email, phone, subject, message, status,
                        admin_reply, replied_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    seed_contacts,
                )

            if conn.execute("SELECT COUNT(*) FROM reviews").fetchone()[0] == 0:
                seed_reviews = [
                    (
                        "Elena Vance",
                        "Vance Botanicals",
                        "E-Commerce Store",
                        5,
                        "Doubled our mobile checkout conversions",
                        "Vexa took our moodboard and delivered a razor-sharp storefront in 10 days. Every animation and product drawer feels bespoke.",
                        1,
                        1,
                        f"{months_ago_date(2, 20)}T12:00:00Z",
                    ),
                    (
                        "David Kim",
                        "Pulse Dental Group",
                        "Healthcare",
                        5,
                        "Patients actually compliment our website",
                        "The appointment flow is effortless and the calm visual hierarchy boosted new patient bookings immediately after launch.",
                        1,
                        1,
                        f"{months_ago_date(2, 5)}T15:30:00Z",
                    ),
                    (
                        "Claire Moreau",
                        "Lumina Roasters",
                        "Food & Cafe",
                        5,
                        "Delivered in 4 days with zero headaches",
                        "Fastest web studio experience we have ever had. Menu filtering and table reservations worked out of the box on launch day.",
                        1,
                        1,
                        f"{months_ago_date(1, 18)}T09:45:00Z",
                    ),
                    (
                        "Rajesh Patel",
                        "Kinetix Analytics",
                        "SaaS & Tech",
                        4,
                        "Clean engineering and crisp dark UI",
                        "Great communication throughout the sprint. Our pricing toggle and waitlist modal pushed demo signups up 42% in two weeks.",
                        1,
                        0,
                        f"{months_ago_date(1, 4)}T18:10:00Z",
                    ),
                    (
                        "Nina Alvarez",
                        "Zenith Athletics",
                        "Fitness & Studio",
                        5,
                        "Schedule filtering made members happy",
                        "Our members check the class schedule right from their phones every morning. Worth every dollar and super easy to work with.",
                        1,
                        0,
                        f"{months_ago_date(0, 3)}T11:15:00Z",
                    ),
                ]
                conn.executemany(
                    """
                    INSERT INTO reviews (
                        author_name, company, website_type, rating, title,
                        comment, is_visible, is_featured, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    seed_reviews,
                )

            conn.commit()
        finally:
            conn.close()


class VexaHandler(BaseHTTPRequestHandler):
    """HTTP request handler for Vexa static assets and JSON REST API."""

    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Concise request log without noisy broken-pipe spam
        sys.stderr.write(f"[Vexa] {self.address_string()} - {format % args}\n")

    def _cors_headers(self) -> dict[str, str]:
        origin = self.headers.get("Origin")
        headers = {
            "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache",
        }
        if origin:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
            headers["Vary"] = "Origin"
        else:
            headers["Access-Control-Allow-Origin"] = "*"
        return headers

    def _send_json(
        self,
        status: int,
        payload: dict[str, Any],
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for k, v in self._cors_headers().items():
            self.send_header(k, v)
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_error_json(self, status: int, message: str) -> None:
        self._send_json(status, {"ok": False, "error": message})

    def _send_text_error(self, status: int, message: str) -> None:
        body = f"{status} {message}\n".encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any] | None:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            return {}
        try:
            length = int(raw_len)
        except ValueError:
            self._send_error_json(400, "Invalid Content-Length header")
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            self._send_error_json(413, "Request payload too large")
            return None
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_error_json(400, "Invalid JSON request body")
            return None
        if not isinstance(data, dict):
            self._send_error_json(400, "JSON body must be an object")
            return None
        return data

    def _extract_admin_tokens(self) -> list[str]:
        tokens: list[str] = []
        auth_header = self.headers.get("Authorization", "").strip()
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
            if token and token.lower() not in {"null", "undefined"}:
                tokens.append(token)
        cookie_header = self.headers.get("Cookie", "")
        if cookie_header:
            c = cookies.SimpleCookie()
            try:
                c.load(cookie_header)
            except cookies.CookieError:
                return tokens
            morsel = c.get("vexa_admin_token")
            if morsel and morsel.value:
                cookie_tok = morsel.value.strip()
                if cookie_tok and cookie_tok not in tokens:
                    tokens.append(cookie_tok)
        return tokens

    def _require_admin(self) -> str | None:
        tokens = self._extract_admin_tokens()
        if not tokens:
            self._send_error_json(401, "Admin authentication required")
            return None
        now_iso = utc_now_iso()
        conn = get_db()
        try:
            for token in tokens:
                row = conn.execute(
                    "SELECT email, expires_at FROM admin_sessions WHERE token = ?",
                    (token,),
                ).fetchone()
                if row:
                    if row["expires_at"] > now_iso:
                        return str(row["email"])
                    with DB_LOCK:
                        conn.execute(
                            "DELETE FROM admin_sessions WHERE token = ?", (token,)
                        )
                        conn.commit()
            self._send_error_json(401, "Session expired or invalid")
            return None
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # HTTP Methods
    # ------------------------------------------------------------------
    def do_OPTIONS(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self.send_response(204)
            self.send_header("Content-Length", "0")
            for k, v in self._cors_headers().items():
                self.send_header(k, v)
            self.end_headers()
        else:
            self.send_response(405)
            self.send_header("Content-Length", "0")
            self.end_headers()

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/favicon.ico":
            self._serve_favicon()
        elif path.startswith("/api/"):
            self._handle_api_get(path, parse_qs(parsed.query))
        else:
            self._serve_static(path)

    def _serve_favicon(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "image/svg+xml")
        self.send_header("Content-Length", str(len(VEXA_FAVICON_SVG)))
        self.send_header("Cache-Control", "public, max-age=86400")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(VEXA_FAVICON_SVG)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self._send_error_json(404, "Endpoint not found")
            return
        self._handle_api_post(parsed.path)

    def do_PATCH(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self._send_error_json(404, "Endpoint not found")
            return
        self._handle_api_patch(parsed.path)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            self._send_error_json(404, "Endpoint not found")
            return
        self._handle_api_delete(parsed.path)

    # ------------------------------------------------------------------
    # Static Serving & Security
    # ------------------------------------------------------------------
    def _is_forbidden_path(self, raw_path: str, decoded_path: str) -> bool:
        for candidate in (raw_path, decoded_path):
            if "\x00" in candidate or "\\" in candidate:
                # Normalize slashes for inspection; raw backslash traversal is blocked
                pass
            if "\x00" in candidate:
                return True
            normalized = candidate.replace("\\", "/")
            parts = [p for p in normalized.split("/") if p]
            for part in parts:
                lower_part = part.lower()
                if part == ".." or ".." in part.split("/"):
                    return True
                if lower_part in FORBIDDEN_NAMES or lower_part.startswith("."):
                    return True
                if any(lower_part.endswith(ext) for ext in FORBIDDEN_SUFFIXES):
                    return True
                if ".db-" in lower_part:
                    return True
        return False

    def _serve_static(self, raw_path: str) -> None:
        decoded_path = unquote(raw_path)

        if self._is_forbidden_path(raw_path, decoded_path):
            self._send_text_error(403, "Forbidden")
            return

        # Normalize trailing slash for clean routes like /order/
        clean_lookup = decoded_path.rstrip("/") or "/"
        if clean_lookup in CLEAN_ROUTES:
            rel_path = CLEAN_ROUTES[clean_lookup]
        else:
            rel_path = decoded_path.lstrip("/")

        if not rel_path:
            rel_path = "index.html"

        try:
            target = (BASE_DIR / rel_path).resolve()
        except (OSError, ValueError):
            self._send_text_error(403, "Forbidden")
            return

        if not target.is_relative_to(BASE_DIR):
            self._send_text_error(403, "Forbidden")
            return

        if target.is_dir():
            target = target / "index.html"

        # Re-check resolved target name/suffix for safety
        target_name = target.name.lower()
        if (
            target_name in FORBIDDEN_NAMES
            or target_name.startswith(".")
            or any(target_name.endswith(ext) for ext in FORBIDDEN_SUFFIXES)
            or ".db-" in target_name
            or any(part.lower() == "__pycache__" or part.startswith(".") for part in target.relative_to(BASE_DIR).parts)
        ):
            self._send_text_error(403, "Forbidden")
            return

        if not target.exists() or not target.is_file():
            self._send_text_error(404, "Not Found")
            return

        ext = target.suffix.lower()
        content_type = MIME_OVERRIDES.get(ext)
        if not content_type:
            guessed, _ = mimetypes.guess_type(str(target))
            content_type = guessed or "application/octet-stream"

        try:
            data = target.read_bytes()
        except OSError:
            self._send_text_error(500, "Failed to read file")
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    # ------------------------------------------------------------------
    # API GET
    # ------------------------------------------------------------------
    def _handle_api_get(self, path: str, query: dict[str, list[str]]) -> None:
        if path == "/api/health":
            conn = get_db()
            try:
                row = conn.execute(
                    "SELECT value FROM settings WHERE key = 'startup_name'"
                ).fetchone()
                name = row["value"] if row else "Vexa"
                self._send_json(200, {"ok": True, "name": name})
            finally:
                conn.close()
            return

        if path == "/api/samples":
            home_only = query.get("home", [""])[0].strip().lower() in {"1", "true"}
            conn = get_db()
            try:
                if home_only:
                    rows = conn.execute(
                        "SELECT * FROM samples WHERE show_on_home = 1 ORDER BY sort_order ASC, id ASC"
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT * FROM samples ORDER BY sort_order ASC, id ASC"
                    ).fetchall()
                self._send_json(
                    200, {"ok": True, "samples": [_row_to_sample(r) for r in rows]}
                )
            finally:
                conn.close()
            return

        if path == "/api/orders/track":
            code = query.get("code", [""])[0].strip()
            email = query.get("email", [""])[0].strip()
            if not code or not email:
                self._send_error_json(400, "Both order code and email are required")
                return
            conn = get_db()
            try:
                row = conn.execute(
                    """
                    SELECT order_code, customer_name, company_name, package_name,
                           status, estimated_price, agreed_price, paid_amount,
                           timeline, created_at, updated_at
                    FROM orders
                    WHERE LOWER(order_code) = LOWER(?)
                      AND LOWER(customer_email) = LOWER(?)
                    """,
                    (code, email),
                ).fetchone()
                if not row:
                    self._send_error_json(
                        404, "No order found matching that code and email"
                    )
                    return
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "order": {
                            "order_code": row["order_code"],
                            "customer_name": row["customer_name"],
                            "company_name": row["company_name"],
                            "package_name": row["package_name"],
                            "status": row["status"],
                            "estimated_price": float(row["estimated_price"]),
                            "agreed_price": float(row["agreed_price"]),
                            "paid_amount": float(row["paid_amount"]),
                            "timeline": row["timeline"],
                            "created_at": row["created_at"],
                            "updated_at": row["updated_at"],
                        },
                    },
                )
            finally:
                conn.close()
            return

        if path == "/api/reviews":
            featured_only = (
                query.get("featured", [""])[0].strip().lower() in {"1", "true"}
            )
            rating_filter = query.get("rating", [""])[0].strip()
            conn = get_db()
            try:
                all_visible = conn.execute(
                    "SELECT * FROM reviews WHERE is_visible = 1 ORDER BY created_at DESC, id DESC"
                ).fetchall()

                breakdown = {"5": 0, "4": 0, "3": 0, "2": 0, "1": 0}
                total_score = 0
                for r in all_visible:
                    rt = max(1, min(5, int(r["rating"])))
                    breakdown[str(rt)] += 1
                    total_score += rt
                count = len(all_visible)
                avg_rating = round(total_score / count, 1) if count else 0.0

                filtered = all_visible
                if featured_only:
                    filtered = [r for r in filtered if int(r["is_featured"]) == 1]
                if rating_filter.isdigit():
                    target_r = int(rating_filter)
                    filtered = [r for r in filtered if int(r["rating"]) == target_r]

                self._send_json(
                    200,
                    {
                        "ok": True,
                        "reviews": [_row_to_review(r) for r in filtered],
                        "stats": {
                            "count": count,
                            "average": avg_rating,
                            "breakdown": breakdown,
                        },
                    },
                )
            finally:
                conn.close()
            return

        if path == "/api/admin/me":
            email = self._require_admin()
            if not email:
                return
            self._send_json(200, {"ok": True, "email": email})
            return

        if path == "/api/admin/overview":
            if not self._require_admin():
                return
            self._get_admin_overview()
            return

        if path == "/api/admin/samples":
            if not self._require_admin():
                return
            conn = get_db()
            try:
                rows = conn.execute(
                    "SELECT * FROM samples ORDER BY sort_order ASC, id ASC"
                ).fetchall()
                self._send_json(
                    200, {"ok": True, "samples": [_row_to_sample(r) for r in rows]}
                )
            finally:
                conn.close()
            return

        if path == "/api/admin/orders":
            if not self._require_admin():
                return
            status_filter = query.get("status", [""])[0].strip()
            search_q = query.get("q", [""])[0].strip().lower()
            conn = get_db()
            try:
                rows = conn.execute(
                    "SELECT * FROM orders ORDER BY created_at DESC, id DESC"
                ).fetchall()
                orders = [_row_to_order(r) for r in rows]
                if status_filter and status_filter.lower() != "all":
                    orders = [
                        o
                        for o in orders
                        if o["status"].lower() == status_filter.lower()
                    ]
                if search_q:
                    orders = [
                        o
                        for o in orders
                        if search_q in o["order_code"].lower()
                        or search_q in o["customer_name"].lower()
                        or search_q in o["customer_email"].lower()
                        or search_q in o["company_name"].lower()
                        or search_q in o["package_name"].lower()
                    ]
                self._send_json(200, {"ok": True, "orders": orders})
            finally:
                conn.close()
            return

        if path == "/api/admin/transactions":
            if not self._require_admin():
                return
            tx_type = query.get("type", [""])[0].strip().lower()
            search_q = query.get("q", [""])[0].strip().lower()
            conn = get_db()
            try:
                rows = conn.execute(
                    "SELECT * FROM transactions ORDER BY tx_date DESC, id DESC"
                ).fetchall()
                txs = [_row_to_transaction(r) for r in rows]
                if tx_type in {"income", "expense"}:
                    txs = [t for t in txs if t["type"] == tx_type]
                if search_q:
                    txs = [
                        t
                        for t in txs
                        if search_q in t["title"].lower()
                        or search_q in t["category"].lower()
                        or search_q in t["customer_name"].lower()
                        or search_q in t["notes"].lower()
                    ]
                self._send_json(200, {"ok": True, "transactions": txs})
            finally:
                conn.close()
            return

        if path == "/api/admin/contacts":
            if not self._require_admin():
                return
            status_filter = query.get("status", [""])[0].strip()
            search_q = query.get("q", [""])[0].strip().lower()
            conn = get_db()
            try:
                rows = conn.execute(
                    "SELECT * FROM contacts ORDER BY created_at DESC, id DESC"
                ).fetchall()
                items = [_row_to_contact(r) for r in rows]
                if status_filter and status_filter.lower() != "all":
                    items = [
                        c
                        for c in items
                        if c["status"].lower() == status_filter.lower()
                    ]
                if search_q:
                    items = [
                        c
                        for c in items
                        if search_q in c["name"].lower()
                        or search_q in c["email"].lower()
                        or search_q in c["subject"].lower()
                        or search_q in c["message"].lower()
                    ]
                self._send_json(200, {"ok": True, "contacts": items})
            finally:
                conn.close()
            return

        if path == "/api/admin/reviews":
            if not self._require_admin():
                return
            conn = get_db()
            try:
                rows = conn.execute(
                    "SELECT * FROM reviews ORDER BY created_at DESC, id DESC"
                ).fetchall()
                self._send_json(
                    200, {"ok": True, "reviews": [_row_to_review(r) for r in rows]}
                )
            finally:
                conn.close()
            return

        self._send_error_json(404, "API endpoint not found")

    def _get_admin_overview(self) -> None:
        conn = get_db()
        try:
            order_rows = conn.execute("SELECT * FROM orders").fetchall()
            new_count = sum(1 for r in order_rows if r["status"] == "New")
            in_progress_count = sum(
                1 for r in order_rows if r["status"] in {"In Progress", "Review"}
            )
            completed_count = sum(
                1 for r in order_rows if r["status"] == "Completed"
            )
            active_orders = [r for r in order_rows if r["status"] != "Cancelled"]
            expected_revenue = round(
                sum(float(r["agreed_price"]) for r in active_orders), 2
            )
            collected_from_orders = round(
                sum(float(r["paid_amount"]) for r in order_rows), 2
            )
            pending_receivables = round(
                sum(
                    max(0.0, float(r["agreed_price"]) - float(r["paid_amount"]))
                    for r in active_orders
                ),
                2,
            )

            tx_rows = conn.execute("SELECT * FROM transactions").fetchall()
            total_income = round(
                sum(float(r["amount"]) for r in tx_rows if r["type"] == "income"), 2
            )
            total_expenses = round(
                sum(float(r["amount"]) for r in tx_rows if r["type"] == "expense"), 2
            )
            net_profit = round(total_income - total_expenses, 2)

            # Build continuous monthly series covering at least the last 6 months
            today = date.today()
            months_map: dict[str, dict[str, float]] = {}
            for offset in range(-5, 1):
                ym = month_ym_shift(today, offset)
                months_map[ym] = {"income": 0.0, "expense": 0.0}

            for r in tx_rows:
                ym = str(r["tx_date"])[:7]
                if len(ym) == 7 and ym[4] == "-":
                    if ym not in months_map:
                        months_map[ym] = {"income": 0.0, "expense": 0.0}
                    months_map[ym][r["type"]] = round(
                        months_map[ym][r["type"]] + float(r["amount"]), 2
                    )

            monthly_series = [
                {
                    "month": ym,
                    "income": vals["income"],
                    "expense": vals["expense"],
                }
                for ym, vals in sorted(months_map.items())
            ]

            contact_total = conn.execute("SELECT COUNT(*) FROM contacts").fetchone()[0]
            unread_count = conn.execute(
                "SELECT COUNT(*) FROM contacts WHERE status = 'Unread'"
            ).fetchone()[0]

            sample_total = conn.execute("SELECT COUNT(*) FROM samples").fetchone()[0]
            home_count = conn.execute(
                "SELECT COUNT(*) FROM samples WHERE show_on_home = 1"
            ).fetchone()[0]

            review_rows = conn.execute("SELECT rating, is_visible FROM reviews").fetchall()
            visible_reviews = [r for r in review_rows if int(r["is_visible"]) == 1]
            avg_rating = (
                round(
                    sum(int(r["rating"]) for r in visible_reviews) / len(visible_reviews),
                    1,
                )
                if visible_reviews
                else 0.0
            )

            self._send_json(
                200,
                {
                    "ok": True,
                    "orders": {
                        "total": len(order_rows),
                        "new_count": new_count,
                        "in_progress_count": in_progress_count,
                        "completed_count": completed_count,
                        "expected_revenue": expected_revenue,
                        "collected_from_orders": collected_from_orders,
                        "pending_receivables": pending_receivables,
                    },
                    "income": {
                        "total_income": total_income,
                        "total_expenses": total_expenses,
                        "net_profit": net_profit,
                        "monthly_series": monthly_series,
                    },
                    "contacts": {
                        "total": contact_total,
                        "unread_count": unread_count,
                    },
                    "samples": {
                        "total": sample_total,
                        "home_count": home_count,
                    },
                    "reviews": {
                        "total": len(review_rows),
                        "visible_count": len(visible_reviews),
                        "avg_rating": avg_rating,
                    },
                },
            )
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # API POST
    # ------------------------------------------------------------------
    def _handle_api_post(self, path: str) -> None:
        if path == "/api/orders":
            data = self._read_json_body()
            if data is None:
                return
            self._create_public_order(data)
            return

        if path == "/api/contacts":
            data = self._read_json_body()
            if data is None:
                return
            self._create_public_contact(data)
            return

        if path == "/api/reviews":
            data = self._read_json_body()
            if data is None:
                return
            self._create_public_review(data)
            return

        if path == "/api/admin/login":
            data = self._read_json_body()
            if data is None:
                return
            self._admin_login(data)
            return

        if path == "/api/admin/logout":
            self._admin_logout()
            return

        if path == "/api/admin/password":
            email = self._require_admin()
            if not email:
                return
            data = self._read_json_body()
            if data is None:
                return
            self._admin_change_password(data)
            return

        if path == "/api/admin/samples":
            if not self._require_admin():
                return
            data = self._read_json_body()
            if data is None:
                return
            self._admin_create_sample(data)
            return

        if path == "/api/admin/transactions":
            if not self._require_admin():
                return
            data = self._read_json_body()
            if data is None:
                return
            self._admin_create_transaction(data)
            return

        payment_match = re.match(r"^/api/admin/orders/(\d+)/payment$", path)
        if payment_match:
            if not self._require_admin():
                return
            data = self._read_json_body()
            if data is None:
                return
            self._admin_record_order_payment(int(payment_match.group(1)), data)
            return

        self._send_error_json(404, "API endpoint not found")

    def _create_public_order(self, data: dict[str, Any]) -> None:
        customer_name = str(data.get("customer_name", "")).strip()
        customer_email = str(data.get("customer_email", "")).strip()
        package_name = str(data.get("package_name", "")).strip()
        requirements = str(data.get("requirements", "")).strip()

        if not customer_name:
            self._send_error_json(400, "customer_name is required")
            return
        if not customer_email or "@" not in customer_email:
            self._send_error_json(400, "Valid customer_email is required")
            return
        if not package_name:
            self._send_error_json(400, "package_name is required")
            return
        if not requirements:
            self._send_error_json(400, "requirements is required")
            return

        try:
            estimated_price = max(0.0, _to_float(data.get("estimated_price"), 0.0))
        except (TypeError, ValueError):
            self._send_error_json(400, "estimated_price must be a number")
            return

        agreed_price = estimated_price
        customer_phone = str(data.get("customer_phone", "")).strip()
        company_name = str(data.get("company_name", "")).strip()
        inspired_by = str(data.get("inspired_by", "")).strip()
        addons = json.dumps(_parse_json_list(data.get("addons")))
        timeline = str(data.get("timeline", "")).strip()
        reference_url = str(data.get("reference_url", "")).strip()
        now_iso = utc_now_iso()

        with DB_LOCK:
            conn = get_db()
            try:
                order_code = _next_order_code(conn)
                cur = conn.execute(
                    """
                    INSERT INTO orders (
                        order_code, customer_name, customer_email, customer_phone,
                        company_name, package_name, inspired_by, addons,
                        estimated_price, agreed_price, paid_amount, timeline,
                        reference_url, requirements, status, admin_notes,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'New', '', ?, ?)
                    """,
                    (
                        order_code,
                        customer_name,
                        customer_email,
                        customer_phone,
                        company_name,
                        package_name,
                        inspired_by,
                        addons,
                        estimated_price,
                        agreed_price,
                        timeline,
                        reference_url,
                        requirements,
                        now_iso,
                        now_iso,
                    ),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT * FROM orders WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
                self._send_json(201, {"ok": True, "order": _row_to_order(row)})
            finally:
                conn.close()

    def _create_public_contact(self, data: dict[str, Any]) -> None:
        name = str(data.get("name", "")).strip()
        email = str(data.get("email", "")).strip()
        subject = str(data.get("subject", "")).strip()
        message = str(data.get("message", "")).strip()
        phone = str(data.get("phone", "")).strip()

        if not name:
            self._send_error_json(400, "name is required")
            return
        if not email or "@" not in email:
            self._send_error_json(400, "Valid email is required")
            return
        if not subject:
            self._send_error_json(400, "subject is required")
            return
        if not message:
            self._send_error_json(400, "message is required")
            return

        now_iso = utc_now_iso()
        with DB_LOCK:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    INSERT INTO contacts (
                        name, email, phone, subject, message, status,
                        admin_reply, replied_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, 'Unread', '', '', ?)
                    """,
                    (name, email, phone, subject, message, now_iso),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT * FROM contacts WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
                self._send_json(201, {"ok": True, "contact": _row_to_contact(row)})
            finally:
                conn.close()

    def _create_public_review(self, data: dict[str, Any]) -> None:
        author_name = str(data.get("author_name", "")).strip()
        comment = str(data.get("comment", "")).strip()
        company = str(data.get("company", "")).strip()
        website_type = str(data.get("website_type", "")).strip()
        title = str(data.get("title", "")).strip()

        if not author_name:
            self._send_error_json(400, "author_name is required")
            return
        try:
            rating = int(data.get("rating"))
        except (TypeError, ValueError):
            self._send_error_json(400, "rating must be an integer between 1 and 5")
            return
        if rating < 1 or rating > 5:
            self._send_error_json(400, "rating must be between 1 and 5")
            return
        if not comment:
            self._send_error_json(400, "comment is required")
            return

        now_iso = utc_now_iso()
        with DB_LOCK:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    INSERT INTO reviews (
                        author_name, company, website_type, rating, title,
                        comment, is_visible, is_featured, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)
                    """,
                    (
                        author_name,
                        company,
                        website_type,
                        rating,
                        title,
                        comment,
                        now_iso,
                    ),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT * FROM reviews WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
                self._send_json(201, {"ok": True, "review": _row_to_review(row)})
            finally:
                conn.close()

    def _admin_login(self, data: dict[str, Any]) -> None:
        email = str(data.get("email", "")).strip()
        password = str(data.get("password", ""))
        if not email or not password:
            self._send_error_json(400, "Email and password are required")
            return

        with DB_LOCK:
            conn = get_db()
            try:
                settings_rows = {
                    r["key"]: r["value"]
                    for r in conn.execute(
                        "SELECT key, value FROM settings WHERE key IN ('admin_email', 'admin_password_hash')"
                    ).fetchall()
                }
                admin_email = settings_rows.get("admin_email", "admin@vexa.studio")
                stored_hash = settings_rows.get("admin_password_hash", "")
                if email.lower() != admin_email.lower() or not verify_password(
                    password, stored_hash
                ):
                    self._send_error_json(401, "Invalid email or password")
                    return

                # Purge expired sessions opportunistically
                conn.execute(
                    "DELETE FROM admin_sessions WHERE expires_at <= ?",
                    (utc_now_iso(),),
                )
                token = secrets.token_urlsafe(32)
                expires_at = (
                    datetime.now(timezone.utc) + timedelta(days=7)
                ).strftime("%Y-%m-%dT%H:%M:%SZ")
                conn.execute(
                    "INSERT INTO admin_sessions (token, email, expires_at) VALUES (?, ?, ?)",
                    (token, admin_email, expires_at),
                )
                conn.commit()
            finally:
                conn.close()

        cookie_val = (
            f"vexa_admin_token={token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800"
        )
        self._send_json(
            200,
            {"ok": True, "token": token, "email": admin_email},
            extra_headers={"Set-Cookie": cookie_val},
        )

    def _admin_logout(self) -> None:
        tokens = self._extract_admin_tokens()
        if tokens:
            with DB_LOCK:
                conn = get_db()
                try:
                    for token in tokens:
                        conn.execute(
                            "DELETE FROM admin_sessions WHERE token = ?", (token,)
                        )
                    conn.commit()
                finally:
                    conn.close()
        self._send_json(
            200,
            {"ok": True},
            extra_headers={
                "Set-Cookie": "vexa_admin_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0"
            },
        )

    def _admin_change_password(self, data: dict[str, Any]) -> None:
        current_password = str(data.get("current_password", ""))
        new_password = str(data.get("new_password", ""))
        if not current_password or not new_password:
            self._send_error_json(
                400, "current_password and new_password are required"
            )
            return
        if len(new_password) < 6:
            self._send_error_json(
                400, "New password must be at least 6 characters long"
            )
            return

        with DB_LOCK:
            conn = get_db()
            try:
                row = conn.execute(
                    "SELECT value FROM settings WHERE key = 'admin_password_hash'"
                ).fetchone()
                stored_hash = row["value"] if row else ""
                if not verify_password(current_password, stored_hash):
                    self._send_error_json(400, "Current password is incorrect")
                    return
                new_hash = hash_password(new_password)
                conn.execute(
                    """
                    INSERT INTO settings (key, value) VALUES ('admin_password_hash', ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value
                    """,
                    (new_hash,),
                )
                conn.commit()
            finally:
                conn.close()

        self._send_json(200, {"ok": True, "message": "Password updated successfully"})

    def _admin_create_sample(self, data: dict[str, Any]) -> None:
        title = str(data.get("title", "")).strip()
        category = str(data.get("category", "")).strip()
        target_url = str(data.get("target_url", "")).strip()
        description = str(data.get("description", "")).strip()
        if not title or not category or not target_url:
            self._send_error_json(
                400, "title, category, and target_url are required"
            )
            return

        explicit_slug = str(data.get("slug", "")).strip()
        preview_theme = str(data.get("preview_theme", "custom")).strip() or "custom"
        preview_image = str(data.get("preview_image", "")).strip()
        price_label = str(data.get("price_label", "")).strip()
        turnaround = str(data.get("turnaround", "")).strip()
        tags = json.dumps(_parse_json_list(data.get("tags")))
        show_on_home = _to_int_bool(data.get("show_on_home"), 1)

        with DB_LOCK:
            conn = get_db()
            try:
                if explicit_slug:
                    slug = _slugify(explicit_slug)
                    if conn.execute(
                        "SELECT 1 FROM samples WHERE slug = ?", (slug,)
                    ).fetchone():
                        self._send_error_json(409, "Sample slug already exists")
                        return
                else:
                    slug = _unique_slug(conn, _slugify(title))

                if "sort_order" in data and data["sort_order"] not in ("", None):
                    try:
                        sort_order = int(data["sort_order"])
                    except (TypeError, ValueError):
                        self._send_error_json(400, "sort_order must be an integer")
                        return
                else:
                    max_sort = conn.execute(
                        "SELECT COALESCE(MAX(sort_order), 0) FROM samples"
                    ).fetchone()[0]
                    sort_order = int(max_sort) + 1

                now_iso = utc_now_iso()
                cur = conn.execute(
                    """
                    INSERT INTO samples (
                        slug, title, category, description, target_url, preview_theme,
                        preview_image, price_label, turnaround, tags, show_on_home,
                        sort_order, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        slug,
                        title,
                        category,
                        description,
                        target_url,
                        preview_theme,
                        preview_image,
                        price_label,
                        turnaround,
                        tags,
                        show_on_home,
                        sort_order,
                        now_iso,
                    ),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT * FROM samples WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
                self._send_json(201, {"ok": True, "sample": _row_to_sample(row)})
            finally:
                conn.close()

    def _admin_create_transaction(self, data: dict[str, Any]) -> None:
        tx_type = str(data.get("type", "")).strip().lower()
        title = str(data.get("title", "")).strip()
        if tx_type not in {"income", "expense"}:
            self._send_error_json(400, "type must be 'income' or 'expense'")
            return
        if not title:
            self._send_error_json(400, "title is required")
            return
        try:
            amount = round(float(data.get("amount")), 2)
        except (TypeError, ValueError):
            self._send_error_json(400, "amount must be a valid number")
            return
        if amount <= 0:
            self._send_error_json(400, "amount must be greater than 0")
            return

        category = str(data.get("category", "")).strip() or "General"
        customer_name = str(data.get("customer_name", "")).strip()
        payment_method = str(data.get("payment_method", "")).strip()
        notes = str(data.get("notes", "")).strip()
        tx_date = str(data.get("tx_date", "")).strip() or date.today().strftime(
            "%Y-%m-%d"
        )
        order_id_raw = data.get("order_id")
        order_id: int | None = None
        if order_id_raw not in (None, ""):
            try:
                order_id = int(order_id_raw)
            except (TypeError, ValueError):
                self._send_error_json(400, "order_id must be an integer")
                return

        now_iso = utc_now_iso()
        with DB_LOCK:
            conn = get_db()
            try:
                cur = conn.execute(
                    """
                    INSERT INTO transactions (
                        type, title, category, amount, order_id, customer_name,
                        payment_method, tx_date, notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tx_type,
                        title,
                        category,
                        amount,
                        order_id,
                        customer_name,
                        payment_method,
                        tx_date,
                        notes,
                        now_iso,
                    ),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT * FROM transactions WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
                self._send_json(
                    201, {"ok": True, "transaction": _row_to_transaction(row)}
                )
            finally:
                conn.close()

    def _admin_record_order_payment(
        self, order_id: int, data: dict[str, Any]
    ) -> None:
        try:
            amount = round(float(data.get("amount")), 2)
        except (TypeError, ValueError):
            self._send_error_json(400, "amount must be a valid number")
            return
        if amount <= 0:
            self._send_error_json(400, "Payment amount must be greater than 0")
            return

        payment_method = str(data.get("payment_method", "")).strip() or "Stripe"
        tx_date = str(data.get("tx_date", "")).strip() or date.today().strftime(
            "%Y-%m-%d"
        )
        category = str(data.get("category", "")).strip() or "Client Payment"
        notes = str(data.get("notes", "")).strip()
        now_iso = utc_now_iso()

        with DB_LOCK:
            conn = get_db()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                order_row = conn.execute(
                    "SELECT * FROM orders WHERE id = ?", (order_id,)
                ).fetchone()
                if not order_row:
                    conn.rollback()
                    self._send_error_json(404, "Order not found")
                    return

                title = (
                    str(data.get("title", "")).strip()
                    or f"{order_row['order_code']} Payment"
                )
                cur = conn.execute(
                    """
                    INSERT INTO transactions (
                        type, title, category, amount, order_id, customer_name,
                        payment_method, tx_date, notes, created_at
                    ) VALUES ('income', ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        title,
                        category,
                        amount,
                        order_id,
                        order_row["customer_name"],
                        payment_method,
                        tx_date,
                        notes,
                        now_iso,
                    ),
                )
                conn.execute(
                    """
                    UPDATE orders
                    SET paid_amount = ROUND(paid_amount + ?, 2),
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (amount, now_iso, order_id),
                )
                conn.commit()
                updated_order = conn.execute(
                    "SELECT * FROM orders WHERE id = ?", (order_id,)
                ).fetchone()
                created_tx = conn.execute(
                    "SELECT * FROM transactions WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
                self._send_json(
                    201,
                    {
                        "ok": True,
                        "order": _row_to_order(updated_order),
                        "transaction": _row_to_transaction(created_tx),
                    },
                )
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    # ------------------------------------------------------------------
    # API PATCH
    # ------------------------------------------------------------------
    def _handle_api_patch(self, path: str) -> None:
        if not self._require_admin():
            return
        data = self._read_json_body()
        if data is None:
            return

        if match := re.match(r"^/api/admin/samples/(\d+)$", path):
            self._admin_update_sample(int(match.group(1)), data)
            return
        if match := re.match(r"^/api/admin/orders/(\d+)$", path):
            self._admin_update_order(int(match.group(1)), data)
            return
        if match := re.match(r"^/api/admin/contacts/(\d+)$", path):
            self._admin_update_contact(int(match.group(1)), data)
            return
        if match := re.match(r"^/api/admin/reviews/(\d+)$", path):
            self._admin_update_review(int(match.group(1)), data)
            return

        self._send_error_json(404, "API endpoint not found")

    def _admin_update_sample(self, sample_id: int, data: dict[str, Any]) -> None:
        with DB_LOCK:
            conn = get_db()
            try:
                existing = conn.execute(
                    "SELECT * FROM samples WHERE id = ?", (sample_id,)
                ).fetchone()
                if not existing:
                    self._send_error_json(404, "Sample not found")
                    return

                updates: dict[str, Any] = {}
                for field in (
                    "title",
                    "category",
                    "description",
                    "target_url",
                    "preview_theme",
                    "preview_image",
                    "price_label",
                    "turnaround",
                ):
                    if field in data and data[field] is not None:
                        updates[field] = str(data[field]).strip()

                if "slug" in data and data["slug"]:
                    new_slug = _slugify(str(data["slug"]))
                    conflict = conn.execute(
                        "SELECT 1 FROM samples WHERE slug = ? AND id != ?",
                        (new_slug, sample_id),
                    ).fetchone()
                    if conflict:
                        self._send_error_json(409, "Sample slug already exists")
                        return
                    updates["slug"] = new_slug

                if "tags" in data:
                    updates["tags"] = json.dumps(_parse_json_list(data["tags"]))
                if "show_on_home" in data:
                    updates["show_on_home"] = _to_int_bool(data["show_on_home"], 1)
                if "sort_order" in data and data["sort_order"] not in ("", None):
                    try:
                        updates["sort_order"] = int(data["sort_order"])
                    except (TypeError, ValueError):
                        self._send_error_json(400, "sort_order must be an integer")
                        return

                if updates:
                    assignments = ", ".join(f"{col} = ?" for col in updates)
                    values = list(updates.values()) + [sample_id]
                    conn.execute(
                        f"UPDATE samples SET {assignments} WHERE id = ?", values
                    )
                    conn.commit()

                row = conn.execute(
                    "SELECT * FROM samples WHERE id = ?", (sample_id,)
                ).fetchone()
                self._send_json(200, {"ok": True, "sample": _row_to_sample(row)})
            finally:
                conn.close()

    def _admin_update_order(self, order_id: int, data: dict[str, Any]) -> None:
        with DB_LOCK:
            conn = get_db()
            try:
                existing = conn.execute(
                    "SELECT * FROM orders WHERE id = ?", (order_id,)
                ).fetchone()
                if not existing:
                    self._send_error_json(404, "Order not found")
                    return

                updates: dict[str, Any] = {}
                if "status" in data and data["status"] is not None:
                    status_val = str(data["status"]).strip()
                    if status_val not in VALID_ORDER_STATUSES:
                        self._send_error_json(
                            400,
                            f"status must be one of {sorted(VALID_ORDER_STATUSES)}",
                        )
                        return
                    updates["status"] = status_val

                for num_field in ("estimated_price", "agreed_price", "paid_amount"):
                    if num_field in data and data[num_field] not in ("", None):
                        try:
                            updates[num_field] = round(
                                max(0.0, float(data[num_field])), 2
                            )
                        except (TypeError, ValueError):
                            self._send_error_json(
                                400, f"{num_field} must be a valid number"
                            )
                            return

                for text_field in (
                    "customer_name",
                    "customer_email",
                    "customer_phone",
                    "company_name",
                    "package_name",
                    "inspired_by",
                    "timeline",
                    "reference_url",
                    "requirements",
                    "admin_notes",
                ):
                    if text_field in data and data[text_field] is not None:
                        updates[text_field] = str(data[text_field]).strip()

                if "addons" in data:
                    updates["addons"] = json.dumps(_parse_json_list(data["addons"]))

                updates["updated_at"] = utc_now_iso()
                assignments = ", ".join(f"{col} = ?" for col in updates)
                values = list(updates.values()) + [order_id]
                conn.execute(f"UPDATE orders SET {assignments} WHERE id = ?", values)
                conn.commit()

                row = conn.execute(
                    "SELECT * FROM orders WHERE id = ?", (order_id,)
                ).fetchone()
                self._send_json(200, {"ok": True, "order": _row_to_order(row)})
            finally:
                conn.close()

    def _admin_update_contact(self, contact_id: int, data: dict[str, Any]) -> None:
        with DB_LOCK:
            conn = get_db()
            try:
                existing = conn.execute(
                    "SELECT * FROM contacts WHERE id = ?", (contact_id,)
                ).fetchone()
                if not existing:
                    self._send_error_json(404, "Contact not found")
                    return

                updates: dict[str, Any] = {}
                if "status" in data and data["status"] is not None:
                    status_val = str(data["status"]).strip()
                    if status_val not in VALID_CONTACT_STATUSES:
                        self._send_error_json(
                            400,
                            f"status must be one of {sorted(VALID_CONTACT_STATUSES)}",
                        )
                        return
                    updates["status"] = status_val

                if "admin_reply" in data and data["admin_reply"] is not None:
                    reply_text = str(data["admin_reply"]).strip()
                    updates["admin_reply"] = reply_text
                    if reply_text and "replied_at" not in data:
                        updates["replied_at"] = utc_now_iso()

                if "replied_at" in data and data["replied_at"] is not None:
                    updates["replied_at"] = str(data["replied_at"]).strip()
                elif (
                    updates.get("status") == "Replied"
                    and not existing["replied_at"]
                    and "replied_at" not in updates
                ):
                    updates["replied_at"] = utc_now_iso()

                if updates:
                    assignments = ", ".join(f"{col} = ?" for col in updates)
                    values = list(updates.values()) + [contact_id]
                    conn.execute(
                        f"UPDATE contacts SET {assignments} WHERE id = ?", values
                    )
                    conn.commit()

                row = conn.execute(
                    "SELECT * FROM contacts WHERE id = ?", (contact_id,)
                ).fetchone()
                self._send_json(200, {"ok": True, "contact": _row_to_contact(row)})
            finally:
                conn.close()

    def _admin_update_review(self, review_id: int, data: dict[str, Any]) -> None:
        with DB_LOCK:
            conn = get_db()
            try:
                existing = conn.execute(
                    "SELECT * FROM reviews WHERE id = ?", (review_id,)
                ).fetchone()
                if not existing:
                    self._send_error_json(404, "Review not found")
                    return

                updates: dict[str, Any] = {}
                if "is_visible" in data:
                    updates["is_visible"] = _to_int_bool(data["is_visible"], 1)
                if "is_featured" in data:
                    updates["is_featured"] = _to_int_bool(data["is_featured"], 0)
                if "rating" in data and data["rating"] is not None:
                    try:
                        rating = int(data["rating"])
                    except (TypeError, ValueError):
                        self._send_error_json(400, "rating must be an integer")
                        return
                    if rating < 1 or rating > 5:
                        self._send_error_json(400, "rating must be between 1 and 5")
                        return
                    updates["rating"] = rating
                for field in ("author_name", "company", "website_type", "title", "comment"):
                    if field in data and data[field] is not None:
                        updates[field] = str(data[field]).strip()

                if updates:
                    assignments = ", ".join(f"{col} = ?" for col in updates)
                    values = list(updates.values()) + [review_id]
                    conn.execute(
                        f"UPDATE reviews SET {assignments} WHERE id = ?", values
                    )
                    conn.commit()

                row = conn.execute(
                    "SELECT * FROM reviews WHERE id = ?", (review_id,)
                ).fetchone()
                self._send_json(200, {"ok": True, "review": _row_to_review(row)})
            finally:
                conn.close()

    # ------------------------------------------------------------------
    # API DELETE
    # ------------------------------------------------------------------
    def _handle_api_delete(self, path: str) -> None:
        if not self._require_admin():
            return

        if match := re.match(r"^/api/admin/samples/(\d+)$", path):
            self._delete_by_id("samples", int(match.group(1)), "Sample")
            return
        if match := re.match(r"^/api/admin/orders/(\d+)$", path):
            self._delete_order_by_id(int(match.group(1)))
            return
        if match := re.match(r"^/api/admin/transactions/(\d+)$", path):
            self._delete_by_id("transactions", int(match.group(1)), "Transaction")
            return
        if match := re.match(r"^/api/admin/contacts/(\d+)$", path):
            self._delete_by_id("contacts", int(match.group(1)), "Contact")
            return
        if match := re.match(r"^/api/admin/reviews/(\d+)$", path):
            self._delete_by_id("reviews", int(match.group(1)), "Review")
            return

        self._send_error_json(404, "API endpoint not found")

    def _delete_by_id(self, table: str, row_id: int, label: str) -> None:
        with DB_LOCK:
            conn = get_db()
            try:
                cur = conn.execute(f"DELETE FROM {table} WHERE id = ?", (row_id,))
                conn.commit()
                if cur.rowcount == 0:
                    self._send_error_json(404, f"{label} not found")
                    return
                self._send_json(200, {"ok": True})
            finally:
                conn.close()

    def _delete_order_by_id(self, order_id: int) -> None:
        with DB_LOCK:
            conn = get_db()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    "UPDATE transactions SET order_id = NULL WHERE order_id = ?",
                    (order_id,),
                )
                cur = conn.execute("DELETE FROM orders WHERE id = ?", (order_id,))
                conn.commit()
                if cur.rowcount == 0:
                    self._send_error_json(404, "Order not found")
                    return
                self._send_json(200, {"ok": True})
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()


class VexaHTTPServer(ThreadingHTTPServer):
    """Threaded HTTP server with address reuse and clean disconnect handling."""

    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        exc = sys.exc_info()[1]
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


def create_server(host: str = "127.0.0.1", port: int | None = None) -> VexaHTTPServer:
    """Initialize SQLite DB and return configured VexaHTTPServer."""
    init_db()
    resolved_port = int(os.environ.get("PORT", 8000)) if port is None else port
    return VexaHTTPServer((host, resolved_port), VexaHandler)


def main() -> None:
    port = int(os.environ.get("PORT", 8000))
    server = create_server("127.0.0.1", port)
    print(f"Vexa Studio server listening on http://127.0.0.1:{port}", flush=True)
    print(f"SQLite database: {DB_PATH}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Vexa Studio server...", flush=True)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
