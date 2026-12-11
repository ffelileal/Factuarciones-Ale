import { describe, expect, it } from 'vitest';
import { CreateManagedUserRequestSchema, getPasswordRequirements, LoginRequestSchema, RegisterUserRequestSchema, } from '@ar-payroll/contracts';
const validPassword = 'StrongPass123!';
const validRegistration = {
    firstName: 'Ana',
    lastName: 'Pérez',
    username: 'ana.perez',
    password: validPassword,
    confirmPassword: validPassword,
};
describe('password policy', () => {
    it('reports the five requirements and accepts a password that meets all of them', () => {
        expect(getPasswordRequirements('weak')).toEqual([
            { label: 'Al menos 8 caracteres', met: false },
            { label: 'Una letra mayúscula', met: false },
            { label: 'Una letra minúscula', met: true },
            { label: 'Al menos un número', met: false },
            { label: 'Al menos un carácter especial', met: false },
        ]);
        expect(getPasswordRequirements(validPassword).every(({ met }) => met)).toBe(true);
    });
    it.each([
        ['Aa1!bcd', false],
        ['Aa1!bcde', true],
        ['Aa1!bcdef', true],
        ['Aa1!bcdefgh', true],
        ['Aa1!bcdefghi', true],
    ])('applies the 8-character minimum to password %s', (password, isValid) => {
        expect(getPasswordRequirements(password).every(({ met }) => met)).toBe(isValid);
        expect(RegisterUserRequestSchema.safeParse({
            ...validRegistration,
            password,
            confirmPassword: password,
        }).success).toBe(isValid);
        expect(CreateManagedUserRequestSchema.safeParse({
            firstName: 'Ana',
            lastName: 'Pérez',
            username: 'ana.perez',
            password,
        }).success).toBe(isValid);
        expect(LoginRequestSchema.safeParse({ email: 'ana.perez', password }).success).toBe(isValid);
    });
    it.each([
        'Ab1!',
        'abcdefghijkl1!',
        'ABCDEFGHIJKL1!',
        'Abcdefghijkl!',
        'Abcdefghijkl1',
    ])('rejects a password missing a required criterion', (password) => {
        expect(RegisterUserRequestSchema.safeParse({
            ...validRegistration,
            password,
            confirmPassword: password,
        }).success).toBe(false);
        expect(CreateManagedUserRequestSchema.safeParse({
            firstName: 'Ana',
            lastName: 'Pérez',
            username: 'ana.perez',
            password,
        }).success).toBe(false);
    });
    it('requires an exact confirmation and keeps existing login password rules', () => {
        expect(RegisterUserRequestSchema.safeParse(validRegistration).success).toBe(true);
        expect(RegisterUserRequestSchema.safeParse({
            ...validRegistration,
            confirmPassword: `${validPassword} `,
        }).success).toBe(false);
        expect(LoginRequestSchema.safeParse({ email: 'ana.perez', password: 'legacyPass' }).success).toBe(true);
    });
});
