/**
 * MIT License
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

import { capitalize } from 'lodash-es'

import type { LatexLayout } from '@/models'
import { isEmptyValue, joinNonEmptyString, showIf } from '@/utils'
import { Renderer } from '../base'
import { DEFAULT_LINE_SPACING, LINE_SPACING_MAP } from './constants'
import { normalizeUnit } from './preamble'

/**
 * Base class for LaTeX renderers.
 */
export abstract class LatexRenderer extends Renderer {
  /** Opt-in Agent presentation; native template output stays unchanged. */
  protected get professionalPresentation(): boolean {
    return (
      (this.resume.layouts?.[this.layoutIndex] as LatexLayout)?.advanced
        ?.presentation === 'professional'
    )
  }

  protected get entrySeparator(): string {
    return this.professionalPresentation
      ? '\n\n\\par\\addvspace{6pt}\n\n'
      : '\n\n'
  }

  /** Format only computed date labels, never source facts or URL destinations. */
  protected presentationDate(value?: string): string {
    const text = value ?? ''
    return this.professionalPresentation && this.isCJKResume()
      ? text.replace(
          /(\d{4})\s*年\s*(\d{1,2})\s*月/g,
          (_, year, month) => `${year}.${month.padStart(2, '0')}`
        )
      : text
  }

  protected breakableKeywords(value?: string): string {
    const text = value ?? ''
    return this.professionalPresentation
      ? text.replace(/([、，,;；])/g, '$1\\allowbreak{}')
      : text
  }

  protected renderKeywordLine(
    label: string,
    colon: string,
    keywords: string
  ): string {
    return this.professionalPresentation
      ? `{\\small\\color{black!70}${label}${colon}${keywords}}`
      : `\\textbf{${label}}${colon}${keywords}`
  }

  protected professionalProjectLink(url: string): string {
    const chinese = this.resume.locale?.language?.startsWith('zh-')
    return isEmptyValue(url)
      ? ''
      : `\\href{${url}}{{\\normalfont\\small ${chinese ? '项目链接' : 'Project link'}}}`
  }

  /** Shared restrained header for the explicit professional profile. */
  protected renderProfessionalHeader(profiles = ''): string {
    const { basics, location } = this.resume.content
    if (isEmptyValue(basics?.name)) return ''
    const layout = this.resume.layouts?.[this.layoutIndex] as LatexLayout
    const chinese = this.resume.locale?.language?.startsWith('zh-')
    const align =
      layout?.advanced?.headerAlignment === 'left'
        ? '\\raggedright'
        : '\\centering'
    const contacts = [
      location?.computed?.fullAddress,
      basics.phone,
      !isEmptyValue(basics.email)
        ? `\\href{mailto:${basics.email}}{${basics.email}}`
        : '',
      !isEmptyValue(basics.url)
        ? `\\href{${basics.url}}{${chinese ? '个人主页' : 'Website'}}`
        : '',
    ]
      .filter((value) => !isEmptyValue(value))
      .join('\\quad|\\quad ')
    return joinNonEmptyString(
      [
        `\\noindent\\begin{minipage}{\\textwidth}\n${align}`,
        `{\\fontsize{24}{28}\\selectfont\\bfseries ${basics.name}}\\par\\vspace{4pt}`,
        !isEmptyValue(basics.headline)
          ? `{\\fontsize{12}{16}\\selectfont ${basics.headline}}\\par\\vspace{6pt}`
          : '',
        !isEmptyValue(contacts)
          ? `{\\fontsize{9.5}{13}\\selectfont ${contacts}}\\par`
          : '',
        !isEmptyValue(profiles)
          ? `\\vspace{3pt}{\\small ${profiles}}\\par`
          : '',
        '\\end{minipage}\\par\\vspace{6pt}',
      ],
      '\n'
    )
  }

  protected renderProfessionalListConfig(): string {
    return this.professionalPresentation
      ? `% Professional lists use body-font bullets, not private icon glyphs
${this.isCJKResume() ? '\\xeCJKsetup{CheckSingle=true}\n' : ''}\\setlist[itemize]{label=\\textbullet,leftmargin=1.25em,itemsep=2pt,parsep=0pt,topsep=3pt}`
      : ''
  }

  /**
   * A list of ungrouped skills is prose, not a table of empty categories.
   * Leave mixed/qualified entries to each template's existing presentation.
   */
  protected renderNameOnlySkills(): string | undefined {
    const skills = this.resume.content.skills
    if (
      isEmptyValue(skills) ||
      skills.some(
        ({ level, keywords }) => !isEmptyValue(level) || !isEmptyValue(keywords)
      )
    ) {
      return undefined
    }

    return skills
      .map(({ name }) =>
        name.replace(/[A-Za-z0-9]{16,}/g, (word) =>
          (word.match(/.{1,12}/g) ?? [word]).join('\\allowbreak{}')
        )
      )
      .join(' \\textbullet{} ')
  }

  /** Return only a safe, explicitly configured hexadecimal accent. */
  protected get themeColorHex(): string | undefined {
    const layout = this.resume.layouts?.[this.layoutIndex] as LatexLayout
    const color = layout?.theme?.color
    return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)
      ? color.slice(1).toUpperCase()
      : undefined
  }

  /**
   * Render a short visible label for project URLs while retaining the complete
   * destination in the PDF link annotation.
   */
  protected compactProjectUrl(url: string): string {
    const maxLabelLength = 48
    if (url.length <= maxLabelLength) {
      return url
    }

    try {
      const parsed = new URL(url)
      const candidate = `${parsed.host}/...`

      if (candidate.length <= maxLabelLength) {
        return candidate
      }

      return `${parsed.host.slice(0, maxLabelLength - 3)}...`
    } catch {
      return `${url.slice(0, maxLabelLength - 3)}...`
    }
  }

  /**
   * Keep a project entry together when it fits on a page, but allow entries
   * taller than a page to break naturally across pages.
   */
  protected renderKeepEntryConfig(): string {
    return `% Keep project entries together when they fit on a page
\\newsavebox{\\yamlresumeentrybox}
\\newlength{\\yamlresumeentryheight}
\\newcommand{\\yamlresumeKeepEntry}[1]{%
  \\par
  \\setbox\\yamlresumeentrybox=\\vbox{#1}%
  \\setlength{\\yamlresumeentryheight}{\\dimexpr\\ht\\yamlresumeentrybox+\\dp\\yamlresumeentrybox\\relax}%
  \\ifdim\\yamlresumeentryheight<\\textheight
    \\ifdim\\dimexpr\\pagegoal-\\pagetotal\\relax<\\yamlresumeentryheight
      \\newpage
    \\fi
  \\fi
  \\nointerlineskip
  \\unvbox\\yamlresumeentrybox
}`
  }

  /**
   * Check if the resume is a CJK resume.
   */
  protected isCJKResume(): boolean {
    return ['zh-hans', 'zh-hant-hk', 'zh-hant-tw', 'ja'].includes(
      this.resume.locale?.language
    )
  }

  /**
   * Render the LaTeX packages for Spanish support and other languages
   */
  protected renderBabelConfig(): string {
    switch (this.resume.locale?.language) {
      case 'es':
        return `%% Babel config for Spanish language
% \\usepackage[spanish]{babel} has some conflicting issues with moderncv
% so we have to use enable the following options to make it work
%
% ref:
% - https://tex.stackexchange.com/a/140161/36007
\\usepackage[spanish,es-lcroman]{babel}`
      case 'fr':
        return `%% Babel config for French language
% ref:
% - https://latex3.github.io/babel/guides/locale-french.html
\\usepackage[french]{babel}`
      case 'no':
        return `%% Babel config for Norwegian language
% ref:
% - https://latex3.github.io/babel/guides/locale-norwegian.html
\\usepackage[norsk]{babel}`
      case 'nl':
        return `%% Babel config for Dutch language
% ref:
% - https://latex3.github.io/babel/guides/locale-dutch.html
\\usepackage[dutch]{babel}`
      case 'de':
        return `%% Babel config for German language
% ref:
% - https://latex3.github.io/babel/guides/locale-german.html
\\usepackage[ngerman]{babel}`
      case 'id':
        return `%% Babel config for Indonesian (Bahasa Indonesia) language
% ref:
% - https://latex3.github.io/babel/guides/locale-indonesian.html
\\usepackage[indonesian]{babel}`
      default:
        return `%% Babel config for English language
\\usepackage[english]{babel}`
    }
  }

  /**
   * Render the fontspec configuration.
   */
  protected renderFontspecConfig(): string {
    const layout = this.resume.layouts?.[this.layoutIndex] as LatexLayout

    const numbers = layout?.advanced?.fontspec?.numbers

    const linuxLibertineFont = 'Linux Libertine'
    const linuxLibertineOFont = 'Linux Libertine O'

    const fontFamily = layout?.typography?.fontFamily
    const fonts = fontFamily
      ?.split(',')
      .map((font) => font.trim())
      .filter((font) => font.length > 0)
    // reverse the fonts so that the first font in the list will be the last one
    // to be set, so it will be the one used if it exists
    const fontList = Array.from(
      new Set([...(fonts ?? []), linuxLibertineOFont, linuxLibertineFont])
    ).reverse()

    return `%% fontspec
\\usepackage{fontspec}

${fontList
  .map(
    (font) => `\\IfFontExistsTF{${font}}{
  \\setmainfont[${joinNonEmptyString(
    [
      'Ligatures={TeX, Common}',
      `Numbers=${numbers}`,
      showIf(this.isCJKResume(), `ItalicFont=${font}`),
    ],
    ', '
  )}]{${font}}
}{}`
  )
  .join('\n')}`
  }

  /**
   * Render the LaTeX packages for CJK support
   */
  protected renderCTeXConfig(): string {
    const layout = this.resume.layouts?.[this.layoutIndex] as LatexLayout
    const family = layout?.typography?.cjkFontFamily
    const mainFont =
      family === 'serif' ? 'Noto Serif CJK SC' : 'Noto Sans CJK SC'
    const cjkFontConfig =
      family === 'serif'
        ? `\\IfFontExistsTF{${mainFont}}{
  \\setCJKmainfont{${mainFont}}
}{
  \\IfFontExistsTF{SimSun}{\\setCJKmainfont{SimSun}}{}
}`
        : family === 'sans'
          ? `\\IfFontExistsTF{${mainFont}}{
  \\setCJKmainfont{${mainFont}}
}{
  \\IfFontExistsTF{Microsoft YaHei}{\\setCJKmainfont{Microsoft YaHei}}{}
}`
          : `\\IfFontExistsTF{Noto Sans CJK SC}{
  \\setCJKmainfont{Noto Sans CJK SC}
}{}`
    return `%% CTeX
% CJK support, used to show CJK characters in the resume
%
% - fontset=none: disable builtin fontset but instead set the CJK font manually
% - heading=false: disable ctex heading
% - punct=kaiming: use kaiming punctuations styles for CJK
% - scheme=plain: use plain scheme, do not override \\normalsize font size
% - space=auto: space settings for CJK characters
%
% ref:
% - http://ctan.mirrorcatalogs.com/language/chinese/ctex/ctex.pdf
\\usepackage[UTF8, heading=false, punct=kaiming, scheme=plain, space=auto]{ctex}

% Sans is the default for screen reading. Explicit serif presets opt into a
% different CJK body face, with local-font fallback and no remote font fetch.
${cjkFontConfig}
\\IfFontExistsTF{Noto Serif CJK SC}{
  \\setCJKmonofont{Noto Serif CJK SC}
}{}`
  }

  /**
   * Render the page layout/margins using the geometry package.
   *
   * @returns The LaTeX code for page layout/margins configuration
   */
  protected renderGeometry(): string {
    const layout = this.resume.layouts?.[this.layoutIndex]

    const page = (layout as LatexLayout)?.page

    const margins = page?.margins

    const t = normalizeUnit(margins?.top)
    const b = normalizeUnit(margins?.bottom)
    const l = normalizeUnit(margins?.left)
    const r = normalizeUnit(margins?.right)

    return `%% page layout/margins
\\usepackage[top=${t}, bottom=${b}, left=${l}, right=${r}]{geometry}`
  }

  /**
   * Render the line spacing configuration using the setspace package.
   *
   * @returns The LaTeX code for line spacing configuration
   */
  protected renderLineSpacingConfig(): string {
    const layout = this.resume.layouts?.[this.layoutIndex] as LatexLayout
    const lineSpacing = layout?.typography?.lineSpacing || DEFAULT_LINE_SPACING
    const stretchValue = LINE_SPACING_MAP[lineSpacing]

    return `%% line spacing
\\usepackage{setspace}
\\setstretch{${stretchValue}}`
  }

  /**
   * Render URL configuration to use normal text instead of monospace.
   *
   * @returns The LaTeX code for URL configuration
   */
  protected renderUrlConfig(): string {
    return `%% URL styling - use normal text instead of monospace
\\urlstyle{same}`
  }

  /**
   * Get FontAwesome icon for a network.
   */
  protected getFaIcon(network: string): string {
    if (!this.showIcons) {
      return ''
    }

    switch (network) {
      case 'Stack Overflow':
        return '{\\small \\faStackOverflow}\\ '
      case 'WeChat':
        return '{\\small \\faWeixin}\\ '
      default:
        return `{\\small \\fa${capitalize(network)}}\\ `
    }
  }

  /**
   * Whether to show icons in the rendered LaTeX.
   */
  protected get showIcons(): boolean {
    const layout = this.resume.layouts?.[this.layoutIndex] as LatexLayout
    return layout?.advanced?.showIcons ?? true
  }

  /**
   * Render a string with an icon.
   *
   * It should respect the `showIcons` option as well.
   *
   * @param icon The icon to use
   * @param info The string to use
   * @returns The string with an icon
   */
  protected iconedString(icon: string, info: string): string {
    if (!this.showIcons) {
      return info
    }

    return `{\\small ${icon}}~${info}`
  }
}
