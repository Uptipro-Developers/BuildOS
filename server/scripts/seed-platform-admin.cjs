const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

function readArgument(name) {
  const prefix = `--${name}=`;
  const value = process.argv.slice(2).find((argument) => argument.startsWith(prefix));
  return value ? value.slice(prefix.length) : undefined;
}

async function main() {
  const email = String(
    readArgument('email') || process.env.PLATFORM_ADMIN_EMAIL || '',
  ).trim().toLowerCase();
  const password = String(
    readArgument('password') || process.env.PLATFORM_ADMIN_PASSWORD || '',
  );
  const name = String(
    readArgument('name') ||
    process.env.PLATFORM_ADMIN_NAME ||
    'BuildOS Platform Admin',
  ).trim();

  if (!email || password.length < 10) {
    throw new Error(
      'Provide --email and --password (minimum 10 characters), or set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD.',
    );
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  await prisma.platformAdmin.upsert({
    where: { email },
    create: { name, email, password: hashedPassword, status: 'active' },
    update: { name, password: hashedPassword, status: 'active' },
  });

  console.log(`Platform administrator ready: ${email}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
