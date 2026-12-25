// Installé par harness-statusline : pied de page de Pi, identique à la status line des autres harnais.
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const module = (nom: string) => import(pathToFileURL(join(homedir(), ".harness-statusline", nom)).href);
const RAFRAICHIR_MS = 2000;

type Fenetre = { utilise: number; minutes: number; reset: number };

/** Fenêtres de quota annoncées par un abonnement Claude ou ChatGPT dans les en-têtes de ses réponses. */
function fenetres(entetes: Record<string, string>): Fenetre[] {
	const n = (nom: string) => (entetes[nom] === undefined || entetes[nom] === "" ? Number.NaN : Number(entetes[nom]));
	return [
		...([["5h", 300], ["7d", 10080]] as const).map(([nom, minutes]) => ({
			utilise: n(`anthropic-ratelimit-unified-${nom}-utilization`) * 100,
			minutes,
			reset: n(`anthropic-ratelimit-unified-${nom}-reset`),
		})),
		...["primary", "secondary"].map((nom) => ({
			utilise: n(`x-codex-${nom}-used-percent`),
			minutes: n(`x-codex-${nom}-window-minutes`),
			reset: n(`x-codex-${nom}-reset-at`),
		})),
	].filter((f) => Number.isFinite(f.utilise) && Number.isFinite(f.minutes));
}

export default function (pi: ExtensionAPI) {
	const parFournisseur = new Map<string, Fenetre[]>();
	let redessiner = () => {};

	pi.on("after_provider_response", (event, ctx) => {
		const recues = fenetres(event.headers);
		if (!recues.length || !ctx.model) return;
		parFournisseur.set(ctx.model.provider, recues);
		redessiner();
	});

	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const { ansi, elements, estLocal, joindre, quotas } = await module("rendu.mjs");
		const { barres } = await module("progress.mjs");

		ctx.ui.setFooter((tui, _theme, donnees) => {
			let traitements: string[] = [];
			const rafraichir = () => {
				traitements = barres(ctx.cwd).map((l: unknown) => ansi(l));
				tui.requestRender();
			};
			redessiner = () => tui.requestRender();
			const minuteur = setInterval(rafraichir, RAFRAICHIR_MS);
			minuteur.unref?.();
			const desabonner = donnees.onBranchChange(redessiner);
			rafraichir();

			return {
				dispose() {
					clearInterval(minuteur);
					desabonner();
					redessiner = () => {};
				},
				invalidate() {},
				render(largeur: number): string[] {
					const modele = ctx.model;
					const statuts = new Map(donnees.getExtensionStatuses());
					const caveman = statuts.get("caveman");
					statuts.delete("caveman");
					const parties: string[] = elements({
						branche: donnees.getGitBranch(),
						modele: modele && (modele.name || modele.id),
						effort: modele?.reasoning ? pi.getThinkingLevel() : null,
						contexte: ctx.getContextUsage()?.percent,
						...quotas(parFournisseur.get(modele?.provider ?? "") ?? [], estLocal(modele?.baseUrl)),
					}).map((e: unknown) => ansi(joindre([e])));
					if (caveman) parties.push(caveman);

					// Trop large : passer à la ligne entre deux éléments.
					const lignes: string[] = [];
					for (const partie of parties) {
						const derniere = lignes.at(-1);
						const jointe = `${derniere} · ${partie}`;
						if (derniere !== undefined && visibleWidth(jointe) <= largeur) lignes[lignes.length - 1] = jointe;
						else lignes.push(partie);
					}
					if (statuts.size) lignes.push([...statuts.values()].join(" · "));
					return [...lignes, ...traitements].map((l) => truncateToWidth(l, largeur));
				},
			};
		});
	});
}
