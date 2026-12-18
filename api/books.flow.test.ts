import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from './books.ts'

const PROJECT = 'https://project.test'
const SIGNED_IN = 'token-of-a-reader'

type Upstream = (target: string | URL, init?: RequestInit) => Promise<Response>

let asked: string[] = []
let vouchedFor: { token: string | null; apikey: string | null }[] = []
let supabase: 'answers' | 'is down' = 'answers'

function behindTheDoor(googleBooks: Upstream) {
  asked = []
  vouchedFor = []
  vi.stubGlobal('fetch', async (target: string | URL, init?: RequestInit) => {
    if (!String(target).startsWith(PROJECT)) return googleBooks(target, init)
    if (supabase === 'is down') throw new TypeError('fetch failed')
    const headers = new Headers(init?.headers)
    const token = headers.get('Authorization')
    vouchedFor.push({ token, apikey: headers.get('apikey') })
    return new Response('{}', { status: token === `Bearer ${SIGNED_IN}` ? 200 : 401 })
  })
}

function google(...answers: (object | number)[]) {
  behindTheDoor(async (target) => {
    asked.push(String(target))
    const answer = answers[Math.min(asked.length, answers.length) - 1] ?? { items: [] }
    if (typeof answer === 'number') return new Response('nope', { status: answer })
    return new Response(JSON.stringify(answer), { status: 200 })
  })
}

const sent = () => new URL(asked[0]).searchParams

const books = (query: string, token: string | null = SIGNED_IN) =>
  handler(
    new Request(`http://localhost/api/books?${query}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }),
  )

const numbered = {
  items: [
    {
      volumeInfo: {
        title: 'Mandorla amara',
        industryIdentifiers: [{ type: 'ISBN_13', identifier: '9788806264697' }],
      },
    },
  ],
}
const unnumbered = { items: [{ volumeInfo: { title: 'Mandorla amara' } }] }

beforeEach(() => {
  vi.unstubAllGlobals()
  supabase = 'answers'
  process.env.GOOGLE_BOOKS_API_KEY = 'test-key'
  process.env.VITE_SUPABASE_URL = PROJECT
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'publishable-key'
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.GOOGLE_BOOKS_API_KEY
  delete process.env.VITE_SUPABASE_URL
  delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY
})

describe('who may ask Google Books through our own door', () => {
  it('turns away whoever comes without a session, before Google hears of it', async () => {
    google(numbered)

    const answer = await books('q=Mandorla+amara', null)

    expect(answer.status).toBe(401)
    expect(vouchedFor).toEqual([])
    expect(asked).toEqual([])
  })

  it('turns away a session Supabase does not know', async () => {
    google(numbered)

    const answer = await books('q=Mandorla+amara', 'made-up-token')

    expect(answer.status).toBe(401)
    expect(asked).toEqual([])
  })

  it('lets Supabase vouch for the session it was handed', async () => {
    google(numbered)

    const answer = await books('q=Mandorla+amara')

    expect(answer.status).toBe(200)
    expect(vouchedFor).toEqual([{ token: `Bearer ${SIGNED_IN}`, apikey: 'publishable-key' }])
  })

  it('stays shut when Supabase cannot be reached', async () => {
    supabase = 'is down'
    google(numbered)

    const answer = await books('q=Mandorla+amara')

    expect(answer.status).toBe(502)
    expect(asked).toEqual([])
  })

  it('stays shut when it does not know which project to ask', async () => {
    delete process.env.VITE_SUPABASE_URL
    google(numbered)

    const answer = await books('q=Mandorla+amara')

    expect(answer.status).toBe(503)
    expect(asked).toEqual([])
  })

  it('cuts a question that is longer than any title', async () => {
    google()

    await books(`q=${'a'.repeat(500)}`)

    expect(sent().get('q')).toHaveLength(200)
  })
})

describe('asking Google Books through our own door', () => {
  it('says what is missing when asked for nothing', async () => {
    google()

    const answer = await books('')

    expect(answer.status).toBe(400)
    expect(asked).toEqual([])
  })

  it('turns an ISBN into the query Google wants, and asks for one book', async () => {
    google({ items: [{ volumeInfo: { title: 'Tschick' } }] })

    const answer = await books('isbn=978-3-499-25635-6')

    expect(answer.status).toBe(200)
    expect(sent().get('q')).toBe('isbn:9783499256356')
    expect(sent().get('maxResults')).toBe('1')
  })

  it('passes a title through, because the search asks by title too', async () => {
    google()

    const answer = await books('q=Tschick+Herrndorf&limit=10')

    expect(answer.status).toBe(200)
    expect(sent().get('q')).toBe('Tschick Herrndorf')
    expect(sent().get('maxResults')).toBe('10')
  })

  it('keeps the key on this side of the wall', async () => {
    google()

    const answer = await books('q=Tschick')

    expect(sent().get('key')).toBe('test-key')
    expect(await answer.text()).not.toContain('test-key')
  })

  it('never asks Google for more than it is willing to hand over', async () => {
    google()
    await books('q=Tschick&limit=999')
    expect(sent().get('maxResults')).toBe('10')

    google()
    await books('q=Tschick&limit=abc')
    expect(sent().get('maxResults')).toBe('10')

    google()
    await books('q=Tschick&limit=0')
    expect(sent().get('maxResults')).toBe('10')

    google()
    await books('q=Tschick&limit=3')
    expect(sent().get('maxResults')).toBe('3')
  })

  it('lets a reader keep the answer for an hour, and shares it with nobody else', async () => {
    google(numbered)

    const answer = await books('q=Mandorla+amara')

    expect(answer.headers.get('Cache-Control')).toBe('private, max-age=3600')
  })

  it('asks once more when Google left every ISBN out of a title search', async () => {
    google(unnumbered, numbered)

    const answer = await books('q=Mandorla+amara')

    expect(asked).toHaveLength(2)
    expect(await answer.json()).toEqual(numbered)
  })

  it('asks no more than once more, and keeps the first answer if the second fails', async () => {
    google(unnumbered, 503)

    const answer = await books('q=Mandorla+amara')

    expect(asked).toHaveLength(2)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual(unnumbered)
  })

  it('does not ask again when the ISBNs are there, or nothing was found', async () => {
    google(numbered)
    await books('q=Mandorla+amara')
    expect(asked).toHaveLength(1)

    google({})
    await books('q=Mandorla+amara')
    expect(asked).toHaveLength(1)
  })

  it('does not ask again when the first answer took too long for a second one', async () => {
    vi.useFakeTimers()
    behindTheDoor(async (target) => {
      asked.push(String(target))
      await new Promise((resolve) => setTimeout(resolve, 3000))
      return new Response(JSON.stringify(unnumbered), { status: 200 })
    })

    const pending = books('q=Mandorla+amara')
    await vi.advanceTimersByTimeAsync(5000)
    const answer = await pending
    vi.useRealTimers()

    expect(asked).toHaveLength(1)
    expect(answer.status).toBe(200)
  })

  it('gives up on Google before the app gives up on us', async () => {
    vi.useFakeTimers()
    let abortedAt: number | null = null
    const started = Date.now()
    behindTheDoor((_target, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortedAt = Date.now() - started
          reject(new DOMException('', 'AbortError'))
        })
      })
    })

    const pending = books('isbn=9783499256356')
    await vi.advanceTimersByTimeAsync(10000)
    const answer = await pending
    vi.useRealTimers()

    expect(answer.status).toBe(502)
    expect(abortedAt).toBeLessThan(4000)
  })

  it('does not ask again for a scanned number, which carries its own ISBN', async () => {
    google(unnumbered)

    await books('isbn=9788806264697')

    expect(asked).toHaveLength(1)
  })

  it('says so plainly when no key is configured', async () => {
    delete process.env.GOOGLE_BOOKS_API_KEY
    google()

    const answer = await books('isbn=9783499256356')

    expect(answer.status).toBe(503)
    expect(asked).toEqual([])
  })

  it('does not pass Googles own failure on as our own', async () => {
    google(429)

    const answer = await books('isbn=9783499256356')

    expect(answer.status).toBe(502)
  })
})
