"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
	FileUp,
	Cpu,
	Sparkles,
	AlertCircle,
	CheckCircle2,
} from "lucide-react";
import { AI_MODELS, DEFAULT_MODEL } from "@/lib/models";

// Structured extraction returned by /api/ai — mirrors the `statements` columns.
type Extraction = {
	bank_name: string | null;
	statement_period_start: string | null;
	statement_period_end: string | null;
	total_deposits: string | null;
	total_withdrawals: string | null;
	ending_balance: string | null;
	account_holder: string | null;
};

// Field order + human labels for rendering the result card.
const RESULT_FIELDS: { key: keyof Extraction; label: string }[] = [
	{ key: "bank_name", label: "Bank" },
	{ key: "account_holder", label: "Account holder" },
	{ key: "statement_period_start", label: "Period start" },
	{ key: "statement_period_end", label: "Period end" },
	{ key: "total_deposits", label: "Total deposits" },
	{ key: "total_withdrawals", label: "Total withdrawals" },
	{ key: "ending_balance", label: "Ending balance" },
];

type ApiResponse = {
	result?: Extraction;
	error?: string;
	needsVision?: boolean;
	mode?: "text" | "vision";
	cached?: boolean;
	processedAt?: string;
};

// Renders a stored timestamp (D1 "YYYY-MM-DD HH:MM:SS" or ISO) as a localized
// medium date + short time.
function formatProcessedAt(raw: string): string {
	// D1's form is zone-less, so parse both as UTC (append Z when no zone present).
	const hasZone = /[zZ]|[+-]\d\d:?\d\d$/.test(raw);
	const isoish = raw.includes("T") ? raw : raw.replace(" ", "T");
	const date = new Date(hasZone ? isoish : `${isoish}Z`);

	if (Number.isNaN(date.getTime())) {
		return raw;
	}

	return date.toLocaleString(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	});
}

async function requestExtraction(fields: {
	file: File;
	model: string;
	image?: Blob;
}): Promise<{ ok: boolean; status: number; data: ApiResponse | null }> {
	const formData = new FormData();
	formData.append("file", fields.file);
	formData.append("model", fields.model);
	if (fields.image) {
		formData.append("image", fields.image, "page.png");
	}

	const res = await fetch("/api/ai", { method: "POST", body: formData });
	// An error response may not be JSON in our shape — fall back to null.
	const data = (await res.json().catch(() => null)) as ApiResponse | null;
	return { ok: res.ok, status: res.status, data };
}

async function renderFirstPageToPng(file: File): Promise<Blob> {
	// Lazy import keeps pdfjs out of the initial bundle; most PDFs never reach here.
	const pdfjs = await import("pdfjs-dist");
	pdfjs.GlobalWorkerOptions.workerSrc = new URL(
		"pdfjs-dist/build/pdf.worker.min.mjs",
		import.meta.url
	).toString();

	const data = new Uint8Array(await file.arrayBuffer());
	const pdf = await pdfjs.getDocument({ data }).promise;
	const page = await pdf.getPage(1);

	// Render at 2x so small print stays legible to the vision model.
	const viewport = page.getViewport({ scale: 2 });
	// canvas isn't available in the Worker runtime, so rasterize client-side here.
	const canvas = document.createElement("canvas");
	canvas.width = viewport.width;
	canvas.height = viewport.height;

	const context = canvas.getContext("2d");
	if (!context) {
		throw new Error("Could not get a 2D canvas context.");
	}

	await page.render({ canvas, canvasContext: context, viewport }).promise;

	return await new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(blob) =>
				blob
					? resolve(blob)
					: reject(new Error("Rendering the page failed.")),
			"image/png"
		);
	});
}


export default function Home() {

	const [file, setFile] = useState<File | null>(null);
	const [model, setModel] = useState<string>(DEFAULT_MODEL);
	const [result, setResult] = useState<Extraction | null>(null);
	const [cached, setCached] = useState(false);
	const [processedAt, setProcessedAt] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");
	const [loading, setLoading] = useState(false);


	async function submit() {

		if (!file) {
			return;
		}

		setLoading(true);
		setResult(null);
		setCached(false);
		setProcessedAt(null);
		setError("");

		// Human label for the chosen model, for the status line.
		const modelLabel =
			AI_MODELS.find((option) => option.id === model)?.label ?? model;

		try {
			// Phase 1: text path — fast and accurate for digital PDFs.
			setStatus(`Extracting the statement text and reading it with ${modelLabel}…`);
			const textAttempt = await requestExtraction({ file, model });
			if (textAttempt.ok && textAttempt.data?.result) {
				setResult(textAttempt.data.result);
				setCached(Boolean(textAttempt.data.cached));
				setProcessedAt(textAttempt.data.processedAt ?? null);
				return;
			}

			// Phase 2: the PDF has no text layer, so render the page here and
			// let the vision model read the image instead.
			const isScannedPdf =
				textAttempt.status === 422 &&
				Boolean(textAttempt.data?.needsVision);
			if (isScannedPdf) {
				// Phase 2a: rasterize the first page in the browser.
				setStatus("No text layer found — rendering the page as an image…");
				const image = await renderFirstPageToPng(file);

				// Phase 2b: hand the rendered image to the vision model.
				setStatus("Reading the scanned image with the vision model…");
				const visionAttempt = await requestExtraction({ file, model, image });

				if (visionAttempt.ok && visionAttempt.data?.result) {
					setResult(visionAttempt.data.result);
					setCached(Boolean(visionAttempt.data.cached));
					setProcessedAt(visionAttempt.data.processedAt ?? null);
				} else {
					setError(
						visionAttempt.data?.error ?? "Something went wrong."
					);
				}
				return;
			}

			setError(textAttempt.data?.error ?? "Something went wrong.");
		} catch {
			// fetch rejected, or rendering the scanned page failed.
			setError("Could not process that PDF. Please try again.");
		} finally {
			// Always clear the in-flight state so the button can't wedge on
			// "Processing..." when something above throws.
			setLoading(false);
			setStatus("");
		}
	}


	return (
		<main className="mx-auto max-w-3xl px-6 py-12 space-y-8">

			<header className="space-y-3 text-center">
				<Badge
					variant="secondary"
					className="gap-1.5 rounded-full px-3 py-1 text-accent-foreground"
				>
					<Sparkles className="size-3.5" />
					Powered by Workers AI
				</Badge>

				<h1 className="bg-gradient-to-br from-foreground via-foreground to-primary bg-clip-text text-4xl font-bold tracking-tight text-transparent sm:text-5xl">
					Bank Statement Parser
				</h1>

				<p className="mx-auto max-w-md text-balance text-muted-foreground">
					Upload a statement PDF and let AI pull out the bank, balances,
					and account details in seconds.
				</p>
			</header>


			<Card className="border-border/60 shadow-xl shadow-primary/5">
				<CardContent className="space-y-6 pt-6">

					<div className="space-y-2">
						<label className="flex items-center gap-2 text-sm font-medium">
							<FileUp className="size-4 text-primary" />
							Statement PDF
						</label>

						<Input
							type="file"
							accept="application/pdf"
							onChange={(e) => setFile(e.target.files?.[0] ?? null)}
							className="cursor-pointer file:cursor-pointer file:font-medium file:text-primary"
						/>
					</div>


					<div className="space-y-2">
						<label className="flex items-center gap-2 text-sm font-medium">
							<Cpu className="size-4 text-primary" />
							Model
						</label>

						<Select
							value={model}
							onValueChange={(value) => setModel(value ?? DEFAULT_MODEL)}
						>
							<SelectTrigger className="w-full">
								<SelectValue placeholder="Choose a model" />
							</SelectTrigger>

							<SelectContent>
								{AI_MODELS.map((option) => (
									<SelectItem
										key={option.id}
										value={option.id}
									>
										{option.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>


					<Button
						onClick={submit}
						disabled={loading || !file}
						size="lg"
						className="w-full gap-2 bg-gradient-to-br from-primary to-accent-foreground text-base font-semibold shadow-lg shadow-primary/25 transition-transform hover:scale-[1.01] active:scale-100"
					>
						{loading ? (
							"Processing…"
						) : (
							<>
								<Sparkles className="size-4" />
								Parse statement
							</>
						)}
					</Button>


					{loading && (
						<div className="space-y-2">
							<Progress value={null} className="w-full" />

							<div className="flex items-center gap-2 text-sm text-muted-foreground">
								<span
									className="size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
									aria-hidden="true"
								/>
								<span aria-live="polite">
									{status || "Working…"}
								</span>
							</div>
						</div>
					)}


					{error && (
						<p className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
							<AlertCircle className="size-4 shrink-0" />
							{error}
						</p>
					)}

				</CardContent>
			</Card>


			{result && (
				<Card className="border-border/60 shadow-xl shadow-primary/5">
					<CardHeader>
						<CardTitle className="flex items-center gap-2">
							<CheckCircle2 className="size-5 text-primary" />
							Result
							{cached && (
								<Badge variant="secondary">Cached</Badge>
							)}
						</CardTitle>

						{processedAt && (
							<p className="text-sm text-muted-foreground">
								{cached
									? `Cached from ${formatProcessedAt(processedAt)}`
									: `Processed ${formatProcessedAt(processedAt)}`}
							</p>
						)}
					</CardHeader>

					<CardContent>
						<dl className="grid gap-px overflow-hidden rounded-xl border border-border/60 bg-border/60 sm:grid-cols-2">
							{RESULT_FIELDS.map(({ key, label }) => (
								<div
									key={key}
									className="flex flex-col gap-1 bg-card p-4"
								>
									<dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
										{label}
									</dt>
									<dd className="font-medium">
										{result[key] ?? "—"}
									</dd>
								</div>
							))}
						</dl>
					</CardContent>
				</Card>
			)}

		</main>
	);
}
