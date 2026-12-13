import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TenancyService } from '../tenancy/tenancy.service';

@Injectable()
export class ClaimsService {
    constructor(private prisma: PrismaService, private tenancy: TenancyService) { }
    private companyId() { return this.tenancy.currentCompanyId() || 'company_default'; }

    findAll(status?: string, employeeId?: string) {
        return this.prisma.claim.findMany({
            where: {
                companyId: this.companyId(),
                ...(status ? { status: status as any } : {}),
                ...(employeeId ? { employeeId } : {}),
            },
            include: { employee: { include: { department: true } }, claimType: true },
            orderBy: { createdAt: 'desc' },
        });
    }

    findOne(id: string) {
        return this.prisma.claim.findFirstOrThrow({
            where: { id, companyId: this.companyId() },
            include: { employee: { include: { department: true } }, claimType: true },
        });
    }

    async create(data: any) {
        const [employee, claimType] = await Promise.all([
            this.prisma.employee.findFirst({ where: { id: data?.employeeId, companyId: this.companyId() }, select: { id: true } }),
            this.prisma.claimType.findFirst({ where: { id: data?.claimTypeId, companyId: this.companyId() }, select: { id: true } }),
        ]);
        if (!employee) throw new BadRequestException('That employee does not belong to your company');
        if (!claimType) throw new BadRequestException('That claim type does not belong to your company');
        return this.prisma.claim.create({
            data: { ...data, companyId: this.companyId() },
            include: { employee: { include: { department: true } }, claimType: true },
        });
    }

    async update(id: string, data: any) {
        await this.prisma.claim.findFirstOrThrow({ where: { id, companyId: this.companyId() } });
        if (data?.employeeId) {
            const employee = await this.prisma.employee.findFirst({ where: { id: data.employeeId, companyId: this.companyId() }, select: { id: true } });
            if (!employee) throw new BadRequestException('That employee does not belong to your company');
        }
        if (data?.claimTypeId) {
            const claimType = await this.prisma.claimType.findFirst({ where: { id: data.claimTypeId, companyId: this.companyId() }, select: { id: true } });
            if (!claimType) throw new BadRequestException('That claim type does not belong to your company');
        }
        return this.prisma.claim.update({
            where: { id },
            data,
            include: { employee: { include: { department: true } }, claimType: true },
        });
    }

    remove(id: string) {
        return this.prisma.claim.deleteMany({ where: { id, companyId: this.companyId() } });
    }
}
