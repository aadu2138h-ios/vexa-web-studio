/* ==========================================================================
   Vexa Admin Portal — Client Controller
   Supports server.py REST API (Cookie + Bearer token) & static localStorage preview
   ========================================================================== */
(function (global) {
  'use strict';

  var IS_STATIC_HOST = Boolean(
    global.location && (
      global.location.protocol === 'file:' ||
      /\.github\.io$/i.test(global.location.hostname || '')
    )
  );
  var TOKEN_KEY = 'vexa_admin_token';
  var OFFLINE_DB_KEY = 'vexa_offline_db_v1';
  var OFFLINE_SESSION_KEY = 'vexa_offline_admin_session';

  var TAB_META = {
    overview: {
      title: 'Studio Overview',
      subtitle: 'Real-time revenue, active client builds, and studio operations.'
    },
    orders: {
      title: 'Orders Management',
      subtitle: 'Track briefs, negotiate pricing, update build stages, and record client payments.'
    },
    income: {
      title: 'Income & Financial Ledger',
      subtitle: 'Monitor studio cashflow, categorize expenses, and export accounting CSVs.'
    },
    contacts: {
      title: 'Customer Contacts',
      subtitle: 'Read client inquiries, track follow-ups, and reply directly via email or WhatsApp.'
    },
    samples: {
      title: 'Homepage Samples Manager',
      subtitle: 'Control which portfolio websites appear live on the Vexa homepage and in what order.'
    },
    reviews: {
      title: 'Client Reviews Manager',
      subtitle: 'Moderate public visibility and curate featured testimonials on the homepage.'
    },
    settings: {
      title: 'Studio Settings',
      subtitle: 'Manage owner credentials, session security, and studio environment.'
    }
  };

  var state = {
    activeTab: 'overview',
    email: 'admin@vexa.studio',
    overview: null,
    orders: [],
    transactions: [],
    contacts: [],
    samples: [],
    reviews: [],
    orderStatusFilter: 'All',
    orderSearch: '',
    txTypeFilter: 'all',
    txMonthFilter: '',
    txSearch: '',
    contactStatusFilter: 'All',
    contactSearch: '',
    reviewFilter: 'all',
    activeOrderId: null,
    activeContactId: null,
    confirmCallback: null
  };

  /* ------------------------------------------------------------------------
     Safe Formatting & Sanitization Utilities
     ------------------------------------------------------------------------ */
  function escapeHtml(str) {
    if (global.VexaAPI && typeof global.VexaAPI.escapeHtml === 'function') {
      return global.VexaAPI.escapeHtml(str);
    }
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCurrency(amount) {
    if (global.VexaAPI && typeof global.VexaAPI.formatCurrency === 'function') {
      return global.VexaAPI.formatCurrency(amount);
    }
    var n = Number(amount);
    if (!Number.isFinite(n)) n = 0;
    var hasCents = Math.round(n * 100) % 100 !== 0;
    return '$' + n.toLocaleString('en-US', {
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: hasCents ? 2 : 0
    });
  }

  function formatDate(isoStr) {
    if (!isoStr) return '—';
    var d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function todayYmd() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function monthLabel(ym) {
    if (!ym || ym.length < 7) return ym || '';
    var parts = ym.split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
    if (Number.isNaN(d.getTime())) return ym;
    return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  }

  function safeUrl(url) {
    if (!url || typeof url !== 'string') return '#';
    var trimmed = url.trim();
    if (!trimmed) return '#';
    if (/^(javascript|vbscript|data):/i.test(trimmed)) return '#';
    if (trimmed.indexOf('//') === 0) return '#';
    return trimmed;
  }

  function safeImageUrl(url) {
    if (!url || typeof url !== 'string') return '';
    var trimmed = url.trim();
    if (!trimmed) return '';
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(trimmed)) return trimmed;
    if (/^(javascript|vbscript|data):/i.test(trimmed)) return '';
    if (trimmed.indexOf('//') === 0) return '';
    return trimmed;
  }

  function whatsappHref(phone) {
    var digits = String(phone || '').replace(/[^\d]/g, '');
    if (digits.length < 7) return '';
    return 'https://wa.me/' + digits;
  }

  function parseTags(raw) {
    if (Array.isArray(raw)) return raw;
    if (!raw) return [];
    if (typeof raw === 'string') {
      try {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      } catch (e) {
        // fallback to comma split
      }
      return raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    }
    return [];
  }

  function slugify(text) {
    return String(text || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function showToast(msg, type) {
    var container = document.getElementById('adm-toast-container');
    if (!container) return;
    var kind = type || 'info';
    var el = document.createElement('div');
    el.className = 'adm-toast toast-' + kind;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 200);
    }, 3600);
  }

  function getStoredToken() {
    try {
      return global.sessionStorage.getItem(TOKEN_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function setStoredToken(token) {
    try {
      if (token) {
        global.sessionStorage.setItem(TOKEN_KEY, token);
      } else {
        global.sessionStorage.removeItem(TOKEN_KEY);
      }
    } catch (e) {
      // ignore storage restriction
    }
  }

  /* ------------------------------------------------------------------------
     Offline (file:// & static preview) LocalStorage Admin Engine
     ------------------------------------------------------------------------ */
  function monthsAgoYmd(months, day) {
    var now = new Date();
    var d = new Date(now.getFullYear(), now.getMonth() - months, Math.min(day || 12, 28));
    if (months === 0 && d > now) d = now;
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + dd;
  }

  function ensureOfflineDb() {
    var db = null;
    try {
      var raw = global.localStorage.getItem(OFFLINE_DB_KEY);
      if (raw) db = JSON.parse(raw);
    } catch (e) {
      db = null;
    }
    if (!db || !Array.isArray(db.samples)) {
      db = {
        nextOrderSeq: 1005,
        samples: [
          {
            id: 1, slug: 'lumina-cafe', title: 'Lumina Artisan Roasters', category: 'Food & Cafe',
            description: 'Warm espresso-toned specialty cafe website with filterable seasonal menu, story section, and table reservations.',
            target_url: 'samples/lumina-cafe/index.html', preview_theme: 'espresso', preview_image: '',
            price_label: 'From $399', turnaround: '4 days', tags: ['Menu', 'Reservations', 'Mobile First'],
            show_on_home: 1, sort_order: 1, created_at: new Date().toISOString()
          },
          {
            id: 2, slug: 'aura-fashion', title: 'AURA Streetwear Studio', category: 'E-Commerce',
            description: 'Editorial black-and-bone streetwear storefront with category filtering, lookbook grid, and interactive cart drawer.',
            target_url: 'samples/aura-fashion/index.html', preview_theme: 'noir-fashion', preview_image: '',
            price_label: 'From $1,199', turnaround: '10 days', tags: ['Storefront', 'Cart', 'Lookbook'],
            show_on_home: 1, sort_order: 2, created_at: new Date().toISOString()
          },
          {
            id: 3, slug: 'novatech-saas', title: 'NovaTech Cloud AI', category: 'SaaS & Tech',
            description: 'High-converting B2B AI analytics landing page featuring dark slate UI, monthly/annual pricing toggle, and demo waitlist.',
            target_url: 'samples/novatech-saas/index.html', preview_theme: 'indigo-saas', preview_image: '',
            price_label: 'From $899', turnaround: '7 days', tags: ['Pricing Toggle', 'Dark UI', 'Waitlist'],
            show_on_home: 1, sort_order: 3, created_at: new Date().toISOString()
          },
          {
            id: 4, slug: 'zenith-fitness', title: 'Zenith Performance Club', category: 'Fitness & Studio',
            description: 'Athletic training club site with interactive weekly class schedule by day, coach spotlights, and 7-day trial pass signup.',
            target_url: 'samples/zenith-fitness/index.html', preview_theme: 'emerald-fit', preview_image: '',
            price_label: 'From $599', turnaround: '5 days', tags: ['Schedule', 'Membership', 'Coaches'],
            show_on_home: 1, sort_order: 4, created_at: new Date().toISOString()
          },
          {
            id: 5, slug: 'verdant-estates', title: 'Verdant Luxury Estates', category: 'Real Estate',
            description: 'Architectural property showcase with sand-and-forest palette, filterable listings, detail modal, and private tour form.',
            target_url: 'samples/verdant-estates/index.html', preview_theme: 'sand-estate', preview_image: '',
            price_label: 'From $999', turnaround: '8 days', tags: ['Listings', 'Filter', 'Viewing Form'],
            show_on_home: 1, sort_order: 5, created_at: new Date().toISOString()
          },
          {
            id: 6, slug: 'pulse-clinic', title: 'Pulse Dental & Wellness', category: 'Healthcare',
            description: 'Calm clinical trust design with service tabs, specialist doctor profiles, and streamlined online appointment booking.',
            target_url: 'samples/pulse-clinic/index.html', preview_theme: 'teal-clinic', preview_image: '',
            price_label: 'From $649', turnaround: '6 days', tags: ['Appointments', 'Doctors', 'Trust UI'],
            show_on_home: 1, sort_order: 6, created_at: new Date().toISOString()
          }
        ],
        orders: [],
        reviews: [],
        contacts: []
      };
    }
    if (!Array.isArray(db.orders)) db.orders = [];
    if (!Array.isArray(db.reviews)) db.reviews = [];
    if (!Array.isArray(db.contacts)) db.contacts = [];
    if (!db._adminSeeded) {
      if (!Array.isArray(db.transactions) || db.transactions.length === 0) {
        db.transactions = [
          { id: 1, type: 'income', title: 'VX-1001 Kickoff Deposit', category: 'Client Payment', amount: 650, order_id: 1, customer_name: 'Elena Vance', payment_method: 'Stripe', tx_date: monthsAgoYmd(3, 10), notes: 'Initial 50% deposit', created_at: new Date().toISOString() },
          { id: 2, type: 'income', title: 'VX-1001 Final Payment', category: 'Client Payment', amount: 649, order_id: 1, customer_name: 'Elena Vance', payment_method: 'Stripe', tx_date: monthsAgoYmd(2, 18), notes: 'Launch settlement', created_at: new Date().toISOString() },
          { id: 3, type: 'expense', title: 'Cloud Hosting & Edge CDN', category: 'Infrastructure', amount: 49, order_id: null, customer_name: 'Cloudflare', payment_method: 'Corporate Card', tx_date: monthsAgoYmd(2, 22), notes: 'Monthly hosting cluster', created_at: new Date().toISOString() },
          { id: 4, type: 'income', title: 'VX-1002 Kickoff Deposit', category: 'Client Payment', amount: 450, order_id: 2, customer_name: 'Devon Brooks', payment_method: 'Bank Transfer', tx_date: monthsAgoYmd(1, 15), notes: '50% SaaS deposit', created_at: new Date().toISOString() },
          { id: 5, type: 'expense', title: 'Design Tools & Font License', category: 'Software', amount: 79, order_id: null, customer_name: 'Figma', payment_method: 'Corporate Card', tx_date: monthsAgoYmd(1, 20), notes: 'Studio seat & type license', created_at: new Date().toISOString() },
          { id: 6, type: 'income', title: 'VX-1003 Staging Milestone', category: 'Client Payment', amount: 350, order_id: 3, customer_name: 'Maya Lin', payment_method: 'Stripe', tx_date: monthsAgoYmd(0, 5), notes: 'Staging delivery deposit', created_at: new Date().toISOString() }
        ];
      }
      if (db.contacts.length === 0) {
        db.contacts = [
          { id: 1, name: 'Daniel Brooks', email: 'daniel@oakridgeclinic.com', phone: '+1 (555) 392-1104', subject: 'Custom patient intake portal quote', message: 'We loved the Pulse Dental sample and need a multi-location clinic website with online appointment booking.', status: 'Unread', admin_reply: '', replied_at: '', created_at: new Date().toISOString() },
          { id: 2, name: 'Priya Nair', email: 'priya@kettleroast.co', phone: '+1 (555) 841-2290', subject: 'Coffee roastery menu & table booking site', message: 'Looking to refresh our cafe site similar to Lumina Artisan Roasters.', status: 'Unread', admin_reply: '', replied_at: '', created_at: new Date().toISOString() }
        ];
      }
      db.adminPassword = db.adminPassword || 'vexa2026';
      db.adminEmail = db.adminEmail || 'admin@vexa.studio';
      db._adminSeeded = true;
      saveOfflineDb(db);
    }
    return db;
  }

  function saveOfflineDb(db) {
    try {
      global.localStorage.setItem(OFFLINE_DB_KEY, JSON.stringify(db));
    } catch (e) {
      // ignore quota errors
    }
  }

  function offlineComputeOverview(db) {
    var orders = db.orders || [];
    var txs = db.transactions || [];
    var contacts = db.contacts || [];
    var samples = db.samples || [];
    var reviews = db.reviews || [];

    var activeOrders = orders.filter(function (o) { return o.status !== 'Cancelled'; });
    var newCount = orders.filter(function (o) { return o.status === 'New'; }).length;
    var inProgressCount = orders.filter(function (o) { return o.status === 'In Progress' || o.status === 'Review'; }).length;
    var completedCount = orders.filter(function (o) { return o.status === 'Completed'; }).length;
    var expectedRev = activeOrders.reduce(function (s, o) { return s + (Number(o.agreed_price) || 0); }, 0);
    var collected = orders.reduce(function (s, o) { return s + (Number(o.paid_amount) || 0); }, 0);
    var pending = activeOrders.reduce(function (s, o) { return s + Math.max(0, (Number(o.agreed_price) || 0) - (Number(o.paid_amount) || 0)); }, 0);

    var totalIncome = txs.filter(function (t) { return t.type === 'income'; }).reduce(function (s, t) { return s + (Number(t.amount) || 0); }, 0);
    var totalExpenses = txs.filter(function (t) { return t.type === 'expense'; }).reduce(function (s, t) { return s + (Number(t.amount) || 0); }, 0);

    var monthMap = {};
    var now = new Date();
    for (var i = -5; i <= 0; i++) {
      var d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      var ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      monthMap[ym] = { month: ym, income: 0, expense: 0 };
    }
    txs.forEach(function (t) {
      var ym = String(t.tx_date || '').slice(0, 7);
      if (ym.length === 7) {
        if (!monthMap[ym]) monthMap[ym] = { month: ym, income: 0, expense: 0 };
        monthMap[ym][t.type] += Number(t.amount) || 0;
      }
    });
    var monthlySeries = Object.keys(monthMap).sort().map(function (k) { return monthMap[k]; });
    var visReviews = reviews.filter(function (r) { return Number(r.is_visible) === 1; });
    var avgRating = visReviews.length ? Math.round((visReviews.reduce(function (s, r) { return s + Number(r.rating || 5); }, 0) / visReviews.length) * 10) / 10 : 0;

    return {
      ok: true,
      orders: {
        total: orders.length,
        new_count: newCount,
        in_progress_count: inProgressCount,
        completed_count: completedCount,
        expected_revenue: expectedRev,
        collected_from_orders: collected,
        pending_receivables: pending
      },
      income: {
        total_income: totalIncome,
        total_expenses: totalExpenses,
        net_profit: totalIncome - totalExpenses,
        monthly_series: monthlySeries
      },
      contacts: {
        total: contacts.length,
        unread_count: contacts.filter(function (c) { return c.status === 'Unread'; }).length
      },
      samples: {
        total: samples.length,
        home_count: samples.filter(function (s) { return Number(s.show_on_home) === 1; }).length
      },
      reviews: {
        total: reviews.length,
        visible_count: visReviews.length,
        avg_rating: avgRating
      }
    };
  }

  function makeHttpError(status, msg) {
    var err = new Error(msg);
    err.status = status;
    return err;
  }

  function nextId(list) {
    return list.reduce(function (m, item) { return Math.max(m, Number(item.id) || 0); }, 0) + 1;
  }

  function offlineAdminRequest(method, path, body) {
    var db = ensureOfflineDb();
    var m = (method || 'GET').toUpperCase();
    var sessionEmail = '';
    try { sessionEmail = global.sessionStorage.getItem(OFFLINE_SESSION_KEY) || ''; } catch (e) {}

    if (path === '/api/admin/login' && m === 'POST') {
      var email = String((body && body.email) || '').trim();
      var pwd = String((body && body.password) || '');
      if (email.toLowerCase() !== (db.adminEmail || 'admin@vexa.studio').toLowerCase() || pwd !== (db.adminPassword || 'vexa2026')) {
        return Promise.reject(makeHttpError(401, 'Invalid email or password'));
      }
      try { global.sessionStorage.setItem(OFFLINE_SESSION_KEY, db.adminEmail); } catch (e) {}
      setStoredToken('offline-preview-token');
      return Promise.resolve({ ok: true, token: 'offline-preview-token', email: db.adminEmail });
    }

    if (path === '/api/admin/logout' && m === 'POST') {
      try { global.sessionStorage.removeItem(OFFLINE_SESSION_KEY); } catch (e) {}
      setStoredToken('');
      return Promise.resolve({ ok: true });
    }

    if (!sessionEmail && !getStoredToken()) {
      return Promise.reject(makeHttpError(401, 'Admin authentication required'));
    }

    if (path === '/api/admin/me' && m === 'GET') {
      return Promise.resolve({ ok: true, email: db.adminEmail || 'admin@vexa.studio' });
    }
    if (path === '/api/admin/password' && m === 'POST') {
      if (!body || body.current_password !== (db.adminPassword || 'vexa2026')) {
        return Promise.reject(makeHttpError(400, 'Current password is incorrect'));
      }
      if (!body.new_password || String(body.new_password).length < 6) {
        return Promise.reject(makeHttpError(400, 'New password must be at least 6 characters long'));
      }
      db.adminPassword = String(body.new_password);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, message: 'Password updated successfully' });
    }
    if (path === '/api/admin/overview' && m === 'GET') {
      return Promise.resolve(offlineComputeOverview(db));
    }
    if (path === '/api/admin/orders' && m === 'GET') {
      return Promise.resolve({ ok: true, orders: db.orders.slice() });
    }
    if (path === '/api/admin/transactions' && m === 'GET') {
      var sortedTx = db.transactions.slice().sort(function (a, b) {
        return String(b.tx_date).localeCompare(String(a.tx_date)) || b.id - a.id;
      });
      return Promise.resolve({ ok: true, transactions: sortedTx });
    }
    if (path === '/api/admin/transactions' && m === 'POST') {
      var tx = {
        id: nextId(db.transactions),
        type: body.type,
        title: String(body.title || '').trim(),
        category: String(body.category || 'General').trim(),
        amount: Math.round(Number(body.amount) * 100) / 100,
        order_id: body.order_id || null,
        customer_name: String(body.customer_name || '').trim(),
        payment_method: String(body.payment_method || '').trim(),
        tx_date: String(body.tx_date || todayYmd()),
        notes: String(body.notes || '').trim(),
        created_at: new Date().toISOString()
      };
      db.transactions.unshift(tx);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, transaction: tx });
    }
    if (path === '/api/admin/contacts' && m === 'GET') {
      return Promise.resolve({ ok: true, contacts: db.contacts.slice() });
    }
    if (path === '/api/admin/samples' && m === 'GET') {
      var sortedSamples = db.samples.slice().sort(function (a, b) {
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || a.id - b.id;
      });
      return Promise.resolve({ ok: true, samples: sortedSamples });
    }
    if (path === '/api/admin/samples' && m === 'POST') {
      var maxSort = db.samples.reduce(function (mx, s) { return Math.max(mx, Number(s.sort_order) || 0); }, 0);
      var newSample = {
        id: nextId(db.samples),
        slug: slugify(body.slug || body.title) || ('sample-' + Date.now()),
        title: String(body.title || '').trim(),
        category: String(body.category || '').trim(),
        description: String(body.description || '').trim(),
        target_url: String(body.target_url || '').trim(),
        preview_theme: String(body.preview_theme || 'custom'),
        preview_image: String(body.preview_image || '').trim(),
        price_label: String(body.price_label || '').trim(),
        turnaround: String(body.turnaround || '').trim(),
        tags: parseTags(body.tags),
        show_on_home: Number(body.show_on_home) ? 1 : 0,
        sort_order: body.sort_order !== undefined && body.sort_order !== '' ? Number(body.sort_order) : maxSort + 1,
        created_at: new Date().toISOString()
      };
      db.samples.push(newSample);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, sample: newSample });
    }
    if (path === '/api/admin/reviews' && m === 'GET') {
      return Promise.resolve({ ok: true, reviews: db.reviews.slice() });
    }

    var payMatch = path.match(/^\/api\/admin\/orders\/(\d+)\/payment$/);
    if (payMatch && m === 'POST') {
      var oid = Number(payMatch[1]);
      var ord = db.orders.find(function (o) { return Number(o.id) === oid; });
      if (!ord) return Promise.reject(makeHttpError(404, 'Order not found'));
      var amt = Math.round(Number(body.amount) * 100) / 100;
      ord.paid_amount = Math.round(((Number(ord.paid_amount) || 0) + amt) * 100) / 100;
      ord.updated_at = new Date().toISOString();
      var ptx = {
        id: nextId(db.transactions),
        type: 'income',
        title: (body.title || (ord.order_code + ' Payment')),
        category: body.category || 'Client Payment',
        amount: amt,
        order_id: oid,
        customer_name: ord.customer_name,
        payment_method: body.payment_method || 'Stripe',
        tx_date: body.tx_date || todayYmd(),
        notes: body.notes || '',
        created_at: new Date().toISOString()
      };
      db.transactions.unshift(ptx);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, order: ord, transaction: ptx });
    }

    var ordMatch = path.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (ordMatch) {
      var idO = Number(ordMatch[1]);
      var idxO = db.orders.findIndex(function (o) { return Number(o.id) === idO; });
      if (idxO === -1) return Promise.reject(makeHttpError(404, 'Order not found'));
      if (m === 'PATCH') {
        Object.assign(db.orders[idxO], body, { updated_at: new Date().toISOString() });
        saveOfflineDb(db);
        return Promise.resolve({ ok: true, order: db.orders[idxO] });
      }
      if (m === 'DELETE') {
        db.orders.splice(idxO, 1);
        saveOfflineDb(db);
        return Promise.resolve({ ok: true });
      }
    }

    var txMatch = path.match(/^\/api\/admin\/transactions\/(\d+)$/);
    if (txMatch && m === 'DELETE') {
      var idT = Number(txMatch[1]);
      db.transactions = db.transactions.filter(function (t) { return Number(t.id) !== idT; });
      saveOfflineDb(db);
      return Promise.resolve({ ok: true });
    }

    var cMatch = path.match(/^\/api\/admin\/contacts\/(\d+)$/);
    if (cMatch) {
      var idC = Number(cMatch[1]);
      var idxC = db.contacts.findIndex(function (c) { return Number(c.id) === idC; });
      if (idxC === -1) return Promise.reject(makeHttpError(404, 'Contact not found'));
      if (m === 'PATCH') {
        Object.assign(db.contacts[idxC], body);
        if (body.admin_reply) db.contacts[idxC].replied_at = new Date().toISOString();
        saveOfflineDb(db);
        return Promise.resolve({ ok: true, contact: db.contacts[idxC] });
      }
      if (m === 'DELETE') {
        db.contacts.splice(idxC, 1);
        saveOfflineDb(db);
        return Promise.resolve({ ok: true });
      }
    }

    var sMatch = path.match(/^\/api\/admin\/samples\/(\d+)$/);
    if (sMatch) {
      var idS = Number(sMatch[1]);
      var idxS = db.samples.findIndex(function (s) { return Number(s.id) === idS; });
      if (idxS === -1) return Promise.reject(makeHttpError(404, 'Sample not found'));
      if (m === 'PATCH') {
        var patchData = Object.assign({}, body);
        if (patchData.tags !== undefined) patchData.tags = parseTags(patchData.tags);
        if (patchData.show_on_home !== undefined) patchData.show_on_home = Number(patchData.show_on_home) ? 1 : 0;
        if (patchData.sort_order !== undefined) patchData.sort_order = Number(patchData.sort_order);
        Object.assign(db.samples[idxS], patchData);
        saveOfflineDb(db);
        return Promise.resolve({ ok: true, sample: db.samples[idxS] });
      }
      if (m === 'DELETE') {
        db.samples.splice(idxS, 1);
        saveOfflineDb(db);
        return Promise.resolve({ ok: true });
      }
    }

    var rMatch = path.match(/^\/api\/admin\/reviews\/(\d+)$/);
    if (rMatch) {
      var idR = Number(rMatch[1]);
      var idxR = db.reviews.findIndex(function (r) { return Number(r.id) === idR; });
      if (idxR === -1) return Promise.reject(makeHttpError(404, 'Review not found'));
      if (m === 'PATCH') {
        Object.assign(db.reviews[idxR], body);
        saveOfflineDb(db);
        return Promise.resolve({ ok: true, review: db.reviews[idxR] });
      }
      if (m === 'DELETE') {
        db.reviews.splice(idxR, 1);
        saveOfflineDb(db);
        return Promise.resolve({ ok: true });
      }
    }

    return Promise.reject(makeHttpError(404, 'Offline endpoint not found'));
  }

  /* ------------------------------------------------------------------------
     API Transport (with automatic VexaAPI compatibility + standalone fetch)
     ------------------------------------------------------------------------ */
  function apiCall(path, options) {
    var opts = options || {};
    var method = (opts.method || 'GET').toUpperCase();
    var body = opts.body;

    if (IS_STATIC_HOST) {
      return offlineAdminRequest(method, path, body);
    }

    if (global.VexaAPI && typeof global.VexaAPI.request === 'function') {
      return global.VexaAPI.request(path, opts).catch(function (err) {
        if (err && err.status === 401 && path !== '/api/admin/login' && path !== '/api/admin/me') {
          handleSessionExpired();
        }
        throw err;
      });
    }

    var headers = { 'Accept': 'application/json' };
    var token = getStoredToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;

    var fetchOpts = {
      method: method,
      credentials: 'include',
      headers: headers
    };

    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = typeof body === 'string' ? body : JSON.stringify(body);
    }

    return global.fetch(path, fetchOpts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var message = (data && (data.error || data.message)) || ('Request failed (' + res.status + ')');
          var err = makeHttpError(res.status, message);
          err.data = data;
          if (res.status === 401 && path !== '/api/admin/login' && path !== '/api/admin/me') {
            handleSessionExpired();
          }
          throw err;
        }
        return data;
      });
    });
  }

  /* ------------------------------------------------------------------------
     Auth Flow & Shell Switching
     ------------------------------------------------------------------------ */
  function showView(viewName) {
    var loadingEl = document.getElementById('auth-loading');
    var loginEl = document.getElementById('login-view');
    var dashEl = document.getElementById('dashboard-view');

    loadingEl.classList.toggle('hidden', viewName !== 'loading');
    loginEl.classList.toggle('hidden', viewName !== 'login');
    dashEl.classList.toggle('hidden', viewName !== 'dashboard');
  }

  function handleSessionExpired() {
    setStoredToken('');
    showView('login');
    showToast('Your admin session expired. Please sign in again.', 'warn');
  }

  function checkSessionOnBoot() {
    if (IS_STATIC_HOST) {
      var banner = document.getElementById('offline-banner');
      if (banner) banner.classList.remove('hidden');
      var modeEl = document.getElementById('settings-mode');
      if (modeEl) modeEl.textContent = 'Offline Preview (Browser localStorage)';
    }

    showView('loading');
    apiCall('/api/admin/me')
      .then(function (data) {
        state.email = (data && data.email) || 'admin@vexa.studio';
        enterDashboard();
      })
      .catch(function () {
        showView('login');
      });
  }

  function enterDashboard() {
    var emailEl = document.getElementById('sidebar-admin-email');
    var settingsEmailEl = document.getElementById('settings-email');
    var avatarEl = document.getElementById('sidebar-avatar');
    if (emailEl) emailEl.textContent = state.email;
    if (settingsEmailEl) settingsEmailEl.textContent = state.email;
    if (avatarEl) avatarEl.textContent = (state.email || 'A').charAt(0).toUpperCase();

    showView('dashboard');
    loadAllDashboardData();
  }

  /* ------------------------------------------------------------------------
     Data Hydration
     ------------------------------------------------------------------------ */
  function loadAllDashboardData() {
    return Promise.all([
      apiCall('/api/admin/overview'),
      apiCall('/api/admin/orders'),
      apiCall('/api/admin/transactions'),
      apiCall('/api/admin/contacts'),
      apiCall('/api/admin/samples'),
      apiCall('/api/admin/reviews')
    ]).then(function (results) {
      state.overview = results[0];
      state.orders = results[1].orders || [];
      state.transactions = results[2].transactions || [];
      state.contacts = results[3].contacts || [];
      state.samples = results[4].samples || [];
      state.reviews = results[5].reviews || [];
      renderEverything();
    }).catch(function (err) {
      if (err && err.status !== 401) {
        showToast(err.message || 'Failed to load studio data', 'error');
      }
    });
  }

  function refreshOverviewOnly() {
    return apiCall('/api/admin/overview').then(function (data) {
      state.overview = data;
      updateNavBadges();
      renderOverview();
    }).catch(function () {});
  }

  function renderEverything() {
    updateNavBadges();
    renderOverview();
    renderOrders();
    renderIncome();
    renderContacts();
    renderSamples();
    renderReviews();
  }

  function updateNavBadges() {
    var activeOrdersCount = state.orders.filter(function (o) {
      return o.status !== 'Completed' && o.status !== 'Cancelled';
    }).length;
    var ordersBadge = document.getElementById('nav-badge-orders');
    if (ordersBadge) {
      ordersBadge.textContent = String(activeOrdersCount);
      ordersBadge.classList.toggle('hidden', activeOrdersCount === 0);
    }

    var unreadCount = state.contacts.filter(function (c) { return c.status === 'Unread'; }).length;
    var contactsBadge = document.getElementById('nav-badge-contacts');
    if (contactsBadge) {
      contactsBadge.textContent = String(unreadCount);
      contactsBadge.classList.toggle('hidden', unreadCount === 0);
    }

    var liveSamples = state.samples.filter(function (s) { return Number(s.show_on_home) === 1; }).length;
    var samplesBadge = document.getElementById('nav-badge-samples');
    if (samplesBadge) {
      samplesBadge.textContent = liveSamples + '/' + state.samples.length;
    }
  }

  /* ------------------------------------------------------------------------
     Pure SVG Monthly Income vs Expenses Chart
     ------------------------------------------------------------------------ */
  function buildMonthlySeriesFromTransactions() {
    var map = {};
    var now = new Date();
    for (var i = -5; i <= 0; i++) {
      var d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      var ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      map[ym] = { month: ym, income: 0, expense: 0 };
    }
    state.transactions.forEach(function (t) {
      var ym = String(t.tx_date || '').slice(0, 7);
      if (ym.length === 7 && ym.indexOf('-') === 4) {
        if (!map[ym]) map[ym] = { month: ym, income: 0, expense: 0 };
        if (t.type === 'income') map[ym].income += Number(t.amount) || 0;
        if (t.type === 'expense') map[ym].expense += Number(t.amount) || 0;
      }
    });
    return Object.keys(map).sort().slice(-6).map(function (k) { return map[k]; });
  }

  function renderMonthlyBarChart(containerEl, series) {
    if (!containerEl) return;
    var data = (series && series.length) ? series.slice(-6) : buildMonthlySeriesFromTransactions();
    if (!data.length) {
      containerEl.innerHTML = '<div class="adm-empty">No monthly transaction data yet.</div>';
      return;
    }

    var maxVal = 100;
    data.forEach(function (d) {
      maxVal = Math.max(maxVal, Number(d.income) || 0, Number(d.expense) || 0);
    });
    var niceStep = Math.pow(10, Math.floor(Math.log10(maxVal))) / 2;
    if (niceStep < 50) niceStep = 50;
    var yMax = Math.ceil((maxVal * 1.12) / niceStep) * niceStep;

    var W = 620;
    var H = 240;
    var padL = 56;
    var padR = 16;
    var padT = 18;
    var padB = 34;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var groupW = plotW / data.length;
    var barW = Math.min(24, Math.max(12, groupW * 0.24));

    var gridHtml = '';
    for (var g = 0; g <= 4; g++) {
      var val = (yMax / 4) * g;
      var y = padT + plotH - (plotH * (g / 4));
      gridHtml += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="#E2E8F0" stroke-dasharray="' + (g === 0 ? '' : '4 4') + '"/>';
      gridHtml += '<text x="' + (padL - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" fill="#64748B" font-size="11" font-family="inherit">' + escapeHtml(formatCurrency(Math.round(val))) + '</text>';
    }

    var barsHtml = '';
    data.forEach(function (item, idx) {
      var cx = padL + groupW * idx + groupW / 2;
      var inc = Number(item.income) || 0;
      var exp = Number(item.expense) || 0;
      var incH = (inc / yMax) * plotH;
      var expH = (exp / yMax) * plotH;
      var incY = padT + plotH - incH;
      var expY = padT + plotH - expH;
      var label = monthLabel(item.month);

      var incBarH = inc > 0 ? Math.max(3, incH) : 0;
      var expBarH = exp > 0 ? Math.max(3, expH) : 0;

      barsHtml += '<g>';
      if (incBarH > 0) {
        barsHtml += '<rect class="adm-chart-bar" x="' + (cx - barW - 2).toFixed(1) + '" y="' + (padT + plotH - incBarH).toFixed(1) + '" width="' + barW + '" height="' + incBarH.toFixed(1) + '" rx="4" fill="#10B981"><title>' + escapeHtml(label) + ' Income: ' + escapeHtml(formatCurrency(inc)) + '</title></rect>';
      }
      if (expBarH > 0) {
        barsHtml += '<rect class="adm-chart-bar" x="' + (cx + 2).toFixed(1) + '" y="' + (padT + plotH - expBarH).toFixed(1) + '" width="' + barW + '" height="' + expBarH.toFixed(1) + '" rx="4" fill="#EF4444"><title>' + escapeHtml(label) + ' Expenses: ' + escapeHtml(formatCurrency(exp)) + '</title></rect>';
      }
      if (inc > 0) {
        barsHtml += '<text x="' + (cx - barW / 2 - 2).toFixed(1) + '" y="' + Math.max(12, incY - 5).toFixed(1) + '" text-anchor="middle" fill="#065F46" font-size="10" font-weight="600" font-family="inherit">' + escapeHtml(formatCurrency(inc)) + '</text>';
      }
      barsHtml += '<text x="' + cx.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" fill="#475569" font-size="11.5" font-weight="600" font-family="inherit">' + escapeHtml(label) + '</text>';
      barsHtml += '</g>';
    });

    containerEl.innerHTML =
      '<svg class="adm-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Monthly Income vs Expenses Chart">' +
        gridHtml +
        barsHtml +
      '</svg>';
  }

  /* ------------------------------------------------------------------------
     Overview Section
     ------------------------------------------------------------------------ */
  function renderOverview() {
    var ov = state.overview || offlineComputeOverview({
      orders: state.orders, transactions: state.transactions, contacts: state.contacts, samples: state.samples, reviews: state.reviews
    });
    var oStats = ov.orders || {};
    var iStats = ov.income || {};
    var cStats = ov.contacts || {};
    var sStats = ov.samples || {};

    var totalIncome = Number(iStats.total_income) || 0;
    var totalExpenses = Number(iStats.total_expenses) || 0;
    var netProfit = Number(iStats.net_profit) || (totalIncome - totalExpenses);
    var pendingRec = Number(oStats.pending_receivables) || 0;
    var activeOrders = (Number(oStats.new_count) || 0) + (Number(oStats.in_progress_count) || 0);
    var unreadContacts = Number(cStats.unread_count) || 0;
    var homeSamples = Number(sStats.home_count) || 0;
    var totalSamples = Number(sStats.total) || 0;
    var profitMargin = totalIncome > 0 ? Math.round((netProfit / totalIncome) * 100) : 0;

    var kpisEl = document.getElementById('overview-kpis');
    kpisEl.innerHTML =
      '<div class="adm-kpi-card is-clickable" data-jump-tab="income">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Total Collected Income</span><span class="adm-kpi-icon tone-emerald">$</span></div>' +
        '<div class="adm-kpi-val">' + escapeHtml(formatCurrency(totalIncome)) + '</div>' +
        '<div class="adm-kpi-sub">Expenses: ' + escapeHtml(formatCurrency(totalExpenses)) + ' recorded</div>' +
      '</div>' +
      '<div class="adm-kpi-card is-clickable" data-jump-tab="orders">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Pending Receivables</span><span class="adm-kpi-icon tone-amber">&#8987;</span></div>' +
        '<div class="adm-kpi-val">' + escapeHtml(formatCurrency(pendingRec)) + '</div>' +
        '<div class="adm-kpi-sub">Expected total: ' + escapeHtml(formatCurrency(oStats.expected_revenue || 0)) + '</div>' +
      '</div>' +
      '<div class="adm-kpi-card is-clickable" data-jump-tab="income">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Net Studio Profit</span><span class="adm-kpi-icon tone-indigo">%</span></div>' +
        '<div class="adm-kpi-val">' + escapeHtml(formatCurrency(netProfit)) + '</div>' +
        '<div class="adm-kpi-sub">' + profitMargin + '% operating margin</div>' +
      '</div>' +
      '<div class="adm-kpi-card is-clickable" data-jump-tab="orders">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Active Orders</span><span class="adm-kpi-icon tone-sky">&#9881;</span></div>' +
        '<div class="adm-kpi-val">' + activeOrders + '</div>' +
        '<div class="adm-kpi-sub">' + (oStats.new_count || 0) + ' New &middot; ' + (oStats.in_progress_count || 0) + ' In Build/Review &middot; ' + (oStats.completed_count || 0) + ' Done</div>' +
      '</div>' +
      '<div class="adm-kpi-card is-clickable" data-jump-tab="contacts">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Unread Contacts</span><span class="adm-kpi-icon tone-rose">&#9993;</span></div>' +
        '<div class="adm-kpi-val">' + unreadContacts + '</div>' +
        '<div class="adm-kpi-sub">' + (cStats.total || 0) + ' total customer inquiries</div>' +
      '</div>' +
      '<div class="adm-kpi-card is-clickable" data-jump-tab="samples">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Live Homepage Samples</span><span class="adm-kpi-icon tone-emerald">&#9733;</span></div>' +
        '<div class="adm-kpi-val">' + homeSamples + ' / ' + totalSamples + '</div>' +
        '<div class="adm-kpi-sub">Click to toggle showcase visibility</div>' +
      '</div>';

    renderMonthlyBarChart(document.getElementById('overview-chart'), iStats.monthly_series);

    // Order pipeline bars
    var pipeEl = document.getElementById('overview-pipeline');
    var stages = [
      { label: 'New Briefs', status: 'New', color: '#4F46E5' },
      { label: 'In Progress', status: 'In Progress', color: '#0EA5E9' },
      { label: 'Client Review', status: 'Review', color: '#F59E0B' },
      { label: 'Completed', status: 'Completed', color: '#10B981' },
      { label: 'Cancelled', status: 'Cancelled', color: '#94A3B8' }
    ];
    var totalOrd = Math.max(1, state.orders.length);
    pipeEl.innerHTML = stages.map(function (st) {
      var count = state.orders.filter(function (o) { return o.status === st.status; }).length;
      var pct = Math.round((count / totalOrd) * 100);
      return (
        '<div class="adm-pipe-row">' +
          '<div class="adm-pipe-label"><span>' + escapeHtml(st.label) + '</span><span>' + count + ' (' + pct + '%)</span></div>' +
          '<div class="adm-pipe-track"><div class="adm-pipe-fill" style="width:' + pct + '%;background:' + st.color + ';"></div></div>' +
        '</div>'
      );
    }).join('');

    // Recent orders widget
    var recOrdEl = document.getElementById('overview-recent-orders');
    var recentOrders = state.orders.slice(0, 5);
    if (!recentOrders.length) {
      recOrdEl.innerHTML = '<div class="adm-empty">No client orders yet.</div>';
    } else {
      recOrdEl.innerHTML = recentOrders.map(function (o) {
        var bal = Math.max(0, (Number(o.agreed_price) || 0) - (Number(o.paid_amount) || 0));
        return (
          '<div class="adm-mini-row" data-open-order="' + o.id + '">' +
            '<div class="adm-mini-main">' +
              '<strong>' + escapeHtml(o.order_code) + ' &middot; ' + escapeHtml(o.customer_name) + '</strong>' +
              '<span>' + escapeHtml(o.package_name) + (o.company_name ? ' &middot; ' + escapeHtml(o.company_name) : '') + '</span>' +
            '</div>' +
            '<div class="adm-mini-side">' +
              statusBadgeHtml(o.status, 'order') +
              '<span class="adm-cell-sub">' + (bal > 0 ? 'Due ' + escapeHtml(formatCurrency(bal)) : 'Paid ' + escapeHtml(formatCurrency(o.paid_amount))) + '</span>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    // Recent unread/active contacts widget
    var recContEl = document.getElementById('overview-recent-contacts');
    var priorityContacts = state.contacts.slice().sort(function (a, b) {
      var rank = { Unread: 0, 'In Conversation': 1, Replied: 2, Archived: 3 };
      return (rank[a.status] !== undefined ? rank[a.status] : 9) - (rank[b.status] !== undefined ? rank[b.status] : 9);
    }).slice(0, 5);

    if (!priorityContacts.length) {
      recContEl.innerHTML = '<div class="adm-empty">No customer messages yet.</div>';
    } else {
      recContEl.innerHTML = priorityContacts.map(function (c) {
        return (
          '<div class="adm-mini-row" data-open-contact="' + c.id + '">' +
            '<div class="adm-mini-main">' +
              '<strong>' + escapeHtml(c.name) + ' &mdash; ' + escapeHtml(c.subject) + '</strong>' +
              '<span>' + escapeHtml(c.email) + ' &middot; ' + escapeHtml(formatDate(c.created_at)) + '</span>' +
            '</div>' +
            '<div class="adm-mini-side">' +
              statusBadgeHtml(c.status, 'contact') +
            '</div>' +
          '</div>'
        );
      }).join('');
    }
  }

  function statusBadgeHtml(status, kind) {
    var map = kind === 'order' ? {
      'New': 'badge-new',
      'In Progress': 'badge-progress',
      'Review': 'badge-review',
      'Completed': 'badge-completed',
      'Cancelled': 'badge-cancelled'
    } : {
      'Unread': 'badge-unread',
      'In Conversation': 'badge-convo',
      'Replied': 'badge-replied',
      'Archived': 'badge-archived'
    };
    var cls = map[status] || 'badge-cancelled';
    return '<span class="adm-badge ' + cls + '">' + escapeHtml(status) + '</span>';
  }

  /* ------------------------------------------------------------------------
     Orders Management
     ------------------------------------------------------------------------ */
  function renderOrders() {
    var statuses = ['All', 'New', 'In Progress', 'Review', 'Completed', 'Cancelled'];
    var pillsEl = document.getElementById('orders-status-pills');
    pillsEl.innerHTML = statuses.map(function (st) {
      var cnt = st === 'All'
        ? state.orders.length
        : state.orders.filter(function (o) { return o.status === st; }).length;
      var active = state.orderStatusFilter === st ? ' active' : '';
      return '<button type="button" class="adm-pill' + active + '" data-order-status="' + escapeHtml(st) + '">' +
        escapeHtml(st) + ' <span class="adm-pill-count">' + cnt + '</span></button>';
    }).join('');

    var q = state.orderSearch.trim().toLowerCase();
    var filtered = state.orders.filter(function (o) {
      if (state.orderStatusFilter !== 'All' && o.status !== state.orderStatusFilter) return false;
      if (!q) return true;
      return (
        String(o.order_code || '').toLowerCase().indexOf(q) !== -1 ||
        String(o.customer_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(o.customer_email || '').toLowerCase().indexOf(q) !== -1 ||
        String(o.company_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(o.package_name || '').toLowerCase().indexOf(q) !== -1
      );
    });

    var wrapEl = document.getElementById('orders-table-wrap');
    if (!filtered.length) {
      wrapEl.innerHTML = '<div class="adm-empty">No orders match the current filter.</div>';
      return;
    }

    var rowsHtml = filtered.map(function (o) {
      var agreed = (o.agreed_price !== undefined && o.agreed_price !== null) ? Number(o.agreed_price) : (Number(o.estimated_price) || 0);
      var paid = Number(o.paid_amount) || 0;
      var balance = Math.max(0, agreed - paid);
      var pct = agreed > 0 ? Math.min(100, Math.round((paid / agreed) * 100)) : 0;
      var wa = whatsappHref(o.customer_phone);

      return (
        '<tr>' +
          '<td>' +
            '<button type="button" class="adm-code-pill" style="border:none;cursor:pointer;" data-open-order="' + o.id + '">' + escapeHtml(o.order_code) + '</button>' +
            '<div class="adm-cell-sub">' + escapeHtml(formatDate(o.created_at)) + '</div>' +
          '</td>' +
          '<td>' +
            '<div class="adm-cell-stack">' +
              '<strong>' + escapeHtml(o.customer_name) + '</strong>' +
              '<span class="adm-cell-sub">' + escapeHtml(o.customer_email) + '</span>' +
              (o.company_name || o.customer_phone
                ? '<span class="adm-cell-sub">' + escapeHtml([o.company_name, o.customer_phone].filter(Boolean).join(' · ')) + '</span>'
                : '') +
            '</div>' +
          '</td>' +
          '<td>' +
            '<div class="adm-cell-stack">' +
              '<strong>' + escapeHtml(o.package_name) + '</strong>' +
              (o.inspired_by ? '<span class="adm-cell-sub">Inspired by: ' + escapeHtml(o.inspired_by) + '</span>' : '') +
            '</div>' +
          '</td>' +
          '<td class="adm-num-right"><strong>' + escapeHtml(formatCurrency(agreed)) + '</strong>' +
            (Number(o.estimated_price) !== agreed ? '<div class="adm-cell-sub">Est: ' + escapeHtml(formatCurrency(o.estimated_price)) + '</div>' : '') +
          '</td>' +
          '<td class="adm-num-right">' +
            '<strong class="adm-amount-income">' + escapeHtml(formatCurrency(paid)) + '</strong>' +
            '<div class="adm-progress-mini"><span style="width:' + pct + '%;"></span></div>' +
          '</td>' +
          '<td class="adm-num-right">' +
            (balance > 0
              ? '<strong style="color:#B45309;">' + escapeHtml(formatCurrency(balance)) + '</strong>'
              : '<span class="adm-badge badge-completed">Settled</span>') +
          '</td>' +
          '<td>' + statusBadgeHtml(o.status, 'order') + '</td>' +
          '<td>' +
            '<div class="adm-row-gap">' +
              '<button type="button" class="adm-btn adm-btn-primary adm-btn-xs" data-open-order="' + o.id + '">Manage</button>' +
              '<a class="adm-btn adm-btn-outline adm-btn-xs" href="mailto:' + encodeURIComponent(o.customer_email || '') + '?subject=' + encodeURIComponent('Vexa Studio Update — Order ' + o.order_code) + '" title="Email Customer">Email</a>' +
              (wa ? '<a class="adm-btn adm-btn-outline adm-btn-xs" href="' + escapeHtml(wa) + '" target="_blank" rel="noopener" title="WhatsApp Customer">WhatsApp</a>' : '') +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');

    wrapEl.innerHTML =
      '<table class="adm-table">' +
        '<thead><tr>' +
          '<th>Order</th>' +
          '<th>Customer</th>' +
          '<th>Package &amp; Sample</th>' +
          '<th class="adm-num-right">Agreed</th>' +
          '<th class="adm-num-right">Paid</th>' +
          '<th class="adm-num-right">Balance Due</th>' +
          '<th>Status</th>' +
          '<th>Actions</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>';
  }

  function openOrderModal(orderId) {
    var order = state.orders.find(function (o) { return Number(o.id) === Number(orderId); });
    if (!order) return;
    state.activeOrderId = order.id;

    document.getElementById('order-modal-code').textContent = order.order_code;
    document.getElementById('order-modal-title').textContent = order.customer_name + (order.company_name ? ' — ' + order.company_name : '');

    var wa = whatsappHref(order.customer_phone);
    document.getElementById('order-modal-customer-strip').innerHTML =
      '<div>' +
        '<strong>' + escapeHtml(order.customer_email) + '</strong>' +
        (order.customer_phone ? ' <span style="opacity:0.75;">&middot; ' + escapeHtml(order.customer_phone) + '</span>' : '') +
      '</div>' +
      '<div class="adm-row-gap">' +
        '<a class="adm-btn adm-btn-dark adm-btn-xs" href="mailto:' + encodeURIComponent(order.customer_email || '') + '?subject=' + encodeURIComponent('Regarding Vexa Order ' + order.order_code) + '">Email Customer &#8599;</a>' +
        (wa ? '<a class="adm-btn adm-btn-dark adm-btn-xs" href="' + escapeHtml(wa) + '" target="_blank" rel="noopener">WhatsApp &#8599;</a>' : '') +
      '</div>';

    var addons = Array.isArray(order.addons) ? order.addons : parseTags(order.addons);
    var refUrl = safeUrl(order.reference_url);
    document.getElementById('order-modal-specs').innerHTML =
      '<div class="adm-spec-item"><span>Package</span><strong>' + escapeHtml(order.package_name) + '</strong></div>' +
      '<div class="adm-spec-item"><span>Inspired By</span><strong>' + escapeHtml(order.inspired_by || 'None selected') + '</strong></div>' +
      '<div class="adm-spec-item"><span>Estimated Price</span><strong>' + escapeHtml(formatCurrency(order.estimated_price)) + '</strong></div>' +
      '<div class="adm-spec-item"><span>Selected Add-ons</span><strong>' + (addons.length ? escapeHtml(addons.join(', ')) : 'None') + '</strong></div>' +
      '<div class="adm-spec-item"><span>Created</span><strong>' + escapeHtml(formatDate(order.created_at)) + '</strong></div>' +
      '<div class="adm-spec-item"><span>Reference URL</span>' + (refUrl !== '#' ? '<a href="' + escapeHtml(refUrl) + '" target="_blank" rel="noopener">' + escapeHtml(order.reference_url) + ' &#8599;</a>' : '<strong>None</strong>') + '</div>';

    document.getElementById('order-modal-requirements').textContent = order.requirements || 'No requirements specified.';

    document.getElementById('om-status').value = order.status || 'New';
    document.getElementById('om-agreed-price').value = Number(order.agreed_price) || 0;
    document.getElementById('om-timeline').value = order.timeline || '';
    document.getElementById('om-notes').value = order.admin_notes || '';

    updateOrderPaymentMeter(order);
    document.getElementById('op-date').value = todayYmd();
    document.getElementById('op-notes').value = '';
    var balance = Math.max(0, (Number(order.agreed_price) || 0) - (Number(order.paid_amount) || 0));
    document.getElementById('op-amount').value = balance > 0 ? balance : '';

    openModal('order-modal');
  }

  function updateOrderPaymentMeter(order) {
    var agreed = Number(order.agreed_price) || 0;
    var paid = Number(order.paid_amount) || 0;
    var bal = Math.max(0, agreed - paid);
    var pct = agreed > 0 ? Math.min(100, Math.round((paid / agreed) * 100)) : 0;

    document.getElementById('om-payment-meter').innerHTML =
      '<div class="adm-pay-nums">' +
        '<span>Paid: <strong class="adm-amount-income">' + escapeHtml(formatCurrency(paid)) + '</strong></span>' +
        '<span>Agreed: <strong>' + escapeHtml(formatCurrency(agreed)) + '</strong></span>' +
        '<span>Balance: <strong style="color:' + (bal > 0 ? '#B45309' : '#065F46') + ';">' + escapeHtml(formatCurrency(bal)) + '</strong></span>' +
      '</div>' +
      '<div class="adm-pay-track"><div class="adm-pay-fill" style="width:' + pct + '%;"></div></div>';
  }

  /* ------------------------------------------------------------------------
     Income & Financial Ledger
     ------------------------------------------------------------------------ */
  function renderIncome() {
    var txs = state.transactions;
    var totalInc = txs.filter(function (t) { return t.type === 'income'; }).reduce(function (s, t) { return s + (Number(t.amount) || 0); }, 0);
    var totalExp = txs.filter(function (t) { return t.type === 'expense'; }).reduce(function (s, t) { return s + (Number(t.amount) || 0); }, 0);
    var net = totalInc - totalExp;

    var nonCancelledOrders = state.orders.filter(function (o) { return o.status !== 'Cancelled'; });
    var avgOrderVal = nonCancelledOrders.length
      ? nonCancelledOrders.reduce(function (s, o) { return s + (Number(o.agreed_price) || Number(o.estimated_price) || 0); }, 0) / nonCancelledOrders.length
      : 0;

    document.getElementById('income-kpis').innerHTML =
      '<div class="adm-kpi-card">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Total Income</span><span class="adm-kpi-icon tone-emerald">+</span></div>' +
        '<div class="adm-kpi-val adm-amount-income">' + escapeHtml(formatCurrency(totalInc)) + '</div>' +
        '<div class="adm-kpi-sub">' + txs.filter(function (t) { return t.type === 'income'; }).length + ' income entries</div>' +
      '</div>' +
      '<div class="adm-kpi-card">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Total Expenses</span><span class="adm-kpi-icon tone-rose">&minus;</span></div>' +
        '<div class="adm-kpi-val adm-amount-expense">' + escapeHtml(formatCurrency(totalExp)) + '</div>' +
        '<div class="adm-kpi-sub">' + txs.filter(function (t) { return t.type === 'expense'; }).length + ' expense entries</div>' +
      '</div>' +
      '<div class="adm-kpi-card">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Net Profit</span><span class="adm-kpi-icon tone-indigo">=</span></div>' +
        '<div class="adm-kpi-val">' + escapeHtml(formatCurrency(net)) + '</div>' +
        '<div class="adm-kpi-sub">Income minus expenses</div>' +
      '</div>' +
      '<div class="adm-kpi-card">' +
        '<div class="adm-kpi-top"><span class="adm-kpi-label">Avg Order Value</span><span class="adm-kpi-icon tone-sky">&#9733;</span></div>' +
        '<div class="adm-kpi-val">' + escapeHtml(formatCurrency(Math.round(avgOrderVal))) + '</div>' +
        '<div class="adm-kpi-sub">Across ' + nonCancelledOrders.length + ' active/done builds</div>' +
      '</div>';

    var series = state.overview && state.overview.income && state.overview.income.monthly_series;
    renderMonthlyBarChart(document.getElementById('income-chart'), series);
    renderCategoryBreakdown(txs);
    populateMonthFilter(txs);
    renderLedgerTable(txs);
  }

  function renderCategoryBreakdown(txs) {
    var catEl = document.getElementById('income-categories');
    if (!txs.length) {
      catEl.innerHTML = '<div class="adm-empty">No transactions logged yet.</div>';
      return;
    }

    var map = {};
    var maxCat = 1;
    txs.forEach(function (t) {
      var key = t.type + '::' + (t.category || 'General');
      if (!map[key]) map[key] = { type: t.type, category: t.category || 'General', total: 0 };
      map[key].total += Number(t.amount) || 0;
      maxCat = Math.max(maxCat, map[key].total);
    });

    var sorted = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
      return b.total - a.total;
    }).slice(0, 6);

    catEl.innerHTML = sorted.map(function (c) {
      var pct = Math.max(6, Math.round((c.total / maxCat) * 100));
      var color = c.type === 'income' ? '#10B981' : '#EF4444';
      return (
        '<div class="adm-pipe-row">' +
          '<div class="adm-pipe-label">' +
            '<span>' + escapeHtml(c.category) + ' <small class="adm-muted">(' + escapeHtml(c.type) + ')</small></span>' +
            '<strong>' + escapeHtml(formatCurrency(c.total)) + '</strong>' +
          '</div>' +
          '<div class="adm-pipe-track"><div class="adm-pipe-fill" style="width:' + pct + '%;background:' + color + ';"></div></div>' +
        '</div>'
      );
    }).join('');
  }

  function populateMonthFilter(txs) {
    var select = document.getElementById('tx-month-filter');
    if (!select) return;
    var current = state.txMonthFilter;
    var months = {};
    txs.forEach(function (t) {
      var ym = String(t.tx_date || '').slice(0, 7);
      if (ym.length === 7) months[ym] = true;
    });
    var opts = '<option value="">All Months</option>' + Object.keys(months).sort().reverse().map(function (ym) {
      return '<option value="' + escapeHtml(ym) + '">' + escapeHtml(monthLabel(ym)) + ' (' + escapeHtml(ym) + ')</option>';
    }).join('');
    select.innerHTML = opts;
    select.value = months[current] ? current : '';
    state.txMonthFilter = select.value;
  }

  function getFilteredTransactions() {
    var q = state.txSearch.trim().toLowerCase();
    return state.transactions.filter(function (t) {
      if (state.txTypeFilter !== 'all' && t.type !== state.txTypeFilter) return false;
      if (state.txMonthFilter && String(t.tx_date || '').slice(0, 7) !== state.txMonthFilter) return false;
      if (!q) return true;
      return (
        String(t.title || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.category || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.customer_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(t.notes || '').toLowerCase().indexOf(q) !== -1
      );
    });
  }

  function renderLedgerTable() {
    var filtered = getFilteredTransactions();
    var wrap = document.getElementById('tx-table-wrap');
    if (!filtered.length) {
      wrap.innerHTML = '<div class="adm-empty">No ledger transactions match the selected filters.</div>';
      return;
    }

    var rowsHtml = filtered.map(function (t) {
      var isInc = t.type === 'income';
      return (
        '<tr>' +
          '<td>' + escapeHtml(t.tx_date || formatDate(t.created_at)) + '</td>' +
          '<td><span class="adm-badge ' + (isInc ? 'badge-income' : 'badge-expense') + '">' + (isInc ? 'Income' : 'Expense') + '</span></td>' +
          '<td><div class="adm-cell-stack"><strong>' + escapeHtml(t.title) + '</strong>' + (t.notes ? '<span class="adm-cell-sub">' + escapeHtml(t.notes) + '</span>' : '') + '</div></td>' +
          '<td>' + escapeHtml(t.category) + '</td>' +
          '<td>' + escapeHtml(t.customer_name || '—') + '</td>' +
          '<td>' + escapeHtml(t.payment_method || '—') + '</td>' +
          '<td class="adm-num-right"><span class="' + (isInc ? 'adm-amount-income' : 'adm-amount-expense') + '">' + (isInc ? '+' : '&minus;') + escapeHtml(formatCurrency(t.amount)) + '</span></td>' +
          '<td class="adm-num-right"><button type="button" class="adm-btn adm-btn-danger-ghost adm-btn-xs" data-delete-tx="' + t.id + '">Delete</button></td>' +
        '</tr>'
      );
    }).join('');

    wrap.innerHTML =
      '<table class="adm-table">' +
        '<thead><tr>' +
          '<th>Date</th>' +
          '<th>Type</th>' +
          '<th>Title &amp; Notes</th>' +
          '<th>Category</th>' +
          '<th>Client / Vendor</th>' +
          '<th>Method</th>' +
          '<th class="adm-num-right">Amount</th>' +
          '<th class="adm-num-right">Action</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>';
  }

  function csvEscape(val) {
    var s = String(val === null || val === undefined ? '' : val);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function exportLedgerCsv() {
    var rows = getFilteredTransactions();
    if (!rows.length) {
      showToast('No transactions to export.', 'warn');
      return;
    }
    var headers = ['ID', 'Date', 'Type', 'Title', 'Category', 'Amount', 'Payment Method', 'Customer/Vendor', 'Notes'];
    var lines = [headers.join(',')];
    rows.forEach(function (t) {
      lines.push([
        t.id,
        t.tx_date || '',
        t.type,
        t.title,
        t.category,
        Number(t.amount).toFixed(2),
        t.payment_method || '',
        t.customer_name || '',
        t.notes || ''
      ].map(csvEscape).join(','));
    });

    var blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'vexa-ledger-' + todayYmd() + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('Exported ' + rows.length + ' transactions to CSV.', 'success');
  }

  /* ------------------------------------------------------------------------
     Customer Contacts
     ------------------------------------------------------------------------ */
  function renderContacts() {
    var statuses = ['All', 'Unread', 'In Conversation', 'Replied', 'Archived'];
    document.getElementById('contacts-status-pills').innerHTML = statuses.map(function (st) {
      var cnt = st === 'All'
        ? state.contacts.length
        : state.contacts.filter(function (c) { return c.status === st; }).length;
      var active = state.contactStatusFilter === st ? ' active' : '';
      return '<button type="button" class="adm-pill' + active + '" data-contact-status="' + escapeHtml(st) + '">' +
        escapeHtml(st) + ' <span class="adm-pill-count">' + cnt + '</span></button>';
    }).join('');

    var q = state.contactSearch.trim().toLowerCase();
    var filtered = state.contacts.filter(function (c) {
      if (state.contactStatusFilter !== 'All' && c.status !== state.contactStatusFilter) return false;
      if (!q) return true;
      return (
        String(c.name || '').toLowerCase().indexOf(q) !== -1 ||
        String(c.email || '').toLowerCase().indexOf(q) !== -1 ||
        String(c.subject || '').toLowerCase().indexOf(q) !== -1 ||
        String(c.message || '').toLowerCase().indexOf(q) !== -1
      );
    });

    var wrap = document.getElementById('contacts-list-wrap');
    if (!filtered.length) {
      wrap.innerHTML = '<div class="adm-card adm-empty" style="grid-column:1/-1;">No customer contacts match the current filter.</div>';
      return;
    }

    wrap.innerHTML = filtered.map(function (c) {
      var unreadCls = c.status === 'Unread' ? ' is-unread' : '';
      var wa = whatsappHref(c.phone);
      return (
        '<article class="adm-contact-card' + unreadCls + '">' +
          '<div class="adm-contact-top">' +
            '<div class="adm-contact-sender">' +
              '<strong>' + escapeHtml(c.name) + '</strong>' +
              '<span>' + escapeHtml(c.email) + (c.phone ? ' &middot; ' + escapeHtml(c.phone) : '') + '</span>' +
            '</div>' +
            statusBadgeHtml(c.status, 'contact') +
          '</div>' +
          '<h3 class="adm-contact-subject">' + escapeHtml(c.subject) + '</h3>' +
          '<p class="adm-contact-excerpt">' + escapeHtml(c.message) + '</p>' +
          (c.admin_reply
            ? '<div class="adm-contact-reply-note"><strong>Note / Reply:</strong> ' + escapeHtml(c.admin_reply) + '</div>'
            : '') +
          '<div class="adm-contact-foot">' +
            '<span class="adm-cell-sub">' + escapeHtml(formatDate(c.created_at)) + '</span>' +
            '<div class="adm-row-gap">' +
              '<button type="button" class="adm-btn adm-btn-outline adm-btn-xs" data-copy-email="' + escapeHtml(c.email) + '">Copy Email</button>' +
              (wa ? '<a class="adm-btn adm-btn-outline adm-btn-xs" href="' + escapeHtml(wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : '') +
              '<button type="button" class="adm-btn adm-btn-primary adm-btn-xs" data-open-contact="' + c.id + '">Respond</button>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function buildContactMailtoHref(contact, draftReply) {
    var subj = 'Re: ' + (contact.subject || 'Your inquiry to Vexa Studio');
    var body = draftReply && draftReply.trim()
      ? draftReply.trim()
      : 'Hi ' + (contact.name || 'there') + ',\n\nThanks for reaching out to Vexa Studio regarding "' + (contact.subject || 'your project') + '".\n\nBest,\nVexa Studio Team';
    return 'mailto:' + encodeURIComponent(contact.email || '') +
      '?subject=' + encodeURIComponent(subj) +
      '&body=' + encodeURIComponent(body);
  }

  function openContactModal(contactId) {
    var contact = state.contacts.find(function (c) { return Number(c.id) === Number(contactId); });
    if (!contact) return;
    state.activeContactId = contact.id;

    var badgeEl = document.getElementById('cm-status-badge');
    badgeEl.outerHTML = statusBadgeHtml(contact.status, 'contact').replace('<span class="', '<span id="cm-status-badge" class="');
    document.getElementById('contact-modal-title').textContent = contact.name;

    document.getElementById('cm-sender-meta').innerHTML =
      '<span><strong>Email:</strong> ' + escapeHtml(contact.email) + '</span>' +
      (contact.phone ? '<span><strong>Phone:</strong> ' + escapeHtml(contact.phone) + '</span>' : '') +
      '<span><strong>Received:</strong> ' + escapeHtml(formatDate(contact.created_at)) + '</span>';

    var wa = whatsappHref(contact.phone);
    document.getElementById('cm-quick-actions').innerHTML =
      '<button type="button" class="adm-btn adm-btn-outline adm-btn-xs" data-copy-email="' + escapeHtml(contact.email) + '">Copy Email</button>' +
      (contact.phone ? '<a class="adm-btn adm-btn-outline adm-btn-xs" href="tel:' + escapeHtml(contact.phone.replace(/[^\d+]/g, '')) + '">Call</a>' : '') +
      (wa ? '<a class="adm-btn adm-btn-outline adm-btn-xs" href="' + escapeHtml(wa) + '" target="_blank" rel="noopener">WhatsApp &#8599;</a>' : '');

    document.getElementById('cm-subject').textContent = contact.subject;
    document.getElementById('cm-message').textContent = contact.message;
    document.getElementById('cm-status').value = contact.status || 'Unread';
    document.getElementById('cm-reply').value = contact.admin_reply || '';

    var mailtoBtn = document.getElementById('cm-mailto-btn');
    mailtoBtn.href = buildContactMailtoHref(contact, contact.admin_reply || '');

    openModal('contact-modal');
  }

  /* ------------------------------------------------------------------------
     Homepage Samples Manager
     ------------------------------------------------------------------------ */
  function renderSampleMiniPreview(sample) {
    if (global.VexaAPI && typeof global.VexaAPI.renderSamplePreview === 'function') {
      return global.VexaAPI.renderSamplePreview(sample);
    }
    var s = sample || {};
    var theme = String(s.preview_theme || 'custom').toLowerCase();
    var imgUrl = safeImageUrl(s.preview_image);
    return (
      '<div class="adm-sample-preview adm-mini-fallback theme-' + escapeHtml(theme) + '">' +
        '<div class="adm-sample-chrome"><i></i><i></i><i></i><span>' + escapeHtml(s.target_url || 'samples/...') + '</span></div>' +
        (imgUrl
          ? '<div class="adm-sample-img-wrap"><img src="' + escapeHtml(imgUrl) + '" alt="' + escapeHtml(s.title || 'Sample') + '"></div>'
          : '<div class="adm-sample-stage">' +
              '<span class="adm-sample-stage-badge">' + escapeHtml(s.category || 'Sample') + '</span>' +
              '<div class="adm-sample-stage-title">' + escapeHtml(s.title || 'Sample Website') + '</div>' +
              '<div class="adm-sample-stage-bars"><span style="width:45%;"></span><span style="width:28%;"></span></div>' +
            '</div>') +
      '</div>'
    );
  }

  function renderSamples() {
    var total = state.samples.length;
    var liveCount = state.samples.filter(function (s) { return Number(s.show_on_home) === 1; }).length;
    document.getElementById('samples-live-summary').textContent =
      liveCount + ' of ' + total + ' samples currently live on Homepage';

    var grid = document.getElementById('samples-grid');
    if (!total) {
      grid.innerHTML = '<div class="adm-card adm-empty" style="grid-column:1/-1;">No sample websites configured yet. Click "+ Add Sample Website" to add one!</div>';
      return;
    }

    var sorted = state.samples.slice().sort(function (a, b) {
      return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || a.id - b.id;
    });

    grid.innerHTML = sorted.map(function (s, idx) {
      var isHome = Number(s.show_on_home) === 1;
      var tags = parseTags(s.tags);
      var target = safeUrl(s.target_url);

      return (
        '<article class="adm-sample-card' + (isHome ? '' : ' is-hidden-home') + '">' +
          renderSampleMiniPreview(s) +
          '<div class="adm-sample-body">' +
            '<div class="adm-sample-head">' +
              '<h3>' + escapeHtml(s.title) + '</h3>' +
              '<span class="adm-cat-chip">' + escapeHtml(s.category) + '</span>' +
            '</div>' +
            '<p class="adm-sample-desc">' + escapeHtml(s.description) + '</p>' +
            '<div class="adm-sample-url" title="' + escapeHtml(s.target_url) + '">' + escapeHtml(s.target_url) + '</div>' +
            '<div class="adm-row-between">' +
              '<span class="adm-cell-sub">' + escapeHtml([s.price_label, s.turnaround].filter(Boolean).join(' · ') || 'Custom quote') + '</span>' +
              '<span class="adm-badge ' + (isHome ? 'badge-completed' : 'badge-cancelled') + '">' + (isHome ? 'Live on Home' : 'Hidden') + '</span>' +
            '</div>' +
            (tags.length
              ? '<div class="adm-tags-row">' + tags.slice(0, 4).map(function (t) { return '<span class="adm-tag">' + escapeHtml(t) + '</span>'; }).join('') + '</div>'
              : '') +
          '</div>' +
          '<div class="adm-sample-controls">' +
            '<div class="adm-toggle-row">' +
              '<span class="adm-toggle-label">Show on Homepage</span>' +
              '<label class="adm-switch">' +
                '<input type="checkbox" data-toggle-sample-home="' + s.id + '"' + (isHome ? ' checked' : '') + '>' +
                '<span class="adm-switch-slider"></span>' +
              '</label>' +
            '</div>' +
            '<div class="adm-row-between">' +
              '<div class="adm-order-ctrl">' +
                '<span class="adm-cell-sub">Order:</span>' +
                '<button type="button" class="adm-btn adm-btn-outline adm-btn-xs" data-move-sample="' + s.id + '" data-dir="-1"' + (idx === 0 ? ' disabled' : '') + ' title="Move Up">&uarr;</button>' +
                '<input type="number" class="adm-order-input" value="' + (Number(s.sort_order) || 0) + '" data-sample-sort-input="' + s.id + '" aria-label="Sort order for ' + escapeHtml(s.title) + '">' +
                '<button type="button" class="adm-btn adm-btn-outline adm-btn-xs" data-move-sample="' + s.id + '" data-dir="1"' + (idx === sorted.length - 1 ? ' disabled' : '') + ' title="Move Down">&darr;</button>' +
              '</div>' +
              '<div class="adm-row-gap">' +
                '<a class="adm-btn adm-btn-outline adm-btn-xs" href="' + escapeHtml(target) + '" target="_blank" rel="noopener">Open &#8599;</a>' +
                '<button type="button" class="adm-btn adm-btn-primary adm-btn-xs" data-edit-sample="' + s.id + '">Edit</button>' +
                '<button type="button" class="adm-btn adm-btn-danger-ghost adm-btn-xs" data-delete-sample="' + s.id + '">Delete</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function openSampleModal(sampleId) {
    var existing = sampleId
      ? state.samples.find(function (s) { return Number(s.id) === Number(sampleId); })
      : null;

    document.getElementById('sample-modal-title').textContent = existing ? 'Edit Sample Website' : 'Add Sample Website';
    document.getElementById('sm-id').value = existing ? existing.id : '';
    document.getElementById('sm-title').value = existing ? existing.title : '';
    document.getElementById('sm-slug').value = existing ? existing.slug : '';
    document.getElementById('sm-slug').dataset.auto = existing ? '0' : '1';
    document.getElementById('sm-category').value = existing ? existing.category : '';
    document.getElementById('sm-target-url').value = existing ? existing.target_url : '';
    document.getElementById('sm-description').value = existing ? existing.description : '';
    document.getElementById('sm-price').value = existing ? (existing.price_label || '') : '';
    document.getElementById('sm-turnaround').value = existing ? (existing.turnaround || '') : '';
    document.getElementById('sm-sort').value = existing
      ? Number(existing.sort_order) || 1
      : (state.samples.reduce(function (m, s) { return Math.max(m, Number(s.sort_order) || 0); }, 0) + 1);
    document.getElementById('sm-tags').value = existing ? parseTags(existing.tags).join(', ') : '';
    document.getElementById('sm-theme').value = existing ? (existing.preview_theme || 'custom') : 'custom';
    document.getElementById('sm-image-url').value = existing ? (existing.preview_image || '') : '';
    document.getElementById('sm-image-file').value = '';
    document.getElementById('sm-show-home').checked = existing ? (Number(existing.show_on_home) === 1) : true;

    updateSampleModalPreview();
    openModal('sample-modal');
  }

  function updateSampleModalPreview() {
    var imgVal = document.getElementById('sm-image-url').value.trim();
    document.getElementById('btn-clear-sm-image').classList.toggle('hidden', !imgVal);
    var draft = {
      title: document.getElementById('sm-title').value.trim() || 'New Sample Website',
      slug: document.getElementById('sm-slug').value.trim() || 'new-sample',
      category: document.getElementById('sm-category').value.trim() || 'Custom',
      description: document.getElementById('sm-description').value.trim() || 'Custom website built by Vexa Studio.',
      target_url: document.getElementById('sm-target-url').value.trim() || 'samples/custom/index.html',
      preview_theme: document.getElementById('sm-theme').value || 'custom',
      preview_image: imgVal,
      tags: parseTags(document.getElementById('sm-tags').value)
    };
    document.getElementById('sample-modal-preview').innerHTML = renderSampleMiniPreview(draft);
  }

  /* ------------------------------------------------------------------------
     Reviews Manager
     ------------------------------------------------------------------------ */
  function renderReviews() {
    var pills = document.querySelectorAll('#reviews-filter-pills .adm-pill');
    pills.forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.reviewFilter === state.reviewFilter);
    });

    var visCount = state.reviews.filter(function (r) { return Number(r.is_visible) === 1; }).length;
    var featCount = state.reviews.filter(function (r) { return Number(r.is_featured) === 1; }).length;
    document.getElementById('reviews-summary-stat').textContent =
      state.reviews.length + ' total · ' + visCount + ' visible · ' + featCount + ' featured on homepage';

    var filtered = state.reviews.filter(function (r) {
      if (state.reviewFilter === 'visible') return Number(r.is_visible) === 1;
      if (state.reviewFilter === 'hidden') return Number(r.is_visible) !== 1;
      if (state.reviewFilter === 'featured') return Number(r.is_featured) === 1;
      return true;
    });

    var wrap = document.getElementById('reviews-list-wrap');
    if (!filtered.length) {
      wrap.innerHTML = '<div class="adm-card adm-empty" style="grid-column:1/-1;">No reviews match this filter.</div>';
      return;
    }

    wrap.innerHTML = filtered.map(function (r) {
      var isVis = Number(r.is_visible) === 1;
      var isFeat = Number(r.is_featured) === 1;
      var rating = Math.max(1, Math.min(5, Number(r.rating) || 5));
      var stars = '&#9733;'.repeat(rating) + '&#9734;'.repeat(5 - rating);

      return (
        '<article class="adm-review-card' + (isVis ? '' : ' is-hidden') + '">' +
          '<div class="adm-row-between">' +
            '<div>' +
              '<strong>' + escapeHtml(r.author_name) + '</strong>' +
              '<div class="adm-cell-sub">' + escapeHtml([r.company, r.website_type].filter(Boolean).join(' · ') || 'Vexa Client') + '</div>' +
            '</div>' +
            '<div class="adm-stars" aria-label="' + rating + ' out of 5 stars">' + stars + '</div>' +
          '</div>' +
          (r.title ? '<h3 class="adm-review-title">' + escapeHtml(r.title) + '</h3>' : '') +
          '<p class="adm-review-comment">' + escapeHtml(r.comment) + '</p>' +
          '<div class="adm-review-actions">' +
            '<div class="adm-review-toggles">' +
              '<label class="adm-inline-switch">' +
                '<span class="adm-switch"><input type="checkbox" data-toggle-review-vis="' + r.id + '"' + (isVis ? ' checked' : '') + '><span class="adm-switch-slider"></span></span>' +
                '<span>Visible on Site</span>' +
              '</label>' +
              '<label class="adm-inline-switch">' +
                '<span class="adm-switch"><input type="checkbox" data-toggle-review-feat="' + r.id + '"' + (isFeat ? ' checked' : '') + '><span class="adm-switch-slider"></span></span>' +
                '<span>Featured on Home</span>' +
              '</label>' +
            '</div>' +
            '<button type="button" class="adm-btn adm-btn-danger-ghost adm-btn-xs" data-delete-review="' + r.id + '">Delete</button>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  /* ------------------------------------------------------------------------
     Modals & Navigation Helpers
     ------------------------------------------------------------------------ */
  function openModal(id) {
    var el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function openConfirm(title, message, okLabel, onConfirm) {
    document.getElementById('confirm-modal-title').textContent = title || 'Confirm Action';
    document.getElementById('confirm-modal-msg').textContent = message || 'Are you sure?';
    document.getElementById('confirm-modal-ok').textContent = okLabel || 'Delete';
    state.confirmCallback = onConfirm;
    openModal('confirm-modal');
  }

  function switchTab(tabName) {
    if (!TAB_META[tabName]) return;
    state.activeTab = tabName;

    document.querySelectorAll('#sidebar-nav .adm-nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.adm-section').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'tab-' + tabName);
    });

    document.getElementById('topbar-title').textContent = TAB_META[tabName].title;
    document.getElementById('topbar-subtitle').textContent = TAB_META[tabName].subtitle;

    closeMobileSidebar();
  }

  function openMobileSidebar() {
    document.getElementById('admin-sidebar').classList.add('open');
    document.getElementById('sidebar-backdrop').classList.remove('hidden');
  }

  function closeMobileSidebar() {
    document.getElementById('admin-sidebar').classList.remove('open');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     Event Wiring
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // Login actions
    document.getElementById('toggle-login-pwd').addEventListener('click', function () {
      var input = document.getElementById('login-password');
      var isPwd = input.type === 'password';
      input.type = isPwd ? 'text' : 'password';
      this.textContent = isPwd ? 'Hide' : 'Show';
    });

    document.getElementById('btn-fill-demo').addEventListener('click', function () {
      document.getElementById('login-email').value = 'admin@vexa.studio';
      document.getElementById('login-password').value = 'vexa2026';
      document.getElementById('login-error').classList.add('hidden');
    });

    document.getElementById('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var errEl = document.getElementById('login-error');
      var btn = document.getElementById('login-submit-btn');
      var email = document.getElementById('login-email').value.trim();
      var password = document.getElementById('login-password').value;

      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'Signing in...';

      apiCall('/api/admin/login', {
        method: 'POST',
        body: { email: email, password: password }
      }).then(function (data) {
        if (data && data.token) setStoredToken(data.token);
        state.email = (data && data.email) || email;
        showToast('Signed in to Vexa Studio Admin.', 'success');
        enterDashboard();
      }).catch(function (err) {
        errEl.textContent = err.message || 'Invalid email or password.';
        errEl.classList.remove('hidden');
      }).finally(function () {
        btn.disabled = false;
        btn.textContent = 'Sign In to Dashboard';
      });
    });

    // Logout
    document.getElementById('btn-logout').addEventListener('click', function () {
      apiCall('/api/admin/logout', { method: 'POST' }).catch(function () {}).finally(function () {
        setStoredToken('');
        showView('login');
        showToast('Signed out cleanly.', 'info');
      });
    });

    // Sidebar navigation + Mobile toggle
    document.getElementById('sidebar-nav').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tab]');
      if (btn) switchTab(btn.dataset.tab);
    });
    document.getElementById('btn-mobile-menu').addEventListener('click', openMobileSidebar);
    document.getElementById('btn-close-sidebar').addEventListener('click', closeMobileSidebar);
    document.getElementById('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Quick topbar shortcuts
    document.getElementById('btn-quick-sample').addEventListener('click', function () {
      switchTab('samples');
      openSampleModal(null);
    });
    document.getElementById('btn-quick-tx').addEventListener('click', function () {
      switchTab('income');
      var el = document.getElementById('tx-title');
      if (el) el.focus();
    });
    document.getElementById('btn-refresh').addEventListener('click', function () {
      loadAllDashboardData().then(function () {
        showToast('Studio data refreshed.', 'success');
      });
    });

    // Overview clickable jump cards & quick rows
    document.getElementById('tab-overview').addEventListener('click', function (e) {
      var jump = e.target.closest('[data-jump-tab]');
      if (jump) {
        switchTab(jump.dataset.jumpTab);
        return;
      }
      var ordRow = e.target.closest('[data-open-order]');
      if (ordRow) {
        openOrderModal(ordRow.dataset.openOrder);
        return;
      }
      var contRow = e.target.closest('[data-open-contact]');
      if (contRow) {
        openContactModal(contRow.dataset.openContact);
      }
    });

    // Orders filter + search + modal trigger
    document.getElementById('orders-status-pills').addEventListener('click', function (e) {
      var pill = e.target.closest('[data-order-status]');
      if (!pill) return;
      state.orderStatusFilter = pill.dataset.orderStatus;
      renderOrders();
    });
    document.getElementById('orders-search').addEventListener('input', function () {
      state.orderSearch = this.value;
      renderOrders();
    });
    document.getElementById('orders-table-wrap').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-open-order]');
      if (btn) openOrderModal(btn.dataset.openOrder);
    });

    // Order Modal: update order
    document.getElementById('order-update-form').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!state.activeOrderId) return;
      var payload = {
        status: document.getElementById('om-status').value,
        agreed_price: Number(document.getElementById('om-agreed-price').value || 0),
        timeline: document.getElementById('om-timeline').value.trim(),
        admin_notes: document.getElementById('om-notes').value.trim()
      };
      var btn = document.getElementById('btn-save-order');
      btn.disabled = true;
      apiCall('/api/admin/orders/' + state.activeOrderId, {
        method: 'PATCH',
        body: payload
      }).then(function (res) {
        var idx = state.orders.findIndex(function (o) { return Number(o.id) === Number(state.activeOrderId); });
        if (idx !== -1 && res.order) state.orders[idx] = res.order;
        updateOrderPaymentMeter(res.order);
        renderOrders();
        updateNavBadges();
        refreshOverviewOnly();
        showToast('Order updated.', 'success');
      }).catch(function (err) {
        showToast(err.message || 'Could not update order', 'error');
      }).finally(function () {
        btn.disabled = false;
      });
    });

    // Order Modal: fill remaining balance
    document.getElementById('btn-fill-balance').addEventListener('click', function () {
      var order = state.orders.find(function (o) { return Number(o.id) === Number(state.activeOrderId); });
      if (!order) return;
      var agreed = Number(document.getElementById('om-agreed-price').value || order.agreed_price || 0);
      var bal = Math.max(0, agreed - (Number(order.paid_amount) || 0));
      document.getElementById('op-amount').value = bal > 0 ? bal.toFixed(2) : '';
    });

    // Order Modal: record payment
    document.getElementById('order-payment-form').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!state.activeOrderId) return;
      var amt = Number(document.getElementById('op-amount').value);
      if (!(amt > 0)) {
        showToast('Enter a valid payment amount greater than 0.', 'error');
        return;
      }
      var btn = document.getElementById('btn-record-payment');
      btn.disabled = true;
      apiCall('/api/admin/orders/' + state.activeOrderId + '/payment', {
        method: 'POST',
        body: {
          amount: amt,
          payment_method: document.getElementById('op-method').value,
          tx_date: document.getElementById('op-date').value || todayYmd(),
          notes: document.getElementById('op-notes').value.trim()
        }
      }).then(function (res) {
        var idx = state.orders.findIndex(function (o) { return Number(o.id) === Number(state.activeOrderId); });
        if (idx !== -1 && res.order) state.orders[idx] = res.order;
        if (res.transaction) state.transactions.unshift(res.transaction);
        updateOrderPaymentMeter(res.order);
        document.getElementById('op-amount').value = '';
        document.getElementById('op-notes').value = '';
        renderOrders();
        renderIncome();
        refreshOverviewOnly();
        showToast('Payment recorded & logged to Studio Ledger.', 'success');
      }).catch(function (err) {
        showToast(err.message || 'Payment failed', 'error');
      }).finally(function () {
        btn.disabled = false;
      });
    });

    // Order Modal: delete order
    document.getElementById('btn-delete-order').addEventListener('click', function () {
      var order = state.orders.find(function (o) { return Number(o.id) === Number(state.activeOrderId); });
      if (!order) return;
      openConfirm('Delete Order ' + order.order_code, 'Remove this order permanently? Linked ledger transactions will be preserved without an order link.', 'Delete Order', function () {
        return apiCall('/api/admin/orders/' + order.id, { method: 'DELETE' }).then(function () {
          state.orders = state.orders.filter(function (o) { return Number(o.id) !== Number(order.id); });
          closeModal('order-modal');
          renderOrders();
          updateNavBadges();
          refreshOverviewOnly();
          showToast('Order ' + order.order_code + ' deleted.', 'success');
        });
      });
    });

    // Income: default date & segmented income/expense toggle
    document.getElementById('tx-date').value = todayYmd();
    document.querySelector('.adm-tx-type-switch').addEventListener('click', function (e) {
      var seg = e.target.closest('[data-tx-type]');
      if (!seg) return;
      var txType = seg.dataset.txType;
      document.getElementById('tx-type').value = txType;
      document.querySelectorAll('.adm-tx-type-switch .adm-seg-btn').forEach(function (b) {
        b.classList.toggle('active', b.dataset.txType === txType);
      });
      var catInput = document.getElementById('tx-category');
      if (!catInput.value || catInput.value === 'Website Build' || catInput.value === 'Cloud Hosting') {
        catInput.value = txType === 'income' ? 'Website Build' : 'Cloud Hosting';
      }
    });

    document.getElementById('tx-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = document.getElementById('tx-submit-btn');
      var payload = {
        type: document.getElementById('tx-type').value,
        title: document.getElementById('tx-title').value.trim(),
        category: document.getElementById('tx-category').value.trim() || 'General',
        amount: Number(document.getElementById('tx-amount').value),
        tx_date: document.getElementById('tx-date').value || todayYmd(),
        payment_method: document.getElementById('tx-method').value,
        customer_name: document.getElementById('tx-customer').value.trim(),
        notes: document.getElementById('tx-notes').value.trim()
      };
      if (!payload.title || !(payload.amount > 0)) {
        showToast('Please enter a title and positive amount.', 'error');
        return;
      }
      btn.disabled = true;
      apiCall('/api/admin/transactions', { method: 'POST', body: payload }).then(function (res) {
        if (res.transaction) state.transactions.unshift(res.transaction);
        e.target.reset();
        document.getElementById('tx-type').value = payload.type;
        document.getElementById('tx-date').value = todayYmd();
        renderIncome();
        refreshOverviewOnly();
        showToast('Ledger entry added.', 'success');
      }).catch(function (err) {
        showToast(err.message || 'Could not add entry', 'error');
      }).finally(function () {
        btn.disabled = false;
      });
    });

    // Income filters & CSV export & delete
    document.getElementById('tx-type-pills').addEventListener('click', function (e) {
      var pill = e.target.closest('[data-tx-filter]');
      if (!pill) return;
      state.txTypeFilter = pill.dataset.txFilter;
      document.querySelectorAll('#tx-type-pills .adm-pill').forEach(function (b) {
        b.classList.toggle('active', b.dataset.txFilter === state.txTypeFilter);
      });
      renderLedgerTable();
    });
    document.getElementById('tx-month-filter').addEventListener('change', function () {
      state.txMonthFilter = this.value;
      renderLedgerTable();
    });
    document.getElementById('tx-search').addEventListener('input', function () {
      state.txSearch = this.value;
      renderLedgerTable();
    });
    document.getElementById('btn-export-csv').addEventListener('click', exportLedgerCsv);
    document.getElementById('tx-table-wrap').addEventListener('click', function (e) {
      var delBtn = e.target.closest('[data-delete-tx]');
      if (!delBtn) return;
      var txId = Number(delBtn.dataset.deleteTx);
      var tx = state.transactions.find(function (t) { return Number(t.id) === txId; });
      if (!tx) return;
      openConfirm('Delete Ledger Entry', 'Delete "' + tx.title + '" (' + formatCurrency(tx.amount) + ')?', 'Delete Entry', function () {
        return apiCall('/api/admin/transactions/' + txId, { method: 'DELETE' }).then(function () {
          state.transactions = state.transactions.filter(function (t) { return Number(t.id) !== txId; });
          renderIncome();
          refreshOverviewOnly();
          showToast('Transaction deleted.', 'success');
        });
      });
    });

    // Contacts filters, copy email, open modal
    document.getElementById('contacts-status-pills').addEventListener('click', function (e) {
      var pill = e.target.closest('[data-contact-status]');
      if (!pill) return;
      state.contactStatusFilter = pill.dataset.contactStatus;
      renderContacts();
    });
    document.getElementById('contacts-search').addEventListener('input', function () {
      state.contactSearch = this.value;
      renderContacts();
    });
    document.getElementById('contacts-list-wrap').addEventListener('click', function (e) {
      var copyBtn = e.target.closest('[data-copy-email]');
      if (copyBtn) {
        copyEmailToClipboard(copyBtn.dataset.copyEmail);
        return;
      }
      var openBtn = e.target.closest('[data-open-contact]');
      if (openBtn) openContactModal(openBtn.dataset.openContact);
    });
    document.getElementById('cm-quick-actions').addEventListener('click', function (e) {
      var copyBtn = e.target.closest('[data-copy-email]');
      if (copyBtn) copyEmailToClipboard(copyBtn.dataset.copyEmail);
    });
    document.getElementById('cm-reply').addEventListener('input', function () {
      var contact = state.contacts.find(function (c) { return Number(c.id) === Number(state.activeContactId); });
      if (contact) {
        document.getElementById('cm-mailto-btn').href = buildContactMailtoHref(contact, this.value);
      }
    });
    document.getElementById('contact-update-form').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!state.activeContactId) return;
      var btn = document.getElementById('btn-save-contact');
      btn.disabled = true;
      apiCall('/api/admin/contacts/' + state.activeContactId, {
        method: 'PATCH',
        body: {
          status: document.getElementById('cm-status').value,
          admin_reply: document.getElementById('cm-reply').value.trim()
        }
      }).then(function (res) {
        var idx = state.contacts.findIndex(function (c) { return Number(c.id) === Number(state.activeContactId); });
        if (idx !== -1 && res.contact) state.contacts[idx] = res.contact;
        var badgeEl = document.getElementById('cm-status-badge');
        if (badgeEl && res.contact) {
          badgeEl.outerHTML = statusBadgeHtml(res.contact.status, 'contact').replace('<span class="', '<span id="cm-status-badge" class="');
        }
        renderContacts();
        updateNavBadges();
        refreshOverviewOnly();
        showToast('Contact updated.', 'success');
      }).catch(function (err) {
        showToast(err.message || 'Could not update contact', 'error');
      }).finally(function () {
        btn.disabled = false;
      });
    });
    document.getElementById('btn-delete-contact').addEventListener('click', function () {
      var contact = state.contacts.find(function (c) { return Number(c.id) === Number(state.activeContactId); });
      if (!contact) return;
      openConfirm('Delete Contact Inquiry', 'Delete inquiry from ' + contact.name + '?', 'Delete Inquiry', function () {
        return apiCall('/api/admin/contacts/' + contact.id, { method: 'DELETE' }).then(function () {
          state.contacts = state.contacts.filter(function (c) { return Number(c.id) !== Number(contact.id); });
          closeModal('contact-modal');
          renderContacts();
          updateNavBadges();
          refreshOverviewOnly();
          showToast('Contact deleted.', 'success');
        });
      });
    });

    // Samples Manager actions
    document.getElementById('btn-new-sample').addEventListener('click', function () {
      openSampleModal(null);
    });

    var samplesGrid = document.getElementById('samples-grid');
    samplesGrid.addEventListener('change', function (e) {
      var toggle = e.target.closest('[data-toggle-sample-home]');
      if (toggle) {
        var id = Number(toggle.dataset.toggleSampleHome);
        var val = toggle.checked ? 1 : 0;
        apiCall('/api/admin/samples/' + id, {
          method: 'PATCH',
          body: { show_on_home: val }
        }).then(function (res) {
          var idx = state.samples.findIndex(function (s) { return Number(s.id) === id; });
          if (idx !== -1 && res.sample) state.samples[idx] = res.sample;
          renderSamples();
          updateNavBadges();
          refreshOverviewOnly();
          showToast(val ? 'Sample published to Homepage!' : 'Sample hidden from Homepage.', 'success');
        }).catch(function (err) {
          toggle.checked = !toggle.checked;
          showToast(err.message || 'Toggle failed', 'error');
        });
        return;
      }

      var sortInput = e.target.closest('[data-sample-sort-input]');
      if (sortInput) {
        var sId = Number(sortInput.dataset.sampleSortInput);
        var newOrder = parseInt(sortInput.value, 10);
        if (Number.isNaN(newOrder)) return;
        apiCall('/api/admin/samples/' + sId, {
          method: 'PATCH',
          body: { sort_order: newOrder }
        }).then(function (res) {
          var idx = state.samples.findIndex(function (s) { return Number(s.id) === sId; });
          if (idx !== -1 && res.sample) state.samples[idx] = res.sample;
          renderSamples();
          showToast('Homepage display order updated.', 'success');
        }).catch(function (err) {
          showToast(err.message || 'Failed to update order', 'error');
        });
      }
    });

    samplesGrid.addEventListener('click', function (e) {
      var editBtn = e.target.closest('[data-edit-sample]');
      if (editBtn) {
        openSampleModal(editBtn.dataset.editSample);
        return;
      }
      var delBtn = e.target.closest('[data-delete-sample]');
      if (delBtn) {
        var sid = Number(delBtn.dataset.deleteSample);
        var samp = state.samples.find(function (s) { return Number(s.id) === sid; });
        if (!samp) return;
        openConfirm('Delete Sample Website', 'Remove "' + samp.title + '" from Vexa showcase?', 'Delete Sample', function () {
          return apiCall('/api/admin/samples/' + sid, { method: 'DELETE' }).then(function () {
            state.samples = state.samples.filter(function (s) { return Number(s.id) !== sid; });
            renderSamples();
            updateNavBadges();
            refreshOverviewOnly();
            showToast('Sample deleted.', 'success');
          });
        });
        return;
      }
      var moveBtn = e.target.closest('[data-move-sample]');
      if (moveBtn) {
        reorderSample(Number(moveBtn.dataset.moveSample), Number(moveBtn.dataset.dir));
      }
    });

    // Sample Modal live preview & file upload
    ['sm-title', 'sm-slug', 'sm-category', 'sm-target-url', 'sm-description', 'sm-tags', 'sm-theme', 'sm-image-url'].forEach(function (id) {
      document.getElementById(id).addEventListener('input', function () {
        if (id === 'sm-title') {
          var slugEl = document.getElementById('sm-slug');
          if (slugEl.dataset.auto === '1') slugEl.value = slugify(this.value);
        }
        if (id === 'sm-slug') {
          this.dataset.auto = this.value.trim() ? '0' : '1';
        }
        updateSampleModalPreview();
      });
    });

    document.getElementById('btn-clear-sm-image').addEventListener('click', function () {
      document.getElementById('sm-image-url').value = '';
      document.getElementById('sm-image-file').value = '';
      updateSampleModalPreview();
    });

    document.getElementById('sm-image-file').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      if (file.type && file.type.indexOf('image/') !== 0) {
        showToast('Please select a valid image file (PNG, JPG, WebP, SVG).', 'error');
        this.value = '';
        return;
      }
      if (file.size > 3 * 1024 * 1024) {
        showToast('Please select an image under 3 MB.', 'error');
        this.value = '';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        document.getElementById('sm-image-url').value = String(reader.result || '');
        updateSampleModalPreview();
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('sample-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var existingId = document.getElementById('sm-id').value;
      var payload = {
        title: document.getElementById('sm-title').value.trim(),
        slug: document.getElementById('sm-slug').value.trim(),
        category: document.getElementById('sm-category').value.trim(),
        target_url: document.getElementById('sm-target-url').value.trim(),
        description: document.getElementById('sm-description').value.trim(),
        price_label: document.getElementById('sm-price').value.trim(),
        turnaround: document.getElementById('sm-turnaround').value.trim(),
        sort_order: parseInt(document.getElementById('sm-sort').value, 10) || 1,
        tags: parseTags(document.getElementById('sm-tags').value),
        preview_theme: document.getElementById('sm-theme').value,
        preview_image: document.getElementById('sm-image-url').value.trim(),
        show_on_home: document.getElementById('sm-show-home').checked ? 1 : 0
      };

      if (!payload.title || !payload.category || !payload.target_url) {
        showToast('Title, category, and target URL are required.', 'error');
        return;
      }

      var btn = document.getElementById('btn-save-sample');
      btn.disabled = true;
      var req = existingId
        ? apiCall('/api/admin/samples/' + existingId, { method: 'PATCH', body: payload })
        : apiCall('/api/admin/samples', { method: 'POST', body: payload });

      req.then(function (res) {
        if (existingId) {
          var idx = state.samples.findIndex(function (s) { return Number(s.id) === Number(existingId); });
          if (idx !== -1 && res.sample) state.samples[idx] = res.sample;
          showToast('Sample website updated.', 'success');
        } else {
          if (res.sample) state.samples.push(res.sample);
          showToast('New sample website added!', 'success');
        }
        closeModal('sample-modal');
        renderSamples();
        updateNavBadges();
        refreshOverviewOnly();
      }).catch(function (err) {
        showToast(err.message || 'Could not save sample', 'error');
      }).finally(function () {
        btn.disabled = false;
      });
    });

    // Reviews filter + toggles + delete
    document.getElementById('reviews-filter-pills').addEventListener('click', function (e) {
      var pill = e.target.closest('[data-review-filter]');
      if (!pill) return;
      state.reviewFilter = pill.dataset.reviewFilter;
      renderReviews();
    });

    var reviewsWrap = document.getElementById('reviews-list-wrap');
    reviewsWrap.addEventListener('change', function (e) {
      var visEl = e.target.closest('[data-toggle-review-vis]');
      if (visEl) {
        var rId = Number(visEl.dataset.toggleReviewVis);
        var val = visEl.checked ? 1 : 0;
        apiCall('/api/admin/reviews/' + rId, {
          method: 'PATCH',
          body: { is_visible: val }
        }).then(function (res) {
          var idx = state.reviews.findIndex(function (r) { return Number(r.id) === rId; });
          if (idx !== -1 && res.review) state.reviews[idx] = res.review;
          renderReviews();
          showToast(val ? 'Review visible on site.' : 'Review hidden from public site.', 'success');
        }).catch(function (err) {
          visEl.checked = !visEl.checked;
          showToast(err.message || 'Update failed', 'error');
        });
        return;
      }

      var featEl = e.target.closest('[data-toggle-review-feat]');
      if (featEl) {
        var rfId = Number(featEl.dataset.toggleReviewFeat);
        var fVal = featEl.checked ? 1 : 0;
        apiCall('/api/admin/reviews/' + rfId, {
          method: 'PATCH',
          body: { is_featured: fVal }
        }).then(function (res) {
          var idx = state.reviews.findIndex(function (r) { return Number(r.id) === rfId; });
          if (idx !== -1 && res.review) state.reviews[idx] = res.review;
          renderReviews();
          showToast(fVal ? 'Review featured on Homepage!' : 'Removed from Homepage featured.', 'success');
        }).catch(function (err) {
          featEl.checked = !featEl.checked;
          showToast(err.message || 'Update failed', 'error');
        });
      }
    });

    reviewsWrap.addEventListener('click', function (e) {
      var delBtn = e.target.closest('[data-delete-review]');
      if (!delBtn) return;
      var rid = Number(delBtn.dataset.deleteReview);
      var rev = state.reviews.find(function (r) { return Number(r.id) === rid; });
      if (!rev) return;
      openConfirm('Delete Review', 'Delete review by ' + rev.author_name + '?', 'Delete Review', function () {
        return apiCall('/api/admin/reviews/' + rid, { method: 'DELETE' }).then(function () {
          state.reviews = state.reviews.filter(function (r) { return Number(r.id) !== rid; });
          renderReviews();
          showToast('Review deleted.', 'success');
        });
      });
    });

    // Settings: Change Admin Password
    document.getElementById('password-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var alertEl = document.getElementById('password-alert');
      alertEl.className = 'adm-alert hidden';

      var curPwd = document.getElementById('pwd-current').value;
      var newPwd = document.getElementById('pwd-new').value;
      var confirmPwd = document.getElementById('pwd-confirm').value;

      if (newPwd !== confirmPwd) {
        alertEl.textContent = 'New password and confirmation do not match.';
        alertEl.className = 'adm-alert adm-alert-error';
        return;
      }
      if (newPwd.length < 6) {
        alertEl.textContent = 'New password must be at least 6 characters long.';
        alertEl.className = 'adm-alert adm-alert-error';
        return;
      }

      var btn = document.getElementById('pwd-submit-btn');
      btn.disabled = true;
      apiCall('/api/admin/password', {
        method: 'POST',
        body: { current_password: curPwd, new_password: newPwd }
      }).then(function () {
        e.target.reset();
        alertEl.textContent = 'Admin password updated successfully.';
        alertEl.className = 'adm-alert adm-alert-success';
        showToast('Password updated.', 'success');
      }).catch(function (err) {
        alertEl.textContent = err.message || 'Could not update password.';
        alertEl.className = 'adm-alert adm-alert-error';
      }).finally(function () {
        btn.disabled = false;
      });
    });

    // Generic modal close & confirm actions
    document.addEventListener('click', function (e) {
      var closer = e.target.closest('[data-close-modal]');
      if (closer) {
        closeModal(closer.dataset.closeModal);
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        ['confirm-modal', 'order-modal', 'contact-modal', 'sample-modal'].forEach(function (mId) {
          closeModal(mId);
        });
      }
    });

    document.getElementById('confirm-modal-ok').addEventListener('click', function () {
      var cb = state.confirmCallback;
      if (!cb) {
        closeModal('confirm-modal');
        return;
      }
      var okBtn = this;
      okBtn.disabled = true;
      Promise.resolve(cb()).then(function () {
        closeModal('confirm-modal');
      }).catch(function (err) {
        showToast((err && err.message) || 'Action failed', 'error');
      }).finally(function () {
        state.confirmCallback = null;
        okBtn.disabled = false;
      });
    });
  }

  function reorderSample(sampleId, dir) {
    var sorted = state.samples.slice().sort(function (a, b) {
      return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || a.id - b.id;
    });
    var idx = sorted.findIndex(function (s) { return Number(s.id) === Number(sampleId); });
    var swapIdx = idx + dir;
    if (idx === -1 || swapIdx < 0 || swapIdx >= sorted.length) return;

    var curr = sorted[idx];
    var other = sorted[swapIdx];
    var orderA = Number(curr.sort_order);
    var orderB = Number(other.sort_order);
    if (orderA === orderB) {
      orderA = idx + 1;
      orderB = swapIdx + 1;
    }

    Promise.all([
      apiCall('/api/admin/samples/' + curr.id, { method: 'PATCH', body: { sort_order: orderB } }),
      apiCall('/api/admin/samples/' + other.id, { method: 'PATCH', body: { sort_order: orderA } })
    ]).then(function (results) {
      if (results[0] && results[0].sample) {
        var i0 = state.samples.findIndex(function (s) { return Number(s.id) === Number(curr.id); });
        if (i0 !== -1) state.samples[i0] = results[0].sample;
      }
      if (results[1] && results[1].sample) {
        var i1 = state.samples.findIndex(function (s) { return Number(s.id) === Number(other.id); });
        if (i1 !== -1) state.samples[i1] = results[1].sample;
      }
      renderSamples();
      showToast('Homepage sample order updated.', 'success');
    }).catch(function (err) {
      showToast(err.message || 'Could not reorder samples', 'error');
    });
  }

  function copyEmailToClipboard(email) {
    if (!email) return;
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      global.navigator.clipboard.writeText(email).then(function () {
        showToast('Copied ' + email + ' to clipboard.', 'success');
      }).catch(function () {
        fallbackCopy(email);
      });
    } else {
      fallbackCopy(email);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('Copied ' + text + ' to clipboard.', 'success');
    } catch (e) {
      showToast('Copy failed — email: ' + text, 'warn');
    }
    document.body.removeChild(ta);
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  function init() {
    bindEvents();
    checkSessionOnBoot();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
