export function calculateDiscount(
  monthly: number | null | undefined,
  yearly: number | null | undefined,
) {
  if (!monthly || !yearly) {
    return 0;
  }

  const discount = 100 - Math.floor(((yearly / 12) * 100) / monthly);
  return discount >= 1 && discount < 100 ? discount : 0;
}
