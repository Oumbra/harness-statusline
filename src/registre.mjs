// Registre de ce qui a été installé (~/.harness-statusline/installation.json). La désinstallation ne touche qu'à ce
// qui y figure : ni détection, ni recherche de fichiers.
import { copyFileSync, existsSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copieDe, creerDossier, empreinte, lire, releve, sansNous } from "./fichiers.mjs";
import { DESTINATION } from "./harnais.mjs";

const REGISTRE = join(DESTINATION, "installation.json");
const MOTEUR = "moteur"; // scripts communs à tous les harnais
const SCRIPTS = ["statusline.mjs", "rendu.mjs", "progress.mjs"];

export function lireRegistre() {
	return existsSync(REGISTRE) ? JSON.parse(lire(REGISTRE)) : { harnais: {}, dossiers: [] };
}

const ecrireRegistre = (registre) => writeFileSync(REGISTRE, `${JSON.stringify(registre, null, 2)}\n`);

/** Une réinstallation trouve le fichier déjà modifié : les informations de la première fois restent les bonnes. */
function fusionner(avant, apres) {
	const fusion = { ...avant, ...apres };
	for (const c of ["cree", "copie", "parentCree", "tuiCree"]) if (avant[c]) fusion[c] = true;
	return fusion;
}

/** Ajoute au registre ce qui vient d'être fait pour ce harnais. */
export function noter(id) {
	const registre = lireRegistre();
	const connues = new Map((registre.harnais[id] ?? []).map((o) => [o.fichier, o]));
	for (const o of releve.operations) connues.set(o.fichier, connues.has(o.fichier) ? fusionner(connues.get(o.fichier), o) : o);
	if (connues.size) registre.harnais[id] = [...connues.values()];
	registre.dossiers = [...new Set([...registre.dossiers, ...releve.dossiers])];
	releve.operations = [];
	releve.dossiers = [];
	ecrireRegistre(registre);
}

export function installerMoteur(racine) {
	creerDossier(DESTINATION);
	for (const nom of SCRIPTS) {
		const cible = join(DESTINATION, nom);
		copyFileSync(join(racine, "src", nom), cible);
		releve.operations.push({ type: "depot", fichier: cible, empreinte: empreinte(cible) });
	}
	noter(MOTEUR);
}

/** Annule une opération. Renvoie un message si quelque chose est laissé en place. */
function annuler(operation) {
	const { type, fichier, cree, copie } = operation;
	if (type === "depot") {
		if (!existsSync(fichier)) return null;
		if (empreinte(fichier) !== operation.empreinte) return `${fichier} : modifié depuis l'installation, laissé en place`;
		rmSync(fichier);
		return null;
	}
	if (existsSync(fichier)) {
		const reste = sansNous(operation);
		if (cree && ["", "{}"].includes(reste.trim())) rmSync(fichier);
		else if (reste !== lire(fichier)) writeFileSync(fichier, reste);
	}
	if (copie) rmSync(copieDe(fichier), { force: true });
	return null;
}

/** Supprime les dossiers créés par l'installation, s'ils sont vides. */
function supprimerDossiers(registre) {
	registre.dossiers = registre.dossiers
		.sort((a, b) => b.length - a.length)
		.filter((d) => {
			if (!existsSync(d)) return false;
			if (readdirSync(d).length) return true;
			rmdirSync(d);
			return false;
		});
}

/** Retire un harnais. Lève une erreur, registre intact, si un fichier ne peut pas être traité. */
export function desinstaller(id) {
	const registre = lireRegistre();
	const messages = registre.harnais[id].map(annuler).filter(Boolean);
	delete registre.harnais[id];
	supprimerDossiers(registre);
	ecrireRegistre(registre);
	return messages;
}

export const harnaisInstalles = () => Object.keys(lireRegistre().harnais).filter((id) => id !== MOTEUR);

/** Retire les scripts, les barres en cours et le cache, une fois le dernier harnais retiré. */
export function desinstallerMoteur() {
	const registre = lireRegistre();
	const messages = (registre.harnais[MOTEUR] ?? []).map(annuler).filter(Boolean);
	for (const dossier of ["jobs", "cache"]) rmSync(join(DESTINATION, dossier), { recursive: true, force: true });
	rmSync(REGISTRE);
	supprimerDossiers(registre);
	if (existsSync(DESTINATION)) messages.push(`${DESTINATION} : contient des fichiers ajoutés ou modifiés, laissé en place`);
	return messages;
}
