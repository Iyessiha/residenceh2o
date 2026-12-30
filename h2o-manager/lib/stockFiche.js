// Fiche de stock d'un mois (début, entrées, sorties, pertes/écarts, reste) — même règles que la page Stock
const iso = (d) => d.toISOString().slice(0, 10)
export const bornesMois = (m) => {
  const [y, mo] = m.split('-').map(Number)
  return { du: iso(new Date(Date.UTC(y, mo - 1, 1))), au: iso(new Date(Date.UTC(y, mo, 0))), apres: iso(new Date(Date.UTC(y, mo, 1))) }
}
export const effetMouvement = (m) => (m.type === 'entree' || m.type === 'ajustement' ? m.quantite : -m.quantite)

export async function toutLire(construire) {
  const out = []
  for (let p = 0; p < 50; p++) {
    const { data, error } = await construire().range(p * 1000, p * 1000 + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function chargerStock(supabase) {
  const [produits, mouvements] = await Promise.all([
    toutLire(() => supabase.from('stock_produits').select('*').order('categorie').order('nom')),
    toutLire(() => supabase.from('stock_mouvements').select('id, produit_id, date, type, quantite, note').order('date')),
  ])
  return { produits, mouvements }
}

export function ficheDuMois(produits, mouvements, mois) {
  const { du, au } = bornesMois(mois)
  const l = {}
  produits.forEach(p => { l[p.id] = { debut: 0, entrees: 0, sorties: 0, pertes: 0 } })
  mouvements.forEach(m => {
    const x = l[m.produit_id]; if (!x) return
    if (m.date < du) x.debut += effetMouvement(m)
    else if (m.date <= au) {
      if (m.type === 'entree') x.entrees += m.quantite
      else if (m.type === 'sortie') x.sorties += m.quantite
      else if (m.type === 'perte') x.pertes += m.quantite
      else x.pertes -= m.quantite
    }
  })
  const lignes = produits.map(p => {
    const x = l[p.id]; const reste = x.debut + x.entrees - x.sorties - x.pertes
    return { nom: p.nom, categorie: p.categorie, sous_categorie: p.sous_categorie || null, sans_stock: !!p.sans_stock, prix: p.prix_unitaire || 0,
             debut: x.debut, entrees: x.entrees, sorties: x.sorties, pertes: x.pertes, reste, montant_vendu: x.sorties * (p.prix_unitaire || 0) }
  })
  const totaux = lignes.reduce((t, x) => ({ montant_vendu: t.montant_vendu + x.montant_vendu, valeur_stock: t.valeur_stock + (x.sans_stock ? 0 : Math.max(0, x.reste) * x.prix) }), { montant_vendu: 0, valeur_stock: 0 })
  return { mois, produits: lignes, totaux }
}
