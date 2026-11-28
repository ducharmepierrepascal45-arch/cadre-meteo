/*
 * Cadre météo pour iPad — app.js
 *
 * Version sans boîtier : l'heure, la météo (Open-Meteo, sans clé) et un cadre photo
 * avec des photos choisies sur l'iPad. Les photos et les réglages restent sur l'iPad
 * (IndexedDB et localStorage) : rien n'est envoyé ailleurs.
 *
 * Écrit en JavaScript ES5 pour les vieux Safari. Icônes : Lucide (licence ISC).
 * Météo : Open-Meteo.com (données sous licence CC BY 4.0).
 */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  var API_METEO = 'https://api.open-meteo.com/v1/forecast';
  var API_VILLES = 'https://geocoding-api.open-meteo.com/v1/search';

  /* ================================================================
     Petits outils
     ================================================================ */

  function $(id) { return document.getElementById(id); }
  function maintenant() { return new Date().getTime(); }
  function estListe(x) { return Object.prototype.toString.call(x) === '[object Array]'; }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = typeof v === 'number' ? v : parseFloat(v);
    return (isNaN(n) || !isFinite(n)) ? null : n;
  }
  function deux(n) { return n < 10 ? '0' + n : String(n); }
  function borne(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmt(v, dec) {
    var n = num(v);
    if (n === null) return '–';
    var s = Math.abs(n).toFixed(dec || 0);
    var nul = parseFloat(s) === 0;
    if (dec) s = s.replace('.', ',');
    return (n < 0 && !nul ? '−' : '') + s;
  }
  function aClasse(el, c) { return !!el && (' ' + el.className + ' ').indexOf(' ' + c + ' ') >= 0; }
  function ajClasse(el, c) { if (el && !aClasse(el, c)) el.className = el.className ? el.className + ' ' + c : c; }
  function enClasse(el, c) {
    if (!el) return;
    el.className = (' ' + el.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, '');
  }
  function basculeClasse(el, c, oui) { if (oui) ajClasse(el, c); else enClasse(el, c); }
  function melange(l) {
    l = l.slice();
    for (var i = l.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = l[i];
      l[i] = l[j]; l[j] = t;
    }
    return l;
  }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  function minutes(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function texteMinutes(m) { m = ((m % 1440) + 1440) % 1440; return deux(Math.floor(m / 60)) + ':' + deux(m % 60); }
  // Les heures d'Open-Meteo sont déjà à l'heure locale (timezone=auto) : « 2026-11-27T18:00 »
  function lireDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(s || ''));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), 0);
  }
  function copieProfonde(o) { return JSON.parse(JSON.stringify(o)); }

  var stock = {
    lire: function (k) {
      try { var v = window.localStorage.getItem('cadre.' + k); return v ? JSON.parse(v) : null; } catch (e) { return null; }
    },
    ecrire: function (k, v) {
      try { window.localStorage.setItem('cadre.' + k, JSON.stringify(v)); return true; } catch (e) { return false; }
    }
  };

  function demande(url, fin, delai) {
    var x = new XMLHttpRequest(), fini = false;
    var t = setTimeout(function () { if (!fini) { fini = true; try { x.abort(); } catch (e) {} fin(new Error('délai')); } }, delai || 20000);
    x.onreadystatechange = function () {
      if (x.readyState !== 4 || fini) return;
      fini = true;
      clearTimeout(t);
      if (x.status >= 200 && x.status < 300) {
        var d;
        try { d = JSON.parse(x.responseText); } catch (e) { fin(new Error('réponse illisible')); return; }
        fin(null, d);
      } else {
        fin(new Error('code ' + x.status));
      }
    };
    try { x.open('GET', url, true); x.send(); } catch (e) { fini = true; clearTimeout(t); fin(e); }
  }

  /* ================================================================
     Réglages (gardés sur l'iPad)
     ================================================================ */

  var DEFAUTS = {
    ville: null,
    secondesParPhoto: 15,
    demarrerApresMinutes: 3,
    nuit: { actif: true, debut: '22:30', fin: '06:30' },
    zoomLent: true,
    retourMeteoSecondes: 90
  };
  var R = (function () {
    var r = copieProfonde(DEFAUTS), s = stock.lire('reglages');
    if (s) for (var k in s) if (s.hasOwnProperty(k)) r[k] = s[k];
    if (!r.nuit || typeof r.nuit !== 'object') r.nuit = copieProfonde(DEFAUTS.nuit);
    return r;
  })();
  function sauverReglages() { stock.ecrire('reglages', R); }

  /* ================================================================
     État
     ================================================================ */

  var S = {
    page: 'meteo', mode: 'panneau', voile: null,
    derniereAction: maintenant(), debut: maintenant(), minute: -1, recharge: false,
    meteo: null, meteoMaj: 0, meteoT: null, meteoEssais: 0, meteoErreur: '',
    resultatsVilles: [], rechercheEnCours: false,
    photos: [], importEnCours: false, toastT: null
  };

  /* ================================================================
     Icônes et textes
     ================================================================ */

  var ICO = {"cloud-sun": "<path d=\"M12 2v2\"/> <path d=\"m4.93 4.93 1.41 1.41\"/> <path d=\"M20 12h2\"/> <path d=\"m19.07 4.93-1.41 1.41\"/> <path d=\"M15.947 12.65a4 4 0 0 0-5.925-4.128\"/> <path d=\"M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z\"/>", "image": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/> <circle cx=\"9\" cy=\"9\" r=\"2\"/> <path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\"/>", "settings": "<path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\"/> <circle cx=\"12\" cy=\"12\" r=\"3\"/>", "map-pin": "<path d=\"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0\"/> <circle cx=\"12\" cy=\"10\" r=\"3\"/>", "search": "<path d=\"m21 21-4.34-4.34\"/> <circle cx=\"11\" cy=\"11\" r=\"8\"/>", "image-plus": "<path d=\"M16 5h6\"/> <path d=\"M19 2v6\"/> <path d=\"M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5\"/> <path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\"/> <circle cx=\"9\" cy=\"9\" r=\"2\"/>", "x": "<path d=\"M18 6 6 18\"/> <path d=\"m6 6 12 12\"/>", "trash-2": "<path d=\"M10 11v6\"/> <path d=\"M14 11v6\"/> <path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/> <path d=\"M3 6h18\"/> <path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>", "timer": "<line x1=\"10\" x2=\"14\" y1=\"2\" y2=\"2\"/> <line x1=\"12\" x2=\"15\" y1=\"14\" y2=\"11\"/> <circle cx=\"12\" cy=\"14\" r=\"8\"/>", "minus": "<path d=\"M5 12h14\"/>", "plus": "<path d=\"M5 12h14\"/> <path d=\"M12 5v14\"/>", "moon-star": "<path d=\"M18 5h4\"/> <path d=\"M20 3v4\"/> <path d=\"M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401\"/>", "refresh-cw": "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/> <path d=\"M21 3v5h-5\"/> <path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/> <path d=\"M8 16H3v5\"/>", "snowflake": "<path d=\"m10 20-1.25-2.5L6 18\"/> <path d=\"M10 4 8.75 6.5 6 6\"/> <path d=\"m14 20 1.25-2.5L18 18\"/> <path d=\"m14 4 1.25 2.5L18 6\"/> <path d=\"m17 21-3-6h-4\"/> <path d=\"m17 3-3 6 1.5 3\"/> <path d=\"M2 12h6.5L10 9\"/> <path d=\"m20 10-1.5 2 1.5 2\"/> <path d=\"M22 12h-6.5L14 15\"/> <path d=\"m4 10 1.5 2L4 14\"/> <path d=\"m7 21 3-6-1.5-3\"/> <path d=\"m7 3 3 6h4\"/>", "droplets": "<path d=\"M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z\"/> <path d=\"M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97\"/>", "wind": "<path d=\"M12.8 19.6A2 2 0 1 0 14 16H2\"/> <path d=\"M17.5 8a2.5 2.5 0 1 1 2 4H2\"/> <path d=\"M9.8 4.4A2 2 0 1 1 11 8H2\"/>", "sunrise": "<path d=\"M12 3v6\"/> <path d=\"M16 17a4 4 0 00-8 0\"/> <path d=\"m19.07 9.93-1.41 1.41\"/> <path d=\"M2 17h2\"/> <path d=\"M20 17h2\"/> <path d=\"M22 21H2\"/> <path d=\"m4.93 9.93 1.41 1.41\"/> <path d=\"m9 6 3-3 3 3\"/>", "sunset": "<path d=\"M12 9V3\"/> <path d=\"m15 6-3 3-3-3\"/> <path d=\"M16 17a4 4 0 00-8 0\"/> <path d=\"m19.07 9.93-1.41 1.41\"/> <path d=\"M2 17h2\"/> <path d=\"M20 17h2\"/> <path d=\"M22 21H2\"/> <path d=\"m4.93 9.93 1.41 1.41\"/>", "sun": "<circle cx=\"12\" cy=\"12\" r=\"4\"/> <path d=\"M12 2v2\"/> <path d=\"M12 20v2\"/> <path d=\"m4.93 4.93 1.41 1.41\"/> <path d=\"m17.66 17.66 1.41 1.41\"/> <path d=\"M2 12h2\"/> <path d=\"M20 12h2\"/> <path d=\"m6.34 17.66-1.41 1.41\"/> <path d=\"m19.07 4.93-1.41 1.41\"/>", "moon": "<path d=\"M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401\"/>", "cloud-moon": "<path d=\"M13 16a3 3 0 0 1 0 6H7a5 5 0 1 1 4.9-6z\"/> <path d=\"M18.376 14.512a6 6 0 0 0 3.461-4.127c.148-.625-.659-.97-1.248-.714a4 4 0 0 1-5.259-5.26c.255-.589-.09-1.395-.716-1.248a6 6 0 0 0-4.594 5.36\"/>", "cloud": "<path d=\"M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z\"/>", "cloud-fog": "<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/> <path d=\"M16 17H7\"/> <path d=\"M17 21H9\"/>", "cloud-drizzle": "<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/> <path d=\"M8 19v1\"/> <path d=\"M8 14v1\"/> <path d=\"M16 19v1\"/> <path d=\"M16 14v1\"/> <path d=\"M12 21v1\"/> <path d=\"M12 16v1\"/>", "cloud-hail": "<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/> <path d=\"M16 14v2\"/> <path d=\"M8 14v2\"/> <path d=\"M16 20h.01\"/> <path d=\"M8 20h.01\"/> <path d=\"M12 16v2\"/> <path d=\"M12 22h.01\"/>", "cloud-rain": "<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/> <path d=\"M16 14v6\"/> <path d=\"M8 14v6\"/> <path d=\"M12 16v6\"/>", "cloud-rain-wind": "<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/> <path d=\"m9.2 22 3-7\"/> <path d=\"m9 13-3 7\"/> <path d=\"m17 13-3 7\"/>", "cloud-snow": "<path d=\"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242\"/> <path d=\"M8 15h.01\"/> <path d=\"M8 19h.01\"/> <path d=\"M12 17h.01\"/> <path d=\"M12 21h.01\"/> <path d=\"M16 15h.01\"/> <path d=\"M16 19h.01\"/>", "cloud-lightning": "<path d=\"M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973\"/> <path d=\"m13 12-3 5h4l-3 5\"/>"};

  function ico(n, cls) {
    return '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICO[n] || '') + '</svg>';
  }

  var JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var JOURS_COURTS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  var MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  function heure(d) { return d.getHours() + ':' + deux(d.getMinutes()); }
  function heureCourte(d) { return d.getHours() + ' h' + (d.getMinutes() ? ' ' + deux(d.getMinutes()) : ''); }
  function dateLongue(d) {
    var j = d.getDate();
    return cap(JOURS[d.getDay()]) + ' ' + (j === 1 ? '1er' : j) + ' ' + MOIS[d.getMonth()];
  }
  function cleJour(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function cardinal(b) {
    var n = num(b);
    if (n === null) return '';
    return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round((((n % 360) + 360) % 360) / 45) % 8];
  }

  // Codes météo de l'OMM (utilisés par Open-Meteo)
  function condition(code, jour) {
    code = num(code);
    if (code === 0 || code === 1) return jour ? 'sunny' : 'clear-night';
    if (code === 2) return 'partlycloudy';
    if (code === 3) return 'cloudy';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 55) return 'drizzle';
    if (code === 56 || code === 57 || code === 66 || code === 67) return 'freezing';
    if (code === 61 || code === 63 || code === 80 || code === 81) return 'rainy';
    if (code === 65 || code === 82) return 'pouring';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snowy';
    if (code === 95) return 'lightning';
    if (code === 96 || code === 99) return 'hail';
    return 'cloudy';
  }
  function libelle(code, jour) {
    code = num(code);
    var L = {
      0: jour ? 'Ensoleillé' : 'Ciel dégagé', 1: jour ? 'Généralement ensoleillé' : 'Généralement dégagé',
      2: 'Partiellement nuageux', 3: 'Nuageux', 45: 'Brouillard', 48: 'Brouillard givrant',
      51: 'Bruine faible', 53: 'Bruine', 55: 'Bruine forte', 56: 'Bruine verglaçante', 57: 'Bruine verglaçante',
      61: 'Pluie faible', 63: 'Pluie', 65: 'Pluie forte', 66: 'Pluie verglaçante', 67: 'Pluie verglaçante',
      71: 'Neige faible', 73: 'Neige', 75: 'Neige forte', 77: 'Neige en grains',
      80: 'Averses', 81: 'Averses', 82: 'Fortes averses', 85: 'Averses de neige', 86: 'Fortes averses de neige',
      95: 'Orages', 96: 'Orages avec grêle', 99: 'Orages avec grêle'
    };
    return L.hasOwnProperty(code) ? L[code] : 'Nuageux';
  }
  var ICO_COND = {
    'sunny': 'sun', 'clear-night': 'moon', 'partlycloudy': 'cloud-sun', 'cloudy': 'cloud', 'fog': 'cloud-fog',
    'drizzle': 'cloud-drizzle', 'freezing': 'cloud-hail', 'rainy': 'cloud-rain', 'pouring': 'cloud-rain-wind',
    'snowy': 'cloud-snow', 'lightning': 'cloud-lightning', 'hail': 'cloud-hail'
  };
  function icoMeteo(code, jour, cls) {
    var c = condition(code, jour), n = ICO_COND[c] || 'cloud';
    if (c === 'partlycloudy' && !jour) n = 'cloud-moon';
    return ico(n, 'w w-' + c + (cls ? ' ' + cls : ''));
  }

  /* ================================================================
     Météo
     ================================================================ */

  function urlMeteo(v) {
    return API_METEO + '?latitude=' + v.lat + '&longitude=' + v.lon +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
      '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,snowfall_sum,sunrise,sunset' +
      '&timezone=auto&forecast_days=7';
  }

  function chargerMeteo() {
    clearTimeout(S.meteoT);
    if (!R.ville || S.meteoEnCours) return;
    S.meteoEnCours = true;
    S.meteoTente = maintenant();
    demande(urlMeteo(R.ville), function (err, d) {
      S.meteoEnCours = false;
      if (err || !d || !d.current) {
        S.meteoErreur = err ? err.message : 'réponse incomplète';
        S.meteoEssais++;
        S.meteoT = setTimeout(chargerMeteo, Math.min(10, 1 + S.meteoEssais) * 60000);
        dessinerMeteo();
        return;
      }
      S.meteo = d;
      S.meteoMaj = maintenant();
      S.meteoErreur = '';
      S.meteoEssais = 0;
      stock.ecrire('meteo', { d: d, t: S.meteoMaj, v: R.ville.lat + ',' + R.ville.lon });
      S.meteoT = setTimeout(chargerMeteo, 15 * 60000);
      dessinerMeteo();
    });
  }

  function meteoEnCache() {
    var c = stock.lire('meteo');
    if (c && c.d && R.ville && c.v === R.ville.lat + ',' + R.ville.lon) { S.meteo = c.d; S.meteoMaj = c.t || 0; }
  }

  function jourActuel() {
    var c = S.meteo && S.meteo.current;
    return c ? c.is_day !== 0 : (new Date().getHours() >= 7 && new Date().getHours() < 17);
  }

  function prochainesHeures() {
    var h = S.meteo && S.meteo.hourly;
    if (!h || !estListe(h.time)) return [];
    var maintenantH = new Date(), r = [], debut = -1;
    for (var i = 0; i < h.time.length; i++) {
      var d = lireDate(h.time[i]);
      if (d && d.getTime() > maintenantH.getTime() - 30 * 60000) { debut = i; break; }
    }
    if (debut < 0) return [];
    for (var k = debut + 1; k < h.time.length && r.length < 8; k += 2) {
      r.push({
        date: lireDate(h.time[k]), t: h.temperature_2m[k], code: h.weather_code[k],
        pop: h.precipitation_probability ? h.precipitation_probability[k] : null, jour: h.is_day ? h.is_day[k] !== 0 : true
      });
    }
    return r;
  }

  function prochainsJours() {
    var d = S.meteo && S.meteo.daily;
    if (!d || !estListe(d.time)) return [];
    var r = [], auj = cleJour(new Date());
    for (var i = 0; i < d.time.length && r.length < 6; i++) {
      var date = lireDate(d.time[i]);
      if (!date || (cleJour(date) !== auj && date.getTime() < maintenant() - 86400000)) continue;
      r.push({
        date: date, code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i],
        pop: d.precipitation_probability_max ? d.precipitation_probability_max[i] : null,
        pluie: d.precipitation_sum ? d.precipitation_sum[i] : null, neige: d.snowfall_sum ? d.snowfall_sum[i] : null,
        lever: d.sunrise ? lireDate(d.sunrise[i]) : null, coucher: d.sunset ? lireDate(d.sunset[i]) : null
      });
    }
    return r;
  }

  function nomJour(date) {
    var k = cleJour(date), auj = cleJour(new Date()), dem = cleJour(new Date(maintenant() + 86400000));
    if (k === auj) return 'Aujourd’hui';
    if (k === dem) return 'Demain';
    return cap(JOURS_COURTS[date.getDay()]) + ' ' + date.getDate();
  }

  /* ================================================================
     En-tête : l'heure et la température dehors
     ================================================================ */

  function dessinerTete() {
    var d = new Date();
    $('horloge').innerHTML = heure(d);
    var tm = $('t-meteo'), c = S.meteo && S.meteo.current;
    if (!c) {
      tm.innerHTML = '<div class="t-txt"><div class="t-cond">' + esc(dateLongue(d)) + '</div>' +
        (R.ville ? '<div class="t-date">Météo en chargement…</div>' : '<div class="t-date">Choisis ta ville dans les réglages.</div>') + '</div>';
      return;
    }
    var jour = c.is_day !== 0, t = num(c.temperature_2m), ress = num(c.apparent_temperature);
    tm.innerHTML = '<div class="t-temp">' + icoMeteo(c.weather_code, jour, 't-ico') + '<span class="t-deg">' + fmt(t, 0) + '°</span></div>' +
      '<div class="t-txt"><div class="t-cond">' + esc(libelle(c.weather_code, jour)) + '</div>' +
      '<div class="t-date">' + esc(dateLongue(d)) + '</div>' +
      (ress !== null && t !== null && Math.round(ress) !== Math.round(t) ? '<div class="t-ress">Ressenti ' + fmt(ress, 0) + '°</div>' : '') +
      '</div>';
  }

  /* ================================================================
     Pages
     ================================================================ */

  function dessinerOnglets() {
    var o = [['meteo', 'cloud-sun', 'Météo'], ['cadre', 'image', 'Cadre photo'], ['reglages', 'settings', 'Réglages']];
    var h = '';
    for (var i = 0; i < o.length; i++) {
      var actif = o[i][0] === S.page;
      h += '<div class="onglet' + (actif ? ' actif' : '') + '" data-act="' + (o[i][0] === 'cadre' ? 'cadre' : 'page') + '" data-v="' + o[i][0] + '">' +
        ico(o[i][1]) + '<span>' + o[i][2] + '</span></div>';
    }
    $('onglets').innerHTML = h;
  }

  function allerPage(p) {
    S.page = p;
    dessinerOnglets();
    dessinerPage();
    $('contenu').scrollTop = 0;
  }

  function dessinerPage() {
    if (S.page === 'reglages') $('contenu').innerHTML = pageReglages();
    else $('contenu').innerHTML = pageMeteo();
  }

  function dessinerMeteo() {
    dessinerTete();
    if (S.mode === 'cadre') majInfoCadre();
    else if (S.page === 'meteo') $('contenu').innerHTML = pageMeteo();
  }

  function pageMeteo() {
    if (!R.ville) {
      return '<div class="accueil-vide"><div class="av-titre">Pour commencer, choisis ta ville.</div>' +
        '<div class="btn principal" data-act="page" data-v="reglages">' + ico('map-pin') + 'Choisir ma ville</div></div>';
    }
    if (!S.meteo) {
      return '<div class="attente">' + (S.meteoErreur ? 'La météo ne répond pas pour l’instant. Je réessaie toute seule dans quelques minutes.' : 'Chargement de la météo pour ' + esc(R.ville.nom) + '…') + '</div>';
    }
    var h = '<div class="meteo">';
    var heures = prochainesHeures(), i;
    if (heures.length) {
      h += '<div class="heures">';
      for (i = 0; i < heures.length; i++) {
        var x = heures[i];
        h += '<div class="heure"><div class="h-t">' + heureCourte(x.date) + '</div>' + icoMeteo(x.code, x.jour, 'h-ico') +
          '<div class="h-deg">' + fmt(x.t, 0) + '°</div><div class="h-pop">' + (num(x.pop) >= 20 ? fmt(x.pop, 0) + ' %' : '') + '</div></div>';
      }
      h += '</div>';
    }
    var jours = prochainsJours();
    if (jours.length) {
      h += '<div class="jours">';
      for (i = 0; i < Math.min(jours.length, 6); i++) {
        var j = jours[i], precip = '';
        if (num(j.neige) >= 0.5) precip = ico('snowflake', 'mini') + fmt(j.neige, j.neige < 10 ? 1 : 0) + ' cm';
        else if (num(j.pluie) >= 1) precip = ico('droplets', 'mini') + fmt(j.pluie, 0) + ' mm';
        h += '<div class="jour"><div class="j-nom">' + nomJour(j.date) + '</div>' + icoMeteo(j.code, true, 'j-ico') +
          '<div class="j-cond">' + esc(libelle(j.code, true)) + '</div>' +
          '<div class="j-temp"><span class="j-max">' + fmt(j.max, 0) + '°</span><span class="j-min">' + fmt(j.min, 0) + '°</span></div>' +
          '<div class="j-precip">' + (num(j.pop) >= 20 ? '<span class="j-pop">' + fmt(j.pop, 0) + ' %</span>' : '') + precip + '</div></div>';
      }
      h += '</div>';
    }
    var c = S.meteo.current || {}, auj = jours[0] || {};
    var infos = [];
    if (num(c.relative_humidity_2m) !== null) infos.push([ico('droplets'), 'Humidité', fmt(c.relative_humidity_2m, 0) + ' %']);
    if (num(c.wind_speed_10m) !== null) {
      infos.push([ico('wind'), 'Vent', fmt(c.wind_speed_10m, 0) + ' km/h ' + cardinal(c.wind_direction_10m) +
        (num(c.wind_gusts_10m) >= num(c.wind_speed_10m) + 10 ? ', rafales ' + fmt(c.wind_gusts_10m, 0) : '')]);
    }
    if (auj.lever) infos.push([ico('sunrise'), 'Lever', heureCourte(auj.lever)]);
    if (auj.coucher) infos.push([ico('sunset'), 'Coucher', heureCourte(auj.coucher)]);
    if (infos.length) {
      h += '<div class="infos">';
      for (i = 0; i < infos.length; i++) h += '<div class="info">' + infos[i][0] + '<span class="i-lbl">' + infos[i][1] + '</span><b>' + infos[i][2] + '</b></div>';
      h += '</div>';
    }
    var age = Math.round((maintenant() - S.meteoMaj) / 60000);
    h += '<div class="source' + (age > 60 ? ' vieux' : '') + '">' + esc(R.ville.nom) + ', mis à jour ' +
      (age < 2 ? 'à l’instant' : age < 60 ? 'il y a ' + age + ' min' : 'il y a ' + Math.round(age / 60) + ' h') +
      '. Données météo : Open-Meteo.com</div>';
    return h + '</div>';
  }

  /* ================================================================
     Réglages
     ================================================================ */

  function ligneReglage(titre, valeur, act, aide) {
    return '<div class="reg"><div class="reg-txt"><div class="reg-titre">' + titre + '</div>' + (aide ? '<div class="reg-aide">' + aide + '</div>' : '') + '</div>' +
      '<div class="reg-ctrl"><div class="pousse petit" data-act="' + act + '" data-v="-1" aria-label="Moins">' + ico('minus') + '</div>' +
      '<div class="reg-val">' + valeur + '</div>' +
      '<div class="pousse petit" data-act="' + act + '" data-v="1" aria-label="Plus">' + ico('plus') + '</div></div></div>';
  }

  function pageReglages() {
    var h = '<div class="reglages">';
    // Ville
    h += '<div class="bloc-reg"><h3>' + ico('map-pin') + 'Ville pour la météo</h3>';
    if (R.ville) h += '<div class="ville-actuelle">' + esc(R.ville.nom) + '<span>' + esc(R.ville.region || '') + '</span></div>';
    h += '<div class="recherche"><input id="q-ville" type="text" enterkeyhint="search" value="' + esc(S.requete || '') + '" placeholder="Nom de ta ville" autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false">' +
      '<div class="btn principal compact" data-act="chercher">' + ico('search') + 'Chercher</div></div>';
    if (S.rechercheEnCours) h += '<div class="reg-aide">Recherche…</div>';
    if (S.resultatsVilles.length) {
      h += '<div class="villes">';
      for (var i = 0; i < S.resultatsVilles.length; i++) {
        var v = S.resultatsVilles[i];
        h += '<div class="ville" data-act="ville" data-v="' + i + '"><b>' + esc(v.name) + '</b><span>' + esc([v.admin1, v.country].join(', ').replace(/^, |, $/g, '')) + '</span></div>';
      }
      h += '</div>';
    } else if (S.rechercheVide) {
      h += '<div class="reg-aide">Aucune ville trouvée. Essaie sans accent ou avec un autre nom.</div>';
    }
    h += '</div>';

    // Photos
    var n = S.photos.length;
    h += '<div class="bloc-reg"><h3>' + ico('image') + 'Photos du cadre</h3>' +
      '<div class="reg-aide">' + (n ? n + ' photo' + (n > 1 ? 's' : '') + ' sur cet iPad. ' : 'Aucune photo pour l’instant. ') +
      'Elles restent sur l’iPad : rien n’est envoyé sur Internet.</div>' +
      (S.importEnCours ? '<div class="btn principal desactive">' + ico('image-plus') + esc(S.importTexte || 'Ajout des photos…') + '</div>'
        : '<label class="btn principal" for="f-photos">' + ico('image-plus') + 'Ajouter des photos</label>');
    if (n) {
      h += '<div class="vignettes">';
      for (var k = 0; k < S.photos.length; k++) {
        var p = S.photos[k];
        h += '<div class="vignette" data-act="retirer" data-v="' + p.id + '">' + (p.miniUrl ? '<img src="' + esc(p.miniUrl) + '" alt="">' : '') +
          '<span class="v-x">' + ico('x') + '</span></div>';
      }
      h += '</div><div class="btn" data-act="tout-effacer">' + ico('trash-2') + 'Retirer toutes les photos</div>';
    }
    h += '</div>';

    // Cadre et nuit
    var apres = R.demarrerApresMinutes;
    h += '<div class="bloc-reg"><h3>' + ico('timer') + 'Cadre photo</h3>' +
      ligneReglage('Durée de chaque photo', R.secondesParPhoto + ' s', 'reg-duree') +
      ligneReglage('Démarrer tout seul après', apres ? apres + ' min' : 'Jamais', 'reg-apres', 'sans toucher l’écran') +
      '<div class="reg"><div class="reg-txt"><div class="reg-titre">Léger zoom pendant chaque photo</div></div>' +
      '<div class="interrupteur' + (R.zoomLent ? ' on' : '') + '" data-act="reg-zoom"><i></i></div></div></div>';
    h += '<div class="bloc-reg"><h3>' + ico('moon-star') + 'Horloge de nuit</h3>' +
      '<div class="reg"><div class="reg-txt"><div class="reg-titre">La nuit, une horloge très sombre au lieu des photos</div></div>' +
      '<div class="interrupteur' + (R.nuit.actif ? ' on' : '') + '" data-act="reg-nuit"><i></i></div></div>' +
      (R.nuit.actif ? ligneReglage('Début', R.nuit.debut.replace(':', ' h '), 'reg-debut') + ligneReglage('Fin', R.nuit.fin.replace(':', ' h '), 'reg-fin') : '') +
      '</div>';

    h += '<div class="bloc-reg"><h3>' + ico('refresh-cw') + 'Entretien</h3>' +
      '<div class="btn" data-act="recharger">Recharger la page</div>' +
      '<div class="reg-aide">Cadre météo, version ' + VERSION + '. Données météo : Open-Meteo.com (licence CC BY 4.0). Icônes : Lucide.</div></div>';
    return h + '</div>';
  }

  function chercherVille() {
    var champ = $('q-ville'), q = champ ? String(champ.value || '').replace(/^\s+|\s+$/g, '') : '';
    if (champ && champ.blur) champ.blur();
    if (q.length < 2) { toast('Écris au moins deux lettres.'); return; }
    S.requete = q;
    S.rechercheEnCours = true;
    S.rechercheVide = false;
    S.resultatsVilles = [];
    dessinerPage();
    demande(API_VILLES + '?name=' + encodeURIComponent(q) + '&count=6&language=fr&format=json', function (err, d) {
      S.rechercheEnCours = false;
      if (err) { toast('Recherche impossible. Vérifie le Wi-Fi.'); dessinerPage(); return; }
      S.resultatsVilles = (d && estListe(d.results)) ? d.results : [];
      S.rechercheVide = !S.resultatsVilles.length;
      if (S.page === 'reglages') dessinerPage();
    }, 15000);
  }

  function choisirVille(i) {
    var v = S.resultatsVilles[+i];
    if (!v) return;
    R.ville = { nom: v.name, region: [v.admin1, v.country].join(', ').replace(/^, |, $/g, ''), lat: Math.round(v.latitude * 1000) / 1000, lon: Math.round(v.longitude * 1000) / 1000 };
    sauverReglages();
    S.resultatsVilles = [];
    S.requete = '';
    S.meteo = null;
    S.meteoErreur = '';
    chargerMeteo();
    allerPage('meteo');
    dessinerTete();
  }

  function changerReglage(act, sens) {
    var m;
    if (act === 'reg-duree') {
      var pas = R.secondesParPhoto >= 30 ? 15 : 5;
      R.secondesParPhoto = borne(R.secondesParPhoto + sens * pas, 5, 300);
    } else if (act === 'reg-apres') {
      var valeurs = [0, 1, 2, 3, 5, 10, 15, 30, 60], idx = valeurs.indexOf(R.demarrerApresMinutes);
      if (idx < 0) idx = 3;
      R.demarrerApresMinutes = valeurs[borne(idx + sens, 0, valeurs.length - 1)];
    } else if (act === 'reg-debut') {
      m = minutes(R.nuit.debut);
      R.nuit.debut = texteMinutes((m === null ? 1350 : m) + sens * 30);
    } else if (act === 'reg-fin') {
      m = minutes(R.nuit.fin);
      R.nuit.fin = texteMinutes((m === null ? 390 : m) + sens * 30);
    }
    sauverReglages();
    dessinerPage();
  }

  /* ================================================================
     Photos : préparation et stockage sur l'iPad (IndexedDB)
     ================================================================ */

  var BD = null;
  function ouvrirBD(fin) {
    if (BD) { fin(BD); return; }
    var idb = window.indexedDB || window.webkitIndexedDB;
    if (!idb) { fin(null); return; }
    var req;
    try { req = idb.open('cadre-photos', 1); } catch (e) { fin(null); return; }
    req.onupgradeneeded = function () {
      var bd = req.result;
      if (!bd.objectStoreNames.contains('photos')) bd.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = function () { BD = req.result; fin(BD); };
    req.onerror = function () { fin(null); };
  }
  function magasin(mode) { return BD.transaction('photos', mode).objectStore('photos'); }

  function lireToutes(fin) {
    ouvrirBD(function (bd) {
      if (!bd) { fin([]); return; }
      var r = [], req;
      try { req = magasin('readonly').openCursor(); } catch (e) { fin([]); return; }
      req.onsuccess = function () {
        var c = req.result;
        if (c) { r.push({ id: c.value.id, mini: c.value.mini }); c['continue'](); }
        else fin(r);
      };
      req.onerror = function () { fin(r); };
    });
  }
  function lirePhoto(id, fin) {
    ouvrirBD(function (bd) {
      if (!bd) { fin(null); return; }
      var req = magasin('readonly').get(id);
      req.onsuccess = function () { fin(req.result || null); };
      req.onerror = function () { fin(null); };
    });
  }
  function ajouterPhoto(o, fin) {
    ouvrirBD(function (bd) {
      if (!bd) { fin(new Error('stockage indisponible')); return; }
      var tx = bd.transaction('photos', 'readwrite');
      tx.objectStore('photos').add(o);
      tx.oncomplete = function () { fin(null); };
      tx.onerror = tx.onabort = function () { fin(tx.error || new Error('écriture impossible')); };
    });
  }
  function retirerPhoto(id, fin) {
    ouvrirBD(function (bd) {
      if (!bd) { fin(); return; }
      var tx = bd.transaction('photos', 'readwrite');
      if (id === 'toutes') tx.objectStore('photos').clear();
      else tx.objectStore('photos')['delete'](id);
      tx.oncomplete = tx.onerror = tx.onabort = function () { fin(); };
    });
  }

  function libererVignettes() {
    for (var i = 0; i < S.photos.length; i++) if (S.photos[i].miniUrl) URL.revokeObjectURL(S.photos[i].miniUrl);
  }
  function rafraichirPhotos(fin) {
    lireToutes(function (liste) {
      libererVignettes();
      S.photos = [];
      for (var i = 0; i < liste.length; i++) {
        var u = '';
        try { u = liste[i].mini ? URL.createObjectURL(liste[i].mini) : ''; } catch (e) {}
        S.photos.push({ id: liste[i].id, miniUrl: u });
      }
      if (S.page === 'reglages' && S.mode === 'panneau') dessinerPage();
      if (fin) fin();
    });
  }

  function versBlob(toile, qualite, fin) {
    if (toile.toBlob) { toile.toBlob(function (b) { fin(b); }, 'image/jpeg', qualite); return; }
    var d = toile.toDataURL('image/jpeg', qualite), bin = atob(d.split(',')[1]), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    fin(new Blob([a], { type: 'image/jpeg' }));
  }
  function reduire(img, max, qualite, fin) {
    var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    var e = Math.min(1, max / Math.max(w, h)), cw = Math.max(1, Math.round(w * e)), ch = Math.max(1, Math.round(h * e));
    var t = document.createElement('canvas');
    t.width = cw;
    t.height = ch;
    t.getContext('2d').drawImage(img, 0, 0, cw, ch);
    versBlob(t, qualite, function (b) { t.width = t.height = 1; fin(b, cw, ch); });
  }
  function preparer(fichier, fin) {
    var url, img = new Image();
    try { url = URL.createObjectURL(fichier); } catch (e) { fin(e); return; }
    img.onload = function () {
      img.onload = img.onerror = null;
      reduire(img, 2048, 0.85, function (grande, w, h) {
        reduire(img, 320, 0.7, function (mini) {
          URL.revokeObjectURL(url);
          img.src = PIXEL;
          if (!grande) { fin(new Error('conversion impossible')); return; }
          fin(null, { blob: grande, mini: mini, w: w, h: h, ajout: maintenant() });
        });
      });
    };
    img.onerror = function () { img.onload = img.onerror = null; URL.revokeObjectURL(url); fin(new Error('format non reconnu')); };
    img.src = url;
  }

  function importer(fichiers) {
    var liste = [], i;
    for (i = 0; i < fichiers.length; i++) liste.push(fichiers[i]);
    if (!liste.length) return;
    S.importEnCours = true;
    var faits = 0, rates = 0;
    if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) {} }
    var suivant = function () {
      if (!liste.length) {
        S.importEnCours = false;
        S.importTexte = '';
        rafraichirPhotos();
        toast(faits + ' photo' + (faits > 1 ? 's ajoutées' : ' ajoutée') + (rates ? ', ' + rates + ' impossible' + (rates > 1 ? 's' : '') + ' à lire' : '') + '.');
        F.majListe = 0;
        return;
      }
      var f = liste.shift();
      S.importTexte = 'Ajout des photos… ' + (faits + rates + 1) + ' sur ' + (faits + rates + 1 + liste.length);
      if (S.page === 'reglages') dessinerPage();
      preparer(f, function (err, o) {
        if (err) { rates++; setTimeout(suivant, 0); return; }
        ajouterPhoto(o, function (err2) {
          if (err2) { rates++; liste = []; toast('L’iPad manque d’espace pour garder plus de photos.'); }
          else faits++;
          setTimeout(suivant, 30);
        });
      });
    };
    suivant();
  }

  /* ================================================================
     Cadre photo et horloge de nuit
     ================================================================ */

  var F = { liste: [], idx: 0, couche: 0, t: null, majListe: 0, nuit: false, auto: false, gen: 0, decale: 0, url: [null, null] };

  function estNuit() {
    if (!R.nuit || !R.nuit.actif) return false;
    var a = minutes(R.nuit.debut), b = minutes(R.nuit.fin);
    if (a === null || b === null || a === b) return false;
    var d = new Date(), x = d.getHours() * 60 + d.getMinutes();
    return a < b ? (x >= a && x < b) : (x >= a || x < b);
  }

  function entrerCadre(auto) {
    if (S.mode === 'cadre') return;
    S.mode = 'cadre';
    F.auto = !!auto;
    enClasse($('cadre'), 'cache');
    appliquerNuit(F.auto && estNuit());
  }

  function sortirCadre() {
    if (S.mode !== 'cadre') return;
    F.gen++;
    clearTimeout(F.t);
    S.mode = 'panneau';
    ajClasse($('cadre'), 'cache');
    viderCouche(0);
    viderCouche(1);
    S.derniereAction = maintenant();
    allerPage('meteo');
    dessinerTete();
  }

  function appliquerNuit(oui) {
    F.nuit = oui;
    F.gen++;
    clearTimeout(F.t);
    basculeClasse($('cadre'), 'nuit', oui);
    var info = $('c-info');
    info.style.marginLeft = '';
    info.style.marginTop = '';
    majInfoCadre();
    if (oui) { viderCouche(0); viderCouche(1); messageCadre(''); decalerNuit(); }
    else demarrerPhotos();
  }

  function decalerNuit() {
    F.decale = maintenant();
    var info = $('c-info');
    info.style.marginLeft = Math.round(Math.random() * 120 - 60) + 'px';
    info.style.marginTop = Math.round(Math.random() * 80 - 40) + 'px';
  }

  function messageCadre(m) {
    var el = $('c-msg');
    el.innerHTML = esc(m);
    basculeClasse(el, 'cache', !m);
  }

  function majInfoCadre() {
    var d = new Date();
    $('c-heure').innerHTML = heure(d);
    var l = '<span>' + esc(dateLongue(d)) + '</span>', c = S.meteo && S.meteo.current;
    if (c) l += '<span class="c-met">' + icoMeteo(c.weather_code, c.is_day !== 0, 'c-wico') + fmt(c.temperature_2m, 0) + '°</span>';
    $('c-ligne').innerHTML = l;
  }

  function couche(i) { return $(i ? 'cB' : 'cA'); }
  function viderCouche(i) {
    var el = couche(i), imgs = el.getElementsByTagName('img');
    for (var k = imgs.length - 1; k >= 0; k--) { imgs[k].onload = imgs[k].onerror = null; imgs[k].src = PIXEL; el.removeChild(imgs[k]); }
    if (F.url[i]) { URL.revokeObjectURL(F.url[i]); F.url[i] = null; }
    enClasse(el, 'visible');
  }

  function demarrerPhotos() {
    var g = ++F.gen;
    clearTimeout(F.t);
    if (S.mode !== 'cadre' || F.nuit) return;
    lireToutes(function (liste) {
      if (g !== F.gen) return;
      var ids = [];
      for (var i = 0; i < liste.length; i++) ids.push(liste[i].id);
      F.liste = melange(ids);
      F.idx = 0;
      F.majListe = maintenant();
      if (!F.liste.length) {
        messageCadre('Ajoute des photos dans Réglages, et elles vont défiler ici.');
        return;
      }
      messageCadre('');
      photoSuivante(g);
    });
  }

  function photoSuivante(g) {
    if (g !== F.gen || S.mode !== 'cadre' || F.nuit) return;
    clearTimeout(F.t);
    if (!F.majListe) { demarrerPhotos(); return; }
    if (F.idx >= F.liste.length) { F.idx = 0; F.liste = melange(F.liste); }
    var id = F.liste[F.idx++];
    lirePhoto(id, function (p) {
      if (g !== F.gen) return;
      if (!p || !p.blob) { F.t = setTimeout(function () { photoSuivante(g); }, 500); return; }
      var url = URL.createObjectURL(p.blob), img = new Image();
      img.onload = function () {
        img.onload = img.onerror = null;
        if (g !== F.gen) { img.src = PIXEL; URL.revokeObjectURL(url); return; }
        afficherPhoto(img, url);
        F.t = setTimeout(function () { photoSuivante(g); }, Math.max(5, R.secondesParPhoto) * 1000);
      };
      img.onerror = function () { URL.revokeObjectURL(url); F.t = setTimeout(function () { photoSuivante(g); }, 500); };
      img.src = url;
    });
  }

  function ajuster(img, boite, mode) {
    var bw = boite.offsetWidth, bh = boite.offsetHeight, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!bw || !bh || !iw || !ih) { img.style.width = '100%'; img.style.height = '100%'; img.style.left = '0'; img.style.top = '0'; return; }
    var e = mode === 'remplir' ? Math.max(bw / iw, bh / ih) : Math.min(bw / iw, bh / ih);
    var w = Math.round(iw * e), h = Math.round(ih * e);
    img.style.width = w + 'px';
    img.style.height = h + 'px';
    img.style.left = Math.round((bw - w) / 2) + 'px';
    img.style.top = Math.round((bh - h) / 2) + 'px';
  }

  function afficherPhoto(img, url) {
    var n = 1 - F.couche, neuve = couche(n), vieille = couche(F.couche), ancienIdx = F.couche;
    viderCouche(n);
    F.url[n] = url;
    var r = ((img.naturalWidth || 1) / (img.naturalHeight || 1)) / ((neuve.offsetWidth || window.innerWidth) / (neuve.offsetHeight || window.innerHeight));
    neuve.appendChild(img);
    ajuster(img, neuve, (r > 0.8 && r < 1.25) ? 'remplir' : 'entier');
    if (R.zoomLent) {
      var duree = Math.max(5, R.secondesParPhoto) + 3;
      img.style.webkitTransformOrigin = img.style.transformOrigin = Math.round(20 + Math.random() * 60) + '% ' + Math.round(20 + Math.random() * 60) + '%';
      setTimeout(function () {
        img.style.webkitTransition = '-webkit-transform ' + duree + 's linear';
        img.style.transition = 'transform ' + duree + 's linear';
        img.style.webkitTransform = img.style.transform = 'scale(1.06)';
      }, 60);
    }
    void neuve.offsetWidth;
    ajClasse(neuve, 'visible');
    enClasse(vieille, 'visible');
    F.couche = n;
    var g = F.gen;
    setTimeout(function () { if (g === F.gen && F.couche !== ancienIdx) viderCouche(ancienIdx); }, 2500);
  }

  /* ================================================================
     Messages et petites fenêtres
     ================================================================ */

  function toast(m) {
    var t = $('toast');
    t.innerHTML = esc(m);
    ajClasse(t, 'visible');
    clearTimeout(S.toastT);
    S.toastT = setTimeout(function () { enClasse(t, 'visible'); }, 3800);
  }

  var confirmation = null;
  function demanderConfirmation(texte, bouton, si) {
    confirmation = si;
    S.voile = 'confirmation';
    $('confirmation').innerHTML = '<div class="boite petite"><p>' + esc(texte) + '</p>' +
      '<div class="btn rouge" data-act="conf-oui">' + esc(bouton) + '</div><div class="btn" data-act="conf-non">Annuler</div></div>';
    enClasse($('confirmation'), 'cache');
  }
  function fermerConfirmation(oui) {
    ajClasse($('confirmation'), 'cache');
    S.voile = null;
    var f = confirmation;
    confirmation = null;
    if (oui && f) f();
  }

  /* ================================================================
     Toucher
     ================================================================ */

  var T = { x: 0, y: 0, el: null, bouge: false, fin: 0, ignore: false };

  function cibleAction(n) {
    while (n && n !== document) {
      if (n.getAttribute && n.getAttribute('data-act')) return n;
      n = n.parentNode;
    }
    return null;
  }
  function zoneDefilante(n) {
    while (n && n !== document) {
      if (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'LABEL') return n;
      if (aClasse(n, 'defile') && n.scrollHeight > n.clientHeight + 1) return n;
      n = n.parentNode;
    }
    return null;
  }
  function passifPossible() {
    var ok = false;
    try {
      var o = Object.defineProperty({}, 'passive', { get: function () { ok = true; return true; } });
      window.addEventListener('testpassif', null, o);
      window.removeEventListener('testpassif', null, o);
    } catch (e) {}
    return ok;
  }
  function activite() { S.derniereAction = maintenant(); }

  function brancherToucher() {
    var nonPassif = passifPossible() ? { passive: false } : false;
    document.addEventListener('touchstart', function (e) {
      activite();
      if (S.mode === 'cadre') { sortirCadre(); T.el = null; T.ignore = true; T.fin = maintenant(); return; }
      var t = e.touches[0];
      T.x = t.clientX; T.y = t.clientY; T.bouge = false; T.ignore = false;
      T.el = cibleAction(e.target);
      var z = zoneDefilante(e.target);
      if (z && aClasse(z, 'defile')) {
        if (z.scrollTop <= 0) z.scrollTop = 1;
        else if (z.scrollTop + z.clientHeight >= z.scrollHeight) z.scrollTop = z.scrollHeight - z.clientHeight - 1;
      }
      if (T.el) ajClasse(T.el, 'appui');
    }, nonPassif);
    document.addEventListener('touchmove', function (e) {
      var t = e.touches[0];
      if (Math.abs(t.clientX - T.x) > 12 || Math.abs(t.clientY - T.y) > 12) { T.bouge = true; if (T.el) enClasse(T.el, 'appui'); }
      if (!zoneDefilante(e.target)) e.preventDefault();
    }, nonPassif);
    document.addEventListener('touchend', function (e) {
      T.fin = maintenant();
      if (T.ignore) { T.ignore = false; e.preventDefault(); return; }
      var el = T.el;
      T.el = null;
      if (!el) return;
      enClasse(el, 'appui');
      if (T.bouge) return;
      e.preventDefault();
      action(el);
    }, false);
    document.addEventListener('touchcancel', function () { if (T.el) enClasse(T.el, 'appui'); T.el = null; }, false);

    // Souris (pour l'essayer sur un ordinateur)
    document.addEventListener('mousedown', function () {
      if (maintenant() - T.fin < 800) return;
      activite();
      if (S.mode === 'cadre') { sortirCadre(); T.sourisIgnore = true; }
    }, false);
    document.addEventListener('click', function (e) {
      if (maintenant() - T.fin < 800) return;
      if (T.sourisIgnore) { T.sourisIgnore = false; return; }
      var el = cibleAction(e.target);
      if (el) action(el);
    }, false);
    document.addEventListener('keydown', function (e) {
      activite();
      if (S.mode === 'cadre') { sortirCadre(); return; }
      if (e.keyCode === 13 && e.target && e.target.id === 'q-ville') chercherVille();
    }, false);
  }

  function action(el) {
    var a = el.getAttribute('data-act'), v = el.getAttribute('data-v');
    activite();
    switch (a) {
      case 'page': allerPage(v); break;
      case 'cadre': entrerCadre(false); break;
      case 'chercher': chercherVille(); break;
      case 'ville': choisirVille(v); break;
      case 'reg-duree': case 'reg-apres': case 'reg-debut': case 'reg-fin': changerReglage(a, +v); break;
      case 'reg-zoom': R.zoomLent = !R.zoomLent; sauverReglages(); dessinerPage(); break;
      case 'reg-nuit': R.nuit.actif = !R.nuit.actif; sauverReglages(); dessinerPage(); break;
      case 'retirer':
        demanderConfirmation('Retirer cette photo du cadre ?', 'Retirer', function () {
          retirerPhoto(+v, function () { rafraichirPhotos(); F.majListe = 0; });
        });
        break;
      case 'tout-effacer':
        demanderConfirmation('Retirer les ' + S.photos.length + ' photos du cadre ? Elles restent dans l’app Photos de l’iPad.', 'Tout retirer', function () {
          retirerPhoto('toutes', function () { rafraichirPhotos(); F.majListe = 0; });
        });
        break;
      case 'conf-oui': fermerConfirmation(true); break;
      case 'conf-non': fermerConfirmation(false); break;
      case 'recharger': location.reload(); break;
    }
  }

  /* ================================================================
     Horloge, inactivité, rechargement de nuit
     ================================================================ */

  function tic() {
    var d = new Date(), t = d.getTime(), m = d.getHours() * 60 + d.getMinutes();
    if (m !== S.minute) {
      S.minute = m;
      dessinerTete();
      if (S.mode === 'cadre') majInfoCadre();
      else if (S.page === 'meteo' && S.meteo) $('contenu').innerHTML = pageMeteo();
      verifierRechargement(m);
    }
    var inactif = (t - S.derniereAction) / 1000;
    if (S.mode === 'panneau' && !S.voile && !S.importEnCours) {
      if (S.page === 'reglages' && inactif > 600) allerPage('meteo');
      var apres = num(R.demarrerApresMinutes) || 0;
      if (S.page === 'meteo' && apres > 0 && inactif > apres * 60) entrerCadre(true);
    } else if (S.mode === 'cadre') {
      if (F.auto && estNuit() !== F.nuit) appliquerNuit(estNuit());
      if (F.nuit && t - F.decale > 5 * 60000) decalerNuit();
    }
    if (R.ville && !S.meteoEnCours && t - (S.meteoMaj || 0) > 25 * 60000 && t - (S.meteoTente || 0) > 5 * 60000) chargerMeteo();
  }

  function verifierRechargement(m) {
    if (S.recharge || m !== 210 || maintenant() - S.debut < 3600000) return; // 3 h 30
    S.recharge = true;
    var x = new XMLHttpRequest();
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      if (x.status >= 200 && x.status < 400) location.reload();
      else S.recharge = false;
    };
    try {
      x.open('GET', String(location.href).split('#')[0].split('?')[0] + '?verif=' + maintenant(), true);
      x.send();
    } catch (e) { S.recharge = false; }
  }

  /* ================================================================
     Démarrage
     ================================================================ */

  function squelette() {
    $('app').innerHTML =
      '<div id="tete">' +
        '<div id="horloge" class="horloge"></div>' +
        '<div class="t-sep"></div>' +
        '<div id="t-meteo" class="t-meteo"></div>' +
      '</div>' +
      '<div id="contenu" class="defile"></div>' +
      '<div id="onglets"></div>' +
      '<input id="f-photos" class="fichier" type="file" accept="image/*" multiple>' +
      '<div id="cadre" class="cache">' +
        '<div class="couche" id="cA"></div><div class="couche" id="cB"></div>' +
        '<div class="c-voile"></div>' +
        '<div class="c-info" id="c-info"><div class="c-heure" id="c-heure"></div><div class="c-ligne" id="c-ligne"></div></div>' +
        '<div class="c-msg cache" id="c-msg"></div>' +
      '</div>' +
      '<div id="confirmation" class="voile cache"></div>' +
      '<div id="toast"></div>';
    $('f-photos').addEventListener('change', function () {
      activite();
      var f = this.files;
      if (f && f.length) importer(f);
      this.value = '';
    }, false);
  }

  function demarrer() {
    squelette();
    brancherToucher();
    meteoEnCache();
    S.page = R.ville ? 'meteo' : 'reglages';
    dessinerOnglets();
    dessinerTete();
    dessinerPage();
    rafraichirPhotos();
    chargerMeteo();
    setInterval(tic, 5000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      activite();
      S.minute = -1;
      tic();
      if (R.ville && maintenant() - S.meteoMaj > 10 * 60000) chargerMeteo();
    }, false);
    window.addEventListener('online', function () { if (R.ville) chargerMeteo(); }, false);
    window.addEventListener('orientationchange', function () {
      setTimeout(function () { if (S.mode === 'panneau') dessinerPage(); }, 300);
    }, false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer, false);
  else demarrer();
})();
