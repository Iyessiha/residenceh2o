'use client'
import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { useRole } from '@/lib/useRole'
import { MODULES, SENSIBLES, modulesDefaut } from '@/lib/acces'

const ROLES = { admin: 'Administrateur', gerance: 'Gérance', reception: 'Réception' }
const ACCES = [
  ['Réservations, calendrier, clients, restaurant, boutique, stock, facturation', true, true, true],
  ['Rapports (chiffre d\'affaires)', true, true, true],
  ['Trésorerie, dépenses, caisse', true, true, false],
  ['Personnel, fiches de paie', true, true, false],
  ['Supprimer définitivement une donnée', true, false, false],
  ['Corriger le stock début après le 1er mois', true, false, false],
  ['Journal des modifications, Contrôles, Clôture du mois', true, false, false],
  ['Créer / gérer les utilisateurs', true, false, false],
  ['Modifier un mois clôturé', true, false, false],
]
const quand = (t) => (t ? new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Jamais')

export default function UtilisateursPage() {
  const supabase = createClient()
  const role = useRole()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState('')
  const [form, setForm] = useState(null)        // création { email, mdp, role }
  const [mdp, setMdp] = useState(null)          // changement mot de passe { user, valeur }
  const [saving, setSaving] = useState(false)
  const [mod, setMod] = useState(null)          // accès par module { user, coches:Set }

  const charger = useCallback(async () => {
    setLoading(true); setErreur('')
    const { data, error } = await supabase.rpc('h2o_utilisateurs')
    if (error) setErreur(/h2o_utilisateurs/.test(error.message) ? "La gestion des utilisateurs n'est pas encore activée (migration 20261231b_utilisateurs_acces.sql à exécuter dans Supabase)." : error.message)
    setUsers(data || []); setLoading(false)
  }, [supabase])

  useEffect(() => { if (role === 'admin') charger() }, [role, charger])

  async function appel(nom, args) {
    setSaving(true); setErreur('')
    const { error } = await supabase.rpc(nom, args)
    setSaving(false)
    if (error) { setErreur(error.message); return false }
    charger(); return true
  }

  const creer = async () => { if (await appel('h2o_creer_utilisateur', { p_email: form.email, p_mot_de_passe: form.mdp, p_role: form.role })) setForm(null) }
  const changerMdp = async () => { if (await appel('h2o_changer_mot_de_passe', { p_id: mdp.user.id, p_mot_de_passe: mdp.valeur })) { setMdp(null); window.alert('Mot de passe changé. Les appareils déjà connectés sont déconnectés.') } }
  const changerRole = (u, r) => { if (window.confirm(`Passer ${u.email} en « ${ROLES[r]} » ?`)) appel('h2o_definir_role', { p_id: u.id, p_role: r }) }
  const basculer = (u) => { if (window.confirm(u.desactive ? `Réactiver l'accès de ${u.email} ?` : `Désactiver l'accès de ${u.email} ? Cette personne ne pourra plus se connecter.`)) appel('h2o_desactiver_utilisateur', { p_id: u.id, p_desactive: !u.desactive }) }

  const ouvrirModules = (u) => { setErreur(''); setMod({ user: u, coches: new Set(u.effectifs || modulesDefaut(u.role)) }) }
  const basculerModule = (k) => setMod(m => { const c = new Set(m.coches); c.has(k) ? c.delete(k) : c.add(k); return { ...m, coches: c } })
  const enregistrerModules = async () => { if (await appel('h2o_definir_modules', { p_id: mod.user.id, p_modules: [...mod.coches] })) setMod(null) }
  const reinitialiserModules = async () => { if (await appel('h2o_definir_modules', { p_id: mod.user.id, p_modules: null })) setMod(null) }

  if (role === undefined) return <p style={{ color: 'var(--text-3)' }}>Chargement…</p>
  if (role !== 'admin') return <div className="card p-6"><h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>Utilisateurs & accès</h1><p style={{ color: 'var(--text-3)' }}>Cette page est réservée à l'administrateur.</p></div>

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>Utilisateurs & accès</h1>
          <p className="text-sm" style={{ color: 'var(--text-3)' }}>Les comptes qui peuvent se connecter à H2O Manager. Chaque personne doit avoir son propre compte : c'est ce qui permet au Journal de savoir qui a fait quoi.</p>
        </div>
        <button className="btn-primary" onClick={() => { setErreur(''); setForm({ email: '', mdp: '', role: 'reception' }) }}>＋ Nouvel utilisateur</button>
      </div>
      {erreur && !form && !mdp && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}

      <div className="card overflow-hidden"><div className="overflow-x-auto"><table className="w-full">
        <thead style={{ backgroundColor: 'var(--bg-2)' }}><tr><th className="table-th">Utilisateur</th><th className="table-th">Rôle</th><th className="table-th">Dernière connexion</th><th className="table-th">Accès</th><th className="table-th">Modules</th><th className="table-th"></th></tr></thead>
        <tbody>
          {loading ? <tr><td colSpan={6} className="table-td text-center py-8" style={{ color: 'var(--text-3)' }}>Chargement…</td></tr>
            : users.map(u => (
              <tr key={u.id} className="border-t" style={{ borderColor: 'var(--border-2)' }}>
                <td className="table-td font-medium" style={{ color: 'var(--text)' }}>{u.email}<div className="text-xs font-normal" style={{ color: 'var(--text-3)' }}>créé le {new Date(u.created_at).toLocaleDateString('fr-FR')}</div></td>
                <td className="table-td"><select className="input w-auto text-sm" value={u.role || ''} disabled={saving} onChange={e => changerRole(u, e.target.value)}>
                  {!u.role && <option value="">— aucun —</option>}{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                <td className="table-td text-xs">{quand(u.last_sign_in_at)}</td>
                <td className="table-td text-xs font-semibold" style={{ color: u.desactive ? '#DC2626' : '#16A34A' }}>{u.desactive ? 'Désactivé' : 'Actif'}</td>
                <td className="table-td text-xs">{u.role === 'admin' ? 'Tous' : !u.role ? '—' : (<button className="underline hover:opacity-70" style={{ color: 'var(--text)' }} onClick={() => ouvrirModules(u)}>{u.modules ? `${(u.effectifs || []).length} / ${MODULES.length} (personnalisé)` : `Par défaut (${(u.effectifs || modulesDefaut(u.role)).length})`} ✎</button>)}</td>
                <td className="table-td whitespace-nowrap">
                  <button className="text-xs px-2 py-1 rounded border mr-1 hover:opacity-70" style={{ borderColor: 'var(--border)' }} onClick={() => { setErreur(''); setMdp({ user: u, valeur: '' }) }}>🔑 Mot de passe</button>
                  <button className="text-xs px-2 py-1 rounded border hover:opacity-70" style={{ borderColor: 'var(--border)', color: u.desactive ? '#16A34A' : '#C7391E' }} onClick={() => basculer(u)}>{u.desactive ? 'Réactiver' : 'Désactiver'}</button>
                </td>
              </tr>))}
        </tbody></table></div></div>

      <div className="card overflow-hidden"><div className="px-4 py-3 font-semibold" style={{ color: 'var(--text)', backgroundColor: 'var(--bg-2)' }}>Ce que chaque rôle peut faire</div>
        <div className="overflow-x-auto"><table className="w-full">
          <thead><tr><th className="table-th">Accès</th>{Object.values(ROLES).map(r => <th key={r} className="table-th text-center">{r}</th>)}</tr></thead>
          <tbody>{ACCES.map(([l, ...v]) => (
            <tr key={l} className="border-t" style={{ borderColor: 'var(--border-2)' }}><td className="table-td text-sm">{l}</td>
              {v.map((ok, i) => <td key={i} className="table-td text-center" style={{ color: ok ? '#16A34A' : '#9CA3AF' }}>{ok ? '✔' : '—'}</td>)}</tr>))}</tbody>
        </table></div></div>

      {form && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"><div className="card w-full max-w-md p-5">
          <div className="flex justify-between items-center mb-4"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>Nouvel utilisateur</h2><button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => setForm(null)}>×</button></div>
          <div className="space-y-3">
            <div><label className="label">Adresse e-mail</label><input className="input" type="email" autoFocus value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></div>
            <div><label className="label">Mot de passe (8 caractères minimum)</label><input className="input" type="text" value={form.mdp} onChange={e => setForm(f => ({ ...f, mdp: e.target.value }))} /></div>
            <div><label className="label">Rôle</label><select className="input" value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))}>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            {erreur && <p className="text-sm" style={{ color: '#DC2626' }}>{erreur}</p>}
          </div>
          <div className="flex justify-end gap-2 mt-5"><button className="btn-secondary" onClick={() => setForm(null)}>Annuler</button><button className="btn-primary" disabled={saving} onClick={creer}>{saving ? 'Création…' : 'Créer le compte'}</button></div>
        </div></div>)}

      {mod && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"><div className="card w-full max-w-lg p-5 max-h-[90vh] overflow-y-auto">
          <div className="flex justify-between items-center mb-1"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>Modules autorisés</h2><button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => setMod(null)}>×</button></div>
          <p className="text-xs mb-3" style={{ color: 'var(--text-3)' }}>{mod.user.email} · {ROLES[mod.user.role]}. Cochez ce que cette personne peut ouvrir. Les modules marqués 🔒 (argent et paie) sont aussi verrouillés dans la base de données ; les autres sont masqués et bloqués dans l'application.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
            {MODULES.map(([k, l]) => (
              <label key={k} className="flex items-center gap-2 text-sm py-1 cursor-pointer" style={{ color: 'var(--text)' }}>
                <input type="checkbox" checked={mod.coches.has(k)} onChange={() => basculerModule(k)} />{l}{SENSIBLES.includes(k) ? ' 🔒' : ''}
              </label>))}
          </div>
          {erreur && <p className="text-sm mt-3" style={{ color: '#DC2626' }}>{erreur}</p>}
          <div className="flex justify-between gap-2 mt-5 flex-wrap">
            <button className="btn-secondary" disabled={saving || !mod.user.modules} onClick={reinitialiserModules}>↺ Revenir au défaut du rôle</button>
            <div className="flex gap-2"><button className="btn-secondary" onClick={() => setMod(null)}>Annuler</button><button className="btn-primary" disabled={saving} onClick={enregistrerModules}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button></div>
          </div>
        </div></div>)}

      {mdp && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"><div className="card w-full max-w-sm p-5">
          <div className="flex justify-between items-center mb-4"><h2 className="font-semibold text-lg" style={{ color: 'var(--text)' }}>Nouveau mot de passe</h2><button className="text-xl" style={{ color: 'var(--text-3)' }} onClick={() => setMdp(null)}>×</button></div>
          <p className="text-xs mb-3" style={{ color: 'var(--text-3)' }}>{mdp.user.email}</p>
          <input className="input" type="text" autoFocus placeholder="8 caractères minimum" value={mdp.valeur} onChange={e => setMdp(m => ({ ...m, valeur: e.target.value }))} />
          {erreur && <p className="text-sm mt-2" style={{ color: '#DC2626' }}>{erreur}</p>}
          <div className="flex justify-end gap-2 mt-5"><button className="btn-secondary" onClick={() => setMdp(null)}>Annuler</button><button className="btn-primary" disabled={saving} onClick={changerMdp}>{saving ? 'Enregistrement…' : 'Changer'}</button></div>
        </div></div>)}
    </div>
  )
}
