import { useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@tryghost/shade/components';
import { runListBatch } from './run-list-batch';

export function ListBatchDialog<T extends { id: string }>({
  rows,
  title,
  description,
  confirm,
  success,
  run,
  onClose,
  onComplete,
  onCloseAutoFocus,
  children,
  destructive,
}: {
  rows: T[];
  title: string;
  description: ReactNode;
  confirm: string;
  success: string;
  run: (row: T) => Promise<unknown>;
  onClose: () => void;
  onComplete: (failed: Set<string>) => void;
  onCloseAutoFocus?: (event: Event) => void;
  children?: ReactNode;
  destructive?: boolean;
}) {
  const [pending, setPending] = useState(false);
  async function submit() {
    setPending(true);
    const failed = await runListBatch(rows, run, success);
    onComplete(failed);
    onClose();
  }

  return (
    <AlertDialog open onOpenChange={(open) => !pending && !open && onClose()}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            disabled={pending}
            loading={pending}
            variant={destructive ? 'destructive' : 'default'}
            onClick={() => void submit()}
          >
            {confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
