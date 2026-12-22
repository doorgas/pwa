import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { requireAdmin } from '@/lib/api-auth';
import { asEnum, badRequest, serverError } from '@/lib/api-utils';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const maxDuration = 10; // Vercel free plan limit

const MAX_BYTES = 15 * 1024 * 1024; // 15MB
const DIRECTORIES = ['courses', 'batches', 'general', 'products', 'products/banner', 'category-icons', 'logos'] as const;

/** Tell the image type from the content; the name and type sent by the browser prove nothing. */
function detectImage(bytes: Uint8Array): { type: string; extension: string } | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: 'image/jpeg', extension: 'jpg' };
  if (bytes[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n') return { type: 'image/png', extension: 'png' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { type: 'image/webp', extension: 'webp' };
  if (ascii(4, 8) === 'ftyp' && /^(avif|avis|mif1)$/.test(ascii(8, 12))) return { type: 'image/avif', extension: 'avif' };
  return null;
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const limit = rateLimit(`upload:${auth.admin.id}`, 120, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  // Refuse an oversized request before reading it into memory.
  if (Number(request.headers.get('content-length')) > MAX_BYTES + 1024 * 1024) {
    return badRequest('File too large. Maximum size is 15MB.');
  }

  try {
    const formData = await request.formData().catch(() => null);
    const file = formData?.get('file');
    if (!(file instanceof File)) return badRequest('No file provided');
    if (file.size > MAX_BYTES) return badRequest('File too large. Maximum size is 15MB.');

    const directory = asEnum(formData?.get('directory') || 'general', DIRECTORIES);
    if (!directory) return badRequest(`Invalid directory. Allowed directories: ${DIRECTORIES.join(', ')}`);

    const image = detectImage(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    if (!image) return badRequest('Invalid file type. Only JPEG, PNG, WebP, and AVIF images are allowed.');

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return serverError('upload', new Error('BLOB_READ_WRITE_TOKEN is not configured'), 'Server configuration error');
    }

    const fileName = `${directory}/${Date.now()}-${randomUUID()}.${image.extension}`;
    const blob = await put(fileName, file, {
      access: 'public',
      token: process.env.BLOB_READ_WRITE_TOKEN,
      contentType: image.type,
      addRandomSuffix: false, // the name is already random
    });

    return NextResponse.json({ url: blob.url, fileName });
  } catch (error) {
    return serverError('upload', error, 'Failed to upload file');
  }
}
