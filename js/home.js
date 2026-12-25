/* ==========================================================================
   Vexa Studio — Homepage Logic
   (Header Scroll, Active Nav Spy, Scroll Reveals, Tilt, Samples & Reviews)
   ========================================================================== */
(function () {
  'use strict';

  var api = window.VexaAPI;
  var allSamples = [];
  var activeCategory = 'All';
  var isFirstSampleRender = true;
  var prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var revealObserver = null;

  function initHeaderScroll() {
    var header = document.querySelector('.site-header');
    if (!header) return;

    function sync() {
      header.classList.toggle('is-scrolled', window.scrollY > 16);
    }

    sync();
    window.addEventListener('scroll', sync, { passive: true });
  }

  function initActiveNavSpy() {
    var samplesSection = document.getElementById('samples');
    var navLinks = Array.prototype.slice.call(document.querySelectorAll('.site-header .nav-links .nav-link'));
    if (!samplesSection || !navLinks.length) return;

    var homeLink = navLinks.find(function (a) { return a.getAttribute('href') === 'index.html'; });
    var samplesLink = navLinks.find(function (a) { return a.getAttribute('href') === 'index.html#samples'; });
    if (!homeLink || !samplesLink) return;

    function setActive(isSamples) {
      homeLink.classList.toggle('active', !isSamples);
      samplesLink.classList.toggle('active', isSamples);
      if (isSamples) {
        homeLink.removeAttribute('aria-current');
        samplesLink.setAttribute('aria-current', 'location');
      } else {
        samplesLink.removeAttribute('aria-current');
        homeLink.setAttribute('aria-current', 'page');
      }
    }

    var ticking = false;
    function check() {
      ticking = false;
      var rect = samplesSection.getBoundingClientRect();
      var inSamples = rect.top <= 160 && rect.bottom >= 160;
      setActive(inSamples);
    }

    window.addEventListener('scroll', function () {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(check);
      }
    }, { passive: true });
    check();
  }

  function revealEl(el) {
    if (!el || el.classList.contains('is-visible')) return;
    el.classList.add('is-visible');
    if (revealObserver) revealObserver.unobserve(el);
  }

  function initScrollReveals() {
    if (prefersReducedMotion || !('IntersectionObserver' in window)) return;
    var items = Array.prototype.slice.call(document.querySelectorAll('[data-reveal]'));
    if (!items.length) return;

    document.body.classList.add('reveal-ready');

    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          revealEl(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -36px 0px' });

    items.forEach(function (el) {
      var rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.96) {
        el.classList.add('is-visible');
      } else {
        revealObserver.observe(el);
      }
    });

    // Guarantee visibility fallback: reveal any item above or near viewport on scroll
    window.addEventListener('scroll', function () {
      var threshold = window.innerHeight + 60;
      items.forEach(function (el) {
        if (!el.classList.contains('is-visible') && el.getBoundingClientRect().top < threshold) {
          revealEl(el);
        }
      });
    }, { passive: true });

    // Safety net: ensure nothing stays hidden after initial settle
    setTimeout(function () {
      items.forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.top < window.innerHeight * 1.15) revealEl(el);
      });
    }, 1400);
  }

  function initCollageTilt() {
    if (prefersReducedMotion) return;
    var canHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!canHover) return;

    var cards = document.querySelectorAll('.collage-card');
    cards.forEach(function (card) {
      card.addEventListener('pointermove', function (e) {
        if (window.innerWidth <= 640) return;
        var rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var nx = (e.clientX - rect.left) / rect.width - 0.5;
        var ny = (e.clientY - rect.top) / rect.height - 0.5;
        var rx = (-ny * 6).toFixed(2);
        var ry = (nx * 7).toFixed(2);
        card.style.transform = 'rotate(0deg) translateY(-9px) scale(1.03) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg)';
      });

      card.addEventListener('pointerleave', function () {
        card.style.transform = '';
      });
    });
  }

  function parseTags(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
      var trimmed = raw.trim();
      if (!trimmed) return [];
      if (trimmed.charAt(0) === '[') {
        try {
          var parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) return parsed;
        } catch (e) {
          // Fall through to comma split
        }
      }
      return trimmed.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
    }
    return [];
  }

  function renderCategoryTabs(samples) {
    var tabsEl = document.getElementById('sampleCategoryTabs');
    if (!tabsEl) return;

    var counts = { All: samples.length };
    var categories = [];
    samples.forEach(function (s) {
      var cat = (s.category || 'Other').trim();
      if (!Object.prototype.hasOwnProperty.call(counts, cat)) {
        counts[cat] = 0;
        categories.push(cat);
      }
      counts[cat] += 1;
    });

    var allCats = ['All'].concat(categories);
    var buttons = allCats.map(function (cat) {
      var isActive = cat === activeCategory;
      var label = cat === 'All' ? 'All Samples' : cat;
      return (
        '<button type="button" class="filter-tab' + (isActive ? ' active' : '') + '" data-category="' + api.escapeHtml(cat) + '" role="tab" aria-selected="' + (isActive ? 'true' : 'false') + '" aria-controls="samplesGrid" tabindex="' + (isActive ? '0' : '-1') + '">' +
          '<span>' + api.escapeHtml(label) + '</span>' +
          '<span class="filter-count">' + counts[cat] + '</span>' +
        '</button>'
      );
    }).join('');

    tabsEl.innerHTML = buttons;

    var tabNodes = Array.prototype.slice.call(tabsEl.querySelectorAll('.filter-tab'));
    tabNodes.forEach(function (btn, idx) {
      btn.addEventListener('click', function () {
        var nextCat = btn.getAttribute('data-category') || 'All';
        if (nextCat === activeCategory) return;
        activeCategory = nextCat;
        renderCategoryTabs(allSamples);
        renderSamplesGrid(true);
      });

      btn.addEventListener('keydown', function (e) {
        var targetIdx = -1;
        if (e.key === 'ArrowRight') targetIdx = (idx + 1) % tabNodes.length;
        else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + tabNodes.length) % tabNodes.length;
        else if (e.key === 'Home') targetIdx = 0;
        else if (e.key === 'End') targetIdx = tabNodes.length - 1;
        if (targetIdx !== -1) {
          e.preventDefault();
          var nextBtn = tabNodes[targetIdx];
          activeCategory = nextBtn.getAttribute('data-category') || 'All';
          renderCategoryTabs(allSamples);
          renderSamplesGrid(true);
          var focused = tabsEl.querySelector('.filter-tab.active');
          if (focused) focused.focus();
        }
      });
    });
  }

  function renderSamplesGrid(animate) {
    var grid = document.getElementById('samplesGrid');
    var countLabel = document.getElementById('sampleCountLabel');
    if (!grid) return;

    var filtered = activeCategory === 'All'
      ? allSamples
      : allSamples.filter(function (s) {
          return (s.category || 'Other').trim() === activeCategory;
        });

    if (countLabel) {
      countLabel.textContent = filtered.length + (filtered.length === 1 ? ' live sample' : ' live samples');
    }

    if (!filtered.length) {
      grid.innerHTML =
        '<div class="empty-state" style="grid-column:1 / -1;">' +
          '<h3>No samples published in this category yet</h3>' +
          '<p>Choose another category or start a custom project tailored to your brand.</p>' +
          '<a href="order.html" class="btn btn-primary">Start a Custom Order</a>' +
        '</div>';
      return;
    }

    var shouldAnimate = (animate || isFirstSampleRender) && !prefersReducedMotion;
    isFirstSampleRender = false;

    grid.innerHTML = filtered.map(function (sample, idx) {
      var targetUrl = api.safeUrl(sample.target_url, 'order.html');
      var slug = sample.slug || '';
      var orderUrl = 'order.html?sample=' + encodeURIComponent(slug);
      var tags = parseTags(sample.tags);
      var tagsHtml = tags.slice(0, 4).map(function (t) {
        return '<span class="tag-chip">' + api.escapeHtml(t) + '</span>';
      }).join('');

      var turnaroundHtml = sample.turnaround
        ? '<span class="sample-turnaround">' +
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<circle cx="12" cy="12" r="9"></circle>' +
              '<polyline points="12 7 12 12 15.5 14"></polyline>' +
            '</svg>' +
            api.escapeHtml(sample.turnaround) +
          '</span>'
        : '';

      var animCls = shouldAnimate ? ' is-entering' : '';
      var animStyle = shouldAnimate ? ' style="--card-delay:' + Math.min(idx * 45, 220) + 'ms"' : '';

      return (
        '<article class="sample-card' + animCls + '"' + animStyle + ' tabindex="0" role="link" data-target-url="' + api.escapeHtml(targetUrl) + '" aria-label="Open live sample: ' + api.escapeHtml(sample.title) + '">' +
          api.renderSamplePreview(sample) +
          '<div class="sample-body">' +
            '<div class="sample-meta-top">' +
              '<span class="badge badge-accent">' + api.escapeHtml(sample.category || 'Showcase') + '</span>' +
              '<div style="display:flex;align-items:center;gap:10px;">' +
                turnaroundHtml +
                (sample.price_label ? '<span class="sample-price">' + api.escapeHtml(sample.price_label) + '</span>' : '') +
              '</div>' +
            '</div>' +
            '<h3 class="sample-title">' + api.escapeHtml(sample.title) + '</h3>' +
            '<p class="sample-desc">' + api.escapeHtml(sample.description) + '</p>' +
            (tagsHtml ? '<div class="sample-tags">' + tagsHtml + '</div>' : '') +
            '<div class="sample-footer">' +
              '<span class="sample-open-cta">' +
                'Open Live Sample' +
                '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                  '<line x1="5" y1="12" x2="19" y2="12"></line>' +
                  '<polyline points="12 5 19 12 12 19"></polyline>' +
                '</svg>' +
              '</span>' +
              '<a href="' + api.escapeHtml(orderUrl) + '" class="sample-order-btn">Order Similar</a>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('');

    // Wire click & keyboard redirect on the entire sample card
    grid.querySelectorAll('.sample-card').forEach(function (card) {
      var targetUrl = card.getAttribute('data-target-url');
      var orderBtn = card.querySelector('.sample-order-btn');

      if (orderBtn) {
        orderBtn.addEventListener('click', function (e) {
          e.stopPropagation();
        });
      }

      card.addEventListener('click', function (e) {
        if (e.target.closest('.sample-order-btn')) return;
        if (targetUrl && targetUrl !== '#') {
          window.location.href = targetUrl;
        }
      });

      card.addEventListener('keydown', function (e) {
        if (e.target.closest('.sample-order-btn')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (targetUrl && targetUrl !== '#') {
            window.location.href = targetUrl;
          }
        }
      });
    });
  }

  function loadSamples() {
    var grid = document.getElementById('samplesGrid');
    api.getSamples({ homeOnly: true })
      .then(function (data) {
        allSamples = Array.isArray(data && data.samples) ? data.samples : [];
        renderCategoryTabs(allSamples);
        renderSamplesGrid(false);
      })
      .catch(function (err) {
        if (!grid) return;
        grid.innerHTML =
          '<div class="empty-state" style="grid-column:1 / -1;">' +
            '<h3>Unable to load sample websites</h3>' +
            '<p>' + api.escapeHtml(err.message || 'Please make sure the Vexa server is running.') + '</p>' +
            '<button type="button" id="retrySamplesBtn" class="btn btn-primary">Retry</button>' +
          '</div>';
        var retry = document.getElementById('retrySamplesBtn');
        if (retry) retry.addEventListener('click', loadSamples);
      });
  }

  function getInitials(name) {
    var parts = String(name || 'V').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function loadFeaturedReviews() {
    var grid = document.getElementById('featuredReviewsGrid');
    var badge = document.getElementById('featuredReviewsBadge');
    var heroRating = document.getElementById('heroRatingMetric');
    var craftRating = document.getElementById('craftPillRating');
    if (!grid) return;

    api.getReviews({ featuredOnly: true })
      .then(function (data) {
        var reviews = Array.isArray(data && data.reviews) ? data.reviews : [];
        var stats = (data && data.stats) || {};
        if (typeof stats.average === 'number' && stats.count > 0) {
          var avgStr = stats.average.toFixed(1);
          var ratingTxt = avgStr + ' / 5';
          if (badge) badge.textContent = ratingTxt + ' (' + stats.count + ' reviews)';
          if (heroRating) heroRating.textContent = ratingTxt;
          if (craftRating) craftRating.textContent = avgStr + ' \u2605 Rated';
        }

        if (!reviews.length) {
          grid.innerHTML =
            '<div class="empty-state" style="grid-column:1 / -1;">' +
              '<h3>Client stories coming soon</h3>' +
              '<p>See all verified reviews or share your experience working with Vexa.</p>' +
              '<a href="reviews.html" class="btn btn-outline">View Reviews Page</a>' +
            '</div>';
          return;
        }

        grid.innerHTML = reviews.slice(0, 3).map(function (r) {
          return (
            '<article class="review-card">' +
              '<span class="review-quote-mark" aria-hidden="true">&ldquo;</span>' +
              '<div class="review-top">' +
                api.renderStars(r.rating) +
                '<span class="review-verified">' +
                  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>' +
                  'Verified' +
                '</span>' +
              '</div>' +
              '<h3 class="review-title">' + api.escapeHtml(r.title || 'Verified Vexa Launch') + '</h3>' +
              '<p class="review-comment">&ldquo;' + api.escapeHtml(r.comment) + '&rdquo;</p>' +
              '<div class="review-author">' +
                '<div class="author-meta">' +
                  '<div class="author-avatar">' + api.escapeHtml(getInitials(r.author_name)) + '</div>' +
                  '<div>' +
                    '<div class="author-name">' + api.escapeHtml(r.author_name) + '</div>' +
                    '<div class="author-company">' + api.escapeHtml(r.company || 'Client') + '</div>' +
                    '<div class="review-date-meta">' + api.escapeHtml(api.formatDate(r.created_at)) + '</div>' +
                  '</div>' +
                '</div>' +
                (r.website_type ? '<span class="badge badge-neutral">' + api.escapeHtml(r.website_type) + '</span>' : '') +
              '</div>' +
            '</article>'
          );
        }).join('');
      })
      .catch(function () {
        grid.innerHTML =
          '<div class="empty-state" style="grid-column:1 / -1;">' +
            '<h3>Reviews temporarily unavailable</h3>' +
            '<p>Visit our reviews page to read feedback or submit a review.</p>' +
            '<a href="reviews.html" class="btn btn-outline">Go to Reviews</a>' +
          '</div>';
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initHeaderScroll();
    initActiveNavSpy();
    initScrollReveals();
    initCollageTilt();
    loadSamples();
    loadFeaturedReviews();
  });
})();
