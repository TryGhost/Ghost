import { toast } from 'sonner';

// For actions with only a single-record endpoint. Work from the snapshot the
// user confirmed, even if a successful write removes a row from the list.
export async function runListBatch<T extends { id: string }>(
  rows: T[],
  run: (row: T) => Promise<unknown>,
  success: string,
) {
  const failed = new Set<string>();
  for (const row of rows) {
    try {
      await run(row);
    } catch {
      failed.add(row.id);
    }
  }
  if (failed.size) {
    toast.error(`${failed.size} of ${rows.length} actions failed`);
  } else {
    toast.success(success);
  }
  return failed;
}
