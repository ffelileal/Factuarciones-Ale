import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { ActivatedSessionContext } from '../db/pool.js';
import {
  decodeContributorConceptsFile,
  parseContributorConceptsFile,
} from './arca-concepts-file.js';
import {
  type ContributorConcept,
  type LiquidatedConceptLine,
  computeEmployeeLsdAmounts,
  resolveLsdConcepts,
} from './arca-lsd-concepts.js';
import { LSD_RECORD_LENGTHS } from './arca-lsd-format.js';
import { findAutoAssignmentCandidate } from './arca-concepts.service.js';
import { generateArcaLibroSueldosExport } from './payroll.service.js';

const REAL_CONCEPTS_FILE = [
  'Código AFIP;Descripción;Código contribuyente;Descripción;Marca repetible;Aportes SIPA;Contribuciones SIPA;Aportes INSSJyP;Contribuciones INSSJyP;Aportes obra social;Contribuciones obra social;Aportes FSR;Contribuciones FSR;Aportes RENATEA;Contribuciones RENATEA;Contribuciones AAFF;Contribuciones FNE;Contribuciones LRT;Aportes diferenciales;Aportes especiales',
  '110000;Sueldo;101;SUELDO BASICO;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;',
  '110007;Feriado;110;FERIADO;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;',
  '120000;Sueldo anual complementario;114;SAC;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;',
  '120002;SAC 2do semestre;115;SAC 2do SEMESTRE;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;',
  '150000;Adelanto vacacional;120;Adelanto vacacional;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;',
  '160001;Adicional por antiguedad;102;ANTIGUEDAD;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;',
  '551000;Importes no remunerativos especiales - De uso libre;301;No Remunerativo Decreto 841/2022;0;0;0;0;0;0;0;0;0;0;0;0;0;1;0;0;',
  '551001;Importes no remunerativos especiales - De uso libre;551001;Bono UOM Suma fija ;1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
  '560006;AsignaciÃ³n No Remunerativa Dec. 438/2023;560006;Bono Decreto 438/23;1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
  '810000;Sistema previsional;200;JUBILACION;1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
  '810001;INSSJyP;201;LEY 19032;1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
  '810002;Obra Social;202;OBRA SOCIAL;1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
  '810004;Cuota Sindical;203;SIND. 2,5% (Art. 277);1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
  '810005;Seguro de Vida;204;SEGURO;1;0;0;0;0;0;0;0;0;0;0;0;0;0;0;0;',
].join('\r\n');

const INTERNAL_IDS = {
  '0100': '40000000-0000-4000-8000-000000000100',
  '0110': '40000000-0000-4000-8000-000000000110',
  '0140': '40000000-0000-4000-8000-000000000140',
  '0200': '40000000-0000-4000-8000-000000000200',
  '0201': '40000000-0000-4000-8000-000000000201',
  '0300': '40000000-0000-4000-8000-000000000300',
  '0400': '40000000-0000-4000-8000-000000000400',
  '0410': '40000000-0000-4000-8000-000000000410',
  '0420': '40000000-0000-4000-8000-000000000420',
  '0430': '40000000-0000-4000-8000-000000000430',
  '0440': '40000000-0000-4000-8000-000000000440',
} as const;

function buildContributorMap(cuit = '30698448411') {
  const parsed = parseContributorConceptsFile(REAL_CONCEPTS_FILE, {
    fileName: `Conceptos_Contribuyente_${cuit}_20261223003949.txt`,
    expectedCuit: cuit,
  });
  expect(parsed.errors).toEqual([]);
  const byEmployerCode = new Map<string, ContributorConcept>();
  const byId = new Map<string, ContributorConcept>();
  parsed.concepts.forEach((c, index) => {
    const item: ContributorConcept = {
      id: `contrib-${index + 1}`,
      contributorCuit: cuit,
      employerConceptCode: c.employerConceptCode,
      employerDescription: c.employerDescription,
      arcaOfficialCode: c.arcaOfficialCode,
      arcaDescription: c.arcaDescription,
      isRepeatable: c.isRepeatable,
      isEnabled: true,
      flags: c.flags,
    };
    byEmployerCode.set(c.employerConceptCode, item);
    byId.set(item.id, item);
  });
  return { byEmployerCode, byId };
}

function buildStandardAssignments(byEmployerCode: Map<string, ContributorConcept>) {
  return new Map<string, string>([
    [INTERNAL_IDS['0100'], byEmployerCode.get('101')!.id],
    [INTERNAL_IDS['0110'], byEmployerCode.get('102')!.id],
    [INTERNAL_IDS['0140'], byEmployerCode.get('110')!.id],
    [INTERNAL_IDS['0200'], byEmployerCode.get('551001')!.id],
    [INTERNAL_IDS['0201'], byEmployerCode.get('301')!.id],
    [INTERNAL_IDS['0300'], byEmployerCode.get('115')!.id],
    [INTERNAL_IDS['0400'], byEmployerCode.get('200')!.id],
    [INTERNAL_IDS['0410'], byEmployerCode.get('201')!.id],
    [INTERNAL_IDS['0420'], byEmployerCode.get('202')!.id],
    [INTERNAL_IDS['0430'], byEmployerCode.get('203')!.id],
    [INTERNAL_IDS['0440'], byEmployerCode.get('204')!.id],
  ]);
}

describe('archivo de conceptos del contribuyente ARCA', () => {
  it('importa los 14 conceptos del archivo real separando código AFIP, código contribuyente y marcas', () => {
    const parsed = parseContributorConceptsFile(REAL_CONCEPTS_FILE, {
      fileName: 'Conceptos_Contribuyente_30698448411_20261223003949.txt',
      expectedCuit: '30698448411',
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.concepts).toHaveLength(14);

    const basico = parsed.concepts.find((c) => c.employerConceptCode === '101');
    expect(basico).toMatchObject({
      arcaOfficialCode: '110000',
      employerConceptCode: '101',
      employerDescription: 'SUELDO BASICO',
      isRepeatable: true,
    });
    expect(basico?.flags.aportesSipa).toBe(true);
    expect(basico?.flags.contribucionesLrt).toBe(true);
    expect(basico?.flags.aportesDiferenciales).toBe(false);

    const dec841 = parsed.concepts.find((c) => c.employerConceptCode === '301');
    expect(dec841).toMatchObject({
      arcaOfficialCode: '551000',
      employerConceptCode: '301',
      isRepeatable: false,
    });
    expect(dec841?.flags.aportesSipa).toBe(false);
    expect(dec841?.flags.contribucionesLrt).toBe(true);

    const bonoUom = parsed.concepts.find((c) => c.employerConceptCode === '551001');
    expect(bonoUom?.arcaOfficialCode).toBe('551001');
    expect(Object.values(bonoUom!.flags).every((v) => v === false)).toBe(true);
  });

  it('conserva ceros iniciales en códigos de contribuyente y detecta duplicados, encabezados inválidos o CUIT distinto', () => {
    const withLeadingZero = REAL_CONCEPTS_FILE.replace(';101;', ';0101;');
    const parsedZero = parseContributorConceptsFile(withLeadingZero);
    expect(parsedZero.errors).toEqual([]);
    expect(parsedZero.concepts[0].employerConceptCode).toBe('0101');

    const duplicated = `${REAL_CONCEPTS_FILE}\r\n110000;Sueldo;101;OTRO;1;1;1;1;1;1;1;1;1;1;1;1;1;1;0;0;`;
    const parsedDup = parseContributorConceptsFile(duplicated);
    expect(parsedDup.errors.some((e) => e.message.includes('duplicado'))).toBe(true);

    const wrongCuit = parseContributorConceptsFile(REAL_CONCEPTS_FILE, {
      fileName: 'Conceptos_Contribuyente_30698448411_20261223003949.txt',
      expectedCuit: '20175306383',
    });
    expect(wrongCuit.errors.some((e) => e.message.includes('30698448411') && e.message.includes('20175306383'))).toBe(true);

    const badHeader = parseContributorConceptsFile('Col1;Col2\r\n1;2');
    expect(badHeader.errors[0].field).toBe('encabezado');

    const latin1Buf = Buffer.from('Código AFIP;Descripción\r\n', 'latin1');
    expect(decodeContributorConceptsFile(latin1Buf)).toContain('Código');
  });
});

describe('resolución, validaciones y cálculo de bases LSD', () => {
  it('calcula bases imponibles diferenciadas para remunerativos, Decreto 841 (solo LRT) y Bono UOM (0)', () => {
    const { byEmployerCode, byId } = buildContributorMap();
    const assignments = buildStandardAssignments(byEmployerCode);
    const lines: LiquidatedConceptLine[] = [
      {
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: INTERNAL_IDS['0100'],
        conceptCode: '0100',
        conceptName: 'Sueldo / Jornal Básico',
        nature: 'REMUNERATIVE',
        quantity: '88',
        unit: 'HORA',
        amount: '676192.00',
        debitCredit: 'C',
        printOrder: 1,
        retroactivePeriod: null,
      },
      {
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: INTERNAL_IDS['0201'],
        conceptCode: '0201',
        conceptName: 'No Remunerativo Dec 841',
        nature: 'NON_REMUNERATIVE',
        quantity: '1',
        unit: 'PESOS',
        amount: '24000.00',
        debitCredit: 'C',
        printOrder: 2,
        retroactivePeriod: null,
      },
      {
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: INTERNAL_IDS['0200'],
        conceptCode: '0200',
        conceptName: 'Bono UOM Suma fija',
        nature: 'NON_REMUNERATIVE',
        quantity: '1',
        unit: 'PESOS',
        amount: '50000.00',
        debitCredit: 'C',
        printOrder: 3,
        retroactivePeriod: null,
      },
    ];

    const { resolved, issues } = resolveLsdConcepts(lines, assignments, byId, '30698448411');
    expect(issues).toEqual([]);

    const amounts = computeEmployeeLsdAmounts(resolved);
    // Bruta = 676192 + 24000 + 50000 = 750192.00
    expect(amounts.grossRemuneration).toBe('000000075019200');
    // Bases 1..5 y 8 = solo remunerativo (676192.00)
    expect(amounts.bases.base1).toBe('000000067619200');
    expect(amounts.bases.base4).toBe('000000067619200');
    expect(amounts.bases.base8).toBe('000000067619200');
    // Base 9 (LRT) = remunerativo + Dec 841 (676192 + 24000 = 700192.00), excluye Bono UOM
    expect(amounts.bases.base9).toBe('000000070019200');
    expect(amounts.bases.base6).toBe('000000000000000');
  });

  it('rechaza conceptos sin correspondencia, deshabilitados, CUIT distinto y duplicados no repetibles', () => {
    const { byEmployerCode, byId } = buildContributorMap('30698448411');
    const assignments = buildStandardAssignments(byEmployerCode);

    // 1. Sin asignación
    const missing = resolveLsdConcepts(
      [{
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: '40000000-0000-4000-8000-000000000999',
        conceptCode: '0999',
        conceptName: 'Redondeo',
        nature: 'NON_REMUNERATIVE',
        quantity: '1',
        unit: 'PESOS',
        amount: '1.00',
        debitCredit: 'C',
        printOrder: 99,
        retroactivePeriod: null,
      }],
      assignments,
      byId,
      '30698448411',
    );
    expect(missing.issues[0].code).toBe('CONCEPT_WITHOUT_ARCA_MAPPING');

    // 2. Conflicto de CUIT (empresa 20175306383 vs tabla 30698448411)
    const cuitMismatch = resolveLsdConcepts(
      [{
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: INTERNAL_IDS['0100'],
        conceptCode: '0100',
        conceptName: 'Básico',
        nature: 'REMUNERATIVE',
        quantity: '88',
        unit: 'HORA',
        amount: '676192.00',
        debitCredit: 'C',
        printOrder: 1,
        retroactivePeriod: null,
      }],
      assignments,
      byId,
      '20175306383',
    );
    expect(cuitMismatch.issues[0].code).toBe('CUIT_MISMATCH');

    // 3. No repetible duplicado (código 301 tiene Marca repetible = 0)
    const nonRepeatableDup = resolveLsdConcepts(
      [1, 2].map((order) => ({
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: INTERNAL_IDS['0201'],
        conceptCode: '0201',
        conceptName: 'Decreto 841',
        nature: 'NON_REMUNERATIVE' as const,
        quantity: '1',
        unit: 'PESOS',
        amount: '1000.00',
        debitCredit: 'C' as const,
        printOrder: order,
        retroactivePeriod: null,
      })),
      assignments,
      byId,
      '30698448411',
    );
    expect(nonRepeatableDup.issues[0].code).toBe('DUPLICATE_NON_REPEATABLE');

    // 4. Deshabilitado
    const disabledId = byEmployerCode.get('101')!.id;
    byId.set(disabledId, { ...byId.get(disabledId)!, isEnabled: false });
    const disabledRes = resolveLsdConcepts(
      [{
        cuil: '20262080987',
        legajo: '0007/24',
        conceptId: INTERNAL_IDS['0100'],
        conceptCode: '0100',
        conceptName: 'Básico',
        nature: 'REMUNERATIVE',
        quantity: '88',
        unit: 'HORA',
        amount: '676192.00',
        debitCredit: 'C',
        printOrder: 1,
        retroactivePeriod: null,
      }],
      assignments,
      byId,
      '30698448411',
    );
    expect(disabledRes.issues[0].code).toBe('CONCEPT_DISABLED');
  });
});

describe('generación completa LSD con caso real (CUIT 30698448411, 2 empleados)', () => {
  it('reemplaza códigos internos 0100/0400-0440 por códigos contribuyente 101/200-204 respetando longitudes oficiales', async () => {
    const { byEmployerCode, byId } = buildContributorMap('30698448411');
    const assignments = buildStandardAssignments(byEmployerCode);
    const context: ActivatedSessionContext = {
      sessionId: 'session',
      userId: 'user',
      userEmail: 'owner@example.test',
      userFullName: 'Owner',
      activeTenantId: 'tenant-id',
      tenantName: 'Tenant',
      tenantSlug: 'tenant',
      membershipId: 'membership',
      roleCode: 'OWNER',
    };

    const employees = [
      { cuil: '20262080987', legajo: '0007/24', cbu: '0340341708709880995001' },
      { cuil: '20322277645', legajo: '0008/24', cbu: '0000003100080299092250' },
    ];
    const concepts = employees.flatMap((emp) => [
      { cuil: emp.cuil, legajo: emp.legajo, concept_id: INTERNAL_IDS['0100'], concept_code: '0100', concept_name: 'Sueldo / Jornal Básico', nature: 'REMUNERATIVE', quantity: '88.0000', unit: 'HORA', amount: '676192.00', debit_credit: 'C', print_order: 10, retroactive_period: null },
      { cuil: emp.cuil, legajo: emp.legajo, concept_id: INTERNAL_IDS['0400'], concept_code: '0400', concept_name: 'Jubilación SIPA', nature: 'EMPLOYEE_DEDUCTION', quantity: '11.0000', unit: 'PORCENTAJE', amount: '74381.12', debit_credit: 'D', print_order: 100, retroactive_period: null },
      { cuil: emp.cuil, legajo: emp.legajo, concept_id: INTERNAL_IDS['0410'], concept_code: '0410', concept_name: 'Ley 19.032', nature: 'EMPLOYEE_DEDUCTION', quantity: '3.0000', unit: 'PORCENTAJE', amount: '20285.76', debit_credit: 'D', print_order: 110, retroactive_period: null },
      { cuil: emp.cuil, legajo: emp.legajo, concept_id: INTERNAL_IDS['0420'], concept_code: '0420', concept_name: 'Obra Social OSUOMRA', nature: 'EMPLOYEE_DEDUCTION', quantity: '3.0000', unit: 'PORCENTAJE', amount: '20285.76', debit_credit: 'D', print_order: 120, retroactive_period: null },
      { cuil: emp.cuil, legajo: emp.legajo, concept_id: INTERNAL_IDS['0430'], concept_code: '0430', concept_name: 'Cuota Sindical', nature: 'EMPLOYEE_DEDUCTION', quantity: '2.5000', unit: 'PORCENTAJE', amount: '16904.80', debit_credit: 'D', print_order: 130, retroactive_period: null },
      { cuil: emp.cuil, legajo: emp.legajo, concept_id: INTERNAL_IDS['0440'], concept_code: '0440', concept_name: 'Seguro de Vida', nature: 'EMPLOYEE_DEDUCTION', quantity: '1.0000', unit: 'PESOS', amount: '16734.96', debit_credit: 'D', print_order: 140, retroactive_period: null },
    ]);

    const contributorRows = [...byId.values()].map((c) => ({
      id: c.id,
      contributor_cuit: c.contributorCuit,
      employer_concept_code: c.employerConceptCode,
      employer_description: c.employerDescription,
      arca_official_code: c.arcaOfficialCode,
      arca_description: c.arcaDescription,
      is_repeatable: c.isRepeatable,
      is_enabled: c.isEnabled,
      source_file_name: 'Conceptos_Contribuyente_30698448411_20261223003949.txt',
      imported_at: new Date(),
      updated_at: new Date(),
      disabled_at: null,
      aportes_sipa: c.flags.aportesSipa,
      contribuciones_sipa: c.flags.contribucionesSipa,
      aportes_inssjyp: c.flags.aportesInssjyp,
      contribuciones_inssjyp: c.flags.contribucionesInssjyp,
      aportes_obra_social: c.flags.aportesObraSocial,
      contribuciones_obra_social: c.flags.contribucionesObraSocial,
      aportes_fsr: c.flags.aportesFsr,
      contribuciones_fsr: c.flags.contribucionesFsr,
      aportes_renatea: c.flags.aportesRenatea,
      contribuciones_renatea: c.flags.contribucionesRenatea,
      contribuciones_aaff: c.flags.contribucionesAaff,
      contribuciones_fne: c.flags.contribucionesFne,
      contribuciones_lrt: c.flags.contribucionesLrt,
      aportes_diferenciales: c.flags.aportesDiferenciales,
      aportes_especiales: c.flags.aportesEspeciales,
    }));

    const query = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{
          id: 'payroll-id',
          liquidation_modality: 'PRIMERA_QUINCENA',
          version: 1,
          employees_count: 2,
          period_code: '2026-12',
          arca_sequence_number: 1,
          cuit: '30698448411',
          legal_name: 'METALURGICA DEMO S.A.',
          payment_frequency: 'QUINCENAL',
          payment_date: '20261215',
          accrual_start_date: '20261201',
        }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: employees.map((emp) => ({
          cuil: emp.cuil,
          legajo: emp.legajo,
          cbu: emp.cbu,
          worked_days: '11',
          worked_hours: '0',
          total_remunerative: '676192.00',
          total_non_remunerative: '0.00',
          payment_method_code: '3',
          arca_condition_code: '01',
          arca_situation_code: '01',
          arca_activity_code: '049',
          hiring_modality_code: '001',
          arca_siniestrado_code: '00',
          has_cct_insurance: true,
          has_scvo: true,
          obra_social_code: '112103',
          spouse_count: '0',
          child_count: '0',
          situation_start_day: '01',
        })),
        rowCount: 2,
      })
      .mockResolvedValueOnce({ rows: concepts, rowCount: concepts.length })
      .mockResolvedValueOnce({ rows: contributorRows, rowCount: contributorRows.length })
      .mockResolvedValueOnce({
        rows: [...assignments.entries()].map(([concept_id, contributor_concept_id]) => ({
          concept_id,
          contributor_concept_id,
        })),
        rowCount: assignments.size,
      })
      .mockResolvedValueOnce({ rows: [{ id: 'doc-1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'exp-1' }], rowCount: 1 });

    const result = await generateArcaLibroSueldosExport(
      { query } as unknown as PoolClient,
      context,
      'company-1',
      'payroll-id',
    );

    expect(result.filename).toBe('LSD_ARCA_30698448411_202612_L1.txt');
    const lines = result.txtContent.split('\r\n');
    expect(lines).toHaveLength(17); // 1 x '01' + 2 x ('02' + 6 x '03' + '04')
    for (const line of lines) {
      const type = line.slice(0, 2) as keyof typeof LSD_RECORD_LENGTHS;
      expect(line.length).toBe(LSD_RECORD_LENGTHS[type]);
    }
    expect(lines[0].slice(2, 13)).toBe('30698448411');

    const record03Codes = lines
      .filter((line) => line.startsWith('03'))
      .map((line) => line.slice(13, 23));
    expect(record03Codes).toEqual([
      '101       ', '200       ', '201       ', '202       ', '203       ', '204       ',
      '101       ', '200       ', '201       ', '202       ', '203       ', '204       ',
    ]);
  });

  it('auto-asigna por código AFIP cuando la coincidencia es unívoca y deja ambiguos sin asignar', () => {
    const { byId } = buildContributorMap('30698448411');
    const enabled = [...byId.values()];

    expect(findAutoAssignmentCandidate('0100', 'REMUNERATIVE', enabled)?.employerConceptCode).toBe('101');
    expect(findAutoAssignmentCandidate('0110', 'REMUNERATIVE', enabled)?.employerConceptCode).toBe('102');
    expect(findAutoAssignmentCandidate('0140', 'REMUNERATIVE', enabled)?.employerConceptCode).toBe('110');
    expect(findAutoAssignmentCandidate('0200', 'NON_REMUNERATIVE', enabled)?.employerConceptCode).toBe('551001');
    expect(findAutoAssignmentCandidate('0310', 'REMUNERATIVE', enabled)?.employerConceptCode).toBe('120');
    expect(findAutoAssignmentCandidate('0400', 'EMPLOYEE_DEDUCTION', enabled)?.employerConceptCode).toBe('200');
    expect(findAutoAssignmentCandidate('0410', 'EMPLOYEE_DEDUCTION', enabled)?.employerConceptCode).toBe('201');
    expect(findAutoAssignmentCandidate('0420', 'EMPLOYEE_DEDUCTION', enabled)?.employerConceptCode).toBe('202');
    expect(findAutoAssignmentCandidate('0430', 'EMPLOYEE_DEDUCTION', enabled)?.employerConceptCode).toBe('203');
    expect(findAutoAssignmentCandidate('0440', 'EMPLOYEE_DEDUCTION', enabled)?.employerConceptCode).toBe('204');
    // 0300 (SAC) tiene dos candidatos posibles (120000->114 y 120002->115): no adivina, queda manual.
    expect(findAutoAssignmentCandidate('0300', 'REMUNERATIVE', enabled)).toBeNull();
  });
});
