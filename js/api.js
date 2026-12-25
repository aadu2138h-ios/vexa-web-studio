/* ==========================================================================
   Vexa Studio — Shared Client API Helper, Offline Fallback & UI Primitives
   ========================================================================== */
(function (global) {
  'use strict';

  var IS_STATIC_HOST = Boolean(
    global.location && (
      global.location.protocol === 'file:' ||
      /\.github\.io$/i.test(global.location.hostname || '')
    )
  );
  var OFFLINE_DB_KEY = 'vexa_offline_db_v1';
  var TOKEN_KEY = 'vexa_admin_token';

  /* ------------------------------------------------------------------------
     Utility Helpers
     ------------------------------------------------------------------------ */
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCurrency(amount) {
    var num = Number(amount);
    if (!Number.isFinite(num)) num = 0;
    var hasCents = Math.round(num * 100) % 100 !== 0;
    return '$' + num.toLocaleString('en-US', {
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: hasCents ? 2 : 0
    });
  }

  function formatDate(isoStr) {
    if (!isoStr) return '';
    var d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function safeUrl(url, fallback) {
    var fb = fallback || '#';
    if (!url || typeof url !== 'string') return fb;
    var trimmed = url.trim();
    if (!trimmed) return fb;
    if (/^(javascript|vbscript|data):/i.test(trimmed)) return fb;
    if (trimmed.indexOf('//') === 0) return fb;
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

  function renderStars(rating, max) {
    var total = max || 5;
    var val = Math.max(0, Math.min(total, Math.round(Number(rating) || 0)));
    var html = '<span class="stars" aria-label="' + val + ' out of ' + total + ' stars">';
    for (var i = 1; i <= total; i++) {
      var cls = i <= val ? '' : ' class="empty"';
      html += '<svg' + cls + ' width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.4l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.5z"/></svg>';
    }
    html += '</span>';
    return html;
  }

  function showToast(msg, type, duration) {
    var kind = type || 'info';
    var ms = typeof duration === 'number' ? duration : 4200;
    var container = document.getElementById('vexa-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'vexa-toast-container';
      container.className = 'toast-container';
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }

    var iconSvg = '';
    if (kind === 'success') {
      iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10B981" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
    } else if (kind === 'error') {
      iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#EF4444" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    } else {
      iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#818CF8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    }

    var toast = document.createElement('div');
    toast.className = 'toast toast-' + kind;
    toast.innerHTML =
      '<span style="flex-shrink:0;margin-top:1px;">' + iconSvg + '</span>' +
      '<div style="flex:1;">' + escapeHtml(msg) + '</div>' +
      '<button type="button" class="toast-close" aria-label="Dismiss">&times;</button>';

    var removed = false;
    function dismiss() {
      if (removed) return;
      removed = true;
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
      setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 200);
    }

    toast.querySelector('.toast-close').addEventListener('click', dismiss);
    container.appendChild(toast);
    if (ms > 0) setTimeout(dismiss, ms);
  }

  /* ------------------------------------------------------------------------
     Shared Browser Window Preview Renderer (used by Home & Admin)
     ------------------------------------------------------------------------ */
  var THEME_MOCKUPS = {
    'espresso': {
      brand: 'LUMINA ROASTERS',
      headline: 'Single-Origin Craft Espresso',
      sub: 'Small-batch roastery, seasonal pastries & table booking.',
      cta: 'Reserve Table',
      chips: ['Menu', 'Roasts', 'Book']
    },
    'noir-fashion': {
      brand: 'AURA STUDIO',
      headline: 'DROP 04 / MONOLITH',
      sub: 'Heavyweight technical streetwear & interactive shopping bag.',
      cta: 'Shop Collection',
      chips: ['Hoodies', 'Outerwear', 'Cart (2)']
    },
    'indigo-saas': {
      brand: 'NOVATECH AI',
      headline: 'Ship Telemetry 10x Faster',
      sub: 'Real-time cloud analytics with predictive anomaly alerts.',
      cta: 'Start Free Trial',
      chips: ['99.99% SLA', 'AI Alerts', 'Pricing']
    },
    'emerald-fit': {
      brand: 'ZENITH CLUB',
      headline: 'Train Without Compromise',
      sub: 'HIIT, Olympic lifting, recovery suite & weekly class pass.',
      cta: 'Claim 7-Day Pass',
      chips: ['Schedule', 'Coaches', 'Members']
    },
    'sand-estate': {
      brand: 'VERDANT ESTATES',
      headline: 'Architectural Living',
      sub: 'Curated modern residences, private tours & portfolio filter.',
      cta: 'Schedule Viewing',
      chips: ['Villas', 'Penthouses', 'Private']
    },
    'teal-clinic': {
      brand: 'PULSE WELLNESS',
      headline: 'Gentle Modern Dental Care',
      sub: 'Same-week bookings, digital imaging & transparent plans.',
      cta: 'Book Appointment',
      chips: ['Doctors', 'Implants', 'Care']
    }
  };

  function renderSamplePreview(sample) {
    var s = sample || {};
    var theme = String(s.preview_theme || 'custom').toLowerCase();
    var validThemes = ['espresso', 'noir-fashion', 'indigo-saas', 'emerald-fit', 'sand-estate', 'teal-clinic', 'custom'];
    if (validThemes.indexOf(theme) === -1) theme = 'custom';

    var slug = s.slug || 'sample';
    var urlLabel = s.target_url && /^https?:\/\//i.test(s.target_url)
      ? s.target_url.replace(/^https?:\/\//i, '')
      : 'vexa.studio/samples/' + slug;

    var imgUrl = safeImageUrl(s.preview_image);
    var mock = THEME_MOCKUPS[theme] || {
      brand: (s.title || 'VEXA BUILD').toUpperCase().slice(0, 18),
      headline: s.title || 'Custom Client Website',
      sub: s.description || 'Designed and built by Vexa Studio.',
      cta: 'Explore Live',
      chips: Array.isArray(s.tags) && s.tags.length ? s.tags.slice(0, 3) : ['Custom UI', 'Responsive', 'Fast']
    };

    var chipsHtml = '';
    for (var i = 0; i < Math.min(3, mock.chips.length); i++) {
      chipsHtml += '<div class="mini-card-chip">' + escapeHtml(mock.chips[i]) + '</div>';
    }

    var fallbackInner =
      '<div>' +
        '<div class="mini-nav">' +
          '<span>' + escapeHtml(mock.brand) + '</span>' +
          '<div class="mini-nav-pills"><span></span><span></span><span></span></div>' +
        '</div>' +
        '<div class="mini-hero-title">' + escapeHtml(mock.headline) + '</div>' +
        '<div class="mini-hero-sub">' + escapeHtml(mock.sub) + '</div>' +
        '<span class="mini-cta-pill">' + escapeHtml(mock.cta) + '</span>' +
      '</div>' +
      '<div class="mini-cards-row">' + chipsHtml + '</div>';

    var viewportHtml = '';
    if (imgUrl) {
      viewportHtml =
        '<div class="browser-viewport browser-viewport-img">' +
          '<img src="' + escapeHtml(imgUrl) + '" alt="' + escapeHtml(s.title || 'Sample preview') + '" onerror="this.style.display=\'none\';var cap=this.parentElement.querySelector(\'.browser-img-caption\');if(cap)cap.style.display=\'none\';this.parentElement.classList.remove(\'browser-viewport-img\');this.nextElementSibling.style.display=\'flex\';">' +
          '<div style="display:none;flex-direction:column;justify-content:space-between;width:100%;height:100%;padding:14px;">' + fallbackInner + '</div>' +
          '<div class="browser-img-caption">' +
            '<span class="browser-img-brand">' + escapeHtml(mock.brand) + '</span>' +
            (s.category ? '<span class="browser-img-cat">' + escapeHtml(s.category) + '</span>' : '') +
          '</div>' +
          '<span class="browser-hover-pill">Open Live Site &nearr;</span>' +
        '</div>';
    } else {
      viewportHtml =
        '<div class="browser-viewport">' +
          fallbackInner +
          '<span class="browser-hover-pill">Open Live Site &nearr;</span>' +
        '</div>';
    }

    return (
      '<div class="browser-preview theme-' + escapeHtml(theme) + '">' +
        '<div class="browser-chrome">' +
          '<div class="browser-dots"><span></span><span></span><span></span></div>' +
          '<div class="browser-url">' + escapeHtml(urlLabel) + '</div>' +
        '</div>' +
        viewportHtml +
      '</div>'
    );
  }

  /* ------------------------------------------------------------------------
     Offline Seed Data (used on file:// and static *.github.io previews)
     ------------------------------------------------------------------------ */
  function createSeedDb() {
    var now = new Date();
    function daysAgo(n) {
      var d = new Date(now.getTime() - n * 86400000);
      return d.toISOString();
    }
    return {
      nextOrderSeq: 1005,
      samples: [
        {
          id: 1,
          slug: 'lumina-cafe',
          title: 'Lumina Artisan Roasters',
          category: 'Food & Cafe',
          description: 'Warm espresso-toned specialty cafe website with filterable seasonal menu, story section, and table reservations.',
          target_url: 'samples/lumina-cafe/index.html',
          preview_theme: 'espresso',
          preview_image: 'assets/lumina-cafe/cafe-hero.jpg',
          price_label: 'From $399',
          turnaround: '4 days',
          tags: ['Menu', 'Reservations', 'Mobile First'],
          show_on_home: 1,
          sort_order: 1,
          created_at: daysAgo(28)
        },
        {
          id: 2,
          slug: 'aura-fashion',
          title: 'AURA Streetwear Studio',
          category: 'E-Commerce',
          description: 'Editorial black-and-bone streetwear storefront with category filtering, lookbook grid, and interactive cart drawer.',
          target_url: 'samples/aura-fashion/index.html',
          preview_theme: 'noir-fashion',
          preview_image: 'assets/aura-fashion/fashion-hero.jpg',
          price_label: 'From $1,199',
          turnaround: '10 days',
          tags: ['Storefront', 'Cart', 'Lookbook'],
          show_on_home: 1,
          sort_order: 2,
          created_at: daysAgo(24)
        },
        {
          id: 3,
          slug: 'novatech-saas',
          title: 'NovaTech Cloud AI',
          category: 'SaaS & Tech',
          description: 'High-converting B2B AI analytics landing page featuring dark slate UI, monthly/annual pricing toggle, and demo waitlist.',
          target_url: 'samples/novatech-saas/index.html',
          preview_theme: 'indigo-saas',
          preview_image: '',
          price_label: 'From $899',
          turnaround: '7 days',
          tags: ['Pricing Toggle', 'Dark UI', 'Waitlist'],
          show_on_home: 1,
          sort_order: 3,
          created_at: daysAgo(20)
        },
        {
          id: 4,
          slug: 'zenith-fitness',
          title: 'Zenith Performance Club',
          category: 'Fitness & Studio',
          description: 'Athletic training club site with interactive weekly class schedule by day, coach spotlights, and 7-day trial pass signup.',
          target_url: 'samples/zenith-fitness/index.html',
          preview_theme: 'emerald-fit',
          preview_image: '',
          price_label: 'From $599',
          turnaround: '5 days',
          tags: ['Schedule', 'Membership', 'Coaches'],
          show_on_home: 1,
          sort_order: 4,
          created_at: daysAgo(15)
        },
        {
          id: 5,
          slug: 'verdant-estates',
          title: 'Verdant Luxury Estates',
          category: 'Real Estate',
          description: 'Architectural property showcase with sand-and-forest palette, filterable listings, detail modal, and private tour form.',
          target_url: 'samples/verdant-estates/index.html',
          preview_theme: 'sand-estate',
          preview_image: '',
          price_label: 'From $999',
          turnaround: '8 days',
          tags: ['Listings', 'Filter', 'Viewing Form'],
          show_on_home: 1,
          sort_order: 5,
          created_at: daysAgo(11)
        },
        {
          id: 6,
          slug: 'pulse-clinic',
          title: 'Pulse Dental & Wellness',
          category: 'Healthcare',
          description: 'Calm clinical trust design with service tabs, specialist doctor profiles, and streamlined online appointment booking.',
          target_url: 'samples/pulse-clinic/index.html',
          preview_theme: 'teal-clinic',
          preview_image: '',
          price_label: 'From $649',
          turnaround: '6 days',
          tags: ['Appointments', 'Doctors', 'Trust UI'],
          show_on_home: 1,
          sort_order: 6,
          created_at: daysAgo(7)
        }
      ],
      reviews: [
        {
          id: 1,
          author_name: 'Maya Lin',
          company: 'Lumina Roasters',
          website_type: 'Food & Cafe',
          rating: 5,
          title: 'Bookings doubled in our first week live',
          comment: 'Vexa turned our loose moodboard into a fast, editorial site in four days. Customers reserve tables right from their phones without calling.',
          is_visible: 1,
          is_featured: 1,
          created_at: daysAgo(18)
        },
        {
          id: 2,
          author_name: 'Devon Brooks',
          company: 'NovaTech AI',
          website_type: 'SaaS & Tech',
          rating: 5,
          title: 'Investor-ready SaaS site without agency bloat',
          comment: 'Clean code, sharp typography, and our interactive pricing toggle actually converts enterprise leads. Easily the best studio experience we have had.',
          is_visible: 1,
          is_featured: 1,
          created_at: daysAgo(12)
        },
        {
          id: 3,
          author_name: 'Elena Vance',
          company: 'Verdant Estates',
          website_type: 'Real Estate',
          rating: 5,
          title: 'Luxury feel that matches our architecture',
          comment: 'Every property card and viewing modal feels deliberate. Our agents love how cleanly leads come through and how easy it was to review milestones.',
          is_visible: 1,
          is_featured: 1,
          created_at: daysAgo(8)
        },
        {
          id: 4,
          author_name: 'Marcus Sterling',
          company: 'Zenith Club',
          website_type: 'Fitness & Studio',
          rating: 4,
          title: 'Super responsive schedule and trial funnel',
          comment: 'The day-by-day class filter runs effortlessly on mobile and trial pass signups jumped right after launch. Communication was quick throughout.',
          is_visible: 1,
          is_featured: 0,
          created_at: daysAgo(5)
        },
        {
          id: 5,
          author_name: 'Dr. Priya Nair',
          company: 'Pulse Wellness',
          website_type: 'Healthcare',
          rating: 5,
          title: 'Patients compliment how calming the booking flow is',
          comment: 'Vexa nailed the warm, trustworthy medical tone we wanted. Zero clunky plugins and everything loads instantaneously.',
          is_visible: 1,
          is_featured: 0,
          created_at: daysAgo(2)
        }
      ],
      orders: [
        {
          id: 1,
          order_code: 'VX-1001',
          customer_name: 'Elena Vance',
          customer_email: 'elena@vancebotanicals.com',
          customer_phone: '+1 555-301-9910',
          company_name: 'Vance Botanicals',
          package_name: 'E-Commerce Store',
          inspired_by: 'aura-fashion',
          addons: ['Custom SEO Setup'],
          estimated_price: 1299,
          agreed_price: 1299,
          paid_amount: 1299,
          timeline: 'Standard (7-10 days)',
          reference_url: '',
          requirements: 'Full storefront with lookbook and shopping bag drawer.',
          status: 'Completed',
          admin_notes: 'Delivered and live.',
          created_at: daysAgo(26),
          updated_at: daysAgo(14)
        },
        {
          id: 2,
          order_code: 'VX-1002',
          customer_name: 'Marcus Chen',
          customer_email: 'marcus@metricflow.io',
          customer_phone: '+1 555-822-4411',
          company_name: 'MetricFlow',
          package_name: 'Business Pro',
          inspired_by: 'novatech-saas',
          addons: ['Copywriting & Brand Kit'],
          estimated_price: 899,
          agreed_price: 899,
          paid_amount: 450,
          timeline: 'Standard (5-7 days)',
          reference_url: '',
          requirements: 'Dark slate SaaS landing page with interactive pricing.',
          status: 'In Progress',
          admin_notes: '50% deposit received.',
          created_at: daysAgo(9),
          updated_at: daysAgo(2)
        },
        {
          id: 3,
          order_code: 'VX-1003',
          customer_name: 'Sophia Morales',
          customer_email: 'sophia@solispilates.com',
          customer_phone: '+1 555-441-7780',
          company_name: 'Solis Pilates',
          package_name: 'Business Pro',
          inspired_by: 'zenith-fitness',
          addons: [],
          estimated_price: 699,
          agreed_price: 699,
          paid_amount: 350,
          timeline: 'Standard (5-7 days)',
          reference_url: '',
          requirements: 'Studio class schedule and trial pass flow.',
          status: 'Review',
          admin_notes: 'Staging link sent to client.',
          created_at: daysAgo(6),
          updated_at: daysAgo(1)
        },
        {
          id: 4,
          order_code: 'VX-1004',
          customer_name: 'Liam Thorne',
          customer_email: 'liam@thornearch.com',
          customer_phone: '+1 555-908-1122',
          company_name: 'Thorne Architecture',
          package_name: 'Custom Web App',
          inspired_by: 'verdant-estates',
          addons: ['CMS / Admin Panel'],
          estimated_price: 1499,
          agreed_price: 1499,
          paid_amount: 0,
          timeline: 'Flexible (10-14 days)',
          reference_url: '',
          requirements: 'Interactive client showcase and portfolio portal.',
          status: 'New',
          admin_notes: 'Initial discovery call scheduled.',
          created_at: daysAgo(1),
          updated_at: daysAgo(1)
        }
      ],
      contacts: []
    };
  }

  function loadOfflineDb() {
    try {
      var raw = global.localStorage.getItem(OFFLINE_DB_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.samples) && Array.isArray(parsed.reviews)) {
          var defaultCovers = {
            'lumina-cafe': 'assets/lumina-cafe/cafe-hero.jpg',
            'aura-fashion': 'assets/aura-fashion/fashion-hero.jpg'
          };
          var changed = false;
          for (var i = 0; i < parsed.samples.length; i++) {
            var item = parsed.samples[i];
            if (item && defaultCovers[item.slug] && item.preview_image === '') {
              item.preview_image = defaultCovers[item.slug];
              changed = true;
            }
          }
          if (changed) saveOfflineDb(parsed);
          return parsed;
        }
      }
    } catch (e) {
      // Ignore storage read error
    }
    var seeded = createSeedDb();
    saveOfflineDb(seeded);
    return seeded;
  }

  function saveOfflineDb(db) {
    try {
      global.localStorage.setItem(OFFLINE_DB_KEY, JSON.stringify(db));
    } catch (e) {
      // Ignore storage quota error
    }
  }

  function computeReviewStats(visibleReviews) {
    var breakdown = { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 };
    var sum = 0;
    for (var i = 0; i < visibleReviews.length; i++) {
      var r = Math.max(1, Math.min(5, Math.round(Number(visibleReviews[i].rating) || 5)));
      breakdown[String(r)] += 1;
      sum += r;
    }
    var count = visibleReviews.length;
    var average = count ? Math.round((sum / count) * 10) / 10 : 0;
    return { count: count, average: average, breakdown: breakdown };
  }

  function offlineHandle(method, path, body) {
    var db = loadOfflineDb();
    var m = (method || 'GET').toUpperCase();
    var parts = path.split('?');
    var pathname = parts[0];
    var qs = new URLSearchParams(parts[1] || '');

    if (pathname === '/api/health' && m === 'GET') {
      return Promise.resolve({ ok: true, name: 'Vexa', offline: true });
    }

    if (pathname === '/api/samples' && m === 'GET') {
      var homeOnly = qs.get('home') === '1';
      var list = db.samples.slice().filter(function (s) {
        return homeOnly ? Number(s.show_on_home) === 1 : true;
      }).sort(function (a, b) {
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || a.id - b.id;
      });
      return Promise.resolve({ samples: list });
    }

    if (pathname === '/api/orders' && m === 'POST') {
      if (!body || !body.customer_name || !body.customer_email || !body.package_name || !body.requirements) {
        var err = new Error('Please fill in all required order fields.');
        err.status = 400;
        return Promise.reject(err);
      }
      var code = 'VX-' + db.nextOrderSeq;
      db.nextOrderSeq += 1;
      var nowIso = new Date().toISOString();
      var est = Number(body.estimated_price) || 0;
      var newOrder = {
        id: db.orders.length + 1,
        order_code: code,
        customer_name: String(body.customer_name).trim(),
        customer_email: String(body.customer_email).trim(),
        customer_phone: String(body.customer_phone || '').trim(),
        company_name: String(body.company_name || '').trim(),
        package_name: String(body.package_name).trim(),
        inspired_by: String(body.inspired_by || '').trim(),
        addons: Array.isArray(body.addons) ? body.addons : [],
        estimated_price: est,
        agreed_price: est,
        paid_amount: 0,
        timeline: String(body.timeline || 'Standard').trim(),
        reference_url: String(body.reference_url || '').trim(),
        requirements: String(body.requirements).trim(),
        status: 'New',
        admin_notes: '',
        created_at: nowIso,
        updated_at: nowIso
      };
      db.orders.unshift(newOrder);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, order: newOrder });
    }

    if (pathname === '/api/orders/track' && m === 'GET') {
      var qCode = (qs.get('code') || '').trim().toLowerCase();
      var qEmail = (qs.get('email') || '').trim().toLowerCase();
      var found = db.orders.find(function (o) {
        return o.order_code.toLowerCase() === qCode && o.customer_email.toLowerCase() === qEmail;
      });
      if (!found) {
        var notFound = new Error('No order found matching that order code and email.');
        notFound.status = 404;
        return Promise.reject(notFound);
      }
      return Promise.resolve({ ok: true, order: found });
    }

    if (pathname === '/api/contacts' && m === 'POST') {
      if (!body || !body.name || !body.email || !body.subject || !body.message) {
        var cErr = new Error('Please fill in name, email, subject, and message.');
        cErr.status = 400;
        return Promise.reject(cErr);
      }
      var contact = {
        id: db.contacts.length + 1,
        name: String(body.name).trim(),
        email: String(body.email).trim(),
        phone: String(body.phone || '').trim(),
        subject: String(body.subject).trim(),
        message: String(body.message).trim(),
        status: 'Unread',
        admin_reply: '',
        replied_at: '',
        created_at: new Date().toISOString()
      };
      db.contacts.unshift(contact);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, contact: contact });
    }

    if (pathname === '/api/reviews' && m === 'GET') {
      var featOnly = qs.get('featured') === '1';
      var visible = db.reviews.filter(function (r) { return Number(r.is_visible) === 1; });
      var stats = computeReviewStats(visible);
      var out = featOnly
        ? visible.filter(function (r) { return Number(r.is_featured) === 1; })
        : visible;
      return Promise.resolve({ reviews: out, stats: stats });
    }

    if (pathname === '/api/reviews' && m === 'POST') {
      var ratingNum = Number(body && body.rating);
      if (!body || !body.author_name || !body.comment || !(ratingNum >= 1 && ratingNum <= 5)) {
        var rErr = new Error('Please provide your name, a 1-5 star rating, and a review comment.');
        rErr.status = 400;
        return Promise.reject(rErr);
      }
      var rev = {
        id: db.reviews.length + 1,
        author_name: String(body.author_name).trim(),
        company: String(body.company || '').trim(),
        website_type: String(body.website_type || 'Custom Website').trim(),
        rating: Math.round(ratingNum),
        title: String(body.title || 'Client Review').trim(),
        comment: String(body.comment).trim(),
        is_visible: 1,
        is_featured: 0,
        created_at: new Date().toISOString()
      };
      db.reviews.unshift(rev);
      saveOfflineDb(db);
      return Promise.resolve({ ok: true, review: rev });
    }

    var unknownErr = new Error('Endpoint unavailable in static preview mode.');
    unknownErr.status = 501;
    return Promise.reject(unknownErr);
  }

  /* ------------------------------------------------------------------------
     Real HTTP Fetch Client (used when running against server.py)
     ------------------------------------------------------------------------ */
  function request(path, options) {
    var opts = options || {};
    var method = (opts.method || 'GET').toUpperCase();
    var body = opts.body;

    if (IS_STATIC_HOST) {
      return offlineHandle(method, path, body);
    }

    var headers = Object.assign({ 'Accept': 'application/json' }, opts.headers || {});
    var fetchOpts = {
      method: method,
      credentials: 'include',
      headers: headers
    };

    try {
      var token = global.sessionStorage && global.sessionStorage.getItem(TOKEN_KEY);
      if (token && !headers['Authorization']) {
        headers['Authorization'] = 'Bearer ' + token;
      }
    } catch (e) {
      // Ignore sessionStorage restriction
    }

    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
      if (typeof body === 'string') {
        fetchOpts.body = body;
      } else {
        if (!headers['Content-Type']) {
          headers['Content-Type'] = 'application/json';
        }
        fetchOpts.body = JSON.stringify(body);
      }
    }

    return global.fetch(path, fetchOpts).then(function (res) {
      var contentType = res.headers.get('content-type') || '';
      var parsePromise = contentType.indexOf('application/json') !== -1
        ? res.json().catch(function () { return {}; })
        : res.text().then(function (txt) { return { message: txt }; }).catch(function () { return {}; });

      return parsePromise.then(function (data) {
        if (!res.ok) {
          var message = (data && (data.error || data.message)) || ('Request failed with status ' + res.status);
          var err = new Error(message);
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  /* ------------------------------------------------------------------------
     Public API Methods
     ------------------------------------------------------------------------ */
  function getHealth() {
    return request('/api/health');
  }

  function getSamples(opts) {
    var homeOnly = opts && opts.homeOnly;
    var url = homeOnly ? '/api/samples?home=1' : '/api/samples';
    return request(url);
  }

  function createOrder(payload) {
    return request('/api/orders', { method: 'POST', body: payload });
  }

  function trackOrder(code, email) {
    var qs = 'code=' + encodeURIComponent(code || '') + '&email=' + encodeURIComponent(email || '');
    return request('/api/orders/track?' + qs);
  }

  function createContact(payload) {
    return request('/api/contacts', { method: 'POST', body: payload });
  }

  function getReviews(opts) {
    var featuredOnly = opts && opts.featuredOnly;
    var url = featuredOnly ? '/api/reviews?featured=1' : '/api/reviews';
    return request(url);
  }

  function createReview(payload) {
    return request('/api/reviews', { method: 'POST', body: payload });
  }

  /* ------------------------------------------------------------------------
     Shared Navbar Mobile Drawer Initialization
     ------------------------------------------------------------------------ */
  function initNavbar() {
    var toggle = document.getElementById('navToggle');
    var mobileNav = document.getElementById('mobileNav');
    if (!toggle || !mobileNav) return;

    function setOpen(isOpen) {
      mobileNav.classList.toggle('open', isOpen);
      toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    toggle.addEventListener('click', function () {
      setOpen(!mobileNav.classList.contains('open'));
    });

    mobileNav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mobileNav.classList.contains('open')) {
        setOpen(false);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNavbar);
  } else {
    initNavbar();
  }

  global.VexaAPI = {
    isOfflineMode: function () { return IS_STATIC_HOST; },
    request: request,
    getHealth: getHealth,
    getSamples: getSamples,
    createOrder: createOrder,
    trackOrder: trackOrder,
    createContact: createContact,
    getReviews: getReviews,
    createReview: createReview,
    showToast: showToast,
    formatCurrency: formatCurrency,
    formatDate: formatDate,
    escapeHtml: escapeHtml,
    safeUrl: safeUrl,
    safeImageUrl: safeImageUrl,
    renderStars: renderStars,
    renderSamplePreview: renderSamplePreview
  };
})(window);
