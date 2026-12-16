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

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  type LauncherSubmitPayload,
  LauncherView,
} from '@/components/launcher/launcher'
import type { AgentApiClient, ChatMessage } from '@/lib/api/client'

const CAPABILITIES = {
  kind: 'ready' as const,
  data: {
    output: {
      formats: ['yaml', 'html', 'pdf'],
      styles: [
        {
          id: 'ats-compact',
          label: 'ATS',
          description: '',
          template: 'jake',
        },
      ],
    },
  },
}

const RESUME = 'content:\n  basics:\n    name: 包安心\n'
const JOB =
  '招聘 TypeScript 后端工程师，负责 Node.js 接口、SQLite 数据存储和自动化测试。'

function fakeClient(readyToGenerate = true): {
  client: AgentApiClient
  chat: ReturnType<typeof vi.fn>
} {
  const chat = vi.fn(
    async (_message: string, _history: ChatMessage[], _context?: string) => ({
      kind: 'ok' as const,
      data: { reply: '好，我来整理。', readyToGenerate },
    })
  )
  return { client: { chat } as unknown as AgentApiClient, chat }
}

/** Drive the two-step flow: talk to the agent, then generate. */
async function talkThenGenerate() {
  fireEvent.change(screen.getByLabelText('输入消息'), {
    target: { value: JOB },
  })
  fireEvent.click(screen.getByLabelText('发送消息'))
  await screen.findByText('好，我来整理。')
  fireEvent.click(screen.getByRole('button', { name: '开始定制简历' }))
}

function renderLauncher(
  overrides: {
    profileResume?: string
    profilePreferences?: Parameters<
      typeof LauncherView
    >[0]['profilePreferences']
    capabilities?: Parameters<typeof LauncherView>[0]['capabilities']
    onSubmitRun?: (
      payload: LauncherSubmitPayload
    ) => Promise<{ kind: 'ok'; runId: string }>
  } = {}
) {
  const { client, chat } = fakeClient()
  const onSubmitRun = vi.fn(
    overrides.onSubmitRun ??
      (async () => ({ kind: 'ok' as const, runId: 'r1' }))
  )
  render(
    <LauncherView
      capabilities={overrides.capabilities ?? CAPABILITIES}
      onSubmitRun={onSubmitRun}
      onSubmitted={vi.fn()}
      onRetryCapabilities={vi.fn()}
      onOpenSettings={vi.fn()}
      client={client}
      profileResume={overrides.profileResume ?? RESUME}
      profilePreferences={overrides.profilePreferences ?? null}
      onOpenProfile={vi.fn()}
    />
  )
  return { onSubmitRun, chat }
}

describe('LauncherView · profile as the run input', () => {
  it('sends the saved profile resume as the candidate', async () => {
    // Before this, the resume stored on the profile page reached the chat call
    // and nothing else, so every run started from the conversation alone and
    // the profile page was decoration.
    const { onSubmitRun } = renderLauncher()

    await talkThenGenerate()

    await waitFor(() => {
      expect(onSubmitRun).toHaveBeenCalledWith(
        expect.objectContaining({ candidateYaml: RESUME })
      )
    })
  })

  it('requires replacement materials when the saved profile is opted out', async () => {
    const { onSubmitRun } = renderLauncher()

    fireEvent.click(screen.getByRole('button', { name: '这次不用' }))
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    expect(
      screen
        .getByRole('button', { name: '开始定制简历' })
        .hasAttribute('disabled')
    ).toBe(true)
    expect(onSubmitRun).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '改回使用' })).toBeDefined()
  })

  it('says so when the profile has no resume rather than silently sending none', () => {
    renderLauncher({ profileResume: '   ' })

    expect(screen.getByText(/档案里还没有基础简历/)).toBeDefined()
    expect(screen.getByRole('button', { name: '去个人主页添加' })).toBeDefined()
  })

  it('prefers the saved preferences over the preset defaults', async () => {
    const preferences = {
      styles: ['ats-compact' as const],
      formats: ['pdf' as const],
      targetTitle: 'Agent 开发',
    }
    const { onSubmitRun } = renderLauncher({ profilePreferences: preferences })

    await talkThenGenerate()

    await waitFor(() => {
      expect(onSubmitRun).toHaveBeenCalledWith(
        expect.objectContaining({ preferences })
      )
    })
  })

  it('falls back to the preset when the profile sets no preferences', async () => {
    const { onSubmitRun } = renderLauncher({ profilePreferences: null })

    await talkThenGenerate()

    await waitFor(() => {
      const payload = onSubmitRun.mock.calls[0]?.[0] as LauncherSubmitPayload
      expect(payload.preferences.styles.length).toBeGreaterThan(0)
      expect(payload.preferences.formats.length).toBeGreaterThan(0)
    })
  })
})

describe('LauncherView · trusted input boundaries', () => {
  it('can generate directly from an unsent JD and the saved resume', async () => {
    const { onSubmitRun, chat } = renderLauncher()
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    fireEvent.click(screen.getByRole('button', { name: '开始定制简历' }))
    await waitFor(() => expect(onSubmitRun).toHaveBeenCalled())
    expect(chat).not.toHaveBeenCalled()
    expect(onSubmitRun).toHaveBeenCalledWith(
      expect.objectContaining({
        jobDescription: JOB,
        candidateYaml: RESUME,
        candidateFiles: [],
      })
    )
  })

  it('keeps assistant replies out of both the JD and candidate evidence', async () => {
    const { onSubmitRun } = renderLauncher()
    await talkThenGenerate()
    await waitFor(() => expect(onSubmitRun).toHaveBeenCalled())
    expect(onSubmitRun).toHaveBeenCalledWith(
      expect.objectContaining({ jobDescription: JOB, candidateFiles: [] })
    )
  })

  it('uploads a job document as a job instead of candidate evidence', async () => {
    const { onSubmitRun } = renderLauncher()
    const file = new File([JOB], 'job.txt', { type: 'text/plain' })
    fireEvent.change(screen.getByLabelText('上传岗位文件'), {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole('button', { name: '开始定制简历' }))
    await waitFor(() => expect(onSubmitRun).toHaveBeenCalled())
    expect(onSubmitRun).toHaveBeenCalledWith(
      expect.objectContaining({
        jobDescription: '',
        candidateFiles: [],
        jobFiles: [expect.objectContaining({ file })],
      })
    )
  })

  it('does not treat a JD or the assistant readiness hint as personal experience', async () => {
    const { onSubmitRun } = renderLauncher({ profileResume: '' })
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    fireEvent.click(screen.getByLabelText('发送消息'))
    await screen.findByText('好，我来整理。')
    expect(
      screen
        .getByRole('button', { name: '开始定制简历' })
        .hasAttribute('disabled')
    ).toBe(true)
    expect(onSubmitRun).not.toHaveBeenCalled()
  })

  it('uses only explicitly supplied personal experience as the notes artifact', async () => {
    const { onSubmitRun } = renderLauncher({ profileResume: '' })
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    fireEvent.click(screen.getByLabelText('发送消息'))
    await screen.findByText('好，我来整理。')
    fireEvent.click(screen.getByRole('button', { name: '个人经历' }))
    const personal =
      '我叫 Demo Candidate，做过一个 TypeScript 项目，使用 SQLite 保存任务。'
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: personal },
    })
    fireEvent.click(screen.getByRole('button', { name: '开始定制简历' }))
    await waitFor(() => expect(onSubmitRun).toHaveBeenCalled())
    const payload = onSubmitRun.mock.calls[0]?.[0] as LauncherSubmitPayload
    expect(payload.jobDescription).toBe(JOB)
    expect(payload.candidateYaml).toBe('')
    expect(payload.candidateFiles).toHaveLength(1)
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(payload.candidateFiles[0].file)
    })
    expect(text).toBe(personal)
  })

  it('does not send an opted-out profile to the chat model either', async () => {
    const { chat } = renderLauncher()
    fireEvent.click(screen.getByRole('button', { name: '这次不用' }))
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    fireEvent.click(screen.getByLabelText('发送消息'))
    await screen.findByText('好，我来整理。')
    expect(chat.mock.calls[0]?.[2]).not.toContain(RESUME)
  })

  it('keeps an unsent question from being silently discarded by generation', async () => {
    renderLauncher()
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    fireEvent.click(screen.getByLabelText('发送消息'))
    await screen.findByText('好，我来整理。')
    fireEvent.click(screen.getByRole('button', { name: '向 Agent 提问' }))
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: '能解释一下这个岗位吗？' },
    })
    expect(
      screen
        .getByRole('button', { name: '开始定制简历' })
        .hasAttribute('disabled')
    ).toBe(true)
    expect(screen.getByText(/还有未发送的提问/)).toBeDefined()
  })

  it('keeps the accepted JD usable when the chat transport unexpectedly rejects', async () => {
    const { chat } = renderLauncher()
    chat.mockRejectedValueOnce(new Error('transport rejected'))
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: JOB },
    })
    fireEvent.click(screen.getByLabelText('发送消息'))
    await screen.findByText(/对话暂时不可用，你的输入已保留/)
    expect(
      screen
        .getByRole('button', { name: '开始定制简历' })
        .hasAttribute('disabled')
    ).toBe(false)
  })

  it('lets the user correct the accepted JD before retrying a run', async () => {
    const { onSubmitRun } = renderLauncher()
    await talkThenGenerate()
    await waitFor(() => expect(onSubmitRun).toHaveBeenCalledTimes(1))
    const corrected =
      '招聘 Node.js 工程师，负责 SQLite 数据持久化和可靠的 API 测试。'
    fireEvent.change(screen.getByLabelText('已录入的岗位描述'), {
      target: { value: corrected },
    })
    fireEvent.click(screen.getByRole('button', { name: '开始定制简历' }))
    await waitFor(() => expect(onSubmitRun).toHaveBeenCalledTimes(2))
    expect(onSubmitRun.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ jobDescription: corrected })
    )
  })

  it('keeps one input purpose selected and preserves text when switching purpose', () => {
    renderLauncher()
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: 'An explicit experience note.' },
    })
    fireEvent.click(screen.getByRole('button', { name: '个人经历' }))
    expect(
      screen.getByRole('button', { name: '个人经历', pressed: true })
    ).toBeDefined()
    expect(
      screen.getByRole('button', { name: '岗位描述', pressed: false })
    ).toBeDefined()
    expect(
      (screen.getByLabelText('输入消息') as HTMLTextAreaElement).value
    ).toBe('An explicit experience note.')
    fireEvent.click(screen.getByRole('button', { name: '向 Agent 提问' }))
    expect(
      screen.getByRole('button', { name: '个人经历', pressed: false })
    ).toBeDefined()
    expect(
      screen.getByRole('button', { name: '向 Agent 提问', pressed: true })
    ).toBeDefined()
  })

  it('does not send a message while confirming an IME composition', async () => {
    const { chat } = renderLauncher()
    const input = screen.getByLabelText('输入消息')
    fireEvent.change(input, { target: { value: JOB } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(chat).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter', isComposing: false })
    await screen.findByText('好，我来整理。')
    expect(chat).toHaveBeenCalledTimes(1)
  })

  it('uses the API media types as browser file picker hints', () => {
    renderLauncher({
      capabilities: {
        kind: 'ready',
        data: {
          ...CAPABILITIES.data,
          input: { fileTypes: ['text/plain', 'application/pdf'] },
        },
      },
    })
    expect(screen.getByLabelText('上传岗位文件').getAttribute('accept')).toBe(
      'text/plain,application/pdf'
    )
  })
})
