import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Link2,
  Link2Off,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  BackupLogEntry,
  BackupStorageStatus,
  GoogleDriveBackupFileEntry,
} from '../../types/store';

interface BackupsTabProps {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  onRestored: () => Promise<void>;
}

interface VerifiedRestorePreview {
  fileId: string;
  filename: string;
  gzipSha256: string;
  rawJsonSha256: string;
  expectedSha256Matched: boolean;
  exportedAt: string;
  projectId: string;
  databaseId: string;
  counts: Record<string, number>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? Math.round(val * 10) / 10 : val.toFixed(2)} ${units[idx]}`;
}

export function BackupsTab({ adminFetch, showToast, onRestored }: BackupsTabProps) {
  const [status, setStatus] = useState<BackupStorageStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [pendingAuthUrl, setPendingAuthUrl] = useState<string | null>(null);
  const [generatingAuthUrl, setGeneratingAuthUrl] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [runningBackup, setRunningBackup] = useState(false);
  const [files, setFiles] = useState<GoogleDriveBackupFileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [folderFilter, setFolderFilter] = useState<string>('all');

  const [verifyingFileId, setVerifyingFileId] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<VerifiedRestorePreview | null>(null);
  const [includeAdminAccounts, setIncludeAdminAccounts] = useState(false);
  const [executingRestore, setExecutingRestore] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const res = await adminFetch('/api/admin/backups/status');
      const payload = (await res.json()) as BackupStorageStatus & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Failed to load backup and storage status.');
      }
      setStatus(payload);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to fetch backup status.');
    } finally {
      setLoadingStatus(false);
    }
  }, [adminFetch]);

  const loadDriveFiles = useCallback(async () => {
    setLoadingFiles(true);
    setFilesError(null);
    try {
      const res = await adminFetch('/api/admin/backups/files');
      const payload = (await res.json()) as {
        ok?: boolean;
        files?: GoogleDriveBackupFileEntry[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'Unable to list Google Drive backup files.');
      }
      setFiles(Array.isArray(payload.files) ? payload.files : []);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Unable to load Drive files.');
    } finally {
      setLoadingFiles(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (status?.googleDrive?.connected) {
      loadDriveFiles();
    } else {
      setFiles([]);
    }
  }, [status?.googleDrive?.connected, loadDriveFiles]);

  // Listen for OAuth completion message posted from callback window
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const msg = ev.data as {
        type?: string;
        ok?: boolean;
        connectedEmail?: string;
        error?: string;
      } | null;
      if (!msg || msg.type !== 'tharun-drive-oauth') return;
      setPendingAuthUrl(null);
      if (msg.ok) {
        showToast(
          `Google Drive authorized for ${msg.connectedEmail || 'owner account'}.`,
          'success'
        );
        loadStatus();
      } else {
        showToast(msg.error || 'Google Drive authorization failed.', 'error');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadStatus, showToast]);

  const handlePrepareDriveAuth = async () => {
    setGeneratingAuthUrl(true);
    setPendingAuthUrl(null);
    try {
      const res = await adminFetch('/api/admin/backups/google-drive/auth-url', {
        method: 'POST',
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        authUrl?: string;
        error?: string;
      };
      if (!res.ok || !payload.authUrl) {
        throw new Error(payload.error || 'Unable to start Google Drive authorization.');
      }
      setPendingAuthUrl(payload.authUrl);
      showToast('Authorization link ready. Click Continue to Google Consent.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to prepare OAuth URL.', 'error');
    } finally {
      setGeneratingAuthUrl(false);
    }
  };

  const handleDisconnectDrive = async () => {
    setDisconnecting(true);
    try {
      const res = await adminFetch('/api/admin/backups/google-drive/disconnect', {
        method: 'POST',
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Failed to disconnect Google Drive.');
      }
      setConfirmDisconnect(false);
      setPendingAuthUrl(null);
      setFiles([]);
      showToast('Google Drive disconnected and token revoked.', 'success');
      await loadStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to disconnect Drive.', 'error');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleRunManualBackup = async () => {
    setRunningBackup(true);
    try {
      const res = await adminFetch('/api/admin/backups/run', { method: 'POST' });
      const payload = (await res.json()) as {
        ok?: boolean;
        backup?: BackupLogEntry;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'Backup execution failed.');
      }
      const b = payload.backup;
      showToast(
        b?.status === 'partial'
          ? `Backup completed with ${b.errors.length} warning(s).`
          : 'Full cloud backup completed and verified on Google Drive.',
        b?.status === 'partial' ? 'info' : 'success'
      );
      await loadStatus();
      await loadDriveFiles();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Backup failed.', 'error');
    } finally {
      setRunningBackup(false);
    }
  };

  const handleVerifySnapshotForRestore = async (fileId: string) => {
    setVerifyingFileId(fileId);
    try {
      const res = await adminFetch('/api/admin/backups/restore/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId }),
      });
      const payload = (await res.json()) as VerifiedRestorePreview & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Snapshot checksum verification failed.');
      }
      setIncludeAdminAccounts(false);
      setRestorePreview(payload);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to verify snapshot.', 'error');
    } finally {
      setVerifyingFileId(null);
    }
  };

  const handleExecuteRestore = async () => {
    if (!restorePreview) return;
    setExecutingRestore(true);
    try {
      const res = await adminFetch('/api/admin/backups/restore/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileId: restorePreview.fileId,
          includeAdminAccounts,
        }),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        filename?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'Restore failed.');
      }
      showToast(
        `Restored database from ${payload.filename || restorePreview.filename}.`,
        'success'
      );
      setRestorePreview(null);
      await onRestored();
      await loadStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Restore failed.', 'error');
    } finally {
      setExecutingRestore(false);
    }
  };

  const folderNames = Array.from(new Set(files.map((f) => f.folderName))).sort();
  const visibleFiles =
    folderFilter === 'all' ? files : files.filter((f) => f.folderName === folderFilter);

  return (
    <div className="no-print space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0F2547] dark:text-slate-100">
            Cloud Storage & Automated Google Drive Backups
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Primary database on Firebase Firestore (Spark free tier), persistent media on Cloudflare R2, and automated encrypted-OAuth backups to the owner&apos;s Google One 5 TB Drive.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            loadStatus();
            if (status?.googleDrive?.connected) loadDriveFiles();
          }}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          Refresh Health
        </button>
      </div>

      {statusError && (
        <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{statusError}</span>
        </div>
      )}

      {/* 3-Column Infrastructure Status Cards */}
      {status && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Firebase Firestore Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#0F2547] dark:text-slate-100">
                <Database className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                <h3 className="font-display text-sm font-bold">Firebase Firestore DB</h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  status.firebase.connected
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : status.firebase.mode === 'sqlite_preview_fallback'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    : 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                }`}
              >
                {status.firebase.connected
                  ? 'Connected'
                  : status.firebase.mode === 'sqlite_preview_fallback'
                  ? 'Local Dev Preview'
                  : 'Action Needed'}
              </span>
            </div>
            <dl className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400">
              <div className="flex justify-between gap-2">
                <dt>Project ID:</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">{status.firebase.projectId}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Database ID:</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">{status.firebase.databaseId}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Data Engine Mode:</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">{status.firebase.mode}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Credential Source:</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">{status.firebase.credentialSource}</dd>
              </div>
            </dl>
            {status.firebase.error && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 p-2 rounded-lg">
                {status.firebase.error}
              </p>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
              Runs strictly on Spark plan (no Blaze billing or Firebase Cloud Storage required).
            </p>
          </div>

          {/* Cloudflare R2 Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#0F2547] dark:text-slate-100">
                <Cloud className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                <h3 className="font-display text-sm font-bold">Cloudflare R2 Storage</h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  status.r2.publicBucket.accessible && status.r2.privateBucket.accessible
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : status.r2.configured
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {status.r2.publicBucket.accessible && status.r2.privateBucket.accessible
                  ? 'Buckets Live'
                  : status.r2.configured
                  ? 'Partial'
                  : 'Not Configured'}
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
                <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-200">
                  <span>Public Bucket ({status.r2.publicBucket.bucketName})</span>
                  <span>{status.r2.publicBucket.objectCount} files</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  <span>Size: {formatBytes(status.r2.publicBucket.totalBytes)}</span>
                  <span>{status.r2.publicBucket.accessible ? 'Accessible' : 'Offline'}</span>
                </div>
                {status.r2.publicBucket.error && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                    {status.r2.publicBucket.error}
                  </p>
                )}
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
                <div className="flex justify-between font-semibold text-slate-800 dark:text-slate-200">
                  <span>Private Bucket ({status.r2.privateBucket.bucketName})</span>
                  <span>{status.r2.privateBucket.objectCount} files</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  <span>Size: {formatBytes(status.r2.privateBucket.totalBytes)}</span>
                  <span>Signed TTL: {status.r2.signedUrlTtlSeconds}s</span>
                </div>
                {status.r2.privateBucket.error && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                    {status.r2.privateBucket.error}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Google Drive Backup Destination Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#0F2547] dark:text-slate-100">
                <HardDrive className="w-5 h-5 text-[#0891B2] dark:text-cyan-400" />
                <h3 className="font-display text-sm font-bold">Google Drive (5 TB)</h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  status.googleDrive.connected
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                {status.googleDrive.connected ? 'Verified Owner' : 'Not Connected'}
              </span>
            </div>

            <dl className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400">
              <div className="flex justify-between gap-2">
                <dt>Required Owner:</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">
                  {status.googleDrive.requiredOwnerEmail}
                </dd>
              </div>
              {status.googleDrive.connectedEmail && (
                <div className="flex justify-between gap-2">
                  <dt>Connected Email:</dt>
                  <dd className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                    {status.googleDrive.connectedEmail}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt>Token Encryption:</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-200">
                  {status.googleDrive.encryptionKeyConfigured ? 'AES-256-GCM Active' : 'Key Missing'}
                </dd>
              </div>
              {status.googleDrive.storageQuota && status.googleDrive.storageQuota.limitBytes > 0 && (
                <div className="flex justify-between gap-2">
                  <dt>Drive Space Used:</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-200">
                    {formatBytes(status.googleDrive.storageQuota.usageBytes)} /{' '}
                    {formatBytes(status.googleDrive.storageQuota.limitBytes)}
                  </dd>
                </div>
              )}
            </dl>

            {status.googleDrive.error && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 p-2 rounded-lg">
                {status.googleDrive.error}
              </p>
            )}

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
              {status.googleDrive.connected ? (
                <>
                  <button
                    type="button"
                    onClick={handleRunManualBackup}
                    disabled={runningBackup || status.scheduler.backupRunning}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer disabled:opacity-60"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {runningBackup ? 'Backing Up...' : 'Back Up Now'}
                  </button>
                  {status.googleDrive.rootFolderUrl && (
                    <a
                      href={status.googleDrive.rootFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Open Drive Folder
                    </a>
                  )}
                  {!confirmDisconnect ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer"
                    >
                      <Link2Off className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={disconnecting}
                        onClick={handleDisconnectDrive}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-rose-600 text-white rounded cursor-pointer disabled:opacity-60"
                      >
                        {disconnecting ? 'Revoking...' : 'Confirm Revoke'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnect(false)}
                        className="px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="w-full space-y-2">
                  <button
                    type="button"
                    onClick={handlePrepareDriveAuth}
                    disabled={generatingAuthUrl}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#0F2547] dark:bg-cyan-600 text-white rounded-lg hover:bg-[#163361] dark:hover:bg-cyan-500 cursor-pointer disabled:opacity-60"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {generatingAuthUrl ? 'Preparing OAuth Link...' : 'Authorize Owner Google Drive'}
                  </button>
                  {pendingAuthUrl && (
                    <a
                      href={pendingAuthUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                    >
                      Continue to Google Consent ({status.googleDrive.requiredOwnerEmail})
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Scheduler & Render Cron Card */}
      {status && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[#0F2547] dark:text-slate-100">
              <Clock className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
              <span>Scheduled Backup Policy</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Cron endpoint <code className="font-mono">POST /api/cron/backup</code>:{' '}
              <strong>{status.scheduler.cronSecretConfigured ? 'CRON_BACKUP_SECRET active' : 'Secret not configured'}</strong>{' '}
              · In-process scheduler: <strong>{status.scheduler.inProcessEnabled ? `Enabled (${status.scheduler.cronTimeUtc})` : 'Disabled (use Render Cron Job)'}</strong>
            </p>
            {status.scheduler.renderFreeSleepWarning && (
              <p className="text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Render web services may sleep on free/idle tiers; configure an external Render Cron Job calling POST /api/cron/backup for reliable daily backups.
              </p>
            )}
          </div>

          <div className="text-right shrink-0">
            {status.lastSuccessfulBackup ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  Last backup: {new Date(status.lastSuccessfulBackup.startedAt).toLocaleString('en-IN')}
                </span>
              </div>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">No completed backup recorded yet</span>
            )}
          </div>
        </div>
      )}

      {/* Google Drive Backup Archives & Verified Restore */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
              Google Drive Backup Files & Disaster Recovery Restore
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select any Firestore snapshot (<code className="font-mono">.json.gz</code>) to verify SHA-256 integrity before restoring.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {folderNames.length > 0 && (
              <select
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200"
              >
                <option value="all">All Folders ({files.length})</option>
                {folderNames.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={!status?.googleDrive?.connected || loadingFiles}
              onClick={loadDriveFiles}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              Refresh Files
            </button>
          </div>
        </div>

        {!status?.googleDrive?.connected ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
            Authorize {status?.googleDrive?.requiredOwnerEmail || 'vadlacharan2000@gmail.com'} above to browse and restore Google Drive backup snapshots.
          </p>
        ) : filesError ? (
          <p className="text-xs text-rose-600 dark:text-rose-400">{filesError}</p>
        ) : visibleFiles.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
            {loadingFiles ? 'Loading Google Drive backup files...' : 'No backup files archived in Drive yet. Click "Back Up Now" above to run your first backup.'}
          </p>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Folder</th>
                  <th className="py-2 pr-3">File Name</th>
                  <th className="py-2 pr-3">Size</th>
                  <th className="py-2 pr-3">Modified</th>
                  <th className="py-2 pr-3">SHA-256</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleFiles.map((f) => {
                  const isRestorableSnapshot =
                    f.folderName === 'Firestore-Exports' && f.name.endsWith('.json.gz');
                  return (
                    <tr key={f.id}>
                      <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {f.folderName}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#0F2547] dark:text-slate-100">
                        {f.name}
                      </td>
                      <td className="py-2 pr-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {formatBytes(f.sizeBytes)}
                      </td>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {f.modifiedTime ? new Date(f.modifiedTime).toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {f.sha256 ? `${f.sha256.slice(0, 12)}…` : '—'}
                      </td>
                      <td className="py-2 text-right whitespace-nowrap space-x-2">
                        {isRestorableSnapshot && (
                          <button
                            type="button"
                            disabled={verifyingFileId === f.id}
                            onClick={() => handleVerifySnapshotForRestore(f.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer disabled:opacity-60"
                          >
                            <ArchiveRestore className="w-3 h-3" />
                            {verifyingFileId === f.id ? 'Verifying...' : 'Restore'}
                          </button>
                        )}
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0891B2] dark:text-cyan-400 font-semibold hover:underline"
                          >
                            Drive
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Backup Run History Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="font-display text-base font-bold text-[#0F2547] dark:text-slate-100">
          Backup Execution Logs ({status?.backupHistory.length || 0})
        </h3>
        {!status || status.backupHistory.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No backup runs recorded yet.</p>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Started</th>
                  <th className="py-2 pr-3">Trigger / Actor</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Archived Summary</th>
                  <th className="py-2 pr-3">Uploaded</th>
                  <th className="py-2">Notes / Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {status.backupHistory.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-600 dark:text-slate-400">
                      {new Date(log.startedAt).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 pr-3">
                      <span className="font-semibold capitalize text-slate-800 dark:text-slate-200">
                        {log.trigger}
                      </span>{' '}
                      <span className="font-mono text-[11px] text-slate-500">({log.triggeredBy})</span>
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          log.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : log.status === 'partial'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                            : log.status === 'running'
                            ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                      Inv:{log.invoicesArchivedCount} (+{log.invoicesSkippedCount} cached) · R2 Pub:{log.r2PublicFilesArchivedCount} · Priv:{log.r2PrivateFilesArchivedCount} · CSV:{log.businessDocsArchivedCount}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap font-mono text-slate-700 dark:text-slate-300">
                      {formatBytes(log.totalUploadedBytes)}
                    </td>
                    <td className="py-2 text-[11px] text-slate-500 dark:text-slate-400">
                      {log.errors.length > 0 ? (
                        <span className="text-rose-600 dark:text-rose-400">
                          {log.errors[0]}
                          {log.errors.length > 1 ? ` (+${log.errors.length - 1} more)` : ''}
                        </span>
                      ) : log.firestoreExportFilename ? (
                        <span className="font-mono">{log.firestoreExportFilename}</span>
                      ) : (
                        'OK'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Verified Restore Confirmation Modal */}
      {restorePreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-[#0F2547] dark:text-slate-100">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <h3 className="font-display text-base font-bold">
                  Checksum-Verified Restore Preview
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
              <p className="font-semibold">Archive Integrity Verified</p>
              <p className="font-mono text-[11px] break-all">
                File: {restorePreview.filename}
              </p>
              <p className="font-mono text-[11px] break-all">
                Gzip SHA-256: {restorePreview.gzipSha256}
              </p>
              <p className="text-[11px]">
                Exported At: {new Date(restorePreview.exportedAt).toLocaleString('en-IN')} · Target: {restorePreview.projectId} ({restorePreview.databaseId})
              </p>
            </div>

            <div className="space-y-1.5 text-xs">
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Records in Snapshot:
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Object.entries(restorePreview.counts).map(([col, cnt]) => (
                  <div
                    key={col}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex justify-between"
                  >
                    <span className="text-slate-600 dark:text-slate-400">{col}</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {cnt}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeAdminAccounts}
                onChange={(e) => setIncludeAdminAccounts(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <span>
                Also overwrite claimed admin credentials from snapshot (leave unchecked to preserve your current admin sign-in).
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={executingRestore}
                onClick={handleExecuteRestore}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer disabled:opacity-60"
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                {executingRestore ? 'Restoring Firestore...' : 'Confirm Restore to Firestore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
