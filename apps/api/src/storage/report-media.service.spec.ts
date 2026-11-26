import { ConfigService } from '@nestjs/config';
import { ReportMediaService } from './report-media.service';

describe('ReportMediaService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function createService(values: Record<string, string | undefined>) {
    const config = {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;

    return new ReportMediaService(config);
  }

  it('rejects an incomplete Supabase configuration', () => {
    expect(() =>
      createService({ SUPABASE_URL: 'https://project.supabase.co' }),
    ).toThrow('SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY');
  });

  it('stores a Supabase reference instead of a public URL', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock as unknown as typeof fetch;
    const service = createService({
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    });

    const uploaded = await service.upload(
      {
        buffer: Buffer.from('image'),
        mimetype: 'image/png',
      } as Express.Multer.File,
      'reports',
    );

    expect(uploaded.provider).toBe('supabase');
    expect(uploaded.reference).toMatch(
      /^supabase:\/\/report-images\/reports\/.+\.png$/,
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/storage/v1/object/report-images/reports/'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('generates a temporary URL for a private Supabase image', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        signedURL: '/object/sign/report-images/reports/photo.png?token=temporary',
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const service = createService({
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    });

    await expect(
      service.getAccessibleUrl('supabase://report-images/reports/photo.png'),
    ).resolves.toBe(
      'https://project.supabase.co/storage/v1/object/sign/report-images/reports/photo.png?token=temporary',
    );
  });
});
