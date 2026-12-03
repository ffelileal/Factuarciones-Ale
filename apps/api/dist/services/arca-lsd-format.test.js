import { describe, expect, it } from 'vitest';
import { buildFixedWidthRecord, addLsdAmounts, formatLsdAmount, formatLsdQuantity, LSD_RECORD_LENGTHS, } from './arca-lsd-format.js';
describe('formato de registros ARCA LSD', () => {
    it('arma campos en sus posiciones y conserva el largo fijo del registro', () => {
        const record = buildFixedWidthRecord('01', LSD_RECORD_LENGTHS['01'], [
            { name: 'CUIT', start: 3, length: 11, value: '30123456789' },
            {
                name: 'tipo de envío',
                start: 14,
                length: 2,
                value: 'SJ',
            },
        ]);
        expect(record).toHaveLength(35);
        expect(record.slice(0, 15)).toBe('0130123456789SJ');
        expect(record.slice(15)).toBe(' '.repeat(20));
    });
    it('formatea importes y cantidades con dígitos enteros y decimales fijos', () => {
        expect(formatLsdAmount('1234.5', 'importe')).toBe('000000000123450');
        expect(addLsdAmounts('1234.10', '0.20', 'bruto')).toBe('000000000123430');
        expect(formatLsdQuantity('2.5', 'cantidad')).toBe('00250');
        expect(formatLsdQuantity('2.555', 'cantidad')).toBe('00256');
    });
    it('rechaza campos que exceden el ancho y la superposición de posiciones', () => {
        expect(() => buildFixedWidthRecord('02', LSD_RECORD_LENGTHS['02'], [
            { name: 'CUIL', start: 3, length: 11, value: '123456789012' },
        ])).toThrow('CUIL excede');
        expect(() => buildFixedWidthRecord('03', LSD_RECORD_LENGTHS['03'], [
            { name: 'uno', start: 3, length: 5, value: '12345' },
            { name: 'dos', start: 7, length: 2, value: '12' },
        ])).toThrow('se superpone');
    });
    it('rechaza importes negativos y valores por encima del máximo de campo', () => {
        expect(() => formatLsdAmount('-1.00', 'importe')).toThrow('número no negativo');
        expect(() => formatLsdAmount('10000000000000.00', 'importe')).toThrow('supera el máximo');
        expect(() => addLsdAmounts('9999999999999.99', '0.01', 'bruto')).toThrow('supera el máximo');
    });
});
