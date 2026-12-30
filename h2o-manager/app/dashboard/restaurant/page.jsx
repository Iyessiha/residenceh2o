'use client'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import { formatFCFA } from '@/lib/utils'

// ── Constantes ────────────────────────────────────────────
const STATUTS = { en_cours: 'En cours', servie: 'Servie', payee: 'Payée', annulee: 'Annulée' }
const STATUT_COLORS = {
  en_cours: 'bg-yellow-100 text-yellow-800',
  servie:   'bg-blue-100 text-blue-700',
  payee:    'bg-green-100 text-green-800',
  annulee:  'bg-gray-100 text-gray-500',
}
const PAIEMENTS = { especes: 'Espèces', mobile_money: 'Mobile Money', carte: 'Carte', virement: 'Virement' }

const CATEGORIES = [
  { key: 'plat',     label: 'Plats',            emoji: '🍽️' },
  { key: 'entree',   label: 'Entrées',           emoji: '🥗' },
  { key: 'petit_dejeuner', label: 'Petit déjeuner', emoji: '☕' },
  { key: 'accompagnement', label: 'Accompagnements', emoji: '🍟' },
  { key: 'piscine',  label: 'Piscine (accès externe)', emoji: '🏊' },
  { key: 'dessert',  label: 'Desserts',          emoji: '🍮' },
  { key: 'vin',      label: 'Vins & Cocktails',  emoji: '🍷' },
  { key: 'jus',      label: 'Jus & Smoothies',   emoji: '🧃' },
  { key: 'boisson',  label: 'Boissons',          emoji: '🥤' },
  { key: 'autre',    label: 'Autre',             emoji: '📦' },
]
const CAT_MAP = Object.fromEntries(CATEGORIES.map(c => [c.key, c]))

const FOOD_CATS   = ['plat', 'entree', 'dessert', 'petit_dejeuner', 'accompagnement']
const DRINK_CATS  = ['vin', 'jus', 'boisson', 'autre']
const SECTIONS_MENU = [
  { key: 'food',   label: 'Restauration',   emoji: '🍽️', cats: FOOD_CATS },
  { key: 'drinks', label: 'Bar & Boissons', emoji: '🍹', cats: DRINK_CATS },
]

const EMPTY_LIGNE = { nom: '', qte: 1, prix: 0 }
const EMPTY_CMD = { nom_client: '', telephone: '', table_num: '', lignes: [{ ...EMPTY_LIGNE }], mode_paiement: 'especes', statut: 'en_cours', notes: '' }
const EMPTY_MENU = { nom: '', description: '', prix: '', categorie: 'plat', disponible: true, photo: '' }

// ── Éditeur de lignes de commande ─────────────────────────
// Recherche unique (menu + stock), ajout en un clic (un 2e clic augmente la quantité), quantités +/−
function LignesEditor({ lignes, menuItems, stockItems = [], onChange }) {
  const [recherche, setRecherche] = useState('')
  const [source, setSource] = useState('tout')   // tout | menu | stock

  const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const catalogue = [
    ...menuItems.filter(m => m.disponible).map(m => ({ cle: `m:${m.id}`, type: 'menu', nom: m.nom, prix: m.prix || 0, libelle: m.prix_libelle, groupe: CAT_MAP[m.categorie]?.label || 'Menu', ligne: { nom: m.nom, prix: m.prix || 0, menu_id: m.id } })),
    ...stockItems.map(p => ({ cle: `s:${p.id}`, type: 'stock', nom: p.nom, prix: p.prix_unitaire || 0, groupe: p.sous_categorie || 'Stock', ligne: { nom: p.nom, prix: p.prix_unitaire || 0, stock_id: p.id } })),
  ]
  const q = norm(recherche)
  const resultats = catalogue.filter(c => (source === 'tout' || c.type === source) && (!q || norm(c.nom).includes(q) || norm(c.groupe).includes(q)))

  const lignesUtiles = lignes.filter(l => l.nom || (parseInt(l.prix) || 0) > 0)
  const total = lignes.reduce((s, l) => s + (parseInt(l.qte) || 0) * (parseInt(l.prix) || 0), 0)
  const nbArticles = lignes.reduce((s, l) => s + (l.nom ? (parseInt(l.qte) || 0) : 0), 0)

  const update = (i, patch) => onChange(lignes.map((l, idx) => idx === i ? { ...l, ...patch } : l))
  const remove = (i) => { const r = lignes.filter((_, idx) => idx !== i); onChange(r.length ? r : [{ ...EMPTY_LIGNE }]) }
  const changerQte = (i, delta) => {
    const n = (parseInt(lignes[i].qte) || 0) + delta
    if (n <= 0) remove(i); else update(i, { qte: n })
  }
  function ajouter(c) {
    const cle = (l) => c.type === 'stock' ? l.stock_id === c.ligne.stock_id : l.menu_id === c.ligne.menu_id && !l.stock_id
    const idx = lignes.findIndex(cle)
    if (idx >= 0) { update(idx, { qte: (parseInt(lignes[idx].qte) || 0) + 1 }); return }
    onChange([...lignes.filter(l => l.nom || (parseInt(l.prix) || 0) > 0), { ...c.ligne, qte: 1 }])
  }
  const qteDe = (c) => {
    const l = lignes.find(l => c.type === 'stock' ? l.stock_id === c.ligne.stock_id : l.menu_id === c.ligne.menu_id && !l.stock_id)
    return l ? (parseInt(l.qte) || 0) : 0
  }

  return (
    <div>
      {/* Recherche dans le menu et le stock */}
      {catalogue.length > 0 && (
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-2">
            <input className="input" style={{ flex: 1, minWidth: 0 }} type="search" placeholder="🔍 Rechercher un plat, une boisson…" value={recherche} onChange={e => setRecherche(e.target.value)} />
            {stockItems.length > 0 && (
              <select className="input" style={{ width: 'auto', flexShrink: 0 }} value={source} onChange={e => setSource(e.target.value)} aria-label="Source">
                <option value="tout">Tout</option><option value="menu">Menu</option><option value="stock">Stock</option>
              </select>
            )}
          </div>
          <div className="rounded-xl p-2 max-h-44 overflow-y-auto" style={{ backgroundColor: 'var(--bg-2)' }}>
            {resultats.length === 0 ? (
              <p className="text-xs text-center py-3" style={{ color: 'var(--text-3)' }}>Aucun résultat. Utilisez « + Ligne libre » ci-dessous.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {resultats.slice(0, 60).map(c => {
                  const n = qteDe(c)
                  return (
                    <button key={c.cle} type="button" onClick={() => ajouter(c)}
                      className="text-xs px-2.5 py-1.5 rounded-lg border transition-opacity hover:opacity-70 text-left"
                      style={{ borderColor: n ? 'var(--primary)' : 'var(--border)', backgroundColor: n ? 'var(--primary)' : 'var(--bg)', color: n ? '#fff' : 'var(--text-2)' }}>
                      {n > 0 && <strong>{n}× </strong>}{c.nom}
                      <span style={{ opacity: 0.75 }}> · {c.libelle || (c.prix ? formatFCFA(c.prix) : '—')}</span>
                      {c.type === 'stock' && <span title="Déduit le stock" style={{ opacity: 0.75 }}> 📦</span>}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          {stockItems.length > 0 && <p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>📦 = produit suivi en stock : servi ou payé, il est déduit automatiquement.</p>}
        </div>
      )}

      {/* Ticket */}
      <label className="label">Détail de la commande</label>
      <div className="rounded-xl border overflow-hidden mb-2" style={{ borderColor: 'var(--border)' }}>
        {lignes.map((l, i) => {
          const sousTotal = (parseInt(l.qte) || 0) * (parseInt(l.prix) || 0)
          return (
            <div key={i} className="flex flex-wrap items-center gap-2 p-2 border-b last:border-b-0" style={{ borderColor: 'var(--border-2)' }}>
              <input className="input py-1.5 text-sm" style={{ flex: '1 1 140px', minWidth: 0 }} placeholder="Plat, boisson…" value={l.nom}
                onChange={e => update(i, { nom: e.target.value, stock_id: undefined, menu_id: undefined })} />
              <div className="flex items-center rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                <button type="button" onClick={() => changerQte(i, -1)} className="w-8 h-8 text-lg leading-none hover:opacity-60" aria-label="Moins">−</button>
                <input className="w-10 text-center text-sm bg-transparent outline-none" type="number" min="1" inputMode="numeric" value={l.qte} onChange={e => update(i, { qte: e.target.value })} />
                <button type="button" onClick={() => changerQte(i, 1)} className="w-8 h-8 text-lg leading-none hover:opacity-60" aria-label="Plus">+</button>
              </div>
              <input className="input py-1.5 text-sm text-right" style={{ width: 96, flexShrink: 0 }} type="number" min="0" inputMode="numeric" value={l.prix} onChange={e => update(i, { prix: e.target.value })} aria-label="Prix unitaire" />
              <span className="text-sm font-semibold text-right whitespace-nowrap" style={{ color: 'var(--text)', width: 96, flexShrink: 0 }}>{formatFCFA(sousTotal)}</span>
              <button type="button" onClick={() => remove(i)} className="w-7 h-8 text-sm hover:opacity-70" style={{ color: '#DC2626' }} aria-label="Retirer la ligne">✕</button>
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => onChange([...lignes, { ...EMPTY_LIGNE }])} className="text-xs font-semibold hover:opacity-70" style={{ color: 'var(--primary)' }}>+ Ligne libre</button>
        <span className="text-xs" style={{ color: 'var(--text-3)' }}>{nbArticles} article(s)</span>
      </div>
      <div className="flex items-center justify-between mt-3 p-3 rounded-xl" style={{ backgroundColor: 'var(--bg-2)' }}>
        <span className="text-sm font-semibold" style={{ color: 'var(--text-2)' }}>Total à payer</span>
        <span className="text-xl font-bold" style={{ color: 'var(--primary)' }}>{formatFCFA(total)}</span>
      </div>
    </div>
  )
}

// ── Page principale ───────────────────────────────────────
export default function Restaurant() {
  const searchParams = useSearchParams()
  const supabase = createClient()

  const [tab, setTab]             = useState('commandes')
  const [commandes, setCommandes] = useState([])
  const [menuItems, setMenuItems] = useState([])
  const [stockItems, setStockItems] = useState([])
  const [loading, setLoading]     = useState(true)
  const [filter, setFilter]           = useState('tous')
  const [catFilter, setCatFilter]     = useState('tous')
  const [sectionFilter, setSectionFilter] = useState('tous')

  // Commandes
  const [showFormCmd, setShowFormCmd] = useState(false)
  const [formCmd, setFormCmd]         = useState(EMPTY_CMD)
  const [editIdCmd, setEditIdCmd]     = useState(null)
  const [savingCmd, setSavingCmd]     = useState(false)
  const [factureLoading, setFactureLoading] = useState(null)
  const [apercu, setApercu] = useState(null)   // { facture, url } : facture ouverte en aperçu
  const iframeRef = useRef(null)

  // Menu
  const [showFormMenu, setShowFormMenu]   = useState(false)
  const [formMenu, setFormMenu]           = useState(EMPTY_MENU)
  const [editIdMenu, setEditIdMenu]       = useState(null)
  const [savingMenu, setSavingMenu]       = useState(false)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)

  const loadCommandes = useCallback(async () => {
    let q = supabase.from('commandes_restaurant').select('*').order('created_at', { ascending: false })
    if (filter !== 'tous') q = q.eq('statut', filter)
    const { data } = await q
    setCommandes(data || [])
  }, [filter])

  const loadMenu = useCallback(async () => {
    const { data } = await supabase.from('menu_restaurant').select('*').order('categorie').order('nom')
    setMenuItems(data || [])
    // Produits du module Stock (facultatif : ignoré si le module n'est pas installé)
    let { data: st, error: errSt } = await supabase.from('stock_produits').select('id, nom, prix_unitaire, sous_categorie').eq('actif', true).order('categorie').order('ordre')
    if (errSt) ({ data: st } = await supabase.from('stock_produits').select('id, nom, prix_unitaire').eq('actif', true).order('categorie').order('ordre'))
    setStockItems(st || [])
  }, [])

  useEffect(() => {
    setLoading(true)
    Promise.all([loadCommandes(), loadMenu()]).finally(() => setLoading(false))
  }, [loadCommandes, loadMenu])

  // Realtime : rafraîchir dès qu'une commande arrive via le guest portal
  useEffect(() => {
    const channel = supabase
      .channel('commandes_restaurant_realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'commandes_restaurant' }, () => {
        loadCommandes()
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [loadCommandes])

  // Pré-remplissage depuis CRM
  useEffect(() => {
    const nom = searchParams.get('nom')
    const tel = searchParams.get('tel')
    const clientId = searchParams.get('client')
    if (nom) {
      setFormCmd(p => ({ ...p, nom_client: nom, telephone: tel || '', client_id: clientId || undefined }))
      setShowFormCmd(true)
    }
  }, [searchParams])

  function totalLignes(lignes) {
    return (lignes || []).reduce((s, l) => s + (parseInt(l.qte) || 0) * (parseInt(l.prix) || 0), 0)
  }

  // ── CRUD Commandes ──────────────────────────────────────
  function openCreateCmd() { setEditIdCmd(null); setFormCmd(EMPTY_CMD); setShowFormCmd(true) }
  function openEditCmd(c) {
    setEditIdCmd(c.id)
    setFormCmd({
      nom_client:    c.nom_client    || '',
      telephone:     c.telephone     || '',
      table_num:     c.table_num     || '',
      lignes:        c.lignes?.length ? c.lignes : [{ ...EMPTY_LIGNE }],
      mode_paiement: c.mode_paiement || 'especes',
      statut:        c.statut        || 'en_cours',
      notes:         c.notes         || '',
    })
    setShowFormCmd(true)
  }
  async function saveCmd() {
    const lignes = (formCmd.lignes || [])
      .filter(l => String(l.nom || '').trim() && (parseInt(l.qte) || 0) > 0)
      .map(l => ({ ...l, nom: l.nom.trim(), qte: parseInt(l.qte) || 0, prix: parseInt(l.prix) || 0 }))
    if (lignes.length === 0) { window.alert('Ajoutez au moins un article à la commande (nom et quantité).'); return }
    setSavingCmd(true)
    const payload = { ...formCmd, nom_client: formCmd.nom_client.trim() || 'Client de passage', table_num: formCmd.table_num.trim(), lignes, montant_total: totalLignes(lignes) }
    const { error } = editIdCmd
      ? await supabase.from('commandes_restaurant').update(payload).eq('id', editIdCmd)
      : await supabase.from('commandes_restaurant').insert([payload])
    if (error) { setSavingCmd(false); window.alert("Enregistrement impossible : " + error.message); return }
    setShowFormCmd(false); setFormCmd(EMPTY_CMD); setEditIdCmd(null); loadCommandes()
    setSavingCmd(false)
  }
  async function updateStatutCmd(id, statut) {
    { const { error: erreurEcriture } = await supabase.from('commandes_restaurant').update({ statut }).eq('id', id); if (erreurEcriture) { window.alert("Enregistrement impossible : " + erreurEcriture.message); return } }
    loadCommandes()
  }
  // ── Facture d'une commande ──────────────────────────────
  async function ouvrirApercu(facture) {
    const { data: entreprise } = await supabase.from('entreprise').select('rccm, ifu, tva, tva_taux, taxes').eq('id', 1).maybeSingle()
    const res = await fetch(`/api/factures/${facture.id}/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...facture, _guestUrl: null, _factureUrl: `${window.location.origin}/facture/${facture.id}`, _entreprise: entreprise }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.detail || 'Erreur serveur')
    }
    setApercu({ facture, url: URL.createObjectURL(await res.blob()) })
  }

  function fermerApercu() {
    if (apercu) URL.revokeObjectURL(apercu.url)
    setApercu(null)
  }
  function telechargerApercu() {
    const a = document.createElement('a')
    a.href = apercu.url
    a.download = `${apercu.facture.numero || 'facture'}.pdf`
    document.body.appendChild(a); a.click(); a.remove()
  }
  function imprimerApercu() { iframeRef.current?.contentWindow?.print() }

  async function genererFacture(c) {
    if (c.statut === 'annulee') { window.alert('Cette commande est annulée : aucune facture à générer.'); return }
    setFactureLoading(c.id)
    try {
      // Repère unique dans la description : évite de facturer deux fois la même commande
      const repere = `Commande restaurant n° ${c.id.slice(0, 8)}`
      const { data: existantes } = await supabase.from('factures').select('*').ilike('description', `%${repere}%`).limit(1)
      if (existantes?.length) {
        const f = existantes[0]
        await ouvrirApercu(f)
        return
      }

      const total = c.montant_total || 0
      const detail = (c.lignes || [])
        .map(l => `${l.nom} × ${l.qte} — ${formatFCFA((parseInt(l.qte) || 0) * (parseInt(l.prix) || 0))}`)
        .join('\n')
      const payee = c.statut === 'payee'
      // Pas de numéro ici : la base l'attribue (FAC-AAAA-NNN), sans risque de doublon
      const payload = {
        nom_client: c.nom_client,
        telephone: c.telephone || null,
        client_id: c.client_id || null,
        type_prestation: 'restauration',
        description: `${repere}${c.table_num ? ` (${c.table_num})` : ''}\n${detail}`,
        montant_total: total,
        montant_paye: payee ? total : 0,
        statut: payee ? 'paye' : 'envoye',
      }
      const { data: facture, error } = await supabase.from('factures').insert([payload]).select().single()
      if (error) throw new Error(error.message)
      await ouvrirApercu(facture)
    } catch (err) {
      window.alert(`Impossible de générer la facture : ${err.message}`)
    } finally {
      setFactureLoading(null)
    }
  }

  // Suppression définitive d'une commande saisie par erreur
  async function deleteCmd(c) {
    if (!window.confirm(`Supprimer définitivement la commande de ${c.nom_client} (${formatFCFA(c.montant_total)}) ? Cette action est irréversible.`)) return
    const { error } = await supabase.from('commandes_restaurant').delete().eq('id', c.id)
    if (error) { window.alert(`Suppression impossible : ${error.message}`); return }
    loadCommandes()
  }

  // ── CRUD Menu ───────────────────────────────────────────
  const [suivreStock, setSuivreStock] = useState(true)
  function openCreateMenu() { setEditIdMenu(null); setFormMenu(EMPTY_MENU); setSuivreStock(true); setShowFormMenu(true) }
  function openEditMenu(m) {
    setEditIdMenu(m.id)
    setFormMenu({ nom: m.nom, description: m.description || '', prix: m.prix, categorie: m.categorie, disponible: m.disponible, photo: m.photo || '' })
    setShowFormMenu(true)
  }
  async function uploadMenuPhoto(file) {
    if (!file) return
    setUploadingPhoto(true)
    const nom = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
    const { error } = await supabase.storage.from('restaurant').upload(nom, file, { cacheControl: '31536000' })
    if (!error) {
      const { data: { publicUrl } } = supabase.storage.from('restaurant').getPublicUrl(nom)
      setFormMenu(p => ({ ...p, photo: publicUrl }))
    } else {
      window.alert("Photo non envoyée : " + error.message + " (formats acceptés : JPG, PNG, WebP, GIF — 5 Mo maximum)")
    }
    setUploadingPhoto(false)
  }
  async function saveMenu() {
    setSavingMenu(true)
    const payload = { ...formMenu, prix: parseInt(formMenu.prix) || 0 }
    const ancien = editIdMenu ? menuItems.find(x => x.id === editIdMenu) : null
    const { error } = editIdMenu
      ? await supabase.from('menu_restaurant').update(payload).eq('id', editIdMenu)
      : await supabase.from('menu_restaurant').insert([payload])
    if (error) { setSavingMenu(false); window.alert("Enregistrement impossible : " + error.message); return }
    // Lien avec « Stock & inventaire » : l'article du menu y est créé (ou renommé) pour qu'on puisse suivre et corriger son stock
    try {
      const nom = (payload.nom || '').trim()
      if (nom) {
        if (ancien && ancien.nom?.trim() && ancien.nom.trim().toLowerCase() !== nom.toLowerCase()) {
          await supabase.from('stock_produits').update({ nom }).ilike('nom', ancien.nom.trim())
        }
        if (!ancien && suivreStock) {
          const { data: deja } = await supabase.from('stock_produits').select('id').ilike('nom', nom).limit(1)
          if (!deja?.length) {
            await supabase.from('stock_produits').insert([{ nom, categorie: DRINK_CATS.includes(payload.categorie) ? 'boisson' : 'nourriture', prix_unitaire: payload.prix, actif: true, ordre: 999 }])
          }
        }
      }
    } catch {}
    setShowFormMenu(false); setFormMenu(EMPTY_MENU); setEditIdMenu(null); loadMenu()
    setSavingMenu(false)
  }
  async function toggleDispo(m) {
    { const { error: erreurEcriture } = await supabase.from('menu_restaurant').update({ disponible: !m.disponible }).eq('id', m.id); if (erreurEcriture) { window.alert("Enregistrement impossible : " + erreurEcriture.message); return } }
    loadMenu()
  }

  // ── Stats ──────────────────────────────────────────────
  const aujourdhui = new Date().toISOString().slice(0, 10)
  const cmdAuj     = commandes.filter(c => c.created_at?.slice(0, 10) === aujourdhui)
  const caAuj      = cmdAuj.filter(c => c.statut === 'payee').reduce((s, c) => s + (c.montant_total || 0), 0)
  const enCours    = commandes.filter(c => c.statut === 'en_cours').length

  // Menu filtré par section puis catégorie
  const menuFiltré = menuItems.filter(m => {
    if (catFilter !== 'tous' && m.categorie !== catFilter) return false
    if (sectionFilter === 'food'   && !FOOD_CATS.includes(m.categorie))  return false
    if (sectionFilter === 'drinks' && !DRINK_CATS.includes(m.categorie)) return false
    return true
  })

  return (
    <div>
      {apercu && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
              <p className="font-semibold text-gray-900">Facture {apercu.facture.numero}</p>
              <button onClick={fermerApercu} className="text-2xl leading-none text-gray-500 hover:text-gray-900" aria-label="Fermer l'aperçu">×</button>
            </div>
            <iframe ref={iframeRef} src={apercu.url} title={`Aperçu de la facture ${apercu.facture.numero}`} className="flex-1 w-full" />
            <div className="flex justify-end gap-3 px-5 py-3 border-t border-gray-200">
              <button onClick={telechargerApercu} className="btn-secondary">Télécharger</button>
              <button onClick={imprimerApercu} className="btn-primary">Imprimer</button>
            </div>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text)' }}>Restaurant & Bar</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-3)' }}>Commandes & gestion du menu</p>
        </div>
        {tab === 'commandes' && (
          <div className="flex gap-2">
            <a href="/dashboard/qr-commande" className="btn-secondary">📱 QR de commande</a>
            <button onClick={openCreateCmd} className="btn-primary">+ Nouvelle commande</button>
          </div>
        )}
        {tab === 'menu' && (
          <button onClick={openCreateMenu} className="btn-primary">+ Ajouter au menu</button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 border-b" style={{ borderColor: 'var(--border-2)' }}>
        {[['commandes', 'Commandes'], ['menu', 'Menu & Carte']].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className="px-4 py-2.5 text-sm font-semibold -mb-px border-b-2 transition-colors"
            style={tab === key
              ? { borderColor: 'var(--primary)', color: 'var(--primary)' }
              : { borderColor: 'transparent', color: 'var(--text-3)' }}>
            {label}
          </button>
        ))}
      </div>

      {/* ── Onglet Commandes ──────────────────────────────── */}
      {tab === 'commandes' && (
        <>
          <div className="grid grid-cols-3 gap-4 mb-6">
            <div className="card p-4">
              <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>Commandes aujourd'hui</p>
              <p className="text-2xl font-bold" style={{ color: 'var(--text)' }}>{cmdAuj.length}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>En cours</p>
              <p className="text-2xl font-bold text-yellow-600">{enCours}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: 'var(--text-3)' }}>CA encaissé aujourd'hui</p>
              <p className="text-2xl font-bold text-green-600">{formatFCFA(caAuj)}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 mb-4">
            {['tous', ...Object.keys(STATUTS)].map(s => (
              <button key={s} onClick={() => setFilter(s)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${filter === s ? 'text-white' : 'border hover:opacity-80'}`}
                style={filter === s ? { backgroundColor: 'var(--primary)' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>
                {s === 'tous' ? 'Toutes' : STATUTS[s]}
              </button>
            ))}
          </div>

          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead style={{ backgroundColor: 'var(--bg-2)' }}>
                  <tr>
                    <th className="table-th">Date / Heure</th>
                    <th className="table-th">Client</th>
                    <th className="table-th">Table</th>
                    <th className="table-th">Articles</th>
                    <th className="table-th">Total</th>
                    <th className="table-th">Paiement</th>
                    <th className="table-th">Statut</th>
                    <th className="table-th"></th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={8} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Chargement...</td></tr>
                  ) : commandes.length === 0 ? (
                    <tr><td colSpan={8} className="table-td text-center py-10" style={{ color: 'var(--text-3)' }}>Aucune commande</td></tr>
                  ) : commandes.map(c => (
                    <tr key={c.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                      <td className="table-td text-xs" style={{ color: 'var(--text-3)' }}>
                        {new Date(c.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="table-td">
                        <p className="font-medium" style={{ color: 'var(--text)' }}>{c.nom_client}</p>
                        {c.telephone && <p className="text-xs" style={{ color: 'var(--text-3)' }}>{c.telephone}</p>}
                      </td>
                      <td className="table-td" style={{ color: 'var(--text-2)' }}>{c.table_num || '—'}</td>
                      <td className="table-td text-xs" style={{ color: 'var(--text-2)' }}>
                        {(c.lignes || []).slice(0, 2).map(l => `${l.nom} ×${l.qte}`).join(', ')}
                        {(c.lignes || []).length > 2 && ` +${c.lignes.length - 2}`}
                      </td>
                      <td className="table-td font-semibold" style={{ color: 'var(--text)' }}>{formatFCFA(c.montant_total)}</td>
                      <td className="table-td text-xs" style={{ color: 'var(--text-3)' }}>{PAIEMENTS[c.mode_paiement] || c.mode_paiement}</td>
                      <td className="table-td"><span className={`badge ${STATUT_COLORS[c.statut]}`}>{STATUTS[c.statut]}</span></td>
                      <td className="table-td">
                        <div className="flex flex-wrap gap-1">
                          <select value={c.statut} onChange={e => updateStatutCmd(c.id, e.target.value)}
                            className="text-xs border rounded px-2 py-1"
                            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
                            {Object.entries(STATUTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                          <button onClick={() => openEditCmd(c)} className="text-xs px-2 py-1 border rounded hover:opacity-70"
                            style={{ borderColor: 'var(--border)', color: 'var(--text-2)', backgroundColor: 'var(--bg)' }}>
                            Éditer
                          </button>
                          <button onClick={() => genererFacture(c)} disabled={factureLoading === c.id || c.statut === 'annulee'}
                            title="Générer la facture" aria-label={`Générer la facture de ${c.nom_client}`}
                            className="text-xs px-2 py-1 border rounded hover:opacity-70 disabled:opacity-40"
                            style={{ borderColor: 'var(--border)', color: 'var(--primary)', backgroundColor: 'var(--bg)' }}>
                            {factureLoading === c.id ? '…' : '🧾 Facture'}
                          </button>
                          <button onClick={() => deleteCmd(c)} title="Supprimer la commande" aria-label={`Supprimer la commande de ${c.nom_client}`}
                            className="text-xs px-2 py-1 border rounded hover:opacity-70"
                            style={{ borderColor: '#FECACA', color: '#DC2626', backgroundColor: 'var(--bg)' }}>
                            🗑️
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ── Onglet Menu & Carte ───────────────────────────── */}
      {tab === 'menu' && (
        <>
          {/* Filtre section (Restauration / Bar) */}
          <div className="flex gap-2 mb-3">
            {[['tous', '📋 Tout le menu'], ['food', '🍽️ Restauration'], ['drinks', '🍹 Bar & Boissons']].map(([key, label]) => (
              <button key={key}
                onClick={() => { setSectionFilter(key); setCatFilter('tous') }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors"
                style={sectionFilter === key
                  ? { backgroundColor: '#0C3A3D', color: '#fff', borderColor: '#0C3A3D' }
                  : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>
                {label}
              </button>
            ))}
          </div>

          {/* Filtres catégorie */}
          <div className="flex flex-wrap gap-2 mb-6">
            <button onClick={() => setCatFilter('tous')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${catFilter === 'tous' ? 'text-white' : 'hover:opacity-80'}`}
              style={catFilter === 'tous' ? { backgroundColor: 'var(--primary)' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>
              Tous ({menuFiltré.length})
            </button>
            {CATEGORIES
              .filter(c => {
                if (sectionFilter === 'food'   && !FOOD_CATS.includes(c.key))  return false
                if (sectionFilter === 'drinks' && !DRINK_CATS.includes(c.key)) return false
                return menuItems.some(m => m.categorie === c.key)
              })
              .map(cat => (
              <button key={cat.key} onClick={() => setCatFilter(cat.key)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${catFilter === cat.key ? 'text-white' : 'hover:opacity-80'}`}
                style={catFilter === cat.key ? { backgroundColor: 'var(--primary)' } : { backgroundColor: 'var(--bg)', color: 'var(--text-2)', borderColor: 'var(--border)' }}>
                {cat.emoji} {cat.label} ({menuItems.filter(m => m.categorie === cat.key).length})
              </button>
            ))}
          </div>

          {menuFiltré.length === 0 ? (
            <div className="text-center py-16 card">
              <p className="text-4xl mb-3">🍽️</p>
              <p className="font-semibold mb-1" style={{ color: 'var(--text)' }}>Menu vide</p>
              <p className="text-sm" style={{ color: 'var(--text-3)' }}>Ajoutez vos plats, vins et boissons</p>
              <button onClick={openCreateMenu} className="btn-primary mt-4">+ Ajouter au menu</button>
            </div>
          ) : catFilter !== 'tous' ? (
            /* Vue catégorie spécifique — grille simple */
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {menuFiltré.map(item => {
                const cat = CAT_MAP[item.categorie]
                return (
                  <div key={item.id} className={`card overflow-hidden ${!item.disponible ? 'opacity-50' : ''}`}>
                    {/* Photo */}
                    {item.photo && (
                      <div className="h-36 bg-gray-100 overflow-hidden">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={item.photo} alt={item.nom} className="w-full h-full object-cover" loading="lazy" />
                      </div>
                    )}
                    <div className="p-4">
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span className="text-base">{cat?.emoji}</span>
                          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>
                            {cat?.label}
                          </span>
                        </div>
                        <h3 className="font-semibold truncate" style={{ color: 'var(--text)' }}>{item.nom}</h3>
                      </div>
                      <span className="text-lg font-bold ml-2 flex-shrink-0" style={{ color: 'var(--primary)' }}>
                        {item.prix_libelle || formatFCFA(item.prix)}
                      </span>
                    </div>
                    {item.description && (
                      <p className="text-xs mb-3 line-clamp-2" style={{ color: 'var(--text-3)' }}>{item.description}</p>
                    )}
                    {!item.disponible && (
                      <p className="text-xs font-semibold mb-2" style={{ color: '#DC2626' }}>Indisponible</p>
                    )}
                    <div className="flex gap-2 border-t pt-3" style={{ borderColor: 'var(--border-2)' }}>
                      <button onClick={() => openEditMenu(item)}
                        className="flex-1 text-xs font-semibold py-1.5 rounded-lg border hover:opacity-70 transition-opacity"
                        style={{ borderColor: 'var(--border)', color: 'var(--text-2)', backgroundColor: 'var(--bg)' }}>
                        Modifier
                      </button>
                      <button onClick={() => toggleDispo(item)}
                        className="text-xs font-semibold py-1.5 px-3 rounded-lg border hover:opacity-70 transition-opacity"
                        style={{ borderColor: 'var(--border)', color: item.disponible ? '#D97706' : '#008A05', backgroundColor: 'var(--bg)' }}>
                        {item.disponible ? 'Retirer' : 'Remettre'}
                      </button>
                    </div>
                    </div>{/* end p-4 */}
                  </div>
                )
              })}
            </div>
          ) : (
            /* Vue "tous" — groupée par section Restauration / Bar */
            <div className="space-y-8">
              {SECTIONS_MENU.map(section => {
                const items = menuFiltré.filter(m => section.cats.includes(m.categorie))
                if (items.length === 0) return null
                return (
                  <div key={section.key}>
                    <div className="flex items-center gap-3 mb-4">
                      <span className="text-xl">{section.emoji}</span>
                      <h3 className="text-base font-bold" style={{ color: 'var(--text)' }}>{section.label}</h3>
                      <div className="flex-1 h-px" style={{ backgroundColor: 'var(--border-2)' }} />
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-2)', color: 'var(--text-3)' }}>
                        {items.length} article{items.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {items.map(item => {
                        const cat = CAT_MAP[item.categorie]
                        return (
                          <div key={item.id} className={`card overflow-hidden ${!item.disponible ? 'opacity-50' : ''}`}>
                            {item.photo && (
                              <div className="h-36 bg-gray-100 overflow-hidden">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={item.photo} alt={item.nom} className="w-full h-full object-cover" loading="lazy" />
                              </div>
                            )}
                            <div className="p-4">
                              <div className="flex items-start justify-between mb-2">
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 mb-0.5">
                                    <span className="text-base">{cat?.emoji}</span>
                                    <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-3)' }}>{cat?.label}</span>
                                  </div>
                                  <h3 className="font-semibold truncate" style={{ color: 'var(--text)' }}>{item.nom}</h3>
                                </div>
                                <span className="text-lg font-bold ml-2 flex-shrink-0" style={{ color: 'var(--primary)' }}>
                                  {item.prix_libelle || formatFCFA(item.prix)}
                                </span>
                              </div>
                              {item.description && (
                                <p className="text-xs mb-3 line-clamp-2" style={{ color: 'var(--text-3)' }}>{item.description}</p>
                              )}
                              {!item.disponible && (
                                <p className="text-xs font-semibold mb-2" style={{ color: '#DC2626' }}>Indisponible</p>
                              )}
                              <div className="flex gap-2 border-t pt-3" style={{ borderColor: 'var(--border-2)' }}>
                                <button onClick={() => openEditMenu(item)}
                                  className="flex-1 text-xs font-semibold py-1.5 rounded-lg border hover:opacity-70 transition-opacity"
                                  style={{ borderColor: 'var(--border)', color: 'var(--text-2)', backgroundColor: 'var(--bg)' }}>
                                  Modifier
                                </button>
                                <button onClick={() => toggleDispo(item)}
                                  className="text-xs font-semibold py-1.5 px-3 rounded-lg border hover:opacity-70 transition-opacity"
                                  style={{ borderColor: 'var(--border)', color: item.disponible ? '#D97706' : '#008A05', backgroundColor: 'var(--bg)' }}>
                                  {item.disponible ? 'Retirer' : 'Remettre'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* ── Modal Commande ────────────────────────────────── */}
      {showFormCmd && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="rounded-2xl p-5 sm:p-6 w-full max-w-2xl shadow-xl max-h-[92vh] overflow-y-auto" style={{ backgroundColor: 'var(--bg)' }}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold" style={{ color: 'var(--text)' }}>
                {editIdCmd ? 'Modifier la commande' : 'Nouvelle commande'}
              </h2>
              <button onClick={() => setShowFormCmd(false)} className="text-xl" style={{ color: 'var(--text-3)' }}>×</button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="label">Table / Espace</label>
                <input className="input" value={formCmd.table_num} onChange={e => setFormCmd(p => ({...p, table_num: e.target.value}))} placeholder="Table 3, Terrasse, Bar…" />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {['Bar', 'Terrasse', 'Piscine', 'À emporter', 'Chambre'].map(z => (
                    <button key={z} type="button" onClick={() => setFormCmd(p => ({...p, table_num: z}))}
                      className="text-xs px-2 py-0.5 rounded-full border hover:opacity-70"
                      style={{ borderColor: 'var(--border)', color: 'var(--text-2)', backgroundColor: formCmd.table_num === z ? 'var(--bg-2)' : 'var(--bg)' }}>{z}</button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Client <span style={{ color: 'var(--text-3)' }}>(facultatif)</span></label>
                  <input className="input" value={formCmd.nom_client} onChange={e => setFormCmd(p => ({...p, nom_client: e.target.value}))} placeholder="Client de passage" />
                </div>
                <div>
                  <label className="label">Téléphone</label>
                  <input className="input" type="tel" inputMode="tel" value={formCmd.telephone} onChange={e => setFormCmd(p => ({...p, telephone: e.target.value}))} />
                </div>
              </div>
              <LignesEditor
                lignes={formCmd.lignes}
                menuItems={menuItems}
                stockItems={stockItems}
                onChange={lignes => setFormCmd(p => ({ ...p, lignes }))}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Mode de paiement</label>
                  <select className="input" value={formCmd.mode_paiement} onChange={e => setFormCmd(p => ({...p, mode_paiement: e.target.value}))}>
                    {Object.entries(PAIEMENTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">Statut</label>
                  <select className="input" value={formCmd.statut} onChange={e => setFormCmd(p => ({...p, statut: e.target.value}))}>
                    {Object.entries(STATUTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </div>
              {['servie', 'payee'].includes(formCmd.statut) && stockItems.length > 0 && (
                <p className="text-xs -mt-2" style={{ color: 'var(--text-3)' }}>Statut « {STATUTS[formCmd.statut]} » : les produits 📦 de la commande sont déduits du stock.</p>
              )}
              <div>
                <label className="label">Notes (optionnel)</label>
                <textarea className="input" rows={2} value={formCmd.notes} onChange={e => setFormCmd(p => ({...p, notes: e.target.value}))} placeholder="Allergie, préférence…" />
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowFormCmd(false)} className="btn-secondary flex-1">Annuler</button>
              <button onClick={saveCmd} disabled={savingCmd} className="btn-primary flex-1">
                {savingCmd ? '...' : editIdCmd ? 'Mettre à jour' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Menu ────────────────────────────────────── */}
      {showFormMenu && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="rounded-2xl p-6 w-full max-w-sm shadow-xl max-h-[90vh] overflow-y-auto" style={{ backgroundColor: 'var(--bg)' }}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold" style={{ color: 'var(--text)' }}>
                {editIdMenu ? 'Modifier l\'article' : 'Ajouter au menu'}
              </h2>
              <button onClick={() => setShowFormMenu(false)} className="text-xl" style={{ color: 'var(--text-3)' }}>×</button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="label">Catégorie</label>
                <select className="input" value={formMenu.categorie} onChange={e => setFormMenu(p => ({...p, categorie: e.target.value}))}>
                  {CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.emoji} {c.label}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Nom *</label>
                <input className="input" value={formMenu.nom} onChange={e => setFormMenu(p => ({...p, nom: e.target.value}))} placeholder="Poulet braisé, Château Margaux…" />
              </div>
              <div>
                <label className="label">Description</label>
                <textarea className="input" rows={2} value={formMenu.description} onChange={e => setFormMenu(p => ({...p, description: e.target.value}))} placeholder="Accompagnement, millésime, origine…" />
              </div>
              <div>
                <label className="label">Prix (FCFA)</label>
                <input className="input" type="number" min="0" value={formMenu.prix} onChange={e => setFormMenu(p => ({...p, prix: e.target.value}))} />
              </div>
              {/* Photo */}
              <div>
                <label className="label">Photo du plat</label>
                {formMenu.photo && (
                  <div className="relative mb-2 rounded-xl overflow-hidden h-32 bg-gray-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={formMenu.photo} alt="" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setFormMenu(p => ({ ...p, photo: '' }))}
                      className="absolute top-2 right-2 bg-black/60 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs hover:bg-black/80"
                    >×</button>
                  </div>
                )}
                <label className={`flex items-center justify-center gap-2 w-full py-2.5 rounded-xl border-2 border-dashed cursor-pointer transition-colors hover:opacity-80 ${uploadingPhoto ? 'opacity-50 pointer-events-none' : ''}`}
                  style={{ borderColor: 'var(--border)', color: 'var(--text-3)' }}>
                  <span className="text-lg">📷</span>
                  <span className="text-sm font-medium">{uploadingPhoto ? 'Envoi en cours…' : formMenu.photo ? 'Changer la photo' : 'Ajouter une photo'}</span>
                  <input type="file" accept="image/*" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadMenuPhoto(f) }} />
                </label>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input type="checkbox" id="dispo" checked={formMenu.disponible} onChange={e => setFormMenu(p => ({...p, disponible: e.target.checked}))} className="rounded" />
                <label htmlFor="dispo" className="text-sm" style={{ color: 'var(--text-2)' }}>Disponible aujourd'hui</label>
              </div>
              {!editIdMenu && (
                <div className="flex items-center gap-2">
                  <input type="checkbox" id="suivrestock" checked={suivreStock} onChange={e => setSuivreStock(e.target.checked)} className="rounded" />
                  <label htmlFor="suivrestock" className="text-sm" style={{ color: 'var(--text-2)' }}>Suivre son stock (l'ajouter dans « Stock & inventaire »)</label>
                </div>)}
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowFormMenu(false)} className="btn-secondary flex-1">Annuler</button>
              <button onClick={saveMenu} disabled={savingMenu || !formMenu.nom} className="btn-primary flex-1">
                {savingMenu ? '...' : editIdMenu ? 'Mettre à jour' : 'Ajouter'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
