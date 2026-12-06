import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { getDataStore, type FullBackupSnapshot } from '../server/dataStore.ts';
import { executeDriveRestore, verifyAndPrepareDriveRestore } from '../server/googleDriveBackup.ts';

function printUsage() {
  console.log(`Usage:
  npx tsx scripts/restore-from-backup.ts --file <path-to-json-or-json.gz> [--include-admin-accounts] [--dry-run]
  npx tsx scripts/restore-from-backup.ts --drive-file-id <google-drive-file-id> [--include-admin-accounts] [--dry-run]
`);
}

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const fileArg = getArgValue(args, '--file');
  const driveFileId = getArgValue(args, '--drive-file-id');
  const includeAdminAccounts = args.includes('--include-admin-accounts');
  const dryRun = args.includes('--dry-run');

  if (!fileArg && !driveFileId) {
    printUsage();
    process.exit(1);
  }

  if (driveFileId) {
    console.log(`Verifying Google Drive backup file ${driveFileId}...`);
    const verified = await verifyAndPrepareDriveRestore(driveFileId);
    console.log(`Verified ${verified.filename} (exported ${verified.exportedAt})`);
    console.log(`Gzip SHA-256: ${verified.gzipSha256}`);
    console.log(`Raw JSON SHA-256: ${verified.rawJsonSha256}`);
    console.log('Collection counts:', verified.counts);
    if (dryRun) {
      console.log('Dry run complete. No database records were modified.');
      return;
    }
    const result = await executeDriveRestore(driveFileId, { includeAdminAccounts });
    console.log('Restore completed successfully:', result.restoredCounts);
    return;
  }

  const resolvedPath = path.resolve(process.cwd(), fileArg!);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Backup file not found: ${resolvedPath}`);
  }
  const rawBuf = fs.readFileSync(resolvedPath);
  const fileSha = crypto.createHash('sha256').update(rawBuf).digest('hex');
  const jsonBuf = resolvedPath.endsWith('.gz') ? zlib.gunzipSync(rawBuf) : rawBuf;
  const parsed = JSON.parse(jsonBuf.toString('utf8')) as FullBackupSnapshot;

  if (!parsed || parsed.version !== 1 || !parsed.collections || !Array.isArray(parsed.collections.products)) {
    throw new Error('Invalid backup snapshot structure.');
  }

  console.log(`Verified local backup file: ${resolvedPath}`);
  console.log(`File SHA-256: ${fileSha}`);
  console.log(`Exported at: ${parsed.exportedAt}`);
  console.log('Collection counts:', parsed.counts);

  if (dryRun) {
    console.log('Dry run complete. No database records were modified.');
    return;
  }

  const { restoredCounts } = await getDataStore().restoreBusinessSnapshot(parsed, {
    includeAdminAccounts,
  });
  console.log('Restore completed successfully:', restoredCounts);
}

main().catch((err) => {
  console.error('Restore failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
