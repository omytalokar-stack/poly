import { config } from '../src/config.js';
import {
  runLivePreflight,
  sanitizeLivePreflightError,
} from '../src/services/livePreflight.js';

const result = await runLivePreflight();

for (const check of result.checks) {
  console.log(`[${check.status}] ${check.name}`);
  if (check.error) {
    console.error(`  ${sanitizeLivePreflightError(check.error, config)}`);
    continue;
  }

  const detail = check.detail;
  if (check.name === 'Auth & Balance') {
    console.log(`  Available USD buying power: $${detail.availableBalanceUsd.toFixed(2)}`);
  } else if (check.name === 'Open Positions & Orders') {
    console.log(`  Open positions: ${detail.positions.length}`);
    for (const position of detail.positions) {
      console.log(`    ${position.marketSlug}: net position ${position.quantity}`);
    }
    console.log(`  Open orders: ${detail.orders.length}`);
    for (const order of detail.orders) {
      console.log(
        `    ${order.marketSlug}: ${order.state}${order.id ? ` (id ${order.id})` : ''}`,
      );
    }
  } else if (check.name === 'Scanner Slug Compatibility') {
    const slugResults = detail?.slugResults || [];
    for (const result of slugResults) {
      if (result.kind === 'match') {
        console.log(
          `  MATCH ${result.slug}${result.open ? ' (active/open)' : ' (found, but not active/open)'}`,
        );
      } else if (result.kind === 'mismatch') {
        console.log(
          `  MISMATCH ${result.slug} (Polymarket US returned ${result.returnedSlug || 'no slug'})`,
        );
      } else if (result.kind === 'missing') {
        console.log(`  MISSING ${result.slug} (not found on Polymarket US)`);
      } else {
        console.log(
          `  LOOKUP ERROR ${result.slug}: ${sanitizeLivePreflightError(result.error, config)}`,
        );
      }
    }
    if (check.status === 'PASS') {
      console.log(`  Matched ${detail.matchedSlugs.length} active/open markets`);
    }
  } else if (check.name === 'Dry-Run Order Sizing') {
    for (const order of detail.simulatedOrders) {
      console.log(
        `  DRY RUN ${order.side}: stake $${order.stakeUsd.toFixed(2)}, selected odds ${order.selectedOutcomePrice}, YES limit ${order.yesPrice}, quantity ${order.quantity}`,
      );
    }
    console.log(`  ${detail.summary}`);
  }
}

console.log('\nPreflight summary');
console.log(`Overall: ${result.summary.status} (${result.summary.passed}/${result.summary.total})`);
if (result.summary.status !== 'PASS') process.exitCode = 1;
