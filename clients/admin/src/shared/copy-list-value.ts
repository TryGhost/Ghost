import { toast } from 'sonner';

export async function copyListValue(value: string, successMessage: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(successMessage);
  } catch {
    toast.error('Couldn’t copy to clipboard');
  }
}
