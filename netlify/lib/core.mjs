// Fonctions partagées : règles, SMS, stockage
import { getStore } from "@netlify/blobs";

const MAX_CLIENTS = 50;
const KEY = "data";

/* ---------- outils ---------- */
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const err = (msg, status = 400) => json({ erreur: msg }, status);
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }); // AAAA-MM-JJ
const rid = (n = 10) => {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map((x) => a[x % a.length]).join("");
};
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clean = (s, max = 60) => String(s ?? "").trim().slice(0, max);
function telIntl(tel) {
  let d = String(tel).replace(/\D/g, "");
  if (d.startsWith("0033")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = "33" + d.slice(1);
  return d;
}
function safeEqual(a, b) {
  a = String(a ?? ""); b = String(b ?? "");
  let r = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0;
}

/* ---------- règles de décompte ----------
   demi-journée = 1 séance, journée en falaise = 2 ; chaque invité décompte aussi
   décompte = durée × (1 + invités) */
const cout = (duree, inv) => duree * (1 + inv);
const cur = (c) => c.cartes[c.cartes.length - 1];
const used = (k) => k.seances.reduce((a, e) => a + e.n, 0);
const restant = (c) => { const k = cur(c); return k ? k.formule - used(k) : 0; };
// seuil d'alerte franchi : un seul SMS, le plus bas atteint
function seuil(r0, r1) { for (const t of [0, 1, 2]) if (r1 <= t && r0 > t) return t; return null; }

/* ---------- SMS ---------- */
function lien(c) { return (process.env.SITE_URL || "").replace(/\/$/, "") + "/carte/" + c.lien; }
function smsTexte(c, type) {
  const k = cur(c), L = lien(c);
  if (type === "new") return `Vue d'en Haut : bonjour ${c.prenom}, votre carte de ${k.formule} séances d'escalade est prête. Suivez vos séances ici : ${L}`;
  if (type === 2) return `Vue d'en Haut : bonjour ${c.prenom}, il vous reste 2 séances sur votre carte. Pensez à la renouveler auprès de Ludo. ${L}`;
  if (type === 1) return `Vue d'en Haut : ${c.prenom}, plus qu'1 séance sur votre carte ! Pour en reprendre une, voyez Ludo au prochain cours. ${L}`;
  return `Vue d'en Haut : ${c.prenom}, votre carte de ${k.formule} séances est terminée. Merci ! Ludo vous propose une nouvelle carte au prochain cours. ${L}`;
}
async function envoyerSMS(c, type, texte, d) {
  const s = { date: today(), type, texte: texte || smsTexte(c, type), statut: "simulé" };
  if (!c.smsOk) { s.statut = "non envoyé (pas d'accord SMS)"; c.sms.push(s); return s; }
  // pause générale des SMS (bouton de l'espace Ludo) : rien ne part, mais on le note dans l'historique
  if (d && d.smsPause) { s.statut = "non envoyé (SMS en pause)"; c.sms.push(s); return s; }
  const key = process.env.BREVO_API_KEY;
  if (key) {
    try {
      const r = await fetch(process.env.BREVO_SMS_URL || "https://api.brevo.com/v3/transactionalSMS/sms", {
        method: "POST",
        headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          sender: (process.env.SMS_SENDER || "VUEDENHAUT").slice(0, 11),
          recipient: telIntl(c.tel),
          content: s.texte,
          type: "transactional",
        }),
      });
      s.statut = r.ok ? "envoyé" : "échec (" + r.status + ")";
    } catch (e) { s.statut = "échec (réseau)"; }
  }
  c.sms.push(s);
  return s;
}

/* ---------- stockage ---------- */
const store = () => getStore({ name: "carte-seances", consistency: "strong" });
async function load() { return (await store().get(KEY, { type: "json" })) || { clients: [] }; }
async function save(d) { d.maj = new Date().toISOString(); await store().setJSON(KEY, d); }
const byId = (d, id) => d.clients.find((c) => c.id === id);

/* ---------- sorties et rappels ---------- */
// demain (date de Paris) au format AAAA-MM-JJ
function demain() { const d = new Date(today() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
function jourFR(iso) { return new Date(iso + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }); }
function heureFR(h) { const m = /^(\d{1,2}):(\d{2})$/.exec(h || ""); return m ? +m[1] + "h" + (m[2] === "00" ? "" : m[2]) : ""; }
// Lien Google Maps (ou tout lien web) collé par Ludo : on le garde tel quel.
// Accepte aussi un lien collé dans le champ « Rendez-vous » (anciennes sorties).
const URL_RE = /https?:\/\/[^\s<>"]+/i;
function extraireLien(s) { const m = URL_RE.exec(String(s ?? "")); return m ? m[0].replace(/[.,;)]+$/, "").slice(0, 500) : ""; }
function sansLien(s) { return String(s ?? "").replace(URL_RE, " ").replace(/\s+/g, " ").replace(/^[\s:,.–-]+|[\s:,–-]+$/g, "").trim(); }
// lien et texte du rendez-vous d'une sortie (compatible avec les sorties déjà enregistrées)
function rdvSortie(so) { return { maps: so.maps || extraireLien(so.rdv), rdv: sansLien(so.rdv) }; }
function texteRappel(c, so) {
  const { maps, rdv } = rdvSortie(so);
  return `Vue d'en Haut : bonjour ${c.prenom}, rappel de votre sortie escalade ${so.date === demain() ? "demain" : jourFR(so.date)}${so.heure ? " à " + heureFR(so.heure) : ""}${so.lieu ? ", " + so.lieu : ""}.${rdv ? " RDV : " + rdv + "." : ""}${maps ? " Itinéraire : " + maps : ""} À bientôt ! Ludo`;
}
// envoie le rappel d'une sortie à tous ses clients ; renvoie la liste des SMS
async function rappelSortie(d, so) {
  const out = [];
  if (d.smsPause) return out; // SMS en pause : rien n'est envoyé et la sortie n'est pas marquée « rappelée »
  for (const id of so.clients || []) {
    const c = d.clients.find((x) => x.id === id); if (!c) continue;
    const s = await envoyerSMS(c, "rappel", texteRappel(c, so), d);
    out.push({ ...s, client: c.prenom });
  }
  so.rappel = new Date().toISOString();
  return out;
}

export { MAX_CLIENTS, KEY, json, err, today, rid, isDate, clean, telIntl, safeEqual, cout, cur, used, restant, seuil, lien, smsTexte, envoyerSMS, store, load, save, byId, demain, jourFR, texteRappel, rappelSortie, extraireLien, sansLien, rdvSortie };
