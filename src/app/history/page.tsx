import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { History as HistoryIcon, Inbox } from "lucide-react";
import { AI_MODELS, VISION_MODEL } from "@/lib/models";

export const dynamic = "force-dynamic";

// One stored extraction — mirrors the columns of the `statements` table the
// parse route writes to.
type Statement = {
	id: number;
	file_name: string;
	model: string;
	bank_name: string | null;
	statement_period_start: string | null;
	statement_period_end: string | null;
	total_deposits: string | null;
	total_withdrawals: string | null;
	ending_balance: string | null;
	account_holder: string | null;
	created_at: string;
};

// Human label for a stored model id — the switcher models plus the auto-selected
// vision model; falls back to the raw id if the catalog changes under old rows.
function modelLabel(id: string): string {
	if (id === VISION_MODEL) {
		return "Llama 3.2 11B Vision";
	}
	return AI_MODELS.find((model) => model.id === id)?.label ?? id;
}

// Amounts are stored as plain numeric strings (no currency symbol or grouping);
// render them grouped for scanning, but leave a non-numeric value untouched.
function formatAmount(value: string | null): string {
	if (value === null || value.trim() === "") {
		return "—";
	}

	const numeric = Number(value);
	if (Number.isNaN(numeric)) {
		return value;
	}

	return numeric.toLocaleString(undefined, {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	});
}

// Parse the zone-less UTC timestamp as UTC, then render in the server's locale.
function formatProcessedAt(raw: string): string {
	const date = new Date(`${raw.replace(" ", "T")}Z`);
	if (Number.isNaN(date.getTime())) {
		return raw;
	}

	return date.toLocaleString(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	});
}

// Show the statement period as a "start – end" range
function formatPeriod(start: string | null, end: string | null): string {
	if (!start && !end) {
		return "—";
	}
	return `${start ?? "—"} – ${end ?? "—"}`;
}

export default async function History() {
	const { env } = getCloudflareContext();

	const query = await env.DB
		.prepare("SELECT * FROM statements ORDER BY created_at DESC")
		.all<Statement>();

	const statements = query.results;

	return (
		<main className="mx-auto max-w-6xl px-6 py-12 space-y-6">
			<header className="flex items-center justify-between gap-4">
				<div className="flex items-center gap-3">
					<span className="flex size-11 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-accent-foreground text-primary-foreground shadow-lg shadow-primary/25">
						<HistoryIcon className="size-5" />
					</span>
					<div>
						<h1 className="text-3xl font-bold tracking-tight">
							History
						</h1>
						<p className="text-sm text-muted-foreground">
							Previously parsed statements
						</p>
					</div>
				</div>

				{statements.length > 0 && (
					<Badge variant="secondary" className="rounded-full px-3 py-1">
						{statements.length}{" "}
						{statements.length === 1 ? "statement" : "statements"}
					</Badge>
				)}
			</header>

			{statements.length === 0 ? (
				<Card className="flex flex-col items-center gap-3 border-dashed border-border/60 py-16 text-center">
					<span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
						<Inbox className="size-6" />
					</span>
					<p className="text-sm text-muted-foreground">
						No statements parsed yet.
					</p>
				</Card>
			) : (
				<Card className="overflow-hidden border-border/60 py-0 shadow-xl shadow-primary/5">
					<Table>
						<TableHeader>
							<TableRow className="bg-muted/50 hover:bg-muted/50">
								<TableHead>File</TableHead>
								<TableHead>Bank</TableHead>
								<TableHead>Account holder</TableHead>
								<TableHead>Period</TableHead>
								<TableHead className="text-right">Deposits</TableHead>
								<TableHead className="text-right">Withdrawals</TableHead>
								<TableHead className="text-right">Ending balance</TableHead>
								<TableHead>Model</TableHead>
								<TableHead>Processed</TableHead>
							</TableRow>
						</TableHeader>

						<TableBody>
							{statements.map((item) => (
								<TableRow key={item.id} className="transition-colors">
									<TableCell className="font-medium">
										{item.file_name}
									</TableCell>
									<TableCell>{item.bank_name ?? "—"}</TableCell>
									<TableCell>{item.account_holder ?? "—"}</TableCell>
									<TableCell>
										{formatPeriod(
											item.statement_period_start,
											item.statement_period_end
										)}
									</TableCell>
									<TableCell className="text-right font-mono tabular-nums">
										{formatAmount(item.total_deposits)}
									</TableCell>
									<TableCell className="text-right font-mono tabular-nums">
										{formatAmount(item.total_withdrawals)}
									</TableCell>
									<TableCell className="text-right font-mono tabular-nums">
										{formatAmount(item.ending_balance)}
									</TableCell>
									<TableCell>
										<Badge variant="secondary" className="font-normal">
											{modelLabel(item.model)}
										</Badge>
									</TableCell>
									<TableCell className="whitespace-nowrap text-muted-foreground">
										{formatProcessedAt(item.created_at)}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</Card>
			)}
		</main>
	);
}
