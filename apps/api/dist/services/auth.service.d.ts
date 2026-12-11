import type { LoginResponseDto, RegisterUserRequestDto } from '@ar-payroll/contracts';
import { hashPassword, verifyPassword } from './password.js';
export { hashPassword, verifyPassword };
export declare class AuthService {
    registerUser(input: RegisterUserRequestDto): Promise<{
        status: 'ACTIVE';
    }>;
    login(params: {
        email: string;
        password: string;
        deviceName?: string;
        ipAddress?: string;
    }): Promise<LoginResponseDto>;
    getMe(rawToken: string): Promise<{
        user: {
            id: string;
            email: string;
            fullName: string;
        };
        hasActiveAccount: boolean;
        roleCode: string | null;
        isGlobalAdmin: boolean;
        mustChangePassword: boolean;
        rlsContext: {
            current_db_user: string;
        };
    }>;
    changeOwnPassword(rawToken: string, currentPassword: string, newPassword: string): Promise<{
        changed: true;
    }>;
    logout(rawToken: string): Promise<void>;
}
export declare const authService: AuthService;
