// Installation et retrait, dans un dossier utilisateur factice. Aucun harnais requis.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const RACINE = dirname(dirname(fileURLToPath(import.meta.url)));
const TOUS = "claude,pi,opencode,codex,copilot,qwen";
const dossiers = [];
let maison;

beforeEach(() => {
	maison = mkdtempSync(join(tmpdir(), "status test ")); // espaces volontaires
	dossiers.push(maison);
});
after(() => dossiers.forEach((d) => rmSync(d, { recursive: true, force: true })));

function lancer(script, args) {
	const env = { ...process.env, HOME: maison, USERPROFILE: maison, APPDATA: join(maison, "AppData") };
	for (const v of ["XDG_CONFIG_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_HOME", "PI_CODING_AGENT_DIR"]) delete env[v];
	return spawnSync(process.execPath, [join(RACINE, script), ...args], { env, encoding: "utf8", input: "" });
}
const installer = (...args) => lancer("install.mjs", args);
const retirer = (...args) => lancer("uninstall.mjs", args);
const chemin = (...p) => join(maison, ...p);
const lire = (...p) => readFileSync(chemin(...p), "utf8");
const json = (...p) => JSON.parse(lire(...p));
const poser = (contenu, ...p) => {
	mkdirSync(dirname(chemin(...p)), { recursive: true });
	writeFileSync(chemin(...p), contenu);
};
const contenu = () =>
	Object.fromEntries(
		readdirSync(maison, { recursive: true, withFileTypes: true })
			.filter((f) => f.isFile())
			.map((f) => [join(f.parentPath ?? f.path, f.name), readFileSync(join(f.parentPath ?? f.path, f.name), "utf8")]),
	);
const texteJson = (o) => `${JSON.stringify(o, null, 2)}\n`;

test("réinstaller ne change rien", () => {
	assert.equal(installer("--harness", TOUS, "--with-instructions").status, 0);
	const avant = contenu();
	assert.equal(installer("--harness", TOUS, "--with-instructions").status, 0);
	assert.deepEqual(contenu(), avant);
});

test("profil vierge : aucun fichier ni dossier ne subsiste", () => {
	assert.equal(installer("--harness", TOUS, "--with-instructions").status, 0);
	assert.equal(retirer("--all").status, 0);
	assert.deepEqual(readdirSync(maison), []);
	assert.match(retirer("--all").stdout, /Rien à retirer/);
});

test("désinstaller rend la configuration de l'utilisateur, ancienne status line comprise", () => {
	poser(texteJson({ model: "x", statusLine: { type: "command", command: "echo é" }, theme: "dark" }), ".claude", "settings.json");
	poser(texteJson({ ui: { theme: "x", statusLine: { type: "preset" } } }), ".qwen", "settings.json");
	poser(texteJson({ banner: "never" }), ".copilot", "settings.json");
	poser('model = "gpt"\n\n[tui]\ntheme = "x"\nstatus_line_provider = "default" # le mien\n\n[mcp_servers.autre]\ncommand = "a"\n', ".codex", "config.toml");
	poser("# Mes règles\n", ".codex", "AGENTS.md");
	const avant = contenu();
	for (let i = 0; i < 2; i++) assert.equal(installer("--harness", TOUS, "--with-instructions").status, 0);

	const reglages = json(".claude", "settings.json");
	assert.match(reglages.statusLine.command, /^node ".*\/\.harness-statusline\/statusline\.mjs" claude$/);
	assert.equal(reglages.theme, "dark");
	assert.equal(json(".qwen", "settings.json").ui.statusLine.respectUserColors, true);
	const toml = lire(".codex", "config.toml");
	assert.match(toml, /\[tui\]\ntheme = "x"\nstatus_line_provider = \{ server = "harness-statusline", tool = "statusline" \}\n/);
	assert.equal(toml.match(/\[mcp_servers\.harness-statusline\]/g).length, 1);
	assert.match(lire(".codex", "AGENTS.md"), /^# Mes règles\n[^]*progress\.mjs" start/);

	assert.equal(retirer("--all").status, 0);
	assert.deepEqual(contenu(), avant);
});

test("Codex : [tui] ajouté, puis réglages ajoutés par Codex conservés au retrait", () => {
	poser('model = "gpt"\n\n[features]\na = true\n', ".codex", "config.toml");
	installer("--harness", "codex");
	poser(`${lire(".codex", "config.toml").replace("[tui]\n", '[tui]\ntheme = "y"\n')}\n[mcp_servers.autre]\ncommand = "b"\n`, ".codex", "config.toml");
	assert.equal(retirer("--all").status, 0);
	assert.equal(lire(".codex", "config.toml"), 'model = "gpt"\n\n[features]\na = true\n\n[tui]\ntheme = "y"\n\n[mcp_servers.autre]\ncommand = "b"\n');
});

test("garde ce que l'utilisateur a changé après l'installation", () => {
	installer("--harness", "claude,pi");
	poser(texteJson({ statusLine: { type: "command", command: "la mienne" } }), ".claude", "settings.json");
	poser("modifié", ".pi", "agent", "extensions", "harness-statusline.ts");
	const res = retirer("--all");
	assert.match(res.stdout, /modifié depuis l'installation/);
	assert.equal(json(".claude", "settings.json").statusLine.command, "la mienne");
	assert.equal(lire(".pi", "agent", "extensions", "harness-statusline.ts"), "modifié");
});

test("reprend l'installation de claude-statusline, l'ancien nom du projet", () => {
	poser(texteJson({ statusLine: { type: "command", command: 'bash "/x/statusline.sh"' } }), ".claude", "settings.json");
	poser('{"type":"command","command":"echo origine"}', ".claude", "claude-statusline-backup", "statusLine.json");
	installer("--harness", "claude");
	assert.match(json(".claude", "settings.json").statusLine.command, /harness-statusline/);
	retirer("--all");
	assert.equal(json(".claude", "settings.json").statusLine.command, "echo origine");
});

test("refuse d'abîmer ce qui ne lui appartient pas", () => {
	poser("// commentaire\n{}", ".qwen", "settings.json");
	poser("ctx.ui.setFooter(() => {})", ".pi", "agent", "extensions", "perso.ts");
	poser('tui.theme = "x"\n', ".codex", "config.toml");
	poser("à moi", ".config", "opencode", "plugins", "harness-statusline", "tui.tsx");
	const avant = contenu();
	const res = installer("--harness", "qwen,pi,codex,opencode,copilot");
	assert.equal(res.status, 1);
	assert.match(res.stderr, /perso\.ts définit déjà le pied de page/);
	assert.match(res.stdout, /Copilot CLI : installé/);
	assert.equal(retirer("--all").status, 0);
	assert.deepEqual(contenu(), avant);
});

test("harnais sans status line : refus expliqué, rien d'installé", () => {
	for (const id of ["goose", "crush", "aider"]) {
		const res = installer("--harness", id);
		assert.equal(res.status, 1);
		assert.match(res.stderr, /non pris en charge/);
	}
	assert.deepEqual(readdirSync(maison), []);
});

test("retrait partiel : les autres harnais et les scripts restent", () => {
	installer("--harness", "claude,copilot");
	assert.match(retirer("--list").stdout, /settings\.json/);
	assert.equal(retirer("--harness", "claude").status, 0);
	assert.ok(!existsSync(chemin(".claude")));
	assert.ok(existsSync(chemin(".copilot", "settings.json")));
	assert.ok(existsSync(chemin(".harness-statusline", "statusline.mjs")));
	assert.equal(retirer("--harness", "claude").status, 1);
});
