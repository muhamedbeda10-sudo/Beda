// @vitest-environment jsdom
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { Modal } from './index'

const button = (name: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === name)!

afterEach(() => vi.restoreAllMocks())

it('does not take the second press of a double one as the answer to the question the first one opened', () => {
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const remove = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  function Example() {
    const [asking, setAsking] = useState(false)
    return (
      <>
        <button onClick={() => setAsking(true)}>Ask</button>
        <Modal open={asking} onClose={() => setAsking(false)} title="Delete it?" footer={<button onClick={remove}>Delete</button>}>
          It goes for everyone.
        </Modal>
      </>
    )
  }
  try {
    flushSync(() => root.render(<Example />))
    now = 5000
    flushSync(() => button('Ask').click())
    now = 5150
    button('Delete').click()
    expect(remove).not.toHaveBeenCalled()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    now = 5400
    button('Delete').click()
    expect(remove).toHaveBeenCalledTimes(1)
    // Asked again, it waits again.
    flushSync(() => document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
    now = 9000
    flushSync(() => button('Ask').click())
    now = 9100
    button('Delete').click()
    expect(remove).toHaveBeenCalledTimes(1)
  } finally {
    flushSync(() => root.unmount())
    host.remove()
  }
})

it('waits again when the same window goes on to its next question', () => {
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const read = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  function Example() {
    const [n, setN] = useState(1)
    const next = () => {
      read(n)
      setN(n + 1)
    }
    return (
      <Modal open about={String(n)} onClose={() => {}} title={`Notice ${n}`} footer={<button onClick={next}>Acknowledge</button>}>
        Read it.
      </Modal>
    )
  }
  try {
    flushSync(() => root.render(<Example />))
    now = 5000
    flushSync(() => button('Acknowledge').click())
    now = 5150
    flushSync(() => button('Acknowledge').click())
    expect(read.mock.calls).toEqual([[1]])
    now = 6000
    flushSync(() => button('Acknowledge').click())
    expect(read.mock.calls).toEqual([[1], [2]])
  } finally {
    flushSync(() => root.unmount())
    host.remove()
  }
})
