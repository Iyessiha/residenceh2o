'use client'
import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { useRole } from '@/lib/useRole'
import { formatFCFA } from '@/lib/utils'
import { construireRapport, resumeTexte } from '@/lib/rapport'
import { chargerStock, ficheDuMois } from '@/lib/stockFiche'

const nomMois = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) }
const derniersMois = (n) => {
  const out = []; const d = new Date()
  for (let i = 1; i <= n; i++) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`) }
  return out
}
const quand = (t) => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function CloturePage() {
  const supabase = createClient()
  const role = useRole()
  const [clotures, setClotures] = useState([])
  const [integrite, setIntegrite] = useState({})
  const [erreur, setErreur] = useState('')
  const [loading, setLoading] = useState(true)
  const [prepa, setPrepa] = useState(null)       // { mois, rapport, stock, note }
  const [busy, setBusy] = useState('')

  const charger = useCallback(async () => {
    setLoading(true); setErreur('')
    const { data, error } = await supabase.from('clotures').select('id, mois, closed_at, closed_email, empreinte, note').order('mois', { ascending: false })
    if (error) { setErreur(/clotures/.test(error.message) ? "La clôture n'est pas encore activée (migration 20261231_cloture_alertes.sql à exécuter dans Supabase)." : error.message); setClotures([]); setLoading(false); return }
    setClotures(data || [])
    const res = {}
    await Promise.all((data || []).map(async c => { const { data: ok } = await supabase.rpc('h2o_verifier_cloture', { p_id: c.id }); res[c.id] = ok === true }))
    setIntegrite(res); setLoading(false)
  }, [supabase])

  useEffect(() => { if (role === 'admin') charger() }, [role, charger])

  async function preparer(mois) {
    setBusy(mois); setErreur('')
    try {
      const [y, mo] = mois.split('-').map(Number)
      const rapport = await construireRapport(supabase, { debut: new Date(y, mo - 1, 1), finEx: new Date(y, mo, 1), gestion: true })
      const { produits, mouvements } = await chargerStock(supabase)
      setPrepa({ mois, rapport, stock: ficheDuMois(produits, mouvements, mois), note: '' })
    } catch (e) { setErreur(e.message || 'Impossible de préparer la clôture') }
    setBusy('')
  }

  async function confirmer() {
    if (!window.confirm(`Clôturer ${nomMois(prepa.mois)} ?\n\nLe rapport et la fiche de stock seront figés. Ensuite, seul l'administrateur pourra modifier le stock, la trésorerie et les commandes de ce mois. Une clôture est définitive.`)) return
    setBusy('cloture'); setErreur('')
    const { error } = await supabase.from('clotures').insert([{ mois: prepa.mois, rapport: JSON.parse(JSON.stringify(prepa.rapport)), stock: prepa.stock, note: prepa.note.trim() || null }])
    setBusy('')
    if (error) { setErreur(error.message); return }
    setPrepa(null); charger()
  }

  async function pdfFige(c) {
    setBusy(c.id)
    try {
      const { data, error } = await supabase.from('clotures').select('rapport').eq('id', c.id).single()
      if (error) throw error
      const res = await fetch('/api/rapports/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rapport: data.rapport }) })
      if (!res.ok) throw new Error('Génération du PDF impossible')
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a'); a.href = url; a.download = `cloture-${c.mois}.pdf`; a.click(); URL.revokeObjectURL(url)
    } catch (e) { window.alert(e.message) }
    setBusy('')
  }

  async function stockCsv(c) {
    const { data, error } = await supabase.from('clotures').select('stock').eq('id', c.id).single()
    if (error || !data?.stock) { window.alert(error?.message || 'Pas de fiche de stock'); return }
    const l = [['Produit', 'Catégorie', 'Stock début', 'Entrées', 'Sorties (vendu)', 'Pertes / écarts', 'Reste', 'Prix unitaire', 'Montant vendu']]
    data.stock.produits.forEach(p => l.push([p.nom, p.categorie, p.debut, p.entrees, p.sorties, p.pertes, p.sans_stock ? '' : p.reste, p.prix, p.montant_vendu]))
    const csv = '\ufeff' + l.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `stock-${c.mois}.csv`; a.click()
  }

  if (role === undefined) return <p style={{ color: 'var(--text-3)' }}>Chargement…</p>
  if (role !== 'admin') return <div className="card p-6"><h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>Clôture mensuelle</h1><p style={{ color: 'var(--text-3)' }}>Cette page est réservée à l'administrateur.</p></div>

  const fermes = new Set(clotures.map(c => c.mois))
  const aClore = derniersMois(6).filter(m => !fermes.has(m))

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>Clôture mensuelle</h1>
        <p className="text-sm" style={{ color: 'var(--text-3)' }}>Au point du 5, clôturez le mois écoulé : le rapport et la fiche de stock sont figés avec une empreinte de contrôle. Ensuite, la gérante ne peut plus rien modifier dans ce mois.</p>
      </div>
      {erreur && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}

      <div className="card p-4">
        <h2 className="font-semibold mb-3" style={{ color: 'var(--text)' }}>Mois à clôturer</h2>
        {aClore.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Tous les mois récents sont clôturés.</p> : (
          <div className="flex flex-wrap gap-2">{aClore.map(m => (
            <button key={m} className="btn-secondary" disabled={!!busy} onClick={() => preparer(m)}>{busy === m ? 'Préparation…' : `Clôturer ${nomMois(m)}`}</button>))}</div>)}
        <p className="text-xs mt-3" style={{ color: 'var(--text-3)' }}>Avant de clôturer, passez par « Contrôles » pour vérifier les écarts du mois.</p>
      </div>

      <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
        <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Mois</th><th className="table-th">Clôturé le</th><th className="table-th">Par</th><th className="table-th">Empreinte</th><th className="table-th">Intégrité</th><th className="table-th"></th></tr></thead>
        <tbody>
          {loading ? <tr><td colSpan={6} className="table-td text-center py-8" style={{ color: 'var(--text-3)' }}>Chargement…</td></tr>
            : clotures.length === 0 ? <tr><td colSpan={6} className="table-td text-center py-8" style={{ color: 'var(--text-3)' }}>Aucun mois clôturé.</td></tr>
            : clotures.map(c => (
              <tr key={c.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                <td className="table-td font-medium capitalize" style={{ color: 'var(--text)' }}>{nomMois(c.mois)}</td>
                <td className="table-td text-xs">{quand(c.closed_at)}</td>
                <td className="table-td text-xs">{c.closed_email || '—'}</td>
                <td className="table-td text-xs font-mono" title={c.empreinte}>{c.empreinte.slice(0, 12)}…</td>
                <td className="table-td text-xs font-semibold" style={{ color: integrite[c.id] ? '#16A34A' : '#DC2626' }}>{integrite[c.id] ? '✔ intact' : '✖ altéré'}</td>
                <td className="table-td whitespace-nowrap">
                  <button className="text-xs px-2 py-1 rounded border mr-1 hover:opacity-70" style={{ borderColor: 'var(--border)' }} disabled={busy === c.id} onClick={() => pdfFige(c)}>📄 Fiche PDF</button>
                  <button className="text-xs px-2 py-1 rounded border hover:opacity-70" style={{ borderColor: 'var(--border)' }} onClick={() => stockCsv(c)}>📊 Stock</button>
                </td>
              </tr>))}
        </tbody></table></div></div>

      {prepa && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="card w-full max-w-lg p-5 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-3"><h2 className="font-semibold text-lg capitalize" style={{ color: 'var(--text)' }}>Clôturer {nomMois(prepa.mois)}</h2>
              <button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => setPrepa(null)}>×</button></div>
            <pre className="text-xs whitespace-pre-wrap rounded p-3 mb-3" style={{ backgroundColor: 'var(--bg-2)', color: 'var(--text-2)' }}>{resumeTexte(prepa.rapport)}</pre>
            <p className="text-sm mb-3" style={{ color: 'var(--text-2)' }}>Stock : {prepa.stock.produits.filter(p => !p.sans_stock).length} produits · valeur du stock restant {formatFCFA(prepa.stock.totaux.valeur_stock)} · vendu {formatFCFA(prepa.stock.totaux.montant_vendu)}</p>
            <label className="label">Note (facultatif)</label>
            <input className="input" value={prepa.note} onChange={e => setPrepa(p => ({ ...p, note: e.target.value }))} placeholder="Ex. point du 5 avec Mme Gosse" />
            <p className="text-xs mt-3" style={{ color: '#B45309' }}>Une clôture est définitive : elle ne peut être ni modifiée ni supprimée depuis l'application.</p>
            <div className="flex justify-end gap-2 mt-4"><button className="btn-secondary" onClick={() => setPrepa(null)}>Annuler</button>
              <button className="btn-primary" disabled={busy === 'cloture'} onClick={confirmer}>{busy === 'cloture' ? 'Clôture…' : 'Clôturer définitivement'}</button></div>
          </div>
        </div>)}
    </div>
  )
}
