import React, { useEffect, useState } from 'react';
import { desktopApiClient, saveDownloadedFile } from '../lib/apiClient.js';

interface BackupArtifact {
  id: string;
  file_name: string;
  mime_type: string;
  size_bytes: string;
  sha256_hash: string;
  status: string;
  created_at: string;
}

function formatBytes(raw: string): string {
  const bytes = Number(raw);
  if (!Number.isFinite(bytes) || bytes < 0) return raw;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(raw: string): string {
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString('es-AR');
}

export function BackupWorkspace({ roleCode }: { roleCode: string | null }) {
  const [backups, setBackups] = useState<BackupArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [lastAttemptFailed, setLastAttemptFailed] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshBackups = async () => {
    const response = await desktopApiClient.listExcelBackups();
    setBackups(response.backups);
  };

  useEffect(() => {
    let active = true;
    desktopApiClient
      .listExcelBackups()
      .then((response) => {
        if (active) setBackups(response.backups);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'No se pudo cargar el historial.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const downloadBackup = async (backup: BackupArtifact, clearError = true) => {
    if (clearError) setError(null);
    setDownloadingId(backup.id);
    try {
      const result = await desktopApiClient.downloadExcelBackup(backup.id);
      saveDownloadedFile(result.blob, result.filename ?? backup.file_name);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo descargar el respaldo.');
    } finally {
      setDownloadingId(null);
    }
  };

  const generateBackup = async () => {
    setError(null);
    setNotice(null);
    setLastAttemptFailed(false);
    setGenerating(true);
    let created: BackupArtifact | null = null;
    try {
      const response = await desktopApiClient.createExcelBackup();
      created = response.backup;
      setBackups((current) => [
        response.backup,
        ...current.filter((backup) => backup.id !== response.backup.id),
      ]);
      setNotice('El respaldo Excel se generó correctamente y quedó guardado en el historial.');
      try {
        await refreshBackups();
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `El respaldo se generó, pero no se pudo actualizar el historial: ${cause.message}`
            : 'El respaldo se generó, pero no se pudo actualizar el historial.',
        );
      }
    } catch (cause) {
      setLastAttemptFailed(true);
      setError(cause instanceof Error ? cause.message : 'No se pudo generar el respaldo.');
    } finally {
      setGenerating(false);
    }
    if (created) await downloadBackup(created, false);
  };

  const lastBackup = backups[0] ?? null;
  const canCreate = roleCode === 'OWNER';

  return (
    <div className="section-container">
      <div className="section-header">
        <div>
          <h2>Copias de seguridad</h2>
          <p className="text-muted">
            Generá y descargá un Excel con la información privada de tus clientes.
            Los archivos solo son accesibles desde tu cuenta.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void generateBackup()}
          disabled={!canCreate || generating}
        >
          {generating ? 'Generando respaldo…' : 'Generar respaldo Excel'}
        </button>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Último respaldo</span>
          <strong>{lastBackup ? formatDate(lastBackup.created_at) : 'Sin respaldos'}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Estado</span>
          <strong>
            {generating
              ? 'En proceso'
              : lastAttemptFailed
                ? 'Fallido'
                : lastBackup
                  ? 'Completado'
                  : loading
                    ? 'Consultando…'
                    : 'Pendiente'}
          </strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Tipo</span>
          <strong>{lastBackup ? 'Información (Excel)' : '—'}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Tamaño</span>
          <strong>{lastBackup ? formatBytes(lastBackup.size_bytes) : '—'}</strong>
        </div>
      </div>

      <div className="section-header" style={{ marginTop: '1.5rem' }}>
        <div>
          <h3>Historial de respaldos</h3>
          <p className="text-muted">No hay vencimiento automático ni eliminación de respaldos desde la aplicación.</p>
        </div>
      </div>
      <div className="spreadsheet-container">
        <table className="spreadsheet-table">
          <thead>
            <tr>
              <th>Fecha y hora</th>
              <th>Tipo</th>
              <th>Estado</th>
              <th>Tamaño</th>
              <th>Archivo</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            {backups.map((backup) => (
              <tr key={backup.id}>
                <td>{formatDate(backup.created_at)}</td>
                <td>Información (Excel)</td>
                <td><span className="badge badge-success">Completado</span></td>
                <td>{formatBytes(backup.size_bytes)}</td>
                <td className="mono">{backup.file_name}</td>
                <td>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => void downloadBackup(backup)}
                    disabled={downloadingId === backup.id}
                  >
                    {downloadingId === backup.id ? 'Descargando…' : 'Descargar'}
                  </button>
                </td>
              </tr>
            ))}
            {!loading && backups.length === 0 && (
              <tr><td colSpan={6}>Todavía no se generaron respaldos.</td></tr>
            )}
            {loading && <tr><td colSpan={6}>Cargando historial…</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ marginTop: '1.5rem' }}>
        <h3>Alcance y disponibilidad</h3>
        <ul>
          <li>El Excel contiene tus registros y relaciones; no incluye contraseñas, tokens ni secretos.</li>
          <li>Los documentos se exportan como metadatos. Los binarios originales no están almacenados por el sistema.</li>
          <li>El respaldo completo de la base de datos es una tarea de operaciones y no se descarga desde esta pantalla.</li>
          <li>La generación es manual: no hay respaldos automáticos programados ni restauración desde la aplicación.</li>
        </ul>
      </div>
    </div>
  );
}
