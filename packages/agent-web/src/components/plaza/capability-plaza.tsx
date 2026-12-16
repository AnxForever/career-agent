/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// DeerFlow workspace/chats rows and SettingsSection composition, pinned at
// a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). FAQ content/category state
// is a Career Agent extension; the existing sourced accordion stays attributed.
'use client'

import { ArrowRight, FileCheck2, FileInput, Layers, Search } from 'lucide-react'
import { useState } from 'react'
import { DeerflowSettingsSection } from '@/components/deerflow/settings-section'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/opensource/sortui-input-group'
import { cx } from '@/lib/cx'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from './source-accordion'

export interface CapabilityPlazaProps {
  onOpenCapability?: (id: string) => void
}

const faqs = [
  {
    id: 'materials',
    category: '准备材料',
    question: '如何开始制作第一份简历？',
    answer:
      '先在“我的简历”确认并保存已有经历，再到“求职看板”收藏目标岗位和招聘要求。基础简历与不同岗位的定制结果分别保存。',
  },
  {
    id: 'assistant',
    category: '岗位助手',
    question: '岗位助手可以帮我做什么？',
    answer:
      '助手可以分析岗位、对照经历和准备面试问题；你可以展开结果核对来源。生成新简历前会请求确认，对话刷新后也能继续。',
  },
  {
    id: 'delivery',
    category: '审阅与导出',
    question: '怎样导出并跟进投递？',
    answer:
      '在工作台检查改写差异、编辑并保存版本，下载 PDF 后回到岗位记录投递与跟进进度。助手生成材料不会代替你投递。',
  },
  {
    id: 'facts',
    category: '审阅与导出',
    question: '匹配评分和引用是否等于事实认证？',
    answer:
      '匹配评分表示流程中的需求覆盖情况，不代表录用概率。人工修改稿的新增事实不会自动被原材料认证，请核对原始材料后再采纳。',
  },
  {
    id: 'privacy',
    category: '准备材料',
    question: '上传的材料如何被处理？',
    answer:
      '材料由本机后端处理。使用在线模型时，选中的材料会发送给所配置的服务；密钥保存在服务端。',
  },
]
const categories = ['全部', '准备材料', '岗位助手', '审阅与导出']
const features = [
  {
    id: 'resume',
    title: '基础简历，先确认事实',
    description: '保存已确认的经历。岗位助手读取保存版本，定制结果独立保留。',
    icon: FileInput,
    action: '打开我的简历',
  },
  {
    id: 'jobs',
    title: '向岗位助手说明目标',
    description: '收藏招聘要求，让助手协助分析和准备，再审阅、导出与跟进申请。',
    icon: FileCheck2,
    action: '打开求职看板',
  },
  {
    id: 'new',
    title: '创建岗位定制',
    description:
      '添加目标岗位和个人材料，逐项核对改写内容，再生成可以投递的版本。',
    icon: Layers,
    action: '新建定制',
  },
]

export function CapabilityPlaza({ onOpenCapability }: CapabilityPlazaProps) {
  const [selectedCategory, setSelectedCategory] = useState('全部')
  const [searchQuery, setSearchQuery] = useState('')
  const filteredFaqs = faqs.filter(
    (faq) =>
      (selectedCategory === '全部' || faq.category === selectedCategory) &&
      `${faq.question} ${faq.answer}`
        .toLocaleLowerCase()
        .includes(searchQuery.trim().toLocaleLowerCase())
  )
  return (
    <main className="mx-auto flex w-full max-w-(--container-width-md) flex-col gap-8 px-4 pt-8 pb-6">
      <div className="flex flex-col gap-2">
        <h1 className="sr-only">使用指南</h1>
        <p className="text-sm text-muted-foreground">
          从材料准备到审阅导出，了解每一步如何完成。
        </p>
      </div>
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[200px_minmax(0,1fr)]">
        <DeerflowSettingsSection title="问题分类">
          <InputGroup>
            <InputGroupInput
              aria-label="搜索使用指南"
              placeholder="搜索问题…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
          </InputGroup>
          <div className="mt-4 flex flex-col gap-2">
            {categories.map((category) => (
              <Button
                key={category}
                type="button"
                variant="ghost"
                aria-pressed={selectedCategory === category}
                onClick={() => setSelectedCategory(category)}
                className={cx(
                  'h-auto justify-between rounded-lg px-3 py-2',
                  selectedCategory === category && 'bg-muted'
                )}
              >
                <span className="font-medium">{category}</span>
                <Badge
                  variant="secondary"
                  className={
                    selectedCategory === category ? 'bg-background' : ''
                  }
                >
                  {category === '全部'
                    ? faqs.length
                    : faqs.filter((faq) => faq.category === category).length}
                </Badge>
              </Button>
            ))}
          </div>
        </DeerflowSettingsSection>
        <div className="min-w-0">
          <DeerflowSettingsSection
            title={
              <>
                {selectedCategory === '全部' ? '常见问题' : selectedCategory}
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  （{filteredFaqs.length}）
                </span>
              </>
            }
          >
            <div className="max-h-[570px] overflow-y-auto pr-1">
              {filteredFaqs.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  没有找到匹配的问题。
                </p>
              ) : (
                <Accordion className="gap-4" defaultValue={['materials']}>
                  {filteredFaqs.map((item) => (
                    <AccordionItem
                      key={item.id}
                      value={item.id}
                      className="rounded-none border-x-0 border-t-0 border-b"
                    >
                      <AccordionTrigger className="cursor-pointer items-center px-4 hover:no-underline">
                        <span className="flex flex-wrap items-start gap-2 text-left">
                          {item.question}
                          <Badge variant="outline" className="shrink-0 text-xs">
                            {item.category}
                          </Badge>
                        </span>
                      </AccordionTrigger>
                      <AccordionContent className="px-4 leading-relaxed text-muted-foreground">
                        {item.answer}
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              )}
            </div>
          </DeerflowSettingsSection>
        </div>
      </div>
      <section className="flex flex-col" aria-label="使用步骤">
        {features.map(({ id, title, description, icon: Icon, action }) => (
          <article
            key={id}
            className="flex items-center gap-4 border-b px-4 py-4"
          >
            <Icon
              className="size-5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <h2 className="text-sm font-medium">{title}</h2>
              <p className="text-sm text-muted-foreground">{description}</p>
            </div>
            <Button
              variant="link"
              size="sm"
              className="h-auto cursor-pointer p-0! text-sm text-muted-foreground hover:text-foreground"
              onClick={() => onOpenCapability?.(id)}
            >
              {action}
              <ArrowRight data-icon="inline-end" />
            </Button>
          </article>
        ))}
      </section>
    </main>
  )
}
