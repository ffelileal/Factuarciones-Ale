import React, { useEffect, useState } from 'react';
import { desktopApiClient, saveDownloadedFile } from '../lib/apiClient.js';

const MAX_SELECTED_PAYROLLS = 50;

interface ExportablePayroll {
  id: string;
  company_id: string;
  company_name: string;
  company_cuit: string;
  period_code: string;
  liquidation_modality: string;
  status: string;
  version: number;
  employees_count: number;
  arca_sequence_number: number;
}

export function ArcaBatchWorkspace({ roleCode }: { roleCode: string | null }) {
  const [payrolls, setPayrolls] = useState<ExportablePayroll[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    desktopApiClient
      .listArcaExportablePayrolls()
      .then((response) => {
        if (active) setPayrolls(response.payrolls);
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las liquidaciones.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const togglePayroll = (payrollId: string) => {
    if (selectedIds.includes(payrollId)) {
      setSelectedIds(selectedIds.filter((id) => id !== payrollId));
    } else if (selectedIds.length >= MAX_SELECTED_PAYROLLS) {
      setError(`Se pueden exportar hasta ${MAX_SELECTED_PAYROLLS} liquidaciones por ZIP.`);
      return;
    } else {
      setSelectedIds([...selectedIds, payrollId]);
    }
    setError(null);
    setNotice(null);
  };

  const selectVisiblePayrolls = (selected: boolean) => {
    setError(null);
    setNotice(null);
    if (!selected) {
      setSelectedIds([]);
      return;
    }
    const limitedPayrolls = payrolls.slice(0, MAX_SELECTED_PAYROLLS);
    setSelectedIds(limitedPayrolls.map((payroll) => payroll.id));
    if (payrolls.length > MAX_SELECTED_PAYROLLS) {
      setError(`Se seleccionaron las primeras ${MAX_SELECTED_PAYROLLS}; el límite por ZIP es ${MAX_SELECTED_PAYROLLS}.`);
    }
  };

  const exportZip = async () => {
    setError(null);
    setNotice(null);
    setExporting(true);
    try {
      const result = await desktopApiClient.downloadArcaBundle(selectedIds);
      saveDownloadedFile(result.blob, result.filename ?? 'ARCA_LSD.zip');
      setNotice(`Se generó un ZIP con ${selectedIds.length} archivo(s) TXT, uno por liquidación.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo generar el archivo ZIP.');
    } finally {
      setExporting(false);
    }
  };

  const canExport = roleCode !== 'VIEWER' && selectedIds.length > 0;

  return (
    <div className="section-container">
      <div className="section-header">
        <div>
          <h2>Exportación unificada ARCA LSD</h2>
          <p className="text-muted">
            Seleccioná tus liquidaciones para descargar un ZIP. Se genera un TXT independiente por liquidación y CUIT; no se mezclan empleadores.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void exportZip()}
          disabled={!canExport || exporting}
        >
          {exporting ? 'Generando ZIP…' : `Descargar ZIP (${selectedIds.length})`}
        </button>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}
      <p className="text-muted">
        El archivo contiene los registros LSD que genera el sistema para cada liquidación. La exportación no equivale a una validación oficial de ARCA.
      </p>

      <div className="spreadsheet-container">
        <table className="spreadsheet-table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Seleccionar todas las liquidaciones visibles"
                  checked={payrolls.length > 0 && payrolls.every((payroll) => selectedIds.includes(payroll.id))}
                  onChange={(event) => selectVisiblePayrolls(event.target.checked)}
                  disabled={loading || payrolls.length === 0 || roleCode === 'VIEWER'}
                />
              </th>
              <th>Empresa</th>
              <th>CUIT</th>
              <th>Período</th>
              <th>Tipo</th>
              <th>Versión</th>
              <th>Secuencia</th>
              <th>Empleados</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {payrolls.map((payroll) => (
              <tr key={payroll.id}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Seleccionar ${payroll.company_name} ${payroll.period_code}`}
                    checked={selectedIds.includes(payroll.id)}
                    onChange={() => togglePayroll(payroll.id)}
                    disabled={roleCode === 'VIEWER'}
                  />
                </td>
                <td><strong>{payroll.company_name}</strong></td>
                <td className="mono">{payroll.company_cuit}</td>
                <td className="mono">{payroll.period_code}</td>
                <td>{payroll.liquidation_modality}</td>
                <td>{payroll.version}</td>
                <td>{payroll.arca_sequence_number}</td>
                <td>{payroll.employees_count}</td>
                <td><span className="badge badge-success">{payroll.status}</span></td>
              </tr>
            ))}
            {!loading && payrolls.length === 0 && (
              <tr><td colSpan={9}>No hay liquidaciones calculadas para exportar.</td></tr>
            )}
            {loading && <tr><td colSpan={9}>Cargando liquidaciones…</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
