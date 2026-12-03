/* Outils partagés : dates, règles, carte tamponnée, historique */
(function (W) {
  'use strict';
  var ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    sms: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    smsInk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'
  };
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function today() { return iso(new Date()); }
  function daysAgo(n) { var d = new Date(); d.setDate(d.getDate() - n); return iso(d); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fmt(s, o) { return parse(s).toLocaleDateString('fr-FR', o || { weekday: 'short', day: 'numeric', month: 'short' }); }
  function fmtLong(s) { return parse(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function addMonths(s, m) { var d = parse(s); d.setMonth(d.getMonth() + m); return iso(d); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pl(n, s, p) { return n + ' ' + (n > 1 ? (p || s + 's') : s); }
  function cout(duree, inv) { return duree * (1 + inv); }
  function desc(e) { return (e.duree === 2 ? 'Journée en falaise' : 'Demi-journée') + (e.inv ? ' · avec ' + pl(e.inv, 'invité') : '') + (e.lieu ? ' · ' + e.lieu : '') + (e.reprise ? ' (reprise de l\'ancien suivi)' : '') + (e.ajout ? ' (ajoutée après coup)' : ''); }
  function court(e) { var p = []; if (e.duree === 2) p.push('journée'); if (e.inv) p.push('+' + e.inv + ' inv.'); return p.join(' '); }
  function cur(c) { return c.cartes[c.cartes.length - 1]; }
  function used(k) { return k.seances.reduce(function (a, e) { return a + (e.n || 1); }, 0); }
  function restant(c) { var k = cur(c); return k ? k.formule - used(k) : 0; }
  function niveau(c) { var r = restant(c); return r <= 0 ? 'vide' : (r <= 2 ? 'bout' : 'ok'); }
  function pillFor(c) { var r = restant(c); if (r <= 0) return '<span class="pill alert">vide</span>'; if (r <= 2) return '<span class="pill warn">plus que ' + r + '</span>'; return ''; }

  function carteHTML(c, opts) {
    opts = opts || {};
    var k = cur(c), r = restant(c), lvl = niveau(c), units = [], mois = opts.validiteMois || 12;
    k.seances.forEach(function (e) { for (var u = 0; u < (e.n || 1); u++) units.push({ e: e, first: u === 0 }); });
    var cases = '';
    for (var i = 0; i < k.formule; i++) {
      var x = units[i];
      if (x) {
        var isNew = opts.pop && x.e.id && x.e.id === opts.pop;
        var lab = x.first ? esc(fmt(x.e.date, { day: 'numeric', month: 'numeric' })) : esc(court(x.e) || '');
        cases += '<div class="case on' + (x.first ? '' : ' cont') + (isNew ? ' pop' : '') + '" title="' + esc(fmt(x.e.date) + ' · ' + desc(x.e)) + '">' + ICON.check + '<span>' + lab + '</span></div>';
      } else cases += '<div class="case' + (i === units.length ? ' next' : '') + '"><span class="n">' + (i + 1) + '</span></div>';
    }
    return '<div class="carte"><div class="carte-head"><div class="who"><p class="eyebrow">Carte ' + k.formule + ' séances</p><h2>' + esc(c.prenom + ' ' + c.nom) + '</h2></div>' +
      '<div class="restant ' + (lvl === 'vide' ? 'alert' : lvl === 'bout' ? 'warn' : '') + '"><b class="num">' + Math.max(0, r) + '</b><span>' + (r > 1 ? 'séances restantes' : 'séance restante') + '</span></div></div>' +
      '<div class="cases">' + cases + '</div>' +
      '<div class="carte-foot"><span>Commencée le ' + esc(fmtLong(k.debut)) + '</span><span>Valable jusqu\'au ' + esc(fmtLong(addMonths(k.debut, mois))) + '</span></div>' +
      '<p class="regle">Demi-journée = 1 case · journée en falaise = 2 cases · chaque invité compte aussi.</p></div>';
  }

  function histHTML(c, opts) {
    opts = opts || {};
    var h = '';
    for (var j = c.cartes.length - 1; j >= 0; j--) {
      var k = c.cartes[j], enCours = j === c.cartes.length - 1;
      h += '<div class="hist-group">' + (enCours ? 'Carte en cours' : 'Carte précédente') + ' · ' + k.formule + ' séances · dès le ' + esc(fmt(k.debut, { day: 'numeric', month: 'short', year: 'numeric' })) + '</div>';
      var items = k.seances.map(function (e, i) {
        var del = opts.retirer && enCours && e.id ? '<button class="del" data-retirer="' + esc(e.id) + '">retirer</button>' : '';
        return { date: e.date, ord: i, html: '<div class="hist-item' + (del ? ' withdel' : '') + '"><span class="k num">−' + (e.n || 1) + '</span><span>' + esc(desc(e)) + '</span><span class="d">' + esc(fmt(e.date)) + '</span>' + del + '</div>' };
      });
      if (opts.sms && c.sms) {
        var fin = j < c.cartes.length - 1 ? c.cartes[j + 1].debut : '9999';
        c.sms.forEach(function (s) {
          if (s.date >= k.debut && s.date < fin && s.type !== 'new')
            items.push({ date: s.date, ord: 99, html: '<div class="hist-item sms"><span class="k">' + ICON.smsInk + '</span><span>SMS « ' + (s.type === 0 ? 'carte vide' : s.type === 'rappel' ? 'rappel de sortie' : s.type === 'annonce' ? 'programme du week-end' : 'plus que ' + s.type) + ' »' + (s.statut ? ' <span class="status">' + esc(s.statut) + '</span>' : '') + '</span><span class="d">' + esc(fmt(s.date)) + '</span></div>' });
        });
      }
      items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.ord - a.ord; });
      h += items.length ? items.map(function (x) { return x.html; }).join('') : '<p class="empty">Pas encore de séance.</p>';
    }
    return h;
  }

  var toastTimer;
  function toast(msg, undo) {
    var bx = document.getElementById('toasts'); var old = bx.querySelector('.toast'); if (old) old.remove();
    var el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status');
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (undo ? '<button type="button">Annuler</button>' : '');
    bx.appendChild(el);
    if (undo) el.querySelector('button').onclick = function () { undo(); el.remove(); };
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.remove(); }, undo ? 8000 : 3500);
  }

  W.VDH = { ICON: ICON, iso: iso, today: today, daysAgo: daysAgo, fmt: fmt, fmtLong: fmtLong, addMonths: addMonths, esc: esc, pl: pl, cout: cout, desc: desc, court: court, cur: cur, used: used, restant: restant, niveau: niveau, pillFor: pillFor, carteHTML: carteHTML, histHTML: histHTML, toast: toast };
})(window);
