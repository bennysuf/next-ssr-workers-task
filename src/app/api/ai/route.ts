import { getCloudflareContext } from "@opennextjs/cloudflare";
import { extractText, getDocumentProxy } from "unpdf";
import {
	DEFAULT_MODEL,
	isAllowedModel,
	VISION_MODEL,
	type AiModelId,
} from "@/lib/models";

// App Router convention: this handler must be named `route.ts` under `api/ai` so
// the client's `fetch("/api/ai")` resolves here.
//
// Two extraction paths. Text: pull the PDF's text and ask a text model for strict
// JSON matching the `statements` schema. Vision: for a scanned PDF with no text
// layer, the route tells the client to render the page to an image and re-post it
// for the vision model to read. Every extraction is persisted to D1.

type Extraction = {
	bank_name: string | null;
	statement_period_start: string | null;
	statement_period_end: string | null;
	total_deposits: string | null;
	total_withdrawals: string | null;
	ending_balance: string | null;
	account_holder: string | null;
};

const EXTRACTION_FIELDS: (keyof Extraction)[] = [
	"bank_name",
	"statement_period_start",
	"statement_period_end",
	"total_deposits",
	"total_withdrawals",
	"ending_balance",
	"account_holder",
];

// Workers AI text models cap the context window
const MAX_STATEMENT_CHARS = 24_000;

const SYSTEM_PROMPT =
	"You extract structured data from bank statement text. Respond with ONLY a " +
	"JSON object and no markdown, matching exactly this shape: " +
	'{"bank_name": string|null, "statement_period_start": string|null, ' +
	'"statement_period_end": string|null, "total_deposits": string|null, ' +
	'"total_withdrawals": string|null, "ending_balance": string|null, ' +
	'"account_holder": string|null}. Use null for any field you cannot ' +
	"determine. Format dates as ISO YYYY-MM-DD. Give monetary amounts as plain " +
	"numeric strings without currency symbols or thousands separators.";

// Used as the statement's unique key, so a re-uploaded file can be served from
// cache instead of reprocessed.
async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

// Models sometimes wrap JSON in prose or ```json fences despite the prompt, so
// pull out the first {...} block before parsing.
function parseExtraction(raw: string): Extraction {
	const start = raw.indexOf("{");
	const end = raw.lastIndexOf("}");

	if (start === -1 || end === -1 || end < start) {
		throw new Error("Model response contained no JSON object.");
	}

	const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<
		string,
		unknown
	>;

	// Coerce to our known shape: keep strings, map everything else to null so a
	// stray number or nested object can't reach the database column.
	const extraction = {} as Extraction;
	for (const field of EXTRACTION_FIELDS) {
		const value = parsed[field];
		extraction[field] = typeof value === "string" ? value : null;
	}
	return extraction;
}

// Narrowed from the generated CloudflareEnv — AI/DB is all this route needs, and
// narrowing keeps the helper signatures readable.
type RouteEnv = {
	AI: { run: (...args: unknown[]) => Promise<unknown> };
	DB: D1Database;
};

// A hit skips PDF text extraction and the AI call entirely. `createdAt` is the
// original processing time, surfaced so the client can show how old a hit is.
async function readCached(
	env: RouteEnv,
	fileHash: string
): Promise<{ extraction: Extraction; createdAt: string } | null> {
	const row = await env.DB.prepare(
		`SELECT bank_name, statement_period_start, statement_period_end,
			total_deposits, total_withdrawals, ending_balance, account_holder,
			created_at
		 FROM statements WHERE file_hash = ?`
	)
		.bind(fileHash)
		.first<Record<keyof Extraction, string | null> & { created_at: string }>();

	if (!row) {
		return null;
	}

	// Rebuild the known shape from the stored columns so the cached response
	// matches a freshly-processed one field for field.
	const extraction = {} as Extraction;
	for (const field of EXTRACTION_FIELDS) {
		extraction[field] = row[field] ?? null;
	}
	return { extraction, createdAt: row.created_at };
}

// INSERT OR IGNORE keeps the file_hash UNIQUE constraint from erroring on a
// re-uploaded file (which the cache read serves before reaching here).
async function storeExtraction(
	env: RouteEnv,
	fileHash: string,
	fileName: string,
	model: string,
	extraction: Extraction
): Promise<void> {
	await env.DB.prepare(
		`INSERT OR IGNORE INTO statements (
			file_hash, file_name, model, bank_name,
			statement_period_start, statement_period_end,
			total_deposits, total_withdrawals, ending_balance,
			account_holder, raw_json
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	)
		.bind(
			fileHash,
			fileName,
			model,
			extraction.bank_name,
			extraction.statement_period_start,
			extraction.statement_period_end,
			extraction.total_deposits,
			extraction.total_withdrawals,
			extraction.ending_balance,
			extraction.account_holder,
			JSON.stringify(extraction)
		)
		.run();
}

// Text models return the output under `response`; OpenAI-compatible models (e.g.
// Llama 3.3 70B) nest it in `choices[0].message.content`. Read whichever is set.
function readModelText(aiResponse: unknown): string {
	const shape = aiResponse as {
		response?: unknown;
		choices?: { message?: { content?: unknown } }[];
	};

	if (typeof shape.response === "string") {
		return shape.response;
	}

	const content = shape.choices?.[0]?.message?.content;
	return typeof content === "string" ? content : "";
}

async function extractFromText(
	env: RouteEnv,
	model: AiModelId,
	text: string
): Promise<Extraction> {
	// The Workers AI typegen lags the live model catalog, so our allow-listed
	// IDs aren't in its `keyof AiModels` union and `run`'s return is a broad
	// union. Call through a narrowed, bound signature for a clean text-gen path.
	const runAi = env.AI.run.bind(env.AI) as unknown as (
		aiModel: AiModelId,
		input: {
			messages: { role: "system" | "user"; content: string }[];
		}
	) => Promise<unknown>;

	const aiResponse = await runAi(model, {
		messages: [
			{ role: "system", content: SYSTEM_PROMPT },
			{ role: "user", content: text.slice(0, MAX_STATEMENT_CHARS) },
		],
	});

	return parseExtraction(readModelText(aiResponse));
}

async function extractFromImage(
	env: RouteEnv,
	imageBytes: ArrayBuffer
): Promise<Extraction> {
	const runAi = env.AI.run.bind(env.AI) as unknown as (
		aiModel: string,
		input: {
			messages: { role: "system" | "user"; content: string }[];
			image: number[];
		}
	) => Promise<unknown>;

	const aiResponse = await runAi(VISION_MODEL, {
		messages: [
			{ role: "system", content: SYSTEM_PROMPT },
			{
				role: "user",
				content:
					"Extract the statement fields from this bank statement image.",
			},
		],
		// Pass the image as raw bytes — the vision schema also accepts a base64
		// data URL, but bytes avoid data-URL prefix quirks.
		image: [...new Uint8Array(imageBytes)],
	});

	return parseExtraction(readModelText(aiResponse));
}

export async function POST(request: Request) {
	const formData = await request.formData();

	const file = formData.get("file");
	const image = formData.get("image");
	const requestedModel = formData.get("model");

	if (!(file instanceof File)) {
		return Response.json(
			{ error: "No PDF file was uploaded." },
			{ status: 400 }
		);
	}

	// Reject any model that isn't on the shared allow-list before it reaches
	// env.AI.run; fall back to the default when the field is missing.
	const model: AiModelId =
		typeof requestedModel === "string" && isAllowedModel(requestedModel)
			? requestedModel
			: DEFAULT_MODEL;

	// The original PDF bytes key the cache/store regardless of which path ran,
	// so a re-uploaded file maps to the same row whether read as text or image.
	const bytes = await file.arrayBuffer();
	const { env } = getCloudflareContext() as unknown as { env: RouteEnv };

	// Same bytes → same hash → already processed: return the stored extraction and
	// skip parsing + the AI call. This also short-circuits the client's text→vision
	// retry — a re-uploaded scanned PDF hits the cache on its first (text-path) POST.
	const fileHash = await sha256Hex(bytes);
	const cached = await readCached(env, fileHash);
	if (cached) {
		return Response.json({
			result: cached.extraction,
			cached: true,
			processedAt: cached.createdAt,
		});
	}

	// The client only sends an image after the text path reported no text layer, so
	// read it with the vision model and record that model as the result's producer.
	const isVisionRequest = image instanceof File;
	if (isVisionRequest) {
		let extraction: Extraction;
		try {
			extraction = await extractFromImage(env, await image.arrayBuffer());
		} catch {
			return Response.json(
				{
					error:
						"We couldn't read the details from that statement. Please try again, or pick a different model.",
				},
				{ status: 502 }
			);
		}

		await storeExtraction(env, fileHash, file.name, VISION_MODEL, extraction);
		return Response.json({
			result: extraction,
			mode: "vision",
			processedAt: new Date().toISOString(),
		});
	}

	// Extract the PDF's text first — Workers AI text models can't take raw PDF bytes.
	let text: string;
	try {
		const pdf = await getDocumentProxy(new Uint8Array(bytes));
		const extracted = await extractText(pdf, { mergePages: true });
		text = extracted.text;
	} catch {
		return Response.json(
			{ error: "Could not read text from that PDF." },
			{ status: 422 }
		);
	}

	// Signal the client to render the page and retry on the vision path instead of
	// failing outright.
	const hasNoText = text.trim().length === 0;
	if (hasNoText) {
		return Response.json(
			{
				error: "No text found — reading it as a scanned image…",
				needsVision: true,
			},
			{ status: 422 }
		);
	}

	let extraction: Extraction;
	try {
		extraction = await extractFromText(env, model, text);
	} catch {
		return Response.json(
			{
				error:
					"We couldn't read the details from that statement. Please try again, or pick a different model.",
			},
			{ status: 502 }
		);
	}

	await storeExtraction(env, fileHash, file.name, model, extraction);
	return Response.json({
		result: extraction,
		mode: "text",
		processedAt: new Date().toISOString(),
	});
}
