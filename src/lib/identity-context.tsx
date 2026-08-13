import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import {
  getUser,
  hydrateSession,
  handleAuthCallback,
  logout as nlLogout,
  onAuthChange,
  type User,
} from '@netlify/identity'
import { sendRegistrationToGoogleSheet } from './googleSheets'

interface IdentityContextValue {
  user: User | null
  ready: boolean
  /** True only when the current session was created by a password-recovery link. */
  isRecovery: boolean
  /** Human-readable recovery callback error, if any. */
  recoveryError: string
  authCallbackType: string
  logout: () => Promise<void>
}

const IdentityContext = createContext<IdentityContextValue | null>(null)

export function IdentityProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [isRecovery, setIsRecovery] = useState(false)
  const [recoveryError, setRecoveryError] = useState('')
  const [authCallbackType, setAuthCallbackType] = useState('')

  useEffect(() => {
    let cancelled = false

    const initializeIdentity = async () => {
      try {
        // Recovery links contain #recovery_token=... . Process the callback
        // FIRST so Netlify Identity can establish the temporary recovery
        // session. Hydration is only a fallback for an existing server-set
        // session; it must not replace the recovery callback.
        let callback = null as Awaited<ReturnType<typeof handleAuthCallback>>
        try {
          callback = await handleAuthCallback()
        } catch (callbackError) {
          // A normal visit may have no auth hash. Only rethrow when a recovery
          // callback was actually present so the reset page can explain it.
          const hash = typeof window !== 'undefined' ? window.location.hash : ''
          if (hash.includes('recovery_token')) throw callbackError
        }

        if (!callback) {
          try { await hydrateSession() } catch (error) { console.warn('[Identity] session hydration skipped:', error) }
        }

        if (cancelled) return

        // handleAuthCallback() processes confirmation, invite, recovery,
        // OAuth and email-change tokens. The previous implementation only
        // consumed recovery callbacks and discarded confirmation users, which
        // made a successful email confirmation look like signup had failed.
        const callbackUser = callback?.user ?? null
        const currentUser = callbackUser ?? (await getUser()) ?? null
        const callbackType = String(callback?.type || '')

        setAuthCallbackType(callbackType)
        setIsRecovery(callbackType === 'recovery')
        setRecoveryError('')
        setUser(currentUser)

        // A confirmed signup is now an explicit SUCCESS registration event.
        // This does not store a password, token, or PIN.
        if (callbackType === 'confirmation' && currentUser) {
          const metadata = (currentUser as any).userMetadata || (currentUser as any).user_metadata || {}
          const email = String((currentUser as any).email || '').trim().toLowerCase()
          const reference = `REG-CONF-${String((currentUser as any).id || Date.now())}`
          void sendRegistrationToGoogleSheet({
            reference,
            status: 'SUCCESS',
            userId: String((currentUser as any).id || ''),
            email,
            username: String(metadata.username || ''),
            phone: String(metadata.phone || ''),
            fullName: String(metadata.full_name || (currentUser as any).name || ''),
            accountNumber: '',
            message: 'Email berhasil dikonfirmasi melalui Netlify Identity.',
          }).catch((error) => {
            console.warn('[Identity] confirmation registration log failed:', error)
          })
        }

        setReady(true)
      } catch (error) {
        console.error('[Identity] callback initialization failed:', error)

        if (!cancelled) {
          // A failed recovery callback must not be treated as an ordinary
          // logged-out visit. The reset page can show the correct recovery
          // error and let the user request a fresh email.
          const hash = typeof window !== 'undefined' ? window.location.hash : ''
          const looksLikeRecovery = hash.includes('recovery_token') ||
            new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('error') === 'recovery'

          setIsRecovery(looksLikeRecovery)
          setAuthCallbackType(looksLikeRecovery ? 'recovery-error' : '')
          setRecoveryError(
            looksLikeRecovery
              ? (error instanceof Error ? error.message : 'Tautan reset password tidak dapat diproses.')
              : '',
          )
          setUser(null)
          setReady(true)
        }
      }
    }

    void initializeIdentity()

    const unsubscribe = onAuthChange((event, u) => {
      if (cancelled) return

      // Recovery is a special authenticated session. Keep it even if another
      // auth event fires while the callback is settling.
      if (event === 'RECOVERY') {
        setIsRecovery(true)
        setRecoveryError('')
        setUser(u ?? null)
        return
      }

      setUser(u ?? null)
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return (
    <IdentityContext.Provider
      value={{
        user,
        ready,
        isRecovery,
        recoveryError,
        authCallbackType,
        logout: nlLogout,
      }}
    >
      {children}
    </IdentityContext.Provider>
  )
}

export function useIdentity() {
  const ctx = useContext(IdentityContext)
  if (!ctx) throw new Error('useIdentity must be used within IdentityProvider')
  return ctx
}
