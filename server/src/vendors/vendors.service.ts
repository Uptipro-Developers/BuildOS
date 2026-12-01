import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class VendorsService {
    constructor(private prisma: PrismaService) { }

    findAll(projectId?: string) {
        return this.prisma.vendor.findMany({
            where: projectId ? { projectId } : undefined,
            orderBy: { createdAt: 'asc' },
        });
    }

    findOne(id: string) {
        return this.prisma.vendor.findUniqueOrThrow({ where: { id } });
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
        return this.prisma.vendor.create({ data: this.contactData(data) });
    }

    update(id: string, data: any) {
        return this.prisma.vendor.update({ where: { id }, data: this.contactData(data) });
    }

    remove(id: string) {
        return this.prisma.vendor.delete({ where: { id } });
    }
}
