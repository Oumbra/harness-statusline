// progress : barres de progression des traitements de fond, affichées par la status line de tous les harnais.
//
//   node progress.mjs start <id> <total> [--label TEXTE] [--log FICHIER [--pattern REGEX]] [--glob MOTIF]
//       Déclare un traitement de <total> éléments, rattaché au dossier courant (le projet de la session).
//       L'avancement est calculé à chaque affichage, depuis la première source donnée :
//         --log F              dernier « [k/N] » écrit dans le journal F (k = fait) ;
//         --log F --pattern R  nombre de lignes du journal F qui répondent à l'expression R ;
//         --glob M             nombre de fichiers qui correspondent au motif M (ex. 'out/*.ogg') ;
//         sinon                la valeur donnée par « set » ou « tick ».
//   node progress.mjs set <id> <fait>    avancement absolu
//   node progress.mjs tick <id> [n]      avancement +n (défaut 1)
//   node progress.mjs done <id>          terminé (la barre disparaît aussitôt)
//   node progress.mjs rm <id>            retire le traitement
//   node progress.mjs list               traitements connus
//
// Un traitement = un fichier jobs/<id>.job (clé=valeur) et son historique <id>.hist, qui donne le débit des
// 10 dernières minutes, donc le temps restant.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const JOBS = join(dirname(fileURLToPath(import.meta.url)), "jobs");
// La commande `progress` de claude-statusline, l'ancien nom du projet, écrit ici dans le même format.
const ANCIENS = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "progress", "jobs");
const windows = process.platform === "win32";
const instant = () => Math.floor(Date.now() / 1000);

/** Chemin de Git Bash (/d/x) vers la forme Windows (d:/x). */
const natif = (p) => (windows ? p.replace(/^\/([a-zA-Z])(?=\/|$)/, "$1:") : p);
const comparable = (p) => {
	const n = natif(p).replaceAll("\\", "/").replace(/(.)\/$/, "$1");
	return windows || process.platform === "darwin" ? n.toLowerCase() : n;
};
// Les anciens fichiers contiennent un chemin déjà mis en minuscules.
const memeDossier = (a, b) => comparable(a) === comparable(b) || comparable(a) === comparable(b).toLowerCase();

function lireJob(fichier) {
	const job = {};
	for (const ligne of readFileSync(fichier, "utf8").split(/\r?\n/)) {
		const egal = ligne.indexOf("=");
		if (egal > 0) job[ligne.slice(0, egal)] = ligne.slice(egal + 1);
	}
	return job;
}

/** Écriture en une fois : la status line peut lire le fichier à tout moment. */
function ecrire(fichier, texte) {
	const temporaire = `${fichier}.${process.pid}.tmp`;
	writeFileSync(temporaire, texte);
	for (let essai = 1; ; essai++) {
		try {
			return renameSync(temporaire, fichier);
		} catch (erreur) {
			// Windows refuse le remplacement pendant qu'un autre processus lit le fichier.
			if (essai < 10) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
			else {
				rmSync(temporaire, { force: true });
				throw erreur;
			}
		}
	}
}
const ecrireJob = (fichier, job) => ecrire(fichier, Object.entries(job).map(([c, v]) => `${c}=${v}\n`).join(""));

/** Nombre de fichiers d'un motif : `*`, `?`, `[abc]` dans un nom, `**` pour tous les sous-dossiers. */
function compter(motif) {
	const [racine, ...segments] = natif(motif).replaceAll("\\", "/").split("/");
	const versRegex = (s) =>
		new RegExp(`^${s.replace(/[.+^${}()|\\]/g, "\\$&").replaceAll("*", "[^/]*").replaceAll("?", "[^/]").replaceAll("[!", "[^")}$`, windows ? "i" : "");
	const lister = (d) => {
		try {
			return readdirSync(d, { withFileTypes: true });
		} catch {
			return [];
		}
	};
	const parcourir = (dossier, reste) => {
		const [s, ...suite] = reste;
		if (s === "**") {
			const sous = lister(dossier).filter((e) => e.isDirectory());
			return parcourir(dossier, suite) + sous.reduce((n, e) => n + parcourir(`${dossier}/${e.name}`, reste), 0);
		}
		if (!/[*?[]/.test(s)) {
			const chemin = `${dossier}/${s}`;
			return suite.length ? parcourir(chemin, suite) : Number(existsSync(chemin));
		}
		const regex = versRegex(s);
		const trouves = lister(dossier).filter((e) => regex.test(e.name) && (s.startsWith(".") || !e.name.startsWith(".")));
		return suite.length ? trouves.reduce((n, e) => n + (e.isDirectory() ? parcourir(`${dossier}/${e.name}`, suite) : 0), 0) : trouves.length;
	};
	return parcourir(racine, segments);
}

function avancement(job) {
	if (job.log) {
		const journal = natif(job.log);
		if (!existsSync(journal)) return 0;
		const texte = readFileSync(journal, "utf8");
		if (job.pattern) {
			const regex = new RegExp(job.pattern);
			return texte.split(/\r?\n/).filter((ligne) => regex.test(ligne)).length;
		}
		return Number([...texte.matchAll(/\[(\d+)\/\d+\]/g)].at(-1)?.[1] ?? 0);
	}
	return job.glob ? compter(job.glob) : Number(job.done) || 0;
}

/** Historique des 10 dernières minutes, complété par l'avancement du moment. */
function historique(fichier, fait, maintenant) {
	const points = existsSync(fichier)
		? readFileSync(fichier, "utf8").trim().split(/\r?\n/).map((l) => l.split(" ").map(Number)).filter((p) => p.length === 2)
		: [];
	const dernier = points.at(-1);
	if (dernier?.[1] === fait && points[0][0] >= maintenant - 600) return points;
	if (dernier?.[1] !== fait) points.push([maintenant, fait]);
	const recents = points.filter(([t]) => t >= maintenant - 600);
	const gardes = recents.length ? recents : [points.at(-1)];
	ecrire(fichier, gardes.map((p) => `${p.join(" ")}\n`).join(""));
	return gardes;
}

function estimation(points, fait, total, maintenant) {
	const age = maintenant - points.at(-1)[0];
	if (age > 1800) return `⏸ no progress for ${Math.floor(age / 60)} min`;
	const [t0, k0] = points[0];
	if (fait <= k0 || maintenant <= t0) return "remaining: calculating…";
	const minutes = Math.floor(((total - fait) * (maintenant - t0)) / (fait - k0) / 60);
	if (minutes < 1) return "remaining: < 1 min";
	const h = Math.floor(minutes / 60);
	return `remaining: ${h ? `${h} h ${String(minutes % 60).padStart(2, "0")} min` : `${minutes} min`}`;
}

/** Une ligne de fragments par traitement en cours dans ce dossier. Un traitement terminé est supprimé. */
export function barres(dossier, maintenant = instant()) {
	const lignes = [];
	for (const dossierJobs of [JOBS, ANCIENS]) {
		if (!existsSync(dossierJobs)) continue;
		for (const nom of readdirSync(dossierJobs).filter((f) => f.endsWith(".job")).sort()) {
			try {
				const fichier = join(dossierJobs, nom);
				const suivi = fichier.replace(/\.job$/, ".hist");
				const job = lireJob(fichier);
				const total = Number(job.total);
				if (!job.cwd || !(total > 0) || !memeDossier(job.cwd, dossier)) continue;
				const fait = Math.min(avancement(job), total);
				if (fait >= total || job.status === "done") {
					rmSync(fichier, { force: true });
					rmSync(suivi, { force: true });
					continue;
				}
				const points = historique(suivi, fait, maintenant);
				if (maintenant - points.at(-1)[0] > 7200) continue; // aucune progression depuis 2 h : abandonné
				const plein = Math.floor((20 * fait) / total);
				lignes.push([
					{ texte: job.label ? `${job.label} ` : "" },
					{ texte: "█".repeat(plein) + "░".repeat(20 - plein), couleur: "vert" },
					{ texte: ` ${fait}/${total} ` },
					{ texte: `${Math.floor((100 * fait) / total)}%`, gras: true },
					{ texte: " " },
					{ texte: estimation(points, fait, total, maintenant), couleur: "gris", italique: true },
				]);
			} catch {
				// Fichier en cours d'écriture ou illisible : la prochaine lecture le reprendra.
			}
		}
	}
	return lignes;
}

function arreter(message) {
	console.error(message);
	process.exit(1);
}

function commande([action, id, ...args]) {
	const aide = () => arreter(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\nimport")[0].replace(/^\/\/ ?/gm, ""));
	if (action === "list") {
		for (const dossier of [JOBS, ANCIENS].filter(existsSync))
			for (const nom of readdirSync(dossier).filter((f) => f.endsWith(".job"))) {
				const job = lireJob(join(dossier, nom));
				console.log(`${nom.slice(0, -4).padEnd(24)} ${avancement(job)}/${job.total}  ${job.label ?? ""}  ${job.cwd}`);
			}
		return;
	}
	if (!["start", "set", "tick", "done", "rm"].includes(action)) aide();
	if (!/^[\w.-]+$/.test(id ?? "")) arreter("Identifiant attendu : lettres, chiffres, « . », « _ » ou « - ».");
	mkdirSync(JOBS, { recursive: true });
	const fichier = join(JOBS, `${id}.job`);
	const oublier = () => [fichier, fichier.replace(/\.job$/, ".hist")].forEach((f) => rmSync(f, { force: true }));
	if (action === "rm") return oublier();
	if (action === "start") {
		const total = Number(args.shift());
		if (!Number.isInteger(total) || total <= 0) arreter("Usage : progress start <id> <total> [options]");
		const job = { total, cwd: process.cwd(), started: instant(), done: 0 };
		while (args.length) {
			const [option, valeur] = args.splice(0, 2);
			if (!["--label", "--log", "--pattern", "--glob"].includes(option)) arreter(`Option inconnue : ${option}`);
			if (!valeur || /[\r\n]/.test(valeur)) arreter(`Valeur attendue sur une ligne après ${option}`);
			job[option.slice(2)] = option === "--log" ? resolve(natif(valeur)) : option === "--glob" && !isAbsolute(natif(valeur)) ? `${process.cwd()}/${valeur}` : valeur;
		}
		try {
			if (job.pattern) new RegExp(job.pattern);
		} catch (erreur) {
			arreter(`Expression invalide : ${erreur.message}`);
		}
		oublier();
		return ecrireJob(fichier, job);
	}
	if (!existsSync(fichier)) arreter(`Traitement inconnu : ${id}`);
	const job = lireJob(fichier);
	const n = args[0] === undefined && action === "tick" ? 1 : Number(args[0]);
	if (action === "done") job.status = "done";
	else if (!Number.isFinite(n)) arreter(`Nombre attendu : progress ${action} <id> <n>`);
	else job.done = action === "set" ? n : (Number(job.done) || 0) + n;
	ecrireJob(fichier, job);
}

if (process.argv[1] && basename(process.argv[1]) === "progress.mjs") commande(process.argv.slice(2));
