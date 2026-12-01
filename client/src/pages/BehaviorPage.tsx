import { useState } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { loadPrefs, savePrefs, type ChatPrefs, type Length, type Tone } from '@/lib/chat-prefs'

const TONES: { id: Tone; label: string; sub: string }[] = [
  { id: 'auto', label: 'Auto', sub: 'Tumhare jaisa' },
  { id: 'casual', label: 'Casual', sub: 'Dost jaisa' },
  { id: 'polite', label: 'Polite', sub: 'Respectful' },
  { id: 'direct', label: 'Direct', sub: 'Seedha point' },
]
const LENGTHS: { id: Length; label: string; sub: string }[] = [
  { id: 'short', label: 'Short', sub: '1-4 lines' },
  { id: 'balanced', label: 'Balanced', sub: 'Clear + brief' },
  { id: 'detailed', label: 'Detailed', sub: 'Poora samjha ke' },
]

function Choice<T extends string>({ items, value, onChange }: { items: { id: T; label: string; sub: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {items.map(i => (
        <button
          key={i.id}
          type="button"
          onClick={() => onChange(i.id)}
          className={cn('mf-press relative rounded-2xl border p-3.5 text-left transition-colors', value === i.id ? 'border-neutral-950 bg-neutral-950 text-white' : 'border-black/[0.08] bg-white hover:bg-neutral-50')}
        >
          <span className="block text-sm font-semibold">{i.label}</span>
          <span className={cn('block text-xs', value === i.id ? 'text-white/60' : 'text-neutral-500')}>{i.sub}</span>
          {value === i.id && <Check className="mf-pop absolute right-3 top-3 size-4" />}
        </button>
      ))}
    </div>
  )
}

export default function BehaviorPage() {
  const [prefs, setPrefs] = useState<ChatPrefs>(() => loadPrefs())
  const update = (patch: Partial<ChatPrefs>) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    savePrefs(next)
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 pb-12">
      <p className="mf-fade-up text-sm text-neutral-500">
        Ye settings har chat mein apne aap lagti hain. AI short, seedha aur sach pe based jawab dega, aur jab pakka na ho to bol dega.
      </p>

      <section className="mf-fade-up" style={{ animationDelay: '60ms' }}>
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">Tone</h2>
        <Choice items={TONES} value={prefs.tone} onChange={tone => update({ tone })} />
      </section>

      <section className="mf-fade-up" style={{ animationDelay: '120ms' }}>
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">Jawab ki length</h2>
        <Choice items={LENGTHS} value={prefs.length} onChange={length => update({ length })} />
      </section>

      <section className="mf-fade-up" style={{ animationDelay: '180ms' }}>
        <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">Knowledge & rules</h2>
        <p className="mb-3 text-xs text-neutral-500">
          Apne FAQs, policies, naam, business info ya koi bhi rule yahan likho. AI inhi facts pe tikega, andaza nahi lagayega.
        </p>
        <textarea
          value={prefs.instructions}
          onChange={e => update({ instructions: e.target.value })}
          rows={8}
          placeholder={'Jaise:\n- Mera naam Rahul hai.\n- Delivery 3-5 din mein hoti hai.\n- Refund sirf 7 din ke andar.\n- Agar jawab pata na ho to bolo: "Main team se confirm karke batata hoon."'}
          className="w-full resize-none rounded-3xl border border-black/[0.08] bg-white p-4 text-[15px] leading-relaxed outline-none transition-shadow placeholder:text-neutral-400 focus:border-neutral-950 focus:shadow-[0_0_0_4px_rgb(0_0_0/0.05)]"
        />
      </section>

      <div className="mf-fade-up rounded-3xl bg-neutral-50 p-4 text-xs leading-relaxed text-neutral-500" style={{ animationDelay: '240ms' }}>
        Tip: AI ka likha message bhejne se pehle ek baar padh lo aur apne hisaab se edit kar lo. Sensitive ya zaroori maamlon (health, legal, paisa) mein kisi insaan se confirm karo.
      </div>
    </div>
  )
}
