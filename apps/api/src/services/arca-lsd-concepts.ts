/**
 * Resolución y validación de conceptos para el registro 03 del LSD y cálculo de las bases
 * imponibles del registro 04 a partir de las marcas del concepto del contribuyente.
 *
 * Módulo puro (sin base de datos).
 */
import {
  type ArcaConceptFlagKey,
  type ArcaConceptFlags,
  validateEmployerConceptCode,
} from './arca-concepts-file.js';
import { formatLsdAmount } from './arca-lsd-format.js';

export type InternalConceptNature =
  | 'REMUNERATIVE'
  | 'NON_REMUNERATIVE'
  | 'EMPLOYEE_DEDUCTION'
  | 'EMPLOYER_CONTRIBUTION';

export interface ContributorConcept {
  id: string;
  contributorCuit: string;
  employerConceptCode: string;
  employerDescription: string;
  arcaOfficialCode: string;
  arcaDescription: string;
  isRepeatable: boolean;
  isEnabled: boolean;
  flags: ArcaConceptFlags;
}

export interface LiquidatedConceptLine {
  cuil: string;
  legajo: string;
  conceptId: string;
  conceptCode: string;
  conceptName: string;
  nature: InternalConceptNature;
  quantity: string;
  unit: string;
  amount: string;
  debitCredit: 'C' | 'D';
  printOrder: number;
  retroactivePeriod: string | null;
}

export interface ResolvedConceptLine extends LiquidatedConceptLine {
  contributor: ContributorConcept;
}

export type LsdIssueCode =
  | 'CUIT_MISMATCH'
  | 'CONCEPT_WITHOUT_ARCA_MAPPING'
  | 'CONCEPT_DISABLED'
  | 'INVALID_EMPLOYER_CODE'
  | 'INCOMPATIBLE_NATURE'
  | 'INCONSISTENT_FLAGS'
  | 'INVALID_DEBIT_CREDIT'
  | 'INVALID_AMOUNT'
  | 'INVALID_RETROACTIVE_PERIOD'
  | 'DUPLICATE_NON_REPEATABLE'
  | 'TOTALS_MISMATCH'
  | 'MISSING_FIELD'
  | 'INVALID_RECORD';

export interface LsdIssue {
  code: LsdIssueCode;
  message: string;
  cuil?: string;
  legajo?: string;
  conceptCode?: string;
  conceptName?: string;
  employerConceptCode?: string;
}

/** Familia del código AFIP según su primer dígito (tabla de conceptos ARCA). */
export function arcaCodeFamily(
  arcaOfficialCode: string,
): 'REMUNERATIVE' | 'NON_REMUNERATIVE' | 'DEDUCTION' | null {
  if (!/^\d{6}$/.test(arcaOfficialCode)) return null;
  const first = Number(arcaOfficialCode[0]);
  if (first >= 1 && first <= 4) return 'REMUNERATIVE';
  if (first >= 5 && first <= 7) return 'NON_REMUNERATIVE';
  if (first >= 8) return 'DEDUCTION';
  return null;
}

const BASE_FLAGS: ArcaConceptFlagKey[] = [
  'aportesSipa',
  'contribucionesSipa',
  'aportesInssjyp',
  'contribucionesInssjyp',
  'aportesObraSocial',
  'contribucionesObraSocial',
  'aportesFsr',
  'contribucionesFsr',
  'aportesRenatea',
  'contribucionesRenatea',
  'contribucionesAaff',
  'contribucionesFne',
  'contribucionesLrt',
  'aportesDiferenciales',
  'aportesEspeciales',
];

/**
 * Verifica que la naturaleza del concepto interno coincida con el concepto del contribuyente.
 * Devuelve el mensaje de error o null si es compatible.
 */
export function checkNatureCompatibility(
  nature: InternalConceptNature,
  contributor: ContributorConcept,
): { code: LsdIssueCode; message: string } | null {
  const family = arcaCodeFamily(contributor.arcaOfficialCode);
  const label = `${contributor.employerConceptCode} (AFIP ${contributor.arcaOfficialCode})`;
  if (nature === 'EMPLOYER_CONTRIBUTION') {
    return {
      code: 'INCOMPATIBLE_NATURE',
      message: `Las contribuciones patronales no se informan en el registro 03; no pueden asociarse a ${label}.`,
    };
  }
  const expected =
    nature === 'REMUNERATIVE'
      ? 'REMUNERATIVE'
      : nature === 'NON_REMUNERATIVE'
        ? 'NON_REMUNERATIVE'
        : 'DEDUCTION';
  const labels = {
    REMUNERATIVE: 'remunerativo',
    NON_REMUNERATIVE: 'no remunerativo',
    DEDUCTION: 'descuento',
  } as const;
  if (family !== expected) {
    return {
      code: 'INCOMPATIBLE_NATURE',
      message: `El concepto es ${labels[expected]}, pero ${label} es un código ${family ? labels[family] : 'inválido'} de ARCA.`,
    };
  }
  const activeFlags = BASE_FLAGS.filter((key) => contributor.flags[key]);
  if (expected === 'REMUNERATIVE' && !contributor.flags.aportesSipa && !contributor.flags.contribucionesSipa) {
    return {
      code: 'INCONSISTENT_FLAGS',
      message: `El concepto es remunerativo, pero ${label} no tiene marcas de aportes ni contribuciones SIPA.`,
    };
  }
  if (expected === 'NON_REMUNERATIVE' && (contributor.flags.aportesSipa || contributor.flags.contribucionesSipa)) {
    return {
      code: 'INCONSISTENT_FLAGS',
      message: `El concepto es no remunerativo, pero ${label} tiene marcas de aportes o contribuciones SIPA.`,
    };
  }
  if (expected === 'DEDUCTION' && activeFlags.length > 0) {
    return {
      code: 'INCONSISTENT_FLAGS',
      message: `El concepto es un descuento, pero ${label} tiene marcas de bases imponibles activas (${activeFlags.join(', ')}).`,
    };
  }
  return null;
}

/**
 * Resuelve cada concepto liquidado contra la configuración del contribuyente y acumula
 * todos los errores (no se detiene en el primero ni reemplaza datos).
 */
export function resolveLsdConcepts(
  lines: LiquidatedConceptLine[],
  assignments: Map<string, string>,
  contributors: Map<string, ContributorConcept>,
  expectedEmployerCuit?: string,
): { resolved: ResolvedConceptLine[]; issues: LsdIssue[] } {
  const resolved: ResolvedConceptLine[] = [];
  const issues: LsdIssue[] = [];
  const reportedMissing = new Set<string>();

  for (const line of lines) {
    const context = {
      cuil: line.cuil,
      legajo: line.legajo,
      conceptCode: line.conceptCode,
      conceptName: line.conceptName,
    };
    const lineIssues: LsdIssue[] = [];

    if (!/^\d+(\.\d{1,2})?$/.test(line.amount.trim())) {
      lineIssues.push({
        ...context,
        code: 'INVALID_AMOUNT',
        message: `Importe inválido "${line.amount}" (debe ser un número no negativo con hasta 2 decimales).`,
      });
    }
    if (!/^\d+(\.\d+)?$/.test(line.quantity.trim())) {
      lineIssues.push({
        ...context,
        code: 'INVALID_AMOUNT',
        message: `Cantidad inválida "${line.quantity}".`,
      });
    }
    const expectedDc = line.nature === 'EMPLOYEE_DEDUCTION' ? 'D' : 'C';
    if (line.debitCredit !== expectedDc) {
      lineIssues.push({
        ...context,
        code: 'INVALID_DEBIT_CREDIT',
        message: `El indicador débito/crédito debe ser ${expectedDc} para un concepto ${line.nature}.`,
      });
    }
    if (line.retroactivePeriod !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(line.retroactivePeriod)) {
      lineIssues.push({
        ...context,
        code: 'INVALID_RETROACTIVE_PERIOD',
        message: `El período de ajuste retroactivo "${line.retroactivePeriod}" no tiene formato AAAA-MM.`,
      });
    }

    const contributorId = assignments.get(line.conceptId);
    const contributor = contributorId ? contributors.get(contributorId) : undefined;
    if (!contributor) {
      // Un único error por concepto (no por empleado) para no saturar el informe.
      if (!reportedMissing.has(line.conceptId)) {
        reportedMissing.add(line.conceptId);
        lineIssues.push({
          ...context,
          code: 'CONCEPT_WITHOUT_ARCA_MAPPING',
          message: `El concepto ${line.conceptCode} "${line.conceptName}" no tiene asignado un código del contribuyente de ARCA para esta empresa.`,
        });
      }
      issues.push(...lineIssues);
      continue;
    }

    const contributorContext = { ...context, employerConceptCode: contributor.employerConceptCode };
    if (expectedEmployerCuit && contributor.contributorCuit !== expectedEmployerCuit) {
      lineIssues.push({
        ...contributorContext,
        code: 'CUIT_MISMATCH',
        message: `El código del contribuyente ${contributor.employerConceptCode} pertenece al CUIT ${contributor.contributorCuit}, pero la liquidación corresponde al CUIT ${expectedEmployerCuit}.`,
      });
    }
    if (!contributor.isEnabled) {
      lineIssues.push({
        ...contributorContext,
        code: 'CONCEPT_DISABLED',
        message: `El código del contribuyente ${contributor.employerConceptCode} ya no figura habilitado en el último archivo de conceptos importado.`,
      });
    }
    const codeError = validateEmployerConceptCode(contributor.employerConceptCode);
    if (codeError) {
      lineIssues.push({ ...contributorContext, code: 'INVALID_EMPLOYER_CODE', message: codeError });
    }
    const compatibility = checkNatureCompatibility(line.nature, contributor);
    if (compatibility) {
      lineIssues.push({ ...contributorContext, ...compatibility });
    }

    if (lineIssues.length > 0) {
      issues.push(...lineIssues);
      continue;
    }
    resolved.push({ ...line, contributor });
  }

  const occurrences = new Map<string, ResolvedConceptLine[]>();
  for (const line of resolved) {
    const key = `${line.cuil}|${line.contributor.employerConceptCode}|${line.retroactivePeriod ?? ''}`;
    occurrences.set(key, [...(occurrences.get(key) ?? []), line]);
  }
  for (const group of occurrences.values()) {
    const contributor = group[0].contributor;
    if (group.length > 1 && !contributor.isRepeatable) {
      issues.push({
        cuil: group[0].cuil,
        legajo: group[0].legajo,
        conceptCode: group.map((line) => line.conceptCode).join(', '),
        conceptName: group.map((line) => line.conceptName).join(' / '),
        employerConceptCode: contributor.employerConceptCode,
        code: 'DUPLICATE_NON_REPEATABLE',
        message: `El código ${contributor.employerConceptCode} no es repetible en ARCA y aparece ${group.length} veces para el mismo trabajador.`,
      });
    }
  }

  return { resolved, issues };
}

/**
 * Bases imponibles del registro 04 y marcas que las alimentan.
 * Un concepto (crédito) suma a la base si tiene activa al menos una de las marcas listadas.
 */
export const LSD_BASE_FLAG_RULES = {
  base1: ['aportesSipa'],
  base2: ['contribucionesSipa', 'contribucionesInssjyp'],
  base3: ['contribucionesFne', 'contribucionesAaff', 'contribucionesRenatea'],
  base4: ['aportesObraSocial', 'aportesFsr'],
  base5: ['aportesInssjyp'],
  base6: ['aportesDiferenciales'],
  base7: ['aportesEspeciales'],
  base8: ['contribucionesObraSocial', 'contribucionesFsr'],
  base9: ['contribucionesLrt'],
} as const satisfies Record<string, readonly ArcaConceptFlagKey[]>;

export type LsdBaseKey = keyof typeof LSD_BASE_FLAG_RULES;

export interface EmployeeLsdAmounts {
  /** Importes en formato LSD (15 dígitos, 2 decimales implícitos). */
  grossRemuneration: string;
  bases: Record<LsdBaseKey, string>;
  remunerativeTotalCents: bigint;
  nonRemunerativeTotalCents: bigint;
}

function toCents(amount: string): bigint {
  return BigInt(formatLsdAmount(amount, 'importe'));
}

function centsToLsd(cents: bigint, fieldName: string): string {
  const text = cents.toString().padStart(15, '0');
  if (text.length > 15) {
    throw new Error(`El campo ${fieldName} supera el máximo de 13 dígitos enteros.`);
  }
  return text;
}

export function computeEmployeeLsdAmounts(lines: ResolvedConceptLine[]): EmployeeLsdAmounts {
  let gross = 0n;
  let remunerative = 0n;
  let nonRemunerative = 0n;
  const sums = Object.fromEntries(
    Object.keys(LSD_BASE_FLAG_RULES).map((key) => [key, 0n]),
  ) as Record<LsdBaseKey, bigint>;

  for (const line of lines) {
    if (line.debitCredit !== 'C') continue;
    const cents = toCents(line.amount);
    gross += cents;
    if (line.nature === 'REMUNERATIVE') remunerative += cents;
    if (line.nature === 'NON_REMUNERATIVE') nonRemunerative += cents;
    for (const [base, flags] of Object.entries(LSD_BASE_FLAG_RULES) as Array<
      [LsdBaseKey, readonly ArcaConceptFlagKey[]]
    >) {
      if (flags.some((flag) => line.contributor.flags[flag])) {
        sums[base] += cents;
      }
    }
  }

  return {
    grossRemuneration: centsToLsd(gross, 'remuneración bruta'),
    bases: Object.fromEntries(
      Object.entries(sums).map(([key, cents]) => [key, centsToLsd(cents, key)]),
    ) as Record<LsdBaseKey, string>,
    remunerativeTotalCents: remunerative,
    nonRemunerativeTotalCents: nonRemunerative,
  };
}

export class ArcaLsdValidationError extends Error {
  readonly statusCode = 422;
  readonly issues: LsdIssue[];

  constructor(context: string, issues: LsdIssue[]) {
    const detail = issues
      .slice(0, 20)
      .map((issue, index) => {
        const who = [
          issue.cuil ? `CUIL ${issue.cuil}` : null,
          issue.legajo ? `legajo ${issue.legajo}` : null,
          issue.conceptCode ? `concepto ${issue.conceptCode}` : null,
          issue.employerConceptCode ? `código ARCA ${issue.employerConceptCode}` : null,
        ]
          .filter(Boolean)
          .join(', ');
        return `${index + 1}) ${who ? `[${who}] ` : ''}${issue.message}`;
      })
      .join(' ');
    const more = issues.length > 20 ? ` … y ${issues.length - 20} error(es) más.` : '';
    super(
      `No se puede exportar el LSD de ${context}: ${issues.length} error(es) de validación. ${detail}${more}`,
    );
    this.name = 'ArcaLsdValidationError';
    this.issues = issues;
  }
}
