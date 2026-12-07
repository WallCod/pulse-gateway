/**
 * Atomic Redis Lua scripts for distributed rate limiting.
 *
 * Executing read-calculate-write inside a single Redis Lua script guarantees
 * atomicity across concurrent API gateway replicas with zero TOCTOU race conditions.
 */

/**
 * Token Bucket (atomic):
 * KEYS[1] = bucket key
 * ARGV[1] = capacity (max tokens)
 * ARGV[2] = refill_per_ms (tokens / ms)
 * ARGV[3] = now_ms
 * ARGV[4] = requested_tokens (usually 1)
 *
 * Returns: { allowed (0|1), remaining_floor, retry_after_ms, reset_at_ms }
 */
export const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_ms = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens = tonumber(data[1])
local last_refill = tonumber(data[2])

if tokens == nil or last_refill == nil then
  tokens = capacity
  last_refill = now_ms
else
  local elapsed = math.max(0, now_ms - last_refill)
  tokens = math.min(capacity, tokens + (elapsed * refill_per_ms))
  last_refill = now_ms
end

local allowed = 0
local retry_after_ms = 0

if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  local deficit = cost - tokens
  if refill_per_ms > 0 then
    retry_after_ms = math.ceil(deficit / refill_per_ms)
  else
    retry_after_ms = 60000
  end
end

local full_refill_ms = 60000
if refill_per_ms > 0 then
  full_refill_ms = math.ceil((capacity - tokens) / refill_per_ms)
end
local ttl_ms = math.max(full_refill_ms * 2, 10000)

redis.call('HSET', key, 'tokens', tostring(tokens), 'last_refill', tostring(last_refill))
redis.call('PEXPIRE', key, ttl_ms)

local reset_at_ms = now_ms + full_refill_ms
return { allowed, math.floor(tokens), retry_after_ms, reset_at_ms }
`;

/**
 * Sliding Window Log (atomic, exact):
 * KEYS[1] = sorted set key
 * ARGV[1] = max_requests
 * ARGV[2] = window_ms
 * ARGV[3] = now_ms
 * ARGV[4] = unique_member_id
 *
 * Returns: { allowed (0|1), remaining, retry_after_ms, reset_at_ms }
 */
export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local member = ARGV[4]

local window_start = now_ms - window_ms
redis.call('ZREMRANGEBYSCORE', key, '-inf', window_start)

local count = redis.call('ZCARD', key)
local allowed = 0
local remaining = 0
local retry_after_ms = 0
local reset_at_ms = now_ms + window_ms

if count < limit then
  redis.call('ZADD', key, now_ms, member)
  redis.call('PEXPIRE', key, window_ms + 1000)
  allowed = 1
  remaining = limit - count - 1
else
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  if oldest[2] ~= nil then
    local oldest_ts = tonumber(oldest[2])
    reset_at_ms = oldest_ts + window_ms
    retry_after_ms = math.max(1, reset_at_ms - now_ms)
  else
    retry_after_ms = window_ms
  end
  remaining = 0
end

return { allowed, remaining, retry_after_ms, reset_at_ms }
`;

/**
 * Fixed Window Counter (atomic):
 * KEYS[1] = window key (already suffixed with window bucket index)
 * ARGV[1] = max_requests
 * ARGV[2] = window_ms
 * ARGV[3] = now_ms
 * ARGV[4] = window_end_ms
 *
 * Returns: { allowed (0|1), remaining, retry_after_ms, reset_at_ms }
 */
export const FIXED_WINDOW_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local now_ms = tonumber(ARGV[3])
local window_end_ms = tonumber(ARGV[4])

local current = redis.call('INCR', key)
if current == 1 then
  redis.call('PEXPIRE', key, window_ms + 1000)
end

local allowed = 0
local remaining = 0
local retry_after_ms = 0

if current <= limit then
  allowed = 1
  remaining = limit - current
else
  allowed = 0
  remaining = 0
  retry_after_ms = math.max(1, window_end_ms - now_ms)
end

return { allowed, remaining, retry_after_ms, window_end_ms }
`;
