export const CIRCUIT_STATES = Object.freeze({
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN',
});

export class CircuitBreakerOpenError extends Error {
  constructor(breakerName = 'default', retryAfterMs = 0) {
    super(`Circuit breaker "${breakerName}" is OPEN`);
    this.name = 'CircuitBreakerOpenError';
    this.code = 'CIRCUIT_OPEN';
    this.breakerName = breakerName;
    this.retryAfterMs = Math.max(0, Math.ceil(retryAfterMs));
  }
}

export class CircuitBreakerTimeoutError extends Error {
  constructor(breakerName = 'default', timeoutMs = 0) {
    super(`Circuit breaker "${breakerName}" timed out after ${timeoutMs}ms`);
    this.name = 'CircuitBreakerTimeoutError';
    this.code = 'CIRCUIT_TIMEOUT';
    this.breakerName = breakerName;
    this.timeoutMs = timeoutMs;
    this.transient = true;
  }
}

function defaultIsFailure() {
  return true;
}

export class CircuitBreaker {
  #action;
  #name;
  #timeoutMs;
  #resetTimeoutMs;
  #errorThresholdPercentage;
  #volumeThreshold;
  #failureThreshold;
  #halfOpenMaxCalls;
  #halfOpenSuccessThreshold;
  #rollingWindowMs;
  #isFailure;
  #fallback;
  #now;
  #onStateChange;

  #state = CIRCUIT_STATES.CLOSED;
  #openedAt = 0;
  #consecutiveFailures = 0;
  #halfOpenInFlight = 0;
  #halfOpenSuccesses = 0;
  #outcomes = [];
  #stats = {
    totalCalls: 0,
    successes: 0,
    failures: 0,
    timeouts: 0,
    shortCircuits: 0,
    fallbacks: 0,
  };

  constructor(actionOrOptions = {}, maybeOptions = undefined) {
    let action = null;
    let options = actionOrOptions;
    if (typeof actionOrOptions === 'function') {
      action = actionOrOptions;
      options = maybeOptions ?? {};
    }
    const opts = options && typeof options === 'object' ? options : {};
    this.#action = action;
    this.#name = typeof opts.name === 'string' && opts.name.trim() ? opts.name.trim() : 'default';
    this.#timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(0, opts.timeoutMs) : 5_000;
    this.#resetTimeoutMs = Number.isFinite(opts.resetTimeoutMs) ? Math.max(1, opts.resetTimeoutMs) : 15_000;
    this.#errorThresholdPercentage = Number.isFinite(opts.errorThresholdPercentage)
      ? Math.min(100, Math.max(1, opts.errorThresholdPercentage))
      : 50;
    this.#volumeThreshold = Number.isFinite(opts.volumeThreshold)
      ? Math.max(1, Math.trunc(opts.volumeThreshold))
      : 5;
    this.#failureThreshold = Number.isFinite(opts.failureThreshold)
      ? Math.max(1, Math.trunc(opts.failureThreshold))
      : 5;
    this.#halfOpenMaxCalls = Number.isFinite(opts.halfOpenMaxCalls)
      ? Math.max(1, Math.trunc(opts.halfOpenMaxCalls))
      : 1;
    this.#halfOpenSuccessThreshold = Number.isFinite(opts.halfOpenSuccessThreshold)
      ? Math.max(1, Math.trunc(opts.halfOpenSuccessThreshold))
      : 2;
    this.#rollingWindowMs = Number.isFinite(opts.rollingWindowMs)
      ? Math.max(1, opts.rollingWindowMs)
      : 30_000;
    this.#isFailure = typeof opts.isFailure === 'function' ? opts.isFailure : defaultIsFailure;
    this.#fallback = typeof opts.fallback === 'function' ? opts.fallback : null;
    this.#now = typeof opts.now === 'function' ? opts.now : Date.now;
    this.#onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;
  }

  get name() {
    return this.#name;
  }

  get state() {
    this.#syncOpenToHalfOpen();
    return this.#state;
  }

  getState() {
    return this.state;
  }

  getStats() {
    this.#syncOpenToHalfOpen();
    this.#pruneOutcomes(this.#now());
    return {
      name: this.#name,
      state: this.#state,
      consecutiveFailures: this.#consecutiveFailures,
      halfOpenInFlight: this.#halfOpenInFlight,
      halfOpenSuccesses: this.#halfOpenSuccesses,
      windowCount: this.#outcomes.length,
      ...this.#stats,
    };
  }

  reset() {
    const prev = this.#state;
    this.#state = CIRCUIT_STATES.CLOSED;
    this.#openedAt = 0;
    this.#consecutiveFailures = 0;
    this.#halfOpenInFlight = 0;
    this.#halfOpenSuccesses = 0;
    this.#outcomes = [];
    if (prev !== CIRCUIT_STATES.CLOSED) {
      this.#notifyStateChange(prev, CIRCUIT_STATES.CLOSED, 'reset');
    }
  }

  open() {
    this.#transitionTo(CIRCUIT_STATES.OPEN, 'manual');
  }

  close() {
    this.#transitionTo(CIRCUIT_STATES.CLOSED, 'manual');
  }

  #notifyStateChange(from, to, reason) {
    if (!this.#onStateChange || from === to) return;
    try {
      this.#onStateChange({ name: this.#name, from, to, reason, at: this.#now() });
    } catch {
      // State-change listeners must not break execution flow.
    }
  }

  #transitionTo(nextState, reason) {
    const prev = this.#state;
    if (prev === nextState) {
      if (nextState === CIRCUIT_STATES.OPEN) {
        this.#openedAt = this.#now();
      }
      return;
    }
    this.#state = nextState;
    if (nextState === CIRCUIT_STATES.OPEN) {
      this.#openedAt = this.#now();
      this.#halfOpenSuccesses = 0;
    } else if (nextState === CIRCUIT_STATES.HALF_OPEN) {
      this.#halfOpenSuccesses = 0;
    } else if (nextState === CIRCUIT_STATES.CLOSED) {
      this.#openedAt = 0;
      this.#consecutiveFailures = 0;
      this.#halfOpenSuccesses = 0;
      this.#outcomes = [];
    }
    this.#notifyStateChange(prev, nextState, reason);
  }

  #syncOpenToHalfOpen() {
    if (this.#state !== CIRCUIT_STATES.OPEN) return;
    const elapsed = this.#now() - this.#openedAt;
    if (elapsed >= this.#resetTimeoutMs) {
      this.#transitionTo(CIRCUIT_STATES.HALF_OPEN, 'reset_timeout');
    }
  }

  #pruneOutcomes(currentTime) {
    const cutoff = currentTime - this.#rollingWindowMs;
    while (this.#outcomes.length > 0 && this.#outcomes[0].at < cutoff) {
      this.#outcomes.shift();
    }
  }

  #recordSuccess(isHalfOpenProbe) {
    this.#stats.successes += 1;
    this.#consecutiveFailures = 0;
    if (isHalfOpenProbe) {
      if (this.#state === CIRCUIT_STATES.HALF_OPEN) {
        this.#halfOpenSuccesses += 1;
        if (this.#halfOpenSuccesses >= this.#halfOpenSuccessThreshold) {
          this.#transitionTo(CIRCUIT_STATES.CLOSED, 'half_open_recovered');
        }
      }
      return;
    }
    const ts = this.#now();
    this.#pruneOutcomes(ts);
    this.#outcomes.push({ at: ts, ok: true });
  }

  #recordFailure(isHalfOpenProbe, err) {
    this.#stats.failures += 1;
    if (err instanceof CircuitBreakerTimeoutError || err?.code === 'CIRCUIT_TIMEOUT') {
      this.#stats.timeouts += 1;
    }
    if (isHalfOpenProbe) {
      this.#transitionTo(CIRCUIT_STATES.OPEN, 'half_open_probe_failed');
      return;
    }
    this.#consecutiveFailures += 1;
    const ts = this.#now();
    this.#pruneOutcomes(ts);
    this.#outcomes.push({ at: ts, ok: false });

    if (this.#consecutiveFailures >= this.#failureThreshold) {
      this.#transitionTo(CIRCUIT_STATES.OPEN, 'consecutive_failures');
      return;
    }
    const total = this.#outcomes.length;
    if (total >= this.#volumeThreshold) {
      let failed = 0;
      for (const entry of this.#outcomes) {
        if (!entry.ok) failed += 1;
      }
      const pct = (failed / total) * 100;
      if (pct >= this.#errorThresholdPercentage) {
        this.#transitionTo(CIRCUIT_STATES.OPEN, 'error_threshold_percentage');
      }
    }
  }

  async #runWithTimeout(fn, args) {
    if (this.#timeoutMs <= 0) {
      return await fn(...args);
    }
    return await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new CircuitBreakerTimeoutError(this.#name, this.#timeoutMs));
      }, this.#timeoutMs);
      timer.unref?.();

      Promise.resolve()
        .then(() => fn(...args))
        .then(
          (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
          },
        );
    });
  }

  async #invokeFallbackOrThrow(err, args) {
    if (!this.#fallback) {
      throw err;
    }
    this.#stats.fallbacks += 1;
    return await this.#fallback(err, ...args);
  }

  async execute(fn, ...args) {
    if (typeof fn !== 'function') {
      throw new TypeError('CircuitBreaker.execute requires a function');
    }
    this.#stats.totalCalls += 1;
    this.#syncOpenToHalfOpen();

    if (this.#state === CIRCUIT_STATES.OPEN) {
      this.#stats.shortCircuits += 1;
      const retryAfterMs = Math.max(0, this.#resetTimeoutMs - (this.#now() - this.#openedAt));
      return await this.#invokeFallbackOrThrow(
        new CircuitBreakerOpenError(this.#name, retryAfterMs),
        args,
      );
    }

    const isHalfOpen = this.#state === CIRCUIT_STATES.HALF_OPEN;
    if (isHalfOpen) {
      if (this.#halfOpenInFlight >= this.#halfOpenMaxCalls) {
        this.#stats.shortCircuits += 1;
        return await this.#invokeFallbackOrThrow(
          new CircuitBreakerOpenError(this.#name, this.#resetTimeoutMs),
          args,
        );
      }
      this.#halfOpenInFlight += 1;
    }

    try {
      const result = await this.#runWithTimeout(fn, args);
      this.#recordSuccess(isHalfOpen);
      return result;
    } catch (err) {
      if (!this.#isFailure(err)) {
        throw err;
      }
      this.#recordFailure(isHalfOpen, err);
      return await this.#invokeFallbackOrThrow(err, args);
    } finally {
      if (isHalfOpen && this.#halfOpenInFlight > 0) {
        this.#halfOpenInFlight -= 1;
      }
    }
  }

  exec(fn, ...args) {
    return this.execute(fn, ...args);
  }

  fire(...args) {
    if (this.#action) {
      return this.execute(this.#action, ...args);
    }
    if (typeof args[0] === 'function') {
      const [fn, ...rest] = args;
      return this.execute(fn, ...rest);
    }
    throw new TypeError('CircuitBreaker.fire requires a bound action or leading function argument');
  }
}

export function createCircuitBreaker(actionOrOptions = {}, maybeOptions = undefined) {
  return new CircuitBreaker(actionOrOptions, maybeOptions);
}
