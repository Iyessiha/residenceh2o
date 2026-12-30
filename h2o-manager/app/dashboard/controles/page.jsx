'use client'
import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { useRole } from '@/lib/useRole'
import { formatFCFA, formatDate } from '@/lib/utils'
import { bornesMois, chargerStock, effetMouvement, toutLire } from '@/lib/stockFiche'

const nomMois = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) }
const moisCourant = () => new Date().toLocaleDateString('en-CA').slice(0, 7)
const moisPrecedent = (m, k = 1) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 - k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const quand = (t) => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const NIVEAUX = {
  ok: { label: 'RAS', couleur: '#16A34A', fond: 'rgba(22,163,74,0.08)' },
  info: { label: 'Info', couleur: '#2563EB', fond: 'rgba(37,99,235,0.08)' },
  attention: { label: 'À vérifier', couleur: '#B45309', fond: 'rgba(180,83,9,0.09)' },
  alerte: { label: 'Alerte', couleur: '#DC2626', fond: 'rgba(220,38,38,0.08)' },
}
const RUBRIQUES = { reservations: 'Réservation', factures: 'Facture', commandes_restaurant: 'Commande', evenements: 'Événement', ventes: 'Vente boutique', options_sejour: 'Option séjour', stock_mouvements: 'Mouvement de stock', stock_produits: 'Produit stock', stock_inventaires: 'Inventaire', tresorerie: 'Trésorerie', fiches_paie: 'Fiche de paie', employes: 'Personnel' }
const resume = (o) => Object.entries(o || {}).filter(([k, v]) => !['id', 'created_at', 'updated_at', 'created_by'].includes(k) && v !== null && v !== '').slice(0, 5).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')
const norm = (s) => String(s || '').trim().toLowerCase()

async function lancerControles(supabase, mois) {
  const { du, au, apres } = bornesMois(mois)
  const debutTs = `${du}T00:00:00+00:00`, finTs = `${apres}T00:00:00+00:00`
  const checks = []
  const ajouter = (c) => checks.push(c)

  // ── Journal : suppressions, annulations, factures modifiées, activité ──
  const { data: journal, error: errJ } = await supabase.from('audit_journal').select('*').gte('at', debutTs).lt('at', finTs).order('at', { ascending: false }).limit(5000)
  if (errJ) {
    ajouter({ id: 'journal', titre: 'Journal des modifications', niveau: 'attention', resume: "Journal indisponible (migration du lot 1 non appliquée ?)", colonnes: [], lignes: [] })
  } else {
    const j = journal || []
    const supp = j.filter(x => x.action === 'suppression')
    ajouter({ id: 'suppr', titre: 'Suppressions définitives', niveau: supp.length ? 'attention' : 'ok',
      resume: supp.length ? `${supp.length} suppression(s) ce mois-ci (faites par l'administrateur)` : 'Aucune suppression',
      colonnes: ['Date', 'Par', 'Rubrique', 'Contenu supprimé'], lignes: supp.map(x => [quand(x.at), x.user_email || '—', RUBRIQUES[x.table_nom] || x.table_nom, resume(x.avant)]) })

    const annul = j.filter(x => x.action === 'modification' && ['annule', 'annulee'].includes(x.apres?.statut) && x.avant?.statut !== x.apres?.statut)
    const apresService = annul.filter(x => ['servie', 'payee', 'en_sejour', 'cloture'].includes(x.avant?.statut))
    ajouter({ id: 'annul', titre: 'Annulations', niveau: apresService.length ? 'alerte' : annul.length ? 'attention' : 'ok',
      resume: annul.length ? `${annul.length} annulation(s), dont ${apresService.length} après service / séjour` : 'Aucune annulation',
      colonnes: ['Date', 'Par', 'Rubrique', 'Avant → après'], lignes: annul.map(x => [quand(x.at), x.user_email || '—', RUBRIQUES[x.table_nom] || x.table_nom, `${x.avant?.statut} → ${x.apres?.statut}`]) })

    const fact = j.filter(x => x.table_nom === 'factures' && x.action === 'modification' && (x.apres?.montant_total !== undefined || x.apres?.montant_paye !== undefined || ['paye', 'partiel'].includes(x.avant?.statut)))
    ajouter({ id: 'factures-modif', titre: 'Factures modifiées (montant ou statut après paiement)', niveau: fact.length ? 'attention' : 'ok',
      resume: fact.length ? `${fact.length} modification(s) à examiner` : 'Aucune',
      colonnes: ['Date', 'Par', 'Facture', 'Changement'], lignes: fact.map(x => [quand(x.at), x.user_email || '—', x.ligne_id?.slice(0, 8), Object.keys(x.apres || {}).map(k => `${k}: ${x.avant?.[k] ?? '∅'} → ${x.apres[k]}`).join(' · ')]) })

    const parUser = {}
    j.forEach(x => { const k = x.user_email || '—'; parUser[k] = parUser[k] || { creation: 0, modification: 0, suppression: 0 }; parUser[k][x.action]++ })
    ajouter({ id: 'activite', titre: 'Activité par utilisateur', niveau: 'info', resume: `${j.length} action(s) enregistrée(s) ce mois-ci`,
      colonnes: ['Utilisateur', 'Créations', 'Modifications', 'Suppressions'], lignes: Object.entries(parUser).map(([u, c]) => [u, c.creation, c.modification, c.suppression]) })
  }

  // ── Stock ──
  const { produits, mouvements } = await chargerStock(supabase)
  const parId = Object.fromEntries(produits.map(p => [p.id, p]))
  const stockActuel = {}; produits.forEach(p => { stockActuel[p.id] = 0 }); mouvements.forEach(m => { if (m.produit_id in stockActuel) stockActuel[m.produit_id] += effetMouvement(m) })
  const negatifs = produits.filter(p => !p.sans_stock && stockActuel[p.id] < 0)
  ajouter({ id: 'negatif', titre: 'Stock négatif', niveau: negatifs.length ? 'alerte' : 'ok',
    resume: negatifs.length ? `${negatifs.length} produit(s) ont vendu plus que le stock enregistré` : 'Aucun produit en négatif',
    colonnes: ['Produit', 'Stock actuel'], lignes: negatifs.map(p => [p.nom, stockActuel[p.id]]) })

  const pa = mouvements.filter(m => m.date >= du && m.date <= au && (m.type === 'perte' || m.type === 'ajustement') && !m.commande_id)
  const valPA = pa.reduce((s, m) => s + Math.abs(m.quantite) * (parId[m.produit_id]?.prix_unitaire || 0) * (effetMouvement(m) < 0 ? -1 : 1), 0)
  ajouter({ id: 'pertes', titre: 'Pertes et ajustements de stock', niveau: pa.length ? (valPA < 0 && Math.abs(valPA) >= 20000 ? 'alerte' : 'attention') : 'ok',
    resume: pa.length ? `${pa.length} mouvement(s) · effet net sur le stock : ${formatFCFA(valPA)} (au prix de vente)` : 'Aucune perte ni ajustement',
    colonnes: ['Date', 'Produit', 'Type', 'Quantité', 'Motif'], lignes: pa.map(m => [formatDate(m.date), parId[m.produit_id]?.nom, m.type, m.quantite, m.note || '—']) })

  const { data: invs } = await supabase.from('stock_inventaires').select('*').gte('date', du).lte('date', au)
  const ecartTot = (invs || []).reduce((s, i) => s + (Number(i.valeur_ecart) || 0), 0)
  ajouter({ id: 'inventaires', titre: 'Inventaires du mois', niveau: !(invs || []).length ? 'attention' : ecartTot < 0 ? 'attention' : 'ok',
    resume: (invs || []).length ? `${invs.length} inventaire(s) · écart cumulé ${formatFCFA(ecartTot)}` : "Aucun inventaire fait ce mois-ci (comptage contradictoire à prévoir)",
    colonnes: ['Date', 'Catégorie', 'Écarts', 'Valeur de l\'écart'], lignes: (invs || []).map(i => [formatDate(i.date), i.categorie, i.nb_ecarts, formatFCFA(i.valeur_ecart)]) })

  // ── Ventes du restaurant non suivies en stock ──
  const cmd = await toutLire(() => supabase.from('commandes_restaurant').select('statut, lignes').in('statut', ['servie', 'payee']).gte('created_at', debutTs).lt('created_at', finTs))
  const actifs = new Set(produits.filter(p => p.actif !== false).map(p => norm(p.nom)))
  const idsStock = new Set(produits.map(p => p.id))
  const sansSuivi = {}
  cmd.forEach(c => (Array.isArray(c.lignes) ? c.lignes : []).forEach(l => {
    if ((l.stock_id && idsStock.has(l.stock_id)) || actifs.has(norm(l.nom))) return
    const k = l.nom || '(sans nom)'; sansSuivi[k] = sansSuivi[k] || { q: 0, m: 0 }; sansSuivi[k].q += Number(l.qte) || 0; sansSuivi[k].m += (Number(l.qte) || 0) * (Number(l.prix) || 0)
  }))
  const lignesSS = Object.entries(sansSuivi).sort((a, b) => b[1].m - a[1].m)
  ajouter({ id: 'sans-suivi', titre: 'Ventes du restaurant sans suivi de stock', niveau: lignesSS.length ? 'info' : 'ok',
    resume: lignesSS.length ? `${lignesSS.length} article(s) vendus ne correspondent à aucun produit du stock (plats, ou produit à créer)` : 'Toutes les lignes vendues correspondent à un produit du stock',
    colonnes: ['Article', 'Quantité', 'Montant'], lignes: lignesSS.map(([n, v]) => [n, v.q, formatFCFA(v.m)]) })

  // ── Factures incohérentes ──
  const { data: facts } = await supabase.from('factures').select('numero, nom_client, statut, montant_total, montant_paye').gte('created_at', debutTs).lt('created_at', finTs)
  const incoh = (facts || []).filter(f => (f.statut === 'paye' && f.montant_paye < f.montant_total) || f.montant_paye > f.montant_total || (['impaye', 'envoye', 'brouillon'].includes(f.statut) && f.montant_total > 0 && f.montant_paye >= f.montant_total))
  ajouter({ id: 'factures-incoh', titre: 'Factures incohérentes', niveau: incoh.length ? 'alerte' : 'ok',
    resume: incoh.length ? `${incoh.length} facture(s) dont le statut ne correspond pas au montant payé` : `${(facts || []).length} facture(s) du mois cohérentes`,
    colonnes: ['N°', 'Client', 'Statut', 'Total', 'Payé'], lignes: incoh.map(f => [f.numero, f.nom_client, f.statut, formatFCFA(f.montant_total), formatFCFA(f.montant_paye)]) })

  // ── Trésorerie ──
  let treso = null
  { let r = await supabase.from('tresorerie').select('date, type, categorie, libelle, montant, beneficiaire, reference, compte, transfert_id').gte('date', du).lte('date', au)
    if (r.error) r = await supabase.from('tresorerie').select('date, type, categorie, libelle, montant, beneficiaire, reference').gte('date', du).lte('date', au)
    treso = r.error ? null : (r.data || []) }
  if (treso) {
    const dep = treso.filter(t => t.type === 'depense' && !t.transfert_id)
    const sansJust = dep.filter(t => !String(t.beneficiaire || '').trim() && !String(t.reference || '').trim())
    ajouter({ id: 'treso', titre: 'Dépenses sans bénéficiaire ni référence', niveau: sansJust.length ? 'attention' : 'ok',
      resume: sansJust.length ? `${sansJust.length} dépense(s) sur ${dep.length}, soit ${formatFCFA(sansJust.reduce((s, t) => s + t.montant, 0))}, sans justificatif` : `${dep.length} dépense(s), toutes renseignées`,
      colonnes: ['Date', 'Catégorie', 'Libellé', 'Montant'], lignes: sansJust.map(t => [formatDate(t.date), t.categorie, t.libelle, formatFCFA(t.montant)]) })
    const { data: caisse, error: errC } = await supabase.from('tresorerie').select('type, montant').eq('compte', 'caisse')
    if (!errC) {
      const solde = (caisse || []).reduce((s, t) => s + (t.type === 'recette' ? t.montant : -t.montant), 0)
      ajouter({ id: 'caisse', titre: 'Solde de la caisse', niveau: solde < 0 ? 'alerte' : 'info', resume: `Solde théorique de la caisse : ${formatFCFA(solde)}${solde < 0 ? ' — négatif : des dépenses dépassent l\'argent chargé' : ''}`, colonnes: [], lignes: [] })
    }
  }
  return checks
}

export default function ControlesPage() {
  const supabase = createClient()
  const role = useRole()
  const [mois, setMois] = useState(moisPrecedent(moisCourant()))
  const [checks, setChecks] = useState(null)
  const [loading, setLoading] = useState(false)
  const [erreur, setErreur] = useState('')

  const lancer = useCallback(async () => {
    setLoading(true); setErreur('')
    try { setChecks(await lancerControles(supabase, mois)) } catch (e) { setErreur(e.message || 'Contrôles impossibles') }
    setLoading(false)
  }, [supabase, mois])

  useEffect(() => { if (role === 'admin') lancer() }, [role, lancer])

  if (role === undefined) return <p style={{ color: 'var(--text-3)' }}>Chargement…</p>
  if (role !== 'admin') return <div className="card p-6"><h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>Contrôles</h1><p style={{ color: 'var(--text-3)' }}>Cette page est réservée à l'administrateur.</p></div>

  const mois6 = [moisCourant(), ...Array.from({ length: 6 }, (_, i) => moisPrecedent(moisCourant(), i + 1))]
  const nb = (n) => (checks || []).filter(c => c.niveau === n).length

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>Contrôles du mois</h1>
        <p className="text-sm" style={{ color: 'var(--text-3)' }}>À consulter avant le point du 5 : écarts de stock, annulations, suppressions, factures et dépenses à examiner.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto capitalize" value={mois} onChange={e => setMois(e.target.value)}>{mois6.map(m => <option key={m} value={m}>{nomMois(m)}</option>)}</select>
        <button className="btn-secondary" onClick={lancer} disabled={loading}>{loading ? 'Analyse…' : '↻ Relancer'}</button>
        {checks && <span className="text-sm" style={{ color: 'var(--text-2)' }}>
          <b style={{ color: NIVEAUX.alerte.couleur }}>{nb('alerte')}</b> alerte(s) · <b style={{ color: NIVEAUX.attention.couleur }}>{nb('attention')}</b> à vérifier · <b style={{ color: NIVEAUX.ok.couleur }}>{nb('ok')}</b> RAS</span>}
      </div>
      {erreur && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}
      {loading && !checks && <p style={{ color: 'var(--text-3)' }}>Analyse en cours…</p>}
      <div className="space-y-3">
        {(checks || []).slice().sort((a, b) => ['alerte', 'attention', 'info', 'ok'].indexOf(a.niveau) - ['alerte', 'attention', 'info', 'ok'].indexOf(b.niveau)).map(c => {
          const n = NIVEAUX[c.niveau]
          return (
            <details key={c.id} className="card overflow-hidden" open={c.niveau === 'alerte'}>
              <summary className="px-4 py-3 cursor-pointer flex items-center gap-3" style={{ backgroundColor: n.fond }}>
                <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white whitespace-nowrap" style={{ backgroundColor: n.couleur }}>{n.label}</span>
                <span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{c.titre}</span>
                <span className="text-xs ml-auto text-right" style={{ color: 'var(--text-2)' }}>{c.resume}</span>
              </summary>
              {c.lignes.length > 0 && (
                <div className="overflow-x-auto"><table className="w-full">
                  <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr>{c.colonnes.map(h => <th key={h} className="table-th">{h}</th>)}</tr></thead>
                  <tbody>{c.lignes.slice(0, 200).map((l, i) => <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}>{l.map((v, k) => <td key={k} className="table-td text-xs">{v ?? '—'}</td>)}</tr>)}</tbody>
                </table></div>)}
            </details>)
        })}
      </div>
    </div>
  )
}
