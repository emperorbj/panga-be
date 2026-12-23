import { z } from 'zod';

const postgresUrl = z.url({
  protocol: /^postgres(ql)?$/,
  error: 'must be a PostgreSQL connection URL',
});

export const envSchema = z.object({
  DATABASE_URL: postgresUrl,
  DIRECT_URL: postgresUrl,
  JWT_SECRET: z.string().min(32),
  TOTP_ENCRYPTION_KEY: z.string().min(32),
});

export type Env = z.infer<typeof envSchema>;
