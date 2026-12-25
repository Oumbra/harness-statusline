// Cœur commun à tous les harnais : ce qu'affiche la status line, et dans quel ordre. Aucune dépendance.
// Une ligne est une liste de fragments { texte, couleur, gras, italique } ; chaque harnais les affiche à sa façon.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Teintes RGB fixes (palette Campbell de Windows Terminal) : les codes ANSI de base changeraient selon le thème.
// Second élément : teinte la plus proche parmi 256, pour Terminal.app (macOS) qui n'affiche pas toujours le RGB.
const COULEURS = {
	magenta: ["#881798", 90],
	cyan: ["#61d6d6", 80],
	vert: ["#13a10e", 34],
	jaune: ["#c19c00", 178],
	rouge: ["#e74856", 203],
	orange: ["#d78700", 172],
	gris: ["#4b4b47", 238],
};
export const hexa = (couleur) => COULEURS[couleur][0];

const uni = (texte) => ({ texte });
const nombre = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

function pourcentage(libelle, valeur) {
	const p = Math.trunc(valeur);
	return [uni(`${libelle}: `), { texte: `${p}%`, couleur: p >= 90 ? "rouge" : p >= 70 ? "jaune" : "vert" }];
}

/** « 2 h 13 min » ou « 45 min » ; null si l'instant (epoch, en secondes) est passé. */
function restant(epoch, maintenant) {
	const s = Math.trunc(epoch) - maintenant;
	if (s <= 0) return null;
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}

/**
 * Éléments de la ligne principale, chacun étant une liste de fragments. Un élément sans donnée est absent.
 * `etat` : { branche, modele, effort, contexte, session: { utilise, reset }, semaine, fable, caveman }
 */
export function elements(etat, maintenant = Math.floor(Date.now() / 1000)) {
	const liste = [];
	if (etat.branche) liste.push([{ texte: etat.branche, couleur: "magenta" }]);
	if (etat.modele) {
		// Certains harnais mettent déjà l'effort dans le nom du modèle.
		const effort = etat.effort && !etat.modele.endsWith(`(${etat.effort})`) ? ` (${etat.effort})` : "";
		liste.push([{ texte: etat.modele + effort, couleur: "cyan" }]);
	}
	if (nombre(etat.contexte) !== null) liste.push(pourcentage("Context", nombre(etat.contexte)));
	if (nombre(etat.session?.utilise) !== null) {
		const element = pourcentage("Session", nombre(etat.session.utilise));
		const duree = nombre(etat.session.reset) !== null && restant(nombre(etat.session.reset), maintenant);
		if (duree) element.push(uni(" - "), { texte: duree, couleur: "gris", italique: true });
		liste.push(element);
	}
	if (nombre(etat.semaine) !== null) liste.push(pourcentage("Week", nombre(etat.semaine)));
	if (nombre(etat.fable) >= 1) liste.push(pourcentage("Fable", nombre(etat.fable)));
	if (etat.caveman) liste.push([{ texte: `Caveman: ${etat.caveman[0].toUpperCase()}${etat.caveman.slice(1)}`, couleur: "orange" }]);
	return liste;
}

/** Réunit des éléments en une ligne, séparés par « · ». */
export const joindre = (liste) => liste.flatMap((element, i) => (i ? [uni(" · "), ...element] : element));

/**
 * Répartit les fenêtres de quota d'un abonnement entre « Session » (5 h) et « Week » (7 j), selon leur durée.
 * `fenetres` : [{ utilise, minutes, reset }]. Un modèle local n'a pas de quota : `local` donne un résultat vide.
 */
export function quotas(fenetres, local = false) {
	const etat = {};
	for (const f of local ? [] : fenetres) {
		if (!f || nombre(f.utilise) === null) continue;
		if (f.minutes <= 24 * 60) etat.session ??= { utilise: f.utilise, reset: f.reset };
		else if (f.minutes <= 8 * 24 * 60) etat.semaine ??= f.utilise;
	}
	return etat;
}

/** Vrai si l'adresse d'un fournisseur désigne cette machine ou le réseau local. */
export function estLocal(url) {
	let hote;
	try {
		hote = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
	} catch {
		return false;
	}
	return (
		(/^[\d.]+$/.test(hote) && /^(0|10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(hote)) ||
		/^(::1?|f[cd][0-9a-f]{2}:.*|fe80:.*)$/.test(hote) ||
		/\.(localhost|local|lan|internal|home\.arpa)$/.test(hote) ||
		!/[.:]/.test(hote)
	);
}

/** Branche git du dossier, lue dans HEAD sans lancer git. « .git » est un fichier dans un worktree ou un sous-module. */
export function brancheGit(dossier) {
	if (!dossier) return null;
	try {
		for (let d = resolve(dossier); ; d = dirname(d)) {
			let git = join(d, ".git");
			if (existsSync(git)) {
				if (statSync(git).isFile()) git = resolve(d, readFileSync(git, "utf8").trim().replace(/^gitdir:\s*/, ""));
				const tete = readFileSync(join(git, "HEAD"), "utf8").trim();
				return tete.startsWith("ref: refs/heads/") ? tete.slice(16) : "HEAD";
			}
			if (dirname(d) === d) return null;
		}
	} catch {
		return null;
	}
}

/** Fragments vers texte ANSI. */
export function ansi(ligne, env = process.env) {
	const palette = env.TERM_PROGRAM === "Apple_Terminal" && env.COLORTERM !== "truecolor";
	return ligne
		.map(({ texte, couleur, gras, italique }) => {
			const codes = [];
			if (gras) codes.push(1);
			if (italique) codes.push(3);
			if (couleur) {
				const [hex, indice] = COULEURS[couleur];
				codes.push(palette ? `38;5;${indice}` : `38;2;${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(";")}`);
			}
			return codes.length ? `\x1b[${codes.join(";")}m${texte}\x1b[0m` : texte;
		})
		.join("");
}
