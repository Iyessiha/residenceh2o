'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { formatFCFA } from '@/lib/utils'
import { useRole, estGestion } from '@/lib/useRole'
import { ymd } from '@/lib/finance'
import { construireRapport, raccourcisPeriode, resumeTexte, fmtDate } from '@/lib/rapport'

const TYPES_EVT = { mariage: 'Mariage', anniversaire: 'Anniversaire', bapteme: 'Baptême', seminaire: 'Séminaire', fete_privee: 'Fête privée', autre: 'Autre' }
const COULEURS = ['#D98A3A', '#1C6E70', '#8A6B46', '#7FB8B5', '#B86F28']

const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }

function Evolution({ valeur, inverse = false }) {
  if (valeur == null) return <span className="text-xs" style={{ color: 'var(--text-3)' }}>pas de comparaison</span>
  const bon = inverse ? valeur <= 0 : valeur >= 0
  return <span className="text-xs font-semibold" style={{ color: bon ? '#2F7A52' : '#A3442E' }}>{valeur > 0 ? '▲ +' : valeur < 0 ? '▼ ' : '= '}{valeur} % <span className="font-normal" style={{ color: 'var(--text-3)' }}>vs période précédente</span></span>
}

function Carte({ label, valeur, children, couleur }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>{label}</p>
      <p className="text-xl font-bold" style={{ color: couleur || 'var(--text)' }}>{valeur}</p>
      {children && <div className="mt-1">{children}</div>}
    </div>
  )
}

const Titre = ({ children, droite }) => (
  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
    <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{children}</h2>{droite}
  </div>
)

export default function Rapports() {
  const supabase = createClient()
  const role = useRole()
  const gestion = estGestion(role)

  const raccourcis = useMemo(() => raccourcisPeriode(), [])
  const parDefaut = new Date().getDate() <= 10 ? 'mois_prec' : 'mois'   // le point se fait vers le 5 : il porte sur le mois écoulé
  const [choix, setChoix] = useState(parDefaut)
  const [du, setDu] = useState(ymd(raccourcis[parDefaut].debut))
  const [au, setAu] = useState(ymd(new Date(raccourcis[parDefaut].finEx.getFullYear(), raccourcis[parDefaut].finEx.getMonth(), raccourcis[parDefaut].finEx.getDate() - 1)))
  const [notes, setNotes] = useState('')
  const [rapport, setRapport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [export_, setExport] = useState(null)   // 'pdf' | 'xlsx' | 'partage'
  const [copie, setCopie] = useState(false)
  const jeton = useRef(0)
  const [peutPartager, setPeutPartager] = useState(false)
  useEffect(() => { setPeutPartager(typeof navigator !== 'undefined' && !!navigator.canShare && !!navigator.share) }, [])

  function choisir(cle) {
    const r = raccourcis[cle]
    setChoix(cle)
    setDu(ymd(r.debut))
    setAu(ymd(new Date(r.finEx.getFullYear(), r.finEx.getMonth(), r.finEx.getDate() - 1)))
  }
  const libelle = (cle) => {
    const r = raccourcis[cle]
    if (cle !== 'depuis_5') return r.label
    return `Du ${fmtDate(r.debut).slice(0, 5)} au ${fmtDate(new Date(r.finEx.getFullYear(), r.finEx.getMonth(), r.finEx.getDate() - 1)).slice(0, 5)}`
  }

  const charger = useCallback(async () => {
    if (role === undefined) return
    if (!du || !au) return
    if (du > au) { setErreur('La date de début doit être avant la date de fin.'); return }
    const n = ++jeton.current
    setLoading(true); setErreur('')
    try {
      const fin = parse(au)
      const r = await construireRapport(supabase, { debut: parse(du), finEx: new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() + 1), gestion })
      if (n === jeton.current) setRapport(r)
    } catch (e) {
      if (n === jeton.current) setErreur(e.message || 'Impossible de charger le rapport')
    }
    if (n === jeton.current) setLoading(false)
  }, [du, au, gestion, role])
  useEffect(() => { charger() }, [charger])

  // Les remarques saisies suivent le rapport sans le recalculer
  const rapportFinal = rapport ? { ...rapport, meta: { ...rapport.meta, notes: notes.trim() } } : null

  async function telecharger(format) {
    if (!rapportFinal) return null
    const res = await fetch(`/api/rapports/${format}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rapport: rapportFinal }) })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || 'Échec de la génération')
    return res.blob()
  }
  const nomFichier = (ext) => `point-gestion-${rapportFinal.meta.debut}-${rapportFinal.meta.fin}.${ext}`
  function enregistrer(blob, nom) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nom
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 15000)
  }
  async function exporter(format) {
    setExport(format); setErreur('')
    try { enregistrer(await telecharger(format), nomFichier(format)) } catch (e) { setErreur(e.message) }
    setExport(null)
  }
  async function partager() {
    setExport('partage'); setErreur('')
    try {
      const blob = await telecharger('pdf')
      const fichier = new File([blob], nomFichier('pdf'), { type: 'application/pdf' })
      if (navigator.canShare?.({ files: [fichier] })) await navigator.share({ files: [fichier], title: 'Point de gestion — Les Résidences H2O', text: resumeTexte(rapportFinal) })
      else enregistrer(blob, nomFichier('pdf'))
    } catch (e) { if (e?.name !== 'AbortError') setErreur(e.message) }
    setExport(null)
  }
  async function copierResume() {
    try { await navigator.clipboard.writeText(resumeTexte(rapportFinal)); setCopie(true); setTimeout(() => setCopie(false), 2500) }
    catch { window.prompt('Copiez ce résumé :', resumeTexte(rapportFinal)) }
  }

  const sy = rapport?.synthese
  const maxActivite = rapport ? Math.max(1, ...rapport.activites.map(a => a.ca)) : 1

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text)' }}>Rapports & Analytics</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-3)' }}>Choisissez une période, puis envoyez la fiche de point à la direction</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={() => exporter('pdf')} disabled={!rapportFinal || loading || !!export_}>{export_ === 'pdf' ? 'Génération…' : '📄 Fiche PDF'}</button>
          <button className="btn-secondary" onClick={() => exporter('xlsx')} disabled={!rapportFinal || loading || !!export_}>{export_ === 'xlsx' ? 'Génération…' : '📊 Excel'}</button>
          <button className="btn-secondary" onClick={copierResume} disabled={!rapportFinal || loading}>{copie ? '✓ Copié' : '💬 Copier le résumé'}</button>
          {peutPartager && <button className="btn-secondary" onClick={partager} disabled={!rapportFinal || loading || !!export_}>{export_ === 'partage' ? 'Préparation…' : '↗ Partager'}</button>}
        </div>
      </div>

      {/* Choix de la période */}
      <div className="card p-4 mb-5">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {Object.keys(raccourcis).map(cle => (
            <button key={cle} onClick={() => choisir(cle)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${choix === cle ? 'text-white' : 'border hover:opacity-80'}`}
              style={choix === cle ? { backgroundColor: '#0C3A3D' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>
              {libelle(cle)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div><label className="label">Du</label><input type="date" className="input" value={du} max={au} onChange={e => { setDu(e.target.value); setChoix('perso') }} /></div>
          <div><label className="label">Au (inclus)</label><input type="date" className="input" value={au} min={du} onChange={e => { setAu(e.target.value); setChoix('perso') }} /></div>
          {rapport && <p className="text-sm pb-2" style={{ color: 'var(--text-3)' }}>{rapport.meta.jours} jour{rapport.meta.jours > 1 ? 's' : ''} · comparé au {fmtDate(rapport.meta.precedente.debut)} → {fmtDate(rapport.meta.precedente.fin)}</p>}
        </div>
      </div>

      {erreur && <p className="text-sm mb-4 p-3 rounded-lg" style={{ color: '#B91C1C', backgroundColor: '#FEF2F2' }}>{erreur}</p>}
      {rapport?.avertissement && <p className="text-sm mb-4 p-3 rounded-lg" style={{ color: '#92400E', backgroundColor: '#FFFBEB' }}>Certaines données n'ont pas pu être lues : {rapport.avertissement}</p>}

      {loading && !rapport ? <p className="text-center py-16" style={{ color: 'var(--text-3)' }}>Chargement des données…</p> : !rapport ? null : (
        <div style={{ opacity: loading ? 0.55 : 1, transition: 'opacity .15s' }}>
          {/* Synthèse */}
          <div className={`grid grid-cols-2 gap-4 mb-4 ${gestion ? 'lg:grid-cols-3' : 'lg:grid-cols-3'}`}>
            <Carte label="Chiffre d'affaires" valeur={formatFCFA(sy.ca)}><Evolution valeur={sy.evolution.ca} /></Carte>
            <Carte label="Encaissé" valeur={formatFCFA(sy.encaisse)} couleur="#2F7A52"><Evolution valeur={sy.evolution.encaisse} /></Carte>
            <Carte label="Reste à encaisser" valeur={formatFCFA(sy.reste)} couleur={sy.reste > 0 ? '#A3442E' : undefined}><span className="text-xs" style={{ color: 'var(--text-3)' }}>sur la période</span></Carte>
            {gestion && sy.depenses != null && (<>
              <Carte label="Dépenses" valeur={formatFCFA(sy.depenses)} couleur="#A3442E"><Evolution valeur={sy.evolution.depenses} inverse /></Carte>
              <Carte label="Autres recettes" valeur={formatFCFA(sy.autresRecettes)}><span className="text-xs" style={{ color: 'var(--text-3)' }}>hors activités</span></Carte>
              <Carte label="Résultat de la période" valeur={formatFCFA(sy.resultat)} couleur={sy.resultat >= 0 ? '#2F7A52' : '#A3442E'}><span className="text-xs" style={{ color: 'var(--text-3)' }}>encaissé + autres recettes − dépenses</span></Carte>
            </>)}
          </div>

          {/* Activités */}
          <div className="card p-5 mb-4">
            <Titre>Chiffre d'affaires par activité</Titre>
            <div className="overflow-x-auto"><table className="w-full">
              <thead><tr><th className="table-th">Activité</th><th className="table-th text-right">Nb</th><th className="table-th text-right">Chiffre d'aff.</th><th className="table-th text-right">Part</th><th className="table-th text-right">Encaissé</th><th className="table-th text-right">Reste</th></tr></thead>
              <tbody>
                {rapport.activites.map((a, i) => (
                  <tr key={a.label} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                    <td className="table-td font-medium" style={{ color: 'var(--text)' }}>
                      <span className="inline-block w-2.5 h-2.5 rounded-full mr-2" style={{ backgroundColor: COULEURS[i] }} />{a.label}
                      <div className="h-1.5 rounded-full mt-1.5 max-w-[180px]" style={{ backgroundColor: 'var(--bg-2)' }}><div className="h-full rounded-full" style={{ width: `${(a.ca / maxActivite) * 100}%`, backgroundColor: COULEURS[i] }} /></div>
                    </td>
                    <td className="table-td text-right">{a.nb}</td>
                    <td className="table-td text-right whitespace-nowrap font-semibold">{formatFCFA(a.ca)}</td>
                    <td className="table-td text-right">{a.pct} %</td>
                    <td className="table-td text-right whitespace-nowrap" style={{ color: '#2F7A52' }}>{formatFCFA(a.encaisse)}</td>
                    <td className="table-td text-right whitespace-nowrap" style={{ color: a.reste > 0 ? '#A3442E' : 'var(--text-3)' }}>{formatFCFA(a.reste)}</td>
                  </tr>))}
                <tr className="border-t-2 font-bold" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-2)' }}>
                  <td className="table-td">TOTAL</td><td className="table-td text-right">{rapport.activites.reduce((t, a) => t + a.nb, 0)}</td>
                  <td className="table-td text-right whitespace-nowrap">{formatFCFA(sy.ca)}</td><td className="table-td text-right">100 %</td>
                  <td className="table-td text-right whitespace-nowrap">{formatFCFA(sy.encaisse)}</td><td className="table-td text-right whitespace-nowrap">{formatFCFA(sy.reste)}</td>
                </tr>
              </tbody></table></div>
            <p className="text-xs mt-2" style={{ color: 'var(--text-3)' }}>Hébergement et événements sont comptés à la date d'arrivée / de l'événement ; restaurant et boutique à la date de la commande / vente.</p>
          </div>

          <div className="grid lg:grid-cols-2 gap-4 mb-4">
            {/* Hébergement */}
            <div className="card p-5">
              <Titre>Hébergement</Titre>
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Séjours</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{rapport.hebergement.nbSejours}</p><p className="text-xs" style={{ color: 'var(--text-3)' }}>{rapport.hebergement.dureeMoyenne != null ? `durée moy. ${rapport.hebergement.dureeMoyenne} nuits` : '—'}</p></div>
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Nuitées</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{rapport.hebergement.nuitees}</p></div>
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Occupation villas</p><p className="text-lg font-bold" style={{ color: '#1C6E70' }}>{rapport.hebergement.tauxVillas != null ? `${rapport.hebergement.tauxVillas} %` : '—'}</p><p className="text-xs" style={{ color: 'var(--text-3)' }}>{rapport.hebergement.nbVillas} villa(s)</p></div>
                {rapport.hebergement.nbChambres > 0 && <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Occupation chambres</p><p className="text-lg font-bold" style={{ color: '#1C6E70' }}>{rapport.hebergement.tauxChambres != null ? `${rapport.hebergement.tauxChambres} %` : '—'}</p><p className="text-xs" style={{ color: 'var(--text-3)' }}>{rapport.hebergement.nbChambres} chambre(s)</p></div>}
              </div>
              {rapport.hebergement.parUnite.length > 0 && (
                <table className="w-full"><thead><tr><th className="table-th">Logement</th><th className="table-th text-right">Séjours</th><th className="table-th text-right">Nuitées</th></tr></thead>
                  <tbody>{rapport.hebergement.parUnite.map(u => <tr key={u.nom} className="border-t" style={{ borderColor: 'var(--border-2)' }}><td className="table-td font-medium" style={{ color: 'var(--text)' }}>{u.nom}</td><td className="table-td text-right">{u.sejours}</td><td className="table-td text-right">{u.nuitees}</td></tr>)}</tbody></table>
              )}
            </div>

            {/* Restaurant */}
            <div className="card p-5">
              <Titre>Restaurant & Bar</Titre>
              <div className="grid grid-cols-3 gap-3 mb-3">
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Commandes</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{rapport.restaurant.nbCommandes}</p></div>
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Chiffre d'aff.</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{formatFCFA(rapport.restaurant.ca)}</p></div>
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Panier moyen</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{formatFCFA(rapport.restaurant.panierMoyen)}</p></div>
              </div>
              {rapport.restaurant.top.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Aucune commande sur la période.</p> : (
                <table className="w-full"><thead><tr><th className="table-th">Articles les plus vendus</th><th className="table-th text-right">Qté</th><th className="table-th text-right">Montant</th></tr></thead>
                  <tbody>{rapport.restaurant.top.map(a => <tr key={a.nom} className="border-t" style={{ borderColor: 'var(--border-2)' }}><td className="table-td font-medium" style={{ color: 'var(--text)' }}>{a.nom}</td><td className="table-td text-right">{a.qte}</td><td className="table-td text-right whitespace-nowrap">{formatFCFA(a.montant)}</td></tr>)}</tbody></table>
              )}
            </div>
          </div>

          {rapport.evenements.length > 0 && (
            <div className="card p-5 mb-4">
              <Titre>Événements ({rapport.evenements.length})</Titre>
              <div className="overflow-x-auto"><table className="w-full">
                <thead><tr><th className="table-th">Date</th><th className="table-th">Client</th><th className="table-th">Type</th><th className="table-th text-right">Devis</th><th className="table-th text-right">Reçu</th><th className="table-th text-right">Reste</th></tr></thead>
                <tbody>{rapport.evenements.map((e, i) => (
                  <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                    <td className="table-td whitespace-nowrap">{fmtDate(e.date)}</td><td className="table-td font-medium" style={{ color: 'var(--text)' }}>{e.client}</td><td className="table-td text-xs">{TYPES_EVT[e.type] || e.type}</td>
                    <td className="table-td text-right whitespace-nowrap">{formatFCFA(e.devis)}</td><td className="table-td text-right whitespace-nowrap" style={{ color: '#2F7A52' }}>{formatFCFA(e.acompte)}</td><td className="table-td text-right whitespace-nowrap" style={{ color: e.reste > 0 ? '#A3442E' : 'var(--text-3)' }}>{formatFCFA(e.reste)}</td>
                  </tr>))}</tbody></table></div>
            </div>
          )}

          {gestion && rapport.depenses && (
            <div className="card p-5 mb-4">
              <Titre droite={<span className="text-sm font-semibold" style={{ color: '#A3442E' }}>{formatFCFA(rapport.depenses.total)}</span>}>Dépenses par catégorie</Titre>
              {rapport.depenses.parCategorie.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Aucune dépense enregistrée sur la période.</p> : (
                <div className="space-y-2.5">{rapport.depenses.parCategorie.map(([cat, m]) => {
                  const part = rapport.depenses.total ? Math.round((m / rapport.depenses.total) * 100) : 0
                  return (<div key={cat}><div className="flex justify-between text-sm mb-1"><span style={{ color: 'var(--text-2)' }}>{cat}</span><span className="font-semibold">{formatFCFA(m)} ({part} %)</span></div>
                    <div className="h-1.5 rounded-full" style={{ backgroundColor: 'var(--bg-2)' }}><div className="h-full rounded-full" style={{ width: `${part}%`, backgroundColor: '#A3442E' }} /></div></div>)
                })}</div>
              )}
            </div>
          )}

          {rapport.commissions.nb > 0 && (
            <div className="card p-5 mb-4">
              <Titre droite={<span className="text-xs" style={{ color: 'var(--text-3)' }}>{rapport.commissions.nb} réservation(s) apportée(s)</span>}>Commissions démarcheurs</Titre>
              <div className="grid grid-cols-3 gap-4">
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Total</p><p className="font-bold">{formatFCFA(rapport.commissions.total)}</p></div>
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Versées</p><p className="font-bold" style={{ color: '#2F7A52' }}>{formatFCFA(rapport.commissions.versees)}</p></div>
                <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Restant à payer</p><p className="font-bold" style={{ color: '#A3442E' }}>{formatFCFA(rapport.commissions.dues)}</p></div>
              </div>
            </div>
          )}

          {rapport.stock && (rapport.stock.aAjouter.length > 0 || rapport.stock.nbEcarts > 0) && (
            <div className="card p-5 mb-4">
              <Titre droite={<span className="text-xs" style={{ color: 'var(--text-3)' }}>{rapport.stock.aAjouter.length} à ajouter · {rapport.stock.ok} ok</span>}>Stock</Titre>
              {rapport.stock.aAjouter.length > 0 && (<>
                <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>À réapprovisionner (état au {fmtDate(rapport.meta.fin)})</p>
                <div className="overflow-x-auto mb-4"><table className="w-full">
                  <thead><tr><th className="table-th">Produit</th><th className="table-th text-right">En stock</th><th className="table-th text-right">Seuil</th><th className="table-th text-right">Statut</th></tr></thead>
                  <tbody>{rapport.stock.aAjouter.map((p, i) => (
                    <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                      <td className="table-td font-medium" style={{ color: 'var(--text)' }}>{p.nom}</td><td className="table-td text-right">{p.stock}</td>
                      <td className="table-td text-right" style={{ color: 'var(--text-3)' }}>{p.seuil || '—'}</td><td className="table-td text-right font-semibold" style={{ color: '#A3442E' }}>À ajouter</td>
                    </tr>))}</tbody></table></div>
              </>)}
              {rapport.stock.nbEcarts > 0 && (<>
                <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Écarts constatés à l'inventaire ({rapport.stock.nbEcarts}) — {formatFCFA(rapport.stock.valeurEcarts)}</p>
                <div className="overflow-x-auto"><table className="w-full">
                  <thead><tr><th className="table-th">Produit</th><th className="table-th text-right">Compté</th><th className="table-th text-right">Théorique</th><th className="table-th text-right">Écart</th></tr></thead>
                  <tbody>{rapport.stock.ecarts.map((e, i) => (
                    <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                      <td className="table-td font-medium" style={{ color: 'var(--text)' }}>{e.nom}</td><td className="table-td text-right">{e.compte}</td><td className="table-td text-right">{e.theorique}</td>
                      <td className="table-td text-right font-semibold" style={{ color: e.ecart < 0 ? '#A3442E' : '#2F7A52' }}>{e.ecart > 0 ? '+' : ''}{e.ecart}</td>
                    </tr>))}</tbody></table></div>
              </>)}
            </div>
          )}

          {rapport.creances.nb > 0 && (
            <div className="card p-5 mb-4">
              <Titre droite={<span className="text-sm font-semibold" style={{ color: '#A3442E' }}>{formatFCFA(rapport.creances.total)}</span>}>Factures à encaisser ({rapport.creances.nb})</Titre>
              <div className="overflow-x-auto"><table className="w-full">
                <thead><tr><th className="table-th">N°</th><th className="table-th">Client</th><th className="table-th text-right">Montant</th><th className="table-th text-right">Payé</th><th className="table-th text-right">Reste</th></tr></thead>
                <tbody>{rapport.creances.lignes.map((f, i) => (
                  <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                    <td className="table-td text-xs whitespace-nowrap">{f.numero || '—'}</td><td className="table-td font-medium" style={{ color: 'var(--text)' }}>{f.client}</td>
                    <td className="table-td text-right whitespace-nowrap">{formatFCFA(f.total)}</td><td className="table-td text-right whitespace-nowrap">{formatFCFA(f.paye)}</td><td className="table-td text-right whitespace-nowrap font-semibold" style={{ color: '#A3442E' }}>{formatFCFA(f.reste)}</td>
                  </tr>))}</tbody></table></div>
              <p className="text-xs mt-2" style={{ color: 'var(--text-3)' }}>Toutes périodes confondues{rapport.creances.nb > rapport.creances.lignes.length ? ` — les ${rapport.creances.lignes.length} plus importantes` : ''}.</p>
            </div>
          )}

          {/* Remarques */}
          <div className="card p-5">
            <Titre>Remarques pour la direction</Titre>
            <textarea className="input" rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ex. : travaux de la piscine en novembre, 2 clients à relancer… Ce texte est ajouté à la fiche PDF, à l'Excel et au résumé." />
          </div>
        </div>
      )}
    </div>
  )
}
