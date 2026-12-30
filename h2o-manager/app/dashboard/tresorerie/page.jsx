'use client'
import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { formatFCFA, formatDate } from '@/lib/utils'
import { useAcces } from '@/lib/acces'
import { chargerFinances, SOURCES as SOURCES_CA } from '@/lib/finance'

const CAT_DEPENSES = [
  'Salaires', 'Approvisionnement · Aliments & denrées', 'Approvisionnement · Poissons & viandes', 'Approvisionnement · Fruits & légumes',
  'Approvisionnement · Boissons', 'Approvisionnement · Gaz & charbon', 'Approvisionnement · Emballages & consommables',
  'Achats restaurant & bar', 'Boutique (achat marchandises)', 'Électricité', 'Eau', 'Internet & téléphone',
  'Entretien & réparations', 'Fournitures & produits ménagers', 'Carburant & transport', 'Marketing & publicité',
  'Impôts & taxes', 'Loyer', 'Assurances', 'Frais bancaires', 'Commissions démarcheurs', 'Autre',
]
const CAT_RECETTES = ['Apport / capital', 'Remboursement', 'Prestation diverse', 'Subvention', 'Autre recette']
const PAIEMENTS = { especes: 'Espèces', mobile_money: 'Mobile Money', virement: 'Virement', cheque: 'Chèque', carte: 'Carte' }
const PERIODES = [['mois', 'Ce mois'], ['mois_prec', 'Mois dernier'], ['trimestre', '3 mois'], ['annee', 'Cette année'], ['tout', 'Tout']]

const iso = (d) => d.toISOString().slice(0, 10)
// Bornes de la période (AAAA-MM-JJ) ; null = sans limite
function plage(p) {
  const n = new Date()
  const y = n.getFullYear(), m = n.getMonth()
  const fin = (annee, mois) => iso(new Date(Date.UTC(annee, mois + 1, 0)))
  const debut = (annee, mois) => iso(new Date(Date.UTC(annee, mois, 1)))
  if (p === 'mois') return { du: debut(y, m), au: fin(y, m) }
  if (p === 'mois_prec') return { du: debut(y, m - 1), au: fin(y, m - 1) }
  if (p === 'trimestre') return { du: debut(y, m - 2), au: fin(y, m) }
  if (p === 'annee') return { du: `${y}-01-01`, au: `${y}-12-31` }
  return { du: null, au: null }
}

const VIDE = (type) => ({ type, date: iso(new Date()), categorie: type === 'depense' ? CAT_DEPENSES[0] : CAT_RECETTES[0], libelle: '', montant: '', mode_paiement: 'especes', beneficiaire: '', reference: '', compte: 'principal' })
const RECHARGE_VIDE = () => ({ montant: '', date: iso(new Date()), sens: 'vers_caisse', libelle: '' })
const ALIM_VIDE = () => ({ montant: '', date: iso(new Date()), de: 'La direction', mode_paiement: 'especes', libelle: '' })
const estTransfert = (m) => !!m.transfert_id
const compteDe = (m) => m.compte || 'principal'

export default function Tresorerie() {
  const supabase = createClient()
  const { role, peut } = useAcces()
  const [periode, setPeriode] = useState('mois')
  const [typeFiltre, setTypeFiltre] = useState('tous')
  const [mouvements, setMouvements] = useState([])
  const [encaisse, setEncaisse] = useState(null)   // résultat de lib/finance (mêmes chiffres que le tableau de bord)
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [form, setForm] = useState(null)
  const [editId, setEditId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [compteFiltre, setCompteFiltre] = useState('tous')   // 'tous' | 'principal' | 'caisse'
  const [caisse, setCaisse] = useState({ solde: 0, indispo: false })   // solde de la caisse depuis toujours
  const [moisCourant, setMoisCourant] = useState(null)   // { recu, transfere, reste } : argent reçu des clients ce mois-ci et ce qui en a déjà été mis en caisse
  const [recharge, setRecharge] = useState(null)
  const [alim, setAlim] = useState(null)   // alimentation directe de la caisse (argent reçu de la direction, etc.)

  useEffect(() => { if (peut('tresorerie')) charger() }, [role, periode])

  async function charger() {
    setLoading(true); setErreur('')
    const { du, au } = plage(periode)
    let q = supabase.from('tresorerie').select('*').order('date', { ascending: false }).order('created_at', { ascending: false }).limit(2000)
    if (du) q = q.gte('date', du)
    if (au) q = q.lte('date', au)
    // Encaissements clients : même calcul que le tableau de bord et les rapports (lib/finance)
    const [m, fin] = await Promise.all([q, chargerFinances(supabase, periode)])
    if (m.error) setErreur(m.error.message)
    else if (fin.erreur) setErreur(fin.erreur)
    setMouvements(m.data || [])
    setEncaisse(fin)
    // Caisse : solde depuis toujours (recharges − dépenses payées en caisse).
    // Argent transférable : seulement l'argent reçu des clients CE MOIS-CI, moins ce qui a déjà été mis en caisse ce mois-ci.
    const mois = plage('mois')
    const [tous, finMois] = await Promise.all([
      supabase.from('tresorerie').select('type, montant, compte, transfert_id, date').limit(20000),
      periode === 'mois' ? Promise.resolve(fin) : chargerFinances(supabase, 'mois'),
    ])
    if (tous.error) { setCaisse({ solde: 0, indispo: true }); setMoisCourant(null) }
    else {
      const lignes = tous.data || []
      setCaisse({ solde: lignes.filter(x => x.compte === 'caisse').reduce((s, x) => s + (x.type === 'recette' ? x.montant : -x.montant), 0), indispo: false })
      const duMois = lignes.filter(x => x.transfert_id && (x.compte || 'principal') === 'principal' && x.date >= mois.du && x.date <= mois.au)
      const recu = finMois?.total.encaisse || 0
      const transfere = duMois.reduce((s, x) => s + (x.type === 'depense' ? x.montant : -x.montant), 0)   // mis en caisse − remis sur le principal
      setMoisCourant({ recu, transfere, reste: recu - transfere })
    }
    setLoading(false)
  }

  // Les transferts vers la caisse sont neutres : ni dépense ni recette
  const reels = mouvements.filter(m => !estTransfert(m))
  const depenses = reels.filter(m => m.type === 'depense')
  const recettes = reels.filter(m => m.type === 'recette')
  const rechargePeriode = mouvements.filter(m => compteDe(m) === 'caisse' && m.type === 'recette').reduce((s, m) => s + m.montant, 0)
  const depensesCaissePeriode = mouvements.filter(m => compteDe(m) === 'caisse' && m.type === 'depense' && !estTransfert(m)).reduce((s, m) => s + m.montant, 0)
  const totalDepenses = depenses.reduce((s, m) => s + m.montant, 0)
  const totalRecettes = recettes.reduce((s, m) => s + m.montant, 0)
  const totalEncaisse = encaisse?.total.encaisse || 0
  const solde = totalEncaisse + totalRecettes - totalDepenses

  const parCategorie = useMemo(() => {
    const acc = {}
    depenses.forEach(m => { acc[m.categorie] = (acc[m.categorie] || 0) + m.montant })
    return Object.entries(acc).sort((a, b) => b[1] - a[1])
  }, [mouvements])

  const liste = mouvements.filter(m => (typeFiltre === 'tous' || m.type === typeFiltre) && (compteFiltre === 'tous' || compteDe(m) === compteFiltre))

  function ouvrir(type) { setEditId(null); setErreur(''); setForm(VIDE(type)) }
  function modifier(m) {
    setEditId(m.id); setErreur('')
    setForm({ compte: compteDe(m), type: m.type, date: m.date, categorie: m.categorie, libelle: m.libelle, montant: m.montant, mode_paiement: m.mode_paiement, beneficiaire: m.beneficiaire || '', reference: m.reference || '' })
  }
  async function enregistrer() {
    const montant = parseInt(form.montant) || 0
    if (!form.libelle.trim()) { setErreur('Indiquez un libellé.'); return }
    if (montant <= 0) { setErreur('Le montant doit être supérieur à 0.'); return }
    setSaving(true); setErreur('')
    // Dépense payée depuis la caisse : on prévient si elle dépasse le solde disponible
    if (form.type === 'depense' && form.compte === 'caisse') {
      const ancien = editId ? (mouvements.find(x => x.id === editId && compteDe(x) === 'caisse' && x.type === 'depense')?.montant || 0) : 0
      if (montant > caisse.solde + ancien && !window.confirm(`La caisse ne contient que ${formatFCFA(caisse.solde + ancien)}. Enregistrer quand même cette dépense de ${formatFCFA(montant)} ?`)) return
    }
    const payload = { ...(editId || form.compte === 'caisse' ? { compte: form.compte || 'principal' } : {}), type: form.type, date: form.date, categorie: form.categorie, libelle: form.libelle.trim(), montant,
      mode_paiement: form.mode_paiement, beneficiaire: form.beneficiaire.trim(), reference: form.reference.trim() }
    const { error } = editId
      ? await supabase.from('tresorerie').update(payload).eq('id', editId)
      : await supabase.from('tresorerie').insert([payload])
    setSaving(false)
    if (error) { setErreur(error.message); return }
    setForm(null); setEditId(null); charger()
  }
  async function supprimer(m) {
    const msg = estTransfert(m)
      ? `Supprimer ce mouvement de caisse (${formatFCFA(m.montant)}) ? ${m.categorie === 'Alimentation de la caisse' ? 'Le solde de la caisse diminuera d\'autant.' : 'Les deux écritures (compte principal et caisse) seront supprimées.'}`
      : `Supprimer « ${m.libelle} » (${formatFCFA(m.montant)}) ? Cette action est irréversible.`
    if (!window.confirm(msg)) return
    const { error } = await supabase.from('tresorerie').delete().eq('id', m.id)
    if (error) { window.alert(error.message); return }
    charger()
  }

  async function enregistrerAlim() {
    const montant = parseInt(alim.montant) || 0
    if (montant <= 0) { setErreur('Le montant doit être supérieur à 0.'); return }
    setSaving(true); setErreur('')
    const de = alim.de.trim() || 'La direction'
    // Argent reçu de la direction : il entre en caisse sans être une recette de l'activité (transfert_id = hors résultat)
    const { error } = await supabase.from('tresorerie').insert([{
      type: 'recette', compte: 'caisse', date: alim.date, montant, mode_paiement: alim.mode_paiement, beneficiaire: de, reference: '',
      categorie: 'Alimentation de la caisse', libelle: alim.libelle.trim() || `Argent reçu de : ${de}`, transfert_id: crypto.randomUUID(),
    }])
    setSaving(false)
    if (error) { setErreur(error.message); return }
    setAlim(null); charger()
  }

  async function enregistrerRecharge() {
    const montant = parseInt(recharge.montant) || 0
    if (montant <= 0) { setErreur('Le montant du transfert doit être supérieur à 0.'); return }
    const manque = recharge.sens === 'vers_caisse' && moisCourant && montant > moisCourant.reste
      ? `Il ne reste que ${formatFCFA(Math.max(0, moisCourant.reste))} de l'argent reçu ce mois-ci à mettre en caisse.`
      : recharge.sens === 'vers_principal' && montant > caisse.solde ? `La caisse ne contient que ${formatFCFA(caisse.solde)}.` : ''
    if (manque && !window.confirm(`${manque} Faire quand même ce transfert de ${formatFCFA(montant)} ?`)) return
    setSaving(true); setErreur('')
    const base = { date: recharge.date, montant, mode_paiement: 'especes', beneficiaire: '', reference: '' }
    let lignes
    {
      const versCaisse = recharge.sens === 'vers_caisse'
      const libelle = recharge.libelle.trim() || (versCaisse ? 'Recharge de la caisse' : 'Reversement de la caisse au compte principal')
      const transfert_id = crypto.randomUUID()
      lignes = [   // une seule requête : les deux écritures passent ensemble
        { ...base, type: 'depense', compte: versCaisse ? 'principal' : 'caisse', categorie: versCaisse ? 'Transfert vers la caisse' : 'Transfert vers le compte principal', libelle, transfert_id },
        { ...base, type: 'recette', compte: versCaisse ? 'caisse' : 'principal', categorie: versCaisse ? 'Recharge de la caisse' : 'Reversement de la caisse', libelle, transfert_id },
      ]
    }
    const { error } = await supabase.from('tresorerie').insert(lignes)
    setSaving(false)
    if (error) { setErreur(error.message); return }
    setRecharge(null); charger()
  }

  function exporterCSV() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lignes = [['Date', 'Compte', 'Type', 'Catégorie', 'Libellé', 'Bénéficiaire', 'Référence', 'Mode de paiement', 'Montant (FCFA)']]
    liste.forEach(m => lignes.push([m.date, compteDe(m) === 'caisse' ? 'Caisse' : 'Principal', estTransfert(m) ? 'Transfert' : m.type === 'depense' ? 'Dépense' : 'Recette', m.categorie, m.libelle, m.beneficiaire, m.reference, PAIEMENTS[m.mode_paiement], m.type === 'depense' ? -m.montant : m.montant]))
    const blob = new Blob(['﻿' + lignes.map(l => l.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `tresorerie-${periode}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }

  if (role === undefined) return <p style={{ color: 'var(--text-3)' }}>Chargement…</p>
  if (!peut('tresorerie')) {
    return (
      <div className="card p-6">
        <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>Trésorerie</h1>
        <p style={{ color: 'var(--text-3)' }}>Cette page est réservée à la gérance et à l'administration.</p>
      </div>
    )
  }

  const maj = (champ) => (e) => setForm(f => ({ ...f, [champ]: e.target.value }))
  const categories = form?.type === 'depense' ? CAT_DEPENSES : CAT_RECETTES
  const maxCat = parCategorie[0]?.[1] || 1

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text)' }}>Trésorerie</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-3)' }}>Dépenses, recettes et solde</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={exporterCSV} className="btn-secondary" disabled={liste.length === 0}>Exporter (CSV)</button>
          <button onClick={() => { setErreur(''); setAlim(ALIM_VIDE()) }} className="btn-secondary" disabled={caisse.indispo}>💵 Recharger la caisse</button>
          <button onClick={() => { setErreur(''); setRecharge(RECHARGE_VIDE()) }} className="btn-secondary" disabled={caisse.indispo}>⇄ Transférer</button>
          <button onClick={() => ouvrir('recette')} className="btn-secondary">+ Recette</button>
          <button onClick={() => ouvrir('depense')} className="btn-primary">+ Dépense</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {PERIODES.map(([k, l]) => (
          <button key={k} onClick={() => setPeriode(k)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${periode === k ? 'text-white' : 'border hover:opacity-80'}`}
            style={periode === k ? { backgroundColor: 'var(--primary)' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>{l}</button>
        ))}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-2">
        <div className="card p-4"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Encaissements clients</p>
          <p className="text-xl font-bold text-green-600">{formatFCFA(totalEncaisse)}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{encaisse ? SOURCES_CA.filter(src => encaisse.parSource[src.cle].encaisse > 0).map(src => `${src.label} ${formatFCFA(encaisse.parSource[src.cle].encaisse)}`).join(' · ') || 'Aucun encaissement' : '…'}</p></div>
        <div className="card p-4"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Autres recettes</p>
          <p className="text-xl font-bold text-green-600">{formatFCFA(totalRecettes)}</p></div>
        <div className="card p-4"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Dépenses</p>
          <p className="text-xl font-bold text-red-600">{formatFCFA(totalDepenses)}</p></div>
        <div className="card p-4"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Solde de la période</p>
          <p className="text-xl font-bold" style={{ color: solde < 0 ? '#DC2626' : 'var(--primary)' }}>{formatFCFA(solde)}</p></div>
      </div>
      <p className="text-xs mb-6" style={{ color: 'var(--text-3)' }}>
        Les encaissements clients sont les mêmes que sur le tableau de bord : commandes et ventes payées, avances de séjour, acomptes d'événements, autres factures réglées. Les salaires apparaissent en dépenses dès qu'une fiche de paie est payée.
      </p>

      <div className="card p-4 mb-6" style={{ borderColor: 'var(--primary)' }}>
        {caisse.indispo ? (
          <p className="text-sm" style={{ color: '#92400E' }}>Les comptes Caisse / Principal ne sont pas encore activés : exécutez le script SQL « caisse » dans Supabase.</p>
        ) : (<>
          <div className="grid sm:grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>💼 Argent reçu des clients ce mois-ci</p>
              <p className="text-2xl font-bold" style={{ color: 'var(--primary)' }}>{moisCourant ? formatFCFA(moisCourant.reste) : '…'} <span className="text-xs font-normal" style={{ color: 'var(--text-3)' }}>transférable</span></p>
              {moisCourant && <p className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>reçu {formatFCFA(moisCourant.recu)} · déjà mis en caisse {formatFCFA(moisCourant.transfere)}</p>}
            </div>
            <div className="flex sm:flex-col gap-2 justify-center">
              <button className="btn-secondary" onClick={() => { setErreur(''); setRecharge({ ...RECHARGE_VIDE(), sens: 'vers_caisse' }) }}>Reçu du mois → Caisse</button>
              <button className="btn-secondary" onClick={() => { setErreur(''); setRecharge({ ...RECHARGE_VIDE(), sens: 'vers_principal' }) }}>Caisse → Reçu du mois</button>
            </div>
            <div className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>🏦 Caisse de dépenses</p>
              <p className="text-2xl font-bold" style={{ color: caisse.solde < 0 ? '#DC2626' : 'var(--primary)' }}>{formatFCFA(caisse.solde)} <span className="text-xs font-normal" style={{ color: 'var(--text-3)' }}>disponible</span></p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 mt-3 pt-3 border-t" style={{ borderColor: 'var(--border-2)' }}>
            <p className="text-xs" style={{ color: 'var(--text-3)' }}>Caisse sur la période : entrées <strong style={{ color: '#16A34A' }}>{formatFCFA(rechargePeriode)}</strong> · dépenses <strong style={{ color: '#DC2626' }}>{formatFCFA(depensesCaissePeriode)}</strong></p>
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" onClick={() => { setErreur(''); setAlim(ALIM_VIDE()) }}>💵 Recharger la caisse</button>
              <button className="btn-primary" onClick={() => { setEditId(null); setErreur(''); setForm({ ...VIDE('depense'), compte: 'caisse' }) }}>+ Dépense depuis la caisse</button>
            </div>
          </div>
        </>)}
      </div>

      {erreur && !form && !recharge && !alim && <p className="text-sm mb-3" style={{ color: '#DC2626' }}>{erreur}</p>}

      {parCategorie.length > 0 && (
        <div className="card p-5 mb-6">
          <h2 className="font-semibold mb-3" style={{ color: 'var(--text)' }}>Dépenses par catégorie</h2>
          {parCategorie.map(([cat, montant]) => (
            <div key={cat} className="mb-2">
              <div className="flex justify-between text-sm"><span style={{ color: 'var(--text-2)' }}>{cat}</span>
                <span className="font-medium" style={{ color: 'var(--text)' }}>{formatFCFA(montant)} <span className="text-xs" style={{ color: 'var(--text-3)' }}>({Math.round((montant / totalDepenses) * 100)} %)</span></span></div>
              <div className="h-2 rounded-full mt-1" style={{ backgroundColor: 'var(--bg-2)' }}>
                <div className="h-2 rounded-full" style={{ width: `${(montant / maxCat) * 100}%`, backgroundColor: 'var(--primary)' }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        {[['tous', 'Tous les comptes'], ['principal', 'Compte principal'], ['caisse', '🏦 Caisse']].map(([k, l]) => (
          <button key={k} onClick={() => setCompteFiltre(k)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${compteFiltre === k ? 'text-white' : 'border hover:opacity-80'}`}
            style={compteFiltre === k ? { backgroundColor: '#1C6E70' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>{l}</button>
        ))}
        <span className="w-2" />
        {[['tous', 'Tout'], ['depense', 'Dépenses'], ['recette', 'Recettes']].map(([k, l]) => (
          <button key={k} onClick={() => setTypeFiltre(k)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${typeFiltre === k ? 'text-white' : 'border hover:opacity-80'}`}
            style={typeFiltre === k ? { backgroundColor: '#0C3A3D' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>{l}</button>
        ))}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead style={{ backgroundColor: 'var(--bg-2)' }}>
              <tr><th className="table-th">Date</th><th className="table-th">Catégorie</th><th className="table-th">Libellé</th>
                <th className="table-th">Bénéficiaire</th><th className="table-th">Paiement</th><th className="table-th text-right">Montant</th><th className="table-th"></th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Chargement…</td></tr>
              ) : liste.length === 0 ? (
                <tr><td colSpan={7} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Aucun mouvement sur cette période</td></tr>
              ) : liste.map(m => (
                <tr key={m.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                  <td className="table-td text-xs whitespace-nowrap" style={{ color: 'var(--text-3)' }}>{formatDate(m.date)}</td>
                  <td className="table-td text-xs" style={{ color: 'var(--text-2)' }}>{m.categorie}{compteDe(m) === 'caisse' && <span className="badge ml-1">Caisse</span>}</td>
                  <td className="table-td"><p className="font-medium" style={{ color: 'var(--text)' }}>{m.libelle}</p>
                    {m.reference && <p className="text-xs" style={{ color: 'var(--text-3)' }}>Réf. {m.reference}</p>}</td>
                  <td className="table-td text-xs" style={{ color: 'var(--text-2)' }}>{m.beneficiaire || '—'}</td>
                  <td className="table-td text-xs" style={{ color: 'var(--text-3)' }}>{PAIEMENTS[m.mode_paiement]}</td>
                  <td className="table-td text-right font-semibold whitespace-nowrap" style={{ color: estTransfert(m) ? 'var(--text-3)' : m.type === 'depense' ? '#DC2626' : '#16A34A' }}>
                    {m.type === 'depense' ? '−' : '+'} {formatFCFA(m.montant)}{estTransfert(m) && <span className="block text-xs font-normal">{m.categorie === 'Alimentation de la caisse' ? '↔ hors résultat' : '↔ transfert'}</span>}</td>
                  <td className="table-td">
                    {m.source === 'paie' ? (
                      <span className="text-xs" style={{ color: 'var(--text-3)' }} title="À annuler depuis la fiche de paie">Salaire</span>
                    ) : (
                      <div className="flex gap-1">
                        {!estTransfert(m) && <button onClick={() => modifier(m)} className="text-xs px-2 py-1 border rounded hover:opacity-70"
                          style={{ borderColor: 'var(--border)', color: 'var(--text-2)', backgroundColor: 'var(--bg)' }}>Modifier</button>}
                        <button onClick={() => supprimer(m)} title="Supprimer" aria-label={`Supprimer ${m.libelle}`} className="text-xs px-2 py-1 border rounded hover:opacity-70"
                          style={{ borderColor: '#FECACA', color: '#DC2626', backgroundColor: 'var(--bg)' }}>🗑️</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {alim && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="rounded-2xl p-6 w-full max-w-md shadow-xl max-h-[92vh] overflow-y-auto" style={{ backgroundColor: 'var(--bg)' }}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold" style={{ color: 'var(--text)' }}>Recharger la caisse</h2>
              <button onClick={() => setAlim(null)} className="text-xl" style={{ color: 'var(--text-3)' }} aria-label="Fermer">×</button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">Date</label><input className="input" type="date" value={alim.date} onChange={e => setAlim(a => ({ ...a, date: e.target.value }))} /></div>
                <div><label className="label">Montant reçu (FCFA) *</label><input className="input" type="number" min="1" value={alim.montant} onChange={e => setAlim(a => ({ ...a, montant: e.target.value }))} autoFocus /></div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">Reçu de</label><input className="input" value={alim.de} onChange={e => setAlim(a => ({ ...a, de: e.target.value }))} placeholder="La direction" /></div>
                <div><label className="label">Mode</label>
                  <select className="input" value={alim.mode_paiement} onChange={e => setAlim(a => ({ ...a, mode_paiement: e.target.value }))}>
                    {Object.entries(PAIEMENTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select></div>
              </div>
              <div><label className="label">Libellé (facultatif)</label><input className="input" value={alim.libelle} onChange={e => setAlim(a => ({ ...a, libelle: e.target.value }))} placeholder="Ex. : fonds pour les achats du mois" /></div>
              <p className="text-xs" style={{ color: 'var(--text-3)' }}>L'argent entre dans la caisse sans être compté comme une recette de l'activité : seules les dépenses faites avec cet argent apparaissent dans les rapports.</p>
            </div>
            {erreur && <p className="text-sm mt-3" style={{ color: '#DC2626' }}>{erreur}</p>}
            <div className="flex gap-3 mt-5">
              <button onClick={() => setAlim(null)} className="btn-secondary flex-1">Annuler</button>
              <button onClick={enregistrerAlim} disabled={saving} className="btn-primary flex-1">{saving ? '…' : 'Ajouter à la caisse'}</button>
            </div>
          </div>
        </div>
      )}

      {recharge && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="rounded-2xl p-6 w-full max-w-md shadow-xl max-h-[92vh] overflow-y-auto" style={{ backgroundColor: 'var(--bg)' }}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold" style={{ color: 'var(--text)' }}>Transférer de l'argent</h2>
              <button onClick={() => setRecharge(null)} className="text-xl" style={{ color: 'var(--text-3)' }} aria-label="Fermer">×</button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">Date</label><input className="input" type="date" value={recharge.date} onChange={e => setRecharge(r => ({ ...r, date: e.target.value }))} /></div>
                <div><label className="label">Montant (FCFA) *</label><input className="input" type="number" min="1" value={recharge.montant} onChange={e => setRecharge(r => ({ ...r, montant: e.target.value }))} /></div>
              </div>
              <div><label className="label">Sens du transfert</label>
                <select className="input" value={recharge.sens} onChange={e => setRecharge(r => ({ ...r, sens: e.target.value }))}>
                  <option value="vers_caisse">Argent reçu ce mois-ci → Caisse de dépenses</option>
                  <option value="vers_principal">Caisse de dépenses → Argent reçu ce mois-ci (retour)</option>
                </select>
                <p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{`Simple transfert entre l'argent reçu et la caisse : ce n'est ni une dépense ni une recette. Disponible : ${recharge.sens === 'vers_caisse' ? `reste transférable du mois ${moisCourant ? formatFCFA(moisCourant.reste) : '…'}` : `caisse ${formatFCFA(caisse.solde)}`}.`}</p></div>
              <div><label className="label">Libellé (facultatif)</label><input className="input" value={recharge.libelle} onChange={e => setRecharge(r => ({ ...r, libelle: e.target.value }))} placeholder="Ex. : fonds pour les achats de la semaine" /></div>
            </div>
            {erreur && <p className="text-sm mt-3" style={{ color: '#DC2626' }}>{erreur}</p>}
            <div className="flex gap-3 mt-5">
              <button onClick={() => setRecharge(null)} className="btn-secondary flex-1">Annuler</button>
              <button onClick={enregistrerRecharge} disabled={saving} className="btn-primary flex-1">{saving ? '…' : 'Transférer'}</button>
            </div>
          </div>
        </div>
      )}

      {form && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="rounded-2xl p-6 w-full max-w-md shadow-xl max-h-[92vh] overflow-y-auto" style={{ backgroundColor: 'var(--bg)' }}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold" style={{ color: 'var(--text)' }}>
                {editId ? 'Modifier' : 'Nouvelle'} {form.type === 'depense' ? 'dépense' : 'recette'}</h2>
              <button onClick={() => setForm(null)} className="text-xl" style={{ color: 'var(--text-3)' }} aria-label="Fermer">×</button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">Date</label><input className="input" type="date" value={form.date} onChange={maj('date')} /></div>
                <div><label className="label">Montant (FCFA) *</label><input className="input" type="number" min="1" value={form.montant} onChange={maj('montant')} /></div>
              </div>
              {form.type === 'depense' && !caisse.indispo && (
                <div><label className="label">Payée depuis</label>
                  <select className="input" value={form.compte || 'principal'} onChange={maj('compte')}>
                    <option value="principal">Compte principal</option>
                    <option value="caisse">Caisse (solde : {formatFCFA(caisse.solde)})</option>
                  </select></div>
              )}
              <div><label className="label">Catégorie</label>
                <select className="input" value={form.categorie} onChange={maj('categorie')}>
                  {[...new Set([...categories, form.categorie])].map(c => <option key={c} value={c}>{c}</option>)}
                </select></div>
              <div><label className="label">Libellé *</label><input className="input" value={form.libelle} onChange={maj('libelle')} placeholder={form.type === 'depense' ? 'Facture CIE octobre, achat poulets…' : 'Description'} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">{form.type === 'depense' ? 'Bénéficiaire / fournisseur' : 'Payeur'}</label><input className="input" value={form.beneficiaire} onChange={maj('beneficiaire')} /></div>
                <div><label className="label">N° facture / reçu</label><input className="input" value={form.reference} onChange={maj('reference')} /></div>
              </div>
              <div><label className="label">Mode de paiement</label>
                <select className="input" value={form.mode_paiement} onChange={maj('mode_paiement')}>
                  {Object.entries(PAIEMENTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select></div>
            </div>
            {erreur && <p className="text-sm mt-3" style={{ color: '#DC2626' }}>{erreur}</p>}
            <div className="flex gap-3 mt-5">
              <button onClick={() => setForm(null)} className="btn-secondary flex-1">Annuler</button>
              <button onClick={enregistrer} disabled={saving} className="btn-primary flex-1">{saving ? '…' : editId ? 'Mettre à jour' : 'Enregistrer'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
