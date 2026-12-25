// Status line des harnais qui lancent une commande : node statusline.mjs claude|copilot|qwen|codex
// Claude Code, Copilot CLI et Qwen Code envoient l'état de la session en JSON sur l'entrée standard et affichent la
// sortie. Codex dialogue en MCP avec un processus qui reste ouvert.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { barres } from "./progress.mjs";
import { ansi, brancheGit, elements, estLocal, hexa, joindre, quotas } from "./rendu.mjs";

const ICI = dirname(fileURLToPath(import.meta.url));
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const USAGE = join(ICI, "cache", "usage.json");
const IDENTIFIANTS = join(CLAUDE, ".credentials.json");

/** Claude Code passe-t-il par l'API d'Anthropic avec un abonnement ? Sinon, les quotas du compte ne le concernent pas. */
function abonnementClaude(env) {
	if (["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"].some((v) => env[v] && env[v] !== "0")) return false;
	if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return false;
	if (!env.ANTHROPIC_BASE_URL) return true;
	try {
		return /(^|\.)anthropic\.com$/.test(new URL(env.ANTHROPIC_BASE_URL).hostname);
	} catch {
		return false;
	}
}

/**
 * Quota hebdomadaire Fable : absent de l'entrée de Claude Code, lu par l'API d'usage (même source que /usage).
 * Rafraîchi en arrière-plan toutes les 60 s : cet affichage lit l'ancienne valeur, le suivant aura la nouvelle.
 */
function quotaFable() {
	try {
		const age = existsSync(USAGE) ? Date.now() - statSync(USAGE).mtimeMs : Infinity;
		if (age >= 60_000 && (existsSync(IDENTIFIANTS) || process.platform === "darwin")) {
			mkdirSync(dirname(USAGE), { recursive: true });
			if (age === Infinity) writeFileSync(USAGE, "{}");
			utimesSync(USAGE, new Date(), new Date()); // même en échec : pas de nouvel appel avant 60 s
			spawn(process.execPath, [fileURLToPath(import.meta.url), "_usage"], { detached: true, stdio: "ignore", windowsHide: true })
				.on("error", () => {})
				.unref();
		}
		const usage = JSON.parse(readFileSync(USAGE, "utf8"));
		const recent = usage.limits?.find((l) => l.kind === "weekly_scoped" && /fable/i.test(JSON.stringify(l)));
		return recent?.percent ?? usage.model_scoped?.find((l) => /fable/i.test(l.display_name))?.utilization;
	} catch {
		return null;
	}
}

async function actualiserUsage() {
	const texte = existsSync(IDENTIFIANTS)
		? readFileSync(IDENTIFIANTS, "utf8")
		: spawnSync("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], { encoding: "utf8" }).stdout;
	const jeton = JSON.parse(texte).claudeAiOauth?.accessToken;
	if (!jeton) return;
	const reponse = await fetch("https://api.anthropic.com/api/oauth/usage", {
		headers: { Authorization: `Bearer ${jeton}`, "anthropic-beta": "oauth-2025-04-20" },
		signal: AbortSignal.timeout(3000),
	});
	if (!reponse.ok) return;
	const recu = JSON.stringify(await reponse.json());
	writeFileSync(`${USAGE}.tmp`, recu);
	renameSync(`${USAGE}.tmp`, USAGE);
}

/** Mode du plugin Caveman : celui de la session, sinon le mode global. Liens symboliques et valeurs inconnues refusés. */
function modeCaveman(session) {
	const deSession = /^[A-Za-z0-9_-]{1,128}$/.test(session ?? "") ? join(CLAUDE, ".caveman-sessions", `${session}.mode`) : null;
	const fichier = deSession && existsSync(deSession) ? deSession : join(CLAUDE, ".caveman-active");
	try {
		if (lstatSync(fichier).isSymbolicLink()) return null;
		const mode = readFileSync(fichier, "utf8").split(/\r?\n/)[0].toLowerCase().replace(/[^a-z0-9-]/g, "");
		return /^(lite|full|ultra|wenyan(-lite|-full|-ultra)?|commit|review|compress)$/.test(mode) ? mode : null;
	} catch {
		return null;
	}
}

const dossierDe = (e) => e.workspace?.current_dir ?? e.cwd;

/** Entrée de chaque harnais vers l'état commun (voir `elements`). */
const LECTURES = {
	claude(e) {
		const limites = e.rate_limits ?? {};
		return {
			branche: brancheGit(dossierDe(e)),
			modele: e.model?.display_name,
			effort: e.effort?.level,
			contexte: e.context_window?.used_percentage,
			...quotas(
				[
					{ utilise: limites.five_hour?.used_percentage, minutes: 300, reset: limites.five_hour?.resets_at },
					{ utilise: limites.seven_day?.used_percentage, minutes: 10080 },
				],
				estLocal(process.env.ANTHROPIC_BASE_URL),
			),
			fable: abonnementClaude(process.env) ? quotaFable() : null,
			caveman: modeCaveman(e.session_id),
		};
	},
	// Ni Copilot (quota mensuel) ni Qwen Code ne transmettent de quota de session ou de semaine.
	copilot: (e) => ({
		branche: brancheGit(dossierDe(e)),
		// Copilot écrit « gpt-5 · medium » : même forme que les autres harnais.
		modele: (e.model?.display_name ?? e.model?.id)?.replace(/ · (\w+)$/, " ($1)"),
		effort: e.model?.reasoning_effort ?? e.model?.thinking_effort,
		contexte: e.context_window?.current_context_used_percentage ?? e.context_window?.used_percentage,
	}),
	qwen: (e) => ({
		branche: brancheGit(dossierDe(e)) ?? e.git?.branch,
		modele: e.model?.display_name,
		// Taille 0 : fenêtre inconnue de Qwen Code, qui annonce alors toujours 0 %.
		contexte: e.context_window?.context_window_size === 0 ? null : e.context_window?.used_percentage,
	}),
	codex: (e) => ({
		branche: brancheGit(e.thread?.workspace?.cwd),
		modele: e.thread?.model?.display_name,
		effort: e.thread?.model?.reasoning_level,
		contexte: e.thread?.usage?.context?.used_percentage,
		// Les quotas sont ceux du compte OpenAI : sans rapport avec un modèle local ou un autre fournisseur.
		...quotas(
			(e.account?.rate_limits ?? []).flatMap((l) => [l.primary_limit, l.secondary_limit]).map((f) => f && { utilise: f.used_percent, minutes: f.window_minutes, reset: f.resets_at }),
			e.thread?.model?.provider !== "openai",
		),
	}),
};

function lignes(harnais, entree, dossier) {
	return [joindre(elements(LECTURES[harnais](entree))), ...barres(dossier || process.cwd())].filter((l) => l.length);
}

function afficher(harnais) {
	let entree = {};
	try {
		entree = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, "")) ?? {};
	} catch {} // entrée vide ou illisible : afficher ce qui n'en dépend pas
	let resultat = lignes(harnais, entree, dossierDe(entree));
	// Qwen Code n'affiche que deux lignes : les barres partagent la seconde.
	if (harnais === "qwen" && resultat.length > 2) resultat = [resultat[0], joindre(resultat.slice(1))];
	process.stdout.write(resultat.map((l) => ansi(l)).join("\n"));
}

const URI = "ui://harness-statusline/footer";
const OUTIL = {
	name: "statusline",
	title: "harness-statusline",
	description: "Codex footer. Not useful to the model.",
	inputSchema: { type: "object", properties: {} },
	_meta: { ui: { visibility: ["app"] }, "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: URI }] } },
};

/** Fragments vers l'arbre d'interface de Codex. */
function arbre(liste) {
	const fragment = ({ texte, couleur, gras, italique }) => {
		const props = { ...(couleur && { color: hexa(couleur) }), ...(gras && { weight: "bold" }), ...(italique && { italic: true }) };
		return Object.keys(props).length ? { type: "text", props, children: [texte] } : texte;
	};
	const enfants = liste.map((l) => ({ type: "text", props: { preserveWhitespace: true }, children: l.filter((f) => f.texte).map(fragment) }));
	return enfants.length ? { type: "col", props: { gap: 0 }, children: enfants } : null;
}

const METHODES = {
	initialize: (p) => ({
		protocolVersion: p.protocolVersion ?? "2025-06-18",
		capabilities: { tools: {}, resources: {} },
		serverInfo: { name: "harness-statusline", version: "1.0.0" },
	}),
	ping: () => ({}),
	"tools/list": () => ({ tools: [OUTIL] }),
	"tools/call": () => ({ content: [{ type: "text", text: `The statusline resource is ${URI}.` }] }),
	"resources/list": () => ({ resources: [{ name: "footer", uri: URI, mimeType: "application/json" }] }),
	"resources/templates/list": () => ({ resourceTemplates: [] }),
	"resources/read"(p) {
		const etat = p._meta?.["com.openai/codex-statusline-state"] ?? {};
		return { contents: [{ uri: URI, mimeType: "application/json", text: JSON.stringify(arbre(lignes("codex", etat, etat.thread?.workspace?.cwd))) }] };
	},
};

function servirCodex() {
	createInterface({ input: process.stdin }).on("line", (ligne) => {
		const reponse = { jsonrpc: "2.0", id: null };
		try {
			const { id, method, params } = JSON.parse(ligne);
			if (id === undefined) return; // notification
			reponse.id = id;
			if (Object.hasOwn(METHODES, method)) reponse.result = METHODES[method](params ?? {});
			else reponse.error = { code: -32601, message: "Method not found" };
		} catch (erreur) {
			reponse.error = { code: -32603, message: erreur.message };
		}
		process.stdout.write(`${JSON.stringify(reponse)}\n`);
	});
}

const harnais = process.argv[2];
if (harnais === "_usage") await actualiserUsage().catch(() => {});
else if (harnais === "codex") servirCodex();
else if (Object.hasOwn(LECTURES, harnais ?? "")) afficher(harnais);
else {
	console.error("Usage : node statusline.mjs claude|copilot|qwen|codex");
	process.exitCode = 1;
}
