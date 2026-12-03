export interface FixedWidthField {
    name: string;
    start: number;
    length: number;
    value: string;
    align?: 'left' | 'right';
    fill?: string;
}
export declare function buildFixedWidthRecord(recordType: string, length: number, fields: FixedWidthField[]): string;
export declare function formatLsdAmount(value: string | number, fieldName: string): string;
export declare function addLsdAmounts(left: string | number, right: string | number, fieldName: string): string;
export declare function formatLsdQuantity(value: string | number, fieldName: string): string;
export declare const LSD_RECORD_LENGTHS: {
    readonly '01': 35;
    readonly '02': 115;
    readonly '03': 51;
    readonly '04': 370;
    readonly '05': 65;
    readonly '06': 93;
};
