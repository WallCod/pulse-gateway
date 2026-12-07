import { createGatewayApp } from './app.js';
import { loadConfig } from './config.js';
import { MemoryRateLimitStore } from './rate-limiter/memory-store.js';
import { RedisRateLimitStore } from './rate-limiter/redis-store.js';
import type { RateLimitStore } from './types.js';

async function bootstrap() {
  const config = loadConfig();

  let store: RateLimitStore;
  if (config.storeMode === 'redis') {
    const redisStore = new RedisRateLimitStore(config.redisUrl);
    const healthy = await redisStore.isHealthy();
    if (healthy) {
      store = redisStore;
      console.log(`[pulse-gateway] Connected to Redis distributed store (${config.redisUrl})`);
    } else {
      console.warn('[pulse-gateway] Redis unavailable — falling back to in-memory store');
      await redisStore.close().catch(() => undefined);
      store = new MemoryRateLimitStore();
    }
  } else {
    store = new MemoryRateLimitStore();
  }

  const { app } = createGatewayApp({
    store,
    rateLimitConfig: config.rateLimit,
    circuitBreakerConfig: config.circuitBreaker,
    upstreamTarget: config.upstreamTarget,
  });

  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[pulse-gateway] Listening on http://${config.host}:${config.port} (store=${store.mode}, algorithm=${config.rateLimit.algorithm})`,
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[pulse-gateway] Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await store.close().catch(() => undefined);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
