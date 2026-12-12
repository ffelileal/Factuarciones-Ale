import { z } from 'zod';
export declare const SEED_IDS: {
    readonly TENANT_A: "11111111-1111-4111-8111-111111111111";
    readonly TENANT_B: "22222222-2222-4222-8222-222222222222";
    readonly USER_A: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    readonly USER_B: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    readonly USER_MULTI: "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    readonly ROLE_OWNER: "10000000-0000-4000-8000-000000000001";
    readonly ROLE_ADMIN: "10000000-0000-4000-8000-000000000002";
    readonly ROLE_LIQUIDATOR: "10000000-0000-4000-8000-000000000003";
    readonly ROLE_VIEWER: "10000000-0000-4000-8000-000000000004";
    readonly CBA_UOM: "30000000-0000-4000-8000-000000000260";
    readonly CBA_UOM_BRANCH_R4: "31000000-0000-4000-8000-000000000260";
    readonly CBA_UOM_CAT_OFICIAL_MULTIPLE: "32000000-0000-4000-8000-000000000001";
    readonly CBA_UOM_CAT_OPERARIO_ESP: "32000000-0000-4000-8000-000000000002";
    readonly CBA_UOM_CAT_ADMIN_4TA: "32000000-0000-4000-8000-000000000003";
    readonly COMPANY_A_COMBINA: "a1000000-0000-4000-8000-000000000001";
    readonly COMPANY_A_VERSION_1: "a1100000-0000-4000-8000-000000000001";
    readonly COMPANY_A_BRANCH_CENTRAL: "a1200000-0000-4000-8000-000000000001";
    readonly COMPANY_B_SOCIO: "b1000000-0000-4000-8000-000000000001";
    readonly COMPANY_B_VERSION_1: "b1100000-0000-4000-8000-000000000001";
    readonly COMPANY_B_BRANCH_CENTRAL: "b1200000-0000-4000-8000-000000000001";
};
/**
 * Validador oficial de CUIT/CUIL Argentino (Módulo 11 — ARCA/AFIP)
 */
export declare function isValidArgentineCuitOrCuil(raw: string): boolean;
export declare function formatCuitOrCuil(raw: string): string;
export declare const RoleCodeSchema: z.ZodEnum<{
    OWNER: "OWNER";
    ADMIN: "ADMIN";
    LIQUIDATOR: "LIQUIDATOR";
    VIEWER: "VIEWER";
}>;
export type RoleCode = z.infer<typeof RoleCodeSchema>;
export declare function getPasswordRequirements(password: string): {
    label: "Al menos 8 caracteres" | "Una letra mayúscula" | "Una letra minúscula" | "Al menos un número" | "Al menos un carácter especial";
    met: boolean;
}[];
export declare const PasswordSchema: z.ZodString;
export declare const LoginRequestSchema: z.ZodObject<{
    email: z.ZodString;
    password: z.ZodString;
    deviceName: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type LoginRequestDto = z.infer<typeof LoginRequestSchema>;
export declare const LoginResponseSchema: z.ZodObject<{
    sessionToken: z.ZodString;
    expiresAt: z.ZodString;
    user: z.ZodObject<{
        id: z.ZodString;
        email: z.ZodString;
        fullName: z.ZodString;
    }, z.core.$strip>;
    hasActiveAccount: z.ZodBoolean;
}, z.core.$strip>;
export type LoginResponseDto = z.infer<typeof LoginResponseSchema>;
export declare const ChangePasswordRequestSchema: z.ZodObject<{
    currentPassword: z.ZodString;
    password: z.ZodString;
    confirmPassword: z.ZodString;
}, z.core.$strip>;
export type ChangePasswordRequestDto = z.infer<typeof ChangePasswordRequestSchema>;
export declare const CreateManagedUserRequestSchema: z.ZodObject<{
    firstName: z.ZodString;
    lastName: z.ZodString;
    username: z.ZodString;
    password: z.ZodString;
}, z.core.$strip>;
export type CreateManagedUserRequestDto = z.infer<typeof CreateManagedUserRequestSchema>;
export declare const UpdateManagedUserRequestSchema: z.ZodObject<{
    fullName: z.ZodString;
    username: z.ZodString;
}, z.core.$strip>;
export type UpdateManagedUserRequestDto = z.infer<typeof UpdateManagedUserRequestSchema>;
export declare const RegisterUserRequestSchema: z.ZodObject<{
    firstName: z.ZodString;
    lastName: z.ZodString;
    username: z.ZodString;
    password: z.ZodString;
    confirmPassword: z.ZodString;
}, z.core.$strip>;
export type RegisterUserRequestDto = z.infer<typeof RegisterUserRequestSchema>;
export declare const CompanyCbuSchema: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
export declare const CompanySchema: z.ZodObject<{
    id: z.ZodString;
    tenantId: z.ZodString;
    cuit: z.ZodString;
    legalName: z.ZodString;
    tradeName: z.ZodNullable<z.ZodString>;
    primaryActivity: z.ZodNullable<z.ZodString>;
    arcaDomicilioExplotacion: z.ZodNullable<z.ZodString>;
    fiscalAddress: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    locality: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    province: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    postalCode: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    email: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    phone: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    cbu: z.ZodNullable<z.ZodString>;
    vatCondition: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    artName: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    artAliquotPct: z.ZodOptional<z.ZodNumber>;
    artFixedAmount: z.ZodOptional<z.ZodNumber>;
    defaultCbaId: z.ZodNullable<z.ZodString>;
    employeesCount: z.ZodOptional<z.ZodNumber>;
    activeEmployeesCount: z.ZodOptional<z.ZodNumber>;
    currentPeriodLabel: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    updatedAt: z.ZodOptional<z.ZodString>;
    isActive: z.ZodBoolean;
}, z.core.$strip>;
export type CompanyDto = z.infer<typeof CompanySchema>;
export declare const CreateCompanyRequestSchema: z.ZodObject<{
    cuit: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
    legalName: z.ZodString;
    tradeName: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    personType: z.ZodDefault<z.ZodOptional<z.ZodEnum<{
        FISICA: "FISICA";
        JURIDICA: "JURIDICA";
    }>>>;
    companyType: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    primaryActivity: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    arcaActivityCode: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    vatCondition: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    fiscalAddress: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    locality: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    province: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    postalCode: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    email: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    phone: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    cbu: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
    artName: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    artAliquotPct: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    artFixedAmount: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    arcaDomicilioExplotacion: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    defaultCbaId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strip>;
export type CreateCompanyRequestDto = z.input<typeof CreateCompanyRequestSchema>;
export declare const UpdateCompanyRequestSchema: z.ZodObject<{
    cuit: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>;
    legalName: z.ZodOptional<z.ZodString>;
    tradeName: z.ZodOptional<z.ZodOptional<z.ZodNullable<z.ZodString>>>;
    personType: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodEnum<{
        FISICA: "FISICA";
        JURIDICA: "JURIDICA";
    }>>>>;
    companyType: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    primaryActivity: z.ZodOptional<z.ZodOptional<z.ZodNullable<z.ZodString>>>;
    arcaActivityCode: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    vatCondition: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    fiscalAddress: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    locality: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    province: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    postalCode: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    email: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    phone: z.ZodOptional<z.ZodOptional<z.ZodNullable<z.ZodString>>>;
    cbu: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>;
    artName: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodString>>>;
    artAliquotPct: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodNumber>>>;
    artFixedAmount: z.ZodOptional<z.ZodDefault<z.ZodOptional<z.ZodNumber>>>;
    arcaDomicilioExplotacion: z.ZodOptional<z.ZodOptional<z.ZodNullable<z.ZodString>>>;
    defaultCbaId: z.ZodOptional<z.ZodOptional<z.ZodNullable<z.ZodString>>>;
    isActive: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>;
export type UpdateCompanyRequestDto = z.input<typeof UpdateCompanyRequestSchema>;
export declare const EmploymentStatusSchema: z.ZodEnum<{
    ACTIVE: "ACTIVE";
    ON_LEAVE: "ON_LEAVE";
    SUSPENDED: "SUSPENDED";
    TERMINATED: "TERMINATED";
}>;
export type EmploymentStatus = z.infer<typeof EmploymentStatusSchema>;
export declare const EmployeeGridRowSchema: z.ZodObject<{
    id: z.ZodString;
    companyId: z.ZodString;
    legajo: z.ZodString;
    lastName: z.ZodString;
    firstName: z.ZodString;
    cuil: z.ZodString;
    dni: z.ZodString;
    hireDate: z.ZodString;
    terminationDate: z.ZodNullable<z.ZodString>;
    recognizedPriorYears: z.ZodNumber;
    jobPosition: z.ZodString;
    categoryId: z.ZodString;
    categoryCode: z.ZodString;
    categoryName: z.ZodString;
    agreementId: z.ZodString;
    agreementCode: z.ZodString;
    agreementName: z.ZodString;
    agreementBranchId: z.ZodString;
    agreementBranchName: z.ZodString;
    branchId: z.ZodString;
    branchName: z.ZodString;
    contractType: z.ZodString;
    remunerationModality: z.ZodEnum<{
        JORNALIZADO: "JORNALIZADO";
        MENSUALIZADO: "MENSUALIZADO";
    }>;
    remunerationUnit: z.ZodEnum<{
        HORA: "HORA";
        DIA: "DIA";
        MES: "MES";
    }>;
    paymentFrequency: z.ZodEnum<{
        SEMANAL: "SEMANAL";
        QUINCENAL: "QUINCENAL";
        MENSUAL: "MENSUAL";
    }>;
    employmentStatus: z.ZodEnum<{
        ACTIVE: "ACTIVE";
        ON_LEAVE: "ON_LEAVE";
        SUSPENDED: "SUSPENDED";
        TERMINATED: "TERMINATED";
    }>;
    obraSocialCode: z.ZodString;
    obraSocialName: z.ZodString;
    isUnionMember: z.ZodBoolean;
    updatedAt: z.ZodString;
}, z.core.$strip>;
export type EmployeeGridRowDto = z.infer<typeof EmployeeGridRowSchema>;
export declare const CreateEmployeeRequestSchema: z.ZodObject<{
    legajo: z.ZodString;
    lastName: z.ZodString;
    firstName: z.ZodString;
    cuil: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
    dni: z.ZodString;
    birthDate: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    registeredSex: z.ZodDefault<z.ZodOptional<z.ZodEnum<{
        M: "M";
        F: "F";
        X: "X";
    }>>>;
    maritalStatus: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    address: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    locality: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    province: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    postalCode: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    phone: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    email: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    hireDate: z.ZodString;
    recognizedPriorYears: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    jobPosition: z.ZodString;
    categoryId: z.ZodString;
    contractType: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    remunerationModality: z.ZodOptional<z.ZodEnum<{
        JORNALIZADO: "JORNALIZADO";
        MENSUALIZADO: "MENSUALIZADO";
    }>>;
    remunerationUnit: z.ZodOptional<z.ZodEnum<{
        HORA: "HORA";
        DIA: "DIA";
        MES: "MES";
    }>>;
    paymentFrequency: z.ZodOptional<z.ZodEnum<{
        SEMANAL: "SEMANAL";
        QUINCENAL: "QUINCENAL";
        MENSUAL: "MENSUAL";
    }>>;
    obraSocialCode: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    obraSocialName: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    isUnionMember: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    cbu: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    bankName: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strip>;
export type CreateEmployeeRequestDto = z.input<typeof CreateEmployeeRequestSchema>;
/**
 * Campos permitidos para edición rápida en línea (tipo Excel) y actualización de ficha
 */
export declare const InlineUpdateEmployeeRequestSchema: z.ZodObject<{
    legajo: z.ZodOptional<z.ZodString>;
    lastName: z.ZodOptional<z.ZodString>;
    firstName: z.ZodOptional<z.ZodString>;
    dni: z.ZodOptional<z.ZodString>;
    hireDate: z.ZodOptional<z.ZodString>;
    recognizedPriorYears: z.ZodOptional<z.ZodNumber>;
    jobPosition: z.ZodOptional<z.ZodString>;
    categoryId: z.ZodOptional<z.ZodString>;
    contractType: z.ZodOptional<z.ZodString>;
    remunerationModality: z.ZodOptional<z.ZodEnum<{
        JORNALIZADO: "JORNALIZADO";
        MENSUALIZADO: "MENSUALIZADO";
    }>>;
    remunerationUnit: z.ZodOptional<z.ZodEnum<{
        HORA: "HORA";
        DIA: "DIA";
        MES: "MES";
    }>>;
    paymentFrequency: z.ZodOptional<z.ZodEnum<{
        SEMANAL: "SEMANAL";
        QUINCENAL: "QUINCENAL";
        MENSUAL: "MENSUAL";
    }>>;
    employmentStatus: z.ZodOptional<z.ZodEnum<{
        ACTIVE: "ACTIVE";
        ON_LEAVE: "ON_LEAVE";
        SUSPENDED: "SUSPENDED";
        TERMINATED: "TERMINATED";
    }>>;
    birthDate: z.ZodOptional<z.ZodString>;
    registeredSex: z.ZodOptional<z.ZodEnum<{
        M: "M";
        F: "F";
        X: "X";
    }>>;
    maritalStatus: z.ZodOptional<z.ZodString>;
    address: z.ZodOptional<z.ZodString>;
    locality: z.ZodOptional<z.ZodString>;
    province: z.ZodOptional<z.ZodString>;
    postalCode: z.ZodOptional<z.ZodString>;
    phone: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    email: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    obraSocialCode: z.ZodOptional<z.ZodString>;
    obraSocialName: z.ZodOptional<z.ZodString>;
    isUnionMember: z.ZodOptional<z.ZodBoolean>;
    bankName: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    cbu: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    changeReason: z.ZodDefault<z.ZodOptional<z.ZodString>>;
}, z.core.$strip>;
export type InlineUpdateEmployeeRequestDto = z.input<typeof InlineUpdateEmployeeRequestSchema>;
export declare const BulkEmployeeActionRequestSchema: z.ZodObject<{
    employeeIds: z.ZodArray<z.ZodString>;
    action: z.ZodEnum<{
        SET_STATUS: "SET_STATUS";
        SET_CATEGORY: "SET_CATEGORY";
        SET_CONTRACT_TYPE: "SET_CONTRACT_TYPE";
    }>;
    employmentStatus: z.ZodOptional<z.ZodEnum<{
        ACTIVE: "ACTIVE";
        ON_LEAVE: "ON_LEAVE";
        SUSPENDED: "SUSPENDED";
        TERMINATED: "TERMINATED";
    }>>;
    categoryId: z.ZodOptional<z.ZodString>;
    contractType: z.ZodOptional<z.ZodString>;
    reason: z.ZodDefault<z.ZodOptional<z.ZodString>>;
}, z.core.$strip>;
export type BulkEmployeeActionRequestDto = z.input<typeof BulkEmployeeActionRequestSchema>;
export declare const CreateFamilyMemberRequestSchema: z.ZodObject<{
    relationship: z.ZodEnum<{
        CONYUGE: "CONYUGE";
        CONVIVIENTE: "CONVIVIENTE";
        HIJO: "HIJO";
        OTRO: "OTRO";
    }>;
    lastName: z.ZodString;
    firstName: z.ZodString;
    dni: z.ZodString;
    cuil: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    birthDate: z.ZodString;
    isDependentCharge: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    appliesObraSocialAdherent: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, z.core.$strip>;
export declare const CreateEmployeeLeaveRequestSchema: z.ZodObject<{
    situationType: z.ZodString;
    startDate: z.ZodString;
    endDate: z.ZodString;
    daysCount: z.ZodNumber;
    isPaid: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    observations: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strip>;
export declare const CreateVacationRequestSchema: z.ZodObject<{
    startDate: z.ZodString;
    endDate: z.ZodString;
    observations: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strip>;
export type CreateVacationRequestDto = z.infer<typeof CreateVacationRequestSchema>;
export declare const ImportKindSchema: z.ZodEnum<{
    COMPANIES: "COMPANIES";
    EMPLOYEES: "EMPLOYEES";
    PDF_EMPLOYEES: "PDF_EMPLOYEES";
    PDF_COMPANIES: "PDF_COMPANIES";
}>;
export type ImportKind = z.infer<typeof ImportKindSchema>;
export declare const DuplicateResolutionPolicySchema: z.ZodEnum<{
    SKIP: "SKIP";
    UPDATE: "UPDATE";
    MANUAL_REVIEW: "MANUAL_REVIEW";
}>;
export type DuplicateResolutionPolicy = z.infer<typeof DuplicateResolutionPolicySchema>;
export declare const CreateImportStagingRequestSchema: z.ZodObject<{
    companyId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    importKind: z.ZodEnum<{
        COMPANIES: "COMPANIES";
        EMPLOYEES: "EMPLOYEES";
        PDF_EMPLOYEES: "PDF_EMPLOYEES";
        PDF_COMPANIES: "PDF_COMPANIES";
    }>;
    fileName: z.ZodString;
    mimeType: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    base64Content: z.ZodString;
    selectedSheet: z.ZodOptional<z.ZodString>;
    customColumnMapping: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    saveOriginalDocument: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, z.core.$strip>;
export type CreateImportStagingRequestDto = z.input<typeof CreateImportStagingRequestSchema>;
export declare const UpdateStagingRowRequestSchema: z.ZodObject<{
    correctedData: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    duplicateResolution: z.ZodOptional<z.ZodEnum<{
        SKIP: "SKIP";
        UPDATE: "UPDATE";
        MANUAL_REVIEW: "MANUAL_REVIEW";
    }>>;
}, z.core.$strip>;
export type UpdateStagingRowRequestDto = z.input<typeof UpdateStagingRowRequestSchema>;
export declare const ConfirmImportBatchRequestSchema: z.ZodObject<{
    defaultDuplicatePolicy: z.ZodDefault<z.ZodOptional<z.ZodEnum<{
        SKIP: "SKIP";
        UPDATE: "UPDATE";
        MANUAL_REVIEW: "MANUAL_REVIEW";
    }>>>;
}, z.core.$strip>;
export type ConfirmImportBatchRequestDto = z.input<typeof ConfirmImportBatchRequestSchema>;
