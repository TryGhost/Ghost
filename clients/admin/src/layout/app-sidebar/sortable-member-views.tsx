import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  type Modifier,
  MouseSensor,
  TouchSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn, formatNumber } from '@tryghost/shade/utils';
import { type ReactNode, useRef } from 'react';
import { type MemberSidebarView } from './member-sidebar-views';
import { NavSavedViewRow } from './nav-saved-views';

interface SortableMemberViewsProps {
  sortable: MemberSidebarView[];
  onMove: (id: string, overId: string) => void;
  children: ReactNode;
}

export function SortableMemberViews({ sortable, onMove, children }: SortableMemberViewsProps) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
  );

  const listRef = useRef<HTMLDivElement>(null);
  const keepInList: Modifier = ({ transform, draggingNodeRect }) => {
    const list = listRef.current?.getBoundingClientRect();
    if (!list || !draggingNodeRect) {
      return transform;
    }
    const highest = list.top - draggingNodeRect.top;
    const lowest = list.bottom - draggingNodeRect.bottom;
    return { ...transform, x: 0, y: Math.min(Math.max(transform.y, highest), lowest) };
  };

  const lastOverId = useRef<UniqueIdentifier | null>(null);
  const indexOf = (id: UniqueIdentifier) => sortable.findIndex((view) => view.id === id);
  const name = (id: UniqueIdentifier) => sortable[indexOf(id)]?.name ?? '';
  const position = (id: UniqueIdentifier) =>
    `position ${formatNumber(indexOf(id) + 1)} of ${formatNumber(sortable.length)}`;
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      lastOverId.current = active.id;
      return `Picked up ${name(active.id)}, ${position(active.id)}.`;
    },
    onDragOver: ({ active, over }) => {
      if (!over || over.id === lastOverId.current) {
        return undefined;
      }
      lastOverId.current = over.id;
      return `${name(active.id)} moved to ${position(over.id)}.`;
    },
    onDragEnd: ({ active, over }) =>
      `${name(active.id)} dropped at ${position(over?.id ?? active.id)}.`,
    onDragCancel: ({ active }) =>
      `Moving cancelled. ${name(active.id)} stays at ${position(active.id)}.`,
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) {
      onMove(String(active.id), String(over.id));
    }
  };

  return (
    <DndContext
      accessibility={{ announcements, screenReaderInstructions: { draggable: '' } }}
      collisionDetection={closestCenter}
      modifiers={[keepInList]}
      sensors={sensors}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={sortable.map((view) => view.id)}
        strategy={verticalListSortingStrategy}
      >
        <div ref={listRef} className="flex flex-col gap-[inherit]">
          {children}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({ view }: { view: MemberSidebarView }) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: view.id,
  });

  return (
    <NavSavedViewRow
      row={{
        ref: setNodeRef,
        className: cn(
          isDragging &&
            'z-10 cursor-grabbing [&_a]:pointer-events-none [&_a]:bg-sidebar-accent [&_a]:shadow-sm',
        ),
        'data-dragging': isDragging || undefined,
        style: {
          transform: CSS.Translate.toString(transform),
          transition,
        },
        ...listeners,
        onDragStart: (event) => event.preventDefault(),
      }}
      view={view}
    />
  );
}

export function SortableMemberViewRows({ views }: { views: MemberSidebarView[] }) {
  return views.map((view) => <SortableRow key={view.id} view={view} />);
}
