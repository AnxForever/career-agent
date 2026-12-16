/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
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

// Source: ShadcnStore settings/user/page.tsx Select composition, commit 866423741fa4b62d5e9427603cb2174aedf00f80.
'use client'

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { describePreferences, type ScenarioPreset } from '@/lib/presets'

export interface PresetSelectProps {
  presets: ScenarioPreset[]
  value: string
  onChange: (id: string) => void
}

export function PresetSelect({ presets, value, onChange }: PresetSelectProps) {
  const selected = presets.find((preset) => preset.id === value) ?? presets[0]
  if (!selected) return null
  return (
    <Select
      value={selected.id}
      onValueChange={(id) => {
        if (id) onChange(id)
      }}
    >
      <SelectTrigger aria-label="输出组合" className="w-full">
        <SelectValue>{selected.title}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        <SelectGroup>
          {presets.map((preset) => (
            <SelectItem key={preset.id} value={preset.id}>
              <span className="flex min-w-0 flex-col gap-1 py-1 whitespace-normal">
                <span>{preset.title}</span>
                <span className="text-xs text-muted-foreground">
                  {describePreferences(preset.preferences)}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
