import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface StoredReportMedia {
  reference: string;
  key: string;
  provider: 'local' | 'supabase';
}

const LOCAL_UPLOAD_DIRECTORY = join(process.cwd(), 'uploads');
const DEFAULT_BUCKET = 'report-images';
const SUPABASE_REFERENCE_PREFIX = 'supabase://';

@Injectable()
export class ReportMediaService implements OnModuleInit {
  private readonly logger = new Logger(ReportMediaService.name);
  private readonly supabaseUrl?: string;
  private readonly serviceRoleKey?: string;
  private readonly bucket: string;

  constructor(private readonly config: ConfigService) {
    this.supabaseUrl = this.config
      .get<string>('SUPABASE_URL')
      ?.trim()
      .replace(/\/$/, '');
    this.serviceRoleKey = this.config
      .get<string>('SUPABASE_SERVICE_ROLE_KEY')
      ?.trim();
    this.bucket =
      this.config.get<string>('SUPABASE_STORAGE_BUCKET')?.trim() ||
      DEFAULT_BUCKET;

    if (Boolean(this.supabaseUrl) !== Boolean(this.serviceRoleKey)) {
      throw new Error(
        'SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY deben configurarse juntos.',
      );
    }
  }

  async onModuleInit() {
    if (this.usesSupabase) {
      await this.ensurePrivateBucket();
      this.logger.log(`Las imágenes se almacenan de forma privada en Supabase (${this.bucket}).`);
      return;
    }

    this.logger.warn(
      'Supabase Storage no está configurado; se usará almacenamiento local solo para desarrollo.',
    );
  }

  async upload(file: Express.Multer.File, folder: 'reports' | 'evidence') {
    const objectKey = `${folder}/${randomUUID()}.${this.extensionFor(file)}`;

    if (this.usesSupabase) {
      const response = await this.request(
        `/storage/v1/object/${encodeURIComponent(this.bucket)}/${this.encodeObjectKey(objectKey)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': file.mimetype,
            'x-upsert': 'false',
          },
          body: file.buffer as unknown as BodyInit,
        },
      );

      if (!response.ok) {
        throw new Error(
          `No se pudo guardar la imagen en Supabase Storage (${response.status}).`,
        );
      }

      return {
        reference: `${SUPABASE_REFERENCE_PREFIX}${this.bucket}/${objectKey}`,
        key: objectKey,
        provider: 'supabase',
      } satisfies StoredReportMedia;
    }

    const filename = objectKey.split('/').at(-1)!;
    await mkdir(LOCAL_UPLOAD_DIRECTORY, { recursive: true });
    await writeFile(join(LOCAL_UPLOAD_DIRECTORY, filename), file.buffer);

    return {
      reference: `/uploads/${filename}`,
      key: filename,
      provider: 'local',
    } satisfies StoredReportMedia;
  }

  async getAccessibleUrl(reference: string | null | undefined) {
    if (!reference || !reference.startsWith(SUPABASE_REFERENCE_PREFIX)) {
      return reference ?? undefined;
    }

    if (!this.usesSupabase) {
      this.logger.warn('Se encontró una imagen de Supabase sin configurar Supabase Storage.');
      return undefined;
    }

    const { bucket, key } = this.parseReference(reference);
    const response = await this.request(
      `/storage/v1/object/sign/${encodeURIComponent(bucket)}/${this.encodeObjectKey(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: 3600 }),
      },
    );

    if (!response.ok) {
      this.logger.warn(
        `No se pudo generar un enlace temporal para una imagen (${response.status}).`,
      );
      return undefined;
    }

    const payload = (await response.json()) as { signedURL?: string };
    if (!payload.signedURL) return undefined;

    return payload.signedURL.startsWith('http')
      ? payload.signedURL
      : `${this.supabaseUrl}/storage/v1${payload.signedURL}`;
  }

  async remove(media: StoredReportMedia | undefined) {
    if (!media) return;

    if (media.provider === 'supabase' && this.usesSupabase) {
      const response = await this.request(
        `/storage/v1/object/${encodeURIComponent(this.bucket)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefixes: [media.key] }),
        },
      );

      if (!response.ok) {
        this.logger.warn(
          `No se pudo eliminar la imagen huérfana de Supabase (${response.status}).`,
        );
      }
      return;
    }

    if (media.provider === 'local') {
      await rm(join(LOCAL_UPLOAD_DIRECTORY, media.key), { force: true });
    }
  }

  private get usesSupabase() {
    return Boolean(this.supabaseUrl && this.serviceRoleKey);
  }

  private async ensurePrivateBucket() {
    const existingBucket = await this.request(
      `/storage/v1/bucket/${encodeURIComponent(this.bucket)}`,
    );

    if (existingBucket.ok) return;

    if (existingBucket.status !== 404) {
      throw new Error(
        `No se pudo comprobar el bucket de Supabase (${existingBucket.status}).`,
      );
    }

    const createdBucket = await this.request('/storage/v1/bucket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: this.bucket,
        name: this.bucket,
        public: false,
      }),
    });

    if (!createdBucket.ok && createdBucket.status !== 409) {
      throw new Error(
        `No se pudo crear el bucket de Supabase (${createdBucket.status}).`,
      );
    }
  }

  private request(path: string, init: RequestInit = {}) {
    return fetch(`${this.supabaseUrl}${path}`, {
      ...init,
      headers: {
        apikey: this.serviceRoleKey!,
        Authorization: `Bearer ${this.serviceRoleKey!}`,
        ...init.headers,
      },
    });
  }

  private parseReference(reference: string) {
    const path = reference.slice(SUPABASE_REFERENCE_PREFIX.length);
    const [bucket, ...keyParts] = path.split('/');
    const key = keyParts.join('/');

    if (!bucket || !key) {
      throw new Error('Referencia de imagen de Supabase inválida.');
    }

    return { bucket, key };
  }

  private encodeObjectKey(objectKey: string) {
    return objectKey.split('/').map(encodeURIComponent).join('/');
  }

  private extensionFor(file: Express.Multer.File) {
    switch (file.mimetype) {
      case 'image/png':
        return 'png';
      case 'image/webp':
        return 'webp';
      default:
        return 'jpg';
    }
  }
}
