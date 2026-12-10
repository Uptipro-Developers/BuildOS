import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class ConstructionSettingsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(_projectId?: string) {
        return this.prisma.constructionSetting.findMany({
            where: { companyId: this.companyId() },
            orderBy: { createdAt: 'asc' },
        });
    }

    findOne(id: string) {
        return this.prisma.constructionSetting.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
    }

    create(data: any) {
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.constructionSetting.create({ data: { ...safeData, companyId: this.companyId() } });
    }

    async update(id: string, data: any) {
        await this.findOne(id);
        const { companyId: _ignored, ...safeData } = data ?? {};
        return this.prisma.constructionSetting.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        await this.findOne(id);
        return this.prisma.constructionSetting.delete({ where: { id } });
    }

    // ── Project Types: Sectors ──────────────────────────────────────────
    // Real reference data (Settings → Project Types), not a JSON blob — see
    // the schema comment on ProjectSector/ProjectCategory.

    findProjectSectors() {
        return this.prisma.projectSector.findMany({
            where: { companyId: this.companyId() },
            orderBy: { name: 'asc' },
            include: { categories: { orderBy: { name: 'asc' } } },
        });
    }

    async createProjectSector(data: any) {
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Sector name is required');

        const existing = await this.prisma.projectSector.findFirst({
            where: { companyId: this.companyId(), name: { equals: name, mode: 'insensitive' } },
        });
        if (existing) throw new BadRequestException(`"${name}" already exists`);

        return this.prisma.projectSector.create({
            data: { name, companyId: this.companyId() },
            include: { categories: true },
        });
    }

    async removeProjectSector(id: string) {
        const sector = await this.prisma.projectSector.findFirst({ where: { id, companyId: this.companyId() } });
        if (!sector) throw new NotFoundException('Sector not found');
        return this.prisma.projectSector.delete({ where: { id } });
    }

    // ── Project Types: Categories ───────────────────────────────────────

    async createProjectCategory(sectorId: string, data: any) {
        const name = String(data?.name ?? '').trim();
        if (!name) throw new BadRequestException('Category name is required');

        const sector = await this.prisma.projectSector.findFirst({ where: { id: sectorId, companyId: this.companyId() } });
        if (!sector) throw new NotFoundException('Sector not found');

        const existing = await this.prisma.projectCategory.findFirst({
            where: { sectorId, name: { equals: name, mode: 'insensitive' } },
        });
        if (existing) throw new BadRequestException(`"${name}" already exists under ${sector.name}`);

        return this.prisma.projectCategory.create({ data: { sectorId, name } });
    }

    async removeProjectCategory(id: string) {
        const category = await this.prisma.projectCategory.findFirst({ where: { id, sector: { companyId: this.companyId() } } });
        if (!category) throw new NotFoundException('Category not found');
        return this.prisma.projectCategory.delete({ where: { id } });
    }

    /**
     * Level 3 (descriptor mode/options) and Level 4 (structure header/
     * description/fields) editing — the Settings UI persists each atomic
     * change (toggle mode, add/remove an option, add/edit/remove a field,
     * blur a text field) immediately, so this accepts a partial patch of
     * whichever of these five columns changed rather than requiring the
     * whole category.
     */
    async updateProjectCategory(id: string, data: any) {
        const category = await this.prisma.projectCategory.findFirst({ where: { id, sector: { companyId: this.companyId() } } });
        if (!category) throw new NotFoundException('Category not found');

        const patch: any = {};

        if (data?.descriptorMode !== undefined) {
            if (data.descriptorMode !== 'dropdown' && data.descriptorMode !== 'free_text') {
                throw new BadRequestException('descriptorMode must be "dropdown" or "free_text"');
            }
            patch.descriptorMode = data.descriptorMode;
        }
        if (data?.descriptorOptions !== undefined) {
            if (!Array.isArray(data.descriptorOptions)) {
                throw new BadRequestException('descriptorOptions must be an array');
            }
            patch.descriptorOptions = data.descriptorOptions
                .map((o: unknown) => String(o ?? '').trim())
                .filter(Boolean);
        }
        if (data?.structureHeaderLabel !== undefined) {
            patch.structureHeaderLabel = String(data.structureHeaderLabel ?? '').trim() || null;
        }
        if (data?.structureDescription !== undefined) {
            patch.structureDescription = String(data.structureDescription ?? '').trim() || null;
        }
        if (data?.structureFields !== undefined) {
            if (!Array.isArray(data.structureFields)) {
                throw new BadRequestException('structureFields must be an array');
            }
            patch.structureFields = data.structureFields.map((f: any) => {
                const label = String(f?.label ?? '').trim();
                if (!label) throw new BadRequestException('Every structure field needs a label');
                const type = f?.type;
                if (type !== 'text' && type !== 'number' && type !== 'select') {
                    throw new BadRequestException('Field type must be text, number, or select');
                }
                return {
                    id: String(f?.id ?? '').trim() || undefined,
                    key: String(f?.key ?? '').trim() || label,
                    label,
                    type,
                    options: type === 'select'
                        ? (Array.isArray(f?.options) ? f.options.map((o: unknown) => String(o ?? '').trim()).filter(Boolean) : [])
                        : undefined,
                };
            });
        }

        return this.prisma.projectCategory.update({ where: { id }, data: patch });
    }
}
