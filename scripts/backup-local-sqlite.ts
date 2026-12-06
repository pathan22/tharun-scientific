import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface FileBackupEntry {
  sourceRelPath: string;
  backupRelPath: string;
  sizeBytes: number;
  sha256: string;
}

interface BackupManifest {
  createdAt: string;
  backupDir: string;
  sqliteIntegrityLive: string;
  sqliteIntegritySnapshot: string;
  tableRowCounts: Record<string, number>;
  files: FileBackupEntry[];
  verified: boolean;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function copyDirectoryRecursive(
  srcDir: string,
  destDir: string,
  rootDir: string,
  backupRoot: string,
  entries: FileBackupEntry[]
): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  const items = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const item of items) {
    const srcPath = path.join(srcDir, item.name);
    const destPath = path.join(destDir, item.name);
    if (item.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath, rootDir, backupRoot, entries);
    } else if (item.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      const stat = fs.statSync(destPath);
      entries.push({
        sourceRelPath: path.relative(rootDir, srcPath),
        backupRelPath: path.relative(backupRoot, destPath),
        sizeBytes: stat.size,
        sha256: sha256File(destPath),
      });
    }
  }
}

function getAllTableCounts(db: DatabaseSync): {
  integrity: string;
  counts: Record<string, number>;
  rowsByTable: Record<string, unknown[]>;
} {
  const integrityRow = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
  const integrity = String(integrityRow?.integrity_check || 'unknown');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
    .all() as Array<{ name: string }>;

  const counts: Record<string, number> = {};
  const rowsByTable: Record<string, unknown[]> = {};
  for (const t of tables) {
    const rows = db.prepare(`SELECT * FROM "${t.name.replace(/"/g, '""')}"`).all();
    counts[t.name] = rows.length;
    rowsByTable[t.name] = rows;
  }
  return { integrity, counts, rowsByTable };
}

function main(): void {
  const rootDir = process.cwd();
  const dataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(rootDir, 'data');
  const uploadsDir = process.env.UPLOADS_DIR
    ? path.resolve(process.env.UPLOADS_DIR)
    : path.resolve(rootDir, 'uploads');
  const invoiceAssetsDir = path.resolve(rootDir, 'public', 'assets', 'invoice');

  const liveDbPath = path.resolve(dataDir, 'tharun_scientific.db');
  if (!fs.existsSync(liveDbPath)) {
    throw new Error(`SQLite database not found at ${liveDbPath}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.resolve(rootDir, 'backups', `pre-migration-${stamp}`);
  const rawDbBackupDir = path.join(backupRoot, 'raw-sqlite');
  const consolidatedDir = path.join(backupRoot, 'sqlite-consolidated');
  const jsonExportDir = path.join(backupRoot, 'json-export');

  fs.mkdirSync(rawDbBackupDir, { recursive: true });
  fs.mkdirSync(consolidatedDir, { recursive: true });
  fs.mkdirSync(jsonExportDir, { recursive: true });

  const entries: FileBackupEntry[] = [];

  // 1. Copy raw SQLite main DB, WAL, and SHM files non-destructively
  const sqliteFiles = ['tharun_scientific.db', 'tharun_scientific.db-wal', 'tharun_scientific.db-shm'];
  for (const fname of sqliteFiles) {
    const src = path.join(dataDir, fname);
    if (fs.existsSync(src)) {
      const dest = path.join(rawDbBackupDir, fname);
      fs.copyFileSync(src, dest);
      const stat = fs.statSync(dest);
      entries.push({
        sourceRelPath: path.relative(rootDir, src),
        backupRelPath: path.relative(backupRoot, dest),
        sizeBytes: stat.size,
        sha256: sha256File(dest),
      });
    }
  }

  // 2. Build consolidated single-file SQLite snapshot using a temporary copy (never modifying live DB or raw-sqlite)
  const tmpSnapPath = path.join(consolidatedDir, '.tmp_checkpoint.db');
  for (const fname of sqliteFiles) {
    const src = path.join(dataDir, fname);
    if (fs.existsSync(src)) {
      const tmpDest =
        fname === 'tharun_scientific.db'
          ? tmpSnapPath
          : path.join(consolidatedDir, `.tmp_checkpoint.db${fname.slice('tharun_scientific.db'.length)}`);
      fs.copyFileSync(src, tmpDest);
    }
  }
  const snapshotDbPath = path.join(consolidatedDir, 'tharun_scientific.snapshot.db');
  const tmpSnapDb = new DatabaseSync(tmpSnapPath);
  try {
    tmpSnapDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } finally {
    tmpSnapDb.close();
  }
  fs.copyFileSync(tmpSnapPath, snapshotDbPath);
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${tmpSnapPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  entries.push({
    sourceRelPath: path.relative(rootDir, liveDbPath),
    backupRelPath: path.relative(backupRoot, snapshotDbPath),
    sizeBytes: fs.statSync(snapshotDbPath).size,
    sha256: sha256File(snapshotDbPath),
  });

  // 3. Export complete read-only JSON snapshot of all SQLite tables
  const liveDb = new DatabaseSync(liveDbPath, { readOnly: true });
  let liveInspection: ReturnType<typeof getAllTableCounts>;
  try {
    liveInspection = getAllTableCounts(liveDb);
  } finally {
    liveDb.close();
  }

  const jsonExportPath = path.join(jsonExportDir, 'sqlite-full-export.json');
  fs.writeFileSync(
    jsonExportPath,
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        integrity: liveInspection.integrity,
        tableRowCounts: liveInspection.counts,
        tables: liveInspection.rowsByTable,
      },
      null,
      2
    ),
    'utf8'
  );
  entries.push({
    sourceRelPath: path.relative(rootDir, liveDbPath),
    backupRelPath: path.relative(backupRoot, jsonExportPath),
    sizeBytes: fs.statSync(jsonExportPath).size,
    sha256: sha256File(jsonExportPath),
  });

  // 4. Copy uploads/, data/payment_proofs/, and public/assets/invoice/
  copyDirectoryRecursive(
    uploadsDir,
    path.join(backupRoot, 'uploads'),
    rootDir,
    backupRoot,
    entries
  );
  copyDirectoryRecursive(
    path.join(dataDir, 'payment_proofs'),
    path.join(backupRoot, 'payment_proofs'),
    rootDir,
    backupRoot,
    entries
  );
  copyDirectoryRecursive(
    invoiceAssetsDir,
    path.join(backupRoot, 'public-invoice-assets'),
    rootDir,
    backupRoot,
    entries
  );

  // 5. Verify integrity, checksums, and table row counts against snapshot + JSON export
  const snapshotDb = new DatabaseSync(snapshotDbPath, { readOnly: true });
  let snapInspection: ReturnType<typeof getAllTableCounts>;
  try {
    snapInspection = getAllTableCounts(snapshotDb);
  } finally {
    snapshotDb.close();
  }

  if (liveInspection.integrity !== 'ok' || snapInspection.integrity !== 'ok') {
    throw new Error(
      `SQLite integrity verification failed (live=${liveInspection.integrity}, snapshot=${snapInspection.integrity})`
    );
  }

  for (const [tableName, liveCount] of Object.entries(liveInspection.counts)) {
    const snapCount = snapInspection.counts[tableName];
    if (snapCount !== liveCount) {
      throw new Error(
        `Row count mismatch for table "${tableName}": live=${liveCount}, snapshot=${snapCount}`
      );
    }
  }

  const parsedJson = JSON.parse(fs.readFileSync(jsonExportPath, 'utf8')) as {
    tables: Record<string, unknown[]>;
  };
  for (const [tableName, liveCount] of Object.entries(liveInspection.counts)) {
    const jsonCount = parsedJson.tables[tableName]?.length ?? -1;
    if (jsonCount !== liveCount) {
      throw new Error(
        `JSON export count mismatch for table "${tableName}": live=${liveCount}, json=${jsonCount}`
      );
    }
  }

  for (const entry of entries) {
    const backupFile = path.join(backupRoot, entry.backupRelPath);
    if (!fs.existsSync(backupFile)) {
      throw new Error(`Missing backup file during verification: ${backupFile}`);
    }
    const actualSha = sha256File(backupFile);
    if (actualSha !== entry.sha256) {
      throw new Error(`Checksum mismatch on backup file: ${entry.backupRelPath}`);
    }
    // Verify non-derived files match live source checksums
    if (
      !entry.backupRelPath.startsWith('sqlite-consolidated/') &&
      !entry.backupRelPath.startsWith('json-export/')
    ) {
      const sourceFile = path.resolve(rootDir, entry.sourceRelPath);
      const sourceSha = sha256File(sourceFile);
      if (sourceSha !== entry.sha256) {
        throw new Error(`Source vs backup checksum mismatch for ${entry.sourceRelPath}`);
      }
    }
  }

  const manifest: BackupManifest = {
    createdAt: new Date().toISOString(),
    backupDir: path.relative(rootDir, backupRoot),
    sqliteIntegrityLive: liveInspection.integrity,
    sqliteIntegritySnapshot: snapInspection.integrity,
    tableRowCounts: liveInspection.counts,
    files: entries,
    verified: true,
  };

  fs.writeFileSync(path.join(backupRoot, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  console.log(`Backup created & verified: ${manifest.backupDir}`);
  console.log(`Live integrity: ${manifest.sqliteIntegrityLive} | Snapshot integrity: ${manifest.sqliteIntegritySnapshot}`);
  console.log(`Total files backed up & SHA-256 verified: ${manifest.files.length}`);
  console.log('Table row counts:', JSON.stringify(manifest.tableRowCounts));
}

main();
