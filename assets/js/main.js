
(function () {
  const page = document.body.dataset.page;
  const yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  // ---- Fare Estimator ----
  function getRates(service) {
    switch (service) {
      case 'premium': return { base: 5.0, perMile: 2.5, minFare: 12 };
      case 'xl': return { base: 4.0, perMile: 2.25, minFare: 10 };
      case 'courier': return { base: 3.5, perMile: 2.0, minFare: 9 };
      default: return { base: 3.0, perMile: 1.75, minFare: 8 };
    }
  }
  function demandMultiplier(dateStr, timeStr) {
    if (!dateStr || !timeStr) return 1.0;
    const [hStr='0'] = timeStr.split(':');
    const h = Number(hStr);
    if ((h >= 7 && h < 9) || (h >= 16 && h < 19)) return 1.3; // peak commute
    if (h >= 0 && h < 5) return 1.15; // late night
    return 1.0;
  }
  function airportExtra(dropoff) {
    return (dropoff || '').toLowerCase().includes('airport') ? 5.0 : 0.0;
  }
  function sanitizeDistance(mi) {
    const n = Number(mi);
    if (!isFinite(n) || n <= 0) return 0;
    return Math.min(n, 300);
  }
  function computeEstimate({service, distance, date, time, dropoff}) {
    const rates = getRates(service || 'standard');
    const dist = sanitizeDistance(distance || 0) || 3.5;
    const base = rates.base;
    const distCost = dist * rates.perMile;
    const extras = airportExtra(dropoff);
    const mult = demandMultiplier(date, time);
    let total = (base + distCost + extras) * mult;
    total = Math.max(total, rates.minFare);
    return { base, distCost, extras, mult, total, usedDistance: dist };
  }
  function formatMoney(n) { return '$' + (Math.round(n * 100) / 100).toFixed(2); }

  // ---- Maps / Distance (Mapbox + MapLibre) ----
  // Add your Mapbox token below:
  const MAPBOX_TOKEN = ''; // ← add your token here

  function encodeQS(obj) {
    return Object.entries(obj).map(([k,v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  }

  async function geocodeAddress(addr) {
    if (!MAPBOX_TOKEN || !addr || !addr.trim()) return null;
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(addr)}.json?` +
                encodeQS({ access_token: MAPBOX_TOKEN, limit: 1 });
    const res = await fetch(url);
    if (!res.ok) throw new Error('geocode failed');
    const data = await res.json();
    const feat = (data.features && data.features[0]) || null;
    return feat ? feat.center : null; // [lng, lat]
  }

  async function routeDistanceMiles(lngLat1, lngLat2) {
    if (!MAPBOX_TOKEN || !lngLat1 || !lngLat2) return 0;
    const coords = `${lngLat1[0]},${lngLat1[1]};${lngLat2[0]},${lngLat2[1]}`;
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}?` +
                encodeQS({ access_token: MAPBOX_TOKEN, alternatives: 'false', geometries: 'geojson', overview: 'simplified' });
    const res = await fetch(url);
    if (!res.ok) throw new Error('directions failed');
    const data = await res.json();
    const route = (data.routes && data.routes[0]) || null;
    if (!route) return 0;
    return route.distance / 1609.344; // meters → miles
  }

  function debounce(fn, wait=400) {
    let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
  }

  // Initialize MapLibre map with OSM raster tiles (no API key required)
  let map, routeLayerId='route-line', routeSrcId='route-src';
  function ensureMap() {
    if (typeof maplibregl === 'undefined') return null;
    if (map) return map;
    try {
      map = new maplibregl.Map({
        container: 'map',
        style: {
          version: 8,
          sources: { 'osm': { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256,
            attribution: '© OpenStreetMap contributors' } },
          layers: [{ id: 'osm', type: 'raster', source: 'osm' }]
        },
        center: [-73.9851, 40.7589],
        zoom: 11
      });
      map.addControl(new maplibregl.NavigationControl(), 'top-right');
      return map;
    } catch (e) { return null; }
  }

  function drawRoute(geojson) {
    const m = ensureMap();
    if (!m || !geojson) return;
    if (m.getSource(routeSrcId)) {
      m.getSource(routeSrcId).setData(geojson);
    } else {
      m.addSource(routeSrcId, { type: 'geojson', data: geojson });
      m.addLayer({ id: routeLayerId, type: 'line', source: routeSrcId, paint: { 'line-color': '#ffd400', 'line-width': 4 } });
    }
    const coords = geojson.features[0].geometry.coordinates;
    const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
    m.fitBounds(bounds, { padding: 30, duration: 500 });
  }

  // Mobile nav
  const toggle = document.querySelector('.nav-toggle');
  const list = document.querySelector('.nav-list');
  if (toggle && list) {
    toggle.addEventListener('click', () => {
      const open = list.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  // Active nav
  document.querySelectorAll('.nav a[data-nav]').forEach(a => {
    if (a.dataset.nav === page) a.classList.add('active');
  });

  // Prefill service from query on book.html
  if (page === 'book') {
    const params = new URLSearchParams(location.search);
    const service = params.get('service');
    if (service) {
      const sel = document.querySelector('select[name="service"]');
      if (sel) sel.value = service;
    }
  }

  // Form validation helpers
  function setMsg(form, text, ok) {
    const el = form.querySelector('.form-msg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    el.classList.toggle('err', !ok && !!text);
  }
  function mark(el, ok) { el.classList.toggle('error', !ok); }
  function isEmail(v) { if (!v) return true; return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(v); }
  function isPhone(v) { return /^[+]?[(]?[0-9]{1,4}[)]?[\\s.-]?[0-9]{3}[\\s.-]?[0-9]{3,6}$/.test(v); }
  function notPastDate(dateStr, timeStr) {
    try {
      const [h='00', m='00'] = (timeStr||'').split(':');
      const dt = new Date(dateStr + 'T' + h.padStart(2,'0') + ':' + m.padStart(2,'0'));
      const now = new Date();
      return dt.getTime() >= now.getTime() - 60*1000;
    } catch { return false; }
  }

  // Auto distance + map from addresses (booking page)
  async function tryAutoDistance(booking) {
    if (!booking) return;
    const data = Object.fromEntries(new FormData(booking).entries());
    const pickup = (data.pickup||'').trim();
    const drop = (data.dropoff||'').trim();
    if (!pickup || !drop) return;
    try {
      const [a, b] = await Promise.all([geocodeAddress(pickup), geocodeAddress(drop)]);
      if (!a || !b) return;
      const distMi = await routeDistanceMiles(a, b);
      if (distMi > 0) {
        const distEl = booking.querySelector('[name="distance"]');
        if (distEl) {
          distEl.value = (Math.round(distMi * 10) / 10).toFixed(1);
          const btn = document.getElementById('estimate-btn');
          if (btn) btn.click();
        }
      }
      // draw route geometry
      if (MAPBOX_TOKEN) {
        const coords = `${a[0]},${a[1]};${b[0]},${b[1]}`;
        const url = `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}?` +
                    encodeQS({ access_token: MAPBOX_TOKEN, alternatives: 'false', geometries: 'geojson', overview: 'full' });
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          const route = data.routes && data.routes[0];
          if (route && route.geometry) {
            const geo = { type: 'FeatureCollection', features: [{ type:'Feature', properties:{}, geometry: route.geometry }] };
            drawRoute(geo);
          }
        }
      }
    } catch (e) { /* keep UI smooth */ }
  }
  const debouncedAuto = debounce(tryAutoDistance, 500);

  // Booking form
  const booking = document.getElementById('booking-form');
  if (booking) {
    booking.addEventListener('submit', (e) => {
      e.preventDefault();
      setMsg(booking, '');

      const data = Object.fromEntries(new FormData(booking).entries());
      let ok = true;

      const requiredFields = ['pickup','dropoff','date','time','service','passengers','phone','distance'];
      requiredFields.forEach(name => {
        const el = booking.querySelector(`[name="${name}"]`);
        const valid = !!(data[name] && String(data[name]).trim());
        ok = ok && valid;
        if (el) mark(el, valid);
      });

      const passOk = Number(data.passengers) >= 1 && Number(data.passengers) <= 6;
      const emailOk = isEmail(data.email || '');
      const phoneOk = isPhone(data.phone || '');
      const dateOk = notPastDate(data.date, data.time);
      const distOk = Number(data.distance) > 0;

      [['passengers', passOk], ['email', emailOk], ['phone', phoneOk], ['date', dateOk], ['time', dateOk], ['distance', distOk]]
        .forEach(([name, good]) => {
          const el = booking.querySelector(`[name="${name}"]`);
          if (el) mark(el, good);
          ok = ok && good;
        });

      if (!ok) { setMsg(booking, 'Please fix the highlighted fields and try again.'); return; }

      setMsg(booking, 'Ride request received! We’ll text you once a driver accepts.', true);
      booking.reset();
      const estBtn = document.getElementById('estimate-btn');
      if (estBtn) estBtn.click();
    });

    // Fare estimate on booking page
    const estBtn = document.getElementById('estimate-btn');
    const updateEstimate = () => {
      const data = Object.fromEntries(new FormData(booking).entries());
      const est = computeEstimate({
        service: data.service,
        distance: data.distance,
        date: data.date,
        time: data.time,
        dropoff: data.dropoff
      });
      const setText = (sel, val) => {
        const el = booking.querySelector(sel);
        if (el) el.textContent = typeof val === 'number' ? formatMoney(val) : val;
      };
      setText('.fare.base', est.base);
      setText('.fare.distance', est.distCost);
      setText('.fare.extras', est.extras);
      const multEl = booking.querySelector('.fare.mult');
      if (multEl) multEl.textContent = (est.mult.toFixed(2)) + '×';
      setText('.fare.total', est.total);
    };
    if (estBtn) estBtn.addEventListener('click', updateEstimate);
    booking.addEventListener('input', (e) => {
      if (['service','distance','date','time','dropoff','pickup'].includes(e.target.name)) {
        updateEstimate();
      }
      if (['pickup','dropoff'].includes(e.target.name)) debouncedAuto(booking);
    });
    setTimeout(() => { updateEstimate(); debouncedAuto(booking); }, 0);
  }

  // Quick quote
  const quote = document.getElementById('quick-quote');
  if (quote) {
    quote.addEventListener('submit', (e) => {
      e.preventDefault();
      setMsg(quote, '');

      const data = Object.fromEntries(new FormData(quote).entries());
      let ok = true;
      ['pickup','dropoff','service'].forEach(name => {
        const el = quote.querySelector(`[name="${name}"]`);
        const valid = !!(data[name] && String(data[name]).trim());
        if (el) mark(el, valid);
        ok = ok && valid;
      });
      if (!ok) { setMsg(quote, 'Please fill pickup, drop-off, and service.'); return; }

      const estObj = computeEstimate({
        service: data.service,
        distance: data.distance || 0,
        date: '', time: '', dropoff: data.dropoff
      });
      setMsg(quote, `Estimated fare: ${formatMoney(estObj.total)} (approx). Continue to booking →`, true);
    });
  }

  // Contact form
  const contact = document.getElementById('contact-form');
  if (contact) {
    contact.addEventListener('submit', (e) => {
      e.preventDefault();
      setMsg(contact, '');
      const data = Object.fromEntries(new FormData(contact).entries());
      const ok = data.name && isEmail(data.email) && data.message && data.message.trim().length >= 5;
      ['name','email','message'].forEach(n => {
        const el = contact.querySelector(`[name="${n}"]`);
        if (el) mark(el, !!data[n] && (n !== 'email' || isEmail(data[n])) && (n !== 'message' || data[n].trim().length >= 5));
      });
      if (!ok) return setMsg(contact, 'Please complete all fields with a valid email and message.');
      setMsg(contact, 'Thanks! We\'ll get back to you shortly.', true);
      contact.reset();
    });
  }
})();
