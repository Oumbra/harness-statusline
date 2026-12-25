#!/usr/bin/env node
// Installe la status line dans les harnais choisis. Aucune dépendance.
// Retrait : uninstall.mjs.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ajouterInstructions, detecter, HARNAIS } from "./src/harnais.mjs";
import { installerMoteur, noter } from "./src/registre.mjs";
import { arreter, choisir } from "./src/saisie.mjs";

const RACINE = dirname(fileURLToPath(import.meta.url));
const AIDE = `Usage : install.sh | install.cmd [options]

Sans option : détecte les harnais présents et demande lesquels équiper.
  --all                équipe tous les harnais détectés, sans question
  --harness a,b        équipe ces harnais, même non détectés
  --with-instructions  demande aussi à l'agent de déclarer ses traitements longs (commande progress)
  --list               affiche les harnais et leur détection
  --help               affiche ce texte

Pour retirer : uninstall.sh | uninstall.cmd

Harnais : ${HARNAIS.filter((h) => !h.impossible).map((h) => h.id).join(", ")}`;

const args = process.argv.slice(2);
const options = { all: false, harness: null, list: false, instructions: false };
while (args.length) {
	const a = args.shift();
	if (a === "--help" || a === "-h") {
		console.log(AIDE);
		process.exit(0);
	} else if (a === "--harness") options.harness = (args.shift() ?? "").split(",").filter(Boolean);
	else if (a === "--with-instructions") options.instructions = true;
	else if (a === "--all" || a === "--list") options[a.slice(2)] = true;
	else arreter(`Option inconnue : ${a}\n\n${AIDE}`);
}

const etats = HARNAIS.map((h) => ({ ...h, raison: detecter(h) }));
if (options.list) {
	for (const h of etats) console.log(`${h.id.padEnd(10)} ${h.raison ?? "non détecté"}${h.impossible ? ` ; non pris en charge : ${h.impossible}` : ""}`);
	process.exit(0);
}

let choisis;
const detectes = etats.filter((h) => h.raison && !h.impossible);
if (options.harness) {
	const inconnus = options.harness.filter((id) => !etats.some((h) => h.id === id));
	if (inconnus.length || !options.harness.length) arreter(`Harnais inconnu : ${inconnus.join(", ") || "(vide)"}\n\n${AIDE}`);
	choisis = etats.filter((h) => options.harness.includes(h.id));
	const refuses = choisis.filter((h) => h.impossible);
	if (refuses.length) arreter(refuses.map((h) => `${h.nom} : non pris en charge. ${h.impossible}.`).join("\n"));
} else if (!detectes.length) arreter("Aucun harnais détecté. Pour forcer : --harness <nom>.");
else if (options.all) choisis = detectes;
else if (!process.stdin.isTTY) arreter("Pas de terminal interactif : utiliser --all ou --harness.");
else choisis = await choisir("Harnais détectés", detectes.map((h) => ({ ...h, detail: h.raison })), "Équiper");
if (!choisis.length) process.exit(0);

installerMoteur(RACINE);
console.log();
if (!options.harness) for (const h of etats) if (h.raison && h.impossible) console.log(`  ${h.nom} : ignoré. ${h.impossible}.`);
let echecs = 0;
for (const h of choisis) {
	try {
		h.installer();
		if (options.instructions) ajouterInstructions(h);
		console.log(`  ${h.nom} : installé`);
		if (h.note) console.log(`    À savoir : ${h.note}.`);
	} catch (erreur) {
		echecs++;
		console.error(`  ${h.nom} : échec. ${erreur.message}`);
	} finally {
		noter(h.id); // même après un échec : ce qui a été fait doit pouvoir être retiré
	}
}
console.log("\nRedémarrer les sessions ouvertes.");
process.exit(echecs ? 1 : 0);
