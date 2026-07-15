// Workers AI text models offered in the switcher. Shared between the client
// (Select options) and the parse route (allow-list) so the two never drift.
export const AI_MODELS = [
	{
		id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
		label: "Llama 3.3 70B (fast)",
	},
	{
		id: "@cf/meta/llama-3.1-8b-instruct",
		label: "Llama 3.1 8B",
	},
	{
		id: "@cf/mistralai/mistral-small-3.1-24b-instruct",
		label: "Mistral Small 3.1 24B",
	},
] as const;

export type AiModelId = (typeof AI_MODELS)[number]["id"];

export const DEFAULT_MODEL: AiModelId = AI_MODELS[0].id;

// Vision model for scanned / image-only PDFs, which have no text layer for the
// text models above. The route auto-selects it for the vision fallback, so it's
// kept out of the user-facing switcher.
export const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

// Guard the incoming model string against the allow-list before handing it to
// env.AI.run, so a client can't request an arbitrary model.
export function isAllowedModel(value: string): value is AiModelId {
	return AI_MODELS.some((model) => model.id === value);
}
