/**
 * Estimated Vertex AI cost per user, from the usage the functions record
 * (users/{uid}/aiUsage/{YYYY-MM-DD}, `cost` map; see src/usageCost.ts).
 * Read-only. Not deployed.
 *
 * One-time setup (opens a browser):
 *   gcloud auth application-default login
 *
 * Run from the functions/ directory (tsx is fetched by npx; nothing is installed):
 *   npx tsx scripts/ai-cost-report.ts --project <gcp-project-id> --from 2026-12-01 --to 2026-12-31
 *
 * The numbers are list-price estimates from src/aiPrices.ts. Compare the total with
 * Google Cloud Billing > Reports, filtered to the Vertex AI service, for the same dates.
 * Days recorded before cost recording was deployed have counts but no cost.
 */

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { buildReport, DayUsage } from '../src/costReport';
import { AI_PRICES, priceTableByKey } from '../src/aiPrices';

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const project = arg('project');
const from = arg('from');
const to = arg('to');
if (!project || !from || !to || !DATE.test(from) || !DATE.test(to) || from > to) {
    console.error(
        'Usage: npx tsx scripts/ai-cost-report.ts --project <id> --from YYYY-MM-DD --to YYYY-MM-DD'
    );
    process.exit(1);
}

const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;
const short = (uid: string) => `${uid.slice(0, 6)}...`;

async function main() {
    initializeApp({ credential: applicationDefault(), projectId: project });
    const snap = await getFirestore().collectionGroup('aiUsage').get();

    const days: DayUsage[] = [];
    for (const doc of snap.docs) {
        // Day documents only (m-YYYY-MM holds the monthly image count).
        if (!DATE.test(doc.id) || doc.id < from! || doc.id > to!) continue;
        const uid = doc.ref.parent.parent?.id;
        if (uid) days.push({ uid, day: doc.id, data: doc.data() });
    }

    const r = buildReport(days, priceTableByKey());
    console.log(`\nAI cost estimate, ${from} to ${to} (UTC days), project ${project}`);
    console.log(`Day documents read: ${days.length}`);
    console.log(`Active users: ${r.activeUsers}`);
    if (r.usersWithoutCostRecord > 0) {
        console.log(
            `  ${r.usersWithoutCostRecord} of them have usage but no cost record (before recording began): counted as $0`
        );
    }
    console.log(`Total estimated cost: ${usd(r.totalUsd)}`);

    console.log('\nBy feature:');
    for (const [k, v] of Object.entries(r.byFeature).sort((a, b) => b[1] - a[1])) {
        console.log(`  ${k.padEnd(22)} ${usd(v)}`);
    }
    console.log('\nBy model:');
    for (const [k, v] of Object.entries(r.byModel).sort((a, b) => b[1] - a[1])) {
        console.log(`  ${k.padEnd(34)} ${usd(v)}`);
    }

    console.log(`\nEntries (analyzeEntry + analyzeTranscript calls): ${r.entries}`);
    if (r.costPerEntry !== null) {
        console.log(`  All cost per entry:            ${usd(r.costPerEntry)}`);
        console.log(`  Entry pipeline cost per entry: ${usd(r.costPerEntryPipeline ?? 0)}`);
        console.log('  (pipeline = transcribeEntry + analyzeEntry + analyzeTranscript)');
    }

    console.log('\nCost per active user:');
    console.log(`  Median: ${usd(r.perUser.median)}`);
    console.log(`  Mean:   ${usd(r.perUser.mean)}`);
    console.log('  Heaviest:');
    for (const u of r.perUser.heaviest) console.log(`    ${short(u.uid)}  ${usd(u.usd)}`);

    const unknown = Object.entries(r.unknown);
    console.log('\nModels with unknown prices (left out of the totals above):');
    if (unknown.length === 0) console.log('  none');
    for (const [k, v] of unknown) {
        console.log(`  ${k}: ${v.calls} calls; missing ${v.missing.join(', ')}`);
    }
    if (r.estimatedModels.length > 0) {
        console.log(
            `\nToken counts estimated (characters / 4) for: ${r.estimatedModels.join(', ')}`
        );
    }
    const stale = Object.entries(AI_PRICES)
        .map(([id, p]) => `${id} (${p.checkedOn})`)
        .join(', ');
    console.log(`\nPrices checked: ${stale}`);
    console.log(
        'Compare the total with Google Cloud Billing > Reports, filtered to Vertex AI, same dates.\n'
    );
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
