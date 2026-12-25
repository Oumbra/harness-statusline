// Rendu par harnais et barres de progression. Aucun appel réseau : sans identifiants, l'API d'usage n'est pas interrogée.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ansi, estLocal, quotas } from "../src/rendu.mjs";

const SRC = join(dirname(dirname(fileURLToPath(import.meta.url))), "src");
let racine, outils, claude, projet;

before(() => {
	racine = realpathSync.native(mkdtempSync(join(tmpdir(), "status rendu ")));
	outils = join(racine, "outils");
	claude = join(racine, "claude");
	projet = join(racine, "Projet é");
	for (const d of [join(outils, "cache"), claude, join(projet, ".git")]) mkdirSync(d, { recursive: true });
	for (const f of ["statusline.mjs", "rendu.mjs", "progress.mjs"]) cpSync(join(SRC, f), join(outils, f));
	writeFileSync(join(projet, ".git", "HEAD"), "ref: refs/heads/feat/x\n");
});
after(() => rmSync(racine, { recursive: true, force: true }));

const sansCouleur = (t) => t.replace(/\x1b\[[\d;]*m/g, "");
function lancer(script, args, { entree, env, cwd = projet } = {}) {
	const base = { ...process.env, CLAUDE_CONFIG_DIR: claude };
	for (const v of Object.keys(base)) if (/^(ANTHROPIC_|CLAUDE_CODE_USE_|TERM_PROGRAM|COLORTERM)/.test(v)) delete base[v];
	const input = typeof entree === "string" ? entree : JSON.stringify(entree ?? {});
	const res = spawnSync(process.execPath, [join(outils, script), ...args], { cwd, env: { ...base, ...env }, encoding: "utf8", input });
	assert.equal(res.stderr, "");
	return res.stdout;
}
const afficher = (harnais, entree, env) => sansCouleur(lancer("statusline.mjs", [harnais], { entree, env }));
const dans = (secondes) => Math.floor(Date.now() / 1000) + secondes;

const entreeClaude = () => ({
	session_id: "abc",
	model: { display_name: "Opus" },
	effort: { level: "high" },
	workspace: { current_dir: projet },
	context_window: { used_percentage: 12.7 },
	rate_limits: { five_hour: { used_percentage: 75, resets_at: dans(7990) }, seven_day: { used_percentage: 3 } },
});
const MODELE = "feat/x · Opus (high) · Context: 12%";

test("Claude Code : ligne complète, puis modèle local sans aucun quota", () => {
	const usage = join(outils, "cache", "usage.json");
	writeFileSync(usage, JSON.stringify({ limits: [{ kind: "weekly_scoped", percent: 95, scope: { model: "Fable" } }] }));
	writeFileSync(join(claude, ".caveman-active"), "full");
	const complet = `${MODELE} · Session: 75% - 2 h 13 min · Week: 3% · Fable: 95% · Caveman: Full`;
	assert.equal(afficher("claude", entreeClaude()), complet);
	assert.equal(afficher("claude", entreeClaude(), { ANTHROPIC_BASE_URL: "https://api.anthropic.com" }), complet);
	assert.equal(afficher("claude", entreeClaude(), { ANTHROPIC_BASE_URL: "http://localhost:8080" }), `${MODELE} · Caveman: Full`);
	// Clé d'API ou autre fournisseur : distant, mais sans abonnement, donc sans quota transmis.
	const { rate_limits, ...sansQuota } = entreeClaude();
	assert.equal(afficher("claude", sansQuota, { ANTHROPIC_API_KEY: "x" }), `${MODELE} · Caveman: Full`);
	writeFileSync(usage, JSON.stringify({ limits: [{ kind: "weekly_scoped", percent: 0, scope: { model: "Fable" } }] }));
	assert.equal(afficher("claude", ""), "Caveman: Full");
	rmSync(usage);
	rmSync(join(claude, ".caveman-active"));
	assert.equal(afficher("claude", "{oups"), "");
});

test("Copilot CLI et Qwen Code", () => {
	const commun = { workspace: { current_dir: projet } };
	const copilot = { ...commun, model: { display_name: "gpt-5.4 (medium)", reasoning_effort: "medium" }, context_window: { used_percentage: 1, current_context_used_percentage: 42.7 } };
	assert.equal(afficher("copilot", copilot), "feat/x · gpt-5.4 (medium) · Context: 42%");
	assert.equal(afficher("copilot", { cwd: racine, model: { display_name: "gpt-5 · medium" } }), "gpt-5 (medium)");
	assert.equal(afficher("qwen", { ...commun, model: { display_name: "qwen" }, context_window: { used_percentage: 91 } }), "feat/x · qwen · Context: 91%");
	assert.equal(afficher("qwen", { ...commun, context_window: { context_window_size: 0, used_percentage: 0 } }), "feat/x");
});

const messageCodex = (provider) => ({
	jsonrpc: "2.0",
	id: 3,
	method: "resources/read",
	params: {
		uri: "ui://harness-statusline/footer",
		_meta: {
			"com.openai/codex-statusline-state": {
				account: { rate_limits: [{ limit_id: "codex", primary_limit: { used_percent: 71, window_minutes: 10080, resets_at: dans(9e5) }, secondary_limit: { used_percent: 20, window_minutes: 300, resets_at: dans(2730) } }] },
				thread: { model: { display_name: "gpt-6", provider, reasoning_level: "low" }, usage: { context: { used_percentage: 5 } }, workspace: { cwd: projet } },
			},
		},
	},
});

test("Codex : dialogue MCP, quotas du compte OpenAI seulement", () => {
	const messages = [
		{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
		{ jsonrpc: "2.0", method: "notifications/initialized" },
		{ jsonrpc: "2.0", id: 2, method: "tools/list" },
		messageCodex("openai"),
		messageCodex("ollama"),
		{ jsonrpc: "2.0", id: 5, method: "inconnue" },
	];
	const reponses = lancer("statusline.mjs", ["codex"], { entree: `${messages.map((m) => JSON.stringify(m)).join("\n")}\n` }).trim().split("\n").map((l) => JSON.parse(l));
	assert.deepEqual(reponses.map((r) => r.id), [1, 2, 3, 3, 5]);
	assert.equal(reponses[1].result.tools[0]._meta["openai/ui"].entrypoints[0].type, "statusline");
	const texte = (n) => (typeof n === "string" ? n : n.children.map(texte).join(""));
	const [distant, local] = reponses.slice(2, 4).map((r) => JSON.parse(r.result.contents[0].text));
	assert.equal(texte(distant), "feat/x · gpt-6 (low) · Context: 5% · Session: 20% - 45 min · Week: 71%");
	assert.equal(texte(local), "feat/x · gpt-6 (low) · Context: 5%");
	assert.equal(distant.children[0].children[0].props.color, "#881798");
	assert.equal(reponses[4].error.code, -32601);
});

test("couleurs : seuils et repli pour Terminal.app", () => {
	const couleur = (p) => lancer("statusline.mjs", ["qwen"], { entree: { context_window: { used_percentage: p } } }).match(/\[([\d;]+)m/)[1];
	const [vert, jaune, rouge] = ["38;2;19;161;14", "38;2;193;156;0", "38;2;231;72;86"];
	assert.deepEqual([0, 69, 70, 89, 90, 100].map(couleur), [vert, vert, jaune, jaune, rouge, rouge]);
	const fragment = [{ texte: "x", couleur: "vert" }];
	assert.equal(ansi(fragment, { TERM_PROGRAM: "Apple_Terminal" }), "\x1b[38;5;34mx\x1b[0m");
	assert.equal(ansi(fragment, { TERM_PROGRAM: "Apple_Terminal", COLORTERM: "truecolor" }), "\x1b[38;2;19;161;14mx\x1b[0m");
});

test("adresses locales et répartition des quotas", () => {
	for (const u of ["http://localhost:1", "http://127.0.0.1", "http://[::1]:8", "http://192.168.1.2", "http://172.20.0.1", "http://nas:11434", "http://pc.local"]) assert.ok(estLocal(u), u);
	for (const u of ["https://api.anthropic.com", "https://172.40.0.1", "https://localhost.exemple.com", "https://10.exemple.com.fr", undefined, ""]) assert.ok(!estLocal(u), u);
	const semaine = [{ utilise: 9, minutes: 10080 }];
	assert.deepEqual(quotas(semaine), { semaine: 9 });
	assert.deepEqual(quotas(semaine, true), {});
	assert.deepEqual(quotas([{ utilise: 9, minutes: 43200 }]), {}); // quota mensuel
});

test("barres de progression", () => {
	const progress = (...args) => lancer("progress.mjs", args);
	const lignes = (harnais = "claude") => afficher(harnais, { cwd: projet }).split("\n").slice(1);
	const barre = "██████████░░░░░░░░░░";
	const jobs = join(outils, "jobs");

	progress("start", "t", "10", "--label", "Test");
	progress("tick", "t");
	progress("tick", "t", "4");
	assert.deepEqual(lignes(), [`Test ${barre} 5/10 50% remaining: calculating…`]);
	progress("set", "t", "3");
	assert.match(lignes()[0], / 3\/10 30% /);
	progress("start", "u", "2", "--label", "Autre");
	assert.equal(lignes().length, 2);
	assert.equal(lignes("qwen").length, 1); // Qwen n'affiche que deux lignes au total
	assert.match(progress("list"), /^t +3\/10 +Test/);
	assert.deepEqual(sansCouleur(lancer("statusline.mjs", ["claude"], { cwd: racine })), ""); // autre dossier
	progress("rm", "u");

	writeFileSync(join(projet, "j.log"), "[1/4] a [2/4] b\nfini\n");
	progress("start", "t", "4", "--log", "j.log");
	assert.match(lignes()[0], / 2\/4 50% /);
	progress("start", "t", "2", "--log", "j.log", "--pattern", "^fini$");
	assert.match(lignes()[0], / 1\/2 50% /);

	mkdirSync(join(projet, "out", "sous"), { recursive: true });
	for (const f of ["1.ogg", "2.ogg", "3.txt", join("sous", "4.ogg")]) writeFileSync(join(projet, "out", f), "");
	for (const [motif, n] of [["out/*.ogg", 2], ["out/**/*.ogg", 3], ["out/[13].*", 2], ["out/?.txt", 1], ["rien/*", 0]]) {
		progress("start", "t", "9", "--glob", motif);
		assert.match(lignes()[0], new RegExp(` ${n}/9 `), motif);
	}
	writeFileSync(join(jobs, "t.hist"), `${dans(-300)} 0\n`);
	progress("start", "t", "4", "--glob", "out/*.ogg");
	writeFileSync(join(jobs, "t.hist"), `${dans(-300)} 0\n`);
	assert.match(lignes()[0], /50% remaining: 5 min$/);
	writeFileSync(join(jobs, "t.hist"), `${dans(-2400)} 2\n`);
	assert.match(lignes()[0], /no progress for 40 min$/);
	writeFileSync(join(jobs, "t.hist"), `${dans(-8000)} 2\n`);
	assert.deepEqual(lignes(), []);
	progress("done", "t");
	assert.deepEqual(lignes(), []);
	assert.deepEqual(readdirSync(jobs), []);
});

test("traitement déclaré par l'ancienne commande progress de claude-statusline", () => {
	const anciens = join(claude, "progress", "jobs");
	mkdirSync(anciens, { recursive: true });
	const cwd = process.platform === "win32" ? projet.replaceAll("\\", "/").toLowerCase() : projet.toLowerCase();
	writeFileSync(join(anciens, "v.job"), `total=4\ncwd=${cwd}\nstarted=1\ndone=2\nlabel=Vieux\n`);
	assert.match(afficher("claude", { cwd: projet }), /\nVieux ██████████░+ 2\/4 50%/);
	writeFileSync(join(anciens, "v.job"), `total=4\ncwd=${cwd}\ndone=4\n`);
	afficher("claude", { cwd: projet });
	assert.ok(!existsSync(join(anciens, "v.job")));
});
