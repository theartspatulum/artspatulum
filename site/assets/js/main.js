// The Art Spa Tulum — small, dependency-free site script
(function () {
  // Mobile menu
  var btn = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (btn && nav) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // SimplyBook booking widget (Book page only)
  var box = document.getElementById('sbw_booking');
  if (!box) return;
  var params = new URLSearchParams(location.search);
  var service = params.get('service');
  var predefined = {};
  if (service && /^\d+$/.test(service)) predefined.service = service;
  var cats = {};
  try { cats = JSON.parse(box.getAttribute('data-cats') || '{}'); } catch (e) {}
  // Deep link that opens the chosen treatment directly (SimplyBook needs its category too)
  var deep = predefined.service ? '#book/' + (cats[predefined.service] ? 'category/' + cats[predefined.service] + '/' : '') + 'service/' + predefined.service + '/count/1/' : '';
  function jump() {
    if (!deep) return;
    var tries = 0;
    var t = setInterval(function () {
      var f = box.querySelector('iframe');
      if (f && f.src) {
        clearInterval(t);
        if (f.src.indexOf('#book/') === -1) f.src = f.src.split('#')[0] + deep;
      } else if (++tries > 100) clearInterval(t);
    }, 100);
  }

  function init() {
    if (typeof SimplybookWidget === 'undefined') return false;
    box.innerHTML = '';
    new SimplybookWidget({
      widget_type: 'iframe',
      url: box.getAttribute('data-sb'),
      theme: 'default',
      theme_settings: {
        timeline_hide_unavailable: '1', hide_past_days: '0', timeline_show_end_time: '0',
        timeline_modern_display: 'as_slots', sb_base_color: '#141312', display_item_mode: 'block',
        booking_nav_bg_color: '#f4f1eb', body_bg_color: '#ffffff', sb_review_image: '',
        dark_font_color: '#141312', light_font_color: '#ffffff', btn_color_1: '#b23a24',
        sb_company_label_color: '#141312', hide_img_mode: '0', sb_busy: '#c7b3b3', sb_available: '#f4f1eb'
      },
      timeline: 'modern',
      datepicker: 'top_calendar',
      is_rtl: false,
      app_config: { clear_session: 0, allow_switch_to_ada: 0, predefined: predefined },
      container_id: 'sbw_booking'
    });
    jump();
    return true;
  }
  // A specific treatment was chosen: open SimplyBook directly on it (the widget can't deep-link)
  if (deep) {
    box.innerHTML = '<iframe title="Booking" src="' + box.getAttribute('data-sb') + '/v2/?widget-type=iframe' + deep + '" style="width:100%;height:1100px;border:0;display:block"></iframe>';
    return;
  }
  if (!init()) {
    var tries = 0;
    var t = setInterval(function () {
      if (init() || ++tries > 50) {
        clearInterval(t);
        if (tries > 50) {
          // Fallback: plain iframe to the booking page (deep-linked if a service was chosen)
          var src = box.getAttribute('data-sb') + '/v2/' + deep;
          box.innerHTML = '<iframe title="Booking" src="' + src + '" style="width:100%;min-height:760px;border:0"></iframe>';
        }
      }
    }, 100);
  }
})();

/* Conversion signals for Google Tag Manager (GTM-5LJ8N883) and the Meta Pixel: book, WhatsApp and call taps, booking page views */
(function () {
  window.dataLayer = window.dataLayer || [];
  var lang = document.documentElement.lang || 'en';
  var path = location.pathname;
  // Meta Pixel standard events for the same taps
  var META = { whatsapp_click: 'Contact', call_click: 'Contact', book_click: 'Lead', booking_page_view: 'InitiateCheckout' };
  function meta(ev, data) { try { if (window.fbq && META[ev]) window.fbq('track', META[ev], data || {}); } catch (x) {} }
  if (/^\/(?:es\/|ru\/)?(?:book|reservar)\/?$/.test(path)) {
    var svc = new URLSearchParams(location.search).get('service') || '';
    window.dataLayer.push({ event: 'booking_page_view', service_id: svc, page_language: lang });
    meta('booking_page_view', { content_ids: svc ? [svc] : [], content_type: 'service' });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    var ev = null;
    if (/wa\.me|whatsapp\.com/i.test(href)) ev = 'whatsapp_click';
    else if (/^tel:/i.test(href)) ev = 'call_click';
    else if (/\/(book|reservar)\//.test(href) || /simplybook\.me/.test(href)) ev = 'book_click';
    else if (/google\.[a-z.]+\/maps|maps\.app\.goo\.gl/i.test(href)) ev = 'directions_click';
    if (ev) window.dataLayer.push({ event: ev, link_url: href, link_text: (a.textContent || '').trim().slice(0, 60), page_path: path, page_language: lang });
    if (ev) meta(ev, { content_name: ev === 'call_click' ? 'phone' : ev === 'whatsapp_click' ? 'whatsapp' : 'booking' });
  }, true);
})();
