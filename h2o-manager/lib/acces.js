'use client'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'

// Modules activables par utilisateur (clé = segment d'URL sous /dashboard)
export const MODULES = [
  ['reservations', 'Réservations'], ['calendrier', 'Calendrier'], ['duplexes', 'Villas'], ['chambres', 'Chambres'],
  ['clients', 'Clients'], ['entreprises', 'Entreprises'], ['demarcheurs', 'Démarcheurs'],
  ['restaurant', 'Restaurant & Bar'], ['qr-commande', 'QR de commande'], ['boutique', 'Boutique'], ['stock', 'Stock & inventaire'],
  ['evenements', 'Événements'], ['assistance', 'Assistance'],
  ['facturation', 'Facturation'], ['tresorerie', 'Trésorerie & caisse'], ['rapports', 'Rapports'],
  ['personnel', 'Personnel'], ['paie', 'Fiches de paie'],
  ['equipe', 'Équipe'], ['photos', 'Photos'], ['parametres', 'Paramètres'],
]
export const SENSIBLES = ['tresorerie', 'personnel', 'paie']
export const TOUS = MODULES.map(([k]) => k)

// Accès par défaut d'un rôle (identique à la fonction SQL h2o_modules_defaut)
export const modulesDefaut = (role) =>
  role === 'admin' || role === 'gerance' ? TOUS : role === 'reception' ? TOUS.filter(m => !SENSIBLES.includes(m)) : []

// Module concerné par une URL du tableau de bord (null = toujours autorisé : accueil, pages admin gérées à part)
export const moduleDeChemin = (pathname) => {
  const seg = (pathname || '').split('/')[2]
  return seg && TOUS.includes(seg) ? seg : null
}

// { role, modules, charge, peut(cle) } — undefined tant que ça charge
export function useAcces() {
  const [etat, setEtat] = useState({ role: undefined, modules: [], charge: false })
  useEffect(() => {
    const sb = createClient()
    sb.rpc('h2o_mes_acces').then(async ({ data, error }) => {
      if (!error && data) { setEtat({ role: data.role || null, modules: data.modules || [], charge: true }); return }
      // Migration non encore appliquée : on retombe sur les accès par défaut du rôle
      const { data: u } = await sb.auth.getUser()
      if (!u?.user) { setEtat({ role: null, modules: [], charge: true }); return }
      const { data: p } = await sb.from('profiles').select('role').eq('id', u.user.id).maybeSingle()
      setEtat({ role: p?.role || null, modules: modulesDefaut(p?.role), charge: true })
    })
  }, [])
  return { ...etat, peut: (m) => etat.role === 'admin' || etat.modules.includes(m) }
}
