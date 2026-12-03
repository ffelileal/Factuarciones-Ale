export interface FixedWidthField {
  name: string;
  start: number;
  length: number;
  value: string;
  align?: 'left' | 'right';
  fill?: string;
}

export function buildFixedWidthRecord(
  recordType: string,
  length: number,
  fields: FixedWidthField[],
): string {
  if (!/^\d{2}$/.test(recordType) || length < 2) {
    throw new Error('Tipo o longitud de registro LSD inválidos.');
  }

  const chars = Array.from({ length }, () => ' ');
  const occupied = Array.from({ length }, () => false);
  chars[0] = recordType[0];
  chars[1] = recordType[1];
  occupied[0] = true;
  occupied[1] = true;

  for (const field of fields) {
    const start = field.start - 1;
    const fill = field.fill ?? ' ';
    if (
      !field.name ||
      !Number.isInteger(start) ||
      !Number.isInteger(field.length) ||
      field.length < 1 ||
      start < 0 ||
      start + field.length > length ||
      fill.length !== 1
    ) {
      throw new Error(`Campo LSD ${field.name || '(sin nombre)'} inválido.`);
    }

    if (field.value.length > field.length) {
      throw new Error(
        `El campo ${field.name} excede su longitud máxima de ${field.length} caracteres.`,
      );
    }

    for (let index = start; index < start + field.length; index += 1) {
      if (occupied[index]) {
        throw new Error(`El campo ${field.name} se superpone con otro campo LSD.`);
      }
      occupied[index] = true;
    }

    const value =
      field.align === 'right'
        ? field.value.padStart(field.length, fill)
        : field.value.padEnd(field.length, fill);
    for (let index = 0; index < field.length; index += 1) {
      chars[start + index] = value[index];
    }
  }

  return chars.join('');
}

function formatLsdDecimal(
  value: string | number,
  integerDigits: number,
  decimalDigits: number,
  fieldName: string,
): string {
  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    throw new Error(`El campo ${fieldName} debe ser un número no negativo.`);
  }

  const fraction = match[2] ?? '';
  const keptFraction = fraction.slice(0, decimalDigits).padEnd(decimalDigits, '0');
  let scaled = BigInt(match[1]) * 10n ** BigInt(decimalDigits);
  if (decimalDigits > 0) {
    scaled += BigInt(keptFraction || '0');
    if (fraction.length > decimalDigits && Number(fraction[decimalDigits]) >= 5) {
      scaled += 1n;
    }
  }

  const formatted = scaled.toString().padStart(integerDigits + decimalDigits, '0');
  if (formatted.length > integerDigits + decimalDigits) {
    throw new Error(
      `El campo ${fieldName} supera el máximo de ${integerDigits} dígitos enteros.`,
    );
  }
  return formatted;
}

export function formatLsdAmount(value: string | number, fieldName: string): string {
  return formatLsdDecimal(value, 13, 2, fieldName);
}

export function addLsdAmounts(
  left: string | number,
  right: string | number,
  fieldName: string,
): string {
  const total = BigInt(formatLsdAmount(left, fieldName)) +
    BigInt(formatLsdAmount(right, fieldName));
  const formatted = total.toString().padStart(15, '0');
  if (formatted.length > 15) {
    throw new Error(`El campo ${fieldName} supera el máximo de 13 dígitos enteros.`);
  }
  return formatted;
}

export function formatLsdQuantity(
  value: string | number,
  fieldName: string,
): string {
  return formatLsdDecimal(value, 3, 2, fieldName);
}

export const LSD_RECORD_LENGTHS = {
  '01': 35,
  '02': 115,
  '03': 51,
  '04': 370,
  '05': 65,
  '06': 93,
} as const;
