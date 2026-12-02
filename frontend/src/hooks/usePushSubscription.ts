import { useEffect, useState } from 'react'
import { api } from '../api/client'

type PermState = NotificationPermission | 'unsupported'

function publicKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - base64.length % 4) % 4))
  return Uint8Array.from(raw, (char) => char.charCodeAt(0))
}

function browserSupportsPush() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window
}

export function usePushSubscription(userId?: number) {
  const isSupported = browserSupportsPush()
  const [isSubscribed, setSubscribed] = useState(false)
  const [permissionState, setPermission] = useState<PermState>(isSupported ? Notification.permission : 'unsupported')
  const [vapidKey, setVapidKey] = useState<string | null>(null)
  const [isLoading, setLoading] = useState(isSupported)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isSupported || !userId) return
    let current = true
    const refreshPermission = () => setPermission(Notification.permission)
    window.addEventListener('focus', refreshPermission)

    void (async () => {
      try {
        const { data } = await api.getVapidPublicKey()
        const registration = await navigator.serviceWorker.getRegistration()
        const subscription = await registration?.pushManager.getSubscription()
        const enrolled = subscription ? await api.getPushSubscriptionStatus(subscription.endpoint) : null
        if (current) {
          setVapidKey(data.key)
          setSubscribed(Boolean(enrolled?.data.subscribed))
          setError(null)
        }
      } catch {
        if (current) setError('Could not check browser notifications. Reload Settings to try again.')
      } finally {
        if (current) setLoading(false)
      }
    })()

    return () => {
      current = false
      window.removeEventListener('focus', refreshPermission)
    }
  }, [isSupported, userId])

  const toggle = async () => {
    if (!isSupported || !userId || busy || (!isSubscribed && !vapidKey)) return
    setBusy(true)
    setError(null)
    try {
      if (isSubscribed) {
        const registration = await navigator.serviceWorker.getRegistration()
        const subscription = await registration?.pushManager.getSubscription()
        if (subscription) {
          await api.pushUnsubscribe(subscription.endpoint)
          await subscription.unsubscribe()
        }
        setSubscribed(false)
        return
      }

      // Request permission directly from the click, before asynchronous setup.
      const permission = await Notification.requestPermission()
      setPermission(permission)
      if (permission !== 'granted' || !vapidKey) return

      await navigator.serviceWorker.register('/sw.js')
      const registration = await navigator.serviceWorker.ready
      const key = publicKeyBytes(vapidKey)
      let subscription = await registration.pushManager.getSubscription()
      const existingKey = subscription?.options.applicationServerKey
      if (subscription && existingKey) {
        const bytes = new Uint8Array(existingKey)
        if (bytes.length !== key.length || !bytes.every((byte, index) => byte === key[index])) {
          await api.pushUnsubscribe(subscription.endpoint)
          await subscription.unsubscribe()
          subscription = null
        }
      }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      const { keys } = subscription.toJSON()
      if (!keys?.p256dh || !keys.auth) throw new Error('Incomplete browser subscription')
      await api.pushSubscribe(subscription.endpoint, keys.p256dh, keys.auth)
      setSubscribed(true)
    } catch {
      setError(isSubscribed ? 'Could not turn off browser notifications. Try again.' :
        'Could not enable browser notifications. Check the browser’s push settings and try again.')
    } finally {
      setBusy(false)
    }
  }

  return { isSupported, isSubscribed, isConfigured: Boolean(vapidKey), isLoading, permissionState, busy, error, toggle }
}
