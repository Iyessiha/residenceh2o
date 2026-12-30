'use client'
import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { useRole } from '@/lib/useRole'

const TABLES = {
  reservations: 'Réservations', factures: 'Factures', commandes_restaurant: 'Commandes restaurant', evenements: 'Événements',
  ventes: 'Ventes boutique', options_sejour: 'Options de séjour', stock_mouvements: 'Stock — mouvements', stock_produits: 'Stock — produits',
  stock_inventaires: 'Stock — inventaires', tresorerie: 'Trésorerie', fiches_paie: 'Fiches de paie', employes: 'Personnel', utilisateurs: 'Utilisateurs & accès',
}
const ACTIONS = { creation: 'Création', modification: 'Modification', suppression: 'Suppression' }
const COULEUR = { creation: '#16A34A', modification: '#B45309', suppression: '#DC2626' }

const valeur = (v) => v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v) : String(v)
const quand = (t) => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function Detail({ j }) {
  if (j.action === 'modification') {
    return <div className="space-y-0.5">{Object.keys(j.apres || {}).map(k => (
      <div key={k}><span style={{ color: 'var(--text-3)' }}>{k} :</span> <span className="line-through" style={{ color: '#DC2626' }}>{valeur(j.avant?.[k])}</span> → <span className="font-semibold" style={{ color: '#16A34A' }}>{valeur(j.apres[k])}</span></div>))}</div>
  }
  const o = (j.action === 'creation' ? j.apres : j.avant) || {}
  const cles = Object.keys(o).filter(k => !['id', 'created_at', 'updated_at', 'created_by'].includes(k) && o[k] !== null && o[k] !== '')
  return <div style={{ color: 'var(--text-2)' }}>{cles.slice(0, 8).map(k => `${k}: ${valeur(o[k])}`).join(' · ')}{cles.length > 8 ? ' …' : ''}</div>
}

export default function JournalPage() {
  const supabase = createClient()
  const role = useRole()
  const [lignes, setLignes] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [table, setTable] = useState('toutes')
  const [action, setAction] = useState('toutes')

  const charger = useCallback(async () => {
    setLoading(true); setErreur('')
    let q = supabase.from('audit_journal').select('*').order('at', { ascending: false }).limit(300)
    if (table !== 'toutes') q = q.eq('table_nom', table)
    if (action !== 'toutes') q = q.eq('action', action)
    const { data, error } = await q
    if (error) setErreur(/audit_journal/.test(error.message) ? "Le journal n'est pas encore activé (migration 20261230_audit_journal.sql à exécuter dans Supabase)." : error.message)
    setLignes(data || []); setLoading(false)
  }, [supabase, table, action])

  useEffect(() => { if (role === 'admin') charger() }, [role, charger])

  if (role === undefined) return <p style={{ color: 'var(--text-3)' }}>Chargement…</p>
  if (role !== 'admin') return <div className="card p-6"><h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>Journal des modifications</h1><p style={{ color: 'var(--text-3)' }}>Cette page est réservée à l'administrateur.</p></div>

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>Journal des modifications</h1>
        <p className="text-sm" style={{ color: 'var(--text-3)' }}>Qui a créé, modifié ou supprimé quoi, et quand. Ce journal ne peut être ni modifié ni effacé depuis l'application.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <select className="input w-auto" value={table} onChange={e => setTable(e.target.value)}>
          <option value="toutes">Toutes les rubriques</option>{Object.entries(TABLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="input w-auto" value={action} onChange={e => setAction(e.target.value)}>
          <option value="toutes">Toutes les actions</option>{Object.entries(ACTIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn-secondary" onClick={charger}>↻ Actualiser</button>
      </div>
      {erreur && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}
      <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
        <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Date</th><th className="table-th">Utilisateur</th><th className="table-th">Action</th><th className="table-th">Rubrique</th><th className="table-th">Détail</th></tr></thead>
        <tbody>
          {loading ? <tr><td colSpan={5} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Chargement…</td></tr>
            : lignes.length === 0 ? <tr><td colSpan={5} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Aucune entrée.</td></tr>
            : lignes.map(j => (
              <tr key={j.id} className="border-t align-top" style={{ borderColor: 'var(--border-2)' }}>
                <td className="table-td text-xs whitespace-nowrap" style={{ color: 'var(--text-3)' }}>{quand(j.at)}</td>
                <td className="table-td text-xs">{j.user_email || '—'}<div style={{ color: 'var(--text-3)' }}>{j.user_role || ''}</div></td>
                <td className="table-td text-xs font-semibold" style={{ color: COULEUR[j.action] }}>{ACTIONS[j.action]}</td>
                <td className="table-td text-xs">{TABLES[j.table_nom] || j.table_nom}</td>
                <td className="table-td text-xs"><Detail j={j} /></td>
              </tr>))}
        </tbody></table></div></div>
      <p className="text-xs" style={{ color: 'var(--text-3)' }}>300 dernières entrées affichées.</p>
    </div>
  )
}
