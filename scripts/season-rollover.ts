/**
 * F4 — operator season rollover script. The calendar sync in
 * server.ts is the normal path; this script is for fixture
 * verification and for emergencies against a named DB file
 * (stop the service first, or work on a copy — see
 * docs/season-rollover-runbook.md).
 *
 * Usage:
 *   npx tsx scripts/season-rollover.ts --db /path/to/db.sqlite --dry-run
 *   npx tsx scripts/season-rollover.ts --db /path/to/db.sqlite --execute [--next "Season 2"]
 *
 * Without --next, the target is the calendar's current season
 * when the store is behind it, else the next season after the
 * stored one. Exactly-once is inherited from the rollover core:
 * a transition that has already run is refused, and a dry run
 * never mutates the file's standings, MMRs or current season.
 */

import fs from 'node:fs';
import { RankingDb } from '../src/game/rankingdb';
import { performRollover, previewRollover } from '../src/game/rollover';
import {
  parseSeasonNumber,
  seasonForDate,
  seasonWindow,
} from '../src/game/seasons';

function argValue(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

const dbPath = argValue('--db');
const dryRun = process.argv.includes('--dry-run');
const execute = process.argv.includes('--execute');

if (!dbPath || (!dryRun && !execute) || (dryRun && execute)) {
  console.error(
    'Usage: season-rollover.ts --db <file> (--dry-run | --execute) [--next "Season N"]'
  );
  process.exit(2);
}
if (!fs.existsSync(dbPath)) {
  console.error(`Refusing: no such DB file: ${dbPath}`);
  process.exit(2);
}

const db = new RankingDb(dbPath);
try {
  const profiles = db.loadProfiles();
  const finishedSeason = db.currentSeason();
  let nextSeason = argValue('--next');
  if (!nextSeason) {
    const finishedNumber = parseSeasonNumber(finishedSeason);
    if (finishedNumber === null) {
      console.error(
        `Refusing: stored season "${finishedSeason}" is not canonical and no --next was given`
      );
      process.exit(1);
    }
    // Default target: the calendar's season when it is ahead of
    // the store (catching up), otherwise the next season after
    // the stored one. Never the calendar when it is behind the
    // store — that transition would be refused anyway.
    const calendarNumber = seasonForDate(new Date()).number;
    nextSeason = seasonWindow(
      Math.max(calendarNumber, finishedNumber + 1)
    ).name;
  }
  const args = { db, profiles, finishedSeason, nextSeason };
  const result = dryRun
    ? previewRollover(args)
    : performRollover({
        ...args,
        saveProfile: (h) => {
          const p = profiles[h];
          if (p) db.saveProfile(p);
        },
        now: new Date(),
      });
  console.log(
    JSON.stringify(
      { db: dbPath, mode: dryRun ? 'dry-run' : 'execute', ...result },
      null,
      2
    )
  );
  if (!result.ok) process.exit(1);
} finally {
  db.close();
}
