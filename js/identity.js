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

export function decimal(value) {
  if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(value)) {
    value = Number(value);
  }
  return Number.isFinite(value) ? value : null;
}
