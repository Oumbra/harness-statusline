// Modifications de fichiers de configuration : jamais d'écrasement de ce qui appartient à l'utilisateur.
// Chaque modification est notée dans `releve`, que la désinstallation rejoue à l'envers (voir registre.mjs).
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const MARQUE = "harness-statusline";
const DEBUT = `<!-- >>> ${MARQUE} >>> -->`;
const FIN = `<!-- <<< ${MARQUE} <<< -->`;

/** Ce que l'installation en cours a fait : opérations sur les fichiers et dossiers créés. */
export const releve = { operations: [], dossiers: [] };

const estANous = (texte) => texte.includes(MARQUE);
export const lire = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
export const empreinte = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
export const copieDe = (f) => `${f}.avant-${MARQUE}`;

export function creerDossier(dossier) {
	if (existsSync(dossier)) return;
	creerDossier(dirname(dossier));
	mkdirSync(dossier);
	releve.dossiers.push(dossier);
}

/** Modifie un fichier de l'utilisateur, avec une copie de l'original à la première modification. */
function modifier(fichier, contenu, operation) {
	const cree = !existsSync(fichier);
	let copie = false;
	if (cree) creerDossier(dirname(fichier));
	else if (lire(fichier) !== contenu && !existsSync(copieDe(fichier))) {
		copyFileSync(fichier, copieDe(fichier));
		copie = true;
	}
	if (cree || lire(fichier) !== contenu) writeFileSync(fichier, contenu);
	releve.operations.push({ ...operation, fichier, cree, copie });
}

/** Fichier entièrement géré par ce projet. */
export function deposer(fichier, contenu) {
	if (existsSync(fichier) && !estANous(lire(fichier))) throw new Error(`${fichier} existe déjà et n'est pas à nous`);
	creerDossier(dirname(fichier));
	writeFileSync(fichier, contenu);
	releve.operations.push({ type: "depot", fichier, empreinte: empreinte(fichier) });
}

function lireJson(fichier) {
	const texte = lire(fichier).replace(/^\uFEFF/, "");
	if (!texte.trim()) return { donnees: {}, retrait: 2 };
	let donnees;
	try {
		donnees = JSON.parse(texte);
	} catch {
		throw new Error(`${fichier} n'est pas du JSON strict (commentaires ?) : à modifier à la main, voir README.md`);
	}
	if (donnees === null || typeof donnees !== "object" || Array.isArray(donnees)) throw new Error(`${fichier} ne contient pas un objet JSON`);
	return { donnees, retrait: texte.match(/^([ \t]+)"/m)?.[1] ?? 2 };
}

const texteJson = (donnees, retrait) => `${JSON.stringify(donnees, null, retrait)}\n`;
const commandeANous = (valeur) => typeof valeur?.command === "string" && estANous(valeur.command);

/**
 * Réglage `cle` (« statusLine » ou « ui.statusLine ») d'un fichier JSON. La valeur remplacée est notée, pour être
 * rendue à la désinstallation. `ancien` : valeur à rendre à la place de celle qui est trouvée.
 */
export function reglageJson(fichier, cle, valeur, ancien) {
	const { donnees, retrait } = lireJson(fichier);
	const [nom, parent] = cle.split(".").reverse();
	const parentCree = parent !== undefined && !(parent in donnees);
	const cible = parent === undefined ? donnees : (donnees[parent] ??= {});
	if (typeof cible !== "object") throw new Error(`${fichier} : « ${parent} » n'est pas un objet`);
	const precedent = commandeANous(cible[nom]) ? {} : { precedent: ancien !== undefined ? ancien : (cible[nom] ?? null) };
	cible[nom] = valeur;
	modifier(fichier, texteJson(donnees, retrait), { type: "json", cle, parentCree, ...precedent });
}

function sansReglage({ fichier, cle, precedent, parentCree }) {
	const { donnees, retrait } = lireJson(fichier);
	const [nom, parent] = cle.split(".").reverse();
	const cible = parent === undefined ? donnees : donnees[parent];
	if (!commandeANous(cible?.[nom])) return lire(fichier); // changé par l'utilisateur depuis
	if (precedent) cible[nom] = precedent;
	else delete cible[nom];
	if (parentCree && !Object.keys(cible).length) delete donnees[parent];
	return texteJson(donnees, retrait);
}

function sansBloc(texte) {
	const debut = texte.indexOf(DEBUT);
	const fin = texte.indexOf(FIN);
	return debut >= 0 && fin > debut ? texte.slice(0, debut) + texte.slice(fin + FIN.length).replace(/^\r?\n/, "") : texte;
}

/** Bloc balisé dans un fichier Markdown. */
export function bloc(fichier, contenu) {
	const sans = sansBloc(lire(fichier));
	const base = sans && !sans.endsWith("\n") ? `${sans}\n` : sans;
	modifier(fichier, `${base}${DEBUT}\n${contenu.trim()}\n${FIN}\n`, { type: "bloc" });
}

// Codex réécrit config.toml et déplace les commentaires : pas de balises, on reconnaît nos lignes à leur contenu.
const ENTETE = /^\s*\[/;
const TUI = /^\s*\[\s*tui\s*\]\s*(#.*)?$/;
const FOURNISSEUR = /^\s*status_line_provider\s*=/;
const SERVEUR = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*["']?${MARQUE}["']?\\s*[.\\]]`);

/** Bornes [début, fin[ des lignes de la section [tui], sans son en-tête ; null si absente. */
function sectionTui(lignes) {
	const entete = lignes.findIndex((l) => TUI.test(l));
	if (entete < 0) return null;
	const suivante = lignes.findIndex((l, i) => i > entete && ENTETE.test(l));
	return [entete + 1, suivante < 0 ? lignes.length : suivante];
}

function sansServeur(texte) {
	const lignes = texte.split("\n");
	for (let i; (i = lignes.findIndex((l) => SERVEUR.test(l))) >= 0; ) {
		let fin = i + 1;
		while (fin < lignes.length && lignes[fin].trim() && !ENTETE.test(lignes[fin]) && !/^\s*#/.test(lignes[fin])) fin++;
		const debut = i > 0 && !lignes[i - 1].trim() ? i - 1 : i; // ligne vide ajoutée avant l'en-tête
		lignes.splice(debut, fin - debut);
	}
	return lignes;
}

function sansCodex(texte, { precedent, tuiCree }) {
	const lignes = sansServeur(texte);
	const bornes = sectionTui(lignes);
	if (bornes) {
		const i = lignes.findIndex((l, n) => n >= bornes[0] && n < bornes[1] && FOURNISSEUR.test(l) && estANous(l));
		if (i >= 0) {
			lignes.splice(i, 1, ...(precedent ? [precedent] : []));
			const [debut, fin] = sectionTui(lignes);
			if (tuiCree && !lignes.slice(debut, fin).some((l) => l.trim())) {
				const avant = debut >= 2 && !lignes[debut - 2].trim() ? debut - 2 : debut - 1;
				lignes.splice(avant, debut - avant);
			}
		}
	}
	return lignes.join("\n");
}

/** Déclare dans config.toml de Codex notre serveur MCP et le choisit comme status line. */
export function configCodex(fichier, serveur) {
	const lignes = sansServeur(lire(fichier));
	const racine = lignes.slice(0, Math.max(0, lignes.findIndex((l) => ENTETE.test(l))) || lignes.length);
	if (racine.some((l) => /^\s*(tui|mcp_servers)\s*[.=]/.test(l)) || lignes.some((l) => /^\s*\[\s*tui\s*\.\s*status_line_provider/.test(l)))
		throw new Error(`${fichier} : « tui » ou « mcp_servers » dans un format non géré, à modifier à la main, voir README.md`);

	const choix = `status_line_provider = { server = "${MARQUE}", tool = "statusline" }`;
	const operation = { type: "codex", tuiCree: false };
	const bornes = sectionTui(lignes);
	if (bornes) {
		const i = lignes.findIndex((l, n) => n >= bornes[0] && n < bornes[1] && FOURNISSEUR.test(l));
		if (i < 0 || !estANous(lignes[i])) operation.precedent = i >= 0 ? lignes[i] : null;
		lignes.splice(i >= 0 ? i : bornes[0], i >= 0 ? 1 : 0, choix);
	}
	const ajouter = (...ajout) => {
		while (lignes.length && !lignes.at(-1).trim()) lignes.pop();
		if (lignes.length) lignes.push("");
		lignes.push(...ajout, "");
	};
	if (!bornes) {
		operation.tuiCree = true;
		operation.precedent = null;
		ajouter("[tui]", choix);
	}
	ajouter(`[mcp_servers.${MARQUE}]`, `command = ${JSON.stringify(serveur[0])}`, `args = ${JSON.stringify(serveur.slice(1))}`);
	modifier(fichier, lignes.join("\n"), operation);
}

/** Contenu du fichier une fois notre ajout retiré ; le reste est inchangé. */
export function sansNous(operation) {
	const texte = lire(operation.fichier);
	if (operation.type === "bloc") return sansBloc(texte);
	if (operation.type === "codex") return sansCodex(texte, operation);
	return sansReglage(operation);
}
