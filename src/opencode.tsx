// Installé par harness-statusline : status line en bas d'OpenCode 2, identique à celle des autres harnais.
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createSignal, For, onCleanup } from "solid-js";

const module = (nom) => import(pathToFileURL(join(homedir(), ".harness-statusline", nom)).href);
const RAFRAICHIR_MS = 2000;

/** Part du contexte occupée après la dernière réponse, comme le calcule OpenCode. */
function contexte(data, id, lieu) {
	const dernier = (data.session.message.list(id) ?? []).findLast((m) => m.type === "assistant" && m.tokens?.output > 0);
	if (!dernier) return null;
	const { input, output, reasoning, cache } = dernier.tokens;
	const limite = data.location.model.list(lieu)?.find((m) => m.providerID === dernier.model.providerID && m.id === dernier.model.id)?.limit.context;
	return limite ? ((input + output + reasoning + cache.read + cache.write) / limite) * 100 : null;
}

export default {
	id: "harness-statusline",
	async setup(context) {
		const { brancheGit, elements, hexa, joindre } = await module("rendu.mjs");
		const { barres } = await module("progress.mjs");

		// OpenCode ne donne aux extensions aucun quota de session ou de semaine : ces éléments n'apparaissent pas.
		const calculer = () => {
			const { data, ui } = context;
			const route = ui.router.current();
			const id = route.type === "session" ? route.sessionID : null;
			const lieu = (id && data.session.get(id)?.location) || context.location || data.location.default();
			const dossier = lieu?.directory ?? process.cwd();
			const choix = ui.model.current();
			const modele = choix && data.location.model.list(lieu)?.find((m) => m.providerID === choix.providerID && m.id === choix.modelID);
			const etat = {
				branche: brancheGit(dossier),
				modele: modele?.name ?? choix?.modelID,
				effort: choix?.variant,
				contexte: id && contexte(data, id, lieu),
			};
			return [joindre(elements(etat)), ...barres(dossier)].filter((l) => l.length);
		};

		context.ui.slot({
			append: "app",
			render() {
				const [lignes, changer] = createSignal(calculer());
				const minuteur = setInterval(() => changer(calculer()), RAFRAICHIR_MS);
				onCleanup(() => clearInterval(minuteur));
				return (
					<box flexShrink={0} paddingLeft={2} paddingRight={2}>
						<For each={lignes()}>
							{(ligne) => (
								<text wrapMode="none" truncate>
									<For each={ligne}>
										{(f) => (
											<span style={{ fg: f.couleur ? hexa(f.couleur) : context.theme.text.base, bold: f.gras, italic: f.italique }}>{f.texte}</span>
										)}
									</For>
								</text>
							)}
						</For>
					</box>
				);
			},
		});
	},
};
