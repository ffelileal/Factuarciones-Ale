import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { CompanyDto } from '@ar-payroll/contracts';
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

type ArcaConceptsWorkspaceData = Awaited<
  ReturnType<typeof desktopApiClient.getArcaConceptsWorkspace>
>;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

const NATURE_LABELS = {
  REMUNERATIVE: 'Remunerativo',
  NON_REMUNERATIVE: 'No remunerativo',
  EMPLOYEE_DEDUCTION: 'Descuento',
} as const;

function summarizeFlags(flags: Record<string, boolean>): string {
  const groups: string[] = [];
  if (flags.aportesSipa || flags.contribucionesSipa) groups.push('SIPA');
  if (flags.aportesInssjyp || flags.contribucionesInssjyp) groups.push('INSSJyP');
  if (flags.aportesObraSocial || flags.contribucionesObraSocial || flags.aportesFsr || flags.contribucionesFsr) {
    groups.push('Obra Social');
  }
  if (flags.contribucionesAaff || flags.contribucionesFne) groups.push('AAFF/FNE');
  if (flags.contribucionesLrt) groups.push('LRT');
  if (flags.aportesDiferenciales || flags.aportesEspeciales) groups.push('Diferencial');
  return groups.length > 0 ? groups.join(' · ') : 'Sin aportes ni contribuciones';
}

export function ArcaBatchWorkspace({ roleCode }: { roleCode: string | null }) {
  const [tab, setTab] = useState<'EXPORT' | 'CONCEPTS'>('EXPORT');
  const [payrolls, setPayrolls] = useState<ExportablePayroll[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [companies, setCompanies] = useState<CompanyDto[]>([]);
  const [companyId, setCompanyId] = useState<string>('');
  const [conceptsData, setConceptsData] = useState<ArcaConceptsWorkspaceData | null>(null);
  const [draftAssignments, setDraftAssignments] = useState<Record<string, string>>({});
  const [conceptFilter, setConceptFilter] = useState<'ALL' | 'USED' | 'PENDING'>('ALL');
  const [showImportedTable, setShowImportedTable] = useState(true);
  const [loadingConcepts, setLoadingConcepts] = useState(false);
  const [importingConcepts, setImportingConcepts] = useState(false);
  const [savingAssignments, setSavingAssignments] = useState(false);

  const isReadOnly = roleCode === 'VIEWER';

  useEffect(() => {
    let active = true;
    Promise.all([desktopApiClient.listArcaExportablePayrolls(), desktopApiClient.listCompanies()])
      .then(([payrollsRes, companiesRes]) => {
        if (!active) return;
        setPayrolls(payrollsRes.payrolls);
        setCompanies(companiesRes.companies);
        if (companiesRes.companies.length > 0) {
          setCompanyId((prev) => prev || companiesRes.companies[0].id);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : 'No se pudieron cargar los datos de ARCA.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadConceptsWorkspace = useCallback(async (targetCompanyId: string) => {
    if (!targetCompanyId) return;
    setLoadingConcepts(true);
    setError(null);
    try {
      const data = await desktopApiClient.getArcaConceptsWorkspace(targetCompanyId);
      setConceptsData(data);
      const initial: Record<string, string> = {};
      for (const item of data.internalConcepts) {
        if (item.contributorConceptId) {
          initial[item.id] = item.contributorConceptId;
        }
      }
      setDraftAssignments(initial);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron cargar los conceptos ARCA.');
    } finally {
      setLoadingConcepts(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'CONCEPTS' && companyId) {
      void loadConceptsWorkspace(companyId);
    }
  }, [tab, companyId, loadConceptsWorkspace]);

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

  const handleConceptsFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !companyId) return;
    setError(null);
    setNotice(null);
    setImportingConcepts(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await desktopApiClient.importArcaConcepts(companyId, {
        fileName: file.name,
        contentBase64: bytesToBase64(bytes),
      });
      setNotice(
        `Importación ${res.fileName}: ${res.totalConcepts} conceptos (${res.added.length} nuevos, ${res.updated.length} actualizados, ${res.disabled.length} deshabilitados, ${res.autoAssigned.length} asignados automáticamente).`,
      );
      await loadConceptsWorkspace(companyId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo importar el archivo de conceptos.');
    } finally {
      setImportingConcepts(false);
    }
  };

  const saveAssignments = async () => {
    if (!conceptsData || !companyId) return;
    setError(null);
    setNotice(null);
    setSavingAssignments(true);
    try {
      const payload = conceptsData.internalConcepts.map((item) => ({
        conceptId: item.id,
        contributorConceptId: draftAssignments[item.id] || null,
      }));
      const res = await desktopApiClient.saveArcaConceptAssignments(companyId, payload);
      setNotice(`Se guardaron ${res.saved} asignaciones de conceptos ARCA.`);
      await loadConceptsWorkspace(companyId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron guardar las asignaciones.');
    } finally {
      setSavingAssignments(false);
    }
  };

  const openCompanyConcepts = (targetCompanyId: string) => {
    setCompanyId(targetCompanyId);
    setTab('CONCEPTS');
    setError(null);
    setNotice(null);
  };

  const selectedCompany = useMemo(
    () => companies.find((c) => c.id === companyId) ?? null,
    [companies, companyId],
  );

  const enabledContributorConcepts = useMemo(
    () => conceptsData?.contributorConcepts.filter((c) => c.isEnabled) ?? [],
    [conceptsData],
  );

  const hasUnsavedAssignments = useMemo(() => {
    if (!conceptsData) return false;
    return conceptsData.internalConcepts.some(
      (item) => (draftAssignments[item.id] ?? '') !== (item.contributorConceptId ?? ''),
    );
  }, [conceptsData, draftAssignments]);

  const assignmentStats = useMemo(() => {
    const items = conceptsData?.internalConcepts ?? [];
    const valid = items.filter((i) => !i.problem).length;
    const usedPending = items.filter((i) => i.usedInCompany && i.problem).length;
    return { total: items.length, valid, pending: items.length - valid, usedPending };
  }, [conceptsData]);

  const filteredInternalConcepts = useMemo(() => {
    const items = conceptsData?.internalConcepts ?? [];
    if (conceptFilter === 'USED') return items.filter((i) => i.usedInCompany);
    if (conceptFilter === 'PENDING') return items.filter((i) => Boolean(i.problem));
    return items;
  }, [conceptsData, conceptFilter]);

  const canExport = !isReadOnly && selectedIds.length > 0;

  return (
    <div className="section-container">
      <div className="section-header">
        <div>
          <h2>ARCA — Libro de Sueldos Digital (LSD)</h2>
          <p className="text-muted">
            {tab === 'EXPORT'
              ? 'Seleccioná las liquidaciones que querés descargar. Cada una genera su TXT independiente por CUIT.'
              : 'Cargá el archivo de conceptos exportado desde ARCA para cada empresa y verificá sus asignaciones.'}
          </p>
        </div>

        <div className="btn-row">
          <div className="arca-tabs" role="tablist" aria-label="Secciones ARCA LSD">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'EXPORT'}
              className={`arca-tab ${tab === 'EXPORT' ? 'active' : ''}`}
              onClick={() => { setTab('EXPORT'); setError(null); setNotice(null); }}
            >
              Exportar TXT / ZIP
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'CONCEPTS'}
              className={`arca-tab ${tab === 'CONCEPTS' ? 'active' : ''}`}
              onClick={() => { setTab('CONCEPTS'); setError(null); setNotice(null); }}
            >
              Conceptos del contribuyente
            </button>
          </div>

          {tab === 'EXPORT' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void exportZip()}
              disabled={!canExport || exporting}
            >
              {exporting ? 'Generando ZIP…' : `Descargar ZIP (${selectedIds.length})`}
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}

      {tab === 'EXPORT' && (
        <div className="arca-card">
          <div className="arca-card-header">
            <h3>Liquidaciones disponibles para exportar</h3>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => selectVisiblePayrolls(selectedIds.length !== payrolls.length)}
                disabled={loading || payrolls.length === 0 || isReadOnly}
              >
                {payrolls.length > 0 && selectedIds.length === payrolls.length
                  ? 'Deseleccionar todas'
                  : 'Seleccionar todas'}
              </button>
            </div>
          </div>

          <div className="arca-info-banner">
            Antes de generar el TXT, el sistema verifica que el CUIT del empleador coincida con el archivo de conceptos importado para esa empresa y que todos los conceptos liquidados tengan su código del contribuyente habilitado.
          </div>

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
                      disabled={loading || payrolls.length === 0 || isReadOnly}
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
                  <th>Acciones</th>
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
                        disabled={isReadOnly}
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
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => openCompanyConcepts(payroll.company_id)}
                      >
                        Configurar conceptos
                      </button>
                    </td>
                  </tr>
                ))}
                {!loading && payrolls.length === 0 && (
                  <tr><td colSpan={10}>No hay liquidaciones calculadas para exportar.</td></tr>
                )}
                {loading && <tr><td colSpan={10}>Cargando liquidaciones…</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'CONCEPTS' && (
        <>
          <div className="arca-card">
            <div className="arca-card-header">
              <h3>1. Empresa y archivo de ARCA</h3>
              {selectedCompany && (
                <span className="badge badge-info mono">
                  CUIT esperado en el archivo: {selectedCompany.cuit}
                </span>
              )}
            </div>

            <div className="arca-toolbar">
              <div className="form-group arca-company-field">
                <label htmlFor="arca-company-select">Empresa</label>
                <select
                  id="arca-company-select"
                  value={companyId}
                  onChange={(e) => {
                    setCompanyId(e.target.value);
                    setError(null);
                    setNotice(null);
                  }}
                  disabled={companies.length === 0}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.legalName} ({c.cuit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="btn-row">
                <label
                  className="btn btn-secondary"
                  style={{ cursor: isReadOnly || importingConcepts || !companyId ? 'not-allowed' : 'pointer' }}
                >
                  {importingConcepts ? 'Importando…' : 'Importar Conceptos_Contribuyente_*.txt'}
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    style={{ display: 'none' }}
                    disabled={isReadOnly || importingConcepts || !companyId}
                    onChange={(e) => void handleConceptsFileUpload(e)}
                  />
                </label>

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isReadOnly || savingAssignments || !conceptsData || !hasUnsavedAssignments}
                  onClick={() => void saveAssignments()}
                >
                  {savingAssignments
                    ? 'Guardando…'
                    : hasUnsavedAssignments
                      ? 'Guardar cambios'
                      : 'Asignaciones al día'}
                </button>
              </div>
            </div>

            {conceptsData?.lastImport ? (
              <div className="arca-summary-strip">
                <span>
                  Último archivo: <strong className="mono">{conceptsData.lastImport.fileName}</strong>
                </span>
                <span className="text-muted">
                  Importado: {new Date(conceptsData.lastImport.importedAt).toLocaleString('es-AR')}
                </span>
              </div>
            ) : (
              !loadingConcepts && (
                <div className="arca-info-banner">
                  Esta empresa todavía no tiene un archivo de conceptos importado. Descargalo desde ARCA (Libro de Sueldos Digital → Conceptos) y subilo con el botón de arriba.
                </div>
              )
            )}
          </div>

          {loadingConcepts && <p className="text-muted">Cargando conceptos…</p>}

          {conceptsData && !loadingConcepts && (
            <>
              <div className="arca-card">
                <div className="arca-card-header">
                  <div>
                    <h3>2. Asignación de conceptos internos → Código contribuyente ARCA</h3>
                  </div>
                  <div className="badge-group">
                    <span className="badge badge-success">{assignmentStats.valid} válidos</span>
                    {assignmentStats.usedPending > 0 && (
                      <span className="badge badge-danger">
                        {assignmentStats.usedPending} usados sin asignar
                      </span>
                    )}
                    {assignmentStats.pending > 0 && assignmentStats.usedPending === 0 && (
                      <span className="badge badge-warning">{assignmentStats.pending} sin asignar</span>
                    )}
                  </div>
                </div>

                <div className="arca-summary-strip">
                  <div className="arca-filter-pills" role="group" aria-label="Filtrar conceptos">
                    <button
                      type="button"
                      className={`arca-pill ${conceptFilter === 'ALL' ? 'active' : ''}`}
                      onClick={() => setConceptFilter('ALL')}
                    >
                      Todos ({assignmentStats.total})
                    </button>
                    <button
                      type="button"
                      className={`arca-pill ${conceptFilter === 'USED' ? 'active' : ''}`}
                      onClick={() => setConceptFilter('USED')}
                    >
                      Usados en liquidaciones
                    </button>
                    <button
                      type="button"
                      className={`arca-pill ${conceptFilter === 'PENDING' ? 'active' : ''}`}
                      onClick={() => setConceptFilter('PENDING')}
                    >
                      Pendientes ({assignmentStats.pending})
                    </button>
                  </div>
                  <span className="text-muted">
                    Los conceptos usados en recibos deben estar en verde para exportar el TXT.
                  </span>
                </div>

                <div className="spreadsheet-container">
                  <table className="spreadsheet-table">
                    <thead>
                      <tr>
                        <th>Cód. interno</th>
                        <th>Concepto AR-PAYROLL</th>
                        <th>Naturaleza</th>
                        <th>En recibos</th>
                        <th>Código contribuyente ARCA</th>
                        <th>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInternalConcepts.map((item) => (
                        <tr key={item.id}>
                          <td className="mono">{item.code}</td>
                          <td>{item.name}</td>
                          <td>{NATURE_LABELS[item.nature]}</td>
                          <td>
                            {item.usedInCompany
                              ? <span className="badge badge-info">En uso</span>
                              : <span className="badge badge-neutral">Sin usar</span>}
                          </td>
                          <td>
                            <select
                              className="arca-select-cell"
                              value={draftAssignments[item.id] ?? ''}
                              disabled={isReadOnly}
                              onChange={(e) =>
                                setDraftAssignments((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                            >
                              <option value="">-- Sin asignar --</option>
                              {enabledContributorConcepts.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.employerConceptCode} — {c.employerDescription} (AFIP {c.arcaOfficialCode})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            {item.problem ? (
                              <span className={`badge ${item.usedInCompany ? 'badge-danger' : 'badge-warning'}`}>
                                {item.problem}
                              </span>
                            ) : (
                              <span className="badge badge-success">Válido</span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {filteredInternalConcepts.length === 0 && (
                        <tr><td colSpan={6}>No hay conceptos para el filtro seleccionado.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="arca-card">
                <div className="arca-card-header">
                  <h3>3. Conceptos importados desde ARCA ({conceptsData.contributorConcepts.length})</h3>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowImportedTable((prev) => !prev)}
                  >
                    {showImportedTable ? 'Ocultar tabla' : 'Mostrar tabla'}
                  </button>
                </div>

                {showImportedTable && (
                  <div className="spreadsheet-container">
                    <table className="spreadsheet-table">
                      <thead>
                        <tr>
                          <th>Cód. Contribuyente</th>
                          <th>Descripción Contribuyente</th>
                          <th>Cód. AFIP</th>
                          <th>Descripción AFIP</th>
                          <th>Aportes / Contribuciones</th>
                          <th>Repetible</th>
                          <th>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conceptsData.contributorConcepts.map((c) => (
                          <tr key={c.id}>
                            <td className="mono"><strong>{c.employerConceptCode}</strong></td>
                            <td>{c.employerDescription}</td>
                            <td className="mono">{c.arcaOfficialCode}</td>
                            <td>{c.arcaDescription}</td>
                            <td>{summarizeFlags(c.flags)}</td>
                            <td>{c.isRepeatable ? 'Sí (1)' : 'No (0)'}</td>
                            <td>
                              <span className={`badge ${c.isEnabled ? 'badge-success' : 'badge-danger'}`}>
                                {c.isEnabled ? 'Habilitado' : 'Deshabilitado'}
                              </span>
                            </td>
                          </tr>
                        ))}
                        {conceptsData.contributorConcepts.length === 0 && (
                          <tr><td colSpan={7}>Todavía no se importó ningún archivo de conceptos para esta empresa.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
