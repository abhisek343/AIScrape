'use server';

import { auth } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';

import prisma from '@/lib/prisma';
import { generateApiKey } from '@/lib/auth/api-key';

export async function listApiKeys() {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  return prisma.apiKey.findMany({
    where: { userId, revokedAt: null },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      lastUsedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function createApiKey(name: string, scopes = 'workflows:run,mcp:use') {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80) {
    throw new Error('API key name must be between 1 and 80 characters');
  }

  const generated = generateApiKey();
  const created = await prisma.apiKey.create({
    data: {
      userId,
      name: trimmed,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      scopes,
    },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      createdAt: true,
    },
  });

  revalidatePath('/credentials');
  return {
    ...created,
    // Raw secret is returned once at creation time only
    rawKey: generated.rawKey,
  };
}

export async function revokeApiKey(id: string) {
  const { userId } = await auth();
  if (!userId) throw new Error('Unauthorized');

  await prisma.apiKey.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  revalidatePath('/credentials');
  return { ok: true };
}
