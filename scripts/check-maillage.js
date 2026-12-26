#!/usr/bin/env node
// Garde-fou maillage interne : empeche qu'une page listee dans sitemap.xml
// redevienne non-crawlable par Google. Pour chaque page du sitemap, verifie :
//   1) le fichier existe,
//   2) aucune balise <meta name="robots" ... noindex> ne la bloque,
//   3) elle recoit au moins UN lien interne entrant depuis une AUTRE page
//      (pas d'orpheline — sans lien entrant, Google finit par ne plus la
//      decouvrir / crawler).
// Contexte : audit SEO du 2026-12-26 (6 pages sous-maillees, aucune liee
// depuis l'accueil). Ce check bloque le CI (job lint, dont depend deploy)
// avant mise en ligne si une page du sitemap devient orpheline ou noindex.
"use strict";
const fs = require("fs");
const { parse } = require("node-html-parser");

const fichiers = process.argv.slice(2);
if (fichiers.length === 0) {
  console.error("Usage: check-maillage.js <fichier.html> [...]");
  process.exit(2);
}

// 1) Pages attendues = pages .html locales listees dans sitemap.xml.
const sitemap = fs.readFileSync("sitemap.xml", "utf8");
const pagesSitemap = new Set();
for (const m of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const base = m[1].trim()
      .replace(/[#?].*$/, "")
      .replace(/^https?:\/\/[^/]+\//, "")
      .replace(/\/$/, "");
  if (base.endsWith(".html")) pagesSitemap.add(base);
}

// Normalise un href vers un nom de page locale, ou null si externe/ancre.
function pageCible(href) {
  href = (href || "").trim();
  if (!href || href.startsWith("#") || href.startsWith("mailto:") ||
      href.startsWith("tel:") || href.startsWith("javascript:")) return null;
  if (/^https?:\/\//i.test(href) && !/dzdiaspora\.online/i.test(href)) return null;
  const base = href
      .replace(/^https?:\/\/[^/]+\//, "")
      .replace(/^\.?\//, "")
      .replace(/[#?].*$/, "");
  return base.endsWith(".html") ? base : null;
}

// 2) Parcours de toutes les pages fournies : liens entrants + pages noindex.
const entrants = new Map(); // page cible -> Set(pages sources distinctes)
const enNoindex = new Set();
for (const f of fichiers) {
  const nom = f.replace(/^.*\//, "");
  const root = parse(fs.readFileSync(f, "utf8"));
  for (const meta of root.querySelectorAll("meta")) {
    const name = (meta.getAttribute("name") || "").toLowerCase();
    if (name === "robots" && /noindex/i.test(meta.getAttribute("content") || "")) {
      enNoindex.add(nom);
    }
  }
  for (const a of root.querySelectorAll("a")) {
    const cible = pageCible(a.getAttribute("href"));
    if (!cible || cible === nom) continue; // ignore liens externes et auto-liens
    if (!entrants.has(cible)) entrants.set(cible, new Set());
    entrants.get(cible).add(nom);
  }
}

// 3) Verdict sur les seules pages du sitemap.
let problemes = 0;
for (const page of [...pagesSitemap].sort()) {
  if (!fs.existsSync(page)) {
    console.error(`${page}: listee dans sitemap.xml mais le fichier est absent.`);
    problemes++;
    continue;
  }
  if (enNoindex.has(page)) {
    console.error(`${page}: dans sitemap.xml mais porte <meta robots noindex> (contradiction).`);
    problemes++;
  }
  const n = (entrants.get(page) || new Set()).size;
  if (n === 0) {
    console.error(`${page}: page orpheline — aucun lien interne entrant. Ajoutez un lien depuis l'accueil ou une page pertinente.`);
    problemes++;
  }
}

if (problemes > 0) {
  console.error(`\n${problemes} probleme(s) de maillage trouve(s).`);
  process.exit(1);
}
console.log(`Maillage OK : ${pagesSitemap.size} page(s) du sitemap, toutes presentes, indexables et liees.`);
