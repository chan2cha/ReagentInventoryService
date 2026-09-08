const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDateKey(value: string, field: "from" | "to") {
  const match = DATE_KEY_PATTERN.exec(value.trim());
  if (!match) throw new Error(`DATE_FILTER_${field.toUpperCase()}_INVALID`);

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1000 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`DATE_FILTER_${field.toUpperCase()}_INVALID`);
  }

  return date;
}

export function inclusiveDateRange(
  filters: { from?: string; to?: string },
  timeZone: "UTC" | "Asia/Seoul" = "UTC"
) {
  const from = filters.from?.trim() ? parseDateKey(filters.from, "from") : undefined;
  const to = filters.to?.trim() ? parseDateKey(filters.to, "to") : undefined;
  if (from && to && from.getTime() > to.getTime()) {
    throw new Error("DATE_FILTER_RANGE_INVALID");
  }
  if (!from && !to) return undefined;

  const offset = timeZone === "Asia/Seoul" ? KOREA_OFFSET_MS : 0;
  return {
    ...(from ? { gte: new Date(from.getTime() - offset) } : {}),
    ...(to ? { lt: new Date(to.getTime() + DAY_MS - offset) } : {})
  };
}

export function inclusiveDateRangeError(from = "", to = "") {
  try {
    inclusiveDateRange({ from, to });
    return "";
  } catch (error) {
    if (!(error instanceof Error)) return "날짜 조건이 올바르지 않습니다.";
    if (error.message === "DATE_FILTER_FROM_INVALID") return "시작일 형식이 올바르지 않습니다.";
    if (error.message === "DATE_FILTER_TO_INVALID") return "종료일 형식이 올바르지 않습니다.";
    if (error.message === "DATE_FILTER_RANGE_INVALID") return "종료일은 시작일과 같거나 이후여야 합니다.";
    return "날짜 조건이 올바르지 않습니다.";
  }
}

export function koreaDateKey(now = new Date()) {
  const korea = new Date(now.getTime() + KOREA_OFFSET_MS);
  const year = korea.getUTCFullYear();
  const month = String(korea.getUTCMonth() + 1).padStart(2, "0");
  const day = String(korea.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function koreaDatePrefix(now = new Date()) {
  return koreaDateKey(now).replaceAll("-", "");
}

export function formatKoreaDateTime(now = new Date()) {
  const korea = new Date(now.getTime() + KOREA_OFFSET_MS);
  const date = [
    korea.getUTCFullYear(),
    String(korea.getUTCMonth() + 1).padStart(2, "0"),
    String(korea.getUTCDate()).padStart(2, "0")
  ].join(".");
  const time = `${String(korea.getUTCHours()).padStart(2, "0")}:${String(korea.getUTCMinutes()).padStart(2, "0")}`;
  return `${date} ${time}`;
}

export function koreaDayRange(now = new Date()) {
  const [year, month, day] = koreaDateKey(now).split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - KOREA_OFFSET_MS);
  return { gte: start, lt: new Date(start.getTime() + DAY_MS) };
}

export function dateOnlyUtc(dateKey: string) {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

export function addDateOnlyDays(dateKey: string, days: number) {
  return new Date(dateOnlyUtc(dateKey).getTime() + days * DAY_MS);
}

export function daysUntilDateOnly(target: Date | string, now = new Date()) {
  const targetKey = typeof target === "string" ? target.slice(0, 10) : target.toISOString().slice(0, 10);
  return Math.round((dateOnlyUtc(targetKey).getTime() - dateOnlyUtc(koreaDateKey(now)).getTime()) / DAY_MS);
}
