/**
 * Lectura y validación del archivo de conceptos del contribuyente que se descarga de ARCA
 * (Libro de Sueldos Digital → Conceptos → "Conceptos_Contribuyente_<CUIT>_<fecha>.txt").
 *
 * Formato: texto delimitado por punto y coma, 20 columnas, primera línea de encabezados.
 * Cada línea de datos puede terminar con un ';' final (columna vacía 21), tal como lo
 * exporta ARCA.
 *
 * Este módulo es puro (sin base de datos) para poder probarlo exhaustivamente.
 */

export const ARCA_CONCEPT_FLAG_KEYS = [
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
] as const;

export type ArcaConceptFlagKey = (typeof ARCA_CONCEPT_FLAG_KEYS)[number];
export type ArcaConceptFlags = Record<ArcaConceptFlagKey, boolean>;

/** Columna de base de datos correspondiente a cada marca. */
export const ARCA_CONCEPT_FLAG_COLUMNS: Record<ArcaConceptFlagKey, string> = {
  aportesSipa: 'aportes_sipa',
  contribucionesSipa: 'contribuciones_sipa',
  aportesInssjyp: 'aportes_inssjyp',
  contribucionesInssjyp: 'contribuciones_inssjyp',
  aportesObraSocial: 'aportes_obra_social',
  contribucionesObraSocial: 'contribuciones_obra_social',
  aportesFsr: 'aportes_fsr',
  contribucionesFsr: 'contribuciones_fsr',
  aportesRenatea: 'aportes_renatea',
  contribucionesRenatea: 'contribuciones_renatea',
  contribucionesAaff: 'contribuciones_aaff',
  contribucionesFne: 'contribuciones_fne',
  contribucionesLrt: 'contribuciones_lrt',
  aportesDiferenciales: 'aportes_diferenciales',
  aportesEspeciales: 'aportes_especiales',
};

/** Encabezados esperados (normalizados: minúsculas, sin acentos, espacios simples). */
const EXPECTED_HEADERS = [
  'codigo afip',
  'descripcion',
  'codigo contribuyente',
  'descripcion',
  'marca repetible',
  'aportes sipa',
  'contribuciones sipa',
  'aportes inssjyp',
  'contribuciones inssjyp',
  'aportes obra social',
  'contribuciones obra social',
  'aportes fsr',
  'contribuciones fsr',
  'aportes renatea',
  'contribuciones renatea',
  'contribuciones aaff',
  'contribuciones fne',
  'contribuciones lrt',
  'aportes diferenciales',
  'aportes especiales',
] as const;

const COLUMN_COUNT = EXPECTED_HEADERS.length;
export const EMPLOYER_CONCEPT_CODE_MAX_LENGTH = 10;

export interface ParsedContributorConcept {
  lineNumber: number;
  arcaOfficialCode: string;
  arcaDescription: string;
  employerConceptCode: string;
  employerDescription: string;
  isRepeatable: boolean;
  flags: ArcaConceptFlags;
}

export interface ConceptFileIssue {
  lineNumber: number;
  field?: string;
  message: string;
}

export interface ParseContributorConceptsResult {
  concepts: ParsedContributorConcept[];
  errors: ConceptFileIssue[];
  warnings: ConceptFileIssue[];
}

/**
 * Decodifica el archivo: intenta UTF-8 estricto (con o sin BOM) y, si no es UTF-8 válido,
 * usa Windows-1252/Latin-1. No altera el contenido de los campos.
 */
export function decodeContributorConceptsFile(buffer: Buffer): string {
  let bytes = buffer;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    bytes = bytes.subarray(3);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function normalizeHeader(value: string): string {
  let text = value.trim();
  // Encabezados con doble codificación (p. ej. "CÃ³digo") se reparan sólo para comparar.
  if (/Ã./.test(text)) {
    const repaired = Buffer.from(text, 'latin1').toString('utf8');
    if (!repaired.includes('\uFFFD')) text = repaired;
  }
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Código válido para el campo alfanumérico de 10 posiciones del registro 03. */
export function validateEmployerConceptCode(code: string): string | null {
  if (code.length === 0) return 'El código del contribuyente está vacío.';
  if (code.length > EMPLOYER_CONCEPT_CODE_MAX_LENGTH) {
    return `El código del contribuyente "${code}" supera las ${EMPLOYER_CONCEPT_CODE_MAX_LENGTH} posiciones del registro 03.`;
  }
  if (!/^[!-~]([ -~]*[!-~])?$/.test(code)) {
    return `El código del contribuyente "${code}" contiene caracteres no admitidos (sólo ASCII imprimible, sin espacios en los extremos).`;
  }
  return null;
}

export function extractCuitFromConceptsFileName(fileName: string): string | null {
  const match = /Conceptos_Contribuyente_(\d{11})(?:_|\.|$)/i.exec(fileName);
  return match ? match[1] : null;
}

export function parseContributorConceptsFile(
  text: string,
  options: { fileName?: string; expectedCuit?: string } = {},
): ParseContributorConceptsResult {
  const errors: ConceptFileIssue[] = [];
  const warnings: ConceptFileIssue[] = [];
  const concepts: ParsedContributorConcept[] = [];

  if (options.fileName && options.expectedCuit) {
    const fileCuit = extractCuitFromConceptsFileName(options.fileName);
    if (fileCuit && fileCuit !== options.expectedCuit) {
      errors.push({
        lineNumber: 0,
        field: 'archivo',
        message: `El archivo corresponde al CUIT ${fileCuit}, pero la empresa seleccionada tiene CUIT ${options.expectedCuit}.`,
      });
    }
  }

  const rawLines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  while (rawLines.length > 0 && rawLines[rawLines.length - 1].trim() === '') {
    rawLines.pop();
  }
  if (rawLines.length === 0) {
    errors.push({ lineNumber: 1, message: 'El archivo está vacío.' });
    return { concepts, errors, warnings };
  }

  const splitLine = (line: string): string[] | null => {
    const fields = line.split(';');
    if (fields.length === COLUMN_COUNT + 1 && fields[COLUMN_COUNT].trim() === '') {
      fields.pop();
    }
    return fields.length === COLUMN_COUNT ? fields : null;
  };

  const headerFields = splitLine(rawLines[0]);
  if (!headerFields) {
    errors.push({
      lineNumber: 1,
      field: 'encabezado',
      message: `El encabezado debe tener ${COLUMN_COUNT} columnas separadas por ";" (tiene ${rawLines[0].split(';').length}).`,
    });
    return { concepts, errors, warnings };
  }
  headerFields.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    if (normalized !== EXPECTED_HEADERS[index]) {
      errors.push({
        lineNumber: 1,
        field: 'encabezado',
        message: `La columna ${index + 1} debería ser "${EXPECTED_HEADERS[index]}" y es "${header.trim()}".`,
      });
    }
  });
  if (errors.some((issue) => issue.field === 'encabezado')) {
    return { concepts, errors, warnings };
  }

  const codeLines = new Map<string, number[]>();
  const arcaCodeLines = new Map<string, number[]>();

  for (let index = 1; index < rawLines.length; index += 1) {
    const lineNumber = index + 1;
    const line = rawLines[index];
    if (line.trim() === '') {
      errors.push({ lineNumber, message: 'Línea vacía dentro del archivo.' });
      continue;
    }
    const fields = splitLine(line);
    if (!fields) {
      errors.push({
        lineNumber,
        message: `Se esperaban ${COLUMN_COUNT} columnas y hay ${line.split(';').length}.`,
      });
      continue;
    }

    const arcaOfficialCode = fields[0].trim();
    const arcaDescription = fields[1].trim();
    const employerConceptCode = fields[2].trim();
    const employerDescription = fields[3].trim();
    const lineErrors: ConceptFileIssue[] = [];

    if (!/^\d{6}$/.test(arcaOfficialCode)) {
      lineErrors.push({
        lineNumber,
        field: 'Código AFIP',
        message: `El código AFIP "${arcaOfficialCode}" debe tener exactamente 6 dígitos.`,
      });
    }
    if (!arcaDescription) {
      lineErrors.push({ lineNumber, field: 'Descripción AFIP', message: 'La descripción AFIP está vacía.' });
    }
    const codeError = validateEmployerConceptCode(employerConceptCode);
    if (codeError) {
      lineErrors.push({ lineNumber, field: 'Código contribuyente', message: codeError });
    }
    if (!employerDescription) {
      lineErrors.push({
        lineNumber,
        field: 'Descripción contribuyente',
        message: 'La descripción del contribuyente está vacía.',
      });
    }

    const markValues = fields.slice(4).map((value) => value.trim());
    const markNames = ['Marca repetible', ...EXPECTED_HEADERS.slice(5)];
    markValues.forEach((value, markIndex) => {
      if (value !== '0' && value !== '1') {
        lineErrors.push({
          lineNumber,
          field: markNames[markIndex],
          message: `La marca "${markNames[markIndex]}" debe ser 0 o 1 y es "${value}".`,
        });
      }
    });

    if (lineErrors.length > 0) {
      errors.push(...lineErrors);
      continue;
    }

    const flags = Object.fromEntries(
      ARCA_CONCEPT_FLAG_KEYS.map((key, flagIndex) => [key, markValues[flagIndex + 1] === '1']),
    ) as ArcaConceptFlags;

    concepts.push({
      lineNumber,
      arcaOfficialCode,
      arcaDescription,
      employerConceptCode,
      employerDescription,
      isRepeatable: markValues[0] === '1',
      flags,
    });
    codeLines.set(employerConceptCode, [...(codeLines.get(employerConceptCode) ?? []), lineNumber]);
    arcaCodeLines.set(arcaOfficialCode, [...(arcaCodeLines.get(arcaOfficialCode) ?? []), lineNumber]);
  }

  for (const [code, lines] of codeLines) {
    if (lines.length > 1) {
      for (const lineNumber of lines) {
        errors.push({
          lineNumber,
          field: 'Código contribuyente',
          message: `El código del contribuyente "${code}" está duplicado (líneas ${lines.join(', ')}).`,
        });
      }
    }
  }
  for (const [code, lines] of arcaCodeLines) {
    if (lines.length > 1) {
      warnings.push({
        lineNumber: lines[0],
        field: 'Código AFIP',
        message: `El código AFIP ${code} está asociado a más de un código del contribuyente (líneas ${lines.join(', ')}).`,
      });
    }
  }

  if (concepts.length === 0 && errors.length === 0) {
    errors.push({ lineNumber: 2, message: 'El archivo no contiene conceptos.' });
  }

  return { concepts, errors, warnings };
}
