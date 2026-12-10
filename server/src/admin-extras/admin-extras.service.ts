import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MailQueueService } from '../queue/mail-queue.service';
import {
    ServiceKeyService,
    generateServiceKey,
    hashServiceKey,
    serviceKeyPreview,
} from '../auth/service-key.service';
import type { EmailPayload } from '../email/email.service';
import { DEFAULT_PROCESS_CATALOG } from '../common/process-catalog';
import { PermissionsService } from '../permissions/permissions.service';
import { EmailTemplateService, type ComposedEmail } from '../email/email-template.service';
import { WebhookService } from '../integrations/webhook.service';
import { GoodsReceiptsService } from '../goods-receipts/goods-receipts.service';
import { TenancyService } from '../tenancy/tenancy.service';
import {
    NOTIFICATION_EVENTS,
    NOTIFICATION_EVENT_KEYS,
} from '../notifications/notification-events';

const ADMIN_SETTINGS_KEY = 'admin-settings';

/**
 * How long after their last request a user still counts as signed in.
 * Comfortably longer than the dashboard's own poll interval so an idle-but-open
 * session is not flickering in and out of the count.
 */
const ACTIVE_SESSION_WINDOW_MS = 15 * 60 * 1000;

/**
 * Maps each email trigger to the Prisma model whose fields are exposed as
 * template variables ("the concerned table"), plus context-only variables
 * that exist at send time but not on the table (links, company name, …).
 */
const EMAIL_TRIGGER_SOURCES: Record<string, { model?: string; extras?: string[] }> = {
    // HR
    'Leave Request Submitted': { model: 'LeaveRequest' },
    'Leave Request Approved': { model: 'LeaveRequest' },
    'Leave Request Rejected': { model: 'LeaveRequest' },
    'Payroll Processed': { model: 'PayrollRun' },
    'Appraisal Cycle Opened': { model: 'Appraisal' },
    'Employee Onboarding Initiated': { model: 'Employee' },
    'Salary Advance Requested': { model: 'Claim' },
    // Procurement
    'Purchase Request Submitted': { model: 'PurchaseRequest' },
    'Purchase Request Approved': { model: 'PurchaseRequest' },
    'Purchase Order Approved': { model: 'PurchaseOrder' },
    'Send RFQ to Supplier': { model: 'SentRFQ', extras: ['supplier_name', 'supplier_email'] },
    'Send PO to Supplier': { model: 'PurchaseOrder', extras: ['supplier_name', 'supplier_email'] },
    'Invoice Received': { model: 'PurchaseInvoice' },
    'Invoice Overdue': { model: 'PurchaseInvoice' },
    'Material Request Approved': { model: 'MaterialRequest' },
    'Request Payment Confirmation': { model: 'Payment' },
    // Finance
    'Payment Processed': { model: 'Payment' },
    'Budget Exceeded': { model: 'Budget' },
    'Journal Entry Approved': { model: 'JournalEntry' },
    'Approval Notifications': { model: 'ApprovalRequest' },
    'WHT Certificate Generated': { model: 'Payment' },
    // Projects
    'Project Created': { model: 'Project' },
    'Milestone Completed': { model: 'Timeline' },
    'Project Delayed': { model: 'ProjectDelay' },
    'Resource Assigned': { model: 'ResourceAllocation' },
    'Contract Signed': { model: 'Contractor' },
    // ESS
    'Expense Claim Submitted': { model: 'Claim' },
    'Expense Claim Approved': { model: 'Claim' },
    'Travel Advance Requested': { model: 'Claim' },
    'Reimbursement Processed': { model: 'Claim' },
    // Admin
    'New User Created': { model: 'User', extras: ['activation_link', 'company_name'] },
    'Role Changed': { model: 'User', extras: ['role_name', 'company_name'] },
    'System Alert': { extras: ['system_message', 'action_date', 'company_name'] },
    'Login Failure (Threshold)': { model: 'User', extras: ['action_date', 'company_name'] },
    'Password Reset Requested': { model: 'User', extras: ['reset_link', 'company_name'] },
    // Storefront
    'Material Transferred': { model: 'StockTransfer' },
    'Low Stock Alert': { model: 'StoreItem', extras: ['material_name', 'store_name'] },
    'Stock Adjustment Made': { model: 'StockMovement' },
    'Procurement Request Sent': { model: 'MaterialRequest' },
};

/** Fields that make no sense as email variables. */
const EXCLUDED_VARIABLE_FIELDS = new Set(['password']);

function toSnakeCase(name: string): string {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

@Injectable()
export class AdminExtrasService {
    private readonly logger = new Logger(AdminExtrasService.name);

    constructor(
        private prisma: PrismaService,
        private mailQueue: MailQueueService,
        private serviceKeys: ServiceKeyService,
        private permissions: PermissionsService,
        private emailTemplates: EmailTemplateService,
        private webhooks: WebhookService,
        private goodsReceipts: GoodsReceiptsService,
        private tenancy: TenancyService,
    ) { }

    private settingsFilePath = path.join(process.cwd(), 'data', 'admin-settings.json');

    private readonly pendingInviteStatuses = ['pending_invite', 'invited', 'pending invite'];

    private allApps = ['construction', 'finance', 'hr', 'procurement', 'admin', 'ess', 'storefront'];

    /**
     * Non-admin roles the backend's @Roles(...) decorators already enforce.
     * Seeded on demand by ensureBaseRoles() so role dropdowns and guards agree.
     */
    private static readonly BASE_ROLES: { name: string; description: string; appScope: string[] }[] = [
        { name: 'Employee', description: 'Standard employee with self-service access', appScope: ['ess'] },
        { name: 'Manager', description: 'Line manager who approves their team\'s requests', appScope: ['ess', 'hr'] },
        { name: 'Team Lead', description: 'Team lead with task and resource assignment rights', appScope: ['ess', 'construction'] },
        { name: 'Approver', description: 'Reviews and approves submitted requests', appScope: ['ess'] },
        { name: 'HR Manager', description: 'Manages employees, payroll, leave and HR setup', appScope: ['ess', 'hr'] },
        { name: 'Finance Manager', description: 'Manages accounting, budgets and payments', appScope: ['ess', 'finance'] },
        { name: 'Procurement Manager', description: 'Manages suppliers, RFQs and purchase orders', appScope: ['ess', 'procurement'] },
        { name: 'Project Manager', description: 'Manages construction projects and delivery', appScope: ['ess', 'construction'] },
        { name: 'Resource Manager', description: 'Plans and allocates labour, plant and materials', appScope: ['ess', 'construction'] },
        { name: 'Compliance Officer', description: 'Reviews compliance documents and supplier vetting', appScope: ['ess', 'procurement'] },
    ];
    private readonly rolePermissionKeys = ['view', 'create', 'edit', 'approve', 'delete'];

    // Single source of truth for the system process catalog, shared with
    // PermissionsService so role configuration and enforcement read one list.
    private readonly defaultProcessCatalog = DEFAULT_PROCESS_CATALOG;

    // Nigerian defaults: BuildOS is deployed for a Nigerian construction group.
    // Only the fallback for a fresh install — Admin → General Settings overrides
    // them and is what every formatter actually reads.
    private readonly defaultGeneralSettings = {
        currency: 'NGN',
        currencySymbol: '₦',
        timezone: 'Africa/Lagos',
        dateFormat: 'DD/MM/YYYY',
        timeFormat: '24',
        numberFormat: '1,234.56',
        fiscalYearStart: '01',
        language: 'en',
    };

    private readonly defaultStoreLevels = [
        { level: 1, name: 'Central Store', description: 'Primary warehouse — controls inventory distribution company-wide', color: 'teal', maxCount: 2 },
        { level: 2, name: 'Regional Hub', description: 'Non-project stores serving multiple projects (regions, zones, departments)', color: 'blue', maxCount: 5 },
        { level: 3, name: 'Project Store', description: 'Assigned to a specific project, receives materials from Level 1 or 2', color: 'purple', maxCount: null },
    ];

    private readonly defaultCurrencyOptions = [
        { label: 'US Dollar', value: 'USD', meta: '$' },
        { label: 'Euro', value: 'EUR', meta: '€' },
        { label: 'British Pound', value: 'GBP', meta: '£' },
        { label: 'Japanese Yen', value: 'JPY', meta: '¥' },
        { label: 'Chinese Yuan', value: 'CNY', meta: '¥' },
        { label: 'Indian Rupee', value: 'INR', meta: '₹' },
        { label: 'Nigerian Naira', value: 'NGN', meta: '₦' },
        { label: 'UAE Dirham', value: 'AED', meta: 'د.إ' },
        { label: 'Saudi Riyal', value: 'SAR', meta: '﷼' },
        { label: 'South African Rand', value: 'ZAR', meta: 'R' },
    ];

    private readonly defaultUnits = [
        { id: 'u-tonnes', name: 'Tonnes', abbreviation: 'Tonnes', category: 'Weight' },
        { id: 'u-bags', name: 'Bags', abbreviation: 'Bags', category: 'Count' },
        { id: 'u-metres', name: 'Metres', abbreviation: 'Metres', category: 'Length' },
        { id: 'u-sheets', name: 'Sheets', abbreviation: 'Sheets', category: 'Count' },
        { id: 'u-rolls', name: 'Rolls', abbreviation: 'Rolls', category: 'Count' },
        { id: 'u-units', name: 'Units', abbreviation: 'Units', category: 'Count' },
        { id: 'u-cartons', name: 'Cartons', abbreviation: 'Cartons', category: 'Count' },
        { id: 'u-litres', name: 'Litres', abbreviation: 'Litres', category: 'Volume' },
        { id: 'u-buckets', name: 'Buckets', abbreviation: 'Buckets', category: 'Count' },
    ];

    private buildFullAdminPermissions(processCatalog: any[]) {
        const processPermissions = Object.fromEntries(
            (Array.isArray(processCatalog) ? processCatalog : []).map((proc: any) => [
                String(proc?.id ?? ''),
                {
                    view: true,
                    create: true,
                    edit: true,
                    approve: true,
                    delete: true,
                },
            ]),
        );

        const appAccess = Object.fromEntries(this.allApps.map((app) => [app, true]));

        return {
            processPermissions,
            appAccess,
            navAccess: {},
        };
    }

    private normalizeRolePermissionState(
        input: any,
        fallback?: {
            processPermissions?: Record<string, any>;
            appAccess?: Record<string, boolean>;
            navAccess?: Record<string, boolean>;
        },
    ) {
        const source = input && typeof input === 'object' ? input : fallback ?? {};

        const processPermissionsSource =
            source?.processPermissions && typeof source.processPermissions === 'object'
                ? source.processPermissions
                : {};
        const appAccessSource = source?.appAccess && typeof source.appAccess === 'object' ? source.appAccess : {};
        const navAccessSource = source?.navAccess && typeof source.navAccess === 'object' ? source.navAccess : {};

        const processPermissions: Record<string, Record<string, boolean>> = {};
        for (const [processId, processPerms] of Object.entries(processPermissionsSource)) {
            if (!processId) continue;
            const normalizedPerms = Object.fromEntries(
                this.rolePermissionKeys.map((key) => [key, Boolean((processPerms as any)?.[key])]),
            );
            processPermissions[processId] = normalizedPerms;
        }

        const appAccess = Object.fromEntries(
            this.allApps.map((app) => [app, Boolean((appAccessSource as any)?.[app])]),
        ) as Record<string, boolean>;

        const navAccess: Record<string, boolean> = {};
        for (const [navId, allowed] of Object.entries(navAccessSource)) {
            if (!navId) continue;
            navAccess[navId] = Boolean(allowed);
        }

        return { processPermissions, appAccess, navAccess };
    }

    private encodeRolePermissionState(state: {
        processPermissions: Record<string, Record<string, boolean>>;
        appAccess: Record<string, boolean>;
        navAccess: Record<string, boolean>;
    }) {
        const appScope = this.allApps.filter((app) => Boolean(state.appAccess?.[app]));
        const inheritedRoles: string[] = [];

        for (const [processId, processPerms] of Object.entries(state.processPermissions ?? {})) {
            for (const key of this.rolePermissionKeys) {
                if ((processPerms as any)?.[key]) {
                    inheritedRoles.push(`proc:${processId}:${key}`);
                }
            }
        }

        for (const [navId, allowed] of Object.entries(state.navAccess ?? {})) {
            if (allowed) {
                inheritedRoles.push(`nav:${navId}`);
            }
        }

        return {
            appScope,
            inheritedRoles: Array.from(new Set(inheritedRoles)),
        };
    }

    private decodeRolePermissionState(role: any) {
        const appAccess = Object.fromEntries(this.allApps.map((app) => [app, false])) as Record<string, boolean>;
        for (const app of Array.isArray(role?.appScope) ? role.appScope : []) {
            const normalized = String(app || '').trim().toLowerCase();
            if (this.allApps.includes(normalized)) {
                appAccess[normalized] = true;
            }
        }

        const processPermissions: Record<string, Record<string, boolean>> = {};
        const navAccess: Record<string, boolean> = {};

        for (const entry of Array.isArray(role?.inheritedRoles) ? role.inheritedRoles : []) {
            const raw = String(entry || '');
            if (raw.startsWith('proc:')) {
                const [, processId, key] = raw.split(':');
                if (!processId || !key || !this.rolePermissionKeys.includes(key)) continue;
                const current = processPermissions[processId] || Object.fromEntries(this.rolePermissionKeys.map((k) => [k, false]));
                current[key] = true;
                processPermissions[processId] = current;
            } else if (raw.startsWith('nav:')) {
                const navId = raw.slice(4);
                if (!navId) continue;
                navAccess[navId] = true;
            }
        }

        return {
            processPermissions,
            appAccess,
            navAccess,
        };
    }

    private normalizeBaseUrl(value: string): string {
        return String(value || '').trim().replace(/\/$/, '');
    }

    private normalizeStatus(status: unknown): string {
        const raw = String(status ?? '').trim().toLowerCase();
        if (raw === 'active') return 'Active';
        if (raw === 'inactive') return 'Inactive';
        if (this.pendingInviteStatuses.includes(raw)) return 'pending_invite';
        return String(status ?? '').trim();
    }

    private isPendingInviteStatus(status: unknown): boolean {
        const raw = String(status ?? '').trim().toLowerCase();
        return this.pendingInviteStatuses.includes(raw);
    }

    private async resolveCompanyUserIdPrefix(): Promise<string> {
        const companyId = this.roleCompanyId();
        const profile = await this.prisma.company
            .findUnique({ where: { id: companyId }, select: { name: true } })
            .catch(() => null);

        const words = String(profile?.name ?? 'BuildOS')
            .replace(/[^a-zA-Z0-9\s]/g, ' ')
            .trim()
            .split(/\s+/)
            .filter(Boolean);

        const prefix = words.length > 1
            ? words.map((word) => word[0]).join('')
            : String(words[0] ?? 'BOS').slice(0, 3);

        return prefix.toUpperCase().slice(0, 4) || 'BOS';
    }

    private formatBusinessUserId(user: { id: string; createdAt?: Date | string }, prefix: string): string {
        const created = user.createdAt ? new Date(user.createdAt) : new Date();
        const yymm = `${String(created.getUTCFullYear()).slice(-2)}${String(created.getUTCMonth() + 1).padStart(2, '0')}`;
        const suffix = user.id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase().padStart(6, '0');
        return `${prefix}-${yymm}-${suffix}`;
    }

    private async ensureUserId(
        user: { id: string; createdAt?: Date | string; userId?: string | null },
        prefix: string,
    ): Promise<string> {
        const existing = String(user.userId ?? '').trim();
        if (existing) {
            return existing;
        }

        const generated = this.formatBusinessUserId(user, prefix);
        await this.prisma.user.update({
            where: { id: user.id },
            data: { userId: generated },
        });
        return generated;
    }

    private shapeUserResponse(
        user: {
            id: string;
            userId?: string | null;
            name: string;
            email: string;
            role: string;
            department: string | null;
            phone: string | null;
            status: string;
            lastLogin?: Date | null;
            assignedApps: string[];
            permissionOverrides?: string[];
            createdAt: Date;
        },
        prefix: string,
    ) {
        const overrides = Array.isArray(user.permissionOverrides)
            ? user.permissionOverrides
            : [];

        return {
            ...user,
            status: this.normalizeStatus(user.status),
            userId: String(user.userId ?? '').trim() || this.formatBusinessUserId(user, prefix),
            // How many process permissions this user has explicitly granted or
            // revoked on top of their role. Surfaced on the list so the Active
            // Overrides column can report it without resolving each user's full
            // permission set — nav grants are excluded because the column counts
            // process overrides.
            overrideCount: overrides.filter(
                (entry) =>
                    String(entry).startsWith('proc:') || String(entry).startsWith('deny:'),
            ).length,
        };
    }

    private formatRoleResponse(role: any) {
        return {
            ...role,
            permissions: this.decodeRolePermissionState(role),
        };
    }

    private roleCompanyId(): string {
        return this.tenancy.currentCompanyId?.() || 'company_default';
    }

    private async ensureAdminRole() {
        const companyId = this.roleCompanyId();
        const settings = await this.readAdminSettings();
        const fullPermissions = this.buildFullAdminPermissions(
            this.mergeProcessCatalog(settings.processCatalog),
        );
        const encoded = this.encodeRolePermissionState(this.normalizeRolePermissionState(fullPermissions));

        await this.prisma.appRole.upsert({
            where: { companyId_name: { companyId, name: 'Admin' } },
            create: {
                companyId,
                name: 'Admin',
                description: 'System administrator with unrestricted access',
                isSuper: true,
                appScope: encoded.appScope,
                inheritedRoles: encoded.inheritedRoles,
            },
            update: {
                description: 'System administrator with unrestricted access',
                isSuper: true,
                appScope: encoded.appScope,
                inheritedRoles: encoded.inheritedRoles,
            },
        });

        await this.ensureBaseRoles();
    }

    /**
     * The backend's @Roles(...) guards reference role names that had no matching
     * AppRole row, so the Admin → Roles list and every role dropdown only ever
     * offered "Admin". That left callers inventing unbacked strings (employee
     * onboarding used to hard-code role: 'employee'). These upserts give every
     * guard-referenced role a real row; appScope mirrors the modules each role
     * is expected to reach. Role matching is case-insensitive in RolesGuard, so
     * "Employee" here satisfies @Roles('employee').
     */
    private async ensureBaseRoles() {
        const companyId = this.roleCompanyId();
        for (const role of AdminExtrasService.BASE_ROLES) {
            await this.prisma.appRole.upsert({
                where: { companyId_name: { companyId, name: role.name } },
                create: { companyId, name: role.name, description: role.description, appScope: role.appScope },
                // Only backfill the description/scope of a role nobody has customised;
                // an admin editing permissions in the UI must not be overwritten here.
                update: {},
            });
        }
    }

    /**
     * Resolves a caller-supplied role string to the canonical AppRole.name, so a
     * user can never be created against a role that does not exist. Matching is
     * case- and separator-insensitive ("hr-manager", "HR Manager", "hr manager"
     * all resolve to "HR Manager") because RolesGuard compares case-insensitively
     * and callers historically passed kebab-case guard strings.
     */
    private async resolveRoleName(role: string): Promise<string> {
        await this.ensureAdminRole();
        const canonical = (value: string) => value.trim().toLowerCase().replace(/[\s_-]+/g, '');
        const target = canonical(role);
        const roles = await this.prisma.appRole.findMany({
            where: { companyId: this.roleCompanyId() },
            select: { name: true },
        });
        const match = roles.find((r) => canonical(r.name) === target);
        if (!match) {
            const available = roles.map((r) => r.name).sort().join(', ');
            throw new BadRequestException(
                `Unknown role "${role}". Available roles: ${available}`,
            );
        }
        return match.name;
    }

    private async loadRawAdminSettings(): Promise<Record<string, any>> {
        const settingsKey = this.tenancy.settingsKey(ADMIN_SETTINGS_KEY);
        // Primary store: database (survives restarts/redeploys, shared across instances).
        try {
            const row = await this.prisma.systemSetting.findUnique({ where: { key: settingsKey } });
            if (row && row.value && typeof row.value === 'object' && !Array.isArray(row.value)) {
                return row.value as Record<string, any>;
            }
        } catch (error) {
            this.logger.warn(`Could not read admin settings from database: ${(error as Error).message}`);
        }

        // A tenant without a settings row starts from defaults. It must never
        // inherit another company's legacy file or global database document.
        if (settingsKey !== ADMIN_SETTINGS_KEY) return {};

        // Legacy fallback: migrate the on-disk JSON file into the database once.
        try {
            const raw = await fs.readFile(this.settingsFilePath, 'utf-8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                await this.prisma.systemSetting
                    .upsert({
                        where: { key: ADMIN_SETTINGS_KEY },
                        create: { key: ADMIN_SETTINGS_KEY, value: parsed },
                        update: {},
                    })
                    .catch(() => undefined);
                return parsed;
            }
        } catch {
            // No legacy file — fall through to defaults.
        }

        return {};
    }

    private async readAdminSettings() {
        const parsed = await this.loadRawAdminSettings();
        return {
            issueTypes: Array.isArray(parsed.issueTypes) ? parsed.issueTypes : [],
            changeCategories: Array.isArray(parsed.changeCategories) ? parsed.changeCategories : [],
            processCatalog: Array.isArray(parsed.processCatalog) ? parsed.processCatalog : [],
            processWorkflows: Array.isArray(parsed.processWorkflows) ? parsed.processWorkflows : [],
            emailConfigs: Array.isArray(parsed.emailConfigs) ? parsed.emailConfigs : [],
            apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
            webhooks: Array.isArray(parsed.webhooks) ? parsed.webhooks : [],
            reportTemplates: Array.isArray(parsed.reportTemplates) ? parsed.reportTemplates : [],
            emailTemplates: Array.isArray(parsed.emailTemplates) ? parsed.emailTemplates : [],
            notificationRules: Array.isArray(parsed.notificationRules) ? parsed.notificationRules : [],
            reportSchedules: Array.isArray(parsed.reportSchedules) ? parsed.reportSchedules : [],
            generalSettings: parsed?.generalSettings && typeof parsed.generalSettings === 'object'
                ? { ...this.defaultGeneralSettings, ...parsed.generalSettings }
                : { ...this.defaultGeneralSettings },
            currencyOptions: Array.isArray(parsed?.currencyOptions)
                ? parsed.currencyOptions
                    .map((item: any) => ({
                        label: String(item?.label ?? '').trim(),
                        value: String(item?.value ?? '').trim().toUpperCase(),
                        meta: String(item?.meta ?? '').trim(),
                    }))
                    .filter((item: any) => item.label && item.value)
                : [...this.defaultCurrencyOptions],
            storeLevels: Array.isArray(parsed?.storeLevels) && parsed.storeLevels.length
                ? parsed.storeLevels
                : [...this.defaultStoreLevels],
            storeThresholds: Array.isArray(parsed?.storeThresholds) ? parsed.storeThresholds : [],
            units: Array.isArray(parsed?.units) && parsed.units.length
                ? parsed.units
                : [...this.defaultUnits],
            unitCategories: Array.isArray(parsed?.unitCategories) && parsed.unitCategories.length
                ? parsed.unitCategories
                : [...new Set(this.defaultUnits.map((unit) => unit.category)), 'Area', 'Custom'],
        };
    }

    private async writeAdminSettings(data: {
        issueTypes: any[];
        changeCategories: any[];
        processCatalog: any[];
        processWorkflows: any[];
        emailConfigs?: any[];
        apiKeys?: any[];
        webhooks?: any[];
        reportTemplates?: any[];
        generalSettings: any;
        currencyOptions: any[];
        storeLevels?: any[];
        storeThresholds?: any[];
        units?: any[];
        unitCategories?: string[];
        emailTemplates?: any[];
        notificationRules?: any[];
        reportSchedules?: any[];
    }) {
        // Persist as a single JSON document in the database. JSON round-trip
        // strips any `undefined` values which Prisma's Json input rejects.
        const value = JSON.parse(JSON.stringify(data));
        const settingsKey = this.tenancy.settingsKey(ADMIN_SETTINGS_KEY);
        await this.prisma.systemSetting.upsert({
            where: { key: settingsKey },
            create: { key: settingsKey, value },
            update: { value },
        });
    }

    async getStoreLevels() {
        const settings = await this.readAdminSettings();
        return settings.storeLevels;
    }

    async updateStoreLevels(levels: any[]) {
        if (!Array.isArray(levels)) throw new BadRequestException('Store levels must be an array');
        const normalized = levels.map((l: any) => ({
            level: Number(l?.level),
            name: String(l?.name ?? '').trim(),
            description: String(l?.description ?? '').trim(),
            color: String(l?.color ?? 'teal').trim() || 'teal',
            maxCount:
                l?.maxCount === null || l?.maxCount === undefined || l?.maxCount === ''
                    ? null
                    : Number(l.maxCount),
        }));
        if (normalized.some((l) => !l.level || !l.name)) {
            throw new BadRequestException('Each store level requires a level number and name');
        }
        const settings = await this.readAdminSettings();
        const previous: any[] = Array.isArray(settings.storeLevels) ? settings.storeLevels : [];
        settings.storeLevels = normalized;
        await this.writeAdminSettings(settings);

        // Stores record their level by its name, and the maximum-stores cap is
        // matched on that name, so a rename used to orphan every existing store
        // of that level: the cap stopped applying and the store's type no longer
        // matched any configured level. The rename is carried onto them.
        for (const level of normalized) {
            const before = previous.find((p) => Number(p?.level) === level.level);
            const oldName = String(before?.name ?? '').trim();
            if (!oldName || oldName.toLowerCase() === level.name.toLowerCase()) continue;
            await this.prisma.store
                .updateMany({
                    where: { type: { equals: oldName, mode: 'insensitive' } },
                    data: { type: level.name },
                })
                .catch((error) =>
                    this.logger.warn(
                        `Renamed store level "${oldName}" to "${level.name}" but could not update existing stores: ${(error as Error).message}`,
                    ),
                );
        }

        return settings.storeLevels;
    }

    async getStoreThresholds() {
        const settings = await this.readAdminSettings();
        return settings.storeThresholds;
    }

    async updateStoreThresholds(thresholds: any[]) {
        if (!Array.isArray(thresholds)) throw new BadRequestException('Store thresholds must be an array');
        const normalized = thresholds.map((t: any) => ({
            id: String(t?.id ?? '').trim() || crypto.randomUUID(),
            storeName: String(t?.storeName ?? '').trim(),
            storeType: t?.storeType === 'Project' ? 'Project' : 'General',
            lowStockQty: Number(t?.lowStockQty ?? 0),
            outOfStockQty: Number(t?.outOfStockQty ?? 0),
            unit: String(t?.unit ?? '%').trim() || '%',
        }));
        if (normalized.some((t) => !t.storeName)) {
            throw new BadRequestException('Each store threshold requires a store name');
        }
        const settings = await this.readAdminSettings();
        settings.storeThresholds = normalized;
        await this.writeAdminSettings(settings);
        return settings.storeThresholds;
    }

    async getGeneralSettings() {
        const settings = await this.readAdminSettings();
        return {
            generalSettings: settings.generalSettings,
            currencyOptions: settings.currencyOptions,
        };
    }

    async updateGeneralSettings(data: any) {
        const settings = await this.readAdminSettings();
        const nextGeneralSettings = {
            ...this.defaultGeneralSettings,
            ...(data?.generalSettings ?? {}),
        };

        const rawCurrencyOptions = Array.isArray(data?.currencyOptions)
            ? data.currencyOptions
            : settings.currencyOptions;
        const normalizedCurrencyOptions = rawCurrencyOptions
            .map((item: any) => ({
                label: String(item?.label ?? '').trim(),
                value: String(item?.value ?? '').trim().toUpperCase(),
                meta: String(item?.meta ?? '').trim(),
            }))
            .filter((item: any) => item.label && item.value);

        if (!nextGeneralSettings.currency) {
            throw new BadRequestException('Default currency is required');
        }
        if (!normalizedCurrencyOptions.some((item: any) => item.value === nextGeneralSettings.currency)) {
            throw new BadRequestException('Default currency must exist in currency options');
        }

        settings.generalSettings = nextGeneralSettings;
        settings.currencyOptions = normalizedCurrencyOptions;
        await this.writeAdminSettings(settings);

        return {
            generalSettings: settings.generalSettings,
            currencyOptions: settings.currencyOptions,
        };
    }

    private normalizeProcessCatalogItem(input: any) {
        const id = String(input?.id ?? '').trim() || crypto.randomUUID();
        const label = String(input?.label ?? '').trim();
        const app = String(input?.app ?? '').trim();
        const description = String(input?.description ?? '').trim();

        if (!label) throw new BadRequestException('Process label is required');
        if (!app) throw new BadRequestException('Process app is required');

        // `actions` is the set of permissions this process supports. Anything not
        // listed is omitted from the permission matrices rather than shown as an
        // unticked box, so a verb with no workflow behind it cannot be granted.
        // An omitted list means the full lifecycle.
        const known = ['view', 'create', 'edit', 'approve', 'delete'];
        const actions = Array.isArray(input?.actions)
            ? (input.actions as unknown[])
                .map((a) => String(a).trim().toLowerCase())
                .filter((a) => known.includes(a))
            : known;
        if (actions.length === 0) {
            throw new BadRequestException('A process must support at least one permission');
        }

        // Kept consistent rather than independently settable: a process requires
        // approval exactly when it exposes the Approve permission.
        const requiresApproval = actions.includes('approve');

        return {
            id,
            label,
            app,
            description,
            actions,
            requiresApproval,
        };
    }

    // Merge the module-derived default catalog with any persisted custom items.
    // Persisted entries override defaults by id, so the developed module
    // processes are always present while custom additions and edits are kept.
    private mergeProcessCatalog(persisted: any[]) {
        const byId = new Map<string, any>();
        for (const item of this.defaultProcessCatalog) {
            byId.set(item.id, item);
        }
        for (const item of Array.isArray(persisted) ? persisted : []) {
            const id = String(item?.id ?? '').trim();
            if (id && id !== 'p_store_requests') byId.set(id, item);
        }
        return Array.from(byId.values());
    }

    async findProcessCatalog() {
        const settings = await this.readAdminSettings();
        return this.mergeProcessCatalog(settings.processCatalog);
    }

    async createProcessCatalogItem(data: any) {
        const settings = await this.readAdminSettings();
        const next = this.normalizeProcessCatalogItem(data);

        if (this.mergeProcessCatalog(settings.processCatalog).some((item: any) => item.id === next.id)) {
            throw new ConflictException('Process id already exists');
        }

        settings.processCatalog.push(next);
        await this.writeAdminSettings(settings);
        await this.ensureAdminRole();
        return next;
    }

    async updateProcessCatalogItem(id: string, data: any) {
        const settings = await this.readAdminSettings();
        const idx = settings.processCatalog.findIndex((item: any) => item.id === id);

        if (idx >= 0) {
            const merged = {
                ...settings.processCatalog[idx],
                ...data,
                id,
            };
            settings.processCatalog[idx] = this.normalizeProcessCatalogItem(merged);
        } else {
            // Editing a default (module-derived) process — persist an override
            // so the change is saved without losing the rest of the catalog.
            const fallback = this.defaultProcessCatalog.find((item: any) => item.id === id);
            if (!fallback) throw new BadRequestException('Process not found');
            const merged = {
                ...fallback,
                ...data,
                id,
            };
            settings.processCatalog.push(this.normalizeProcessCatalogItem(merged));
        }

        await this.writeAdminSettings(settings);
        await this.ensureAdminRole();
        return settings.processCatalog.find((item: any) => item.id === id);
    }

    async deleteProcessCatalogItem(id: string) {
        const settings = await this.readAdminSettings();
        settings.processCatalog = settings.processCatalog.filter((item: any) => item.id !== id);
        settings.processWorkflows = settings.processWorkflows.filter((item: any) => item.processId !== id);
        await this.writeAdminSettings(settings);
        await this.ensureAdminRole();
        return { ok: true };
    }

    private normalizeProcessWorkflowItem(input: any) {
        const id = String(input?.id ?? '').trim() || crypto.randomUUID();
        const processId = String(input?.processId ?? '').trim();
        const process = String(input?.process ?? '').trim();
        const app = String(input?.app ?? '').trim();
        const workflowType = String(input?.workflowType ?? '').trim().toLowerCase();

        if (!processId) throw new BadRequestException('Workflow processId is required');
        if (!process) throw new BadRequestException('Workflow process is required');
        if (!app) throw new BadRequestException('Workflow app is required');
        if (!['single', 'group', 'tier'].includes(workflowType)) {
            throw new BadRequestException('Workflow type must be one of single, group, or tier');
        }

        const approver = input?.approver ? String(input.approver).trim() : undefined;
        const groupApprovers = Array.isArray(input?.groupApprovers)
            ? input.groupApprovers.map((item: any) => String(item).trim()).filter(Boolean)
            : undefined;
        // Group approval mode: 'any' (OR \u2014 a single approver suffices) or
        // 'all' (AND \u2014 every listed approver must approve). Defaults to 'all'
        // so workflows persisted before this field existed keep their stricter
        // behaviour. Only meaningful for group workflows.
        const groupApprovalModeRaw = String(input?.groupApprovalMode ?? '').trim().toLowerCase();
        const groupApprovalMode =
            workflowType === 'group'
                ? (groupApprovalModeRaw === 'any' ? 'any' : 'all')
                : undefined;
        const tierLevels = Array.isArray(input?.tierLevels)
            ? input.tierLevels.map((item: any, index: number) => ({
                level: Number(item?.level ?? index + 1),
                approver: String(item?.approver ?? '').trim(),
                condition: String(item?.condition ?? '').trim(),
            }))
            : undefined;

        return {
            id,
            processId,
            process,
            app,
            workflowType,
            approver,
            groupApprovers,
            groupApprovalMode,
            tierLevels,
        };
    }

    async findProcessWorkflows() {
        const settings = await this.readAdminSettings();
        // The legacy Incoming Store Requests workflow duplicated Material
        // Request Approval. Keep only the canonical p_material_requests entry.
        const nonApprovalProcesses = new Set([
            'p_purchase_requests',
            'p_supplier_quotes',
            'p_purchase_orders',
            'p_goods_receipt',
        ]);
        return settings.processWorkflows.filter((item: any) =>
            item.processId !== 'p_store_requests' && !nonApprovalProcesses.has(item.processId),
        );
    }

    async createProcessWorkflow(data: any) {
        const settings = await this.readAdminSettings();
        const next = this.normalizeProcessWorkflowItem(data);

        if (['p_purchase_requests', 'p_supplier_quotes', 'p_purchase_orders', 'p_goods_receipt'].includes(next.processId)) {
            throw new BadRequestException('This process does not require an approval workflow.');
        }
        const process = settings.processCatalog.find((item: any) => item.id === next.processId)
            ?? this.defaultProcessCatalog.find((item: any) => item.id === next.processId);
        if (!process || process.requiresApproval === false || !process.actions?.includes('approve')) {
            throw new BadRequestException('This process does not require an approval workflow.');
        }

        if (settings.processWorkflows.some((item: any) => item.id === next.id)) {
            throw new ConflictException('Workflow id already exists');
        }
        if (settings.processWorkflows.some((item: any) => item.processId === next.processId)) {
            throw new ConflictException('A workflow is already configured for this process');
        }

        settings.processWorkflows.push(next);
        await this.writeAdminSettings(settings);
        return next;
    }

    async updateProcessWorkflow(id: string, data: any) {
        const settings = await this.readAdminSettings();
        const idx = settings.processWorkflows.findIndex((item: any) => item.id === id);
        if (idx < 0) throw new BadRequestException('Workflow not found');

        const merged = {
            ...settings.processWorkflows[idx],
            ...data,
            id,
        };
        const normalized = this.normalizeProcessWorkflowItem(merged);
        if (settings.processWorkflows.some((item: any, i: number) => i !== idx && item.processId === normalized.processId)) {
            throw new ConflictException('A workflow is already configured for this process');
        }
        settings.processWorkflows[idx] = normalized;
        await this.writeAdminSettings(settings);
        return settings.processWorkflows[idx];
    }

    async deleteProcessWorkflow(id: string) {
        const settings = await this.readAdminSettings();
        settings.processWorkflows = settings.processWorkflows.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { ok: true };
    }

    private async sendInviteEmail(email: string, name: string, activationLink: string): Promise<void> {
        const companyProfile = await this.prisma.company
            .findUnique({ where: { id: this.roleCompanyId() } })
            .catch(() => null);
        const companyName = String(companyProfile?.name ?? '').trim() || 'BuildOS';

        // Admin-configured template ("New User Created") takes
        // precedence over the built-in invite email.
        try {
            const userRecord = await this.prisma.user
                .findUnique({ where: { email } })
                .catch(() => null);
            const vars = {
                ...this.toTemplateVars(userRecord as any),
                name,
                user_name: name,
                email,
                user_email: email,
                activation_link: activationLink,
                company_name: companyName,
            };
            const templated = await this.composeTemplatedEmail('New User Created', vars);
            if (templated) {
                // The Activate Account button used to be appended
                // unconditionally, so an admin could neither reposition it
                // nor relabel it, and a template with its own button got a
                // second one underneath. It is now only added when the
                // template does not provide a link of its own — write
                // `[[Activate Account]]({{activation_link}})` in the body
                // to control it.
                const fallbackButton = templated.hasLink
                    ? ''
                    : `<p style="margin:16px 0 0;font-family:Segoe UI,Arial,sans-serif;">` +
                    `<a href="${this.escapeHtml(activationLink)}" style="display:inline-block;` +
                    `background:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;` +
                    `font-weight:600;padding:12px 20px;border-radius:10px;">Activate Account</a></p>`;
                await this.mailQueue.enqueueEmail({
                    to: email,
                    subject: templated.subject || `Activate your ${companyName} account`,
                    text: templated.hasLink
                        ? templated.text
                        : `${templated.text}\n\nActivate your account: ${activationLink}`,
                    html: `${templated.html}${fallbackButton}`,
                    ...(templated.cc.length > 0 ? { cc: templated.cc } : {}),
                });
                return;
            }
        } catch (error) {
            this.logger.warn(
                `Falling back to default invite email; template failed: ${(error as Error).message}`,
            );
        }

        const logo = this.resolveInviteLogo(companyProfile?.logoUrl);
        const escapedName = this.escapeHtml(name);
        const escapedCompanyName = this.escapeHtml(companyName);
        const escapedActivationLink = this.escapeHtml(activationLink);

        const payload: EmailPayload = {
            to: email,
            subject: `Activate your ${companyName} account`,
            text: `Hi ${name},\n\nYou have been invited to ${companyName}. Activate your account here: ${activationLink}\n\nThis link expires in 7 days.`,
            html: `
<!doctype html>
<html lang="en">
    <body style="margin:0;padding:0;background:#f3f8ff;font-family:Segoe UI,Arial,sans-serif;color:#1f2937;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 12px;">
            <tr>
                <td align="center">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border:1px solid #dbeafe;border-radius:18px;overflow:hidden;box-shadow:0 12px 30px rgba(15,23,42,0.08);">
                        <tr>
                            <td style="background:linear-gradient(135deg,#1d4ed8,#2563eb);padding:28px 28px 20px;color:#ffffff;">
                                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                                    <tr>
                                        <td style="vertical-align:middle;">
                                            <img src="${this.escapeHtml(logo.src)}" alt="${escapedCompanyName} logo" width="36" height="36" style="display:inline-block;border-radius:8px;background:#ffffff;padding:4px;vertical-align:middle;" />
                                            <span style="display:inline-block;margin-left:10px;font-size:22px;font-weight:700;vertical-align:middle;letter-spacing:0.2px;">${escapedCompanyName}</span>
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:28px;">
                                <p style="margin:0 0 12px;font-size:20px;font-weight:700;color:#111827;">Activate your account</p>
                                <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#374151;">Hi ${escapedName},</p>
                                <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#374151;">You have been invited to join <strong>${escapedCompanyName}</strong> on BuildOS. Click the button below to activate your account and set your password.</p>
                                <p style="margin:0 0 24px;">
                                    <a href="${escapedActivationLink}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 20px;border-radius:10px;">Activate Account</a>
                                </p>
                                <p style="margin:0 0 8px;font-size:13px;color:#6b7280;line-height:1.6;">If the button does not work, use this link:</p>
                                <p style="margin:0 0 18px;font-size:13px;word-break:break-all;"><a href="${escapedActivationLink}" style="color:#2563eb;text-decoration:underline;">${escapedActivationLink}</a></p>
                                <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.6;">This activation link expires in 7 days.</p>
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </body>
</html>`,
        };

        if (logo.attachments.length > 0) {
            payload.attachments = logo.attachments;
        }

        await this.mailQueue.enqueueEmail(payload);
    }

    private resolveInviteLogo(
        logoUrl: string | null | undefined,
    ): {
        src: string;
        attachments: Array<{ filename: string; content: string; content_id: string }>;
    } {
        const raw = String(logoUrl ?? '').trim();
        const cid = 'buildos-logo';

        const dataMatch = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (dataMatch?.[1] && dataMatch?.[2]) {
            const mime = dataMatch[1].toLowerCase();
            const base64 = dataMatch[2].replace(/\s+/g, '');
            const ext =
                mime === 'image/png'
                    ? 'png'
                    : mime === 'image/webp'
                        ? 'webp'
                        : mime === 'image/gif'
                            ? 'gif'
                            : mime === 'image/svg+xml'
                                ? 'svg'
                                : 'jpg';

            return {
                src: `cid:${cid}`,
                attachments: [
                    {
                        filename: `logo.${ext}`,
                        content: base64,
                        content_id: cid,
                    },
                ],
            };
        }

        if (/^https?:\/\//i.test(raw)) {
            return { src: raw, attachments: [] };
        }

        if (raw.startsWith('/')) {
            return {
                src: `${this.getFrontendBaseUrl()}${raw}`,
                attachments: [],
            };
        }

        const defaultLogoDataUrl = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSI+CiAgPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iNiIgZmlsbD0iIzBmMTcyYSIvPgogIDxwYXRoIGQ9Ik02IDI2VjE0bDEwLTggMTAgOHYxMkg2eiIgZmlsbD0iI2Y5NzMxNiIgb3BhY2l0eT0iMC4xNSIvPgogIDxwYXRoIGQ9Ik02IDI2VjE0bDEwLTggMTAgOHYxMiIgc3Ryb2tlPSIjZjk3MzE2IiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cmVjdCB4PSIxMyIgeT0iMTgiIHdpZHRoPSI2IiBoZWlnaHQ9IjgiIHJ4PSIxIiBmaWxsPSIjZjk3MzE2Ii8+CiAgPHJlY3QgeD0iOSIgeT0iMTYiIHdpZHRoPSI0IiBoZWlnaHQ9IjQiIHJ4PSIwLjUiIGZpbGw9IiNmOTczMTYiIG9wYWNpdHk9IjAuNyIvPgogIDxyZWN0IHg9IjE5IiB5PSIxNiIgd2lkdGg9IjQiIGhlaWdodD0iNCIgcng9IjAuNSIgZmlsbD0iI2Y5NzMxNiIgb3BhY2l0eT0iMC43Ii8+Cjwvc3ZnPgo=';

        return {
            src: defaultLogoDataUrl,
            attachments: [],
        };
    }

    private getFrontendBaseUrl(): string {
        const configured = this.normalizeBaseUrl(process.env.FRONTEND_URL || process.env.APP_WEB_URL || '');
        if (configured) return configured;

        const appUrl = this.normalizeBaseUrl(process.env.APP_URL || '');
        if (appUrl) {
            this.logger.warn(`FRONTEND_URL not configured. Falling back to APP_URL for links: ${appUrl}`);
            return appUrl;
        }

        const fallbackUrl = process.env.NODE_ENV === 'production'
            ? 'https://build-os-delta.vercel.app'
            : 'http://localhost:5173';
        this.logger.warn(`FRONTEND_URL not configured. Using fallback: ${fallbackUrl}.`);
        return fallbackUrl;
    }

    private buildActivationLink(token: string): string {
        return `${this.getFrontendBaseUrl()}/auth/activate?token=${encodeURIComponent(token)}`;
    }

    private escapeHtml(value: string): string {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    private normalizeApprovalStatus(status: string) {
        const s = String(status || '').toLowerCase();
        if (s.includes('reject')) return 'rejected';
        if (s.includes('approve') || s.includes('paid') || s.includes('complete')) return 'approved';
        return 'pending';
    }

    /**
     * A purchase invoice's raw status, normalised for exact comparison.
     * Mirrors normaliseStatus in ProcurementRequestsService and the frontend's
     * procurementWorkflow.tsx, since the same column has been written in
     * several shapes over time ("Pending Review", "pending-review").
     */
    private normaliseInvoiceStatus(status: unknown): string {
        return String(status ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    }

    private normalizeAssignedApps(input: unknown, role?: string): string[] {
        const normalizedRole = String(role ?? '').trim().toLowerCase();
        const defaultApps = ['ess'];

        // For admin role, only return all apps if no specific apps were provided
        if (normalizedRole.includes('admin')) {
            const hasSpecificApps = Array.isArray(input) && input.length > 0;
            if (!hasSpecificApps) return this.allApps;
            // Otherwise fall through to normalize the provided apps
        }

        if (!Array.isArray(input)) return defaultApps;

        const allowed = new Set(this.allApps);
        const normalized = Array.from(
            new Set(
                input
                    .map((item) => String(item || '').trim().toLowerCase())
                    .filter((item) => allowed.has(item)),
            ),
        );

        if (!normalized.includes('ess')) normalized.unshift('ess');
        return normalized.length > 0 ? normalized : defaultApps;
    }

    /**
     * Maps an approval row `type` to the admin process-catalog id whose
     * configured ProcessWorkflow defines its approval flow.
     */
    /**
     * Maps an approval row's type onto the catalog process that governs it, so the
     * workflow an admin configured for that process is the one applied.
     *
     * These previously pointed at `p_ess_leave_request`, `p_ess_expense_claim` and
     * `p_ess_submit_request`. Those ids no longer exist — the catalog moved from
     * action-grained to entity-grained processes — so every lookup silently returned
     * null and no configured workflow was applied to anything. Material Requests and
     * Purchase Orders were never mapped at all.
     */
    private approvalProcessIdForType(type: string): string | null {
        switch (type) {
            case 'Leave Request':
                return 'p_leave_requests';
            case 'Expense Claim':
                return 'p_expenses';
            case 'Purchase Request':
                return 'p_purchase_requests';
            case 'Material Request':
                return 'p_material_requests';
            case 'Storefront Material Request':
                return 'p_storefront_material_requests';
            case 'Purchase Order':
                return 'p_purchase_orders';
            case 'Purchase Invoice':
                return 'p_purchase_invoices';
            case 'Goods Receipt':
                return 'p_goods_receipt';
            default:
                return null;
        }
    }

    /** Normalises a name/email/role for comparison against a configured approver. */
    private normalizeIdentity(value: unknown): string {
        return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
    }

    /**
     * The caller's comparable identities, resolved from the user record.
     *
     * The JWT carries only sub/email/role, while a workflow usually names its
     * approver by display name — so the user row has to be read to match
     * "Admin User" against the signed-in admin.
     */
    private async resolveIdentities(forUser: {
        userId?: string;
        name?: string;
        email?: string;
        role?: string;
    }): Promise<string[]> {
        let identity = forUser;
        if (forUser.userId) {
            const user = await this.prisma.user
                .findUnique({
                    where: { id: forUser.userId },
                    select: { name: true, email: true, role: true },
                })
                .catch(() => null);
            if (user) {
                identity = {
                    ...forUser,
                    name: user.name ?? forUser.name,
                    email: user.email ?? forUser.email,
                    role: user.role ?? forUser.role,
                };
            }
        }
        return [identity.name, identity.email, identity.role]
            .map((v) => this.normalizeIdentity(v))
            .filter(Boolean);
    }

    /** Every approver named by a workflow, across single, group and tier shapes. */
    private namedApprovers(workflow: any): string[] {
        const flow = this.resolveApprovalFlow(workflow);
        if (!flow) return [];
        return [
            ...(Array.isArray(flow.approvers) ? flow.approvers : []),
            ...(Array.isArray(flow.tierLevels) ? flow.tierLevels.map((t: any) => t?.approver) : []),
        ]
            .map((v) => this.normalizeIdentity(v))
            .filter(Boolean);
    }

    /**
     * Process ids the caller is a configured approver for.
     *
     * One endpoint behind this means every Approve/Reject control in the UI asks
     * the same question and gets an answer from the same matching rules that
     * decide whose approval queue an item lands in — rather than each page
     * inventing its own test, or falling back to "is this user an admin", which is
     * not what the Workflow Approval configuration says.
     *
     * A process with no configured workflow yields no approvers, so nobody is
     * offered an approval that the configuration never granted.
     */
    /**
     * Throws unless the caller is a configured approver for `processId`.
     *
     * Hiding a button is a courtesy; this is the actual rule. Without it a request
     * could still be approved by anyone who could reach the endpoint — including
     * the person who raised it — regardless of what the Workflow Approval
     * configuration says.
     *
     * A process with no configured workflow denies everyone, which is the safe
     * reading: nothing has been delegated yet.
     */
    /**
     * Whether the user holds a super/admin role, which carries unconditional
     * approver rights. Used to relax separation of duties (self-approval) for
     * admins while keeping it in force for everyone else.
     */
    async isSuperUser(userId?: string): Promise<boolean> {
        if (!userId) return false;
        return this.permissions
            .resolveForUser(userId)
            .then((p) => p.isSuper)
            .catch(() => false);
    }

    async assertMayApprove(
        forUser: { userId?: string; name?: string; email?: string; role?: string },
        processId: string,
    ): Promise<void> {
        const { processIds } = await this.findMyApprovalProcesses(forUser);
        if (!processIds.includes(processId)) {
            throw new ForbiddenException(
                'You are not configured as an approver for this process.',
            );
        }
    }

    async findMyApprovalProcesses(forUser: {
        userId?: string;
        name?: string;
        email?: string;
        role?: string;
    }): Promise<{ processIds: string[] }> {
        const identities = await this.resolveIdentities(forUser);
        if (identities.length === 0) return { processIds: [] };

        const settings = await this.readAdminSettings();
        const workflows = Array.isArray(settings.processWorkflows)
            ? settings.processWorkflows
            : [];

        const processIds = workflows
            .filter((w: any) =>
                this.namedApprovers(w).some((approver) => identities.includes(approver)),
            )
            .map((w: any) => String(w?.processId ?? '').trim())
            .filter(Boolean);

        // A process with NO configured workflow previously yielded no approvers at
        // all, which meant nobody — not even an admin — could move a request out of
        // pending: submissions simply stuck there forever with no way forward. Out
        // of the box almost nothing has a workflow, so that was the normal case
        // rather than an edge one.
        //
        // For those unconfigured processes, fall back to the role's `approve`
        // permission from Admin › Roles. Where a workflow IS configured it stays
        // authoritative and only the named approvers qualify, so configuring a
        // workflow still narrows who can approve rather than widening it.
        const configured = new Set(
            workflows.map((w: any) => String(w?.processId ?? '').trim()).filter(Boolean),
        );
        const userId = String(forUser.userId ?? '').trim();
        if (userId) {
            const unconfigured = (await this.approvableProcessCatalogIds()).filter(
                (id) => !configured.has(id),
            );
            for (const processId of unconfigured) {
                if (await this.permissions.can(userId, processId, 'approve')) {
                    processIds.push(processId);
                }
            }
        }

        return { processIds: Array.from(new Set(processIds)) };
    }

    /** Catalog process ids that support an `approve` action. */
    private async approvableProcessCatalogIds(): Promise<string[]> {
        const ids = new Set<string>();
        const operationalProcurement = new Set([
            'p_purchase_requests', 'p_supplier_quotes', 'p_purchase_orders', 'p_goods_receipt',
        ]);
        for (const proc of DEFAULT_PROCESS_CATALOG) {
            if (!operationalProcurement.has(proc.id) && (proc.actions as string[] | undefined)?.includes('approve')) {
                ids.add(proc.id);
            }
        }
        try {
            const settings = await this.readAdminSettings();
            const custom = Array.isArray(settings.processCatalog) ? settings.processCatalog : [];
            for (const item of custom) {
                const id = String(item?.id ?? '').trim();
                if (!id || id === 'p_store_requests' || operationalProcurement.has(id)) continue;
                const actions = Array.isArray(item?.actions)
                    ? item.actions.map((a: unknown) => String(a).trim().toLowerCase())
                    : ['approve'];
                if (actions.includes('approve')) ids.add(id);
            }
        } catch {
            // Fall back to the module defaults already collected.
        }
        return [...ids];
    }

    /**
     * Resolves a configured ProcessWorkflow into a flat, UI-friendly approval
     * flow (ordered list of approver stages). Returns null when no workflow is
     * configured for the process.
     */
    private resolveApprovalFlow(workflow: any): {
        workflowType: 'single' | 'group' | 'tier';
        approvers: string[];
        tierLevels?: { level: number; approver: string; condition: string }[];
    } | null {
        if (!workflow) return null;
        const workflowType = workflow.workflowType as 'single' | 'group' | 'tier';
        if (workflowType === 'single') {
            return { workflowType, approvers: workflow.approver ? [workflow.approver] : [] };
        }
        if (workflowType === 'group') {
            return { workflowType, approvers: Array.isArray(workflow.groupApprovers) ? workflow.groupApprovers : [] };
        }
        if (workflowType === 'tier') {
            const tierLevels = Array.isArray(workflow.tierLevels)
                ? [...workflow.tierLevels].sort((a, b) => Number(a.level) - Number(b.level))
                : [];
            return {
                workflowType,
                approvers: tierLevels.map((t) => t.approver).filter(Boolean),
                tierLevels,
            };
        }
        return null;
    }

    /**
     * Approval rows across every module.
     *
     * `forUser` restricts the result to rows whose configured workflow names the
     * caller as an approver, so a user selected in a process workflow sees exactly
     * the items awaiting them rather than the whole company's queue. Matching is on
     * name, email or role, because the workflow stores whatever the admin picked.
     */
    async findApprovals(
        module?: string,
        forUser?: { userId?: string; name?: string; email?: string; role?: string },
        options?: { onlyMine?: boolean },
    ) {
        const target = String(module || 'all').toLowerCase();
        const rows: any[] = [];
        const companyId = forUser?.userId
            ? await this.prisma.user.findUnique({
                where: { id: forUser.userId },
                select: { companyId: true },
            }).then((user) => user?.companyId)
            : null;
        if (!companyId) return [];

        // Load admin-configured process workflows once and index by processId so
        // each approval row can advertise the approval flow defined by the admin.
        const settings = await this.readAdminSettings();
        const workflowByProcessId = new Map<string, any>(
            (Array.isArray(settings.processWorkflows) ? settings.processWorkflows : []).map(
                (w: any) => [w.processId, w],
            ),
        );
        const flowForType = (type: string) => {
            const processId = this.approvalProcessIdForType(type);
            if (!processId) return null;
            return this.resolveApprovalFlow(workflowByProcessId.get(processId));
        };

        if (target === 'all' || target === 'hr' || target === 'ess') {
            const leaveRequests = await this.prisma.leaveRequest.findMany({
                where: { employee: { user: { companyId } } },
                include: { employee: { include: { department: true } }, leaveType: true },
                orderBy: { submittedAt: 'desc' },
            });
            rows.push(...leaveRequests.map((r) => ({
                id: r.id,
                module: target === 'ess' ? 'ess' : 'hr',
                type: 'Leave Request',
                title: `${r.employee.firstName} ${r.employee.lastName} — ${r.leaveType.name}`,
                project: r.employee.department?.name ?? 'HR',
                requestedBy: `${r.employee.firstName} ${r.employee.lastName}`,
                date: r.submittedAt,
                status: this.normalizeApprovalStatus(r.status),
                urgency: r.days > 10 ? 'urgent' : 'normal',
                description: r.notes ?? `${r.days} day leave request`,
                approvalFlow: flowForType('Leave Request'),
            })));
        }

        if (target === 'all' || target === 'finance' || target === 'ess') {
            const claims = await this.prisma.claim.findMany({
                where: { employee: { user: { companyId } } },
                include: { employee: { include: { department: true } }, claimType: true },
                orderBy: { createdAt: 'desc' },
            });
            rows.push(...claims.map((c) => ({
                id: c.id,
                module: target === 'ess' ? 'ess' : 'finance',
                type: 'Expense Claim',
                title: c.claimType.name,
                project: c.employee.department?.name ?? 'Finance',
                requestedBy: `${c.employee.firstName} ${c.employee.lastName}`,
                date: c.date,
                amount: c.amount,
                status: this.normalizeApprovalStatus(c.status),
                urgency: c.amount >= 1000000 ? 'urgent' : 'normal',
                description: c.description,
                approvalFlow: flowForType('Expense Claim'),
            })));
        }

        if (target === 'all' || target === 'finance') {
            const expenses = await this.prisma.expense.findMany({
                where: { project: { ownerCompanyId: companyId } },
                include: { project: true },
                orderBy: { createdAt: 'desc' },
            });
            rows.push(...expenses.map((e) => ({
                id: e.id,
                module: 'finance',
                type: 'Expense Claim',
                title: e.category,
                project: e.project?.name ?? 'General',
                requestedBy: e.createdBy,
                date: e.date,
                amount: e.amount,
                status: this.normalizeApprovalStatus(e.status),
                urgency: e.amount >= 1000000 ? 'urgent' : 'normal',
                description: e.description,
                approvalFlow: flowForType('Expense Claim'),
            })));

            // Pending Review invoices are deliberately excluded: they have not
            // been sent for approval yet, so there is nothing here for an
            // approver to decide. Without this filter every invoice ever raised
            // showed up in the approvals queue as "pending" the moment it was
            // created, before Finance ever sent it for approval.
            const purchaseInvoices = (
                await this.prisma.purchaseInvoice.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } })
            ).filter((i) => this.normaliseInvoiceStatus(i.status) !== 'pending_review');
            rows.push(...purchaseInvoices.map((i) => ({
                id: i.id,
                module: 'finance',
                type: 'Purchase Invoice',
                title: `${i.invoiceNo} — ${i.supplierName}`,
                project: i.poRef ?? 'Finance',
                // Invoices have no internal raiser — a supplier's name never
                // matches a caller's identity, so the self-approval block never
                // fires for this type, which is the correct outcome.
                requestedBy: i.supplierName,
                date: i.invoiceDate,
                amount: i.total,
                status: this.normalizeApprovalStatus(i.status),
                urgency: 'normal',
                description: i.poRef ? `PO ${i.poRef}` : '',
                approvalFlow: flowForType('Purchase Invoice'),
            })));
        }

        if (target === 'all' || target === 'storefront') {
            const materialRequests = await this.prisma.materialRequest.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' } });
            rows.push(...materialRequests.filter((r) => r.fulfillmentMethod !== 'procurement').map((r) => ({
                id: r.id,
                module: 'storefront',
                type: 'Storefront Material Request',
                title: `${r.materialName} — ${r.qty} ${r.unit}`,
                project: r.projectName ?? r.storeName,
                requestedBy: r.requestedBy,
                date: r.requestDate,
                status: this.normalizeApprovalStatus(r.status),
                urgency: String(r.priority).toLowerCase().includes('urgent') ? 'urgent' : 'normal',
                description: r.purpose ?? r.notes ?? '',
                approvalFlow: flowForType('Storefront Material Request'),
            })));
        }

        if (target === 'all' || target === 'procurement') {
            const materialRequests = await this.prisma.materialRequest.findMany({
                where: { companyId, fulfillmentMethod: { in: ['procurement', 'mixed'] } },
                orderBy: { createdAt: 'desc' },
            });
            const materialRequestGroups = new Map<string, typeof materialRequests>();
            for (const request of materialRequests) {
                const base = request.reference.replace(/\/\d+$/, '');
                materialRequestGroups.set(base, [...(materialRequestGroups.get(base) ?? []), request]);
            }
            rows.push(...Array.from(materialRequestGroups.values()).map((group) => {
                const r = group[0];
                return ({
                id: r.id,
                module: 'procurement',
                type: 'Material Request',
                title: group.length === 1 ? `${r.materialName} — ${r.qty} ${r.unit}` : `${group.length} materials — ${r.reference.replace(/\/\d+$/, '')}`,
                project: r.projectName ?? r.storeName,
                requestedBy: r.requestedBy,
                date: r.requestDate,
                status: r.status.includes('pending_procurement_approval')
                    ? 'pending'
                    : r.status === 'rejected'
                      ? 'rejected'
                      : 'approved',
                urgency: String(r.priority).toLowerCase().includes('urgent') ? 'urgent' : 'normal',
                description: r.purpose ?? r.notes ?? '',
                approvalFlow: flowForType('Material Request'),
            }); }));
        }

        // Pending-invite users are deliberately NOT surfaced here.
        //
        // They used to appear as approval items of type "User Creation", but user
        // creation has no approval step in this system: an admin reviews the
        // employee in Users → Pending Sync, creates the account, and the invitee
        // then activates it. A `pending_invite` user is waiting on the invitee, not
        // on an approver — there was nothing for an approver to decide, and the rows
        // also inflated the dashboard's pending-approvals count. Invites are managed
        // on Admin → Users, which shows their real state and can resend them.

        const sorted = rows.sort(
            (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
        );

        if (!forUser) return sorted;

        // The JWT carries only sub/email/role — not the display name, which is what
        // a workflow usually names its approver by. Resolve the full identity from
        // the user record so "Admin User" in a config matches the signed-in admin.
        const identities = await this.resolveIdentities(forUser);
        // An unidentifiable caller approves nothing. The rows are still returned
        // (a queue may legitimately be read-only), but every one is stamped
        // unapprovable below, and `onlyMine` yields an empty list.
        if (identities.length === 0) {
            return options?.onlyMine
                ? []
                : sorted.map((row: any) => ({ ...row, canApprove: false, isRequester: false }));
        }

        /**
         * Whether the caller is named as an approver for this row's process.
         *
         * A process with no configured workflow has no named approver, so nobody may
         * approve it — the Workflow Approval configuration is the only source of
         * that right.
         */
        const mayApprove = (row: any) => {
            const flow = row.approvalFlow;
            if (!flow) return false;
            const named = [
                ...(Array.isArray(flow.approvers) ? flow.approvers : []),
                ...(Array.isArray(flow.tierLevels)
                    ? flow.tierLevels.map((t: any) => t?.approver)
                    : []),
            ]
                .map((v) => this.normalizeIdentity(v))
                .filter(Boolean);
            return named.some((approver) => identities.includes(approver));
        };

        // Stamp every row rather than only filtering, so a module queue that shows
        // the whole company's list can still hide Approve/Reject per row. The
        // module queues fetch unfiltered, and without this each one rendered
        // approval buttons on every row for anyone who could open the page.
        //
        // Separation of duties (a requester may not decide their own request) is
        // relaxed only for super/admin roles — they may approve an item they also
        // raised, but must still be the configured approver (mayApprove stands).
        const isSuperUser = await this.isSuperUser(forUser.userId);
        const stamped = sorted.map((row: any) => {
            const requestedBy = this.normalizeIdentity(row.requestedBy);
            const isRequester = Boolean(requestedBy) && identities.includes(requestedBy);
            return {
                ...row,
                // A requester may never decide their own request, whatever the
                // configuration says — unless they hold a super/admin role.
                canApprove: mayApprove(row) && (!isRequester || isSuperUser),
                isRequester,
            };
        });

        // A non-admin sees only the approvals actually assigned to them — always,
        // regardless of what `onlyMine` says, so this cannot be widened by a
        // client-passed flag. Admins are never blocked by this: their "see all" is
        // a visibility feature (Admin ▸ Approvals, `scope: "all"`), not an
        // authority override, so their own `onlyMine` toggle is respected as-is.
        const restrictToMine = isSuperUser ? Boolean(options?.onlyMine) : true;
        return restrictToMine ? stamped.filter((row: any) => mayApprove(row)) : stamped;
    }

    async referenceData(companyId: string) {
        const [
            projects,
            suppliers,
            materials,
            stores,
            departments,
            claimTypes,
            leaveTypes,
            chartAccounts,
        ] = await Promise.all([
            this.prisma.project.findMany({ where: { ownerCompanyId: companyId }, orderBy: { name: 'asc' } }),
            this.prisma.supplier.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
            this.prisma.material.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
            this.prisma.store.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
            this.prisma.department.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
            this.prisma.claimType.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
            this.prisma.leaveType.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
            this.prisma.chartAccount.findMany({ where: { companyId }, orderBy: { code: 'asc' } }),
        ]);

        return {
            projects: projects.map((p) => ({ id: p.id, name: p.name, status: p.status, type: p.type })),
            suppliers: suppliers.map((s) => ({ id: s.id, name: s.name, categories: s.categories })),
            materials: materials.map((m) => ({ id: m.id, name: m.name, category: m.category, unit: m.unit })),
            stores: stores.map((s) => ({ id: s.id, name: s.name, type: s.type, projectName: s.projectName })),
            departments: departments.map((d) => ({ id: d.id, name: d.name })),
            claimTypes: claimTypes.map((c) => ({ id: c.id, name: c.name })),
            leaveTypes: leaveTypes.map((l) => ({ id: l.id, name: l.name })),
            chartAccounts: chartAccounts.map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type })),
        };
    }

    async systemSummary(companyId: string) {
        const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
        // Presence window. A user is counted as signed in while requests are
        // still arriving from them; closing the tab drops them within this long.
        const activeSince = new Date(Date.now() - ACTIVE_SESSION_WINDOW_MS);

        const [users, roles, pendingApprovals, usersThisMonth, pendingInvites, activeSessions] =
            await Promise.all([
                this.prisma.user.count({ where: { companyId } }),
                this.prisma.appRole.count({ where: { companyId } }),
                this.prisma.approvalRequest.count({ where: { companyId, status: 'pending' } }),
                this.prisma.user.count({ where: { companyId, createdAt: { gte: startOfMonth } } }),
                this.prisma.user.count({ where: { companyId, status: { in: ['pending_invite', 'invited', 'PENDING_INVITE'] } } }),
                // Counted from `lastSeenAt`, refreshed as a user works. This used
                // to count `lastLogin` within 24 hours — a daily-logins figure
                // that reported somebody who signed in at 9am and left as an
                // active session all day — and was floored at 1, so it could
                // never read zero even with nobody signed in.
                this.prisma.user.count({ where: { companyId, lastSeenAt: { gte: activeSince } } }),
            ]);

        // Health: verify DB is reachable; returns 100% for a healthy monolith
        let healthPercent = 100;
        try {
            await this.prisma.$queryRaw`SELECT 1`;
        } catch {
            healthPercent = 0;
        }

        return {
            users,
            roles,
            activeSessions,
            pendingApprovals,
            usersThisMonth,
            pendingInvites,
            healthPercent,
            health: {
                status: healthPercent === 100 ? 'healthy' : 'degraded',
                uptimeSeconds: Math.round(process.uptime()),
                checkedAt: new Date(),
            },
        };
    }

    async activityLog(companyId: string) {
        const users = await this.prisma.user.findMany({
            where: { companyId },
            orderBy: { createdAt: 'desc' },
            take: 8,
            select: { id: true, name: true, email: true, status: true, createdAt: true },
        });
        return users.map((u) => ({
            id: u.id,
            actor: u.name,
            action: 'User account updated',
            subject: u.email,
            status: u.status,
            date: u.createdAt,
        }));
    }

    async getAuditLogs(companyId: string, limit: number = 100, offset: number = 0) {
        try {
            const companyUsers = await this.prisma.user.findMany({ where: { companyId }, select: { id: true } });
            const logs = await this.prisma.activityRecord.findMany({
                where: { userId: { in: companyUsers.map((user) => user.id) } },
                orderBy: { createdAt: 'desc' },
                take: limit,
                skip: offset,
            });
            return logs.map((log: any) => ({
                id: log.id,
                timestamp: log.createdAt,
                user: log.userName || 'System',
                action: log.action || 'Unknown',
                module: log.module || 'System',
                details: log.description || '',
                userId: log.userId,
                createdAt: log.createdAt,
            }));
        } catch (err) {
            this.logger.warn('ActivityHistory table not available, returning empty logs');
            return [];
        }
    }

    /**
     * Applies an approve/reject decision to whichever record the id belongs to.
     *
     * `forUser` is checked against the Workflow Approval configuration for that
     * record's process before the decision lands. The route's `@Roles('approver')`
     * was not sufficient on its own: it let any approver-role holder decide items in
     * modules the configuration never named them on. Notes-only edits are not
     * decisions and stay unrestricted.
     */
    async updateApproval(
        id: string,
        data: { status?: string; notes?: string; reason?: string },
        forUser?: { userId?: string; name?: string; email?: string; role?: string },
    ) {
        const status = String(data?.status ?? '').toLowerCase();
        const decides = status === 'approved' || status === 'rejected';
        const companyId = forUser?.userId
            ? await this.prisma.user.findUnique({ where: { id: forUser.userId }, select: { companyId: true } })
                .then((user) => user?.companyId)
            : null;
        if (!companyId) throw new ForbiddenException('Your account is not assigned to a company');
        /**
         * Enforces the configuration for a decision on `processId`: the caller
         * must be a named approver, and — unless they hold a super/admin role —
         * may not decide an item they raised themselves.
         */
        const guard = async (processId: string, requestedBy?: string) => {
            if (!decides || !forUser) return;
            await this.assertMayApprove(forUser, processId);
            const raisedBy = this.normalizeIdentity(requestedBy);
            if (!raisedBy) return;
            const identities = await this.resolveIdentities(forUser);
            if (identities.includes(raisedBy) && !(await this.isSuperUser(forUser.userId))) {
                throw new ForbiddenException(
                    'You raised this, so it must be approved by someone else.',
                );
            }
        };

        // Try to find and update in leave-requests
        const leaveReq = await this.prisma.leaveRequest.findFirst({ where: { id, employee: { user: { companyId } } } }).catch(() => null);
        if (leaveReq) {
            await guard('p_leave_requests');
            return this.prisma.leaveRequest.update({
                where: { id },
                data: {
                    status: status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'pending',
                    approvedAt: status === 'approved' ? new Date() : undefined,
                    notes: data?.notes,
                },
            });
        }

        // Try to find and update in claims
        const claim = await this.prisma.claim.findFirst({ where: { id, employee: { user: { companyId } } } }).catch(() => null);
        if (claim) {
            await guard('p_claims');
            return this.prisma.claim.update({
                where: { id },
                data: {
                    status: status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Submitted',
                    reviewedAt: status !== 'submitted' ? new Date() : undefined,
                    rejectionReason: data?.reason,
                },
            });
        }

        // Try to find and update in expenses
        const expense = await this.prisma.expense.findFirst({ where: { id, project: { ownerCompanyId: companyId } } }).catch(() => null);
        if (expense) {
            await guard('p_expenses');
            return this.prisma.expense.update({
                where: { id },
                data: {
                    status: status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Submitted',
                    approvedAt: status === 'approved' ? new Date() : undefined,
                },
            });
        }

        // Try to find and update in material requests. Status is stored lowercase
        // to match the Material Requests page normaliser.
        const materialRequest = await this.prisma.materialRequest.findFirst({ where: { id, companyId } }).catch(() => null);
        if (materialRequest) {
            await guard('p_material_requests', materialRequest.requestedBy);
            return this.prisma.materialRequest.update({
                where: { id },
                data: {
                    status: status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'pending',
                    approvedBy: status === 'approved' ? forUser?.name ?? null : undefined,
                    approvedAt: status === 'approved' ? new Date() : undefined,
                },
            });
        }

        // Try to find and update in purchase requests. Rejection maps to the
        // page's own "cancelled" state (there is no separate rejected status).
        const purchaseRequest = await this.prisma.purchaseRequest.findFirst({ where: { id, companyId } }).catch(() => null);
        if (purchaseRequest) {
            await guard('p_purchase_requests', purchaseRequest.requestedBy);
            return this.prisma.purchaseRequest.update({
                where: { id },
                data: {
                    status: status === 'approved' ? 'approved' : status === 'rejected' ? 'cancelled' : 'pending_approval',
                },
            });
        }

        // Try to find and update in purchase orders. A PO has no "approved" state;
        // approval confirms it and rejection cancels it (POStatus enum).
        const purchaseOrder = await this.prisma.purchaseOrder.findFirst({ where: { id, companyId } }).catch(() => null);
        if (purchaseOrder) {
            await guard('p_purchase_orders', purchaseOrder.createdBy);
            return this.prisma.purchaseOrder.update({
                where: { id },
                data: {
                    status: status === 'approved' ? 'confirmed' : status === 'rejected' ? 'cancelled' : undefined,
                },
            });
        }

        // Try to find and update in purchase invoices. Mirrors the decision onto
        // the linked purchase order (see ProcurementRequestsService.updateInvoice)
        // so Procurement and Finance cannot disagree about where the money is.
        // Posting to the ledger only unlocks once this lands on "approved".
        const purchaseInvoice = await this.prisma.purchaseInvoice.findFirst({ where: { id, companyId } }).catch(() => null);
        if (purchaseInvoice) {
            await guard('p_purchase_invoices');
            const invoiceStatus =
                status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'pending_approval';
            const updated = await this.prisma.purchaseInvoice.update({
                where: { id },
                data: {
                    status: invoiceStatus,
                    notes: data?.reason
                        ? `${purchaseInvoice.notes ?? ''}\n${data.reason}`.trim()
                        : purchaseInvoice.notes,
                },
            });
            if (purchaseInvoice.poRef) {
                const poStatus =
                    invoiceStatus === 'approved'
                        ? 'finance_accepted'
                        : invoiceStatus === 'rejected'
                            ? 'finance_declined'
                            : null;
                if (poStatus) {
                    await this.prisma.purchaseOrder
                        .updateMany({
                            where: { companyId, OR: [{ poRef: purchaseInvoice.poRef }, { id: purchaseInvoice.poRef }] },
                            data: {
                                status: poStatus as any,
                                financeDecidedAt: new Date(),
                                ...(invoiceStatus === 'rejected'
                                    ? { declineReason: data?.reason ?? 'Declined by Finance.' }
                                    : {}),
                            },
                        })
                        .catch(() => undefined);
                }
            }
            return updated;
        }

        // Try to find and update in goods receipts. The guard and the stock
        // posting both live in GoodsReceiptsService.accept — called from here
        // or from the page's own Accept button, it is the same gate.
        const goodsReceipt = await this.prisma.goodsReceipt.findFirst({ where: { id, companyId } }).catch(() => null);
        if (goodsReceipt) {
            if (status === 'approved') return this.goodsReceipts.accept(id, forUser);
            if (status === 'rejected') return this.goodsReceipts.raiseRejectionNote(id, data?.reason ?? '', forUser);
            throw new BadRequestException('A goods receipt can only be approved or rejected here.');
        }

        throw new BadRequestException(`Approval with ID ${id} not found`);
    }

    // ── Users ──
    async inviteUser(data: { email: string; name: string; role?: string; assignedApps?: string[]; department?: string }, companyId: string) {
        const name = String(data?.name ?? '').trim();
        const role = String(data?.role ?? '').trim();
        const department = String(data?.department ?? '').trim();
        const normalizedEmail = String(data?.email ?? '').trim().toLowerCase();
        const assignedApps = this.normalizeAssignedApps(data?.assignedApps, role);

        if (!name) throw new BadRequestException('Name is required');
        if (!normalizedEmail) throw new BadRequestException('Email is required');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            throw new BadRequestException('Invalid email address');
        }
        if (!role) throw new BadRequestException('Role is required');
        const resolvedRole = await this.resolveRoleName(role);

        const existing = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
        if (existing) throw new ConflictException('Email already registered');

        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
        // Placeholder password — cannot be used to log in; replaced on activation
        const placeholder = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);

        const user = await this.prisma.user.create({
            data: {
                email: normalizedEmail,
                companyId,
                name,
                role: resolvedRole,
                department: department || null,
                assignedApps,
                password: placeholder,
                status: 'pending_invite',
                inviteToken: token,
                inviteExpiresAt: expiresAt,
            },
        });

        const userIdPrefix = await this.resolveCompanyUserIdPrefix();
        const persistedUserId = await this.ensureUserId(user, userIdPrefix);

        const activationLink = this.buildActivationLink(token);

        try {
            await this.sendInviteEmail(normalizedEmail, name, activationLink);
        } catch (error) {
            await this.prisma.user.delete({ where: { id: user.id } }).catch(() => null);
            const reason = error instanceof Error ? error.message : 'unknown error';
            this.logger.warn(`Invite email failed for ${normalizedEmail}: ${reason}`);
            throw new BadRequestException(`Invite email failed: ${reason}`);
        }

        return {
            id: user.id,
            userId: persistedUserId,
            email: user.email,
            status: user.status,
            assignedApps: user.assignedApps,
            inviteToken: token,
            activationLink,
            inviteEmailSent: true,
        };
    }

    async resendInvite(userId: string, companyId: string) {
        const user = await this.prisma.user.findFirst({ where: { id: userId, companyId } });
        if (!user) throw new BadRequestException('User not found');

        const currentStatus = String(user.status || '').toLowerCase();
        if (currentStatus === 'active') {
            throw new BadRequestException('User is already active');
        }

        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

        const updated = await this.prisma.user.update({
            where: { id: userId },
            data: {
                status: 'pending_invite',
                inviteToken: token,
                inviteExpiresAt: expiresAt,
            },
        });

        const userIdPrefix = await this.resolveCompanyUserIdPrefix();
        const persistedUserId = await this.ensureUserId(updated, userIdPrefix);

        const activationLink = this.buildActivationLink(token);

        await this.sendInviteEmail(updated.email, updated.name, activationLink);

        return {
            id: updated.id,
            userId: persistedUserId,
            email: updated.email,
            status: updated.status,
            activationLink,
            inviteEmailSent: true,
        };
    }

    async activateInvite(token: string, password: string) {
        if (!token) throw new BadRequestException('Invite token is required');
        if (!password || password.length < 8) throw new BadRequestException('Password must be at least 8 characters');

        const user = await this.prisma.user.findFirst({ where: { inviteToken: token } });
        if (!user) throw new BadRequestException('Invalid or expired invite token');
        if (user.inviteExpiresAt && user.inviteExpiresAt < new Date()) {
            throw new BadRequestException('Invite token has expired');
        }

        const hashed = await bcrypt.hash(password, 10);
        await this.prisma.user.update({
            where: { id: user.id },
            data: { password: hashed, status: 'Active', inviteToken: null, inviteExpiresAt: null },
        });

        return { message: 'Account activated. You can now log in.' };
    }

    async findAllUsers(companyId: string, search?: string, department?: string, role?: string) {
        const users = await this.prisma.user.findMany({
            where: {
                companyId,
                ...(search
                    ? {
                        OR: [
                            { name: { contains: search, mode: 'insensitive' as const } },
                            { email: { contains: search, mode: 'insensitive' as const } },
                        ],
                    }
                    : {}),
                // Exact match: this is how Procurement Settings › Signatories narrows
                // the Name list to people whose own department/role columns match
                // what was picked, rather than fetching every user in the company.
                ...(department ? { department } : {}),
                ...(role ? { role } : {}),
            },
            select: {
                id: true, userId: true, name: true, email: true, role: true,
                department: true, phone: true, status: true, lastLogin: true,
                assignedApps: true,
                // Needed so the Users and User Permissions lists can show how many
                // permission overrides a user carries without a call per row.
                permissionOverrides: true,
                createdAt: true,
            },
            orderBy: { name: 'asc' },
        });

        const userIdPrefix = await this.resolveCompanyUserIdPrefix();
        const usersWithIds = await Promise.all(
            users.map(async (user) => {
                const userId = await this.ensureUserId(user, userIdPrefix);
                return { ...user, userId };
            }),
        );
        return usersWithIds.map((user) => this.shapeUserResponse(user, userIdPrefix));
    }

    async findUser(id: string, companyId: string) {
        const user = await this.prisma.user.findFirstOrThrow({
            where: { id, companyId },
            select: {
                id: true, userId: true, name: true, email: true, role: true,
                department: true, phone: true, status: true, lastLogin: true,
                assignedApps: true,
                // Needed so the Users and User Permissions lists can show how many
                // permission overrides a user carries without a call per row.
                permissionOverrides: true,
                createdAt: true,
            },
        });

        const userIdPrefix = await this.resolveCompanyUserIdPrefix();
        const userId = await this.ensureUserId(user, userIdPrefix);
        return this.shapeUserResponse({ ...user, userId }, userIdPrefix);
    }

    async createUser(data: any, companyId: string) {
        const normalizedEmail = String(data?.email ?? '').trim().toLowerCase();
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Name is required');
        if (!normalizedEmail) throw new BadRequestException('Email is required');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            throw new BadRequestException('Invalid email address');
        }

        const existing = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
        if (existing) throw new ConflictException('Email already registered');

        const hashed = await bcrypt.hash(data.password || 'BuildOS@2025', 10);
        const role = String(data?.role ?? '').trim();
        const assignedApps = this.normalizeAssignedApps(data?.assignedApps, role);
        const created = await this.prisma.user.create({
            data: { ...data, companyId, email: normalizedEmail, name, assignedApps, password: hashed },
            select: {
                id: true, userId: true, name: true, email: true, role: true,
                department: true, phone: true, status: true, assignedApps: true, createdAt: true,
            },
        });

        const userIdPrefix = await this.resolveCompanyUserIdPrefix();
        const userId = await this.ensureUserId(created, userIdPrefix);

        // Provision a matching Employee record (linked by email) so the user
        // appears in staff dropdowns, payroll, leave, and claims flows. The
        // auth layer resolves user->employee by email at login.
        try {
            const [firstName, ...restName] = name.split(/\s+/);
            await this.prisma.employee.upsert({
                where: { companyId_email: { companyId, email: normalizedEmail } },
                update: {},
                create: {
                    companyId,
                    firstName: firstName || name,
                    lastName: restName.join(' ') || '',
                    email: normalizedEmail,
                    phone: String(data?.phone ?? ''),
                    dateHired: new Date(),
                    status: 'active',
                },
            });
        } catch (err) {
            // Employee provisioning is best-effort; the user account itself
            // was created successfully.
            this.logger?.warn?.(`Employee upsert failed for ${normalizedEmail}: ${err}`);
        }

        return this.shapeUserResponse({ ...created, userId }, userIdPrefix);
    }

    async updateUser(id: string, data: any, companyId: string) {
        await this.prisma.user.findFirstOrThrow({ where: { id, companyId }, select: { id: true } });
        const { password, companyId: _companyId, companyRole: _companyRole, ...rest } = data;
        const update: any = { ...rest };
        if (typeof data?.email === 'string') {
            const normalizedEmail = data.email.trim().toLowerCase();
            if (!normalizedEmail) throw new BadRequestException('Email is required');
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
                throw new BadRequestException('Invalid email address');
            }
            const existing = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
            if (existing && existing.id !== id) {
                throw new ConflictException('Email already registered');
            }
            update.email = normalizedEmail;
        }

        if ('status' in data) {
            const normalized = this.normalizeStatus(data.status);
            if (!['Active', 'Inactive', 'pending_invite'].includes(normalized)) {
                throw new BadRequestException('Unsupported user status');
            }
            update.status = normalized;
        }

        if ('assignedApps' in data) {
            update.assignedApps = this.normalizeAssignedApps(data.assignedApps, data?.role);
        } else if (typeof data?.role === 'string' && data.role.trim().toLowerCase().includes('admin')) {
            update.assignedApps = this.normalizeAssignedApps([], data.role);
        } else if (typeof data?.role === 'string') {
            update.assignedApps = this.normalizeAssignedApps([], data.role);
        }

        if (password) update.password = await bcrypt.hash(password, 10);
        const updated = await this.prisma.user.update({
            where: { id },
            data: update,
            select: {
                id: true, userId: true, name: true, email: true, role: true,
                department: true, phone: true, status: true, lastLogin: true, assignedApps: true, createdAt: true,
            },
        });

        const userIdPrefix = await this.resolveCompanyUserIdPrefix();
        const userId = await this.ensureUserId(updated, userIdPrefix);
        return this.shapeUserResponse({ ...updated, userId }, userIdPrefix);
    }

    async deleteUser(id: string, companyId: string) {
        const user = await this.prisma.user.findFirst({ where: { id, companyId } });
        if (!user) {
            throw new BadRequestException('User not found');
        }

        if (!this.isPendingInviteStatus(user.status)) {
            throw new BadRequestException('Only users with pending invites can be deleted');
        }

        return this.prisma.user.delete({ where: { id } });
    }

    // ── App Roles ──
    async findAllRoles() {
        await this.ensureAdminRole();
        const roles = await this.prisma.appRole.findMany({
            where: { companyId: this.roleCompanyId() },
            orderBy: { name: 'asc' },
        });
        return roles.map((role) => this.formatRoleResponse(role));
    }
    async findRole(id: string) {
        await this.ensureAdminRole();
        const role = await this.prisma.appRole.findFirstOrThrow({
            where: { id, companyId: this.roleCompanyId() },
        });
        return this.formatRoleResponse(role);
    }
    async createRole(data: any) {
        const requestedName = String(data?.name ?? '').trim();
        if (!requestedName) {
            throw new BadRequestException('Role name is required');
        }

        const isAdminName = requestedName.toLowerCase() === 'admin';
        if (isAdminName || data?.isSuper) {
            await this.ensureAdminRole();
            const adminRole = await this.prisma.appRole.findUniqueOrThrow({
                where: { companyId_name: { companyId: this.roleCompanyId(), name: 'Admin' } },
            });
            return this.formatRoleResponse(adminRole);
        }

        const existingRole = await this.prisma.appRole.findFirst({
            where: {
                name: {
                    equals: requestedName,
                    mode: 'insensitive',
                },
                companyId: this.roleCompanyId(),
            },
        });
        if (existingRole) {
            throw new ConflictException(`Role with name '${requestedName}' already exists`);
        }

        const permissionState = this.normalizeRolePermissionState(data?.permissions);
        const encoded = this.encodeRolePermissionState(permissionState);

        const payload = {
            companyId: this.roleCompanyId(),
            name: requestedName,
            description: String(data?.description ?? '').trim() || null,
            isSuper: Boolean(data?.isSuper),
            appScope: encoded.appScope,
            inheritedRoles: encoded.inheritedRoles,
        };

        try {
            const created = await this.prisma.appRole.create({ data: payload });
            return this.formatRoleResponse(created);
        } catch (error: any) {
            if (error?.code === 'P2002' && error?.meta?.target?.includes('name')) {
                throw new ConflictException(`Role with name '${requestedName}' already exists`);
            }
            throw error;
        }
    }
    async updateRole(id: string, data: any) {
        const current = await this.prisma.appRole.findFirst({
            where: { id, companyId: this.roleCompanyId() },
        });
        if (!current) throw new BadRequestException('Role not found');

        const isCurrentAdminRole = String(current.name ?? '').trim().toLowerCase() === 'admin';
        const requestedName =
            typeof data?.name === 'string' ? data.name.trim() : String(current.name ?? '').trim();
        const isAttemptingAdminName = requestedName.toLowerCase() === 'admin';

        // Prevent renaming roles to 'admin' or making non-admin roles super
        if (isAttemptingAdminName || (data?.isSuper && !isCurrentAdminRole)) {
            throw new BadRequestException('Cannot rename roles to "Admin" or make non-admin roles super');
        }

        // Allow updating admin role metadata
        if (isCurrentAdminRole) {
            await this.ensureAdminRole();
            const adminRole = await this.prisma.appRole.findUniqueOrThrow({
                where: { companyId_name: { companyId: this.roleCompanyId(), name: 'Admin' } },
            });
            return this.formatRoleResponse(adminRole);
        }

        if (!requestedName) {
            throw new BadRequestException('Role name is required');
        }

        const duplicate = await this.prisma.appRole.findFirst({
            where: {
                id: { not: id },
                companyId: this.roleCompanyId(),
                name: {
                    equals: requestedName,
                    mode: 'insensitive',
                },
            },
        });
        if (duplicate) {
            throw new ConflictException(`Role with name '${requestedName}' already exists`);
        }

        const decodedCurrentState = this.decodeRolePermissionState(current);
        const nextPermissionState = this.normalizeRolePermissionState(data?.permissions, decodedCurrentState);
        const encoded = this.encodeRolePermissionState(nextPermissionState);

        const payload = {
            name: requestedName,
            description:
                typeof data?.description === 'string'
                    ? data.description.trim() || null
                    : current.description,
            isSuper: Boolean(data?.isSuper),
            appScope: encoded.appScope,
            inheritedRoles: encoded.inheritedRoles,
        };

        try {
            const [, updatedRole] = await this.prisma.$transaction([
                this.prisma.user.updateMany({
                    where: { role: current.name, companyId: this.roleCompanyId() },
                    data: { role: requestedName },
                }),
                this.prisma.appRole.update({ where: { id }, data: payload }),
            ]);
            return this.formatRoleResponse(updatedRole);
        } catch (error: any) {
            if (error?.code === 'P2002' && error?.meta?.target?.includes('name')) {
                throw new ConflictException(`Role with name '${requestedName}' already exists`);
            }
            throw error;
        }
    }
    async deleteRole(id: string) {
        const current = await this.prisma.appRole.findFirst({
            where: { id, companyId: this.roleCompanyId() },
        });
        if (String(current?.name ?? '').trim().toLowerCase() === 'admin') {
            throw new BadRequestException('Admin role cannot be deleted');
        }
        return this.prisma.appRole.deleteMany({
            where: { id, companyId: this.roleCompanyId() },
        });
    }

    // ── Issue Types ──
    async findAllIssueTypes() {
        const settings = await this.readAdminSettings();
        return settings.issueTypes;
    }

    async createIssueType(data: any) {
        const settings = await this.readAdminSettings();
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Issue type name is required');

        const exists = settings.issueTypes.some((t: any) => t.name.toLowerCase() === name.toLowerCase());
        if (exists) throw new ConflictException(`Issue type '${name}' already exists`);

        const next = {
            id: crypto.randomUUID(),
            name,
            description: data.description ?? '',
            priority: data.priority ?? 'medium',
            color: data.color ?? 'bg-red-100 text-red-700',
            slaHours: Number(data.slaHours ?? 24),
            active: data.active !== false,
        };
        settings.issueTypes.push(next);
        await this.writeAdminSettings(settings);
        return next;
    }

    async updateIssueType(id: string, data: any) {
        const settings = await this.readAdminSettings();
        const idx = settings.issueTypes.findIndex((item: any) => item.id === id);
        if (idx < 0) throw new BadRequestException('Issue type not found');
        settings.issueTypes[idx] = {
            ...settings.issueTypes[idx],
            ...data,
            id,
        };
        await this.writeAdminSettings(settings);
        return settings.issueTypes[idx];
    }

    async deleteIssueType(id: string) {
        const settings = await this.readAdminSettings();
        settings.issueTypes = settings.issueTypes.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { ok: true };
    }

    // ── Change Categories ──
    async findAllChangeCategories() {
        const settings = await this.readAdminSettings();
        return settings.changeCategories;
    }

    async createChangeCategory(data: any) {
        const settings = await this.readAdminSettings();
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Category name is required');

        const exists = settings.changeCategories.some((c: any) => c.name.toLowerCase() === name.toLowerCase());
        if (exists) throw new ConflictException(`Category '${name}' already exists`);

        const next = {
            id: crypto.randomUUID(),
            name,
            description: data.description ?? '',
        };
        settings.changeCategories.push(next);
        await this.writeAdminSettings(settings);
        return next;
    }

    async updateChangeCategory(id: string, data: any) {
        const settings = await this.readAdminSettings();
        const idx = settings.changeCategories.findIndex((item: any) => item.id === id);
        if (idx < 0) throw new BadRequestException('Change category not found');
        settings.changeCategories[idx] = {
            ...settings.changeCategories[idx],
            ...data,
            id,
        };
        await this.writeAdminSettings(settings);
        return settings.changeCategories[idx];
    }

    async deleteChangeCategory(id: string) {
        const settings = await this.readAdminSettings();
        settings.changeCategories = settings.changeCategories.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { ok: true };
    }

    // ── Company Profile ──
    async getCompanyProfile(userId?: string) {
        if (userId) {
            const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { companyId: true } });
            if (user?.companyId) {
                const company = await this.prisma.company.findUnique({ where: { id: user.companyId } });
                if (company) return company;
            }
        }
        return this.prisma.company.findUniqueOrThrow({
            where: { id: this.roleCompanyId() },
        });
    }

    async updateCompanyProfile(data: any, userId?: string) {
        const requiredFields = [
            { key: 'name', label: 'Company name' },
            { key: 'email', label: 'Email' },
            { key: 'phone', label: 'Phone number' },
            { key: 'address', label: 'Address' },
            { key: 'city', label: 'City' },
            { key: 'state', label: 'State / Province' },
            { key: 'country', label: 'Country' },
        ] as const;

        const missing = requiredFields
            .filter(({ key }) => !String(data?.[key] ?? '').trim())
            .map(({ label }) => label);

        if (missing.length > 0) {
            throw new BadRequestException(`Missing required fields: ${missing.join(', ')}`);
        }

        const email = String(data.email).trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new BadRequestException('Invalid email address');
        }

        const sanitized = {
            ...data,
            name: String(data.name).trim(),
            email,
            phone: String(data.phone).trim(),
            address: String(data.address).trim(),
            city: String(data.city).trim(),
            state: String(data.state).trim(),
            zipCode: String(data.zipCode ?? '').trim(),
            country: String(data.country ?? '').trim(),
        };

        const { id, updatedAt, ...rest } = sanitized;
        const user = userId
            ? await this.prisma.user.findUnique({ where: { id: userId }, select: { companyId: true, companyRole: true } })
            : null;
        if (user?.companyId) {
            if (user.companyRole !== 'company_admin') {
                throw new ForbiddenException('Only the company administrator can update the company profile');
            }
            const companyData = {
                name: rest.name,
                email: rest.email,
                phone: rest.phone,
                address: rest.address,
                city: rest.city,
                state: rest.state,
                zipCode: rest.zipCode,
                country: rest.country,
                logoUrl: rest.logoUrl ?? null,
            };
            return this.prisma.company.update({
                where: { id: user.companyId },
                data: companyData,
            });
        }
        return this.prisma.company.update({
            where: { id: this.roleCompanyId() },
            data: rest,
        });
    }

    // ── Directors ──
    findAllDirectors() {
        return this.prisma.director.findMany({
            where: { companyId: this.roleCompanyId() },
            orderBy: { sequence: 'asc' },
        });
    }

    async createDirector(data: any) {
        const firstName = String(data?.firstName ?? '').trim();
        const lastName = String(data?.lastName ?? '').trim();
        const designation = String(data?.designation ?? '').trim();
        const middleName = String(data?.middleName ?? '').trim();

        if (!firstName || !lastName || !designation) {
            throw new BadRequestException('First name, last name, and designation are required');
        }

        const highestSequence = await this.prisma.director.findFirst({
            where: { companyId: this.roleCompanyId() },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
        });
        const nextSequence = (highestSequence?.sequence ?? 0) + 1;

        return this.prisma.director.create({
            data: {
                companyId: this.roleCompanyId(),
                firstName,
                middleName,
                lastName,
                designation,
                sequence: nextSequence,
            },
        });
    }

    async updateDirector(id: string, data: any) {
        const { id: _id, createdAt, updatedAt, sequence, ...rest } = data;
        await this.prisma.director.findFirstOrThrow({
            where: { id, companyId: this.roleCompanyId() },
        });
        return this.prisma.director.update({ where: { id }, data: rest });
    }

    async reorderDirectors(items: Array<{ id: string; sequence: number }>) {
        if (!Array.isArray(items) || items.length === 0) {
            throw new BadRequestException('At least one director reorder item is required');
        }

        const normalized = items.map((item) => ({
            id: String(item?.id ?? '').trim(),
            sequence: Number(item?.sequence),
        }));

        if (normalized.some((item) => !item.id || !Number.isInteger(item.sequence) || item.sequence < 1)) {
            throw new BadRequestException('Each reorder item must include a valid id and a positive integer sequence');
        }

        const uniqueIds = new Set(normalized.map((item) => item.id));
        if (uniqueIds.size !== normalized.length) {
            throw new BadRequestException('Duplicate director ids are not allowed in reorder payload');
        }

        const existing = await this.prisma.director.findMany({
            where: { companyId: this.roleCompanyId() },
            select: { id: true },
        });
        const existingIds = new Set(existing.map((director) => director.id));
        if (normalized.some((item) => !existingIds.has(item.id))) {
            throw new BadRequestException('Reorder payload contains unknown director id(s)');
        }

        await this.prisma.$transaction(
            normalized.map((item) =>
                this.prisma.director.update({
                    where: { id: item.id },
                    data: { sequence: item.sequence },
                }),
            ),
        );

        return this.findAllDirectors();
    }

    async deleteDirector(id: string) {
        await this.prisma.director.findFirstOrThrow({
            where: { id, companyId: this.roleCompanyId() },
        });
        await this.prisma.director.delete({ where: { id } });
        const directors = await this.prisma.director.findMany({
            where: { companyId: this.roleCompanyId() },
            orderBy: { sequence: 'asc' },
        });

        await this.prisma.$transaction(
            directors.map((director, index) =>
                this.prisma.director.update({ where: { id: director.id }, data: { sequence: index + 1 } }),
            ),
        );

        return { ok: true };
    }

    // ── Email Config ──
    async findEmailConfigs() {
        const settings = await this.readAdminSettings();
        return settings.emailConfigs;
    }
    /**
     * One configuration per trigger event.
     *
     * Two templates on the same event would make which one fires arbitrary. The UI
     * disables events that are already configured; this enforces it server-side so
     * the rule holds regardless of how the request arrives.
     */
    private assertTriggerAvailable(configs: any[], trigger: unknown, exceptId?: string) {
        const wanted = String(trigger ?? '').trim().toLowerCase();
        if (!wanted) return;
        const clash = configs.find(
            (item: any) =>
                item?.id !== exceptId &&
                String(item?.trigger ?? '').trim().toLowerCase() === wanted,
        );
        if (clash) {
            throw new ConflictException(
                `"${clash.trigger}" already has an email configuration. Edit the existing one instead.`,
            );
        }
    }

    async createEmailConfig(data: any) {
        const settings = await this.readAdminSettings();
        this.assertTriggerAvailable(settings.emailConfigs, data?.trigger);
        const created = { id: `EC-${Date.now()}`, ...data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        settings.emailConfigs.push(created);
        await this.writeAdminSettings(settings);
        return created;
    }
    async updateEmailConfig(id: string, data: any) {
        const settings = await this.readAdminSettings();
        // Re-pointing a config at an event another config already owns is the same
        // clash as creating a duplicate.
        this.assertTriggerAvailable(settings.emailConfigs, data?.trigger, id);
        settings.emailConfigs = settings.emailConfigs.map((item: any) =>
            item.id === id ? { ...item, ...data, id, updatedAt: new Date().toISOString() } : item,
        );
        await this.writeAdminSettings(settings);
        return settings.emailConfigs.find((item: any) => item.id === id) ?? { id, ...data };
    }
    async deleteEmailConfig(id: string) {
        const settings = await this.readAdminSettings();
        settings.emailConfigs = settings.emailConfigs.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { id, deleted: true };
    }

    /**
     * Template variables per trigger, derived from the Prisma schema so the
     * palette always lists every field of the concerned table.
     */
    getEmailTemplateVariables(): Record<string, string[]> {
        const modelFields = new Map<string, string[]>();
        for (const model of Prisma.dmmf.datamodel.models) {
            const fields = model.fields
                .filter((f) => f.kind === 'scalar' || f.kind === 'enum')
                .map((f) => toSnakeCase(f.name))
                .filter((f) => !EXCLUDED_VARIABLE_FIELDS.has(f));
            modelFields.set(model.name, fields);
        }
        const result: Record<string, string[]> = {};
        for (const [trigger, source] of Object.entries(EMAIL_TRIGGER_SOURCES)) {
            const fields = source.model ? (modelFields.get(source.model) ?? []) : [];
            // The URL variables apply to every trigger — they are what a link or
            // button in a template points at, and hardcoding a domain in a
            // template would break as soon as the environment changes.
            result[trigger] = [
                ...new Set([
                    ...EmailTemplateService.URL_VARIABLE_NAMES,
                    ...(source.extras ?? []),
                    ...fields,
                ]),
            ];
        }
        return result;
    }

    /** Replaces {{ variable }} tokens (case-insensitive, optional spaces). */
    private renderEmailTemplate(template: string, vars: Record<string, unknown>): string {
        return String(template ?? '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, key) => {
            const normalized = toSnakeCase(String(key));
            const value = vars[normalized] ?? vars[String(key)];
            if (value === undefined || value === null) return match;
            if (value instanceof Date) return value.toISOString().slice(0, 10);
            return String(value);
        });
    }

    /** Snake-cases every scalar property of a record into template vars. */
    private toTemplateVars(record: Record<string, unknown> | null | undefined): Record<string, unknown> {
        const vars: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(record ?? {})) {
            if (value === null || value === undefined) continue;
            if (typeof value === 'object' && !(value instanceof Date)) continue;
            const snake = toSnakeCase(key);
            if (EXCLUDED_VARIABLE_FIELDS.has(snake)) continue;
            vars[snake] = value;
        }
        return vars;
    }

    /**
     * Resolves the enabled admin template for a trigger and renders subject,
     * plain-text body, a simple HTML body, and CC list. Returns null when no
     * enabled template is configured, so callers keep their built-in default.
     */
    async composeTemplatedEmail(
        trigger: string,
        vars: Record<string, unknown>,
    ): Promise<ComposedEmail | null> {
        return this.emailTemplates.compose(trigger, vars);
    }

    /**
     * Welcome email sent when HR onboards an employee — before any login account
     * exists. Uses the admin-configured "Employee Onboarding Initiated" template
     * (Admin → Email Configuration → HR), whose variables are derived from the
     * Employee model, and falls back to a built-in message when no template is
     * enabled. Deliberately contains no activation link: the User account is only
     * created later, when an admin syncs the employee from Admin → Users.
     */
    async sendEmployeeWelcomeEmail(employee: {
        firstName: string;
        lastName: string;
        email: string;
        role?: string | null;
        position?: string | null;
        department?: { name?: string | null } | null;
    }): Promise<void> {
        const email = String(employee?.email ?? '').trim().toLowerCase();
        if (!email) return;

        const companyProfile = await this.prisma.company
            .findUnique({ where: { id: this.roleCompanyId() } })
            .catch(() => null);
        const companyName = String(companyProfile?.name ?? '').trim() || 'BuildOS';
        const fullName = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim();

        const vars = {
            ...this.toTemplateVars(employee as any),
            name: fullName,
            employee_name: fullName,
            employee_email: email,
            email,
            job_title: employee.position ?? '',
            department: employee.department?.name ?? '',
            company_name: companyName,
        };

        const templated = await this.composeTemplatedEmail('Employee Onboarding Initiated', vars);
        if (templated) {
            await this.mailQueue.enqueueEmail({
                to: email,
                subject: templated.subject || `Welcome to ${companyName}`,
                text: templated.text,
                html: templated.html,
                ...(templated.cc.length > 0 ? { cc: templated.cc } : {}),
            });
            return;
        }

        await this.mailQueue.enqueueEmail({
            to: email,
            subject: `Welcome to ${companyName}, ${fullName}`,
            text:
                `Hi ${fullName},\n\nWelcome to ${companyName}. Your employee record has been created` +
                `${vars.department ? ` in the ${vars.department} department` : ''}.\n\n` +
                `Your system access will be set up shortly and you will receive a separate email to activate your account.`,
            html:
                `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;">` +
                `<p>Hi ${this.escapeHtml(fullName)},</p>` +
                `<p>Welcome to ${this.escapeHtml(companyName)}. Your employee record has been created` +
                `${vars.department ? ` in the ${this.escapeHtml(String(vars.department))} department` : ''}.</p>` +
                `<p>Your system access will be set up shortly and you will receive a separate email to activate your account.</p>` +
                `</div>`,
        });
    }

    /**
     * Creates the login account for an already-onboarded employee (Admin → Users
     * → Pending Sync → Sync). Reuses inviteUser() so the account, activation
     * token and "New User Created" email all follow the normal invite path, then
     * links the new user back onto the Employee row.
     */
    async syncEmployeeToUser(
        employeeId: string,
        data: { email?: string; role?: string; assignedApps?: string[] },
        companyId: string,
    ) {
        const employee = await this.prisma.employee.findUniqueOrThrow({
            where: { id: employeeId },
            include: { department: true },
        });
        if (employee.userId) {
            throw new ConflictException('This employee is already synced to a user account');
        }

        const email = String(data?.email ?? employee.email ?? '').trim().toLowerCase();
        const invited = await this.inviteUser({
            email,
            name: `${employee.firstName} ${employee.lastName}`.trim(),
            role: String(data?.role ?? '').trim() || 'Employee',
            assignedApps: data?.assignedApps?.length ? data.assignedApps : ['ess'],
            department: employee.department?.name ?? undefined,
        }, companyId);

        await this.prisma.employee.update({
            where: { id: employee.id },
            data: { userId: invited.id, ...(email !== employee.email ? { email } : {}) },
        });

        return invited;
    }

    /** Employees onboarded in HR that do not yet have a linked login account. */
    async findPendingSyncEmployees(companyId: string) {
        const employees = await this.prisma.employee.findMany({
            where: { companyId, userId: null, status: 'active' },
            include: { department: true },
            orderBy: { createdAt: 'desc' },
        });
        return employees.map((e) => ({
            id: e.id,
            firstName: e.firstName,
            lastName: e.lastName,
            name: `${e.firstName} ${e.lastName}`.trim(),
            email: e.email,
            jobTitle: e.position ?? '',
            systemRole: e.role ?? '',
            department: e.department?.name ?? '',
            departmentId: e.departmentId,
            dateHired: e.dateHired,
            phone: e.phone,
            syncStatus: 'unsynced' as const,
        }));
    }

    // ── Units ──
    async findUnits() {
        const settings = await this.readAdminSettings();
        return settings.units;
    }
    async createUnit(data: any) {
        const settings = await this.readAdminSettings();
        const created = {
            id: `u-${Date.now()}`,
            ...data,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        settings.units = [...settings.units, created];
        await this.writeAdminSettings(settings);
        return created;
    }
    async updateUnit(id: string, data: any) {
        const settings = await this.readAdminSettings();
        settings.units = settings.units.map((item: any) =>
            item.id === id ? { ...item, ...data, id, updatedAt: new Date().toISOString() } : item,
        );
        await this.writeAdminSettings(settings);
        return settings.units.find((item: any) => item.id === id) ?? { id, ...data };
    }
    async deleteUnit(id: string) {
        const settings = await this.readAdminSettings();
        settings.units = settings.units.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { id, deleted: true };
    }

    async findUnitCategories() {
        const settings = await this.readAdminSettings();
        return settings.unitCategories;
    }
    async createUnitCategory(data: any) {
        const settings = await this.readAdminSettings();
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Category name is required');
        if (settings.unitCategories.some((category: string) => category.toLowerCase() === name.toLowerCase())) {
            throw new ConflictException(`A unit category named "${name}" already exists`);
        }
        settings.unitCategories = [...settings.unitCategories, name];
        await this.writeAdminSettings(settings);
        return { name };
    }
    async updateUnitCategory(currentName: string, data: any) {
        const settings = await this.readAdminSettings();
        const nextName = String(data?.name ?? '').trim();
        if (!nextName) throw new BadRequestException('Category name is required');
        const index = settings.unitCategories.findIndex((category: string) => category.toLowerCase() === currentName.toLowerCase());
        if (index < 0) throw new NotFoundException('Unit category not found');
        if (settings.unitCategories.some((category: string, categoryIndex: number) => categoryIndex !== index && category.toLowerCase() === nextName.toLowerCase())) {
            throw new ConflictException(`A unit category named "${nextName}" already exists`);
        }
        const previousName = settings.unitCategories[index];
        settings.unitCategories[index] = nextName;
        settings.units = settings.units.map((unit: any) => unit.category === previousName ? { ...unit, category: nextName } : unit);
        await this.writeAdminSettings(settings);
        return { name: nextName };
    }
    async deleteUnitCategory(name: string) {
        const settings = await this.readAdminSettings();
        if (settings.units.some((unit: any) => unit.category.toLowerCase() === name.toLowerCase())) {
            throw new ConflictException('Move or delete the units in this category before deleting it');
        }
        settings.unitCategories = settings.unitCategories.filter((category: string) => category.toLowerCase() !== name.toLowerCase());
        await this.writeAdminSettings(settings);
        return { name, deleted: true };
    }

    // ── Material Categories ──
    // Category → Material. `Material` is the same table Goods Receipt and
    // Stock Movement already use — a row created here is real inventory, not
    // disposable catalog-only data. There is no Type table underneath any
    // more: the builder still groups input as Material Name → material item
    // → dimensions, but on save every dimension of every item becomes its
    // own flat Material row, named "<Material Name> — <item name>
    // (<value+unit>)". `materialGroupName`/`itemName` keep the pre-
    // concatenation names so the builder can regroup flat rows back into
    // that tree when a category is reopened for edit.
    private readonly materialCatalogInclude = {
        materials: {
            orderBy: { createdAt: 'asc' as const },
        },
    };

    private defaultSkuPrefix(name: string) {
        const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
        return `${letters || 'MAT'}-`;
    }

    private normalizeSkuPrefix(value: unknown, categoryName: string) {
        const prefix = String(value ?? '').trim().toUpperCase().replace(/\s+/g, '-');
        return prefix || this.defaultSkuPrefix(categoryName);
    }

    private async allocateCategorySku(tx: any, categoryId: string) {
        const category = await tx.materialCategory.update({
            where: { id: categoryId },
            data: { skuNext: { increment: 1 } },
            select: { skuPrefix: true, skuStart: true, skuNext: true },
        });
        const issued = category.skuNext - 1;
        return `${category.skuPrefix}${String(issued).padStart(Math.max(3, String(category.skuStart).length), '0')}`;
    }

    /**
     * Normalises a submitted materials/items/dimensions tree into one
     * Material-create input per item. Dimensions are optional variants stored
     * on that row. Only a material with no
     * name AND no items is a genuine no-op and silently skipped (the blank
     * placeholder row the builder starts with); anything else half-filled —
     * a named material with no items, an item with no name, or a partially
     * completed dimension — is rejected
     * outright rather than silently dropped, so nothing typed in is ever
     * lost without the caller knowing.
     */
    private buildMaterialCreateInput(materials: any) {
        const list = Array.isArray(materials) ? materials : [];
        const rows: {
            materialGroupName: string; itemName: string; classification: string;
            reorderLevel?: number; dimensions: { kind: string; value: number; unit: string }[]; aliases: string[]; imageUrl: string | null; name: string;
        }[] = [];
        for (const m of list) {
            const materialName = String(m?.name ?? '').trim();
            const items = Array.isArray(m?.items) ? m.items : [];
            if (!materialName) {
                if (items.length > 0) {
                    throw new BadRequestException('Every material needs a name before its items can be saved.');
                }
                continue;
            }
            const classification = m?.classification === 'Reusable' ? 'Reusable' : 'Consumable';
            if (items.length === 0) {
                throw new BadRequestException(`"${materialName}" needs at least one item before it can be saved.`);
            }
            for (const it of items) {
                const itemName = String(it?.name ?? '').trim();
                if (!itemName) {
                    throw new BadRequestException(`"${materialName}" has an item with no name.`);
                }
                const reorderLevel = it?.reorderLevel === undefined || it?.reorderLevel === null || it?.reorderLevel === ''
                    ? undefined
                    : Number(it.reorderLevel);
                if (reorderLevel !== undefined && (Number.isNaN(reorderLevel) || reorderLevel < 0)) {
                    throw new BadRequestException(
                        `"${itemName}" under "${materialName}" has an invalid reorder threshold.`,
                    );
                }
                const aliases: string[] = Array.isArray(it?.aliases)
                    ? [...new Set<string>(it.aliases.map((alias: any) => String(alias ?? '').trim()).filter(Boolean))]
                    : [];
                const imageUrl = String(it?.imageUrl ?? '').trim() || null;
                const dims = (Array.isArray(it?.dimensions) ? it.dimensions : [])
                    .map((d: any) => ({
                        kind: String(d?.kind ?? '').trim(),
                        value: d?.value === '' || d?.value == null ? null : Number(d.value),
                        unit: String(d?.unit ?? '').trim() || null,
                    }))
                    .filter((d: any) => d.kind);
                for (const d of dims) {
                    if (d.value === null || Number.isNaN(d.value) || !d.unit) {
                        throw new BadRequestException(
                            `"${itemName}" under "${materialName}" has a dimension missing a value or a unit.`,
                        );
                    }
                }
                rows.push({
                    materialGroupName: materialName,
                    itemName,
                    classification,
                    reorderLevel,
                    dimensions: dims,
                    aliases,
                    imageUrl,
                    name: materialName === itemName ? itemName : `${materialName} — ${itemName}`,
                });
            }
        }
        return rows;
    }

    private async createCatalogueMaterialRow(
        tx: any,
        categoryId: string,
        categoryName: string,
        row: {
            materialGroupName: string; itemName: string; classification: string;
            reorderLevel?: number; dimensions: { kind: string; value: number; unit: string }[]; aliases: string[]; imageUrl: string | null; name: string;
        },
    ) {
        const sku = await this.allocateCategorySku(tx, categoryId);
        const firstDimension = row.dimensions[0];
        const created = await tx.material.create({
            data: {
                categoryId,
                category: categoryName,
                materialType: row.classification,
                name: row.name,
                materialGroupName: row.materialGroupName,
                itemName: row.itemName,
                sku,
                ...(row.reorderLevel !== undefined ? { reorderLevel: row.reorderLevel } : {}),
                dimensions: row.dimensions,
                ...(row.aliases.length ? { aliases: row.aliases } : {}),
                ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}),
                kind: firstDimension?.kind ?? null,
                value: firstDimension?.value ?? null,
                unit: firstDimension?.unit ?? null,
            },
        });
        this.logger.log(`[MaterialCategory:material] material row committed id=${created.id} name="${row.name}"`);
        return created;
    }

    // ── All Materials → Add Material (catalogue-aware stock entry) ──
    // Searches Material rows directly — there's no Type table to search
    // through any more, so a catalogue hit already carries all of its own
    // fields (sku/kind/value/unit/classification). Applying stock updates
    // those Material rows by id directly; every id submitted must already
    // exist, or the whole update is rejected.

    async searchMaterials(query: string) {
        const q = String(query ?? '').trim();
        if (!q) return [];
        return this.prisma.material.findMany({
            where: {
                OR: [
                    { name: { contains: q, mode: 'insensitive' } },
                    { materialGroupName: { contains: q, mode: 'insensitive' } },
                    { itemName: { contains: q, mode: 'insensitive' } },
                    { sku: { contains: q, mode: 'insensitive' } },
                    { aliases: { has: q } },
                ],
            },
            orderBy: { name: 'asc' },
            take: 20,
        });
    }

    async applyMaterialStockUpdate(data: any) {
        const submitted = Array.isArray(data?.materials) ? data.materials : [];
        if (submitted.length === 0) throw new BadRequestException('At least one material is required');

        const updates = submitted.map((m: any) => ({
            id: String(m?.id ?? '').trim(),
            totalQty: Number(m?.totalQty) || 0,
            availableQty: Number(m?.availableQty) || 0,
            reservedQty: Number(m?.reservedQty) || 0,
            unitCost: Number(m?.unitCost) || 0,
            reorderLevel: m?.reorderLevel !== undefined && m?.reorderLevel !== null && m?.reorderLevel !== ''
                ? Number(m.reorderLevel) || 0
                : undefined,
        }));
        for (const u of updates) {
            if (!u.id) throw new BadRequestException('Every stock entry needs a material id');
        }

        const existing = await this.prisma.material.findMany({
            where: { id: { in: updates.map((u) => u.id) } },
        });
        const existingIds = new Set(existing.map((m) => m.id));
        for (const u of updates) {
            if (!existingIds.has(u.id)) {
                throw new BadRequestException('One of the selected materials no longer exists');
            }
        }

        this.logger.log(`[MaterialStock:apply] updating ${updates.length} material row(s)`);

        await this.prisma.$transaction(
            updates.map((u) =>
                this.prisma.material.update({
                    where: { id: u.id },
                    data: {
                        totalQty: u.totalQty,
                        availableQty: u.availableQty,
                        reservedQty: u.reservedQty,
                        unitCost: u.unitCost,
                        ...(u.reorderLevel !== undefined ? { reorderLevel: u.reorderLevel } : {}),
                    },
                }),
            ),
        );

        const result = await this.prisma.material.findMany({ where: { id: { in: updates.map((u) => u.id) } } });
        this.logger.log(`[MaterialStock:apply] committed ${result.length} row(s)`);
        return result;
    }

    /** Renames the materialType column to the friendlier "classification" on every material row of a category response — the internal column name shouldn't leak into the API. */
    private toPublicCategory(c: any) {
        if (!c) return c;
        return {
            ...c,
            materials: (c.materials ?? []).map((m: any) => {
                const { materialType, ...rest } = m;
                return { ...rest, classification: materialType };
            }),
        };
    }

    async findMaterialCategories() {
        const rows = await this.prisma.materialCategory.findMany({
            orderBy: { createdAt: 'asc' },
            include: this.materialCatalogInclude,
        });
        this.logger.log(
            `[MaterialCategory:list] returning ${rows.length} categories — ` +
            rows.map((c: any) => `${c.name}(${c.materials?.length ?? 0}m)`).join(', '),
        );
        return rows.map((r: any) => this.toPublicCategory(r));
    }

    async createMaterialCategory(data: any) {
        this.logger.log(
            `[MaterialCategory:create] payload received — name="${data?.name}", ` +
            `materials=${Array.isArray(data?.materials) ? data.materials.length : 'none'}`,
        );
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Category name is required');
        const duplicate = await this.prisma.materialCategory.findFirst({
            where: { name: { equals: name, mode: 'insensitive' } },
        });
        if (duplicate) {
            throw new ConflictException(`A category named "${name}" already exists`);
        }
        const rows = this.buildMaterialCreateInput(data?.materials);
        const skuStart = Math.max(1, Math.floor(Number(data?.skuStart) || 1));
        const skuPrefix = this.normalizeSkuPrefix(data?.skuPrefix, name);
        this.logger.log(
            `[MaterialCategory:create] after filtering blanks: ${rows.length} row(s) — ` +
            rows.map((r) => r.name).join(', '),
        );

        try {
            const result = await this.prisma.$transaction(async (tx) => {
                const category = await tx.materialCategory.create({
                    data: {
                        name,
                        description: String(data?.description ?? '').trim() || null,
                        color: String(data?.color ?? 'teal').trim() || 'teal',
                        skuPrefix,
                        skuStart,
                        skuNext: skuStart,
                    },
                });
                this.logger.log(`[MaterialCategory:create] category row committed id=${category.id}`);
                for (const row of rows) {
                    await this.createCatalogueMaterialRow(tx, category.id, name, row);
                }
                return tx.materialCategory.findUniqueOrThrow({
                    where: { id: category.id },
                    include: this.materialCatalogInclude,
                });
            });
            this.logger.log(
                `[MaterialCategory:create] transaction committed — returning id=${result.id} materials=${result.materials?.length ?? 0}`,
            );
            return this.toPublicCategory(result);
        } catch (err: any) {
            this.logger.error(`[MaterialCategory:create] FAILED — ${err?.message}`, err?.stack);
            throw err;
        }
    }

    async updateMaterialCategory(id: string, data: any) {
        this.logger.log(
            `[MaterialCategory:update] payload received for id=${id} — ` +
            `materials=${data?.materials !== undefined ? `${(data.materials ?? []).length} submitted` : 'omitted (untouched)'}`,
        );
        const existing = await this.prisma.materialCategory.findUnique({ where: { id } });
        if (!existing) {
            this.logger.warn(`[MaterialCategory:update] no category found for id=${id}`);
            throw new NotFoundException('Material category not found');
        }

        const patch: Prisma.MaterialCategoryUpdateInput = {};
        if (data?.name !== undefined) {
            const name = String(data.name).trim();
            if (!name) throw new BadRequestException('Category name is required');
            if (name.toLowerCase() !== existing.name.toLowerCase()) {
                const duplicate = await this.prisma.materialCategory.findFirst({
                    where: { name: { equals: name, mode: 'insensitive' }, id: { not: id } },
                });
                if (duplicate) {
                    throw new ConflictException(`A category named "${name}" already exists`);
                }
            }
            patch.name = name;
        }
        if (data?.description !== undefined) patch.description = String(data.description ?? '').trim() || null;
        if (data?.color !== undefined) patch.color = String(data.color ?? 'teal').trim() || 'teal';
        if (data?.skuPrefix !== undefined) patch.skuPrefix = this.normalizeSkuPrefix(data.skuPrefix, (patch.name as string | undefined) ?? existing.name);
        if (data?.skuStart !== undefined) {
            const skuStart = Math.max(1, Math.floor(Number(data.skuStart) || 1));
            patch.skuStart = skuStart;
            if (existing.skuNext < skuStart) patch.skuNext = skuStart;
        }

        const categoryName = (patch.name as string | undefined) ?? existing.name;

        // A save replaces the whole materials subtree rather than diffing it
        // — this is a single form submitted as a unit, not a list mutated
        // one row at a time. Materials here only ever start at zero stock
        // (nothing yet posts real quantities to them at creation time), so
        // this is safe today; it would need to become a real diff the
        // moment stock entered through Add Material needs to survive an
        // edit to the category it belongs to.
        const replacingMaterials = data?.materials !== undefined;
        const rows = replacingMaterials ? this.buildMaterialCreateInput(data.materials) : [];
        if (replacingMaterials) {
            this.logger.log(
                `[MaterialCategory:update] after filtering blanks: ${rows.length} row(s) — ` +
                rows.map((r) => r.name).join(', '),
            );
        }

        try {
            await this.prisma.$transaction(async (tx) => {
                if (Object.keys(patch).length) {
                    await tx.materialCategory.update({ where: { id }, data: patch });
                    this.logger.log(`[MaterialCategory:update] category row patched id=${id}`);
                }
                if (replacingMaterials) {
                    const removed = await tx.material.deleteMany({ where: { categoryId: id } });
                    this.logger.log(`[MaterialCategory:update] cleared ${removed.count} existing material row(s) for id=${id}`);
                    for (const row of rows) {
                        await this.createCatalogueMaterialRow(tx, id, categoryName, row);
                    }
                }
            });
        } catch (err: any) {
            this.logger.error(`[MaterialCategory:update] FAILED for id=${id} — ${err?.message}`, err?.stack);
            throw err;
        }

        const result = await this.prisma.materialCategory.findUnique({ where: { id }, include: this.materialCatalogInclude });
        this.logger.log(
            `[MaterialCategory:update] transaction committed — returning id=${id} materials=${result?.materials?.length ?? 0}`,
        );
        return this.toPublicCategory(result);
    }

    /** Deleting a category orphans its materials (categoryId → null) rather than deleting them — they may carry real stock. */
    /**
     * All Materials → Add Material now searches by category rather than by
     * catalogue item, then lets you add new materials under whichever
     * category was picked. This only ever adds rows — every material
     * already under the category (which may carry real stock) is left
     * completely untouched.
     */
    async addMaterialsToCategory(categoryId: string, data: any) {
        const category = await this.prisma.materialCategory.findUnique({ where: { id: categoryId } });
        if (!category) throw new NotFoundException('Material category not found');

        const rows = this.buildMaterialCreateInput(data?.materials);
        if (rows.length === 0) {
            throw new BadRequestException('At least one material item is required');
        }
        this.logger.log(
            `[MaterialCategory:addMaterials] adding ${rows.length} row(s) to categoryId=${categoryId} — ` +
            rows.map((r) => r.name).join(', '),
        );

        await this.prisma.$transaction(async (tx) => {
            for (const row of rows) {
                await this.createCatalogueMaterialRow(tx, categoryId, category.name, row);
            }
        });

        const result = await this.prisma.materialCategory.findUniqueOrThrow({
            where: { id: categoryId },
            include: this.materialCatalogInclude,
        });
        this.logger.log(
            `[MaterialCategory:addMaterials] committed — categoryId=${categoryId} now has ${result.materials?.length ?? 0} material row(s)`,
        );
        return this.toPublicCategory(result);
    }


    async deleteMaterialCategory(id: string) {
        this.logger.log(`[MaterialCategory:delete] request for id=${id}`);
        try {
            await this.prisma.materialCategory.delete({ where: { id } });
        } catch (err: any) {
            this.logger.warn(`[MaterialCategory:delete] failed for id=${id} — ${err?.message}`);
            throw new NotFoundException('Material category not found');
        }
        this.logger.log(`[MaterialCategory:delete] committed for id=${id}`);
        return { id, deleted: true };
    }

    // ── API Keys ──
    //
    // These keys authenticate external systems (see ServiceKeyService and the
    // @ServiceAuth() decorator). They are therefore real credentials and are
    // stored hashed: the plaintext is returned exactly once, at creation.
    // Rows written before this change still carry a plaintext `key`; they keep
    // working (ServiceKeyService hashes on read) but are reported as legacy so
    // an admin knows to rotate them.

    async findApiKeys() {
        const settings = await this.readAdminSettings();
        return settings.apiKeys.map((item: any) => this.presentApiKey(item));
    }

    async createApiKey(data: any) {
        const settings = await this.readAdminSettings();

        // An explicitly supplied key is still accepted (it is how an operator
        // imports an existing credential) but is never persisted in the clear.
        const plaintext = String(data?.key ?? '').trim() || generateServiceKey();

        const created = {
            id: `key-${Date.now()}`,
            name: String(data?.name ?? '').trim() || 'New API Key',
            keyHash: hashServiceKey(plaintext),
            keyPrefix: plaintext.startsWith('sk_live_') ? 'sk_live' : plaintext.slice(0, 7),
            keyLast4: plaintext.slice(-4),
            status: 'active',
            created: new Date().toISOString(),
            lastUsed: null,
        };

        settings.apiKeys.unshift(created);
        await this.writeAdminSettings(settings);
        this.serviceKeys.invalidate();

        // `key` is present on this response only. Subsequent reads cannot
        // reproduce it, so the UI must surface it to the admin now.
        return { ...this.presentApiKey(created), key: plaintext, plaintextShownOnce: true };
    }

    async deleteApiKey(id: string) {
        const settings = await this.readAdminSettings();
        settings.apiKeys = settings.apiKeys.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        this.serviceKeys.invalidate();
        return { id, deleted: true };
    }

    /** Strip the secret material from a stored key record before returning it. */
    private presentApiKey(record: any) {
        const isLegacyPlaintext = Boolean(record?.key) && !record?.keyHash;
        return {
            id: record?.id,
            name: record?.name,
            keyPreview: serviceKeyPreview(record ?? {}),
            status: record?.status ?? 'active',
            created: record?.created ?? null,
            lastUsed: record?.lastUsed ?? null,
            isLegacyPlaintext,
        };
    }

    // ── Webhooks ──
    /**
     * Webhook management for the Integrations screen.
     *
     * These used to read and write `admin-settings.webhooks`, a JSON blob that
     * nothing ever delivered from: WebhookService.triggerWebhook reads the
     * `Webhook` table. So a webhook added in the UI was never called, a webhook
     * that did receive events could not be seen or edited, and the UI's rows
     * carried no signing secret because this never generated one. They operate
     * on the real table now.
     *
     * The UI models events as a list while the table stores a single event
     * pattern ('*' for all), so the two are mapped here rather than changing
     * either shape.
     */
    private presentWebhook(row: any) {
        return {
            id: row.id,
            name: row.name ?? row.url,
            url: row.url,
            events: row.event === '*' ? ['*'] : [row.event],
            status: row.isActive === false ? 'inactive' : 'active',
            secret: row.secret ?? undefined,
            createdAt: row.createdAt,
        };
    }

    async findWebhooks() {
        const rows = await this.webhooks.getWebhooks();
        return rows.map((row: any) => this.presentWebhook(row));
    }

    async createWebhook(data: any) {
        const events = Array.isArray(data?.events)
            ? data.events.map((e: unknown) => String(e).trim()).filter(Boolean)
            : [];
        // One row carries one pattern. Several named events therefore register
        // as '*' rather than silently dropping all but the first.
        const event = events.length === 1 ? events[0] : '*';

        const created = await this.webhooks.registerWebhook({
            url: String(data?.url ?? '').trim(),
            event,
            isActive: true,
        });
        return { ...this.presentWebhook(created), name: String(data?.name ?? '').trim() || created.url };
    }

    async deleteWebhook(id: string) {
        await this.webhooks.deleteWebhook(id);
        return { id, deleted: true };
    }

    // ── Email Templates ──
    async findEmailTemplates() {
        const settings = await this.readAdminSettings();
        return settings.emailTemplates;
    }

    async createEmailTemplate(data: any) {
        const settings = await this.readAdminSettings();
        const created = { id: `et-${Date.now()}`, ...data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        settings.emailTemplates.unshift(created);
        await this.writeAdminSettings(settings);
        return created;
    }

    async updateEmailTemplate(id: string, data: any) {
        const settings = await this.readAdminSettings();
        settings.emailTemplates = settings.emailTemplates.map((item: any) =>
            item.id === id ? { ...item, ...data, id, updatedAt: new Date().toISOString() } : item,
        );
        await this.writeAdminSettings(settings);
        return settings.emailTemplates.find((item: any) => item.id === id) ?? { id, ...data };
    }

    async deleteEmailTemplate(id: string) {
        const settings = await this.readAdminSettings();
        settings.emailTemplates = settings.emailTemplates.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { id, deleted: true };
    }

    // ── Notification Rules ──
    listNotificationEvents() {
        return NOTIFICATION_EVENTS;
    }

    async findNotificationRules() {
        const settings = await this.readAdminSettings();
        return settings.notificationRules;
    }

    /**
     * A rule is only useful if its event is one the system dispatches, so an
     * unrecognised event is rejected at the door rather than saved as a rule
     * that can never fire.
     */
    private assertDispatchableEvent(event: unknown) {
        const key = String(event ?? '').trim();
        if (!NOTIFICATION_EVENT_KEYS.includes(key)) {
            throw new BadRequestException(
                `"${key}" is not a notification event. Choose one of: ${NOTIFICATION_EVENT_KEYS.join(', ')}`,
            );
        }
    }

    async createNotificationRule(data: any) {
        this.assertDispatchableEvent(data?.event);
        const settings = await this.readAdminSettings();
        const created = { id: `nr-${Date.now()}`, ...data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        settings.notificationRules.unshift(created);
        await this.writeAdminSettings(settings);
        return created;
    }

    async updateNotificationRule(id: string, data: any) {
        if (data?.event !== undefined) this.assertDispatchableEvent(data.event);
        const settings = await this.readAdminSettings();
        settings.notificationRules = settings.notificationRules.map((item: any) =>
            item.id === id ? { ...item, ...data, id, updatedAt: new Date().toISOString() } : item,
        );
        await this.writeAdminSettings(settings);
        return settings.notificationRules.find((item: any) => item.id === id) ?? { id, ...data };
    }

    async deleteNotificationRule(id: string) {
        const settings = await this.readAdminSettings();
        settings.notificationRules = settings.notificationRules.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { id, deleted: true };
    }

    // ── Report Schedules ──
    async findReportSchedules() {
        const settings = await this.readAdminSettings();
        return settings.reportSchedules;
    }

    // Report Automation had a read endpoint only, so schedules configured in the UI
    // were never persisted anywhere and vanished on refresh.
    async createReportSchedule(data: any) {
        const settings = await this.readAdminSettings();
        const created = {
            id: `RS-${Date.now()}`,
            ...data,
            lastSent: null,
            lastError: null,
            createdAt: new Date().toISOString(),
        };
        settings.reportSchedules.push(created);
        await this.writeAdminSettings(settings);
        return created;
    }

    async updateReportSchedule(id: string, data: any) {
        const settings = await this.readAdminSettings();
        const existing = settings.reportSchedules.find((item: any) => item?.id === id);
        if (!existing) throw new BadRequestException('Report schedule not found');

        settings.reportSchedules = settings.reportSchedules.map((item: any) =>
            item?.id === id
                ? { ...item, ...data, id, updatedAt: new Date().toISOString() }
                : item,
        );
        await this.writeAdminSettings(settings);
        return settings.reportSchedules.find((item: any) => item?.id === id);
    }

    async deleteReportSchedule(id: string) {
        const settings = await this.readAdminSettings();
        settings.reportSchedules = settings.reportSchedules.filter(
            (item: any) => item?.id !== id,
        );
        await this.writeAdminSettings(settings);
        return { deleted: true };
    }

    // ── Report Templates ──
    /**
     * Deployed templates, optionally scoped to one application.
     *
     * Drafts are excluded: a draft is a template still being built, and listing
     * it on an app's Reports page would offer users a report whose configuration
     * is mid-edit.
     */
    async findDeployedReportTemplates(app?: string) {
        const settings = await this.readAdminSettings();
        const wanted = String(app ?? '').trim().toLowerCase();
        return (settings.reportTemplates ?? []).filter((tpl: any) => {
            if (String(tpl?.status ?? '') !== 'deployed') return false;
            if (!wanted) return true;
            return String(tpl?.application ?? '').trim().toLowerCase() === wanted;
        });
    }

    async findReportTemplates() {
        const settings = await this.readAdminSettings();
        return settings.reportTemplates;
    }
    async createReportTemplate(data: any) {
        const settings = await this.readAdminSettings();
        const created = {
            ...data,
            id: String(data?.id ?? '').trim() || `rt-${Date.now()}`,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        settings.reportTemplates.push(created);
        await this.writeAdminSettings(settings);
        return created;
    }
    async updateReportTemplate(id: string, data: any) {
        const settings = await this.readAdminSettings();
        const idx = settings.reportTemplates.findIndex((item: any) => item.id === id);
        if (idx < 0) {
            const created = { ...data, id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
            settings.reportTemplates.push(created);
            await this.writeAdminSettings(settings);
            return created;
        }
        settings.reportTemplates[idx] = { ...settings.reportTemplates[idx], ...data, id, updatedAt: new Date().toISOString() };
        await this.writeAdminSettings(settings);
        return settings.reportTemplates[idx];
    }
    async deleteReportTemplate(id: string) {
        const settings = await this.readAdminSettings();
        settings.reportTemplates = settings.reportTemplates.filter((item: any) => item.id !== id);
        await this.writeAdminSettings(settings);
        return { id, deleted: true };
    }
}
