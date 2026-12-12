// Keep opaque CSV identifiers as strings, including leading zeros. Never round a
// JSON number that is outside the exact integer range into someone else's ID.
export function identifier(value) {
  if (Number.isSafeInteger(value)) value = String(value);
  return typeof value === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(value) ? value : '';
}

// Source-provided URLs are deliberately ignored, even for links on facebook.com.
export function profileURL(id) {
  return typeof id === 'string' && /^[0-9]+$/.test(id)
    ? 'https://www.facebook.com/profile.php?id=' + id : null;
}

// Keep the significant digits and the decimal point relative to their start.
// For example 0.0120 and 12e-3 both have digits "12" and point -1.
function parts(text) {
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[Ee]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const whole = match[2] ?? '';
  const digits = whole + (match[3] ?? match[4] ?? '');
  const first = digits.search(/[1-9]/);
  if (first < 0) return { sign: 0, point: 0, digits: '' };
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const point = whole.length - first + Number(match[5] ?? 0);
  if (!Number.isSafeInteger(point)) return null;
  return { sign: match[1] === '-' ? -1 : 1, point, digits: digits.slice(first, end) };
}

function compare(a, b) {
  if (a.sign !== b.sign) return a.sign - b.sign;
  if (a.point !== b.point) return a.sign * (a.point - b.point);
  if (a.digits === b.digits) return 0;
  return a.digits > b.digits ? a.sign : -a.sign;
}

// Missing measurements compare equal only to other missing measurements.
export function compareDecimalText(a, b) {
  if (a === b) return 0;
  if (!a || !b) return a ? 1 : -1;
  return compare(parts(a), parts(b));
}

const maxRank = parts(String(Number.MAX_SAFE_INTEGER));
const maxScore = parts('100');

export function decimal(value, field) {
  if (typeof value !== 'string') return Number.isFinite(value) ? value : null;
  const exact = parts(value);
  if (!exact) return null;
  if (field === 'rank' && (exact.sign !== 1 || exact.point < exact.digits.length || compare(exact, maxRank) > 0)) return null;
  if (field === 'score' && (exact.sign < 0 || compare(exact, maxScore) > 0)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || (n === 0 && exact.sign !== 0)) return null;
  // CSV keeps the original tokens. Omitting a rounded bootstrap observation
  // could promote a different person to first place, so stop the analysis.
  if (!field && compare(exact, parts(String(n))) !== 0) {
    throw new Error('Bootstrap measurement exceeds the supported decimal precision.');
  }
  return n;
}
