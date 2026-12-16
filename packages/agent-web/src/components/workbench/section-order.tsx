/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */

// Page composition adapted from ShadcnStore app/(dashboard)/tasks/components/data-table.tsx.
// Pinned commit: 866423741fa4b62d5e9427603cb2174aedf00f80 (MIT).
// Existing Career Agent controllers and visible actions remain authoritative.

'use client'
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  reorderReviewSections,
  reviewDocument,
  SECTION_LABELS,
} from '@/lib/review-document'

function SectionRow({
  id,
  index,
  total,
  move,
}: {
  id: string
  index: number
  total: number
  move: (from: number, to: number) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className="flex items-center gap-2 bg-background px-4 py-2 transition-colors hover:bg-muted/50"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`拖动${SECTION_LABELS[id]}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical />
      </Button>
      <span className="flex-1 text-xs">{SECTION_LABELS[id]}</span>
      <Button
        variant="ghost"
        size="icon-xs"
        disabled={index === 0}
        onClick={() => move(index, index - 1)}
        aria-label={`上移${SECTION_LABELS[id]}`}
      >
        <ArrowUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        disabled={index === total - 1}
        onClick={() => move(index, index + 1)}
        aria-label={`下移${SECTION_LABELS[id]}`}
      >
        <ArrowDown />
      </Button>
    </li>
  )
}
export function SectionOrder({
  yaml,
  onChange,
}: {
  yaml: string
  onChange: (yaml: string) => void
}) {
  const parsed = reviewDocument(yaml)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  if (!parsed || parsed.sections.length < 2) return null
  const sections = parsed.sections
  const move = (from: number, to: number) =>
    onChange(reorderReviewSections(yaml, arrayMove(sections, from, to)))
  function end(event: DragEndEvent) {
    if (event.over && event.active.id !== event.over.id)
      move(
        sections.indexOf(String(event.active.id)),
        sections.indexOf(String(event.over.id))
      )
  }
  return (
    <details
      data-ui-source="shadcnstore/tasks/data-table"
      className="overflow-hidden rounded-md border"
    >
      <summary className="cursor-pointer bg-muted/50 px-4 py-3 text-sm font-medium">
        调整章节顺序
      </summary>
      <p className="p-4 text-xs text-muted-foreground">
        拖动手柄，或用上下按钮移动；排序会同时应用到预览和 PDF。
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={end}
      >
        <SortableContext
          items={sections}
          strategy={verticalListSortingStrategy}
        >
          <ul className="grid divide-y">
            {sections.map((id, index) => (
              <SectionRow
                key={id}
                id={id}
                index={index}
                total={sections.length}
                move={move}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </details>
  )
}
