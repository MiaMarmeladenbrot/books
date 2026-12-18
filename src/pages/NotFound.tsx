import { Link } from 'react-router-dom'
import { ShelfGap } from '../components/ShelfGap'
import { m } from '../paraglide/messages.js'

export function NotFound() {
  return (
    <main className="mx-auto flex max-w-xs flex-col items-center px-4 py-14 pb-28 text-center">
      <ShelfGap />
      <h1 className="font-serif mt-7 mb-2 text-xl font-semibold tracking-tight">
        {m.not_found_title()}
      </h1>
      <p className="text-ink-2 mb-6 text-sm leading-relaxed">{m.not_found_body()}</p>
      <Link
        to="/"
        className="bg-accent flex w-full items-center justify-center rounded-xl py-3.5 text-sm font-bold text-white"
      >
        {m.not_found_action()}
      </Link>
    </main>
  )
}
