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

function Champ({ label, value, onChange }) {
  return <div><label className="label">{label}</label><input className="input" inputMode="decimal" value={value} onChange={onChange} /></div>
}

// Boutons de correction (admin) affichés dans le titre d'une section
function EnteteCorrection({ admin, corrige, enEdition, onEditer, onValider, onAnnuler, onRetablir }) {
  if (enEdition) return <span className="flex gap-2"><button className="btn-primary" onClick={onValider}>Enregistrer</button><button className="btn-secondary" onClick={onAnnuler}>Annuler</button></span>
  return (
    <span className="flex items-center gap-2">
      {corrige && <span className="badge" title="Chiffres corrigés manuellement">✎ Corrigé</span>}
      {admin && corrige && <button className="text-xs underline" style={{ color: 'var(--text-3)' }} onClick={onRetablir}>Rétablir</button>}
      {admin && <button className="btn-secondary" onClick={onEditer}>✏️ Corriger</button>}
    </span>
  )
}

export default function Rapports() {
  const supabase = createClient()
  const role = useRole()
  const gestion = estGestion(role)
  const admin = role === 'admin'   // seul l'admin peut corriger les chiffres Hébergement / Restaurant du rapport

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

  // Corrections manuelles (admin) : mémorisées par période dans ce navigateur, appliquées à l'écran, au PDF, à l'Excel et au résumé
  const cleCorr = `h2o-rapport-corrections:${du}:${au}`
  const [corr, setCorr] = useState({})
  const [edition, setEdition] = useState(null)   // 'hebergement' | 'restaurant'
  const [brouillon, setBrouillon] = useState(null)
  useEffect(() => {
    try { setCorr(JSON.parse(localStorage.getItem(cleCorr) || '{}') || {}) } catch { setCorr({}) }
    setEdition(null)
  }, [cleCorr])
  const sauverCorr = (c) => { setCorr(c); try { Object.keys(c).length ? localStorage.setItem(cleCorr, JSON.stringify(c)) : localStorage.removeItem(cleCorr) } catch {} }

  const nombre = (v) => { const n = Number(String(v ?? '').replace(',', '.').replace(/\s/g, '')); return Number.isFinite(n) ? n : 0 }
  const optNombre = (v) => (String(v ?? '').trim() === '' ? null : nombre(v))
  const enStr = (v) => (v == null ? '' : String(v))

  function commencerEdition(section) {
    const s = corr[section] || rapport[section]
    setBrouillon(section === 'hebergement'
      ? { nbSejours: enStr(s.nbSejours), dureeMoyenne: enStr(s.dureeMoyenne), nuitees: enStr(s.nuitees), tauxVillas: enStr(s.tauxVillas), tauxChambres: enStr(s.tauxChambres),
          parUnite: s.parUnite.map(u => ({ nom: u.nom, sejours: enStr(u.sejours), nuitees: enStr(u.nuitees) })) }
      : { nbCommandes: enStr(s.nbCommandes), ca: enStr(s.ca), panierMoyen: enStr(s.panierMoyen),
          top: s.top.map(a => ({ nom: a.nom, qte: enStr(a.qte), montant: enStr(a.montant) })) })
    setEdition(section)
  }
  function validerEdition() {
    const b = brouillon
    const base = rapport[edition]
    const nouveau = edition === 'hebergement'
      ? { ...base, nbSejours: nombre(b.nbSejours), dureeMoyenne: optNombre(b.dureeMoyenne), nuitees: nombre(b.nuitees), tauxVillas: optNombre(b.tauxVillas), tauxChambres: optNombre(b.tauxChambres),
          parUnite: b.parUnite.filter(u => u.nom.trim()).map(u => ({ nom: u.nom.trim(), sejours: nombre(u.sejours), nuitees: nombre(u.nuitees) })) }
      : { ...base, nbCommandes: nombre(b.nbCommandes), ca: nombre(b.ca), panierMoyen: nombre(b.panierMoyen),
          top: b.top.filter(a => a.nom.trim()).map(a => ({ nom: a.nom.trim(), qte: nombre(a.qte), montant: nombre(a.montant) })) }
    sauverCorr({ ...corr, [edition]: nouveau })
    setEdition(null); setBrouillon(null)
  }
  function retablir(section) {
    const { [section]: _, ...reste } = corr
    sauverCorr(reste)
    if (edition === section) { setEdition(null); setBrouillon(null) }
  }
  const maj = (cle) => (e) => setBrouillon(b => ({ ...b, [cle]: e.target.value }))
  const majLigne = (liste, i, cle, v) => setBrouillon(b => ({ ...b, [liste]: b[liste].map((l, k) => (k === i ? { ...l, [cle]: v } : l)) }))
  const supprLigne = (liste, i) => setBrouillon(b => ({ ...b, [liste]: b[liste].filter((_, k) => k !== i) }))
  const ajoutLigne = (liste, vide) => setBrouillon(b => ({ ...b, [liste]: [...b[liste], vide] }))
  // Panier moyen recalculé quand on change le nombre de commandes ou le chiffre d'affaires
  const majResto = (cle) => (e) => {
    const v = e.target.value
    setBrouillon(b => {
      const n = { ...b, [cle]: v }
      const nb = nombre(n.nbCommandes), ca = nombre(n.ca)
      return { ...n, panierMoyen: nb > 0 ? String(Math.round(ca / nb)) : '0' }
    })
  }

  // Les remarques et les corrections suivent le rapport sans le recalculer
  const heb = rapport ? (corr.hebergement || rapport.hebergement) : null
  const resto = rapport ? (corr.restaurant || rapport.restaurant) : null
  const rapportFinal = rapport ? { ...rapport, hebergement: heb, restaurant: resto, meta: { ...rapport.meta, notes: notes.trim() } } : null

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
              <Titre droite={<EnteteCorrection admin={admin} corrige={!!corr.hebergement} enEdition={edition === 'hebergement'} onEditer={() => commencerEdition('hebergement')} onValider={validerEdition} onAnnuler={() => { setEdition(null); setBrouillon(null) }} onRetablir={() => retablir('hebergement')} />}>Hébergement</Titre>
              {edition === 'hebergement' && brouillon ? (
                <div>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <Champ label="Séjours" value={brouillon.nbSejours} onChange={maj('nbSejours')} />
                    <Champ label="Durée moyenne (nuits)" value={brouillon.dureeMoyenne} onChange={maj('dureeMoyenne')} />
                    <Champ label="Nuitées" value={brouillon.nuitees} onChange={maj('nuitees')} />
                    <Champ label="Occupation villas (%)" value={brouillon.tauxVillas} onChange={maj('tauxVillas')} />
                    <Champ label="Occupation chambres (%)" value={brouillon.tauxChambres} onChange={maj('tauxChambres')} />
                  </div>
                  <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Par logement</p>
                  <div className="space-y-2">
                    {brouillon.parUnite.map((u, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input className="input" style={{ flex: 1, minWidth: 0 }} value={u.nom} onChange={e => majLigne('parUnite', i, 'nom', e.target.value)} placeholder="Logement" />
                        <input className="input" style={{ width: 70 }} inputMode="decimal" value={u.sejours} onChange={e => majLigne('parUnite', i, 'sejours', e.target.value)} title="Séjours" />
                        <input className="input" style={{ width: 70 }} inputMode="decimal" value={u.nuitees} onChange={e => majLigne('parUnite', i, 'nuitees', e.target.value)} title="Nuitées" />
                        <button className="btn-secondary" onClick={() => supprLigne('parUnite', i)} title="Supprimer la ligne">✕</button>
                      </div>))}
                  </div>
                  <button className="btn-secondary mt-2" onClick={() => ajoutLigne('parUnite', { nom: '', sejours: '0', nuitees: '0' })}>+ Ligne</button>
                  <p className="text-xs mt-2" style={{ color: 'var(--text-3)' }}>Colonnes : logement · séjours · nuitées. Ces corrections ne changent pas les réservations, seulement cette fiche.</p>
                </div>
              ) : (<>
                <div className="grid grid-cols-2 gap-3 mb-3">
                  <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Séjours</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{heb.nbSejours}</p><p className="text-xs" style={{ color: 'var(--text-3)' }}>{heb.dureeMoyenne != null ? `durée moy. ${heb.dureeMoyenne} nuits` : '—'}</p></div>
                  <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Nuitées</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{heb.nuitees}</p></div>
                  <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Occupation villas</p><p className="text-lg font-bold" style={{ color: '#1C6E70' }}>{heb.tauxVillas != null ? `${heb.tauxVillas} %` : '—'}</p><p className="text-xs" style={{ color: 'var(--text-3)' }}>{heb.nbVillas} villa(s)</p></div>
                  {(heb.nbChambres > 0 || heb.tauxChambres != null) && <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Occupation chambres</p><p className="text-lg font-bold" style={{ color: '#1C6E70' }}>{heb.tauxChambres != null ? `${heb.tauxChambres} %` : '—'}</p><p className="text-xs" style={{ color: 'var(--text-3)' }}>{heb.nbChambres} chambre(s)</p></div>}
                </div>
                {heb.parUnite.length > 0 && (
                  <table className="w-full"><thead><tr><th className="table-th">Logement</th><th className="table-th text-right">Séjours</th><th className="table-th text-right">Nuitées</th></tr></thead>
                    <tbody>{heb.parUnite.map((u, i) => <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}><td className="table-td font-medium" style={{ color: 'var(--text)' }}>{u.nom}</td><td className="table-td text-right">{u.sejours}</td><td className="table-td text-right">{u.nuitees}</td></tr>)}</tbody></table>
                )}
              </>)}
            </div>

            {/* Restaurant */}
            <div className="card p-5">
              <Titre droite={<EnteteCorrection admin={admin} corrige={!!corr.restaurant} enEdition={edition === 'restaurant'} onEditer={() => commencerEdition('restaurant')} onValider={validerEdition} onAnnuler={() => { setEdition(null); setBrouillon(null) }} onRetablir={() => retablir('restaurant')} />}>Restaurant & Bar</Titre>
              {edition === 'restaurant' && brouillon ? (
                <div>
                  <div className="grid grid-cols-3 gap-3 mb-3">
                    <Champ label="Commandes" value={brouillon.nbCommandes} onChange={majResto('nbCommandes')} />
                    <Champ label="Chiffre d'aff. (FCFA)" value={brouillon.ca} onChange={majResto('ca')} />
                    <Champ label="Panier moyen" value={brouillon.panierMoyen} onChange={maj('panierMoyen')} />
                  </div>
                  <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Articles les plus vendus</p>
                  <div className="space-y-2">
                    {brouillon.top.map((a, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input className="input" style={{ flex: 1, minWidth: 0 }} value={a.nom} onChange={e => majLigne('top', i, 'nom', e.target.value)} placeholder="Article" />
                        <input className="input" style={{ width: 64 }} inputMode="decimal" value={a.qte} onChange={e => majLigne('top', i, 'qte', e.target.value)} title="Quantité" />
                        <input className="input" style={{ width: 100 }} inputMode="decimal" value={a.montant} onChange={e => majLigne('top', i, 'montant', e.target.value)} title="Montant (FCFA)" />
                        <button className="btn-secondary" onClick={() => supprLigne('top', i)} title="Supprimer la ligne">✕</button>
                      </div>))}
                  </div>
                  <button className="btn-secondary mt-2" onClick={() => ajoutLigne('top', { nom: '', qte: '0', montant: '0' })}>+ Article</button>
                  <p className="text-xs mt-2" style={{ color: 'var(--text-3)' }}>Colonnes : article · quantité · montant. Ces corrections ne changent pas les commandes, seulement cette fiche (le tableau « Chiffre d'affaires par activité » reste calculé).</p>
                </div>
              ) : (<>
                <div className="grid grid-cols-3 gap-3 mb-3">
                  <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Commandes</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{resto.nbCommandes}</p></div>
                  <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Chiffre d'aff.</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{formatFCFA(resto.ca)}</p></div>
                  <div><p className="text-xs uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>Panier moyen</p><p className="text-lg font-bold" style={{ color: 'var(--text)' }}>{formatFCFA(resto.panierMoyen)}</p></div>
                </div>
                {resto.top.length === 0 ? <p className="text-sm" style={{ color: 'var(--text-3)' }}>Aucune commande sur la période.</p> : (
                  <table className="w-full"><thead><tr><th className="table-th">Articles les plus vendus</th><th className="table-th text-right">Qté</th><th className="table-th text-right">Montant</th></tr></thead>
                    <tbody>{resto.top.map((a, i) => <tr key={i} className="border-t" style={{ borderColor: 'var(--border-2)' }}><td className="table-td font-medium" style={{ color: 'var(--text)' }}>{a.nom}</td><td className="table-td text-right">{a.qte}</td><td className="table-td text-right whitespace-nowrap">{formatFCFA(a.montant)}</td></tr>)}</tbody></table>
                )}
              </>)}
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
