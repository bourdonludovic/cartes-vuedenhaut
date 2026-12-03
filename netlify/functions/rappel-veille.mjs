// Rappel automatique : chaque soir, SMS aux clients inscrits à une sortie le lendemain.
// Netlify lance cette fonction tout seul (horaire en UTC : 17 h UTC = 18 h à Paris l'hiver, 19 h l'été).
import { load, save, demain, rappelSortie } from "../lib/core.mjs";

export const config = { schedule: "0 17 * * *" };

export default async () => {
  const d = await load();
  if (d.smsPause) return new Response("SMS en pause : aucun rappel envoyé");
  const cible = demain();
  let n = 0;
  for (const so of d.sorties || []) {
    if (so.date === cible && !so.rappel && (so.clients || []).length) { n += (await rappelSortie(d, so)).length; }
  }
  if (n) await save(d);
  return new Response(`rappels envoyés : ${n}`);
};
