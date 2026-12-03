// API de la carte de séances Vue d'en Haut
// Stockage : Netlify Blobs (un seul document JSON, ~50 clients max)
// Variables d'environnement à régler dans Netlify :
//   LUDO_CODE      code secret de l'espace Ludo (obligatoire)
//   BREVO_API_KEY  clé API Brevo pour les SMS (sans elle, les SMS sont seulement notés, pas envoyés)
//   SMS_SENDER     nom d'expéditeur affiché (11 caractères max, défaut VUEDENHAUT)
//   SITE_URL       adresse publique, ex. https://carte.vuedenhaut.fr (pour le lien dans les SMS)
//   VALIDITE_MOIS  durée de validité d'une carte (défaut 12)
import { MAX_CLIENTS, json, err, today, rid, isDate, clean, telIntl, safeEqual, cout, cur, restant, seuil, envoyerSMS, load, save, byId, rappelSortie, extraireLien, sansLien, rdvSortie } from "../lib/core.mjs";

export const config = { path: "/api/*" };

// vue publique d'une carte : jamais le numéro de téléphone
function vuePublique(d, c) {
  const t = today();
  // toutes les prochaines sorties sont visibles par tous les clients (jamais la liste des inscrits)
  const sorties = (d.sorties || []).filter((x) => x.date >= t)
    .sort((a, b) => (a.date + (a.heure || "") < b.date + (b.heure || "") ? -1 : 1)).slice(0, 3)
    .map((so) => ({ date: so.date, heure: so.heure, lieu: so.lieu, ...rdvSortie(so), duree: so.duree, inscrit: (so.clients || []).includes(c.id) }));
  return {
    sorties,
    prenom: c.prenom,
    nom: c.nom,
    restant: restant(c),
    validiteMois: +(process.env.VALIDITE_MOIS || 12),
    cartes: c.cartes.map((k) => ({ formule: k.formule, debut: k.debut, seances: k.seances.map(({ date, duree, inv, n, lieu, ajout }) => ({ date, duree, inv, n, lieu, ajout })) })),
  };
}

/* ---------- routes ---------- */
export default async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = req.method;

  // Carte d'un client (public, par lien secret)
  if (parts[0] === "carte" && parts[1] && method === "GET") {
    const d = await load();
    const c = d.clients.find((x) => x.lien === parts[1]);
    if (!c) return err("Carte introuvable. Vérifiez le lien reçu par SMS.", 404);
    return json(vuePublique(d, c));
  }

  // Tout le reste : espace Ludo, protégé par le code
  if (parts[0] !== "admin") return err("Adresse inconnue.", 404);
  const code = req.headers.get("x-code");
  if (!process.env.LUDO_CODE) return err("Le code de Ludo n'est pas encore réglé sur Netlify (LUDO_CODE).", 500);
  if (!safeEqual(code, process.env.LUDO_CODE)) {
    await new Promise((r) => setTimeout(r, 800));
    return err("Code incorrect.", 401);
  }

  const d = await load();
  const action = parts[1];
  const body = method === "POST" ? await req.json().catch(() => ({})) : {};
  const ok = async (extra = {}) => { await save(d); return json({ data: d, ...extra }); };

  if (action === "data" && method === "GET") return json({ data: d, sms: !!process.env.BREVO_API_KEY, site: process.env.SITE_URL || "" });

  if (action === "export.csv" && method === "GET") {
    const rows = [["Prénom", "Nom", "Portable", "Carte", "Début", "Date", "Durée", "Invités", "Séances décomptées", "Restant carte en cours"]];
    for (const c of d.clients) for (const k of c.cartes) {
      if (!k.seances.length) rows.push([c.prenom, c.nom, c.tel, k.formule, k.debut, "", "", "", "", k === cur(c) ? restant(c) : ""]);
      for (const e of k.seances) rows.push([c.prenom, c.nom, c.tel, k.formule, k.debut, e.date, e.duree === 2 ? "journée" : "demi-journée", e.inv, e.n, k === cur(c) ? restant(c) : ""]);
    }
    const csv = "﻿" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="cartes-seances-${today()}.csv"` } });
  }

  if (method !== "POST") return err("Méthode non prise en charge.", 405);

  if (action === "client") {
    const prenom = clean(body.prenom), nom = clean(body.nom), tel = clean(body.tel, 20);
    const formule = [5, 10].includes(+body.formule) ? +body.formule : 10;
    if (!prenom || !nom) return err("Indiquez le prénom et le nom.");
    if (telIntl(tel).length < 11) return err("Le portable doit avoir 10 chiffres, par exemple 06 12 34 56 78.");
    if (d.clients.length >= MAX_CLIENTS) return err("Limite de 50 clients atteinte.");
    const c = { id: rid(8), lien: rid(12), prenom, nom, tel, smsOk: body.smsOk !== false, cree: today(), cartes: [{ id: rid(6), formule, debut: today(), seances: [] }], sms: [] };
    d.clients.push(c);
    const sms = [await envoyerSMS(c, "new", undefined, d)];
    return ok({ id: c.id, sms: sms.map((s) => ({ ...s, client: c.prenom })) });
  }

  if (action === "modifier") {
    const c = byId(d, body.id); if (!c) return err("Client introuvable.", 404);
    if (body.prenom) c.prenom = clean(body.prenom);
    if (body.nom) c.nom = clean(body.nom);
    if (body.tel) { if (telIntl(body.tel).length < 11) return err("Portable invalide."); c.tel = clean(body.tel, 20); }
    if (typeof body.smsOk === "boolean") c.smsOk = body.smsOk;
    return ok();
  }

  if (action === "supprimer") {
    const i = d.clients.findIndex((c) => c.id === body.id); if (i < 0) return err("Client introuvable.", 404);
    const id = d.clients[i].id;
    d.clients.splice(i, 1);
    for (const so of d.sorties || []) so.clients = (so.clients || []).filter((x) => x !== id);
    return ok();
  }

  if (action === "pointer") {
    const date = isDate(body.date) && body.date <= today() ? body.date : today();
    const duree = +body.duree === 2 ? 2 : 1;
    const items = Array.isArray(body.items) ? body.items : [];
    const faits = [], refus = [], sms = [];
    for (const it of items) {
      const c = byId(d, it.id); if (!c) continue;
      const inv = [0, 1, 2].includes(+it.inv) ? +it.inv : 0;
      const n = cout(duree, inv), r0 = restant(c);
      if (n > r0) { refus.push({ id: c.id, prenom: c.prenom, manque: n - r0 }); continue; }
      const e = { id: rid(8), date, duree, inv, n, pointe: new Date().toISOString() };
      const k = cur(c); k.seances.push(e); k.seances.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      faits.push({ id: c.id, seance: e.id, n });
      const t = seuil(r0, restant(c));
      if (t !== null) { const s = await envoyerSMS(c, t, undefined, d); sms.push({ ...s, client: c.prenom }); }
    }
    return ok({ faits, refus, sms });
  }

  // Ancienne sortie ajoutée à la main (rattrapage) : date passée, décompte comme un pointage.
  // Pas de rappel de sortie (elle est passée) ; alerte « plus que 2 / 1 / 0 » seulement si Ludo coche la case.
  if (action === "ancienne") {
    const c = byId(d, body.id); if (!c) return err("Client introuvable.", 404);
    if (!isDate(body.date) || body.date > today()) return err("Choisissez une date passée.");
    const duree = +body.duree === 2 ? 2 : 1;
    const inv = [0, 1, 2].includes(+body.inv) ? +body.inv : 0;
    const n = Number.isInteger(+body.n) && +body.n >= 1 && +body.n <= 20 ? +body.n : cout(duree, inv);
    const r0 = restant(c);
    if (n > r0) return err(r0 > 0 ? `Il ne reste que ${r0} séance${r0 > 1 ? "s" : ""} sur la carte.` : "La carte est terminée.");
    const e = { id: rid(8), date: body.date, duree, inv, n, ajout: true, pointe: new Date().toISOString() };
    const lieu = clean(body.lieu, 60); if (lieu) e.lieu = lieu;
    const k = cur(c); k.seances.push(e); k.seances.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const sms = [];
    const t = seuil(r0, restant(c));
    if (body.sms === true && t !== null) { const s = await envoyerSMS(c, t, undefined, d); sms.push({ ...s, client: c.prenom }); }
    return ok({ seance: e.id, n, sms });
  }

  if (action === "retirer") {
    const c = byId(d, body.id); if (!c) return err("Client introuvable.", 404);
    const k = cur(c); const i = k.seances.findIndex((e) => e.id === body.seance);
    if (i < 0) return err("Sortie introuvable sur la carte en cours.", 404);
    k.seances.splice(i, 1);
    return ok();
  }

  if (action === "renouveler") {
    const c = byId(d, body.id); if (!c) return err("Client introuvable.", 404);
    const f = [5, 10].includes(+body.formule) ? +body.formule : 10;
    const report = Math.max(0, restant(c));
    c.cartes.push({ id: rid(6), formule: f + report, debut: today(), seances: [] });
    const s = await envoyerSMS(c, "new", undefined, d);
    return ok({ report, sms: [{ ...s, client: c.prenom }] });
  }

  // Import initial depuis le tableur de Ludo (refusé s'il y a déjà des clients, sauf remplacer:true)
  if (action === "import") {
    // par défaut on AJOUTE (sans doublon de portable) ; « remplacer » efface tout (jamais utilisé par l'écran)
    if (d.clients.length && !body.remplacer && !body.ajouter) return err("Il y a déjà des clients. Import refusé pour ne rien écraser.", 409);
    const t9 = (t) => String(t || "").replace(/\D/g, "").slice(-9);
    const deja = new Set(body.remplacer ? [] : d.clients.map((c) => t9(c.tel)));
    const place = MAX_CLIENTS - (body.remplacer ? 0 : d.clients.length);
    const list = (Array.isArray(body.clients) ? body.clients : []).filter((x) => { const k = t9(x.tel); if (k.length < 9 || deja.has(k)) return false; deja.add(k); return true; }).slice(0, Math.max(0, place));
    const nouveaux = list.map((x) => {
      const formule = +x.formule || 10;
      const k = { id: rid(6), formule, debut: isDate(x.debut) ? x.debut : today(), seances: [] };
      for (const e of x.seances || []) {
        const duree = +e.duree === 2 ? 2 : 1, inv = [0, 1, 2].includes(+e.inv) ? +e.inv : 0;
        k.seances.push({ id: rid(8), date: isDate(e.date) ? e.date : k.debut, duree, inv, n: +e.n || cout(duree, inv), reprise: !!e.reprise });
      }
      return { id: rid(8), lien: rid(12), prenom: clean(x.prenom), nom: clean(x.nom), tel: clean(x.tel, 20), smsOk: x.smsOk !== false, cree: today(), cartes: [k], sms: [] };
    });
    d.clients = (body.remplacer ? [] : d.clients).concat(nouveaux);
    return ok({ importes: nouveaux.length, ids: nouveaux.filter((c) => c.smsOk).map((c) => c.id) });
  }

  if (action === "envoyer-liens") {
    // envoie (ou renvoie) le SMS avec le lien de la carte à une liste de clients
    const sms = [];
    for (const id of body.ids || []) { const c = byId(d, id); if (c) sms.push({ ...(await envoyerSMS(c, "new", undefined, d)), client: c.prenom }); }
    return ok({ sms });
  }

  // Pause générale des SMS : { pause: true } coupe tous les envois, { pause: false } les rétablit
  if (action === "sms-pause") {
    d.smsPause = !!body.pause;
    return ok();
  }

  // Sorties prévues (pour le rappel SMS de la veille)
  if (action === "sortie") {
    if (!isDate(body.date)) return err("Choisissez la date de la sortie.");
    d.sorties = d.sorties || [];
    let so = body.id ? d.sorties.find((x) => x.id === body.id) : null;
    if (body.id && !so) return err("Sortie introuvable.", 404);
    if (!so) { so = { id: rid(8), cree: today() }; d.sorties.push(so); }
    if (so.date !== body.date || so.heure !== clean(body.heure, 5)) delete so.rappel;
    so.date = body.date;
    so.heure = /^\d{1,2}:\d{2}$/.test(body.heure || "") ? body.heure : "";
    so.lieu = clean(body.lieu, 60);
    // lien Google Maps : champ dédié, sinon un lien collé dans « Rendez-vous » (jamais tronqué)
    so.maps = extraireLien(body.maps) || extraireLien(body.rdv);
    so.rdv = clean(sansLien(body.rdv), 80);
    so.duree = +body.duree === 2 ? 2 : 1;
    so.clients = (Array.isArray(body.clients) ? body.clients : []).filter((id) => byId(d, id));
    // ménage : on oublie les sorties passées depuis plus de 60 jours
    const limite = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
    d.sorties = d.sorties.filter((x) => x.date >= limite);
    return ok({ id: so.id });
  }
  if (action === "sortie-supprimer") {
    d.sorties = (d.sorties || []).filter((x) => x.id !== body.id);
    return ok();
  }
  if (action === "sortie-rappel") {
    if (d.smsPause) return err("Les SMS sont en pause. Réactivez-les pour envoyer le rappel.", 409);
    const so = (d.sorties || []).find((x) => x.id === body.id); if (!so) return err("Sortie introuvable.", 404);
    const sms = await rappelSortie(d, so);
    return ok({ sms });
  }

  // Annonce : un même SMS à tous les clients qui ont donné leur accord (programme du week-end)
  if (action === "annonce") {
    if (d.smsPause) return err("Les SMS sont en pause. Réactivez-les pour envoyer l'annonce.", 409);
    const texte = String(body.texte || "").trim().slice(0, 459);
    if (texte.length < 10) return err("Écrivez le message à envoyer.");
    const sms = [];
    for (const c of d.clients) { if (c.smsOk && c.tel) sms.push({ ...(await envoyerSMS(c, "annonce", texte, d)), client: c.prenom }); }
    d.annonces = (d.annonces || []).concat([{ date: today(), texte, n: sms.length }]).slice(-20);
    return ok({ sms });
  }

  return err("Action inconnue.", 404);
};
