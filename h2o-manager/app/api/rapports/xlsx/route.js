import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'

const TYPES_EVT = { mariage: 'Mariage', anniversaire: 'Anniversaire', bapteme: 'Baptême', seminaire: 'Séminaire', fete_privee: 'Fête privée', autre: 'Autre' }
const date = (d) => { const [y, m, j] = String(d).slice(0, 10).split('-'); return `${j}/${m}/${y}` }
const VERT = 'FF0C3A3D'

/** POST /api/rapports/xlsx — reçoit le rapport calculé par le client et génère un classeur Excel (une feuille par rubrique). */
export async function POST(req) {
  try {
    const { rapport: r } = await req.json()
    if (!r?.meta || !r?.synthese) return NextResponse.json({ error: 'Données manquantes' }, { status: 400 })

    const wb = new ExcelJS.Workbook()
    wb.creator = 'MonWe Infinity LLC'
    wb.created = new Date()

    const feuille = (nom, titre, colonnes, lignes, { total, montants = [] } = {}) => {
      const ws = wb.addWorksheet(nom)
      ws.addRow([`Les Résidences H2O — ${titre}`]).font = { bold: true, size: 13, color: { argb: VERT } }
      ws.addRow([`Période du ${date(r.meta.debut)} au ${date(r.meta.fin)}`]).font = { italic: true, color: { argb: 'FF8A6B46' } }
      ws.addRow([])
      const entete = ws.addRow(colonnes.map(c => c.titre))
      entete.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERT } } })
      lignes.forEach(l => ws.addRow(colonnes.map(c => l[c.cle] ?? '')))
      if (total) { const t = ws.addRow(colonnes.map(c => total[c.cle] ?? '')); t.font = { bold: true }; t.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F4EE' } } }) }
      colonnes.forEach((c, i) => {
        ws.getColumn(i + 1).width = c.largeur || 18
        if (montants.includes(c.cle)) ws.getColumn(i + 1).numFmt = '#,##0'
      })
      ws.views = [{ state: 'frozen', ySplit: 4 }]
      return ws
    }

    const sy = r.synthese
    const lignesSynthese = [
      { indicateur: "Chiffre d'affaires", valeur: sy.ca, evolution: sy.evolution.ca == null ? '' : `${sy.evolution.ca > 0 ? '+' : ''}${sy.evolution.ca} %` },
      { indicateur: 'Encaissé', valeur: sy.encaisse, evolution: sy.evolution.encaisse == null ? '' : `${sy.evolution.encaisse > 0 ? '+' : ''}${sy.evolution.encaisse} %` },
      { indicateur: 'Reste à encaisser (période)', valeur: sy.reste, evolution: '' },
    ]
    if (sy.depenses != null) lignesSynthese.push(
      { indicateur: 'Dépenses', valeur: sy.depenses, evolution: sy.evolution.depenses == null ? '' : `${sy.evolution.depenses > 0 ? '+' : ''}${sy.evolution.depenses} %` },
      { indicateur: 'Autres recettes', valeur: sy.autresRecettes, evolution: '' },
      { indicateur: 'Résultat de la période', valeur: sy.resultat, evolution: '' })
    lignesSynthese.push({ indicateur: 'Factures à encaisser (toutes périodes)', valeur: r.creances.total, evolution: '' })
    const wsS = feuille('Synthèse', 'Fiche de point de gestion', [{ cle: 'indicateur', titre: 'Indicateur', largeur: 42 }, { cle: 'valeur', titre: 'Montant (FCFA)', largeur: 20 }, { cle: 'evolution', titre: 'vs période précédente', largeur: 24 }], lignesSynthese, { montants: ['valeur'] })
    if (r.meta.notes) { wsS.addRow([]); wsS.addRow(['Remarques de la gérante']).font = { bold: true }; wsS.addRow([r.meta.notes]) }

    feuille('Activités', "Chiffre d'affaires par activité",
      [{ cle: 'label', titre: 'Activité', largeur: 28 }, { cle: 'nb', titre: 'Nombre', largeur: 10 }, { cle: 'ca', titre: "Chiffre d'affaires", largeur: 20 }, { cle: 'pct', titre: 'Part (%)', largeur: 10 }, { cle: 'encaisse', titre: 'Encaissé', largeur: 18 }, { cle: 'reste', titre: 'Reste', largeur: 16 }],
      r.activites, { montants: ['ca', 'encaisse', 'reste'], total: { label: 'TOTAL', nb: r.activites.reduce((t, a) => t + a.nb, 0), ca: sy.ca, pct: 100, encaisse: sy.encaisse, reste: sy.reste } })

    feuille('Hébergement', 'Hébergement',
      [{ cle: 'nom', titre: 'Logement', largeur: 30 }, { cle: 'sejours', titre: 'Séjours', largeur: 12 }, { cle: 'nuitees', titre: 'Nuitées', largeur: 12 }],
      r.hebergement.parUnite, { total: { nom: `TOTAL — occupation villas ${r.hebergement.tauxVillas ?? '—'} %`, sejours: r.hebergement.nbSejours, nuitees: r.hebergement.nuitees } })

    feuille('Restaurant', 'Restaurant & Bar — articles vendus',
      [{ cle: 'nom', titre: 'Article', largeur: 34 }, { cle: 'qte', titre: 'Quantité', largeur: 12 }, { cle: 'montant', titre: 'Montant (FCFA)', largeur: 18 }],
      r.restaurant.top, { montants: ['montant'], total: { nom: `${r.restaurant.nbCommandes} commande(s) — panier moyen ${r.restaurant.panierMoyen} FCFA`, montant: r.restaurant.ca } })

    feuille('Événements', 'Événements',
      [{ cle: 'date', titre: 'Date', largeur: 14 }, { cle: 'client', titre: 'Client', largeur: 28 }, { cle: 'type', titre: 'Type', largeur: 16 }, { cle: 'devis', titre: 'Devis', largeur: 16 }, { cle: 'acompte', titre: 'Reçu', largeur: 16 }, { cle: 'reste', titre: 'Reste', largeur: 16 }],
      r.evenements.map(e => ({ ...e, date: date(e.date), type: TYPES_EVT[e.type] || e.type })), { montants: ['devis', 'acompte', 'reste'] })

    if (r.depenses) feuille('Dépenses', 'Dépenses par catégorie',
      [{ cle: 'cat', titre: 'Catégorie', largeur: 32 }, { cle: 'montant', titre: 'Montant (FCFA)', largeur: 18 }],
      r.depenses.parCategorie.map(([cat, montant]) => ({ cat, montant })), { montants: ['montant'], total: { cat: `TOTAL (${r.depenses.nb} dépense(s))`, montant: r.depenses.total } })

    if (r.stock?.aAjouter?.length) feuille('Stock à ajouter', 'Stock à réapprovisionner',
      [{ cle: 'nom', titre: 'Produit', largeur: 32 }, { cle: 'stock', titre: 'En stock', largeur: 12 }, { cle: 'seuil', titre: 'Seuil', largeur: 12 }, { cle: 'statut', titre: 'Statut', largeur: 14 }],
      r.stock.aAjouter.map(p => ({ ...p, seuil: p.seuil || '', statut: 'À ajouter' })))
    if (r.stock?.ecarts?.length) feuille('Écarts inventaire', "Écarts d'inventaire",
      [{ cle: 'date', titre: 'Date', largeur: 14 }, { cle: 'nom', titre: 'Produit', largeur: 32 }, { cle: 'compte', titre: 'Compté', largeur: 12 }, { cle: 'theorique', titre: 'Théorique', largeur: 12 }, { cle: 'ecart', titre: 'Écart', largeur: 10 }, { cle: 'valeur', titre: 'Valeur (FCFA)', largeur: 16 }],
      r.stock.ecarts.map(e => ({ ...e, date: date(e.date) })), { montants: ['valeur'] })

    feuille('À encaisser', 'Factures à encaisser (toutes périodes)',
      [{ cle: 'numero', titre: 'N°', largeur: 16 }, { cle: 'client', titre: 'Client', largeur: 28 }, { cle: 'total', titre: 'Montant', largeur: 16 }, { cle: 'paye', titre: 'Payé', largeur: 16 }, { cle: 'reste', titre: 'Reste', largeur: 16 }],
      r.creances.lignes, { montants: ['total', 'paye', 'reste'], total: { client: `TOTAL (${r.creances.nb} facture(s))`, reste: r.creances.total } })

    const buffer = await wb.xlsx.writeBuffer()
    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="point-gestion-${r.meta.debut}-${r.meta.fin}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    console.error('Rapport XLSX error:', err)
    return NextResponse.json({ error: "Erreur de génération Excel", detail: err.message }, { status: 500 })
  }
}
