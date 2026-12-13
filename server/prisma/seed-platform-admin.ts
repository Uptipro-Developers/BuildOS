import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
async function main() {
  const args = process.argv.slice(2);
  const read = (name: string) => args.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
  const email = String(read('email') || process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(read('password') || process.env.PLATFORM_ADMIN_PASSWORD || '');
  const name = String(read('name') || process.env.PLATFORM_ADMIN_NAME || 'BuildOS Platform Admin').trim();
  if (!email || password.length < 10) throw new Error('Provide --email and --password (minimum 10 characters).');
  await prisma.platformAdmin.upsert({ where: { email }, create: { name, email, password: await bcrypt.hash(password, 12) }, update: { name, password: await bcrypt.hash(password, 12), status: 'active' } });
  console.log(`Platform administrator ready: ${email}`);
}
main().finally(() => prisma.$disconnect());
