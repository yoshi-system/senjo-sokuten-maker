const largeNumber = new Intl.NumberFormat('en-US', {
  useGrouping: false, minimumFractionDigits: 6, maximumFractionDigits: 6,
});

export function formatCoordinate(value) {
  if (Math.abs(value) >= 1e21) return largeNumber.format(value);
  return (Math.abs(value) < 0.0000005 ? 0 : value).toFixed(6);
}
