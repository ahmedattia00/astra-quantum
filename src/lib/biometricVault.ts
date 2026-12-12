// Hardware-backed WebAuthn Biometric (Fingerprint / FaceID / Windows Hello) + Non-Extractable IndexedDB AES-GCM Vault Helper
// Never stores plaintext Vault PIN in localStorage; requires live OS platform biometric verification before decrypting.

const BIOMETRIC_META_KEY = 'astral_bio_vault_meta_v1';
const IDB_NAME = 'astral_biometric_vault_db';
const IDB_STORE = 'keys';
const IDB_KEY_ID = 'vault_aes_gcm_key_v1';

interface BiometricVaultMeta {
  credentialIdB64: string;
  ivB64: string;
  cipherB64: string;
  rpId: string;
  enrolledAt: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

async function saveCryptoKey(key: CryptoKey): Promise<void> {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(key, IDB_KEY_ID);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to persist biometric vault key'));
    };
  });
}

async function loadCryptoKey(): Promise<CryptoKey | null> {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(IDB_KEY_ID);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as CryptoKey | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to load biometric vault key'));
    };
  });
}

async function deleteCryptoKey(): Promise<void> {
  try {
    const db = await openKeyDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY_ID);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore cleanup failures
  }
}

function readMeta(): BiometricVaultMeta | null {
  try {
    const raw = localStorage.getItem(BIOMETRIC_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BiometricVaultMeta>;
    if (
      typeof parsed.credentialIdB64 === 'string' &&
      typeof parsed.ivB64 === 'string' &&
      typeof parsed.cipherB64 === 'string' &&
      parsed.rpId === window.location.hostname
    ) {
      return parsed as BiometricVaultMeta;
    }
    return null;
  } catch {
    return null;
  }
}

export async function isBiometricHardwareAvailable(): Promise<boolean> {
  try {
    if (
      typeof window === 'undefined' ||
      !window.isSecureContext ||
      !window.PublicKeyCredential ||
      !navigator.credentials ||
      !window.crypto?.subtle ||
      !window.indexedDB
    ) {
      return false;
    }
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return false;
  } catch {
    return false;
  }
}

export function hasEnrolledBiometric(): boolean {
  return Boolean(readMeta());
}

export async function clearEnrolledBiometric(): Promise<void> {
  try {
    localStorage.removeItem(BIOMETRIC_META_KEY);
  } catch {
    // ignore
  }
  await deleteCryptoKey();
}

export async function enrollBiometricForPin(
  pin: string,
  lang: 'ar' | 'en'
): Promise<{ ok: boolean; error?: string }> {
  try {
    const available = await isBiometricHardwareAvailable();
    if (!available) {
      return {
        ok: false,
        error:
          lang === 'ar'
            ? 'هذا الجهاز أو المتصفح لا يدعم البصمة / FaceID حالياً.'
            : 'Fingerprint / FaceID is not available on this device or browser.',
      };
    }

    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const rpId = window.location.hostname;

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'Astral Quant Vault',
          id: rpId,
        },
        user: {
          id: userId,
          name: 'astral-trader',
          displayName: 'Astral Quant Trader',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60_000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential || !credential.rawId) {
      return {
        ok: false,
        error:
          lang === 'ar' ? 'تم إلغاء تسجيل البصمة.' : 'Biometric enrollment cancelled.',
      };
    }

    // Generate non-extractable AES-GCM-256 key stored exclusively inside browser IndexedDB
    const aesKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    await saveCryptoKey(aesKey);

    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encodedPin = new TextEncoder().encode(pin);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      encodedPin
    );

    const meta: BiometricVaultMeta = {
      credentialIdB64: bytesToBase64(new Uint8Array(credential.rawId)),
      ivB64: bytesToBase64(iv),
      cipherB64: bytesToBase64(new Uint8Array(cipherBuf)),
      rpId,
      enrolledAt: Date.now(),
    };
    localStorage.setItem(BIOMETRIC_META_KEY, JSON.stringify(meta));
    return { ok: true };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'SecurityError' || name === 'NotAllowedError') {
      return {
        ok: false,
        error:
          lang === 'ar'
            ? 'البصمة تحتاج فتح التطبيق من رابطه المستقل على Render أو التطبيق المثبت على الموبايل (أو لم يتم تأكيد البصمة).'
            : 'Biometric prompt was cancelled or requires opening the standalone app/Render URL directly.',
      };
    }
    return {
      ok: false,
      error:
        lang === 'ar'
          ? 'تعذّر تفعيل البصمة على هذا الجهاز.'
          : 'Could not enable biometric unlock on this device.',
    };
  }
}

export async function unlockPinWithBiometric(
  lang: 'ar' | 'en'
): Promise<{ ok: boolean; pin?: string; error?: string }> {
  try {
    const meta = readMeta();
    if (!meta) {
      return {
        ok: false,
        error:
          lang === 'ar'
            ? 'لم يتم ربط البصمة بعد — أدخل الرمز السري مرة واحدة ثم فعّل البصمة.'
            : 'Biometric not enrolled yet — unlock with PIN once to enable.',
      };
    }

    const aesKey = await loadCryptoKey();
    if (!aesKey) {
      await clearEnrolledBiometric();
      return {
        ok: false,
        error:
          lang === 'ar'
            ? 'انتهت صلاحية مفتاح البصمة المحلي — أدخل الرمز السري وأعد تفعيل البصمة.'
            : 'Local biometric key expired — unlock with PIN and re-enable.',
      };
    }

    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const credIdBytes = base64ToBytes(meta.credentialIdB64);

    // Hardware OS Fingerprint / FaceID verification gate
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: meta.rpId,
        allowCredentials: [
          {
            type: 'public-key',
            id: credIdBytes.buffer as ArrayBuffer,
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return {
        ok: false,
        error: lang === 'ar' ? 'لم يتم التحقق من البصمة.' : 'Biometric verification failed.',
      };
    }

    const iv = base64ToBytes(meta.ivB64);
    const cipher = base64ToBytes(meta.cipherB64);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      aesKey,
      cipher.buffer as ArrayBuffer
    );
    const pin = new TextDecoder().decode(plainBuf);
    if (!pin) {
      return {
        ok: false,
        error: lang === 'ar' ? 'تعذّر فك تشفير الرمز بالبصمة.' : 'Failed to decrypt vault PIN.',
      };
    }
    return { ok: true, pin };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError') {
      return {
        ok: false,
        error:
          lang === 'ar'
            ? 'تم إلغاء التحقق بالبصمة — يمكنك المحاولة مجدداً أو إدخال الرمز السري.'
            : 'Biometric prompt cancelled — retry or use manual PIN.',
      };
    }
    return {
      ok: false,
      error:
        lang === 'ar'
          ? 'فشل التحقق بالبصمة — استخدم الرمز السري للدخول.'
          : 'Biometric unlock failed — please use manual PIN.',
    };
  }
}
