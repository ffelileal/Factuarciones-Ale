import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type {
  CompanyDto,
  EmployeeGridRowDto,
} from '@ar-payroll/contracts';
import {
  CompanyCbuSchema,
  getPasswordRequirements,
} from '@ar-payroll/contracts';
import {
  desktopApiClient,
  saveDownloadedFile,
  type CompanyDetailResponseDto,
  type CategoryCatalogItemDto,
} from './lib/apiClient.js';
import {
  clearSessionTokenSecure,
  saveSessionTokenSecure,
} from './lib/credentialStore.js';
import { EmployeesSpreadsheetGrid } from './components/EmployeesSpreadsheetGrid.js';
import { EmployeeDossierModal } from './components/EmployeeDossierModal.js';
import { ImportWizardModal } from './components/ImportWizardModal.js';
import { CompanyPayrollsWorkspace } from './components/CompanyPayrollsWorkspace.js';
import { VacationWorkspace } from './components/VacationWorkspace.js';
import { BackupWorkspace } from './components/BackupWorkspace.js';
import { ArcaBatchWorkspace } from './components/ArcaBatchWorkspace.js';

type MainSection =
  | 'DASHBOARD'
  | 'COMPANIES'
  | 'VACATIONS'
  | 'PAYROLLS'
  | 'DOCUMENTS'
  | 'REPORTS'
  | 'ARCA_BATCH'
  | 'BACKUPS'
  | 'USERS';

type CompanyTab =
  | 'GENERAL'
  | 'EMPLOYEES'
  | 'CONVENIOS'
  | 'NOVEDADES'
  | 'LIQUIDACIONES'
  | 'RECIBOS'
  | 'LSD';

type ConfirmationDialog = {
  title: string;
  message: string;
  confirmLabel: string;
  tone: 'primary' | 'danger';
  onConfirm: () => Promise<void>;
};

type ManagedUserRecord = {
  id: string;
  username: string;
  full_name: string;
  email: string;
  status: string;
  created_at: string;
  last_login_at: string | null;
};

type UserDeletionFlow = {
  user: ManagedUserRecord;
  step: 'download' | 'confirm';
  backupDownloaded: boolean;
};

const SIDEBAR_SECTIONS: Array<{ id: MainSection; icon: string; label: string }> =
  [
    { id: 'DASHBOARD', icon: '🏠', label: 'Inicio' },
    { id: 'COMPANIES', icon: '🏢', label: 'Empresas' },
    { id: 'VACATIONS', icon: '🌴', label: 'Vacaciones' },
    { id: 'PAYROLLS', icon: '🧮', label: 'Liquidaciones' },
    { id: 'DOCUMENTS', icon: '📁', label: 'Documentos' },
    { id: 'REPORTS', icon: '📊', label: 'Reportes' },
    { id: 'ARCA_BATCH', icon: '📄', label: 'ARCA LSD' },
    { id: 'BACKUPS', icon: '💾', label: 'Copias de seguridad' },
      { id: 'USERS', icon: '👥', label: 'Administración de usuarios' },
  ];

const COMPANY_TABS: Array<{ id: CompanyTab; label: string }> = [
  { id: 'EMPLOYEES', label: 'Empleados' },
  { id: 'NOVEDADES', label: 'Novedades' },
  { id: 'LIQUIDACIONES', label: 'Liquidaciones' },
  { id: 'RECIBOS', label: 'Recibos' },
  { id: 'LSD', label: 'Libro de Sueldos' },
  { id: 'CONVENIOS', label: 'Convenio' },
  { id: 'GENERAL', label: 'Datos de la empresa' },
];

function formatCuit(raw: string): string {
  const d = (raw ?? '').replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : raw;
}

function formatCrGreeting(fullName: string): string {
  const clean = (fullName ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  if (clean.includes(',')) return clean;
  const parts = clean.split(' ');
  if (parts.length === 1) return clean;
  const lastName = parts[parts.length - 1];
  const firstNames = parts.slice(0, -1).join(' ');
  return `${lastName}, ${firstNames}`;
}

const ROLE_LABELS: Record<string, string> = {
  LIQUIDATOR: 'Liquidador',
  VIEWER: 'Solo lectura',
};

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  ARCA_LSD_TXT: 'Libro de Sueldos (TXT)',
  IMPORT_SOURCE_EXCEL: 'Planilla Excel',
  IMPORT_SOURCE_CSV: 'Planilla CSV',
  IMPORT_SOURCE_PDF: 'PDF importado',
};

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  maxLength,
  invalid,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  maxLength?: number;
  invalid?: boolean;
  children?: React.ReactNode;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="form-group">
      <label htmlFor={id}>{label}</label>
      <div className="password-input">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required
          maxLength={maxLength}
          aria-invalid={invalid || undefined}
        />
        <button
          type="button"
          className="password-visibility-toggle"
          aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {children}
    </div>
  );
}

export function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Auth state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showRegistration, setShowRegistration] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registrationNotice, setRegistrationNotice] = useState<string | null>(null);
  const [registrationForm, setRegistrationForm] = useState({
    firstName: '',
    lastName: '',
    username: '',
    password: '',
    confirmPassword: '',
  });
  const [user, setUser] = useState<{
    id: string;
    email: string;
    fullName: string;
  } | null>(null);
  const [hasActiveAccount, setHasActiveAccount] = useState(false);
  const [roleCode, setRoleCode] = useState<string | null>(null);
  const [isGlobalAdmin, setIsGlobalAdmin] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [passwordChangeSaving, setPasswordChangeSaving] = useState(false);
  const [passwordChangeForm, setPasswordChangeForm] = useState({
    currentPassword: '',
    password: '',
    confirmPassword: '',
  });
  const [temporaryPassword, setTemporaryPassword] = useState<{
    username: string;
    password: string;
  } | null>(null);

  // Navigation state
  const [activeSection, setActiveSection] = useState<MainSection>('DASHBOARD');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(
    null
  );
  const [activeCompanyTab, setActiveCompanyTab] =
    useState<CompanyTab>('EMPLOYEES');

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const handleMenuKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleMenuKeyDown);
    return () => window.removeEventListener('keydown', handleMenuKeyDown);
  }, [mobileMenuOpen]);

  // Data state
  const [companies, setCompanies] = useState<CompanyDto[]>([]);
  const [selectedCompanyDetail, setSelectedCompanyDetail] =
    useState<CompanyDetailResponseDto | null>(null);
  const [companyEmployees, setCompanyEmployees] = useState<
    EmployeeGridRowDto[]
  >([]);
  const [categories, setCategories] = useState<CategoryCatalogItemDto[]>([]);
  const [cbas, setCbas] = useState<
    Array<{
      id: string;
      tenantId: string | null;
      scope: 'GLOBAL' | 'TENANT';
      code: string;
      name: string;
      branchCode: string | null;
      branchName: string | null;
    }>
  >([]);
  const [documentsList, setDocumentsList] = useState<
    Array<{
      id: string;
      company_id: string | null;
      employee_id: string | null;
      document_type: string;
      title: string;
      original_filename: string;
      mime_type: string;
      size_bytes: string;
      sha256_hash: string;
      is_immutable: boolean;
      created_at: string;
    }>
  >([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUserRecord[]>([]);
  const [adminUserSearch, setAdminUserSearch] = useState('');
  const [dashboardSummary, setDashboardSummary] = useState<{
    companiesCount: number;
    activeCompaniesCount: number;
    employeesCount: number;
    activeEmployeesCount: number;
    payrollsCount: number;
    payslipsCount: number;
    documentsCount: number;
    stagingBatchesCount: number;
  } | null>(null);

  // Companies table filters & sorting
  const [companySearch, setCompanySearch] = useState('');
  const [companyStatusFilter, setCompanyStatusFilter] = useState<string>('ALL');
  const [companySortField, setCompanySortField] = useState<
    'legalName' | 'cuit' | 'employeesCount' | 'isActive' | 'updatedAt'
  >('legalName');
  const [companySortAsc, setCompanySortAsc] = useState(true);

  // Modals state
  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [editingCompany, setEditingCompany] = useState<CompanyDto | null>(null);
  const [savingCompany, setSavingCompany] = useState(false);
  const [confirmationDialog, setConfirmationDialog] =
    useState<ConfirmationDialog | null>(null);
  const [confirmingAction, setConfirmingAction] = useState(false);
  const [showManagedUserModal, setShowManagedUserModal] = useState(false);
  const [creatingManagedUser, setCreatingManagedUser] = useState(false);
  const [editingManagedUser, setEditingManagedUser] = useState<ManagedUserRecord | null>(null);
  const [savingManagedUser, setSavingManagedUser] = useState(false);
  const [managedUserEditForm, setManagedUserEditForm] = useState({ fullName: '', username: '' });
  const [userDeletionFlow, setUserDeletionFlow] = useState<UserDeletionFlow | null>(null);
  const [deletingManagedUser, setDeletingManagedUser] = useState(false);
  const [managedUserNotice, setManagedUserNotice] = useState<string | null>(null);
  const [managedUserForm, setManagedUserForm] = useState({
    firstName: '',
    lastName: '',
    username: '',
    password: '',
    confirmPassword: '',
  });
  const [compForm, setCompForm] = useState({
    cuit: '',
    legalName: '',
    tradeName: '',
    cbu: '',
    fiscalAddress: '',
    locality: 'Trenque Lauquen',
    province: 'Buenos Aires',
    primaryActivity: 'Industria Metalúrgica',
  });

  const [dossierTarget, setDossierTarget] = useState<{
    employeeId: string;
    label: string;
  } | null>(null);
  const [importModalTarget, setImportModalTarget] = useState<
    'EMPLOYEES' | 'COMPANIES' | null
  >(null);

  const loadWorkspaceData = async (
    keepSelectedCompanyId?: string | null,
    globalAdminOverride = isGlobalAdmin,
  ) => {
    const [me, compRes, catRes, cbaRes, dashRes, docsRes] =
      await Promise.all([
        desktopApiClient.getMe(),
        desktopApiClient.listCompanies(),
        desktopApiClient.listCategories(),
        desktopApiClient.listCbas(),
        desktopApiClient.getDashboardSummary(),
        desktopApiClient.listDocuments(),
      ]);

    setUser(me.user);
    setHasActiveAccount(me.hasActiveAccount);
    setRoleCode(me.roleCode);
    setIsGlobalAdmin(me.isGlobalAdmin);
    setMustChangePassword(me.mustChangePassword);
    setCompanies(compRes.companies);
    setCategories(catRes.categories);
    setCbas(cbaRes.cbas);
    setDashboardSummary(dashRes.summary);
    setDocumentsList(docsRes.documents);
    if (globalAdminOverride) {
      const usersRes = await desktopApiClient.listManagedUsers();
      setManagedUsers(usersRes.users);
    } else {
      setManagedUsers([]);
    }

    const targetId =
      keepSelectedCompanyId !== undefined
        ? keepSelectedCompanyId
        : selectedCompanyId;
    if (targetId) {
      await loadSelectedCompany(targetId);
    }
  };

  const loadSelectedCompany = async (companyId: string) => {
    setSelectedCompanyId(companyId);
    setSelectedCompanyDetail((prev) => (prev?.company.id === companyId ? prev : null));
    const [detailRes, empRes] = await Promise.all([
      desktopApiClient.getCompanyDetail(companyId),
      desktopApiClient.listEmployees(companyId),
    ]);
    setSelectedCompanyDetail(detailRes);
    setCompanyEmployees(empRes.employees);
  };

  const clearTenantPrivateData = () => {
    setCompanies([]);
    setSelectedCompanyDetail(null);
    setCompanyEmployees([]);
    setCategories([]);
    setCbas([]);
    setDocumentsList([]);
    setManagedUsers([]);
    setDashboardSummary(null);
    setSelectedCompanyId(null);
    setActiveSection('DASHBOARD');
    setActiveCompanyTab('EMPLOYEES');
    setMobileMenuOpen(false);
    setShowCompanyModal(false);
    setShowManagedUserModal(false);
    setEditingManagedUser(null);
    setUserDeletionFlow(null);
    setConfirmationDialog(null);
    setEditingCompany(null);
    setManagedUserNotice(null);
    setManagedUserForm({
      firstName: '',
      lastName: '',
      username: '',
      password: '',
      confirmPassword: '',
    });
    setDossierTarget(null);
    setImportModalTarget(null);
    setCompForm({
      cuit: '',
      legalName: '',
      tradeName: '',
      cbu: '',
      fiscalAddress: '',
      locality: 'Trenque Lauquen',
      province: 'Buenos Aires',
      primaryActivity: 'Industria Metalúrgica',
    });
    setCompanySearch('');
    setCompanyStatusFilter('ALL');
  };

  const clearPrivateState = () => {
    clearTenantPrivateData();
    setUser(null);
    setHasActiveAccount(false);
    setRoleCode(null);
    setIsGlobalAdmin(false);
    setMustChangePassword(false);
    setError(null);
    setEmail('');
    setPassword('');
    setPasswordChangeForm({
      currentPassword: '',
      password: '',
      confirmPassword: '',
    });
    setTemporaryPassword(null);
    setAdminUserSearch('');
  };

  const registrationPasswordRequirements = getPasswordRequirements(registrationForm.password);
  const managedUserPasswordRequirements = getPasswordRequirements(managedUserForm.password);
  const passwordChangeRequirements = getPasswordRequirements(passwordChangeForm.password);
  const isRegistrationFormValid =
    registrationForm.firstName.trim().length > 0 &&
    registrationForm.firstName.trim().length <= 80 &&
    registrationForm.lastName.trim().length > 0 &&
    registrationForm.lastName.trim().length <= 80 &&
    /^[A-Za-z0-9._-]{3,30}$/.test(registrationForm.username) &&
    registrationForm.password.length <= 128 &&
    registrationPasswordRequirements.every((requirement) => requirement.met) &&
    registrationForm.confirmPassword.length > 0 &&
    registrationForm.confirmPassword === registrationForm.password;
  const isManagedUserFormValid =
    managedUserForm.firstName.trim().length > 0 &&
    managedUserForm.firstName.trim().length <= 80 &&
    managedUserForm.lastName.trim().length > 0 &&
    managedUserForm.lastName.trim().length <= 80 &&
    /^[A-Za-z0-9._-]{3,30}$/.test(managedUserForm.username) &&
    managedUserForm.password.length <= 128 &&
    managedUserPasswordRequirements.every((requirement) => requirement.met) &&
    managedUserForm.confirmPassword.length > 0 &&
    managedUserForm.confirmPassword === managedUserForm.password;
  const isPasswordChangeFormValid =
    passwordChangeForm.currentPassword.length >= 8 &&
    passwordChangeForm.password.length <= 128 &&
    passwordChangeRequirements.every((requirement) => requirement.met) &&
    passwordChangeForm.confirmPassword.length > 0 &&
    passwordChangeForm.password === passwordChangeForm.confirmPassword;
  const filteredManagedUsers = useMemo(() => {
    const search = adminUserSearch.trim().toLowerCase();
    if (!search) return managedUsers;
    return managedUsers.filter((managedUser) =>
      [managedUser.full_name, managedUser.username, managedUser.email]
        .some((value) => value.toLowerCase().includes(search)),
    );
  }, [adminUserSearch, managedUsers]);

  useEffect(() => {
    (async () => {
      try {
        const me = await desktopApiClient.getMe();
        setUser(me.user);
        setHasActiveAccount(me.hasActiveAccount);
        setRoleCode(me.roleCode);
        setIsGlobalAdmin(me.isGlobalAdmin);
        setMustChangePassword(me.mustChangePassword);
        if (me.hasActiveAccount && !me.mustChangePassword) {
          await loadWorkspaceData(null, me.isGlobalAdmin);
        }
      } catch {
        await clearSessionTokenSecure();
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (activeSection !== 'USERS' || isGlobalAdmin) return;
    setManagedUsers([]);
    setShowManagedUserModal(false);
    setActiveSection('DASHBOARD');
    setError('Acceso denegado. Solo la cuenta administradora global puede gestionar usuarios.');
  }, [activeSection, isGlobalAdmin]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await desktopApiClient.login({
        email,
        password,
        deviceName: 'web-browser',
      });
      await saveSessionTokenSecure(res.sessionToken);
      const profile = await desktopApiClient.getMe();
      setUser(profile.user);
      setHasActiveAccount(profile.hasActiveAccount);
      setRoleCode(profile.roleCode);
      setIsGlobalAdmin(profile.isGlobalAdmin);
      setMustChangePassword(profile.mustChangePassword);
      if (profile.hasActiveAccount && !profile.mustChangePassword) {
        await loadWorkspaceData(null, profile.isGlobalAdmin);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error de autenticación'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isPasswordChangeFormValid || passwordChangeSaving) return;
    setError(null);
    setPasswordChangeSaving(true);
    try {
      await desktopApiClient.changeOwnPassword(passwordChangeForm);
      setPasswordChangeForm({
        currentPassword: '',
        password: '',
        confirmPassword: '',
      });
      setMustChangePassword(false);
      setHasActiveAccount(false);
      const profile = await desktopApiClient.getMe();
      setUser(profile.user);
      setHasActiveAccount(profile.hasActiveAccount);
      setRoleCode(profile.roleCode);
      setIsGlobalAdmin(profile.isGlobalAdmin);
      setMustChangePassword(profile.mustChangePassword);
      if (profile.hasActiveAccount) {
        await loadWorkspaceData(null, profile.isGlobalAdmin);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setPasswordChangeSaving(false);
    }
  };

  const handleRegister = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isRegistrationFormValid) return;
    setError(null);
    setRegistrationNotice(null);
    setRegistering(true);
    try {
      const response = await desktopApiClient.registerUser(registrationForm);
      setRegistrationNotice(response.message);
      setRegistrationForm((current) => ({
        ...current,
        firstName: '',
        lastName: '',
        username: '',
        password: '',
        confirmPassword: '',
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo enviar la solicitud.');
    } finally {
      setRegistering(false);
    }
  };

  const handleRefreshAccessStatus = async () => {
    setError(null);
    setLoading(true);
    try {
      const me = await desktopApiClient.getMe();
      setUser(me.user);
      setHasActiveAccount(me.hasActiveAccount);
      setRoleCode(me.roleCode);
      setIsGlobalAdmin(me.isGlobalAdmin);
      setMustChangePassword(me.mustChangePassword);
      if (me.hasActiveAccount && !me.mustChangePassword) {
        await loadWorkspaceData(null, me.isGlobalAdmin);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo verificar el estado del acceso');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await desktopApiClient.logout();
    } catch {
      // Ignore
    }
    await clearSessionTokenSecure();
    clearPrivateState();
  };

  const setGlobalUserStatus = async (
    managedUser: { id: string; full_name: string },
    status: 'ACTIVE' | 'SUSPENDED',
  ) => {
    setError(null);
    setManagedUserNotice(null);
    try {
      await desktopApiClient.setGlobalUserStatus(managedUser.id, status);
      await loadWorkspaceData();
      setManagedUserNotice(status === 'ACTIVE'
        ? `Se activó la cuenta de ${managedUser.full_name}.`
        : `Se desactivó la cuenta de ${managedUser.full_name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la cuenta.');
    }
  };

  const handleGlobalUserStatus = (managedUser: {
    id: string;
    full_name: string;
    status: string;
  }) => {
    const nextStatus = managedUser.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const activating = nextStatus === 'ACTIVE';
    setConfirmationDialog({
      title: activating ? 'Activar cuenta' : 'Desactivar cuenta',
      message: activating
        ? `¿Activar la cuenta de ${managedUser.full_name}?`
        : `¿Desactivar la cuenta de ${managedUser.full_name}? Se cerrarán sus sesiones activas.`,
      confirmLabel: activating ? 'Activar cuenta' : 'Desactivar cuenta',
      tone: activating ? 'primary' : 'danger',
      onConfirm: () => setGlobalUserStatus(managedUser, nextStatus),
    });
  };

  const resetGlobalUserPassword = async (managedUser: { id: string; full_name: string; username: string }) => {
    setError(null);
    setManagedUserNotice(null);
    try {
      const result = await desktopApiClient.resetGlobalUserPassword(managedUser.id);
      setTemporaryPassword({ username: managedUser.username, password: result.temporaryPassword });
      setManagedUserNotice(`Se generó una contraseña temporal para ${managedUser.full_name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo restablecer la contraseña.');
    }
  };

  const handleResetGlobalUserPassword = (managedUser: {
    id: string;
    full_name: string;
    username: string;
  }) => {
    setConfirmationDialog({
      title: 'Restablecer contraseña',
      message: `¿Generar una contraseña temporal para ${managedUser.full_name}? La cuenta deberá cambiarla al iniciar sesión.`,
      confirmLabel: 'Restablecer contraseña',
      tone: 'danger',
      onConfirm: () => resetGlobalUserPassword(managedUser),
    });
  };

  const handleDownloadGlobalUserBackup = (managedUser: {
    id: string;
    full_name: string;
    username: string;
  }) => {
    setConfirmationDialog({
      title: 'Descargar copia de seguridad',
      message: `¿Descargar el Excel con los datos asociados a ${managedUser.full_name}?`,
      confirmLabel: 'Descargar Excel',
      tone: 'primary',
      onConfirm: async () => {
        setError(null);
        try {
          const result = await desktopApiClient.downloadGlobalUserBackup(managedUser.id);
          saveDownloadedFile(
            result.blob,
            result.filename ?? `AR_PAYROLL_USUARIO_${managedUser.username}.xlsx`,
          );
        } catch (err) {
          setError(err instanceof Error ? err.message : 'No se pudo descargar la copia.');
        }
      },
    });
  };

  const openManagedUserEditor = (managedUser: ManagedUserRecord) => {
    setError(null);
    setManagedUserNotice(null);
    setManagedUserEditForm({
      fullName: managedUser.full_name,
      username: managedUser.username,
    });
    setEditingManagedUser(managedUser);
  };

  const closeManagedUserEditor = () => {
    if (savingManagedUser) return;
    setEditingManagedUser(null);
    setManagedUserEditForm({ fullName: '', username: '' });
  };

  const isManagedUserEditFormValid =
    managedUserEditForm.fullName.trim().length > 0 &&
    managedUserEditForm.fullName.trim().length <= 150 &&
    /^[A-Za-z0-9._-]{3,30}$/.test(managedUserEditForm.username);

  const handleUpdateManagedUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingManagedUser || savingManagedUser || !isManagedUserEditFormValid) return;
    setError(null);
    setManagedUserNotice(null);
    setSavingManagedUser(true);
    try {
      await desktopApiClient.updateManagedUser(editingManagedUser.id, {
        fullName: managedUserEditForm.fullName,
        username: managedUserEditForm.username,
      });
      setEditingManagedUser(null);
      setManagedUserNotice(`Se actualizaron los datos de ${managedUserEditForm.fullName.trim()}.`);
      try {
        await loadWorkspaceData();
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `Los datos se actualizaron, pero no se pudo refrescar la lista: ${cause.message}`
            : 'Los datos se actualizaron, pero no se pudo refrescar la lista.',
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron actualizar los datos del usuario.');
    } finally {
      setSavingManagedUser(false);
    }
  };

  const beginManagedUserDeletion = (managedUser: ManagedUserRecord) => {
    setError(null);
    setManagedUserNotice(null);
    setUserDeletionFlow({
      user: managedUser,
      step: 'download',
      backupDownloaded: false,
    });
  };

  const downloadBeforeManagedUserDeletion = async () => {
    if (!userDeletionFlow || deletingManagedUser) return;
    setError(null);
    try {
      const result = await desktopApiClient.downloadGlobalUserBackup(userDeletionFlow.user.id);
      saveDownloadedFile(
        result.blob,
        result.filename ?? `AR_PAYROLL_USUARIO_${userDeletionFlow.user.username}.xlsx`,
      );
      setUserDeletionFlow({ ...userDeletionFlow, step: 'confirm', backupDownloaded: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo descargar la copia de seguridad.');
    }
  };

  const skipBackupBeforeManagedUserDeletion = () => {
    if (!userDeletionFlow) return;
    setError(null);
    setUserDeletionFlow({ ...userDeletionFlow, step: 'confirm' });
  };

  const confirmManagedUserDeletion = async () => {
    if (!userDeletionFlow || userDeletionFlow.step !== 'confirm' || deletingManagedUser) return;
    setError(null);
    setManagedUserNotice(null);
    setDeletingManagedUser(true);
    try {
      const result = await desktopApiClient.deleteManagedUser(userDeletionFlow.user.id);
      const deletedUserName = userDeletionFlow.user.full_name;
      setUserDeletionFlow(null);
      setManagedUserNotice(
        result.archived
          ? `Se quitó la cuenta de ${deletedUserName} del listado, se revocó su acceso y se conservó su historial protegido.`
          : `Se eliminó permanentemente la cuenta de ${deletedUserName} y ${result.deletedRowCount} registros de sus tenants privados.`,
      );
      try {
        await loadWorkspaceData();
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `La cuenta se quitó, pero no se pudo refrescar la lista: ${cause.message}`
            : 'La cuenta se quitó, pero no se pudo refrescar la lista.',
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo eliminar la cuenta.');
    } finally {
      setDeletingManagedUser(false);
    }
  };

  const closeManagedUserModal = () => {
    setShowManagedUserModal(false);
    setManagedUserForm({
      firstName: '',
      lastName: '',
      username: '',
      password: '',
      confirmPassword: '',
    });
  };

  const handleCreateManagedUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creatingManagedUser || !isManagedUserFormValid) return;
    setManagedUserNotice(null);
    setError(null);
    setCreatingManagedUser(true);
    try {
      await desktopApiClient.createManagedUser({
        firstName: managedUserForm.firstName,
        lastName: managedUserForm.lastName,
        username: managedUserForm.username,
        password: managedUserForm.password,
      });
      closeManagedUserModal();
      setManagedUserNotice('La cuenta se creó con sus propios datos privados.');
      try {
        await loadWorkspaceData();
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `La cuenta se creó, pero no se pudo actualizar la pantalla: ${cause.message}`
            : 'La cuenta se creó, pero no se pudo actualizar la pantalla.',
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo crear el usuario.');
    } finally {
      setCreatingManagedUser(false);
    }
  };

  const openNewCompanyModal = () => {
    setError(null);
    setEditingCompany(null);
    setCompForm({
      cuit: '',
      legalName: '',
      tradeName: '',
      cbu: '',
      fiscalAddress: '',
      locality: 'Trenque Lauquen',
      province: 'Buenos Aires',
      primaryActivity: 'Industria Metalúrgica',
    });
    setShowCompanyModal(true);
  };

  const openEditCompanyModal = (comp: CompanyDto) => {
    setError(null);
    setEditingCompany(comp);
    setCompForm({
      cuit: comp.cuit,
      legalName: comp.legalName,
      tradeName: comp.tradeName ?? '',
      cbu: comp.cbu ?? '',
      fiscalAddress: comp.fiscalAddress ?? comp.arcaDomicilioExplotacion ?? '',
      locality: comp.locality ?? 'Trenque Lauquen',
      province: comp.province ?? 'Buenos Aires',
      primaryActivity: comp.primaryActivity ?? 'Industria Metalúrgica',
    });
    setShowCompanyModal(true);
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCompany) return;
    setError(null);

    let cbu: string | undefined;
    if (!editingCompany || compForm.cbu.trim() || editingCompany.cbu) {
      const validatedCbu = CompanyCbuSchema.safeParse(compForm.cbu);
      if (!validatedCbu.success) {
        setError(validatedCbu.error.issues[0]?.message ?? 'El CBU ingresado es inválido.');
        return;
      }
      cbu = validatedCbu.data;
    }

    if (!editingCompany && cbu === undefined) {
      setError('El CBU de la empresa es obligatorio.');
      return;
    }

    setSavingCompany(true);
    try {
      if (editingCompany) {
        await desktopApiClient.updateCompany(editingCompany.id, {
          cuit: compForm.cuit,
          legalName: compForm.legalName,
          tradeName: compForm.tradeName || null,
          fiscalAddress: compForm.fiscalAddress || undefined,
          locality: compForm.locality || undefined,
          province: compForm.province || undefined,
          primaryActivity: compForm.primaryActivity || null,
          ...(cbu === undefined ? {} : { cbu }),
        });
      } else {
        if (!cbu) {
          setError('El CBU de la empresa es obligatorio.');
          return;
        }
        await desktopApiClient.createCompany({
          cuit: compForm.cuit,
          legalName: compForm.legalName,
          tradeName: compForm.tradeName || null,
          fiscalAddress: compForm.fiscalAddress || undefined,
          locality: compForm.locality || undefined,
          province: compForm.province || undefined,
          primaryActivity: compForm.primaryActivity || null,
          cbu,
        });
      }
      setShowCompanyModal(false);
      await loadWorkspaceData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al guardar empresa'
      );
    } finally {
      setSavingCompany(false);
    }
  };

  const handleToggleCompanyStatus = async (comp: CompanyDto) => {
    try {
      await desktopApiClient.updateCompany(comp.id, {
        isActive: !comp.isActive,
      });
      await loadWorkspaceData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error al cambiar estado de empresa'
      );
    }
  };

  const deleteCompany = async (comp: CompanyDto) => {
    setError(null);
    try {
      await desktopApiClient.deleteCompany(comp.id);
      setSelectedCompanyId((selectedId) =>
        selectedId === comp.id ? null : selectedId,
      );
      await loadWorkspaceData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al eliminar empresa',
      );
    }
  };

  const handleDeleteCompany = (comp: CompanyDto) => {
    setConfirmationDialog({
      title: 'Eliminar empresa',
      message: `¿Eliminar definitivamente "${comp.legalName}" (CUIT ${comp.cuit})?\n\nSolo se pueden borrar empresas vacías, sin datos asociados. La operación es irreversible; si tiene información, usá «Archivar».`,
      confirmLabel: 'Eliminar empresa',
      tone: 'danger',
      onConfirm: () => deleteCompany(comp),
    });
  };

  const confirmPendingAction = async () => {
    if (!confirmationDialog || confirmingAction) return;
    setConfirmingAction(true);
    try {
      await confirmationDialog.onConfirm();
      setConfirmationDialog(null);
    } finally {
      setConfirmingAction(false);
    }
  };

  const filteredCompanies = useMemo(() => {
    const q = companySearch.trim().toLowerCase();
    const list = companies.filter((c) => {
      if (companyStatusFilter === 'ACTIVE' && !c.isActive) return false;
      if (companyStatusFilter === 'ARCHIVED' && c.isActive) return false;
      if (!q) return true;
      return (
        c.legalName.toLowerCase().includes(q) ||
        (c.tradeName ?? '').toLowerCase().includes(q) ||
        c.cuit.toLowerCase().includes(q) ||
        (c.arcaDomicilioExplotacion ?? '').toLowerCase().includes(q)
      );
    });
    list.sort((a, b) => {
      if (companySortField === 'employeesCount') {
        const ca = a.employeesCount ?? 0;
        const cb = b.employeesCount ?? 0;
        return companySortAsc ? ca - cb : cb - ca;
      }
      const va = String(a[companySortField] ?? '').toLowerCase();
      const vb = String(b[companySortField] ?? '').toLowerCase();
      if (va < vb) return companySortAsc ? -1 : 1;
      if (va > vb) return companySortAsc ? 1 : -1;
      return 0;
    });
    return list;
  }, [
    companies,
    companySearch,
    companyStatusFilter,
    companySortField,
    companySortAsc,
  ]);

  const toggleCompanySort = (
    field: 'legalName' | 'cuit' | 'employeesCount' | 'isActive' | 'updatedAt'
  ) => {
    if (companySortField === field) {
      setCompanySortAsc(!companySortAsc);
    } else {
      setCompanySortField(field);
      setCompanySortAsc(true);
    }
  };

  if (loading) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <h2>AR-PAYROLL</h2>
          <p className="text-muted">
            Preparando el sistema...
          </p>
        </div>
      </div>
    );
  }

  if (user && mustChangePassword) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand-badge">AR-PAYROLL · ACTUALIZACIÓN DE CONTRASEÑA</div>
          <div className="login-heading">
            <h2>Cambiá tu contraseña</h2>
            <p className="text-muted">
              La contraseña temporal solo permite completar este cambio antes de ingresar al sistema.
            </p>
          </div>
          {error && <div className="alert-error" role="alert">{error}</div>}
          <form onSubmit={(event) => void handleChangePassword(event)}>
            <PasswordField
              id="temporary-current-password"
              label="Contraseña temporal"
              autoComplete="current-password"
              value={passwordChangeForm.currentPassword}
              onChange={(value) => setPasswordChangeForm({ ...passwordChangeForm, currentPassword: value })}
            />
            <PasswordField
              id="new-password"
              label="Nueva contraseña"
              autoComplete="new-password"
              value={passwordChangeForm.password}
              onChange={(value) => setPasswordChangeForm({ ...passwordChangeForm, password: value })}
              maxLength={128}
            >
              {passwordChangeForm.password.length > 0 && (
                <div className="password-requirements" aria-live="polite">
                  <p>La contraseña debe cumplir los siguientes requisitos:</p>
                  <ul>
                    {passwordChangeRequirements.map((requirement) => (
                      <li key={requirement.label} className={requirement.met ? 'met' : ''}>
                        <span aria-hidden="true">{requirement.met ? '✓' : '○'}</span>
                        {requirement.label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </PasswordField>
            <PasswordField
              id="confirm-new-password"
              label="Confirmar nueva contraseña"
              autoComplete="new-password"
              value={passwordChangeForm.confirmPassword}
              onChange={(value) => setPasswordChangeForm({ ...passwordChangeForm, confirmPassword: value })}
              maxLength={128}
              invalid={
                passwordChangeForm.confirmPassword.length > 0 &&
                passwordChangeForm.password !== passwordChangeForm.confirmPassword
              }
            >
              {passwordChangeForm.confirmPassword.length > 0 && (
                <p
                  className={passwordChangeForm.password === passwordChangeForm.confirmPassword
                    ? 'password-match'
                    : 'password-mismatch'}
                  role="status"
                  aria-live="polite"
                >
                  {passwordChangeForm.password === passwordChangeForm.confirmPassword
                    ? '✓ Las contraseñas coinciden.'
                    : 'Las contraseñas no coinciden.'}
                </p>
              )}
            </PasswordField>
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={passwordChangeSaving || !isPasswordChangeFormValid}
            >
              {passwordChangeSaving ? 'Actualizando…' : 'Guardar nueva contraseña'}
            </button>
          </form>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => void handleLogout()}>
            Cerrar sesión
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand-badge">AR-PAYROLL · ESTUDIO CONTABLE</div>
          <div className="login-heading">
            <h2>{showRegistration ? 'Crear cuenta' : 'Ingreso al sistema'}</h2>
            <p className="text-muted">
              {showRegistration
                ? 'Creá tu cuenta privada para administrar tus clientes.'
                : 'Gestión de personal y liquidación de sueldos.'}
            </p>
          </div>

          {error && <div className="alert-error" role="alert">{error}</div>}
          {registrationNotice && (
            <div className="alert alert-success" role="status">{registrationNotice}</div>
          )}

          {showRegistration ? (
            <form onSubmit={(event) => void handleRegister(event)}>
              <div className="form-grid-2">
                <div className="form-group">
                  <label htmlFor="registration-first-name">Nombre</label>
                  <input
                    id="registration-first-name"
                    autoComplete="given-name"
                    value={registrationForm.firstName}
                    onChange={(event) => setRegistrationForm({ ...registrationForm, firstName: event.target.value })}
                    required
                    maxLength={80}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="registration-last-name">Apellido</label>
                  <input
                    id="registration-last-name"
                    autoComplete="family-name"
                    value={registrationForm.lastName}
                    onChange={(event) => setRegistrationForm({ ...registrationForm, lastName: event.target.value })}
                    required
                    maxLength={80}
                  />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="registration-username">Usuario</label>
                <input
                  id="registration-username"
                  autoComplete="username"
                  value={registrationForm.username}
                  onChange={(event) => setRegistrationForm({ ...registrationForm, username: event.target.value })}
                  required
                  minLength={3}
                  maxLength={30}
                  pattern="[A-Za-z0-9._-]+"
                />
              </div>
              <div className="form-grid-2">
                <PasswordField
                  id="registration-password"
                  label="Contraseña"
                  autoComplete="new-password"
                  value={registrationForm.password}
                  onChange={(value) => setRegistrationForm({ ...registrationForm, password: value })}
                  maxLength={128}
                >
                  {registrationForm.password.length > 0 && (
                    <div className="password-requirements" aria-live="polite">
                      <p>Tu contraseña debe cumplir los siguientes requisitos:</p>
                      <ul>
                        {registrationPasswordRequirements.map((requirement) => (
                          <li key={requirement.label} className={requirement.met ? 'met' : ''}>
                            <span aria-hidden="true">{requirement.met ? '✓' : '○'}</span>
                            {requirement.label}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </PasswordField>
                <PasswordField
                  id="registration-confirm-password"
                  label="Confirmar contraseña"
                  autoComplete="new-password"
                  value={registrationForm.confirmPassword}
                  onChange={(value) => setRegistrationForm({ ...registrationForm, confirmPassword: value })}
                  maxLength={128}
                  invalid={
                    registrationForm.confirmPassword.length > 0 &&
                    registrationForm.password !== registrationForm.confirmPassword
                  }
                >
                  {registrationForm.confirmPassword.length > 0 && (
                    <p
                      id="registration-confirm-feedback"
                      className={
                        registrationForm.password === registrationForm.confirmPassword
                          ? 'password-match'
                          : 'password-mismatch'
                      }
                      role="status"
                      aria-live="polite"
                    >
                      {registrationForm.password === registrationForm.confirmPassword
                        ? '✓ Las contraseñas coinciden.'
                        : 'Las contraseñas no coinciden.'}
                    </p>
                  )}
                </PasswordField>
              </div>
              <button
                type="submit"
                className="btn btn-primary btn-block"
                disabled={registering || !isRegistrationFormValid}
              >
                {registering ? 'Creando cuenta…' : 'Crear cuenta'}
              </button>
            </form>
          ) : (
            <form onSubmit={(event) => void handleLogin(event)}>
              <div className="form-group">
                <label>Usuario o correo electrónico</label>
                <input
                  type="text"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              <PasswordField
                id="login-password"
                label="Contraseña"
                autoComplete="current-password"
                value={password}
                onChange={setPassword}
              />
              <button type="submit" className="btn btn-primary btn-block">
                Iniciar sesión segura
              </button>
            </form>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-block"
            onClick={() => {
              setShowRegistration((current) => !current);
              setRegistrationNotice(null);
              setError(null);
            }}
          >
            {showRegistration ? 'Volver al inicio de sesión' : 'Crear una cuenta'}
          </button>
        </div>
      </div>
    );
  }

  if (!hasActiveAccount) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand-badge">AR-PAYROLL · ACCESO SEGURO</div>
          <h2>Acceso pendiente</h2>
          <p className="text-muted">
            Esta cuenta todavía no tiene acceso activo. Verificá el estado de tu cuenta o contactá al administrador.
          </p>
          {error && <div className="alert-error" role="alert">{error}</div>}
          <button
            type="button"
            className="btn btn-secondary btn-block"
            onClick={() => void handleRefreshAccessStatus()}
          >
            Verificar estado de acceso
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-block"
            onClick={() => void handleLogout()}
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`app-layout${mobileMenuOpen ? ' mobile-menu-open' : ''}`}>
      <a href="#main-content" className="skip-link">
        Saltar al contenido principal
      </a>
      {mobileMenuOpen && (
        <button
          type="button"
          className="mobile-menu-backdrop"
          aria-label="Cerrar menú"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}
      {/* Compact 6-Section Left Sidebar */}
      <aside id="app-navigation" className="app-sidebar">
        <button
          type="button"
          className="mobile-sidebar-close"
          aria-label="Cerrar menú"
          onClick={() => setMobileMenuOpen(false)}
        >
          ×
        </button>
        <div className="sidebar-brand">
          <div className="brand-title">AR-PAYROLL</div>
          <div className="brand-subtitle">
            Gestión de personal y liquidaciones
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Navegación principal">
          {SIDEBAR_SECTIONS.filter((sec) =>
            (sec.id !== 'USERS' || isGlobalAdmin) &&
            (sec.id !== 'BACKUPS' || roleCode === 'OWNER')
          ).map((sec) => (
            <button
              key={sec.id}
              className={`sidebar-link ${
                activeSection === sec.id ? 'active' : ''
              }`}
              aria-current={activeSection === sec.id ? 'page' : undefined}
              onClick={() => {
                setActiveSection(sec.id);
                setMobileMenuOpen(false);
                if (sec.id !== 'COMPANIES') {
                  setSelectedCompanyId(null);
                }
              }}
            >
              <span className="sidebar-num">{sec.icon}</span>
              <span>{sec.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-pill">
            <strong>{user.fullName}</strong>
            <span>{user.email}</span>
            {(isGlobalAdmin || (roleCode && ROLE_LABELS[roleCode])) && (
              <span className="role-chip" style={{ marginTop: '0.35rem' }}>
                {isGlobalAdmin ? 'Administrador' : ROLE_LABELS[roleCode!]}
              </span>
            )}
          </div>
          <button
            className="btn btn-secondary btn-sm btn-block"
            style={{ marginTop: '0.5rem' }}
            onClick={() => void handleLogout()}
          >
            Cerrar sesión
          </button>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <div className="app-main">
        {/* Top Header with Breadcrumb Navigation */}
        <header className="app-topbar">
          <button
            type="button"
            className="mobile-menu-button"
            aria-label="Abrir menú"
            aria-controls="app-navigation"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(true)}
          >
            ☰
          </button>
          <div className="breadcrumb-bar">
            <span
              className="breadcrumb-item clickable"
              onClick={() => {
                setActiveSection('COMPANIES');
                setSelectedCompanyId(null);
              }}
            >
              🏢 Mis clientes
            </span>
            <span className="breadcrumb-sep">→</span>
            <span
              className="breadcrumb-item clickable"
              onClick={() => {
                if (activeSection === 'COMPANIES') {
                  setSelectedCompanyId(null);
                }
              }}
            >
              {SIDEBAR_SECTIONS.find((s) => s.id === activeSection)?.label}
            </span>
            {activeSection === 'COMPANIES' && selectedCompanyDetail && (
              <>
                <span className="breadcrumb-sep">→</span>
                <span
                  className="breadcrumb-item clickable"
                  onClick={() => setActiveCompanyTab('EMPLOYEES')}
                >
                  <strong>{selectedCompanyDetail.company.legalName}</strong>
                </span>
                <span className="breadcrumb-sep">→</span>
                <span className="breadcrumb-item active">
                  {COMPANY_TABS.find((t) => t.id === activeCompanyTab)?.label}
                </span>
              </>
            )}
            {dossierTarget && (
              <>
                <span className="breadcrumb-sep">→</span>
                <span className="breadcrumb-item active">
                  {dossierTarget.label}
                </span>
              </>
            )}
          </div>

          <div className="topbar-greeting">
            {(isGlobalAdmin || (roleCode && ROLE_LABELS[roleCode])) && (
              <span className="role-chip">
                {isGlobalAdmin ? 'Administrador' : ROLE_LABELS[roleCode!]}
              </span>
            )}
            <strong>Hola Cr. {formatCrGreeting(user.fullName)}</strong>
          </div>
        </header>

        {error && (
          <div className="alert-error" role="alert" style={{ margin: '0.75rem 1.25rem 0' }}>
            {error}
          </div>
        )}

        <main id="main-content" tabIndex={-1} className="app-content">
          {/* SECTION 1: PANEL PRINCIPAL */}
          {activeSection === 'DASHBOARD' && (
            <div className="section-container">
              <div className="section-header">
                <div>
                  <h2>Panel Principal</h2>
                  <p className="text-muted">
                    {roleCode === 'VIEWER'
                      ? 'Vista de consulta en modo solo lectura sobre empresas, recibos y documentación.'
                      : roleCode === 'LIQUIDATOR'
                        ? 'Accesos directos a novedades, liquidaciones, recibos y exportación ARCA LSD.'
                        : 'Resumen operativo de tus empresas, dotación y liquidaciones.'}
                  </p>
                </div>
                <div className="btn-row">
                  {roleCode !== 'VIEWER' && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setImportModalTarget('COMPANIES')}
                    >
                      📥 Importar archivo
                    </button>
                  )}
                  {(roleCode === 'LIQUIDATOR' || roleCode === 'OWNER') && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setActiveSection('ARCA_BATCH')}
                    >
                      📄 Exportar ARCA LSD
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setActiveSection('COMPANIES');
                      setSelectedCompanyId(null);
                    }}
                  >
                    Ir a Empresas →
                  </button>
                </div>
              </div>

              <div className="kpi-grid">
                <div
                  className="kpi-card clickable"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveSection('COMPANIES');
                    setSelectedCompanyId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveSection('COMPANIES');
                      setSelectedCompanyId(null);
                    }
                  }}
                >
                  <span className="kpi-label">Empresas Registradas</span>
                  <strong className="kpi-value">
                    {dashboardSummary?.companiesCount ?? companies.length}
                  </strong>
                  <span className="text-muted">
                    Abrir padrón de empresas
                  </span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">Empleados Activos</span>
                  <strong className="kpi-value text-success">
                    {dashboardSummary?.activeEmployeesCount ?? 0}
                  </strong>
                  <span className="text-muted">
                    Total legajos: {dashboardSummary?.employeesCount ?? 0}
                  </span>
                </div>
                <div
                  className="kpi-card clickable"
                  role="button"
                  tabIndex={0}
                  onClick={() => setActiveSection('PAYROLLS')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveSection('PAYROLLS');
                    }
                  }}
                >
                  <span className="kpi-label">Liquidaciones y Recibos</span>
                  <strong className="kpi-value">
                    {dashboardSummary?.payrollsCount ?? 0} /{' '}
                    {dashboardSummary?.payslipsCount ?? 0}
                  </strong>
                  <span className="text-muted">
                    Ir a liquidaciones
                  </span>
                </div>
              </div>

              <h3 style={{ marginTop: '1.25rem', marginBottom: '0.5rem' }}>
                Acceso rápido por empresa
              </h3>
              <div className="spreadsheet-container">
                <table className="spreadsheet-table">
                  <thead>
                    <tr>
                      <th>Razón Social</th>
                      <th>Nombre Comercial</th>
                      <th>CUIT</th>
                      <th>Domicilio</th>
                      <th>Empleados</th>
                      <th>Estado</th>
                      <th>Acciones rápidas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.legalName}</strong>
                        </td>
                        <td>{c.tradeName ?? '—'}</td>
                        <td className="mono">{formatCuit(c.cuit)}</td>
                        <td>{c.arcaDomicilioExplotacion ?? '—'}</td>
                        <td className="mono">
                          <strong>{c.activeEmployeesCount ?? 0}</strong> activos
                          ({c.employeesCount ?? 0} total)
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              c.isActive ? 'badge-success' : 'badge-neutral'
                            }`}
                          >
                            {c.isActive ? 'Activa' : 'Archivada'}
                          </span>
                        </td>
                        <td>
                          <div className="btn-row">
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              onClick={() => {
                                setActiveSection('COMPANIES');
                                setActiveCompanyTab('EMPLOYEES');
                                void loadSelectedCompany(c.id);
                              }}
                            >
                              Empleados
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              onClick={() => {
                                setActiveSection('COMPANIES');
                                setActiveCompanyTab('LIQUIDACIONES');
                                void loadSelectedCompany(c.id);
                              }}
                            >
                              Liquidaciones →
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SECTION 2: EMPRESAS (LISTA O EMPRESA SELECCIONADA) */}
          {activeSection === 'COMPANIES' && !selectedCompanyId && (
            <div className="section-container">
              <div className="section-header">
                <div>
                  <h2>Empresas</h2>
                  <p className="text-muted">
                    Seleccioná una empresa para gestionar sus empleados, convenios, novedades y liquidaciones.
                  </p>
                </div>
                <div className="btn-row">
                  <button
                    className="btn btn-secondary"
                    onClick={() => setImportModalTarget('COMPANIES')}
                  >
                    📥 Importar archivo
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={openNewCompanyModal}
                  >
                    + Nueva empresa
                  </button>
                </div>
              </div>

              <div className="spreadsheet-toolbar">
                <div className="toolbar-left">
                  <input
                    className="search-input"
                    placeholder="Buscar empresa por razón social, nombre comercial, CUIT o domicilio..."
                    value={companySearch}
                    onChange={(e) => setCompanySearch(e.target.value)}
                  />
                  <select
                    value={companyStatusFilter}
                    onChange={(e) => setCompanyStatusFilter(e.target.value)}
                  >
                    <option value="ALL">Todos los estados</option>
                    <option value="ACTIVE">Activas (ACTIVE)</option>
                    <option value="ARCHIVED">Archivadas (ARCHIVED)</option>
                  </select>
                </div>
              </div>

              <div className="spreadsheet-container">
                <table className="spreadsheet-table">
                  <thead>
                    <tr>
                      <th onClick={() => toggleCompanySort('legalName')}>
                        Razón social{' '}
                        {companySortField === 'legalName'
                          ? companySortAsc
                            ? '▲'
                            : '▼'
                          : ''}
                      </th>
                      <th onClick={() => toggleCompanySort('cuit')}>
                        CUIT{' '}
                        {companySortField === 'cuit'
                          ? companySortAsc
                            ? '▲'
                            : '▼'
                          : ''}
                      </th>
                      <th>Domicilio</th>
                      <th onClick={() => toggleCompanySort('employeesCount')}>
                        Empleados{' '}
                        {companySortField === 'employeesCount'
                          ? companySortAsc
                            ? '▲'
                            : '▼'
                          : ''}
                      </th>
                      <th onClick={() => toggleCompanySort('isActive')}>
                        Estado{' '}
                        {companySortField === 'isActive'
                          ? companySortAsc
                            ? '▲'
                            : '▼'
                          : ''}
                      </th>
                      <th onClick={() => toggleCompanySort('updatedAt')}>
                        Actualizada{' '}
                        {companySortField === 'updatedAt'
                          ? companySortAsc
                            ? '▲'
                            : '▼'
                          : ''}
                      </th>
                      <th className="company-actions-heading">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCompanies.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="empty-state">
                          No se encontraron empresas con el filtro actual.
                        </td>
                      </tr>
                    ) : (
                      filteredCompanies.map((comp) => (
                        <tr
                          key={comp.id}
                          onDoubleClick={() => {
                            setActiveCompanyTab('EMPLOYEES');
                            void loadSelectedCompany(comp.id);
                          }}
                        >
                          <td>
                            <strong>{comp.legalName}</strong>
                            {comp.tradeName && (
                              <div className="text-muted" style={{ fontSize: '11.5px' }}>
                                {comp.tradeName}
                              </div>
                            )}
                          </td>
                          <td className="mono">{formatCuit(comp.cuit)}</td>
                          <td
                            style={{ maxWidth: '220px' }}
                            title={comp.arcaDomicilioExplotacion ?? undefined}
                          >
                            {comp.arcaDomicilioExplotacion ?? '—'}
                          </td>
                          <td className="mono">
                            <strong>{comp.activeEmployeesCount ?? 0}</strong>{' '}
                            activos ({comp.employeesCount ?? 0})
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                comp.isActive ? 'badge-success' : 'badge-neutral'
                              }`}
                            >
                              {comp.isActive ? 'Activa' : 'Archivada'}
                            </span>
                          </td>
                          <td className="mono">
                            {(comp.updatedAt ?? '').slice(0, 10)}
                          </td>
                          <td className="company-actions-cell">
                            <div className="company-actions">
                              <button
                                type="button"
                                className="btn btn-primary btn-xs"
                                onClick={() => {
                                  setActiveCompanyTab('EMPLOYEES');
                                  void loadSelectedCompany(comp.id);
                                }}
                              >
                                Abrir
                              </button>
                              {roleCode !== 'VIEWER' && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-xs"
                                    onClick={() => openEditCompanyModal(comp)}
                                  >
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-xs"
                                    onClick={() =>
                                      void handleToggleCompanyStatus(comp)
                                    }
                                  >
                                    {comp.isActive ? 'Archivar' : 'Activar'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-xs"
                                    onClick={() => void handleDeleteCompany(comp)}
                                  >
                                    Eliminar
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}

                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSection === 'VACATIONS' && (
            <VacationWorkspace companies={companies} onError={setError} />
          )}

          {/* SELECTED COMPANY CENTRALIZED VIEW (7 INTERNAL TABS) */}
          {activeSection === 'COMPANIES' && selectedCompanyId && !selectedCompanyDetail && (
            <div className="section-container">
              <div className="loading-state-card" role="status" aria-live="polite">
                <span className="loading-state-title">
                  Cargando {companies.find((c) => c.id === selectedCompanyId)?.legalName ?? 'datos de la empresa'}…
                </span>
                <div className="loading-bar-track" aria-hidden="true">
                  <div className="loading-bar-fill" />
                </div>
                <div className="loading-skeleton-grid" aria-hidden="true">
                  <div className="loading-skeleton-line" style={{ width: '85%', margin: '0 auto' }} />
                  <div className="loading-skeleton-line" style={{ width: '65%', margin: '0 auto' }} />
                </div>
              </div>
            </div>
          )}

          {activeSection === 'COMPANIES' &&
            selectedCompanyId &&
            selectedCompanyDetail && (
              <div className="section-container">
                {/* Centralized Company Header */}
                <div className="company-header-card">
                  <div className="company-header-main">
                    <div>
                      <div
                        className="btn-row"
                        style={{ marginBottom: '0.35rem' }}
                      >
                        <button
                          className="btn btn-secondary btn-xs"
                          onClick={() => {
                            setSelectedCompanyId(null);
                            setSelectedCompanyDetail(null);
                          }}
                        >
                          ← Volver a Empresas
                        </button>
                        <span
                          className={`badge ${
                            selectedCompanyDetail.company.isActive
                              ? 'badge-success'
                              : 'badge-danger'
                          }`}
                        >
                          {selectedCompanyDetail.company.isActive
                            ? 'Activa'
                            : 'Archivada'}
                        </span>
                        <span className="mono text-muted">
                          CUIT:{' '}
                          <strong>{selectedCompanyDetail.company.cuit}</strong>
                        </span>
                      </div>
                      <h2>{selectedCompanyDetail.company.legalName}</h2>
                      <p className="text-muted">
                        📍 Domicilio:{' '}
                        <strong>
                          {selectedCompanyDetail.company
                            .arcaDomicilioExplotacion ?? 'Sin domicilio'}
                        </strong>{' '}
                        · Empleados activos:{' '}
                        <strong>
                          {selectedCompanyDetail.company.activeEmployeesCount ??
                            0}
                        </strong>{' '}
                        (de{' '}
                        {selectedCompanyDetail.company.employeesCount ?? 0}) ·
                        Período actual:{' '}
                        <strong>
                          {selectedCompanyDetail.company.currentPeriodLabel ??
                            '2026-10'}
                        </strong>
                      </p>
                    </div>

                    <div className="btn-row">
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          openEditCompanyModal(selectedCompanyDetail.company)
                        }
                      >
                        Editar empresa
                      </button>
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => setImportModalTarget('EMPLOYEES')}
                      >
                        📥 Importar empleados (Excel / CSV / PDF)
                      </button>
                    </div>
                  </div>

                  {/* 7 Internal Company Tabs */}
                  <div className="company-tabs">
                    {COMPANY_TABS.map((tab) => (
                      <button
                        key={tab.id}
                        className={`company-tab-btn ${
                          activeCompanyTab === tab.id ? 'active' : ''
                        }`}
                        onClick={() => setActiveCompanyTab(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* TAB 1: GENERAL */}
                {activeCompanyTab === 'GENERAL' && (
                  <div className="tab-panel">
                    <div className="form-grid-3">
                      <div className="info-box">
                        <span className="info-label">Razón Social</span>
                        <strong>{selectedCompanyDetail.company.legalName}</strong>
                        <span className="text-muted">
                          Nombre comercial:{' '}
                          {selectedCompanyDetail.company.tradeName ?? '—'}
                        </span>
                      </div>
                      <div className="info-box">
                        <span className="info-label">
                          Identificación Fiscal (ARCA)
                        </span>
                        <strong className="mono">
                          {selectedCompanyDetail.company.cuit}
                        </strong>
                        <span className="text-muted">
                          Actividad:{' '}
                          {selectedCompanyDetail.company.primaryActivity ??
                            'Industria Metalúrgica'}
                        </span>
                      </div>
                      <div className="info-box">
                        <span className="info-label">
                          Domicilio de Explotación
                        </span>
                        <strong>
                          {selectedCompanyDetail.company
                            .arcaDomicilioExplotacion ?? '—'}
                        </strong>
                        <span className="text-muted">
                          ART: {selectedCompanyDetail.company.artName ?? '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 2: EMPLEADOS (EXCEL-LIKE GRID) */}
                {activeCompanyTab === 'EMPLOYEES' && (
                  <EmployeesSpreadsheetGrid
                    companyId={selectedCompanyDetail.company.id}
                    companyName={selectedCompanyDetail.company.legalName}
                    employees={companyEmployees}
                    categories={categories}
                    onRefresh={async () => {
                      await loadSelectedCompany(
                        selectedCompanyDetail.company.id
                      );
                      await loadWorkspaceData(selectedCompanyDetail.company.id);
                    }}
                    onOpenDossier={(empId, label) =>
                      setDossierTarget({ employeeId: empId, label })
                    }
                    onOpenImport={() => setImportModalTarget('EMPLOYEES')}
                  />
                )}

                {/* TAB 3: CONVENIOS Y ESCALAS */}
                {activeCompanyTab === 'CONVENIOS' && (
                  <div className="tab-panel">
                    <h4>Convenios Colectivos y Escalas Vigentes Aplicables</h4>
                    <div className="table-scroll">
                      <table className="spreadsheet-table">
                        <thead>
                          <tr>
                            <th>Código CCT</th>
                            <th>Nombre del Convenio</th>
                            <th>Rama</th>
                            <th>Categoría</th>
                            <th>Valor Hora</th>
                            <th>Básico Mensual</th>
                          </tr>
                        </thead>
                        <tbody>
                          {categories.map((cat) => (
                            <tr key={cat.id}>
                              <td className="mono">
                                <strong>{cat.cct_number}</strong>
                              </td>
                              <td>{cat.agreement_name}</td>
                              <td>{cat.branch_name}</td>
                              <td>
                                <strong>{cat.name}</strong> ({cat.code})
                              </td>
                              <td className="mono">
                                {cat.hourly_rate ? `$${cat.hourly_rate}` : '—'}
                              </td>
                              <td className="mono">
                                {cat.monthly_basic
                                  ? `$${cat.monthly_basic}`
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* TABS 4, 5, 6 & 7: NOVEDADES, LIQUIDACIONES, RECIBOS Y LIBRO DE SUELDOS DIGITAL */}
                {(activeCompanyTab === 'NOVEDADES' ||
                  activeCompanyTab === 'LIQUIDACIONES' ||
                  activeCompanyTab === 'RECIBOS' ||
                  activeCompanyTab === 'LSD') && (
                  <CompanyPayrollsWorkspace
                    companyId={selectedCompanyDetail.company.id}
                    companyName={selectedCompanyDetail.company.legalName}
                    companyCuit={selectedCompanyDetail.company.cuit}
                    companyAddress={
                      selectedCompanyDetail.company.arcaDomicilioExplotacion ??
                      'Av. Sabattini 3200 — Córdoba Capital'
                    }
                    activeTab={activeCompanyTab}
                    onChangeTab={(tab) => setActiveCompanyTab(tab)}
                    employees={companyEmployees}
                    onRefreshCompany={async () => {
                      await loadSelectedCompany(
                        selectedCompanyDetail.company.id
                      );
                      await loadWorkspaceData(selectedCompanyDetail.company.id);
                    }}
                  />
                )}
              </div>
            )}

          {/* SECTION 3: LIQUIDACIONES GLOBAL */}
          {activeSection === 'PAYROLLS' && (
            <div className="section-container">
              <div className="section-header">
                <div>
                  <h2>Liquidaciones</h2>
                  <p className="text-muted">
                    Seleccioná una empresa para abrir períodos, cargar novedades, calcular sueldos y emitir recibos.
                  </p>
                </div>
              </div>
              <div className="spreadsheet-container">
                <table className="spreadsheet-table">
                  <thead>
                    <tr>
                      <th>Empresa</th>
                      <th>CUIT</th>
                      <th>Empleados Activos</th>
                      <th>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.legalName}</strong>
                        </td>
                        <td className="mono">{c.cuit}</td>
                        <td className="mono">{c.activeEmployeesCount ?? 0}</td>
                        <td>
                          <button
                            className="btn btn-primary btn-xs"
                            onClick={() => {
                              setActiveSection('COMPANIES');
                              setActiveCompanyTab('LIQUIDACIONES');
                              void loadSelectedCompany(c.id);
                            }}
                          >
                            Abrir liquidaciones de empresa →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SECTION 4: RECIBOS Y DOCUMENTACION */}
          {activeSection === 'DOCUMENTS' && (
            <div className="section-container">
              <div className="section-header">
                <div>
                  <h2>Documentación Digital</h2>
                  <p className="text-muted">
                    Repositorio documental con verificación criptográfica SHA-256 de archivos PDF, Excel y CSV importados.
                  </p>
                </div>
                <button
                  className="btn btn-primary"
                  onClick={() => setImportModalTarget('COMPANIES')}
                >
                  📥 Importar nuevo documento PDF / Excel
                </button>
              </div>
              <div className="spreadsheet-container">
                <table className="spreadsheet-table">
                  <thead>
                    <tr>
                      <th>Título</th>
                      <th>Tipo</th>
                      <th>Archivo</th>
                      <th>Tamaño</th>
                      <th>Hash SHA-256</th>
                      <th>Fecha</th>
                    </tr>
                  </thead>
                  <tbody>
                    {documentsList.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="empty-state">
                          No hay documentos registrados aún. Importe un PDF o Excel para ver su registro SHA-256.
                        </td>
                      </tr>
                    ) : (
                      documentsList.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <strong>{d.title}</strong>
                          </td>
                          <td>
                            <span className="badge badge-neutral">
                              {d.document_type}
                            </span>
                          </td>
                          <td>{d.original_filename}</td>
                          <td className="mono">
                            {(Number(d.size_bytes) / 1024).toFixed(1)} KB
                          </td>
                          <td className="mono">
                            {d.sha256_hash.slice(0, 20)}…
                          </td>
                          <td className="mono">
                            {String(d.created_at).slice(0, 19).replace('T', ' ')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SECTION 5: REPORTES */}
          {activeSection === 'REPORTS' && (
            <div className="section-container">
              <div className="section-header">
                <div>
                  <h2>Reportes de Dotación</h2>
                  <p className="text-muted">
                    Consolidado de dotación y estado de padrones por empresa.
                  </p>
                </div>
              </div>
              <div className="spreadsheet-container">
                <table className="spreadsheet-table">
                  <thead>
                    <tr>
                      <th>Empresa</th>
                      <th>CUIT</th>
                      <th>Dotación Activa</th>
                      <th>Dotación Total</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.legalName}</strong>
                        </td>
                        <td className="mono">{c.cuit}</td>
                        <td className="mono">{c.activeEmployeesCount ?? 0}</td>
                        <td className="mono">{c.employeesCount ?? 0}</td>
                        <td>
                          <span className={`badge ${c.isActive ? 'badge-success' : 'badge-neutral'}`}>
                            {c.isActive ? 'Activa' : 'Archivada'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSection === 'ARCA_BATCH' && (
            <ArcaBatchWorkspace roleCode={roleCode} />
          )}

          {activeSection === 'BACKUPS' && roleCode === 'OWNER' && (
            <BackupWorkspace roleCode={roleCode} />
          )}

          {activeSection === 'USERS' && isGlobalAdmin && (
            <div className="section-container">
              <div className="section-header">
                <div>
                  <h2>Administración global de usuarios</h2>
                  <p className="text-muted">
                    Cuentas registradas en AR-PAYROLL, independientemente de sus tenants.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setManagedUserNotice(null);
                    setError(null);
                    setShowManagedUserModal(true);
                  }}
                >
                  Crear usuario
                </button>
              </div>
              {managedUserNotice && (
                <div className="alert alert-success" role="status">{managedUserNotice}</div>
              )}
              <div className="form-group" style={{ maxWidth: 480, marginBottom: '0.75rem' }}>
                <label htmlFor="global-user-search">Buscar usuario</label>
                <input
                  id="global-user-search"
                  type="search"
                  autoComplete="off"
                  placeholder="Nombre, apellido, usuario o correo"
                  value={adminUserSearch}
                  onChange={(event) => setAdminUserSearch(event.target.value)}
                />
              </div>
              <div className="spreadsheet-container">
                <table className="spreadsheet-table managed-users-table">
                  <thead>
                    <tr>
                      <th>Nombre y apellido</th>
                      <th>Usuario</th>
                      <th>Correo electrónico</th>
                      <th>Estado</th>
                      <th>Fecha de registro</th>
                      <th>Último acceso</th>
                      <th className="managed-user-actions-heading">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredManagedUsers.map((managedUser) => (
                      <tr key={managedUser.id}>
                        <td>{managedUser.full_name}</td>
                        <td className="mono">{managedUser.username}</td>
                        <td>{managedUser.email}</td>
                        <td>
                          <span className={`badge ${managedUser.status === 'ACTIVE' ? 'badge-success' : 'badge-warning'}`}>
                            {managedUser.status === 'PENDING'
                              ? 'Pendiente de aprobación'
                              : managedUser.status === 'ACTIVE'
                                ? 'Activo'
                                : managedUser.status === 'SUSPENDED'
                                  ? 'Inactivo'
                                  : managedUser.status === 'LOCKED'
                                    ? 'Bloqueado'
                                    : managedUser.status}
                          </span>
                        </td>
                        <td>{String(managedUser.created_at).slice(0, 10)}</td>
                        <td>{managedUser.last_login_at ? String(managedUser.last_login_at).slice(0, 10) : 'Sin accesos'}</td>
                        <td className="managed-user-actions-cell">
                          <div className="managed-user-actions">
                            {managedUser.id !== user?.id && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
                                  title="Editar datos"
                                  onClick={() => openManagedUserEditor(managedUser)}
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
                                  title="Restablecer contraseña"
                                  onClick={() => handleResetGlobalUserPassword(managedUser)}
                                >
                                  Restablecer clave
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
                                  title={managedUser.status === 'ACTIVE' ? 'Desactivar usuario' : 'Activar usuario'}
                                  onClick={() => handleGlobalUserStatus(managedUser)}
                                >
                                  {managedUser.status === 'ACTIVE' ? 'Desactivar' : 'Activar'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-xs"
                                  title="Eliminar usuario"
                                  onClick={() => beginManagedUserDeletion(managedUser)}
                                >
                                  Eliminar
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              className="btn btn-primary btn-xs managed-user-action-download"
                              title="Descargar copia Excel"
                              onClick={() => handleDownloadGlobalUserBackup(managedUser)}
                            >
                              Excel
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredManagedUsers.length === 0 && (
                      <tr><td colSpan={7} className="text-muted">
                        {managedUsers.length === 0
                          ? 'Todavía no hay usuarios registrados.'
                          : 'No se encontraron cuentas con esa búsqueda.'}
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </main>
      </div>

      {showManagedUserModal && (
        <div className="modal-backdrop">
          <div className="modal-card" role="dialog" aria-modal="true">
            <div className="modal-header">
              <h3>Crear usuario</h3>
              <button
                type="button"
                className="btn-close"
                onClick={closeManagedUserModal}
                disabled={creatingManagedUser}
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <form onSubmit={(event) => void handleCreateManagedUser(event)}>
              <div className="modal-body">
                {error && <div className="alert-error" role="alert">{error}</div>}
                <p className="text-muted">
                  Se creará una cuenta privada sin privilegios de administración global. La persona podrá cambiar sus datos de acceso después.
                </p>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="managed-user-first-name">Nombre</label>
                    <input
                      id="managed-user-first-name"
                      autoComplete="given-name"
                      value={managedUserForm.firstName}
                      onChange={(event) => setManagedUserForm({ ...managedUserForm, firstName: event.target.value })}
                      required
                      maxLength={80}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="managed-user-last-name">Apellido</label>
                    <input
                      id="managed-user-last-name"
                      autoComplete="family-name"
                      value={managedUserForm.lastName}
                      onChange={(event) => setManagedUserForm({ ...managedUserForm, lastName: event.target.value })}
                      required
                      maxLength={80}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="managed-user-username">Usuario</label>
                    <input
                      id="managed-user-username"
                      autoComplete="username"
                      value={managedUserForm.username}
                      onChange={(event) => setManagedUserForm({ ...managedUserForm, username: event.target.value })}
                      required
                      minLength={3}
                      maxLength={30}
                      pattern="[A-Za-z0-9._-]+"
                    />
                  </div>
                  <PasswordField
                    id="managed-user-password"
                    label="Contraseña inicial"
                    autoComplete="new-password"
                    value={managedUserForm.password}
                    onChange={(value) => setManagedUserForm({ ...managedUserForm, password: value })}
                    maxLength={128}
                  >
                    {managedUserForm.password.length > 0 && (
                      <div className="password-requirements" aria-live="polite">
                        <p>Tu contraseña debe cumplir los siguientes requisitos:</p>
                        <ul>
                          {managedUserPasswordRequirements.map((requirement) => (
                            <li key={requirement.label} className={requirement.met ? 'met' : ''}>
                              <span aria-hidden="true">{requirement.met ? '✓' : '○'}</span>
                              {requirement.label}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </PasswordField>
                    <PasswordField
                      id="managed-user-confirm-password"
                      label="Confirmar contraseña inicial"
                      autoComplete="new-password"
                      value={managedUserForm.confirmPassword}
                      onChange={(value) => setManagedUserForm({ ...managedUserForm, confirmPassword: value })}
                      maxLength={128}
                      invalid={
                        managedUserForm.confirmPassword.length > 0 &&
                        managedUserForm.password !== managedUserForm.confirmPassword
                      }
                    >
                      {managedUserForm.confirmPassword.length > 0 && (
                        <p className={managedUserForm.password === managedUserForm.confirmPassword
                          ? 'password-match'
                          : 'password-mismatch'}
                        >
                          {managedUserForm.password === managedUserForm.confirmPassword
                            ? '✓ Las contraseñas coinciden.'
                            : 'Las contraseñas no coinciden.'}
                        </p>
                      )}
                    </PasswordField>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={closeManagedUserModal}
                  disabled={creatingManagedUser}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={creatingManagedUser || !isManagedUserFormValid}
                >
                  {creatingManagedUser ? 'Creando…' : 'Crear cuenta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingManagedUser && (
        <div className="modal-backdrop">
          <div className="modal-card" role="dialog" aria-modal="true">
            <div className="modal-header">
              <h3>Editar usuario</h3>
              <button
                type="button"
                className="btn-close"
                onClick={closeManagedUserEditor}
                disabled={savingManagedUser}
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <form onSubmit={(event) => void handleUpdateManagedUser(event)}>
              <div className="modal-body">
                {error && <div className="alert-error" role="alert">{error}</div>}
                <p className="text-muted">
                  La contraseña se administra por separado mediante el restablecimiento de contraseña.
                </p>
                <div className="form-group">
                  <label htmlFor="edit-managed-user-full-name">Nombre y apellido</label>
                  <input
                    id="edit-managed-user-full-name"
                    autoComplete="name"
                    value={managedUserEditForm.fullName}
                    onChange={(event) => setManagedUserEditForm({
                      ...managedUserEditForm,
                      fullName: event.target.value,
                    })}
                    required
                    maxLength={150}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="edit-managed-user-username">Usuario</label>
                  <input
                    id="edit-managed-user-username"
                    autoComplete="username"
                    value={managedUserEditForm.username}
                    onChange={(event) => setManagedUserEditForm({
                      ...managedUserEditForm,
                      username: event.target.value,
                    })}
                    required
                    minLength={3}
                    maxLength={30}
                    pattern="[A-Za-z0-9._-]+"
                  />
                </div>
                <p className="text-muted">
                  Correo asociado: {managedUserEditForm.username.trim().toLowerCase()}@local.ar
                </p>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={closeManagedUserEditor}
                  disabled={savingManagedUser}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingManagedUser || !isManagedUserEditFormValid}
                >
                  {savingManagedUser ? 'Guardando…' : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {userDeletionFlow && (
        <div className="modal-backdrop">
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="delete-managed-user-title">
            <div className="modal-header">
              <h3 id="delete-managed-user-title">
                {userDeletionFlow.step === 'download' ? 'Antes de eliminar la cuenta' : 'Confirmar eliminación de cuenta'}
              </h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  if (!deletingManagedUser) {
                    setUserDeletionFlow(null);
                    setError(null);
                  }
                }}
                disabled={deletingManagedUser}
                aria-label="Cerrar"
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              {error && <div className="alert-error" role="alert">{error}</div>}
              {userDeletionFlow.step === 'download' ? (
                <>
                  <p>
                    ¿Querés descargar un Excel con la información asociada a{' '}
                    <strong>{userDeletionFlow.user.full_name}</strong> antes de continuar?
                  </p>
                  <p className="text-muted">
                    Si tiene tenants compartidos o historial contable/documental protegido, la cuenta se ocultará, se revocará su acceso y se conservarán esos registros.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Vas a quitar del listado la cuenta de{' '}
                    <strong>{userDeletionFlow.user.full_name}</strong> y revocar su acceso.
                  </p>
                  <p className="text-muted">
                    {userDeletionFlow.backupDownloaded
                      ? 'Se descargó una copia Excel antes de continuar.'
                      : 'Elegiste continuar sin descargar una copia Excel.'}
                    {' '}Si es seguro, se eliminará permanentemente junto con los datos de sus tenants privados. Si hay historial protegido o tenants compartidos, se conservará esa información y se anonimizará la cuenta. Los eventos históricos de auditoría no se modifican.
                  </p>
                </>
              )}
            </div>
            <div className="modal-footer">
              {userDeletionFlow.step === 'download' ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setUserDeletionFlow(null);
                      setError(null);
                    }}
                    disabled={deletingManagedUser}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={skipBackupBeforeManagedUserDeletion}
                    disabled={deletingManagedUser}
                  >
                    Continuar sin descargar
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void downloadBeforeManagedUserDeletion()}
                    disabled={deletingManagedUser}
                  >
                    Descargar Excel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      if (!deletingManagedUser) {
                        setError(null);
                        setUserDeletionFlow({ ...userDeletionFlow, step: 'download' });
                      }
                    }}
                    disabled={deletingManagedUser}
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setUserDeletionFlow(null);
                      setError(null);
                    }}
                    disabled={deletingManagedUser}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void confirmManagedUserDeletion()}
                    disabled={deletingManagedUser}
                  >
                    {deletingManagedUser ? 'Eliminando…' : 'Eliminar permanentemente'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {temporaryPassword && (
        <div className="modal-backdrop">
          <div className="modal-card modal-sm" role="dialog" aria-modal="true">
            <div className="modal-header">
              <h3>Contraseña temporal generada</h3>
              <button
                type="button"
                className="btn-close"
                onClick={() => setTemporaryPassword(null)}
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <div className="modal-body">
              <p>
                Compartí esta contraseña temporal con <strong>{temporaryPassword.username}</strong> por un canal seguro.
                Se solicitará una nueva contraseña en su próximo inicio de sesión.
              </p>
              <div className="form-group">
                <label htmlFor="temporary-password-result">Contraseña temporal (se muestra una sola vez)</label>
                <input
                  id="temporary-password-result"
                  type="text"
                  readOnly
                  value={temporaryPassword.password}
                  autoComplete="off"
                />
              </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setTemporaryPassword(null)}
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Company Modal */}
      {showCompanyModal && (
        <div className="modal-backdrop">
          <div className="modal-card modal-lg" role="dialog" aria-modal="true">
            <div className="modal-header">
              <h3>{editingCompany ? 'Editar Empresa' : 'Nueva Empresa'}</h3>
              <button
                type="button"
                className="btn-close"
                aria-label="Cerrar"
                onClick={() => setShowCompanyModal(false)}
                disabled={savingCompany}
              >
                ✕
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveCompany(e)}>
              <div className="modal-body">
                {error && <div className="alert-error" role="alert">{error}</div>}
                <p className="form-section-title">1. Identificación Fiscal y Legal</p>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>Razón Social</label>
                    <input
                      value={compForm.legalName}
                      onChange={(e) =>
                        setCompForm({ ...compForm, legalName: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Nombre Comercial / Fantasía</label>
                    <input
                      value={compForm.tradeName}
                      onChange={(e) =>
                        setCompForm({ ...compForm, tradeName: e.target.value })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label>CUIT (11 dígitos con Módulo 11)</label>
                    <input
                      className="mono"
                      placeholder="30-71009999-1"
                      value={compForm.cuit}
                      onChange={(e) =>
                        setCompForm({ ...compForm, cuit: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Actividad Principal</label>
                    <input
                      value={compForm.primaryActivity}
                      onChange={(e) =>
                        setCompForm({
                          ...compForm,
                          primaryActivity: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>

                <p className="form-section-title">2. Domicilio de Explotación</p>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>Calle y Número</label>
                    <input
                      value={compForm.fiscalAddress}
                      onChange={(e) =>
                        setCompForm({
                          ...compForm,
                          fiscalAddress: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label>Localidad</label>
                    <input
                      value={compForm.locality}
                      onChange={(e) =>
                        setCompForm({ ...compForm, locality: e.target.value })
                      }
                    />
                  </div>
                </div>
                <p className="form-section-title">3. Datos bancarios</p>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="company-cbu">CBU de la empresa</label>
                    <input
                      id="company-cbu"
                      className="mono"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="22 dígitos"
                      value={compForm.cbu}
                      onChange={(e) =>
                        setCompForm({ ...compForm, cbu: e.target.value })
                      }
                      required={!editingCompany || Boolean(editingCompany.cbu)}
                      aria-describedby="company-cbu-help"
                    />
                    <span id="company-cbu-help" className="text-muted">
                      Ingresá 22 dígitos; podés pegarlo con espacios.
                    </span>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowCompanyModal(false)}
                  disabled={savingCompany}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingCompany}
                >
                  {savingCompany ? 'Guardando…' : 'Guardar empresa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 10-Section Employee Dossier Modal */}
      {dossierTarget && selectedCompanyId && (
        <EmployeeDossierModal
          companyId={selectedCompanyId}
          employeeId={dossierTarget.employeeId}
          categories={categories}
          onClose={() => setDossierTarget(null)}
          onUpdated={() => {
            void loadSelectedCompany(selectedCompanyId);
            void loadWorkspaceData(selectedCompanyId);
          }}
        />
      )}

      {/* 6-Step Import Wizard Modal (Excel / CSV / PDF) */}
      {importModalTarget && (
        <ImportWizardModal
          defaultTargetEntity={importModalTarget}
          companyId={selectedCompanyId ?? undefined}
          companyName={selectedCompanyDetail?.company.legalName}
          onClose={() => setImportModalTarget(null)}
          onCompleted={() => {
            void loadWorkspaceData(selectedCompanyId);
          }}
        />
      )}

      {confirmationDialog && (
        <div className="modal-backdrop">
          <div
            className="modal-card modal-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmation-dialog-title"
            aria-describedby="confirmation-dialog-message"
          >
            <div className="modal-header">
              <h3 id="confirmation-dialog-title">{confirmationDialog.title}</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setConfirmationDialog(null)}
                disabled={confirmingAction}
                aria-label="Cerrar"
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <p
                id="confirmation-dialog-message"
                className="text-muted confirmation-message"
              >
                {confirmationDialog.message}
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmationDialog(null)}
                disabled={confirmingAction}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={`btn btn-${confirmationDialog.tone}`}
                onClick={() => void confirmPendingAction()}
                disabled={confirmingAction}
              >
                {confirmingAction
                  ? 'Procesando…'
                  : confirmationDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
