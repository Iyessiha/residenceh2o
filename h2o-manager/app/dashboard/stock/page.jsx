'use client'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { formatFCFA, formatDate } from '@/lib/utils'
import { useRole } from '@/lib/useRole'

const CATEGORIES = [['boisson', 'Boissons'], ['nourriture', 'Nourriture']]
const TYPES = { entree: 'Entrée', sortie: 'Sortie (vendu)', perte: 'Perte / casse', ajustement: 'Ajustement' }
const TYPE_COULEUR = { entree: '#16A34A', sortie: 'var(--text)', perte: '#DC2626', ajustement: '#B45309' }
const ONGLETS = [['fiche', 'Fiche du mois'], ['mouvements', 'Mouvements'], ['inventaire', 'Inventaire'], ['produits', 'Produits']]

const iso = (d) => d.toISOString().slice(0, 10)
const aujourdhui = () => new Date().toLocaleDateString('en-CA')
const moisCourant = () => aujourdhui().slice(0, 7)
const bornesMois = (m) => {
  const [y, mo] = m.split('-').map(Number)
  return { du: iso(new Date(Date.UTC(y, mo - 1, 1))), au: iso(new Date(Date.UTC(y, mo, 0))) }
}
// Veille du 1er du mois : les mouvements datés ainsi comptent dans le « stock début » et non dans les « entrées »
const veilleDuMois = (m) => { const [y, mo] = m.split('-').map(Number); return iso(new Date(Date.UTC(y, mo - 1, 0))) }
const nomMois = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) }
const nombre = (v) => (v === '' || v == null ? 0 : parseInt(v, 10) || 0)

// Supabase limite chaque réponse à 1000 lignes : on lit par tranches
async function toutLire(construire) {
  const out = []
  for (let p = 0; p < 50; p++) {
    const { data, error } = await construire().range(p * 1000, p * 1000 + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

// Effet d'un mouvement sur le stock
const effet = (m) => m.type === 'entree' ? m.quantite : m.type === 'ajustement' ? m.quantite : -m.quantite

export default function StockPage() {
  const supabase = createClient()
  const role = useRole()
  const estAdmin = role === 'admin'
  const [onglet, setOnglet] = useState('fiche')
  const [categorie, setCategorie] = useState('boisson')
  const [mois, setMois] = useState(moisCourant())
  const [produits, setProduits] = useState([])
  const [mouvements, setMouvements] = useState([])
  const [inventaires, setInventaires] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [saisie, setSaisie] = useState(null)      // { produit, type, quantite, date, note }
  const [formProduit, setFormProduit] = useState(null)
  const [debutEdit, setDebutEdit] = useState(null)   // { produit, valeur, actuel }
  const [comptes, setComptes] = useState({})      // inventaire en cours : produit_id → quantité comptée
  const [noteInv, setNoteInv] = useState('')
  const [saving, setSaving] = useState(false)
  const [detailInv, setDetailInv] = useState(null)

  const charger = useCallback(async () => {
    setLoading(true); setErreur('')
    try {
      const [p, m, inv] = await Promise.all([
        toutLire(() => supabase.from('stock_produits').select('*').order('categorie').order('ordre').order('nom')),
        toutLire(() => supabase.from('stock_mouvements').select('id, produit_id, date, type, quantite, note, created_at').order('date').order('created_at')),
        supabase.from('stock_inventaires').select('*').order('date', { ascending: false }).order('created_at', { ascending: false }).limit(30),
      ])
      setProduits(p); setMouvements(m); setInventaires(inv.data || [])
    } catch (e) {
      setErreur(/sous_categorie/i.test(e.message || '') ? "Exécutez le SQL « 20261201b_stock_sous_categories » dans Supabase > SQL Editor pour activer les sous-catégories, puis rechargez la page."
        : /stock_(produits|mouvements)|relation .* does not exist|schema cache/i.test(e.message || '')
        ? "Le module Stock n'est pas encore installé : exécutez le SQL « 20261130_stock_inventaire » dans Supabase > SQL Editor, puis rechargez la page."
        : e.message)
    }
    setLoading(false)
  }, [])
  useEffect(() => { charger() }, [charger])

  // Produits rangés par sous-catégorie (les groupes suivent l'ordre de la fiche papier)
  const rangerParGroupe = (liste) => {
    const g = (p) => (p.sous_categorie || '').trim()
    const rang = {}
    liste.forEach(p => { const k = g(p); rang[k] = Math.min(rang[k] ?? Infinity, p.ordre ?? 0) })
    return liste.slice().sort((a, b) => (g(a) === '') - (g(b) === '') || rang[g(a)] - rang[g(b)] || g(a).localeCompare(g(b)) || (a.ordre ?? 0) - (b.ordre ?? 0) || a.nom.localeCompare(b.nom))
  }
  const premierDuGroupe = (liste, i) => i === 0 || (liste[i - 1].sous_categorie || '') !== (liste[i].sous_categorie || '')
  const enteteGroupe = (p, colSpan) => (
    <tr key={`g-${p.id}`} style={{ backgroundColor: 'var(--bg-2)' }}>
      <td colSpan={colSpan} className="table-td text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--text-2)' }}>{p.sous_categorie || 'Autres'}</td>
    </tr>
  )
  const produitsCat = useMemo(() => rangerParGroupe(produits.filter(p => p.categorie === categorie && p.actif)), [produits, categorie])
  const produitsCatTous = useMemo(() => rangerParGroupe(produits.filter(p => p.categorie === categorie)), [produits, categorie])
  const sousCategories = useMemo(() => [...new Set(produits.filter(p => p.categorie === (formProduit?.categorie || categorie)).map(p => (p.sous_categorie || '').trim()).filter(Boolean))], [produits, formProduit?.categorie, categorie])
  const parId = useMemo(() => Object.fromEntries(produits.map(p => [p.id, p])), [produits])

  // Fiche du mois : début, entrées, total dispo, sorties, pertes/écarts, reste, montant vendu
  const fiche = useMemo(() => {
    const { du, au } = bornesMois(mois)
    const l = {}
    produits.forEach(p => { l[p.id] = { debut: 0, entrees: 0, sorties: 0, pertes: 0, reste: 0 } })
    mouvements.forEach(m => {
      const x = l[m.produit_id]; if (!x) return
      if (m.date < du) x.debut += effet(m)
      else if (m.date <= au) {
        if (m.type === 'entree') x.entrees += m.quantite
        else if (m.type === 'sortie') x.sorties += m.quantite
        else if (m.type === 'perte') x.pertes += m.quantite
        else x.pertes -= m.quantite      // ajustement : positif = surplus (réduit les pertes)
      }
    })
    produits.forEach(p => { const x = l[p.id]; x.dispo = x.debut + x.entrees; x.reste = x.dispo - x.sorties - x.pertes; x.montant = x.sorties * p.prix_unitaire })
    return l
  }, [produits, mouvements, mois])

  // Produits qui ont déjà un historique avant le mois affiché : leur stock début ne peut plus être modifié que par l'administrateur
  const avecHistorique = useMemo(() => {
    const { du } = bornesMois(mois); const s = new Set()
    mouvements.forEach(m => { if (m.date < du) s.add(m.produit_id) })
    return s
  }, [mouvements, mois])

  // Stock actuel (tous mouvements) — sert à l'inventaire et aux alertes
  const stockActuel = useMemo(() => {
    const s = {}; produits.forEach(p => { s[p.id] = 0 })
    mouvements.forEach(m => { if (m.produit_id in s) s[m.produit_id] += effet(m) })
    return s
  }, [produits, mouvements])

  const alertes = produitsCat.filter(p => !p.sans_stock && p.seuil_alerte > 0 && stockActuel[p.id] <= p.seuil_alerte)
  const totaux = produitsCat.reduce((t, p) => { const x = fiche[p.id] || {}; return { sorties: t.sorties + (x.sorties || 0), montant: t.montant + (x.montant || 0), valeur: t.valeur + (p.sans_stock ? 0 : Math.max(0, x.reste || 0) * p.prix_unitaire) } }, { sorties: 0, montant: 0, valeur: 0 })

  async function enregistrerMouvement() {
    const q = nombre(saisie.quantite)
    if (saisie.type !== 'ajustement' && q <= 0) { setErreur('Indiquez une quantité supérieure à 0.'); return }
    if (saisie.type === 'ajustement' && q === 0) { setErreur("Indiquez la quantité à ajouter (+) ou à retirer (−)."); return }
    if ((saisie.type === 'perte' || saisie.type === 'ajustement') && (saisie.note || '').trim().length < 3) { setErreur('Indiquez le motif (note) pour une perte ou un ajustement.'); return }
    setSaving(true); setErreur('')
    const { error } = await supabase.from('stock_mouvements').insert([{ produit_id: saisie.produit.id, type: saisie.type, quantite: q, date: saisie.date, note: saisie.note?.trim() || null }])
    setSaving(false)
    if (error) { setErreur(error.message); return }
    setSaisie(null); charger()
  }

  async function enregistrerDebut() {
    const q = nombre(debutEdit.valeur)
    if (q < 0) { setErreur('Le stock début ne peut pas être négatif.'); return }
    const diff = q - debutEdit.actuel
    if (diff === 0) { setDebutEdit(null); return }
    setSaving(true); setErreur('')
    const { error } = await supabase.from('stock_mouvements').insert([{ produit_id: debutEdit.produit.id, type: 'ajustement', quantite: diff, date: veilleDuMois(mois), note: `Stock début ${nomMois(mois)}` }])
    setSaving(false)
    if (error) { setErreur(error.message); return }
    setDebutEdit(null); charger()
  }

  async function mettreEnDebut(m) {
    const mm = m.date.slice(0, 7)
    if (!window.confirm(`Compter ces ${m.quantite} ${parId[m.produit_id]?.nom || ''} dans le « stock début » de ${nomMois(mm)} au lieu des entrées ?`)) return
    const { error } = await supabase.from('stock_mouvements').update({ date: veilleDuMois(mm) }).eq('id', m.id)
    if (error) { window.alert(error.message); return }
    charger()
  }

  async function supprimerMouvement(m) {
    const annul = m.type === 'entree'
    if (!window.confirm(annul ? `Annuler cette entrée saisie par erreur (${m.quantite} ${parId[m.produit_id]?.nom || ''}) ? Elle sera retirée du stock et l'annulation sera enregistrée dans le Journal.` : `Supprimer ce mouvement (${TYPES[m.type]} de ${m.quantite} ${parId[m.produit_id]?.nom || ''}) ?`)) return
    const { error } = await supabase.from('stock_mouvements').delete().eq('id', m.id)
    if (error) { window.alert(error.message); return }
    charger()
  }

  const ouvrirModifProduit = (p) => { setErreur(''); setFormProduit({ ...p, sous_categorie: p.sous_categorie || '', prix_unitaire: String(p.prix_unitaire ?? 0), seuil_alerte: String(p.seuil_alerte ?? 0) }) }

  async function supprimerProduit(p) {
    const nb = mouvements.filter(m => m.produit_id === p.id).length
    const msg = nb > 0
      ? `Supprimer « ${p.nom} » ?\n\nSes ${nb} mouvement(s) de stock seront supprimés aussi et les fiches passées changeront.\nPour le retirer des fiches sans perdre l'historique, utilisez plutôt Modifier > décocher « Produit actif ».`
      : `Supprimer le produit « ${p.nom} » ?`
    if (!window.confirm(msg)) return
    const { error } = await supabase.from('stock_produits').delete().eq('id', p.id)
    if (error) { window.alert('Suppression impossible : ' + error.message); return }
    charger()
  }

  async function enregistrerProduit() {
    const f = formProduit
    if (!f.nom.trim()) { setErreur('Le nom du produit est obligatoire.'); return }
    setSaving(true); setErreur('')
    const payload = { nom: f.nom.trim(), categorie: f.categorie, prix_unitaire: nombre(f.prix_unitaire), seuil_alerte: nombre(f.seuil_alerte), sans_stock: !!f.sans_stock, actif: f.actif !== false, sous_categorie: (f.sous_categorie || '').trim() || null }
    const { error } = f.id
      ? await supabase.from('stock_produits').update(payload).eq('id', f.id)
      : await supabase.from('stock_produits').insert([{ ...payload, ordre: (produits.filter(p => p.categorie === f.categorie).length + 1) * 10 }])
    setSaving(false)
    if (error) { setErreur(/sous_categorie/i.test(error.message) ? "Exécutez le SQL « 20261201b_stock_sous_categories » dans Supabase pour activer les sous-catégories." : error.message); return }
    setFormProduit(null); charger()
  }

  // Inventaire physique : écart = compté − stock théorique ; on enregistre un ajustement pour recaler le stock
  const lignesInv = produitsCat.filter(p => !p.sans_stock).map(p => {
    const theorique = stockActuel[p.id] || 0
    const saisi = comptes[p.id]
    const compte = saisi === undefined || saisi === '' ? null : nombre(saisi)
    return { p, theorique, compte, ecart: compte === null ? null : compte - theorique }
  })
  const ecarts = lignesInv.filter(l => l.ecart !== null && l.ecart !== 0)
  const valeurEcart = ecarts.reduce((t, l) => t + l.ecart * l.p.prix_unitaire, 0)
  const nbComptes = lignesInv.filter(l => l.compte !== null).length

  async function validerInventaire() {
    if (nbComptes === 0) { setErreur("Saisissez au moins une quantité comptée."); return }
    if (!window.confirm(`Valider l'inventaire ${categorie === 'boisson' ? 'des boissons' : 'de la nourriture'} ?\n${nbComptes} produit(s) compté(s), ${ecarts.length} écart(s). Le stock sera recalé sur les quantités comptées.`)) return
    setSaving(true); setErreur('')
    const date = aujourdhui()
    const { data: inv, error } = await supabase.from('stock_inventaires').insert([{ date, categorie, note: noteInv.trim() || null, nb_ecarts: ecarts.length, valeur_ecart: valeurEcart }]).select('id').single()
    if (error) { setSaving(false); setErreur(error.message); return }
    const comptees = lignesInv.filter(l => l.compte !== null)
    const dejaMouvements = new Set(mouvements.map(m => m.produit_id))
    const premiersMouvements = { has: (id) => !dejaMouvements.has(id) }   // produit sans historique : le comptage devient son stock initial
    const r1 = await supabase.from('stock_inventaire_lignes').insert(comptees.map(l => ({ inventaire_id: inv.id, produit_id: l.p.id, produit_nom: l.p.nom, theorique: l.theorique, compte: l.compte, ecart: l.ecart, prix_unitaire: l.p.prix_unitaire })))
    const r2 = ecarts.length ? await supabase.from('stock_mouvements').insert(ecarts.map(l => premiersMouvements.has(l.p.id) && l.ecart > 0
      ? { produit_id: l.p.id, type: 'ajustement', quantite: l.ecart, date: veilleDuMois(date.slice(0, 7)), note: 'Stock initial (début du mois)' }
      : { produit_id: l.p.id, type: 'ajustement', quantite: l.ecart, date, note: `Inventaire du ${formatDate(date)}` })) : {}
    setSaving(false)
    if (r1.error || r2.error) { setErreur((r1.error || r2.error).message); return }
    setComptes({}); setNoteInv(''); charger()
    window.alert('Inventaire enregistré, stock recalé.')
  }

  async function voirInventaire(inv) {
    const { data } = await supabase.from('stock_inventaire_lignes').select('*').eq('inventaire_id', inv.id).order('produit_nom')
    setDetailInv({ inv, lignes: data || [] })
  }

  function exporterCSV() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const l = [['Produit', 'Stock début', 'Entrées', 'Total dispo', 'Sorties (vendu)', 'Pertes / écarts', 'Reste', 'Prix unitaire', 'Montant vendu']]
    produitsCat.forEach(p => { const x = fiche[p.id]; l.push([p.nom, x.debut, x.entrees, x.dispo, x.sorties, x.pertes, p.sans_stock ? '' : x.reste, p.prix_unitaire, x.montant]) })
    l.push(['TOTAL', '', '', '', totaux.sorties, '', '', '', totaux.montant])
    const blob = new Blob(['﻿' + l.map(r => r.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `fiche-${categorie}-${mois}.csv`
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }

  const mouvementsMois = useMemo(() => {
    const { du, au } = bornesMois(mois)
    return mouvements.filter(m => m.date >= du && m.date <= au && parId[m.produit_id]?.categorie === categorie).slice().reverse()
  }, [mouvements, mois, categorie, parId])

  const bouton = (actif) => `px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${actif ? 'text-white' : 'border hover:opacity-80'}`
  const styleBouton = (actif) => actif ? { backgroundColor: '#0C3A3D' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }
  const maj = (c) => (e) => setSaisie(s => ({ ...s, [c]: e.target.value }))
  const majP = (c) => (e) => setFormProduit(f => ({ ...f, [c]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text)' }}>Stock & inventaire</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-3)' }}>Les fiches de point-vente boissons et nourriture, avec le stock à jour</p>
        </div>
        {onglet === 'produits' && <button className="btn-primary" onClick={() => setFormProduit({ nom: '', categorie, sous_categorie: '', prix_unitaire: '', seuil_alerte: '', sans_stock: false, actif: true })}>+ Produit</button>}
        {onglet === 'fiche' && <button className="btn-secondary" onClick={exporterCSV} disabled={produitsCat.length === 0}>Exporter (CSV)</button>}
      </div>

      {erreur && <p className="text-sm mb-3 p-3 rounded-lg" style={{ color: '#B91C1C', backgroundColor: '#FEF2F2' }}>{erreur}</p>}

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {ONGLETS.map(([k, l]) => <button key={k} onClick={() => setOnglet(k)} className={bouton(onglet === k)} style={styleBouton(onglet === k)}>{l}</button>)}
        <span className="mx-1" style={{ color: 'var(--border)' }}>|</span>
        {CATEGORIES.map(([k, l]) => <button key={k} onClick={() => { setCategorie(k); setComptes({}) }} className={bouton(categorie === k)} style={styleBouton(categorie === k)}>{l}</button>)}
        {(onglet === 'fiche' || onglet === 'mouvements') && (
          <input type="month" className="input !w-auto !py-1 text-sm ml-auto" value={mois} onChange={e => e.target.value && setMois(e.target.value)} />
        )}
      </div>

      {alertes.length > 0 && onglet !== 'inventaire' && (
        <div className="p-3 rounded-lg mb-4 text-sm" style={{ backgroundColor: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A' }}>
          ⚠️ Stock bas : {alertes.map(p => `${p.nom} (${stockActuel[p.id]})`).join(', ')}
        </div>
      )}

      {loading ? <p style={{ color: 'var(--text-3)' }}>Chargement…</p> : (<>

      {onglet === 'fiche' && (<>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-4">
          <div className="card p-4"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Vendu en {nomMois(mois)}</p><p className="text-xl font-bold" style={{ color: 'var(--primary)' }}>{formatFCFA(totaux.montant)}</p><p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>{totaux.sorties} unité(s) sortie(s)</p></div>
          <div className="card p-4"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Valeur du stock restant</p><p className="text-xl font-bold" style={{ color: 'var(--text)' }}>{formatFCFA(totaux.valeur)}</p><p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>au prix de vente</p></div>
          <div className="card p-4 col-span-2 lg:col-span-1"><p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Produits en stock bas</p><p className="text-xl font-bold" style={{ color: alertes.length ? '#B45309' : '#16A34A' }}>{alertes.length}</p></div>
        </div>
        <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
          <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr>
            <th className="table-th">Produit</th><th className="table-th text-right">Stock début</th><th className="table-th text-right">Entrées</th><th className="table-th text-right">Total dispo</th>
            <th className="table-th text-right">Sorties (vendu)</th><th className="table-th text-right">Pertes / écarts</th><th className="table-th text-right">Reste</th>
            <th className="table-th text-right">Prix unit.</th><th className="table-th text-right">Montant vendu</th><th className="table-th"></th></tr></thead>
          <tbody>
            {produitsCat.length === 0 ? <tr><td colSpan={10} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Aucun produit dans cette catégorie</td></tr> :
              produitsCat.map((p, idx) => { const x = fiche[p.id]; const bas = !p.sans_stock && p.seuil_alerte > 0 && stockActuel[p.id] <= p.seuil_alerte
                return (
                <Fragment key={p.id}>
                {premierDuGroupe(produitsCat, idx) && enteteGroupe(p, 10)}
                <tr className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                  <td className="table-td font-medium" style={{ color: 'var(--text)' }}><button type="button" className="text-left hover:underline" title="Modifier le produit" onClick={() => ouvrirModifProduit(p)}>{p.nom}</button> {bas && <span className="badge bg-amber-100 text-amber-800 ml-1">Stock bas</span>}{p.sans_stock && <span className="text-xs ml-1" style={{ color: 'var(--text-3)' }}>(prestation)</span>}</td>
                  <td className="table-td text-right">{p.sans_stock ? '—' : <button type="button" className="underline decoration-dotted hover:opacity-70" title="Saisir / corriger le stock début" onClick={() => { if (!estAdmin && avecHistorique.has(p.id)) { window.alert("Le stock début vient du mois précédent : seul l'administrateur peut le corriger."); return } setErreur(''); setDebutEdit({ produit: p, valeur: String(x.debut), actuel: x.debut }) }}>{x.debut}{!estAdmin && avecHistorique.has(p.id) ? ' 🔒' : ' ✏️'}</button>}</td>
                  <td className="table-td text-right">{p.sans_stock ? '—' : x.entrees}</td>
                  <td className="table-td text-right">{p.sans_stock ? '—' : x.dispo}</td>
                  <td className="table-td text-right font-semibold">{x.sorties}</td>
                  <td className="table-td text-right" style={{ color: x.pertes > 0 ? '#DC2626' : 'var(--text-3)' }}>{p.sans_stock ? '—' : x.pertes}</td>
                  <td className="table-td text-right font-semibold" style={{ color: x.reste < 0 ? '#DC2626' : 'var(--text)' }}>{p.sans_stock ? '—' : x.reste}</td>
                  <td className="table-td text-right whitespace-nowrap" style={{ color: 'var(--text-2)' }}>{formatFCFA(p.prix_unitaire)}</td>
                  <td className="table-td text-right whitespace-nowrap font-semibold">{formatFCFA(x.montant)}</td>
                  <td className="table-td whitespace-nowrap">
                    {!p.sans_stock && <button className="text-xs px-2 py-1 rounded border mr-1 hover:opacity-70" style={{ borderColor: 'var(--border)', color: '#16A34A' }} onClick={() => setSaisie({ produit: p, type: 'entree', quantite: '', date: aujourdhui(), note: '' })}>+ Entrée</button>}
                    <button className="text-xs px-2 py-1 rounded border mr-1 hover:opacity-70" style={{ borderColor: 'var(--border)', color: 'var(--text-2)' }} onClick={() => setSaisie({ produit: p, type: 'sortie', quantite: '', date: aujourdhui(), note: '' })}>− Sortie</button>
                  <button className="text-xs px-2 py-1 rounded border hover:opacity-70" style={{ borderColor: 'var(--border)', color: 'var(--text-2)' }} onClick={() => ouvrirModifProduit(p)} title="Modifier le produit">✏️</button>
                  </td>
                </tr></Fragment>) })}
            {produitsCat.length > 0 && <tr className="border-t-2 font-bold" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-2)' }}>
              <td className="table-td" colSpan={4}>TOTAL VENDU</td><td className="table-td text-right">{totaux.sorties}</td><td className="table-td" colSpan={3}></td><td className="table-td text-right whitespace-nowrap">{formatFCFA(totaux.montant)}</td><td className="table-td"></td></tr>}
          </tbody></table></div></div>
        <p className="text-xs mt-2" style={{ color: 'var(--text-3)' }}>Reste = stock début + entrées − sorties − pertes/écarts. Le stock début d'un mois est le reste du mois précédent. Cliquez sur le chiffre du stock début pour le saisir (premier mois) : il n'est jamais compté dans les entrées. Ensuite il vient du mois précédent et seul l'administrateur peut le corriger.</p>
      </>)}

      {onglet === 'mouvements' && (
        <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
          <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Date</th><th className="table-th">Produit</th><th className="table-th">Type</th><th className="table-th text-right">Quantité</th><th className="table-th">Note</th><th className="table-th"></th></tr></thead>
          <tbody>
            {mouvementsMois.length === 0 ? <tr><td colSpan={6} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Aucun mouvement en {nomMois(mois)}</td></tr> :
              mouvementsMois.map(m => (
                <tr key={m.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                  <td className="table-td text-xs whitespace-nowrap" style={{ color: 'var(--text-3)' }}>{formatDate(m.date)}</td>
                  <td className="table-td font-medium" style={{ color: 'var(--text)' }}>{parId[m.produit_id]?.nom}</td>
                  <td className="table-td text-xs font-semibold" style={{ color: TYPE_COULEUR[m.type] }}>{TYPES[m.type]}</td>
                  <td className="table-td text-right font-semibold">{m.type === 'ajustement' && m.quantite > 0 ? '+' : ''}{m.quantite}</td>
                  <td className="table-td text-xs" style={{ color: 'var(--text-3)' }}>{m.note || '—'}</td>
                  <td className="table-td whitespace-nowrap">{m.type === 'entree' && estAdmin && <button className="text-xs px-2 py-1 rounded border hover:opacity-70 mr-1" style={{ borderColor: 'var(--border)', color: 'var(--text-2)' }} onClick={() => mettreEnDebut(m)} title="Compter cette entrée dans le stock début">→ Stock début</button>}<button className="text-xs px-2 py-1 rounded border hover:opacity-70" style={{ borderColor: 'var(--border)', color: '#C7391E' }} onClick={() => supprimerMouvement(m)} title={m.type === 'entree' ? "Annuler cette entrée (saisie par erreur)" : 'Supprimer'}>{m.type === 'entree' ? '↩ Annuler' : '🗑'}</button></td>
                </tr>))}
          </tbody></table></div></div>
      )}

      {onglet === 'inventaire' && (<>
        <div className="card overflow-hidden mb-6">
          <div className="p-4 border-b" style={{ borderColor: 'var(--border-2)' }}>
            <p className="font-semibold" style={{ color: 'var(--text)' }}>Inventaire {categorie === 'boisson' ? 'des boissons' : 'de la nourriture'}</p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-3)' }}>Comptez ce qu'il y a réellement en stock et saisissez-le. Laissez vide un produit non compté. Pour démarrer, saisissez simplement le stock actuel : il devient le stock initial. À la validation, le stock est recalé sur vos comptages et les écarts sont enregistrés.</p>
          </div>
          <div className="overflow-x-auto"><table className="w-full">
            <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Produit</th><th className="table-th text-right">Stock théorique</th><th className="table-th text-right">Compté</th><th className="table-th text-right">Écart</th><th className="table-th text-right">Valeur écart</th></tr></thead>
            <tbody>
              {lignesInv.length === 0 ? <tr><td colSpan={5} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Aucun produit</td></tr> :
                lignesInv.map(({ p, theorique, compte, ecart }, idx) => (
                  <Fragment key={p.id}>
                  {premierDuGroupe(lignesInv.map(l => l.p), idx) && enteteGroupe(p, 5)}
                  <tr className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                    <td className="table-td font-medium" style={{ color: 'var(--text)' }}>{p.nom}</td>
                    <td className="table-td text-right">{theorique}</td>
                    <td className="table-td text-right"><input type="number" min="0" inputMode="numeric" className="input !w-24 !py-1 text-right" value={comptes[p.id] ?? ''} onChange={e => setComptes(c => ({ ...c, [p.id]: e.target.value }))} /></td>
                    <td className="table-td text-right font-semibold" style={{ color: ecart === null || ecart === 0 ? 'var(--text-3)' : ecart < 0 ? '#DC2626' : '#16A34A' }}>{ecart === null ? '—' : (ecart > 0 ? '+' : '') + ecart}</td>
                    <td className="table-td text-right whitespace-nowrap text-xs" style={{ color: 'var(--text-3)' }}>{ecart ? formatFCFA(ecart * p.prix_unitaire) : '—'}</td>
                  </tr></Fragment>))}
            </tbody></table></div>
          <div className="p-4 flex flex-wrap items-center gap-3 border-t" style={{ borderColor: 'var(--border-2)' }}>
            <input className="input flex-1 min-w-[200px]" placeholder="Note (facultatif) : fin de mois, contrôle surprise…" value={noteInv} onChange={e => setNoteInv(e.target.value)} />
            <p className="text-sm" style={{ color: 'var(--text-2)' }}>{nbComptes} compté(s) · {ecarts.length} écart(s) · <strong style={{ color: valeurEcart < 0 ? '#DC2626' : 'var(--text)' }}>{formatFCFA(valeurEcart)}</strong></p>
            <button className="btn-primary" onClick={validerInventaire} disabled={saving || nbComptes === 0}>{saving ? 'Enregistrement…' : "Valider l'inventaire"}</button>
          </div>
        </div>
        <h2 className="font-semibold mb-2" style={{ color: 'var(--text)' }}>Inventaires précédents</h2>
        <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
          <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Date</th><th className="table-th">Catégorie</th><th className="table-th text-right">Écarts</th><th className="table-th text-right">Valeur</th><th className="table-th">Note</th><th className="table-th"></th></tr></thead>
          <tbody>
            {inventaires.length === 0 ? <tr><td colSpan={6} className="table-td text-center py-8" style={{ color: 'var(--text-3)' }}>Aucun inventaire enregistré</td></tr> :
              inventaires.map(i => (
                <tr key={i.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                  <td className="table-td whitespace-nowrap">{formatDate(i.date)}</td>
                  <td className="table-td text-xs">{i.categorie === 'boisson' ? 'Boissons' : 'Nourriture'}</td>
                  <td className="table-td text-right">{i.nb_ecarts}</td>
                  <td className="table-td text-right whitespace-nowrap" style={{ color: i.valeur_ecart < 0 ? '#DC2626' : 'var(--text)' }}>{formatFCFA(i.valeur_ecart)}</td>
                  <td className="table-td text-xs" style={{ color: 'var(--text-3)' }}>{i.note || '—'}</td>
                  <td className="table-td"><button className="text-xs px-2 py-1 rounded border hover:opacity-70" style={{ borderColor: 'var(--border)', color: 'var(--primary)' }} onClick={() => voirInventaire(i)}>Détail</button></td>
                </tr>))}
          </tbody></table></div></div>
      </>)}

      {onglet === 'produits' && (
        <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
          <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Produit</th><th className="table-th text-right">Prix unitaire</th><th className="table-th text-right">Alerte si stock ≤</th><th className="table-th">Statut</th><th className="table-th"></th></tr></thead>
          <tbody>
            {produitsCatTous.map((p, idx) => (
              <Fragment key={p.id}>
              {premierDuGroupe(produitsCatTous, idx) && enteteGroupe(p, 5)}
              <tr className="border-t" style={{ borderColor: 'var(--border-2)', opacity: p.actif ? 1 : 0.5 }}>
                <td className="table-td font-medium" style={{ color: 'var(--text)' }}><button type="button" className="text-left hover:underline" onClick={() => ouvrirModifProduit(p)}>{p.nom}</button>{p.sans_stock && <span className="text-xs ml-1" style={{ color: 'var(--text-3)' }}>(prestation)</span>}</td>
                <td className="table-td text-right whitespace-nowrap">{formatFCFA(p.prix_unitaire)}</td>
                <td className="table-td text-right">{p.sans_stock ? '—' : p.seuil_alerte || '—'}</td>
                <td className="table-td text-xs">{p.actif ? 'Actif' : 'Masqué'}</td>
                <td className="table-td"><button className="text-xs px-2 py-1 rounded border hover:opacity-70" style={{ borderColor: 'var(--border)', color: 'var(--text-2)' }} onClick={() => ouvrirModifProduit(p)}>✏️ Modifier</button> <button className="text-xs px-2 py-1 rounded border hover:opacity-70 ml-1" style={{ borderColor: 'var(--border)', color: '#C7391E' }} onClick={() => supprimerProduit(p)} title="Supprimer le produit">🗑</button></td>
              </tr></Fragment>))}
          </tbody></table></div></div>
      )}
      </>)}

      {saisie && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="card w-full max-w-md p-5">
            <div className="flex justify-between items-center mb-4"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>{saisie.produit.nom}</h2>
              <button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => { setSaisie(null); setErreur('') }}>×</button></div>
            <div className="space-y-3">
              <div><label className="label">Type de mouvement</label>
                <select className="input" value={saisie.type} onChange={maj('type')}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">{saisie.type === 'ajustement' ? 'Quantité (+ ou −)' : 'Quantité'}</label><input className="input" type="number" inputMode="numeric" autoFocus value={saisie.quantite} onChange={maj('quantite')} /></div>
                <div><label className="label">Date</label><input className="input" type="date" value={saisie.date} onChange={maj('date')} /></div>
              </div>
              <div><label className="label">{saisie.type === 'perte' || saisie.type === 'ajustement' ? 'Motif (obligatoire)' : 'Note (facultatif)'}</label><input className="input" value={saisie.note} onChange={maj('note')} placeholder={saisie.type === 'entree' ? 'Fournisseur, n° de bon…' : ''} /></div>
              {erreur && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}
            </div>
            <div className="flex justify-end gap-2 mt-5"><button className="btn-secondary" onClick={() => { setSaisie(null); setErreur('') }}>Annuler</button>
              <button className="btn-primary" onClick={enregistrerMouvement} disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button></div>
          </div>
        </div>
      )}

      {debutEdit && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="card w-full max-w-sm p-5">
            <div className="flex justify-between items-center mb-4"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>Stock début · {debutEdit.produit.nom}</h2>
              <button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => { setDebutEdit(null); setErreur('') }}>×</button></div>
            <p className="text-xs mb-3" style={{ color: 'var(--text-3)' }}>Quantité en stock au 1er {nomMois(mois)}. Elle ne s'ajoute pas aux entrées du mois.</p>
            <label className="label">Stock début</label>
            <input className="input" type="number" inputMode="numeric" min="0" autoFocus value={debutEdit.valeur} onChange={e => setDebutEdit(d => ({ ...d, valeur: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') enregistrerDebut() }} />
            {erreur && <p className="text-sm mt-2" style={{ color: '#DC2626' }}>{erreur}</p>}
            <div className="flex justify-end gap-2 mt-5"><button className="btn-secondary" onClick={() => { setDebutEdit(null); setErreur('') }}>Annuler</button>
              <button className="btn-primary" onClick={enregistrerDebut} disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button></div>
          </div>
        </div>
      )}

      {formProduit && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="card w-full max-w-md p-5">
            <div className="flex justify-between items-center mb-4"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>{formProduit.id ? 'Modifier le produit' : 'Nouveau produit'}</h2>
              <button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => { setFormProduit(null); setErreur('') }}>×</button></div>
            <div className="space-y-3">
              <div><label className="label">Nom *</label><input className="input" value={formProduit.nom} onChange={majP('nom')} autoFocus /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">Catégorie</label><select className="input" value={formProduit.categorie} onChange={majP('categorie')}>{CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                <div><label className="label">Prix unitaire (FCFA)</label><input className="input" type="number" inputMode="numeric" min="0" value={formProduit.prix_unitaire} onChange={majP('prix_unitaire')} /></div>
              </div>
              <div><label className="label">Sous-catégorie (pour ranger : Bières, Vins, Volailles…)</label>
                <input className="input" list="sous-categories" value={formProduit.sous_categorie || ''} onChange={majP('sous_categorie')} placeholder="Choisir ou écrire une nouvelle" />
                <datalist id="sous-categories">{sousCategories.map(c => <option key={c} value={c} />)}</datalist></div>
              <div><label className="label">Alerte quand le stock est ≤ (0 = pas d'alerte)</label><input className="input" type="number" inputMode="numeric" min="0" value={formProduit.seuil_alerte} onChange={majP('seuil_alerte')} /></div>
              <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-2)' }}><input type="checkbox" checked={!!formProduit.sans_stock} onChange={majP('sans_stock')} /> Prestation sans stock (ex. piscine) : on compte seulement les ventes</label>
              {formProduit.id && <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-2)' }}><input type="checkbox" checked={formProduit.actif !== false} onChange={majP('actif')} /> Produit actif (décochez pour le masquer des fiches)</label>}
              {erreur && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}
            </div>
            <div className="flex justify-end gap-2 mt-5">{formProduit.id && <button className="btn-secondary mr-auto" style={{ color: '#C7391E' }} onClick={() => { const p = formProduit; setFormProduit(null); supprimerProduit(p) }}>🗑 Supprimer</button>}<button className="btn-secondary" onClick={() => { setFormProduit(null); setErreur('') }}>Annuler</button>
              <button className="btn-primary" onClick={enregistrerProduit} disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button></div>
          </div>
        </div>
      )}

      {detailInv && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="card w-full max-w-2xl p-5 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-3"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>Inventaire du {formatDate(detailInv.inv.date)}</h2>
              <button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => setDetailInv(null)}>×</button></div>
            <table className="w-full"><thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Produit</th><th className="table-th text-right">Théorique</th><th className="table-th text-right">Compté</th><th className="table-th text-right">Écart</th></tr></thead>
              <tbody>{detailInv.lignes.map(l => (
                <tr key={l.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                  <td className="table-td">{l.produit_nom}</td><td className="table-td text-right">{l.theorique}</td><td className="table-td text-right">{l.compte}</td>
                  <td className="table-td text-right font-semibold" style={{ color: l.ecart < 0 ? '#DC2626' : l.ecart > 0 ? '#16A34A' : 'var(--text-3)' }}>{l.ecart > 0 ? '+' : ''}{l.ecart}</td></tr>))}</tbody></table>
          </div>
        </div>
      )}
    </div>
  )
}
