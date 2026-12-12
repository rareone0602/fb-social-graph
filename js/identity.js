export function isOwnerKey(name) {
  return name === 'USER_ID' || name === 'ACCOUNT_ID';
}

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
const minMagnitude = parts(String(Number.MIN_VALUE));
const maxMagnitude = parts(String(Number.MAX_VALUE));

function outOfRange(field) {
  if (field) return null; // CSV adds the column name and logical record number.
  throw new Error('Bootstrap measurement is outside the supported decimal range.');
}

export function decimal(value, field) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : outOfRange(field);
  if (typeof value !== 'string') return null;
  const exact = parts(value);
  if (!exact) return null;
  if (!Number.isSafeInteger(exact.point)) return outOfRange(field);
  // Check the smallest and largest round-trippable decimal magnitudes
  // before converting nonzero bootstrap tokens to Number.
  if (!field && exact.sign) {
    const magnitude = { ...exact, sign: 1 };
    if (compare(magnitude, minMagnitude) < 0 || compare(magnitude, maxMagnitude) > 0) {
      return outOfRange(field);
    }
  }
  if (field === 'rank' && (exact.sign !== 1 || exact.point < exact.digits.length || compare(exact, maxRank) > 0)) return null;
  if (field === 'score' && (exact.sign < 0 || compare(exact, maxScore) > 0)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || (n === 0 && exact.sign !== 0)) return outOfRange(field);
  // CSV keeps the original tokens. Omitting a rounded bootstrap observation
  // could promote a different person to first place, so stop the analysis.
  if (!field && compare(exact, parts(String(n))) !== 0) {
    throw new Error('Bootstrap measurement exceeds the supported decimal precision.');
  }
  return n;
}

// Both measurements have passed the decimal round-trip check. Align their
// decimal points and compare 10 * multiplier > 5 * base + 4 exactly.
export function aboveActiveThreshold(base, multiplier) {
  if (multiplier <= 0) return false;
  const b = parts(String(base));
  const m = parts(String(multiplier));
  const scale = Math.max(0, b.digits.length - b.point, m.digits.length - m.point);
  const scaled = ({ digits, point }) => BigInt(digits) * 10n ** BigInt(scale + point - digits.length);
  return 10n * scaled(m) > 5n * scaled(b) + 4n * 10n ** BigInt(scale);
}
