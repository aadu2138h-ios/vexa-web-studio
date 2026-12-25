/* ==========================================================================
   Vexa Studio — Client Reviews Page Logic & Interactive Star Picker
   ========================================================================== */
(function () {
  'use strict';

  var api = window.VexaAPI;
  var allReviews = [];
  var currentStats = { count: 0, average: 0, breakdown: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 } };
  var activeStarFilter = 'all';
  var selectedRating = 5;

  function getInitials(name) {
    var parts = String(name || 'V').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderOverview() {
    var avg = Number(currentStats.average) || 0;
    var count = Number(currentStats.count) || 0;
    var breakdown = currentStats.breakdown || {};

    document.getElementById('avgScoreValue').textContent = count ? avg.toFixed(1) : '0.0';
    document.getElementById('avgStarsDisplay').innerHTML = api.renderStars(Math.round(avg));
    document.getElementById('totalReviewsCount').textContent = count + (count === 1 ? ' verified review' : ' verified reviews');

    var barsEl = document.getElementById('ratingBars');
    if (!barsEl) return;

    var rowsHtml = '';
    for (var s = 5; s >= 1; s--) {
      var n = Number(breakdown[String(s)] || 0);
      var pct = count ? Math.round((n / count) * 100) : 0;
      rowsHtml +=
        '<button type="button" class="rating-bar-row" data-bar-star="' + s + '" title="Filter ' + s + '-star reviews">' +
          '<span style="font-weight:600;color:var(--text-primary);">' + s + ' star</span>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%;"></div></div>' +
          '<span style="text-align:right;color:var(--text-muted);font-weight:600;">' + n + '</span>' +
        '</button>';
    }
    barsEl.innerHTML = rowsHtml;

    barsEl.querySelectorAll('.rating-bar-row').forEach(function (row) {
      row.addEventListener('click', function () {
        setStarFilter(row.getAttribute('data-bar-star'));
      });
    });
  }

  function setStarFilter(starVal) {
    activeStarFilter = starVal || 'all';
    document.querySelectorAll('#ratingFilterTabs .filter-tab').forEach(function (tab) {
      var isActive = tab.getAttribute('data-star') === activeStarFilter;
      tab.classList.toggle('active', isActive);
    });
    renderReviewsGrid();
  }

  function renderReviewsGrid() {
    var grid = document.getElementById('reviewsGrid');
    var shownLabel = document.getElementById('reviewsShownLabel');
    if (!grid) return;

    var filtered = activeStarFilter === 'all'
      ? allReviews
      : allReviews.filter(function (r) {
          return Number(r.rating) === Number(activeStarFilter);
        });

    if (shownLabel) {
      shownLabel.textContent = filtered.length + (filtered.length === 1 ? ' review shown' : ' reviews shown');
    }

    if (!filtered.length) {
      grid.innerHTML =
        '<div class="empty-state" style="grid-column:1 / -1;">' +
          '<h3>No reviews match this filter yet</h3>' +
          '<p>Try viewing all ratings or be the first to share your review.</p>' +
          '<button type="button" id="resetReviewFilterBtn" class="btn btn-outline">Show All Reviews</button>' +
        '</div>';
      var resetBtn = document.getElementById('resetReviewFilterBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', function () { setStarFilter('all'); });
      }
      return;
    }

    grid.innerHTML = filtered.map(function (r) {
      return (
        '<article class="review-card">' +
          '<div class="review-top">' +
            '<div style="display:flex;align-items:center;gap:8px;">' +
              api.renderStars(r.rating) +
              (Number(r.is_featured) === 1 ? '<span class="badge badge-accent" style="font-size:0.7rem;">Featured</span>' : '') +
            '</div>' +
            '<span class="review-date">' + api.escapeHtml(api.formatDate(r.created_at)) + '</span>' +
          '</div>' +
          '<h3 class="review-title">' + api.escapeHtml(r.title || 'Verified Vexa Client') + '</h3>' +
          '<p class="review-comment">&ldquo;' + api.escapeHtml(r.comment) + '&rdquo;</p>' +
          '<div class="review-author">' +
            '<div class="author-meta">' +
              '<div class="author-avatar">' + api.escapeHtml(getInitials(r.author_name)) + '</div>' +
              '<div>' +
                '<div class="author-name">' + api.escapeHtml(r.author_name) + '</div>' +
                '<div class="author-company">' + api.escapeHtml(r.company || 'Startup Client') + '</div>' +
              '</div>' +
            '</div>' +
            (r.website_type ? '<span class="badge badge-neutral">' + api.escapeHtml(r.website_type) + '</span>' : '') +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function loadReviews() {
    var grid = document.getElementById('reviewsGrid');
    return api.getReviews({ featuredOnly: false })
      .then(function (data) {
        allReviews = Array.isArray(data && data.reviews) ? data.reviews : [];
        currentStats = (data && data.stats) || {
          count: allReviews.length,
          average: 0,
          breakdown: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 }
        };
        renderOverview();
        renderReviewsGrid();
      })
      .catch(function (err) {
        if (!grid) return;
        grid.innerHTML =
          '<div class="empty-state" style="grid-column:1 / -1;">' +
            '<h3>Unable to load reviews</h3>' +
            '<p>' + api.escapeHtml(err.message || 'Please check that the Vexa server is running.') + '</p>' +
            '<button type="button" id="retryReviewsBtn" class="btn btn-primary">Retry</button>' +
          '</div>';
        var retry = document.getElementById('retryReviewsBtn');
        if (retry) retry.addEventListener('click', loadReviews);
      });
  }

  function initStarPicker() {
    var picker = document.getElementById('starPicker');
    var hiddenInput = document.getElementById('revRating');
    var label = document.getElementById('starPickerLabel');
    if (!picker) return;

    function paint(val) {
      picker.querySelectorAll('.star-pick-btn').forEach(function (btn) {
        var bVal = Number(btn.getAttribute('data-value'));
        btn.classList.toggle('active', bVal <= val);
      });
    }

    picker.querySelectorAll('.star-pick-btn').forEach(function (btn) {
      var val = Number(btn.getAttribute('data-value'));
      btn.addEventListener('mouseenter', function () { paint(val); });
      btn.addEventListener('click', function () {
        selectedRating = val;
        if (hiddenInput) hiddenInput.value = String(val);
        if (label) label.textContent = val + ' / 5';
        paint(val);
      });
    });

    picker.addEventListener('mouseleave', function () {
      paint(selectedRating);
    });
  }

  function handleReviewSubmit(e) {
    e.preventDefault();
    var errEl = document.getElementById('reviewFormError');
    var submitBtn = document.getElementById('reviewSubmitBtn');
    if (errEl) {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }

    var authorName = (document.getElementById('revAuthor').value || '').trim();
    var company = (document.getElementById('revCompany').value || '').trim();
    var websiteType = (document.getElementById('revWebsiteType').value || '').trim();
    var title = (document.getElementById('revTitle').value || '').trim();
    var comment = (document.getElementById('revComment').value || '').trim();
    var rating = Number(document.getElementById('revRating').value) || selectedRating || 5;

    if (!authorName || !comment) {
      var msg = 'Please enter your Name and Review comment.';
      if (errEl) {
        errEl.textContent = msg;
        errEl.style.display = 'flex';
      }
      api.showToast(msg, 'error');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Publishing...';
    }

    api.createReview({
      author_name: authorName,
      company: company,
      website_type: websiteType,
      rating: rating,
      title: title || 'Verified Client Review',
      comment: comment
    })
      .then(function () {
        document.getElementById('reviewForm').reset();
        selectedRating = 5;
        document.getElementById('revRating').value = '5';
        document.getElementById('starPickerLabel').textContent = '5 / 5';
        document.querySelectorAll('#starPicker .star-pick-btn').forEach(function (b) {
          b.classList.add('active');
        });
        setStarFilter('all');
        api.showToast('Thank you! Your review has been published.', 'success');
        return loadReviews();
      })
      .catch(function (err) {
        var msg = err.message || 'Could not submit review.';
        if (errEl) {
          errEl.textContent = msg;
          errEl.style.display = 'flex';
        }
        api.showToast(msg, 'error');
      })
      .finally(function () {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Publish Review \u2192';
        }
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initStarPicker();
    document.querySelectorAll('#ratingFilterTabs .filter-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        setStarFilter(tab.getAttribute('data-star'));
      });
    });
    var form = document.getElementById('reviewForm');
    if (form) form.addEventListener('submit', handleReviewSubmit);
    loadReviews();
  });
})();
