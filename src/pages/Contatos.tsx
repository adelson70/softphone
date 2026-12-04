import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Phone, Plus, Search, Trash2, Users, X } from 'lucide-react'
import { useSip } from '../sip/react/useSip'
import { setCurrentDialNumber } from '../sip/react/useCallHistory'
import { adicionarContato, atualizarContato, excluirContato, obterContatos, type Contato } from '../services/servicoContatos'
import { AppShell } from '../ui/AppShell'
import { Avatar } from '../ui/Avatar'
import { Sheet, SheetAction } from '../ui/Sheet'
import { tap } from '../ui/haptics'

export default function Contatos() {
  const sip = useSip()
  const [items, setItems] = useState<Contato[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Contato | null>(null)
  const [form, setForm] = useState<{ id?: string; name: string; number: string } | null>(null)

  const load = useCallback(() => {
    obterContatos()
      .then((c) => setItems([...c].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))))
      .catch(() => {})
  }, [])
  useEffect(load, [load])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((c) => c.name.toLowerCase().includes(q) || c.number.includes(q))
  }, [items, query])

  // Agrupa por inicial.
  const groups = useMemo(() => {
    const g = new Map<string, Contato[]>()
    for (const c of list) {
      const k = (c.name[0] || '#').toUpperCase()
      g.set(k, [...(g.get(k) ?? []), c])
    }
    return [...g.entries()]
  }, [list])

  async function call(number: string) {
    tap(15)
    setSelected(null)
    setCurrentDialNumber(number)
    await sip.startCall(number).catch(() => {})
  }

  async function save() {
    if (!form || !form.name.trim() || !form.number.trim()) return
    if (form.id) await atualizarContato(form.id, { name: form.name.trim(), number: form.number.trim() }).catch(() => {})
    else await adicionarContato(form.name.trim(), form.number.trim()).catch(() => {})
    tap(12)
    setForm(null)
    load()
  }

  return (
    <AppShell title="Contatos">
      <div className="flex h-full flex-col">
        <div className="px-5 pb-3">
          <label className="relative block">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <input className="field rounded-full py-3 pl-11 pr-10" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar" />
            {query && (
              <button onClick={() => setQuery('')} className="press absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-muted" aria-label="Limpar busca">
                <X size={16} />
              </button>
            )}
          </label>
        </div>

        {list.length === 0 ? (
          <div className="flex flex-1 animate-fade-in flex-col items-center justify-center px-10 text-center">
            <span className="mb-4 grid h-20 w-20 place-items-center rounded-full bg-primary-soft text-primary">
              <Users size={34} />
            </span>
            <p className="text-lg font-semibold text-ink">{query ? 'Nada encontrado' : 'Nenhum contato'}</p>
            <p className="mt-1 text-sm text-muted">{query ? 'Tente outro nome ou número.' : 'Toque em + para adicionar.'}</p>
          </div>
        ) : (
          <div className="no-scrollbar flex-1 overflow-y-auto px-3 pb-24">
            {groups.map(([letter, cs]) => (
              <section key={letter} className="animate-fade-in">
                <h3 className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-wider text-muted">{letter}</h3>
                {cs.map((c) => (
                  <div key={c.id} className="flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors active:bg-slate-100">
                    <button onClick={() => setSelected(c)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <Avatar name={c.name} />
                      <span className="min-w-0">
                        <span className="block truncate text-base font-semibold text-ink">{c.name}</span>
                        <span className="block truncate text-sm text-muted">{c.number}</span>
                      </span>
                    </button>
                    <button onClick={() => call(c.number)} aria-label={`Ligar para ${c.name}`} className="press grid h-11 w-11 place-items-center rounded-full bg-success-soft text-success">
                      <Phone size={19} fill="currentColor" strokeWidth={0} />
                    </button>
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}

        <button
          onClick={() => setForm({ name: '', number: '' })}
          aria-label="Novo contato"
          className="press absolute bottom-5 right-5 grid h-14 w-14 animate-pop place-items-center rounded-2xl bg-primary text-white shadow-lift"
        >
          <Plus size={26} />
        </button>
      </div>

      <Sheet open={!!selected} onClose={() => setSelected(null)}>
        {selected && (
          <>
            <div className="mb-4 flex flex-col items-center text-center">
              <Avatar name={selected.name} size={72} className="mb-3 animate-pop" />
              <p className="text-xl font-bold text-ink">{selected.name}</p>
              <p className="text-sm text-muted">{selected.number}</p>
            </div>
            <SheetAction icon={<Phone size={20} />} label="Ligar" tone="primary" onClick={() => call(selected.number)} />
            <SheetAction
              icon={<Pencil size={20} />}
              label="Editar"
              onClick={() => {
                setForm({ id: selected.id, name: selected.name, number: selected.number })
                setSelected(null)
              }}
            />
            <SheetAction
              icon={<Trash2 size={20} />}
              label="Apagar contato"
              tone="danger"
              onClick={async () => {
                await excluirContato(selected.id).catch(() => {})
                setSelected(null)
                load()
              }}
            />
          </>
        )}
      </Sheet>

      <Sheet open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Editar contato' : 'Novo contato'}>
        {form && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
            className="space-y-3"
          >
            <input className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nome" autoFocus />
            <input className="field" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} placeholder="Ramal ou telefone" inputMode="tel" />
            <button type="submit" disabled={!form.name.trim() || !form.number.trim()} className="btn-primary w-full">
              Salvar
            </button>
          </form>
        )}
      </Sheet>
    </AppShell>
  )
}
