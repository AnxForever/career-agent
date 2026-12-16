/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2026 Career Agent contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/** Public structural contract; the pinned upstream schema remains the runtime validator. */
export type ReactiveResumeTemplate = 'bronzor' | 'leafish' | 'pikachu'
export type ReactiveResumeSectionID =
  | 'profiles'
  | 'experience'
  | 'education'
  | 'projects'
  | 'skills'
  | 'languages'
  | 'interests'
  | 'awards'
  | 'certifications'
  | 'publications'
  | 'volunteer'
  | 'references'

export interface ReactiveResumeSection {
  title: string
  icon: string
  columns: number
  hidden: boolean
  showHeading?: boolean
  keepTogether?: boolean
  startOnNewPage?: boolean
  items: Array<Record<string, unknown>>
  [key: string]: unknown
}

export interface ReactiveResumeData {
  picture: { hidden: boolean; url: string; [key: string]: unknown }
  basics: {
    name: string
    headline: string
    email: string
    phone: string
    location: string
    website: { url: string; label: string }
    customFields: Array<{
      id: string
      icon: string
      text: string
      link?: string
    }>
  }
  summary: {
    title: string
    icon: string
    content: string
    columns: number
    hidden: boolean
    [key: string]: unknown
  }
  sections: Record<ReactiveResumeSectionID, ReactiveResumeSection> &
    Record<string, ReactiveResumeSection>
  customSections: Array<Record<string, unknown>>
  metadata: {
    template: string
    layout: {
      sidebarWidth: number
      sidebarSide?: 'left' | 'right'
      pages: Array<{ fullWidth: boolean; main: string[]; sidebar: string[] }>
    }
    page: {
      gapX: number
      gapY: number
      marginX: number
      marginY: number
      format: 'a4' | 'letter' | 'free-form'
      locale: string
      dateFormat?: 'short' | 'long' | 'numeric' | 'iso'
      hideLinkUnderline: boolean
      hideIcons: boolean
      hideSectionIcons: boolean
    }
    design: {
      level: { icon: string; type: string }
      colors: { primary: string; text: string; background: string }
      [key: string]: unknown
    }
    typography: {
      body: ReactiveResumeTypography
      heading: ReactiveResumeTypography
      hyphenation?: boolean
    }
    notes: string
    styleRules: Array<Record<string, unknown>>
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface ReactiveResumeTypography {
  fontFamily: string
  fontWeights: string[]
  fontSize: number
  lineHeight: number
}

export interface ReactiveResumePageMap {
  pages: Array<{
    width: number
    height: number
    contentBounds?: { top: number; bottom: number }
  }>
  nodes: Array<{
    key: string
    kind: string
    page: number
    x: number
    y: number
    width: number
    height: number
    [key: string]: unknown
  }>
}

export interface ReactiveResumeRenderResult {
  pdf: Uint8Array
  pageCount: number
  pageMap: ReactiveResumePageMap
  warnings: string[]
  missingFonts: string[]
  lostCharacters: string[]
}
