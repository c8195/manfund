const LOCAL_DT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function readZonedWallParts(epochMs: number, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(new Date(epochMs));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second ?? 0,
  };
}

/**
 * Converts a wall-clock `datetime-local` string (`YYYY-MM-DDTHH:mm[:ss]`)
 * in an explicit IANA timezone into an authoritative UTC ISO-8601 string.
 * Throws explicit errors for invalid dates, invalid timezones, or nonexistent
 * DST spring-forward local times instead of falling back to browser local time.
 */
export function zonedLocalToUtcIso(localValue: string, timeZone: string): string {
  const trimmedLocal = String(localValue ?? '').trim();
  const trimmedTz = String(timeZone ?? '').trim();
  const match = LOCAL_DT_RE.exec(trimmedLocal);
  if (!match) {
    throw new Error('INVALID_LOCAL_DEADLINE');
  }
  if (!trimmedTz) {
    throw new Error('INVALID_TIMEZONE');
  }

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: trimmedTz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    throw new Error('INVALID_TIMEZONE');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  const calendarCheck = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
    || calendarCheck.getUTCHours() !== hour
    || calendarCheck.getUTCMinutes() !== minute
    || calendarCheck.getUTCSeconds() !== second
  ) {
    throw new Error('INVALID_LOCAL_DEADLINE');
  }

  const wallAsUtcMs = calendarCheck.getTime();
  let guess = wallAsUtcMs;
  for (let i = 0; i < 3; i += 1) {
    const parts = readZonedWallParts(guess, formatter);
    const renderedWallMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const next = wallAsUtcMs - (renderedWallMs - guess);
    if (next === guess) break;
    guess = next;
  }

  const verified = readZonedWallParts(guess, formatter);
  if (
    verified.year !== year
    || verified.month !== month
    || verified.day !== day
    || verified.hour !== hour
    || verified.minute !== minute
    || verified.second !== second
  ) {
    throw new Error('DST_NONEXISTENT_LOCAL_TIME');
  }

  return new Date(guess).toISOString();
}
