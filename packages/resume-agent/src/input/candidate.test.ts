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

import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'

import type { ExtractedArtifact, LlmClient } from '@/contracts'
import { normalizeCandidateInput } from '@/input/candidate'

function yamlResume(content: Record<string, unknown>): string {
  return stringify({
    content,
    layouts: [{ engine: 'latex', template: 'jake' }],
  })
}

function artifact(
  id: string,
  filename: string,
  mediaType: string,
  text: string
): ExtractedArtifact {
  return { id, filename, mediaType, kind: 'text', text, warnings: [] }
}

const unusedLlm: LlmClient = {
  async completeJson() {
    throw new Error('The model must not be called for structured materials')
  },
}

const basics = { name: 'Ada Lovelace' }

describe('normalizeCandidateInput with structured materials', () => {
  it('merges structured uploads deterministically and asks about conflicts', async () => {
    const result = await normalizeCandidateInput(unusedLlm, { files: [] }, [
      artifact(
        'artifact.first',
        'first.yaml',
        'application/yaml',
        yamlResume({
          basics: { ...basics, phone: '+44 20 7946 0001' },
          education: [],
        })
      ),
      artifact(
        'artifact.second',
        'second.json',
        'application/json',
        JSON.stringify({
          content: {
            basics: { ...basics, phone: '+44 20 7946 0002' },
            education: [],
          },
        })
      ),
    ])

    expect(result.resume.content.basics.phone).toBe('+44 20 7946 0001')
    expect(result.sourceArtifactIds).toEqual([
      'artifact.first',
      'artifact.second',
    ])
    expect(result.questions).toEqual([
      expect.objectContaining({
        field: 'content.basics.phone',
        severity: 'blocking',
        control: expect.objectContaining({
          type: 'single_choice',
          allowCustom: true,
        }),
      }),
    ])
    expect(result.warnings).toContain(
      'Multiple resume materials were merged; conflicting facts are asked about before tailoring.'
    )
  })

  it('merges a canonical resume with an agreeing structured upload without a model call', async () => {
    const result = await normalizeCandidateInput(
      unusedLlm,
      {
        resume: {
          content: {
            basics,
            education: [],
            projects: [
              {
                name: 'Analytical Engine',
                startDate: '1843',
                summary: 'Published the first algorithm.',
              },
            ],
          },
          layouts: [{ engine: 'latex', template: 'jake' }],
        },
      },
      [
        artifact(
          'artifact.profile',
          'profile.yaml',
          'application/yaml',
          yamlResume({
            basics,
            education: [],
            projects: [
              {
                name: 'Analytical Engine',
                startDate: '1843',
                summary: 'Published the first algorithm.',
                url: 'https://example.com/engine',
              },
            ],
          })
        ),
      ]
    )

    expect(result.questions).toEqual([])
    expect(result.resume.content.projects).toHaveLength(1)
    expect(result.resume.content.projects?.[0]?.url).toBe(
      'https://example.com/engine'
    )
    expect(result.sourceArtifactIds).toEqual(['artifact.profile'])
  })

  it('falls back to the model when any material needs text extraction', async () => {
    const calls: string[] = []
    const llm: LlmClient = {
      async completeJson(request) {
        calls.push(request.schemaName)
        return {
          data: {
            resume: {
              content: {
                basics,
                education: [],
                projects: [
                  {
                    name: 'Normalized project',
                    startDate: '2024',
                    summary: 'Normalized from mixed materials.',
                  },
                ],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            sourceArtifactIds: ['text-file'],
            artifactResumes: [
              {
                artifactId: 'text-file',
                resume: {
                  content: {
                    basics,
                    education: [],
                    projects: [
                      {
                        name: 'Normalized project',
                        startDate: '2024',
                        summary: 'Normalized from mixed materials.',
                      },
                    ],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
            ],
            questions: [
              {
                // A model must not be able to mimic a deterministic conflict
                // id and have a stored user decision applied silently.
                id: 'conflict:content.basics.phone:deadbeef',
                field: 'content.basics.summary',
                question: 'Which summary do you prefer?',
                reason: 'The source files describe two different summaries.',
                severity: 'optional',
              },
              {
                // A malformed id is dropped by the schema instead of failing
                // the whole normalization response.
                id: 'not a valid id!',
                field: 'content.basics.headline',
                question: 'Which headline should be used?',
                reason: 'The source files describe two possible headlines.',
                severity: 'important',
              },
            ],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'yaml-file',
        'profile.yaml',
        'application/yaml',
        yamlResume({ basics, education: [] })
      ),
      artifact(
        'text-file',
        'notes.txt',
        'text/plain',
        'Ada also worked on the Analytical Engine.'
      ),
    ])

    expect(calls).toEqual(['CandidateNormalization'])
    expect(result.resume.content.projects?.[0]?.name).toBe('Normalized project')
    expect(result.questions).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^question:[0-9a-f]{12}$/),
        field: 'content.basics.summary',
        question: 'Which summary do you prefer?',
        reason: 'The source files describe two different summaries.',
        severity: 'optional',
      }),
      expect.objectContaining({
        id: expect.stringMatching(/^question:[0-9a-f]{12}$/),
        field: 'content.basics.headline',
        question: 'Which headline should be used?',
        reason: 'The source files describe two possible headlines.',
        severity: 'important',
      }),
    ])
    // A model-supplied `conflict:` id is replaced by a content-derived id, so a
    // stored decision can never be applied to a question the model invented.
    expect(result.questions[0]?.id).not.toBe(
      'conflict:content.basics.phone:deadbeef'
    )
    expect(result.questions[0]?.id).not.toBe(result.questions[1]?.id)
  })

  it('asks when a structured upload disagrees with the model-normalized profile', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: {
            resume: {
              content: {
                basics: {
                  name: 'Ada Lovelace',
                  phone: '+44 20 7946 0002',
                },
                education: [],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            sourceArtifactIds: ['notes'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'resume-yaml',
        'resume.yaml',
        'application/yaml',
        yamlResume({
          basics: { ...basics, phone: '+44 20 7946 0001' },
          education: [],
        })
      ),
      artifact(
        'notes',
        'notes.txt',
        'text/plain',
        'Ada also worked on the Analytical Engine.'
      ),
    ])

    // The model result stays the profile; the disagreement is only a question.
    expect(result.resume.content.basics.phone).toBe('+44 20 7946 0002')
    expect(result.questions).toHaveLength(1)
    expect(result.questions[0]).toMatchObject({
      field: 'content.basics.phone',
      severity: 'blocking',
    })
    expect(result.questions[0]?.id).toMatch(
      /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
    )
    expect(result.warnings).toContain(
      'Some uploaded resume files state facts differently from the normalized profile; those facts are asked about before tailoring.'
    )
  })

  it('scopes a model question about an entry to the entry identity', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace' },
                education: [],
                work: [
                  {
                    name: 'Acme',
                    position: 'Engineer',
                    startDate: '1842-01-01',
                    summary: 'Built the engine.',
                  },
                ],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            sourceArtifactIds: ['notes'],
            questions: [
              {
                field: 'content.work.0.startDate',
                question: 'When did you start at Acme?',
                reason: 'The materials disagree on the start date.',
                severity: 'blocking',
              },
            ],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact('notes', 'notes.txt', 'text/plain', 'Ada worked at Acme.'),
    ])

    // The entry, not the list slot, is part of the id: a reordered material set
    // still matches the answer to this question.
    expect(result.questions).toHaveLength(1)
    expect(result.questions[0]?.field).toBe('content.work.0.startDate')
    expect(result.questions[0]?.id).toMatch(/^question:e:[0-9a-f]{12}$/)
  })

  it('asks once more when the first response omits a file extraction', async () => {
    const calls: Array<{ schemaName: string; user: string }> = []
    const llm: LlmClient = {
      async completeJson(request) {
        calls.push({ schemaName: request.schemaName, user: request.user })
        if (request.schemaName === 'CandidateArtifactExtraction') {
          return {
            data: {
              artifactResumes: [
                {
                  artifactId: 'notes-a',
                  resume: {
                    content: {
                      basics: {
                        name: 'Ada Lovelace',
                        phone: '+44 20 7946 0001',
                      },
                      education: [],
                    },
                    layouts: [{ engine: 'latex', template: 'jake' }],
                  },
                },
                {
                  artifactId: 'notes-b',
                  resume: {
                    content: {
                      basics: {
                        name: 'Ada Lovelace',
                        phone: '+44 20 7946 0002',
                      },
                      education: [],
                    },
                    layouts: [{ engine: 'latex', template: 'jake' }],
                  },
                },
              ],
              artifactConflicts: [],
            },
            metadata: {
              provider: 'fake',
              model: 'fake-model',
              durationMs: 1,
              attempt: 1,
            },
          }
        }
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
                education: [],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            sourceArtifactIds: ['notes-a', 'notes-b'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'notes-a',
        'notes-a.txt',
        'text/plain',
        'Ada Lovelace can be reached on +44 20 7946 0001.'
      ),
      artifact(
        'notes-b',
        'notes-b.txt',
        'text/plain',
        'Ada Lovelace can be reached on +44 20 7946 0002.'
      ),
    ])

    expect(calls.map((call) => call.schemaName)).toEqual([
      'CandidateNormalization',
      'CandidateArtifactExtraction',
    ])
    // Only the files without an extraction are sent to the focused attempt.
    expect(calls[1]?.user).toContain('ARTIFACT notes-a')
    expect(calls[1]?.user).toContain('ARTIFACT notes-b')
    expect(result.questions[0]).toMatchObject({
      field: 'content.basics.phone',
      severity: 'blocking',
    })
    expect(result.telemetry?.modelCalls).toBe(2)
  })

  it('keeps the uncompared warning when the focused attempt fails', async () => {
    const llm: LlmClient = {
      async completeJson(request) {
        if (request.schemaName === 'CandidateArtifactExtraction') {
          throw new Error('provider unavailable')
        }
        return {
          data: {
            resume: {
              content: { basics: { name: 'Ada Lovelace' }, education: [] },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            sourceArtifactIds: ['notes-a', 'notes-b'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'notes-a',
        'notes-a.txt',
        'text/plain',
        'Ada Lovelace wrote notes about the Analytical Engine.'
      ),
      artifact(
        'notes-b',
        'notes-b.txt',
        'text/plain',
        'Ada Lovelace corresponded with Charles Babbage.'
      ),
    ])

    expect(result.questions).toEqual([])
    expect(result.warnings).toContain(
      'Some uploaded files could not be extracted on their own (notes-a.txt, notes-b.txt); contradictions inside them were not compared.'
    )
  })

  it('asks about a fact one uploaded file states twice', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
                education: [],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            artifactConflicts: [
              {
                artifactId: 'notes',
                field: 'content.basics.phone',
                values: ['+44 20 7946 0001', '+44 20 7946 0002'],
              },
            ],
            sourceArtifactIds: ['notes'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'notes',
        'notes.txt',
        'text/plain',
        'Ada Lovelace, +44 20 7946 0001 / +44 20 7946 0002'
      ),
    ])

    expect(result.questions).toHaveLength(1)
    expect(result.questions[0]).toMatchObject({
      field: 'content.basics.phone',
      severity: 'blocking',
    })
    expect(result.questions[0]?.id).toMatch(
      /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
    )
    expect(result.warnings).toContain(
      'Some uploaded files state a fact more than once with different values; those facts are asked about before tailoring.'
    )
  })

  it('asks when two text uploads disagree in their own extraction', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
                education: [],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            artifactResumes: [
              {
                artifactId: 'notes-a',
                resume: {
                  content: {
                    basics: {
                      name: 'Ada Lovelace',
                      phone: '+44 20 7946 0001',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
              {
                artifactId: 'notes-b',
                resume: {
                  content: {
                    basics: {
                      name: 'Ada Lovelace',
                      phone: '+44 20 7946 0002',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
            ],
            sourceArtifactIds: ['notes-a', 'notes-b'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'notes-a',
        'notes-a.txt',
        'text/plain',
        'Ada Lovelace can be reached on +44 20 7946 0001.'
      ),
      artifact(
        'notes-b',
        'notes-b.txt',
        'text/plain',
        'Ada Lovelace can be reached on +44 20 7946 0002.'
      ),
    ])

    expect(result.questions).toHaveLength(1)
    expect(result.questions[0]).toMatchObject({
      field: 'content.basics.phone',
      severity: 'blocking',
      control: expect.objectContaining({ type: 'single_choice' }),
    })
    expect(result.questions[0]?.id).toMatch(
      /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
    )
    expect(result.warnings).toContain(
      'Some uploaded resume files state facts differently from the normalized profile; those facts are asked about before tailoring.'
    )
  })

  it('warns instead of claiming agreement when a file cannot be extracted alone', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace' },
                education: [],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            artifactResumes: [],
            sourceArtifactIds: ['notes-a', 'notes-b'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'notes-a',
        'notes-a.txt',
        'text/plain',
        'Ada Lovelace wrote notes about the Analytical Engine.'
      ),
      artifact(
        'notes-b',
        'notes-b.txt',
        'text/plain',
        'Ada Lovelace corresponded with Charles Babbage.'
      ),
    ])

    expect(result.questions).toEqual([])
    expect(result.warnings).toContain(
      'Some uploaded files could not be extracted on their own (notes-a.txt, notes-b.txt); contradictions inside them were not compared.'
    )
  })

  it('warns when an extraction for a file is present but invalid', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace' },
                education: [],
              },
              layouts: [{ engine: 'latex', template: 'jake' }],
            },
            artifactResumes: [
              { artifactId: 'notes-a', resume: {} },
              {
                artifactId: 'notes-b',
                resume: {
                  content: { basics: { name: 'Ada Lovelace' }, education: [] },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
            ],
            sourceArtifactIds: ['notes-a', 'notes-b'],
            questions: [],
            warnings: [],
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }

    const result = await normalizeCandidateInput(llm, { files: [] }, [
      artifact(
        'notes-a',
        'notes-a.txt',
        'text/plain',
        'Ada Lovelace wrote notes about the Analytical Engine.'
      ),
      artifact(
        'notes-b',
        'notes-b.txt',
        'text/plain',
        'Ada Lovelace corresponded with Charles Babbage.'
      ),
    ])

    expect(result.warnings).toContain(
      'Some uploaded files could not be extracted on their own (notes-a.txt); contradictions inside them were not compared.'
    )
  })
})
