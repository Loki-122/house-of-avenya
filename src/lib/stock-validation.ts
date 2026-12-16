export const MAX_STOCK_QUANTITY = 2_147_483_647;

export type StockValidationResult =
  | { ok: true; stock: number }
  | { ok: false; error: string };

export function validateStockValue(value: unknown): StockValidationResult {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'Stock must be a whole number between 0 and 2147483647' };
  }
  if (!Number.isInteger(value) || value < 0 || value > MAX_STOCK_QUANTITY) {
    return { ok: false, error: 'Stock must be a whole number between 0 and 2147483647' };
  }
  return { ok: true, stock: value };
}

export function parseStockInput(value: unknown): StockValidationResult {
  if (typeof value === 'number') {
    return validateStockValue(value);
  }
  if (typeof value !== 'string') {
    return { ok: false, error: 'Stock must be a whole number between 0 and 2147483647' };
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Stock must be a whole number between 0 and 2147483647' };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed > MAX_STOCK_QUANTITY) {
    return { ok: false, error: 'Stock must be a whole number between 0 and 2147483647' };
  }
  return { ok: true, stock: parsed };
}

export type BulkStockRow = { id: string; stock: number };

export type BulkStockValidationResult =
  | { ok: true; rows: BulkStockRow[] }
  | { ok: false; error: string };

export function validateBulkStockRows(rows: unknown): BulkStockValidationResult {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, error: 'No stock changes were supplied' };
  }
  const seen = new Set<string>();
  const normalized: BulkStockRow[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) {
      return { ok: false, error: 'Each stock change must include a variant id and stock level' };
    }
    const candidate = row as { id?: unknown; stock?: unknown };
    if (typeof candidate.id !== 'string' || !candidate.id.trim()) {
      return { ok: false, error: 'Each stock change must include a variant id' };
    }
    const id = candidate.id.trim();
    if (seen.has(id)) {
      return { ok: false, error: `Duplicate stock change for variant ${id}` };
    }
    seen.add(id);
    const validated = validateStockValue(candidate.stock);
    if (!validated.ok) {
      return { ok: false, error: `Invalid stock for variant ${id}: ${validated.error}` };
    }
    normalized.push({ id, stock: validated.stock });
  }
  return { ok: true, rows: normalized };
}

export function validateVariantId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export type VariantStockEntry = {
  size: string | null;
  color: string | null;
  stock: number;
};

export function getVariantStock(
  variantStock: VariantStockEntry[] | undefined,
  size: string | null,
  color: string | null,
): number | null {
  if (!variantStock || variantStock.length === 0) return null;
  const match = variantStock.find(
    (variant) => variant.size === size && variant.color === color,
  );
  return match ? match.stock : 0;
}

export type StockStatusLevel = 'in-stock' | 'low-stock' | 'sold-out';

export function stockStatusForQuantity(stock: number): StockStatusLevel {
  if (stock <= 0) return 'sold-out';
  if (stock <= 5) return 'low-stock';
  return 'in-stock';
}
