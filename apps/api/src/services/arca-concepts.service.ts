import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ActivatedSessionContext as VerifiedSessionContext } from '../db/pool.js';
import {
  ARCA_CONCEPT_FLAG_COLUMNS,
  ARCA_CONCEPT_FLAG_KEYS,
  type ArcaConceptFlags,
  type ConceptFileIssue,
  decodeContributorConceptsFile,
  parseContributorConceptsFile,
} from './arca-concepts-file.js';
import {
  checkNatureCompatibility,
  type ContributorConcept,
  type InternalConceptNature,
} from './arca-lsd-concepts.js';

const FLAG_COLUMNS_SQL = ARCA_CONCEPT_FLAG_KEYS.map((key) => ARCA_CONCEPT_FLAG_COLUMNS[key]);

/**
 * Correspondencia por código AFIP oficial para auto-asignar al importar el archivo del
 * contribuyente cuando existe exactamente un código habilitado compatible para ese código AFIP.
 * No inventa códigos ni sobrescribe asignaciones manuales existentes.
 */
const AUTO_ASSIGN_AFIP_CODES_BY_INTERNAL_CODE: Record<string, readonly string[]> = {
  '0100': ['110000'],
  '0110': ['160001'],
  '0140': ['110007'],
  '0200': ['551001'],
  '0300': ['120000', '120002'],
  '0310': ['150000'],
  '0400': ['810000'],
  '0410': ['810001'],
  '0420': ['810002'],
  '0430': ['810004'],
  '0440': ['810005'],
};

export function findAutoAssignmentCandidate(
  internalCode: string,
  nature: InternalConceptNature,
  enabledContributors: ContributorConcept[],
): ContributorConcept | null {
  const afipCodes = AUTO_ASSIGN_AFIP_CODES_BY_INTERNAL_CODE[internalCode];
  if (!afipCodes) return null;
  const matches = enabledContributors.filter(
    (c) =>
      c.isEnabled &&
      afipCodes.includes(c.arcaOfficialCode) &&
      checkNatureCompatibility(nature, c) === null,
  );
  return matches.length === 1 ? matches[0] : null;
}

export class ArcaConceptsImportError extends Error {
  readonly statusCode = 422;
  constructor(
    message: string,
    readonly issues: ConceptFileIssue[],
  ) {
    super(message);
    this.name = 'ArcaConceptsImportError';
  }
}

interface ContributorConceptRow {
  id: string;
  contributor_cuit: string;
  employer_concept_code: string;
  employer_description: string;
  arca_official_code: string;
  arca_description: string;
  is_repeatable: boolean;
  is_enabled: boolean;
  source_file_name: string;
  imported_at: Date | string;
  updated_at: Date | string;
  disabled_at: Date | string | null;
  [flagColumn: string]: unknown;
}

function rowToContributorConcept(row: ContributorConceptRow): ContributorConcept {
  return {
    id: row.id,
    contributorCuit: row.contributor_cuit,
    employerConceptCode: row.employer_concept_code,
    employerDescription: row.employer_description,
    arcaOfficialCode: row.arca_official_code,
    arcaDescription: row.arca_description,
    isRepeatable: row.is_repeatable,
    isEnabled: row.is_enabled,
    flags: Object.fromEntries(
      ARCA_CONCEPT_FLAG_KEYS.map((key) => [key, row[ARCA_CONCEPT_FLAG_COLUMNS[key]] === true]),
    ) as ArcaConceptFlags,
  };
}

function requireTenant(ctx: VerifiedSessionContext): string {
  if (!ctx.activeTenantId) throw new Error('Se requiere una cuenta activa.');
  return ctx.activeTenantId;
}

async function loadCompany(client: PoolClient, tenantId: string, companyId: string) {
  const result = await client.query<{ id: string; cuit: string; legal_name: string }>(
    `SELECT c.id, c.cuit, cv.legal_name
     FROM public.companies c
     JOIN public.company_versions cv
       ON cv.tenant_id = c.tenant_id AND cv.company_id = c.id AND cv.version = c.current_version
     WHERE c.tenant_id = $1 AND c.id = $2 AND c.deleted_at IS NULL`,
    [tenantId, companyId],
  );
  if (result.rowCount === 0) {
    throw new Error('La empresa no existe o no está disponible en tu cuenta.');
  }
  return result.rows[0];
}

/** Configuración usada por la exportación LSD (siempre de UNA empresa). */
export async function loadArcaConceptConfiguration(
  client: PoolClient,
  tenantId: string,
  companyId: string,
): Promise<{ contributors: Map<string, ContributorConcept>; assignments: Map<string, string> }> {
  const contributorRes = await client.query<ContributorConceptRow>(
    `SELECT id, contributor_cuit, employer_concept_code, employer_description, arca_official_code, arca_description,
            is_repeatable, is_enabled, source_file_name, imported_at, updated_at, disabled_at,
            ${FLAG_COLUMNS_SQL.join(', ')}
     FROM public.arca_contributor_concepts
     WHERE tenant_id = $1 AND company_id = $2`,
    [tenantId, companyId],
  );
  const assignmentRes = await client.query<{ concept_id: string; contributor_concept_id: string }>(
    `SELECT concept_id, contributor_concept_id
     FROM public.arca_concept_assignments
     WHERE tenant_id = $1 AND company_id = $2`,
    [tenantId, companyId],
  );
  return {
    contributors: new Map(contributorRes.rows.map((row) => [row.id, rowToContributorConcept(row)])),
    assignments: new Map(assignmentRes.rows.map((row) => [row.concept_id, row.contributor_concept_id])),
  };
}

export async function getArcaConceptsWorkspace(
  client: PoolClient,
  ctx: VerifiedSessionContext,
  companyId: string,
) {
  const tenantId = requireTenant(ctx);
  const company = await loadCompany(client, tenantId, companyId);
  const { contributors, assignments } = await loadArcaConceptConfiguration(client, tenantId, companyId);

  const conceptsRes = await client.query<{
    id: string;
    code: string;
    name: string;
    nature: InternalConceptNature;
    is_active: boolean;
    used_in_company: boolean;
  }>(
    `SELECT pc.id, pc.code, pc.name, pc.nature, pc.is_active,
            (EXISTS (
               SELECT 1 FROM public.payroll_items pi
               JOIN public.payslip_versions pv ON pv.tenant_id = pi.tenant_id AND pv.id = pi.payslip_version_id
               WHERE pi.tenant_id = $1 AND pv.company_id = $2 AND pi.concept_id = pc.id
             ) OR EXISTS (
               SELECT 1 FROM public.payroll_deductions pd
               JOIN public.payslip_versions pv ON pv.tenant_id = pd.tenant_id AND pv.id = pd.payslip_version_id
               WHERE pd.tenant_id = $1 AND pv.company_id = $2 AND pd.concept_id = pc.id
             )) AS used_in_company
     FROM public.payroll_concepts pc
     WHERE (pc.tenant_id IS NULL OR pc.tenant_id = $1)
       AND pc.nature <> 'EMPLOYER_CONTRIBUTION'
     ORDER BY pc.print_order, pc.code`,
    [tenantId, companyId],
  );

  const lastImportRes = await client.query<{ source_file_name: string; imported_at: string }>(
    `SELECT source_file_name, max(updated_at)::text AS imported_at
     FROM public.arca_contributor_concepts
     WHERE tenant_id = $1 AND company_id = $2
     GROUP BY source_file_name
     ORDER BY max(updated_at) DESC
     LIMIT 1`,
    [tenantId, companyId],
  );

  return {
    company: { id: company.id, cuit: company.cuit, legalName: company.legal_name },
    lastImport: lastImportRes.rows[0]
      ? { fileName: lastImportRes.rows[0].source_file_name, importedAt: lastImportRes.rows[0].imported_at }
      : null,
    contributorConcepts: [...contributors.values()].sort((a, b) =>
      a.employerConceptCode.localeCompare(b.employerConceptCode, 'es', { numeric: true }),
    ),
    internalConcepts: conceptsRes.rows
      .filter((row) => row.is_active || row.used_in_company || assignments.has(row.id))
      .map((row) => {
        const contributorId = assignments.get(row.id) ?? null;
        const contributor = contributorId ? contributors.get(contributorId) : undefined;
        const problem = contributor
          ? (!contributor.isEnabled
              ? 'El código asignado ya no está habilitado en ARCA.'
              : checkNatureCompatibility(row.nature, contributor)?.message ?? null)
          : 'Sin código del contribuyente asignado.';
        return {
          id: row.id,
          code: row.code,
          name: row.name,
          nature: row.nature,
          isActive: row.is_active,
          usedInCompany: row.used_in_company,
          contributorConceptId: contributorId,
          problem,
        };
      }),
  };
}

export async function importArcaContributorConcepts(
  client: PoolClient,
  ctx: VerifiedSessionContext,
  companyId: string,
  input: { fileName: string; contentBase64: string },
  requestMeta: { ip?: string; userAgent?: string | null } = {},
) {
  const tenantId = requireTenant(ctx);
  const company = await loadCompany(client, tenantId, companyId);
  const buffer = Buffer.from(input.contentBase64, 'base64');
  if (buffer.length === 0) {
    throw new ArcaConceptsImportError('El archivo está vacío.', []);
  }
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const text = decodeContributorConceptsFile(buffer);
  const parsed = parseContributorConceptsFile(text, {
    fileName: input.fileName,
    expectedCuit: company.cuit,
  });
  if (parsed.errors.length > 0) {
    throw new ArcaConceptsImportError(
      `El archivo de conceptos tiene ${parsed.errors.length} error(es); no se importó ningún concepto. ` +
        parsed.errors
          .slice(0, 10)
          .map((issue) => `Línea ${issue.lineNumber}${issue.field ? ` (${issue.field})` : ''}: ${issue.message}`)
          .join(' '),
      parsed.errors,
    );
  }

  const existingRes = await client.query<ContributorConceptRow>(
    `SELECT id, contributor_cuit, employer_concept_code, employer_description, arca_official_code, arca_description,
            is_repeatable, is_enabled, source_file_name, imported_at, updated_at, disabled_at,
            ${FLAG_COLUMNS_SQL.join(', ')}
     FROM public.arca_contributor_concepts
     WHERE tenant_id = $1 AND company_id = $2
     FOR UPDATE`,
    [tenantId, companyId],
  );
  const existingByCode = new Map(
    existingRes.rows.map((row) => [row.employer_concept_code, rowToContributorConcept(row)]),
  );

  const summary = { added: [] as string[], updated: [] as string[], reenabled: [] as string[], unchanged: [] as string[], disabled: [] as string[] };
  const incomingCodes = new Set<string>();

  for (const concept of parsed.concepts) {
    incomingCodes.add(concept.employerConceptCode);
    const flagValues = ARCA_CONCEPT_FLAG_KEYS.map((key) => concept.flags[key]);
    const existing = existingByCode.get(concept.employerConceptCode);
    if (!existing) {
      await client.query(
        `INSERT INTO public.arca_contributor_concepts (
           tenant_id, company_id, contributor_cuit, employer_concept_code, employer_description,
           arca_official_code, arca_description, is_repeatable, ${FLAG_COLUMNS_SQL.join(', ')},
           source_file_name, source_sha256, source_line_number, imported_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ${FLAG_COLUMNS_SQL.map((_, i) => `$${9 + i}`).join(', ')},
           $${9 + FLAG_COLUMNS_SQL.length}, $${10 + FLAG_COLUMNS_SQL.length}, $${11 + FLAG_COLUMNS_SQL.length}, $${12 + FLAG_COLUMNS_SQL.length})`,
        [
          tenantId,
          companyId,
          company.cuit,
          concept.employerConceptCode,
          concept.employerDescription,
          concept.arcaOfficialCode,
          concept.arcaDescription,
          concept.isRepeatable,
          ...flagValues,
          input.fileName,
          sha256,
          concept.lineNumber,
          ctx.userId,
        ],
      );
      summary.added.push(concept.employerConceptCode);
      continue;
    }

    const changed =
      existing.contributorCuit !== company.cuit ||
      existing.employerDescription !== concept.employerDescription ||
      existing.arcaOfficialCode !== concept.arcaOfficialCode ||
      existing.arcaDescription !== concept.arcaDescription ||
      existing.isRepeatable !== concept.isRepeatable ||
      ARCA_CONCEPT_FLAG_KEYS.some((key) => existing.flags[key] !== concept.flags[key]);
    if (!changed && existing.isEnabled) {
      summary.unchanged.push(concept.employerConceptCode);
      continue;
    }
    await client.query(
      `UPDATE public.arca_contributor_concepts SET
         contributor_cuit = $3, employer_description = $4, arca_official_code = $5, arca_description = $6, is_repeatable = $7,
         ${FLAG_COLUMNS_SQL.map((column, i) => `${column} = $${8 + i}`).join(', ')},
         is_enabled = true, disabled_at = NULL,
         source_file_name = $${8 + FLAG_COLUMNS_SQL.length}, source_sha256 = $${9 + FLAG_COLUMNS_SQL.length},
         source_line_number = $${10 + FLAG_COLUMNS_SQL.length}, imported_by = $${11 + FLAG_COLUMNS_SQL.length},
         updated_at = now()
       WHERE tenant_id = $1 AND company_id = $2 AND id = $${12 + FLAG_COLUMNS_SQL.length}`,
      [
        tenantId,
        companyId,
        company.cuit,
        concept.employerDescription,
        concept.arcaOfficialCode,
        concept.arcaDescription,
        concept.isRepeatable,
        ...flagValues,
        input.fileName,
        sha256,
        concept.lineNumber,
        ctx.userId,
        existing.id,
      ],
    );
    (existing.isEnabled ? summary.updated : summary.reenabled).push(concept.employerConceptCode);
  }

  for (const existing of existingByCode.values()) {
    if (!incomingCodes.has(existing.employerConceptCode) && existing.isEnabled) {
      await client.query(
        `UPDATE public.arca_contributor_concepts
         SET is_enabled = false, disabled_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND company_id = $2 AND id = $3`,
        [tenantId, companyId, existing.id],
      );
      summary.disabled.push(existing.employerConceptCode);
    }
  }

  // Auto-asignar conceptos internos sin asignación cuando haya coincidencia unívoca por código AFIP.
  const latestRes = await client.query<ContributorConceptRow>(
    `SELECT id, contributor_cuit, employer_concept_code, employer_description, arca_official_code, arca_description,
            is_repeatable, is_enabled, source_file_name, imported_at, updated_at, disabled_at,
            ${FLAG_COLUMNS_SQL.join(', ')}
     FROM public.arca_contributor_concepts
     WHERE tenant_id = $1 AND company_id = $2 AND is_enabled = true`,
    [tenantId, companyId],
  );
  const enabledContributors = latestRes.rows.map(rowToContributorConcept);
  const existingAssignmentsRes = await client.query<{ concept_id: string }>(
    `SELECT concept_id FROM public.arca_concept_assignments
     WHERE tenant_id = $1 AND company_id = $2`,
    [tenantId, companyId],
  );
  const assignedConceptIds = new Set(existingAssignmentsRes.rows.map((r) => r.concept_id));
  const internalRes = await client.query<{ id: string; code: string; nature: InternalConceptNature }>(
    `SELECT id, code, nature FROM public.payroll_concepts
     WHERE (tenant_id IS NULL OR tenant_id = $1)
       AND is_active = true
       AND nature <> 'EMPLOYER_CONTRIBUTION'`,
    [tenantId],
  );
  const autoAssigned: string[] = [];
  for (const internal of internalRes.rows) {
    if (assignedConceptIds.has(internal.id)) continue;
    const match = findAutoAssignmentCandidate(internal.code, internal.nature, enabledContributors);
    if (!match) continue;
    await client.query(
      `INSERT INTO public.arca_concept_assignments
         (tenant_id, company_id, concept_id, contributor_concept_id, assigned_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, company_id, concept_id) DO NOTHING`,
      [tenantId, companyId, internal.id, match.id, ctx.userId],
    );
    autoAssigned.push(`${internal.code}->${match.employerConceptCode}`);
  }

  await client.query(
    `INSERT INTO public.audit_logs
       (tenant_id, user_id, action, module, target_table, outcome, new_values, ip_address, user_agent)
     VALUES ($1, $2, 'ARCA_CONCEPTS_IMPORT', 'ARCA_LSD', 'arca_contributor_concepts', 'SUCCESS', $3::jsonb, $4, $5)`,
    [
      tenantId,
      ctx.userId,
      JSON.stringify({ companyId, fileName: input.fileName, sha256, ...summary, autoAssigned }),
      requestMeta.ip ?? null,
      requestMeta.userAgent ?? null,
    ],
  );

  return {
    fileName: input.fileName,
    sha256,
    totalConcepts: parsed.concepts.length,
    warnings: parsed.warnings,
    autoAssigned,
    ...summary,
  };
}

export async function setArcaConceptAssignments(
  client: PoolClient,
  ctx: VerifiedSessionContext,
  companyId: string,
  assignments: Array<{ conceptId: string; contributorConceptId: string | null }>,
  requestMeta: { ip?: string; userAgent?: string | null } = {},
) {
  const tenantId = requireTenant(ctx);
  await loadCompany(client, tenantId, companyId);
  const { contributors } = await loadArcaConceptConfiguration(client, tenantId, companyId);

  const conceptIds = assignments.map((item) => item.conceptId);
  const conceptsRes = await client.query<{ id: string; code: string; name: string; nature: InternalConceptNature }>(
    `SELECT id, code, name, nature FROM public.payroll_concepts
     WHERE id = ANY($1::uuid[]) AND (tenant_id IS NULL OR tenant_id = $2)`,
    [conceptIds, tenantId],
  );
  const conceptsById = new Map(conceptsRes.rows.map((row) => [row.id, row]));

  const problems: string[] = [];
  for (const item of assignments) {
    const concept = conceptsById.get(item.conceptId);
    if (!concept) {
      problems.push(`El concepto ${item.conceptId} no existe en tu cuenta.`);
      continue;
    }
    if (item.contributorConceptId === null) continue;
    const contributor = contributors.get(item.contributorConceptId);
    if (!contributor) {
      problems.push(`${concept.code} "${concept.name}": el código del contribuyente no pertenece a esta empresa.`);
      continue;
    }
    if (!contributor.isEnabled) {
      problems.push(`${concept.code} "${concept.name}": el código ${contributor.employerConceptCode} no está habilitado.`);
      continue;
    }
    const compatibility = checkNatureCompatibility(concept.nature, contributor);
    if (compatibility) problems.push(`${concept.code} "${concept.name}": ${compatibility.message}`);
  }
  if (problems.length > 0) {
    throw new ArcaConceptsImportError(`No se guardaron las asignaciones. ${problems.join(' ')}`, []);
  }

  for (const item of assignments) {
    if (item.contributorConceptId === null) {
      await client.query(
        `DELETE FROM public.arca_concept_assignments
         WHERE tenant_id = $1 AND company_id = $2 AND concept_id = $3`,
        [tenantId, companyId, item.conceptId],
      );
    } else {
      await client.query(
        `INSERT INTO public.arca_concept_assignments
           (tenant_id, company_id, concept_id, contributor_concept_id, assigned_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, company_id, concept_id)
         DO UPDATE SET contributor_concept_id = EXCLUDED.contributor_concept_id,
                       assigned_by = EXCLUDED.assigned_by,
                       assigned_at = now()`,
        [tenantId, companyId, item.conceptId, item.contributorConceptId, ctx.userId],
      );
    }
  }

  await client.query(
    `INSERT INTO public.audit_logs
       (tenant_id, user_id, action, module, target_table, outcome, new_values, ip_address, user_agent)
     VALUES ($1, $2, 'ARCA_CONCEPT_ASSIGNMENT', 'ARCA_LSD', 'arca_concept_assignments', 'SUCCESS', $3::jsonb, $4, $5)`,
    [
      tenantId,
      ctx.userId,
      JSON.stringify({ companyId, assignments }),
      requestMeta.ip ?? null,
      requestMeta.userAgent ?? null,
    ],
  );

  return { saved: assignments.length };
}
