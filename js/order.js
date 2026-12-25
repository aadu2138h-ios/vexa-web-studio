/* ==========================================================================
   Vexa Studio — Order Configurator & Order Tracker Logic
   ========================================================================== */
(function () {
  'use strict';

  var api = window.VexaAPI;
  var samplesMap = {};
  var lastOrderInfo = null;

  var PACKAGE_ALIASES = {
    'starter': 'Starter Landing',
    'starter landing': 'Starter Landing',
    'starter-landing': 'Starter Landing',
    'business': 'Business Pro',
    'business pro': 'Business Pro',
    'business-pro': 'Business Pro',
    'pro': 'Business Pro',
    'ecommerce': 'E-Commerce Store',
    'e-commerce': 'E-Commerce Store',
    'e-commerce store': 'E-Commerce Store',
    'ecommerce-store': 'E-Commerce Store',
    'store': 'E-Commerce Store',
    'custom': 'Custom Web App',
    'custom web app': 'Custom Web App',
    'custom-web-app': 'Custom Web App',
    'webapp': 'Custom Web App'
  };

  function getSelectedPackage() {
    var activeLabel = document.querySelector('#packageOptions .pkg-option.selected');
    if (!activeLabel) activeLabel = document.querySelector('#packageOptions .pkg-option');
    return {
      name: activeLabel ? activeLabel.getAttribute('data-package') : 'Business Pro',
      price: activeLabel ? Number(activeLabel.getAttribute('data-price')) || 0 : 699
    };
  }

  function getSelectedAddons() {
    var list = [];
    document.querySelectorAll('#addonsGrid input[type="checkbox"]:checked').forEach(function (cb) {
      list.push({
        name: cb.value,
        price: Number(cb.getAttribute('data-price')) || 0
      });
    });
    return list;
  }

  function updateSummary() {
    var pkg = getSelectedPackage();
    var addons = getSelectedAddons();
    var addonsTotal = addons.reduce(function (sum, item) { return sum + item.price; }, 0);
    var total = pkg.price + addonsTotal;

    var pkgNameEl = document.getElementById('summaryPkgName');
    var pkgPriceEl = document.getElementById('summaryPkgPrice');
    var totalEl = document.getElementById('summaryTotalPrice');
    var addonsListEl = document.getElementById('summaryAddonsList');
    var inspiredSelect = document.getElementById('inspiredBy');
    var summaryInspiredEl = document.getElementById('summaryInspired');
    var timelineSelect = document.getElementById('timeline');
    var summaryTimelineEl = document.getElementById('summaryTimeline');
    var previewLink = document.getElementById('previewInspiredLink');

    if (pkgNameEl) pkgNameEl.textContent = pkg.name;
    if (pkgPriceEl) pkgPriceEl.textContent = api.formatCurrency(pkg.price);
    if (totalEl) totalEl.textContent = api.formatCurrency(total);

    if (addonsListEl) {
      if (!addons.length) {
        addonsListEl.innerHTML = '<li style="color:#94A3B8;font-size:0.84rem;padding-top:4px;">None selected</li>';
      } else {
        addonsListEl.innerHTML = addons.map(function (a) {
          return (
            '<li style="display:flex;justify-content:space-between;gap:8px;font-size:0.85rem;padding-top:5px;">' +
              '<span>+ ' + api.escapeHtml(a.name) + '</span>' +
              '<span style="font-weight:700;">' + api.formatCurrency(a.price) + '</span>' +
            '</li>'
          );
        }).join('');
      }
    }

    if (inspiredSelect && summaryInspiredEl) {
      var slug = inspiredSelect.value;
      var matched = slug && samplesMap[slug];
      summaryInspiredEl.textContent = matched ? matched.title : (slug || 'Fresh Studio Concept');
      if (previewLink) {
        if (matched && matched.target_url) {
          previewLink.href = api.safeUrl(matched.target_url, 'index.html#samples');
          previewLink.style.display = 'inline-flex';
        } else {
          previewLink.style.display = 'none';
        }
      }
    }

    if (timelineSelect && summaryTimelineEl) {
      summaryTimelineEl.textContent = timelineSelect.value;
    }

    return { pkg: pkg, addons: addons, total: total };
  }

  function selectPackageByName(rawName) {
    if (!rawName) return;
    var key = String(rawName).trim().toLowerCase();
    var resolved = PACKAGE_ALIASES[key] || rawName;
    var found = null;
    document.querySelectorAll('#packageOptions .pkg-option').forEach(function (card) {
      var pkgName = card.getAttribute('data-package') || '';
      if (pkgName.toLowerCase() === String(resolved).toLowerCase()) {
        found = card;
      }
    });
    if (!found) return;

    document.querySelectorAll('#packageOptions .pkg-option').forEach(function (card) {
      var isSelected = card === found;
      card.classList.toggle('selected', isSelected);
      var radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = isSelected;
    });
    updateSummary();
  }

  function switchMode(mode) {
    var isTrack = mode === 'track';
    var cfgSec = document.getElementById('configureSection');
    var trkSec = document.getElementById('trackSection');
    var tabCfg = document.getElementById('tabConfigure');
    var tabTrk = document.getElementById('tabTrack');

    if (cfgSec) cfgSec.style.display = isTrack ? 'none' : 'block';
    if (trkSec) trkSec.style.display = isTrack ? 'block' : 'none';
    if (tabCfg) {
      tabCfg.classList.toggle('active', !isTrack);
      tabCfg.setAttribute('aria-selected', !isTrack ? 'true' : 'false');
    }
    if (tabTrk) {
      tabTrk.classList.toggle('active', isTrack);
      tabTrk.setAttribute('aria-selected', isTrack ? 'true' : 'false');
    }
  }

  function loadInspiredSamples(preselectSlug) {
    var select = document.getElementById('inspiredBy');
    if (!select) return;

    api.getSamples({ homeOnly: false })
      .then(function (data) {
        var samples = Array.isArray(data && data.samples) ? data.samples : [];
        samplesMap = {};
        var optionsHtml = '<option value="">No specific sample — surprise me with a fresh concept</option>';
        samples.forEach(function (s) {
          samplesMap[s.slug] = s;
          optionsHtml += '<option value="' + api.escapeHtml(s.slug) + '">' +
            api.escapeHtml(s.title) + ' (' + api.escapeHtml(s.category || 'Sample') + ')</option>';
        });
        select.innerHTML = optionsHtml;

        if (preselectSlug) {
          var targetLower = preselectSlug.toLowerCase();
          var matched = samples.find(function (s) {
            return (s.slug || '').toLowerCase() === targetLower ||
                   (s.title || '').toLowerCase() === targetLower;
          });
          if (matched) {
            select.value = matched.slug;
          }
        }
        updateSummary();
      })
      .catch(function () {
        // Keep default option if sample list fails
        updateSummary();
      });
  }

  function handleOrderSubmit(e) {
    e.preventDefault();
    var errBox = document.getElementById('orderFormError');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.textContent = '';
    }

    var customerName = (document.getElementById('customerName').value || '').trim();
    var customerEmail = (document.getElementById('customerEmail').value || '').trim();
    var customerPhone = (document.getElementById('customerPhone').value || '').trim();
    var companyName = (document.getElementById('companyName').value || '').trim();
    var timeline = (document.getElementById('timeline').value || '').trim();
    var referenceUrl = (document.getElementById('referenceUrl').value || '').trim();
    var requirements = (document.getElementById('requirements').value || '').trim();
    var inspiredBy = (document.getElementById('inspiredBy').value || '').trim();

    if (!customerName || !customerEmail || !requirements) {
      var msg = 'Please complete your Name, Email Address, and Project Requirements.';
      if (errBox) {
        errBox.textContent = msg;
        errBox.style.display = 'flex';
      }
      api.showToast(msg, 'error');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      var emailMsg = 'Please enter a valid email address.';
      if (errBox) {
        errBox.textContent = emailMsg;
        errBox.style.display = 'flex';
      }
      api.showToast(emailMsg, 'error');
      return;
    }

    var calc = updateSummary();
    var payload = {
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone,
      company_name: companyName,
      package_name: calc.pkg.name,
      inspired_by: inspiredBy,
      addons: calc.addons.map(function (a) { return a.name; }),
      estimated_price: calc.total,
      timeline: timeline,
      reference_url: referenceUrl,
      requirements: requirements
    };

    var btnSide = document.getElementById('submitOrderSidebarBtn');
    var btnBot = document.getElementById('submitOrderBottomBtn');
    [btnSide, btnBot].forEach(function (b) {
      if (b) {
        b.disabled = true;
        b.textContent = 'Submitting Order...';
      }
    });

    api.createOrder(payload)
      .then(function (res) {
        var order = (res && res.order) || {};
        var code = order.order_code || 'VX-NEW';
        lastOrderInfo = { code: code, email: customerEmail };

        document.getElementById('confirmOrderCode').textContent = code;
        document.getElementById('confirmCodeBox').textContent = code;
        document.getElementById('confirmPkgBox').textContent = order.package_name || calc.pkg.name;
        document.getElementById('confirmTotalBox').textContent = api.formatCurrency(order.estimated_price || calc.total);
        document.getElementById('confirmSummaryText').textContent =
          'Thank you, ' + customerName + '! Save your order code (' + code + ') to track build milestones or contact our studio team.';

        document.getElementById('orderConfiguratorWrap').style.display = 'none';
        document.getElementById('orderConfirmation').style.display = 'block';
        api.showToast('Order ' + code + ' placed successfully!', 'success');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })
      .catch(function (err) {
        var msg = err.message || 'Unable to submit order. Please try again.';
        if (errBox) {
          errBox.textContent = msg;
          errBox.style.display = 'flex';
        }
        api.showToast(msg, 'error');
      })
      .finally(function () {
        if (btnSide) {
          btnSide.disabled = false;
          btnSide.textContent = 'Place Website Order \u2192';
        }
        if (btnBot) {
          btnBot.disabled = false;
          btnBot.textContent = 'Submit Website Order \u2192';
        }
      });
  }

  function renderOrderProgress(status) {
    var steps = ['New', 'In Progress', 'Review', 'Completed'];
    var normalized = String(status || 'New');
    var container = document.getElementById('trProgressSteps');
    if (!container) return;

    if (normalized === 'Cancelled') {
      container.innerHTML =
        '<div class="alert alert-error" style="grid-column:1 / -1;">This order is currently marked as Cancelled. Contact hello@vexa.studio for assistance.</div>';
      return;
    }

    var idx = steps.indexOf(normalized);
    if (idx === -1) idx = 0;

    container.innerHTML = steps.map(function (step, i) {
      var cls = 'progress-step';
      if (i < idx || (normalized === 'Completed' && i === idx)) cls += ' done';
      else if (i === idx) cls += ' current';
      return '<div class="' + cls + '"><span>0' + (i + 1) + '</span><span>' + api.escapeHtml(step) + '</span></div>';
    }).join('');
  }

  function runTrackLookup(code, email) {
    var errEl = document.getElementById('trackError');
    var resEl = document.getElementById('trackResult');
    var btn = document.getElementById('trackSubmitBtn');

    if (errEl) {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }

    if (!code || !email) {
      if (errEl) {
        errEl.textContent = 'Please enter both your Order Code and Customer Email.';
        errEl.style.display = 'flex';
      }
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Checking...';
    }

    api.trackOrder(code, email)
      .then(function (data) {
        var o = (data && data.order) || {};
        var agreed = Number(o.agreed_price != null ? o.agreed_price : o.estimated_price) || 0;
        var paid = Number(o.paid_amount) || 0;
        var due = Math.max(0, agreed - paid);

        document.getElementById('trCode').textContent = o.order_code || code;
        var badge = document.getElementById('trStatusBadge');
        badge.textContent = o.status || 'New';
        badge.className = 'badge ' + (
          o.status === 'Completed' ? 'badge-emerald' :
          o.status === 'Cancelled' ? 'badge-rose' :
          o.status === 'Review' ? 'badge-amber' : 'badge-accent'
        );

        renderOrderProgress(o.status);
        document.getElementById('trClient').textContent =
          (o.customer_name || '') + (o.company_name ? ' (' + o.company_name + ')' : '');
        document.getElementById('trPackage').textContent = o.package_name || 'Custom';
        document.getElementById('trAgreed').textContent = api.formatCurrency(agreed);
        document.getElementById('trPayment').textContent =
          api.formatCurrency(paid) + ' paid / ' + api.formatCurrency(due) + ' due';
        document.getElementById('trTimeline').textContent = o.timeline || 'Standard';
        document.getElementById('trUpdated').textContent = api.formatDate(o.updated_at || o.created_at);

        if (resEl) resEl.style.display = 'block';
      })
      .catch(function (err) {
        if (resEl) resEl.style.display = 'none';
        if (errEl) {
          errEl.textContent = err.message || 'Order not found.';
          errEl.style.display = 'flex';
        }
      })
      .finally(function () {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Check Status';
        }
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var params = new URLSearchParams(window.location.search);
    var pkgParam = params.get('package');
    var sampleParam = params.get('sample');
    var trackParam = params.get('track');
    var codeParam = params.get('code');

    // Package selector cards
    document.querySelectorAll('#packageOptions .pkg-option').forEach(function (card) {
      card.addEventListener('click', function () {
        selectPackageByName(card.getAttribute('data-package'));
      });
    });

    // Add-on checkboxes
    document.querySelectorAll('#addonsGrid .addon-option input[type="checkbox"]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var parent = cb.closest('.addon-option');
        if (parent) parent.classList.toggle('selected', cb.checked);
        updateSummary();
      });
    });

    var inspiredEl = document.getElementById('inspiredBy');
    if (inspiredEl) inspiredEl.addEventListener('change', updateSummary);

    var timelineEl = document.getElementById('timeline');
    if (timelineEl) timelineEl.addEventListener('change', updateSummary);

    if (pkgParam) selectPackageByName(pkgParam);
    loadInspiredSamples(sampleParam);

    // Order form submission
    var orderForm = document.getElementById('orderForm');
    if (orderForm) orderForm.addEventListener('submit', handleOrderSubmit);

    // Mode tabs
    var tabCfg = document.getElementById('tabConfigure');
    var tabTrk = document.getElementById('tabTrack');
    var openTrk = document.getElementById('openTrackTabBtn');
    var backBtn = document.getElementById('backToOrderBtn');

    if (tabCfg) tabCfg.addEventListener('click', function () { switchMode('configure'); });
    if (tabTrk) tabTrk.addEventListener('click', function () { switchMode('track'); });
    if (openTrk) openTrk.addEventListener('click', function () { switchMode('track'); });
    if (backBtn) backBtn.addEventListener('click', function () { switchMode('configure'); });

    // Confirmation buttons
    var placeAnother = document.getElementById('placeAnotherBtn');
    if (placeAnother) {
      placeAnother.addEventListener('click', function () {
        if (orderForm) orderForm.reset();
        document.querySelectorAll('#addonsGrid .addon-option').forEach(function (opt) {
          opt.classList.remove('selected');
        });
        selectPackageByName('Business Pro');
        document.getElementById('orderConfirmation').style.display = 'none';
        document.getElementById('orderConfiguratorWrap').style.display = 'grid';
      });
    }

    var trackConfirmed = document.getElementById('trackConfirmedBtn');
    if (trackConfirmed) {
      trackConfirmed.addEventListener('click', function () {
        switchMode('track');
        if (lastOrderInfo) {
          document.getElementById('trackCode').value = lastOrderInfo.code;
          document.getElementById('trackEmail').value = lastOrderInfo.email;
          runTrackLookup(lastOrderInfo.code, lastOrderInfo.email);
        }
      });
    }

    // Track form submission
    var trackForm = document.getElementById('trackForm');
    if (trackForm) {
      trackForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var code = (document.getElementById('trackCode').value || '').trim();
        var email = (document.getElementById('trackEmail').value || '').trim();
        runTrackLookup(code, email);
      });
    }

    if (window.location.hash === '#track' || trackParam === '1' || codeParam) {
      switchMode('track');
      if (codeParam) document.getElementById('trackCode').value = codeParam;
    }

    updateSummary();
  });
})();
