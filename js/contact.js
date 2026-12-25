/* ==========================================================================
   Vexa Studio — Contact Form & Interactive FAQ Accordion
   ========================================================================== */
(function () {
  'use strict';

  var api = window.VexaAPI;

  function initFaqAccordion() {
    var faqList = document.getElementById('faqList');
    if (!faqList) return;

    faqList.querySelectorAll('.faq-trigger').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var item = btn.closest('.faq-item');
        if (!item) return;
        var isOpen = item.classList.contains('open');

        faqList.querySelectorAll('.faq-item').forEach(function (other) {
          other.classList.remove('open');
          var t = other.querySelector('.faq-trigger');
          if (t) t.setAttribute('aria-expanded', 'false');
        });

        if (!isOpen) {
          item.classList.add('open');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });
  }

  function handleContactSubmit(e) {
    e.preventDefault();
    var errBanner = document.getElementById('contactErrorBanner');
    var okBanner = document.getElementById('contactSuccessBanner');
    var submitBtn = document.getElementById('contactSubmitBtn');

    if (errBanner) {
      errBanner.style.display = 'none';
      errBanner.textContent = '';
    }
    if (okBanner) okBanner.style.display = 'none';

    var name = (document.getElementById('contactName').value || '').trim();
    var email = (document.getElementById('contactEmail').value || '').trim();
    var phone = (document.getElementById('contactPhone').value || '').trim();
    var subject = (document.getElementById('contactSubject').value || '').trim();
    var message = (document.getElementById('contactMessage').value || '').trim();

    if (!name || !email || !subject || !message) {
      var msg = 'Please complete your Name, Email, Subject, and Message.';
      if (errBanner) {
        errBanner.textContent = msg;
        errBanner.style.display = 'flex';
      }
      api.showToast(msg, 'error');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      var emailErr = 'Please enter a valid email address.';
      if (errBanner) {
        errBanner.textContent = emailErr;
        errBanner.style.display = 'flex';
      }
      api.showToast(emailErr, 'error');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending...';
    }

    api.createContact({
      name: name,
      email: email,
      phone: phone,
      subject: subject,
      message: message
    })
      .then(function () {
        document.getElementById('contactForm').reset();
        if (okBanner) okBanner.style.display = 'flex';
        api.showToast('Message sent to Vexa Studio!', 'success');
      })
      .catch(function (err) {
        var errMsg = err.message || 'Unable to send message right now.';
        if (errBanner) {
          errBanner.textContent = errMsg;
          errBanner.style.display = 'flex';
        }
        api.showToast(errMsg, 'error');
      })
      .finally(function () {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Send Message \u2192';
        }
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initFaqAccordion();
    var form = document.getElementById('contactForm');
    if (form) form.addEventListener('submit', handleContactSubmit);
  });
})();
