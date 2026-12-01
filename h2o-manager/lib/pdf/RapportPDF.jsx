/**
 * Fiche de point (rapport de période) — Les Résidences H2O
 * Utilisé UNIQUEMENT côté serveur (API route) — ne jamais importer dans un Client Component.
 */
import { Document, Page, View, Text, StyleSheet, Image } from '@react-pdf/renderer'

const C = {
  teal: '#0C3A3D', or: '#D98A3A', creme: '#F7F4EE', bois: '#8A6B46', bordure: '#E2DACB',
  texte: '#1F2A2B', texte2: '#4A5557', succes: '#2F7A52', alerte: '#A3442E', blanc: '#FFFFFF',
}

const n = (v) => Number(v) || 0
const fcfa = (v) => `${String(Math.round(n(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`
const date = (d) => { const [y, m, j] = String(d).slice(0, 10).split('-'); return `${j}/${m}/${y}` }
const TYPES_EVT = { mariage: 'Mariage', anniversaire: 'Anniversaire', bapteme: 'Baptême', seminaire: 'Séminaire', fete_privee: 'Fête privée', autre: 'Autre' }
const evo = (v) => (v == null ? null : `${v > 0 ? '+' : ''}${v} %`)

const s = StyleSheet.create({
  page: { fontFamily: 'Helvetica', fontSize: 9, color: C.texte, paddingTop: 36, paddingBottom: 56, paddingHorizontal: 36, backgroundColor: C.blanc },
  entete: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12, borderBottomWidth: 2, borderBottomColor: C.or, marginBottom: 14 },
  logo: { width: 120, height: 38, objectFit: 'contain' },
  nomEts: { fontSize: 15, fontFamily: 'Helvetica-Bold', color: C.teal },
  sousNom: { fontSize: 8, color: C.bois, marginTop: 2 },
  titre: { fontSize: 13, fontFamily: 'Helvetica-Bold', color: C.teal, textAlign: 'right' },
  periode: { fontSize: 10, color: C.texte2, textAlign: 'right', marginTop: 3 },
  genere: { fontSize: 7.5, color: C.bois, textAlign: 'right', marginTop: 2 },
  h2: { fontSize: 10.5, fontFamily: 'Helvetica-Bold', color: C.teal, marginTop: 14, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.8 },
  kpis: { flexDirection: 'row', gap: 8 },
  kpi: { flex: 1, backgroundColor: C.creme, borderRadius: 5, padding: 9, borderLeftWidth: 3, borderLeftColor: C.or },
  kpiLabel: { fontSize: 7, color: C.bois, textTransform: 'uppercase', letterSpacing: 0.6 },
  kpiVal: { fontSize: 12.5, fontFamily: 'Helvetica-Bold', color: C.teal, marginTop: 3 },
  kpiSub: { fontSize: 7.5, color: C.texte2, marginTop: 2 },
  tHead: { flexDirection: 'row', backgroundColor: C.teal, paddingVertical: 4, paddingHorizontal: 6 },
  tHeadTxt: { color: C.blanc, fontSize: 7.5, fontFamily: 'Helvetica-Bold', textTransform: 'uppercase' },
  tRow: { flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 6, borderBottomWidth: 0.5, borderBottomColor: C.bordure },
  tTotal: { flexDirection: 'row', paddingVertical: 5, paddingHorizontal: 6, backgroundColor: C.creme, borderTopWidth: 1, borderTopColor: C.teal },
  bold: { fontFamily: 'Helvetica-Bold' },
  muted: { color: C.texte2 },
  note: { fontSize: 7.5, color: C.bois, marginTop: 4 },
  box: { backgroundColor: C.creme, borderRadius: 5, padding: 10, marginTop: 4 },
  pied: { position: 'absolute', bottom: 22, left: 36, right: 36, borderTopWidth: 0.5, borderTopColor: C.bordure, paddingTop: 5, flexDirection: 'row', justifyContent: 'space-between' },
  piedTxt: { fontSize: 6.8, color: C.bois },
})

function Tableau({ colonnes, lignes, total }) {
  const cell = (c, v, st) => <Text key={c.cle} style={[{ width: `${c.w}%`, textAlign: c.droite ? 'right' : 'left' }, ...(st || [])]}>{v}</Text>
  return (
    <View>
      <View wrap={false}>
        <View style={s.tHead}>{colonnes.map(c => <Text key={c.cle} style={[s.tHeadTxt, { width: `${c.w}%`, textAlign: c.droite ? 'right' : 'left' }]}>{c.titre}</Text>)}</View>
        {lignes[0] && <View style={s.tRow}>{colonnes.map(c => cell(c, lignes[0][c.cle] ?? '', c.gras ? [s.bold] : null))}</View>}
      </View>
      {lignes.slice(1).map((l, i) => <View key={i} style={s.tRow} wrap={false}>{colonnes.map(c => cell(c, l[c.cle] ?? '', c.gras ? [s.bold] : null))}</View>)}
      {total && <View style={s.tTotal} wrap={false}>{colonnes.map(c => cell(c, total[c.cle] ?? '', [s.bold]))}</View>}
    </View>
  )
}

function Kpi({ label, valeur, sous, couleur }) {
  return (
    <View style={s.kpi}>
      <Text style={s.kpiLabel}>{label}</Text>
      <Text style={[s.kpiVal, couleur ? { color: couleur } : null]}>{valeur}</Text>
      {sous ? <Text style={s.kpiSub}>{sous}</Text> : null}
    </View>
  )
}

export function RapportPDF({ rapport: r, logo, entreprise }) {
  const sy = r.synthese
  const sousEvo = (v) => (evo(v) ? `${evo(v)} vs période précédente` : 'Pas de comparaison')
  const h = r.hebergement
  return (
    <Document title={`Point de gestion ${date(r.meta.debut)} – ${date(r.meta.fin)}`} author="MonWe Infinity LLC">
      <Page size="A4" style={s.page}>
        <View style={s.entete} fixed>
          <View>
            {logo ? <Image src={logo} style={s.logo} /> : <Text style={s.nomEts}>Les Résidences H2O</Text>}
            <Text style={s.sousNom}>Modeste Beach · Grand-Bassam</Text>
          </View>
          <View>
            <Text style={s.titre}>Fiche de point de gestion</Text>
            <Text style={s.periode}>Du {date(r.meta.debut)} au {date(r.meta.fin)} ({r.meta.jours} jour{r.meta.jours > 1 ? 's' : ''})</Text>
            <Text style={s.genere}>Édité le {date(r.meta.genereLe)}</Text>
          </View>
        </View>

        <Text style={[s.h2, { marginTop: 0 }]}>Synthèse</Text>
        <View style={s.kpis} wrap={false}>
          <Kpi label="Chiffre d'affaires" valeur={fcfa(sy.ca)} sous={sousEvo(sy.evolution.ca)} />
          <Kpi label="Encaissé" valeur={fcfa(sy.encaisse)} sous={sousEvo(sy.evolution.encaisse)} couleur={C.succes} />
          <Kpi label="Reste à encaisser" valeur={fcfa(sy.reste)} sous="sur la période" couleur={sy.reste > 0 ? C.alerte : C.teal} />
        </View>
        {sy.depenses != null && (
          <View style={[s.kpis, { marginTop: 8 }]} wrap={false}>
            <Kpi label="Dépenses" valeur={fcfa(sy.depenses)} sous={sousEvo(sy.evolution.depenses)} couleur={C.alerte} />
            <Kpi label="Autres recettes" valeur={fcfa(sy.autresRecettes)} sous="hors activités ci-dessous" />
            <Kpi label="Résultat de la période" valeur={fcfa(sy.resultat)} sous="encaissé + autres recettes − dépenses" couleur={sy.resultat >= 0 ? C.succes : C.alerte} />
          </View>
        )}

        <Text style={s.h2} minPresenceAhead={70}>Chiffre d'affaires par activité</Text>
        <Tableau
          colonnes={[{ cle: 'label', titre: 'Activité', w: 30, gras: true }, { cle: 'nb', titre: 'Nb', w: 8, droite: true }, { cle: 'ca', titre: "Chiffre d'aff.", w: 22, droite: true }, { cle: 'part', titre: 'Part', w: 8, droite: true }, { cle: 'enc', titre: 'Encaissé', w: 18, droite: true }, { cle: 'reste', titre: 'Reste', w: 14, droite: true }]}
          lignes={r.activites.map(a => ({ label: a.label, nb: a.nb, ca: fcfa(a.ca), part: `${a.pct} %`, enc: fcfa(a.encaisse), reste: fcfa(a.reste) }))}
          total={{ label: 'TOTAL', nb: r.activites.reduce((t, a) => t + a.nb, 0), ca: fcfa(sy.ca), part: '100 %', enc: fcfa(sy.encaisse), reste: fcfa(sy.reste) }}
        />
        <Text style={s.note}>Hébergement et événements sont comptés à la date d'arrivée / de l'événement ; restaurant et boutique à la date de la commande / vente.</Text>

        <Text style={s.h2} minPresenceAhead={70}>Hébergement</Text>
        <View style={s.kpis} wrap={false}>
          <Kpi label="Séjours" valeur={String(h.nbSejours)} sous={h.dureeMoyenne != null ? `durée moyenne ${h.dureeMoyenne} nuits` : ''} />
          <Kpi label="Nuitées" valeur={String(h.nuitees)} sous="nuits vendues sur la période" />
          <Kpi label="Occupation villas" valeur={h.tauxVillas != null ? `${h.tauxVillas} %` : '—'} sous={`${h.nbVillas} villa(s)`} />
          {h.nbChambres > 0 && <Kpi label="Occupation chambres" valeur={h.tauxChambres != null ? `${h.tauxChambres} %` : '—'} sous={`${h.nbChambres} chambre(s)`} />}
        </View>
        {h.parUnite.length > 0 && (
          <View style={{ marginTop: 8 }}>
            <Tableau colonnes={[{ cle: 'nom', titre: 'Logement', w: 50, gras: true }, { cle: 'sejours', titre: 'Séjours', w: 25, droite: true }, { cle: 'nuitees', titre: 'Nuitées', w: 25, droite: true }]} lignes={h.parUnite} />
          </View>
        )}

        <Text style={s.h2} minPresenceAhead={70}>Restaurant & Bar</Text>
        <View style={s.kpis} wrap={false}>
          <Kpi label="Commandes" valeur={String(r.restaurant.nbCommandes)} />
          <Kpi label="Chiffre d'affaires" valeur={fcfa(r.restaurant.ca)} />
          <Kpi label="Panier moyen" valeur={fcfa(r.restaurant.panierMoyen)} />
        </View>
        {r.restaurant.top.length > 0 && (
          <View style={{ marginTop: 8 }}>
            <Tableau colonnes={[{ cle: 'nom', titre: 'Articles les plus vendus', w: 55, gras: true }, { cle: 'qte', titre: 'Quantité', w: 15, droite: true }, { cle: 'montant', titre: 'Montant', w: 30, droite: true }]}
              lignes={r.restaurant.top.map(a => ({ nom: a.nom, qte: a.qte, montant: fcfa(a.montant) }))} />
          </View>
        )}

        {r.evenements.length > 0 && (<>
          <Text style={s.h2} minPresenceAhead={70}>Événements ({r.evenements.length})</Text>
          <Tableau colonnes={[{ cle: 'date', titre: 'Date', w: 13 }, { cle: 'client', titre: 'Client', w: 27, gras: true }, { cle: 'type', titre: 'Type', w: 16 }, { cle: 'devis', titre: 'Devis', w: 16, droite: true }, { cle: 'acompte', titre: 'Reçu', w: 15, droite: true }, { cle: 'reste', titre: 'Reste', w: 13, droite: true }]}
            lignes={r.evenements.map(e => ({ date: date(e.date), client: e.client, type: TYPES_EVT[e.type] || e.type, devis: fcfa(e.devis), acompte: fcfa(e.acompte), reste: fcfa(e.reste) }))}
            total={{ client: 'TOTAL', devis: fcfa(r.evenements.reduce((t, e) => t + e.devis, 0)), acompte: fcfa(r.evenements.reduce((t, e) => t + e.acompte, 0)), reste: fcfa(r.evenements.reduce((t, e) => t + e.reste, 0)) }} />
        </>)}

        {r.depenses && (<>
          <Text style={s.h2} minPresenceAhead={70}>Dépenses par catégorie</Text>
          {r.depenses.parCategorie.length === 0 ? <Text style={s.muted}>Aucune dépense enregistrée sur la période.</Text> : (
            <Tableau colonnes={[{ cle: 'cat', titre: 'Catégorie', w: 55, gras: true }, { cle: 'part', titre: 'Part', w: 15, droite: true }, { cle: 'montant', titre: 'Montant', w: 30, droite: true }]}
              lignes={r.depenses.parCategorie.map(([c, m]) => ({ cat: c, part: r.depenses.total ? `${Math.round((m / r.depenses.total) * 100)} %` : '', montant: fcfa(m) }))}
              total={{ cat: `TOTAL (${r.depenses.nb} dépense${r.depenses.nb > 1 ? 's' : ''})`, part: '', montant: fcfa(r.depenses.total) }} />
          )}
        </>)}

        {r.commissions.nb > 0 && (<>
          <Text style={s.h2} minPresenceAhead={70}>Commissions démarcheurs</Text>
          <View style={s.kpis} wrap={false}>
            <Kpi label="Réservations apportées" valeur={String(r.commissions.nb)} />
            <Kpi label="Commissions" valeur={fcfa(r.commissions.total)} />
            <Kpi label="Déjà versées" valeur={fcfa(r.commissions.versees)} couleur={C.succes} />
            <Kpi label="Restant à payer" valeur={fcfa(r.commissions.dues)} couleur={r.commissions.dues > 0 ? C.alerte : C.teal} />
          </View>
        </>)}

        {r.stock && r.stock.aAjouter.length > 0 && (<>
          <Text style={s.h2} minPresenceAhead={70}>Stock à réapprovisionner ({r.stock.aAjouter.length})</Text>
          <Tableau colonnes={[{ cle: 'nom', titre: 'Produit', w: 50, gras: true }, { cle: 'stock', titre: 'En stock', w: 18, droite: true }, { cle: 'seuil', titre: 'Seuil', w: 14, droite: true }, { cle: 'statut', titre: 'Statut', w: 18, droite: true }]}
            lignes={r.stock.aAjouter.map(p => ({ nom: p.nom, stock: p.stock, seuil: p.seuil || '—', statut: 'À ajouter' }))} />
          <Text style={s.note}>État du stock au {date(r.meta.fin)} ; {r.stock.ok} produit(s) en quantité suffisante.</Text>
        </>)}

        {r.stock && r.stock.nbEcarts > 0 && (<>
          <Text style={s.h2} minPresenceAhead={70}>Écarts d'inventaire ({r.stock.nbEcarts}) — {fcfa(r.stock.valeurEcarts)}</Text>
          <Tableau colonnes={[{ cle: 'nom', titre: 'Produit', w: 46, gras: true }, { cle: 'compte', titre: 'Compté', w: 14, droite: true }, { cle: 'theo', titre: 'Théorique', w: 16, droite: true }, { cle: 'ecart', titre: 'Écart', w: 24, droite: true }]}
            lignes={r.stock.ecarts.map(e => ({ nom: e.nom, compte: e.compte, theo: e.theorique, ecart: `${e.ecart > 0 ? '+' : ''}${e.ecart}` }))} />
        </>)}

        {r.creances.nb > 0 && (<>
          <Text style={s.h2} minPresenceAhead={70}>Factures à encaisser ({r.creances.nb}) — {fcfa(r.creances.total)}</Text>
          <Tableau colonnes={[{ cle: 'numero', titre: 'N°', w: 15 }, { cle: 'client', titre: 'Client', w: 30, gras: true }, { cle: 'total', titre: 'Montant', w: 18, droite: true }, { cle: 'paye', titre: 'Payé', w: 18, droite: true }, { cle: 'reste', titre: 'Reste', w: 19, droite: true }]}
            lignes={r.creances.lignes.map(f => ({ numero: f.numero || '—', client: f.client, total: fcfa(f.total), paye: fcfa(f.paye), reste: fcfa(f.reste) }))} />
          {r.creances.nb > r.creances.lignes.length && <Text style={s.note}>Les {r.creances.lignes.length} plus importantes sont listées. Toutes périodes confondues.</Text>}
        </>)}

        {r.meta.notes ? (<>
          <Text style={s.h2} minPresenceAhead={70}>Remarques de la gérante</Text>
          <View style={s.box}><Text style={{ lineHeight: 1.4 }}>{r.meta.notes}</Text></View>
        </>) : null}

        <View style={s.pied} fixed>
          <Text style={s.piedTxt}>{entreprise?.nom || 'MonWe Infinity LLC'} — société immatriculée dans l'État du Nouveau-Mexique (États-Unis), n° 3213688 · Bingerville, Abidjan, Côte d'Ivoire</Text>
          <Text style={s.piedTxt} render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}
