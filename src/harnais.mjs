// Un harnais = comment le détecter et y brancher la status line. Le retrait est générique : voir registre.mjs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bloc, configCodex, deposer, lire, MARQUE, reglageJson } from "./fichiers.mjs";

const ICI = dirname(fileURLToPath(import.meta.url));
const windows = process.platform === "win32";
const MAISON = homedir();
export const DESTINATION = join(MAISON, `.${MARQUE}`);

// Barres obliques et guillemets doubles : même ligne valable dans sh, cmd et PowerShell.
const SCRIPT = join(DESTINATION, "statusline.mjs").replaceAll("\\", "/");
const reglage = (id, plus) => ({ type: "command", command: `node "${SCRIPT}" ${id}`, refreshInterval: 2, ...plus });

const config = process.env.XDG_CONFIG_HOME || join(MAISON, ".config");
const claude = process.env.CLAUDE_CONFIG_DIR || join(MAISON, ".claude");
const pi = process.env.PI_CODING_AGENT_DIR || join(MAISON, ".pi", "agent");
const codex = process.env.CODEX_HOME || join(MAISON, ".codex");
const copilot = process.env.COPILOT_HOME || join(MAISON, ".copilot");
const opencode = join(config, "opencode");
const qwen = join(MAISON, ".qwen");
const goose = windows ? join(process.env.APPDATA ?? MAISON, "Block", "goose", "config") : join(config, "goose");

const source = (nom) => readFileSync(join(ICI, nom), "utf8");

/** Status line d'avant claude-statusline, l'ancien nom de ce projet ; undefined s'il n'était pas installé. */
function avantAncienneVersion() {
	const sauvegarde = join(claude, "claude-statusline-backup");
	if (!existsSync(sauvegarde) || !/\/statusline\.(sh|ps1)\\"/.test(lire(join(claude, "settings.json")))) return undefined;
	try {
		return JSON.parse(lire(join(sauvegarde, "statusLine.json")) || "null");
	} catch {
		return null;
	}
}

export const HARNAIS = [
	{
		id: "claude",
		nom: "Claude Code",
		commandes: ["claude"],
		dossier: claude,
		instructions: join(claude, "CLAUDE.md"),
		installer: () => reglageJson(join(claude, "settings.json"), "statusLine", reglage("claude"), avantAncienneVersion()),
	},
	{
		id: "pi",
		nom: "Pi",
		commandes: ["pi"],
		dossier: pi,
		instructions: join(pi, "AGENTS.md"),
		installer() {
			const extensions = join(pi, "extensions");
			// Pi n'affiche qu'un pied de page : celui de la dernière extension chargée.
			const autre = (existsSync(extensions) ? readdirSync(extensions) : []).find(
				(f) => /\.[jt]s$/.test(f) && f !== `${MARQUE}.ts` && /\bsetFooter\s*\(/.test(lire(join(extensions, f))),
			);
			if (autre) throw new Error(`${join(extensions, autre)} définit déjà le pied de page de Pi : retirer ce fichier, puis relancer`);
			deposer(join(extensions, `${MARQUE}.ts`), source("pi.ts"));
		},
	},
	{
		id: "opencode",
		nom: "OpenCode",
		commandes: ["opencode", "opencode2"],
		dossier: opencode,
		instructions: join(opencode, "AGENTS.md"),
		note: "OpenCode 2 requis ; la version 1 ignore cette extension",
		installer: () => deposer(join(opencode, "plugins", MARQUE, "tui.tsx"), source("opencode.tsx")),
	},
	{
		id: "codex",
		nom: "Codex CLI",
		commandes: ["codex"],
		dossier: codex,
		instructions: join(codex, "AGENTS.md"),
		note: "version récente de Codex requise (réglage tui.status_line_provider)",
		installer: () => configCodex(join(codex, "config.toml"), ["node", SCRIPT, "codex"]),
	},
	{
		id: "copilot",
		nom: "Copilot CLI",
		commandes: ["copilot"],
		dossier: copilot,
		instructions: join(copilot, "copilot-instructions.md"),
		installer: () => reglageJson(join(copilot, "settings.json"), "statusLine", reglage("copilot")),
	},
	{
		id: "qwen",
		nom: "Qwen Code",
		commandes: ["qwen"],
		dossier: qwen,
		instructions: join(qwen, "QWEN.md"),
		installer: () => reglageJson(join(qwen, "settings.json"), "ui.statusLine", reglage("qwen", { respectUserColors: true, hideContextIndicator: true })),
	},
	{ id: "goose", nom: "Goose", commandes: ["goose"], dossier: goose, impossible: "Goose n'a pas de status line, et ignore ce qu'affichent les hooks" },
	{ id: "crush", nom: "Crush", commandes: ["crush"], dossier: join(config, "crush"), impossible: "la barre de Crush n'est pas personnalisable ; elle affiche déjà modèle, contexte et quotas" },
	{ id: "aider", nom: "Aider", commandes: ["aider"], dossier: join(MAISON, ".aider.conf.yml"), impossible: "Aider n'a pas de status line" },
];

/** Demande à l'agent de déclarer ses traitements longs avec la commande `progress`. */
export function ajouterInstructions({ instructions }) {
	const commande = `node "${join(DESTINATION, "progress.mjs").replaceAll("\\", "/")}"`;
	bloc(instructions, source("PROGRESS.md").replaceAll("{{PROGRESS}}", commande));
}

/** Raison de la détection, ou null si le harnais semble absent. */
export function detecter({ commandes, dossier }) {
	const extensions = windows ? [".exe", ".cmd", ".bat", ".ps1", ""] : [""];
	// Sous WSL, le PATH contient aussi les programmes de Windows, dont la configuration est ailleurs.
	const dossiers = (process.env.PATH ?? "").split(delimiter).filter((d) => d && (windows || !/^\/mnt\/[a-z]\//.test(d)));
	for (const c of commandes) if (dossiers.some((d) => extensions.some((e) => existsSync(join(d, c + e))))) return `commande ${c}`;
	return existsSync(dossier) ? `configuration ${dossier}` : null;
}
