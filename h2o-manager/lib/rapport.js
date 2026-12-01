// Rapport de période (point de gestion) : tous les chiffres entre deux dates choisies.
// Le chiffre d'affaires, l'encaissé et les dépenses viennent de lib/finance (mêmes règles que le tableau de bord).
import { chargerFinances, chargerTresorerie, SOURCES, ymd } from '@/lib/finance'

const JOUR = 86400000
const utc = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) }
const nbJours = (a, b) => Math.round((b - a) / JOUR)
const num = (v) => Number(v) || 0
const STATUTS_SEJOUR = ['confirme', 'en_sejour', 'cloture']

export const fmtDate = (d) => new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })

// Période précédente de même durée (mois entiers → mois précédents)
export function periodePrecedente(debut, finEx) {
  if (debut.getDate() === 1 && finEx.getDate() === 1) {
    const k = (finEx.getFullYear() * 12 + finEx.getMonth()) - (debut.getFullYear() * 12 + debut.getMonth())
    return { debut: new Date(debut.getFullYear(), debut.getMonth() - k, 1), fin: debut }
  }
  const n = nbJours(utc(ymd(debut)), utc(ymd(finEx)))
  return { debut: new Date(debut.getFullYear(), debut.getMonth(), debut.getDate() - n), fin: debut }
}

export const variation = (actuel, precedent) => (precedent > 0 ? Math.round(((actuel - precedent) / precedent) * 100) : null)

// Raccourcis de période : { debut, finEx } (finEx = lendemain du dernier jour)
export function raccourcisPeriode(ref = new Date()) {
  const y = ref.getFullYear(), m = ref.getMonth(), j = ref.getDate()
  return {
    mois: { label: 'Ce mois', debut: new Date(y, m, 1), finEx: new Date(y, m + 1, 1) },
    mois_prec: { label: 'Mois dernier', debut: new Date(y, m - 1, 1), finEx: new Date(y, m, 1) },
    trimestre: { label: '3 derniers mois', debut: new Date(y, m - 2, 1), finEx: new Date(y, m + 1, 1) },
    annee: { label: 'Cette année', debut: new Date(y, 0, 1), finEx: new Date(y + 1, 0, 1) },
    // Le point se fait le 5 : il couvre le mois écoulé
    depuis_5: { label: 'Du 5 au 4', debut: new Date(y, m - (j >= 5 ? 1 : 2), 5), finEx: new Date(y, m - (j >= 5 ? 0 : 1), 5) },
  }
}

async function avecRepli(fabrique, colonnesPleines, colonnesSures) {
  const r = await fabrique(colonnesPleines)
  return r.error ? fabrique(colonnesSures) : r
}

export async function construireRapport(supabase, { debut, finEx, gestion = false, notes = '' }) {
  const dDebut = ymd(debut), dFin = ymd(finEx)
  const bornes = { debut, fin: finEx }
  const prev = periodePrecedente(debut, finEx)
  const jours = Math.max(1, nbJours(utc(dDebut), utc(dFin)))

  const [fin, finPrev, treso, tresoPrev, resv, duplexes, chambres, cmd, evt, impayes] = await Promise.all([
    chargerFinances(supabase, bornes),
    chargerFinances(supabase, prev),
    gestion ? chargerTresorerie(supabase, bornes) : null,
    gestion ? chargerTresorerie(supabase, prev) : null,
    avecRepli(
      (cols) => supabase.from('reservations').select(cols).lt('date_arrivee', dFin).gte('date_depart', dDebut).limit(5000),
      'statut, type, date_arrivee, date_depart, duplex_id, chambre_id, demarcheur_id, commission_montant, commission_statut',
      'statut, date_arrivee, date_depart, duplex_id'),
    supabase.from('duplexes').select('code, nom'),
    supabase.from('chambres').select('id, nom'),
    supabase.from('commandes_restaurant').select('statut, lignes').gte('created_at', debut.toISOString()).lt('created_at', finEx.toISOString()).limit(5000),
    supabase.from('evenements').select('nom_client, type_evenement, date_evenement, montant_devis, acompte, statut').gte('date_evenement', dDebut).lt('date_evenement', dFin).order('date_evenement').limit(500),
    supabase.from('factures').select('numero, nom_client, description, montant_total, montant_paye, statut, created_at').in('statut', ['envoye', 'partiel']).order('created_at').limit(500),
  ])

  // ── Synthèse
  const t = fin.total
  const synthese = { ca: t.ca, encaisse: t.encaisse, reste: t.reste, depenses: null, autresRecettes: null, resultat: null,
    evolution: { ca: variation(t.ca, finPrev.total.ca), encaisse: variation(t.encaisse, finPrev.total.encaisse), depenses: null } }
  if (gestion && treso && !treso.erreur) {
    synthese.depenses = treso.depenses
    synthese.autresRecettes = treso.recettes
    synthese.resultat = t.encaisse + treso.recettes - treso.depenses
    synthese.evolution.depenses = tresoPrev && !tresoPrev.erreur ? variation(treso.depenses, tresoPrev.depenses) : null
  }

  // ── Activités
  const activites = SOURCES.map(src => {
    const l = fin.parSource[src.cle]
    return { label: src.label, ca: l.ca, encaisse: l.encaisse, reste: l.reste, nb: l.nb, pct: t.ca ? Math.round((l.ca / t.ca) * 100) : 0 }
  })

  // ── Hébergement (nuitées chevauchant la période)
  const nomVilla = Object.fromEntries((duplexes.data || []).map(d => [d.code, d.nom || d.code]))
  const nomChambre = Object.fromEntries((chambres.data || []).map(c => [c.id, c.nom]))
  const sejours = (resv.data || []).filter(r => STATUTS_SEJOUR.includes(r.statut) && r.type !== 'renseignement')
  const parUnite = {}
  let nuitsVillas = 0, nuitsChambres = 0, nbSejours = 0, nuitsSejours = 0
  sejours.forEach(r => {
    const a = utc(r.date_arrivee), d = utc(r.date_depart)
    const nuits = Math.max(0, nbJours(Math.max(a, utc(dDebut)), Math.min(d, utc(dFin))))
    const estChambre = !!r.chambre_id
    const nom = estChambre ? (nomChambre[r.chambre_id] || 'Chambre') : (nomVilla[r.duplex_id] || r.duplex_id || '—')
    parUnite[nom] = parUnite[nom] || { nom, sejours: 0, nuitees: 0 }
    parUnite[nom].nuitees += nuits
    if (estChambre) nuitsChambres += nuits; else nuitsVillas += nuits
    if (a >= utc(dDebut) && a < utc(dFin)) { nbSejours++; nuitsSejours += Math.max(0, nbJours(a, d)); parUnite[nom].sejours++ }
  })
  const nbVillas = (duplexes.data || []).length, nbChambres = (chambres.data || []).length
  const taux = (nuits, unites) => (unites > 0 ? Math.min(100, Math.round((nuits / (unites * jours)) * 100)) : null)
  const hebergement = {
    nbSejours, nuitees: nuitsVillas + nuitsChambres,
    dureeMoyenne: nbSejours ? Math.round((nuitsSejours / nbSejours) * 10) / 10 : null,
    tauxVillas: taux(nuitsVillas, nbVillas), tauxChambres: taux(nuitsChambres, nbChambres), nbVillas, nbChambres,
    parUnite: Object.values(parUnite).sort((a, b) => b.nuitees - a.nuitees),
  }

  // ── Restaurant : articles les plus vendus
  const articles = {}
  ;(cmd.data || []).filter(c => c.statut !== 'annulee').forEach(c => {
    ;(Array.isArray(c.lignes) ? c.lignes : []).forEach(l => {
      const nom = String(l.nom || '').trim(); if (!nom) return
      const cle = nom.toLowerCase()
      articles[cle] = articles[cle] || { nom, qte: 0, montant: 0 }
      articles[cle].qte += num(l.qte); articles[cle].montant += num(l.qte) * num(l.prix)
    })
  })
  const rl = fin.parSource.restaurant
  const restaurant = { nbCommandes: rl.nb, ca: rl.ca, panierMoyen: rl.nb ? Math.round(rl.ca / rl.nb) : 0,
    top: Object.values(articles).sort((a, b) => b.montant - a.montant).slice(0, 8) }

  // ── Événements
  const evenements = (evt.data || []).filter(e => e.statut !== 'annule').map(e => ({
    date: e.date_evenement, client: e.nom_client, type: e.type_evenement, statut: e.statut,
    devis: num(e.montant_devis), acompte: num(e.acompte), reste: Math.max(0, num(e.montant_devis) - num(e.acompte)),
  }))

  // ── Commissions des démarcheurs (réservations arrivées dans la période)
  const arriveesPeriode = (resv.data || []).filter(r => r.statut !== 'annule' && r.demarcheur_id && r.date_arrivee >= dDebut && r.date_arrivee < dFin)
  const comTotal = arriveesPeriode.reduce((s, r) => s + num(r.commission_montant), 0)
  const comVersees = arriveesPeriode.filter(r => r.commission_statut === 'payee').reduce((s, r) => s + num(r.commission_montant), 0)
  const commissions = { nb: arriveesPeriode.length, total: comTotal, versees: comVersees, dues: comTotal - comVersees }

  // ── Factures à encaisser (toutes périodes confondues)
  const creancesToutes = (impayes.data || []).map(f => ({
    numero: f.numero, client: f.nom_client, description: f.description || '', statut: f.statut,
    total: num(f.montant_total), paye: num(f.montant_paye), reste: Math.max(0, num(f.montant_total) - num(f.montant_paye)),
  })).filter(f => f.reste > 0).sort((a, b) => b.reste - a.reste)
  const creances = { nb: creancesToutes.length, total: creancesToutes.reduce((s, f) => s + f.reste, 0), lignes: creancesToutes.slice(0, 15) }

  const stock = await chargerStock(supabase, dDebut, dFin)

  return {
    meta: {
      debut: dDebut, fin: ymd(new Date(finEx.getFullYear(), finEx.getMonth(), finEx.getDate() - 1)), jours,
      precedente: { debut: ymd(prev.debut), fin: ymd(new Date(prev.fin.getFullYear(), prev.fin.getMonth(), prev.fin.getDate() - 1)) },
      genereLe: new Date().toISOString(), notes: notes || '',
    },
    avertissement: fin.erreur || null,
    gestion, synthese, activites, hebergement, restaurant, evenements,
    depenses: gestion && treso && !treso.erreur ? { total: treso.depenses, nb: treso.nbDepenses, parCategorie: treso.parCategorie } : null,
    commissions, creances, stock,
  }
}


// ── Stock : état à la fin de la période (produits à ajouter) + écarts constatés à l'inventaire
async function chargerStock(supabase, dDebut, dFin) {
  try {
    const [pr, mv, inv] = await Promise.all([
      supabase.from('stock_produits').select('id, nom, categorie, seuil_alerte, sans_stock, actif, ordre').eq('actif', true).order('ordre').limit(1000),
      supabase.from('stock_mouvements').select('produit_id, type, quantite').lt('date', dFin).limit(50000),
      supabase.from('stock_inventaires').select('id, date, categorie').gte('date', dDebut).lt('date', dFin).order('date').limit(200),
    ])
    if (pr.error || mv.error) return null
    const niveau = {}
    ;(mv.data || []).forEach(m => { niveau[m.produit_id] = (niveau[m.produit_id] || 0) + (m.type === 'entree' || m.type === 'ajustement' ? m.quantite : -m.quantite) })
    const produits = (pr.data || []).filter(p => !p.sans_stock).map(p => {
      const stock = Math.round((niveau[p.id] || 0) * 100) / 100, seuil = num(p.seuil_alerte)
      return { nom: p.nom, categorie: p.categorie, stock, seuil, aAjouter: stock <= 0 || (seuil > 0 && stock <= seuil) }
    })
    let ecarts = []
    const ids = (inv.data || []).map(i => i.id)
    if (ids.length) {
      const dateInv = Object.fromEntries((inv.data || []).map(i => [i.id, i.date]))
      const l = await supabase.from('stock_inventaire_lignes').select('inventaire_id, produit_nom, theorique, compte, ecart, prix_unitaire').in('inventaire_id', ids).limit(5000)
      ecarts = (l.data || []).filter(x => num(x.ecart) !== 0).map(x => ({
        date: dateInv[x.inventaire_id], nom: x.produit_nom, theorique: num(x.theorique), compte: num(x.compte), ecart: num(x.ecart), valeur: num(x.ecart) * num(x.prix_unitaire),
      })).sort((a, b) => a.valeur - b.valeur)
    }
    return {
      nbProduits: produits.length,
      aAjouter: produits.filter(p => p.aAjouter),
      ok: produits.filter(p => !p.aAjouter).length,
      ecarts: ecarts.slice(0, 30), nbEcarts: ecarts.length, valeurEcarts: ecarts.reduce((s, e) => s + e.valeur, 0),
      inventaires: (inv.data || []).length,
    }
  } catch { return null }
}

const f = (n) => `${String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`
const evo = (v) => (v == null ? '' : ` (${v > 0 ? '+' : ''}${v} % vs période précédente)`)

// Résumé texte à coller dans WhatsApp / un e-mail
export function resumeTexte(r) {
  const L = []
  L.push(`*Les Résidences H2O — Point du ${fmtDate(r.meta.debut)} au ${fmtDate(r.meta.fin)}*`, '')
  L.push(`Chiffre d'affaires : ${f(r.synthese.ca)}${evo(r.synthese.evolution.ca)}`)
  L.push(`Encaissé : ${f(r.synthese.encaisse)}${evo(r.synthese.evolution.encaisse)}`)
  L.push(`Reste à encaisser sur la période : ${f(r.synthese.reste)}`)
  if (r.synthese.depenses != null) {
    L.push(`Dépenses : ${f(r.synthese.depenses)}${evo(r.synthese.evolution.depenses)}`)
    L.push(`Résultat de la période : ${f(r.synthese.resultat)}`)
  }
  L.push('', '*Par activité*')
  r.activites.filter(a => a.ca > 0 || a.nb > 0).forEach(a => L.push(`• ${a.label} : ${f(a.ca)} (${a.pct} %), encaissé ${f(a.encaisse)}`))
  const h = r.hebergement
  L.push('', '*Hébergement*', `${h.nbSejours} séjour(s), ${h.nuitees} nuitée(s)${h.tauxVillas != null ? `, occupation des villas ${h.tauxVillas} %` : ''}${h.tauxChambres != null && h.nbChambres ? `, chambres ${h.tauxChambres} %` : ''}`)
  if (r.evenements.length) L.push('', `*Événements* : ${r.evenements.length}`, ...r.evenements.map(e => `• ${fmtDate(e.date)} — ${e.client} : devis ${f(e.devis)}, reçu ${f(e.acompte)}`))
  if (r.depenses?.parCategorie?.length) L.push('', '*Principales dépenses*', ...r.depenses.parCategorie.slice(0, 5).map(([c, m]) => `• ${c} : ${f(m)}`))
  if (r.stock?.aAjouter?.length) L.push('', '*Stock à réapprovisionner*', ...r.stock.aAjouter.map(p => `• ${p.nom} : ${p.stock} en stock — à ajouter`))
  if (r.stock?.nbEcarts) L.push('', `*Écarts d'inventaire* : ${r.stock.nbEcarts} produit(s), ${f(r.stock.valeurEcarts)}`, ...r.stock.ecarts.slice(0, 10).map(e => `• ${e.nom} : compté ${e.compte} / théorique ${e.theorique}`))
  if (r.creances.nb) L.push('', `*Factures à encaisser* : ${f(r.creances.total)} (${r.creances.nb} facture(s))`)
  if (r.meta.notes) L.push('', '*Remarques*', r.meta.notes)
  return L.join('\n')
}
