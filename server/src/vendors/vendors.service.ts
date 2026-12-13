import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class VendorsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }

    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(projectId?: string) {
        return this.prisma.vendor.findMany({
            where: { companyId: this.companyId(), ...(projectId ? { projectId } : {}) },
            orderBy: { createdAt: 'asc' },
        });
    }

    findOne(id: string) {
        return this.prisma.vendor.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
    }

    private contactData(data: any) {
        const next = { ...data };
        for (const key of ['contactPerson', 'email', 'phone', 'address']) {
            if (next[key] !== undefined) next[key] = String(next[key]).trim() || null;
        }
        if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) {
            throw new BadRequestException('Enter a valid contractor email address.');
        }
        if (next.phone && next.phone.replace(/\D/g, '').length < 7) {
            throw new BadRequestException('Enter a valid contractor phone number.');
        }
        return next;
    }

    create(data: any) {
        const { companyId: _ignored, ...safeData } = this.contactData(data);
        return this.prisma.vendor.create({ data: { ...safeData, companyId: this.companyId() } });
    }

    async update(id: string, data: any) {
        await this.findOne(id);
        const { companyId: _ignored, ...safeData } = this.contactData(data);
        return this.prisma.vendor.update({ where: { id }, data: safeData });
    }

    async remove(id: string) {
        await this.findOne(id);
        return this.prisma.vendor.delete({ where: { id } });
    }
}
